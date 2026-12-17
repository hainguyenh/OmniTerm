//! What Claude Code's settings and environment say about a session's effort and context limits.
//!
//! The transcript is the authority on what ran (see `claude_session_tail`); this module supplies the
//! rest: effort when no assistant reply has been written yet, and the context window with the
//! auto-compact threshold, neither of which a transcript records.
//!
//! The environment read here is OmniTerm's own. The agent may have been started with a different
//! one, so these values only refine an estimate and never override what the transcript shows.

use app_protocol::claude_session::ContextUsage;
use serde_json::Value;
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::Path;

#[cfg(test)]
#[path = "claude_settings_tests.rs"]
mod tests;

const STANDARD_WINDOW: u64 = 200_000;
const LARGE_WINDOW: u64 = 1_000_000;
/// Claude Code holds back room for the compaction summary: `min(max output tokens, 20k)`.
const SUMMARY_RESERVE: u64 = 20_000;
/// ...and a further fixed buffer below that before it compacts on its own.
const COMPACT_BUFFER: u64 = 13_000;

/// The environment variables that steer a Claude Code session.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AgentEnv {
    /// `CLAUDE_CODE_EFFORT_LEVEL`.
    pub effort: Option<String>,
    /// `CLAUDE_CODE_AUTO_COMPACT_WINDOW`: caps the window used for compaction maths.
    pub compact_window: Option<u64>,
    /// `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`: compact at this percentage of the usable window.
    pub compact_pct: Option<f64>,
    /// `ANTHROPIC_MODEL`: carries the `[1m]` suffix when the 1M window was chosen that way.
    pub model: Option<String>,
}

