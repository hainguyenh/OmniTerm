//! `web_sessions_list`: the daemon's sessions, named as the desktop's tabs name them.

use std::collections::{HashMap, HashSet};

use serde::Serialize;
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
    /// The AI agent running in it, while Agent Quota is detecting them.
    agent: Option<String>,
    /// The folder it was started in, when known.
    folder: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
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

async fn agents<R: Runtime>(app: &AppHandle<R>) -> HashMap<String, String> {
    let found = crate::agent_quota::agent_quota_detect(app.clone())
        .await
        .unwrap_or_default();
    found
        .iter()
        .filter_map(|found| serde_json::to_value(found).ok())
        .filter_map(|found| {
            let session = found.get("sessionId")?.as_str()?.to_string();
            let agent = found.get("agent")?.as_str()?.to_string();
            Some((session, agent))
        })
        .collect()
}

pub(super) async fn list<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    let mut sessions = terminals::daemon(&app)?.list().await?;
    // An interrupted session has no process to watch or type into.
    sessions.retain(|session| session.lifecycle != SessionLifecycle::Interrupted);
    let connections: Vec<&str> = sessions.iter().map(|s| connection_id(&s.id)).collect();
    let origins = origins(&app, &connections);
    let given = crate::session_names::read(&app);
    let agents = agents(&app).await;
    let state = app.try_state::<WebAccessState>();
    if let Some(state) = &state {
        let live: HashSet<&str> = sessions.iter().map(|s| s.id.as_str()).collect();
        state.sizes.retain(&live);
    }
    let list: Vec<WebSession> = sessions
        .iter()
        .map(|session| {
            let origin = origins.get(connection_id(&session.id));
            let size = state.as_ref().and_then(|s| s.sizes.get(&session.id));
            WebSession {
                id: session.id.clone(),
                label: given
                    .get(&session.id)
                    .or(origin.map(|origin| &origin.name))
                    .unwrap_or(&session.label)
                    .clone(),
                folder: origin.and_then(|origin| origin.folder.clone()),
                busy: session.busy,
                agent: agents.get(&session.id).cloned(),
                cols: size.map(|(cols, _)| cols),
                rows: size.map(|(_, rows)| rows),
            }
        })
        .collect();
    serde_json::to_value(list).map_err(|error| error.to_string())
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
