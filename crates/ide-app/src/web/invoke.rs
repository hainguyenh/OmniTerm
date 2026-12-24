//! The commands a browser may run: what the reused UI calls for chats, files, documents, history,
//! search, icons and plugins. Installs, grants, trust, secrets, SSH, remote machines, updates and
//! windows are not among them.

use super::scope::Scope;
use super::{Client, Desktop, forbidden, mask};
use crate::commands::app::AppInfo;
use ide_core::{ChangeSet, DocId, IdeError, IdeResult};
use ide_host::rpc::{ChannelEmit, Dispatcher};
use ide_language::LanguageInfo;
use ide_search::{SearchQuery, SearchScope};
use ide_vcs::{CommitOptions, LogQuery};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};

#[rustfmt::skip]
pub(super) const COMMANDS: &[&str] = &[
    // Project and settings, read only.
    "app_info", "cancel_request", "languages", "project_current", "project_roots", "project_trust_status",
    "settings_get",
    // Files and their local history.
    "fs_copy", "fs_create_dir", "fs_create_file", "fs_create_file_bytes", "fs_delete", "fs_entry_kind",
    "fs_read_dir", "fs_read_image", "fs_read_text", "fs_rename", "fs_resolve_agent_path",
    "history_list_dir", "history_restore",
    // Documents.
    "doc_close", "doc_edit", "doc_folding", "doc_highlights", "doc_open", "doc_outline", "doc_overwrite",
    "doc_reload", "doc_save", "doc_selection_ranges", "doc_set_encoding", "doc_set_line_ending", "doc_snapshot",
    "doc_sync_from_disk", "doc_ui_mode",
    // Search and navigation.
    "find_file_references", "find_files", "find_ignored_files", "find_symbols", "index_file_extensions",
    "mark_recent", "recent_files", "search_start", "search_validate",
    // Icons and plugins.
    "jvm_file_presentations", "plugin_assets", "plugin_list", "plugin_set_enabled", "plugin_subscribe",
    // Chats.
    "agent_archive", "agent_base_text", "agent_cancel", "agent_changes", "agent_commands", "agent_create",
    "agent_delete", "agent_delete_profile_session", "agent_entries", "agent_external_sessions", "agent_fork",
    "agent_global_mcp", "agent_import_profile_session", "agent_import_session", "agent_live_mcp",
    "agent_mcp_list", "agent_merge_queued", "agent_message_subagent", "agent_move_queued", "agent_probe",
    "agent_profile_sessions", "agent_prompt",
    "agent_providers", "agent_rename", "agent_respond", "agent_rewind_files", "agent_rollback",
    "agent_rollback_changes", "agent_send_queued_now", "agent_session_folders", "agent_set_config",
    "agent_set_live_mcp", "agent_set_paused", "agent_stop_background", "agent_stop_subagent",
    "agent_subscribe", "agent_unarchive", "agent_unqueue", "list_agent_chat_profiles",
    // Git: what changed, the history, and committing. Nothing here leaves this computer or drops work.
    "vcs_branch_info", "vcs_branches", "vcs_commit", "vcs_commit_files", "vcs_diff_hunks", "vcs_file_at",
    "vcs_log", "vcs_roots", "vcs_status",
];

/// The commands the [`Dispatcher`] does not have: the desktop shell's own, and those only a
/// browser has (settling a refused save).
#[cfg(test)]
pub(super) const SHELL_COMMANDS: &[&str] = &[
    "app_info",
    "doc_overwrite",
    "doc_reload",
    "languages",
    "plugin_assets",
    "plugin_list",
    "plugin_set_enabled",
    "plugin_subscribe",
];

pub(super) static DISPATCHER: LazyLock<Dispatcher> = LazyLock::new(Dispatcher::standard);

/// How long `plugin_list` waits for the startup load, as the window's command does.
const PLUGIN_LOAD_WAIT: Duration = Duration::from_secs(5);

fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> IdeResult<T> {
    let value = args.get(name).cloned().unwrap_or(Value::Null);
    serde_json::from_value(value).map_err(|e| IdeError::invalid(format!("argument {name}: {e}")))
}

fn json<T: Serialize>(value: T) -> IdeResult<Value> {
    serde_json::to_value(value).map_err(|e| IdeError::internal(e.to_string()))
}

fn not_open() -> IdeError {
    IdeError::not_found("the document is not open in this browser")
}

