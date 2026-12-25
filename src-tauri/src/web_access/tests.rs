//! The switch, the server's life and the stored sign-in settings.

use std::sync::{Mutex, Once};

use app_core::builtin_features::{ENABLED_KEY, WEB_ACCESS};
use serde_json::{json, Value};
use tauri::test::MockRuntime;
use tauri::Manager;

use super::test_browser::{block_on, eventually, Fixture};
use super::*;

#[path = "browser_tests.rs"]
mod browser;
#[path = "open_tests.rs"]
mod open;
#[path = "pairing_tests.rs"]
mod pairing_flow;
#[path = "terminal_tests.rs"]
mod terminal;

fn status_of(fixture: &Fixture) -> Value {
    serde_json::to_value(status(fixture.app.handle()).expect("status")).expect("json")
}

fn settings_file(fixture: &Fixture) -> String {
    let dir = fixture.app.path().app_data_dir().expect("app data dir");
    std::fs::read_to_string(dir.join("settings.json")).unwrap_or_default()
}

fn switch_from_plugins(fixture: &Fixture, enabled: bool) -> Result<Value, String> {
    crate::plugin_commands::omni_plugin_set_enabled(
        fixture.app.handle().clone(),
        WEB_ACCESS.to_string(),
        enabled,
    )
}

#[test]
fn it_is_off_by_default_and_nothing_listens() {
    let fixture = Fixture::new();
    let status = status_of(&fixture);
    assert_eq!(status["enabled"], json!(false));
    assert_eq!(status["running"], json!(false));
    assert_eq!(status["configured"], json!(false));
    assert_eq!(status["port"], json!(7681));
    assert_eq!(
        (status["urls"].clone(), status["clients"].clone()),
        (json!([]), json!([]))
    );
    // Credentials alone do not start it.
    let request = fixture.request(Some(fixture.password.clone()), fixture.port);
    save(fixture.app.handle(), request).expect("save");
    setup(fixture.app.handle(), fixture.ide.clone(), false);
    assert!(!block_on(fixture.port_is_open()));
}

#[test]
fn switching_off_closes_the_port_and_disconnects_every_browser() {
    let fixture = Fixture::serving();
    let status = status_of(&fixture);
    assert_eq!(status["running"], json!(true));
    assert_eq!(
        status["urls"],
        json!([format!("http://127.0.0.1:{}", fixture.port)])
    );
    block_on(async {
        let mut first = fixture.browser().await;
        let mut second = fixture.browser().await;
        eventually("both are listed", || {
            status_of(&fixture)["clients"].as_array().map(Vec::len) == Some(2)
        })
        .await;
        let client = status_of(&fixture)["clients"][0].clone();
        assert_eq!(client["address"], json!("127.0.0.1"));
        assert!(client["since"].as_u64().is_some_and(|ms| ms > 1_000_000));

        switch_from_plugins(&fixture, false).expect("switch off");
        first.until(|b| b.closed.is_some()).await;
        second.until(|b| b.closed.is_some()).await;
        assert_eq!((first.closed, second.closed), (Some(4403), Some(4403)));
        assert!(!fixture.port_is_open().await);
        eventually("both are released", || {
            fixture.ide.left.lock().expect("left").len() == 2
        })
        .await;
        assert!(fixture.state().hub.is_empty());
    });
    let status = status_of(&fixture);
    assert_eq!(
        (status["enabled"].clone(), status["running"].clone()),
        (json!(false), json!(false))
    );
}

#[test]
fn without_credentials_switching_on_fails_and_it_stays_off() {
    let fixture = Fixture::new();
    let error = switch_from_plugins(&fixture, true).expect_err("not configured");
    assert!(error.contains("username and a password"), "{error}");
    assert_eq!(status_of(&fixture)["enabled"], json!(false));
    let error = save(fixture.app.handle(), fixture.request(None, fixture.port))
        .expect_err("no password to keep");
    assert!(error.contains("password"), "{error}");
}

