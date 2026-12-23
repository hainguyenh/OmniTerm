//! Web Access: a browser shares the project window's chats, project and documents, and runs the
//! IDE commands listed in [`commands()`] against them.
//!
//! A browser is one more document window of `main`, labelled `web-main-<n>`, without a webview:
//! events and document patches reach it through the callback it connected with, and code that
//! walks the app's real windows never sees it.

mod documents;
mod invoke;
mod mask;
mod scope;
#[cfg(test)]
mod tests;

use crate::state::AppState;
use crate::windows::{AuxKind, auxiliary};
use ide_core::{DocId, IdeEvent, TextChange};
use ide_host::Host;
use ide_host::plugins::PluginHost;
use ide_host::rpc::ChannelEmit;
use parking_lot::{Mutex, RwLock};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Arc, LazyLock, Weak};
use tauri::{AppHandle, Manager};

/// Sends a named event to one browser. Must not block: it is called from the backend's workers.
pub type WebEvent = Arc<dyn Fn(&str, Value) + Send + Sync>;

/// Payload `{ "root": path | null }`: the desktop opened or closed a project. The browser reads
/// the project again and subscribes to its chats.
pub const PROJECT_CHANGED: &str = "ide://web-project-changed";

/// The commands a browser may run; everything else is refused.
pub fn commands() -> Vec<&'static str> {
    invoke::COMMANDS.to_vec()
}

/// Registers the browser `label` (`web-main-<n>`); `event` receives what a window would.
pub fn connect(app: &AppHandle, label: &str, event: WebEvent) {
    if let Some(desktop) = desktop(app) {
        desktop.connect(label, event);
    }
}

/// Forgets the browser `label`: unsubscribes it and releases the documents it opened. Unsaved
/// changes are kept.
pub fn disconnect(app: &AppHandle, label: &str) {
    if let Some(desktop) = desktop(app) {
        desktop.disconnect(label);
    }
}

/// Runs `cmd` for the browser `label`, with `emit` for its streaming arguments. Errors are what
/// the same command gives a window, or `{"kind":"forbidden"}` for a command not on the list.
pub async fn invoke(
    app: AppHandle,
    label: String,
    cmd: String,
    args: Value,
    emit: ChannelEmit,
) -> Result<Value, Value> {
    let Some(desktop) = desktop(&app) else { return Err(forbidden("the IDE backend is not running")) };
    Arc::new(desktop).invoke(label, cmd, args, emit).await
}

fn forbidden(message: impl Into<String>) -> Value {
    json!({ "kind": "forbidden", "message": message.into() })
}

/// What the commands need of the desktop app (the tests stand in for it).
pub(crate) struct Desktop {
    pub clients: Arc<Clients>,
    pub host: Arc<Host>,
    pub plugins: Arc<PluginHost>,
    pub version: String,
    /// The desktop's window shows a project of another machine or container.
    pub remote: bool,
    /// Shows an edit made by the browser `label` wherever else the document is open.
    pub patched: Box<dyn Fn(&str, DocId, u32, u32, Vec<TextChange>) + Send + Sync>,
}

fn desktop(app: &AppHandle) -> Option<Desktop> {
    let state = app.try_state::<AppState>()?;
    let handle = app.clone();
    Some(Desktop {
        clients: CLIENTS.clone(),
        host: state.host.clone(),
        plugins: state.plugins.clone(),
        version: state.app.package_info().version.to_string(),
        remote: state.remote_dev.get("main").is_some(),
        patched: Box::new(move |label, doc, base_version, version, changes| {
            let peers = crate::events::document_edit_peers(&handle, label);
            crate::events::emit_document_edit(&handle, peers, doc, base_version, version, changes);
        }),
    })
}

impl Desktop {
    pub(crate) fn connect(&self, label: &str, event: WebEvent) {
        if !is_web(label) {
            tracing::warn!("web access: {label} is not a browser label");
            return;
        }
        self.clients.sweep();
        let client = Arc::new(Client { event, docs: Mutex::default(), agents: Mutex::default() });
        let replaced = self.clients.connected.write().insert(label.to_owned(), client);
        if let Some(old) = replaced {
            self.release(label, &old);
        }
    }

