//! Listening, accepting and stopping.

use std::collections::BTreeMap;
use std::future::poll_fn;
use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;
use std::sync::Arc;
use std::task::Poll;
use std::time::Duration;

use parking_lot::Mutex;
use tokio::net::{TcpListener, TcpStream};
use tokio::runtime::Handle;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio::time::timeout;
use tokio_rustls::TlsAcceptor;
use tokio_util::sync::CancellationToken;

use crate::auth::Verifier;
use crate::client::Client;
use crate::devices::Devices;
use crate::lockout::Lockout;
use crate::pairing::{qr_rows, Pairings, PAIRING_TTL};
use crate::protocol::close;
use crate::sessions::{Sessions, ABSOLUTE_LIMIT, IDLE_LIMIT};
use crate::{
    http, lan, tls, Backend, ClientInfo, PairingOffer, PairingStatus, WebConfig, WebError,
};

/// Time and size limits; tests shorten them.
#[derive(Clone)]
pub(crate) struct Limits {
    pub(crate) header_timeout: Duration,
    pub(crate) body_timeout: Duration,
    pub(crate) tls_timeout: Duration,
    /// Longest life of one HTTP connection (not of a WebSocket).
    pub(crate) http_lifetime: Duration,
    pub(crate) connections: usize,
    pub(crate) ping_every: Duration,
    /// A browser not heard from for this long is dropped.
    pub(crate) idle_timeout: Duration,
    pub(crate) check_every: Duration,
    pub(crate) session_idle: Duration,
    pub(crate) session_absolute: Duration,
    pub(crate) pairing_ttl: Duration,
    /// Keeps a test's network-mode server off the real interfaces.
    pub(crate) loopback_only: bool,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            header_timeout: Duration::from_secs(10),
            body_timeout: Duration::from_secs(10),
            tls_timeout: Duration::from_secs(10),
            http_lifetime: Duration::from_secs(5 * 60),
            connections: 128,
            ping_every: Duration::from_secs(20),
            idle_timeout: Duration::from_secs(50),
            check_every: Duration::from_secs(5),
            session_idle: IDLE_LIMIT,
            session_absolute: ABSOLUTE_LIMIT,
            pairing_ttl: PAIRING_TTL,
            loopback_only: false,
        }
    }
}

/// What every connection of one server uses.
pub(crate) struct Shared {
    pub(crate) backend: Arc<dyn Backend>,
    pub(crate) verifier: Verifier,
    pub(crate) sessions: Sessions,
    pub(crate) lockout: Mutex<Lockout>,
    pub(crate) devices: Devices,
    pub(crate) pairings: Pairings,
    clients: Mutex<BTreeMap<u64, (Client, ClientInfo)>>,
    pub(crate) stop: CancellationToken,
    pub(crate) tls: bool,
    pub(crate) limits: Limits,
}

impl Shared {
    fn close_clients(&self, code: u16) {
        for (client, _) in self.clients.lock().values() {
            client.close(code);
        }
    }
}

/// Lists a browser while it is connected, and tells the backend when it goes,
/// however its task ends.
pub(crate) struct Registration {
    shared: Arc<Shared>,
    number: u64,
    client: Client,
}

impl Registration {
    pub(crate) fn new(shared: Arc<Shared>, number: u64, client: Client, info: ClientInfo) -> Self {
        shared.clients.lock().insert(number, (client.clone(), info));
        Self {
            shared,
            number,
            client,
        }
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        self.client.end();
        self.shared.clients.lock().remove(&self.number);
        self.shared.backend.disconnected(self.client.label());
    }
}

/// The running server. [`WebServer::stop`] (or dropping it) closes the port,
/// disconnects every browser and forgets every session.
pub struct WebServer {
    port: u16,
    urls: Vec<String>,
    fingerprint: Option<String>,
    shared: Arc<Shared>,
    listener: Arc<Mutex<Option<TcpListener>>>,
}

impl WebServer {
    /// Starts serving on `runtime`: loopback over HTTP, or with
    /// `config.network` every interface over HTTPS, with the certificate kept
    /// in `tls_dir`. Port 0 picks a free port.
    pub fn start(
        config: WebConfig,
        tls_dir: PathBuf,
        backend: Arc<dyn Backend>,
        runtime: &Handle,
    ) -> Result<Self, WebError> {
        Self::start_with(config, tls_dir, backend, runtime, Limits::default())
    }

