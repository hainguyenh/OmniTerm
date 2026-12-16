//! Claude's modelUsage.contextWindow is the model ceiling, not necessarily the
//! conversation budget. Keep that ceiling, the auto-compact window and its earlier
//! trigger separate. Nothing in this module changes a setting or sends a prompt.

use super::{Launch, Proc, Session, State};
use crate::AgentContext;
use app_core::claude_settings::ClaudeSettings;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

const WINDOW_ENV: &str = "CLAUDE_CODE_AUTO_COMPACT_WINDOW";
const MIN_WINDOW: u32 = 100_000;

#[derive(Default)]
pub(super) struct Settings {
    configured: ClaudeSettings,
    launch_cap: Option<u32>,
    // Retain the last resolved window, not token details, across streaming deltas.
    live: Option<AgentContext>,
}

fn model_id(model: &str) -> &str {
    model.strip_suffix("[1m]").or_else(|| model.strip_suffix("[1M]")).unwrap_or(model)
}

fn window(input: &str, flag: bool) -> Option<u32> {
    let text = input.trim().to_ascii_lowercase();
    let tokens = if let Some(k) = text.strip_suffix('k') {
        k.parse::<u32>().ok()?.checked_mul(1000)?
    } else if let Some(m) = text.strip_suffix('m') {
        m.parse::<u32>().ok()?.checked_mul(1_000_000)?
    } else {
        match text.parse::<u32>().ok()? {
            n @ 100..=1000 if flag => n * 1000,
            n => n,
        }
    };
    // A bare env value is a token count; only the CLI flag accepts thousands.
    (tokens > 0 && (!flag || tokens >= MIN_WINDOW)).then_some(tokens.max(MIN_WINDOW))
}

impl Settings {
    pub fn for_launch(applied: &Value, launch: &Launch) -> Self {
        let env = launch
            .env
            .iter()
            .rev()
            .find(|(k, _)| k == WINDOW_ENV)
            .map(|(_, v)| v.clone())
            .or_else(|| ide_core::process::host_var_os(WINDOW_ENV)?.into_string().ok());
        Self::parse(applied, env.as_deref(), &launch.args)
    }

    pub fn parse(applied: &Value, env: Option<&str>, args: &[String]) -> Self {
        let effective = &applied["effective"];
        let flag = args.iter().enumerate().rev().find_map(|(i, arg)| {
            if arg == "--autocompact" {
                args.get(i + 1).map(String::as_str)
            } else {
                arg.strip_prefix("--autocompact=")
            }
        });
        let launch_cap = env
            .or_else(|| effective["env"][WINDOW_ENV].as_str())
            .and_then(|text| window(text, false))
            .or_else(|| flag.and_then(|text| window(text, true)));
        Self { configured: ClaudeSettings::parse(effective), launch_cap, live: None }
    }

    pub fn for_model(&self, model: &str, size: u32) -> AgentContext {
        if let Some(live) = self.live.as_ref().filter(|c| c.model.as_deref() == Some(model)) {
            return live.clone();
        }
        let canonical = model_id(model);
        let configured = self.configured.compact_window_for(canonical).and_then(|n| u32::try_from(n).ok());
        AgentContext {
            model: Some(model.to_owned()),
            auto_compact_window: self.launch_cap.or(configured).filter(|n| *n >= MIN_WINDOW).map(|n| n.min(size)),
            ..AgentContext::default()
        }
    }

