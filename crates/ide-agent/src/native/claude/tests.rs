//! The shim against recorded Claude Code sessions, and its pure translations.
//!
//! Fixtures under `tests/fixtures/claude/` hold what went over the CLI's stdio in a real
//! session driven through the shim: `{"launch": [args]}` starts a process, then
//! `{"from": "shim"|"cli", "msg": …}` frames in order. Replaying plays the CLI's side
//! back, waiting for each frame the shim sends before it sends what followed it.
//! Re-record with `cargo test -p ide-agent record_claude_fixtures -- --ignored` (needs a
//! signed-in `claude`; uses Haiku).

use super::*;
use std::collections::VecDeque;
use std::future::Future;
use std::pin::Pin;
use tokio::io::AsyncBufReadExt;

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/claude");
const WAIT: Duration = Duration::from_secs(20);

// ---------- the client side ----------

#[derive(Default)]
struct Seen {
    /// `(sessionId, update)`.
    updates: Vec<(String, Value)>,
    /// `session/request_permission` params.
    asked: Vec<Value>,
}

struct TestClient {
    seen: Arc<Mutex<Seen>>,
    /// Option ids to choose, in order (`None`: cancel).
    answers: Arc<Mutex<VecDeque<Option<&'static str>>>>,
}

impl Handler for TestClient {
    fn on_notification(&self, method: &str, params: Value) {
        if method == "session/update" {
            let session = params["sessionId"].as_str().unwrap_or_default().to_owned();
            self.seen.lock().updates.push((session, params["update"].clone()));
        }
    }

    fn on_request(&self, method: &str, params: Value) -> Result<Value, (i64, String)> {
        assert_eq!(method, "session/request_permission");
        self.seen.lock().asked.push(params);
        Ok(match self.answers.lock().pop_front().flatten() {
            Some(id) => json!({ "outcome": { "outcome": "selected", "optionId": id } }),
            None => json!({ "outcome": { "outcome": "cancelled" } }),
        })
    }
}

struct Harness {
    cli: Arc<dyn Cli>,
    config_dir: PathBuf,
    pending_dir: PathBuf,
    cwd: PathBuf,
    args: Vec<String>,
    client: Peer,
    seen: Arc<Mutex<Seen>>,
    answers: Arc<Mutex<VecDeque<Option<&'static str>>>>,
    /// Against the real CLI.
    recording: bool,
}

impl Harness {
    async fn connect(
        cli: Arc<dyn Cli>,
        config_dir: PathBuf,
        pending_dir: PathBuf,
        cwd: PathBuf,
        args: Vec<String>,
    ) -> Self {
        let seen = Arc::new(Mutex::new(Seen::default()));
        let answers = Arc::new(Mutex::new(VecDeque::new()));
        let config = Config {
            program: "claude".into(),
            args: args.clone(),
            env: Vec::new(),
            profile_launch_binding: None,
            config_dir: Some(config_dir.clone()),
            pending_dir: pending_dir.clone(),
            cwd: cwd.clone(),
            suggest: Arc::new(|| true),
        };
        let shim = Shim::new(config, cli.clone(), Arc::new(|line| eprintln!("[claude] {line}")));
        let client = super::super::serve(shim, Arc::new(TestClient { seen: seen.clone(), answers: answers.clone() }));
        let init: Value = client
            .request("initialize", json!({ "protocolVersion": 1, "clientCapabilities": { "subagents": {} } }), None)
            .await
            .unwrap();
        assert_eq!(init["agentCapabilities"]["loadSession"], true);
        Self { cli, config_dir, pending_dir, cwd, args, client, seen, answers, recording: false }
    }

    /// A new connection to the same CLI and directories (the app restarted).
    async fn reconnect(&self) -> Self {
        self.client.kill();
        let h = Self::connect(
            self.cli.clone(),
            self.config_dir.clone(),
            self.pending_dir.clone(),
            self.cwd.clone(),
            self.args.clone(),
        )
        .await;
        Self { recording: self.recording, ..h }
    }

    async fn request(&self, method: &str, params: Value) -> Result<Value, RpcError> {
        tokio::time::timeout(Duration::from_secs(180), self.client.request(method, params, None))
            .await
            .unwrap_or(Err(RpcError::Timeout))
    }

    async fn new_session(&self) -> String {
        let r = self.request("session/new", json!({ "cwd": self.cwd, "mcpServers": [] })).await.unwrap();
        r["sessionId"].as_str().unwrap().to_owned()
    }

    async fn prompt(&self, session: &str, text: &str) -> Result<Value, RpcError> {
        self.request("session/prompt", json!({ "sessionId": session, "prompt": [{ "type": "text", "text": text }] }))
            .await
    }

    fn answer(&self, answers: &[Option<&'static str>]) {
        self.answers.lock().extend(answers.iter().copied());
    }

    /// Waits for the trailing updates of a turn (they are delivered on their own thread).
    async fn settle(&self) {
        tokio::time::sleep(Duration::from_millis(150)).await;
    }

    fn updates(&self, session: &str, kind: &str) -> Vec<Value> {
        self.seen
            .lock()
            .updates
            .iter()
            .filter(|(s, u)| s == session && u["sessionUpdate"] == kind)
            .map(|(_, u)| u.clone())
            .collect()
    }

    fn text(&self, session: &str, kind: &str) -> String {
        self.updates(session, kind).iter().filter_map(|u| u["content"]["text"].as_str()).collect()
    }
}

// ---------- scenarios: recorded against the real CLI, replayed in tests ----------

type Outcome = Vec<(String, Result<Value, String>)>;

fn outcome(label: &str, r: Result<Value, RpcError>) -> (String, Result<Value, String>) {
    let r = r.map_err(|e| match e {
        RpcError::Server { message, data, .. } => format!("{message} {}", data.unwrap_or_default()),
        e => e.to_string(),
    });
    (label.to_owned(), r)
}

async fn simple(h: &Harness) -> (Outcome, String) {
    let s = h.new_session().await;
    let r = h.prompt(&s, "Reply with exactly: hello there").await;
    (vec![outcome("prompt", r)], s)
}

async fn multi_turn(h: &Harness) -> (Outcome, String) {
    let s = h.new_session().await;
    let a = h.prompt(&s, "Remember the word PEACH. Reply with just OK.").await;
    let b = h.prompt(&s, "Which word did I ask you to remember? Reply with just the word.").await;
    (vec![outcome("first", a), outcome("second", b)], s)
}

async fn tool_approval(h: &Harness) -> (Outcome, String) {
    let s = h.new_session().await;
    h.answer(&[Some("allow"), Some("reject")]);
    let r = h
        .prompt(
            &s,
            "Use the Write tool to create notes.txt containing exactly 'one'. Then use the Edit tool to \
             replace 'one' with 'two' in it. One tool at a time, no other tools. If a tool is refused, stop \
             and say so in one sentence.",
        )
        .await;
    (vec![outcome("prompt", r)], s)
}

async fn interrupt(h: &Harness) -> (Outcome, String) {
    let s = h.new_session().await;
    let prompt = h.prompt(&s, "Count from 1 to 300, one number per line.");
    let cancel = async {
        tokio::time::sleep(Duration::from_millis(30)).await;
        h.client.notify("session/cancel", json!({ "sessionId": s })).unwrap();
    };
    let (r, ()) = tokio::join!(prompt, cancel);
    // The session still works.
    let again = h.prompt(&s, "Reply with exactly: still here").await;
    (vec![outcome("cancelled", r), outcome("again", again)], s)
}

async fn steer(h: &Harness) -> (Outcome, String) {
    let s = h.new_session().await;
    let prompt = h.prompt(&s, "Run the Bash command `sleep 3 && echo done`, then tell me its output in one line.");
    let steer = async {
        tokio::time::sleep(Duration::from_millis(2500)).await;
        h.request(
            "_omniterm/steer",
            json!({ "sessionId": s, "prompt": [{ "type": "text", "text": "Also end your answer with the word BANANA." }] }),
        )
        .await
    };
    let (r, steered) = tokio::join!(prompt, steer);
    (vec![outcome("prompt", r), outcome("steer", steered)], s)
}

async fn subagent(h: &Harness) -> (Outcome, String) {
    let s = h.new_session().await;
    h.answer(&[Some("allow"), Some("allow")]);
    let r = h
        .prompt(
            &s,
            "Use the Agent tool exactly once (subagent_type general-purpose, model haiku, run_in_background false) \
             with the prompt: 'Run the Bash command `echo sub` and reply with its output only.' Then tell me \
             what it said.",
        )
        .await;
    if h.recording {
        // A background subagent reports after the turn.
        tokio::time::sleep(Duration::from_secs(8)).await;
    }
    (vec![outcome("prompt", r)], s)
}

/// Prompts, then loads the session in a new connection and prompts again.
async fn resume(h: &Harness) -> (Outcome, String) {
    let s = h.new_session().await;
    let a = h.prompt(&s, "Remember the word MANGO. Reply with just OK.").await;
    h.settle().await;
    let h2 = h.reconnect().await;
    on_reload(&h2, &s);
    let loaded = h2.request("session/load", json!({ "sessionId": s, "cwd": h2.cwd, "mcpServers": [] })).await;
    let b = h2.prompt(&s, "Which word did I ask you to remember? Reply with just the word.").await;
    h2.settle().await;
    // The second connection's updates, for the assertions.
    *h.seen.lock() = std::mem::take(&mut *h2.seen.lock());
    (vec![outcome("first", a), outcome("load", loaded), outcome("second", b)], s)
}

type ScenarioFn = for<'a> fn(&'a Harness) -> Pin<Box<dyn Future<Output = (Outcome, String)> + Send + 'a>>;

const SCENARIOS: &[(&str, ScenarioFn)] = &[
    ("simple", |h| Box::pin(simple(h))),
    ("multi_turn", |h| Box::pin(multi_turn(h))),
    ("tool_approval", |h| Box::pin(tool_approval(h))),
    ("interrupt", |h| Box::pin(interrupt(h))),
    ("steer", |h| Box::pin(steer(h))),
    ("subagent", |h| Box::pin(subagent(h))),
    ("resume", |h| Box::pin(resume(h))),
];

fn scenario(name: &str) -> ScenarioFn {
    SCENARIOS.iter().find(|(n, _)| *n == name).unwrap().1
}

/// Before a reload in a replay: the session's transcript, as it was recorded.
fn on_reload(h: &Harness, session: &str) {
    let fixture = Path::new(FIXTURES).join("resume.transcript.jsonl");
    if !h.recording && fixture.exists() {
        let dir = h.config_dir.join("projects").join(history::escape(&h.cwd));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::copy(fixture, dir.join(format!("{session}.jsonl"))).unwrap();
    }
}

// ---------- replaying ----------

#[derive(Clone)]
enum Frame {
    Launch(Vec<String>),
    Shim(Value),
    Cli(Value),
}

fn load_fixture(name: &str) -> Vec<Vec<Frame>> {
    let path = Path::new(FIXTURES).join(format!("{name}.jsonl"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut out: Vec<Vec<Frame>> = Vec::new();
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        let v: Value = serde_json::from_str(line).unwrap();
        if let Some(args) = v.get("launch") {
            out.push(vec![Frame::Launch(strings(Some(args)))]);
        } else if let Some(last) = out.last_mut() {
            last.push(match v["from"].as_str() {
                Some("shim") => Frame::Shim(v["msg"].clone()),
                _ => Frame::Cli(v["msg"].clone()),
            });
        }
    }
    out
}

/// What a frame is, for matching the shim's frames to the recorded ones.
fn frame_kind(m: &Value) -> String {
    let sub = m.pointer("/request/subtype").and_then(Value::as_str).unwrap_or_default();
    format!("{}/{sub}", m["type"].as_str().unwrap_or_default())
}

/// Plays the CLI's side of recorded processes.
struct Replay {
    processes: Mutex<VecDeque<Vec<Frame>>>,
    /// What the shim sent, per process.
    sent: Arc<Mutex<Vec<Vec<Value>>>>,
    launched: Mutex<Vec<Vec<String>>>,
    errors: Arc<Mutex<Vec<String>>>,
}

impl Cli for Replay {
    fn launch(&self, launch: &Launch, _: OnStderr) -> std::io::Result<cli::CliIo> {
        let mut frames =
            self.processes.lock().pop_front().ok_or_else(|| std::io::Error::other("no more recorded processes"))?;
        if let Some(Frame::Launch(recorded)) = frames.first() {
            // The same flags (the recording passed `--model haiku`; ids differ).
            let flags = |args: &[String]| {
                args.iter().filter(|a| a.starts_with("--") && *a != "--model").cloned().collect::<Vec<_>>()
            };
            if flags(recorded) != flags(&launch.args) {
                self.errors.lock().push(format!("launched with {:?}, recorded {recorded:?}", launch.args));
            }
            frames.remove(0);
        }
        self.launched.lock().push(launch.args.clone());
        let (shim_in, cli_in) = tokio::io::duplex(1 << 20);
        let (mut cli_out, shim_out) = tokio::io::duplex(1 << 20);
        let kill = CancellationToken::new();
        let (sent, errors, token) = (self.sent.clone(), self.errors.clone(), kill.clone());
        sent.lock().push(Vec::new());
        tokio::spawn(async move {
            let mut lines = BufReader::new(cli_in).lines();
            let mut subs: Vec<(String, String)> = Vec::new();
            for frame in frames {
                match frame {
                    Frame::Launch(_) => {}
                    Frame::Cli(msg) => {
                        let mut line = msg.to_string();
                        for (from, to) in &subs {
                            line = line.replace(from.as_str(), to);
                        }
                        if cli_out.write_all(format!("{line}\n").as_bytes()).await.is_err() {
                            return;
                        }
                    }
                    Frame::Shim(expected) => {
                        let got = tokio::select! {
                            l = tokio::time::timeout(WAIT, lines.next_line()) => l,
                            _ = token.cancelled() => return,
                        };
                        let Ok(Ok(Some(line))) = got else {
                            errors.lock().push(format!("the shim never sent {}", frame_kind(&expected)));
                            return;
                        };
                        let got: Value = serde_json::from_str(&line).unwrap();
                        if frame_kind(&got) != frame_kind(&expected) {
                            errors.lock().push(format!("expected {}, the shim sent {line}", frame_kind(&expected)));
                        }
                        for key in ["/request_id", "/uuid"] {
                            if let (Some(from), Some(to)) = (
                                expected.pointer(key).and_then(Value::as_str),
                                got.pointer(key).and_then(Value::as_str),
                            ) && from != to
                            {
                                subs.push((from.to_owned(), to.to_owned()));
                            }
                        }
                        sent.lock().last_mut().unwrap().push(got);
                    }
                }
            }
            // The recorded process lived on until it was stopped.
            loop {
                tokio::select! {
                    l = lines.next_line() => match l {
                        Ok(Some(line)) => {
                            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                                sent.lock().last_mut().unwrap().push(v);
                            }
                        }
                        _ => break,
                    },
                    _ = token.cancelled() => break,
                }
            }
            token.cancelled().await;
            drop(cli_out);
        });
        Ok(cli::CliIo { stdin: Box::pin(shim_in), stdout: Box::pin(shim_out), kill })
    }
}

