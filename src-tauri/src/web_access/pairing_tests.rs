//! Who may sign a device in by QR code: the main window only, and only for an address another
//! device can open.

use serde_json::json;
use tauri::test::MockRuntime;
use web_server::PairingStatus;

use super::super::test_browser::{block_on, Fixture};
use super::super::{commands, pairing};

#[test]
fn a_loopback_address_gets_no_code() {
    assert!(pairing::opens_elsewhere("https://192.0.2.10:7681"));
    for url in [
        "http://127.0.0.1:7681",
        "https://127.8.9.1:7681",
        "http://localhost:7681",
        "http://0.0.0.0:7681",
        "192.0.2.10",
        "",
    ] {
        assert!(!pairing::opens_elsewhere(url), "{url}");
    }
    let fixture = Fixture::serving();
    let url = format!("http://127.0.0.1:{}", fixture.port);
    let error = pairing::start(fixture.app.handle(), &url).expect_err("loopback");
    assert!(error.contains("other devices"), "{error}");
}

#[test]
fn nothing_is_offered_while_the_server_is_off() {
    let fixture = Fixture::new();
    let app = fixture.app.handle();
    let error = pairing::start(app, "https://192.0.2.10:7681").expect_err("off");
    assert!(error.contains("not running"), "{error}");
    assert_eq!(
        pairing::status(app, 1).expect("status"),
        PairingStatus::Cancelled
    );
    assert_eq!(
        pairing::confirm(app, 1, "000000").expect("confirm"),
        PairingStatus::Cancelled
    );
    pairing::cancel(app, 1).expect("nothing to cancel");
}

#[test]
fn only_the_main_window_can_offer_or_confirm() {
    let fixture = Fixture::serving();
    let built = tauri::WebviewWindowBuilder::new(&fixture.app, "term-1", Default::default())
        .build()
        .expect("window");
    let other = AsRef::<tauri::Webview<MockRuntime>>::as_ref(&built).window();
    let app = fixture.app.handle().clone();
    block_on(async {
        let url = "https://192.0.2.10:7681".to_string();
        let refusals = [
            commands::web_access_pair_start(app.clone(), other.clone(), url)
                .await
                .err(),
            commands::web_access_pair_status(app.clone(), other.clone(), 1)
                .await
                .err(),
            commands::web_access_pair_confirm(app.clone(), other.clone(), 1, "000000".into())
                .await
                .err(),
            commands::web_access_pair_cancel(app.clone(), other.clone(), 1)
                .await
                .err(),
        ];
        for refusal in refusals {
            let message = refusal.expect("refused");
            assert!(message.contains("main window"), "{message}");
        }
    });
}

#[test]
fn a_browser_cannot_reach_the_pairing_commands() {
    let fixture = Fixture::serving();
    block_on(async {
        let mut browser = fixture.browser().await;
        for cmd in [
            "web_access_pair_start",
            "web_access_pair_status",
            "web_access_pair_confirm",
            "web_access_pair_cancel",
        ] {
            assert!(!browser.commands.iter().any(|c| c == cmd), "{cmd}");
            let error = browser.call(cmd, json!({})).await.expect_err("refused");
            assert_eq!(error["kind"], json!("forbidden"), "{cmd}");
        }
    });
}
