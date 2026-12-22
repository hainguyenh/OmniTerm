//! The app events browsers are told about. A list: nothing else leaves the desktop. The session
//! size goes out from `sizes`, and the workbench's events through `ide_app::web`.

use serde_json::Value;
use tauri::{AppHandle, Listener, Manager, Runtime};

use super::{settings, WebAccessState};
use crate::plugin_commands::PLUGINS_CHANGED_EVENT;

pub(super) const SETTINGS_CHANGED_EVENT: &str = "settings:changed";

pub(super) fn forward<R: Runtime>(app: &AppHandle<R>) {
    relay(app, SETTINGS_CHANGED_EVENT, |payload| {
        settings::for_browser(&payload)
    });
    relay(app, PLUGINS_CHANGED_EVENT, |payload| payload);
}

fn relay<R: Runtime>(app: &AppHandle<R>, name: &'static str, shown: fn(Value) -> Value) {
    let handle = app.clone();
    app.listen_any(name, move |event| {
        let Some(state) = handle.try_state::<WebAccessState>() else {
            return;
        };
        if state.hub.is_empty() {
            return;
        }
        let payload = serde_json::from_str(event.payload()).unwrap_or(Value::Null);
        state.hub.event(name, &shown(payload), None);
    });
}
