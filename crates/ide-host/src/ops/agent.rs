//! Agents tool window: coding agent tasks of the project (over ACP). In a remote
//! window they run on the host, next to the project they work on.
use super::{Channel, Emit};
use crate::Host;
use crate::rpc::Dispatcher;
use ide_agent::mcp::{GlobalMcpServer, LiveMcpServer};
use ide_agent::registry::{AgentRegistry, RegistryPaths};
use ide_agent::{
    AgentChange, AgentChatProfile, AgentCommand, AgentEntry, AgentEvent, AgentProbe, AgentPrompt, AgentProvider,
    AgentQueued, AgentRewindFiles, AgentTask, ExternalSession, McpScope, McpServer, McpServerInput, NewAgentTask,
};
use ide_core::error::ErrorKind;
use ide_core::{IdeError, IdeEvent, IdeResult, IpcPath, RequestId, SharedSink, TaskId};
use ide_tools::InstallEvent;
use std::collections::HashSet;
use std::sync::{LazyLock, Mutex};

/// Streams the project's agent events to this window, beside any other subscriber; returns every task.
pub fn subscribe(host: &Host, window: &str, on_event: Emit<AgentEvent>) -> IdeResult<Vec<AgentTask>> {
    Ok(host.project(window)?.agents.subscribe(window, on_event))
}

pub fn providers(host: &Host, window: &str) -> IdeResult<Vec<AgentProvider>> {
    host.require_trust(window)?;
    let mut providers = host.project(window)?.agents.providers();
    ide_agent::registry::mark_updates(&registry_paths(host), &mut providers);
    Ok(providers)
}

/// Overrides built-in agent `id`'s command with `command` (its agent file keeps the
/// built-in's driver and arguments), or returns it to auto-detection with `None`.
pub fn set_command(host: &Host, window: &str, id: String, command: Option<String>) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.set_builtin_command(&id, command)
}

/// Environment variables built-in agent `id` starts with; empty clears them.
pub fn set_env(
    host: &Host,
    window: &str,
    id: String,
    env: std::collections::BTreeMap<String, String>,
) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.set_builtin_env(&id, env)
}

/// Where ACP Registry agents are saved (`<config>/agents`, like the user's own) and installed.
pub(crate) fn registry_paths(host: &Host) -> RegistryPaths {
    RegistryPaths::new(&host.config_dir, &host.local_data_dir)
}

fn join_err(e: impl std::fmt::Display) -> IdeError {
    IdeError::internal(e.to_string())
}

/// Agents of the ACP Registry this machine can run, with what is installed; the list
/// saved earlier when the registry is unreachable. Cancel with `cancel_request(request)`.
pub async fn registry_list(host: &Host, _window: &str, request: RequestId) -> IdeResult<AgentRegistry> {
    let paths = registry_paths(host);
    let cancel = host.begin_request(request);
    let result =
        tokio::task::spawn_blocking(move || ide_agent::registry::list(&paths, &cancel)).await.map_err(join_err);
    host.end_request(request);
    let mut registry = result??;
    let installing = installing();
    for agent in &mut registry.agents {
        agent.installing = installing.contains(&agent.id);
    }
    Ok(registry)
}

/// Registry installs in progress, by agent id. An install outlives the Settings page
/// that started it, so a second one of the same agent is refused rather than racing it
/// for the same folder.
static INSTALLING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);

fn installing() -> std::sync::MutexGuard<'static, HashSet<String>> {
    INSTALLING.lock().unwrap_or_else(|e| e.into_inner())
}

/// Marks agent `id` as installing until dropped.
struct Installing(String);

impl Installing {
    fn begin(id: &str) -> IdeResult<Self> {
        if !installing().insert(id.to_owned()) {
            return Err(IdeError::new(ErrorKind::AlreadyExists, format!("{id} is already being installed")));
        }
        Ok(Self(id.to_owned()))
    }
}

impl Drop for Installing {
    fn drop(&mut self) {
        installing().remove(&self.0);
    }
}