/// A plain commit of files the browser can reach: it neither rewrites the last commit, skips the
/// hooks nor signs as someone else. Staged files may be left out wherever they are.
fn check_commit(scope: &Scope, options: &CommitOptions) -> IdeResult<()> {
    if options.amend || !options.run_hooks || options.author.is_some() || !options.partial.is_empty() {
        return Err(IdeError::invalid("Only a plain commit can be made from a browser"));
    }
    options.stage.iter().try_for_each(|path| scope.read(path.as_ref()).map(drop))
}

/// Revisions reach Git's command line: one that looks like an option is refused.
fn check_log(scope: &Scope, query: &LogQuery) -> IdeResult<()> {
    let revisions = [&query.branch, &query.range, &query.seek, &query.retain_until, &query.stop_at];
    let mut named = revisions.into_iter().flatten().chain(&query.branches).chain(&query.ranges);
    if named.any(|revision| revision.trim_start().starts_with('-')) {
        return Err(IdeError::invalid("Not a revision"));
    }
    query.path.iter().chain(&query.paths).try_for_each(|path| scope.read(path.as_ref()).map(drop))
}

impl Desktop {
    pub(crate) async fn invoke(
        self: Arc<Self>,
        label: String,
        cmd: String,
        args: Value,
        emit: ChannelEmit,
    ) -> Result<Value, Value> {
        if !COMMANDS.contains(&cmd.as_str()) {
            return Err(forbidden(format!("{cmd} is not available in a browser")));
        }
        let Some(client) = self.clients.get(&label) else { return Err(forbidden("this browser is not connected")) };
        // On a blocking thread, as the remote server runs them: some read the disk before awaiting.
        let run = tauri::async_runtime::spawn_blocking(move || {
            tauri::async_runtime::block_on(self.run(&client, &label, &cmd, args, emit))
        });
        let result = run.await.map_err(|e| IdeError::internal(e.to_string())).and_then(|result| result);
        result.map_err(|error| serde_json::to_value(&error).unwrap_or_else(|_| forbidden(error.message)))
    }

    async fn run(
        &self,
        client: &Arc<Client>,
        label: &str,
        cmd: &str,
        args: Value,
        emit: ChannelEmit,
    ) -> IdeResult<Value> {
        if self.remote {
            return Err(IdeError::unavailable("A project on another machine or container is not shared with browsers"));
        }
        self.host.authorize_command(label, cmd)?;
        self.check_paths(label, cmd, &args)?;
        match cmd {
            "app_info" => json(AppInfo {
                version: self.version.clone(),
                platform: std::env::consts::OS.into(),
                windows_build_number: ide_core::platform::windows_build_number(),
                config_dir: PathBuf::new().into(),
                wayland: false,
            }),
            "languages" => json(self.host.languages.all().iter().map(LanguageInfo::from).collect::<Vec<_>>()),
            "settings_get" => {
                let settings = match self.host.project(label) {
                    Ok(project) => project.settings.effective(),
                    Err(_) => self.host.global_settings.effective(),
                };
                json(mask::settings(settings))
            }
            "project_current" => {
                let mut info = self.dispatch(label, cmd, args, emit).await?;
                if let Some(settings) = info.get_mut("settings") {
                    let shown =
                        serde_json::from_value(settings.take()).map_err(|e| IdeError::internal(e.to_string()))?;
                    *settings = json(mask::settings(shown))?;
                }
                Ok(info)
            }
            "agent_providers" => {
                let mut list = self.dispatch(label, cmd, args, emit).await?;
                mask::providers(&mut list);
                Ok(list)
            }
            "agent_mcp_list" => {
                let mut list = self.dispatch(label, cmd, args, emit).await?;
                mask::mcp_servers(&mut list);
                Ok(list)
            }
            "agent_subscribe" => self.subscribe_chats(client, label, args, emit).await,
            "plugin_list" => {
                let root = self.host.project(label).ok().map(|p| p.root.clone());
                self.plugins.wait_initial_load(PLUGIN_LOAD_WAIT);
                self.plugins.sync_links();
                if let Some(root) = &root {
                    self.plugins.sync_project(root);
                }
                json(self.plugins.list(root.as_deref()))
            }
            "plugin_set_enabled" => {
                json(self.plugins.set_enabled(&arg::<String>(&args, "id")?, arg(&args, "enabled")?)?)
            }
            "plugin_assets" => {
                let (plugin, prefix): (String, String) = (arg(&args, "pluginId")?, arg(&args, "prefix")?);
                json(self.plugins.assets(&plugin, &prefix)?)
            }
            "plugin_subscribe" => self.subscribe_plugins(client, label, &args, emit),
            "fs_resolve_agent_path" => {
                let found = self.dispatch(label, cmd, args, emit).await?;
                let scope = Scope::of(&*self.host.project(label)?)?;
                let inside = found[0].as_str().is_some_and(|path| scope.read(Path::new(path)).is_ok());
                Ok(if inside { found } else { Value::Null })
            }
            "search_start" => {
                // Linked content roots and linked files can lead outside the project.
                let scope = Scope::of(&*self.host.project(label)?)?;
                let filtered: ChannelEmit = Arc::new(move |id, data: Value| {
                    let file = data["type"] == "file";
                    let path = data["file"]["path"].as_str();
                    if !file || path.is_some_and(|path| scope.read(Path::new(path)).is_ok()) {
                        emit(id, data);
                    }
                });
                self.dispatch(label, cmd, args, filtered).await
            }
            _ if cmd.starts_with("doc_") => self.document(client, label, cmd, args, emit).await,
            _ => self.dispatch(label, cmd, args, emit).await,
        }
    }