    pub(crate) fn disconnect(&self, label: &str) {
        let Some(client) = self.clients.connected.write().remove(label) else { return };
        self.release(label, &client);
        self.plugins.forget_client(label);
    }

    fn release(&self, label: &str, client: &Client) {
        crate::commands::plugin::unsubscribe(label);
        client.leave_agents(label);
        let held = client.docs.lock().close();
        self.clients.orphan(held);
    }
}

/// One connected browser.
pub(crate) struct Client {
    event: WebEvent,
    docs: Mutex<documents::Opened>,
    /// The chats it subscribed to.
    agents: Mutex<Weak<ide_agent::AgentManager>>,
}

impl Client {
    fn leave_agents(&self, label: &str) {
        if let Some(agents) = std::mem::take(&mut *self.agents.lock()).upgrade() {
            agents.unsubscribe(label);
        }
    }
}

/// The connected browsers, and the unsaved documents left by those that went away.
#[derive(Default)]
pub(crate) struct Clients {
    connected: RwLock<BTreeMap<String, Arc<Client>>>,
    orphans: Mutex<Vec<documents::Held>>,
}

static CLIENTS: LazyLock<Arc<Clients>> = LazyLock::new(Default::default);

pub(crate) fn is_web(label: &str) -> bool {
    matches!(auxiliary(label), Some((AuxKind::Web, _)))
}

/// Credential prompts and requests to drive the IDE are answered on the desktop only.
fn for_browsers(event: &IdeEvent) -> bool {
    !matches!(
        event,
        IdeEvent::Askpass { .. }
            | IdeEvent::AskpassDone { .. }
            | IdeEvent::McpRequest { .. }
            | IdeEvent::McpRequestClosed { .. }
    )
}

impl Clients {
    /// The browsers showing `owner`'s documents.
    pub(crate) fn labels_of(&self, owner: &str) -> Vec<String> {
        let connected = self.connected.read();
        connected.keys().filter(|label| AppState::owner_window(label) == owner).cloned().collect()
    }

    fn get(&self, label: &str) -> Option<Arc<Client>> {
        self.connected.read().get(label).cloned()
    }

    /// Sends a window's event to the browsers concerned: `target` is that window (a project
    /// window's events also reach its browsers), or every window.
    pub(crate) fn event(&self, target: Option<&str>, event: &IdeEvent) {
        if !for_browsers(event) {
            return;
        }
        let sinks: Vec<WebEvent> = self
            .connected
            .read()
            .iter()
            .filter(|(label, _)| target.is_none_or(|t| t == *label || t == AppState::owner_window(label)))
            .map(|(_, client)| client.event.clone())
            .collect();
        if sinks.is_empty() {
            return;
        }
        match serde_json::to_value(event) {
            Ok(payload) => sinks.iter().for_each(|sink| sink(crate::events::IDE_EVENT, payload.clone())),
            Err(error) => tracing::warn!("web access: {error}"),
        }
    }

    /// The project of `window` became `root`: its browsers forget what belonged to the old one.
    pub(crate) fn project_changed(&self, window: &str, root: Option<&Path>) {
        let clients: Vec<(String, Arc<Client>)> = self
            .connected
            .read()
            .iter()
            .filter(|(label, _)| AppState::owner_window(label) == window)
            .map(|(label, client)| (label.clone(), client.clone()))
            .collect();
        let payload = json!({ "root": root.map(ide_core::ipc_path::to_ipc) });
        for (label, client) in clients {
            client.leave_agents(&label);
            // Released by the next sweep: this can be the window's event loop, which must not wait.
            let held = client.docs.lock().forget();
            self.orphans.lock().extend(held);
            (client.event)(PROJECT_CHANGED, payload.clone());
        }
    }
}

/// [`Clients::event`] for the app's browsers.
pub(crate) fn event(target: Option<&str>, event: &IdeEvent) {
    CLIENTS.event(target, event);
}

pub(crate) fn labels_of(owner: &str) -> Vec<String> {
    CLIENTS.labels_of(owner)
}

pub(crate) fn project_changed(window: &str, root: Option<&Path>) {
    CLIENTS.project_changed(window, root);
}
