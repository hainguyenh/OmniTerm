//! Read-only commands behind the status bar's Claude session details popover.
//!
//! Both take the profile directory `agent_quota_detect` reported for the pane's agent and the
//! session's bare-UUID id (the same trust model as `export_claude_transcript`), and only ever read
//! files under `<profile>/projects/*/<session id>`: statistics from the transcript tail, and the
//! rendered transcript of one sub-agent. Neither writes to a terminal, signals a process or
//! modifies a file, so looking at a running sub-agent cannot interrupt it.

use app_core::claude_session_stats::StatsRegistry;
use app_core::claude_settings::AgentEnv;
use app_core::claude_subagent_view::read_subagent_chunk;
use app_protocol::claude_session::{ClaudeSessionStats, SubAgentTranscriptChunk};
use std::path::PathBuf;
use std::time::SystemTime;

use crate::agent_session::is_uuid;

fn checked_profile(profile_dir: &str, session_id: &str) -> Result<PathBuf, String> {
    if profile_dir.trim().is_empty() || !is_uuid(session_id) {
        return Err("Invalid Claude session.".to_string());
    }
    Ok(PathBuf::from(profile_dir))
}

/// Model, effort, context, cache hit rate and sub-agents of one session; `null` while its
/// transcript does not exist yet.
#[tauri::command]
pub async fn claude_session_stats(
    profile_dir: String,
    session_id: String,
) -> Result<Option<ClaudeSessionStats>, String> {
    let profile = checked_profile(&profile_dir, &session_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        StatsRegistry::global().session_stats(
            &profile,
            &session_id,
            &AgentEnv::from_process(),
            SystemTime::now(),
        )
    })
    .await
    .map_err(|error| format!("Session statistics failed: {error}"))
}

/// The rendered conversation of one sub-agent after byte `offset`, for the read-only viewer.
#[tauri::command]
pub async fn claude_subagent_transcript(
    profile_dir: String,
    session_id: String,
    agent_id: String,
    offset: u64,
    speaker: Option<String>,
) -> Result<SubAgentTranscriptChunk, String> {
    let profile = checked_profile(&profile_dir, &session_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let transcript = StatsRegistry::global()
            .transcript_path(&profile, &session_id)
            .ok_or_else(|| "Session file not found.".to_string())?;
        read_subagent_chunk(&transcript, &agent_id, offset, speaker.as_deref())
            .map_err(|error| format!("Sub-agent transcript failed: {error}"))
    })
    .await
    .map_err(|error| format!("Sub-agent transcript failed: {error}"))?
}
