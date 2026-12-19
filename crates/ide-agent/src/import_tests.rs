//! Importing an external Claude Code session under a given account (`CLAUDE_CONFIG_DIR`).

use super::*;
use crate::tests::FakeAgent;
use ide_core::settings::SessionFolder;
use tokio::io::duplex;

const SESSION: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";

/// Records what each `session/load` asked for, then answers as [`FakeAgent`].
struct LoadRecorder {
    agent: Arc<FakeAgent>,
    loads: Mutex<Vec<String>>,
}

impl Handler for LoadRecorder {
    fn on_notification(&self, method: &str, params: Value) {
        self.agent.on_notification(method, params);
    }

    fn on_request(&self, method: &str, params: Value) -> Result<Value, (i64, String)> {
        if method == "session/load" {
            let id = params.get("sessionId").and_then(Value::as_str).unwrap_or_default().to_owned();
            self.loads.lock().push(id);
        }
        self.agent.on_request(method, params)
    }
}

/// The environment of each agent launch, in order.
type Launches = Arc<Mutex<Vec<Vec<(String, String)>>>>;

/// A manager whose agent launches are recorded: the environment each one started with.
fn manager(dir: &Path, recorder: Arc<LoadRecorder>, launches: Launches) -> AgentManager {
    let agents = dir.join("agents");
    provider::set_builtin_command(&agents, "claude", Some(&dir.join("missing-claude").to_string_lossy())).unwrap();
    let connector: Connector = Arc::new(move |spec, _cwd, client, _stderr, _processes| {
        launches.lock().push(spec.env.clone());
        let (a, b) = duplex(1 << 20);
        let (ar, aw) = tokio::io::split(a);
        let (br, bw) = tokio::io::split(b);
        let server = Peer::connect_framed(br, bw, recorder.clone(), Framing::Lines);
        recorder.agent.servers.lock().push(server);
        Ok(Peer::connect_framed(ar, aw, client, Framing::Lines))
    });
    let mgr = AgentManager::with_connector(
        AgentPaths {
            project_root: dir.to_path_buf(),
            store_dir: dir.join("store"),
            worktrees_dir: dir.join("worktrees"),
            models_file: dir.join("models.json"),
            custom_agents_dir: Some(agents),
            home_dir: Some(dir.to_path_buf()),
        },
        tokio::runtime::Handle::current(),
        connector,
    );
    // The account folder of [`config_dir_with_session`] is a folder the user added.
    let profile = dir.join("profile").to_string_lossy().into_owned();
    mgr.set_session_folders_hook(Box::new(move || {
        vec![SessionFolder { kind: SessionStoreKind::Claude, path: profile.clone() }]
    }));
    mgr
}

/// A Claude config dir holding one transcript for [`SESSION`].
fn config_dir_with_session(root: &Path) -> PathBuf {
    let dir = root.join("profile");
    let projects = dir.join("projects").join("-work-app");
    std::fs::create_dir_all(&projects).unwrap();
    let line = json!({"type": "user", "uuid": "u1", "parentUuid": null,
        "message": {"role": "user", "content": "fix the login bug"}, "cwd": root.to_string_lossy()});
    std::fs::write(projects.join(format!("{SESSION}.jsonl")), format!("{line}\n")).unwrap();
    dir
}

fn recorder() -> Arc<LoadRecorder> {
    Arc::new(LoadRecorder { agent: Arc::new(FakeAgent::default()), loads: Mutex::new(Vec::new()) })
}

