//! Named configurations for native wrapper sessions. The IPC sees an alias, while
//! the resolved directory stays in the persisted task environment.
mod create;
use crate::{AgentChatProfile, AgentSource, provider::ProviderSpec};
use ide_core::{IdeError, IdeResult, process::host_var_os};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

const CLAUDE_CONFIG_DIR: &str = "CLAUDE_CONFIG_DIR";
type Identity = Option<Option<String>>;
type ProfileBinding = (Identity, Identity, BTreeMap<String, String>);

pub(crate) struct Candidate {
    pub public: AgentChatProfile,
    directory: String,
}

fn has_native_route(spec: &ProviderSpec) -> bool {
    matches!(spec.id.as_str(), "claude" | "codex")
        && matches!(spec.source, AgentSource::Builtin | AgentSource::Custom)
        && crate::provider::builtin_spec(&spec.id).is_some_and(|builtin| {
            spec.driver == builtin.driver && spec.command == builtin.command && spec.args == builtin.args
        })
}

fn route_keys(provider: &str) -> &'static [&'static str] {
    match provider {
        "claude" => &[
            CLAUDE_CONFIG_DIR,
            "HOME",
            "USERPROFILE",
            "ANTHROPIC_API_KEY",
            "ANTHROPIC_AUTH_TOKEN",
            "ANTHROPIC_BASE_URL",
            "CLAUDE_CODE_OAUTH_TOKEN",
            "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
            "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
            "CLAUDE_CODE_USE_BEDROCK",
            "CLAUDE_CODE_USE_VERTEX",
            "CLAUDE_CODE_USE_FOUNDRY",
        ],
        "codex" => &[
            "CODEX_HOME",
            "HOME",
            "USERPROFILE",
            "CODEX_API_KEY",
            "OPENAI_API_KEY",
            "OPENAI_BASE_URL",
            "CODEX_BASE_URL",
        ],
        _ => &[],
    }
}

fn has_inherited_override(provider: &str, named: bool, present: impl FnMut(&str) -> bool) -> bool {
    route_keys(provider)
        .iter()
        .copied()
        .filter(|key| !(matches!(*key, "HOME" | "USERPROFILE") || named && *key == CLAUDE_CONFIG_DIR))
        .any(present)
}

/// An alternate home, auth, gateway, or backend can choose a different account independently
/// of the named directory. Inspect only the presence of known overrides, not credentials.
pub(crate) fn has_account_override(spec: &ProviderSpec, named: bool) -> bool {
    spec.env.iter().any(|(key, _)| {
        !(named && key.eq_ignore_ascii_case(CLAUDE_CONFIG_DIR))
            && route_keys(&spec.id).iter().any(|known| key.eq_ignore_ascii_case(known))
    }) || has_inherited_override(&spec.id, named, |key| host_var_os(key).is_some())
}

/// Recheck the effective child environment; the shim applies a fresh shell/host overlay
/// on each launch, and a retained shim may outlive the environment it was validated in.
pub(crate) fn named_claude_launch_allowed(present: impl FnMut(&str) -> bool) -> bool {
    !has_inherited_override("claude", true, present)
}

/// The key proves a registered directory binding, not its current account credentials.
fn binding_key(alias: &str, directory: &str) -> Option<String> {
    let mut hash = blake3::Hasher::new_derive_key("OmniTerm native chat profile binding v1");
    hash.update(alias.as_bytes());
    hash.update(&[0]);
    hash.update(directory.as_bytes());
    hash.update(&[0]);
    hash_directory_identity(&mut hash, Path::new(directory))?;
    Some(format!("v1:{}", hash.finalize().to_hex()))
}

#[cfg(unix)]
fn hash_directory_identity(hash: &mut blake3::Hasher, path: &Path) -> Option<()> {
    use std::os::unix::fs::MetadataExt;

    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_dir() || metadata.ino() == 0 {
        return None;
    }
    hash.update(&metadata.dev().to_le_bytes());
    hash.update(&metadata.ino().to_le_bytes());
    // This helps distinguish inode reuse when the filesystem also reports a birth time.
    if let Ok(created) = metadata.created()
        && let Ok(since_epoch) = created.duration_since(std::time::UNIX_EPOCH)
    {
        hash.update(&since_epoch.as_nanos().to_le_bytes());
    }
    Some(())
}