struct Replayed {
    h: Harness,
    outcome: Outcome,
    session: String,
    cli: Arc<Replay>,
    _dirs: (tempfile::TempDir, tempfile::TempDir),
}

impl Replayed {
    fn result(&self, label: &str) -> &Result<Value, String> {
        &self.outcome.iter().find(|(l, _)| l == label).unwrap().1
    }

    fn stop(&self, label: &str) -> String {
        match self.result(label) {
            Ok(v) => v["stopReason"].as_str().unwrap_or_default().to_owned(),
            Err(e) => panic!("{label} failed: {e}"),
        }
    }

    /// The frames the shim sent to process `n`.
    fn sent(&self, n: usize) -> Vec<Value> {
        self.cli.sent.lock()[n].clone()
    }
}

async fn replay(name: &str) -> Replayed {
    let processes = load_fixture(name);
    let cli = Arc::new(Replay {
        processes: Mutex::new(processes.into()),
        sent: Arc::default(),
        launched: Mutex::default(),
        errors: Arc::default(),
    });
    let (config, cwd) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let cwd_path = std::fs::canonicalize(cwd.path()).unwrap();
    let h =
        Harness::connect(cli.clone(), config.path().into(), config.path().join("pending"), cwd_path, Vec::new()).await;
    let (outcome, session) = scenario(name)(&h).await;
    h.settle().await;
    assert!(cli.errors.lock().is_empty(), "{name}: {:?}", cli.errors.lock());
    Replayed { h, outcome, session, cli, _dirs: (config, cwd) }
}

#[tokio::test(flavor = "multi_thread")]
async fn replay_simple() {
    let r = replay("simple").await;
    assert_eq!(r.stop("prompt"), "end_turn");
    assert!(r.h.text(&r.session, "agent_message_chunk").to_lowercase().contains("hello there"));
    // Streamed as it came, and not again from the whole message.
    assert!(
        r.h.updates(&r.session, "agent_message_chunk").len() > 1
            || r.h.text(&r.session, "agent_message_chunk").len() < 20
    );
    let usage = r.h.updates(&r.session, "usage_update");
    assert!(usage.last().is_some_and(|u| u["used"].as_u64() > Some(0) && u["size"].as_u64() > Some(0)), "{usage:?}");
    let commands = r.h.updates(&r.session, "available_commands_update");
    assert!(commands.iter().any(|c| c["availableCommands"].as_array().is_some_and(|a| !a.is_empty())));
    // The process ran as the Agent SDK runs it, with the session's id.
    let args = r.cli.launched.lock()[0].clone();
    assert!(args.windows(2).any(|w| w == ["--session-id", r.session.as_str()]), "{args:?}");
    assert!(args.contains(&"--permission-prompt-tool".to_owned()));
    let user = r.sent(0).into_iter().find(|m| m["type"] == "user").unwrap();
    assert_eq!(user["message"]["content"][0]["text"], "Reply with exactly: hello there");
}

#[tokio::test(flavor = "multi_thread")]
async fn replay_multi_turn() {
    let r = replay("multi_turn").await;
    assert_eq!((r.stop("first"), r.stop("second")), ("end_turn".into(), "end_turn".into()));
    assert!(r.h.text(&r.session, "agent_message_chunk").contains("PEACH"));
}

