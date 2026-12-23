//! Where Web Access keeps its sign-in settings, and what a browser sees of the app's settings.

use std::path::PathBuf;

use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, Runtime};
use web_server::ConfigStore;

/// `web-access.json` and the certificate, in the app data folder. Not the app settings: those are
/// read by every window and travel in exports.
pub(super) struct Store {
    pub(super) config: ConfigStore,
    pub(super) tls_dir: PathBuf,
}

impl Store {
    pub(super) fn of<R: Runtime>(app: &AppHandle<R>) -> Result<Self, String> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|error| format!("Failed to get app data dir: {error}"))?;
        Ok(Self {
            config: ConfigStore::new(dir.clone()),
            tls_dir: dir.join("web-access-tls"),
        })
    }
}

/// The settings the reused screens read for looks and terminal behaviour. A list, so that a new
/// setting stays on the desktop until it is added here.
const BROWSER_KEYS: [&str; 21] = [
    "themeId",
    "themeChoice",
    "darkMode",
    "fontSize",
    "smartColors",
    "perConn",
    "split2Style",
    "split3Style",
    "splitRatios",
    "maxOpenFileMb",
    "excludedViewableExts",
    "shiftEnter",
    "ctrlEnter",
    "shortcuts",
    "editorShortcuts",
    "editorShortcutsDisabled",
    "terminalCtrlC",
    "terminalLook",
    "largePaste",
    "skipTerminalCloseConfirm",
    "gitUtilEnabled",
];

pub(super) fn for_browser(settings: &Value) -> Value {
    let shown: Map<String, Value> = BROWSER_KEYS
        .iter()
        .filter_map(|key| Some(((*key).to_string(), settings.get(*key)?.clone())))
        .collect();
    Value::Object(shown)
}
