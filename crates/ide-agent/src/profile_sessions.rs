//! Past sessions of one chat profile: the transcripts in its own configuration directory,
//! including those its terminal launcher wrote, offered in the profile's history and imported
//! as tasks bound to that profile.

use super::{AgentManager, AgentTask, ExternalSession, chat_profiles, external, home_dir};
use ide_core::{IdeError, IdeResult};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

type Identity = Option<Option<String>>;

/// Where one profile keeps its transcripts, and how a task of it is recorded and launched.
struct ProfileStore {
    dir: PathBuf,
    profile_id: Identity,
    binding_key: Identity,
    env: BTreeMap<String, String>,
}

const UNVERIFIED: &str = "This profile's configuration could not be verified, so its terminal sessions are not shown. \
     For the default profile, start OmniTerm without CLAUDE_CONFIG_DIR or Anthropic account variables set.";

impl AgentManager {
    fn profile_store(&self, provider: &str, profile_id: Option<&str>, key: Option<&str>) -> IdeResult<ProfileStore> {
        let spec = self.shared.spec(provider).ok_or_else(|| IdeError::invalid(format!("unknown agent {provider}")))?;
        let home = self.shared.paths.home_dir.clone().or_else(home_dir);
        let overridden = chat_profiles::has_account_override(&spec, profile_id.is_some());
        let (id, binding, env) = chat_profiles::bind(&spec, home.as_deref(), profile_id, key, overridden)?;
        // Only a verified identity (named, or the known default) says which folder is the profile's.
        if id.is_none() {
            return Err(IdeError::invalid(UNVERIFIED));
        }
        let dir = match (provider, env.get("CLAUDE_CONFIG_DIR")) {
            ("claude", Some(dir)) => PathBuf::from(dir),
            ("claude", None) => home.ok_or_else(|| IdeError::invalid(UNVERIFIED))?.join(".claude"),
            ("codex", None) => self.codex_session_home().ok_or_else(|| IdeError::invalid(UNVERIFIED))?,
            _ => return Err(IdeError::invalid(UNVERIFIED)),
        };
        Ok(ProfileStore { dir, profile_id: id, binding_key: binding, env })
    }

    /// Sessions in the profile's own folder that no task holds yet, newest first. A `query`
    /// reads further back, like the search of sessions from other apps.
    pub fn profile_sessions(
        &self,
        provider: &str,
        profile_id: Option<&str>,
        key: Option<&str>,
        query: Option<&str>,
    ) -> IdeResult<Vec<ExternalSession>> {
        let store = self.profile_store(provider, profile_id, key)?;
        let mut rows = match provider {
            "claude" => external::claude_sessions_in(&external::claude_config_dirs([store.dir]), query),
            _ => external::codex_sessions_in(&external::codex_homes([store.dir]), query),
        };
        let known = self.imported_session_ids();
        rows.retain(|row| !known.contains(&row.session_id));
        Ok(external::browse(rows, query))
    }

    /// Imports a session from the profile's folder as a task of that profile, so it resumes
    /// under the same account and stays in the profile's history.
    pub fn import_profile_session(
        &self,
        provider: &str,
        session_id: &str,
        profile_id: Option<&str>,
        key: Option<&str>,
    ) -> IdeResult<AgentTask> {
        let store = self.profile_store(provider, profile_id, key)?;
        let task = self.import_session(provider, session_id, Some(&store.dir))?;
        if task.profile_id.is_some() {
            // A task already held this session under a recorded profile; it is left as it was.
            return Ok(task);
        }
        let handle = self.tasks.read().get(&task.id).cloned().ok_or_else(|| IdeError::not_found("task"))?;
        let task = {
            let mut state = handle.state.lock();
            state.task.profile_id = store.profile_id;
            state.task.profile_binding_key = store.binding_key;
            // Exactly what starting a new task of this profile records: the default has none.
            state.env = store.env;
            state.task.clone()
        };
        handle.persist();
        handle.emit_task();
        Ok(task)
    }

