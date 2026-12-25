//! Browsers on real sessions of a session daemon in a temporary folder.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use session_core::SessionDaemonClient;
use session_protocol::{LaunchSpec, PersistencePolicy, SessionLifecycle};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::test::MockRuntime;
use tauri::{Listener, Manager};

use super::super::sizes::SESSION_SIZE_EVENT;
use super::super::terminals::MAX_INPUT_BYTES;
use super::super::test_browser::{block_on, eventually, Browser, Fixture, WAIT};
use crate::adhoc::AdhocRegistry;
use crate::pty::PtyManager;
use crate::pty_flow::HIGH_WATER;

/// A local pane's id: the connection's, and eight hex digits.
pub(super) const SESSION: &str = "adhoc-test_0a1b2c3d";

fn shell() -> LaunchSpec {
    let (exe, args) = if cfg!(windows) {
        ("cmd.exe", vec!["/q".to_string(), "/k".to_string()])
    } else {
        ("/bin/sh", Vec::new())
    };
    LaunchSpec {
        exe: exe.to_string(),
        args,
        cwd: None,
        env: vec![("TERM".to_string(), "xterm-256color".to_string())],
        label: "test-shell".to_string(),
        launched_with_command: false,
        ssh: false,
    }
}

/// A command line whose output, `head` + `tail`, is not in what is typed.
fn says(head: &str, tail: &str) -> String {
    if cfg!(windows) {
        format!("echo {head}^{tail}\r")
    } else {
        format!("echo {head}''{tail}\r")
    }
}

/// Terminal output without its control sequences.
fn text(bytes: &[u8]) -> String {
    let mut chars = String::from_utf8_lossy(bytes)
        .into_owned()
        .into_bytes()
        .into_iter();
    let mut plain = Vec::new();
    while let Some(byte) = chars.next() {
        match byte {
            0x1b => match chars.next() {
                Some(b'[') => {
                    chars.by_ref().find(|b| (0x40..=0x7e).contains(b));
                }
                Some(b']') => {
                    chars.by_ref().find(|b| *b == 0x07 || *b == b'\\');
                }
                _ => {}
            },
            b'\r' | 0x07 => {}
            _ => plain.push(byte),
        }
    }
    String::from_utf8_lossy(&plain).into_owned()
}

pub(super) struct Terminals {
    pub(super) fixture: Fixture,
    daemon: SessionDaemonClient,
    /// What the desktop's own stream received.
    desktop: Arc<Mutex<Vec<u8>>>,
    _state: tempfile::TempDir,
}

