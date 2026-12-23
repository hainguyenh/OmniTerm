//! Desktop side of the built-in features (Agent Quota, Always Awake, Web Access): their on/off
//! state lives in the app settings (`app_core::builtin_features`), and they appear in the plugin
//! list so the Plugins dialog can switch them.

use app_core::builtin_features as features;
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime};

use crate::always_awake::AlwaysAwakeState;
use crate::settings::{merge_shallow, read_settings, write_settings_raw};

pub(crate) fn is_enabled<R: Runtime>(app: &AppHandle<R>, id: &str) -> bool {
    features::is_enabled(&read_settings(app), id)
}

/// Whether Agent Quota is doing any work: the feature is on and so is its own master switch.
pub(crate) fn agent_quota_active<R: Runtime>(app: &AppHandle<R>) -> bool {
    features::agent_quota_active(&read_settings(app))
}

/// The built-in features as plugin-list rows.
pub(crate) fn descriptors<R: Runtime>(app: &AppHandle<R>) -> Vec<Value> {
    features::descriptors(&read_settings(app), &app.package_info().version.to_string())
}

/// Switch a built-in feature; `Ok(None)` when `id` is not one. Web Access stays off, with the
/// reason as the error, when its server cannot start.
pub(crate) fn set_enabled<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    enabled: bool,
) -> Result<Option<Value>, String> {
    let settings = read_settings(app);
    let Some(patch) = features::enabled_patch(&settings, id, enabled) else {
        return Ok(None);
    };
    let merged = if id == features::WEB_ACCESS {
        // Its switch starts and stops a server, so it writes the setting itself, in turn.
        crate::web_access::switch(app, enabled)?;
        read_settings(app)
    } else {
        let merged = merge_shallow(&settings, &patch);
        write_settings_raw(app, merged.clone())?;
        merged
    };
    if id == features::ALWAYS_AWAKE {
        if let Some(state) = app.try_state::<AlwaysAwakeState>() {
            state.set_feature_enabled(enabled);
        }
    }
    let version = app.package_info().version.to_string();
    Ok(features::descriptors(&merged, &version)
        .into_iter()
        .find(|row| row["id"] == id))
}

#[cfg(test)]
#[path = "builtin_features_tests.rs"]
mod tests;
