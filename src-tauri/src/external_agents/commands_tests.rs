//! Opening a mirror for a browser, with a stand-in for the helper.

use super::*;
use serde_json::json;

fn stand_in() -> Command {
    let mut command = Command::new(if cfg!(windows) { "ping" } else { "sleep" });
    command.args(if cfg!(windows) {
        &["-n", "60", "127.0.0.1"][..]
    } else {
        &["60"][..]
    });
    command
}

#[test]
fn a_mirror_that_opens_after_the_setting_was_switched_off_is_let_go() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    app.manage(ExternalAgentsState::default());
    let app = app.handle();
    let allow = |on: bool| {
        let patch = json!({ (super::super::BROWSER_SETTING): on });
        tauri::async_runtime::block_on(crate::settings::save_settings(app.clone(), patch))
            .expect("save");
    };
    let browser = || Some("web-1".to_string());
    let state = app.state::<ExternalAgentsState>();

    allow(true);
    let id = open(app, stand_in(), browser(), Box::new(|_| true)).expect("allowed");
    state.input(id, Some("web-1"), "x").expect("open");
    allow(false);
    assert!(state.input(id, Some("web-1"), "x").is_err());

    // The switch came first; this one was on its way.
    let error = open(app, stand_in(), browser(), Box::new(|_| true)).expect_err("refused");
    assert_eq!(error, super::super::BROWSER_REFUSAL);
    assert!(state.input(id + 1, Some("web-1"), "x").is_err());

    let desktop = open(app, stand_in(), None, Box::new(|_| true)).expect("not a browser's");
    state.input(desktop, None, "x").expect("open");
    state.close(desktop, None);
}
