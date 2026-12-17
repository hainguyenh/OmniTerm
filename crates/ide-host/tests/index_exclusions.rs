use ide_core::{NullSink, RequestId};
use ide_host::{Host, HostConfig, ops};
use ide_workspace::settings::SettingsScope;
use std::sync::{Arc, Mutex};
use std::time::Duration;

async fn search(host: &Host, include_ignored: bool) -> Vec<String> {
    let hits = Arc::new(Mutex::new(Vec::new()));
    let out = hits.clone();
    let query = serde_json::from_value(serde_json::json!({
        "pattern": "needle", "isRegex": false, "caseSensitive": false, "wholeWord": false,
        "include": [], "exclude": [], "scope": { "kind": "project" }, "maxMatches": 100,
        "includeIgnored": include_ignored,
    }))
    .unwrap();
    ops::search::start(
        host,
        "main",
        RequestId::next(),
        query,
        Arc::new(move |event| {
            if let ops::search::SearchEvent::File { file } = event {
                out.lock().unwrap().push(file.rel_path);
            }
        }),
    )
    .await
    .unwrap();
    let mut files = hits.lock().unwrap().clone();
    files.sort();
    files
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn open_refresh_and_search_share_exclusions_without_writing_project_files() {
    let temp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(temp.path()).unwrap();
    let root = base.join("project");
    let source = [".cargo/config.toml", "build.rs", "src/bin/main.rs", "src/build/tool.ts"];
    let generated = ["nested/target/debug/object.rs", "web/node_modules/pkg/index.ts", "web/.next/bundle.js"];
    for file in source.into_iter().chain(generated).chain(["custom/secret.txt"]) {
        let path = root.join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "needle").unwrap();
    }
    // A user-specified files.exclude replaces its own defaults, not the index template.
    std::fs::create_dir(base.join("config")).unwrap();
    std::fs::write(base.join("config/settings.toml"), "[index]\nscanDelayMs = 0\n[files]\nexclude = ['custom']\n")
        .unwrap();
    let host = Host::new(HostConfig {
        config_dir: base.join("config"),
        data_dir: base.join("data"),
        local_data_dir: base.join("data"),
        languages: Arc::new(ide_language::LanguageRegistry::load(None).unwrap()),
        syntax: Arc::default(),
        sink_for: Box::new(|_| Arc::new(NullSink)),
        owner: |w| w,
        runtime: tokio::runtime::Handle::current(),
        project_environment: false,
    });
    let project = host.open_project("main", &root).unwrap();
    project.index.release();
    assert!(project.index.wait_idle(Duration::from_secs(20)));
    assert_eq!(project.index.status().files, source.len() as u32);
    assert_eq!(search(&host, false).await, source);
    assert_eq!(search(&host, true).await.len(), source.len() + generated.len() + 1);
    // Watcher events must not add descendants of excluded folders.
    project.index.update(&[root.join(generated[1])], &[]);
    assert!(project.index.wait_idle(Duration::from_secs(10)));
    assert!(project.index.files_named("index.ts").is_empty());

    // The live refresh drops only the template. The file-tree rule remains intact.
    ops::project::set_settings(&host, "main", SettingsScope::Project, "index.exclude", "[]").unwrap();
    tokio::time::timeout(Duration::from_secs(10), async {
        while project.index.files_named("index.ts").is_empty() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    assert!(project.index.wait_idle(Duration::from_secs(10)));
    assert!(project.index.files_named("secret.txt").is_empty());
    assert_eq!(search(&host, false).await.len(), source.len() + generated.len());
    assert!(!root.join(".omniterm").exists());
    assert!(!root.join(".gitignore").exists());
    host.close_project("main");
}