/// Installs the registry's current version of agent `id` (also to update it), streaming
/// progress through `on_event`; the agent then shows in `agent_providers`. Cancel with
/// `cancel_request(request)`.
pub async fn registry_install(
    host: &Host,
    _window: &str,
    id: String,
    request: RequestId,
    on_event: Channel<InstallEvent>,
) -> IdeResult<()> {
    let paths = registry_paths(host);
    let installing = Installing::begin(&id)?;
    let cancel = host.begin_request(request);
    // Also a background task of every project window, so it stays visible and can be
    // stopped there once the Settings page is closed.
    let task = TaskId::next();
    let title = format!("Installing {id}");
    let sinks: Vec<SharedSink> = host.projects().iter().map(|p| p.sink.clone()).collect();
    let report = move |message: Option<String>, fraction: Option<f32>, done: bool| {
        for sink in &sinks {
            sink.emit(IdeEvent::Task {
                id: task,
                title: title.clone(),
                message: message.clone(),
                fraction,
                done,
                cancellable: !done,
            });
        }
    };
    let result = tokio::task::spawn_blocking(move || {
        let _installing = installing;
        let _cancel = ide_core::task::on_cancel(task, {
            let cancel = cancel.clone();
            move || cancel.cancel()
        });
        report(None, None, false);
        let result = ide_agent::registry::install(&paths, &id, &cancel, &|e| {
            match &e {
                InstallEvent::Line { text } => report(Some(text.clone()), None, false),
                InstallEvent::Progress { fraction, message } => {
                    report(Some(message.clone()), fraction.map(|f| f as f32), false)
                }
            }
            let _ = on_event.send(e);
        });
        report(None, Some(1.0), true);
        result
    })
    .await
    .map_err(join_err);
    host.end_request(request);
    result??;
    for project in host.projects() {
        project.agents.reload_providers();
    }
    Ok(())
}

/// Removes a registry agent: its agent file and installed files.
pub async fn registry_remove(host: &Host, _window: &str, id: String) -> IdeResult<()> {
    let paths = registry_paths(host);
    tokio::task::spawn_blocking(move || ide_agent::registry::remove(&paths, &id)).await.map_err(join_err)??;
    for project in host.projects() {
        project.agents.reload_providers();
    }
    Ok(())
}

