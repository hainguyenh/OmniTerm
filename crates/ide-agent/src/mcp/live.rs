//! The MCP servers a running agent loaded, as it reports them, and turning one on or off.
//! Unlike [`super::GlobalMcpServer`], this is what the session actually has.
use crate::{AgentManager, AgentStatus, Live, Task};
use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;
use std::sync::Arc;

/// One server as the agent reports it: never its command, URL, headers or env.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LiveMcpServer {
    pub name: String,
    /// As the agent reports it, such as `connected`, `pending`, `failed`, `needs-auth` or `disabled`.
    pub status: String,
    /// Where it is configured, such as `user`, `project` or `dynamic` (passed by OmniTerm).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub scope: Option<String>,
}

fn servers_of(reply: &Value) -> Vec<LiveMcpServer> {
    reply
        .get("servers")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|row| serde_json::from_value(row.clone()).ok())
        .collect()
}

impl AgentManager {
    /// The servers task `id`'s agent loaded; `None` when it can't say. A Claude Code chat that
    /// isn't connected (reopened, or idle since OmniTerm started) is connected first, without a
    /// prompt, so its servers can be listed and switched.
    pub async fn live_mcp(&self, id: &str) -> IdeResult<Option<Vec<LiveMcpServer>>> {
        let task = self.task(id)?;
        let Some(live) = connected(&task).await? else { return Ok(None) };
        let reply: Value = live
            .peer
            .request("_omniterm/mcp_status", json!({ "sessionId": live.session }), None)
            .await
            .map_err(|error| IdeError::internal(task.describe(error)))?;
        Ok(Some(servers_of(&reply)))
    }

    /// Turns server `name` of task `id`'s running agent on or off and returns the servers after.
    pub async fn set_live_mcp(&self, id: &str, name: &str, enabled: bool) -> IdeResult<Vec<LiveMcpServer>> {
        let task = self.task(id)?;
        if task.state.lock().manually_paused() {
            return Err(IdeError::invalid("resume the session first"));
        }
        let live = connected(&task)
            .await?
            .ok_or_else(|| IdeError::invalid("this agent can't turn MCP servers on or off while it runs"))?;
        let params = json!({ "sessionId": live.session, "name": name, "enabled": enabled });
        let reply: Value = live
            .peer
            .request("_omniterm/mcp_toggle", params, None)
            .await
            .map_err(|error| IdeError::internal(task.describe(error)))?;
        Ok(servers_of(&reply))
    }
}

/// The task's live session when it can list its servers, connecting a Claude Code chat first.
async fn connected(task: &Arc<Task>) -> IdeResult<Option<Live>> {
    let (paused, archived, claude) = {
        let s = task.state.lock();
        (s.manually_paused(), s.task.status == AgentStatus::Archived, s.task.provider == "claude")
    };
    if paused || archived {
        return Ok(None);
    }
    let current = task.live.lock().clone().filter(|live| !live.peer.is_closed());
    let live = match current {
        Some(live) => live,
        None if claude => task.ensure_session().await.map_err(IdeError::internal)?,
        None => return Ok(None),
    };
    Ok(live.capabilities.live_mcp.then_some(live))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_servers_the_agent_reported_and_skips_malformed_rows() {
        let reply = json!({ "servers": [
            { "name": "github", "status": "connected", "scope": "user" },
            { "name": "local", "status": "disabled" },
            { "status": "connected" },
        ] });
        assert_eq!(
            servers_of(&reply),
            [
                LiveMcpServer { name: "github".into(), status: "connected".into(), scope: Some("user".into()) },
                LiveMcpServer { name: "local".into(), status: "disabled".into(), scope: None },
            ]
        );
        assert!(servers_of(&json!({})).is_empty());
    }
}