#[tokio::test(flavor = "multi_thread")]
async fn replay_tool_approval() {
    let r = replay("tool_approval").await;
    assert_eq!(r.stop("prompt"), "end_turn");
    let asked = r.h.seen.lock().asked.clone();
    assert_eq!(asked.len(), 2, "{asked:?}");
    assert_eq!(asked[0]["toolCall"]["kind"], "edit");
    assert!(asked[0]["toolCall"]["title"].as_str().unwrap().starts_with("Write"));
    let kinds: Vec<&str> =
        asked[0]["options"].as_array().unwrap().iter().map(|o| o["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["allow_once", "allow_always", "reject_once"]);
    let calls = r.h.updates(&r.session, "tool_call");
    let write = calls.iter().find(|c| c["title"].as_str().is_some_and(|t| t.starts_with("Write"))).unwrap();
    let id = write["toolCallId"].as_str().unwrap();
    let done: Vec<Value> =
        r.h.updates(&r.session, "tool_call_update").into_iter().filter(|u| u["toolCallId"] == id).collect();
    assert!(done.iter().any(|u| u["status"] == "completed"
        && u["content"][0]["type"] == "diff"
        && u["content"][0]["newText"] == "one"));
    let edit =
        r.h.updates(&r.session, "tool_call_update")
            .into_iter()
            .find(|u| u["status"] == "failed" && u["toolCallId"] != id);
    assert!(edit.is_some(), "the refused edit failed");
    // The CLI got an allow, then a deny.
    let answers: Vec<Value> = r
        .sent(0)
        .into_iter()
        .filter(|m| m["type"] == "control_response")
        .map(|m| m["response"]["response"]["behavior"].clone())
        .collect();
    assert_eq!(answers, [json!("allow"), json!("deny")]);
}

#[tokio::test(flavor = "multi_thread")]
async fn replay_interrupt() {
    let r = replay("interrupt").await;
    assert_eq!(r.stop("cancelled"), "cancelled");
    assert_eq!(r.stop("again"), "end_turn");
    assert!(r.sent(0).iter().any(|m| m["request"]["subtype"] == "interrupt"));
}

#[tokio::test(flavor = "multi_thread")]
async fn replay_steer() {
    let r = replay("steer").await;
    assert!(r.result("steer").is_ok(), "{:?}", r.result("steer"));
    assert_eq!(r.stop("prompt"), "end_turn");
    assert!(r.h.text(&r.session, "agent_message_chunk").contains("BANANA"));
    let steer = r.sent(0).into_iter().filter(|m| m["type"] == "user").nth(1).unwrap();
    assert_eq!(steer["priority"], "next");
    assert_eq!(steer["origin"]["kind"], "human");
    assert!(r.sent(0).iter().all(|m| m["request"]["subtype"] != "interrupt"));
    assert!(steer["uuid"].as_str().unwrap().ends_with(history::STEER_MARK));
}

#[tokio::test(flavor = "multi_thread")]
async fn replay_subagent() {
    let r = replay("subagent").await;
    assert_eq!(r.stop("prompt"), "end_turn");
    let subs = r.h.updates(&r.session, "subagent_update");
    let child = subs.first().expect("a subagent")["sessionId"].as_str().unwrap().to_owned();
    assert_eq!(subs[0]["state"]["state"], "running");
    assert!(subs.iter().any(|u| u["state"]["state"] == "idle" && u["state"]["stopReason"] == "end_turn"), "{subs:?}");
    let messages = r.h.updates(&r.session, "session_message");
    assert!(messages.iter().any(|m| m["recipientSessionId"] == child));
    let answer = messages.iter().find(|m| m["senderSessionId"] == child).expect("the answer");
    assert_eq!(answer["content"][0]["text"], "sub");
    // Its own work is in its own session.
    assert!(!r.h.updates(&child, "tool_call").is_empty() || !r.h.updates(&child, "agent_message_chunk").is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn replay_resume() {
    let r = replay("resume").await;
    assert_eq!(r.stop("first"), "end_turn");
    assert!(r.result("load").is_ok(), "{:?}", r.result("load"));
    assert_eq!(r.stop("second"), "end_turn");
    // History came back before the load answered, the prompt included.
    assert!(r.h.text(&r.session, "user_message_chunk").contains("MANGO"));
    assert!(r.h.text(&r.session, "agent_message_chunk").contains("MANGO"));
    let args = r.cli.launched.lock()[1].clone();
    assert!(args.windows(2).any(|w| w == ["--resume", r.session.as_str()]), "{args:?}");
}

// ---------- recording ----------

/// Passes the real CLI's stdio through, keeping what went over it.
struct Recorder {
    log: Arc<Mutex<Vec<Value>>>,
}

impl Cli for Recorder {
    fn launch(&self, launch: &Launch, on_stderr: OnStderr) -> std::io::Result<cli::CliIo> {
        let real = cli::Process::default().launch(launch, on_stderr)?;
        self.log.lock().push(json!({ "launch": launch.args }));
        let (shim_in, from_shim) = tokio::io::duplex(1 << 20);
        let (mut to_shim, shim_out) = tokio::io::duplex(1 << 20);
        let (log, mut stdin) = (self.log.clone(), real.stdin);
        tokio::spawn(async move {
            let mut lines = BufReader::new(from_shim).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(v) = serde_json::from_str::<Value>(&line) {
                    log.lock().push(json!({ "from": "shim", "msg": v }));
                }
                if stdin.write_all(format!("{line}\n").as_bytes()).await.is_err() {
                    break;
                }
                let _ = stdin.flush().await;
            }
        });
        let log = self.log.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(real.stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(v) = serde_json::from_str::<Value>(&line) {
                    log.lock().push(json!({ "from": "cli", "msg": v }));
                }
                if to_shim.write_all(format!("{line}\n").as_bytes()).await.is_err() {
                    break;
                }
            }
        });
        Ok(cli::CliIo { stdin: Box::pin(shim_in), stdout: Box::pin(shim_out), kill: real.kill })
    }
}

/// Drops what is private or only noise: the account, settings, hooks, the user's skills.
fn scrub(frame: &mut Value) -> bool {
    let Some(msg) = frame.get_mut("msg") else { return true };
    let sub = msg.get("subtype").and_then(Value::as_str).unwrap_or_default().to_owned();
    if msg["type"] == "system" && sub.starts_with("hook_") {
        return false;
    }
    if msg["type"] == "system" && sub == "init" {
        for k in ["tools", "mcp_servers", "slash_commands", "skills", "plugins", "agents", "messaging_socket_path"] {
            if let Some(o) = msg.as_object_mut() {
                o.remove(k);
            }
        }
    }
    if msg["type"] == "system" && sub == "commands_changed" {
        msg["commands"] = json!([{ "name": "review", "description": "Review a pull request", "argumentHint": "" }]);
    }
    if let Some(r) = msg.pointer_mut("/response/response")
        && let Some(o) = r.as_object_mut()
    {
        if o.contains_key("commands") {
            o.insert(
                "commands".into(),
                json!([{ "name": "review", "description": "Review a pull request", "argumentHint": "" },
                       { "name": "init", "description": "Write a CLAUDE.md", "argumentHint": "" }]),
            );
            for k in ["agents", "account", "available_output_styles", "user_output_styles_dir", "output_style"] {
                o.remove(k);
            }
        }
        if let Some(applied) = o.get("applied").cloned() {
            let model = o.get("effective").and_then(|e| e.get("model")).cloned();
            o.clear();
            o.insert("applied".into(), applied);
            o.insert("effective".into(), json!({ "model": model }));
        }
    }
    strip(msg);
    true
}

/// Signatures, request ids and the like.
fn strip(v: &mut Value) {
    match v {
        Value::Object(o) => {
            o.remove("signature");
            for (_, x) in o.iter_mut() {
                strip(x);
            }
        }
        Value::Array(a) => a.iter_mut().for_each(strip),
        Value::String(s) => {
            if let Some(home) = std::env::var_os("HOME").map(|h| h.to_string_lossy().into_owned())
                && s.contains(&home)
            {
                *s = s.replace(&home, "/home/user");
            }
        }
        _ => {}
    }
}

fn scrub_transcript(path: &Path) -> String {
    let entries = history::read(path).unwrap();
    let mut out = String::new();
    for mut e in entries {
        if !matches!(e["type"].as_str(), Some("user" | "assistant" | "ai-title")) {
            // The chain still needs every link.
            let Some(o) = e.as_object() else { continue };
            if !o.contains_key("uuid") {
                continue;
            }
            e = json!({ "type": e["type"], "uuid": e["uuid"], "parentUuid": e["parentUuid"], "isSidechain": e["isSidechain"] });
        }
        strip(&mut e);
        out.push_str(&e.to_string());
        out.push('\n');
    }
    out
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "drives the real claude CLI (signed in); rewrites the fixtures"]
async fn record_claude_fixtures() {
    let only = std::env::var("CLAUDE_SCENARIO").ok();
    std::fs::create_dir_all(FIXTURES).unwrap();
    for (name, run) in SCENARIOS {
        if only.as_deref().is_some_and(|o| o != *name) {
            continue;
        }
        let log = Arc::new(Mutex::new(Vec::new()));
        let cwd = tempfile::tempdir().unwrap();
        let pending = tempfile::tempdir().unwrap();
        let cwd_path = std::fs::canonicalize(cwd.path()).unwrap();
        let config_dir = cli::config_dir(&[]).unwrap();
        let h = Harness::connect(
            Arc::new(Recorder { log: log.clone() }),
            config_dir.clone(),
            pending.path().into(),
            cwd_path.clone(),
            vec!["--model".into(), "haiku".into()],
        )
        .await;
        let h = Harness { recording: true, ..h };
        let (outcome, session) = run(&h).await;
        h.settle().await;
        h.client.kill();
        tokio::time::sleep(Duration::from_millis(500)).await;
        eprintln!("{name}: {outcome:?}");
        let mut text = String::new();
        for mut frame in log.lock().clone() {
            if scrub(&mut frame) {
                text.push_str(&frame.to_string());
                text.push('\n');
            }
        }
        std::fs::write(Path::new(FIXTURES).join(format!("{name}.jsonl")), text).unwrap();
        if *name == "resume" {
            let path = history::transcript(&config_dir, &cwd_path, &session);
            std::fs::write(Path::new(FIXTURES).join("resume.transcript.jsonl"), scrub_transcript(&path)).unwrap();
        }
    }
}

/// A stop that reaches the shim before its prompt (they race) still stops the turn.
#[tokio::test(flavor = "multi_thread")]
async fn a_stop_ahead_of_its_prompt_cancels_it() {
    // The recorded start of a session, and nothing more.
    let mut process = load_fixture("simple").remove(0);
    process.truncate(5);
    let cli = Arc::new(Replay {
        processes: Mutex::new(VecDeque::from([process])),
        sent: Arc::default(),
        launched: Mutex::default(),
        errors: Arc::default(),
    });
    let (dir, cwd) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let h = Harness::connect(cli.clone(), dir.path().into(), dir.path().join("p"), cwd.path().into(), Vec::new()).await;
    let s = h.new_session().await;
    h.client.notify("session/cancel", json!({ "sessionId": s })).unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    let r = h.prompt(&s, "hi").await.unwrap();
    assert_eq!(r["stopReason"], "cancelled");
    assert!(cli.sent.lock()[0].iter().all(|m| m["type"] != "user"), "nothing was sent");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_failed_turn_reports_its_failure() {
    let text = "Failed to authenticate: OAuth session expired and could not be refreshed";
    let lifecycle = |uuid: &str, state: &str| {
        Frame::Cli(json!({ "type": "command_lifecycle", "command_uuid": uuid, "state": state }))
    };
    let result = |uuid: &str| {
        Frame::Cli(json!({
            "type": "result", "subtype": "success", "is_error": true, "result": text, "stop_reason": "stop_sequence",
            "terminal_reason": "api_error", "origin": { "kind": "human" }, "user_message_uuids": [uuid],
        }))
    };
    // As Claude Code sends it, and with the turn's end ahead of its result.
    for lifecycle_first in [false, true] {
        let mut process = load_fixture("simple").remove(0);
        process.truncate(6);
        let Some(Frame::Shim(prompt)) = process.last() else { panic!("the fixture's prompt") };
        let uuid = prompt["uuid"].as_str().unwrap().to_owned();
        process.push(Frame::Cli(json!({
            "type": "assistant", "error": "authentication_failed", "parent_tool_use_id": null,
            "message": { "id": "m", "model": "<synthetic>", "content": [{ "type": "text", "text": text }] },
        })));
        if lifecycle_first {
            process.extend([lifecycle(&uuid, "cancelled"), result(&uuid)]);
        } else {
            process.extend([result(&uuid), lifecycle(&uuid, "cancelled")]);
        }
        let cli = Arc::new(Replay {
            processes: Mutex::new(VecDeque::from([process])),
            sent: Arc::default(),
            launched: Mutex::default(),
            errors: Arc::default(),
        });
        let (dir, cwd) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let h =
            Harness::connect(cli.clone(), dir.path().into(), dir.path().join("p"), cwd.path().into(), Vec::new()).await;
        let s = h.new_session().await;
        let Err(RpcError::Server { message, .. }) = h.prompt(&s, "hi").await else {
            panic!("the turn should fail (lifecycle first: {lifecycle_first})");
        };
        assert_eq!(message, format!("Claude Code authentication failed: {text}"));
    }
}

/// Fork and undo against the real CLI, across connections, in a symlinked directory
/// (macOS `/tmp`).
#[tokio::test(flavor = "multi_thread")]
#[ignore = "drives the real claude CLI (signed in)"]
async fn live_fork_and_rollback() {
    let base = tempfile::Builder::new().prefix("omniterm-claude-").tempdir_in("/tmp").unwrap();
    let cwd = base.path().to_path_buf(); // /tmp/…: a symlink on macOS
    let pending = tempfile::tempdir().unwrap();
    let config_dir = cli::config_dir(&[]).unwrap();
    let args = vec!["--model".to_owned(), "haiku".to_owned()];
    let connect = || {
        Harness::connect(
            Arc::new(cli::Process::default()),
            config_dir.clone(),
            pending.path().into(),
            cwd.clone(),
            args.clone(),
        )
    };
    let words = "List every word I asked you to remember, comma separated, uppercase, nothing else.";
    let last = |h: &Harness, s: &str| h.text(s, "agent_message_chunk");

    let h = connect().await;
    let s = h.new_session().await;
    h.prompt(&s, "Remember the word APPLE. Reply with just OK.").await.unwrap();
    h.prompt(&s, "Remember the word BOAT. Reply with just OK.").await.unwrap();
    let fork: Value = h.request("session/fork", json!({ "sessionId": s, "cwd": cwd, "mcpServers": [] })).await.unwrap();
    let f = fork["sessionId"].as_str().unwrap().to_owned();
    assert_ne!(f, s);

    // The copy, loaded by a fresh connection, its last turn dropped.
    let h2 = connect().await;
    h2.request("session/load", json!({ "sessionId": f, "cwd": cwd, "mcpServers": [] })).await.unwrap();
    assert!(h2.text(&f, "user_message_chunk").contains("BOAT"), "history replayed");
    h2.request("_omniterm/rollback", json!({ "sessionId": f, "turns": 1 })).await.unwrap();
    h2.prompt(&f, words).await.unwrap();
    h2.settle().await;
    let answer = last(&h2, &f);
    assert!(answer.contains("APPLE") && !answer.contains("BOAT"), "fork: {answer}");

    // The original still has both.
    h.prompt(&s, words).await.unwrap();
    h.settle().await;
    assert!(last(&h, &s).contains("BOAT"), "original: {}", last(&h, &s));

    // Undo in the original, then reload it elsewhere before prompting: the undo holds.
    h.request("_omniterm/rollback", json!({ "sessionId": s, "turns": 2 })).await.unwrap();
    let h3 = connect().await;
    h3.request("session/load", json!({ "sessionId": s, "cwd": cwd, "mcpServers": [] })).await.unwrap();
    assert!(!h3.text(&s, "user_message_chunk").contains("List every"), "the undone turns are gone");
    h3.prompt(&s, words).await.unwrap();
    h3.settle().await;
    let answer = last(&h3, &s);
    assert!(answer.contains("APPLE") && !answer.contains("BOAT"), "rolled back: {answer}");
}

// ---------- pure translations ----------

#[test]
fn prompts_become_user_messages() {
    let m = user_message(
        &json!([
            {"type": "text", "text": "look"},
            {"type": "resource", "resource": {"uri": "file:///p/a.rs", "text": "fn a() {}"}},
            {"type": "resource_link", "uri": "file:///p/b.rs", "name": "b.rs"},
            {"type": "image", "mimeType": "image/png", "data": "AAA"}
        ]),
        "u1",
        false,
    );
    assert_eq!(m["uuid"], "u1");
    assert_eq!(m["origin"], json!({"kind": "human"}));
    assert_eq!(
        m["message"]["content"],
        json!([
            {"type": "text", "text": "look"},
            {"type": "text", "text": "[@a.rs](file:///p/a.rs)"},
            {"type": "text", "text": "[@b.rs](file:///p/b.rs)"},
            {"type": "image", "source": {"type": "base64", "data": "AAA", "media_type": "image/png"}},
            {"type": "text", "text": "\n<context ref=\"file:///p/a.rs\">\nfn a() {}\n</context>"}
        ])
    );
    assert!(new_uuid(true).ends_with(history::STEER_MARK));
    assert!(!new_uuid(false).ends_with(history::STEER_MARK));
}

fn turn(uuids: &[&str], cancelled: bool) -> Turn {
    Turn {
        uuids: uuids.iter().map(|u| (*u).to_owned()).collect(),
        pending_steer: None,
        done: None,
        cancelled,
        failure: None,
    }
}

#[test]
fn which_result_ends_a_turn() {
    let t = turn(&["a", "b"], false);
    assert!(belongs(&t, &json!({"user_message_uuids": ["b"]})));
    assert!(!belongs(&t, &json!({"user_message_uuids": ["a"]})), "a steer superseded it");
    assert!(belongs(&t, &json!({"subtype": "error_during_execution"})), "names no message");
    assert!(!belongs(&t, &json!({"origin": {"kind": "task-notification"}})), "Claude Code's own turn");
    assert!(belongs(&t, &json!({"origin": {"kind": "human"}, "user_message_uuids": ["b"]})), "the prompt's own result");
    assert!(belongs(&turn(&["a", "b"], true), &json!({"user_message_uuids": ["a"]})));
}

#[test]
fn how_results_end_turns() {
    let t = turn(&["a"], false);
    let end = |r: Value| turn_end(&t, &r, Some(1.5e12));
    assert_eq!(end(json!({"subtype": "success", "stop_reason": "end_turn"})), TurnEnd::Stop("end_turn"));
    assert_eq!(end(json!({"subtype": "success", "stop_reason": "max_tokens"})), TurnEnd::Stop("max_tokens"));
    assert_eq!(
        end(json!({"subtype": "error_during_execution", "is_error": true, "terminal_reason": "aborted_streaming"})),
        TurnEnd::Stop("cancelled")
    );
    assert_eq!(turn_end(&turn(&["a"], true), &json!({"subtype": "success"}), None), TurnEnd::Stop("cancelled"));
    assert_eq!(
        end(
            json!({"subtype": "success", "is_error": true, "api_error_status": 429, "result": "You've hit your limit · resets 3pm"})
        ),
        TurnEnd::Fail {
            message: "You've hit your limit · resets 3pm".into(),
            data: Some(json!({"omniterm": {"usageLimit": {"resetsAtMs": 1.5e12}}})),
        }
    );
    let TurnEnd::Fail { message, .. } =
        end(json!({"is_error": true, "api_error_status": 403, "result": "API Error: 403"}))
    else {
        panic!()
    };
    assert!(message.contains("authentication"));
    let TurnEnd::Fail { message, .. } =
        end(json!({"subtype": "error_during_execution", "is_error": true, "errors": ["[ede_diagnostic] x", "boom"]}))
    else {
        panic!()
    };
    assert_eq!(message, "boom");
}

#[test]
fn failures_reported_as_assistant_messages() {
    let synthetic = |text: &str, error: Option<&str>| json!({"type": "assistant", "error": error, "message": {"model": "<synthetic>", "content": [{"type": "text", "text": text}]}});
    let limit = failure_of(&synthetic("You've hit your limit · resets 5pm", Some("rate_limit")), Some(7.0)).unwrap();
    assert_eq!(
        limit,
        TurnEnd::Fail {
            message: "You've hit your limit · resets 5pm".into(),
            data: Some(json!({"omniterm": {"usageLimit": {"resetsAtMs": 7.0}}})),
        }
    );
    let TurnEnd::Fail { message, data: None } =
        failure_of(&synthetic("Invalid API key · Please run /login", Some("authentication_failed")), None).unwrap()
    else {
        panic!()
    };
    assert!(message.contains("auth"));
    let real = json!({"type": "assistant", "message": {"model": "claude-haiku-5-5", "content": [{"type": "text", "text": "You've hit your stride"}]}});
    assert_eq!(failure_of(&real, None), None);
}

#[test]
fn permission_answers() {
    let input = json!({"command": "ls"});
    let suggestions = json!([{"type": "addRules", "rules": [{"toolName": "Bash", "ruleContent": "ls"}], "behavior": "allow", "destination": "localSettings"}]);
    let always = permission_result("Bash", &input, "t", Some(&suggestions), Some("allow-always"));
    assert_eq!(always["behavior"], "allow");
    assert_eq!(always["updatedPermissions"][0]["destination"], "session");
    assert_eq!(always["updatedInput"], input);
    let fallback = permission_result("Bash", &input, "t", None, Some("allow-always"));
    assert_eq!(fallback["updatedPermissions"][0]["rules"][0]["toolName"], "Bash");
    assert_eq!(permission_result("Bash", &input, "t", None, Some("reject"))["behavior"], "deny");
    assert_eq!(permission_result("Bash", &input, "t", None, None)["behavior"], "deny");
    let plan = permission_result("ExitPlanMode", &json!({"plan": "p"}), "t", None, Some("plan-accept-edits"));
    assert_eq!(
        plan["updatedPermissions"][0],
        json!({"type": "setMode", "mode": "acceptEdits", "destination": "session"})
    );
}

#[test]
fn context_meter_respects_the_active_models_configured_window_before_details_arrive() {
    let mut t = Translator::new("s", PathBuf::from("/w"), false);
    t.on_message(&json!({"type":"assistant", "message":{
        "model":"claude-opus-5-5", "usage":{"input_tokens":405177}
    }}));
    t.set_context_settings(context::Settings::parse(
        &json!({"effective":{"modelSettings":{"claude-opus-5-5":{"autoCompactWindow":400000}}}}),
        None,
        &[],
    ));
    let out = t.on_result(&json!({"modelUsage":{"claude-opus-5-5":{"contextWindow":1000000}}}));
    let usage = crate::config::usage_of(&out[0].update).expect("usage");
    assert_eq!((usage.used, usage.size), (405177, 1000000));
    assert_eq!(usage.context.expect("model context").auto_compact_window, Some(400000));
}

#[test]
fn context_sources_are_session_specific_and_do_not_guess_unknown_caps() {
    let settings = json!({
        "effective": {
            "autoCompactWindow": 500000,
            "modelSettings": {"opus": {"autoCompactWindow":400000}}
        }
    });
    let args = ["--autocompact".to_owned(), "350".to_owned()];
    let size = |model: &str, env: Option<&str>, flags: &[String], ceiling: u32| {
        context::Settings::parse(&settings, env, flags).for_model(model, ceiling).auto_compact_window
    };
    assert_eq!(size("opus", Some("250k"), &args, 1_000_000), Some(250_000));
    assert_eq!(size("opus", Some("invalid"), &args, 1_000_000), Some(350_000));
    assert_eq!(size("opus[1m]", None, &[], 1_000_000), Some(400_000));
    assert_eq!(size("sonnet", None, &[], 1_000_000), Some(500_000));
    assert_eq!(size("opus", Some("1M"), &[], 200_000), Some(200_000));
    let mut other = context::Settings::default();
    assert_eq!(other.for_model("opus", 1_000_000).auto_compact_window, None);
    assert!(
        other
            .snapshot(&json!({"model":"other","totalTokens":1,"rawMaxTokens":400000,"categories":[]}), "opus", 1000000)
            .is_none()
    );
    assert!(
        other
            .snapshot(&json!({"model":"opus","totalTokens":-1,"rawMaxTokens":400000,"categories":[]}), "opus", 1000000)
            .is_none()
    );
    assert_eq!(other.for_model("opus", 1_000_000).auto_compact_window, None);
}

#[test]
fn live_context_uses_the_resolved_budget_and_only_counted_categories() {
    let mut settings = context::Settings::parse(&json!({"effective":{"autoCompactWindow":500000}}), None, &[]);
    let report = json!({
        "model":"opus", "totalTokens":188400, "rawMaxTokens":400000, "maxTokens":367000,
        "isAutoCompactEnabled":true, "autoCompactThreshold":367000,
        "categories":[
            {"kind":"used","name":"Messages","tokens":180000},
            {"kind":"used","name":"MCP tools","tokens":8400},
            {"kind":"deferred","name":"MCP tools (deferred)","tokens":223600},
            {"kind":"buffer","name":"Autocompact buffer","tokens":33000},
            {"kind":"free","name":"Free space","tokens":178600},
            {"kind":"used","name":"Broken","tokens":-1}
        ],
        "mcpTools":[{"name":"search","tokens":8400},{"name":"later","tokens":223600,"isLoaded":false}],
        "memoryFiles":[{"type":"User","path":"/private/home/CLAUDE.md","tokens":22}]
    });
    let update = settings.snapshot(&report, "opus", 1000000).expect("context snapshot");
    assert_eq!(update["breakdown"], json!({"Messages":180000,"MCP tools":8400}));
    let usage = crate::config::usage_of(&update).expect("usage");
    let info = usage.context.expect("details");
    assert_eq!((usage.used, usage.size), (188400, 1000000));
    assert_eq!(info.auto_compact_window, Some(400000));
    assert_eq!(info.auto_compact_threshold, Some(367000));
    assert_eq!(info.buffer, Some(33000));
    assert_eq!(info.deferred.expect("deferred tools")["MCP tools"], 223600);
    assert_eq!(info.details.expect("group details")["MCP tools (deferred)"]["later"], 223600);
    assert!(!update.to_string().contains("/private/home"));
    assert_eq!(settings.for_model("opus", 1000000).auto_compact_window, Some(400000));
    assert_eq!(settings.for_model("sonnet", 1000000).auto_compact_window, Some(500000));
    let mut disabled = report;
    disabled["isAutoCompactEnabled"] = json!(false);
    let update = settings.snapshot(&disabled, "opus", 1000000).expect("disabled");
    assert!(update["context"]["autoCompactWindow"].is_null());
    assert!(update["context"]["autoCompactThreshold"].is_null());
}

#[tokio::test(flavor = "multi_thread")]
async fn context_asks_once_for_a_local_summary_on_a_supported_session() {
    let mut processes = load_fixture("simple");
    let one = processes.first_mut().expect("one live process");
    one.push(Frame::Shim(json!({"type": "control_request", "request_id": "ctx_probe",
        "request":{"subtype":"get_context_usage","detail":"summary"}})));
    one.push(Frame::Cli(json!({"type":"control_response", "response":{"subtype":"success","request_id":"ctx_probe",
        "response":{"model":"claude-haiku-5-5","rawMaxTokens":400000,"totalTokens":405177,"isAutoCompactEnabled":true,
            "categories":[{"name":"Messages","kind":"used","tokens":405177}]}
    }})));
    let cli = Arc::new(Replay {
        processes: Mutex::new(processes.into()),
        sent: Arc::default(),
        launched: Mutex::default(),
        errors: Arc::default(),
    });
    let config = tempfile::tempdir().expect("config");
    let h = Harness::connect(
        cli.clone(),
        config.path().into(),
        config.path().join("pending"),
        config.path().into(),
        Vec::new(),
    )
    .await;
    let (_, session) = simple(&h).await;
    tokio::time::timeout(Duration::from_secs(4), async {
        while !h.updates(&session, "usage_update").iter().any(|v| v["context"]["autoCompactWindow"] == 400000) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("received summary");
    assert!(cli.errors.lock().is_empty());
    let sent = cli.sent.lock();
    let requests: Vec<_> = sent[0].iter().filter(|v| v["request"]["subtype"] == "get_context_usage").collect();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0]["request"]["detail"], "summary");
    assert_eq!(sent[0].iter().filter(|v| v["type"] == "user").count(), 1);
    let updates = h.updates(&session, "usage_update");
    let last = updates.last().expect("updated usage");
    assert_eq!(last["breakdown"], json!({"Messages":405177}));
    assert_eq!(last["cost"]["currency"], "USD");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_completed_turn_without_context_can_still_supply_missing_plan_windows() {
    let mut processes = load_fixture("simple");
    let one = processes.first_mut().expect("one live process");
    // A successful turn with no token counters and no rate_limit_event.
    one.retain(|frame| {
        !matches!(frame, Frame::Cli(msg)
        if matches!(msg["type"].as_str(), Some("assistant" | "stream_event" | "rate_limit_event")))
    });
    one.push(Frame::Shim(json!({"type":"control_request","request_id":"quota_probe",
        "request":{"subtype":"get_usage","skip_behaviors":true}})));
    one.push(Frame::Cli(json!({"type":"control_response","response":{
        "subtype":"success","request_id":"quota_probe","response":{
            "rate_limits_available":true,
            "rate_limits":{"five_hour":{"utilization":12.5},"seven_day":{"utilization":24.5}}
        }
    }})));
    let cli = Arc::new(Replay {
        processes: Mutex::new(processes.into()),
        sent: Arc::default(),
        launched: Mutex::default(),
        errors: Arc::default(),
    });
    let config = tempfile::tempdir().expect("config");
    let h = Harness::connect(
        cli.clone(),
        config.path().into(),
        config.path().join("pending"),
        config.path().into(),
        Vec::new(),
    )
    .await;
    let (_, session) = simple(&h).await;
    tokio::time::timeout(Duration::from_secs(4), async {
        while h.updates(&session, crate::LIMITS_UPDATE).is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("received account windows");
    assert!(cli.errors.lock().is_empty());
    assert!(h.updates(&session, "usage_update").is_empty());
    let windows = crate::config::limits_of(&h.updates(&session, crate::LIMITS_UPDATE)[0]);
    assert_eq!(windows.len(), 2);
    let sent = cli.sent.lock();
    let lookups: Vec<_> = sent[0].iter().filter(|v| v["request"]["subtype"] == "get_usage").collect();
    assert_eq!(lookups.len(), 1);
    assert_eq!(lookups[0]["request"]["skip_behaviors"], true);
    assert!(!sent[0].iter().any(|v| v["request"]["subtype"] == "get_context_usage"));
    assert_eq!(sent[0].iter().filter(|v| v["type"] == "user").count(), 1);
}

#[test]
fn a_structured_context_command_survives_cost_updates_but_not_new_token_reports() {
    let mut t = Translator::new("s", PathBuf::from("/w"), false);
    let assistant = json!({"type":"assistant", "message":{"model":"opus", "usage":{"input_tokens":99}}});
    t.on_message(&assistant);
    t.on_result(&json!({"modelUsage":{"opus":{"contextWindow":1000000}}}));
    t.on_message(&json!({"type":"assistant", "message":{"model":"<synthetic>"}, "context_usage":{
        "model":"opus[1m]", "total_tokens":100, "raw_max_tokens":400000,
        "categories":[{"kind":"used","name":"Messages","tokens":100}]
    }}));
    let fresh = t.on_result(&json!({"total_cost_usd":0.01}));
    assert_eq!(fresh[0].update["used"], 100);
    assert_eq!(fresh[0].update["breakdown"]["Messages"], 100);
    assert_eq!(fresh[0].update["cost"]["amount"], 0.01);
    let next = t.on_message(&assistant);
    assert_eq!(next[0].update["used"], 99);
    assert!(next[0].update["breakdown"]["Messages"].is_null());
    assert_eq!(next[0].update["context"]["autoCompactWindow"], 400_000);
}

#[test]
fn pending_starts_round_trip() {
    for s in [
        Start::New { id: "a".into() },
        Start::Resume { id: "a".into(), at: Some("u".into()) },
        Start::Fork { from: "a".into(), id: "b".into(), at: None },
    ] {
        assert_eq!(start_from_json(&start_json(&s)), Some(s));
    }
}

#[test]
fn api_retries_are_announced() {
    let mut t = Translator::new("s", PathBuf::from("/w"), true);
    let out = t.on_message(&json!({"type": "system", "subtype": "api_retry", "attempt": 3, "max_retries": 10,
        "retry_delay_ms": 4000, "error_status": null, "error": "Connection error."}));
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].session, "s");
    assert_eq!(
        out[0].update,
        json!({"sessionUpdate": crate::RETRY_UPDATE, "attempt": 3, "maxRetries": 10, "retryDelayMs": 4000,
            "error": "Connection error."})
    );
}

#[test]
fn background_tasks_are_announced_wholesale() {
    let mut t = Translator::new("s", PathBuf::from("/w"), true);
    let tasks = json!([{"task_id": "bsh1", "task_type": "local_bash", "description": "sleep 900"}]);
    let out = t.on_message(&json!({"type": "system", "subtype": "background_tasks_changed", "tasks": tasks}));
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].session, "s");
    assert_eq!(out[0].update, json!({"sessionUpdate": crate::BACKGROUND_TASKS_UPDATE, "tasks": tasks}));
    // The list is replaced with every report: an empty one says every task is done.
    let out = t.on_message(&json!({"type": "system", "subtype": "background_tasks_changed", "tasks": []}));
    assert_eq!(out[0].update, json!({"sessionUpdate": crate::BACKGROUND_TASKS_UPDATE, "tasks": []}));
}

#[test]
fn streamed_text_is_not_sent_twice() {
    let mut t = Translator::new("s", PathBuf::from("/w"), true);
    let se = |event: Value| json!({"type": "stream_event", "parent_tool_use_id": null, "event": event});
    let mut out = Vec::new();
    out.extend(t.on_message(&se(
        json!({"type": "message_start", "message": {"id": "m1", "model": "x", "usage": {"input_tokens": 10}}}),
    )));
    out.extend(t.on_message(&se(
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
    )));
    out.extend(t.on_message(&se(
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "hm"}}),
    )));
    out.extend(t.on_message(&se(
        json!({"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}}),
    )));
    out.extend(t.on_message(&se(
        json!({"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": "Hel"}}),
    )));
    // The whole message: its thinking, then its text (one more piece than streamed).
    let whole = |content: Value| {
        json!({"type": "assistant", "parent_tool_use_id": null,
        "message": {"id": "m1", "model": "x", "content": content, "usage": {"input_tokens": 10, "output_tokens": 5}}})
    };
    out.extend(t.on_message(&whole(json!([{"type": "thinking", "thinking": "hm"}]))));
    out.extend(t.on_message(&whole(json!([{"type": "text", "text": "Hello"}]))));
    let texts: Vec<(&str, &str)> = out
        .iter()
        .filter_map(|u| Some((u.update["sessionUpdate"].as_str()?, u.update["content"]["text"].as_str()?)))
        .collect();
    assert_eq!(texts, [("agent_thought_chunk", "hm"), ("agent_message_chunk", "Hel"), ("agent_message_chunk", "lo")]);
    // Usage needs the window, which a result reports.
    let usage = t.on_result(&json!({"modelUsage": {"x": {"contextWindow": 1000}}}));
    assert_eq!(usage[0].update["used"], 15);
    assert_eq!(usage[0].update["size"], 1000);
    assert_eq!(usage[0].update["breakdown"], json!({"Input":10,"Output":5}));
}