/// Slash commands to complete for `provider` in `task`'s directory, or in the project
/// before a task exists (skills and custom commands on disk included).
pub async fn commands(
    host: &Host,
    window: &str,
    provider: String,
    task: Option<String>,
    root: Option<IpcPath>,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<Vec<AgentCommand>> {
    let project = host.project(window)?;
    // A task knows its own folder and account.
    if let Some(task) = task {
        return project.agents.commands(&provider, Some(&task)).await;
    }
    // Before one, the lookup may start the agent in the folder the draft names.
    project.require_trust()?;
    if let Some(requested) = root.clone() {
        let window_root = project.root.clone();
        host.blocking(move || validate_reference_root(&window_root, &requested.0)).await?;
    }
    let root = root.as_ref().map(|p| p.0.as_path());
    project.agents.draft_commands(&provider, root, profile_id.as_deref(), profile_binding_key.as_deref()).await
}

/// Entries of `task`'s conversation, or of its subagent `subagent`'s.
pub fn entries(host: &Host, window: &str, task: String, subagent: Option<String>) -> IdeResult<Vec<AgentEntry>> {
    host.project(window)?.agents.entries(&task, subagent)
}

/// Sessions on this machine that no task holds yet, newest first (#312).
pub async fn external_sessions(host: &Host, window: &str, query: Option<String>) -> IdeResult<Vec<ExternalSession>> {
    host.require_trust(window)?;
    let project = host.project(window)?;
    host.blocking(move || Ok(project.agents.external_sessions(query.as_deref()))).await
}

/// Sessions in one chat profile's own folder that no task holds yet (its history).
pub async fn profile_sessions(
    host: &Host,
    window: &str,
    provider: String,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
    query: Option<String>,
) -> IdeResult<Vec<ExternalSession>> {
    host.require_trust(window)?;
    let project = host.project(window)?;
    host.blocking(move || {
        project.agents.profile_sessions(
            &provider,
            profile_id.as_deref(),
            profile_binding_key.as_deref(),
            query.as_deref(),
        )
    })
    .await
}

/// Permanently deletes a terminal session's transcript from a chat profile's folder.
pub fn delete_profile_session(
    host: &Host,
    window: &str,
    provider: String,
    session_id: String,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.delete_profile_session(
        &provider,
        &session_id,
        profile_id.as_deref(),
        profile_binding_key.as_deref(),
    )
}

/// Imports a session from a chat profile's folder as a task bound to that profile.
pub fn import_profile_session(
    host: &Host,
    window: &str,
    provider: String,
    session_id: String,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<AgentTask> {
    host.require_trust(window)?;
    host.project(window)?.agents.import_profile_session(
        &provider,
        &session_id,
        profile_id.as_deref(),
        profile_binding_key.as_deref(),
    )
}

/// The session folders the user added, each with its problem if it no longer qualifies.
pub fn session_folders(host: &Host, window: &str) -> IdeResult<Vec<ide_agent::SessionFolderStatus>> {
    host.require_trust(window)?;
    Ok(host.project(window)?.agents.session_folders())
}

/// Refuses a settings write that would save an invalid session folder (`agents.sessionFolders`,
/// or a whole `agents` table holding it): only an absolute path to an existing Claude Code or
/// Codex store is kept. Existence only; nothing in the folder is read. An entry already saved
/// stays (the list shows what is wrong with it and lets the user remove it).
pub fn check_session_folders(
    key: &str,
    value: &serde_json::Value,
    saved: &[ide_core::settings::SessionFolder],
) -> IdeResult<()> {
    let list = match key {
        "agents.sessionFolders" => Some(value),
        "agents" => value.get("sessionFolders"),
        _ => None,
    };
    let Some(list) = list.filter(|v| !v.is_null()) else { return Ok(()) };
    let folders: Vec<ide_core::settings::SessionFolder> =
        serde_json::from_value(list.clone()).map_err(|e| IdeError::invalid(format!("invalid session folders: {e}")))?;
    for folder in folders.iter().filter(|folder| !saved.contains(folder)) {
        ide_agent::validate_session_folder(folder.kind, &folder.path).map_err(IdeError::invalid)?;
    }
    Ok(())
}

/// Imports an external session as a task: its first turn loads and replays it (#312).
/// With `config_dir` the Claude session runs under that account (`CLAUDE_CONFIG_DIR`).
pub fn import_session(
    host: &Host,
    window: &str,
    provider: String,
    session_id: String,
    config_dir: Option<String>,
) -> IdeResult<AgentTask> {
    host.require_trust(window)?;
    let config_dir = config_dir.map(std::path::PathBuf::from);
    host.project(window)?.agents.import_session(&provider, &session_id, config_dir.as_deref())
}

pub async fn chat_profiles(host: &Host, window: &str) -> IdeResult<Vec<AgentChatProfile>> {
    host.require_trust(window)?;
    let project = host.project(window)?;
    host.blocking(move || Ok(project.agents.chat_profiles())).await
}

pub async fn create(
    host: &Host,
    window: &str,
    mut request: NewAgentTask,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<AgentTask> {
    host.require_trust(window)?;
    let project = host.project(window)?;
    let root = project.root.clone();
    let requested = request.project_root.take();
    request.project_root = Some(IpcPath(
        host.blocking(move || validate_project_root(&root, requested.as_ref().map(|p| p.0.as_path()))).await?,
    ));
    project.agents.create_with_profile(request, profile_id, profile_binding_key).await
}

/// Sends a message; while the agent works, steer if requested and supported, else queue.
pub async fn prompt(host: &Host, window: &str, task: String, prompt: AgentPrompt, now: bool) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.prompt(&task, prompt, now).await
}

/// Drops a queued message and returns it (to edit it).
pub fn unqueue(host: &Host, window: &str, task: String, queued: String) -> IdeResult<AgentQueued> {
    host.project(window)?.agents.unqueue(&task, &queued)
}

/// Puts a queued message just before the queued message `before`, or last.
pub fn move_queued(host: &Host, window: &str, task: String, queued: String, before: Option<String>) -> IdeResult<()> {
    host.project(window)?.agents.move_queued(&task, &queued, before.as_deref())
}

/// Joins a queued message to `into`, the one right before it.
pub fn merge_queued(host: &Host, window: &str, task: String, queued: String, into: String) -> IdeResult<()> {
    host.project(window)?.agents.merge_queued(&task, &queued, &into)
}

/// Steer a queued message into the current turn without an interrupt.
pub async fn send_queued_now(host: &Host, window: &str, task: String, queued: String) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.send_queued_now(&task, &queued).await
}

/// Holds or resumes prompt dispatch for a single task.
pub async fn set_paused(host: &Host, window: &str, task: String, paused: bool) -> IdeResult<()> {
    host.require_trust(window)?;
    let project = host.project(window)?;
    host.blocking(move || project.agents.set_paused(&task, paused)).await
}

/// Changes a session setting (model, mode, thinking effort…).
pub async fn set_config(host: &Host, window: &str, task: String, option: String, value: String) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.set_config(&task, &option, value).await
}