    async fn dispatch(&self, label: &str, cmd: &str, args: Value, emit: ChannelEmit) -> IdeResult<Value> {
        match DISPATCHER.call(self.host.clone(), label.to_owned(), cmd, args, emit) {
            Some(call) => call.await,
            None => Err(IdeError::internal(format!("{cmd} is not available"))),
        }
    }

    /// Whether `client` is still the browser `label`: a subscription made after it left is undone.
    fn connected(&self, client: &Arc<Client>, label: &str) -> bool {
        self.clients.get(label).is_some_and(|now| Arc::ptr_eq(&now, client))
    }

    async fn subscribe_chats(
        &self,
        client: &Arc<Client>,
        label: &str,
        args: Value,
        emit: ChannelEmit,
    ) -> IdeResult<Value> {
        let project = self.host.project(label)?;
        client.leave_agents(label);
        let tasks = self.dispatch(label, "agent_subscribe", args, emit).await?;
        *client.agents.lock() = Arc::downgrade(&project.agents);
        if !self.connected(client, label) {
            client.leave_agents(label);
        }
        Ok(tasks)
    }

    fn subscribe_plugins(
        &self,
        client: &Arc<Client>,
        label: &str,
        args: &Value,
        emit: ChannelEmit,
    ) -> IdeResult<Value> {
        let id = args["onEvent"]["$channel"].as_u64().ok_or_else(|| IdeError::invalid("argument onEvent"))?;
        let channel = Channel::new(move |body| {
            if let InvokeResponseBody::Json(text) = body {
                emit(id, serde_json::from_str(&text)?);
            }
            Ok(())
        });
        crate::commands::plugin::subscribe(label, channel);
        if !self.connected(client, label) {
            crate::commands::plugin::unsubscribe(label);
        }
        Ok(Value::Null)
    }

    /// The document commands: a browser works on the documents it opened, and every edit or save
    /// is checked against what it might not have seen.
    async fn document(
        &self,
        client: &Arc<Client>,
        label: &str,
        cmd: &str,
        args: Value,
        emit: ChannelEmit,
    ) -> IdeResult<Value> {
        match cmd {
            "doc_open" => {
                let documents = self.host.project(label)?.documents.clone();
                let info = self.dispatch(label, cmd, args, emit).await?;
                let doc: DocId = arg(&info, "id")?;
                if !client.docs.lock().add(&documents, doc) {
                    documents.close(doc);
                    return Err(IdeError::cancelled());
                }
                self.clients.sweep();
                Ok(info)
            }
            "doc_close" => {
                // Closing what it does not hold would close the document for someone else.
                if !client.docs.lock().take(arg(&args, "doc")?) {
                    return Ok(Value::Null);
                }
                self.dispatch(label, cmd, args, emit).await
            }
            "doc_sync_from_disk" | "doc_ui_mode" => self.dispatch(label, cmd, args, emit).await,
            _ => {
                let doc: DocId = arg(&args, "doc")?;
                if !client.docs.lock().holds(doc) {
                    return Err(not_open());
                }
                if matches!(cmd, "doc_overwrite" | "doc_reload") {
                    // The file may have been swapped for a link out of the project since it was opened.
                    let project = self.host.project(label)?;
                    Scope::of(&project)?.read(&project.documents.identity(doc)?.0)?;
                }
                match cmd {
                    "doc_edit" => {
                        let (base, changes): (u32, ChangeSet) = (arg(&args, "baseVersion")?, arg(&args, "changes")?);
                        let patch = changes.changes.clone();
                        let version = ide_host::ops::doc::edit(&self.host, label, doc, base, changes)?;
                        (self.patched)(label, doc, base, version, patch);
                        json(version)
                    }
                    "doc_save" => json(ide_host::ops::doc::save_unchanged(&self.host, label, doc).await?),
                    "doc_overwrite" => json(ide_host::ops::doc::overwrite(&self.host, label, doc).await?),
                    "doc_reload" => json(ide_host::ops::doc::reload(&self.host, label, doc).await?),
                    _ => self.dispatch(label, cmd, args, emit).await,
                }
            }
        }
    }