#[test]
fn rate_limits_and_cost() {
    let mut t = Translator::new("s", PathBuf::from("/w"), false);
    let future = (crate::now_ms() / 1000.0).floor() + 3600.0;
    let info = json!({"status": "allowed", "rateLimitType": "five_hour", "unifiedWindows": {
        "five_hour": {"utilization": 0.19, "resetsAt": future, "status": "allowed"},
        "seven_day": {"utilization": 0.09, "resetsAt": future + 60.0, "status": "allowed"},
    }});
    let limits = t.on_rate_limit(&info).unwrap();
    assert_eq!(limits.session, "s");
    assert_eq!(limits.update["sessionUpdate"], crate::LIMITS_UPDATE);
    let windows: Vec<(&str, i64, f64)> = limits.update["limits"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| {
            (
                l["window"].as_str().unwrap(),
                l["usedPercent"].as_f64().unwrap().round() as i64,
                l["resetsMs"].as_f64().unwrap(),
            )
        })
        .collect();
    assert_eq!(windows, [("five_hour", 19, future * 1000.0), ("seven_day", 9, (future + 60.0) * 1000.0)]);
    // Older versions report the window that applies, alone.
    let mut t = Translator::new("s", PathBuf::from("/w"), false);
    let single = t.on_rate_limit(&json!({"rateLimitType": "seven_day", "utilization": 0.5})).unwrap();
    assert_eq!(single.update["limits"], json!([{"window": "seven_day", "usedPercent": 50.0, "resetsMs": null}]));
    assert_eq!(t.on_rate_limit(&json!({"status": "allowed", "resetsAt": 100})), None, "no utilization, no update");

    t.used = Some(10);
    let usage = t.on_result(&json!({"total_cost_usd": 0.5, "modelUsage": {"x": {"contextWindow": 1000}}}));
    assert_eq!(usage[0].update["cost"], json!({"amount": 0.5, "currency": "USD"}));
}

