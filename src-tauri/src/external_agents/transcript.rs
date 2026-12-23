//! The conversation of a Claude session running outside OmniTerm, read from the file Claude writes.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use app_core::claude_session_stats::StatsRegistry;
use app_protocol::claude_session::SubAgentTranscriptChunk;
use serde::Serialize;
use serde_json::Value;

use super::scan::ExternalAgent;
use crate::agent_quota::agent_detect::AgentKind;
use crate::agent_session::{is_uuid, resolve_claude_session_file};

#[cfg(test)]
#[path = "transcript_tests.rs"]
mod tests;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalTranscript {
    pub session_id: String,
    pub chunk: SubAgentTranscriptChunk,
}

/// The session a Claude process says it is in: Claude keeps `sessions/<pid>.json` in its profile
/// while it runs. A file older than the process is one a previous owner of the pid left behind.
fn registered_session(profile: &Path, agent: &ExternalAgent) -> Option<String> {
    let path: PathBuf = profile.join("sessions").join(format!("{}.json", agent.pid));
    let written = path.metadata().ok()?.modified().ok()?;
    let written = written.duration_since(UNIX_EPOCH).ok()?.as_secs();
    if written + 5 < agent.started_at {
        return None;
    }
    let entry: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    entry
        .get("sessionId")
        .and_then(Value::as_str)
        .filter(|id| is_uuid(id))
        .map(str::to_string)
}

fn session_of(profile: &Path, agent: &ExternalAgent) -> Option<String> {
    registered_session(profile, agent).or_else(|| {
        resolve_claude_session_file(profile, agent.folder.as_deref()?, Some(agent.started_at))
    })
}

/// What the conversation gained after `offset` of `session`. When the agent has moved on to another
/// session (`/clear`, `/resume`), the answer starts that one from its beginning.
pub fn read(
    agent: &ExternalAgent,
    session: Option<&str>,
    offset: u64,
    speaker: Option<&str>,
) -> Result<Option<ExternalTranscript>, String> {
    let Some(profile) = agent
        .profile_dir
        .as_deref()
        .filter(|_| agent.agent == AgentKind::Claude)
    else {
        return Ok(None);
    };
    let profile = Path::new(profile);
    let Some(current) = session_of(profile, agent) else {
        return Ok(None);
    };
    let Some(path) = StatsRegistry::global().transcript_path(profile, &current) else {
        return Ok(None);
    };
    let same = session == Some(current.as_str());
    let (offset, speaker) = if same { (offset, speaker) } else { (0, None) };
    let mut chunk = app_core::claude_subagent_view::read_session_chunk(&path, offset, speaker)
        .map_err(|error| format!("The conversation could not be read: {error}"))?;
    chunk.reset |= !same;
    Ok(Some(ExternalTranscript {
        session_id: current,
        chunk,
    }))
}
