//! A fake backend and small HTTP and WebSocket clients for the tests.

use std::sync::{Arc, LazyLock};
use std::time::Duration;

use argon2::password_hash::PasswordHasher as _;
use argon2::{Algorithm, Argon2, Params, Version};
use futures_util::{SinkExt as _, StreamExt as _};
use parking_lot::Mutex;
use serde_json::{json, Value};
use tokio::io::{AsyncRead, AsyncReadExt as _, AsyncWrite, AsyncWriteExt as _};
use tokio::net::TcpStream;
use tokio::sync::Semaphore;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::client::IntoClientRequest as _;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{client_async, WebSocketStream};

use crate::server::{Limits, WebServer};
use crate::{Asset, Backend, Client, Hello, Reply, WebConfig};

pub(crate) const WAIT: Duration = Duration::from_secs(10);
pub(crate) const INDEX: &str = "<!doctype html>\n<html><head><title>App</title></head></html>";

fn random_text() -> String {
    let mut bytes = [0u8; 12];
    getrandom::fill(&mut bytes).expect("the system has random bytes");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) static USERNAME: LazyLock<String> = LazyLock::new(|| format!("user-{}", random_text()));
pub(crate) static PASSWORD: LazyLock<String> = LazyLock::new(|| format!("pass-{}", random_text()));

/// A real Argon2id hash with tiny parameters: debug builds are slow.
pub(crate) static PASSWORD_HASH: LazyLock<String> = LazyLock::new(|| {
    let params = Params::new(64, 1, 1, None).expect("valid test parameters");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password(PASSWORD.as_bytes())
        .expect("hashing the test password")
        .to_string()
});

pub(crate) struct Fake {
    pub(crate) invoked: Mutex<Vec<String>>,
    pub(crate) clients: Mutex<Vec<Client>>,
    pub(crate) disconnected: Mutex<Vec<String>>,
    pub(crate) locks: Mutex<Vec<crate::SignInLock>>,
    /// Each permit added lets one `wait` call finish.
    pub(crate) release: Arc<Semaphore>,
}

impl Default for Fake {
    fn default() -> Self {
        Self {
            invoked: Mutex::default(),
            clients: Mutex::default(),
            disconnected: Mutex::default(),
            locks: Mutex::default(),
            release: Arc::new(Semaphore::new(0)),
        }
    }
}

impl Fake {
    pub(crate) fn client(&self) -> Client {
        self.clients.lock().last().cloned().expect("a client")
    }
}

impl Backend for Fake {
    fn asset(&self, path: &str) -> Option<Asset> {
        let (body, mime) = match path {
            "/index.html" => (INDEX, "text/html"),
            "/assets/app.js" => ("run()", "text/javascript"),
            "/favicon.svg" => ("<svg/>", "image/svg+xml"),
            _ => return None,
        };
        Some(Asset {
            bytes: body.as_bytes().to_vec(),
            mime: mime.to_owned(),
        })
    }

    fn info(&self) -> Hello {
        Hello {
            version: "9.9.9".to_owned(),
            os: "test-os".to_owned(),
        }
    }

    fn login_theme(&self) -> Option<crate::LoginTheme> {
        Some(crate::LoginTheme {
            accent: "#0a0b0c".to_owned(),
            ..crate::LoginTheme::default()
        })
    }

    fn sign_in_locked(&self, lock: crate::SignInLock) {
        self.locks.lock().push(lock);
    }

    fn commands(&self) -> Vec<String> {
        ["echo", "fail", "wait", "panic", "push", "huge"]
            .map(String::from)
            .to_vec()
    }

    fn connected(&self, client: Client) {
        self.clients.lock().push(client);
    }

    fn invoke(&self, client: Client, cmd: String, args: Value) -> Reply {
        self.invoked.lock().push(cmd.clone());
        let release = self.release.clone();
        Box::pin(async move {
            match cmd.as_str() {
                "fail" => Err(args),
                "wait" => {
                    release.acquire().await.expect("open").forget();
                    Ok(args)
                }
                "panic" => panic!("the fake command panics"),
                "push" => {
                    client.channel(7, json!("text"));
                    client.bytes(0x0102_0304, vec![9, 8]);
                    client.event("changed", json!({ "n": 1 }));
                    Ok(Value::Null)
                }
                "huge" => Ok(Value::String("x".repeat(crate::MAX_MESSAGE_BYTES))),
                _ => Ok(args),
            }
        })
    }

    fn disconnected(&self, label: &str) {
        self.disconnected.lock().push(label.to_owned());
    }
}

pub(crate) struct Running {
    pub(crate) server: WebServer,
    pub(crate) fake: Arc<Fake>,
    pub(crate) port: u16,
    pub(crate) dir: tempfile::TempDir,
}

pub(crate) fn config(port: u16, network: bool) -> WebConfig {
    WebConfig {
        username: USERNAME.clone(),
        password_hash: PASSWORD_HASH.clone(),
        port,
        network,
    }
}

pub(crate) fn start_with(network: bool, change: impl FnOnce(&mut Limits)) -> Running {
    let mut limits = Limits {
        loopback_only: true,
        ..Limits::default()
    };
    change(&mut limits);
    let dir = tempfile::tempdir().expect("a temporary folder");
    let fake = Arc::new(Fake::default());
    let server = WebServer::start_with(
        config(0, network),
        dir.path().to_owned(),
        fake.clone(),
        &tokio::runtime::Handle::current(),
        limits,
    )
    .expect("the server starts");
    let port = server.port();
    Running {
        server,
        fake,
        port,
        dir,
    }
}

pub(crate) fn start() -> Running {
    start_with(false, |_| {})
}