#[test]
fn task_events_without_a_prior_agent_tool_still_produce_a_scoped_child() {
    let mut t = Translator::new("root", PathBuf::from("/w"), true);
    let launch = t.on_message(&json!({"type":"system","subtype":"task_started","task_type":"local_agent",
        "task_id":"task1","tool_use_id":"tool1","description":"Review"}));
    assert_eq!(launch[0].session, "root");
    assert_eq!(launch[0].update["sessionId"], "tool1");
    assert_eq!(t.agent_of("tool1").as_deref(), Some("task1"));
    assert!(t.agent_of("root").is_none());
    for (task, tool) in [("other", "tool2"), ("task1", "tool2"), ("other", "tool1")] {
        t.on_message(&json!({"type":"system","subtype":"task_started","task_type":"local_agent",
            "task_id":task,"tool_use_id":tool}));
    }
    assert_eq!(t.agent_of("tool1").as_deref(), Some("task1"));
    assert_eq!(t.agent_of("tool2").as_deref(), Some("other"));
    let done =
        t.on_message(&json!({"type":"system","subtype":"task_notification","task_id":"task1","status":"stopped"}));
    assert_eq!(done[0].update["state"]["stopReason"], "cancelled");
    assert!(t.agent_of("tool1").is_none());
    assert!(
        t.on_message(&json!({"type":"system","subtype":"task_started","task_type":"local_bash",
        "task_id":"shell","tool_use_id":"shell1"}))
            .is_empty()
    );
}

#[test]
fn tool_calls_plans_and_subagents() {
    let mut t = Translator::new("s", PathBuf::from("/w"), true);
    let assistant = |parent: Value, content: Value| json!({"type": "assistant", "parent_tool_use_id": parent, "message": {"id": "m", "model": "x", "content": content}});
    let user = |parent: Value, content: Value, structured: Value| json!({"type": "user", "parent_tool_use_id": parent, "message": {"role": "user", "content": content}, "tool_use_result": structured});
    let todo = t.on_message(&assistant(
        Value::Null,
        json!([{"type": "tool_use", "id": "td", "name": "TodoWrite", "input": {"todos": [{"content": "a", "status": "pending"}]}}]),
    ));
    assert_eq!(todo[0].update["sessionUpdate"], "plan");
    let launch = t.on_message(&assistant(
        Value::Null,
        json!([{"type": "tool_use", "id": "ag", "name": "Agent", "input": {"description": "Look", "subagent_type": "Explore", "prompt": "find it"}}]),
    ));
    let kinds: Vec<(&str, &str)> =
        launch.iter().map(|u| (u.session.as_str(), u.update["sessionUpdate"].as_str().unwrap())).collect();
    assert_eq!(kinds, [("s", "subagent_update"), ("s", "session_message"), ("ag", "session_message")]);
    t.on_message(&json!({"type": "system", "subtype": "task_started", "task_id": "a1", "tool_use_id": "ag", "task_type": "local_agent"}));
    assert_eq!(t.session_of_agent(Some("a1")), "ag");
    assert_eq!(t.agent_of("ag").as_deref(), Some("a1"));
    // The subagent's own tool call goes to its session.
    let inner = t.on_message(&assistant(
        json!("ag"),
        json!([{"type": "tool_use", "id": "b1", "name": "Bash", "input": {"command": "ls"}}]),
    ));
    assert_eq!((inner[0].session.as_str(), inner[0].update["sessionUpdate"].as_str()), ("ag", Some("tool_call")));
    let done = t.on_message(&user(
        json!("ag"),
        json!([{"type": "tool_result", "tool_use_id": "b1", "content": "x"}]),
        json!({"stdout": "x", "stderr": ""}),
    ));
    assert_eq!(done[0].update["status"], "completed");
    t.on_message(&assistant(json!("ag"), json!([{"type": "text", "text": "It is x"}])));
    // Launched in the background: it reports in a task notification.
    let launched = t.on_message(&user(
        Value::Null,
        json!([{"type": "tool_result", "tool_use_id": "ag", "content": "Async agent launched"}]),
        json!({"status": "async_launched"}),
    ));
    assert!(launched.is_empty());
    let finished = t.on_message(
        &json!({"type": "system", "subtype": "task_notification", "tool_use_id": "ag", "status": "completed"}),
    );
    assert_eq!(finished[0].update["state"], json!({"state": "idle", "stopReason": "end_turn"}));
    assert_eq!(finished[1].update["content"][0]["text"], "It is x");
    assert_eq!(finished[1].update["senderSessionId"], "ag");
}

#[tokio::test]
async fn questions_go_out_as_one_request() {
    let questions = json!([
        {"header": "Files", "question": "Where should they live?", "multiSelect": false,
         "options": [{"label": "Local", "description": "Kept out of git"}, {"label": "Committed", "description": "In the repo"}]},
        {"header": "Checks", "question": "Which checks?", "multiSelect": true,
         "options": [{"label": "Lint", "description": ""}, {"label": "Tests", "description": ""}]},
    ]);
    let input = json!({ "questions": questions });
    let asked = std::sync::Mutex::new(Vec::new());
    let reply = json!({"Where should they live?": ["Local"], "Which checks?": ["Lint", "Tests"]}).to_string();
    let answers = json!({"Where should they live?": "Local", "Which checks?": "Lint, Tests"});
    let result = ask_questions(&input, &json!({"toolCallId": "t"}), |call, options| {
        asked.lock().unwrap().push((call, options));
        let reply = reply.clone();
        async move { Some(reply) }
    })
    .await;
    assert_eq!(result, Some(answers));
    let asked = asked.into_inner().unwrap();
    assert_eq!(asked.len(), 1);
    let (call, options) = &asked[0];
    assert_eq!(call["title"], "Where should they live?");
    assert_eq!(call["_meta"]["questions"], questions);
    assert_eq!(options[0]["optionId"], "reject");
}

#[tokio::test]
async fn answers_keep_claude_codes_format_with_other_text() {
    let input = json!({"questions": [
        {"question": "Which cache?", "multiSelect": false, "options": [{"label": "Redis"}, {"label": "None"}]},
        {"question": "Which checks?", "multiSelect": true, "options": [{"label": "Lint"}, {"label": "Tests"}]},
        {"question": "Which stores?", "multiSelect": true, "options": [{"label": "Disk"}, {"label": "S3"}]},
    ]});
    let reply = json!({
        "Which cache?": ["Memcached, for now"],
        "Which checks?": ["Lint", "Tests"],
        "Which stores?": ["Disk", "Redis, not Memcached", "a \"cold\" tier"],
    })
    .to_string();
    let result = ask_questions(&input, &json!({}), |_, _| {
        let reply = reply.clone();
        async move { Some(reply) }
    })
    .await;
    assert_eq!(
        result,
        Some(json!({
            "Which cache?": "Memcached, for now",
            "Which checks?": "Lint, Tests",
            "Which stores?": "Disk, \"Redis, not Memcached\", \"a \\\"cold\\\" tier\"",
        }))
    );
}

#[tokio::test]
async fn skipped_questions_have_no_answers() {
    let input = json!({"questions": [{"question": "Which?", "options": [{"label": "A"}]}]});
    let skipped = ask_questions(&input, &json!({}), |_, _| async { Some("reject".to_owned()) }).await;
    assert_eq!(skipped, None);
    let cancelled = ask_questions(&input, &json!({}), |_, _| async { None }).await;
    assert_eq!(cancelled, None);
}

#[test]
fn mcp_servers_become_an_mcp_config() {
    assert_eq!(mcp_config(&json!({ "mcpServers": [] })), None);
    assert_eq!(mcp_config(&json!({})), None);
    let config = mcp_config(&json!({ "mcpServers": [
        { "type": "http", "name": "omniterm", "url": "http://127.0.0.1:1/mcp",
          "headers": [{ "name": "Authorization", "value": "Bearer t" }] },
        { "name": "local", "command": "srv", "args": ["-x"], "env": [{ "name": "K", "value": "V" }] },
    ] }))
    .unwrap();
    let v: Value = serde_json::from_str(&config).unwrap();
    assert_eq!(
        v["mcpServers"]["omniterm"],
        json!({ "type": "http", "url": "http://127.0.0.1:1/mcp", "headers": { "Authorization": "Bearer t" } })
    );
    assert_eq!(v["mcpServers"]["local"], json!({ "command": "srv", "args": ["-x"], "env": { "K": "V" } }));

    let path = write_mcp_config(&config).unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), config);
    #[cfg(unix)]
    assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&path).unwrap().permissions()) & 0o077, 0);
    let kept = path.to_path_buf();
    drop(path);
    assert!(!kept.exists());
}

#[test]
fn shell_runs_keep_the_exact_tool_identity_and_command() {
    let mut t = Translator::new("s", PathBuf::from("/w"), true);
    t.on_message(&json!({"type": "assistant", "message": {"id":"m","model":"x","content":[
        {"type":"tool_use","id":"call","name":"Bash","input":{"command":"echo hello\necho bye"}}
    ]}}));
    t.on_message(&json!({"type":"system","subtype":"task_started","task_type":"local_bash",
        "task_id":"run","tool_use_id":"call"}));
    let out = t.on_message(&json!({"type":"system","subtype":"background_tasks_changed",
        "tasks":[{"task_id":"other","task_type":"local_bash"},{"task_id":"run","task_type":"local_bash"}]}));
    let tasks = &out[0].update["tasks"];
    assert!(tasks[0].get("tool_use_id").is_none());
    assert_eq!(tasks[1]["tool_use_id"], "call");
    assert_eq!(tasks[1]["command"], "echo hello\necho bye");
}

