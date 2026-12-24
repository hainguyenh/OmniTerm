//! IPC commands of `ide_host::ops::agent` (the shared implementation).

use crate::state::AppState;
use ide_agent::mcp::{GlobalMcpServer, LiveMcpServer};
use ide_agent::registry::AgentRegistry;
use ide_agent::{
    AgentChange, AgentChatProfile, AgentCommand, AgentEntry, AgentEvent, AgentProbe, AgentPrompt, AgentProvider,
    AgentQueued, AgentRewindFiles, AgentTask, ExternalSession, McpServer, McpServerInput, NewAgentTask,
    SessionFolderStatus,
};
use ide_core::{IdeResult, IpcPath, RequestId};
use ide_host::ops::agent;
use ide_tools::InstallEvent;
use std::sync::Arc;
use tauri::ipc::Channel;
use tauri::{State, Window};

/// Streams the project's agent events to this window; returns every task.
#[tauri::command]
#[specta::specta]
pub fn agent_subscribe(
    window: Window,
    state: State<'_, AppState>,
    on_event: Channel<AgentEvent>,
) -> IdeResult<Vec<AgentTask>> {
    agent::subscribe(
        &state.host,
        window.label(),
        Arc::new(move |e| {
            let _ = on_event.send(e);
        }),
    )
}

#[tauri::command]
#[specta::specta]
pub fn agent_providers(window: Window, state: State<'_, AppState>) -> IdeResult<Vec<AgentProvider>> {
    agent::providers(&state.host, window.label())
}

/// Overrides built-in agent `id`'s command with `command` (its agent file keeps the
/// built-in's driver and arguments), or returns it to auto-detection with `None`.
#[tauri::command]
#[specta::specta]
pub fn agent_set_command(
    window: Window,
    state: State<'_, AppState>,
    id: String,
    command: Option<String>,
) -> IdeResult<()> {
    agent::set_command(&state.host, window.label(), id, command)
}

/// Environment variables built-in agent `id` starts with (saved in its agent file);
/// an empty map clears them.
#[tauri::command]
#[specta::specta]
pub fn agent_set_env(
    window: Window,
    state: State<'_, AppState>,
    id: String,
    env: std::collections::BTreeMap<String, String>,
) -> IdeResult<()> {
    agent::set_env(&state.host, window.label(), id, env)
}

/// Agents of the ACP Registry this machine can run, with what is installed; the list
/// saved earlier when the registry is unreachable. Cancel with `cancel_request(request)`.
#[tauri::command]
#[specta::specta]
pub async fn agent_registry_list(
    window: Window,
    state: State<'_, AppState>,
    request: RequestId,
) -> IdeResult<AgentRegistry> {
    agent::registry_list(&state.host, window.label(), request).await
}

/// Installs the registry's current version of agent `id` (also to update it), streaming
/// progress through `on_event`. Cancel with `cancel_request(request)`.
#[tauri::command]
#[specta::specta]
pub async fn agent_registry_install(
    window: Window,
    state: State<'_, AppState>,
    id: String,
    request: RequestId,
    on_event: Channel<InstallEvent>,
) -> IdeResult<()> {
    agent::registry_install(&state.host, window.label(), id, request, crate::commands::sender(on_event)).await
}

/// Removes a registry agent: its agent file and installed files.
#[tauri::command]
#[specta::specta]
pub async fn agent_registry_remove(window: Window, state: State<'_, AppState>, id: String) -> IdeResult<()> {
    agent::registry_remove(&state.host, window.label(), id).await
}

/// Lists configured and discovered MCP servers across User, Workspace, Plugin, and Built-In scopes.
#[tauri::command]
#[specta::specta]
pub fn agent_mcp_list(window: Window, state: State<'_, AppState>) -> IdeResult<Vec<McpServer>> {
    agent::mcp_list(&state.host, window.label())
}

/// Lists global MCP names and disabled flags for the task's verified agent profile.
#[tauri::command]
#[specta::specta]
pub async fn agent_global_mcp(
    window: Window,
    state: State<'_, AppState>,
    task: String,
) -> IdeResult<Option<Vec<GlobalMcpServer>>> {
    agent::global_mcp(&state.host, window.label(), task).await
}