    /// SDKControlGetContextUsageResponse (camelCase) and the structured twin carried by
    /// /context (snake_case). Never parse assistant text or a tool result as telemetry.
    pub fn snapshot(&mut self, response: &Value, model: &str, size: u32) -> Option<Value> {
        let reported = response["model"].as_str()?;
        if model_id(reported) != model_id(model) || size == 0 {
            return None;
        }
        let used = token(&response["totalTokens"]).or_else(|| token(&response["total_tokens"]))?;
        let window = token(&response["rawMaxTokens"]).or_else(|| token(&response["raw_max_tokens"]))?;
        let categories = response["categories"].as_array()?;
        if window == 0 || window > size {
            return None;
        }
        let enabled = response["isAutoCompactEnabled"].as_bool();
        // A later snapshot supersedes an earlier live window (including a
        // change back to the full model). Preserve only explicit configuration.
        self.live = None;
        let mut context = self.for_model(model, size);
        context.is_auto_compact_enabled = enabled;
        // rawMaxTokens is before the compact reserve. Some CLI versions return the
        // model capacity here even if a smaller cap is set; maxTokens may already
        // subtract the reserve, so never subtract it twice.
        context.auto_compact_window = if context.is_auto_compact_enabled == Some(false) {
            None
        } else if token(&response["autoCompactThreshold"])
            .is_some_and(|n| n > context.auto_compact_window.unwrap_or(size) && n <= window)
        {
            // The CLI can raise its policy window to avoid repeated compaction.
            Some(window.min(size))
        } else if window < size {
            Some(window)
        } else {
            context.auto_compact_window
        };
        let budget = context.auto_compact_window.unwrap_or(size);
        context.auto_compact_threshold = token(&response["autoCompactThreshold"])
            .filter(|n| *n > 0 && *n <= budget && context.is_auto_compact_enabled != Some(false));
        self.live = Some(context.clone());

        let mut used_parts = BTreeMap::new();
        let mut deferred = BTreeMap::new();
        for row in categories.iter().take(64) {
            let (Some(label), Some(n)) = (name(&row["name"]), token(&row["tokens"])) else { continue };
            match row["kind"].as_str() {
                Some("used") => {
                    used_parts.insert(label, n);
                }
                Some("buffer") if n <= budget => context.buffer = Some(n),
                Some("deferred") => {
                    deferred.insert(label.trim_end_matches(" (deferred)").to_owned(), n);
                }
                _ => {} // Free space is derived from this window, not a second usage category.
            }
        }
        context.deferred = (!deferred.is_empty()).then_some(deferred);
        context.details = details(response);
        Some(json!({
            "sessionUpdate": "usage_update", "used": used, "size": size,
            "context": context, "breakdown": used_parts,
        }))
    }
}

fn name(value: &Value) -> Option<String> {
    let s = value.as_str()?.trim();
    (!s.is_empty() && s.len() <= 160 && !s.chars().any(char::is_control)).then(|| s.to_owned())
}

fn token(value: &Value) -> Option<u32> {
    u32::try_from(value.as_u64()?).ok()
}

/// Restrict IPC data to display names and counts. Never copy API responses, file
/// contents, agent definitions or absolute paths into a task's usage metadata.
fn details(v: &Value) -> Option<BTreeMap<String, BTreeMap<String, u32>>> {
    let mut out: BTreeMap<String, BTreeMap<String, u32>> = BTreeMap::new();
    for (source, title, key) in [
        ("/mcpTools", "MCP tools", "name"),
        ("/mcp_tools", "MCP tools", "name"),
        ("/mcpInstructions", "MCP server instructions", "serverName"),
        ("/systemTools", "System tools", "name"),
        ("/deferredBuiltinTools", "System tools", "name"),
        ("/systemPromptSections", "System prompt", "name"),
        ("/memoryFiles", "Memory files", "type"),
        ("/memory_files", "Memory files", "type"),
        ("/agents", "Custom agents", "agentType"),
        ("/skills/skillFrontmatter", "Skills", "name"),
        ("/skills", "Skills", "name"),
    ] {
        let Some(rows) = v.pointer(source).and_then(Value::as_array) else { continue };
        for row in rows.iter().take(512) {
            let label = name(&row[key]).or_else(|| name(&row["agent_type"]));
            let (Some(mut label), Some(n)) = (label, token(&row["tokens"])) else { continue };
            if key == "type" {
                let Some(file) =
                    row["path"].as_str().and_then(|s| s.rsplit(['/', '\\']).next()).filter(|s| !s.is_empty())
                else {
                    continue;
                };
                label = format!("{label} · {file}");
                if label.len() > 160 || label.chars().any(char::is_control) {
                    continue;
                }
            }
            let group = if row["isLoaded"] == false { format!("{title} (deferred)") } else { title.to_owned() };
            let entries = out.entry(group).or_default();
            if entries.contains_key(&label) {
                label = format!("{label} #{}", entries.len() + 1);
            }
            entries.insert(label, n);
        }
    }
    (!out.is_empty()).then_some(out)
}

#[derive(Default)]
pub(super) struct Probe {
    supported: bool,
    generation: u64,
    last: Option<Instant>,
    last_account: Option<Instant>,
}