impl Terminals {
    pub(super) fn new() -> Self {
        let fixture = Fixture::serving();
        let state = tempfile::tempdir().expect("daemon folder");
        let folder = state.path().to_path_buf();
        std::thread::spawn({
            let folder = folder.clone();
            move || session_core::run_daemon(folder)
        });
        let daemon =
            SessionDaemonClient::new(folder, PathBuf::from("no-daemon-binary"), "gui-test".into());
        block_on(async {
            let started = async {
                while daemon.ensure_running().await.is_err() {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            };
            tokio::time::timeout(WAIT, started)
                .await
                .expect("the daemon");
            daemon
                .create(SESSION.into(), 1, PersistencePolicy::CloseWithApp, shell())
                .await
                .expect("a session");
        });
        fixture.app.manage(PtyManager::with_client(daemon.clone()));
        let adhoc = AdhocRegistry::new();
        let launch = app_protocol::openshell::parse_open_shell_args(&[
            "omniterm".to_string(),
            "--open-shell".to_string(),
            if cfg!(windows) { "cmd" } else { "bash" }.to_string(),
            "--name".to_string(),
            "Build box".to_string(),
        ])
        .expect("a launch request");
        adhoc.insert_named("adhoc-test".to_string(), launch);
        fixture.app.manage(adhoc);
        let terminals = Self {
            fixture,
            daemon,
            desktop: Arc::default(),
            _state: state,
        };
        terminals.attach_desktop();
        terminals
    }

    fn attach_desktop(&self) {
        let seen = Arc::clone(&self.desktop);
        let data = Channel::new(move |body| {
            if let InvokeResponseBody::Raw(bytes) = body {
                seen.lock().expect("desktop output").extend(bytes);
            }
            Ok(())
        });
        let manager = self.fixture.app.state::<PtyManager>();
        let status = Channel::new(|_| Ok(()));
        block_on(crate::pty::attach_existing_session(
            &manager,
            SESSION.to_string(),
            data,
            status,
        ))
        .expect("attach the desktop")
        .expect("a live session");
    }

    async fn desktop_sees(&self, needle: &str) {
        eventually(needle, || {
            text(&self.desktop.lock().expect("desktop output")).contains(needle)
        })
        .await;
    }

    async fn desktop_types(&self, data: String) {
        self.daemon
            .input(SESSION.into(), data)
            .await
            .expect("desktop input");
    }
}

impl Drop for Terminals {
    fn drop(&mut self) {
        let _ = block_on(self.daemon.disconnect(SESSION.into()));
    }
}

async fn attach(browser: &mut Browser, data: u32, status: u32) -> Value {
    let args = json!({
        "id": SESSION,
        "onData": { "$channel": data },
        "onStatus": { "$channel": status },
    });
    browser.ok("attach_session", args).await
}

async fn sees(browser: &mut Browser, channel: u32, needle: &str) {
    browser
        .until(|b| {
            b.bytes
                .get(&channel)
                .is_some_and(|o| text(o).contains(needle))
        })
        .await;
}

fn input(data: &str) -> Value {
    json!({ "id": SESSION, "data": data })
}

#[test]
fn a_browser_shares_a_session_and_leaving_changes_nothing_on_the_desktop() {
    let terminals = Terminals::new();
    block_on(async {
        let mut browser = terminals.fixture.browser().await;
        let list = browser.ok("web_sessions_list", json!({})).await;
        assert_eq!(list["sessions"].as_array().map(Vec::len), Some(1));
        assert_eq!(list["sessions"][0]["id"], json!(SESSION));
        assert_eq!(list["sessions"][0]["label"], json!("Build box"));
        assert!(list["sessions"][0]["agent"].is_null() && list["sessions"][0]["busy"].is_boolean());
        let named = json!({ "id": SESSION, "name": "My build" });
        browser.ok("session_rename", named).await;
        let list = browser.ok("web_sessions_list", json!({})).await;
        assert_eq!(list["sessions"][0]["label"], json!("My build"));

        let snapshot = attach(&mut browser, 1, 2).await;
        assert_eq!(snapshot["status"], json!("ready"));
        browser.until(|b| b.channels.contains_key(&2)).await;
        assert_eq!(browser.channels[&2][0]["kind"], json!("ready"));

        browser
            .ok("send_session_input", input(&says("from", "web")))
            .await;
        terminals.desktop_sees("fromweb").await;
        sees(&mut browser, 1, "fromweb").await;

        // Attached again, as after a reload of the view: the replay comes and one stream stays.
        attach(&mut browser, 3, 4).await;
        sees(&mut browser, 3, "fromweb").await;
        terminals.desktop_types(says("and", "again")).await;
        sees(&mut browser, 3, "andagain").await;
        terminals.desktop_sees("andagain").await;
        assert!(!text(&browser.bytes[&1]).contains("andagain"));

        for cmd in ["start_local_session", "disconnect_session"] {
            let error = browser.call(cmd, json!({ "id": SESSION })).await;
            assert_eq!(error.expect_err("refused")["kind"], json!("forbidden"));
        }
        let other =
            json!({ "id": "no-such", "onData": { "$channel": 5 }, "onStatus": { "$channel": 6 } });
        assert_eq!(browser.ok("attach_session", other).await, json!(null));
        let typed = json!({ "id": "no-such", "data": "x" });
        assert!(browser.call("send_session_input", typed).await.is_err());

        browser.leave().await;
        eventually("the browser is gone", || {
            terminals.fixture.state().hub.is_empty()
        })
        .await;
        let sessions = terminals.daemon.list().await.expect("list");
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].lifecycle, SessionLifecycle::Live);
        terminals.desktop_types(says("still", "here")).await;
        terminals.desktop_sees("stillhere").await;
    });
}

#[test]
fn typing_reaches_the_terminal_in_the_order_sent() {
    let terminals = Terminals::new();
    let line = "abcdefghijklmnopqrstuvwxyz0123456789";
    block_on(async {
        let mut browser = terminals.fixture.browser().await;
        // One call a keystroke, none waiting for the one before.
        let mut calls = vec![browser.send("send_session_input", input("echo ")).await];
        for key in line.chars() {
            let key = key.to_string();
            calls.push(browser.send("send_session_input", input(&key)).await);
        }
        calls.push(browser.send("send_session_input", input("\r")).await);
        for call in calls {
            browser.result(call).await.expect("typed");
        }
        terminals.desktop_sees(line).await;
    });
}