impl AgentEnv {
    pub fn from_process() -> Self {
        let text = |name: &str| {
            env::var(name)
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
        };
        Self {
            effort: text("CLAUDE_CODE_EFFORT_LEVEL"),
            compact_window: text("CLAUDE_CODE_AUTO_COMPACT_WINDOW").and_then(|v| v.parse().ok()),
            compact_pct: text("CLAUDE_AUTOCOMPACT_PCT_OVERRIDE").and_then(|v| v.parse().ok()),
            model: text("ANTHROPIC_MODEL"),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct ModelSettings {
    effort: Option<String>,
    automatic_window: bool,
    compact_window: Option<u64>,
}

/// The parts of `<profile>/settings.json` that matter here.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ClaudeSettings {
    model: Option<String>,
    effort: Option<String>,
    compact_window: Option<u64>,
    per_model: HashMap<String, ModelSettings>,
}

impl ClaudeSettings {
    /// Missing or unreadable settings are the same as empty ones.
    pub fn load(profile_dir: &Path) -> Self {
        fs::read_to_string(profile_dir.join("settings.json"))
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .map(|value| Self::parse(&value))
            .unwrap_or_default()
    }

    /// The numeric window saved by /autocompact. The native wrapper already
    /// knows the model ceiling; it should not have to guess it from a transcript.
    pub fn compact_window_for(&self, model: &str) -> Option<u64> {
        match self.per_model.get(model) {
            Some(value) if value.automatic_window => None,
            Some(value) => value.compact_window.or(self.compact_window),
            None => self.compact_window,
        }
    }

    pub fn parse(settings: &Value) -> Self {
        let text = |value: Option<&Value>| {
            value
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_string)
        };
        // `"auto"` (and anything else that is not a number) means "no override".
        let window = |value: Option<&Value>| value.and_then(Value::as_u64).filter(|w| *w > 0);
        let per_model = settings
            .get("modelSettings")
            .and_then(Value::as_object)
            .map(|models| {
                models
                    .iter()
                    .map(|(id, entry)| {
                        let parsed = ModelSettings {
                            effort: text(entry.get("effortLevel")),
                            automatic_window: entry
                                .get("autoCompactWindow")
                                .and_then(Value::as_str)
                                == Some("auto"),
                            compact_window: window(entry.get("autoCompactWindow")),
                        };
                        (id.clone(), parsed)
                    })
                    .collect()
            })
            .unwrap_or_default();
        Self {
            model: text(settings.get("model")),
            effort: text(settings.get("effortLevel")),
            compact_window: window(settings.get("autoCompactWindow")),
            per_model,
        }
    }
}

/// The effort a session runs at, most authoritative first:
/// 1. the transcript: the newest assistant reply records the effort it actually ran with, which
///    follows `/effort` and `/model` changes made mid-session;
/// 2. `CLAUDE_CODE_EFFORT_LEVEL`, which Claude Code lets override settings;
/// 3. the per-model `modelSettings.<id>.effortLevel` (what `/model` saves per model);
/// 4. the top-level `effortLevel`.
pub fn resolve_effort(
    transcript: Option<&str>,
    env: &AgentEnv,
    settings: &ClaudeSettings,
    model_id: Option<&str>,
) -> Option<String> {
    let per_model = model_id
        .and_then(|id| settings.per_model.get(id))
        .and_then(|model| model.effort.clone());
    transcript
        .map(str::to_string)
        .filter(|effort| !effort.is_empty())
        .or_else(|| env.effort.clone())
        .or(per_model)
        .or_else(|| settings.effort.clone())
}

/// Context fill and the auto-compact point for a model.
///
/// Assumptions, from Claude Code's behaviour rather than any file it writes:
/// - The window is 200k, or 1M when the model was chosen with the `[1m]` suffix (settings `model`,
///   `ANTHROPIC_MODEL`), when a window cap above 200k is configured, or when the transcript already
///   holds more than 200k tokens, which a 200k window could not have. A transcript's model id never
///   carries the suffix.
/// - Auto-compaction triggers at `window - 20k` (summary reserve) `- 13k` (buffer): 167k for 200k.
/// - A window cap (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`, then `modelSettings.<id>.autoCompactWindow`,
///   then top-level `autoCompactWindow`) shrinks the window used for that maths. A cap above 200k
///   is taken as proof that the model has the larger window (nobody caps a 200k window at 400k).
/// - `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` lowers the trigger to that percentage of the usable window.
///
/// `chosen_model` is true for the main session, whose model is the one named in settings or the
/// environment, and false for a sub-agent, which runs whatever model it was launched with.
pub fn context_usage(
    tokens: u64,
    model_id: Option<&str>,
    env: &AgentEnv,
    settings: &ClaudeSettings,
    chosen_model: bool,
) -> ContextUsage {
    let one_million = chosen_model
        && [settings.model.as_deref(), env.model.as_deref()]
            .into_iter()
            .flatten()
            .any(|model| model.to_ascii_lowercase().contains("[1m]"));
    let explicit_cap = env.compact_window.or_else(|| {
        model_id
            .and_then(|id| settings.per_model.get(id))
            .and_then(|model| model.compact_window)
    });
    let cap = explicit_cap.or(settings.compact_window);
    // A cap above 200k would be pointless on a 200k model, so it says the window is larger. The
    // top-level cap is shared by every model, so it only vouches for the main session's model.
    let cap_implies_large =
        if chosen_model { cap } else { explicit_cap }.is_some_and(|cap| cap > STANDARD_WINDOW);
    let window = if one_million || cap_implies_large || tokens > STANDARD_WINDOW {
        LARGE_WINDOW
    } else {
        STANDARD_WINDOW
    };
    let usable = window.min(cap.unwrap_or(window));
    let effective = usable.saturating_sub(SUMMARY_RESERVE.min(usable));
    let default_trigger = effective.saturating_sub(COMPACT_BUFFER);
    let trigger = match env.compact_pct.filter(|pct| *pct > 0.0 && *pct <= 100.0) {
        Some(pct) => default_trigger.min((effective as f64 * pct / 100.0) as u64),
        None => default_trigger,
    };
    ContextUsage {
        tokens,
        window,
        auto_compact_threshold: trigger,
    }
}
