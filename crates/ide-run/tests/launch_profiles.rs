//! The Run tool window's VS Code launch profiles: each project folder's runnable
//! `.vscode/launch.json` entries, grouped per folder.

use ide_run::import::launch_profiles;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

fn folder(parent: &Path, name: &str, launch: Option<&str>) -> PathBuf {
    let dir = parent.join(name);
    fs::create_dir_all(dir.join(".vscode")).unwrap();
    if let Some(launch) = launch {
        fs::write(dir.join(".vscode/launch.json"), launch).unwrap();
    }
    dir
}

const NODE: &str = r#"{
  // JSONC, as VS Code writes it
  "version": "0.2.0",
  "configurations": [
    { "type": "node", "request": "launch", "name": "Server", "program": "${workspaceFolder}/server.js", "cwd": "${workspaceFolder}/api" },
    { "type": "node", "request": "launch", "name": "Current file", "program": "${file}" },
  ],
  "compounds": [{ "name": "All", "configurations": ["Server"] }]
}"#;

#[test]
fn lists_runnable_profiles_per_folder_and_skips_folders_without_any() {
    let tmp = tempfile::tempdir().unwrap();
    let api = folder(tmp.path(), "api", Some(NODE));
    let web = folder(tmp.path(), "web", Some(NODE));
    let empty = folder(tmp.path(), "docs", None);
    let unrunnable = folder(
        tmp.path(),
        "native",
        Some(r#"{ "configurations": [{ "type": "cppdbg", "request": "launch", "name": "Debug" }] }"#),
    );

    let groups = launch_profiles(&[api.clone(), empty, unrunnable, web.clone(), api.clone()], &BTreeMap::new());

    let names: Vec<&str> = groups.iter().map(|g| g.name.as_str()).collect();
    assert_eq!(names, ["api", "web"], "folders without runnable profiles are left out, duplicates once");
    let api_group = &groups[0];
    let configs: Vec<&str> = api_group.configs.iter().map(|c| c.name.as_str()).collect();
    // `${file}` is only known when VS Code starts it: not runnable here.
    assert_eq!(configs, ["Server", "All"]);

    // Ids are unique across folders, and a compound still names its member.
    let api_ids: Vec<&str> = api_group.configs.iter().map(|c| c.id.as_str()).collect();
    let web_ids: Vec<&str> = groups[1].configs.iter().map(|c| c.id.as_str()).collect();
    assert!(api_ids.iter().all(|id| !web_ids.contains(id)), "{api_ids:?} vs {web_ids:?}");
    assert_eq!(api_group.configs[1].extras.compound, [api_group.configs[0].id.clone()]);

    // Each runs in its own folder, whatever project the window has open.
    assert_eq!(api_group.configs[0].cwd.as_deref(), Some(api.join("api").as_path()));
    assert_eq!(groups[1].configs[0].cwd.as_deref(), Some(web.join("api").as_path()));
}

#[test]
fn env_files_resolve_in_the_profiles_folder_not_the_windows_project() {
    let tmp = tempfile::tempdir().unwrap();
    let app = folder(
        tmp.path(),
        "app",
        Some(
            r#"{ "configurations": [{ "type": "node", "request": "launch", "name": "Dev",
                 "program": "${workspaceFolder}/main.js", "envFile": "${workspaceFolder}/.env" }] }"#,
        ),
    );

    let groups = launch_profiles(std::slice::from_ref(&app), &BTreeMap::new());

    let files: Vec<PathBuf> = groups[0].configs[0].extras.env_files.iter().map(PathBuf::from).collect();
    // A relative `.env` would be read from the window's project: in a multi-folder
    // workspace that is OmniTerm's container folder, where no `.env` exists.
    assert_eq!(files, [app.join(".env")]);
}

#[test]
fn ignores_relative_and_missing_folders() {
    let tmp = tempfile::tempdir().unwrap();
    let groups = launch_profiles(&[PathBuf::from("relative"), tmp.path().join("missing")], &BTreeMap::new());
    assert!(groups.is_empty());
}