/// Copies the task's conversation into a new task, up to its first `turns` turns (all when `None`).
pub async fn fork(host: &Host, window: &str, task: String, turns: Option<u32>) -> IdeResult<AgentTask> {
    host.require_trust(window)?;
    host.project(window)?.agents.fork(&task, turns).await
}

/// Drops the task's turns after its first `turns`; returns the message of the first dropped one.
/// The files among `files` first go back to how they were when it was sent.
pub async fn rollback(
    host: &Host,
    window: &str,
    task: String,
    turns: u32,
    files: Option<Vec<String>>,
) -> IdeResult<Option<AgentPrompt>> {
    host.require_trust(window)?;
    host.project(window)?.agents.rollback(&task, turns, files).await
}

/// The files changed since the message that started turn `turns` was sent; `None` when they weren't kept.
pub async fn rewind_files(host: &Host, window: &str, task: String, turns: u32) -> IdeResult<Option<AgentRewindFiles>> {
    host.require_trust(window)?;
    host.project(window)?.agents.rewind_files(&task, turns).await
}

/// What the agent reports about itself when it starts, without opening a session.
pub async fn probe(
    host: &Host,
    window: &str,
    provider: String,
    refresh: bool,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<AgentProbe> {
    host.require_trust(window)?;
    let agents = &host.project(window)?.agents;
    match profile_id {
        Some(id) => agents.probe_profile(&provider, refresh, &id, profile_binding_key.as_deref()).await,
        None => agents.probe(&provider, refresh).await,
    }
}

/// Stops the task's current turn, or with `subagent` only that subagent's work.
pub fn cancel(host: &Host, window: &str, task: String, subagent: Option<String>) -> IdeResult<()> {
    host.project(window)?.agents.cancel(&task, subagent)
}

/// Stops one of the task's background tasks.
pub async fn stop_background(host: &Host, window: &str, task: String, background: String) -> IdeResult<()> {
    host.project(window)?.agents.stop_background(&task, &background).await
}

/// Stop only the selected live subagent.
pub async fn stop_subagent(host: &Host, window: &str, task: String, subagent: String) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.stop_subagent(&task, &subagent).await
}

/// Send directly to a live child session.
pub async fn message_subagent(
    host: &Host,
    window: &str,
    task: String,
    subagent: String,
    message: String,
) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.message_subagent(&task, &subagent, message).await
}

/// Answers a permission request; `option: None` cancels it.
pub fn respond(host: &Host, window: &str, task: String, permission: u32, option: Option<String>) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.respond(&task, permission, option)
}

pub fn archive(host: &Host, window: &str, task: String) -> IdeResult<()> {
    host.project(window)?.agents.archive(&task)
}

pub fn unarchive(host: &Host, window: &str, task: String) -> IdeResult<()> {
    host.project(window)?.agents.unarchive(&task)
}

pub fn rename(host: &Host, window: &str, task: String, title: String) -> IdeResult<()> {
    host.project(window)?.agents.rename(&task, &title)
}

pub async fn delete(host: &Host, window: &str, task: String, remove_worktree: bool) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.delete(&task, remove_worktree).await
}

pub async fn changes(host: &Host, window: &str, task: String) -> IdeResult<Vec<AgentChange>> {
    host.require_trust(window)?;
    host.project(window)?.agents.changes(&task).await
}

/// Content of `path` when the task started (left side of its diff).
pub async fn base_text(host: &Host, window: &str, task: String, path: IpcPath) -> IdeResult<Option<String>> {
    host.require_trust(window)?;
    host.project(window)?.agents.base_text(&task, path.into_path_buf()).await
}

/// Rollback: the task's changed files among `paths` (all without) back as they were when it started.
pub async fn rollback_changes(host: &Host, window: &str, task: String, paths: Option<Vec<String>>) -> IdeResult<()> {
    host.require_trust(window)?;
    host.project(window)?.agents.rollback_changes(&task, paths).await
}

type McpServerMap = std::collections::BTreeMap<String, ide_core::settings::AgentMcpServer>;

fn mcp_maps(host: &Host, window: &str) -> (McpServerMap, McpServerMap, Option<std::sync::Arc<crate::Project>>) {
    let user = host.global_settings.effective().agents.mcp_servers;
    let project = host.project(window).ok().filter(|p| !p.light);
    let workspace = project
        .as_ref()
        .map(|p| p.settings.layer(ide_workspace::settings::SettingsScope::Project).agents.mcp_servers)
        .unwrap_or_default();
    (user, workspace, project)
}