#[test]
fn partial_claude_quota_updates_are_scoped_to_one_session() {
    let mut t = Translator::new("a", PathBuf::from("/w"), false);
    let mut other = Translator::new("b", PathBuf::from("/w"), false);
    let future = (crate::now_ms() / 1000.0).floor() + 3600.0;
    let event = |window: &str, used: f64| {
        json!({
            "type":"rate_limit_event", "session_id":"a", "rate_limit_info":{
                "status":"allowed", "rateLimitType":window, "utilization":used, "resetsAt":future
            }
        })
    };
    let first = event("five_hour", 0.31);
    let second = event("seven_day", 0.32);
    t.on_rate_limit(&first["rate_limit_info"]).unwrap();
    let both = t.on_rate_limit(&second["rate_limit_info"]).unwrap();
    let parsed = crate::config::limits_of(&both.update);
    assert_eq!(parsed.len(), 2);
    assert!(parsed.iter().any(|l| l.window == "five_hour" && l.used_percent == 31.0));
    assert!(parsed.iter().any(|l| l.window == "seven_day" && l.used_percent == 32.0));
    let single = other.on_rate_limit(&second["rate_limit_info"]).unwrap();
    assert_eq!(crate::config::limits_of(&single.update).len(), 1);
    let snapshot = json!({"unifiedWindows":{"five_hour":{"utilization":0.0, "resetsAt":future}}});
    let fresh = t.on_rate_limit(&snapshot).unwrap();
    assert_eq!(crate::config::limits_of(&fresh.update).len(), 1);
}

#[test]
fn structured_usage_only_fills_missing_windows_with_valid_percentages() {
    let mut t = Translator::new("s", PathBuf::from("/w"), false);
    assert!(t.needs_usage());
    let response = json!({
        "rate_limits_available": true, "rate_limits": {
            "five_hour": {"utilization": 100, "utilization_precise": 99.9, "resets_at":"2099-01-01T00:00:00Z"},
            "seven_day": {"utilization": 0.5, "resets_at":"2099-01-02T01:00:00+01:00"}
        }
    });
    let update = t.on_account_usage(&response).unwrap();
    let limits = crate::config::limits_of(&update.update);
    assert_eq!(limits.len(), 2);
    assert_eq!(limits[0].used_percent, 100.0);
    assert_eq!(limits[0].resets_ms, Some(4_070_908_800_000.0));
    assert_eq!(limits[1].used_percent, 0.5);
    assert_eq!(limits[1].resets_ms, Some(4_070_995_200_000.0));
    assert!(t.needs_usage(), "a supplemental snapshot must not disable future refreshes");
    assert!(t.on_account_usage(&response).is_none());
    let mut latest = response.clone();
    latest["rate_limits"]["seven_day"]["utilization"] = json!(45);
    let refreshed = t.on_account_usage(&latest).unwrap();
    assert_eq!(crate::config::limits_of(&refreshed.update)[1].used_percent, 45.0);

    let mut other = Translator::new("other", PathBuf::from("/w"), false);
    assert!(other.on_account_usage(&json!({"rate_limits_available":false,"rate_limits":null})).is_none());
    assert!(
        other
            .on_account_usage(&json!({"rate_limits_available":true, "rate_limits":{
                "five_hour":{"utilization":2.5,"resets_at":"bad timestamp"},
                "seven_day":{"utilization":100,"resets_at":"2000-01-01T00:00:00Z"},
            }}))
            .is_none()
    );
    assert!(other.needs_usage());
    assert!(other.on_rate_limit(&json!({"rateLimitType":"five_hour","utilization":1.1})).is_none());
    let fresh = json!({"rateLimitType":"five_hour","utilization":0.0,"resetsAt":4_070_908_800_u64});
    other.on_rate_limit(&fresh).unwrap();
    let supplemental = other.on_account_usage(&response).unwrap();
    assert_eq!(crate::config::limits_of(&supplemental.update)[0].used_percent, 0.0);
    assert!(other.needs_usage());
    let live = other.on_rate_limit(&json!({"rateLimitType":"seven_day","utilization":0.8})).unwrap();
    assert_eq!(crate::config::limits_of(&live.update)[1].used_percent, 80.0);
    assert!(!other.needs_usage(), "live readings take precedence over fallback snapshots");
    assert!(other.on_account_usage(&response).is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn retained_shim_cannot_relaunch_a_rebound_profile_for_a_config_change() {
    use crate::{chat_profiles, provider::builtin_spec};
    use std::sync::atomic::AtomicUsize;

    #[derive(Default)]
    struct CountLaunches(AtomicUsize);
    impl Cli for CountLaunches {
        fn launch(&self, _: &Launch, _: OnStderr) -> std::io::Result<cli::CliIo> {
            self.0.fetch_add(1, Ordering::Relaxed);
            Err(std::io::Error::other("fixture launch, never a real CLI"))
        }
    }

    let home = tempfile::tempdir().unwrap();
    let root = home.path();
    let path = root.join(".claude-work");
    std::fs::create_dir(&path).unwrap();
    let mut spec = builtin_spec("claude").unwrap();
    let profile = chat_profiles::named(&spec, Some(root), false).remove(0).public;
    let proof = Some(profile.profile_binding_key.as_str());
    let (_, _, env) = chat_profiles::bind(&spec, Some(root), Some(&profile.profile_id), proof, false).unwrap();
    chat_profiles::apply(&mut spec, Some(root), &profile.profile_id, proof, &env, false).unwrap();

    let cli = Arc::new(CountLaunches::default());
    let shim = Shim::new(
        Config {
            program: spec.command,
            args: spec.args,
            env: spec.env,
            profile_launch_binding: spec.profile_launch_binding,
            config_dir: Some(path.clone()),
            pending_dir: root.join("pending"),
            cwd: root.to_path_buf(),
            suggest: Arc::new(|| true),
        },
        cli.clone(),
        Arc::new(|_| {}),
    );
    let cwd = root.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let id = "saved-test-session";
        // Retained protocol session; no active CLI child (e.g. it exited while idle).
        shim.add_session(id, cwd, Start::New { id: id.to_owned() }, false, None);
        let try_setting = || {
            shim.handle(
                "session/set_config_option",
                json!({"sessionId": id, "configId": settings::MODEL, "value": "haiku"}),
            )
        };
        assert!(try_setting().unwrap_err().1.contains("fixture launch"));
        assert_eq!(cli.0.load(Ordering::Relaxed), 1);

        // Physical replacement at the same path: keep the old object held at another
        // name so its filesystem ID cannot be reused by the new directory during the test.
        std::fs::rename(&path, path.with_file_name("old-directory")).unwrap();
        assert!(try_setting().unwrap_err().1.contains("chat profile is no longer available"));
        std::fs::create_dir(&path).unwrap();
        assert!(try_setting().unwrap_err().1.contains("chat profile is no longer available"));
        assert_eq!(cli.0.load(Ordering::Relaxed), 1, "config must never start the replacement account");
    })
    .await
    .unwrap();
}

#[test]
fn ultracode_requires_independent_workflows_and_an_eligible_model() {
    // Inspect real (sanitized) recorded shape without running the fixture recorder.
    let recorded = load_fixture("simple");
    let reports: Vec<_> = recorded[0]
        .iter()
        .filter_map(|frame| match frame {
            Frame::Cli(v) => v.pointer("/response/response"),
            _ => None,
        })
        .collect();
    let init = reports.iter().find(|v| v.get("models").is_some()).expect("recorded initialize");
    let report = reports.iter().find(|v| v.get("applied").is_some()).expect("recorded settings");
    let mut settings = Settings::from_cli(init, report);
    assert_eq!(settings.ultracode, Some(false));
    assert!(settings.valid(ULTRACODE, "on") && settings.valid(ULTRACODE, "off"));
    assert!(!settings.valid(settings::EFFORT, "ultracode"));
    settings.set_model("claude-haiku-4-5-20251001");
    settings.refresh_ultracode(report);
    assert!(!settings.valid(ULTRACODE, "on"));

    let mut init = (*init).clone();
    for version in [json!("2.1.283"), json!("2.1.284-beta"), Value::Null] {
        init["claude_code_version"] = version;
        assert_eq!(Settings::from_cli(&init, report).ultracode, None);
    }
    init["claude_code_version"] = json!("2.1.284");
    let mut report = (*report).clone();
    report["applied"]["ultracodeRequested"] = json!(true);
    assert_eq!(Settings::from_cli(&init, &report).ultracode, Some(true), "requested, not running");
    let options = Settings::from_cli(&init, &report).options();
    let flag =
        options.as_array().expect("config options").iter().find(|o| o["id"] == ULTRACODE).expect("Ultracode option");
    assert_eq!(flag["currentValue"], "on");
    assert!(flag["description"].as_str().expect("pending explanation").contains("not applied"));
    for (group, key, value) in [
        ("effective", "disableWorkflows", json!(true)),
        ("effective", "enableWorkflows", json!(false)),
        ("applied", "ultracodeAvailable", json!(false)),
        ("applied", "model", Value::Null),
        ("applied", "ultracodeAvailable", Value::Null),
        ("applied", "ultracodeRequested", Value::Null),
    ] {
        let mut blocked = report.clone();
        blocked[group][key] = value;
        assert_eq!(Settings::from_cli(&init, &blocked).ultracode, None);
    }
}

#[tokio::test]
async fn ultracode_uses_only_the_live_session_flag_and_respects_denial() {
    let settings = |available, requested| {
        json!({
            "applied":{"model":"example","effort":"low","ultracodeAvailable":available,"ultracodeRequested":requested},
        })
    };
    let mut frames = Vec::new();
    let mut exchange = |id: &str, subtype: &str, reply: Value| {
        frames.push(Frame::Shim(json!({"type":"control_request","request_id":id,"request":{"subtype":subtype}})));
        let result = if reply.is_null() {
            json!({"subtype":"error","request_id":id,"error":"Policy rejected update"})
        } else {
            json!({"subtype":"success","request_id":id,"response":reply})
        };
        frames.push(Frame::Cli(json!({"type":"control_response","response":result})));
    };
    exchange(
        "init-id",
        "initialize",
        json!({
            "claude_code_version":"2.1.284",
            "models":[{"value":"example","supportsEffort":true,"supportedEffortLevels":["low","xhigh","ultracode"]}],
        }),
    );
    exchange("lookup-id", "get_settings", settings(true, false));
    exchange("check-a", "get_settings", settings(true, false));
    exchange("flag-a", "apply_flag_settings", json!({}));
    exchange("read-a", "get_settings", settings(true, true));
    exchange("check-b", "get_settings", settings(true, true));
    exchange("flag-b", "apply_flag_settings", json!({}));
    exchange("read-b", "get_settings", settings(true, false));
    exchange("check-c", "get_settings", settings(true, false));
    exchange("flag-c", "apply_flag_settings", Value::Null);
    exchange("check-d", "get_settings", settings(true, false));
    exchange("flag-d", "apply_flag_settings", json!({}));
    exchange("read-d", "get_settings", settings(true, false));
    exchange("check-e", "get_settings", settings(false, false));
    let cli = Arc::new(Replay {
        processes: Mutex::new(VecDeque::from([frames])),
        sent: Arc::default(),
        launched: Mutex::default(),
        errors: Arc::default(),
    });
    let dir = tempfile::tempdir().expect("inert session dir");
    let shim = Shim::new(
        Config {
            program: "inert-provider".into(),
            args: Vec::new(),
            env: Vec::new(),
            profile_launch_binding: None,
            config_dir: None,
            pending_dir: dir.path().join("pending"),
            cwd: dir.path().into(),
            suggest: Arc::new(|| true),
        },
        cli.clone(),
        Arc::new(|_| {}),
    );
    let session = shim.add_session("id", dir.path().into(), Start::New { id: "id".into() }, false, None);
    assert!(session.set(ULTRACODE, "on").await.is_err(), "no launch for a detached setting");
    assert!(cli.launched.lock().is_empty());
    session.ensure().await.expect("replay setup");
    assert!(session.set(settings::EFFORT, "ultracode").await.is_err());
    session.set(ULTRACODE, "on").await.expect("enable request");
    assert_eq!(session.st.lock().settings.ultracode, Some(true));
    session.set(ULTRACODE, "off").await.expect("disable request");
    assert_eq!(session.st.lock().settings.ultracode, Some(false));
    assert!(session.set(ULTRACODE, "on").await.expect_err("denial").contains("Policy"));
    assert_eq!(session.st.lock().settings.ultracode, Some(false));
    assert!(session.set(ULTRACODE, "on").await.expect_err("unconfirmed").contains("did not confirm"));
    assert_eq!(session.st.lock().settings.ultracode, Some(false));
    assert!(session.set(ULTRACODE, "on").await.expect_err("unavailable").contains("not available"));
    assert_eq!(session.st.lock().settings.ultracode, None);
    assert_eq!(session.st.lock().settings.effort, "low");
    assert!(session.st.lock().chosen.is_empty(), "do not replay across processes");
    assert!(cli.errors.lock().is_empty());
    let requests: Vec<_> = cli.sent.lock()[0]
        .iter()
        .filter(|v| v["request"]["subtype"] == "apply_flag_settings")
        .map(|v| v["request"]["settings"].clone())
        .collect();
    assert_eq!(
        requests,
        [json!({"ultracode":true}), json!({"ultracode":false}), json!({"ultracode":true}), json!({"ultracode":true})]
    );
    session.stop();
}

