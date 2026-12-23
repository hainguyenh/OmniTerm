//! Addresses, TLS, limits and logging.

use std::net::Ipv4Addr;
use std::sync::Arc;
use std::time::Duration;

use rustls::pki_types::pem::PemObject as _;
use rustls::pki_types::{CertificateDer, ServerName};
use rustls::{ClientConfig, RootCertStore};
use tokio::io::AsyncWriteExt as _;
use tokio::net::TcpStream;
use tokio_rustls::client::TlsStream;
use tokio_rustls::TlsConnector;

use crate::server::{bind_address, urls, Limits, WebServer};
use crate::test_support::*;
use crate::{WebConfig, WebError};

fn start_config(config: WebConfig) -> Result<WebServer, WebError> {
    let dir = tempfile::tempdir().expect("a temporary folder");
    let fake = Arc::new(Fake::default());
    let runtime = tokio::runtime::Handle::current();
    WebServer::start(config, dir.path().to_owned(), fake, &runtime)
}

#[tokio::test]
async fn it_does_not_start_without_credentials() {
    let complete = config(0, false);
    for broken in [
        WebConfig::default(),
        WebConfig {
            username: String::new(),
            ..complete.clone()
        },
        WebConfig {
            password_hash: String::new(),
            ..complete.clone()
        },
        WebConfig {
            password_hash: "plain text".to_owned(),
            ..complete.clone()
        },
    ] {
        let started = start_config(broken);
        assert!(matches!(started, Err(WebError::NotConfigured)));
    }
    let long = WebConfig {
        username: "u".repeat(65),
        ..complete
    };
    assert!(matches!(start_config(long), Err(WebError::InvalidUsername)));
}

#[tokio::test]
async fn a_busy_port_is_named() {
    let taken = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("binds");
    let port = taken.local_addr().expect("an address").port();
    let started = start_config(config(port, false));
    assert!(matches!(started, Err(WebError::PortInUse(p)) if p == port));
}

#[test]
fn only_network_mode_listens_beyond_loopback() {
    assert_eq!(bind_address(false), Ipv4Addr::LOCALHOST);
    assert_eq!(bind_address(true), Ipv4Addr::UNSPECIFIED);
    assert_eq!(urls("http", &[], 80), ["http://127.0.0.1:80"]);
    let lan = [Ipv4Addr::new(192, 168, 1, 2), Ipv4Addr::new(10, 0, 0, 2)];
    assert_eq!(
        urls("https", &lan, 7681),
        ["https://192.168.1.2:7681", "https://10.0.0.2:7681"]
    );
}

