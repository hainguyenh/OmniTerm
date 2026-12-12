//! Live numbers for one Claude Code session, read from its transcript files: the model and effort it
//! is really running, context fill against the auto-compact point, cache hit rate, and sub-agents.
//!
//! The status bar asks every few seconds, so the [`StatsRegistry`] keeps one incremental
//! [`SessionTail`] per transcript (the session's and each sub-agent's) and a poll costs a `stat` plus
//! the bytes appended since the previous one. It only reads; it never writes to a transcript, a
//! terminal or a process. Parsing lives in `claude_session_tail`, limits in `claude_settings`,
//! sub-agent discovery in `claude_subagents`.

use crate::agent_model::{build_info, format_effort, AgentModelInfo};
use crate::claude_model_label::model_label;
use crate::claude_session_tail::{SessionTail, TailState};
use crate::claude_settings::{context_usage, resolve_effort, AgentEnv, ClaudeSettings};
use crate::claude_subagents::{discover, state_of, SubAgentFile};
use crate::claude_transcript::find_transcript;
use app_protocol::claude_session::{
    CacheHitRates, ClaudeSessionStats, ContextUsage, SubAgentState, SubAgentSummary,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::SystemTime;

#[cfg(test)]
#[path = "claude_session_stats_tests.rs"]
mod tests;

/// Tails kept warm; the least recently used are dropped beyond this.
const MAX_TAILS: usize = 256;

struct Slot {
    tail: SessionTail,
    used: u64,
}

#[derive(Default)]
struct Inner {
    tails: HashMap<PathBuf, Slot>,
    paths: HashMap<(PathBuf, String), PathBuf>,
    clock: u64,
}

/// Remembers how far each transcript has been read, so repeated polls stay cheap.
#[derive(Default)]
pub struct StatsRegistry {
    inner: Mutex<Inner>,
}

/// What the main transcript alone says; the cheap half of [`ClaudeSessionStats`].
struct Summary {
    model_id: Option<String>,
    model_label: Option<String>,
    effort: Option<String>,
    context: ContextUsage,
    cache: CacheHitRates,
}

impl StatsRegistry {
    /// The registry shared by every command, so all callers advance the same tails.
    pub fn global() -> &'static StatsRegistry {
        static REGISTRY: OnceLock<StatsRegistry> = OnceLock::new();
        REGISTRY.get_or_init(StatsRegistry::default)
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The session's transcript, remembered after the first directory scan.
    pub fn transcript_path(&self, profile_dir: &Path, session_id: &str) -> Option<PathBuf> {
        let key = (profile_dir.to_path_buf(), session_id.to_string());
        let cached = self.lock().paths.get(&key).cloned();
        if let Some(path) = cached.filter(|path| path.is_file()) {
            return Some(path);
        }
        let found = find_transcript(profile_dir, session_id)?;
        self.lock().paths.insert(key, found.clone());
        Some(found)
    }

    /// Advance the tail of `path` and return what it now says. The tail is taken out of the map
    /// while the file is read, so a slow first read never blocks other transcripts.
    fn poll(&self, path: &Path, include_sidechain: bool) -> Option<TailState> {
        let taken = self.lock().tails.remove(path).map(|slot| slot.tail);
        let mut tail = taken.unwrap_or_else(|| SessionTail::new(include_sidechain));
        let read = tail.poll(path);
        let mut inner = self.lock();
        let state = read.ok().map(|_| tail.state().clone());
        if state.is_some() {
            inner.clock += 1;
            let used = inner.clock;
            inner.tails.insert(path.to_path_buf(), Slot { tail, used });
            if inner.tails.len() > MAX_TAILS {
                let oldest = inner
                    .tails
                    .iter()
                    .min_by_key(|(_, slot)| slot.used)
                    .map(|(key, _)| key.clone());
                if let Some(key) = oldest {
                    inner.tails.remove(&key);
                }
            }
        }
        state
    }

    /// The model and effort the session really runs, for the status bar label. `None` until the
    /// transcript has a model, so the caller can fall back to the configured one.
    pub fn model_info(&self, profile_dir: &Path, session_id: &str) -> Option<AgentModelInfo> {
        let path = self.transcript_path(profile_dir, session_id)?;
        let state = self.poll(&path, false)?;
        let settings = ClaudeSettings::load(profile_dir);
        let summary = summarize(&state, &AgentEnv::from_process(), &settings, true);
        let label = summary.model_label?;
        Some(build_info(label, summary.effort))
    }

    /// Everything the details popover shows.
    pub fn session_stats(
        &self,
        profile_dir: &Path,
        session_id: &str,
        env: &AgentEnv,
        now: SystemTime,
    ) -> Option<ClaudeSessionStats> {
        let path = self.transcript_path(profile_dir, session_id)?;
        let state = self.poll(&path, false)?;
        let settings = ClaudeSettings::load(profile_dir);
        let summary = summarize(&state, env, &settings, true);
        let mut sub_agents: Vec<SubAgentSummary> = discover(&path)
            .into_iter()
            .map(|file| self.sub_agent(file, env, &settings, now))
            .collect();
        // Stable: running first, each group keeps its newest-first order.
        sub_agents.sort_by_key(|agent| agent.state != SubAgentState::Running);
        let display = summary
            .model_label
            .clone()
            .map(|label| build_info(label, summary.effort.clone()).display);
        Some(ClaudeSessionStats {
            session_id: session_id.to_string(),
            model_id: summary.model_id,
            model_label: summary.model_label,
            effort: summary.effort,
            display,
            context: summary.context,
            cache: summary.cache,
            sub_agents,
        })
    }

    fn sub_agent(
        &self,
        file: SubAgentFile,
        env: &AgentEnv,
        settings: &ClaudeSettings,
        now: SystemTime,
    ) -> SubAgentSummary {
        let state = self.poll(&file.path, true).unwrap_or_default();
        let model_id = state.model_id.clone().or(file.meta.model.clone());
        let tokens = state.last_usage.map_or(0, |usage| usage.context_tokens());
        SubAgentSummary {
            agent_id: file.agent_id,
            description: file.meta.description,
            agent_type: file.meta.agent_type,
            state: state_of(&state, file.modified, now),
            model_label: model_id.as_deref().and_then(model_label),
            effort: state.effort.as_deref().map(format_effort),
            context: context_usage(tokens, model_id.as_deref(), env, settings, false),
        }
    }
}

fn summarize(
    state: &TailState,
    env: &AgentEnv,
    settings: &ClaudeSettings,
    chosen_model: bool,
) -> Summary {
    let model_id = state.model_id.clone();
    let effort = resolve_effort(state.effort.as_deref(), env, settings, model_id.as_deref())
        .map(|effort| format_effort(&effort))
        .filter(|effort| !effort.is_empty());
    let tokens = state.last_usage.map_or(0, |usage| usage.context_tokens());
    Summary {
        model_label: model_id.as_deref().and_then(model_label),
        context: context_usage(tokens, model_id.as_deref(), env, settings, chosen_model),
        cache: CacheHitRates {
            last_turn: state.last_usage.and_then(|usage| usage.cache_hit_rate()),
            session: state.session_usage.cache_hit_rate(),
        },
        model_id,
        effort,
    }
}