#[cfg(windows)]
fn hash_directory_identity(hash: &mut blake3::Hasher, path: &Path) -> Option<()> {
    use std::{mem::MaybeUninit, os::windows::fs::OpenOptionsExt, os::windows::io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_ID_INFO, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ,
        FILE_SHARE_WRITE, FileIdInfo, GetFileInformationByHandleEx,
    };

    let file = std::fs::OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)
        .ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_dir() {
        return None;
    }
    let mut info = MaybeUninit::<FILE_ID_INFO>::uninit();
    // SAFETY: the file keeps the opened directory handle alive; the output pointer is
    // aligned and sized for FileIdInfo. Its contents are used only after a successful call.
    let ok = unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            FileIdInfo,
            info.as_mut_ptr().cast(),
            std::mem::size_of::<FILE_ID_INFO>() as u32,
        )
    };
    if ok == 0 {
        return None;
    }
    // SAFETY: a successful FileIdInfo query initialized the whole structure.
    let info = unsafe { info.assume_init() };
    let identifier = info.FileId.Identifier;
    // Some filesystems return zero when they do not support a 128-bit file ID.
    if identifier.iter().all(|byte| *byte == 0) {
        return None;
    }
    hash.update(&info.VolumeSerialNumber.to_le_bytes());
    hash.update(&identifier);
    // Creation time alone is not identity (Windows can preserve it across replacements).
    if let Ok(created) = metadata.created()
        && let Ok(since_epoch) = created.duration_since(std::time::UNIX_EPOCH)
    {
        hash.update(&since_epoch.as_nanos().to_le_bytes());
    }
    Some(())
}

#[cfg(not(any(unix, windows)))]
fn hash_directory_identity(_: &mut blake3::Hasher, _: &Path) -> Option<()> {
    None
}

const UNAVAILABLE: &str = "This task's chat profile is no longer available. Restore it to resume this conversation.";

/// Guard carried to the actual Claude child launch, even when its protocol shim
/// outlives the process (for example, a session setting can restart the child).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct LaunchBinding {
    home: std::path::PathBuf,
    id: String,
    key: String,
    directory: String,
}

impl LaunchBinding {
    pub(crate) fn verify(&self) -> Result<(), String> {
        use app_core::agent_quota::wrapper_profiles;

        let matches = wrapper_profiles(&self.home).into_iter().any(|profile| {
            profile.profile_name == self.id
                && profile.profile_dir.as_deref() == Some(Path::new(&self.directory))
                && binding_key(&self.id, &self.directory).as_deref() == Some(self.key.as_str())
        });
        if !matches {
            return Err(UNAVAILABLE.into());
        }
        Ok(())
    }
}

pub(crate) fn named(spec: &ProviderSpec, home: Option<&Path>, overridden: bool) -> Vec<Candidate> {
    if spec.id != "claude" || !has_native_route(spec) || overridden {
        return vec![];
    }
    home.map(app_core::agent_quota::wrapper_profiles)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|profile| {
            let directory = profile.profile_dir?.into_os_string().into_string().ok()?;
            Some(Candidate {
                public: AgentChatProfile {
                    agent: spec.id.clone(),
                    display_name: profile.profile_name.clone(),
                    profile_binding_key: binding_key(&profile.profile_name, &directory)?,
                    profile_id: profile.profile_name,
                    launcher: profile.launcher.is_some(),
                },
                directory,
            })
        })
        .collect()
}

/// The configuration directories of the named Claude profiles, to read their session history.
pub(crate) fn directories(spec: &ProviderSpec, home: Option<&Path>) -> Vec<PathBuf> {
    named(spec, home, false).into_iter().map(|candidate| PathBuf::from(candidate.directory)).collect()
}

pub(crate) fn bind(
    spec: &ProviderSpec,
    home: Option<&Path>,
    selected: Option<&str>,
    proof: Option<&str>,
    overridden: bool,
) -> IdeResult<ProfileBinding> {
    let Some(id) = selected else {
        // No requested profile keeps legacy launch behavior for every provider. Only the identity
        // of a standard native configuration is considered known, for matching this task's limits.
        if proof.is_some() {
            return Err(IdeError::invalid("A chat profile binding requires a named profile."));
        }
        let known = (has_native_route(spec) && !overridden).then_some(None);
        return Ok((known.clone(), known, BTreeMap::new()));
    };
    let profile = named(spec, home, overridden)
        .into_iter()
        .find(|p| p.public.profile_id == id && proof == Some(p.public.profile_binding_key.as_str()))
        .ok_or_else(|| {
            IdeError::invalid("That chat profile is no longer available for this agent. Select an available profile.")
        })?;
    Ok((
        Some(Some(profile.public.profile_id)),
        Some(Some(profile.public.profile_binding_key)),
        BTreeMap::from([(CLAUDE_CONFIG_DIR.into(), profile.directory)]),
    ))
}

