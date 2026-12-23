//! A session has one size, whoever watches it: the last one asked for wins, and the others are told
//! so they can show the same.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde_json::json;
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime};

use super::WebAccessState;

pub(crate) const SESSION_SIZE_EVENT: &str = "omniterm://session-size";

/// Who resized, and therefore already knows.
#[derive(Clone, Copy)]
pub(crate) enum Asker<'a> {
    Window(&'a str),
    Browser(&'a str),
}

#[derive(Default)]
pub(crate) struct Sizes(Mutex<HashMap<String, (u16, u16)>>);

impl Sizes {
    fn map(&self) -> MutexGuard<'_, HashMap<String, (u16, u16)>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// True when this is another size than before.
    fn record(&self, id: &str, cols: u16, rows: u16) -> bool {
        self.map().insert(id.to_string(), (cols, rows)) != Some((cols, rows))
    }

    pub(crate) fn get(&self, id: &str) -> Option<(u16, u16)> {
        self.map().get(id).copied()
    }

    /// Forget sessions that no longer exist.
    pub(crate) fn retain(&self, live: &HashSet<&str>) {
        self.map().retain(|id, _| live.contains(id.as_str()));
    }
}

/// The session was resized: remember it, and while a browser is connected tell the others.
pub(crate) fn resized<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    cols: u16,
    rows: u16,
    asker: Asker<'_>,
) {
    let Some(state) = app.try_state::<WebAccessState>() else {
        return;
    };
    if !state.sizes.record(id, cols, rows) || state.hub.is_empty() {
        return;
    }
    let payload = json!({ "id": id, "cols": cols, "rows": rows });
    let (window, browser) = match asker {
        Asker::Window(label) => (Some(label), None),
        Asker::Browser(label) => (None, Some(label)),
    };
    state.hub.event(SESSION_SIZE_EVENT, &payload, browser);
    // A window listening for its own events only is left out; a global listener hears every
    // emit whatever the filter, and finds the size it already has.
    let sent = app.emit_filter(SESSION_SIZE_EVENT, payload, |target| match target {
        EventTarget::Window { label }
        | EventTarget::Webview { label }
        | EventTarget::WebviewWindow { label } => Some(label.as_str()) != window,
        _ => true,
    });
    if let Err(error) = sent {
        log::warn!("could not announce a session size: {error}");
    }
}
