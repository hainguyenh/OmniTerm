//! Wire types for the status bar's Claude Code session details (model, context, cache, sub-agents).
//!
//! Everything here is derived from the session's own transcript files by `app_core`; nothing in
//! these types carries prompt or reply text except [`SubAgentTranscriptChunk`], which is the
//! rendered conversation of one sub-agent that the user asked to read.

use serde::{Deserialize, Serialize};

#[cfg(test)]
#[path = "claude_session_tests.rs"]
mod tests;

/// How full the context window is and where Claude Code will compact it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextUsage {
    /// Tokens the last request sent: fresh input plus cache writes plus cache reads.
    pub tokens: u64,
    /// The model's context window, as far as it can be told.
    pub window: u64,
    /// Token count at which Claude Code auto-compacts.
    pub auto_compact_threshold: u64,
}

/// Prompt-cache hit rates, `cache_read / (input + cache_creation + cache_read)`, `0.0..=1.0`.
/// `None` when no request has been made yet.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheHitRates {
    pub last_turn: Option<f64>,
    pub session: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SubAgentState {
    Running,
    Finished,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubAgentSummary {
    /// The id in the file name (`agent-<id>.jsonl`); the key for reading its transcript.
    pub agent_id: String,
    pub description: Option<String>,
    pub agent_type: Option<String>,
    pub state: SubAgentState,
    /// `Sonnet 5.5`, from its own transcript, else from what it was launched with.
    pub model_label: Option<String>,
    pub effort: Option<String>,
    pub context: ContextUsage,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeSessionStats {
    pub session_id: String,
    /// Raw model id of the last assistant message, e.g. `claude-opus-5-5`.
    pub model_id: Option<String>,
    /// `Opus 5.5`.
    pub model_label: Option<String>,
    /// `Medium`.
    pub effort: Option<String>,
    /// `Opus 5.5 - Medium`.
    pub display: Option<String>,
    pub context: ContextUsage,
    pub cache: CacheHitRates,
    pub sub_agents: Vec<SubAgentSummary>,
}

/// A slice of a sub-agent's rendered conversation, to append to what the viewer already shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubAgentTranscriptChunk {
    pub text: String,
    /// Byte offset to ask for next time; only whole lines are ever consumed.
    pub next_offset: u64,
    /// Who spoke last (`user` / `claude`), so the next chunk does not repeat the heading.
    pub speaker: Option<String>,
    /// This slice hit the size cap and the file continues: ask again right away.
    pub more: bool,
    /// The file is shorter than the requested offset, so it was replaced: drop what was shown and
    /// show `text` from the start.
    pub reset: bool,
}