    pub(crate) fn start_with(
        config: WebConfig,
        tls_dir: PathBuf,
        backend: Arc<dyn Backend>,
        runtime: &Handle,
        limits: Limits,
    ) -> Result<Self, WebError> {
        let verifier = Verifier::new(&config.username, &config.password_hash)?;
        let address = bind_address(config.network && !limits.loopback_only);
        let listener = std::net::TcpListener::bind((address, config.port)).map_err(|e| {
            if e.kind() == std::io::ErrorKind::AddrInUse {
                WebError::PortInUse(config.port)
            } else {
                WebError::Io(e)
            }
        })?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();

        let (acceptor, fingerprint, urls) = if config.network {
            let addresses = lan::addresses();
            let certificate = tls::load_or_create(&tls_dir, &addresses)?;
            (
                Some(TlsAcceptor::from(certificate.config)),
                Some(certificate.fingerprint),
                urls("https", &addresses, port),
            )
        } else {
            (None, None, urls("http", &[], port))
        };
        let listener = {
            let _entered = runtime.enter();
            TcpListener::from_std(listener)?
        };
        let shared = Arc::new(Shared {
            backend,
            verifier,
            sessions: Sessions::new(limits.session_idle, limits.session_absolute),
            lockout: Mutex::default(),
            devices: Devices::default(),
            pairings: Pairings::new(limits.pairing_ttl),
            clients: Mutex::default(),
            stop: CancellationToken::new(),
            tls: config.network,
            limits,
        });
        let listener = Arc::new(Mutex::new(Some(listener)));
        runtime.spawn(accept(listener.clone(), shared.clone(), acceptor));
        log::info!("web access listening on port {port}");
        Ok(Self {
            port,
            urls,
            fingerprint,
            shared,
            listener,
        })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// Where to open OmniTerm: the loopback URL, or one per LAN address.
    pub fn urls(&self) -> Vec<String> {
        self.urls.clone()
    }

    /// SHA-256 of the HTTPS certificate; `None` in loopback mode.
    pub fn fingerprint(&self) -> Option<String> {
        self.fingerprint.clone()
    }

    /// The connected browsers, oldest first.
    pub fn clients(&self) -> Vec<ClientInfo> {
        let clients = self.shared.clients.lock();
        clients
            .values()
            .filter(|(client, _)| !client.gone().is_cancelled())
            .map(|(_, info)| info.clone())
            .collect()
    }

    /// A one-time link that signs another device in once its code is confirmed, for one of
    /// [`urls`](Self::urls). It replaces any earlier one.
    pub fn start_pairing(&self, url: &str) -> Result<PairingOffer, WebError> {
        if self.shared.stop.is_cancelled() || !self.urls.iter().any(|served| served == url) {
            return Err(WebError::NotServing);
        }
        let (id, token) = self.shared.pairings.offer()?;
        // The fragment is not sent to a server, so the token stays out of request logs.
        let link = format!("{url}/pair#{token}");
        Ok(PairingOffer {
            id,
            qr: qr_rows(&link)?,
            link,
            expires_in: self.shared.pairings.ttl().as_secs(),
        })
    }

    pub fn pairing_status(&self, id: u64) -> PairingStatus {
        self.shared.pairings.status(id)
    }

    /// The code the connected device shows, as typed by the person here.
    pub fn confirm_pairing(&self, id: u64, code: &str) -> PairingStatus {
        self.shared.pairings.confirm(id, code)
    }

    pub fn cancel_pairing(&self, id: u64) {
        self.shared.pairings.cancel(id);
    }

    pub fn sign_out_all(&self) {
        // Before the sessions: a device being approved cannot keep one.
        self.shared.pairings.cancel_all();
        self.shared.sessions.end_all();
        self.shared.close_clients(close::SIGNED_OUT);
    }

    /// The port is closed when this returns; the sockets follow at once.
    pub fn stop(&self) {
        drop(self.listener.lock().take());
        self.shared.stop.cancel();
        self.shared.close_clients(close::SWITCHED_OFF);
        self.shared.pairings.cancel_all();
        self.shared.sessions.end_all();
    }
}

impl Drop for WebServer {
    fn drop(&mut self) {
        self.stop();
    }
}

pub(crate) fn bind_address(network: bool) -> Ipv4Addr {
    if network {
        Ipv4Addr::UNSPECIFIED
    } else {
        Ipv4Addr::LOCALHOST
    }
}

pub(crate) fn urls(scheme: &str, addresses: &[Ipv4Addr], port: u16) -> Vec<String> {
    let loopback = [Ipv4Addr::LOCALHOST];
    let addresses = if addresses.is_empty() {
        &loopback[..]
    } else {
        addresses
    };
    addresses
        .iter()
        .map(|address| format!("{scheme}://{address}:{port}"))
        .collect()
}

async fn accept(
    listener: Arc<Mutex<Option<TcpListener>>>,
    shared: Arc<Shared>,
    acceptor: Option<TlsAcceptor>,
) {
    let slots = Arc::new(Semaphore::new(shared.limits.connections));
    loop {
        // Polled through the lock, so that `stop` can close the port itself.
        let next = poll_fn(|cx| match listener.lock().as_ref() {
            Some(listener) => listener.poll_accept(cx).map(Some),
            None => Poll::Ready(None),
        });
        let accepted = tokio::select! {
            () = shared.stop.cancelled() => return,
            accepted = next => accepted,
        };
        let (stream, peer) = match accepted {
            Some(Ok(accepted)) => accepted,
            Some(Err(e)) => {
                log::warn!("web access accept: {e}");
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            }
            None => return,
        };
        // Over the limit: the connection is closed at once.
        let Ok(slot) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let (shared, acceptor) = (shared.clone(), acceptor.clone());
        tokio::spawn(async move {
            let stop = shared.stop.clone();
            tokio::select! {
                () = stop.cancelled() => {}
                () = connection(shared, stream, peer.ip(), acceptor, slot) => {}
            }
        });
    }
}

async fn connection(
    shared: Arc<Shared>,
    stream: TcpStream,
    address: IpAddr,
    acceptor: Option<TlsAcceptor>,
    slot: OwnedSemaphorePermit,
) {
    let _ = stream.set_nodelay(true);
    let slot = Arc::new(slot);
    match acceptor {
        None => http::serve(shared, stream, address, slot).await,
        Some(acceptor) => match timeout(shared.limits.tls_timeout, acceptor.accept(stream)).await {
            Ok(Ok(stream)) => http::serve(shared, stream, address, slot).await,
            Ok(Err(e)) => log::debug!("web access TLS: {e}"),
            Err(_) => log::debug!("web access TLS: handshake timed out"),
        },
    }
}

#[cfg(test)]
#[path = "server_http_tests.rs"]
mod server_http_tests;
#[cfg(test)]
#[path = "server_net_tests.rs"]
mod server_net_tests;
#[cfg(test)]
#[path = "server_pair_tests.rs"]
mod server_pair_tests;
#[cfg(test)]
#[path = "server_socket_tests.rs"]
mod server_socket_tests;
