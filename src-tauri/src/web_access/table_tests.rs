//! What is, and is not, a browser's to run.

use std::collections::HashSet;

use super::*;

/// Commands that change what the computer trusts or runs, or that end or remove something.
const BLOCKED: &[&str] = &[
    "agent_quota_agy_bridge_install",
    "agent_quota_claude_bridge_install",
    "agent_quota_fetch_usage",
    "agent_quota_probe_dir",
    "agent_quota_suspend",
    "agent_quota_terminate",
    "agent_registry_install",
    "agent_session_files_delete",
    "app_cancel_update",
    "app_check_update",
    "app_cli_install",
    "app_install_update",
    "app_restart",
    "app_update_window_ready",
    "check_for_native_update",
    "clear_log",
    "connect_rdp",
    "db_set_password",
    "db_set_ssh_secret",
    "db_trust_ssh_host",
    "delete_temp_note",
    "delete_theme",
    "delete_workspace_connection",
    "delete_workspace_file",
    "disconnect_session",
    "docker_set_registry_password",
    "download_and_install_update",
    "export_settings",
    "import_settings",
    "load_connections",
    "open_in_system",
    "open_quick_shell",
    "plugin_grant",
    "plugin_install_dir",
    "plugin_preview_install",
    "plugin_secrets",
    "plugin_set_secret",
    "plugin_uninstall",
    "prepare_ssh_session",
    "project_trust_add_location",
    "project_trust_remove_location",
    "project_trust_set",
    "remote_connect",
    "remote_invoke",
    "remove_workspace",
    "rust_cleanup_run",
    "save_connections",
    "save_settings",
    "settings_set",
    "ssh_askpass_answer",
    "ssh_set_secret",
    "ssh_trust_host",
    "start_local_session",
    "temp_cleanup_run",
    "term_spawn",
    "term_write",
    "test_data_cleanup_run",
    "tools_install",
    "web_access_open_sessions",
    "web_access_pair_cancel",
    "web_access_pair_confirm",
    "web_access_pair_start",
    "web_access_pair_status",
    "web_access_save",
    "web_access_sign_out_all",
    "web_access_status",
    "worktree_cleanup_remove",
    "write_script",
];

fn browser_list() -> Vec<&'static str> {
    let mut list = ide_app::web::commands();
    list.extend_from_slice(COMMANDS);
    list.extend_from_slice(crate::web_access::outside_agents::COMMANDS);
    list
}

#[test]
fn every_command_is_on_exactly_one_list() {
    let list = browser_list();
    let unique: HashSet<&str> = list.iter().copied().collect();
    assert_eq!(unique.len(), list.len(), "a command is listed twice");
}

#[test]
fn nothing_that_installs_trusts_deletes_or_disconnects_is_listed() {
    let list = browser_list();
    for blocked in BLOCKED {
        assert!(!list.contains(blocked), "{blocked} must not be on a list");
    }
}

#[test]
fn every_listed_command_of_omniterm_exists() {
    let registered = crate::invoke_handlers::local_command_names();
    let outside = crate::web_access::outside_agents::COMMANDS;
    let commands = COMMANDS.iter().chain(outside);
    for cmd in commands.filter(|cmd| !cmd.starts_with("web_")) {
        assert!(registered.contains(cmd), "{cmd} is not an OmniTerm command");
    }
}

#[test]
fn a_profile_folder_is_never_shown() {
    let shown = without_profile_dirs(json!([
        { "profileName": "work", "profileDir": "/somewhere/profile" },
        { "profileName": "claude" },
    ]));
    assert_eq!(
        shown,
        json!([{ "profileName": "work", "profileDir": null }, { "profileName": "claude" }])
    );
}