#[test]
fn a_session_has_one_size_and_the_others_are_told() {
    let terminals = Terminals::new();
    let app = &terminals.fixture.app;
    let desktop = Arc::new(Mutex::new(Vec::<Value>::new()));
    let kept = Arc::clone(&desktop);
    app.listen_any(SESSION_SIZE_EVENT, move |event| {
        let size = serde_json::from_str(event.payload()).expect("json");
        kept.lock().expect("sizes").push(size);
    });
    let window = tauri::WebviewWindowBuilder::new(app, "main", Default::default())
        .build()
        .expect("main window");
    let window = AsRef::<tauri::Webview<MockRuntime>>::as_ref(&window).window();
    let desktop_resize = |cols, rows| {
        let manager = app.state::<PtyManager>();
        let session = SESSION.to_string();
        block_on(crate::pty::resize_session(
            window.clone(),
            manager,
            session,
            cols,
            rows,
        ))
        .expect("desktop resize");
    };
    let size = |cols, rows| json!({ "id": SESSION, "cols": cols, "rows": rows });
    // With no browser the desktop is told nothing, as before.
    desktop_resize(80, 24);
    assert!(desktop.lock().expect("sizes").is_empty());

    let mut watching = block_on(async {
        let mut asking = terminals.fixture.browser().await;
        let mut watching = terminals.fixture.browser().await;
        let list = asking.ok("web_sessions_list", json!({})).await;
        assert_eq!(
            (&list["sessions"][0]["cols"], &list["sessions"][0]["rows"]),
            (&json!(80), &json!(24))
        );

        asking.ok("resize_session", size(100, 30)).await;
        watching
            .until(|b| b.event(SESSION_SIZE_EVENT) == Some(&size(100, 30)))
            .await;
        assert_eq!(desktop.lock().expect("sizes").last(), Some(&size(100, 30)));

        // Out of range is brought into range.
        asking.ok("resize_session", size(100_000, 0)).await;
        watching
            .until(|b| b.event(SESSION_SIZE_EVENT) == Some(&size(500, 1)))
            .await;
        // The one that asked is not told its own size.
        asking.listen_for(Duration::from_millis(200)).await;
        assert!(asking.event(SESSION_SIZE_EVENT).is_none());
        watching
    });
    desktop_resize(90, 20);
    desktop_resize(90, 20);
    block_on(async {
        watching
            .until(|b| b.event(SESSION_SIZE_EVENT) == Some(&size(90, 20)))
            .await;
        let list = watching.ok("web_sessions_list", json!({})).await;
        assert_eq!(
            (&list["sessions"][0]["cols"], &list["sessions"][0]["rows"]),
            (&json!(90), &json!(20))
        );
    });
    // Once for each change: the repeat says nothing new.
    let sizes = desktop.lock().expect("sizes").clone();
    assert_eq!(sizes, [size(100, 30), size(500, 1), size(90, 20)]);
}

#[test]
fn a_browser_that_falls_behind_stops_its_own_stream_only() {
    let terminals = Terminals::new();
    block_on(async {
        let mut browser = terminals.fixture.browser().await;
        attach(&mut browser, 1, 2).await;
        let state = terminals.fixture.state();
        let credit = state.hub.credit(&browser.label, SESSION).expect("a view");
        // As far behind as a browser may get.
        credit.sent(HIGH_WATER);
        // The read already waiting may still be delivered.
        terminals.desktop_types(says("in", "flight")).await;
        terminals.desktop_sees("inflight").await;
        browser.listen_for(Duration::from_millis(500)).await;

        terminals.desktop_types(says("desk", "only")).await;
        terminals.desktop_sees("deskonly").await;
        browser.listen_for(Duration::from_millis(500)).await;
        assert!(!text(&browser.bytes[&1]).contains("deskonly"));

        let ack = json!({ "id": SESSION, "bytes": HIGH_WATER });
        browser.ok("ack_session_output", ack).await;
        sees(&mut browser, 1, "deskonly").await;
    });
}

#[test]
fn malformed_terminal_calls_are_refused() {
    let terminals = Terminals::new();
    block_on(async {
        let mut browser = terminals.fixture.browser().await;
        for (cmd, args) in [
            ("attach_session", json!({ "id": SESSION })),
            (
                "attach_session",
                json!({ "id": SESSION, "onData": 1, "onStatus": 2 }),
            ),
            ("send_session_input", json!({ "id": "", "data": "x" })),
            ("send_session_input", json!({ "id": SESSION, "data": 1 })),
            (
                "send_session_input",
                input(&"x".repeat(MAX_INPUT_BYTES + 1)),
            ),
            (
                "resize_session",
                json!({ "id": SESSION, "cols": -1, "rows": 2 }),
            ),
            (
                "resize_session",
                json!({ "id": "a\nb", "cols": 80, "rows": 2 }),
            ),
            ("ack_session_output", json!({ "id": SESSION })),
        ] {
            assert!(browser.call(cmd, args).await.is_err(), "{cmd}");
        }
    });
}