async fn wait_ready(mgr: &AgentManager, id: &str) {
    for _ in 0..500 {
        let task = mgr.task(id).unwrap();
        let (status, busy) = {
            let s = task.state.lock();
            (s.task.status, s.busy)
        };
        if !busy && status != AgentStatus::Starting && status != AgentStatus::Running {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("task never settled");
}

fn has_config_dir(env: &[(String, String)], dir: &Path) -> bool {
    env.iter().any(|(k, v)| k == "CLAUDE_CONFIG_DIR" && Path::new(v) == dir)
}

#[tokio::test(flavor = "multi_thread")]
async fn import_with_config_dir_launches_claude_with_that_dir() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = config_dir_with_session(tmp.path());
    let launches = Arc::new(Mutex::new(Vec::new()));
    let rec = recorder();
    let mgr = manager(tmp.path(), rec.clone(), launches.clone());
    let task = mgr.import_session("claude", SESSION, Some(&dir)).unwrap();
    mgr.prompt(&task.id, AgentPrompt { text: "again".into(), ..Default::default() }, false).await.unwrap();
    wait_ready(&mgr, &task.id).await;
    assert!(launches.lock().iter().all(|env| has_config_dir(env, &dir)), "{:?}", launches.lock());
    assert!(!launches.lock().is_empty());
    // The first turn resumes the imported session (the native driver turns `session/load`
    // into `claude --resume <id>`).
    assert_eq!(rec.loads.lock().first().map(String::as_str), Some(SESSION));
    mgr.shutdown();
    drop(mgr);

    // After a restart the task still runs under the same account.
    let launches = Arc::new(Mutex::new(Vec::new()));
    let mgr = manager(tmp.path(), recorder(), launches.clone());
    mgr.prompt(&task.id, AgentPrompt { text: "again".into(), ..Default::default() }, false).await.unwrap();
    wait_ready(&mgr, &task.id).await;
    assert!(!launches.lock().is_empty());
    assert!(launches.lock().iter().all(|env| has_config_dir(env, &dir)), "{:?}", launches.lock());
    mgr.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn import_reads_history_from_config_dir() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = config_dir_with_session(tmp.path());
    let mgr = manager(tmp.path(), recorder(), Arc::default());
    let task = mgr.import_session("claude", SESSION, Some(&dir)).unwrap();
    assert_eq!(task.title, "fix the login bug");
    assert_eq!(task.provider, "claude");
    assert_eq!(mgr.task(&task.id).unwrap().state.lock().session_id.as_deref(), Some(SESSION));
    // The same id a second time under the same account returns the task holding it: one task
    // per session, and a pane that lost its link still gets its chat back.
    let again = mgr.import_session("claude", SESSION, Some(&dir)).unwrap();
    assert_eq!(again.id, task.id);
    // Without the account (the import list) it is still refused.
    assert!(mgr.import_session("claude", SESSION, None).is_err());
    mgr.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn import_rejects_a_missing_config_dir_and_creates_no_task() {
    let tmp = tempfile::tempdir().unwrap();
    let launches = Arc::new(Mutex::new(Vec::new()));
    let mgr = manager(tmp.path(), recorder(), launches.clone());
    let missing = tmp.path().join("deleted-profile");
    assert!(mgr.import_session("claude", SESSION, Some(&missing)).is_err());
    let file = tmp.path().join("a-file");
    std::fs::write(&file, "x").unwrap();
    assert!(mgr.import_session("claude", SESSION, Some(&file)).is_err());
    assert!(mgr.tasks.read().is_empty());
    assert!(launches.lock().is_empty());
    mgr.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn import_rejects_a_non_uuid_session_id() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = config_dir_with_session(tmp.path());
    let mgr = manager(tmp.path(), recorder(), Arc::default());
    for bad in ["../../etc/passwd", "abc123", "", "0f8fad5b-d9cb-469f-a165-70867728950e/x"] {
        assert!(mgr.import_session("claude", bad, Some(&dir)).is_err(), "{bad}");
    }
    assert!(mgr.tasks.read().is_empty());
    mgr.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn import_takes_any_valid_store_folder_that_holds_the_session() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = config_dir_with_session(tmp.path());
    let mgr = manager(tmp.path(), recorder(), Arc::default());
    // A Claude folder is not a Codex home.
    assert!(mgr.import_session("codex", SESSION, Some(&dir)).is_err());
    // A store folder that does not hold the session, or is no store at all, is refused.
    let other = tmp.path().join("other");
    std::fs::create_dir_all(other.join("projects")).unwrap();
    assert!(mgr.import_session("claude", SESSION, Some(&other)).is_err());
    assert!(mgr.import_session("claude", SESSION, Some(tmp.path())).is_err());
    assert!(mgr.tasks.read().is_empty());
    // A terminal pane's profile folder, listed nowhere, imports because the session is in it.
    let pane = tmp.path().join("pane-profile");
    let projects = pane.join("projects").join("-work-app");
    std::fs::create_dir_all(&projects).unwrap();
    let line = json!({"type": "user", "uuid": "u1", "parentUuid": null,
        "message": {"role": "user", "content": "from the pane"}, "cwd": tmp.path().to_string_lossy()});
    std::fs::write(projects.join(format!("{SESSION}.jsonl")), format!("{line}\n")).unwrap();
    let task = mgr.import_session("claude", SESSION, Some(&pane)).unwrap();
    let env = mgr.task(&task.id).unwrap().state.lock().env.clone();
    assert_eq!(env.get("CLAUDE_CONFIG_DIR").map(String::as_str), Some(pane.to_string_lossy().as_ref()));
    mgr.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn added_folders_are_scanned_flagged_when_invalid_and_imported_with_their_codex_home() {
    let tmp = tempfile::tempdir().unwrap();
    let codex = tmp.path().join("work-codex");
    let rollout = codex.join(format!("sessions/2026/01/02/rollout-2026-01-02T00-{SESSION}.jsonl"));
    std::fs::create_dir_all(rollout.parent().unwrap()).unwrap();
    let meta = json!({"type": "session_meta", "payload": {"id": SESSION, "cwd": tmp.path().to_string_lossy(),
        "source": "exec", "originator": "codex_exec"}});
    std::fs::write(&rollout, format!("{meta}\n")).unwrap();
    let mgr = manager(tmp.path(), recorder(), Arc::default());
    let folders = vec![
        SessionFolder { kind: SessionStoreKind::Codex, path: codex.to_string_lossy().into_owned() },
        SessionFolder { kind: SessionStoreKind::Claude, path: tmp.path().join("gone").to_string_lossy().into_owned() },
        SessionFolder { kind: SessionStoreKind::Codex, path: "relative".into() },
    ];
    mgr.set_session_folders_hook(Box::new(move || folders.clone()));
    let status = mgr.session_folders();
    assert!(status[0].error.is_none());
    assert!(status[1].error.as_deref().is_some_and(|e| e.contains("does not exist")));
    assert!(status[2].error.is_some());
    let rows = mgr.external_sessions(None);
    let row = rows.iter().find(|r| r.session_id == SESSION).expect("the added Codex folder is scanned");
    assert_eq!(row.config_dir.as_deref(), Some(codex.to_string_lossy().as_ref()));
    assert_eq!(row.source, Some(ExternalSessionSource::Cli));
    // Importing it runs the task with that folder as its CODEX_HOME.
    let task = mgr.import_session("codex", SESSION, Some(&codex)).unwrap();
    let env = mgr.task(&task.id).unwrap().state.lock().env.clone();
    assert_eq!(env.get("CODEX_HOME").map(String::as_str), Some(codex.to_string_lossy().as_ref()));
    mgr.shutdown();
}

/// The task's conversation as text, to look for what an entry says.
fn conversation_text(mgr: &AgentManager, id: &str) -> String {
    serde_json::to_string(&mgr.entries(id, None).unwrap()).unwrap()
}

async fn wait_for_text(mgr: &AgentManager, id: &str, text: &str) {
    for _ in 0..500 {
        if conversation_text(mgr, id).contains(text) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the conversation never showed {text:?}: {}", conversation_text(mgr, id));
}

async fn wait_for_adopted(mgr: &AgentManager, id: &str) {
    for _ in 0..500 {
        if !mgr.task(id).unwrap().state.lock().adopt_history {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("adopt_history was never cleared");
}

#[tokio::test(flavor = "multi_thread")]
async fn import_shows_the_sessions_history_before_any_message() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = config_dir_with_session(tmp.path());
    let rec = recorder();
    let mgr = manager(tmp.path(), rec.clone(), Arc::default());
    let task = mgr.import_session("claude", SESSION, Some(&dir)).unwrap();
    // Loaded and replayed on import, and kept rather than dropped as history already shown.
    wait_for_text(&mgr, &task.id, "replayed history").await;
    wait_for_adopted(&mgr, &task.id).await;
    assert_eq!(rec.loads.lock().first().map(String::as_str), Some(SESSION));
    assert!(!mgr.task(&task.id).unwrap().state.lock().adopt_history);
    mgr.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn importing_a_held_session_again_reloads_its_history() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = config_dir_with_session(tmp.path());
    let rec = recorder();
    let mgr = manager(tmp.path(), rec.clone(), Arc::default());
    let task = mgr.import_session("claude", SESSION, Some(&dir)).unwrap();
    wait_for_text(&mgr, &task.id, "replayed history").await;
    wait_for_adopted(&mgr, &task.id).await;
    mgr.prompt(&task.id, AgentPrompt { text: "again".into(), ..Default::default() }, false).await.unwrap();
    wait_ready(&mgr, &task.id).await;
    // The pane takes the session back to its terminal; the chat's process stops.
    mgr.archive(&task.id).unwrap();
    wait_ready(&mgr, &task.id).await;
    let loads = rec.loads.lock().len();

    // Handed to the chat again: the same task, active, with the session's history reloaded
    // (what the CLI added meanwhile is only in the transcript) instead of the old chat.
    let again = mgr.import_session("claude", SESSION, Some(&dir)).unwrap();
    assert_eq!(again.id, task.id);
    assert_ne!(again.status, AgentStatus::Archived);
    for _ in 0..500 {
        if rec.loads.lock().len() > loads && !mgr.task(&task.id).unwrap().state.lock().adopt_history {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(rec.loads.lock().len() > loads, "the history was not loaded again");
    let text = conversation_text(&mgr, &task.id);
    assert!(text.contains("replayed history"), "{text}");
    assert!(!text.contains("second turn"), "the old chat stayed: {text}");
    mgr.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn external_sessions_include_the_default_claude_dir_with_its_owner() {
    let tmp = tempfile::tempdir().unwrap();
    // The manager's home is the temp dir: `<home>/.claude` is read whatever the process sets.
    let default = tmp.path().join(".claude");
    let projects = default.join("projects").join("-work-app");
    std::fs::create_dir_all(&projects).unwrap();
    let line = json!({"type": "user", "uuid": "u1", "parentUuid": null, "entrypoint": "claude-desktop",
        "message": {"role": "user", "content": "fix the login bug"}, "cwd": tmp.path().to_string_lossy()});
    std::fs::write(projects.join(format!("{SESSION}.jsonl")), format!("{line}\n")).unwrap();
    let mgr = manager(tmp.path(), recorder(), Arc::default());
    let rows = mgr.external_sessions(None);
    let row = rows.iter().find(|r| r.session_id == SESSION).expect("the default directory is scanned");
    assert_eq!(row.config_dir.as_deref(), Some(default.to_string_lossy().as_ref()));
    assert_eq!(row.source, Some(ExternalSessionSource::Desktop));
    // Importing with the listed directory runs the task under it, and drops it from the list.
    let task = mgr.import_session("claude", SESSION, Some(&default)).unwrap();
    assert_eq!(task.provider, "claude");
    assert!(mgr.external_sessions(None).iter().all(|r| r.session_id != SESSION));
    mgr.shutdown();
}

/// Times one real `external_sessions` call against this machine's home (prints counts only).
/// Run: `cargo test -p ide-agent real_machine_scan_time -- --ignored --nocapture`.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "reads the real home directory"]
async fn real_machine_scan_time() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
    let real = AgentManager::with_connector(
        AgentPaths {
            project_root: dir.to_path_buf(),
            store_dir: dir.join("store"),
            worktrees_dir: dir.join("worktrees"),
            models_file: dir.join("models.json"),
            custom_agents_dir: None,
            home_dir: home,
        },
        tokio::runtime::Handle::current(),
        Arc::new(|_, _, _, _, _| Err(std::io::Error::other("not launched"))),
    );
    for query in [None, Some("login")] {
        let start = std::time::Instant::now();
        let rows = real.external_sessions(query);
        let mut counts = std::collections::HashMap::new();
        for row in &rows {
            *counts.entry(format!("{}/{:?}", row.provider, row.source)).or_insert(0) += 1;
        }
        println!(
            "query {query:?}: {} rows in {:?}; with cwd {}; owners {}; by client {counts:?}",
            rows.len(),
            start.elapsed(),
            rows.iter().filter(|r| r.cwd.is_some()).count(),
            rows.iter().filter_map(|r| r.config_dir.as_ref()).collect::<std::collections::HashSet<_>>().len(),
        );
    }
    real.shutdown();
}
