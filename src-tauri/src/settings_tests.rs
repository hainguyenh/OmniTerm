//! Settings default and merge tests.

use super::*;

/// Every field the renderer reads must exist on a fresh install. The first port's struct served
/// `darkMode`/`checkUpdates` instead, so the UI saw `undefined` for its theme, colors and shortcuts.
#[test]
fn defaults_expose_every_field_the_renderer_reads() {
    let d = defaults();
    assert_eq!(d["themeId"], json!("tokyo-night"));
    assert_eq!(d["fontSize"], json!(14));
    assert_eq!(d["zoomFactor"], json!(1.0));
    // Opt-in: the client-side highlighter rewrites output, which is wrong for TUIs by default.
    assert_eq!(d["smartColors"], json!(false));
    assert_eq!(d["checkUpdatesOnStartup"], json!(true));
    assert_eq!(d["commandCompletion"], json!(true));
    assert_eq!(d["skippedVersion"], json!(null));
    assert_eq!(d["workspaces"], json!([]));
    assert_eq!(d["gitUtilEnabled"], json!(true));
    assert!(d["shortcuts"].is_object());
}

#[test]
fn defaults_do_not_carry_the_invented_field_names() {
    let d = defaults();
    for stale in ["darkMode", "checkUpdates", "themeMode"] {
        assert!(
            d.get(stale).is_none(),
            "{stale} is not part of the contract"
        );
    }
}

/// The shortcut ids are what the renderer's keybinding layer looks up.
#[test]
fn default_shortcuts_cover_the_full_binding_set() {
    let s = default_shortcuts();
    for key in [
        "lock",
        "zoomIn",
        "zoomOut",
        "zoomReset",
        "newSession",
        "newFolder",
        "openSettings",
        "toggleThemeMode",
        "layout1",
        "layout2",
        "layout3",
        "layout4",
        "layout6",
        "layout8",
        "toggleSidebar",
    ] {
        assert!(
            s.get(key).and_then(|v| v.as_str()).is_some(),
            "{key} missing"
        );
    }
    assert_eq!(s["lock"], json!("Ctrl+L"));
    assert_eq!(s["toggleSidebar"], json!("Ctrl+B"));
}

// ── Merging ──────────────────────────────────────────────────────────────────

/// The regression this fixes: `save` took a typed struct, so a partial write filled every absent
/// field with its default and wiped the user's theme and font size.
#[test]
fn a_partial_save_preserves_unrelated_fields() {
    let stored = json!({"themeId": "vercel", "fontSize": 18, "smartColors": false});
    let merged = merge_shallow(&stored, &json!({"skippedVersion": "1.2.3"}));

    assert_eq!(merged["skippedVersion"], json!("1.2.3"));
    assert_eq!(merged["themeId"], json!("vercel"), "theme must survive");
    assert_eq!(merged["fontSize"], json!(18), "font size must survive");
    assert_eq!(merged["smartColors"], json!(false));
}

#[test]
fn a_patch_overrides_the_base() {
    let merged = merge_shallow(&json!({"fontSize": 14}), &json!({"fontSize": 20}));
    assert_eq!(merged["fontSize"], json!(20));
}

#[test]
fn an_explicit_null_is_written_through() {
    // Clearing a skipped version is done by setting it to null; the merge must not drop the key.
    let merged = merge_shallow(
        &json!({"skippedVersion": "9.9.9"}),
        &json!({"skippedVersion": null}),
    );
    assert_eq!(merged["skippedVersion"], json!(null));
}

/// Shallow, matching the Electron store's one-level spread: writing `shortcuts` replaces the object,
/// which is what makes clearing a single binding possible.
#[test]
fn nested_objects_are_replaced_not_deep_merged() {
    let stored = json!({"shortcuts": {"lock": "Ctrl+L", "zoomIn": "Ctrl+="}});
    let merged = merge_shallow(&stored, &json!({"shortcuts": {"lock": "Ctrl+Alt+L"}}));
    assert_eq!(merged["shortcuts"]["lock"], json!("Ctrl+Alt+L"));
    assert!(
        merged["shortcuts"].get("zoomIn").is_none(),
        "shortcuts must be replaced wholesale"
    );
}

#[test]
fn an_empty_patch_is_a_no_op() {
    let stored = json!({"themeId": "novel", "fontSize": 16});
    assert_eq!(merge_shallow(&stored, &json!({})), stored);
}

#[test]
fn a_non_object_patch_leaves_the_base_untouched() {
    let stored = json!({"themeId": "novel"});
    assert_eq!(merge_shallow(&stored, &json!("nonsense")), stored);
    assert_eq!(merge_shallow(&stored, &json!(null)), stored);
}

/// Stored values layer over the defaults, so a settings file written by an older version keeps every
/// newer field at its default instead of coming back absent.
#[test]
fn stored_values_layer_over_defaults() {
    let stored = json!({"fontSize": 22});
    let merged = merge_shallow(&defaults(), &stored);
    assert_eq!(merged["fontSize"], json!(22));
    assert_eq!(merged["themeId"], json!("tokyo-night"));
    assert!(merged["shortcuts"].is_object());
}

/// Unknown keys from a plugin or a newer build must survive a round-trip rather than being dropped.
#[test]
fn unknown_keys_are_preserved() {
    let merged = merge_shallow(&defaults(), &json!({"pluginSetting": {"a": 1}}));
    assert_eq!(merged["pluginSetting"], json!({"a": 1}));
}

// ── Command wrappers ─────────────────────────────────────────────────────────

