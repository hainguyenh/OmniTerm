//! Agents running in terminals OmniTerm did not start: finding them, and showing and typing into
//! such a terminal without touching the agent's process.
//!
//! Nothing here stops, suspends or restarts an agent. A mirror is a helper process
//! (`omniterm --console-mirror`, see `console_host.rs`) attached to the agent's console, because a
//! process can be attached to one console only. Closing the mirror ends the helper and nothing else.

pub mod commands;
// Only the Windows console host uses these; their tests run everywhere.
#[cfg(any(windows, test))]
mod console_frame;
mod console_host;
#[cfg(any(windows, test))]
mod console_keys;
mod mirror;
mod scan;
mod transcript;

pub use console_host::run as run_console_mirror;
pub use mirror::ExternalAgentsState;

/// Selects the helper mode in `main.rs`: `--console-mirror <pid> <start time>`.
pub const MIRROR_FLAG: &str = "--console-mirror";

/// The setting that lets a signed-in browser list and control these agents. Off by default.
pub(crate) const BROWSER_SETTING: &str = "outsideAgentsInBrowser";

/// What a browser is told while it is off.
pub(crate) const BROWSER_REFUSAL: &str =
    "Controlling agents outside OmniTerm from a browser is off in OmniTerm's settings.";

pub(crate) fn browser_allowed<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    crate::settings::read_settings(app)[BROWSER_SETTING] == serde_json::Value::Bool(true)
}