#[test]
fn a_busy_port_is_reported_and_leaves_the_switch_as_it_was() {
    let fixture = Fixture::new();
    let taken = std::net::TcpListener::bind(("127.0.0.1", fixture.port)).expect("take the port");
    let request = fixture.request(Some(fixture.password.clone()), fixture.port);
    save(fixture.app.handle(), request).expect("saving while off does not listen");
    let error = switch_from_plugins(&fixture, true).expect_err("the port is taken");
    assert!(error.contains("in use"), "{error}");
    assert_eq!(status_of(&fixture)["enabled"], json!(false));

    // At app start the switch stays on and the status says why nothing listens.
    write_switch(fixture.app.handle(), true).expect("stored on");
    setup(fixture.app.handle(), fixture.ide.clone(), false);
    let status = status_of(&fixture);
    assert_eq!(
        (status["enabled"].clone(), status["running"].clone()),
        (json!(true), json!(false))
    );
    assert!(status["error"]
        .as_str()
        .is_some_and(|e| e.contains("in use")));

    // Saving another port starts it and clears the reason.
    drop(taken);
    let free = fixture.request(None, fixture.port);
    let saved = save(fixture.app.handle(), free).expect("save");
    assert!(saved.running);
    assert_eq!(saved.error, None);
    assert!(block_on(fixture.port_is_open()));
}

#[test]
fn saving_restarts_a_running_server_and_keeps_the_password() {
    let fixture = Fixture::serving();
    block_on(async {
        let mut before = fixture.browser().await;
        let request = fixture.request(None, fixture.port);
        assert!(save(fixture.app.handle(), request).expect("save").running);
        before.until(|b| b.closed.is_some()).await;
        // The old password still signs in.
        fixture.browser().await.leave().await;
        sign_out_all(fixture.app.handle()).expect("sign out");
    });
    let invalid = SaveRequest {
        username: "  ".to_string(),
        password: None,
        port: fixture.port,
        network: false,
    };
    assert!(save(fixture.app.handle(), invalid).is_err());
    assert!(save(fixture.app.handle(), fixture.request(None, 0)).is_err());
    let short = fixture.request(Some("short".to_string()), fixture.port);
    assert!(save(fixture.app.handle(), short).is_err());
}

#[test]
fn sign_out_all_closes_the_browsers() {
    let fixture = Fixture::serving();
    block_on(async {
        let mut browser = fixture.browser().await;
        sign_out_all(fixture.app.handle()).expect("sign out");
        browser.until(|b| b.closed.is_some()).await;
        assert_eq!(browser.closed, Some(4401));
    });
}

#[test]
fn the_coverage_run_never_listens_and_nothing_starts_after_exit() {
    let fixture = Fixture::new();
    let request = fixture.request(Some(fixture.password.clone()), fixture.port);
    save(fixture.app.handle(), request).expect("save");
    write_switch(fixture.app.handle(), true).expect("stored on");
    setup(fixture.app.handle(), fixture.ide.clone(), true);
    assert!(!block_on(fixture.port_is_open()));

    setup(fixture.app.handle(), fixture.ide.clone(), false);
    assert!(block_on(fixture.port_is_open()));
    shutdown(fixture.app.handle());
    assert!(!block_on(fixture.port_is_open()));
    assert!(switch(fixture.app.handle(), true).is_err());
    assert!(!block_on(fixture.port_is_open()));
}

#[test]
fn rapid_switching_and_saving_end_in_one_consistent_state() {
    let fixture = Fixture::serving();
    std::thread::scope(|scope| {
        for round in 0..6 {
            let app = fixture.app.handle().clone();
            let request = fixture.request(None, fixture.port);
            scope.spawn(move || match round % 3 {
                0 => drop(switch(&app, false)),
                1 => drop(switch(&app, true)),
                _ => drop(save(&app, request)),
            });
        }
    });
    let status = status_of(&fixture);
    assert_eq!(status["enabled"], status["running"], "{status}");
    switch(fixture.app.handle(), false).expect("off");
    assert!(!block_on(fixture.port_is_open()));
}

/// Keeps what the crate and the server log, except the WebSocket library's, which `lib.rs` caps.
struct Capture(Mutex<String>);