fn persist_mcp_map(
    host: &Host,
    project: Option<&std::sync::Arc<crate::Project>>,
    scope: McpScope,
    map: &McpServerMap,
) -> IdeResult<()> {
    let value = if map.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::to_value(map).map_err(|e| IdeError::invalid(e.to_string()))?
    };
    let event = IdeEvent::SettingsChanged { key: "agents.mcpServers".into() };
    match scope {
        McpScope::User => {
            host.global_settings.set(ide_workspace::settings::SettingsScope::Global, "agents.mcpServers", value)?;
            for p in host.projects() {
                p.settings.reload();
                p.sink.emit(event.clone());
            }
        }
        McpScope::Workspace => {
            let p = project.ok_or_else(|| IdeError::invalid("Open a project to configure workspace MCP servers"))?;
            p.settings.set(ide_workspace::settings::SettingsScope::Project, "agents.mcpServers", value)?;
            p.sink.emit(event);
        }
    }
    Ok(())
}

fn update_mcp_maps<F>(host: &Host, window: &str, f: F) -> IdeResult<Vec<McpServer>>
where
    F: FnOnce(&mut McpServerMap, &mut McpServerMap, Option<&std::path::Path>) -> Result<(), String>,
{
    let (mut user, mut workspace, project) = mcp_maps(host, window);
    let prev_user = user.clone();
    let prev_workspace = workspace.clone();
    let project_root = project.as_ref().map(|p| p.root.as_path());
    f(&mut user, &mut workspace, project_root).map_err(IdeError::invalid)?;
    if workspace != prev_workspace {
        persist_mcp_map(host, project.as_ref(), McpScope::Workspace, &workspace)?;
    }
    if user != prev_user {
        persist_mcp_map(host, project.as_ref(), McpScope::User, &user)?;
    }
    Ok(ide_agent::mcp::servers_from_settings(&user, &workspace))
}

/// Lists configured MCP servers across User (`settings.toml`) and Workspace (`.omniterm/settings.toml`) scopes.
pub fn mcp_list(host: &Host, window: &str) -> IdeResult<Vec<McpServer>> {
    let (user, workspace, _) = mcp_maps(host, window);
    Ok(ide_agent::mcp::servers_from_settings(&user, &workspace))
}

/// Read-only inventory of the agent's global MCP names for a trusted task.
pub async fn global_mcp(host: &Host, window: &str, task: String) -> IdeResult<Option<Vec<GlobalMcpServer>>> {
    let project = host.project(window)?;
    project.require_trust()?;
    host.blocking(move || project.agents.global_mcp(&task)).await
}

/// The MCP servers a task's running agent loaded, as it reports them.
pub async fn live_mcp(host: &Host, window: &str, task: String) -> IdeResult<Option<Vec<LiveMcpServer>>> {
    host.require_trust(window)?;
    host.project(window)?.agents.live_mcp(&task).await
}

/// Turns one MCP server of a task's running agent on or off.
pub async fn set_live_mcp(
    host: &Host,
    window: &str,
    task: String,
    name: String,
    enabled: bool,
) -> IdeResult<Vec<LiveMcpServer>> {
    host.require_trust(window)?;
    host.project(window)?.agents.set_live_mcp(&task, &name, enabled).await
}

/// Creates or updates a User or Workspace MCP server and returns the updated list.
pub fn mcp_save(host: &Host, window: &str, input: McpServerInput) -> IdeResult<Vec<McpServer>> {
    update_mcp_maps(host, window, |user, workspace, project_root| {
        ide_agent::mcp::apply_save(user, workspace, project_root.is_some(), input)
    })
}

/// Enables or disables an MCP server and returns the updated list.
pub fn mcp_set_enabled(host: &Host, window: &str, id: String, enabled: bool) -> IdeResult<Vec<McpServer>> {
    update_mcp_maps(host, window, |user, workspace, _| {
        ide_agent::mcp::apply_set_enabled(user, workspace, &id, enabled).map(|_| ())
    })
}

/// Removes a User or Workspace MCP server and returns the updated list.
pub fn mcp_remove(host: &Host, window: &str, id: String) -> IdeResult<Vec<McpServer>> {
    update_mcp_maps(host, window, |user, workspace, _| ide_agent::mcp::apply_remove(user, workspace, &id).map(|_| ()))
}