pub(crate) fn apply(
    spec: &mut ProviderSpec,
    home: Option<&Path>,
    id: &str,
    proof: Option<&str>,
    persisted_env: &BTreeMap<String, String>,
    overridden: bool,
) -> Result<(), String> {
    let (Some(home), Some(key), Some(dir)) = (home, proof, persisted_env.get(CLAUDE_CONFIG_DIR)) else {
        return Err(UNAVAILABLE.into());
    };
    if spec.id != "claude" || !has_native_route(spec) || overridden {
        return Err(UNAVAILABLE.into());
    }
    let binding =
        LaunchBinding { home: home.to_path_buf(), id: id.to_owned(), key: key.to_owned(), directory: dir.clone() };
    binding.verify()?;
    merge_task_env(spec, persisted_env);
    spec.profile_launch_binding = Some(binding);
    Ok(())
}

pub(crate) fn merge_task_env(spec: &mut ProviderSpec, task_env: &BTreeMap<String, String>) {
    // Windows environment names are case insensitive. Remove an override with any casing
    // before setting the exact profile variable the native driver reads.
    spec.env.retain(|(key, _)| {
        !task_env.keys().any(|task_key| key == task_key || (cfg!(windows) && key.eq_ignore_ascii_case(task_key)))
    });
    spec.env.extend(task_env.iter().map(|(k, v)| (k.clone(), v.clone())));
}

