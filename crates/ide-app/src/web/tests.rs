use super::scope::Scope;
use super::*;
use crate::commands::plugin;
use ide_core::IpcPath;
use ide_host::plugins::PluginEvent;
use ide_host::{HostConfig, ops};
use ide_workspace::SettingsScope;
use std::path::PathBuf;
use std::time::Duration;

type Seen<T> = Arc<Mutex<Vec<T>>>;

/// The project window's events, recorded and passed on to the browsers as the desktop does.
struct Desk {
    seen: Seen<IdeEvent>,
    clients: Arc<Clients>,
    window: String,
}

impl ide_core::EventSink for Desk {
    fn emit(&self, event: IdeEvent) {
        self.clients.event(Some(&self.window), &event);
        self.seen.lock().push(event);
    }
}

struct Rig {
    tmp: tempfile::TempDir,
    root: PathBuf,
    desktop: Arc<Desktop>,
    /// The edits browsers made, as the other windows are told of them.
    patched: Seen<(String, u32, u32)>,
    /// What the desktop window was told.
    desk: Seen<IdeEvent>,
}

#[derive(Default)]
struct Browser {
    events: Seen<(String, Value)>,
    channels: Seen<(u64, Value)>,
}

impl Browser {
    fn emit(&self) -> ChannelEmit {
        let channels = self.channels.clone();
        Arc::new(move |id, data| channels.lock().push((id, data)))
    }

    fn event_types(&self) -> Vec<String> {
        self.events.lock().iter().map(|(_, payload)| payload["type"].as_str().unwrap_or_default().to_owned()).collect()
    }
}

async fn rig() -> Rig {
    rig_with(|_| {}).await
}

/// A rig whose project folder `prepare` fills further before it is opened.
async fn rig_with(prepare: impl FnOnce(&Path)) -> Rig {
    let tmp = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(tmp.path()).unwrap().join("project");
    std::fs::create_dir_all(root.join("src")).unwrap();
    std::fs::write(root.join("src/main.py"), "print('needle')\n").unwrap();
    std::fs::write(tmp.path().join("outside.txt"), "needle outside\n").unwrap();
    prepare(&root);
    let (desk, clients): (Seen<IdeEvent>, Arc<Clients>) = Default::default();
    let (seen, browsers) = (desk.clone(), clients.clone());
    let host = Arc::new(Host::new(HostConfig {
        config_dir: tmp.path().join("config"),
        data_dir: tmp.path().join("data"),
        local_data_dir: tmp.path().join("data"),
        languages: Arc::new(ide_language::LanguageRegistry::load(None).unwrap()),
        syntax: Arc::default(),
        sink_for: Box::new(move |window| {
            Arc::new(Desk { seen: seen.clone(), clients: browsers.clone(), window: window.to_owned() })
        }),
        owner: AppState::owner_window,
        runtime: tokio::runtime::Handle::current(),
        project_environment: false,
    }));
    host.trust.decide(&root, true, false).unwrap();
    let plugins = Arc::new(
        PluginHost::new(tmp.path().join("plugins"), Arc::new(|_: Option<&str>, _: PluginEvent| {}), Default::default())
            .unwrap(),
    );
    plugins.load_all();
    let opening = (host.clone(), root.clone());
    tokio::task::spawn_blocking(move || opening.0.open_project("main", &opening.1)).await.unwrap().unwrap();
    let patched: Seen<(String, u32, u32)> = Arc::default();
    let record = patched.clone();
    let desktop = Arc::new(Desktop {
        clients,
        host,
        plugins,
        version: "0.0.0".into(),
        remote: false,
        patched: Box::new(move |label, _, base, version, _| record.lock().push((label.to_owned(), base, version))),
    });
    Rig { tmp, root, desktop, patched, desk }
}

impl Rig {
    fn browser(&self, label: &str) -> Browser {
        let browser = Browser::default();
        let events = browser.events.clone();
        self.desktop.connect(label, Arc::new(move |name, payload| events.lock().push((name.to_owned(), payload))));
        browser
    }

    async fn call(&self, label: &str, cmd: &str, args: Value) -> Result<Value, Value> {
        self.call_as(label, cmd, args, Arc::new(|_, _| {})).await
    }

