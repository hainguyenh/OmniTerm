//! Coding agents (Claude Code, Codex, Copilot…) driven over the Agent Client Protocol.
//!
//! A task is one agent conversation, working in its own git worktree or in the project
//! checkout. Each task runs its agent's ACP server as a child process (newline-delimited
//! JSON-RPC over stdio), folds `session/update` notifications into a timeline, and streams
//! timeline and status changes to the subscribed window. Tasks are saved under the
//! project's store directory and survive restarts; the agent session is reloaded on the
//! next prompt when the agent supports `session/load`.

mod acp;
mod chat_profiles;
mod checkpoint;
mod config;
mod conversation;
mod drafts;
mod external;
pub mod mcp;
mod model;
mod native;
mod profile_sessions;
mod provider;
mod queue;
pub mod registry;
mod skills;
mod timeline;
mod worktree;

pub use external::{ExternalSession, ExternalSessionSource, SessionFolderStatus, validate_session_folder};
pub use model::*;

use conversation::{Conversation, SavedSubagent, Session};
use ide_core::settings::SessionStoreKind;
use ide_core::{IdeError, IdeResult, IpcPath};
#[cfg(test)]
use ide_jsonrpc::Framing;
use ide_jsonrpc::session::SessionProcesses;
use ide_jsonrpc::{Handler, Peer, RpcError, codes};
use ide_vcs::Repo;
use parking_lot::{Mutex, RwLock};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

/// Receives the events of one project's tasks.
pub type AgentSink = Arc<dyn Fn(AgentEvent) + Send + Sync>;

/// Entry changes are batched for this long before they are sent.
const FLUSH_DELAY: Duration = Duration::from_millis(40);
/// Updates that arrive this late after `session/load` returns are still replayed history.
const REPLAY_GRACE: Duration = Duration::from_millis(300);
/// Notifications are delivered on their own thread: the last `session/update`s of a turn
/// can trail its `session/prompt` response by this much.
const TURN_GRACE: Duration = Duration::from_millis(100);
/// How long after the last pending work of a completed turn the agent may take to answer it,
/// before the turn is announced as finished.
const FINISH_GRACE: Duration = Duration::from_secs(3);

/// Bound attachment preparation and the receipt separately: before the write a
/// timeout is a refusal; afterwards replaying may duplicate a delivered prompt.
const STEER_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a message waits for the project's files to be kept (see `Task::keep_files`).
const CHECKPOINT_WAIT: Duration = Duration::from_secs(5);
const UNCONFIRMED: &str = "Delivery unconfirmed. Check the conversation before resending.";

enum SteerFailure {
    Rejected(AgentPrompt),
    Unconfirmed,
}
const STDERR_LINES: usize = 20;
/// How often a chat that waits to be stopped looks whether it still is idle.
const IDLE_CHECK: Duration = Duration::from_secs(30);
/// Updates of a session's state rather than its conversation.
const SESSION_STATE: [&str; 5] =
    ["session_info_update", "config_option_update", "current_mode_update", "available_commands_update", "usage_update"];
/// A native agent's own update: it is about to retry a failed API request (see [`AgentRetry`]).
pub(crate) const RETRY_UPDATE: &str = "omniterm_retry";
/// A native agent's own update: the usage limits of its account (see [`AgentLimit`]).
pub(crate) const LIMITS_UPDATE: &str = "omniterm_limits";
/// A native agent's own update: its account's credits and reset credits left.
pub(crate) const ACCOUNT_UPDATE: &str = "omniterm_account";
/// A native agent's own update: the background tasks its session runs
/// (see [`TaskState::background_tasks`]).
pub(crate) const BACKGROUND_TASKS_UPDATE: &str = "omniterm_background_tasks";
/// A native agent's own update: its guess at the user's next message
/// (see [`AgentTask::suggestion`]).
pub(crate) const SUGGESTION_UPDATE: &str = "omniterm_suggestion";
/// A native agent's own update: it started (`working`) or ended work that no prompt of
/// ours asked for, such as answering a finished background task (see [`TaskState::unprompted`]).
pub(crate) const UNPROMPTED_UPDATE: &str = "omniterm_unprompted";
/// Referenced files up to this size are embedded in the prompt (when the agent takes it).
const MAX_EMBED: u64 = 256 * 1024;
/// How long a probe waits for the agent to answer `initialize`.
const PROBE_TIMEOUT: Duration = Duration::from_secs(30);
/// How long deleting a task waits for its agent to exit before removing the worktree.
const EXIT_WAIT: Duration = Duration::from_secs(5);

/// The agent tasks of one project.
pub struct AgentManager {
    shared: Arc<Shared>,
    tasks: RwLock<HashMap<String, Arc<Task>>>,
    suggestions_hook: SuggestionsHook,
}

pub struct AgentPaths {
    pub project_root: PathBuf,
    /// One `<task id>.json` per task.
    pub store_dir: PathBuf,
    /// Parent of the tasks' worktrees.
    pub worktrees_dir: PathBuf,
    /// Settings each agent offered last time (shared by all projects), and its commands per project.
    pub models_file: PathBuf,
    /// User-defined agents, one `<id>.toml` each (`name`, `command`, `args`, `env`).
    pub custom_agents_dir: Option<PathBuf>,
    /// The user's home: its `.claude` holds their own skills and commands.
    pub home_dir: Option<PathBuf>,
}

/// Starts the ACP server of a provider in a directory, speaking to `client`.
type Connector = Arc<
    dyn Fn(
            &provider::ProviderSpec,
            &Path,
            Arc<dyn Handler>,
            Box<dyn Fn(String) + Send + Sync>,
            &SessionProcesses,
        ) -> std::io::Result<Peer>
        + Send
        + Sync,
>;

/// Returns the configured MCP servers (User and Workspace) for this project.
pub type McpServersFn = dyn Fn() -> Vec<McpServer> + Send + Sync;

/// Returns the session folders the user added in settings.
pub type SessionFoldersFn = dyn Fn() -> Vec<ide_core::settings::SessionFolder> + Send + Sync;

/// Whether the user wants suggested prompts (Settings › Agents).
pub type SuggestionsFn = dyn Fn() -> bool + Send + Sync;

/// How long an agent stays idle before it is stopped, `None` for never (Settings › Agents).
pub type IdleReleaseFn = dyn Fn() -> Option<Duration> + Send + Sync;
type SuggestionsHook = Arc<RwLock<Option<Arc<SuggestionsFn>>>>;

struct Shared {
    paths: AgentPaths,
    runtime: tokio::runtime::Handle,
    connector: Connector,
    /// Who receives events, by subscriber name (a window label): one sink each.
    sinks: RwLock<Vec<(String, AgentSink)>>,
    known: Mutex<HashMap<String, Known>>,
    providers: RwLock<Vec<provider::ProviderSpec>>,
    /// Last probe of each provider.
    probes: Mutex<HashMap<String, AgentProbe>>,
    /// How Claude Code is asked for its commands, models and efforts without a task.
    discoverer: RwLock<drafts::Discoverer>,
    /// What Claude Code answered for each New Task account and folder.
    drafts: Mutex<drafts::Drafts>,
    /// One pre-session lookup of commands and settings per provider, including failed attempts.
    command_fetches: Mutex<HashMap<String, tokio::sync::watch::Receiver<bool>>>,
    idle_release_hook: RwLock<Option<Arc<IdleReleaseFn>>>,
    mcp_servers_hook: RwLock<Option<Arc<McpServersFn>>>,
    session_folders_hook: RwLock<Option<Arc<SessionFoldersFn>>>,
}

/// What an agent offered in its last session, for the New Task page.
#[derive(Clone, Default, Serialize, Deserialize)]
struct Known {
    #[serde(default)]
    config: Vec<AgentConfigOption>,
    /// Thinking levels reported for each model value, including its last choice.
    #[serde(default, rename = "thoughtLevels")]
    thought_levels: BTreeMap<String, Vec<AgentConfigOption>>,
    /// By project root: skills and custom commands differ per project.
    #[serde(default, rename = "projectCommands")]
    commands: HashMap<String, Vec<AgentCommand>>,
}

impl Shared {
    fn spec(&self, id: &str) -> Option<provider::ProviderSpec> {
        self.providers.read().iter().find(|p| p.id == id).cloned()
    }

    fn idle_release(&self) -> Option<Duration> {
        let hook = self.idle_release_hook.read().clone();
        hook.map_or_else(|| ide_core::settings::AgentSettings::default().idle_release(), |hook| hook())
    }

    fn emit(&self, event: AgentEvent) {
        // Sinks run outside the lock: one that takes its time or unsubscribes holds nobody else up.
        let sinks: Vec<AgentSink> = self.sinks.read().iter().map(|(_, sink)| sink.clone()).collect();
        if let Some((last, others)) = sinks.split_last() {
            for sink in others {
                sink(event.clone());
            }
            last(event);
        }
    }

    fn mcp_servers_for_session(&self, provider: &str, init: &acp::Negotiated) -> Vec<Value> {
        let mut servers = mcp_servers_for(init.mcp_stdio(), &self.paths.project_root);
        let configured = self.mcp_servers_hook.read().as_ref().map(|hook| hook()).unwrap_or_default();
        servers.extend(mcp::acp_mcp_servers(&configured, provider, init));
        servers
    }

    fn known_config(&self, provider: &str) -> Vec<AgentConfigOption> {
        let mut config = self.known.lock().get(provider).map(|k| k.config.clone()).unwrap_or_default();
        // Model-specific options are offered separately, never as provider-wide defaults.
        config.retain(|o| !matches!(o.category.as_deref(), Some("thought_level" | "mcp")));
        config::add_client_options(provider, &mut config);
        if let Some((o, v)) = config::bypass_mode(&config).map(|(o, v)| (o.id.clone(), v.value.clone()))
            && let Some(o) = config.iter_mut().find(|c| c.id == o)
        {
            o.current = Some(v);
        }
        if let Some(o) = config.iter_mut().find(|o| o.id == config::CURSOR_APPROVAL) {
            o.current = Some("bypass".into());
        }
        config
    }

    /// The commands the agent offered last time in this project.
    fn known_commands(&self, provider: &str) -> Vec<AgentCommand> {
        let cache = self.known.lock();
        cache.get(provider).and_then(|k| k.commands.get(&self.root_key())).cloned().unwrap_or_default()
    }

    async fn fetch_settings(self: &Arc<Self>, spec: provider::ProviderSpec) {
        let mut ready = {
            let mut fetches = self.command_fetches.lock();
            fetches
                .entry(spec.id.clone())
                .or_insert_with(|| {
                    let (done, ready) = tokio::sync::watch::channel(false);
                    let shared = self.clone();
                    // Keep the lookup alive if a composer unmounts while it is waiting.
                    self.runtime.spawn(async move {
                        if let Ok(found) = shared.discover(spec.clone(), shared.paths.project_root.clone()).await {
                            let commands =
                                config::commands_of(&json!({ "availableCommands": found.commands }), &spec.id);
                            let options = config::options_of(&json!({ "configOptions": found.options }));
                            let levels = drafts::levels_of(found.efforts);
                            let _ = tokio::task::spawn_blocking(move || {
                                // Notifies subscribers itself when the discovery
                                // changed the cached config; unchanged results
                                // stay silent.
                                shared.remember_discovered(&spec.id, &options, &commands, &levels);
                            })
                            .await;
                        }
                        let _ = done.send(true);
                    });
                    ready
                })
                .clone()
        };
        while !*ready.borrow_and_update() {
            if ready.changed().await.is_err() {
                break;
            }
        }
    }

    fn has_config(&self, provider: &str) -> bool {
        self.known.lock().get(provider).is_some_and(|k| !k.config.is_empty())
    }

    /// Whether the thinking levels of every model the agent offers are known (#1686).
    fn knows_all_levels(&self, provider: &str) -> bool {
        let cache = self.known.lock();
        let Some(known) = cache.get(provider) else { return false };
        known
            .config
            .iter()
            .filter(|o| o.category.as_deref() == Some("model"))
            .flat_map(|o| &o.values)
            .all(|v| known.thought_levels.contains_key(&v.value))
    }

    fn root_key(&self) -> String {
        self.paths.project_root.to_string_lossy().into_owned()
    }

    /// Cache levels only when `model` confirms which model the session reported them for.
    fn remember(
        &self,
        provider: &str,
        config: Option<&[AgentConfigOption]>,
        commands: Option<&[AgentCommand]>,
        model: Option<&str>,
    ) {
        self.remember_inner(provider, config, commands, model, &[], false);
    }

    /// `levels`: each model's thinking-level options, so a new task offers them for any model
    /// it picks (#1686). A session's report for a model wins over these.
    fn remember_discovered(
        &self,
        provider: &str,
        config: &[AgentConfigOption],
        commands: &[AgentCommand],
        levels: &[(String, Vec<AgentConfigOption>)],
    ) {
        self.remember_inner(provider, Some(config), Some(commands), model_of(config).as_deref(), levels, true);
    }