pub(crate) fn still_default(spec: &ProviderSpec) -> bool {
    has_native_route(spec) && !has_account_override(spec, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::builtin_spec;
    use serde_json::json;
    use std::fs;

    #[test]
    fn chat_profile_list_contains_only_named_directories_and_no_paths() {
        let home = tempfile::tempdir().unwrap();
        fs::create_dir(home.path().join(".claude")).unwrap();
        fs::create_dir(home.path().join(".claude-work")).unwrap();
        fs::create_dir_all(home.path().join("claude-profiles/personal")).unwrap();
        fs::write(home.path().join(".claude-not_directory"), "").unwrap();
        fs::create_dir_all(home.path().join(".local/bin")).unwrap();
        fs::write(home.path().join(".local/bin/claude-launcher"), "never run me").unwrap();
        let profiles: Vec<_> = named(&builtin_spec("claude").unwrap(), Some(home.path()), false)
            .into_iter()
            .map(|candidate| candidate.public)
            .collect();
        assert!(profiles.iter().all(|p| p.profile_binding_key.starts_with("v1:")));
        let mut serialized = serde_json::to_value(profiles).unwrap();
        for profile in serialized.as_array_mut().unwrap() {
            profile.as_object_mut().unwrap().remove("profileBindingKey");
        }
        assert_eq!(
            serialized,
            json!([
                {"agent": "claude", "profileId": "claude-personal", "displayName": "claude-personal"},
                {"agent": "claude", "profileId": "claude-work", "displayName": "claude-work"},
            ])
        );
    }

    #[test]
    fn a_launcher_that_only_selects_a_directory_is_a_chat_profile() {
        let root = tempfile::tempdir().unwrap();
        let home = dunce::canonicalize(root.path()).unwrap();
        let dir = home.join(".quotashift/claude-profiles/five");
        fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(home.join(".local/bin")).unwrap();
        let (file, body) = if cfg!(windows) {
            ("claude-5.cmd", format!("@echo off\r\nset \"CLAUDE_CONFIG_DIR={}\"\r\ncall claude %*\r\n", dir.display()))
        } else {
            ("claude-5", format!("#!/bin/sh\nexport CLAUDE_CONFIG_DIR={}\nexec claude \"$@\"\n", dir.display()))
        };
        fs::write(home.join(".local/bin").join(file), body).unwrap();
        let spec = builtin_spec("claude").unwrap();
        let profiles: Vec<_> = named(&spec, Some(&home), false).into_iter().map(|c| c.public).collect();
        assert_eq!(profiles.len(), 1, "{profiles:?}");
        assert_eq!((profiles[0].profile_id.as_str(), profiles[0].launcher), ("claude-5", true));
        let wire = serde_json::to_value(&profiles[0]).unwrap();
        assert_eq!(wire["launcher"], json!(true));
        assert!(!wire.to_string().contains("quotashift"));
        let (_, _, env) =
            bind(&spec, Some(&home), Some("claude-5"), Some(&profiles[0].profile_binding_key), false).unwrap();
        assert_eq!(Path::new(&env[CLAUDE_CONFIG_DIR]), dir);
    }

    #[test]
    fn chat_profile_routing_refuses_unknown_unsupported_or_changed_identity() {
        let home = tempfile::tempdir().unwrap();
        let expected = home.path().join(".claude-work");
        fs::create_dir(&expected).unwrap();
        let mut claude = builtin_spec("claude").unwrap();
        let codex = builtin_spec("codex").unwrap();
        for (spec, id, overridden) in [
            (&claude, "../../private", false),
            (&claude, "claude-missing", false),
            (&codex, "claude-work", false),
            (&claude, "claude-work", true),
        ] {
            assert!(bind(spec, Some(home.path()), Some(id), Some("invalid"), overridden).is_err());
        }
        let profile = named(&claude, Some(home.path()), false).remove(0).public;
        let proof = Some(profile.profile_binding_key.as_str());
        let (id, binding, env) = bind(&claude, Some(home.path()), Some("claude-work"), proof, false).unwrap();
        assert_eq!(binding.as_ref().and_then(|v| v.as_deref()), proof);
        assert_eq!(id, Some(Some("claude-work".into())));
        let mut reopened = claude.clone();
        apply(&mut reopened, Some(home.path()), "claude-work", proof, &env, false).unwrap();
        assert_eq!(
            reopened.env,
            [("CLAUDE_CONFIG_DIR".into(), dunce::canonicalize(&expected).unwrap().to_str().unwrap().into())]
        );
        fs::remove_dir(&expected).unwrap();
        assert!(apply(&mut reopened, Some(home.path()), "claude-work", proof, &env, false).is_err());
        // A discovered profile with the same name but a different directory isn't the old profile.
        fs::create_dir_all(home.path().join("claude-profiles/work")).unwrap();
        assert!(apply(&mut reopened, Some(home.path()), "claude-work", proof, &env, false).is_err());
        claude.command = "claude-custom".into();
        assert!(bind(&claude, Some(home.path()), Some("claude-work"), proof, false).is_err());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn named_task_persists_its_launch_routing_and_stops_when_profile_is_deleted() {
        use crate::{AgentManager, AgentPaths, AgentPrompt, AgentStatus, Connector, Isolation, NewAgentTask};
        use parking_lot::Mutex;
        use std::{sync::Arc, time::Duration};

        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path();
        let dir = root.join(".claude-work");
        fs::create_dir(&dir).unwrap();

        let launched = Arc::new(Mutex::new(Vec::<Vec<(String, String)>>::new()));
        let connector: Connector = {
            let launches = launched.clone();
            Arc::new(move |spec, _, _, _, _| {
                launches.lock().push(spec.env.clone());
                Err(std::io::Error::other("fixture start (no CLI)"))
            })
        };
        let make = || {
            AgentManager::with_connector(
                AgentPaths {
                    project_root: root.to_path_buf(),
                    store_dir: root.join("store"),
                    worktrees_dir: root.join("worktrees"),
                    models_file: root.join("models.json"),
                    custom_agents_dir: None,
                    home_dir: Some(root.to_path_buf()),
                },
                tokio::runtime::Handle::current(),
                connector.clone(),
            )
        };
        let wait_failed = |mgr: AgentManager, id: String| async move {
            tokio::time::timeout(Duration::from_secs(5), async {
                loop {
                    let handle = mgr.task(&id).unwrap();
                    let done = {
                        let state = handle.state.lock();
                        state.task.status == AgentStatus::Failed && !state.busy
                    };
                    if done {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            })
            .await
            .unwrap();
            mgr
        };
        let prompt = || AgentPrompt { text: "Fixture".into(), ..Default::default() };
        let request = || NewAgentTask {
            project_root: None,
            prompt: prompt(),
            provider: "claude".into(),
            config: Vec::new(),
            isolation: Isolation::Local,
            base: None,
        };
        let mgr = make();
        assert!(
            mgr.create_with_profile(request(), Some("claude-missing".into()), Some("unknown".into())).await.is_err()
        );
        assert!(mgr.tasks.read().is_empty(), "invalid selection must not create a task");
        let profile = mgr.chat_profiles().remove(0);
        let task = mgr
            .create_with_profile(request(), Some("claude-work".into()), Some(profile.profile_binding_key.clone()))
            .await
            .unwrap();
        assert_eq!(task.profile_id.as_ref().and_then(|id| id.as_deref()), Some("claude-work"));
        let wire = serde_json::to_value(&task).unwrap();
        assert_eq!(wire["profileId"], "claude-work");
        assert_eq!(wire["profileBindingKey"], profile.profile_binding_key);
        assert!(!wire.to_string().contains("CLAUDE_CONFIG_DIR"));

        let pinned = mgr.task(&task.id).unwrap().state.lock().env.clone();
        for explicit_null in [false, true] {
            let mut saved = wire.clone();
            if explicit_null {
                saved["profileBindingKey"] = serde_json::Value::Null;
            } else {
                saved.as_object_mut().unwrap().remove("profileBindingKey");
            }
            let old: crate::AgentTask = serde_json::from_value(saved).unwrap();
            assert_eq!(old.profile_id.as_ref().and_then(|id| id.as_deref()), Some("claude-work"));
            assert_eq!(old.profile_binding_key, explicit_null.then_some(None));
            assert!(
                apply(
                    &mut builtin_spec("claude").unwrap(),
                    Some(root),
                    "claude-work",
                    old.profile_binding_key.flatten().as_deref(),
                    &pinned,
                    false,
                )
                .is_err(),
                "an explicitly named task cannot resume without verified directory proof"
            );
        }
        wait_failed(mgr, task.id.clone()).await.shutdown();

        let restored = make();
        assert_eq!(restored.task(&task.id).unwrap().state.lock().task.profile_id, task.profile_id);
        restored.prompt(&task.id, prompt(), false).await.unwrap();
        let restored = wait_failed(restored, task.id.clone()).await;
        {
            let launches = launched.lock();
            assert_eq!(launches.len(), 2);
            assert_eq!(launches[0], launches[1]);
            assert_eq!(launches[0][0].0, CLAUDE_CONFIG_DIR);
        }

        fs::remove_dir(&dir).unwrap();
        restored.prompt(&task.id, prompt(), false).await.unwrap();
        let restored = wait_failed(restored, task.id.clone()).await;
        let last = restored.task(&task.id).unwrap().state.lock().task.clone();
        assert!(last.error.unwrap().contains("chat profile is no longer available"));
        assert_eq!(launched.lock().len(), 2, "missing profile never starts the default CLI");
        restored.shutdown();
    }

    #[test]
    fn a_rebound_alias_cannot_reuse_the_old_picker_or_history_identity() {
        let fixture = tempfile::tempdir().unwrap();
        let home = Some(fixture.path());
        let first = fixture.path().join(".claude-work");
        fs::create_dir(&first).unwrap();
        let spec = builtin_spec("claude").unwrap();
        let discovered = || named(&spec, home, false).pop().unwrap().public;
        let old = discovered();
        assert_eq!(old.profile_binding_key, discovered().profile_binding_key);
        assert!(!old.profile_binding_key.contains(first.to_str().unwrap()));
        fs::remove_dir(first).unwrap();
        fs::create_dir_all(fixture.path().join("claude-profiles/work")).unwrap();
        let new = discovered();
        assert_eq!(old.profile_id, new.profile_id);
        assert_ne!(old.profile_binding_key, new.profile_binding_key);
        let id = Some(old.profile_id.as_str());
        assert!(bind(&spec, home, id, Some(&old.profile_binding_key), false).is_err());
        assert!(bind(&spec, home, id, None, false).is_err());
        let (_, binding, _) = bind(&spec, home, id, Some(&new.profile_binding_key), false).unwrap();
        assert_eq!(binding, Some(Some(new.profile_binding_key)));
    }

    #[test]
    fn default_and_unknown_stay_distinct_on_the_wire() {
        let codex = builtin_spec("codex").unwrap();
        let agy = builtin_spec("agy").unwrap();
        assert_eq!(bind(&codex, None, None, None, false).unwrap(), (Some(None), Some(None), Default::default()));
        assert_eq!(bind(&codex, None, None, None, true).unwrap(), (None, None, Default::default()));
        assert_eq!(bind(&agy, None, None, None, false).unwrap(), (None, None, Default::default()));
        #[derive(serde::Serialize, serde::Deserialize)]
        struct Wire {
            #[serde(
                default,
                skip_serializing_if = "Option::is_none",
                deserialize_with = "crate::model::deserialize_profile_id"
            )]
            profile_id: Option<Option<String>>,
        }
        for (value, state) in [
            (json!({}), None),
            (json!({"profile_id":null}), Some(None)),
            (json!({"profile_id":"claude-work"}), Some(Some("claude-work".into()))),
        ] {
            let roundtrip: Wire = serde_json::from_value(value.clone()).unwrap();
            assert_eq!(roundtrip.profile_id, state);
            assert_eq!(serde_json::to_value(roundtrip).unwrap(), value);
        }
    }
}
