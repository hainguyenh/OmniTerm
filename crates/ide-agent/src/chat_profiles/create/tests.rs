use super::*;
use crate::{chat_profiles::bind, provider::builtin_spec};
use serde_json::json;
fn create(
    spec: &ProviderSpec,
    home: &Path,
    name: &str,
    id: Option<&str>,
    key: Option<&str>,
) -> IdeResult<AgentChatProfile> {
    super::create(spec, home, name, id, key, false)
}

#[test]
fn empty_profile_is_a_fresh_verified_binding_without_launchers() {
    let root = tempfile::tempdir().unwrap();
    let home = root.path();
    let spec = builtin_spec("claude").unwrap();
    let profile = create(&spec, home, "Work_2", None, None).unwrap();
    assert_eq!(profile.profile_id, "claude-Work_2");
    let dir = home.join(".claude-Work_2");
    assert_eq!(fs::read_to_string(dir.join("settings.json")).unwrap(), "{}\n");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    assert_eq!(fs::read_dir(home).unwrap().count(), 1);
    let (_, _, env) =
        bind(&spec, Some(home), Some(&profile.profile_id), Some(&profile.profile_binding_key), false).unwrap();
    assert_eq!(env.len(), 1);
    assert_eq!(Path::new(&env["CLAUDE_CONFIG_DIR"]), dunce::canonicalize(&dir).unwrap());
    assert!(!serde_json::to_string(&profile).unwrap().contains("settings.json"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for p in [&dir, &dir.join("settings.json")] {
            assert_eq!(fs::metadata(p).unwrap().permissions().mode() & 0o077, 0);
        }
    }
}

#[test]
fn rejects_untrusted_names_routes_and_duplicate_spellings_without_overwriting() {
    let root = tempfile::tempdir().unwrap();
    let home = root.path();
    let spec = builtin_spec("claude").unwrap();
    for name in ["", " ", ".", "..", "../tmp", "a\\b", "a/b", "a:b", "x;", "_bad", "odd.name", "x-y", &"x".repeat(41)] {
        assert!(create(&spec, home, name, None, None).is_err(), "{name}");
    }
    assert!(create(&builtin_spec("codex").unwrap(), home, "work", None, None).is_err());
    assert!(super::create(&spec, home, "work", None, None, true).is_err());
    assert_eq!(fs::read_dir(home).unwrap().count(), 0);
    for path in [".claude-Work", "claude-profiles/Personal", "claude-profiles/claude-Extra"] {
        fs::create_dir_all(home.join(path)).unwrap();
    }
    let keep = home.join(".claude-Work/settings.json");
    fs::write(&keep, "keep").unwrap();
    for name in ["Work", "work", "personal", "extra"] {
        assert!(create(&spec, home, name, None, None).is_err());
    }
    assert_eq!(fs::read_to_string(keep).unwrap(), "keep");
    assert_eq!(fs::read_dir(home).unwrap().count(), 2);
}

#[test]
fn a_launcher_name_cannot_be_reused_for_a_new_folder() {
    let root = tempfile::tempdir().unwrap();
    let home = dunce::canonicalize(root.path()).unwrap();
    let dir = home.join("profiles").join("five");
    fs::create_dir_all(&dir).unwrap();
    fs::create_dir_all(home.join(".local/bin")).unwrap();
    let (file, body) = if cfg!(windows) {
        ("claude-5.cmd", format!("set \"CLAUDE_CONFIG_DIR={}\"\r\ncall claude %*\r\n", dir.display()))
    } else {
        ("claude-5", format!("export CLAUDE_CONFIG_DIR={}\nexec claude \"$@\"\n", dir.display()))
    };
    fs::write(home.join(".local/bin").join(file), body).unwrap();
    // The launcher selects its own folder, so a new `~/.claude-5` would never be chosen by name.
    let refused = create(&builtin_spec("claude").unwrap(), &home, "5", None, None);
    assert!(refused.is_err());
    assert!(!home.join(".claude-5").exists());
}

#[test]
fn preference_import_is_bound_bounded_and_typed() {
    let root = tempfile::tempdir().unwrap();
    let home = root.path();
    let spec = builtin_spec("claude").unwrap();
    let src = home.join("claude-profiles/team");
    fs::create_dir_all(&src).unwrap();
    let profile = named(&spec, Some(home), false).remove(0).public;
    let id = Some(profile.profile_id.as_str());
    let proof = Some(profile.profile_binding_key.as_str());
    let settings = src.join("settings.json");
    for invalid in ["[]", "{bad", &"x".repeat(MAX_BYTES as usize + 1)] {
        fs::write(&settings, invalid).unwrap();
        assert!(create(&spec, home, "new", id, proof).is_err());
    }
    fs::write(src.join(".credentials.json"), "untouched").unwrap();
    fs::write(
        &settings,
        json!({
            "theme": "dark", "model": "opus", "showTurnDuration": false, "env": {"A": "private"},
            "hooks": ["never"], "permissions": {"allow": ["never"]}, "alwaysThinkingEnabled": "not a boolean",
            "spinnerVerbs": {"unknown": "ignored"}, "outputStyle": "not copied", "respectGitignore": true,
        })
        .to_string(),
    )
    .unwrap();
    for (i, k) in [(id, None), (None, proof), (id, Some("wrong")), (Some("../outside"), proof)] {
        assert!(create(&spec, home, "new", i, k).is_err());
    }
    assert!(!home.join(".claude-new").exists());
    create(&spec, home, "new", id, proof).unwrap();
    let dst = home.join(".claude-new");
    let copied: Value = serde_json::from_slice(&fs::read(dst.join("settings.json")).unwrap()).unwrap();
    assert_eq!(copied, json!({"theme":"dark", "model":"opus", "showTurnDuration":false, "respectGitignore":true}));
    assert_eq!(fs::read_dir(dst).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn redirects_and_existing_symlinks_cannot_create_or_supply_settings() {
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    let other = tempfile::tempdir().unwrap();
    let home = root.path();
    let spec = builtin_spec("claude").unwrap();
    let src = home.join(".claude-src");
    fs::create_dir(&src).unwrap();
    fs::write(other.path().join("settings.json"), "{}").unwrap();
    symlink(other.path().join("settings.json"), src.join("settings.json")).unwrap();
    symlink(other.path(), home.join(".claude-link")).unwrap();
    for c in named(&spec, Some(home), false) {
        assert!(create(&spec, home, "new", Some(&c.public.profile_id), Some(&c.public.profile_binding_key)).is_err());
    }
    assert!(create(&spec, home, "link", None, None).is_err());
    symlink(other.path(), home.join("claude-profiles")).unwrap();
    assert!(create(&spec, home, "new", None, None).is_err());
    assert!(!home.join(".claude-new").exists());
    assert_eq!(fs::read_dir(other.path()).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn open_profile_directory_cannot_be_redirected_after_validation() {
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join(".claude-new");
    let original = root.path().join("moved");
    let other = tempfile::tempdir().unwrap();
    fs::create_dir(&dir).unwrap();
    let handle = Directory::open(root.path(), &dir).unwrap();
    fs::rename(&dir, &original).unwrap();
    symlink(other.path(), &dir).unwrap();
    assert!(!handle.matches(&dir));
    assert!(Directory::open(root.path(), &dir).is_err());
    handle.settings(true).unwrap();
    assert!(original.join("settings.json").is_file());
    assert!(!other.path().join("settings.json").exists());
}

#[tokio::test]
async fn agent_manager_returns_a_listed_configuration_without_starting_a_session() {
    use crate::AgentPaths;
    let root = tempfile::tempdir().unwrap();
    let home = root.path();
    let manager = AgentManager::with_connector(
        AgentPaths {
            project_root: home.join("project"),
            store_dir: home.join("tasks"),
            worktrees_dir: home.join("worktrees"),
            models_file: home.join("models.json"),
            custom_agents_dir: None,
            home_dir: Some(home.to_owned()),
        },
        tokio::runtime::Handle::current(),
        std::sync::Arc::new(|_, _, _, _, _| panic!("creation must never launch Claude")),
    );
    let result = manager.create_claude_profile("dev", None, None);
    if has_account_override(&builtin_spec("claude").unwrap(), true) {
        assert!(result.is_err());
        assert!(!home.join(".claude-dev").exists());
    } else {
        let created = result.unwrap();
        let listed = manager.chat_profiles().remove(0);
        assert_eq!(created.profile_id, "claude-dev");
        assert_eq!(created.profile_id, listed.profile_id);
        assert_eq!(created.profile_binding_key, listed.profile_binding_key);
    }
}