/// Polls until `done`, or fails after [`WAIT`].
pub(crate) async fn until(mut done: impl FnMut() -> bool) {
    timeout(WAIT, async {
        while !done() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the condition becomes true");
}

pub(crate) struct Answer {
    /// 0 when the connection closed without an HTTP answer.
    pub(crate) status: u16,
    pub(crate) headers: Vec<(String, String)>,
    pub(crate) body: String,
    pub(crate) raw: Vec<u8>,
}

impl Answer {
    pub(crate) fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

/// Writes `request` and reads until the server closes the connection.
pub(crate) async fn exchange<S: AsyncRead + AsyncWrite + Unpin>(
    mut stream: S,
    request: &[u8],
) -> Answer {
    let mut raw = Vec::new();
    // A server that refuses early may reset while we are still writing.
    let _ = stream.write_all(request).await;
    let mut chunk = [0u8; 4096];
    timeout(WAIT, async {
        while let Ok(n @ 1..) = stream.read(&mut chunk).await {
            raw.extend_from_slice(&chunk[..n]);
        }
    })
    .await
    .expect("the server closes the connection");
    let text = String::from_utf8_lossy(&raw).into_owned();
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
    let mut lines = head.lines();
    let status = lines
        .next()
        .filter(|line| line.starts_with("HTTP/"))
        .and_then(|line| line.split(' ').nth(1)?.parse().ok())
        .unwrap_or(0);
    let headers = lines
        .filter_map(|line| line.split_once(": "))
        .map(|(n, v)| (n.to_owned(), v.to_owned()))
        .collect();
    Answer {
        status,
        headers,
        body: body.to_owned(),
        raw,
    }
}

pub(crate) fn request_text(method: &str, port: u16, path: &str, more: &str, body: &str) -> String {
    format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\
         {more}Content-Length: {}\r\n\r\n{body}",
        body.len()
    )
}

pub(crate) async fn send(method: &str, port: u16, path: &str, more: &str, body: &str) -> Answer {
    let stream = TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connects");
    let request = request_text(method, port, path, more, body);
    exchange(stream, request.as_bytes()).await
}

pub(crate) async fn get(port: u16, path: &str, cookie: &str) -> Answer {
    let more = format!("Cookie: {cookie}\r\n");
    send("GET", port, path, &more, "").await
}

pub(crate) fn origin(port: u16) -> String {
    format!("Origin: http://127.0.0.1:{port}\r\n")
}

pub(crate) fn form(username: &str, password: &str) -> String {
    form_urlencoded::Serializer::new(String::new())
        .append_pair("username", username)
        .append_pair("password", password)
        .finish()
}

pub(crate) async fn login(port: u16, username: &str, password: &str) -> Answer {
    send(
        "POST",
        port,
        "/login",
        &origin(port),
        &form(username, password),
    )
    .await
}

/// Signs in and returns the `name=value` of the session cookie.
pub(crate) async fn sign_in(port: u16) -> String {
    let answer = login(port, &USERNAME, &PASSWORD).await;
    assert_eq!(answer.status, 303, "{}", answer.body);
    let cookie = answer.header("set-cookie").expect("a cookie");
    cookie.split(';').next().expect("a value").to_owned()
}

/// The upgrade request on an open stream, or the status that refused it.
pub(crate) async fn upgrade<S: AsyncRead + AsyncWrite + Unpin>(
    stream: S,
    authority: &str,
    cookie: &str,
    origin: &str,
) -> Result<WebSocketStream<S>, u16> {
    let mut request = format!("ws://{authority}/ws")
        .into_client_request()
        .expect("a request");
    let headers = request.headers_mut();
    headers.insert("Cookie", cookie.parse().expect("a header"));
    headers.insert("Origin", origin.parse().expect("a header"));
    match client_async(request, stream).await {
        Ok((socket, _)) => Ok(socket),
        Err(WsError::Http(response)) => Err(response.status().as_u16()),
        Err(e) => panic!("upgrade failed: {e}"),
    }
}

pub(crate) async fn socket(port: u16, cookie: &str) -> WebSocketStream<TcpStream> {
    let stream = TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connects");
    let authority = format!("127.0.0.1:{port}");
    let origin = format!("http://{authority}");
    upgrade(stream, &authority, cookie, &origin)
        .await
        .expect("the upgrade is accepted")
}

/// The next data message, skipping pings.
pub(crate) async fn message<S: AsyncRead + AsyncWrite + Unpin>(
    socket: &mut WebSocketStream<S>,
) -> Message {
    timeout(WAIT, async {
        loop {
            match socket.next().await.expect("open").expect("readable") {
                Message::Ping(_) | Message::Pong(_) => {}
                message => return message,
            }
        }
    })
    .await
    .expect("a message arrives")
}

pub(crate) async fn json_message<S: AsyncRead + AsyncWrite + Unpin>(
    socket: &mut WebSocketStream<S>,
) -> Value {
    match message(socket).await {
        Message::Text(text) => serde_json::from_str(&text).expect("JSON"),
        other => panic!("expected text, got {other:?}"),
    }
}

/// The close code, after any remaining data messages.
pub(crate) async fn close_code<S: AsyncRead + AsyncWrite + Unpin>(
    socket: &mut WebSocketStream<S>,
) -> u16 {
    loop {
        if let Message::Close(frame) = message(socket).await {
            return frame.expect("a close code").code.into();
        }
    }
}

pub(crate) async fn invoke<S: AsyncRead + AsyncWrite + Unpin>(
    socket: &mut WebSocketStream<S>,
    id: u64,
    cmd: &str,
    args: Value,
) {
    let text = json!({ "t": "invoke", "id": id, "cmd": cmd, "args": args }).to_string();
    socket.send(Message::text(text)).await.expect("sends");
}