/// Copies MCP servers from `.mcp.json` and `.vscode/mcp.json` into the workspace settings once.
pub fn mcp_import(host: &Host, window: &str) -> IdeResult<Vec<McpServer>> {
    update_mcp_maps(host, window, |_, workspace, project_root| {
        let root = project_root.ok_or_else(|| "Open a project to import workspace MCP servers".to_string())?;
        ide_agent::mcp::apply_import(workspace, root);
        Ok(())
    })
}

/// Commands of this module the remote server answers.
pub(crate) fn register(d: &mut Dispatcher) {
    d.add("agent_subscribe", |c| async move { subscribe(&c.host, &c.window, c.channel("onEvent")?) });
    d.add("agent_providers", |c| async move { providers(&c.host, &c.window) });
    d.add("agent_set_command", |c| async move { set_command(&c.host, &c.window, c.arg("id")?, c.arg("command")?) });
    d.add("agent_set_env", |c| async move { set_env(&c.host, &c.window, c.arg("id")?, c.arg("env")?) });
    d.add("agent_registry_list", |c| async move { registry_list(&c.host, &c.window, c.arg("request")?).await });
    d.add("agent_registry_install", |c| async move {
        registry_install(&c.host, &c.window, c.arg("id")?, c.arg("request")?, c.sender("onEvent")?).await
    });
    d.add("agent_registry_remove", |c| async move { registry_remove(&c.host, &c.window, c.arg("id")?).await });
    d.add("agent_mcp_list", |c| async move { mcp_list(&c.host, &c.window) });
    d.add("agent_global_mcp", |c| async move { global_mcp(&c.host, &c.window, c.arg("task")?).await });
    d.add("agent_live_mcp", |c| async move { live_mcp(&c.host, &c.window, c.arg("task")?).await });
    d.add("agent_set_live_mcp", |c| async move {
        set_live_mcp(&c.host, &c.window, c.arg("task")?, c.arg("name")?, c.arg("enabled")?).await
    });
    d.add("agent_mcp_save", |c| async move { mcp_save(&c.host, &c.window, c.arg("input")?) });
    d.add(
        "agent_mcp_set_enabled",
        |c| async move { mcp_set_enabled(&c.host, &c.window, c.arg("id")?, c.arg("enabled")?) },
    );
    d.add("agent_mcp_remove", |c| async move { mcp_remove(&c.host, &c.window, c.arg("id")?) });
    d.add("agent_mcp_import", |c| async move { mcp_import(&c.host, &c.window) });
    d.add("agent_commands", |c| async move {
        let (provider, task, root) = (c.arg("provider")?, c.arg("task")?, c.arg("root")?);
        commands(&c.host, &c.window, provider, task, root, c.arg("profileId")?, c.arg("profileBindingKey")?).await
    });
    d.add("agent_entries", |c| async move { entries(&c.host, &c.window, c.arg("task")?, c.arg("subagent")?) });
    d.add("list_agent_chat_profiles", |c| async move { chat_profiles(&c.host, &c.window).await });
    d.add("agent_create", |c| async move {
        create(&c.host, &c.window, c.arg("request")?, c.arg("profileId")?, c.arg("profileBindingKey")?).await
    });
    d.add("agent_external_sessions", |c| async move { external_sessions(&c.host, &c.window, c.arg("query")?).await });
    d.add("agent_session_folders", |c| async move { session_folders(&c.host, &c.window) });
    d.add("agent_profile_sessions", |c| async move {
        profile_sessions(
            &c.host,
            &c.window,
            c.arg("provider")?,
            c.arg("profileId")?,
            c.arg("profileBindingKey")?,
            c.arg("query")?,
        )
        .await
    });
    d.add("agent_delete_profile_session", |c| async move {
        delete_profile_session(
            &c.host,
            &c.window,
            c.arg("provider")?,
            c.arg("sessionId")?,
            c.arg("profileId")?,
            c.arg("profileBindingKey")?,
        )
    });
    d.add("agent_import_profile_session", |c| async move {
        import_profile_session(
            &c.host,
            &c.window,
            c.arg("provider")?,
            c.arg("sessionId")?,
            c.arg("profileId")?,
            c.arg("profileBindingKey")?,
        )
    });
    d.add("agent_import_session", |c| async move {
        import_session(&c.host, &c.window, c.arg("provider")?, c.arg("sessionId")?, c.arg("configDir")?)
    });
    d.add("agent_prompt", |c| async move {
        prompt(&c.host, &c.window, c.arg("task")?, c.arg("prompt")?, c.arg("now")?).await
    });
    d.add("agent_unqueue", |c| async move { unqueue(&c.host, &c.window, c.arg("task")?, c.arg("queued")?) });
    d.add("agent_move_queued", |c| async move {
        move_queued(&c.host, &c.window, c.arg("task")?, c.arg("queued")?, c.arg("before")?)
    });
    d.add("agent_merge_queued", |c| async move {
        merge_queued(&c.host, &c.window, c.arg("task")?, c.arg("queued")?, c.arg("into")?)
    });
    d.add("agent_send_queued_now", |c| async move {
        send_queued_now(&c.host, &c.window, c.arg("task")?, c.arg("queued")?).await
    });
    d.add(
        "agent_set_paused",
        |c| async move { set_paused(&c.host, &c.window, c.arg("task")?, c.arg("paused")?).await },
    );
    d.add("agent_set_config", |c| async move {
        set_config(&c.host, &c.window, c.arg("task")?, c.arg("option")?, c.arg("value")?).await
    });
    d.add("agent_fork", |c| async move { fork(&c.host, &c.window, c.arg("task")?, c.arg("turns")?).await });
    d.add("agent_rollback", |c| async move {
        rollback(&c.host, &c.window, c.arg("task")?, c.arg("turns")?, c.arg("files")?).await
    });
    d.add(
        "agent_rewind_files",
        |c| async move { rewind_files(&c.host, &c.window, c.arg("task")?, c.arg("turns")?).await },
    );
    d.add("agent_probe", |c| async move {
        let (provider, refresh, profile) = (c.arg("provider")?, c.arg("refresh")?, c.arg("profileId")?);
        probe(&c.host, &c.window, provider, refresh, profile, c.arg("profileBindingKey")?).await
    });
    d.add("agent_cancel", |c| async move { cancel(&c.host, &c.window, c.arg("task")?, c.arg("subagent")?) });
    d.add("agent_stop_background", |call| async move {
        stop_background(&call.host, &call.window, call.arg("task")?, call.arg("background")?).await
    });
    d.add("agent_stop_subagent", |c| async move {
        stop_subagent(&c.host, &c.window, c.arg("task")?, c.arg("subagent")?).await
    });
    d.add("agent_message_subagent", |c| async move {
        message_subagent(&c.host, &c.window, c.arg("task")?, c.arg("subagent")?, c.arg("message")?).await
    });
    d.add("agent_respond", |c| async move {
        respond(&c.host, &c.window, c.arg("task")?, c.arg("permission")?, c.arg("option")?)
    });
    d.add("agent_unarchive", |c| async move { unarchive(&c.host, &c.window, c.arg("task")?) });
    d.add("agent_rename", |c| async move { rename(&c.host, &c.window, c.arg("task")?, c.arg("title")?) });
    d.add("agent_archive", |c| async move { archive(&c.host, &c.window, c.arg("task")?) });
    d.add(
        "agent_delete",
        |c| async move { delete(&c.host, &c.window, c.arg("task")?, c.arg("removeWorktree")?).await },
    );
    d.add("agent_changes", |c| async move { changes(&c.host, &c.window, c.arg("task")?).await });
    d.add("agent_base_text", |c| async move { base_text(&c.host, &c.window, c.arg("task")?, c.arg("path")?).await });
    d.add("agent_rollback_changes", |c| async move {
        rollback_changes(&c.host, &c.window, c.arg("task")?, c.arg("paths")?).await
    });
}