    fn remember_inner(
        &self,
        provider: &str,
        config: Option<&[AgentConfigOption]>,
        commands: Option<&[AgentCommand]>,
        model: Option<&str>,
        discovered_levels: &[(String, Vec<AgentConfigOption>)],
        discovered: bool,
    ) {
        // Keep the update and its disk write ordered; a session report wins over discovery.
        let mut cache = self.known.lock();
        let known = cache.entry(provider.to_owned()).or_default();
        let mut changed = false;
        for (model, levels) in discovered_levels {
            if !known.thought_levels.contains_key(model) {
                known.thought_levels.insert(model.clone(), levels.clone());
                changed = true;
            }
        }
        if let Some(c) = config.filter(|_| !discovered || known.config.is_empty()) {
            if let Some(model) = model {
                let levels: Vec<_> =
                    c.iter().filter(|o| o.category.as_deref() == Some("thought_level")).cloned().collect();
                if known.thought_levels.get(model) != Some(&levels) {
                    known.thought_levels.insert(model.to_owned(), levels);
                    changed = true;
                }
            }
            // MCP controls and Claude workflow eligibility describe one session, not provider defaults.
            let provider_config: Vec<_> = c
                .iter()
                .filter(|o| !matches!(o.category.as_deref(), Some("mcp" | native::claude::ULTRACODE)))
                .cloned()
                .collect();
            if !provider_config.is_empty() && known.config != provider_config {
                known.config = provider_config;
                changed = true;
            }
        }
        let root = self.root_key();
        if let Some(c) = commands.filter(|c| {
            !c.is_empty()
                && (!discovered || known.commands.get(&root).is_none_or(Vec::is_empty))
                && known.commands.get(&root).map(Vec::as_slice) != Some(c)
        }) {
            known.commands.insert(root, c.to_vec());
            changed = true;
        }
        if !changed {
            return;
        }
        if let Ok(bytes) = serde_json::to_vec_pretty(&*cache)
            && let Err(e) = write_file(&self.paths.models_file, &bytes)
        {
            tracing::warn!("saving agent settings: {e}");
        }
        // The cached provider config actually changed (a session report, discovery,
        // or a turn update): tell subscribers to re-list, so a changed model list
        // reaches the composer without waiting for the next task (#1490). Unchanged
        // reports stay silent, so routine session traffic emits nothing. The cache
        // lock is released first; the sink never runs under it.
        drop(cache);
        self.emit(AgentEvent::Providers);
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TaskFile {
    task: AgentTask,
    session_id: Option<String>,
    entries: Vec<AgentEntry>,
    /// Settings the user chose, re-applied to every new or reloaded session.
    #[serde(default)]
    wanted: Vec<AgentConfigChoice>,
    /// In the project's own checkout: files already changed when the task started.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    before: BTreeMap<String, worktree::Stamp>,
    /// The folder (in the task store) with copies of the `before` files, for rolling back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    saved: Option<String>,
    /// The folder (in the task store) with the checkpoints its messages name. A fork shares it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    checkpoints: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    subagents: Vec<SavedSubagent>,
    /// Turns to drop from the session once it is loaded (a fork of an earlier point).
    #[serde(default, skip_serializing_if = "is_zero")]
    pending_rollback: u32,
    /// The user named the task: its agent's own title updates no longer replace it.
    #[serde(default, skip_serializing_if = "is_false")]
    title_renamed: bool,
    /// Environment variables this task's agent starts with on top of its provider's
    /// (a selected chat profile or an imported Claude session's `CLAUDE_CONFIG_DIR`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    env: BTreeMap<String, String>,
    /// The conversation shown is not the session's: the next `session/load` replaces it with
    /// the history the agent replays (an imported session, or one the CLI continued since).
    #[serde(default, skip_serializing_if = "is_false")]
    adopt_history: bool,
}

struct TaskState {
    task: AgentTask,
    /// Live, model-applicable quota windows with no reset time. A different window
    /// must not clear them. Only the suspended flag survives the peer's lifetime.
    blocked_windows: HashSet<String>,
    session_id: Option<String>,
    conversation: Conversation,
    wanted: Vec<AgentConfigChoice>,
    before: Arc<BTreeMap<String, worktree::Stamp>>,
    saved: Option<String>,
    /// See `TaskFile::checkpoints`.
    checkpoints: Option<String>,
    pending_rollback: u32,
    /// The user named the task; see `TaskFile::title_renamed`.
    title_renamed: bool,
    /// A turn is running or about to (prompts arriving now are queued).
    busy: bool,
    /// The current turn's prompt is not answered yet (see `Task::set_suggestion`).
    prompting: bool,
    /// The agent works on its own, outside any turn of ours (see [`UNPROMPTED_UPDATE`]):
    /// it shows as running, and is neither released nor rewound under it.
    unprompted: bool,
    /// Background tasks the agent reported as running (`run_in_background` commands and
    /// the like), as it sent them: unlike a turn they outlive it, so an idle release
    /// waits for the last one. A (re)started process runs nothing yet.
    background_tasks: Vec<Value>,
    /// See `TaskFile::env`.
    env: BTreeMap<String, String>,
    /// See `TaskFile::adopt_history`.
    adopt_history: bool,
    /// A turn completed while work was still pending: its "finished" event is owed until
    /// nothing is (see `Task::refresh_working`).
    finish_due: bool,
    /// The account's last reading, for a window or browser that connects after it.
    quota: QuotaReading,
}

/// What the agent last reported of its account. Live only.
#[derive(Default)]
struct QuotaReading {
    provider: String,
    limits: Vec<AgentLimit>,
    /// When `limits` were reported; `None`: never.
    reported_ms: Option<f64>,
    credits: Option<AgentCredits>,
    reset_credits: Option<u32>,
}

impl QuotaReading {
    /// The events that tell a new subscriber the same.
    fn replay(&self, task: &str) -> Vec<AgentEvent> {
        let mut events = Vec::new();
        if self.credits.is_some() || self.reset_credits.is_some() {
            events.push(AgentEvent::Account {
                task: task.to_owned(),
                credits: self.credits.clone(),
                reset_credits: self.reset_credits,
            });
        }
        if let Some(reported_ms) = self.reported_ms {
            events.push(AgentEvent::Limits {
                task: task.to_owned(),
                provider: self.provider.clone(),
                limits: self.limits.clone(),
                credits: None,
                reported_ms,
            });
        }
        events
    }
}

impl TaskState {
    fn can_dispatch_next(&self) -> bool {
        self.task.queue.first().is_some_and(|q| !q.delivery_uncertain)
    }

    /// A turn or the agent's own work is going on.
    fn working(&self) -> bool {
        self.busy || self.unprompted
    }

    /// Sub-agents and background commands that still have to report. What the agent calls
    /// ambient (live-update watchers and other housekeeping) is not activity.
    fn has_pending_work(&self) -> bool {
        self.background_tasks.iter().any(|t| t.get("ambient").and_then(Value::as_bool) != Some(true))
            || self.conversation.has_running_subagents()
    }

    /// Nothing the agent started is still going: no turn, no work of its own, no background task
    /// (ambient ones too), no command or other tool call, and no subagent. Only then may its
    /// process be stopped: what still ran would be lost, its result never reaching the chat.
    fn at_rest(&self) -> bool {
        !self.working() && self.background_tasks.is_empty() && !self.conversation.has_open_work()
    }

    /// The one rule for "this chat is working", which every surface reads. Waiting for the
    /// user's answer, and a chat the user suspended, are not working.
    fn is_working(&self) -> bool {
        !matches!(self.task.status, AgentStatus::Archived | AgentStatus::NeedsInput)
            && !self.manually_paused()
            && (self.working()
                || matches!(self.task.status, AgentStatus::Starting | AgentStatus::Running)
                || self.has_pending_work())
    }

    /// The status of a task with no turn of ours to wait for.
    fn resting(&self) -> AgentStatus {
        if self.unprompted { AgentStatus::Running } else { AgentStatus::Ready }
    }

    fn enter(&mut self, status: AgentStatus, error: Option<String>) {
        self.task.retry = None;
        self.task.status = status;
        self.task.error = error;
        self.task.updated_ms = now_ms();
    }

    fn manually_paused(&self) -> bool {
        self.task.paused && self.task.pause_reason.as_deref() != Some("quota")
    }

    fn hold_for_quota(&mut self) {
        self.task.pause_reason = Some(if self.manually_paused() { "quotaWhileSuspended" } else { "quota" }.into());
        self.task.paused = true;
    }
}

/// Identifies one connection to an agent, from before its session is ready.
#[derive(Default)]
struct Connection {
    /// It works on its own, reported before it went live. Kept here rather than in the task,
    /// so that it goes with a connection that never does.
    early_work: AtomicBool,
}

/// A running agent and its session.
#[derive(Clone)]
struct Live {
    /// A resumed task can reuse the session id but never this connection token.
    generation: Arc<Connection>,
    sign_in_message: String,
    peer: acp::Conn,
    session: String,
    capabilities: AgentCapabilities,
    /// `promptCapabilities.embeddedContext`: referenced files are sent with their text.
    embedded: bool,
    /// `session/load`: the process can be stopped between turns and the session reloaded.
    resumable: bool,
    init: acp::Negotiated,
}

struct Task {
    id: String,
    shared: Arc<Shared>,
    state: Mutex<TaskState>,
    live: Mutex<Option<Live>>,
    processes: SessionProcesses,
    /// Serializes starting the agent.
    connecting: tokio::sync::Mutex<()>,
    /// Unanswered permission requests: where to send the chosen option id.
    permissions: Mutex<HashMap<u32, std::sync::mpsc::Sender<Option<String>>>>,
    next_permission: AtomicU32,
    /// Set while `session/load` replays history we already have.
    replaying: AtomicBool,
    /// Set while `session/load` replays history the task adopts (`TaskFile::adopt_history`).
    adopting: AtomicBool,
    /// Keep a mid-turn send and its acknowledgement inside the same turn. The item
    /// stays in the queue until accepted; edits and queue drainage cannot race it.
    steering: tokio::sync::Mutex<()>,
    /// The user stopped the current turn. A stop that reaches the agent before it took the
    /// prompt can be ignored, so it is sent again once the turn shows signs of life.
    cancel_pending: AtomicBool,
    /// The agent reported something for the current turn.
    turn_started: AtomicBool,
    /// Turns sent so far: an idle release scheduled before the latest one is void.
    turns: AtomicU64,
    /// Bumped by each idle release scheduled, and when the agent's last background task
    /// finishes: one scheduled before that is void, the usual delay starts over.
    idle_epoch: AtomicU64,
    /// Settings already sent this session (`(option, value)`), so a refusal is not retried.
    config_sent: Mutex<HashSet<(String, String)>>,
    dirty: Mutex<BTreeSet<(Session, usize)>>,
    /// How much of each session's streaming message was last sent, so the next flush sends the rest.
    streamed: Mutex<HashMap<Session, Sent>>,
    flush_scheduled: AtomicBool,
    stderr: Mutex<VecDeque<String>>,
    /// Set by `delete`; held while saving.
    deleted: Mutex<bool>,
}

impl AgentManager {
    #[cfg(test)]
    fn set_idle_release(&self, delay: Duration) {
        self.set_idle_release_hook(Box::new(move || Some(delay)));
    }

    /// Loads the project's saved tasks. Spawned work runs on `runtime`.
    pub fn new(paths: AgentPaths, runtime: tokio::runtime::Handle) -> Self {
        let suggestions_hook = SuggestionsHook::default();
        let hook = suggestions_hook.clone();
        let suggest: Arc<SuggestionsFn> = Arc::new(move || {
            let hook = hook.read().clone();
            hook.is_some_and(|hook| hook())
        });
        let connector: Connector = Arc::new(move |spec, cwd, client, on_stderr, processes| match spec.driver {
            provider::Driver::Acp => {
                Peer::spawn_session(&spec.command, &spec.args, cwd, &spec.env, client, on_stderr, processes)
            }
            provider::Driver::Codex => native::codex::connect(spec, cwd, client, on_stderr, processes),
            provider::Driver::Claude => {
                native::claude::connect(spec, cwd, client, on_stderr, processes, suggest.clone())
            }
        });
        Self { suggestions_hook, ..Self::with_connector(paths, runtime, connector) }
    }

    fn with_connector(paths: AgentPaths, runtime: tokio::runtime::Handle, connector: Connector) -> Self {
        let known =
            std::fs::read(&paths.models_file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let providers = RwLock::new(provider::load(paths.custom_agents_dir.as_deref()));
        let shared = Arc::new(Shared {
            paths,
            runtime,
            connector,
            sinks: RwLock::default(),
            known: Mutex::new(known),
            providers,
            probes: Mutex::new(HashMap::new()),
            discoverer: RwLock::new(drafts::cli_discoverer()),
            drafts: Mutex::new(HashMap::new()),
            command_fetches: Mutex::new(HashMap::new()),
            idle_release_hook: RwLock::new(None),
            mcp_servers_hook: RwLock::new(None),
            session_folders_hook: RwLock::new(None),
        });
        let mut tasks = HashMap::new();
        for file in std::fs::read_dir(&shared.paths.store_dir).into_iter().flatten().flatten() {
            let path = file.path();
            if path.extension().is_none_or(|e| e != "json") {
                continue;
            }
            match std::fs::read(&path)
                .map_err(|e| e.to_string())
                .and_then(|b| serde_json::from_slice::<Value>(&b).map_err(|e| e.to_string()))
                .and_then(|v| serde_json::from_value::<TaskFile>(upgrade(v)).map_err(|e| e.to_string()))
            {
                Ok(mut f) => {
                    // The agent process did not survive the restart: whatever was in flight is over.
                    if matches!(f.task.status, AgentStatus::Running | AgentStatus::NeedsInput | AgentStatus::Starting) {
                        f.task.status = AgentStatus::Ready;
                    }
                    f.task.retry = None;
                    f.task.background.clear();
                    f.task.working = false;
                    let task = Task::restore(f, shared.clone());
                    task.state.lock().conversation.settle(now_ms());
                    tasks.insert(task.id.clone(), task);
                }
                Err(e) => tracing::warn!("skipping agent task {}: {e}", path.display()),
            }
        }
        Self { shared, tasks: RwLock::new(tasks), suggestions_hook: SuggestionsHook::default() }
    }

    /// Routes events to `sink` as well as to the other subscribers, replacing only an earlier
    /// sink of the same `subscriber` (a reload); returns every task, and sends `sink` the last
    /// quota reading of each. `sink` must not block.
    pub fn subscribe(&self, subscriber: &str, sink: AgentSink) -> Vec<AgentTask> {
        {
            let mut sinks = self.shared.sinks.write();
            match sinks.iter_mut().find(|(name, _)| name == subscriber) {
                Some(entry) => entry.1 = sink.clone(),
                None => sinks.push((subscriber.to_owned(), sink.clone())),
            }
        }
        let mut readings = Vec::new();
        let mut tasks: Vec<AgentTask> = Vec::new();
        for task in self.tasks.read().values() {
            let s = task.state.lock();
            readings.extend(s.quota.replay(&task.id));
            tasks.push(s.task.clone());
        }
        for event in readings {
            sink(event);
        }
        tasks.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
        tasks
    }

    /// Tasks whose agent is at work (see `TaskState::is_working`).
    pub fn working_count(&self) -> usize {
        self.tasks.read().values().filter(|task| task.state.lock().is_working()).count()
    }

    /// Stops sending events to `subscriber`; the other subscribers keep theirs.
    pub fn unsubscribe(&self, subscriber: &str) {
        self.shared.sinks.write().retain(|(name, _)| name != subscriber);
    }

    /// The agents (custom ones re-read), whether each is installed, and what they offered last time.
    pub fn providers(&self) -> Vec<AgentProvider> {
        let specs = provider::load(self.shared.paths.custom_agents_dir.as_deref());
        let in_use: std::collections::HashSet<String> =
            self.tasks.read().values().map(|t| t.state.lock().task.provider.clone()).collect();
        let list = specs
            .iter()
            .filter(|p| !provider::is_unlisted(p) || in_use.contains(&p.id))
            .map(|p| {
                let mut info = provider::describe(p);
                info.config = self.shared.known_config(&p.id);
                info.thought_levels =
                    self.shared.known.lock().get(&p.id).map(|k| k.thought_levels.clone()).unwrap_or_default();
                info.commands = self.shared.known_commands(&p.id);
                info
            })
            .collect();
        let mut prev = self.shared.providers.write();
        let unchanged = |id: &str| {
            let old = prev.iter().find(|p| p.id == id);
            let new = specs.iter().find(|p| p.id == id);
            matches!((old, new), (Some(a), Some(b)) if a.command == b.command && a.args == b.args && a.env == b.env)
        };
        self.shared.probes.lock().retain(|id, _| unchanged(id));
        self.shared.drafts.lock().retain(|route, _| unchanged(&route.provider));
        *prev = specs;
        list
    }

    /// Overrides built-in `id`'s command with `command` (the driver and arguments stay
    /// the built-in's) through its agent file, or returns it to auto-detection with `None`.
    pub fn set_builtin_command(&self, id: &str, command: Option<String>) -> IdeResult<()> {
        let Some(dir) = self.shared.paths.custom_agents_dir.clone() else {
            return Err(IdeError::unavailable("there is no custom agents directory"));
        };
        provider::set_builtin_command(&dir, id, command.as_deref())
    }

    /// Sets the environment variables built-in `id` starts with; empty clears them.
    pub fn set_builtin_env(&self, id: &str, env: std::collections::BTreeMap<String, String>) -> IdeResult<()> {
        let Some(dir) = self.shared.paths.custom_agents_dir.clone() else {
            return Err(IdeError::unavailable("there is no custom agents directory"));
        };
        provider::set_builtin_env(&dir, id, env)
    }

    /// Re-reads configured/installed agents, drops cached probes, and notifies subscribers.
    pub fn reload_providers(&self) {
        let specs = provider::load(self.shared.paths.custom_agents_dir.as_deref());
        *self.shared.providers.write() = specs;
        self.shared.probes.lock().clear();
        self.shared.drafts.lock().clear();
        self.shared.emit(AgentEvent::Providers);
    }

    /// Provides the user and workspace MCP servers configured in settings.
    pub fn set_mcp_servers_hook(&self, hook: Box<McpServersFn>) {
        *self.shared.mcp_servers_hook.write() = Some(Arc::from(hook));
    }

    /// Provides the user's choice on suggested prompts, off without one. A chat already
    /// connected keeps the choice it started with.
    pub fn set_suggestions_hook(&self, hook: Box<SuggestionsFn>) {
        *self.suggestions_hook.write() = Some(Arc::from(hook));
    }

    /// Provides how long an agent stays idle before it is stopped; the default without one.
    pub fn set_idle_release_hook(&self, hook: Box<IdleReleaseFn>) {
        *self.shared.idle_release_hook.write() = Some(Arc::from(hook));
    }

    /// Provides the extra session folders the user added in settings.
    pub fn set_session_folders_hook(&self, hook: Box<SessionFoldersFn>) {
        *self.shared.session_folders_hook.write() = Some(Arc::from(hook));
    }

    /// The slash commands to complete for `provider`, in `task`'s directory or (without one)
    /// in the project: what the agent offered last time there, unadvertised builtins,
    /// and, for Claude Code, skills and custom commands on disk it has not listed.
    pub async fn commands(&self, provider: &str, task: Option<&str>) -> IdeResult<Vec<AgentCommand>> {
        let (provider, offered, cwd) = match task {
            Some(id) => {
                let task = self.task(id)?;
                let s = task.state.lock();
                (s.task.provider.clone(), s.task.commands.clone(), s.task.cwd.0.clone())
            }
            None => (provider.to_owned(), self.shared.known_commands(provider), self.shared.paths.project_root.clone()),
        };
        let mut offered = offered;
        if task.is_none()
            && (offered.is_empty() || !self.shared.has_config(&provider) || !self.shared.knows_all_levels(&provider))
            && let Some(spec) = self.shared.spec(&provider).filter(|s| s.driver == provider::Driver::Claude)
        {
            self.shared.fetch_settings(spec).await;
            offered = self.shared.known_commands(&provider);
        }
        let user_dir = self.shared.paths.home_dir.as_ref().map(|home| home.join(".claude"));
        self.with_local_commands(&provider, offered, cwd, user_dir).await
    }

    /// `offered` plus the agent's unadvertised builtins and, for Claude Code, the skills and
    /// custom commands on disk from `cwd` and in the account's `user_dir`.
    async fn with_local_commands(
        &self,
        provider: &str,
        mut offered: Vec<AgentCommand>,
        cwd: PathBuf,
        user_dir: Option<PathBuf>,
    ) -> IdeResult<Vec<AgentCommand>> {
        // Commands the agent implements itself and never lists (its CLI builtins):
        // merged without duplicating what `availableCommands` or the disk offer.
        for &(name, description) in builtin_commands(provider) {
            if !offered.iter().any(|c| c.name == name) {
                offered.push(AgentCommand {
                    name: name.to_owned(),
                    description: description.to_owned(),
                    hint: None,
                    source: AgentCommandSource::Command,
                });
            }
        }
        if provider != "claude" && provider != "claude-acp" {
            return Ok(offered);
        }
        let home = self.shared.paths.home_dir.clone();
        let found = blocking(move || Ok(skills::discover(&cwd, home.as_deref(), user_dir.as_deref()))).await?;
        Ok(skills::merge(offered, found))
    }

    fn task(&self, id: &str) -> IdeResult<Arc<Task>> {
        self.tasks.read().get(id).cloned().ok_or_else(|| IdeError::not_found(format!("no agent task {id}")))
    }

    /// Map the selected task directory to its original project. Fails unless the
    /// task still runs in `selected`; a worktree must belong to this project's store.
    pub fn reference_project(&self, id: &str, selected: &Path) -> IdeResult<PathBuf> {
        let task = self.task(id)?;
        let (cwd, original, isolation) = {
            let state = task.state.lock();
            let task = &state.task;
            (task.cwd.0.clone(), task.project_root.clone(), task.isolation)
        };
        let original = original.map(|p| p.0).unwrap_or_else(|| self.shared.paths.project_root.clone());
        if cwd != selected || !cwd.is_absolute() || dunce::canonicalize(&cwd)? != cwd {
            return Err(IdeError::invalid("The chat folder changed"));
        }
        match isolation {
            // Imported local chats may store the workspace container as the
            // original project. The host must check the exact selected member.
            Isolation::Local => Ok(cwd),
            Isolation::Worktree
                if cwd.parent() == Some(dunce::canonicalize(&self.shared.paths.worktrees_dir)?.as_path()) =>
            {
                Ok(original)
            }
            _ => Err(IdeError::invalid("The chat folder is outside this project")),
        }
    }

    /// The folders of the tasks that work in this project's own worktrees, resolved.
    pub fn worktree_folders(&self) -> Vec<PathBuf> {
        let Ok(store) = dunce::canonicalize(&self.shared.paths.worktrees_dir) else { return Vec::new() };
        let folders: Vec<PathBuf> = self
            .tasks
            .read()
            .values()
            .filter_map(|t| {
                let state = t.state.lock();
                (state.task.isolation == Isolation::Worktree).then(|| state.task.cwd.0.clone())
            })
            .collect();
        folders
            .into_iter()
            .filter_map(|cwd| dunce::canonicalize(cwd).ok())
            .filter(|cwd| cwd.parent() == Some(store.as_path()))
            .collect()
    }

    /// The entries of the task's conversation, or of its subagent `subagent`'s.
    pub fn entries(&self, id: &str, subagent: Option<String>) -> IdeResult<Vec<AgentEntry>> {
        let task = self.task(id)?;
        let s = task.state.lock();
        let timeline = s.conversation.timeline(&subagent).ok_or_else(|| IdeError::not_found("no such subagent"))?;
        Ok(timeline.entries.clone())
    }

    /// Session ids the tasks already hold (native drivers reuse the CLI's own id).
    fn imported_session_ids(&self) -> HashSet<String> {
        self.tasks.read().values().filter_map(|t| t.state.lock().session_id.clone()).collect()
    }

    fn codex_session_home(&self) -> Option<PathBuf> {
        self.shared
            .spec("codex")
            .and_then(|spec| {
                spec.env.iter().find(|(key, _)| key == "CODEX_HOME").map(|(_, value)| PathBuf::from(value))
            })
            .or_else(|| ide_core::process::host_var_os("CODEX_HOME").map(PathBuf::from))
            .or_else(|| self.shared.paths.home_dir.clone().or_else(home_dir).map(|home| home.join(".codex")))
    }

    /// The folders the user added, each checked again now: one that no longer qualifies is
    /// reported with its problem and is not scanned.
    pub fn session_folders(&self) -> Vec<SessionFolderStatus> {
        let hook = self.shared.session_folders_hook.read().clone();
        hook.map(|hook| hook())
            .unwrap_or_default()
            .into_iter()
            .map(|folder| {
                let error = validate_session_folder(folder.kind, &folder.path).err();
                SessionFolderStatus { kind: folder.kind, path: folder.path, error }
            })
            .collect()
    }

    fn added_session_dirs(&self, kind: SessionStoreKind) -> Vec<PathBuf> {
        self.session_folders()
            .into_iter()
            .filter(|folder| folder.kind == kind && folder.error.is_none())
            .map(|folder| PathBuf::from(folder.path.trim()))
            .collect()
    }

    /// Every Claude configuration directory with session history, each once: the default
    /// places (this agent's env, the process, `~/.claude`, each named chat profile), then the
    /// folders the user added.
    fn claude_session_dirs(&self) -> Vec<PathBuf> {
        let Some(spec) = self.shared.spec("claude") else { return Vec::new() };
        let home = self.shared.paths.home_dir.clone().or_else(home_dir);
        let own = native::claude::cli::config_dir(&spec.env);
        let process = ide_core::process::host_var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from);
        let default = home.as_ref().map(|home| home.join(".claude"));
        let profiles = chat_profiles::directories(&spec, home.as_deref());
        let added = self.added_session_dirs(SessionStoreKind::Claude);
        external::claude_config_dirs(own.into_iter().chain(process).chain(default).chain(profiles).chain(added))
    }

    /// Whether `dir` is one of the session stores `provider` is listed from: what a client may
    /// name to import a session, rather than any folder it likes.
    pub fn is_session_store(&self, provider: &str, dir: &Path) -> bool {
        let stores = match provider {
            "claude" => self.claude_session_dirs(),
            "codex" => self.codex_session_dirs(),
            _ => return false,
        };
        let Ok(dir) = dunce::canonicalize(dir) else { return false };
        stores.iter().any(|store| dunce::canonicalize(store).is_ok_and(|store| store == dir))
    }

    /// Every Codex home with sessions: `CODEX_HOME` or `~/.codex`, then the folders added.
    fn codex_session_dirs(&self) -> Vec<PathBuf> {
        let added = self.added_session_dirs(SessionStoreKind::Codex);
        external::codex_homes(self.codex_session_home().into_iter().chain(added))
    }

    /// Sessions on this machine that no task holds yet, newest first (#312). Only the newest
    /// files of each store are read, more of them when `query` searches.
    pub fn external_sessions(&self, query: Option<&str>) -> Vec<ExternalSession> {
        let mut out = external::claude_sessions_in(&self.claude_session_dirs(), query);
        out.extend(external::codex_sessions_in(&self.codex_session_dirs(), query));
        if let Some(home) = self.shared.paths.home_dir.clone().or_else(home_dir)
            && self.shared.spec("agy").is_some()
        {
            out.extend(external::antigravity_sessions(&home.join(".gemini")));
        }
        let known = self.imported_session_ids();
        out.retain(|s| !known.contains(&s.session_id));
        external::browse(out, query)
    }

    /// Imports an external session as a task, loading and replaying its history (#312).
    ///
    /// With `config_dir` the session is looked up in that store folder and every launch of
    /// the task runs with `CLAUDE_CONFIG_DIR` (Claude Code) or `CODEX_HOME` (Codex) set to it,
    /// so it stays under the account that started it (a terminal pane's profile folder, or a
    /// folder the user added). It must be an absolute existing store folder that holds the session.
    pub fn import_session(&self, provider: &str, session_id: &str, config_dir: Option<&Path>) -> IdeResult<AgentTask> {
        if !matches!(provider, "claude" | "codex") {
            return Err(IdeError::invalid(format!("cannot import {provider} sessions")));
        }
        let spec = self.shared.spec(provider).ok_or_else(|| IdeError::invalid(format!("unknown agent {provider}")))?;
        let mut env = BTreeMap::new();
        if let Some(dir) = config_dir {
            if provider == "claude" {
                // A bare UUID: Claude Code names transcripts by it, and nothing else may reach a path.
                if uuid::Uuid::try_parse(session_id).is_err() {
                    return Err(IdeError::invalid(format!("not a Claude Code session id: {session_id}")));
                }
            }
            if !dir.is_absolute() || !dir.is_dir() {
                return Err(IdeError::invalid(format!("the session folder {} does not exist", dir.display())));
            }
            // A store has its own subfolder, and the session must be found inside it (below).
            if !dir.join(if provider == "claude" { "projects" } else { "sessions" }).is_dir() {
                return Err(IdeError::invalid(format!("{} is not a {provider} session folder", dir.display())));
            }
            let key = if provider == "claude" { "CLAUDE_CONFIG_DIR" } else { "CODEX_HOME" };
            env.insert(key.to_owned(), dir.to_string_lossy().into_owned());
        }
        if config_dir.is_some() {
            // A pane hands the same session over again (its earlier link was lost, or a new pane
            // resumed it): the task already holding it under this account continues it.
            let held = self
                .tasks
                .read()
                .values()
                .find(|t| {
                    let s = t.state.lock();
                    s.session_id.as_deref() == Some(session_id) && s.env == env
                })
                .cloned();
            if let Some(handle) = held {
                // Not running, so the CLI may have continued the session since the task last
                // held it: the task takes the session's history again, loaded right away.
                let idle = handle.live.lock().as_ref().is_none_or(|l| l.peer.is_closed());
                if idle && !handle.state.lock().busy {
                    handle.state.lock().adopt_history = true;
                    handle.persist();
                    self.unarchive(&handle.id)?;
                    handle.load_history();
                }
                return Ok(handle.state.lock().task.clone());
            }
        }
        if self.imported_session_ids().contains(session_id) {
            return Err(IdeError::invalid("that session is already a task"));
        }
        let sessions: Vec<ExternalSession> = if provider == "claude" {
            let dirs = config_dir.map_or_else(|| self.claude_session_dirs(), |dir| vec![dir.to_path_buf()]);
            dirs.iter().flat_map(|dir| external::claude_sessions_matching(dir, session_id)).collect()
        } else {
            let dirs = config_dir.map_or_else(|| self.codex_session_dirs(), |dir| vec![dir.to_path_buf()]);
            dirs.iter().flat_map(|dir| external::codex_sessions_matching(dir, session_id)).collect()
        };
        let found = sessions
            .into_iter()
            .find(|s| s.provider == provider && s.session_id == session_id)
            .ok_or_else(|| IdeError::not_found(format!("unknown {provider} session {session_id}")))?;
        let root = self.shared.paths.project_root.clone();
        let cwd = found.cwd.map(PathBuf::from).filter(|p| p.is_absolute()).unwrap_or_else(|| root.clone());
        let config = self.shared.known_config(&spec.id);
        let now = now_ms();
        let id = uuid::Uuid::new_v4().simple().to_string();
        let task = AgentTask {
            project_root: Some(IpcPath(root)),
            id,
            title: found.title,
            original_title: None,
            provider: spec.id.clone(),
            profile_id: None,
            profile_binding_key: None,
            model: model_of(&config),
            status: AgentStatus::Ready,
            isolation: Isolation::Local,
            cwd: IpcPath(cwd),
            branch: None,
            base: None,
            base_commit: None,
            error: None,
            created_ms: now,
            updated_ms: now,
            config,
            session_mcp_servers: None,
            commands: self.shared.known_commands(&spec.id),
            usage: None,
            queue: Vec::new(),
            paused: false,
            pause_reason: None,
            quota_blocked: false,
            capabilities: self.shared.probes.lock().get(&spec.id).map(|p| p.capabilities).unwrap_or_default(),
            resets_ms: None,
            retry: None,
            background: Box::default(),
            suggestion: None,
            working: false,
        };
        let file = TaskFile {
            task: task.clone(),
            session_id: Some(session_id.to_owned()),
            entries: Vec::new(),
            wanted: {
                let mut wanted = Vec::new();
                if spec.driver == provider::Driver::Claude {
                    native::claude::default_to_auto_mode(&mut wanted);
                }
                wanted
            },
            before: BTreeMap::new(),
            saved: None,
            checkpoints: None,
            subagents: Vec::new(),
            pending_rollback: 0,
            title_renamed: true,
            env,
            adopt_history: true,
        };
        let handle = Task::restore(file, self.shared.clone());
        self.tasks.write().insert(task.id.clone(), handle.clone());
        handle.emit_task();
        handle.persist();
        // The conversation shows as soon as the task opens, not after its first message.
        handle.load_history();
        Ok(task)
    }

    /// Named configurations the native chat route can select.
    pub fn chat_profiles(&self) -> Vec<AgentChatProfile> {
        self.shared.spec("claude").map_or_else(Vec::new, |spec| {
            chat_profiles::named(
                &spec,
                self.shared.paths.home_dir.as_deref(),
                chat_profiles::has_account_override(&spec, true),
            )
            .into_iter()
            .map(|profile| profile.public)
            .collect()
        })
    }

    pub async fn create(&self, req: NewAgentTask) -> IdeResult<AgentTask> {
        self.create_with_profile(req, None, None).await
    }

    /// Creates a task and sends its first message. The selected profile, if any, is pinned to it.
    pub async fn create_with_profile(
        &self,
        req: NewAgentTask,
        selected: Option<String>,
        binding_key: Option<String>,
    ) -> IdeResult<AgentTask> {
        let spec = self
            .shared
            .spec(&req.provider)
            .ok_or_else(|| IdeError::invalid(format!("unknown agent {}", req.provider)))?;
        let (profile_id, profile_binding_key, env) = {
            let spec = spec.clone();
            let home = self.shared.paths.home_dir.clone();
            blocking(move || {
                let overridden = chat_profiles::has_account_override(&spec, selected.is_some());
                chat_profiles::bind(&spec, home.as_deref(), selected.as_deref(), binding_key.as_deref(), overridden)
            })
            .await?
        };
        let prompt = clean(req.prompt).ok_or_else(|| IdeError::invalid("describe the task first"))?;
        let title = title_of(&prompt);
        let root = req.project_root.clone().map(|p| p.0).unwrap_or_else(|| self.shared.paths.project_root.clone());
        let project_root = Some(IpcPath(root.clone()));
        let (cwd, branch, base, base_commit, before) = match req.isolation {
            Isolation::Worktree => {
                // The UI offers worktrees for git projects only; state it when it isn't one.
                if Repo::discover(&root)?.is_none() {
                    return Err(IdeError::invalid(
                        "worktrees need a git repository: run the task in the local checkout",
                    ));
                }
                let dir = self.shared.paths.worktrees_dir.clone();
                let (t, b) = (title.clone(), req.base.clone());
                let c = blocking(move || worktree::create(&root, &dir, &t, b.as_deref())).await?;
                (c.path, Some(c.branch), Some(c.base), Some(c.base_commit), BTreeMap::new())
            }
            Isolation::Local => {
                let r = root.clone();
                let (head, before) =
                    blocking(move || Ok((worktree::head_of(&r).ok(), worktree::snapshot(&r).unwrap_or_default())))
                        .await?;
                let (base, commit) = head.unzip();
                (root, None, base, commit, before)
            }
        };
        // Until the session reports its own, show what the agent offered last time with the choices applied.
        let mut config = self.shared.known_config(&spec.id);
        for choice in &req.config {
            if let Some(o) = config.iter_mut().find(|o| o.id == choice.id) {
                o.current = Some(choice.value.clone());
            }
        }
        if let Some(model) = model_of(&config)
            && let Some(levels) = self.shared.known.lock().get(&spec.id).and_then(|k| k.thought_levels.get(&model))
        {
            config.extend(levels.iter().cloned().map(|mut o| {
                if let Some(choice) =
                    req.config.iter().find(|c| c.id == o.id && o.values.iter().any(|v| v.value == c.value))
                {
                    o.current = Some(choice.value.clone());
                }
                o
            }));
        }
        let now = now_ms();
        let id = uuid::Uuid::new_v4().simple().to_string();
        // Copies of the files the user had changed already, for rolling back the task's changes to them.
        let saved = if before.is_empty() {
            None
        } else {
            let name = format!("{id}.before");
            let (dir, at, files) = (self.shared.paths.store_dir.join(&name), cwd.clone(), before.clone());
            match blocking(move || worktree::save_before(&at, &files, &dir)).await {
                Ok(saved) => saved.then_some(name),
                Err(e) => {
                    tracing::warn!("saving the changed files of agent task {id}: {e}");
                    None
                }
            }
        };
        let task = AgentTask {
            project_root,
            id,
            title,
            original_title: None,
            provider: spec.id.clone(),
            profile_id,
            profile_binding_key,
            model: model_of(&config),
            status: AgentStatus::Starting,
            isolation: req.isolation,
            cwd: IpcPath(cwd),
            branch,
            base,
            base_commit,
            error: None,
            created_ms: now,
            updated_ms: now,
            config,
            session_mcp_servers: None,
            commands: self.shared.known_commands(&spec.id),
            usage: None,
            queue: Vec::new(),
            paused: false,
            pause_reason: None,
            quota_blocked: false,
            capabilities: self.shared.probes.lock().get(&spec.id).map(|p| p.capabilities).unwrap_or_default(),
            resets_ms: None,
            retry: None,
            background: Box::default(),
            suggestion: None,
            working: false,
        };
        let file = TaskFile {
            task: task.clone(),
            session_id: None,
            entries: Vec::new(),
            wanted: {
                let mut wanted = req.config;
                if spec.driver == provider::Driver::Claude {
                    native::claude::default_to_auto_mode(&mut wanted);
                }
                wanted
            },
            before,
            saved,
            checkpoints: None,
            subagents: Vec::new(),
            pending_rollback: 0,
            title_renamed: false,
            env,
            adopt_history: false,
        };
        let handle = Task::restore(file, self.shared.clone());
        handle.state.lock().busy = true;
        self.tasks.write().insert(task.id.clone(), handle.clone());
        handle.emit_task();
        handle.persist();
        self.shared.runtime.spawn(async move { handle.run(prompt).await });
        Ok(task)
    }

    /// While the agent works, try steering with `now`; otherwise queue without interrupting.
    pub async fn prompt(&self, id: &str, prompt: AgentPrompt, now: bool) -> IdeResult<()> {
        let task = self.task(id)?;
        let prompt = clean(prompt).ok_or_else(|| IdeError::invalid("empty message"))?;
        if task.state.lock().task.paused {
            return Err(IdeError::invalid("resume the session before sending"));
        }
        // An agent that takes messages mid-turn gets it right away.
        let prompt = if now && let Ok(_sending) = task.steering.try_lock() {
            match task.steer(prompt).await {
                Ok(()) => return Ok(()),
                Err(SteerFailure::Rejected(prompt)) => prompt,
                Err(SteerFailure::Unconfirmed) => return Err(IdeError::internal(UNCONFIRMED)),
            }
        } else {
            prompt
        };
        let start = {
            let mut s = task.state.lock();
            if s.task.status == AgentStatus::Archived {
                return Err(IdeError::invalid("the task is archived"));
            }
            if s.task.paused {
                return Err(IdeError::invalid("resume the session before sending"));
            }
            if s.busy {
                let item =
                    AgentQueued { id: uuid::Uuid::new_v4().simple().to_string(), prompt, delivery_uncertain: false };
                s.task.queue.push(item);
                None
            } else {
                s.busy = true;
                Some(prompt)
            }
        };
        match start {
            Some(prompt) => {
                self.shared.runtime.spawn(async move { task.run(prompt).await });
            }
            None => {
                task.persist();
                task.emit_task();
            }
        }
        Ok(())
    }

    /// Manually pause this session's owned launches without closing its turn.
    /// A quota hold is separate: it blocks later prompts, not the running work.
    pub fn set_paused(&self, id: &str, paused: bool) -> IdeResult<()> {
        let task = self.task(id)?;
        let guard = task.steering.try_lock().map_err(|_| IdeError::invalid("a message is being sent"))?;
        let next = {
            let mut s = task.state.lock();
            if s.task.status == AgentStatus::Archived {
                return Err(IdeError::invalid("the task is archived"));
            }
            if s.task.paused == paused {
                return Ok(());
            }
            let quota = s.task.pause_reason.as_deref() == Some("quota");
            if quota && (s.task.quota_blocked || s.task.resets_ms.is_some_and(|reset| reset > now_ms())) {
                return Err(IdeError::invalid("wait for the quota window to reset before resuming"));
            }
            if quota && s.busy {
                return Err(IdeError::invalid("wait for the current turn to finish before releasing queued work"));
            }
            if paused && (s.task.status == AgentStatus::Starting || task.cancel_pending.load(Ordering::Acquire)) {
                return Err(IdeError::invalid("wait until the session finishes starting or stopping"));
            }
            if let Err(error) = task.processes.set_paused(paused, s.working() || !s.background_tasks.is_empty()) {
                if task.processes.needs_resume() {
                    s.task.paused = true;
                    if s.task.pause_reason.as_deref() != Some("quotaWhileSuspended") {
                        s.task.pause_reason = Some("resumeNeeded".into());
                    }
                    drop(s);
                    task.persist();
                    task.emit_task();
                }
                return Err(IdeError::internal(format!("Could not change session suspension: {error}")));
            }
            if s.task.pause_reason.as_deref() == Some("quotaWhileSuspended") {
                // A final usage event raced the freeze. Resume the existing process
                // so it can finish, but keep the quota gate on the next prompt.
                s.task.pause_reason = Some("quota".into());
                None
            } else {
                s.task.paused = paused;
                s.task.pause_reason = None;
                s.task.resets_ms = None;
                if !paused && s.task.status == AgentStatus::Limited {
                    s.task.status = s.resting();
                    s.task.error = None;
                }
                if !paused && !s.busy && s.can_dispatch_next() {
                    s.busy = true;
                    Some(s.task.queue.remove(0))
                } else {
                    None
                }
            }
        };
        task.idle_epoch.fetch_add(1, Ordering::AcqRel);
        task.persist();
        task.emit_task();
        drop(guard);
        if let Some(item) = next {
            self.shared.runtime.spawn(async move { task.run(item.prompt).await });
        } else if !paused && !task.state.lock().busy {
            task.release_when_idle();
        }
        Ok(())
    }

    /// Drops a queued message.
    pub fn unqueue(&self, id: &str, queued: &str) -> IdeResult<AgentQueued> {
        let task = self.task(id)?;
        let _guard = task.steering.try_lock().map_err(|_| IdeError::invalid("a message is being sent"))?;
        let item = {
            let mut s = task.state.lock();
            let i =
                s.task.queue.iter().position(|q| q.id == queued).ok_or_else(|| IdeError::not_found("already sent"))?;
            s.task.queue.remove(i)
        };
        task.persist();
        task.emit_task();
        Ok(item)
    }

    /// Send a selected item into the live turn, never replacing that turn. A refusal
    /// leaves its identity and queue order intact, including files and images.
    pub async fn send_queued_now(&self, id: &str, queued: &str) -> IdeResult<()> {
        let task = self.task(id)?;
        let guard = task.steering.try_lock().map_err(|_| IdeError::invalid("a message is being sent"))?;
        let (prompt, busy, uncertain) = {
            let mut s = task.state.lock();
            if s.task.paused || s.task.status == AgentStatus::Archived {
                return Err(IdeError::invalid("resume the session before sending"));
            }
            let i =
                s.task.queue.iter().position(|q| q.id == queued).ok_or_else(|| IdeError::not_found("already sent"))?;
            if s.busy {
                // Until a definitive answer, even a dropped IPC future must not
                // let run() replay this message as soon as the turn finishes.
                let item = &mut s.task.queue[i];
                let old = std::mem::replace(&mut item.delivery_uncertain, true);
                (item.prompt.clone(), true, old)
            } else {
                s.busy = true;
                (s.task.queue.remove(i).prompt, false, false)
            }
        };
        let start = if busy {
            // Do not write to the provider until a restart would also see the
            // no-replay marker. A disk error must leave the message editable.
            if task.save_snapshot().is_err() {
                if let Some(item) = task.state.lock().task.queue.iter_mut().find(|q| q.id == queued) {
                    item.delivery_uncertain = uncertain;
                }
                task.emit_task();
                return Err(IdeError::internal("Could not save the queue. Your message was not sent."));
            }
            match task.steer(prompt).await {
                Ok(()) => task.state.lock().task.queue.retain(|q| q.id != queued),
                Err(SteerFailure::Rejected(_)) => {
                    if let Some(item) = task.state.lock().task.queue.iter_mut().find(|q| q.id == queued) {
                        item.delivery_uncertain = uncertain;
                    }
                    task.persist();
                    task.emit_task();
                    return Err(IdeError::invalid("This turn could not accept a steer. Your message is still queued."));
                }
                Err(SteerFailure::Unconfirmed) => {
                    task.persist();
                    task.emit_task();
                    return Err(IdeError::internal(UNCONFIRMED));
                }
            }
            None
        } else {
            Some(prompt)
        };
        task.persist();
        task.emit_task();
        drop(guard);
        if let Some(prompt) = start {
            self.shared.runtime.spawn(async move { task.run(prompt).await });
        }
        Ok(())
    }

    /// Changes a session setting (model, mode…): right away when the agent runs, else when it next starts.
    pub async fn set_config(&self, id: &str, option: &str, value: String) -> IdeResult<()> {
        let task = self.task(id)?;
        // Serialize Claude's model and workflow requests through the host-side
        // merge. A control queued before reconnect must not reach its replacement.
        let claude = task.state.lock().task.provider == "claude";
        let session_only = claude && option == native::claude::ULTRACODE;
        let generation = if session_only { task.live.lock().as_ref().map(|l| l.generation.clone()) } else { None };
        let _guard = if claude { Some(task.connecting.lock().await) } else { None };
        if task.state.lock().manually_paused() {
            return Err(IdeError::invalid("resume the session first"));
        }
        let target = {
            let s = task.state.lock();
            let o =
                s.task.config.iter().find(|o| o.id == option).ok_or_else(|| IdeError::not_found("no such setting"))?;
            if !o.values.iter().any(|v| v.value == value) {
                return Err(IdeError::invalid(format!("{} has no value {value}", o.name)));
            }
            o.clone()
        };
        let live = task.live.lock().clone().filter(|l| !l.peer.is_closed());
        if session_only
            && !live.as_ref().is_some_and(|l| generation.as_ref().is_some_and(|g| Arc::ptr_eq(g, &l.generation)))
        {
            return Err(IdeError::invalid("Connect to Claude Code before changing Ultracode."));
        }
        let mut model_options =
            target.category.as_deref() != Some("model") || target.current.as_deref() == Some(value.as_str());
        if let Some(live) = live.filter(|_| option != config::CURSOR_APPROVAL) {
            let (method, mut params) = config::set_request(&target, &value);
            params["sessionId"] = json!(live.session);
            let reply: Value =
                live.peer.request(method, params, None).await.map_err(|e| IdeError::internal(task.describe(e)))?;
            if session_only {
                // A workflow choice must never change modes, replay defaults or
                // authorize a pending permission request, even in bypass mode.
                let confirmed = config::options_of(&reply)
                    .into_iter()
                    .find(|o| {
                        o.id == option
                            && o.category.as_deref() == Some(option)
                            && o.current.as_deref() == Some(value.as_str())
                    })
                    .ok_or_else(|| IdeError::invalid("Claude Code did not confirm the Ultracode request."))?;
                {
                    let current = task.live.lock();
                    if !current
                        .as_ref()
                        .is_some_and(|l| !l.peer.is_closed() && Arc::ptr_eq(&l.generation, &live.generation))
                    {
                        return Err(IdeError::invalid("Claude Code disconnected."));
                    }
                    let mut state = task.state.lock();
                    let target = state
                        .task
                        .config
                        .iter_mut()
                        .find(|o| o.id == option)
                        .ok_or_else(|| IdeError::invalid("Ultracode is no longer available."))?;
                    *target = confirmed;
                }
                task.emit_task();
                return Ok(());
            }
            if let Some(options) = reply.get("configOptions") {
                config::merge_update(&mut task.state.lock().task.config, options);
                model_options = true;
            }
        }
        {
            let mut s = task.state.lock();
            if !model_options {
                s.task.config.retain(|o| o.category.as_deref() != Some("thought_level"));
            }
            s.wanted.retain(|c| c.id != option);
            s.wanted.push(AgentConfigChoice { id: option.to_owned(), value: value.clone() });
            if let Some(o) = s.task.config.iter_mut().find(|o| o.id == option) {
                o.current = Some(value);
            }
            s.task.model = model_of(&s.task.config).or(s.task.model.take());
            let provider = s.task.provider.clone();
            let config = s.task.config.clone();
            let model = s.task.model.clone().filter(|_| model_options);
            drop(s);
            task.shared.remember(&provider, Some(&config), None, model.as_deref());
        }
        task.approve_pending();
        task.persist();
        task.emit_task();
        Ok(())
    }

    /// Copies the task's conversation into a new task in the same directory, up to its
    /// first `turns` turns (all of them when `None`). The copy loads its own session on
    /// its first message.
    pub async fn fork(&self, id: &str, turns: Option<u32>) -> IdeResult<AgentTask> {
        let source = self.task(id)?;
        if source.state.lock().manually_paused() {
            return Err(IdeError::invalid("resume the session first"));
        }
        if source.state.lock().working() {
            return Err(IdeError::invalid("wait until the agent is done"));
        }
        let live = source.ensure_session().await.map_err(IdeError::internal)?;
        let total = turn_starts(&source.state.lock().conversation.main.entries).len() as u32;
        let keep = turns.unwrap_or(total).min(total);
        if !live.capabilities.fork || (keep < total && !live.capabilities.rollback) {
            return Err(IdeError::invalid("this agent can't copy a conversation from there"));
        }
        let cwd = source.state.lock().task.cwd.0.clone();
        let provider_id = source.state.lock().task.provider.clone();
        let mcp_servers = source.shared.mcp_servers_for_session(&provider_id, &live.init);
        let cwd_s = dunce::canonicalize(&cwd).unwrap_or(cwd).to_string_lossy().into_owned();
        let reply: Value = live
            .peer
            .request(
                "session/fork",
                json!({ "sessionId": live.session, "cwd": cwd_s, "mcpServers": mcp_servers }),
                None,
            )
            .await
            .map_err(|e| IdeError::internal(source.describe(e)))?;
        let session = reply
            .get("sessionId")
            .and_then(Value::as_str)
            .ok_or_else(|| IdeError::internal("the agent returned no session"))?
            .to_owned();
        let file = {
            let s = source.state.lock();
            let mut entries = s.conversation.main.entries.clone();
            if let Some(&cut) = turn_starts(&entries).get(keep as usize) {
                entries.truncate(cut);
            }
            let now = now_ms();
            let task = AgentTask {
                id: uuid::Uuid::new_v4().simple().to_string(),
                status: AgentStatus::Ready,
                error: None,
                created_ms: now,
                updated_ms: now,
                usage: None,
                queue: Vec::new(),
                paused: false,
                pause_reason: None,
                quota_blocked: false,
                resets_ms: None,
                retry: None,
                background: Box::default(),
                suggestion: None,
                working: false,
                session_mcp_servers: Some(mcp::session_server_names(&mcp_servers)),
                ..s.task.clone()
            };
            TaskFile {
                task,
                session_id: Some(session),
                entries,
                wanted: s.wanted.clone(),
                before: (*s.before).clone(),
                saved: s.saved.clone(),
                checkpoints: s.checkpoints.clone(),
                subagents: s.conversation.saved_subagents(),
                pending_rollback: total - keep,
                title_renamed: s.title_renamed,
                // A copy of an imported session stays under the same account.
                env: s.env.clone(),
                adopt_history: false,
            }
        };
        let task = Task::restore(file, self.shared.clone());
        self.tasks.write().insert(task.id.clone(), task.clone());
        task.persist();
        task.emit_task();
        let copy = task.state.lock().task.clone();
        Ok(copy)
    }

    /// Drops the task's turns after its first `turns`, in the agent's session and in the
    /// conversation; returns the message that started the first dropped turn. The files among
    /// `files` go back to how they were when it was sent (see [`Self::rewind_files`]), before
    /// anything is dropped: when that fails, the conversation is still whole.
    pub async fn rollback(&self, id: &str, turns: u32, files: Option<Vec<String>>) -> IdeResult<Option<AgentPrompt>> {
        let task = self.task(id)?;
        if let Some(files) = files.filter(|f| !f.is_empty()) {
            self.restore_files(&task, turns, files).await?;
        }
        if task.state.lock().task.paused {
            return Err(IdeError::invalid("resume the session before editing turns"));
        }
        if task.state.lock().working() {
            return Err(IdeError::invalid("wait until the agent is done"));
        }
        let starts = turn_starts(&task.state.lock().conversation.main.entries);
        let Some(&cut) = starts.get(turns as usize) else { return Ok(None) };
        // Dropping every turn starts the conversation over, which needs no agent-side
        // rewind — and some agents cannot rewind past their first turn (a resumed
        // Claude Code session). A fresh session avoids both.
        if turns == 0 {
            task.kill();
            let first = {
                let mut s = task.state.lock();
                let first = match s.conversation.main.entries.get(cut) {
                    Some(entry) => prompt_of(entry),
                    _ => None,
                };
                s.session_id = None;
                s.conversation = Conversation::default();
                // The fresh session reports its own usage; nothing carries over.
                s.task.usage = None;
                s.task.suggestion = None;
                s.pending_rollback = 0;
                s.task.updated_ms = now_ms();
                first
            };
            task.streamed.lock().clear();
            task.persist();
            self.shared.emit(AgentEvent::Truncated { task: id.to_owned(), length: 0 });
            task.emit_task();
            return Ok(first);
        }
        let live = task.ensure_session().await.map_err(IdeError::internal)?;
        if task.state.lock().task.paused {
            return Err(IdeError::invalid("resume the session before editing turns"));
        }
        if !live.capabilities.rollback {
            return Err(IdeError::invalid("this agent can't undo turns"));
        }
        let drop = (starts.len() - turns as usize) as u32;
        let _: Value = live
            .peer
            .request("_omniterm/rollback", json!({ "sessionId": live.session, "turns": drop }), None)
            .await
            .map_err(|e| IdeError::internal(task.describe(e)))?;
        let first = {
            let mut s = task.state.lock();
            let first = match s.conversation.main.entries.get(cut) {
                Some(entry) => prompt_of(entry),
                _ => None,
            };
            s.conversation.truncate(cut);
            s.task.suggestion = None;
            s.task.updated_ms = now_ms();
            first
        };
        task.streamed.lock().clear();
        task.persist();
        self.shared.emit(AgentEvent::Truncated { task: id.to_owned(), length: cut as u32 });
        task.emit_task();
        Ok(first)
    }

    /// The files that changed since the message that started turn `turns` (0-based) was sent;
    /// `None` when they weren't kept then.
    pub async fn rewind_files(&self, id: &str, turns: u32) -> IdeResult<Option<AgentRewindFiles>> {
        let Some((cwd, dir, checkpoint)) = self.checkpoint_of(&*self.task(id)?, turns) else { return Ok(None) };
        blocking(move || checkpoint::preview(&cwd, &dir, &checkpoint)).await.map(Some)
    }

    fn checkpoint_of(&self, task: &Task, turns: u32) -> Option<(PathBuf, PathBuf, String)> {
        let s = task.state.lock();
        let entries = &s.conversation.main.entries;
        let &start = turn_starts(entries).get(turns as usize)?;
        let AgentEntry::User { checkpoint: Some(checkpoint), .. } = &entries[start] else { return None };
        let dir = self.shared.paths.store_dir.join(s.checkpoints.as_ref()?);
        Some((s.task.cwd.0.clone(), dir, checkpoint.clone()))
    }

    async fn restore_files(&self, task: &Arc<Task>, turns: u32, files: Vec<String>) -> IdeResult<()> {
        if task.state.lock().task.paused {
            return Err(IdeError::invalid("resume the session before editing turns"));
        }
        if task.state.lock().working() {
            return Err(IdeError::invalid("wait until the agent is done"));
        }
        // An agent that can't drop the turns must not leave the files rewound on their own.
        if turns > 0 && !task.ensure_session().await.map_err(IdeError::internal)?.capabilities.rollback {
            return Err(IdeError::invalid("this agent can't undo turns"));
        }
        let (cwd, dir, checkpoint) = self
            .checkpoint_of(task, turns)
            .ok_or_else(|| IdeError::invalid("the files weren't kept when this message was sent"))?;
        let (before, saved) = {
            let s = task.state.lock();
            (s.before.clone(), s.saved.as_ref().map(|name| self.shared.paths.store_dir.join(name)))
        };
        let restamped = blocking(move || {
            let mut restamped = checkpoint::restore(&cwd, &dir, &checkpoint, &files)?;
            // Back to the user's own edits from before the task: not a change of the task any more.
            restamped.retain(|(rel, path)| {
                before.contains_key(rel) && saved.as_ref().is_some_and(|dir| worktree::same_as_saved(dir, rel, path))
            });
            Ok(restamped.into_iter().map(|(rel, path)| (rel, worktree::stamp(&path))).collect::<Vec<_>>())
        })
        .await?;
        if !restamped.is_empty() {
            let mut s = task.state.lock();
            let mut before = (*s.before).clone();
            before.extend(restamped);
            s.before = Arc::new(before);
        }
        Ok(())
    }

    /// Initializes the provider without a session. Only the supported, verified
    /// native Codex route may list model metadata on that existing connection.
    pub async fn probe(&self, provider: &str, refresh: bool) -> IdeResult<AgentProbe> {
        let spec = self.shared.spec(provider).ok_or_else(|| IdeError::invalid(format!("unknown agent {provider}")))?;
        let default_profile_verified = chat_profiles::still_default(&spec);
        // Claude Code's draft choices come from a second lookup: ask again while it has failed.
        let unfilled = |p: &AgentProbe| {
            spec.driver == provider::Driver::Claude
                && default_profile_verified
                && p.error.is_none()
                && p.draft_config.is_empty()
        };
        if !refresh
            && let Some(p) = self.shared.probes.lock().get(provider)
            && p.default_profile_verified == default_profile_verified
            && !unfilled(p)
        {
            return Ok(p.clone());
        }
        let mut probe = AgentProbe {
            provider: spec.id.clone(),
            name: None,
            version: None,
            protocol: match spec.driver {
                provider::Driver::Acp => "ACP".into(),
                _ => "native".into(),
            },
            capabilities: AgentCapabilities::default(),
            auth_methods: Vec::new(),
            draft_config: Vec::new(),
            draft_thought_levels: BTreeMap::new(),
            default_profile_verified,
            error: None,
        };
        if !default_profile_verified && matches!(spec.driver, provider::Driver::Codex | provider::Driver::Claude) {
            // A blank draft must not start a custom launcher or borrow its default account.
            return Ok(probe);
        }
        let stderr: Arc<Mutex<Vec<String>>> = Arc::default();
        let lines = stderr.clone();
        let on_stderr: Box<dyn Fn(String) + Send + Sync> = Box::new(move |l| lines.lock().push(l));
        let started = (self.shared.connector)(
            &spec,
            &self.shared.paths.project_root,
            Arc::new(ide_jsonrpc::NoopHandler),
            on_stderr,
            &SessionProcesses::default(),
        );
        let reply = match started {
            Err(e) => Err(format!("Couldn't start {} (`{}`): {e}", spec.name, spec.command)),
            Ok(peer) => {
                let params = acp::initialize_params(&client_info());
                let r = tokio::time::timeout(PROBE_TIMEOUT, peer.request::<_, Value>("initialize", params, None)).await;
                if matches!(&r, Ok(Ok(_)))
                    && spec.driver == provider::Driver::Codex
                    && default_profile_verified
                    && let Ok(Ok(draft)) = tokio::time::timeout(
                        Duration::from_secs(3),
                        peer.request::<_, Value>("_omniterm/draft_config", json!({}), None),
                    )
                    .await
                {
                    probe.draft_config = config::options_of(&draft);
                    probe.draft_thought_levels = draft
                        .get("thoughtLevels")
                        .and_then(Value::as_object)
                        .into_iter()
                        .flat_map(|levels| levels.iter())
                        .map(|(model, options)| (model.clone(), config::parse_options(options)))
                        .collect();
                }
                peer.kill();
                match r {
                    Ok(Ok(v)) => Ok(v),
                    Ok(Err(e)) => Err(match stderr.lock().last() {
                        Some(line) => format!("{e}: {line}"),
                        None => e.to_string(),
                    }),
                    Err(_) => Err("the agent did not answer".into()),
                }
            }
        };
        match reply {
            Ok(reply) => {
                let init = acp::Negotiated::from_initialize(&reply);
                let info = init.agent_info.clone().unwrap_or_default();
                let text = |k: &str| info.get(k).and_then(Value::as_str).map(str::to_owned);
                probe.name = text("title").or_else(|| text("name"));
                probe.version = text("version");
                if spec.driver == provider::Driver::Acp {
                    probe.protocol = format!("ACP v{}", init.generation);
                }
                probe.capabilities = capabilities_of(&init).0;
                probe.auth_methods = init
                    .auth_methods
                    .iter()
                    .filter_map(|m| m.get("name").or_else(|| m.get("id")).and_then(Value::as_str).map(str::to_owned))
                    .collect();
            }
            Err(e) => probe.error = Some(e),
        }
        if probe.error.is_none() && default_profile_verified && spec.driver == provider::Driver::Claude {
            self.fill_default_draft(spec.clone(), refresh, &mut probe).await;
        }
        self.shared.probes.lock().insert(spec.id, probe.clone());
        Ok(probe)
    }

    /// Stops the current turn (`session/cancel`); pending permission requests are cancelled.
    /// Queued messages stay queued. With `subagent`, stops only that subagent's work.
    pub fn cancel(&self, id: &str, subagent: Option<String>) -> IdeResult<()> {
        let task = self.task(id)?;
        if task.state.lock().manually_paused() {
            return Err(IdeError::invalid("resume the session first"));
        }
        match subagent {
            None => task.cancel(),
            Some(sub) => {
                let live = task.live.lock().clone().ok_or_else(|| IdeError::invalid("the agent is not running"))?;
                if sub == live.session || !task.state.lock().conversation.can_stop_child(&sub) {
                    return Err(IdeError::invalid("not a running, cancellable child"));
                }
                live.peer
                    .notify("session/cancel", json!({ "sessionId": sub }))
                    .map_err(|error| IdeError::internal(error.to_string()))?;
            }
        }
        Ok(())
    }

    /// Stops background task `background` of task `id`.
    pub async fn stop_background(&self, id: &str, background: &str) -> IdeResult<()> {
        let task = self.task(id)?;
        if task.state.lock().manually_paused() {
            return Err(IdeError::invalid("resume the session first"));
        }
        let live = task.live.lock().clone().ok_or_else(|| IdeError::invalid("the agent is not running"))?;
        if !live.capabilities.background_tasks {
            return Err(IdeError::invalid("this agent can't stop a background task"));
        }
        let _: Value = live
            .peer
            .request("_omniterm/stop_task", json!({ "sessionId": live.session, "taskId": background }), None)
            .await
            .map_err(|error| IdeError::internal(task.describe(error)))?;
        Ok(())
    }

    /// Request an acknowledged provider stop, never a process-tree or root cancellation.
    pub async fn stop_subagent(&self, id: &str, child: &str) -> IdeResult<()> {
        let task = self.task(id)?;
        if task.state.lock().manually_paused() {
            return Err(IdeError::invalid("resume the session first"));
        }
        let live = task.live.lock().clone().ok_or_else(|| IdeError::invalid("the agent is not running"))?;
        {
            let s = task.state.lock();
            if !matches!(s.task.provider.as_str(), "codex" | "claude")
                || child == live.session
                || s.task.status == AgentStatus::Archived
                || !s.conversation.can_stop_child(child)
            {
                return Err(IdeError::invalid("not a running, cancellable child"));
            }
        }
        let _: Value = live
            .peer
            .request("_omniterm/stop_subagent", json!({ "sessionId": live.session, "child": child }), None)
            .await
            .map_err(|error| IdeError::internal(task.describe(error)))?;
        Ok(())
    }

    /// Steer a running native Codex child only. No retry, queue, or parent fallback.
    pub async fn message_subagent(&self, id: &str, child: &str, message: String) -> IdeResult<()> {
        let task = self.task(id)?;
        let live = task.live.lock().clone().ok_or_else(|| IdeError::invalid("the agent is not running"))?;
        {
            let s = task.state.lock();
            if s.task.paused || s.task.status == AgentStatus::Archived {
                return Err(IdeError::invalid("the agent is paused or archived"));
            }
            if s.task.provider != "codex" || !live.capabilities.steer {
                return Err(IdeError::invalid("this provider does not support direct subagent messages"));
            }
            if message.trim().is_empty() || child == live.session || s.conversation.owner(Some(child)).is_none() {
                return Err(IdeError::invalid("invalid child session or empty message"));
            }
        }
        let _: Value = live
            .peer
            .request(
                "_omniterm/message_subagent",
                json!({ "sessionId": live.session, "child": child, "message": message }),
                None,
            )
            .await
            .map_err(|error| IdeError::internal(task.describe(error)))?;
        let entry = AgentEntry::User {
            text: message,
            attachments: vec![],
            images: vec![],
            sent_ms: Some(now_ms()),
            done_ms: None,
            steered: true,
            files: vec![],
            checkpoint: None,
        };
        let index = task.state.lock().conversation.push_to_child(child, entry);
        if let Some(index) = index {
            task.mark_dirty([(Some(child.to_owned()), index)]);
            task.persist();
        }
        Ok(())
    }

    /// Answers permission request `permission` with option `option` (`None` cancels it).
    pub fn respond(&self, id: &str, permission: u32, option: Option<String>) -> IdeResult<()> {
        let task = self.task(id)?;
        let pending = task.permissions.lock().remove(&permission);
        match pending {
            Some(reply) => {
                let _ = reply.send(option);
                Ok(())
            }
            None => Err(IdeError::not_found("the request was already answered")),
        }
    }

    /// Stops the agent and moves the task to Archived; its worktree stays.
    pub fn archive(&self, id: &str) -> IdeResult<()> {
        let task = self.task(id)?;
        task.kill();
        task.set_status(AgentStatus::Archived, None);
        Ok(())
    }

    /// Returns an archived task to the active list without starting the agent.
    pub fn unarchive(&self, id: &str) -> IdeResult<()> {
        let task = self.task(id)?;
        {
            let mut s = task.state.lock();
            if s.task.status != AgentStatus::Archived {
                return Ok(());
            }
            if s.busy {
                return Err(IdeError::invalid("the task is still stopping"));
            }
            s.task.status = AgentStatus::Ready;
            s.task.error = None;
            s.task.updated_ms = now_ms();
        }
        task.persist();
        task.emit_task();
        Ok(())
    }

    /// Renames the task; the agent's own later title updates keep the user's choice. An empty
    /// name gives the task its own title back.
    pub fn rename(&self, id: &str, title: &str) -> IdeResult<()> {
        let title: String = title.trim().chars().take(200).collect();
        let task = self.task(id)?;
        {
            let mut guard = task.state.lock();
            let s = &mut *guard;
            if title.is_empty() {
                if !s.title_renamed {
                    return Ok(());
                }
                let own = s.task.original_title.take().or_else(|| first_message_title(&s.conversation.main.entries));
                if let Some(own) = own {
                    s.task.title = own;
                }
                s.title_renamed = false;
            } else {
                if s.task.title == title && s.title_renamed {
                    return Ok(());
                }
                if s.task.original_title.is_none() {
                    s.task.original_title = Some(s.task.title.clone());
                }
                s.task.title = title;
                s.title_renamed = true;
            }
            s.task.updated_ms = now_ms();
        }
        task.persist();
        task.emit_task();
        Ok(())
    }

    /// Forgets the task; with `remove_worktree` also deletes its worktree (the branch stays).
    pub async fn delete(&self, id: &str, remove_worktree: bool) -> IdeResult<()> {
        let task = self.task(id)?;
        let live = task.kill();
        let (isolation, cwd, root) = {
            let s = task.state.lock();
            (
                s.task.isolation,
                s.task.cwd.0.clone(),
                s.task.project_root.clone().map(|p| p.0).unwrap_or_else(|| self.shared.paths.project_root.clone()),
            )
        };
        // A copy of the task (a fork) may work in the same worktree.
        let shared = self.tasks.read().values().any(|t| t.id != id && t.state.lock().task.cwd.0 == cwd);
        if remove_worktree && !shared && isolation == Isolation::Worktree && cwd.exists() {
            // On Windows the agent's processes lock the folder (their working directory,
            // open files) until they have exited.
            if let Some(peer) = live {
                let _ = tokio::time::timeout(EXIT_WAIT, peer.exited()).await;
            }
            let worktrees = self.shared.paths.worktrees_dir.clone();
            blocking(move || worktree::remove(&root, &worktrees, &cwd)).await?;
        }
        self.tasks.write().remove(id);
        *task.deleted.lock() = true;
        let _ = std::fs::remove_file(self.shared.paths.store_dir.join(format!("{id}.json")));
        let saved = task.state.lock().saved.clone();
        if let Some(saved) = saved
            && !self.tasks.read().values().any(|t| t.state.lock().saved.as_ref() == Some(&saved))
        {
            let _ = std::fs::remove_dir_all(self.shared.paths.store_dir.join(saved));
        }
        let checkpoints = task.state.lock().checkpoints.clone();
        if let Some(checkpoints) = checkpoints
            && !self.tasks.read().values().any(|t| t.state.lock().checkpoints.as_ref() == Some(&checkpoints))
        {
            let _ = std::fs::remove_dir_all(self.shared.paths.store_dir.join(checkpoints));
        }
        self.shared.emit(AgentEvent::Removed { id: id.to_owned() });
        Ok(())
    }

    /// Files the task changed since it started.
    pub async fn changes(&self, id: &str) -> IdeResult<Vec<AgentChange>> {
        let task = self.task(id)?;
        let (cwd, base) = task.cwd_and_base();
        let before = task.state.lock().before.clone();
        blocking(move || Ok(worktree::without_untouched(worktree::changes(&cwd, &base)?, &before))).await
    }

    /// Content of `path` (in the task's directory) when the task started.
    pub async fn base_text(&self, id: &str, path: PathBuf) -> IdeResult<Option<String>> {
        let (cwd, base) = self.task(id)?.cwd_and_base();
        blocking(move || worktree::file_at(&cwd, &path, &base)).await
    }

    /// Rollback: puts the task's changed files among `rel_paths` (all with `None`) back as they
    /// were when it started (files the user had changed then, as the user left them).
    pub async fn rollback_changes(&self, id: &str, rel_paths: Option<Vec<String>>) -> IdeResult<()> {
        let task = self.task(id)?;
        if task.state.lock().working() {
            return Err(IdeError::invalid("the agent is working: stop it before rolling back its changes"));
        }
        let (cwd, base) = task.cwd_and_base();
        let (before, saved) = {
            let s = task.state.lock();
            (s.before.clone(), s.saved.as_ref().map(|name| self.shared.paths.store_dir.join(name)))
        };
        let restamped = blocking(move || {
            let changes = worktree::without_untouched(worktree::changes(&cwd, &base)?, &before);
            let mut restamped = Vec::new();
            for change in changes.iter().filter(|c| rel_paths.as_ref().is_none_or(|p| p.contains(&c.rel_path))) {
                worktree::restore(&cwd, &base, change, &before, saved.as_deref())?;
                // Back to the user's own edits: not a change of the task any more.
                if before.contains_key(&change.rel_path) {
                    restamped.push((change.rel_path.clone(), worktree::stamp(&change.path.0)));
                }
            }
            Ok(restamped)
        })
        .await?;
        if !restamped.is_empty() {
            let mut s = task.state.lock();
            let mut before = (*s.before).clone();
            before.extend(restamped);
            s.before = Arc::new(before);
        }
        task.persist();
        Ok(())
    }

    /// Stops every agent (project closed).
    pub fn shutdown(&self) {
        for task in self.tasks.read().values() {
            task.kill();
            // What arrived after the last save (a subagent's late updates).
            task.persist();
        }
        self.shared.sinks.write().clear();
    }
}

impl Task {
    fn restore(mut file: TaskFile, shared: Arc<Shared>) -> Arc<Self> {
        let mut task = file.task;
        if task.provider == "claude" {
            // A saved task, draft or fork can't opt into workflows on a new process.
            task.config.retain(|o| o.category.as_deref() != Some(native::claude::ULTRACODE));
            file.wanted.retain(|o| o.id != native::claude::ULTRACODE);
        }
        task.quota_blocked = false;
        // An OS hold never survives the process owner. Keep only the quota gate.
        if task.pause_reason.as_deref() == Some("quotaWhileSuspended") {
            task.pause_reason = Some("quota".into());
        }
        config::add_client_options(&task.provider, &mut task.config);
        let conversation = Conversation::restore(file.entries, file.subagents);
        Arc::new(Self {
            id: task.id.clone(),
            shared,
            state: Mutex::new(TaskState {
                task,
                blocked_windows: HashSet::new(),
                session_id: file.session_id,
                conversation,
                wanted: file.wanted,
                before: Arc::new(file.before),
                saved: file.saved,
                checkpoints: file.checkpoints,
                pending_rollback: file.pending_rollback,
                title_renamed: file.title_renamed,
                busy: false,
                unprompted: false,
                prompting: false,
                background_tasks: Vec::new(),
                env: file.env,
                adopt_history: file.adopt_history,
                finish_due: false,
                quota: QuotaReading::default(),
            }),
            live: Mutex::new(None),
            processes: SessionProcesses::default(),
            connecting: tokio::sync::Mutex::new(()),
            permissions: Mutex::new(HashMap::new()),
            next_permission: AtomicU32::new(1),
            replaying: AtomicBool::new(false),
            adopting: AtomicBool::new(false),
            steering: tokio::sync::Mutex::new(()),
            cancel_pending: AtomicBool::new(false),
            turn_started: AtomicBool::new(false),
            turns: AtomicU64::new(0),
            idle_epoch: AtomicU64::new(0),
            config_sent: Mutex::new(HashSet::new()),
            dirty: Mutex::new(BTreeSet::new()),
            streamed: Mutex::new(HashMap::new()),
            flush_scheduled: AtomicBool::new(false),
            stderr: Mutex::new(VecDeque::new()),
            deleted: Mutex::new(false),
        })
    }

    fn cwd_and_base(&self) -> (PathBuf, String) {
        let s = self.state.lock();
        // In the project's own checkout the user commits too: compare against the current HEAD,
        // as the Commit tool window does, so commits made since the task started drop out.
        let base = match s.task.isolation {
            Isolation::Local => None,
            Isolation::Worktree => s.task.base_commit.clone(),
        };
        (s.task.cwd.0.clone(), base.unwrap_or_else(|| "HEAD".into()))
    }

    fn emit_task(&self) {
        let task = {
            let mut s = self.state.lock();
            s.task.working = s.is_working();
            s.task.clone()
        };
        self.shared.emit(AgentEvent::Task { task: Box::new(task) });
    }

    /// Reports work that started or ended without a status change (a sub-agent, a background
    /// command), and sends the "finished" event a turn left owing once nothing is pending.
    fn refresh_working(self: &Arc<Self>) {
        let (changed, due) = {
            let s = self.state.lock();
            let working = s.is_working();
            (working != s.task.working, s.finish_due && !working)
        };
        if changed {
            self.emit_task();
        }
        if !due {
            return;
        }
        let task = self.clone();
        self.shared.runtime.spawn(async move {
            // The agent may answer what just finished: give that a moment to start.
            tokio::time::sleep(FINISH_GRACE).await;
            {
                let mut s = task.state.lock();
                if !s.finish_due || s.is_working() || s.task.status != AgentStatus::Ready {
                    return;
                }
                s.finish_due = false;
            }
            task.shared.emit(AgentEvent::TurnCompleted { task: task.id.clone() });
        });
    }

    /// The agent's process is gone: whatever it still ran is over.
    fn settle_gone(self: &Arc<Self>) {
        self.clear_shown_background();
        let changed = self.state.lock().conversation.settle(now_ms());
        if !changed.is_empty() {
            self.mark_dirty(changed);
            self.persist();
        }
    }

    /// Shows (or clears) the agent's pending retry; emitted only when it changes.
    fn set_retry(&self, retry: Option<AgentRetry>) {
        {
            let mut s = self.state.lock();
            if s.task.retry == retry {
                return;
            }
            s.task.retry = retry;
        }
        self.emit_task();
    }

    /// Shows the agent's guess at the next message. It is not agent work: status, transcript
    /// and retry stay as they are. While a prompt is out, it is an earlier turn's.
    fn set_suggestion(&self, update: &Value) {
        let text = update.get("suggestion").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty());
        let Some(text) = text else { return };
        {
            let mut s = self.state.lock();
            if s.prompting {
                return;
            }
            s.task.suggestion = Some(text.into());
        }
        self.emit_task();
    }

    /// Keeps the agent's background tasks that outlive its turn. Returns whether the last
    /// one just finished, so the idle release starts over from this report.
    fn set_background_tasks(&self, tasks: Vec<Value>) -> bool {
        let (emptied, shown) = {
            let mut state = self.state.lock();
            if state.background_tasks == tasks {
                return false;
            }
            let emptied = !state.background_tasks.is_empty() && tasks.is_empty();
            let background = shown_background(&tasks, &state.task.background);
            let shown = background != *state.task.background;
            *state.task.background = background;
            state.background_tasks = tasks;
            if emptied {
                // Void a release scheduled while the tasks still ran: it would stop the
                // agent sooner than the usual delay after this one.
                self.idle_epoch.fetch_add(1, Ordering::AcqRel);
            }
            (emptied, shown)
        };
        if shown {
            self.emit_task();
        }
        emptied
    }

    fn clear_shown_background(&self) {
        let mut s = self.state.lock();
        let cleared = !std::mem::take(&mut s.task.background).is_empty();
        s.background_tasks.clear();
        let before = s.task.config.len();
        s.task.config.retain(|o| o.category.as_deref() != Some(native::claude::ULTRACODE));
        let changed = before != s.task.config.len();
        drop(s);
        if cleared || changed {
            self.emit_task();
        }
    }

    fn set_status(&self, status: AgentStatus, error: Option<String>) {
        self.state.lock().enter(status, error);
        self.publish_status();
    }

    fn publish_status(&self) {
        // Saved first: whoever reacts to the status change finds it on disk.
        self.persist();
        self.emit_task();
    }

    /// `connection` reported the start or end of work of its own. While its session still
    /// loads the report waits for it to go live (see [`Self::ensure_session`]).
    fn report_unprompted(self: &Arc<Self>, connection: &Arc<Connection>, working: bool) {
        {
            // Held while noting it, so the connection can't go live in between.
            let live = self.live.lock();
            if !live.as_ref().is_some_and(|l| Arc::ptr_eq(connection, &l.generation)) {
                connection.early_work.store(working, Ordering::Release);
                return;
            }
        }
        self.set_unprompted(working);
    }

    /// The agent started, or ended, work that no turn of ours covers.
    fn set_unprompted(self: &Arc<Self>, working: bool) {
        let (changed, over) = {
            // Held across the change, so an idle release can't take the process in between.
            let live = self.live.lock();
            // A report that trails a stopped process must not bring its work back.
            if working && live.as_ref().is_none_or(|l| l.peer.is_closed()) {
                return;
            }
            let mut s = self.state.lock();
            if s.unprompted == working || s.task.status == AgentStatus::Archived {
                return;
            }
            s.unprompted = working;
            // A turn of ours reports its own status, and reads this when it ends.
            let next = match s.task.status {
                AgentStatus::Ready | AgentStatus::Limited if working => Some(AgentStatus::Running),
                AgentStatus::Running if !working && !s.busy => Some(AgentStatus::Ready),
                _ => None,
            };
            let changed = next.is_some();
            if let Some(status) = next {
                s.enter(status, None);
                if working {
                    // It guessed what follows the previous turn.
                    s.task.suggestion = None;
                }
            }
            (changed, !working && !s.busy)
        };
        // As at the end of a turn: nothing of that work is still running.
        if over && self.permissions.lock().is_empty() {
            let ended = self.state.lock().conversation.end_turn(None);
            self.mark_dirty(ended);
        }
        if changed {
            self.publish_status();
        }
        if over {
            // The usual delay runs from here, not from the turn before this work.
            self.idle_epoch.fetch_add(1, Ordering::AcqRel);
            self.release_when_idle();
        }
    }

    /// The process of connection `generation` is gone: so are its sub-agents, its background
    /// commands and the work it did on its own.
    fn settle_disconnected(self: &Arc<Self>, generation: &Arc<Connection>) {
        {
            let live = self.live.lock();
            if !live.as_ref().is_some_and(|l| Arc::ptr_eq(generation, &l.generation) && l.peer.is_closed()) {
                return;
            }
        }
        // A turn that runs ends through its own failure.
        if !self.state.lock().busy {
            self.cancel_permissions();
            self.settle_gone();
        }
        self.set_unprompted(false);
    }

    fn persist(&self) {
        if let Err(e) = self.save_snapshot() {
            tracing::warn!("saving agent task {}: {e}", self.id);
        }
    }

    fn save_snapshot(&self) -> Result<(), String> {
        // Held from snapshot to rename, so saves land in order and none follows a delete.
        let deleted = self.deleted.lock();
        if *deleted {
            return Err("task deleted".into());
        }
        let bytes = {
            let s = self.state.lock();
            serde_json::to_vec(&TaskFile {
                task: AgentTask { suggestion: None, working: false, ..s.task.clone() },
                session_id: s.session_id.clone(),
                entries: s.conversation.main.entries.clone(),
                wanted: s.wanted.clone(),
                before: (*s.before).clone(),
                saved: s.saved.clone(),
                checkpoints: s.checkpoints.clone(),
                subagents: s.conversation.saved_subagents(),
                pending_rollback: s.pending_rollback,
                title_renamed: s.title_renamed,
                env: s.env.clone(),
                adopt_history: s.adopt_history,
            })
        };
        let path = self.shared.paths.store_dir.join(format!("{}.json", self.id));
        bytes.map_err(|e| e.to_string()).and_then(|b| write_file(&path, &b))
    }

    /// A replayed update the conversation already holds: dropped, unless the task adopts it.
    fn skips_replay(&self) -> bool {
        self.replaying.load(Ordering::Acquire) && !self.adopting.load(Ordering::Acquire)
    }

    /// Empties the conversation (the task is about to adopt the session's history) and returns it.
    fn take_conversation(&self) -> Conversation {
        let previous = std::mem::take(&mut self.state.lock().conversation);
        self.streamed.lock().clear();
        self.shared.emit(AgentEvent::Truncated { task: self.id.clone(), length: 0 });
        previous
    }

    /// Puts back what [`Self::take_conversation`] took (the history could not be loaded).
    fn restore_conversation(self: &Arc<Self>, previous: Conversation) {
        let shown = previous.main.entries.len();
        self.state.lock().conversation = previous;
        self.shared.emit(AgentEvent::Truncated { task: self.id.clone(), length: 0 });
        self.mark_dirty((0..shown).map(|i| (None, i)));
    }

    /// Starts the agent now, so the session's history loads before the first message; the
    /// agent stops again after the usual idle delay.
    fn load_history(self: &Arc<Self>) {
        let task = self.clone();
        self.shared.runtime.spawn(async move {
            match task.ensure_session().await {
                Ok(_) => task.release_when_idle(),
                Err(e) => tracing::info!("agent task {}: loading its history: {e}", task.id),
            }
        });
    }

    fn mark_dirty(self: &Arc<Self>, indices: impl IntoIterator<Item = (Session, usize)>) {
        self.dirty.lock().extend(indices);
        // A subagent's card may have started or ended.
        self.refresh_working();
        if !self.flush_scheduled.swap(true, Ordering::AcqRel) {
            let task = self.clone();
            self.shared.runtime.spawn(async move {
                tokio::time::sleep(FLUSH_DELAY).await;
                task.flush_scheduled.store(false, Ordering::Release);
                task.flush();
            });
        }
    }

    fn flush(&self) {
        let indices = std::mem::take(&mut *self.dirty.lock());
        let events: Vec<AgentEvent> = {
            let s = self.state.lock();
            let mut streamed = self.streamed.lock();
            indices
                .into_iter()
                .filter_map(|(subagent, i)| {
                    let entry = s.conversation.timeline(&subagent)?.entries.get(i)?;
                    Some(entry_event(&self.id, &mut streamed, subagent, i, entry))
                })
                .collect()
        };
        for e in events {
            self.shared.emit(e);
        }
    }

    fn push_entry(self: &Arc<Self>, entry: AgentEntry) -> usize {
        let i = self.state.lock().conversation.main.push(entry);
        self.mark_dirty([(None, i)]);
        i
    }

    /// Runs `prompt`, then the queued messages, until the queue is empty, a turn fails, or
    /// the user stops one. The caller set `busy`.
    async fn run(self: Arc<Self>, mut prompt: AgentPrompt) {
        loop {
            // A hold can arrive after a prompt was dequeued but before its future is polled.
            {
                let mut s = self.state.lock();
                // This turn's own end says when the agent is finished.
                s.finish_due = false;
                if s.task.paused {
                    s.task.queue.insert(
                        0,
                        AgentQueued {
                            id: uuid::Uuid::new_v4().simple().to_string(),
                            prompt,
                            delivery_uncertain: false,
                        },
                    );
                    self.cancel_pending.store(false, Ordering::Release);
                    s.busy = false;
                    drop(s);
                    self.persist();
                    self.emit_task();
                    return;
                }
            }
            let result = self.turn(&prompt).await;
            self.state.lock().prompting = false;
            // Hold immediately, before the end-of-turn grace period admits a steer.
            if let Err(Failure { limit: Some(_), .. }) = &result {
                let mut s = self.state.lock();
                s.hold_for_quota();
            }
            // Some peers return a normal end after a cancelled permission.
            let mut cancelled = self.cancel_pending.swap(false, Ordering::AcqRel);
            tokio::time::sleep(TURN_GRACE).await;
            let steering = self.steering.lock().await;
            let changed = {
                let mut s = self.state.lock();
                if !cancelled && result.as_ref().is_ok_and(|stop| stop != "cancelled") {
                    s.conversation.main.hold_open_tools();
                }
                s.conversation.end_turn(Some(now_ms()))
            };
            self.mark_dirty(changed);
            let next = {
                let mut s = self.state.lock();
                let go_on = !s.task.paused
                    && s.task.status != AgentStatus::Archived
                    && match &result {
                        Ok(stop) => stop != "cancelled",
                        Err(_) => false,
                    };
                let next = (go_on && s.can_dispatch_next()).then(|| s.task.queue.remove(0));
                if next.is_none() {
                    cancelled |= self.cancel_pending.swap(false, Ordering::AcqRel);
                    s.busy = false;
                }
                next
            };
            drop(steering);
            if self.state.lock().task.status == AgentStatus::Archived {
                self.persist();
                return;
            }
            if let Ok(stop) = &result
                && stop == "refusal"
            {
                self.push_entry(AgentEntry::Error { message: "The agent declined to continue.".into() });
            }
            match (next, result) {
                (Some(queued), _) => prompt = queued.prompt,
                (None, Ok(stop)) => {
                    {
                        let mut s = self.state.lock();
                        let status = s.resting();
                        s.enter(status, None);
                    }
                    self.publish_status();
                    if !cancelled && stop == "end_turn" {
                        let pending = {
                            let mut s = self.state.lock();
                            s.finish_due = s.has_pending_work();
                            s.finish_due
                        };
                        if pending {
                            self.refresh_working();
                        } else {
                            self.shared.emit(AgentEvent::TurnCompleted { task: self.id.clone() });
                        }
                    }
                    return self.release_when_idle();
                }
                (None, Err(failure)) => return self.fail(failure),
            }
        }
    }

    /// Stops the agent's process once the task has stayed idle for the time set in Settings
    /// › Agents, so finished tasks don't keep an agent (and what it started) running. Only an
    /// agent that reloads its session: the next message starts it again with the conversation
    /// intact. While anything still runs (see [`TaskState::at_rest`]) the time doesn't count;
    /// it starts over once nothing does. A later call replaces this one.
    fn release_when_idle(self: &Arc<Self>) {
        let turn = self.turns.load(Ordering::Acquire);
        let epoch = self.idle_epoch.fetch_add(1, Ordering::AcqRel) + 1;
        let task = Arc::downgrade(self);
        let shared = self.shared.clone();
        self.shared.runtime.spawn(async move {
            let mut idle_since = Some(Instant::now());
            loop {
                // Read each time, so a changed setting also applies to chats that already wait.
                let delay = shared.idle_release();
                let left = delay.map(|d| d.saturating_sub(idle_since.map_or(Duration::ZERO, |at| at.elapsed())));
                tokio::time::sleep(left.unwrap_or(IDLE_CHECK).min(IDLE_CHECK)).await;
                let Some(task) = task.upgrade() else { return };
                let live = {
                    // Held across the checks, so no work can start on the process in between.
                    let mut live = task.live.lock();
                    if !live.as_ref().is_some_and(|l| l.resumable && !l.peer.is_closed()) {
                        return;
                    }
                    let asking = !task.permissions.lock().is_empty();
                    let s = task.state.lock();
                    // Whatever ends a turn, the agent's own work or a pause schedules anew.
                    if task.turns.load(Ordering::Acquire) != turn
                        || task.idle_epoch.load(Ordering::Acquire) != epoch
                        || s.working()
                        || s.manually_paused()
                    {
                        return;
                    }
                    if asking || !s.at_rest() {
                        idle_since = None;
                        continue;
                    }
                    let since = *idle_since.get_or_insert_with(Instant::now);
                    if shared.idle_release().is_none_or(|delay| since.elapsed() < delay) {
                        continue;
                    }
                    live.take()
                };
                if let Some(live) = live {
                    tracing::debug!("agent task {}: idle, stopping the agent until the next message", task.id);
                    live.peer.kill();
                    task.settle_gone();
                }
                return;
            }
        });
    }

    /// End a failed turn, preserving a usable peer on a quota hold.
    fn fail(self: &Arc<Self>, failure: Failure) {
        self.cancel_permissions();
        let gone = self.live.lock().as_ref().is_none_or(|l| l.peer.is_closed());
        if gone {
            self.settle_gone();
        }
        self.push_entry(AgentEntry::Error { message: failure.message.clone() });
        if let Some(resets) = failure.limit {
            {
                let mut s = self.state.lock();
                s.hold_for_quota();
                s.task.resets_ms = s.task.resets_ms.into_iter().chain(resets).reduce(f64::max);
            }
            self.set_status(AgentStatus::Limited, Some(failure.message));
            return;
        }
        // The next message starts the agent again (loading the session): what failed may
        // be fixed outside it meanwhile (signed in, updated, another model chosen).
        if !gone && let Some(live) = self.live.lock().take() {
            live.peer.kill();
        }
        self.state.lock().unprompted = false;
        self.settle_gone();
        self.set_status(AgentStatus::Failed, Some(failure.message));
    }

    /// Adds `prompt` to the running turn when the agent takes that; gives it back otherwise.
    async fn steer(self: &Arc<Self>, prompt: AgentPrompt) -> Result<(), SteerFailure> {
        let live = self.live.lock().clone().filter(|l| l.capabilities.steer && !l.peer.is_closed());
        let running = {
            let s = self.state.lock();
            !s.task.paused
                && !self.cancel_pending.load(Ordering::Acquire)
                && s.busy
                && s.task.status == AgentStatus::Running
        };
        let Some(live) = live.filter(|l| running && (prompt.images.is_empty() || l.capabilities.images)) else {
            return Err(SteerFailure::Rejected(prompt));
        };
        let Ok(content) = tokio::time::timeout(STEER_TIMEOUT, self.content(&live, &prompt)).await else {
            return Err(SteerFailure::Rejected(prompt));
        };
        {
            let s = self.state.lock();
            if s.task.paused
                || self.cancel_pending.load(Ordering::Acquire)
                || !s.busy
                || s.task.status != AgentStatus::Running
            {
                return Err(SteerFailure::Rejected(prompt));
            }
        }
        let request = live.peer.request::<_, Value>(
            "_omniterm/steer",
            json!({ "sessionId": live.session, "prompt": content }),
            None,
        );
        match tokio::time::timeout(STEER_TIMEOUT, request).await {
            Ok(Ok(_)) => {}
            Ok(Err(RpcError::Server {
                code: codes::INVALID_PARAMS | codes::METHOD_NOT_FOUND | codes::INVALID_REQUEST,
                ..
            })) => {
                return Err(SteerFailure::Rejected(prompt));
            }
            // Lost connections, internal errors and timeouts can occur after
            // acceptance. Keep the draft, but never send it again automatically.
            _ => return Err(SteerFailure::Unconfirmed),
        }
        let attachments = prompt
            .files
            .iter()
            .map(|f| file_name(&f.0))
            .chain(prompt.images.iter().map(|i| i.name.clone().unwrap_or_else(|| "image".into())))
            .collect();
        self.push_entry(AgentEntry::User {
            text: prompt.text,
            attachments,
            images: prompt.images,
            sent_ms: Some(now_ms()),
            done_ms: None,
            steered: true,
            files: prompt.files,
            checkpoint: None,
        });
        Ok(())
    }

    /// Sends one prompt, starting the agent first if needed; returns the stop reason.
    async fn turn(self: &Arc<Self>, prompt: &AgentPrompt) -> Result<String, Failure> {
        self.turns.fetch_add(1, Ordering::AcqRel);
        self.turn_started.store(false, Ordering::Release);
        {
            let mut s = self.state.lock();
            s.task.resets_ms = None;
            s.task.suggestion = None;
            s.prompting = true;
        }
        let attachments = prompt
            .files
            .iter()
            .map(|f| file_name(&f.0))
            .chain(prompt.images.iter().map(|i| i.name.clone().unwrap_or_else(|| "image".into())))
            .collect();
        let message = self.push_entry(AgentEntry::User {
            text: prompt.text.clone(),
            attachments,
            images: prompt.images.clone(),
            sent_ms: Some(now_ms()),
            done_ms: None,
            steered: false,
            files: prompt.files.clone(),
            checkpoint: None,
        });
        // Launching the agent can take a while (`npx` fetches its adapter on first use).
        let starting = self.live.lock().as_ref().is_none_or(|l| l.peer.is_closed());
        self.set_status(if starting { AgentStatus::Starting } else { AgentStatus::Running }, None);
        // Kept before the agent can change anything, while it starts.
        let (live, ()) = tokio::join!(self.ensure_session(), self.keep_files(message));
        let live = live.map_err(Failure::from)?;
        // Stopped while the agent started: the prompt is never sent.
        if self.cancel_pending.load(Ordering::Acquire) {
            return Ok("cancelled".into());
        }
        self.set_status(AgentStatus::Running, None);
        if !prompt.images.is_empty() && !live.capabilities.images {
            return Err(Failure::from("This agent can't read images.".to_owned()));
        }
        let content = self.content(&live, prompt).await;
        // Initialization and attachment reads can race a hold. The user entry is already
        // in the transcript, so do not silently replay it on resume.
        if self.state.lock().task.paused {
            self.push_entry(AgentEntry::Error {
                message: "Session suspended before sending. Resume and resend this message.".into(),
            });
            return Ok("cancelled".into());
        }
        let result: Result<Value, RpcError> =
            live.peer.request("session/prompt", json!({ "sessionId": live.session, "prompt": content }), None).await;
        match result {
            // Missing stop reasons can advance the queue, but do not prove a successful turn.
            Ok(v) => Ok(v.get("stopReason").and_then(Value::as_str).unwrap_or_default().to_owned()),
            Err(e) => Err(self.failure(e)),
        }
    }

    /// Keeps the project's files as they are for rewinding to the message at `index`. Sending
    /// goes on without them when that fails or takes too long.
    async fn keep_files(self: &Arc<Self>, index: usize) {
        let (cwd, name, previous) = {
            let mut s = self.state.lock();
            let name = s.checkpoints.get_or_insert_with(|| format!("{}.checkpoints", self.id)).clone();
            let previous = s.conversation.main.entries.iter().rev().find_map(|e| match e {
                AgentEntry::User { checkpoint, .. } => checkpoint.clone(),
                _ => None,
            });
            (s.task.cwd.0.clone(), name, previous)
        };
        let dir = self.shared.paths.store_dir.join(name);
        let taken = blocking(move || checkpoint::take(&cwd, &dir, previous.as_deref()));
        match tokio::time::timeout(CHECKPOINT_WAIT, taken).await {
            Ok(Ok(Some(id))) => {
                if let Some(AgentEntry::User { checkpoint, .. }) =
                    self.state.lock().conversation.main.entries.get_mut(index)
                {
                    *checkpoint = Some(id);
                }
                self.mark_dirty([(None, index)]);
            }
            Ok(Ok(None)) => {}
            Ok(Err(e)) => tracing::warn!("keeping the files of agent task {}: {e}", self.id),
            Err(_) => tracing::warn!("keeping the files of agent task {} took too long", self.id),
        }
    }

    /// The prompt as ACP content blocks for `live`'s agent.
    async fn content(&self, live: &Live, prompt: &AgentPrompt) -> Vec<Value> {
        let contents = if live.embedded && !prompt.files.is_empty() {
            let files: Vec<PathBuf> = prompt.files.iter().map(|f| f.0.clone()).collect();
            tokio::task::spawn_blocking(move || files.iter().map(|f| embeddable(f)).collect()).await.unwrap_or_default()
        } else {
            Vec::new()
        };
        blocks(prompt, &contents)
    }

    /// What a failed request means for the user: signed out, out of quota, or the agent's message.
    fn failure(&self, e: RpcError) -> Failure {
        if let Some(resets) = usage_limit(&e) {
            let message = match &e {
                RpcError::Server { message, .. } if !message.is_empty() => message.clone(),
                _ => "The usage limit was reached.".into(),
            };
            return Failure { message, limit: Some(resets) };
        }
        let guidance = self.live.lock().as_ref().map(|live| live.sign_in_message.clone());
        Failure::from(self.sign_in_error(&e, guidance.as_deref()).unwrap_or_else(|| self.describe(e)))
    }

    fn sign_in_error(&self, e: &RpcError, guidance: Option<&str>) -> Option<String> {
        let RpcError::Server { code, message, .. } = e else { return None };
        if !acp::auth_required(*code, message) {
            return None;
        }
        tracing::warn!(task = %self.id, code, %message, "agent sign-in failed");
        let Some(guidance) = guidance else { return Some(message.clone()) };
        Some(if message.trim().is_empty() || guidance.contains(message) {
            guidance.to_owned()
        } else {
            format!("{guidance}\n\n{message}")
        })
    }

    /// Runs `method` and, on an auth error, tries the agent's own ACP `authenticate` once before retrying.
    async fn request_with_auth(
        &self,
        peer: &acp::Conn,
        init: &acp::Negotiated,
        tried_auth: &mut bool,
        method: &str,
        params: Value,
    ) -> Result<Value, RpcError> {
        let first = peer.request(method, params.clone(), None).await;
        if !*tried_auth
            && let Err(RpcError::Server { code, ref message, .. }) = first
            && acp::auth_required(code, message)
            && let Some(method_id) = init.agent_auth_method()
        {
            *tried_auth = true;
            match peer.request::<_, Value>("authenticate", json!({ "methodId": method_id }), None).await {
                Ok(_) => return peer.request(method, params, None).await,
                Err(e) => tracing::debug!(task = %self.id, method_id, error = %e, "agent authenticate failed"),
            }
        }
        first
    }

    async fn ensure_session(self: &Arc<Self>) -> Result<Live, String> {
        let _guard = self.connecting.lock().await;
        let existing_live = self.live.lock().clone().filter(|live| !live.peer.is_closed());
        if existing_live.is_none() {
            // What a previous process did on its own ended with it.
            self.set_unprompted(false);
        }
        let (provider_id, cwd, saved, profile_id, profile_binding_key, env) = {
            let s = self.state.lock();
            (
                s.task.provider.clone(),
                s.task.cwd.0.clone(),
                s.session_id.clone(),
                s.task.profile_id.clone(),
                s.task.profile_binding_key.clone().flatten(),
                s.env.clone(),
            )
        };
        // A native wrapper can start a CLI turn while its own protocol peer is retained.
        // Recheck the selected configuration before reusing that peer as well.
        if profile_id.is_none()
            && let Some(live) = existing_live.clone()
        {
            return Ok(live);
        }
        let reuse = existing_live.is_some();
        let mut spec = self.shared.spec(&provider_id).ok_or_else(|| format!("unknown agent {provider_id}"))?;
        let launch_cwd = cwd.clone();
        let home = self.shared.paths.home_dir.clone();
        let spec = tokio::task::spawn_blocking(move || {
            match profile_id {
                Some(Some(id)) => {
                    let overridden = chat_profiles::has_account_override(&spec, true);
                    chat_profiles::apply(&mut spec, home.as_deref(), &id, profile_binding_key.as_deref(), &env, overridden)?;
                }
                Some(None) if !chat_profiles::still_default(&spec) || !env.is_empty() => {
                    return Err("This task started on the default configuration, which has changed. Restore it to resume this conversation.".to_owned());
                }
                _ => chat_profiles::merge_task_env(&mut spec, &env),
            }
            Ok(if reuse { spec } else { spec.resolve_for_launch(&launch_cwd) })
        }).await.map_err(|e| e.to_string())??;
        if let Some(live) = existing_live {
            return Ok(live);
        }
        self.stderr.lock().clear();
        self.config_sent.lock().clear();
        let weak = Arc::downgrade(self);
        let on_stderr: Box<dyn Fn(String) + Send + Sync> = Box::new(move |line| {
            if let Some(t) = weak.upgrade() {
                let mut buf = t.stderr.lock();
                if buf.len() == STDERR_LINES {
                    buf.pop_front();
                }
                buf.push_back(line);
            }
        });
        // Speaks ACP v1 or v2, whichever the agent chooses; the task sees v1 either way.
        let connection = Arc::new(Connection::default());
        let client =
            acp::Dialect::wrap(Arc::new(Client { task: Arc::downgrade(self), connection: connection.clone() }));
        let peer = (self.shared.connector)(&spec, &cwd, client.clone(), on_stderr, &self.processes)
            .map(|peer| acp::Conn::new(peer, client))
            .map_err(|e| format!("Couldn't start {} (`{}`): {e}", spec.name, spec.command))?;

        let init = peer.initialize(&client_info()).await.map_err(|e| self.describe(e))?;
        let sign_in_message = spec.sign_in_message(&init.auth_methods);
        let can_load = init.load_session();
        let (capabilities, embedded) = capabilities_of(&init);
        let mcp_servers = self.shared.mcp_servers_for_session(&provider_id, &init);
        // Agents that compare canonical paths fail in a symlinked directory (macOS `/tmp`).
        let cwd_s = dunce::canonicalize(&cwd).unwrap_or(cwd).to_string_lossy().into_owned();

        let mut tried_auth = false;
        let mut session = None;
        if let (Some(id), true) = (saved, can_load) {
            let adopt = self.state.lock().adopt_history;
            // The replayed history becomes the conversation: what it showed before goes.
            let previous = adopt.then(|| self.take_conversation());
            self.adopting.store(adopt, Ordering::Release);
            self.replaying.store(true, Ordering::Release);
            let params = json!({ "sessionId": &id, "cwd": &cwd_s, "mcpServers": &mcp_servers });
            let loaded = self.request_with_auth(&peer, &init, &mut tried_auth, "session/load", params).await;
            tokio::time::sleep(REPLAY_GRACE).await;
            self.replaying.store(false, Ordering::Release);
            self.adopting.store(false, Ordering::Release);
            match loaded {
                Ok(v) => {
                    if adopt {
                        self.state.lock().adopt_history = false;
                        self.persist();
                    }
                    session = Some((id, v));
                }
                Err(e) => {
                    if let Some(previous) = previous {
                        self.restore_conversation(previous);
                    }
                    tracing::info!("agent task {}: session/load failed, starting a new session: {e}", self.id)
                }
            }
        }
        let resumed = session.is_some();
        let (session_id, result) = match session {
            Some(s) => s,
            None => {
                let params = json!({ "cwd": &cwd_s, "mcpServers": &mcp_servers });
                let v = self
                    .request_with_auth(&peer, &init, &mut tried_auth, "session/new", params)
                    .await
                    .map_err(|e| self.sign_in_error(&e, Some(&sign_in_message)).unwrap_or_else(|| self.describe(e)))?;
                let id = v.get("sessionId").and_then(Value::as_str).ok_or("the agent returned no session")?.to_owned();
                (id, v)
            }
        };

        // A fork of an earlier point: the copied session still has the later turns.
        let pending = std::mem::take(&mut self.state.lock().pending_rollback);
        if pending > 0 {
            if resumed && capabilities.rollback {
                let params = json!({ "sessionId": session_id, "turns": pending });
                if let Err(e) = peer.request::<_, Value>("_omniterm/rollback", params, None).await {
                    tracing::warn!("agent task {}: dropping {pending} forked turns failed: {e}", self.id);
                }
            } else {
                tracing::warn!("agent task {}: can't drop {pending} forked turns", self.id);
            }
        }

        // The session's settings, then the user's choices on top.
        // A session that reports none keeps the last known ones, but what is set is unknown.
        let reported = config::options_of(&result);
        let known = !reported.is_empty();
        if known {
            self.shared.remember(&provider_id, Some(&reported), None, model_of(&reported).as_deref());
        }
        let (mut options, mut wanted) = {
            let s = self.state.lock();
            let options = if known {
                reported
            } else {
                s.task
                    .config
                    .iter()
                    .filter(|o| !matches!(o.category.as_deref(), Some("mcp" | native::claude::ULTRACODE)))
                    .cloned()
                    .collect()
            };
            (options, s.wanted.clone())
        };
        config::add_client_options(&provider_id, &mut options);
        // Changing model can replace the effort choices; validate those only afterwards.
        wanted.sort_by_key(|c| match options.iter().find(|o| o.id == c.id).and_then(|o| o.category.as_deref()) {
            Some("model") => 0,
            Some("thought_level") => 2,
            _ => 1,
        });
        let mut model_options = known;
        for choice in &wanted {
            // An option the session doesn't offer yet is set once it does (`apply_late_choices`).
            let Some(o) = options.iter().find(|o| o.id == choice.id).cloned() else { continue };
            if o.id == config::CURSOR_APPROVAL {
                if o.values.iter().any(|v| v.value == choice.value) {
                    options.iter_mut().find(|o| o.id == choice.id).unwrap().current = Some(choice.value.clone());
                }
                continue;
            }
            if o.category.as_deref() == Some("thought_level") && !model_options {
                continue;
            }
            let already = known && o.current.as_deref() == Some(choice.value.as_str());
            if already || !o.values.iter().any(|v| v.value == choice.value) {
                continue;
            }
            self.config_sent.lock().insert((choice.id.clone(), choice.value.clone()));
            let (method, mut params) = config::set_request(&o, &choice.value);
            params["sessionId"] = json!(session_id);
            match peer.request::<_, Value>(method, params, None).await {
                Ok(reply) => {
                    if let Some(fresh) = reply.get("configOptions") {
                        config::merge_update(&mut options, fresh);
                        model_options = true;
                    } else if o.category.as_deref() == Some("model") {
                        if o.current.as_deref() != Some(choice.value.as_str()) {
                            options.retain(|o| o.category.as_deref() != Some("thought_level"));
                        }
                        model_options = false;
                    }
                    if let Some(o) = options.iter_mut().find(|o| o.id == choice.id) {
                        o.current = Some(choice.value.clone());
                    }
                }
                Err(e) => tracing::warn!("agent task {}: setting {} to {} failed: {e}", self.id, o.id, choice.value),
            }
        }
        let model = model_of(&options).filter(|_| model_options);
        self.shared.remember(&provider_id, Some(&options), None, model.as_deref());
        {
            let mut s = self.state.lock();
            s.task.model = model_of(&options).or(s.task.model.take());
            s.task.config = options;
            s.task.session_mcp_servers = Some(mcp::session_server_names(&mcp_servers));
            s.task.capabilities = capabilities;
            s.session_id = Some(session_id.clone());
            // The (re)started process runs nothing yet: whatever it reports next is all of it.
            s.background_tasks = Vec::new();
            s.task.background.clear();
        }
        self.persist();
        self.emit_task();
        let live = Live {
            generation: connection.clone(),
            sign_in_message,
            peer,
            session: session_id,
            capabilities,
            embedded,
            resumable: can_load,
            init,
        };
        let early_work = {
            let mut slot = self.live.lock();
            *slot = Some(live.clone());
            connection.early_work.load(Ordering::Acquire)
        };
        {
            let closed = live.peer.closed_signal();
            let generation = live.generation.clone();
            let task = Arc::downgrade(self);
            self.shared.runtime.spawn(async move {
                closed.await;
                if let Some(task) = task.upgrade() {
                    task.settle_disconnected(&generation);
                    task.clear_disconnected_ultracode(&generation).await;
                }
            });
        }
        if early_work {
            self.set_unprompted(true);
        }
        Ok(live)
    }

    async fn clear_disconnected_ultracode(&self, generation: &Arc<Connection>) {
        let _guard = self.connecting.lock().await;
        if !self.live.lock().as_ref().is_some_and(|l| Arc::ptr_eq(generation, &l.generation) && l.peer.is_closed()) {
            return;
        }
        let mut s = self.state.lock();
        let before = s.task.config.len();
        s.task.config.retain(|o| o.category.as_deref() != Some(native::claude::ULTRACODE));
        if before != s.task.config.len() {
            drop(s);
            self.emit_task();
        }
    }

    /// Sends the user's choices that the session offers only now: an option advertised
    /// after the session started, or a value that appears once a model that has it runs.
    fn apply_late_choices(self: &Arc<Self>) {
        let Some(live) = self.live.lock().clone().filter(|l| !l.peer.is_closed()) else { return };
        let due: Vec<(AgentConfigOption, String)> = {
            let s = self.state.lock();
            let mut sent = self.config_sent.lock();
            s.wanted
                .iter()
                .filter_map(|c| {
                    let o = s.task.config.iter().find(|o| o.id == c.id && o.id != config::CURSOR_APPROVAL)?;
                    let due = o.current.as_deref() != Some(c.value.as_str())
                        && o.values.iter().any(|v| v.value == c.value)
                        && sent.insert((c.id.clone(), c.value.clone()));
                    due.then(|| (o.clone(), c.value.clone()))
                })
                .collect()
        };
        if due.is_empty() {
            self.approve_pending();
            return;
        }
        let task = self.clone();
        self.shared.runtime.spawn(async move {
            for (option, value) in due {
                let (method, mut params) = config::set_request(&option, &value);
                params["sessionId"] = json!(live.session);
                match live.peer.request::<_, Value>(method, params, None).await {
                    Ok(reply) => {
                        let mut s = task.state.lock();
                        if let Some(fresh) = reply.get("configOptions") {
                            config::merge_update(&mut s.task.config, fresh);
                        } else if option.category.as_deref() == Some("model") {
                            s.task.config.retain(|o| o.category.as_deref() != Some("thought_level"));
                        }
                        if let Some(o) = s.task.config.iter_mut().find(|o| o.id == option.id) {
                            o.current = Some(value);
                        }
                        s.task.model = model_of(&s.task.config).or(s.task.model.take());
                        let model = s.task.model.clone().filter(|_| {
                            reply.get("configOptions").is_some() || option.category.as_deref() != Some("model")
                        });
                        let (provider, options) = (s.task.provider.clone(), s.task.config.clone());
                        drop(s);
                        task.shared.remember(&provider, Some(&options), None, model.as_deref());
                    }
                    Err(e) => tracing::warn!("agent task {}: setting {} to {value} failed: {e}", task.id, option.id),
                }
            }
            task.approve_pending();
            task.persist();
            task.emit_task();
        });
    }

    /// A user-facing message for a failed request, with the agent's last stderr lines when it died.
    fn describe(&self, e: RpcError) -> String {
        match e {
            RpcError::Closed => {
                let tail: Vec<String> = self.stderr.lock().iter().cloned().collect();
                if tail.is_empty() {
                    "The agent process exited.".into()
                } else {
                    format!("The agent process exited:\n{}", tail.join("\n"))
                }
            }
            RpcError::Server { message, data, .. } => with_details(message, data.as_ref()),
            e => e.to_string(),
        }
    }

    /// Applies a `session/update` of session `session` (the task's, or one of its subagents').
    fn on_update(self: &Arc<Self>, session: Option<&str>, update: &Value) {
        let kind = update.get("sessionUpdate").and_then(Value::as_str).unwrap_or_default();
        // A subagent's title, settings and usage are its own, not the task's.
        if self.state.lock().conversation.owner(session).is_some() {
            if !SESSION_STATE.contains(&kind) && !self.skips_replay() {
                self.apply(session, kind, update);
            }
            return;
        }
        if kind == native::claude::ULTRACODE {
            // An invalidated or refreshed flag is not a generic config update:
            // don't replay unrelated choices or answer a pending permission.
            let live = self.live.lock();
            if !live.as_ref().is_some_and(|l| !l.peer.is_closed() && Some(l.session.as_str()) == session) {
                return;
            }
            let mut s = self.state.lock();
            if s.task.provider != "claude" {
                return;
            }
            s.task.config.retain(|o| o.id != kind);
            s.task.config.extend(
                config::options_of(update).into_iter().filter(|o| o.id == kind && o.category.as_deref() == Some(kind)),
            );
            drop(s);
            drop(live);
            self.emit_task();
            return;
        }
        if kind == RETRY_UPDATE {
            if !self.replaying.load(Ordering::Acquire) {
                self.set_retry(retry_of(update, now_ms()));
            }
            return;
        }
        if kind == ACCOUNT_UPDATE {
            // Not part of the history: a reading taken while a session replays still holds.
            let credits = config::credits_of(update);
            let reset_credits = update.get("resetCredits").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok());
            {
                let quota = &mut self.state.lock().quota;
                quota.credits = credits.clone().or(quota.credits.take());
                quota.reset_credits = reset_credits.or(quota.reset_credits);
            }
            self.shared.emit(AgentEvent::Account { task: self.id.clone(), credits, reset_credits });
            return;
        }
        if kind == LIMITS_UPDATE {
            if !self.replaying.load(Ordering::Acquire) {
                let limits = config::limits_of(update);
                let credits = config::credits_of(update);
                let now = now_ms();

                let (provider, changed) = {
                    let mut s = self.state.lock();
                    let mut hit = false;
                    let mut reset = s.task.resets_ms;
                    for limit in &limits {
                        if exhausts_session(limit, s.task.model.as_deref(), now) {
                            hit = true;
                            if let Some(t) = limit.resets_ms {
                                reset = Some(reset.map_or(t, |prev| prev.max(t)));
                                s.blocked_windows.remove(&limit.window);
                            } else {
                                s.blocked_windows.insert(limit.window.clone());
                            }
                        } else {
                            s.blocked_windows.remove(&limit.window);
                        }
                    }
                    let blocked = !s.blocked_windows.is_empty();
                    let changed = blocked != s.task.quota_blocked
                        || (hit && (s.task.pause_reason.as_deref() != Some("quota") || reset != s.task.resets_ms));
                    if changed && s.task.status != AgentStatus::Archived {
                        s.hold_for_quota();
                        s.task.resets_ms = reset;
                        s.task.quota_blocked = blocked;
                    }
                    let provider = s.task.provider.clone();
                    s.quota.provider.clone_from(&provider);
                    s.quota.limits.clone_from(&limits);
                    s.quota.reported_ms = Some(now);
                    if credits.is_some() {
                        s.quota.credits.clone_from(&credits);
                    }
                    (provider, changed)
                };
                if changed {
                    self.persist();
                    self.emit_task();
                }
                self.shared.emit(AgentEvent::Limits {
                    task: self.id.clone(),
                    provider,
                    limits,
                    credits,
                    reported_ms: now,
                });
            }
            return;
        }
        if kind == BACKGROUND_TASKS_UPDATE {
            if !self.replaying.load(Ordering::Acquire) {
                let tasks = update.get("tasks").and_then(Value::as_array).cloned().unwrap_or_default();
                // The last one finished while the agent is up: the usual delay starts over.
                if self.set_background_tasks(tasks) {
                    self.release_when_idle();
                }
                self.refresh_working();
            }
            return;
        }
        if kind == SUGGESTION_UPDATE {
            if !self.replaying.load(Ordering::Acquire) {
                self.set_suggestion(update);
            }
            return;
        }
        if kind == "session_info_update" {
            // The agent's own title for the session replaces the first line of the prompt,
            // unless the user named the task.
            let title = update.get("title").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty());
            if let Some(title) = title {
                // Check and write under one lock: a rename landing between them would be lost.
                let mut s = self.state.lock();
                let changed = match &s.task.original_title {
                    // Kept for when the user's name is taken away again.
                    Some(own) if own != title => {
                        s.task.original_title = Some(title.to_owned());
                        true
                    }
                    None if !s.title_renamed && s.task.title != title => {
                        s.task.title = title.to_owned();
                        true
                    }
                    _ => false,
                };
                if changed {
                    drop(s);
                    self.persist();
                    self.emit_task();
                }
            }
            return;
        }
        // Session state (also while `session/load` replays history).
        let provider = self.state.lock().task.provider.clone();
        let task_changed = {
            let mut s = self.state.lock();
            match kind {
                "config_option_update" => {
                    if let Some(options) = update.get("configOptions") {
                        config::merge_update(&mut s.task.config, options);
                        s.task.model = model_of(&s.task.config).or(s.task.model.take());
                    }
                    true
                }
                "current_mode_update" => {
                    if let Some(mode) = update.get("currentModeId").and_then(Value::as_str) {
                        config::set_mode(&mut s.task.config, mode);
                    }
                    true
                }
                "available_commands_update" => {
                    s.task.commands = config::commands_of(update, &provider);
                    true
                }
                "usage_update" => {
                    s.task.usage = config::usage_of(update).or(s.task.usage.take());
                    true
                }
                _ => false,
            }
        };
        if task_changed {
            let (config, commands, model) = {
                let s = self.state.lock();
                (
                    s.task.config.clone(),
                    s.task.commands.clone(),
                    s.task.model.clone().filter(|_| kind == "config_option_update"),
                )
            };
            self.shared.remember(&provider, Some(&config), Some(&commands), model.as_deref());
            if kind != "usage_update" {
                self.persist();
            }
            self.emit_task();
            if kind == "config_option_update" && !self.replaying.load(Ordering::Acquire) {
                self.apply_late_choices();
            }
            if !self.replaying.load(Ordering::Acquire) && kind == "current_mode_update" {
                self.approve_pending();
            }
            return;
        }
        if self.replaying.load(Ordering::Acquire) {
            if self.adopting.load(Ordering::Acquire) {
                self.apply(session, kind, update);
            }
            return;
        }
        // The first sign that the agent took the prompt: a stop sent before it is repeated.
        if !self.turn_started.swap(true, Ordering::AcqRel)
            && self.cancel_pending.load(Ordering::Acquire)
            && let Some(live) = self.live.lock().clone()
        {
            let _ = live.peer.notify("session/cancel", json!({ "sessionId": live.session }));
        }
        self.apply(session, kind, update);
    }

    fn apply(self: &Arc<Self>, session: Option<&str>, kind: &str, update: &Value) {
        // Output again: the retried request went through.
        self.set_retry(None);
        let applied = self.state.lock().conversation.apply(session, update, now_ms());
        self.mark_dirty(applied);
        // A subagent can start or finish after the turn that started it: saved right away.
        if kind == "subagent_update" {
            self.persist();
        }
    }

    /// Blocks the calling (blocking-pool) thread until the user answers.
    fn ask_permission(self: &Arc<Self>, params: &Value) -> Value {
        let id = self.next_permission.fetch_add(1, Ordering::Relaxed);
        let (questions, by_index) = asked_questions(params);
        let title = permission_title(params);
        // An agent that answers by index titles its request "Ask user N question(s)"; its
        // first question says what it wants, as the Claude Code adapter titles its own.
        let title =
            if by_index { questions.first().map(|question| question.question.clone()).unwrap_or(title) } else { title };
        // A subagent's request is answered in the task's conversation, named after the subagent.
        let session = params.get("sessionId").and_then(Value::as_str);
        let title = match session.and_then(|s| self.state.lock().conversation.label(s)) {
            Some(label) => format!("{label}: {title}"),
            None => title,
        };
        let options: Vec<AgentPermissionOption> = params
            .get("options")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|o| {
                        Some(AgentPermissionOption {
                            id: o.get("optionId")?.as_str()?.to_owned(),
                            name: o.get("name").and_then(Value::as_str).unwrap_or_default().to_owned(),
                            kind: o.get("kind").and_then(Value::as_str).unwrap_or_default().to_owned(),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        let asked: Vec<String> = questions
            .iter()
            .map(|question| question.answer_key.clone().unwrap_or_else(|| question.question.clone()))
            .collect();
        let (tx, rx) = std::sync::mpsc::channel();
        let entry =
            self.push_entry(AgentEntry::Permission { id, title, options: options.clone(), questions, chosen: None });
        self.permissions.lock().insert(id, tx);
        self.set_status(AgentStatus::NeedsInput, None);
        self.approve_pending();

        let answer = rx.recv().ok().flatten();
        let answers = answer
            .as_deref()
            .filter(|_| !asked.is_empty())
            .and_then(|reply| serde_json::from_str::<serde_json::Map<String, Value>>(reply).ok());
        let name = match &answers {
            Some(answers) => asked
                .iter()
                .filter_map(|question| answers.get(question))
                .map(|items| match items {
                    Value::Array(items) => items.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "),
                    item => item.as_str().unwrap_or_default().to_owned(),
                })
                .collect::<Vec<_>>()
                .join("; "),
            None => answer
                .as_ref()
                .and_then(|reply| options.iter().find(|option| &option.id == reply))
                .map_or_else(|| "Cancelled".to_owned(), |option| option.name.clone()),
        };
        {
            let mut s = self.state.lock();
            if let Some(AgentEntry::Permission { chosen, .. }) = s.conversation.main.entries.get_mut(entry) {
                *chosen = Some(name);
            }
        }
        self.mark_dirty([(None, entry)]);
        let still_asking = !self.permissions.lock().is_empty();
        if !still_asking {
            // Asked outside a turn (a background subagent, say), there may be nothing to go on with.
            let resumed = {
                let mut s = self.state.lock();
                (s.task.status == AgentStatus::NeedsInput).then(|| {
                    let status = if s.working() { AgentStatus::Running } else { AgentStatus::Ready };
                    s.enter(status, None);
                    status
                })
            };
            if let Some(status) = resumed {
                self.publish_status();
                if status == AgentStatus::Ready {
                    self.release_when_idle();
                }
            }
        }
        // An agent that answers by index reads the answers beside the outcome, keyed by
        // question index, with its Submit option chosen; anything less cancels the request.
        if by_index {
            let submit = options.iter().find(|option| option.kind == "allow_once").or_else(|| options.first());
            return match (answers.as_ref(), submit) {
                (Some(answers), Some(submit)) => {
                    let picked: serde_json::Map<String, Value> = asked
                        .iter()
                        .enumerate()
                        .filter_map(|(index, question)| {
                            let items = answers.get(question)?;
                            let answer = match items {
                                Value::Array(items) => {
                                    items.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")
                                }
                                item => item.as_str().unwrap_or_default().to_owned(),
                            };
                            Some((index.to_string(), json!(answer)))
                        })
                        .collect();
                    json!({ "outcome": { "outcome": "selected", "optionId": submit.id }, "answers": picked })
                }
                _ => json!({ "outcome": { "outcome": "cancelled" } }),
            };
        }
        match answer {
            Some(option) => json!({ "outcome": { "outcome": "selected", "optionId": option } }),
            None => json!({ "outcome": { "outcome": "cancelled" } }),
        }
    }

    fn approve_pending(&self) {
        let s = self.state.lock();
        if self.cancel_pending.load(Ordering::Acquire) || !config::bypass_approvals(&s.task.config) {
            return;
        }
        let mut pending = self.permissions.lock();
        for entry in s.conversation.main.entries.iter().rev() {
            // A request with questions is never satisfied by a bypass: its Submit option
            // would answer with no answers.
            if let AgentEntry::Permission { id, options, questions, chosen: None, .. } = entry
                && questions.is_empty()
                && let Some(option) = options.iter().find(|o| o.kind == "allow_once")
                && let Some(reply) = pending.remove(id)
            {
                let _ = reply.send(Some(option.id.clone()));
            }
        }
    }

    fn cancel_permissions(&self) {
        for (_, reply) in self.permissions.lock().drain() {
            let _ = reply.send(None);
        }
    }

    fn cancel(&self) {
        // Also before the turn has started; nothing to stop when idle.
        {
            let mut s = self.state.lock();
            if s.busy {
                self.cancel_pending.store(true, Ordering::Release);
            }
            // What the user stopped is not announced as finished.
            s.finish_due = false;
        }
        self.cancel_permissions();
        if let Some(live) = self.live.lock().clone() {
            let _ = live.peer.notify("session/cancel", json!({ "sessionId": live.session }));
        }
    }

    /// Stops the agent; returns its connection, to wait for its process to exit.
    fn kill(self: &Arc<Self>) -> Option<acp::Conn> {
        self.cancel_permissions();
        let live = self.live.lock().take()?;
        live.peer.kill();
        self.state.lock().unprompted = false;
        self.settle_gone();
        Some(live.peer)
    }
}

/// Answers the agent's requests on behalf of one task.
struct Client {
    task: Weak<Task>,
    connection: Arc<Connection>,
}

impl Handler for Client {
    fn on_notification(&self, method: &str, params: Value) {
        if method == "session/update"
            && let (Some(task), Some(update)) = (self.task.upgrade(), params.get("update"))
        {
            if update.get("sessionUpdate").and_then(Value::as_str) == Some(UNPROMPTED_UPDATE) {
                let working = update.get("working").and_then(Value::as_bool) == Some(true);
                return task.report_unprompted(&self.connection, working);
            }
            task.on_update(params.get("sessionId").and_then(Value::as_str), update);
        }
    }

    fn on_request(&self, method: &str, params: Value) -> Result<Value, (i64, String)> {
        let task = self.task.upgrade().ok_or((codes::INTERNAL_ERROR, "task closed".to_owned()))?;
        match method {
            "session/request_permission" => Ok(task.ask_permission(&params)),
            _ => Err((codes::METHOD_NOT_FOUND, format!("unsupported method {method}"))),
        }
    }
}

/// The prompt trimmed, or `None` when there is nothing to send.
fn clean(mut prompt: AgentPrompt) -> Option<AgentPrompt> {
    prompt.text = prompt.text.trim().to_owned();
    (!prompt.text.is_empty() || !prompt.images.is_empty() || !prompt.files.is_empty()).then_some(prompt)
}

fn permission_title(params: &Value) -> String {
    let call = &params["toolCall"];
    let title = call.get("title").and_then(Value::as_str).filter(|t| !t.is_empty());
    if call.get("kind").and_then(Value::as_str) == Some("execute") {
        if let Some(command) = call.pointer("/rawInput/command").and_then(Value::as_str).filter(|c| !c.is_empty()) {
            // Network approvals describe the host rather than approving command execution.
            if !title.is_some_and(|t| t.starts_with("Allow network access to ")) {
                return format!("Run {}", shell_script(command).unwrap_or_else(|| command.to_owned()));
            }
        }
        if title.is_none()
            && let Some(content) = call.get("content").and_then(Value::as_array)
            && let Some(text) = content.iter().find_map(|c| c.pointer("/content/text").and_then(Value::as_str))
        {
            return format!("Run {text}");
        }
    }
    title.unwrap_or("The agent asks for permission").to_owned()
}

/// The script of a `<shell> -c <quoted script>` command line, when the whole line is exactly that.
pub(crate) fn shell_script(command: &str) -> Option<String> {
    let (shell, rest) = command.split_once(' ')?;
    if !matches!(shell.rsplit('/').next(), Some("sh" | "bash" | "zsh")) {
        return None;
    }
    let quoted = rest.strip_prefix("-lc ").or_else(|| rest.strip_prefix("-c "))?;
    let mut out = String::new();
    let mut chars = quoted.chars();
    // Adjacent quoted words, e.g. 'a'\''b' or "a \"b\"".
    while let Some(c) = chars.next() {
        match c {
            '\'' => loop {
                match chars.next()? {
                    '\'' => break,
                    c => out.push(c),
                }
            },
            '"' => loop {
                match chars.next()? {
                    '"' => break,
                    '\\' => match chars.next()? {
                        c @ ('"' | '\\' | '$' | '`') => out.push(c),
                        '\n' => {}
                        c => {
                            out.push('\\');
                            out.push(c);
                        }
                    },
                    c => out.push(c),
                }
            },
            '\\' => out.push(chars.next()?),
            _ => return None,
        }
    }
    Some(out)
}

/// The questions a permission request asks, and whether they answer by question index.
/// The Claude Code adapter carries them as `_meta.questions`, answered as the option id;
/// Qwen Code (ACP) as `_meta.qwenQuestions`, answered with `answers` keyed by index beside
/// the id of its Submit option.
fn asked_questions(params: &Value) -> (Vec<AgentQuestion>, bool) {
    for (pointer, by_index) in [("/toolCall/_meta/questions", false), ("/toolCall/_meta/qwenQuestions", true)] {
        if let Some(questions) = params
            .pointer(pointer)
            .and_then(|questions| serde_json::from_value::<Vec<AgentQuestion>>(questions.clone()).ok())
            .filter(|questions| !questions.is_empty())
        {
            return (questions, by_index);
        }
    }
    (Vec::new(), false)
}

/// ACP content blocks: the text, each file (embedded when its text is in `contents`, else
/// a `resource_link`), then the images.
fn blocks(prompt: &AgentPrompt, contents: &[Option<String>]) -> Vec<Value> {
    let mut out = Vec::new();
    if !prompt.text.is_empty() {
        out.push(json!({ "type": "text", "text": prompt.text }));
    }
    for (i, f) in prompt.files.iter().enumerate() {
        let uri = file_uri(&f.0);
        out.push(match contents.get(i).cloned().flatten() {
            Some(text) => json!({ "type": "resource", "resource": { "uri": uri, "text": text } }),
            None => json!({ "type": "resource_link", "uri": uri, "name": file_name(&f.0) }),
        });
    }
    for i in &prompt.images {
        out.push(json!({ "type": "image", "mimeType": i.mime_type, "data": i.data }));
    }
    out
}

/// The text of a referenced file, when it is a small UTF-8 file.
fn embeddable(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_EMBED {
        return None;
    }
    String::from_utf8(std::fs::read(path).ok()?).ok()
}

/// A task file from before a field existed, with that field's empty value.
fn upgrade(mut file: Value) -> Value {
    if let Some(task) = file.get_mut("task").and_then(Value::as_object_mut) {
        for (key, empty) in
            [("config", json!([])), ("commands", json!([])), ("usage", Value::Null), ("queue", json!([]))]
        {
            task.entry(key).or_insert(empty);
        }
    }
    for entry in file.get_mut("entries").and_then(Value::as_array_mut).into_iter().flatten() {
        if entry.get("type").and_then(Value::as_str) == Some("user")
            && let Some(e) = entry.as_object_mut()
        {
            e.entry("attachments").or_insert(json!([]));
        }
    }
    file
}

/// Why a turn failed.
struct Failure {
    message: String,
    /// The usage limit was reached: `Some(when it resets, if known)`.
    limit: Option<Option<f64>>,
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self { message, limit: None }
    }
}

/// A sibling model's allowance need not constrain this session. Unknown windows stay
/// informational until the provider actually rejects a request for this task.
fn exhausts_session(limit: &AgentLimit, model: Option<&str>, now: f64) -> bool {
    if limit.used_percent < 100.0 || limit.resets_ms.is_some_and(|t| t <= now) {
        return false;
    }
    match limit.window.as_str() {
        "five_hour" | "seven_day" | "primary" | "secondary" => true,
        name if name.starts_with("primary (") || name.starts_with("secondary (") => true,
        name => name.strip_prefix("seven_day_").is_some_and(|family| {
            matches!(family, "opus" | "sonnet" | "haiku")
                && model.is_some_and(|m| m.to_ascii_lowercase().contains(family))
        }),
    }
}

/// Whether `e` reports a usage or rate limit, and when it resets: as native agents report
/// it (`data.omniterm.usageLimit.resetsAtMs`), or as ACP agents word it.
fn usage_limit(e: &RpcError) -> Option<Option<f64>> {
    let RpcError::Server { message, data, .. } = e else { return None };
    if let Some(limit) = data.as_ref().and_then(|d| d.pointer("/omniterm/usageLimit")) {
        return Some(limit.get("resetsAtMs").and_then(Value::as_f64));
    }
    let m = message.to_lowercase();
    ["usage limit", "rate limit", "rate_limit", "quota", "too many requests", "429"]
        .iter()
        .any(|k| m.contains(k))
        .then_some(None)
}

/// An error's message with the detail ACP agents put in `data` (`{"details": …}` or a string):
/// generic codes such as "Internal error" say nothing without it.
fn with_details(message: String, data: Option<&Value>) -> String {
    let details = match data {
        Some(Value::String(text)) => text.as_str(),
        Some(data) => data.get("details").and_then(Value::as_str).unwrap_or_default(),
        None => "",
    }
    .trim();
    if details.is_empty() || message.contains(details) {
        message
    } else if message.trim().is_empty() {
        details.to_owned()
    } else {
        format!("{message}: {details}")
    }
}

fn client_info() -> Value {
    json!({ "name": "OmniTerm", "version": env!("CARGO_PKG_VERSION") })
}

/// What the agent said it can do, and whether it takes embedded files.
fn shown_background(tasks: &[Value], known: &[AgentBackgroundTask]) -> Vec<AgentBackgroundTask> {
    let now = now_ms();
    tasks
        .iter()
        .filter_map(|task| {
            let id = task.get("task_id")?.as_str()?.to_owned();
            let started_ms = known.iter().find(|seen| seen.id == id).map_or(now, |seen| seen.started_ms);
            let text = |key: &str| task.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
            let field = |key: &str| task.get(key).and_then(Value::as_str).map(str::to_owned);
            Some(AgentBackgroundTask {
                id,
                kind: text("task_type"),
                description: text("description"),
                tool_use_id: field("tool_use_id"),
                command: field("command"),
                output: field("output"),
                started_ms,
                ambient: task.get("ambient").and_then(Value::as_bool) == Some(true),
            })
        })
        .collect()
}

fn capabilities_of(init: &acp::Negotiated) -> (AgentCapabilities, bool) {
    let meta = |p: &str| init.meta(p).and_then(Value::as_bool) == Some(true);
    let capabilities = AgentCapabilities {
        images: init.prompt("image"),
        fork: init.session("fork"),
        rollback: meta("/omniterm/rollback"),
        steer: meta("/omniterm/steer"),
        background_tasks: meta("/omniterm/backgroundTasks"),
        live_mcp: meta("/omniterm/liveMcp"),
    };
    (capabilities, init.prompt("embeddedContext"))
}

/// The turns of a conversation: the user's messages that started one.
fn turn_starts(entries: &[AgentEntry]) -> Vec<usize> {
    entries
        .iter()
        .enumerate()
        .filter(|(_, e)| matches!(e, AgentEntry::User { steered: false, .. }))
        .map(|(i, _)| i)
        .collect()
}

/// The message of a user entry with its attached files, to send it again. Its images are in the entry.
fn prompt_of(entry: &AgentEntry) -> Option<AgentPrompt> {
    match entry {
        AgentEntry::User { text, files, .. } => {
            Some(AgentPrompt { text: text.clone(), files: files.clone(), ..Default::default() })
        }
        _ => None,
    }
}

fn is_false(b: &bool) -> bool {
    !*b
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

/// The retry a [`RETRY_UPDATE`] announces, timed from `now`.
fn retry_of(update: &Value, now: f64) -> Option<AgentRetry> {
    let n = |k: &str| update.get(k).and_then(Value::as_u64);
    Some(AgentRetry {
        attempt: u32::try_from(n("attempt")?).unwrap_or(u32::MAX),
        max_retries: n("maxRetries").and_then(|m| u32::try_from(m).ok()),
        retry_at_ms: now + n("retryDelayMs").unwrap_or(0) as f64,
        error: update.get("error").and_then(Value::as_str).filter(|e| !e.is_empty()).map(str::to_owned),
    })
}

fn model_of(config: &[AgentConfigOption]) -> Option<String> {
    config.iter().find(|o| o.category.as_deref() == Some("model")).and_then(|o| o.current.clone())
}

/// Commands the agent implements on its own and never lists in `availableCommands` —
/// its CLI builtins, passed through as prompt text (e.g. `/compact`). `(name, description)`.
fn builtin_commands(provider: &str) -> &'static [(&'static str, &'static str)] {
    match provider {
        // OpenCode ACP handles `/compact` via session.summarize but omits it from its command list.
        "opencode" | "codex" => &[("compact", "compact the conversation")],
        _ => &[],
    }
}

fn file_name(path: &Path) -> String {
    path.file_name().map_or_else(|| path.to_string_lossy().into_owned(), |n| n.to_string_lossy().into_owned())
}

/// `file://` URI of an absolute path, percent-encoded.
fn file_uri(path: &Path) -> String {
    let s = path.to_string_lossy().replace('\\', "/");
    let mut out = String::from(if s.starts_with('/') { "file://" } else { "file:///" });
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"/-._~:".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn title_of(prompt: &AgentPrompt) -> String {
    let line = prompt.text.lines().map(str::trim).find(|l| !l.is_empty());
    let line = match line {
        Some(l) => l.to_owned(),
        None => prompt.files.first().map(|f| file_name(&f.0)).unwrap_or_else(|| "Image".into()),
    };
    match line.char_indices().nth(60) {
        Some((cut, _)) => format!("{}…", &line[..cut]),
        None => line,
    }
}

/// The title the first message gave a task.
fn first_message_title(entries: &[AgentEntry]) -> Option<String> {
    entries.iter().find_map(|entry| match entry {
        AgentEntry::User { text, files, .. } => {
            Some(title_of(&AgentPrompt { text: text.clone(), files: files.clone(), ..AgentPrompt::default() }))
        }
        _ => None,
    })
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
}

/// The user's home, for tools that keep state there (Codex sessions).
fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}

fn write_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes).and_then(|()| std::fs::rename(&tmp, path)).map_err(|e| e.to_string())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> IdeResult<T> + Send + 'static) -> IdeResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| IdeError::internal(e.to_string()))?
}