    /// Permanently deletes a terminal session's transcript from the profile's own folder, as if
    /// it was never run. A session a task holds is refused: delete the task instead.
    pub fn delete_profile_session(
        &self,
        provider: &str,
        session_id: &str,
        profile_id: Option<&str>,
        key: Option<&str>,
    ) -> IdeResult<()> {
        // The id names files: only a session UUID, never a path.
        if !is_session_uuid(session_id) {
            return Err(IdeError::invalid("not a session id"));
        }
        if self.imported_session_ids().contains(session_id) {
            return Err(IdeError::invalid("an OmniTerm task holds this session; delete the task instead"));
        }
        let store = self.profile_store(provider, profile_id, key)?;
        let removed = match provider {
            "claude" => delete_claude_transcript(&store.dir, session_id)?,
            _ => delete_codex_rollout(&store.dir.join("sessions"), session_id, 4)?,
        };
        if removed {
            Ok(())
        } else {
            Err(IdeError::not_found("no transcript for this session in the profile's folder"))
        }
    }
}

fn is_session_uuid(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { c.is_ascii_hexdigit() })
}

/// A real file or folder, never a link that could lead outside the profile's folder.
fn entry(path: &Path) -> Option<fs::FileType> {
    fs::symlink_metadata(path).ok().map(|meta| meta.file_type()).filter(|kind| !kind.is_symlink())
}

/// `projects/<project>/<id>.jsonl`, and the `<id>/` folder of its subagents and tool output.
fn delete_claude_transcript(config_dir: &Path, id: &str) -> IdeResult<bool> {
    let Ok(projects) = fs::read_dir(config_dir.join("projects")) else { return Ok(false) };
    let mut removed = false;
    for project in projects.flatten() {
        let dir = project.path();
        if !entry(&dir).is_some_and(|kind| kind.is_dir()) {
            continue;
        }
        let file = dir.join(format!("{id}.jsonl"));
        if entry(&file).is_some_and(|kind| kind.is_file()) {
            fs::remove_file(&file).map_err(|e| IdeError::internal(format!("could not delete the transcript: {e}")))?;
            removed = true;
            let extra = dir.join(id);
            if entry(&extra).is_some_and(|kind| kind.is_dir()) {
                fs::remove_dir_all(&extra)
                    .map_err(|e| IdeError::internal(format!("could not delete the session's files: {e}")))?;
            }
        }
    }
    Ok(removed)
}