    /// Refuses a command naming a path outside what a browser may reach. Attachments of a
    /// message are the exception: they are files the user picked.
    fn check_paths(&self, label: &str, cmd: &str, args: &Value) -> IdeResult<()> {
        let (read, change): (&[&str], &[&str]) = match cmd {
            "agent_base_text"
            | "doc_open"
            | "doc_ui_mode"
            | "fs_entry_kind"
            | "fs_read_dir"
            | "fs_read_image"
            | "fs_read_text"
            | "history_list_dir"
            | "mark_recent"
            | "project_trust_status"
            | "vcs_file_at" => (&["path"], &[]),
            "fs_create_dir" | "fs_create_file" | "fs_create_file_bytes" | "fs_delete" | "history_restore" => {
                (&[], &["path"])
            }
            "fs_rename" => (&[], &["from", "to"]),
            "fs_copy" => (&["from"], &["to"]),
            "fs_resolve_agent_path" => (&["cwd"], &[]),
            "find_file_references" => (&["root"], &[]),
            "agent_commands"
            | "agent_create"
            | "agent_import_session"
            | "jvm_file_presentations"
            | "search_start"
            | "search_validate"
            | "vcs_branch_info"
            | "vcs_branches"
            | "vcs_commit"
            | "vcs_commit_files"
            | "vcs_log" => (&[], &[]),
            _ => return Ok(()),
        };
        let project = self.host.project(label)?;
        let scope = Scope::of(&project)?;
        for name in read {
            scope.read(&arg::<PathBuf>(args, name)?)?;
        }
        for name in change {
            scope.change(&arg::<PathBuf>(args, name)?)?;
        }
        match cmd {
            "fs_copy" => Scope::no_links(&arg::<PathBuf>(args, "from")?)?,
            "history_restore" => {
                // An id names any snapshot: only one of this file's may be written over it.
                let (path, id): (PathBuf, String) = (arg(args, "path")?, arg(args, "id")?);
                if id.is_empty() || !project.history.list(&path)?.iter().any(|entry| entry.id == id) {
                    return Err(IdeError::not_found("no such snapshot of this file"));
                }
            }
            "jvm_file_presentations" => {
                for path in arg::<Vec<PathBuf>>(args, "paths")? {
                    scope.read(&path)?;
                }
            }
            "search_start" | "search_validate" => match arg::<SearchQuery>(args, "query")?.scope {
                SearchScope::Directory { path } => drop(scope.read(path.as_ref())?),
                SearchScope::Files { paths } => {
                    for path in paths {
                        scope.read(path.as_ref())?;
                    }
                }
                SearchScope::Project | SearchScope::FileSet { .. } | SearchScope::Pattern { .. } => {}
            },
            // Without a path it is the project's own repository.
            "vcs_branch_info" | "vcs_branches" | "vcs_commit" | "vcs_commit_files" | "vcs_log" => {
                if let Some(repo) = arg::<Option<PathBuf>>(args, "repo")? {
                    scope.read(&repo)?;
                }
                match cmd {
                    "vcs_commit" => check_commit(&scope, &arg(args, "options")?)?,
                    "vcs_log" => check_log(&scope, &arg(args, "query")?)?,
                    _ => {}
                }
            }
            "agent_commands" => scope.project_folder(&arg::<PathBuf>(args, "root")?)?,
            "agent_create" => {
                if let Some(root) = arg::<Option<PathBuf>>(&args["request"], "projectRoot")? {
                    scope.project_folder(&root)?;
                }
            }
            "agent_import_session" => {
                if let Some(dir) = arg::<Option<PathBuf>>(args, "configDir")?
                    && !project.agents.is_session_store(&arg::<String>(args, "provider")?, &dir)
                {
                    return Err(IdeError::invalid("Not a folder sessions are listed from"));
                }
            }
            _ => {}
        }
        Ok(())
    }
}