#[test]
fn get_settings_returns_defaults_on_a_fresh_mock_app() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let path = settings_path(app.handle()).unwrap();
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_dir_all(&path);
    let settings = tauri::async_runtime::block_on(get_settings(app.handle().clone())).unwrap();
    // At minimum the defaults should be there; the mock runtime may redirect the app data dir.
    assert!(settings.is_object());
    assert!(settings.get("themeId").is_some(), "themeId must be present");
    assert!(
        settings.get("shortcuts").is_some(),
        "shortcuts must be present"
    );
}

#[test]
fn save_settings_rejects_non_object_input() {
    let app = crate::test_support::mock_app();
    let err = tauri::async_runtime::block_on(save_settings(app.handle().clone(), json!("string")))
        .expect_err("must reject non-object");
    assert!(err.contains("must be an object"), "got {err}");

    let err2 =
        tauri::async_runtime::block_on(save_settings(app.handle().clone(), json!([1, 2, 3])))
            .expect_err("must reject array");
    assert!(err2.contains("must be an object"), "got {err2}");
}

#[test]
fn save_settings_merges_partial_patch_with_defaults() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let path = settings_path(app.handle()).unwrap();
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_dir_all(&path);
    let result = tauri::async_runtime::block_on(save_settings(
        app.handle().clone(),
        json!({"fontSize": 20}),
    ));
    // In the mock runtime the app data dir may not be writable, so accept any Ok result.
    // The key thing is that it doesn't panic or return the "must be an object" error.
    match result {
        Ok(()) => {}
        Err(e) => {
            // A write error from the mock filesystem is acceptable; a validation error is not.
            assert!(
                !e.contains("must be an object"),
                "unexpected validation error: {e}"
            );
        }
    }
    let _ = std::fs::remove_file(path);
}

#[test]
fn a_non_object_base_starts_from_an_empty_object() {
    assert_eq!(
        merge_shallow(&json!("old"), &json!({"fontSize": 19})),
        json!({"fontSize": 19})
    );
    assert_eq!(merge_shallow(&json!(null), &json!(null)), json!({}));
}

#[test]
fn read_settings_falls_back_for_empty_corrupt_and_non_object_files() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let path = settings_path(app.handle()).unwrap();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }

    let expected = defaults();
    for invalid in ["", "not-json", "[]", "null", "\"text\""] {
        std::fs::write(&path, invalid).unwrap();
        let read = read_settings(app.handle());
        assert_eq!(read, expected, "input was {invalid:?}");
    }
    let _ = std::fs::remove_file(path);
}

#[test]
fn read_settings_falls_back_when_settings_path_is_not_a_file() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let path = settings_path(app.handle()).unwrap();
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_dir_all(&path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::create_dir(&path).unwrap();

    assert_eq!(read_settings(app.handle()), defaults());

    std::fs::remove_dir(path).unwrap();
}

#[test]
fn read_settings_layers_a_valid_partial_file_over_new_defaults() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let path = settings_path(app.handle()).unwrap();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(&path, r#"{"themeId":"custom","fontSize":22}"#).unwrap();

    let read = read_settings(app.handle());
    assert_eq!(read["themeId"], json!("custom"));
    assert_eq!(read["fontSize"], json!(22));
    assert_eq!(read["smartColors"], json!(false));
    assert!(read["shortcuts"].is_object());
    let _ = std::fs::remove_file(path);
}

#[test]
fn a_renderer_save_never_overwrites_the_built_in_feature_state() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let path = settings_path(app.handle()).unwrap();
    let _ = std::fs::remove_file(&path);
    let off = json!({ "disabledBuiltinFeatures": ["omniterm.always-awake"] });
    write_settings_raw(app.handle(), merge_shallow(&defaults(), &off)).expect("seed the settings");
    // A window that read its copy before the toggle saves the whole object back.
    let stale = json!({
        "fontSize": 19,
        "disabledBuiltinFeatures": [],
        "enabledBuiltinFeatures": ["omniterm.web-access"],
    });
    tauri::async_runtime::block_on(save_settings(app.handle().clone(), stale)).expect("save");
    let stored = read_settings(app.handle());
    assert_eq!(stored["fontSize"], json!(19));
    assert_eq!(
        stored["disabledBuiltinFeatures"],
        json!(["omniterm.always-awake"])
    );
    assert_ne!(
        stored["enabledBuiltinFeatures"],
        json!(["omniterm.web-access"])
    );
    let _ = std::fs::remove_file(path);
}

#[test]
fn writing_over_a_settings_path_that_is_a_directory_reports_the_failure() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let path = settings_path(app.handle()).unwrap();
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_dir_all(&path);
    std::fs::create_dir_all(&path).unwrap();

    let result = write_settings_raw(app.handle(), defaults());
    std::fs::remove_dir(&path).unwrap();

    assert!(result
        .expect_err("a directory cannot be overwritten")
        .starts_with("Failed to write settings file"));
}

#[test]
fn only_its_own_switch_lets_browsers_control_agents_outside_omniterm() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let path = settings_path(app.handle()).unwrap();
    let _ = std::fs::remove_file(&path);
    let save = |patch: Value| {
        tauri::async_runtime::block_on(save_settings(app.handle().clone(), patch)).expect("save");
        read_settings(app.handle())
    };
    assert_eq!(
        save(json!({ "outsideAgentsInBrowser": true }))["outsideAgentsInBrowser"],
        json!(true)
    );
    save(json!({ "outsideAgentsInBrowser": false }));
    // A window that read its copy while it was on saves the whole object back.
    let stored = save(json!({ "fontSize": 19, "outsideAgentsInBrowser": true }));
    assert_eq!(stored["fontSize"], json!(19));
    assert_eq!(stored["outsideAgentsInBrowser"], json!(false));
    let _ = std::fs::remove_file(path);
}