/// `sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`.
fn delete_codex_rollout(dir: &Path, id: &str, depth: usize) -> IdeResult<bool> {
    let Ok(entries) = fs::read_dir(dir) else { return Ok(false) };
    let suffix = format!("-{id}.jsonl");
    let mut removed = false;
    for item in entries.flatten() {
        let path = item.path();
        match entry(&path) {
            Some(kind) if kind.is_dir() && depth > 0 => removed |= delete_codex_rollout(&path, id, depth - 1)?,
            Some(kind)
                if kind.is_file()
                    && path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with("rollout-") && n.ends_with(&suffix)) =>
            {
                fs::remove_file(&path)
                    .map_err(|e| IdeError::internal(format!("could not delete the transcript: {e}")))?;
                removed = true;
            }
            _ => {}
        }
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deletes_only_the_named_transcript_and_its_files() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        transcript(dir, DEFAULT_SESSION, "keep");
        transcript(dir, PROFILE_SESSION, "remove");
        let extra = dir.join("projects/-work").join(PROFILE_SESSION).join("subagents");
        fs::create_dir_all(&extra).unwrap();
        assert!(delete_claude_transcript(dir, PROFILE_SESSION).unwrap());
        assert!(!dir.join("projects/-work").join(format!("{PROFILE_SESSION}.jsonl")).exists());
        assert!(!dir.join("projects/-work").join(PROFILE_SESSION).exists());
        assert!(dir.join("projects/-work").join(format!("{DEFAULT_SESSION}.jsonl")).exists());
        assert!(!delete_claude_transcript(dir, PROFILE_SESSION).unwrap());

        let day = dir.join("sessions/2026/12/19");
        fs::create_dir_all(&day).unwrap();
        let rollout = day.join(format!("rollout-2026-12-19T10-00-00-{PROFILE_SESSION}.jsonl"));
        fs::write(&rollout, "{}").unwrap();
        fs::write(day.join(format!("rollout-2026-12-19T10-00-00-{DEFAULT_SESSION}.jsonl")), "{}").unwrap();
        assert!(delete_codex_rollout(&dir.join("sessions"), PROFILE_SESSION, 4).unwrap());
        assert!(!rollout.exists());
        assert_eq!(fs::read_dir(&day).unwrap().count(), 1);
    }

    #[test]
    fn a_session_id_is_a_uuid_never_a_path() {
        assert!(is_session_uuid(PROFILE_SESSION));
        for bad in
            ["../../etc/passwd", "", "7c9e6679-7425-40de-944b-e07fc1f90ae", "7c9e6679/7425-40de-944b-e07fc1f90ae7x"]
        {
            assert!(!is_session_uuid(bad), "{bad}");
        }
    }
    use crate::{AgentPaths, provider::builtin_spec};
    use serde_json::json;
    use std::{fs, path::Path, sync::Arc};

    const DEFAULT_SESSION: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const PROFILE_SESSION: &str = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

    fn transcript(dir: &Path, id: &str, prompt: &str) {
        let file = dir.join("projects").join("-work").join(format!("{id}.jsonl"));
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        let line = json!({"type": "user", "uuid": "u1", "parentUuid": null, "cwd": "/work",
            "message": {"role": "user", "content": prompt}});
        fs::write(file, format!("{line}\n")).unwrap();
    }

    fn manager(home: &Path) -> AgentManager {
        AgentManager::with_connector(
            AgentPaths {
                project_root: home.join("project"),
                store_dir: home.join("tasks"),
                worktrees_dir: home.join("worktrees"),
                models_file: home.join("models.json"),
                custom_agents_dir: None,
                home_dir: Some(home.to_owned()),
            },
            tokio::runtime::Handle::current(),
            Arc::new(|_, _, _, _, _| Err(std::io::Error::other("not launched"))),
        )
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_profile_lists_and_imports_only_its_own_terminal_sessions() {
        if chat_profiles::has_account_override(&builtin_spec("claude").unwrap(), false) {
            return; // An inherited account override makes the default configuration unverifiable.
        }
        let root = tempfile::tempdir().unwrap();
        let home = dunce::canonicalize(root.path()).unwrap();
        fs::create_dir_all(home.join("project")).unwrap();
        transcript(&home.join(".claude"), DEFAULT_SESSION, "default chat");
        let hai = home.join(".quotashift/claude-profiles/hai");
        transcript(&hai, PROFILE_SESSION, "launcher chat");
        fs::create_dir_all(home.join(".local/bin")).unwrap();
        let (file, body) = if cfg!(windows) {
            ("claude-hai.cmd", format!("set \"CLAUDE_CONFIG_DIR={}\"\r\ncall claude %*\r\n", hai.display()))
        } else {
            ("claude-hai", format!("export CLAUDE_CONFIG_DIR={}\nexec claude \"$@\"\n", hai.display()))
        };
        fs::write(home.join(".local/bin").join(file), body).unwrap();
        let mgr = manager(&home);
        let profile = mgr.chat_profiles().into_iter().find(|p| p.profile_id == "claude-hai").expect("launcher profile");
        let (id, key) = (Some(profile.profile_id.as_str()), Some(profile.profile_binding_key.as_str()));

        let ids = |rows: Vec<ExternalSession>| rows.into_iter().map(|r| r.session_id).collect::<Vec<_>>();
        assert_eq!(ids(mgr.profile_sessions("claude", id, key, None).unwrap()), [PROFILE_SESSION]);
        assert_eq!(ids(mgr.profile_sessions("claude", None, None, None).unwrap()), [DEFAULT_SESSION]);
        assert!(mgr.profile_sessions("claude", id, Some("v1:stale"), None).is_err());
        assert_eq!(ids(mgr.profile_sessions("claude", id, key, Some("launcher")).unwrap()), [PROFILE_SESSION]);
        assert!(mgr.profile_sessions("claude", id, key, Some("default chat")).unwrap().is_empty());

        let task = mgr.import_profile_session("claude", PROFILE_SESSION, id, key).unwrap();
        assert_eq!(task.profile_id, Some(Some("claude-hai".to_owned())));
        assert_eq!(task.profile_binding_key, Some(Some(profile.profile_binding_key.clone())));
        assert!(mgr.profile_sessions("claude", id, key, None).unwrap().is_empty());
        // A default import is recorded as the known default, with no profile variable.
        let task = mgr.import_profile_session("claude", DEFAULT_SESSION, None, None).unwrap();
        assert_eq!((task.profile_id, task.profile_binding_key), (Some(None), Some(None)));
        let handle = mgr.tasks.read().get(&task.id).cloned().unwrap();
        assert!(handle.state.lock().env.is_empty());
        mgr.shutdown();
    }
}
