//! `/ws`: the upgrade, and one browser's connection until it ends.

use std::collections::HashSet;
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use bytes::Bytes;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt as _, StreamExt as _};
use http_body_util::Full;
use hyper::body::Incoming;
use hyper::header::{self, HeaderValue};
use hyper::upgrade::Upgraded;
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use tokio::sync::{mpsc, OwnedSemaphorePermit, Semaphore};
use tokio::time::{interval_at, timeout, Instant, MissedTickBehavior};
use tokio_tungstenite::tungstenite::handshake::derive_accept_key;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, Role, WebSocketConfig};
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::WebSocketStream;
use tokio_util::sync::CancellationToken;

use crate::client::{Client, Frame};
use crate::io_watch::{Meter, Watched};
use crate::protocol::{self, close, Request as ClientRequest, MAX_MESSAGE_BYTES};
use crate::server::{Registration, Shared};
use crate::sessions::SessionKey;
use crate::ClientInfo;

/// Calls one browser may have running at once.
pub(crate) const MAX_CALLS: usize = 64;
/// Longest wait for the closing handshake.
const CLOSE_WAIT: Duration = Duration::from_secs(2);
/// Frames above this count their own progress as a sign of life.
const LARGE_FRAME: usize = 256 << 10;

type Socket = WebSocketStream<Watched<TokioIo<Upgraded>>>;

/// The signed-in browser that asks for the upgrade.
pub(crate) struct Peer {
    pub(crate) address: IpAddr,
    pub(crate) key: SessionKey,
    /// Cancelled when the session ends.
    pub(crate) ended: CancellationToken,
    /// Keeps the connection counted while the socket is open.
    pub(crate) slot: Arc<OwnedSemaphorePermit>,
}

/// Answers a `GET /ws` from a signed-in browser of our own origin.
pub(crate) fn upgrade(
    shared: Arc<Shared>,
    request: Request<Incoming>,
    peer: Peer,
) -> Response<Full<Bytes>> {
    let headers = request.headers();
    let has = |name: header::HeaderName, token: &str| {
        headers.get_all(name).iter().any(|value| {
            value.to_str().is_ok_and(|v| {
                v.split(',')
                    .any(|part| part.trim().eq_ignore_ascii_case(token))
            })
        })
    };
    let accept = headers
        .get(header::SEC_WEBSOCKET_KEY)
        .filter(|_| {
            has(header::CONNECTION, "upgrade")
                && has(header::UPGRADE, "websocket")
                && has(header::SEC_WEBSOCKET_VERSION, "13")
        })
        .and_then(|key| HeaderValue::from_str(&derive_accept_key(key.as_bytes())).ok());
    let mut response = Response::new(Full::new(Bytes::new()));
    let Some(accept) = accept else {
        *response.status_mut() = StatusCode::UPGRADE_REQUIRED;
        let websocket = HeaderValue::from_static("websocket");
        response.headers_mut().insert(header::UPGRADE, websocket);
        return response;
    };
    let upgraded = hyper::upgrade::on(request);
    tokio::spawn(async move {
        match upgraded.await {
            Ok(upgraded) => run(shared, upgraded, peer).await,
            Err(e) => log::debug!("web access upgrade: {e}"),
        }
    });
    *response.status_mut() = StatusCode::SWITCHING_PROTOCOLS;
    let headers = response.headers_mut();
    headers.insert(header::CONNECTION, HeaderValue::from_static("Upgrade"));
    headers.insert(header::UPGRADE, HeaderValue::from_static("websocket"));
    headers.insert(header::SEC_WEBSOCKET_ACCEPT, accept);
    response
}

async fn run(shared: Arc<Shared>, upgraded: Upgraded, peer: Peer) {
    // Process-wide, so a restarted server never reuses a label.
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let meter = Arc::new(Meter::new());
    let io = Watched::new(TokioIo::new(upgraded), meter.clone());
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    let mut socket = WebSocketStream::from_raw_socket(io, Role::Server, Some(config)).await;
    let refused = if shared.stop.is_cancelled() {
        Some(close::SWITCHED_OFF)
    } else {
        peer.ended.is_cancelled().then_some(close::SIGNED_OUT)
    };
    if let Some(code) = refused {
        let _ = timeout(CLOSE_WAIT, socket.close(Some(close_frame(code)))).await;
        return;
    }

    let number = NEXT.fetch_add(1, Ordering::Relaxed);
    let (client, queue) = Client::new(format!("web-main-{number}"));
    let commands = shared.backend.commands();
    let hello = protocol::hello(client.label(), &shared.backend.info(), &commands);
    client.answer(hello);
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    let info = ClientInfo {
        label: client.label().to_owned(),
        address: peer.address.to_string(),
        since: since.map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX)),
    };
    let registration = Registration::new(shared.clone(), number, client.clone(), info);
    shared.backend.connected(client.clone());

    let (sink, mut stream) = socket.split();
    let mut writer = tokio::spawn(write(
        sink,
        queue,
        client.clone(),
        meter.clone(),
        shared.limits.ping_every,
    ));
    let connection = Connection {
        shared,
        client: client.clone(),
        commands: commands.into_iter().collect(),
        key: peer.key,
        calls: Arc::new(Semaphore::new(MAX_CALLS)),
    };
    connection.read(&mut stream, &peer.ended, &meter).await;
    client.end();
    drop(registration);
    // Read on, so that the close frame is not lost to a reset connection.
    let drain = async { while let Some(Ok(_)) = stream.next().await {} };
    let (_, written) = tokio::join!(
        timeout(CLOSE_WAIT, drain),
        timeout(CLOSE_WAIT * 2, &mut writer)
    );
    if written.is_err() {
        writer.abort();
    }
    drop(peer.slot);
}

