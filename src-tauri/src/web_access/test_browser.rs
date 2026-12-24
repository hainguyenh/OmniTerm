//! Test fixtures: a mock app serving Web Access on a loopback port, a stand-in for the workbench,
//! and a browser that signs in and speaks the wire protocol.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use futures_util::{SinkExt as _, StreamExt as _};
use serde_json::{json, Value};
use tauri::test::MockRuntime;
use tauri::Manager;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest as _;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{client_async, WebSocketStream};
use web_server::Reply;

use super::ide::{ChannelSink, EventSink, IdeBridge};
use super::{SaveRequest, WebAccessState};

pub(super) const WAIT: Duration = Duration::from_secs(30);
const USERNAME: &str = "test-user";

/// The workbench, recording what it is asked. `probe_echo` and `agent_create` answer and stream
/// their arguments.
#[derive(Default)]
pub(super) struct FakeIde {
    pub(super) events: Mutex<HashMap<String, EventSink>>,
    pub(super) calls: Mutex<Vec<(String, String)>>,
    pub(super) left: Mutex<Vec<String>>,
}

impl IdeBridge for FakeIde {
    fn commands(&self) -> Vec<&'static str> {
        vec!["probe_echo", "agent_create"]
    }

    fn connect(&self, label: &str, event: EventSink) {
        self.events
            .lock()
            .expect("events")
            .insert(label.to_string(), event);
    }

    fn disconnect(&self, label: &str) {
        self.events.lock().expect("events").remove(label);
        self.left.lock().expect("left").push(label.to_string());
    }

    fn invoke(&self, label: String, cmd: String, args: Value, emit: ChannelSink) -> Reply {
        self.calls.lock().expect("calls").push((label, cmd));
        Box::pin(async move {
            if let Some(channel) = args["onEvent"]["$channel"].as_u64() {
                emit(channel, json!("streamed"));
            }
            Ok(args)
        })
    }
}

pub(super) fn block_on<T>(future: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(future)
}

fn free_port() -> u16 {
    std::net::TcpListener::bind(("127.0.0.1", 0))
        .and_then(|listener| listener.local_addr())
        .expect("a free port")
        .port()
}

pub(super) struct Fixture {
    pub(super) app: tauri::App<MockRuntime>,
    pub(super) ide: Arc<FakeIde>,
    pub(super) port: u16,
    /// Made up for this run.
    pub(super) password: String,
    _guard: MutexGuard<'static, ()>,
}

impl Fixture {
    /// A fresh install: nothing stored, the feature off.
    pub(super) fn new() -> Self {
        let guard = crate::test_support::lock();
        let app = crate::test_support::mock_app();
        app.manage(WebAccessState::default());
        app.manage(crate::external_agents::ExternalAgentsState::default());
        forget(&app);
        let ide = Arc::new(FakeIde::default());
        let fixture = Self {
            app,
            ide: Arc::clone(&ide),
            port: free_port(),
            password: format!("pw-{}", uuid::Uuid::new_v4()),
            _guard: guard,
        };
        super::setup(fixture.app.handle(), ide, false);
        fixture
    }

    pub(super) fn request(&self, password: Option<String>, port: u16) -> SaveRequest {
        SaveRequest {
            username: USERNAME.to_string(),
            password,
            port,
            network: false,
        }
    }

    /// Stored credentials and the feature switched on.
    pub(super) fn serving() -> Self {
        let fixture = Self::new();
        let request = fixture.request(Some(fixture.password.clone()), fixture.port);
        super::save(fixture.app.handle(), request).expect("save the settings");
        super::switch(fixture.app.handle(), true).expect("switch on");
        fixture
    }

    pub(super) fn state(&self) -> tauri::State<'_, WebAccessState> {
        self.app.state::<WebAccessState>()
    }

    pub(super) async fn port_is_open(&self) -> bool {
        TcpStream::connect(("127.0.0.1", self.port)).await.is_ok()
    }

    pub(super) async fn browser(&self) -> Browser {
        Browser::sign_in(self.port, &self.password).await
    }
}

/// The mock apps of one test process share a data folder.
fn forget(app: &tauri::App<MockRuntime>) {
    let dir = app.path().app_data_dir().expect("mock app data directory");
    for name in [
        "settings.json",
        "web-access.json",
        "connections.json",
        "session-names.json",
        "workspaces.json",
        "agent-sessions.json",
    ] {
        let _ = std::fs::remove_file(dir.join(name));
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        super::shutdown(self.app.handle());
        forget(&self.app);
    }
}

/// The session cookie of a sign-in through the real form.
async fn cookie(port: u16, password: &str) -> String {
    let body = format!("username={USERNAME}&password={password}");
    let request = format!(
        "POST /login HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\n\
         Content-Type: application/x-www-form-urlencoded\r\nContent-Length: {}\r\n\
         Connection: close\r\n\r\n{body}",
        body.len()
    );
    let mut stream = TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connect");
    stream.write_all(request.as_bytes()).await.expect("send");
    let mut answer = String::new();
    stream.read_to_string(&mut answer).await.expect("answer");
    answer
        .lines()
        .find_map(|line| line.strip_prefix("set-cookie: "))
        .and_then(|cookie| cookie.split(';').next())
        .unwrap_or_else(|| panic!("not signed in: {answer}"))
        .to_string()
}

