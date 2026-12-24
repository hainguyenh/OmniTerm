//! What a connected browser can read and ask for.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use serde_json::{json, Value};
use tauri::{Emitter, Listener, Manager};

use super::super::actions::{LAUNCH_EVENT, MAX_UPLOAD_BYTES};
use super::super::table::COMMANDS;
use super::super::test_browser::{block_on, eventually, Browser, Fixture};
use super::{switch_from_plugins, write_switch};

fn heard(fixture: &Fixture, event: &str) -> Arc<Mutex<Vec<Value>>> {
    let payloads = Arc::new(Mutex::new(Vec::new()));
    let kept = Arc::clone(&payloads);
    fixture.app.listen_any(event.to_string(), move |event| {
        let payload = serde_json::from_str(event.payload()).expect("json");
        kept.lock().expect("payloads").push(payload);
    });
    payloads
}

fn forbidden(outcome: Result<Value, Value>) {
    let error = outcome.expect_err("refused");
    assert_eq!(error["kind"], json!("forbidden"), "{error}");
}

#[test]
fn a_browser_is_told_the_listed_commands_and_refused_the_rest() {
    let fixture = Fixture::serving();
    block_on(async {
        let mut browser = fixture.browser().await;
        assert!(browser.label.starts_with("web-main-"));
        let mut expected = vec!["probe_echo", "agent_create"];
        expected.extend_from_slice(COMMANDS);
        assert_eq!(browser.commands, expected);
        for cmd in [
            "save_settings",
            "start_local_session",
            "disconnect_session",
            "web_access_status",
            "web_access_save",
            "open_in_system",
            "app_restart",
            "plugin_grant",
            "no_such_command",
        ] {
            forbidden(browser.call(cmd, json!({})).await);
        }
    });
    // The table refuses by itself too, whatever the server let through.
    let refused = block_on(async {
        let mut browser = fixture.browser().await;
        browser.ok("get_version", json!({})).await
    });
    assert_eq!(refused, json!(env!("CARGO_PKG_VERSION")));
}

#[test]
fn the_workbench_gets_its_calls_events_and_channels() {
    let fixture = Fixture::serving();
    block_on(async {
        let mut first = fixture.browser().await;
        let mut second = fixture.browser().await;
        let args = json!({ "onEvent": { "$channel": 7 }, "path": "a.txt" });
        assert_eq!(first.ok("probe_echo", args.clone()).await, args);
        assert_eq!(first.channels[&7], [json!("streamed")]);
        assert!(fixture
            .ide
            .calls
            .lock()
            .expect("calls")
            .contains(&(first.label.clone(), "probe_echo".to_string())));

        // An event of a chat reaches every browser subscribed to it.
        eventually("both joined", || {
            fixture.ide.events.lock().expect("events").len() == 2
        })
        .await;
        for sink in fixture.ide.events.lock().expect("events").values() {
            sink("ide://event", json!({ "answered": true }));
        }
        for browser in [&mut first, &mut second] {
            browser.until(|b| b.event("ide://event").is_some()).await;
        }

        let left = first.label.clone();
        first.leave().await;
        eventually("the workbench is told", || {
            fixture.ide.left.lock().expect("left").contains(&left)
        })
        .await;
        second.ok("probe_echo", json!({})).await;
    });
}

#[test]
fn settings_come_without_what_a_browser_has_no_use_for_and_only_listed_events_leave() {
    let fixture = Fixture::serving();
    let app = fixture.app.handle().clone();
    block_on(async {
        let patch = json!({ "fontSize": 21, "workspaces": ["/private"], "someToken": "value" });
        crate::settings::save_settings(app.clone(), patch.clone())
            .await
            .expect("save");
        let mut browser = fixture.browser().await;
        let settings = browser.ok("get_settings", json!({})).await;
        assert_eq!(settings["fontSize"], json!(21));
        for hidden in [
            "workspaces",
            "someToken",
            "checkUpdatesOnStartup",
            "enabledBuiltinFeatures",
        ] {
            assert!(settings.get(hidden).is_none(), "{hidden}");
        }

        app.emit("shell-open", json!({ "localCwd": "/private" }))
            .expect("emit");
        app.emit("terminal-window-closed", "s").expect("emit");
        crate::settings::save_settings(app.clone(), patch)
            .await
            .expect("save");
        app.emit("omniterm://plugins-changed", ()).expect("emit");
        browser
            .until(|b| b.event("omniterm://plugins-changed").is_some())
            .await;
        let changed = browser.event("settings:changed").expect("settings");
        assert_eq!(changed["fontSize"], json!(21));
        assert!(changed.get("someToken").is_none());
        let names: Vec<&str> = browser.events.iter().map(|(name, _)| &**name).collect();
        assert_eq!(names, ["settings:changed", "omniterm://plugins-changed"]);
    });
}