impl Probe {
    pub fn initialize(&mut self, init: &Value) {
        // The full/default mode may call a token-count API. Only ask a verified
        // CLI version that supports detail:summary (Agent SDK 0.3.312).
        self.supported = init["claude_code_version"].as_str().is_some_and(|version| {
            let mut parts = version.split('.');
            let mut next = || parts.next().and_then(|s| s.parse::<u32>().ok());
            let parsed = next().zip(next()).zip(next());
            parsed.is_some_and(|((a, b), c)| (a, b, c) >= (2, 1, 312)) && parts.next().is_none()
        });
        self.last = None;
        self.last_account = None;
        self.invalidate();
    }

    fn account_due(&mut self, missing: bool) -> bool {
        if !missing || !self.supported || self.last_account.is_some_and(|t| t.elapsed() < Duration::from_secs(60)) {
            return false;
        }
        self.last_account = Some(Instant::now());
        true
    }

    pub fn invalidate(&mut self) {
        self.generation = self.generation.wrapping_add(1);
    }
}

fn current(st: &State, proc: &Arc<Proc>, generation: u64) -> bool {
    st.probe.generation == generation && st.turn.is_none() && st.proc.as_ref().is_some_and(|p| Arc::ptr_eq(p, proc))
}

impl Session {
    /// One coalesced, nonblocking local summary after a successful turn. Never poll,
    /// start another CLI, or let an old answer replace a newer turn or process.
    pub(super) fn refresh_context(self: &Arc<Self>, proc: &Arc<Proc>) {
        let (generation, wait) = {
            let mut st = self.st.lock();
            if !st.probe.supported || st.turn.is_some() {
                return;
            }
            st.probe.invalidate();
            let wait = st.probe.last.map(|t| Duration::from_secs(3).saturating_sub(t.elapsed())).unwrap_or_default();
            (st.probe.generation, wait.max(Duration::from_millis(350)))
        };
        let session = Arc::downgrade(self);
        let proc = Arc::downgrade(proc);
        tokio::spawn(async move {
            tokio::time::sleep(wait).await;
            let (Some(session), Some(proc)) = (session.upgrade(), proc.upgrade()) else { return };
            let read_context = {
                let mut st = session.st.lock();
                if !current(&st, &proc, generation) {
                    return;
                }
                st.probe.last = Some(Instant::now());
                st.tr.used.is_some()
            };
            let request = json!({ "subtype": "get_context_usage", "detail": "summary" });
            if read_context && let Ok(response) = proc.control_for(request, Duration::from_secs(3)).await {
                let mut st = session.st.lock();
                if current(&st, &proc, generation)
                    && let Some(update) = st.tr.on_context(&response)
                    && let Some(shim) = session.shim()
                {
                    shim.notify(vec![update]);
                }
            }
            // A missing event window can be supplied by this same process. Never
            // enumerate behavior history; throttle even failed lookups, with no timer retry.
            {
                let mut st = session.st.lock();
                let missing = st.tr.needs_usage();
                if !current(&st, &proc, generation) || !st.probe.account_due(missing) {
                    return;
                }
            }
            let request = json!({ "subtype": "get_usage", "skip_behaviors": true });
            let Ok(response) = proc.control_for(request, Duration::from_secs(3)).await else { return };
            let mut st = session.st.lock();
            if current(&st, &proc, generation)
                && let Some(update) = st.tr.on_account_usage(&response)
                && let Some(shim) = session.shim()
            {
                shim.notify(vec![update]);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_quota_is_throttled_per_supported_session_without_polling() {
        let mut probe = Probe::default();
        assert!(!probe.account_due(true));
        probe.initialize(&json!({"claude_code_version":"2.1.312"}));
        assert!(!probe.account_due(false));
        assert!(probe.account_due(true));
        assert!(!probe.account_due(true));
        probe.last_account = Instant::now().checked_sub(Duration::from_secs(61));
        assert!(probe.account_due(true));
    }

    #[test]
    fn unknown_and_legacy_clis_never_receive_a_full_count_request() {
        let mut probe = Probe::default();
        for (version, supported) in
            [("2.1.312", true), ("2.1.348", true), ("2.1.311", false), ("dev", false), ("2.1.99", false)]
        {
            probe.initialize(&json!({"claude_code_version":version}));
            assert_eq!(probe.supported, supported);
        }
        probe.initialize(&json!({}));
        assert!(!probe.supported);
    }
}
