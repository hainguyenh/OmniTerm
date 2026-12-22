use serde_json::json;
use tauri::Manager;

use super::*;
use crate::settings::defaults;

fn fresh_app() -> tauri::App<tauri::test::MockRuntime> {
    let app = crate::test_support::mock_app();
    app.manage(AlwaysAwakeState::new());
    write_settings_raw(app.handle(), defaults()).expect("reset the settings");
    app
}

#[test]
fn every_feature_is_listed_and_only_web_access_starts_off() {
    let _guard = crate::test_support::lock();
    let app = fresh_app();
    let rows = descriptors(app.handle());
    let ids: Vec<&str> = rows.iter().filter_map(|row| row["id"].as_str()).collect();
    assert_eq!(
        ids,
        [
            features::AGENT_QUOTA,
            features::ALWAYS_AWAKE,
            features::WEB_ACCESS
        ]
    );
    for row in &rows {
        assert_eq!(row["source"], json!("bundled"));
        assert_eq!(row["enabled"], json!(row["id"] != features::WEB_ACCESS));
    }
    assert!(is_enabled(app.handle(), features::AGENT_QUOTA));
    assert!(!is_enabled(app.handle(), features::WEB_ACCESS));
}

#[test]
fn web_access_stays_off_until_its_server_can_start() {
    let _guard = crate::test_support::lock();
    let app = fresh_app();
    app.manage(crate::web_access::WebAccessState::default());
    let sign_in = app.path().app_data_dir().expect("app data dir");
    let _ = std::fs::remove_file(sign_in.join("web-access.json"));
    let error = set_enabled(app.handle(), features::WEB_ACCESS, true).expect_err("not set up");
    assert!(error.contains("password"), "{error}");
    assert!(!is_enabled(app.handle(), features::WEB_ACCESS));
    let row = set_enabled(app.handle(), features::WEB_ACCESS, false)
        .expect("saved")
        .expect("a built-in feature");
    assert_eq!(row["enabled"], json!(false));
}

#[test]
fn switching_a_feature_persists_it_and_stops_always_awake_at_once() {
    let _guard = crate::test_support::lock();
    let app = fresh_app();
    let row = set_enabled(app.handle(), features::ALWAYS_AWAKE, false)
        .expect("saved")
        .expect("a built-in feature");
    assert_eq!(
        (row["id"].clone(), row["enabled"].clone()),
        (json!(features::ALWAYS_AWAKE), json!(false))
    );
    assert!(!is_enabled(app.handle(), features::ALWAYS_AWAKE));
    assert!(is_enabled(app.handle(), features::AGENT_QUOTA));
    assert!(!app.state::<AlwaysAwakeState>().feature_enabled());
    set_enabled(app.handle(), features::ALWAYS_AWAKE, true).expect("saved");
    assert!(is_enabled(app.handle(), features::ALWAYS_AWAKE));
    assert!(app.state::<AlwaysAwakeState>().feature_enabled());
}

#[test]
fn leaves_node_plugin_ids_to_the_plugin_host() {
    let _guard = crate::test_support::lock();
    let app = fresh_app();
    assert_eq!(
        set_enabled(app.handle(), "acme.unknown", false).expect("no error"),
        None
    );
}

#[test]
fn switching_always_awake_without_its_native_state_still_persists_the_choice() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    write_settings_raw(app.handle(), defaults()).expect("reset the settings");
    assert!(app.try_state::<AlwaysAwakeState>().is_none());

    let row = set_enabled(app.handle(), features::ALWAYS_AWAKE, false)
        .expect("saved")
        .expect("a built-in feature row");
    assert_eq!(row["enabled"], json!(false));
    assert!(!is_enabled(app.handle(), features::ALWAYS_AWAKE));
    set_enabled(app.handle(), features::ALWAYS_AWAKE, true).expect("restored");
}