pub(super) fn validate_reference_root(root: &std::path::Path, requested: &std::path::Path) -> IdeResult<()> {
    // Membership first: canonicalizing a renderer-supplied path can itself
    // touch an unrelated volume or UNC share. Metadata containers are not
    // projects; an attached workspace lists its primary checkout explicitly.
    let workspace = ide_workspace::workspace::Workspace::load(root)?;
    let member = workspace.as_ref().map_or(root == requested, |w| w.projects.iter().any(|p| p == requested));
    if !member || !requested.is_absolute() || dunce::canonicalize(requested)? != requested {
        return Err(IdeError::invalid("Select the current project or a linked folder"));
    }
    Ok(())
}

fn validate_project_root(root: &std::path::Path, requested: Option<&std::path::Path>) -> IdeResult<std::path::PathBuf> {
    let Some(requested) = requested else {
        return Ok(root.to_path_buf());
    };
    if !requested.is_absolute() {
        return Err(IdeError::invalid("Choose an absolute project root"));
    }
    let requested = dunce::canonicalize(requested)?;
    let window_root = dunce::canonicalize(root)?;
    if requested == window_root
        || ide_workspace::workspace::Workspace::load(root)?.is_some_and(|w| w.projects.contains(&requested))
    {
        return Ok(requested);
    }
    Err(IdeError::invalid("Agent project must be the window project or a workspace member"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn session_folders_are_validated_when_saved_and_survive_a_round_trip() {
        let tmp = tempfile::tempdir().unwrap();
        let store = tmp.path().join("claude-work");
        std::fs::create_dir_all(store.join("projects")).unwrap();
        let path = store.to_string_lossy().into_owned();
        let good = json!([{"kind": "claude", "path": path}]);
        assert!(check_session_folders("agents.sessionFolders", &good, &[]).is_ok());
        assert!(check_session_folders("agents", &json!({"sessionFolders": good}), &[]).is_ok());
        // Other keys, and clearing the list, are not this check's business.
        assert!(check_session_folders("editor.fontSize", &json!(12), &[]).is_ok());
        assert!(check_session_folders("agents.sessionFolders", &json!(null), &[]).is_ok());
        // A Codex entry needs `sessions/`; a missing, relative or malformed one is refused.
        for bad in [
            json!([{"kind": "codex", "path": path}]),
            json!([{"kind": "claude", "path": tmp.path().join("nope").to_string_lossy()}]),
            json!([{"kind": "claude", "path": "relative"}]),
            json!([{"kind": "vim", "path": path}]),
            json!("not a list"),
        ] {
            assert!(check_session_folders("agents.sessionFolders", &bad, &[]).is_err(), "{bad}");
        }
        // A folder saved earlier that has since vanished does not block other changes.
        let gone = ide_core::settings::SessionFolder {
            kind: ide_core::settings::SessionStoreKind::Claude,
            path: tmp.path().join("nope").to_string_lossy().into_owned(),
        };
        let kept = json!([{"kind": "claude", "path": gone.path}]);
        assert!(check_session_folders("agents.sessionFolders", &kept, std::slice::from_ref(&gone)).is_ok());
        // The saved list reads back from the settings file.
        let settings = ide_workspace::SettingsStore::load(&tmp.path().join("config"), None);
        let saved = settings.set(ide_workspace::SettingsScope::Global, "agents.sessionFolders", good).unwrap();
        assert_eq!(saved.agents.session_folders.len(), 1);
        assert_eq!(saved.agents.session_folders[0].path, path);
        assert_eq!(settings.effective().agents.session_folders, saved.agents.session_folders);
    }

    #[test]
    fn an_agent_installs_once_at_a_time() {
        let first = Installing::begin("test-agent").unwrap();
        assert!(installing().contains("test-agent"));
        let again = Installing::begin("test-agent").err().unwrap();
        assert_eq!(again.kind, ErrorKind::AlreadyExists);
        let other = Installing::begin("test-other-agent").unwrap();
        drop(first);
        assert!(!installing().contains("test-agent"));
        drop(Installing::begin("test-agent").unwrap());
        drop(other);
    }

    #[test]
    fn agent_roots_are_exact_window_or_workspace_members() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("workspace");
        let member = tmp.path().join("member");
        let other = tmp.path().join("other");
        for dir in [&root, &member, &other, &member.join("child")] {
            std::fs::create_dir_all(dir).unwrap();
        }
        assert_eq!(validate_project_root(&root, None).unwrap(), root);
        assert_eq!(validate_project_root(&root, Some(&root)).unwrap(), dunce::canonicalize(&root).unwrap());
        assert!(validate_project_root(&root, Some(&member)).is_err());
        ide_workspace::workspace::Workspace::save(&root, "Workspace", vec![member.clone()], true).unwrap();
        assert_eq!(validate_project_root(&root, Some(&member)).unwrap(), dunce::canonicalize(&member).unwrap());
        assert!(validate_reference_root(&root, &dunce::canonicalize(&root).unwrap()).is_err());
        assert!(validate_reference_root(&root, &dunce::canonicalize(&member).unwrap()).is_ok());
        for rejected in [other, member.join("child"), member.join("../other"), "relative".into()] {
            assert!(validate_project_root(&root, Some(&rejected)).is_err(), "{rejected:?}");
            assert!(validate_reference_root(&root, &rejected).is_err());
        }
    }
}
