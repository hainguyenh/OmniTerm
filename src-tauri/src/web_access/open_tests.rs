//! The browser lists what the main window has open, and a chat it starts gets a pane there.

use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tauri::Listener;
use web_server::Reply;

use super::super::actions::{announce_chat, CHAT_EVENT};
use super::super::commands::web_access_open_sessions;
use super::super::sessions::OpenTerminal;
use super::super::test_browser::{block_on, Fixture, WAIT};
use super::terminal::{Terminals, SESSION};

fn window(fixture: &Fixture, label: &str) -> tauri::Window<tauri::test::MockRuntime> {
    let built = tauri::WebviewWindowBuilder::new(&fixture.app, label, Default::default())
        .build()
        .expect("a window");
    AsRef::<tauri::Webview<tauri::test::MockRuntime>>::as_ref(&built).window()
}

fn terminal(id: &str, agent: Option<&str>) -> OpenTerminal {
    serde_json::from_value(json!({ "id": id, "agent": agent })).expect("a terminal")
}

#[test]
fn a_browser_is_told_what_the_main_window_has_open() {
    let terminals = Terminals::new();
    let main = window(&terminals.fixture, "main");
    let app = terminals.fixture.app.handle().clone();
    block_on(async {
        let mut browser = terminals.fixture.browser().await;
        // Before the window reported: nothing is known, so nothing counts as open.
        let list = browser.ok("web_sessions_list", json!({})).await;
        assert_eq!(list["chats"], json!(null));
        assert_eq!(list["sessions"][0]["open"], json!(false));

        let open = vec![terminal(SESSION, Some("codex"))];
        web_access_open_sessions(app.clone(), main.clone(), open, vec!["chat-1".into()])
            .await
            .expect("report");
        let list = browser.ok("web_sessions_list", json!({})).await;
        assert_eq!(list["chats"], json!(["chat-1"]));
        assert_eq!(list["sessions"][0]["open"], json!(true));
        assert_eq!(list["sessions"][0]["agent"], json!("codex"));

        // Closed on the desktop: still a session, no longer open.
        web_access_open_sessions(app.clone(), main, Vec::new(), Vec::new())
            .await
            .expect("report");
        let list = browser.ok("web_sessions_list", json!({})).await;
        assert_eq!(list["chats"], json!([]));
        assert_eq!(list["sessions"][0]["id"], json!(SESSION));
        assert_eq!(list["sessions"][0]["open"], json!(false));
        assert_eq!(list["sessions"][0]["agent"], json!(null));
    });
}

#[test]
fn only_the_main_window_says_what_is_open_and_never_a_browser() {
    let fixture = Fixture::serving();
    let other = window(&fixture, "settings");
    let app = fixture.app.handle().clone();
    block_on(async {
        let refused = web_access_open_sessions(app, other, Vec::new(), Vec::new()).await;
        assert!(refused.is_err());
        let mut browser = fixture.browser().await;
        let args = json!({ "terminals": [], "chats": [] });
        let error = browser.call("web_access_open_sessions", args).await;
        assert_eq!(error.expect_err("refused")["kind"], json!("forbidden"));
    });
}

#[test]
fn an_oversized_report_is_refused() {
    let fixture = Fixture::serving();
    let main = window(&fixture, "main");
    let app = fixture.app.handle().clone();
    let report = |terminals, chats| {
        let (app, main) = (app.clone(), main.clone());
        block_on(web_access_open_sessions(app, main, terminals, chats))
    };
    report(Vec::new(), vec!["c".to_string(); 1001]).expect_err("too many chats");
    report(Vec::new(), vec!["c".repeat(257)]).expect_err("too long an id");
    let agent = "a".repeat(65);
    report(vec![terminal("t", Some(&agent))], Vec::new()).expect_err("too long an agent");
    report(vec![terminal("t", None)], vec!["c".to_string(); 1000]).expect("the most");
}

#[test]
fn a_chat_started_over_the_browser_connection_reaches_the_main_window() {
    let fixture = Fixture::serving();
    let _main = window(&fixture, "main");
    let (heard, told) = std::sync::mpsc::channel();
    fixture.app.listen_any(CHAT_EVENT, move |event| {
        let _ = heard.send(event.payload().to_string());
    });
    block_on(async {
        let mut browser = fixture.browser().await;
        // The stand-in workbench answers with its arguments, as if they were the chat made.
        browser.ok("agent_create", json!({ "id": "chat-9" })).await;
    });
    let payload = told.recv_timeout(WAIT).expect("announced");
    assert_eq!(payload, json!({ "task": "chat-9" }).to_string());
}

#[test]
fn a_chat_a_browser_starts_is_announced_to_the_main_window_once_it_exists() {
    let fixture = Fixture::serving();
    let _main = window(&fixture, "main");
    let heard = Arc::new(Mutex::new(Vec::<Value>::new()));
    let kept = Arc::clone(&heard);
    fixture.app.listen_any(CHAT_EVENT, move |event| {
        let payload = serde_json::from_str(event.payload()).expect("json");
        kept.lock().expect("heard").push(payload);
    });
    let app = fixture.app.handle();
    let answer = |result: Result<Value, Value>| -> Reply { Box::pin(async move { result }) };
    let run = |cmd: &str, result| block_on(announce_chat(app.clone(), cmd, answer(result)));

    let task = json!({ "id": "chat-7", "title": "made up" });
    assert_eq!(run("agent_create", Ok(task.clone())), Ok(task.clone()));
    run("agent_fork", Ok(task.clone())).expect("forked");
    // A failed start and a command that makes no chat announce nothing.
    run("agent_create", Err(json!("no agent"))).expect_err("failed");
    run("agent_prompt", Ok(task)).expect("prompted");
    let heard = heard.lock().expect("heard").clone();
    assert_eq!(
        heard,
        [json!({ "task": "chat-7" }), json!({ "task": "chat-7" })]
    );
}