#[test]
fn the_reads_the_screens_need_answer() {
    let fixture = Fixture::serving();
    fixture
        .app
        .manage(crate::agent_quota::AgentQuotaState::new());
    block_on(async {
        let mut browser = fixture.browser().await;
        assert!(browser.ok("list_themes", json!({})).await.is_array());
        assert_eq!(browser.ok("list_workspaces", json!({})).await, json!([]));
        assert_eq!(
            browser.ok("agent_sessions_load", json!({})).await,
            json!(null)
        );
        assert_eq!(browser.ok("agent_quota_info", json!({})).await, json!(true));
        assert_eq!(browser.ok("agent_quota_detect", json!({})).await, json!([]));
        let held = browser.ok("agent_quota_get_held", json!({})).await;
        assert_eq!(held, json!([]));
        assert!(browser.ok("builtin_plugin_ids", json!({})).await.is_array());
    });
}

#[test]
fn a_browser_switches_the_built_in_features_and_the_desktop_follows() {
    let fixture = Fixture::serving();
    let changes = heard(&fixture, "omniterm://plugins-changed");
    block_on(async {
        let mut browser = fixture.browser().await;
        let mut other = fixture.browser().await;
        let rows = browser.ok("omni_plugin_list", json!({})).await;
        assert_eq!(rows.as_array().map(Vec::len), Some(3));

        let off = json!({ "id": "omniterm.agent-quota", "enabled": false });
        let row = browser.ok("omni_plugin_set_enabled", off).await;
        assert_eq!(row["enabled"], json!(false));
        other
            .until(|b| b.event("omniterm://plugins-changed").is_some())
            .await;
        assert_eq!(changes.lock().expect("changes").len(), 1);

        // It is on already, so asking for that changes nothing.
        let on = json!({ "id": "omniterm.web-access", "enabled": true });
        assert_eq!(
            browser.ok("omni_plugin_set_enabled", on).await["enabled"],
            json!(true)
        );
        let unknown = json!({ "id": "acme.blur", "enabled": true });
        assert!(browser
            .call("omni_plugin_set_enabled", unknown)
            .await
            .is_err());

        // The reply arrives, then everything closes.
        let off = json!({ "id": "omniterm.web-access", "enabled": false });
        let row = browser.ok("omni_plugin_set_enabled", off).await;
        assert_eq!(row["enabled"], json!(false));
        browser.until(|b| b.closed.is_some()).await;
        other.until(|b| b.closed.is_some()).await;
        assert_eq!(browser.closed, Some(4403));
        assert!(!fixture.port_is_open().await);
    });
}

#[test]
fn switching_back_on_at_the_desktop_before_the_stop_keeps_serving() {
    let fixture = Fixture::serving();
    let app = fixture.app.handle();
    super::super::switch_off_after_reply(app).expect("off");
    switch_from_plugins(&fixture, true).expect("on again at the desktop");
    block_on(async { tokio::time::sleep(Duration::from_millis(700)).await });
    assert!(block_on(fixture.port_is_open()));
    // While it is off, a browser cannot turn it on.
    write_switch(app, false).expect("stored off");
    let mut browser = block_on(fixture.browser());
    let on = json!({ "id": "omniterm.web-access", "enabled": true });
    let error = block_on(browser.call("omni_plugin_set_enabled", on)).expect_err("refused");
    assert!(
        error.as_str().is_some_and(|e| e.contains("computer")),
        "{error}"
    );
}

#[test]
fn a_terminal_request_goes_to_the_main_window_once_its_shape_is_right() {
    let fixture = Fixture::serving();
    let requests = heard(&fixture, LAUNCH_EVENT);
    let request = json!({ "folder": "C:/work/app", "profileId": "claude" });
    block_on(async {
        let mut browser = fixture.browser().await;
        let closed = browser.call("web_launch_terminal", request.clone()).await;
        assert!(closed.is_err(), "no main window yet");
        tauri::WebviewWindowBuilder::new(&fixture.app, "main", Default::default())
            .build()
            .expect("main window");
        for bad in [
            json!({}),
            json!({ "folder": "  " }),
            json!({ "folder": 3 }),
            json!({ "folder": "a\u{0}b" }),
            json!({ "folder": "x".repeat(5000) }),
            json!({ "folder": "a", "profileId": 3 }),
            json!({ "folder": "a", "profileId": "p".repeat(200) }),
        ] {
            assert!(browser.call("web_launch_terminal", bad).await.is_err());
        }
        browser.ok("web_launch_terminal", request.clone()).await;
        let plain = json!({ "folder": "/work" });
        browser.ok("web_launch_terminal", plain).await;
    });
    assert_eq!(
        *requests.lock().expect("requests"),
        [request, json!({ "folder": "/work", "profileId": null })]
    );
}