pub(super) struct Browser {
    socket: WebSocketStream<TcpStream>,
    pub(super) label: String,
    pub(super) commands: Vec<String>,
    next: u64,
    results: HashMap<u64, Result<Value, Value>>,
    pub(super) events: Vec<(String, Value)>,
    pub(super) channels: HashMap<u32, Vec<Value>>,
    pub(super) bytes: HashMap<u32, Vec<u8>>,
    pub(super) closed: Option<u16>,
}

impl Browser {
    pub(super) async fn sign_in(port: u16, password: &str) -> Self {
        let cookie = cookie(port, password).await;
        let mut request = format!("ws://127.0.0.1:{port}/ws")
            .into_client_request()
            .expect("request");
        let headers = request.headers_mut();
        headers.insert("Cookie", cookie.parse().expect("cookie header"));
        let origin = format!("http://127.0.0.1:{port}");
        headers.insert("Origin", origin.parse().expect("origin header"));
        let stream = TcpStream::connect(("127.0.0.1", port))
            .await
            .expect("connect");
        let (socket, _) = client_async(request, stream).await.expect("upgrade");
        let mut browser = Self {
            socket,
            label: String::new(),
            commands: Vec::new(),
            next: 0,
            results: HashMap::new(),
            events: Vec::new(),
            channels: HashMap::new(),
            bytes: HashMap::new(),
            closed: None,
        };
        browser.until(|b| !b.label.is_empty()).await;
        browser
    }

    fn take(&mut self, message: Message) {
        match message {
            Message::Binary(frame) => {
                let (id, data) = frame.split_at(4);
                let id = u32::from_le_bytes(id.try_into().expect("channel id"));
                self.bytes.entry(id).or_default().extend_from_slice(data);
            }
            Message::Text(text) => {
                let message: Value = serde_json::from_str(&text).expect("json");
                match message["t"].as_str() {
                    Some("hello") => {
                        self.label = message["label"].as_str().expect("label").to_string();
                        self.commands =
                            serde_json::from_value(message["commands"].clone()).expect("commands");
                    }
                    Some("result") => {
                        let id = message["id"].as_u64().expect("id");
                        let outcome = match message.get("err") {
                            Some(error) => Err(error.clone()),
                            None => Ok(message["ok"].clone()),
                        };
                        self.results.insert(id, outcome);
                    }
                    Some("event") => self.events.push((
                        message["name"].as_str().expect("name").to_string(),
                        message["payload"].clone(),
                    )),
                    Some("channel") => {
                        let id = message["id"].as_u64().expect("id") as u32;
                        self.channels
                            .entry(id)
                            .or_default()
                            .push(message["data"].clone());
                    }
                    other => panic!("unexpected message {other:?}"),
                }
            }
            Message::Close(frame) => self.closed = Some(frame.map_or(0, |f| f.code.into())),
            _ => {}
        }
    }

    /// Read until `done`, failing after [`WAIT`].
    pub(super) async fn until(&mut self, done: impl Fn(&Self) -> bool) {
        let read = async {
            while !done(self) {
                match self.socket.next().await {
                    Some(Ok(message)) => self.take(message),
                    _ => {
                        self.closed.get_or_insert(0);
                        assert!(done(self), "the socket closed");
                    }
                }
            }
        };
        tokio::time::timeout(WAIT, read).await.expect("in time");
    }

    /// Read whatever arrives for a while.
    pub(super) async fn listen_for(&mut self, time: Duration) {
        let read = async {
            while let Some(Ok(message)) = self.socket.next().await {
                self.take(message);
            }
        };
        let _ = tokio::time::timeout(time, read).await;
    }

    /// Send a call without waiting for its result.
    pub(super) async fn send(&mut self, cmd: &str, args: Value) -> u64 {
        self.next += 1;
        let message = json!({ "t": "invoke", "id": self.next, "cmd": cmd, "args": args });
        self.socket
            .send(Message::text(message.to_string()))
            .await
            .expect("send");
        self.next
    }

    pub(super) async fn result(&mut self, id: u64) -> Result<Value, Value> {
        self.until(|b| b.results.contains_key(&id)).await;
        self.results.remove(&id).expect("a result")
    }

    pub(super) async fn call(&mut self, cmd: &str, args: Value) -> Result<Value, Value> {
        let id = self.send(cmd, args).await;
        self.result(id).await
    }

    pub(super) async fn ok(&mut self, cmd: &str, args: Value) -> Value {
        match self.call(cmd, args).await {
            Ok(value) => value,
            Err(error) => panic!("{cmd} failed: {error}"),
        }
    }

    pub(super) async fn leave(mut self) {
        let _ = self.socket.close(None).await;
        while let Some(Ok(_)) = self.socket.next().await {}
    }

    pub(super) fn event(&self, name: &str) -> Option<&Value> {
        self.events
            .iter()
            .rev()
            .find(|(event, _)| event == name)
            .map(|(_, payload)| payload)
    }
}

/// Wait for something that happens on the server's side.
pub(super) async fn eventually(what: &str, done: impl Fn() -> bool) {
    let wait = async {
        while !done() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    };
    tokio::time::timeout(WAIT, wait)
        .await
        .unwrap_or_else(|_| panic!("{what}: not in time"));
}