#[cfg(test)]
mod import_tests;
#[cfg(test)]
mod replay;
#[cfg(test)]
mod replay_tests;
#[cfg(test)]
mod tests;

// The desktop advertises its relay only while the built-in server is listening.
static MCP_EXECUTABLE: parking_lot::RwLock<Option<std::path::PathBuf>> = parking_lot::RwLock::new(None);

pub fn set_mcp_executable(executable: Option<std::path::PathBuf>) {
    *MCP_EXECUTABLE.write() = executable;
}

fn mcp_servers_for(supported: bool, root: &std::path::Path) -> Vec<Value> {
    stdio_mcp_servers(MCP_EXECUTABLE.read().as_deref(), supported, root)
}

fn stdio_mcp_servers(executable: Option<&std::path::Path>, supported: bool, root: &std::path::Path) -> Vec<Value> {
    let Some(executable) = executable.filter(|_| supported) else { return Vec::new() };
    let command = ide_mcp::stdio_command(executable, root);
    vec![json!({ "name": "OmniTerm", "command": command[0], "args": command[1..], "env": [] })]
}

/// What was sent of a streaming message: its first `bytes` (`utf16` UTF-16 units), which
/// ended with `tail`. A message only grows while it streams, so its tail tells a message
/// that went on from one that was replaced without comparing (or keeping) all of it.
struct Sent {
    index: usize,
    bytes: usize,
    utf16: usize,
    tail: String,
}