async fn refused_upload(browser: &mut Browser, args: Value) -> Value {
    browser.call("web_upload", args).await.expect_err("refused")
}

#[test]
fn an_upload_is_stored_under_a_safe_name_in_the_attachment_folder() {
    let fixture = Fixture::serving();
    let folder = fixture
        .app
        .path()
        .app_local_data_dir()
        .expect("local data")
        .join("attachments");
    let encode = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
    block_on(async {
        let mut browser = fixture.browser().await;
        for (name, stem) in [
            ("../../etc/notes.txt", "notes-"),
            ("C:\\temp\\CON.txt", "_CON-"),
            ("a\u{1}b.log", "ab-"),
        ] {
            let args = json!({ "name": name, "data": encode(b"hello") });
            let path = browser.ok("web_upload", args).await;
            let path = std::path::PathBuf::from(path.as_str().expect("a path"));
            assert_eq!(path.parent(), Some(folder.as_path()));
            let file = path
                .file_name()
                .expect("name")
                .to_string_lossy()
                .into_owned();
            assert!(file.starts_with(stem), "{file}");
            assert_eq!(std::fs::read(&path).expect("stored"), b"hello");
        }
        for bad in [
            json!({ "name": "a", "data": "!!!!" }),
            json!({ "name": "a" }),
            json!({ "data": "aGk=" }),
        ] {
            refused_upload(&mut browser, bad).await;
        }
        // Too long to decode: refused on its length alone, so it need not be base64.
        let long = "!".repeat(MAX_UPLOAD_BYTES.div_ceil(3) * 4 + 1);
        let error = refused_upload(&mut browser, json!({ "name": "a", "data": long })).await;
        assert!(
            error.as_str().is_some_and(|e| e.contains("20 MB")),
            "{error}"
        );
        // The longest encoding that passes can still decode to one byte too many.
        let over = encode(&vec![0; MAX_UPLOAD_BYTES + 1]);
        let error = refused_upload(&mut browser, json!({ "name": "a", "data": over })).await;
        assert!(
            error.as_str().is_some_and(|e| e.contains("20 MB")),
            "{error}"
        );
    });
    let _ = std::fs::remove_dir_all(folder);
}

#[test]
fn agents_outside_omniterm_are_a_browsers_only_while_the_setting_allows_it() {
    let fixture = Fixture::serving();
    let app = fixture.app.handle().clone();
    let allow = |on: bool| {
        crate::settings::save_settings(app.clone(), json!({ "outsideAgentsInBrowser": on }))
    };
    let nobody = json!({ "pid": std::process::id(), "startedAt": 1, "onFrame": { "$channel": 3 } });
    block_on(async {
        let mut before = fixture.browser().await;
        assert!(!before
            .commands
            .iter()
            .any(|cmd| cmd.starts_with("outside_")));
        forbidden(before.call("outside_agents_list", json!({})).await);
        // A browser cannot give itself the permission.
        forbidden(
            before
                .call(
                    "save_settings",
                    json!({ "settings": { "outsideAgentsInBrowser": true } }),
                )
                .await,
        );

        allow(true).await.expect("save");
        let mut browser = fixture.browser().await;
        for cmd in super::outside_agents::COMMANDS {
            assert!(browser.commands.iter().any(|told| told == cmd), "{cmd}");
        }
        // Only a listed agent can be joined, not any process.
        assert!(browser
            .call("outside_agent_attach", nobody.clone())
            .await
            .is_err());
        assert!(browser
            .call("outside_agent_input", json!({ "id": 1, "data": "x" }))
            .await
            .is_err());

        allow(false).await.expect("save");
        forbidden(browser.call("outside_agent_attach", nobody).await);
        forbidden(
            browser
                .call("outside_agent_input", json!({ "id": 1, "data": "x" }))
                .await,
        );
    });
}