async fn tls(running: &Running) -> TlsStream<TcpStream> {
    let file = running.dir.path().join("cert.pem");
    let certificate = CertificateDer::from_pem_file(file).expect("the certificate");
    let mut roots = RootCertStore::empty();
    roots.add(certificate).expect("a usable root");
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let client = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("versions")
        .with_root_certificates(roots)
        .with_no_client_auth();
    let stream = TcpStream::connect(("127.0.0.1", running.port))
        .await
        .expect("connects");
    let name = ServerName::try_from("127.0.0.1").expect("a name");
    TlsConnector::from(Arc::new(client))
        .connect(name, stream)
        .await
        .expect("the handshake")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn network_mode_speaks_https_only() {
    let running = start_with(true, |_| {});
    let port = running.port;
    assert!(running
        .server
        .urls()
        .iter()
        .all(|u| u.starts_with("https://")));

    let plain = send("GET", port, "/login", "", "").await;
    assert_eq!(plain.status, 0);
    assert!(!plain.raw.starts_with(b"HTTP"));

    let request = request_text("GET", port, "/login", "", "");
    let page = exchange(tls(&running).await, request.as_bytes()).await;
    assert_eq!(page.status, 200);
    assert_eq!(
        page.header("strict-transport-security"),
        Some("max-age=86400")
    );

    let more = format!("Origin: https://127.0.0.1:{port}\r\n");
    let request = request_text("POST", port, "/login", &more, &form(&USERNAME, &PASSWORD));
    let answer = exchange(tls(&running).await, request.as_bytes()).await;
    let cookie = answer.header("set-cookie").expect("a cookie");
    assert!(cookie.ends_with("; Secure"), "{cookie}");
    let session = cookie.split(';').next().expect("a value").to_owned();

    let stream = tls(&running).await;
    let served = stream
        .get_ref()
        .1
        .peer_certificates()
        .expect("certificates");
    assert_eq!(
        running.server.fingerprint(),
        Some(crate::tls::fingerprint(&served[0]))
    );
    let authority = format!("127.0.0.1:{port}");
    let origin = format!("https://{authority}");
    let mut ws = upgrade(stream, &authority, &session, &origin)
        .await
        .expect("wss");
    assert_eq!(json_message(&mut ws).await["t"], "hello");
}

#[tokio::test]
async fn loopback_mode_has_no_certificate() {
    let running = start();
    assert_eq!(running.server.fingerprint(), None);
    let url = format!("http://127.0.0.1:{}", running.port);
    assert_eq!(running.server.urls(), [url]);
    assert!(!running.dir.path().join("key.pem").exists());
}

/// Whether the server closes `stream` without answering.
async fn closed_unanswered(stream: TcpStream) -> bool {
    exchange(stream, b"").await.raw.is_empty()
}

fn short(limits: &mut Limits) {
    limits.header_timeout = Duration::from_millis(300);
    limits.body_timeout = Duration::from_millis(300);
    limits.tls_timeout = Duration::from_millis(300);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn slow_peers_are_dropped() {
    let plain = start_with(false, short);
    let port = plain.port;
    let mut half = TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connects");
    half.write_all(b"GET / HT").await.expect("writes");
    exchange(half, b"").await;

    let head = format!(
        "POST /login HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{}Content-Length: 50\r\n\r\nuser",
        origin(port)
    );
    let trickle = TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connects");
    assert_eq!(exchange(trickle, head.as_bytes()).await.status, 408);

    let secure = start_with(true, short);
    let mute = TcpStream::connect(("127.0.0.1", secure.port))
        .await
        .expect("connects");
    assert!(closed_unanswered(mute).await);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn connections_are_capped() {
    let running = start_with(false, |limits| limits.connections = 1);
    let held = TcpStream::connect(("127.0.0.1", running.port))
        .await
        .expect("connects");
    let answer = send("GET", running.port, "/login", "", "").await;
    assert_eq!(answer.status, 0);
    drop(held);
    for _ in 0..100 {
        if send("GET", running.port, "/login", "", "").await.status == 200 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("the slot was not freed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_http_lifetime_ends_idle_connections_but_not_sockets() {
    let running = start_with(false, |limits| {
        limits.http_lifetime = Duration::from_millis(300);
    });
    let session = sign_in(running.port).await;
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;
    let held = TcpStream::connect(("127.0.0.1", running.port))
        .await
        .expect("connects");
    let request = format!(
        "GET /login HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n",
        running.port
    );
    // Kept alive after the answer, until the server closes it.
    let answer = exchange(held, request.as_bytes()).await;
    assert_eq!(answer.status, 200);
    tokio::time::sleep(Duration::from_millis(400)).await;
    invoke(&mut ws, 1, "echo", serde_json::json!(1)).await;
    assert_eq!(json_message(&mut ws).await["ok"], 1);
}

struct Capture(parking_lot::Mutex<String>);

impl log::Log for Capture {
    fn enabled(&self, _: &log::Metadata<'_>) -> bool {
        true
    }

    fn log(&self, record: &log::Record<'_>) {
        use std::fmt::Write as _;
        // `tungstenite` writes message bodies at trace level. A crate cannot
        // cap another's logging: the app's logger has to do that.
        if record.target().starts_with("tungstenite") && record.level() == log::Level::Trace {
            return;
        }
        let _ = writeln!(self.0.lock(), "{}", record.args());
    }

    fn flush(&self) {}
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn no_credentials_reach_the_log_or_debug_output() {
    static CAPTURE: Capture = Capture(parking_lot::Mutex::new(String::new()));
    log::set_logger(&CAPTURE).expect("the only logger of the test run");
    log::set_max_level(log::LevelFilter::Trace);

    let running = start();
    let port = running.port;
    login(port, &USERNAME, "wrong password here").await;
    let session = sign_in(port).await;
    let mut ws = socket(port, &session).await;
    json_message(&mut ws).await;
    invoke(&mut ws, 1, "echo", serde_json::json!("message body text")).await;
    json_message(&mut ws).await;
    running.server.stop();

    let logged = CAPTURE.0.lock().clone();
    assert!(logged.contains("listening on port"), "{logged}");
    let token = session.split('=').nth(1).expect("a token");
    let debug = format!("{:?}", config(port, false));
    for secret in [
        USERNAME.as_str(),
        PASSWORD.as_str(),
        PASSWORD_HASH.as_str(),
        "wrong password here",
        "message body text",
        token,
    ] {
        assert!(!logged.contains(secret));
        assert!(!debug.contains(secret));
    }
}
