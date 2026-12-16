use super::*;
use crate::AgentPaths;
use serde_json::json;
use std::sync::Arc;

fn write(home: &Path, file: &str, data: &str) {
    let path = home.join(file);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, data).unwrap();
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
        Arc::new(|_, _, _, _, _| panic!("reading MCP metadata must never launch a process")),
    )
}

fn task(home: &Path, provider: &str, profile: serde_json::Value, env: serde_json::Value) {
    let mut task = json!({
        "id":provider, "title":"saved", "provider":provider, "status":"ready", "isolation":"local",
        "cwd":home.join("project"), "createdMs":0, "updatedMs":0, "config":[], "commands":[], "queue":[]
    });
    task.as_object_mut().unwrap().extend(profile.as_object().unwrap().clone());
    let file = json!({"task":task,"entries":[],"env":env});
    write(home, &format!("tasks/{provider}.json"), &file.to_string());
}

#[tokio::test]
async fn global_inventory_is_on_demand_names_only_and_never_changes_the_session_snapshot() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let default = json!({"profileId":null,"profileBindingKey":null});
    task(root, "claude", default.clone(), json!({}));
    task(root, "codex", default, json!({}));
    task(root, "agy", json!({}), json!({}));
    let mgr = manager(root);
    assert!(mgr.global_mcp("unknown").is_err());
    assert!(mgr.global_mcp("claude").unwrap().unwrap().is_empty());
    let config = json!({
        "accessToken":"private", "projects":{"/secret":{"mcpServers":{"not-global":{}}}},
        "mcpServers":{
            "beta":{"command":"npx","args":["secret"],"env":{"API_KEY":"private"}},
            "alpha":{"type":"http","url":"https://private.invalid","headers":{"Authorization":"private"},"disabled":true},
            "":{}, "bad\nname":{}
        }
    });
    write(root, ".claude.json", &config.to_string());
    write(
        root,
        ".codex/config.toml",
        "[mcp_servers.files]\ncommand = 'private'\nenabled = false\n[mcp_servers.files.env]\nTOKEN = 'private'\n",
    );
    write(root, ".gemini/config/mcp_config.json", r#"{"mcpServers":{"docs":{"serverUrl":"private"}}}"#);
    assert_eq!(
        serde_json::to_value(mgr.global_mcp("claude").unwrap()).unwrap(),
        json!([{"name":"alpha","disabled":true},{"name":"beta","disabled":false}])
    );
    assert_eq!(
        serde_json::to_value(mgr.global_mcp("codex").unwrap()).unwrap(),
        json!([{"name":"files","disabled":true}])
    );
    assert_eq!(
        serde_json::to_value(mgr.global_mcp("agy").unwrap()).unwrap(),
        json!([{"name":"docs","disabled":false}])
    );
    assert!(mgr.task("claude").unwrap().state.lock().task.session_mcp_servers.is_none());
    assert_eq!(fs::read_to_string(root.join(".claude.json")).unwrap(), config.to_string());
    write(root, ".claude.json", "{}");
    assert!(mgr.global_mcp("claude").unwrap().unwrap().is_empty());
}

#[tokio::test]
async fn named_configuration_requires_the_same_profile_binding_and_never_falls_back() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    write(root, ".claude.json", r#"{"mcpServers":{"wrong":{}}}"#);
    write(root, ".claude-team/.claude.json", r#"{"mcpServers":{"expected":{}}}"#);
    let profile = manager(root).chat_profiles().remove(0);
    let selection = json!({"profileId":profile.profile_id, "profileBindingKey":profile.profile_binding_key});
    let env = json!({"CLAUDE_CONFIG_DIR":dunce::canonicalize(root.join(".claude-team")).unwrap()});
    task(root, "claude", selection.clone(), env.clone());
    let mgr = manager(root);
    assert_eq!(mgr.global_mcp("claude").unwrap().unwrap()[0].name, "expected");
    task(root, "claude", selection, json!({"CLAUDE_CONFIG_DIR":root}));
    assert!(manager(root).global_mcp("claude").unwrap().is_none());
    task(root, "claude", json!({}), env);
    assert!(manager(root).global_mcp("claude").unwrap().is_none());
    fs::rename(root.join(".claude-team"), root.join("unregistered")).unwrap();
    write(root, ".claude-team/.claude.json", r#"{"mcpServers":{"replacement":{}}}"#);
    assert!(mgr.global_mcp("claude").unwrap().is_none());
}

#[test]
fn malformed_oversized_or_nonregular_files_never_expose_configuration_or_paths() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    for (file, contents) in [("bad.json", r#"{"mcpServers":"private"}"#), ("bad.toml", "token = private")] {
        write(root, file, contents);
        let error = read_config(root, file).unwrap_err().to_string();
        assert!(!error.contains("private") && !error.contains(root.to_str().unwrap()));
    }
    fs::File::create(root.join("huge.json")).unwrap().set_len(MAX_CONFIG_BYTES + 1).unwrap();
    assert!(read_config(root, "huge.json").is_err());
    fs::create_dir(root.join("folder.json")).unwrap();
    assert!(read_config(root, "folder.json").is_err());
    #[cfg(unix)]
    {
        write(root, "real.json", r#"{"mcpServers":{"hidden":{}}}"#);
        std::os::unix::fs::symlink(root.join("real.json"), root.join("link.json")).unwrap();
        assert!(read_config(root, "link.json").is_err());
    }
}

#[test]
fn custom_commands_unknown_profiles_and_account_overrides_are_not_default_routes() {
    let home = Path::new("fixture");
    let mut spec = provider::builtin_spec("claude").unwrap();
    let env = BTreeMap::new();
    let default = Some(None);
    assert!(location(&spec, home, &None, &None, &env).is_none());
    spec.env.push(("CLAUDE_CONFIG_DIR".into(), "different".into()));
    assert!(location(&spec, home, &default, &default, &env).is_none());
    let mut agy = provider::builtin_spec("agy").unwrap();
    agy.command = "custom".into();
    assert!(location(&agy, home, &None, &None, &env).is_none());
}
