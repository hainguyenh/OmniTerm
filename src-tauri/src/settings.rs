//! App settings persistence.
//!
//! Ports electron/core/settings.ts + the `settings:get` / `settings:save` handlers.
//!
//! Settings are handled as raw JSON rather than a typed struct, for two reasons the first port ran
//! into by modeling them as one:
//!
//!   * The field names and defaults are a contract with the renderer. The struct invented
//!     `darkMode`, `checkUpdates` and a different set of shortcut keys, so a fresh install served a
//!     settings object in which nothing the UI reads (`themeId`, `smartColors`,
//!     `checkUpdatesOnStartup`, `shortcuts.lock`, …) existed.
//!   * `save` is a PARTIAL merge. The renderer and the updater each write a subset of fields; a
//!     typed round-trip fills every absent field with its default, so saving `{skippedVersion}`
//!     silently reset the user's theme and font size.

use serde_json::{json, Map, Value};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, Runtime};

#[cfg(test)]
#[path = "settings_tests.rs"]
mod tests;

/// Default keybindings. Must stay in step with `DEFAULT_SHORTCUTS` in electron/core/settings.ts.
pub fn default_shortcuts() -> Value {
    json!({
        "lock": "Ctrl+L",
        "zoomIn": "Ctrl+=",
        "zoomOut": "Ctrl+-",
        "zoomReset": "Ctrl+0",
        "newSession": "Ctrl+N",
        "newFolder": "Ctrl+Shift+N",
        "openSettings": "Ctrl+,",
        "toggleThemeMode": "Ctrl+/",
        "layout1": "Ctrl+1",
        "layout2": "Ctrl+2",
        "layout3": "Ctrl+3",
        "layout4": "Ctrl+4",
        "layout6": "Ctrl+6",
        "layout8": "Ctrl+8",
        "toggleSidebar": "Ctrl+B"
    })
}

/// Default settings. Must stay in step with `DEFAULTS` in electron/core/settings.ts.
pub fn defaults() -> Value {
    json!({
        "themeId": "tokyo-night",
        "fontSize": 14,
        "zoomFactor": 1.0,
        // Off by default: the client-side highlighter injects SGR codes into the output stream, which
        // is wrong for anything that paints its own screen. It now detects main-screen TUIs and
        // suspends itself (see highlighter.ts), but opt-in is the safer default for a fresh install —
        // existing installs keep whatever they already saved, since `save` writes every field.
        "smartColors": false,
        "checkUpdatesOnStartup": true,
        // Shell inline prediction (PowerShell's PSReadLine). On by default so completion works out
        // of the box; a Windows IME that repeats typed text (see windowsIme.ts) is the one known
        // reason to turn it off — see the description shown next to this toggle in GeneralSettings.
        "commandCompletion": true,
        "skippedVersion": null,
        // Cap on what the built-in viewer/editor will open or save, in whole MB. 1 MB covers every
        // script and config file this app manages; a user who wants to read a large log raises it.
        // `safepath::clamp_max_bytes` enforces the supported range at the point of use, so a
        // hand-edited or legacy value here cannot turn into an unbounded read.
        "maxOpenFileMb": 1,
        // Extensions the user has chosen to hide from the viewer, on top of the fixed
        // `safepath::VIEW_DENY_EXTS` gate (which this list can never widen — see GeneralSettings.tsx).
        "excludedViewableExts": [],
        "shortcuts": default_shortcuts(),
        // What Shift+Enter / Ctrl+Enter send in a terminal — 'esc-cr' | 'lf' | 'off'. xterm collapses
        // both to a bare CR on its own, so an AI agent cannot tell them from a plain Enter without
        // these. ESC+CR is what Claude Code's `/terminal-setup` configures elsewhere, so agents
        // already recognise it; Ctrl+Enter gets a literal newline as the useful second option.
        "shiftEnter": "esc-cr",
        "ctrlEnter": "lf",
        "workspaces": [],
        "gitUtilEnabled": true,
        // Whether a browser signed in to Web Access may control agents started outside OmniTerm.
        "outsideAgentsInBrowser": false,
    })
}

/// Shallow merge of `patch` over `base`, matching JavaScript's `{ ...base, ...patch }`.
///
/// Shallow on purpose: the Electron store spreads one level, so writing a `shortcuts` object replaces
/// it wholesale rather than merging key by key. Deep-merging here would make it impossible to clear
/// a single binding.
pub fn merge_shallow(base: &Value, patch: &Value) -> Value {
    let mut out: Map<String, Value> = base.as_object().cloned().unwrap_or_default();
    if let Some(patch) = patch.as_object() {
        for (key, value) in patch {
            out.insert(key.clone(), value.clone());
        }
    }
    Value::Object(out)
}

fn settings_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {e}"))?;
    Ok(dir.join("settings.json"))
}

/// Read stored settings layered over the defaults. An unreadable or corrupt file yields the defaults
/// rather than an error — the same fallback the Electron store used. Losing a preference is
/// recoverable; refusing to start is not.
pub fn read_settings<R: Runtime>(app: &AppHandle<R>) -> Value {
    let stored = settings_path(app)
        .ok()
        .filter(|p| p.exists())
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .filter(|v| v.is_object());

    match stored {
        Some(stored) => merge_shallow(&defaults(), &stored),
        None => defaults(),
    }
}

#[tauri::command]
pub async fn get_settings<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    Ok(read_settings(&app))
}

/// Merge a partial settings object into what is stored.
#[tauri::command]
pub async fn save_settings<R: Runtime>(app: AppHandle<R>, settings: Value) -> Result<(), String> {
    if !settings.is_object() {
        return Err("Settings must be an object.".to_string());
    }
    // The built-in features' on/off state is written only by the Plugins dialog's own command: a
    // window saving a stale whole-settings copy must not switch a feature back.
    let mut settings = settings;
    app_core::builtin_features::strip_patch(&mut settings);
    // Nor let browsers at the agents outside OmniTerm again: its switch saves that key alone.
    if let Some(patch) = settings.as_object_mut().filter(|patch| patch.len() > 1) {
        patch.remove(crate::external_agents::BROWSER_SETTING);
    }

    let merged = merge_shallow(&read_settings(&app), &settings);
    write_settings_raw(&app, merged)
}

/// Overwrite the stored settings file wholesale and broadcast the change.
///
/// Only transfer/import paths call this directly; the renderer's `save_settings` merges instead,
/// because renderer patches are partial by contract (see the module doc above).
pub fn write_settings_raw<R: Runtime>(app: &AppHandle<R>, merged: Value) -> Result<(), String> {
    let path = settings_path(app)?;
    if let Some(parent) = path.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create settings directory: {e}"))?;
        }
    }
    let contents = serde_json::to_string_pretty(&merged)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    fs::write(&path, contents).map_err(|e| format!("Failed to write settings file: {e}"))?;
    // Broadcast so every window (main + popped-out terminals) re-reads. The detached window saves
    // the connection's appearance from its own copy of the settings; without this broadcast the
    // main window would only converge on re-attach.
    let _ = app.emit("settings:changed", &merged);
    // However the setting was switched off (an import too), browsers lose the terminals they hold.
    if !crate::external_agents::browser_allowed(app) {
        if let Some(state) = app.try_state::<crate::external_agents::ExternalAgentsState>() {
            state.close_browsers();
        }
    }
    Ok(())
}
