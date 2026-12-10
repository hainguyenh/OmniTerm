//! Finding a Claude Code session's sub-agents and telling whether each is still working.
//!
//! Claude stores each sub-agent beside the session transcript:
//! `<session id>.jsonl` and `<session id>/subagents/agent-<id>.jsonl` with a small
//! `agent-<id>.meta.json` (`description`, `agentType`, `model`). Everything here is read-only.

use crate::claude_session_tail::TailState;
use app_protocol::claude_session::SubAgentState;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

#[cfg(test)]
#[path = "claude_subagents_tests.rs"]
mod tests;

/// More than this many sub-agents in one session are not tracked (the newest win).
pub const MAX_SUB_AGENTS: usize = 64;
/// A sub-agent whose file has not been written for this long is treated as ended, even when it
/// never wrote a closing reply: it was interrupted or its host died.
const STALE_AFTER: Duration = Duration::from_secs(10 * 60);
/// A `meta.json` is a handful of short fields; anything bigger is not one.
const MAX_META_BYTES: u64 = 64 * 1024;

/// What the parent recorded when it launched the sub-agent.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SubAgentMeta {
    pub description: Option<String>,
    pub agent_type: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubAgentFile {
    pub agent_id: String,
    pub path: PathBuf,
    pub modified: SystemTime,
    pub meta: SubAgentMeta,
}

/// Agent ids are file-name stems Claude generates (hex-like); anything that could climb out of the
/// `subagents` directory is refused before it is joined to a path.
pub fn is_safe_agent_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `<project dir>/<session id>/subagents`, beside the transcript.
pub fn subagents_dir(transcript: &Path) -> PathBuf {
    transcript.with_extension("").join("subagents")
}

/// The transcript of one sub-agent, if its id is well formed and the file is a regular file.
pub fn subagent_path(transcript: &Path, agent_id: &str) -> Option<PathBuf> {
    if !is_safe_agent_id(agent_id) {
        return None;
    }
    let path = subagents_dir(transcript).join(format!("agent-{agent_id}.jsonl"));
    is_regular_file(&path).then_some(path)
}

/// The session's sub-agents, most recently written first, at most [`MAX_SUB_AGENTS`].
pub fn discover(transcript: &Path) -> Vec<SubAgentFile> {
    let dir = subagents_dir(transcript);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut found: Vec<SubAgentFile> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let agent_id = name.strip_prefix("agent-")?.strip_suffix(".jsonl")?;
            if !is_safe_agent_id(agent_id) {
                return None;
            }
            let meta = fs::symlink_metadata(entry.path()).ok()?;
            if !meta.file_type().is_file() {
                return None;
            }
            Some(SubAgentFile {
                agent_id: agent_id.to_string(),
                path: entry.path(),
                modified: meta.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                meta: read_meta(&dir.join(format!("agent-{agent_id}.meta.json"))),
            })
        })
        .collect();
    found.sort_by(|a, b| {
        b.modified
            .cmp(&a.modified)
            .then_with(|| a.agent_id.cmp(&b.agent_id))
    });
    found.truncate(MAX_SUB_AGENTS);
    found
}

fn read_meta(path: &Path) -> SubAgentMeta {
    let small = fs::symlink_metadata(path)
        .is_ok_and(|meta| meta.file_type().is_file() && meta.len() <= MAX_META_BYTES);
    let value = small
        .then(|| fs::read_to_string(path).ok())
        .flatten()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok());
    let text = |key: &str| {
        value
            .as_ref()
            .and_then(|v| v.get(key))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    SubAgentMeta {
        description: text("description"),
        agent_type: text("agentType"),
        model: text("model"),
    }
}

/// Finished once its last reply is final (anything but a tool call) and nothing has been fed back
/// since; also finished once the file has gone quiet for [`STALE_AFTER`].
pub fn state_of(tail: &TailState, modified: SystemTime, now: SystemTime) -> SubAgentState {
    let settled = !tail.awaiting_reply
        && tail
            .last_stop_reason
            .as_deref()
            .is_some_and(|reason| reason != "tool_use");
    let quiet = now
        .duration_since(modified)
        .is_ok_and(|age| age > STALE_AFTER);
    if settled || quiet {
        SubAgentState::Finished
    } else {
        SubAgentState::Running
    }
}

fn is_regular_file(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_file())
}