/// Lists the MCP servers a task's running agent loaded, as it reports them.
#[tauri::command]
#[specta::specta]
pub async fn agent_live_mcp(
    window: Window,
    state: State<'_, AppState>,
    task: String,
) -> IdeResult<Option<Vec<LiveMcpServer>>> {
    agent::live_mcp(&state.host, window.label(), task).await
}

/// Turns one MCP server of a task's running agent on or off and returns the servers after.
#[tauri::command]
#[specta::specta]
pub async fn agent_set_live_mcp(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    name: String,
    enabled: bool,
) -> IdeResult<Vec<LiveMcpServer>> {
    agent::set_live_mcp(&state.host, window.label(), task, name, enabled).await
}

/// Creates or updates a User or Workspace MCP server and returns the updated list.
#[tauri::command]
#[specta::specta]
pub fn agent_mcp_save(window: Window, state: State<'_, AppState>, input: McpServerInput) -> IdeResult<Vec<McpServer>> {
    agent::mcp_save(&state.host, window.label(), input)
}

/// Enables or disables an MCP server and returns the updated list.
#[tauri::command]
#[specta::specta]
pub fn agent_mcp_set_enabled(
    window: Window,
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> IdeResult<Vec<McpServer>> {
    agent::mcp_set_enabled(&state.host, window.label(), id, enabled)
}

/// Removes a User or Workspace MCP server and returns the updated list.
#[tauri::command]
#[specta::specta]
pub fn agent_mcp_remove(window: Window, state: State<'_, AppState>, id: String) -> IdeResult<Vec<McpServer>> {
    agent::mcp_remove(&state.host, window.label(), id)
}

/// Copies MCP servers from `.mcp.json` and `.vscode/mcp.json` into the workspace settings once.
#[tauri::command]
#[specta::specta]
pub fn agent_mcp_import(window: Window, state: State<'_, AppState>) -> IdeResult<Vec<McpServer>> {
    agent::mcp_import(&state.host, window.label())
}

/// Slash commands to complete for `provider` in `task`'s directory, or before a task exists
/// in the project folder `root` with the chat profile (skills and custom commands on disk
/// included).
#[tauri::command]
#[specta::specta]
pub async fn agent_commands(
    window: Window,
    state: State<'_, AppState>,
    provider: String,
    task: Option<String>,
    root: Option<IpcPath>,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<Vec<AgentCommand>> {
    agent::commands(&state.host, window.label(), provider, task, root, profile_id, profile_binding_key).await
}

/// Entries of `task`'s conversation, or of its subagent `subagent`'s.
#[tauri::command]
#[specta::specta]
pub fn agent_entries(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    subagent: Option<String>,
) -> IdeResult<Vec<AgentEntry>> {
    agent::entries(&state.host, window.label(), task, subagent)
}

#[tauri::command]
#[specta::specta]
pub async fn list_agent_chat_profiles(window: Window, state: State<'_, AppState>) -> IdeResult<Vec<AgentChatProfile>> {
    agent::chat_profiles(&state.host, window.label()).await
}

// Desktop only: deliberately not registered on the remote RPC dispatcher.
#[tauri::command]
#[specta::specta]
pub async fn create_claude_profile(
    window: Window,
    state: State<'_, AppState>,
    name: String,
    source_id: Option<String>,
    source_binding_key: Option<String>,
) -> IdeResult<AgentChatProfile> {
    if state.remote_dev.get(AppState::owner_window(window.label())).is_some() {
        return Err(ide_core::IdeError::invalid("Create profiles in a local window."));
    }
    let project = state.host.project(window.label())?;
    state
        .host
        .blocking(move || {
            project.require_trust()?;
            project.agents.create_claude_profile(&name, source_id.as_deref(), source_binding_key.as_deref())
        })
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn agent_create(
    window: Window,
    state: State<'_, AppState>,
    request: NewAgentTask,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<AgentTask> {
    agent::create(&state.host, window.label(), request, profile_id, profile_binding_key).await
}

/// Sessions on this machine that no task holds yet, newest first (#312).
#[tauri::command]
#[specta::specta]
pub async fn agent_external_sessions(
    window: Window,
    state: State<'_, AppState>,
    query: Option<String>,
) -> IdeResult<Vec<ExternalSession>> {
    agent::external_sessions(&state.host, window.label(), query).await
}

/// The folders the user added to read sessions from, each with its problem if it no longer
/// qualifies (Settings › Agents).
#[tauri::command]
#[specta::specta]
pub fn agent_session_folders(window: Window, state: State<'_, AppState>) -> IdeResult<Vec<SessionFolderStatus>> {
    agent::session_folders(&state.host, window.label())
}

/// Imports an external session as a task: its first turn loads and replays it (#312).
/// With `config_dir` (a Claude or Codex store folder that holds the session) the task runs under that account.
#[tauri::command]
#[specta::specta]
pub fn agent_import_session(
    window: Window,
    state: State<'_, AppState>,
    provider: String,
    session_id: String,
    config_dir: Option<String>,
) -> IdeResult<AgentTask> {
    agent::import_session(&state.host, window.label(), provider, session_id, config_dir)
}

/// Sessions in one chat profile's own folder that no task holds yet (its history).
#[tauri::command]
#[specta::specta]
pub async fn agent_profile_sessions(
    window: Window,
    state: State<'_, AppState>,
    provider: String,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
    query: Option<String>,
) -> IdeResult<Vec<ExternalSession>> {
    agent::profile_sessions(&state.host, window.label(), provider, profile_id, profile_binding_key, query).await
}

/// Permanently deletes a terminal session's transcript from a chat profile's folder.
#[tauri::command]
#[specta::specta]
pub fn agent_delete_profile_session(
    window: Window,
    state: State<'_, AppState>,
    provider: String,
    session_id: String,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<()> {
    agent::delete_profile_session(&state.host, window.label(), provider, session_id, profile_id, profile_binding_key)
}

/// Imports a session from a chat profile's folder as a task bound to that profile.
#[tauri::command]
#[specta::specta]
pub fn agent_import_profile_session(
    window: Window,
    state: State<'_, AppState>,
    provider: String,
    session_id: String,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<AgentTask> {
    agent::import_profile_session(&state.host, window.label(), provider, session_id, profile_id, profile_binding_key)
}

/// Sends a message; while the agent works, steer if requested and supported, else queue.
#[tauri::command]
#[specta::specta]
pub async fn agent_prompt(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    prompt: AgentPrompt,
    now: bool,
) -> IdeResult<()> {
    agent::prompt(&state.host, window.label(), task, prompt, now).await
}

/// Drops a queued message and returns it (to edit it).
#[tauri::command]
#[specta::specta]
pub fn agent_unqueue(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    queued: String,
) -> IdeResult<AgentQueued> {
    agent::unqueue(&state.host, window.label(), task, queued)
}

/// Puts a queued message just before the queued message `before`, or last.
#[tauri::command]
#[specta::specta]
pub fn agent_move_queued(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    queued: String,
    before: Option<String>,
) -> IdeResult<()> {
    agent::move_queued(&state.host, window.label(), task, queued, before)
}

/// Joins a queued message to `into`, the one right before it, on a new line.
#[tauri::command]
#[specta::specta]
pub fn agent_merge_queued(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    queued: String,
    into: String,
) -> IdeResult<()> {
    agent::merge_queued(&state.host, window.label(), task, queued, into)
}

/// Steer a queued message into the current turn without an interrupt.
#[tauri::command]
#[specta::specta]
pub async fn agent_send_queued_now(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    queued: String,
) -> IdeResult<()> {
    agent::send_queued_now(&state.host, window.label(), task, queued).await
}

/// Suspend or resume a session’s owned processes and queued prompts.
#[tauri::command]
#[specta::specta]
pub async fn agent_set_paused(window: Window, state: State<'_, AppState>, task: String, paused: bool) -> IdeResult<()> {
    agent::set_paused(&state.host, window.label(), task, paused).await
}

/// Changes a session setting (model, mode, thinking effort…).
#[tauri::command]
#[specta::specta]
pub async fn agent_set_config(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    option: String,
    value: String,
) -> IdeResult<()> {
    agent::set_config(&state.host, window.label(), task, option, value).await
}

/// Copies the task's conversation into a new task, up to its first `turns` turns (all when `None`).
#[tauri::command]
#[specta::specta]
pub async fn agent_fork(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    turns: Option<u32>,
) -> IdeResult<AgentTask> {
    agent::fork(&state.host, window.label(), task, turns).await
}

/// Drops the task's turns after its first `turns`; returns the message of the first dropped one.
/// The files among `files` first go back to how they were when it was sent.
#[tauri::command]
#[specta::specta]
pub async fn agent_rollback(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    turns: u32,
    files: Option<Vec<String>>,
) -> IdeResult<Option<AgentPrompt>> {
    agent::rollback(&state.host, window.label(), task, turns, files).await
}

/// The files changed since the message that started turn `turns` was sent; `None` when they weren't kept.
#[tauri::command]
#[specta::specta]
pub async fn agent_rewind_files(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    turns: u32,
) -> IdeResult<Option<AgentRewindFiles>> {
    agent::rewind_files(&state.host, window.label(), task, turns).await
}

/// What the agent reports about itself when it starts, with no session or prompt: Claude Code
/// and Codex also report their draft choices. A chat profile answers for itself alone.
/// Remembered until `refresh`.
#[tauri::command]
#[specta::specta]
pub async fn agent_probe(
    window: Window,
    state: State<'_, AppState>,
    provider: String,
    refresh: bool,
    profile_id: Option<String>,
    profile_binding_key: Option<String>,
) -> IdeResult<AgentProbe> {
    agent::probe(&state.host, window.label(), provider, refresh, profile_id, profile_binding_key).await
}

/// Stops the task's current turn, or with `subagent` only that subagent's work.
#[tauri::command]
#[specta::specta]
pub fn agent_cancel(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    subagent: Option<String>,
) -> IdeResult<()> {
    agent::cancel(&state.host, window.label(), task, subagent)
}

/// Stops one of the task's background tasks.
#[tauri::command]
#[specta::specta]
pub async fn agent_stop_background(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    background: String,
) -> IdeResult<()> {
    agent::stop_background(&state.host, window.label(), task, background).await
}

/// Stop only the selected live subagent.
#[tauri::command]
#[specta::specta]
pub async fn agent_stop_subagent(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    subagent: String,
) -> IdeResult<()> {
    agent::stop_subagent(&state.host, window.label(), task, subagent).await
}

/// Send directly to a live child session.
#[tauri::command]
#[specta::specta]
pub async fn agent_message_subagent(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    subagent: String,
    message: String,
) -> IdeResult<()> {
    agent::message_subagent(&state.host, window.label(), task, subagent, message).await
}

/// Answers a permission request; `option: null` cancels it.
#[tauri::command]
#[specta::specta]
pub fn agent_respond(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    permission: u32,
    option: Option<String>,
) -> IdeResult<()> {
    agent::respond(&state.host, window.label(), task, permission, option)
}

#[tauri::command]
#[specta::specta]
pub fn agent_archive(window: Window, state: State<'_, AppState>, task: String) -> IdeResult<()> {
    agent::archive(&state.host, window.label(), task)
}

#[tauri::command]
#[specta::specta]
pub fn agent_unarchive(window: Window, state: State<'_, AppState>, task: String) -> IdeResult<()> {
    agent::unarchive(&state.host, window.label(), task)
}

#[tauri::command]
#[specta::specta]
pub fn agent_rename(window: Window, state: State<'_, AppState>, task: String, title: String) -> IdeResult<()> {
    agent::rename(&state.host, window.label(), task, title)
}

#[tauri::command]
#[specta::specta]
pub async fn agent_delete(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    remove_worktree: bool,
) -> IdeResult<()> {
    agent::delete(&state.host, window.label(), task, remove_worktree).await
}

#[tauri::command]
#[specta::specta]
pub async fn agent_changes(window: Window, state: State<'_, AppState>, task: String) -> IdeResult<Vec<AgentChange>> {
    agent::changes(&state.host, window.label(), task).await
}

/// Rollback: the task's changed files among `paths` (all without) back as they were when it started.
#[tauri::command]
#[specta::specta]
pub async fn agent_rollback_changes(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    paths: Option<Vec<String>>,
) -> IdeResult<()> {
    agent::rollback_changes(&state.host, window.label(), task, paths).await
}

/// Content of `path` when the task started (left side of its diff).
#[tauri::command]
#[specta::specta]
pub async fn agent_base_text(
    window: Window,
    state: State<'_, AppState>,
    task: String,
    path: IpcPath,
) -> IdeResult<Option<String>> {
    agent::base_text(&state.host, window.label(), task, path).await
}