impl log::Log for Capture {
    fn enabled(&self, metadata: &log::Metadata<'_>) -> bool {
        !metadata.target().starts_with("tungstenite")
            && !metadata.target().starts_with("tokio_tungstenite")
    }

    fn log(&self, record: &log::Record<'_>) {
        if self.enabled(record.metadata()) {
            let mut text = self.0.lock().expect("log");
            text.push_str(&format!("{} {}\n", record.target(), record.args()));
        }
    }

    fn flush(&self) {}
}

static LOGGED: Capture = Capture(Mutex::new(String::new()));

fn capture_log() {
    static INSTALL: Once = Once::new();
    INSTALL.call_once(|| {
        log::set_logger(&LOGGED).expect("no other test installs a logger");
        log::set_max_level(log::LevelFilter::Trace);
    });
}

#[test]
fn neither_the_status_the_settings_nor_the_log_ever_hold_the_password_or_its_hash() {
    capture_log();
    let fixture = Fixture::serving();
    let dir = fixture.app.path().app_data_dir().expect("app data dir");
    let stored: Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join("web-access.json")).expect("the sign-in file"),
    )
    .expect("json");
    let hash = stored["passwordHash"].as_str().expect("a hash").to_string();
    assert!(hash.starts_with("$argon2id$"), "{hash}");
    let status = block_on(async {
        let mut browser = fixture.browser().await;
        let settings = browser.ok("get_settings", json!({})).await;
        let status = status_of(&fixture);
        browser.leave().await;
        format!("{status}{settings}")
    });
    let log = LOGGED.0.lock().expect("log").clone();
    assert!(log.contains("web access"), "nothing was logged");
    for text in [status, settings_file(&fixture), log] {
        assert!(!text.contains(&fixture.password));
        assert!(!text.contains(&hash));
        assert!(!text.contains("$argon2"));
    }
}

#[test]
fn the_settings_commands_answer_the_main_window_only() {
    let fixture = Fixture::new();
    let window = |label: &str| {
        let built = tauri::WebviewWindowBuilder::new(&fixture.app, label, Default::default())
            .build()
            .expect("window");
        AsRef::<tauri::Webview<MockRuntime>>::as_ref(&built).window()
    };
    let (main, other) = (window("main"), window("term-1"));
    let app = fixture.app.handle().clone();
    block_on(async {
        assert!(commands::web_access_status(app.clone(), main.clone())
            .await
            .is_ok());
        let saved = commands::web_access_save(
            app.clone(),
            main.clone(),
            "test-user".to_string(),
            Some(fixture.password.clone()),
            fixture.port,
            false,
        )
        .await
        .expect("save from the main window");
        assert!(saved.configured);
        assert!(commands::web_access_sign_out_all(app.clone(), main)
            .await
            .is_ok());
        assert!(commands::web_access_status(app.clone(), other.clone())
            .await
            .is_err());
        assert!(
            commands::web_access_sign_out_all(app.clone(), other.clone())
                .await
                .is_err()
        );
        let refused = commands::web_access_save(app, other, "x".into(), None, 1, false).await;
        assert!(refused.is_err());
    });
}

#[test]
fn the_renderer_and_an_import_cannot_switch_it_on() {
    let fixture = Fixture::new();
    let app = fixture.app.handle().clone();
    let on = json!({ ENABLED_KEY: [WEB_ACCESS] });
    block_on(async {
        crate::settings::save_settings(app.clone(), on.clone())
            .await
            .expect("save");
        assert!(!is_on(&app));
        for strategy in ["merge", "replace"] {
            let envelope = json!({ "version": 1, "sections": { "appSettings": on } });
            crate::settings_transfer::import_settings(app.clone(), envelope, strategy.to_string())
                .await
                .expect("import");
            assert!(!is_on(&app), "{strategy}");
        }
        // An import replacing every setting keeps the switch the user set.
        write_switch(&app, true).expect("stored on");
        let envelope = json!({ "version": 1, "sections": { "appSettings": { "fontSize": 9 } } });
        crate::settings_transfer::import_settings(app.clone(), envelope, "replace".to_string())
            .await
            .expect("import");
        assert!(is_on(&app));
    });
}