fn close_frame(code: u16) -> CloseFrame {
    CloseFrame {
        code: code.into(),
        reason: "".into(),
    }
}

async fn write(
    mut sink: SplitSink<Socket, Message>,
    mut queue: mpsc::UnboundedReceiver<Frame>,
    client: Client,
    meter: Arc<Meter>,
    ping_every: Duration,
) {
    let mut ping = interval_at(Instant::now() + ping_every, ping_every);
    ping.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let gone = client.gone().clone();
    loop {
        let frame = tokio::select! {
            biased;
            () = gone.cancelled() => break,
            _ = ping.tick() => None,
            frame = queue.recv() => match frame {
                Some(frame) => Some(frame),
                None => break,
            },
        };
        let (message, kind) = match frame {
            Some(frame) => {
                let kind = frame.kind();
                (frame.message, Some(kind))
            }
            None => (Message::Ping(Bytes::new()), None),
        };
        let length = message.len();
        if length > LARGE_FRAME {
            meter.sending_large(true);
        }
        let sent = tokio::select! {
            biased;
            () = gone.cancelled() => break,
            sent = sink.send(message) => sent,
        };
        if length > LARGE_FRAME {
            meter.sending_large(false);
        }
        if sent.is_err() {
            client.end();
            break;
        }
        if let Some(kind) = kind {
            client.sent(length, kind);
        }
    }
    if let Some(code) = client.close_code() {
        let frame = Message::Close(Some(close_frame(code)));
        let _ = timeout(CLOSE_WAIT, sink.send(frame)).await;
    }
    let _ = timeout(CLOSE_WAIT, sink.close()).await;
}

struct Connection {
    shared: Arc<Shared>,
    client: Client,
    commands: HashSet<String>,
    key: SessionKey,
    calls: Arc<Semaphore>,
}

impl Connection {
    /// Reads until the browser is gone. Nothing in here waits for the browser
    /// to take data, so sign-out, stop and the idle check always run.
    async fn read(
        &self,
        stream: &mut SplitStream<Socket>,
        ended: &CancellationToken,
        meter: &Meter,
    ) {
        let every = self.shared.limits.check_every;
        let mut check = interval_at(Instant::now() + every, every);
        check.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                biased;
                () = self.client.gone().cancelled() => return,
                () = self.shared.stop.cancelled() => self.client.close(close::SWITCHED_OFF),
                () = ended.cancelled() => self.client.close(close::SIGNED_OUT),
                _ = check.tick() => {
                    if !self.shared.sessions.alive(&self.key) {
                        self.client.close(close::SIGNED_OUT);
                    } else if meter.quiet_for() > self.shared.limits.idle_timeout {
                        self.client.close(close::GONE);
                    }
                }
                message = stream.next() => match message {
                    Some(Ok(Message::Text(text))) => self.text(&text),
                    Some(Ok(Message::Binary(_))) => self.client.close(close::UNSUPPORTED),
                    Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Frame(_))) => {}
                    Some(Err(WsError::Capacity(_))) => self.client.close(close::TOO_BIG),
                    Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                },
            }
        }
    }

    fn text(&self, text: &str) {
        let Some(request) = protocol::parse(text) else {
            self.client.close(close::POLICY);
            return;
        };
        let ClientRequest::Invoke { id, cmd, args } = request else {
            self.client.answer(protocol::PONG.to_owned());
            return;
        };
        if self.shared.sessions.touch(&self.key).is_none() {
            self.client.close(close::SIGNED_OUT);
            return;
        }
        let refuse = |kind, message| {
            let error = protocol::error(kind, message);
            self.client.answer(protocol::result(id, Err(error)));
        };
        if !self.commands.contains(&cmd) {
            refuse("forbidden", "this command is not available in the browser");
            return;
        }
        let Ok(running) = self.calls.clone().try_acquire_owned() else {
            refuse("busy", "too many calls are running");
            return;
        };
        let reply = self.shared.backend.invoke(self.client.clone(), cmd, args);
        let client = self.client.clone();
        tokio::spawn(async move {
            // A task of its own, so that a panic still gets an answer.
            let outcome = tokio::spawn(reply)
                .await
                .unwrap_or_else(|_| Err(protocol::error("internal", "the command failed")));
            let mut frame = protocol::result(id, outcome);
            if frame.len() > MAX_MESSAGE_BYTES {
                let error = protocol::error("too_large", "the result is too large");
                frame = protocol::result(id, Err(error));
            }
            client.result(frame).await;
            drop(running);
        });
    }
}