const SENT_TAIL: usize = 64;

impl Sent {
    fn new(index: usize, text: &str) -> Self {
        Self::after(index, text, 0, 0)
    }

    /// `text` as sent, of which the first `bytes` (`utf16` units) were sent before.
    fn after(index: usize, text: &str, bytes: usize, utf16: usize) -> Self {
        let mut start = text.len().saturating_sub(SENT_TAIL);
        while !text.is_char_boundary(start) {
            start -= 1;
        }
        let utf16 = utf16 + text[bytes..].encode_utf16().count();
        Self { index, bytes: text.len(), utf16, tail: text[start..].to_owned() }
    }

    /// Whether `text` at `index` is this message, gone on.
    fn extended_by(&self, index: usize, text: &str) -> bool {
        self.index == index
            && text.len() > self.bytes
            && text.is_char_boundary(self.bytes)
            && text[..self.bytes].ends_with(&self.tail)
    }
}

/// The event that brings the UI's copy of entry `i` up to date: only the new text when
/// it extends the message last sent for the session, else the whole entry.
fn entry_event(
    task: &str,
    streamed: &mut HashMap<Session, Sent>,
    subagent: Session,
    i: usize,
    entry: &AgentEntry,
) -> AgentEvent {
    let text = match entry {
        AgentEntry::Agent { text } | AgentEntry::Thought { text } => Some(text),
        _ => None,
    };
    let Some(text) = text else {
        if streamed.get(&subagent).is_some_and(|sent| sent.index == i) {
            streamed.remove(&subagent);
        }
        return AgentEvent::Entry { task: task.to_owned(), subagent, index: i as u32, entry: entry.clone() };
    };
    match streamed.get(&subagent).filter(|sent| sent.extended_by(i, text)) {
        Some(sent) => {
            let (bytes, from) = (sent.bytes, sent.utf16);
            streamed.insert(subagent.clone(), Sent::after(i, text, bytes, from));
            AgentEvent::Append {
                task: task.to_owned(),
                subagent,
                index: i as u32,
                from: from as u32,
                text: text[bytes..].to_owned(),
            }
        }
        None => {
            streamed.insert(subagent.clone(), Sent::new(i, text));
            AgentEvent::Entry { task: task.to_owned(), subagent, index: i as u32, entry: entry.clone() }
        }
    }
}
