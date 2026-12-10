//! Importing an external Claude Code session under a given account (`CLAUDE_CONFIG_DIR`).

use super::*;
use crate::tests::FakeAgent;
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
    let connector: Connector = Arc::new(move |spec, _cwd, client, _stderr| {
        launches.lock().push(spec.env.clone());
        let (a, b) = duplex(1 << 20);
        let (ar, aw) = tokio::io::split(a);
        let (br, bw) = tokio::io::split(b);
        let server = Peer::connect_framed(br, bw, recorder.clone(), Framing::Lines);
        recorder.agent.servers.lock().push(server);
        Ok(Peer::connect_framed(ar, aw, client, Framing::Lines))
    });
    AgentManager::with_connector(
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
    )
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
async fn import_rejects_a_config_dir_for_other_agents() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = config_dir_with_session(tmp.path());
    let mgr = manager(tmp.path(), recorder(), Arc::default());
    assert!(mgr.import_session("codex", SESSION, Some(&dir)).is_err());
    mgr.shutdown();
}