    async fn call_as(&self, label: &str, cmd: &str, args: Value, emit: ChannelEmit) -> Result<Value, Value> {
        self.desktop.clone().invoke(label.to_owned(), cmd.to_owned(), args, emit).await
    }

    fn path(&self, relative: &str) -> Value {
        json!(IpcPath(self.root.join(relative)))
    }

    fn documents(&self) -> Arc<ide_workspace::Documents> {
        self.desktop.host.project("main").unwrap().documents.clone()
    }

    async fn open(&self, label: &str, relative: &str) -> (DocId, u32) {
        let info = self.call(label, "doc_open", json!({ "path": self.path(relative) })).await.unwrap();
        (serde_json::from_value(info["id"].clone()).unwrap(), serde_json::from_value(info["version"].clone()).unwrap())
    }
}

fn insert(text: &str) -> Value {
    json!({ "changes": [{ "from": 0, "to": 0, "insert": text }] })
}

#[track_caller]
fn refused(result: Result<Value, Value>, kind: &str) {
    let error = result.expect_err("refused");
    assert_eq!(error["kind"], kind, "{error}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_listed_commands_run_and_only_for_a_connected_browser() {
    let rig = rig().await;
    rig.browser("web-main-1");
    for cmd in [
        "settings_set",
        "project_trust_set",
        "open_project",
        "plugin_grant",
        "plugin_install_dir",
        "agent_set_env",
        "agent_mcp_save",
        "create_claude_profile",
        "term_spawn",
        "run_start",
        "ssh_connect",
        "window_open",
        "app_quit",
        "history_content",
        "doc_save_all",
    ] {
        refused(rig.call("web-main-1", cmd, json!({})).await, "forbidden");
    }
    refused(rig.call("web-main-9", "project_current", json!({})).await, "forbidden");
    assert_eq!(rig.call("web-main-1", "project_current", json!({})).await.unwrap()["name"], "project");
    assert_eq!(rig.call("web-main-1", "app_info", json!({})).await.unwrap()["configDir"], "");

    // The trust rules of a window apply.
    rig.desktop.host.set_project_trust(&rig.root, false, false).await.unwrap();
    refused(rig.call("web-main-1", "agent_providers", json!({})).await, "unavailable");

    rig.desktop.disconnect("web-main-1");
    refused(rig.call("web-main-1", "project_current", json!({})).await, "forbidden");
}

#[test]
fn every_listed_command_is_implemented() {
    let dispatched = invoke::DISPATCHER.commands();
    for cmd in commands() {
        assert!(dispatched.contains(&cmd) || invoke::SHELL_COMMANDS.contains(&cmd), "{cmd}");
    }
}

#[cfg(windows)]
fn link_folder(target: &Path, link: &Path) {
    let status = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(link).arg(target).output();
    assert!(status.unwrap().status.success());
}

#[cfg(unix)]
fn link_folder(target: &Path, link: &Path) {
    std::os::unix::fs::symlink(target, link).unwrap();
}

#[test]
fn a_scope_judges_where_a_path_really_leads() {
    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let (root, other) = (base.join("project"), base.join("projectile"));
    std::fs::create_dir_all(root.join("src")).unwrap();
    std::fs::create_dir_all(&other).unwrap();
    std::fs::write(other.join("secret.txt"), "x").unwrap();
    link_folder(&other, &root.join("src").join("linked"));
    link_folder(&base.join("gone"), &root.join("dangling"));
    let scope = Scope::new(vec![root.clone()], Vec::new());

    for inside in ["", "src", "src/new.rs", "not/yet/there.txt"] {
        assert!(scope.read(&root.join(inside)).is_ok(), "{inside}");
    }
    for outside in [
        other.clone(),
        base.clone(),
        root.join("src/linked"),
        root.join("src/linked/secret.txt"),
        root.join("src/linked/new.txt"),
        root.join("dangling/new.txt"),
        root.join("src/../../projectile/secret.txt"),
        PathBuf::from("src/main.py"),
    ] {
        assert!(scope.read(&outside).is_err(), "{}", outside.display());
    }
    if cfg!(windows) {
        assert!(scope.read(&root.join("src/a.txt:stream")).is_err());
        assert!(scope.read(&root.join("src. /a.txt")).is_err());
        assert!(scope.read(Path::new(r"\\unreachable.invalid\share\a.txt")).is_err());
    }
    assert!(scope.change(&root).is_err(), "not the project folder itself");
    assert!(scope.change(&root.join("src")).is_ok());
    assert!(scope.project_folder(&root.join("src")).is_err());
    assert!(Scope::no_links(&root.join("src")).is_err());

    let worktree = base.join("project.worktrees/task");
    std::fs::create_dir_all(&worktree).unwrap();
    let scope = Scope::new(vec![root], vec![worktree.clone()]);
    assert!(scope.read(&worktree.join("a.rs")).is_ok());
    assert!(scope.project_folder(&worktree).is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn commands_refuse_paths_outside_the_project() {
    let rig = rig().await;
    rig.browser("web-main-1");
    let outside = json!(IpcPath(rig.tmp.path().join("outside.txt")));
    let sneaky = json!(format!("{}/../outside.txt", rig.path("").as_str().unwrap().trim_end_matches('/')));
    let inside = rig.path("src/main.py");
    let outside_search = json!({ "pattern": "needle", "isRegex": false, "caseSensitive": false, "wholeWord": false,
        "include": [], "exclude": [], "scope": { "kind": "files", "paths": [outside] }, "maxMatches": 0 });
    for (cmd, args) in [
        ("doc_open", json!({ "path": outside })),
        ("doc_open", json!({ "path": sneaky })),
        ("fs_read_text", json!({ "path": outside })),
        ("fs_read_image", json!({ "path": outside })),
        ("fs_create_file", json!({ "path": outside })),
        ("fs_create_file_bytes", json!({ "path": outside, "data": [1] })),
        ("fs_create_dir", json!({ "path": rig.path("../made") })),
        ("fs_delete", json!({ "path": outside })),
        ("fs_delete", json!({ "path": rig.path("") })),
        ("fs_rename", json!({ "from": inside, "to": rig.path("../moved.py") })),
        ("fs_rename", json!({ "from": outside, "to": rig.path("src/in.txt") })),
        ("fs_copy", json!({ "from": outside, "to": rig.path("src/in.txt") })),
        ("fs_copy", json!({ "from": inside, "to": rig.path("../copy.py") })),
        ("history_restore", json!({ "path": outside, "id": "0" })),
        ("search_start", json!({ "request": 1, "query": outside_search, "onEvent": { "$channel": 1 } })),
        ("agent_commands", json!({ "provider": "claude", "root": rig.path("src") })),
        ("agent_create", json!({ "request": { "projectRoot": outside } })),
    ] {
        refused(rig.call("web-main-1", cmd, args).await, "permissionDenied");
    }
    assert_eq!(std::fs::read_to_string(rig.tmp.path().join("outside.txt")).unwrap(), "needle outside\n");
    refused(
        rig.call("web-main-1", "agent_import_session", json!({ "provider": "claude", "configDir": rig.path("src") }))
            .await,
        "invalidInput",
    );
    // A snapshot id is only good for the file it was taken of.
    refused(rig.call("web-main-1", "history_restore", json!({ "path": inside, "id": "0" })).await, "notFound");

    assert_eq!(rig.call("web-main-1", "fs_read_text", json!({ "path": inside })).await.unwrap(), "print('needle')\n");
    rig.call("web-main-1", "fs_create_file", json!({ "path": rig.path("src/new.txt") })).await.unwrap();
    assert!(rig.root.join("src/new.txt").is_file());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_browser_edits_beside_the_desktop_and_overwrites_nothing_unseen() {
    let rig = rig().await;
    rig.browser("web-main-1");
    let file = rig.root.join("src/main.py");
    let desktop = ops::doc::open(&rig.desktop.host, "main", file.clone()).await.unwrap();

    // A document it did not open is not the browser's to edit, save or close.
    refused(rig.call("web-main-1", "doc_save", json!({ "doc": desktop.id })).await, "notFound");
    refused(rig.call("web-main-1", "doc_snapshot", json!({ "doc": desktop.id })).await, "notFound");
    rig.call("web-main-1", "doc_close", json!({ "doc": desktop.id })).await.unwrap();
    assert!(rig.documents().snapshot(desktop.id).is_ok());

    let (doc, version) = rig.open("web-main-1", "src/main.py").await;
    assert_eq!(doc, desktop.id);
    let edit = |base: u32, text: &str| json!({ "doc": doc, "baseVersion": base, "changes": insert(text) });
    let next = rig.call("web-main-1", "doc_edit", edit(version, "# web\n")).await.unwrap();
    assert_eq!(*rig.patched.lock(), [("web-main-1".to_owned(), version, next.as_u64().unwrap() as u32)]);
    refused(rig.call("web-main-1", "doc_edit", edit(version, "# stale\n")).await, "outOfSync");

    std::fs::write(&file, "written elsewhere\n").unwrap();
    refused(rig.call("web-main-1", "doc_save", json!({ "doc": doc })).await, "outOfSync");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "written elsewhere\n");
    std::fs::write(&file, "print('needle')\n").unwrap();
    rig.call("web-main-1", "doc_save", json!({ "doc": doc })).await.unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "# web\nprint('needle')\n");

    // Leaving releases only the browser's own reference.
    rig.desktop.disconnect("web-main-1");
    assert!(rig.documents().snapshot(doc).is_ok());
    ops::doc::close(&rig.desktop.host, "main", doc).unwrap();
    assert!(rig.documents().snapshot(doc).is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn what_a_browser_left_unsaved_stays_until_it_is_saved() {
    let rig = rig().await;
    rig.browser("web-main-1");
    let (doc, version) = rig.open("web-main-1", "src/main.py").await;
    rig.open("web-main-1", "src/main.py").await;
    let edit = json!({ "doc": doc, "baseVersion": version, "changes": insert("# unsaved\n") });
    rig.call("web-main-1", "doc_edit", edit).await.unwrap();
    rig.desktop.disconnect("web-main-1");
    assert!(rig.documents().snapshot(doc).unwrap().text.starts_with("# unsaved\n"));

    // The desktop opens the file, finds the changes, saves and closes: nothing keeps it open.
    let desktop = ops::doc::open(&rig.desktop.host, "main", rig.root.join("src/main.py")).await.unwrap();
    assert_eq!((desktop.id, desktop.dirty), (doc, true));
    ops::doc::save(&rig.desktop.host, "main", doc).await.unwrap();
    ops::doc::close(&rig.desktop.host, "main", doc).unwrap();
    rig.browser("web-main-2");
    assert!(rig.documents().snapshot(doc).is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn settings_and_agents_are_told_without_secrets() {
    let rig = rig().await;
    rig.browser("web-main-1");
    let project = rig.desktop.host.project("main").unwrap();
    let set = |key: &str, value: Value| {
        project.settings.set(SettingsScope::Global, key, value).unwrap();
    };
    set("terminal.env", json!({ "DUMMY_TOKEN": "dummy-secret" }));
    set("proxy.noProxy", json!("dummy-secret.invalid"));
    set("editor.fontSize", json!(17));
    project.agents.set_builtin_env("claude", [("DUMMY_TOKEN".into(), "dummy-secret".into())].into()).unwrap();

    let settings = rig.call("web-main-1", "settings_get", json!({})).await.unwrap();
    let current = rig.call("web-main-1", "project_current", json!({})).await.unwrap();
    let providers = rig.call("web-main-1", "agent_providers", json!({})).await.unwrap();
    assert_eq!(settings["editor"]["fontSize"], 17.0);
    assert_eq!(current["settings"]["editor"]["fontSize"], 17.0);
    assert!(providers.as_array().unwrap().iter().any(|p| p["id"] == "claude"));
    for told in [&settings, &current, &providers] {
        assert!(!told.to_string().contains("dummy-secret"), "{told}");
    }

    let mut servers = json!([{ "name": "fake", "command": "fake-mcp", "args": ["dummy-secret"],
        "env": [{ "name": "K", "value": "dummy-secret" }], "headers": [{ "name": "H", "value": "dummy-secret" }],
        "url": "https://dummy-secret.invalid" }]);
    mask::mcp_servers(&mut servers);
    assert!(!servers.to_string().contains("dummy-secret"), "{servers}");
    assert_eq!(servers[0]["name"], "fake");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn events_reach_browsers_except_desktop_prompts() {
    let rig = rig().await;
    let browser = rig.browser("web-main-1");
    let clients = &rig.desktop.clients;
    assert_eq!(clients.labels_of("main"), ["web-main-1"]);
    assert!(clients.labels_of("project-1").is_empty());

    let changed = IdeEvent::SettingsChanged { key: "editor".into() };
    clients.event(Some("main"), &changed);
    clients.event(None, &changed);
    clients.event(Some("web-main-1"), &changed);
    clients.event(Some("project-1"), &changed);
    clients.event(Some("settings-main"), &changed);
    clients.event(Some("main"), &IdeEvent::AskpassDone { id: 1 });
    clients.event(Some("main"), &IdeEvent::McpRequestClosed { id: 1 });
    assert_eq!(browser.event_types(), ["settingsChanged"; 3]);
    assert!(browser.events.lock().iter().all(|(name, _)| name == crate::events::IDE_EVENT));

    // Another project: the browser is told, and no longer holds the old one's documents.
    let (doc, _) = rig.open("web-main-1", "src/main.py").await;
    browser.events.lock().clear();
    clients.project_changed("main", None);
    // A language server installed on this computer may report in between.
    let told: Vec<_> =
        browser.events.lock().iter().filter(|(name, _)| name != crate::events::IDE_EVENT).cloned().collect();
    assert_eq!(told, [(PROJECT_CHANGED.to_owned(), json!({ "root": null }))]);
    refused(rig.call("web-main-1", "doc_snapshot", json!({ "doc": doc })).await, "notFound");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn chat_and_plugin_subscriptions_end_with_the_browser() {
    let rig = rig().await;
    let browser = rig.browser("web-main-41");
    let agents = rig.desktop.host.project("main").unwrap().agents.clone();
    let subscribe = |id: u64| json!({ "onEvent": { "$channel": id } });
    let tasks = rig.call_as("web-main-41", "agent_subscribe", subscribe(5), browser.emit()).await.unwrap();
    assert_eq!(tasks, json!([]));
    rig.call_as("web-main-41", "plugin_subscribe", subscribe(6), browser.emit()).await.unwrap();
    let heard = |id: u64| browser.channels.lock().iter().filter(|(channel, _)| *channel == id).count();

    agents.reload_providers();
    plugin::deliver_to("web-main-41", PluginEvent::CommandsChanged);
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!((heard(5), heard(6)), (1, 1));

    let list = rig.call("web-main-41", "plugin_list", json!({})).await.unwrap();
    assert!(list.is_object(), "{list}");

    rig.desktop.disconnect("web-main-41");
    agents.reload_providers();
    plugin::deliver_to("web-main-41", PluginEvent::CommandsChanged);
    assert_eq!((heard(5), heard(6)), (1, 1));
}

impl Rig {
    /// A browser and the desktop with the same file open, the browser's edit refused a save
    /// because another program wrote the file.
    async fn refused_save(&self) -> (Browser, DocId) {
        let browser = self.browser("web-main-1");
        let file = self.root.join("src/main.py");
        ops::doc::open(&self.desktop.host, "main", file.clone()).await.unwrap();
        let (doc, version) = self.open("web-main-1", "src/main.py").await;
        let edit = json!({ "doc": doc, "baseVersion": version, "changes": insert("# mine\n") });
        self.call("web-main-1", "doc_edit", edit).await.unwrap();
        std::fs::write(&file, "theirs\n").unwrap();
        let error = self.call("web-main-1", "doc_save", json!({ "doc": doc })).await.unwrap_err();
        assert_eq!(error["kind"], "outOfSync");
        assert_eq!(error["message"], "main.py changed on disk since it was opened here.");
        (browser, doc)
    }

    /// The snapshots Local History holds of a file.
    fn history(&self, relative: &str) -> Vec<String> {
        let history = self.desktop.host.project("main").unwrap().history.clone();
        let entries = history.list(&self.root.join(relative)).unwrap();
        entries.iter().map(|entry| history.content(&entry.id).unwrap()).collect()
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refused_save_can_be_forced_keeping_the_version_it_replaces() {
    let rig = rig().await;
    let (_, doc) = rig.refused_save().await;
    let file = rig.root.join("src/main.py");

    rig.call("web-main-1", "doc_overwrite", json!({ "doc": doc })).await.unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "# mine\nprint('needle')\n");
    assert!(rig.history("src/main.py").contains(&"theirs\n".to_owned()));
    assert!(!rig.documents().snapshot(doc).unwrap().dirty);

    // A file deleted meanwhile is written again, its folder too, even with nothing unsaved.
    std::fs::remove_dir_all(rig.root.join("src")).unwrap();
    rig.call("web-main-1", "doc_overwrite", json!({ "doc": doc })).await.unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "# mine\nprint('needle')\n");

    // What cannot be kept is not overwritten.
    std::fs::write(&file, [0u8, 1, 2, 0]).unwrap();
    refused(rig.call("web-main-1", "doc_overwrite", json!({ "doc": doc })).await, "invalidInput");
    assert_eq!(std::fs::read(&file).unwrap(), [0u8, 1, 2, 0]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refused_save_can_be_dropped_for_the_disk_version_in_every_view() {
    let rig = rig().await;
    let (browser, doc) = rig.refused_save().await;
    let file = rig.root.join("src/main.py");
    browser.events.lock().clear();
    rig.desk.lock().clear();

    let info = rig.call("web-main-1", "doc_reload", json!({ "doc": doc })).await.unwrap();
    assert_eq!((info["text"].as_str(), info["dirty"].as_bool()), (Some("theirs\n"), Some(false)));
    assert_eq!(ops::doc::snapshot(&rig.desktop.host, "main", doc).await.unwrap().text, "theirs\n");
    // Language servers, the index and the file watcher report in the background at any time.
    let mut told = browser.event_types();
    told.retain(|kind| kind.starts_with("doc"));
    assert_eq!(told, ["docPatched", "docDirty"]);
    let mut desk = rig.desk.lock().clone();
    desk.retain(|event| {
        matches!(event, IdeEvent::DocPatched { .. } | IdeEvent::DocDirty { .. } | IdeEvent::DocLanguage { .. })
    });
    assert!(matches!(desk[..], [IdeEvent::DocPatched { .. }, IdeEvent::DocDirty { dirty: false, .. }]), "{desk:?}");
    assert!(rig.history("src/main.py").contains(&"# mine\nprint('needle')\n".to_owned()));

    // The buffer now rests on the disk version: the next save goes through.
    let edit = json!({ "doc": doc, "baseVersion": info["version"], "changes": insert("# again\n") });
    rig.call("web-main-1", "doc_edit", edit).await.unwrap();
    rig.call("web-main-1", "doc_save", json!({ "doc": doc })).await.unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "# again\ntheirs\n");

    // With the file gone there is nothing to reload: the buffer stays.
    std::fs::remove_file(&file).unwrap();
    refused(rig.call("web-main-1", "doc_reload", json!({ "doc": doc })).await, "notFound");
    assert_eq!(rig.documents().snapshot(doc).unwrap().text, "# again\ntheirs\n");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_the_browser_holding_a_document_may_settle_it() {
    let rig = rig().await;
    let (_, doc) = rig.refused_save().await;
    rig.browser("web-main-2");
    for cmd in ["doc_overwrite", "doc_reload"] {
        refused(rig.call("web-main-2", cmd, json!({ "doc": doc })).await, "notFound");
    }
    assert_eq!(std::fs::read_to_string(rig.root.join("src/main.py")).unwrap(), "theirs\n");
    assert!(rig.documents().snapshot(doc).unwrap().dirty);

    // Nor through a folder that has meanwhile become a link out of the project.
    let elsewhere = rig.tmp.path().join("elsewhere");
    std::fs::create_dir(&elsewhere).unwrap();
    std::fs::write(elsewhere.join("main.py"), "outside\n").unwrap();
    std::fs::remove_dir_all(rig.root.join("src")).unwrap();
    link_folder(&elsewhere, &rig.root.join("src"));
    for cmd in ["doc_overwrite", "doc_reload"] {
        refused(rig.call("web-main-1", cmd, json!({ "doc": doc })).await, "permissionDenied");
    }
    assert_eq!(std::fs::read_to_string(elsewhere.join("main.py")).unwrap(), "outside\n");
}

fn git(dir: &Path, args: &[&str]) {
    let output = std::process::Command::new("git")
        .args(["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "commit.gpgsign=false"])
        .args(args)
        .current_dir(dir)
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_new_chat_can_offer_the_branches_of_the_project() {
    let rig = rig_with(|root| {
        git(root, &["init", "-q", "-b", "trunk"]);
        git(root, &["add", "."]);
        git(root, &["commit", "-qm", "initial"]);
        git(root, &["branch", "topic"]);
    })
    .await;
    rig.browser("web-main-1");
    for repo in [Value::Null, json!(IpcPath(rig.root.clone()))] {
        let info = rig.call("web-main-1", "vcs_branch_info", json!({ "repo": repo })).await.unwrap();
        assert_eq!(info["head"], "trunk");
        let branches = rig.call("web-main-1", "vcs_branches", json!({ "repo": repo })).await.unwrap();
        assert!(branches.as_array().unwrap().iter().any(|branch| branch["name"] == "topic"), "{branches}");
    }
    let elsewhere = json!({ "repo": IpcPath(rig.tmp.path().to_path_buf()) });
    for cmd in ["vcs_branch_info", "vcs_branches"] {
        refused(rig.call("web-main-1", cmd, elsewhere.clone()).await, "permissionDenied");
    }
    refused(rig.call("web-main-1", "vcs_checkout", json!({ "name": "topic" })).await, "forbidden");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_browser_reads_changes_and_makes_a_plain_commit() {
    let rig = rig_with(|root| {
        git(root, &["init", "-q", "-b", "trunk"]);
        git(root, &["config", "user.name", "t"]);
        git(root, &["config", "user.email", "t@t.invalid"]);
        git(root, &["config", "commit.gpgsign", "false"]);
        git(root, &["add", "."]);
        git(root, &["commit", "-qm", "initial"]);
        std::fs::write(root.join("src/main.py"), "print('changed')\n").unwrap();
        std::fs::write(root.join("left.txt"), "not committed\n").unwrap();
    })
    .await;
    rig.browser("web-main-1");
    let call = |cmd, args| rig.call("web-main-1", cmd, args);
    let status = call("vcs_status", json!({})).await.unwrap();
    assert_eq!(status.as_array().unwrap().len(), 2, "{status}");
    let old = call("vcs_file_at", json!({ "path": rig.path("src/main.py"), "rev": "HEAD" })).await.unwrap();
    assert_eq!(old, "print('needle')\n");
    let outside = IpcPath(rig.tmp.path().join("outside.txt"));
    refused(call("vcs_file_at", json!({ "path": outside, "rev": "HEAD" })).await, "permissionDenied");

    let plain = json!({ "amend": false, "signOff": false, "author": null, "runHooks": true,
                        "stage": [rig.path("src/main.py")] });
    let commit = |options: Value| call("vcs_commit", json!({ "repo": null, "message": "second", "options": options }));
    for (name, value) in
        [("amend", json!(true)), ("runHooks", json!(false)), ("author", json!("Someone Else <else@t.invalid>"))]
    {
        let mut options = plain.clone();
        options[name] = value;
        refused(commit(options).await, "invalidInput");
    }
    let mut options = plain.clone();
    options["stage"] = json!([outside]);
    refused(commit(options).await, "permissionDenied");
    commit(plain).await.unwrap();

    let query = |branch: &str| {
        json!({ "repo": null, "query": { "branch": branch, "path": null, "author": null, "text": null,
                                         "skip": 0, "limit": 10 } })
    };
    let log = call("vcs_log", query("HEAD")).await.unwrap();
    assert_eq!(log[0]["summary"], "second", "{log}");
    assert_eq!(log.as_array().unwrap().len(), 2);
    let files = call("vcs_commit_files", json!({ "repo": null, "commit": log[0]["id"] })).await.unwrap();
    assert_eq!(files[0]["path"], "src/main.py");
    refused(call("vcs_log", query("--output=stolen")).await, "invalidInput");
    for cmd in ["vcs_push", "vcs_discard", "vcs_checkout"] {
        refused(call(cmd, json!({})).await, "forbidden");
    }
}
