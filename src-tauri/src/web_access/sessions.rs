//! `web_sessions_list`: the daemon's sessions, named as the desktop's tabs name them, and marked
//! with what the main window has open.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use session_protocol::SessionLifecycle;
use tauri::{AppHandle, Manager, Runtime};

use super::{terminals, WebAccessState};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WebSession {
    id: String,
    label: String,
    busy: bool,
    /// Whether the desktop has it open, in a tab or the Terminal tool window.
    open: bool,
    /// The AI agent the desktop shows in it.
    agent: Option<String>,
    /// The folder it was started in, when known.
    folder: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
}

/// `web_sessions_list`'s answer.
#[derive(Serialize)]
struct SessionList {
    sessions: Vec<WebSession>,
    /// The chats the desktop has open; `None` until its window has said so.
    chats: Option<Vec<String>>,
}

/// A terminal the main window has open, and the agent it shows in it.
#[derive(Clone, Deserialize)]
pub(crate) struct OpenTerminal {
    id: String,
    agent: Option<String>,
}

/// More than this is no window's doing.
const MAX_OPEN: usize = 1000;
const MAX_ID_BYTES: usize = 256;
const MAX_AGENT_BYTES: usize = 64;

#[derive(Clone)]
struct Open {
    /// Terminal id → the agent its tab shows.
    terminals: HashMap<String, Option<String>>,
    chats: Vec<String>,
}

/// What the main window last said it has open; nothing until it has.
#[derive(Default)]
pub(crate) struct OpenSessions(Mutex<Option<Open>>);

impl OpenSessions {
    fn lock(&self) -> MutexGuard<'_, Option<Open>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Replaces the last report, unless it is too large to be one.
    pub(super) fn report(
        &self,
        terminals: Vec<OpenTerminal>,
        chats: Vec<String>,
    ) -> Result<(), String> {
        let short = |id: &String| id.len() <= MAX_ID_BYTES;
        let fits = terminals.len() <= MAX_OPEN
            && chats.len() <= MAX_OPEN
            && chats.iter().all(short)
            && terminals.iter().all(|terminal| {
                let agent = terminal.agent.as_ref().map_or(0, String::len);
                short(&terminal.id) && agent <= MAX_AGENT_BYTES
            });
        if !fits {
            return Err("The list of open sessions is too large.".to_string());
        }
        let terminals = terminals
            .into_iter()
            .map(|terminal| (terminal.id, terminal.agent))
            .collect();
        *self.lock() = Some(Open { terminals, chats });
        Ok(())
    }
}

/// The connection a session was opened from: a local pane's id is the connection id and eight hex
/// digits, any other session's id is the connection id itself.
fn connection_id(session_id: &str) -> &str {
    match session_id.rsplit_once('_') {
        Some((head, tail)) if tail.len() == 8 && tail.bytes().all(|b| b.is_ascii_hexdigit()) => {
            head
        }
        _ => session_id,
    }
}

struct Origin {
    name: String,
    folder: Option<String>,
}

/// Connection id → the name the user gave it, or the launch it came from was given, and the folder
/// a local one starts in.
fn origins<R: Runtime>(app: &AppHandle<R>, ids: &[&str]) -> HashMap<String, Origin> {
    let tree = crate::connections::read_tree(app).unwrap_or_default();
    let mut origins: HashMap<String, Origin> = tree
        .connections
        .into_iter()
        .map(|connection| {
            let origin = Origin {
                name: connection.name,
                folder: connection.local_cwd,
            };
            (connection.id, origin)
        })
        .collect();
    if let Some(adhoc) = app.try_state::<crate::adhoc::AdhocRegistry>() {
        for id in ids {
            if let Some(request) = adhoc.get(id) {
                let origin = Origin {
                    name: request.name,
                    folder: request.cwd,
                };
                origins.insert((*id).to_string(), origin);
            }
        }
    }
    origins
}

pub(super) async fn list<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    let mut sessions = terminals::daemon(&app)?.list().await?;
    // An interrupted session has no process to watch or type into.
    sessions.retain(|session| session.lifecycle != SessionLifecycle::Interrupted);
    let connections: Vec<&str> = sessions.iter().map(|s| connection_id(&s.id)).collect();
    let origins = origins(&app, &connections);
    let given = crate::session_names::read(&app);
    let state = app.try_state::<WebAccessState>();
    let open = state.as_ref().and_then(|s| s.open.lock().clone());
    if let Some(state) = &state {
        let live: HashSet<&str> = sessions.iter().map(|s| s.id.as_str()).collect();
        state.sizes.retain(&live);
    }
    let list: Vec<WebSession> = sessions
        .iter()
        .map(|session| {
            let origin = origins.get(connection_id(&session.id));
            let size = state.as_ref().and_then(|s| s.sizes.get(&session.id));
            let shown = open.as_ref().and_then(|o| o.terminals.get(&session.id));
            WebSession {
                id: session.id.clone(),
                label: given
                    .get(&session.id)
                    .or(origin.map(|origin| &origin.name))
                    .unwrap_or(&session.label)
                    .clone(),
                folder: origin.and_then(|origin| origin.folder.clone()),
                busy: session.busy,
                open: shown.is_some(),
                agent: shown.cloned().flatten(),
                cols: size.map(|(cols, _)| cols),
                rows: size.map(|(_, rows)| rows),
            }
        })
        .collect();
    let answer = SessionList {
        sessions: list,
        chats: open.map(|open| open.chats),
    };
    serde_json::to_value(answer).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::connection_id;

    #[test]
    fn a_local_pane_is_traced_back_to_its_connection() {
        assert_eq!(connection_id("adhoc-1b_0a1b2c3d"), "adhoc-1b");
        assert_eq!(connection_id("conn_7"), "conn_7");
        assert_eq!(connection_id("a_b_zzzzzzzz"), "a_b_zzzzzzzz");
        assert_eq!(connection_id("ssh-host"), "ssh-host");
    }
}