#[test]
fn prompt_suggestions_are_passed_on_and_malformed_ones_dropped() {
    let mut t = Translator::new("root", PathBuf::from("/p"), true);
    let out = t.on_message(&json!({"type": "prompt_suggestion", "suggestion": " run the tests\n",
        "uuid": "u", "session_id": "cli-session"}));
    assert_eq!(
        out,
        [Update {
            session: "root".into(),
            update: json!({"sessionUpdate": crate::SUGGESTION_UPDATE, "suggestion": "run the tests"}),
        }]
    );
    for suggestion in [json!(null), json!(""), json!("  \n"), json!(7), json!(["run"]), json!({"text": "run"})] {
        let msg = json!({"type": "prompt_suggestion", "suggestion": suggestion});
        assert!(t.on_message(&msg).is_empty(), "{msg}");
    }
    assert!(t.on_message(&json!({"type": "prompt_suggestion"})).is_empty());
}

/// A CLI that knows `--prompt-suggestions`, playing a recording.
struct Suggesting(Arc<Replay>);

impl Cli for Suggesting {
    fn supports(&self, _: &str, flag: &str) -> bool {
        flag == "--prompt-suggestions"
    }

    fn launch(&self, launch: &Launch, on_stderr: OnStderr) -> std::io::Result<cli::CliIo> {
        self.0.launch(launch, on_stderr)
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn prompt_suggestions_are_asked_for_only_from_a_cli_that_knows_the_flag() {
    for supported in [true, false] {
        // The recorded start of a session, then the message that follows a turn.
        let mut process = load_fixture("simple").remove(0);
        process.truncate(5);
        process.push(Frame::Cli(json!({"type": "prompt_suggestion", "suggestion": "run the tests"})));
        let replay = Arc::new(Replay {
            processes: Mutex::new(VecDeque::from([process])),
            sent: Arc::default(),
            launched: Mutex::default(),
            errors: Arc::default(),
        });
        let cli: Arc<dyn Cli> = if supported { Arc::new(Suggesting(replay.clone())) } else { replay.clone() };
        let (dir, cwd) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let h = Harness::connect(cli, dir.path().into(), dir.path().join("p"), cwd.path().into(), Vec::new()).await;
        let s = h.new_session().await;
        h.settle().await;
        let args = replay.launched.lock()[0].clone();
        assert_eq!(args.windows(2).any(|w| w == ["--prompt-suggestions", "true"]), supported, "{args:?}");
        if supported {
            let shown = h.updates(&s, crate::SUGGESTION_UPDATE);
            assert_eq!(shown.len(), 1, "{shown:?}");
            assert_eq!(shown[0]["suggestion"], "run the tests");
        }
    }
}

// ---------- work outside a turn, played by hand through the task runtime ----------

/// A CLI the test plays by hand: control requests succeed, everything else is what it says.
#[derive(Default)]
struct Scripted {
    /// `None` ends the process.
    say: Mutex<Option<mpsc::UnboundedSender<Option<Value>>>>,
    sent: Arc<Mutex<Vec<Value>>>,
    launched: Mutex<Vec<Vec<String>>>,
    env: Mutex<Vec<(String, String)>>,
    suggests: bool,
}

impl Cli for Scripted {
    fn supports(&self, _: &str, _: &str) -> bool {
        self.suggests
    }

    fn launch(&self, launch: &Launch, _: OnStderr) -> std::io::Result<cli::CliIo> {
        self.launched.lock().push(launch.args.clone());
        *self.env.lock() = launch.env.clone();
        let (shim_in, cli_in) = tokio::io::duplex(1 << 20);
        let (mut cli_out, shim_out) = tokio::io::duplex(1 << 20);
        let (say, mut said) = mpsc::unbounded_channel::<Option<Value>>();
        *self.say.lock() = Some(say.clone());
        let kill = CancellationToken::new();
        let (sent, token) = (self.sent.clone(), kill.clone());
        tokio::spawn(async move {
            let mut lines = BufReader::new(cli_in).lines();
            loop {
                tokio::select! {
                    line = lines.next_line() => {
                        let Ok(Some(line)) = line else { break };
                        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                        if msg["type"] == "control_request" {
                            let _ = say.send(Some(json!({"type": "control_response", "response": {
                                "subtype": "success", "request_id": msg["request_id"], "response": {}}})));
                        }
                        sent.lock().push(msg);
                    }
                    Some(msg) = said.recv() => {
                        let Some(msg) = msg else { break };
                        if cli_out.write_all(format!("{msg}\n").as_bytes()).await.is_err() {
                            break;
                        }
                    }
                    _ = token.cancelled() => break,
                }
            }
        });
        Ok(cli::CliIo { stdin: Box::pin(shim_in), stdout: Box::pin(shim_out), kill })
    }
}

/// One Claude task of a real [`crate::AgentManager`] whose CLI is [`Scripted`].
struct Chat {
    mgr: crate::AgentManager,
    id: String,
    cli: Arc<Scripted>,
    _dir: tempfile::TempDir,
}

impl Chat {
    /// Creates the task and waits until its prompt reached the CLI.
    async fn start(prompt: &str) -> Self {
        let dir = tempfile::tempdir().expect("temp dir");
        let cli = Arc::new(Scripted::default());
        let agents = dir.path().join("agents");
        // Nothing here runs an installed CLI.
        let missing = dir.path().join("missing-claude").to_string_lossy().into_owned();
        crate::provider::set_builtin_command(&agents, "claude", Some(&missing)).expect("provider");
        let (fake, root, program) = (cli.clone(), dir.path().to_path_buf(), missing.clone());
        let connector: crate::Connector = Arc::new(move |_, cwd, client, on_stderr, _| {
            let config = Config {
                program: program.clone(),
                args: Vec::new(),
                env: Vec::new(),
                profile_launch_binding: None,
                config_dir: Some(root.join("claude")),
                pending_dir: root.join("pending"),
                cwd: cwd.to_path_buf(),
                suggest: Arc::new(|| true),
            };
            let shim = Shim::new(config, fake.clone(), Arc::from(on_stderr));
            Ok(super::super::serve(shim, client))
        });
        let mgr = crate::AgentManager::with_connector(
            crate::AgentPaths {
                project_root: dir.path().to_path_buf(),
                store_dir: dir.path().join("store"),
                worktrees_dir: dir.path().join("worktrees"),
                models_file: dir.path().join("models.json"),
                custom_agents_dir: Some(agents),
                home_dir: Some(dir.path().to_path_buf()),
            },
            tokio::runtime::Handle::current(),
            connector,
        );
        let task = mgr
            .create(crate::NewAgentTask {
                project_root: None,
                prompt: agent_prompt(prompt),
                provider: "claude".into(),
                config: Vec::new(),
                isolation: crate::Isolation::Local,
                base: None,
            })
            .await
            .expect("task");
        let chat = Self { mgr, id: task.id, cli, _dir: dir };
        chat.prompted(1).await;
        chat
    }

    fn say(&self, msg: Value) {
        self.cli.say.lock().as_ref().expect("a process").send(Some(msg)).expect("the process is up");
    }

    fn exit(&self) {
        self.cli.say.lock().as_ref().expect("a process").send(None).expect("the process is up");
    }

    fn sent(&self, kind: &str) -> Vec<Value> {
        self.cli.sent.lock().iter().filter(|m| m["type"] == kind).cloned().collect()
    }

    /// Waits for the `n`th prompt to reach the CLI; returns its uuid.
    async fn prompted(&self, n: usize) -> String {
        eventually("the prompt", || self.sent("user").len() >= n).await;
        self.sent("user")[n - 1]["uuid"].as_str().expect("uuid").to_owned()
    }

    fn task(&self) -> crate::AgentTask {
        self.mgr.task(&self.id).expect("task").state.lock().task.clone()
    }

    async fn status(&self, expected: crate::AgentStatus) {
        eventually(&format!("{expected:?}"), || self.task().status == expected).await;
    }

    /// Gives the frames said so far time to arrive, then expects `expected`.
    async fn stays(&self, expected: crate::AgentStatus) {
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(self.task().status, expected);
    }

    fn live(&self) -> bool {
        self.mgr.task(&self.id).expect("task").live.lock().as_ref().is_some_and(|l| !l.peer.is_closed())
    }

    /// Ends the turn of prompt `n` well.
    async fn finish(&self, n: usize) {
        let uuid = self.prompted(n).await;
        self.say(json!({"type": "result", "subtype": "success", "is_error": false, "num_turns": 1,
            "stop_reason": "end_turn", "origin": {"kind": "human"}, "user_message_uuids": [uuid]}));
    }

    /// Claude Code starts a model request of its own and says something.
    fn carry_on(&self) {
        self.say(message_start(None));
        self.say(answer("m-own", "Carrying on"));
    }

    fn replies(&self) -> String {
        self.mgr
            .entries(&self.id, None)
            .expect("entries")
            .iter()
            .filter_map(|e| match e {
                crate::AgentEntry::Agent { text } => Some(text.as_str()),
                _ => None,
            })
            .collect()
    }
}

/// A failed assertion would otherwise hang the test: the open prompt holds a blocking thread.
impl Drop for Chat {
    fn drop(&mut self) {
        self.mgr.shutdown();
    }
}

async fn eventually(what: &str, mut done: impl FnMut() -> bool) {
    tokio::time::timeout(Duration::from_secs(5), async {
        while !done() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timed out waiting for {what}"));
}

fn agent_prompt(text: &str) -> crate::AgentPrompt {
    crate::AgentPrompt { text: text.into(), ..Default::default() }
}

fn message_start(parent: Option<&str>) -> Value {
    json!({"type": "stream_event", "parent_tool_use_id": parent,
        "event": {"type": "message_start", "message": {"id": "m-own"}}})
}

fn answer(id: &str, text: &str) -> Value {
    json!({"type": "assistant", "parent_tool_use_id": null,
        "message": {"id": id, "content": [{"type": "text", "text": text}]}})
}

/// The result of a turn Claude Code started itself (a finished background task).
fn own_result(num_turns: u32) -> Value {
    json!({"type": "result", "subtype": "success", "is_error": false, "num_turns": num_turns,
        "origin": {"kind": "task-notification"}})
}

fn ask_to_run() -> Value {
    json!({"type": "control_request", "request_id": "ask-1", "request": {
        "subtype": "can_use_tool", "tool_name": "Bash", "tool_use_id": "t-ask", "input": {"command": "ls"}}})
}

#[tokio::test(flavor = "multi_thread")]
async fn a_resumed_chat_shows_working_while_claude_continues_on_its_own() {
    use crate::AgentStatus::{Limited, Ready, Running};
    let chat = Chat::start("do it").await;
    let uuid = chat.prompted(1).await;
    chat.say(json!({"type": "result", "subtype": "success", "is_error": true, "api_error_status": 429,
        "result": "You've hit your usage limit.", "origin": {"kind": "human"}, "user_message_uuids": [uuid]}));
    chat.status(Limited).await;
    chat.mgr.set_paused(&chat.id, true).expect("suspend");
    chat.mgr.set_paused(&chat.id, false).expect("resume");
    chat.status(Ready).await;

    chat.carry_on();
    chat.status(Running).await;
    chat.say(own_result(1));
    chat.status(Ready).await;
    assert_eq!(chat.replies(), "Carrying on");
}

#[tokio::test(flavor = "multi_thread")]
async fn output_that_trails_a_turn_does_not_leave_the_task_working() {
    use crate::AgentStatus::Ready;
    let chat = Chat::start("do it").await;
    chat.finish(1).await;
    chat.status(Ready).await;
    chat.say(answer("m-late", "late"));
    chat.say(json!({"type": "stream_event", "parent_tool_use_id": null,
        "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": " words"}}}));
    chat.say(message_start(Some("toolu_child")));
    chat.say(json!({"type": "rate_limit_event", "rate_limit_info": {"status": "allowed"}}));
    chat.say(json!({"type": "system", "subtype": "api_retry", "attempt": 1}));
    chat.say(json!({"type": "system", "subtype": "background_tasks_changed",
        "tasks": [{"task_id": "b1", "task_type": "local_bash"}]}));
    chat.say(json!({"type": "system", "subtype": "session_state_changed", "state": "running"}));
    chat.say(json!({"type": "prompt_suggestion", "suggestion": "run the tests"}));
    chat.say(own_result(0));
    chat.stays(Ready).await;
    assert_eq!(chat.task().suggestion.as_deref(), Some("run the tests"));
    assert_eq!(chat.replies(), "late words");

    // A stopped turn: what the interrupted request still writes changes nothing.
    chat.mgr.prompt(&chat.id, agent_prompt("again"), false).await.expect("prompt");
    let uuid = chat.prompted(2).await;
    chat.mgr.cancel(&chat.id, None).expect("stop");
    chat.say(json!({"type": "command_lifecycle", "command_uuid": uuid, "state": "cancelled"}));
    chat.status(Ready).await;
    chat.say(answer("m-cut", "cut off"));
    chat.stays(Ready).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn stop_ends_work_claude_started_on_its_own() {
    use crate::AgentStatus::{Ready, Running};
    let chat = Chat::start("do it").await;
    chat.finish(1).await;
    chat.status(Ready).await;
    chat.carry_on();
    chat.status(Running).await;
    chat.mgr.cancel(&chat.id, None).expect("stop");
    chat.status(Ready).await;
    assert!(chat.sent("control_request").iter().any(|m| m["request"]["subtype"] == "interrupt"));
    // The stop is spent on that work: the next message is sent and runs.
    chat.mgr.prompt(&chat.id, agent_prompt("next"), false).await.expect("prompt");
    chat.finish(2).await;
    chat.status(Ready).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_claude_exit_or_archive_ends_its_own_work() {
    use crate::AgentStatus::{Archived, Ready, Running};
    let chat = Chat::start("do it").await;
    chat.finish(1).await;
    chat.status(Ready).await;
    chat.carry_on();
    chat.status(Running).await;
    chat.exit();
    chat.status(Ready).await;

    chat.mgr.prompt(&chat.id, agent_prompt("again"), false).await.expect("prompt");
    chat.finish(2).await;
    chat.status(Ready).await;
    chat.carry_on();
    chat.status(Running).await;
    chat.mgr.archive(&chat.id).expect("archive");
    chat.stays(Archived).await;
    chat.mgr.unarchive(&chat.id).expect("unarchive");
    assert_eq!(chat.task().status, Ready);
}

#[tokio::test(flavor = "multi_thread")]
async fn own_work_keeps_the_agent_up_and_releases_as_usual_after_it() {
    use crate::AgentStatus::{Ready, Running};
    let chat = Chat::start("do it").await;
    chat.mgr.set_idle_release(Duration::from_millis(400));
    // The work starts before the turn's end has settled.
    chat.finish(1).await;
    chat.carry_on();
    tokio::time::sleep(Duration::from_millis(1200)).await;
    assert!(chat.live(), "the release waits for the work");
    assert_eq!(chat.task().status, Running);
    chat.say(own_result(1));
    chat.status(Ready).await;
    assert!(chat.live());
    eventually("the release", || !chat.live()).await;
    assert_eq!(chat.task().status, Ready);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_sent_during_own_work_waits_for_its_own_result() {
    use crate::AgentStatus::{Ready, Running};
    let chat = Chat::start("do it").await;
    chat.finish(1).await;
    chat.status(Ready).await;
    chat.say(json!({"type": "prompt_suggestion", "suggestion": "run the tests"}));
    eventually("the suggestion", || chat.task().suggestion.is_some()).await;
    chat.carry_on();
    chat.status(Running).await;
    assert_eq!(chat.task().suggestion, None, "it guessed what follows the previous turn");
    assert!(chat.mgr.rollback(&chat.id, 0, None).await.is_err(), "not under running work");
    assert!(chat.mgr.fork(&chat.id, None).await.is_err(), "not under running work");
    assert!(chat.mgr.set_paused(&chat.id, true).is_err(), "suspending has to freeze that work");
    assert!(!chat.task().paused);

    chat.mgr.prompt(&chat.id, agent_prompt("and then"), false).await.expect("prompt");
    chat.prompted(2).await;
    chat.say(own_result(1));
    chat.stays(Running).await;
    chat.finish(2).await;
    chat.status(Ready).await;
    assert!(chat.task().queue.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn empty_follow_up_results_do_not_end_own_work_and_idle_does() {
    use crate::AgentStatus::{Ready, Running};
    let chat = Chat::start("do it").await;
    assert!(chat.cli.env.lock().contains(&("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS".into(), "1".into())));
    chat.finish(1).await;
    chat.status(Ready).await;
    chat.carry_on();
    chat.status(Running).await;
    chat.say(own_result(0));
    chat.stays(Running).await;
    chat.say(json!({"type": "system", "subtype": "session_state_changed", "state": "idle"}));
    chat.status(Ready).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_permission_answered_outside_a_turn_leaves_no_task_working() {
    use crate::AgentStatus::{NeedsInput, Ready, Running};
    let chat = Chat::start("do it").await;
    chat.finish(1).await;
    chat.status(Ready).await;
    let asked = || {
        let entries = chat.mgr.entries(&chat.id, None).expect("entries");
        entries.iter().rev().find_map(|e| match e {
            crate::AgentEntry::Permission { id, chosen: None, .. } => Some(*id),
            _ => None,
        })
    };
    // Asked with no work of the main conversation, as for a background subagent.
    chat.say(ask_to_run());
    chat.status(NeedsInput).await;
    chat.mgr.respond(&chat.id, asked().expect("the request"), Some("allow".into())).expect("answer");
    chat.status(Ready).await;

    // Asked by work Claude Code started itself: it goes on after the answer.
    chat.carry_on();
    chat.status(Running).await;
    chat.say(ask_to_run());
    chat.status(NeedsInput).await;
    chat.mgr.respond(&chat.id, asked().expect("the request"), Some("allow".into())).expect("answer");
    chat.status(Running).await;
    chat.say(own_result(1));
    chat.status(Ready).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn suggestions_the_user_turned_off_are_not_asked_for() {
    const ENV: &str = "CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION";
    let off = r#"{"promptSuggestionEnabled": false}"#;
    let on = r#"{"promptSuggestionEnabled": true}"#;
    let env_off = r#"{"env": {"CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION": "false"}}"#;
    // (launch variable, profile settings, project settings, local settings, asked for)
    type Case<'a> = (Option<&'a str>, Option<&'a str>, Option<&'a str>, Option<&'a str>, bool);
    let cases: &[Case] = &[
        (None, None, None, None, true),
        (None, Some(on), None, None, true),
        (None, Some("not json"), None, None, true),
        (None, Some(off), None, None, false),
        (None, Some(off), Some(on), None, true),
        (None, Some(on), Some(off), None, false),
        (None, None, Some(off), Some(on), true),
        (None, None, Some(on), Some(off), false),
        (None, Some(env_off), None, None, false),
        (Some("false"), None, None, None, false),
        (Some("0"), Some(on), None, None, false),
        (Some("no"), None, None, None, false),
        (Some("OFF"), None, None, None, false),
        (Some("1"), Some(off), None, None, true),
        (Some("true"), Some(off), None, None, true),
        (Some(""), Some(off), None, None, false),
    ];
    for (variable, profile, project, local, asked) in cases {
        let (config_dir, cwd) = (tempfile::tempdir().expect("profile"), tempfile::tempdir().expect("project"));
        let write = |path: PathBuf, text: &Option<&str>| {
            if let Some(text) = text {
                std::fs::create_dir_all(path.parent().expect("parent")).expect("dir");
                std::fs::write(path, text).expect("settings");
            }
        };
        write(config_dir.path().join("settings.json"), profile);
        write(cwd.path().join(".claude/settings.json"), project);
        write(cwd.path().join(".claude/settings.local.json"), local);
        let cli = Arc::new(Scripted { suggests: true, ..Scripted::default() });
        let config = Config {
            program: "claude-that-is-not-run".into(),
            args: Vec::new(),
            env: variable.iter().map(|v| (ENV.to_owned(), (*v).to_owned())).collect(),
            profile_launch_binding: None,
            config_dir: Some(config_dir.path().into()),
            pending_dir: config_dir.path().join("pending"),
            cwd: cwd.path().into(),
            suggest: Arc::new(|| true),
        };
        let shim = Shim::new(config, cli.clone(), Arc::new(|_| {}));
        let session = shim.add_session("s", cwd.path().into(), Start::New { id: "s".into() }, false, None);
        session.ensure().await.expect("start");
        let args = cli.launched.lock()[0].clone();
        assert_eq!(
            args.contains(&"--prompt-suggestions".to_owned()),
            *asked,
            "{variable:?} {profile:?} {project:?} {local:?}"
        );
        session.stop();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn suggestions_follow_the_choice_in_settings_at_every_launch() {
    let dir = tempfile::tempdir().expect("temp dir");
    let cli = Arc::new(Scripted { suggests: true, ..Scripted::default() });
    let wanted = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let choice = wanted.clone();
    let config = Config {
        program: "claude-that-is-not-run".into(),
        args: Vec::new(),
        env: Vec::new(),
        profile_launch_binding: None,
        config_dir: Some(dir.path().into()),
        pending_dir: dir.path().join("pending"),
        cwd: dir.path().into(),
        suggest: Arc::new(move || choice.load(Ordering::Relaxed)),
    };
    let shim = Shim::new(config, cli.clone(), Arc::new(|_| {}));
    let start = Start::New { id: "s".into() };
    let session = shim.add_session("s", dir.path().into(), start.clone(), false, None);
    session.launch(start.clone()).await.expect("start");
    wanted.store(true, Ordering::Relaxed);
    session.launch(start).await.expect("restart");
    let asked: Vec<bool> =
        cli.launched.lock().iter().map(|args| args.contains(&"--prompt-suggestions".to_owned())).collect();
    assert_eq!(asked, [false, true]);
    session.stop();
}

#[tokio::test(flavor = "multi_thread")]
async fn replacing_the_process_ends_the_work_it_did_on_its_own() {
    let dir = tempfile::tempdir().expect("temp dir");
    let cli = Arc::new(Scripted::default());
    let config = Config {
        program: "claude-that-is-not-run".into(),
        args: Vec::new(),
        env: Vec::new(),
        profile_launch_binding: None,
        config_dir: Some(dir.path().into()),
        pending_dir: dir.path().join("pending"),
        cwd: dir.path().into(),
        suggest: Arc::new(|| true),
    };
    let shim = Shim::new(config, cli.clone(), Arc::new(|_| {}));
    let seen = Arc::new(Mutex::new(Seen::default()));
    let client =
        super::super::serve(shim.clone(), Arc::new(TestClient { seen: seen.clone(), answers: Arc::default() }));
    let start = Start::New { id: "s".into() };
    let session = shim.add_session("s", dir.path().into(), start.clone(), false, None);
    session.ensure().await.expect("start");
    let reports = || -> Vec<Value> {
        let seen = seen.lock();
        let own = seen.updates.iter().filter(|(_, u)| u["sessionUpdate"] == crate::UNPROMPTED_UPDATE);
        own.map(|(_, u)| u["working"].clone()).collect()
    };
    cli.say.lock().as_ref().expect("a process").send(Some(message_start(None))).expect("the process is up");
    eventually("the work", || reports() == [true]).await;
    // As dropping the later turns of a copied session does, once it is loaded.
    session.launch(start).await.expect("relaunch");
    eventually("its end", || reports() == [true, false]).await;
    session.stop();
    client.kill();
}

/// A foreground subagent cannot outlive its turn: one whose end never arrived settles with it.
#[tokio::test(flavor = "multi_thread")]
async fn a_finished_turn_settles_a_foreground_subagent_left_open() {
    use crate::{AgentStatus::Ready, AgentSubagentStatus};
    let chat = Chat::start("do it").await;
    chat.say(json!({"type": "assistant", "parent_tool_use_id": null, "message": {"id": "m1", "content": [
        {"type": "tool_use", "id": "ag", "name": "Agent", "input": {"description": "Look"}}]}}));
    chat.say(json!({"type": "system", "subtype": "task_started", "task_id": "a1", "tool_use_id": "ag",
        "task_type": "local_agent", "is_backgrounded": false}));
    let status = || {
        chat.mgr.entries(&chat.id, None).expect("entries").into_iter().find_map(|e| match e {
            crate::AgentEntry::Subagent { status, .. } => Some(status),
            _ => None,
        })
    };
    eventually("the subagent", || status() == Some(AgentSubagentStatus::Running)).await;
    chat.finish(1).await;
    chat.status(Ready).await;
    eventually("the card to settle", || status() == Some(AgentSubagentStatus::Done)).await;
}

/// The same for a turn Claude Code started itself: it has no prompt to end it.
#[tokio::test(flavor = "multi_thread")]
async fn a_turn_of_its_own_settles_the_foreground_subagent_it_left_open() {
    use crate::{
        AgentStatus::{Ready, Running},
        AgentSubagentStatus,
    };
    let chat = Chat::start("do it").await;
    chat.finish(1).await;
    chat.status(Ready).await;
    chat.carry_on();
    chat.status(Running).await;
    chat.say(json!({"type": "assistant", "parent_tool_use_id": null, "message": {"id": "m2", "content": [
        {"type": "tool_use", "id": "ag", "name": "Agent", "input": {"description": "Look"}}]}}));
    chat.say(json!({"type": "system", "subtype": "task_started", "task_id": "a1", "tool_use_id": "ag",
        "task_type": "local_agent", "is_backgrounded": false}));
    let status = || {
        chat.mgr.entries(&chat.id, None).expect("entries").into_iter().find_map(|e| match e {
            crate::AgentEntry::Subagent { status, .. } => Some(status),
            _ => None,
        })
    };
    eventually("the subagent", || status() == Some(AgentSubagentStatus::Running)).await;
    chat.say(own_result(1));
    chat.status(Ready).await;
    eventually("the card to settle", || status() == Some(AgentSubagentStatus::Done)).await;
}
