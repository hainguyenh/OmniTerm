//! The real Web Access server in front of made-up data, for the browser proof in `tests/web`.
//!
//! It serves the built frontend in `dist/` on a loopback port and answers the commands a browser
//! may run. Everything lives in a temporary folder that goes away with the process.
//!
//! `DEMO_USER` and `DEMO_PASSWORD` name the sign-in (`DEMO_PORT` the port, 0 by default). Every
//! line on stdout is JSON: first `{"ready":…}`, then what reaches the backend. Lines on stdin stand
//! in for the desktop app (see `desktop`). It exits when its stdin closes, which also happens when
//! the process that started it dies.

use std::collections::BTreeMap;
use std::io::{BufRead as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde_json::{json, Value};
use web_access::{
    hash_password, Asset, Backend, Client, Hello, LoginTheme, Reply, WebConfig, WebError, WebServer,
};

#[path = "demo/chat.rs"]
mod chat;
#[path = "demo/files.rs"]
mod files;
#[path = "demo/git.rs"]
mod git;
#[path = "demo/host.rs"]
mod host;
#[path = "demo/outside.rs"]
mod outside;
#[path = "demo/scene.rs"]
mod scene;

/// The product's own allow lists, read from their sources so the demo cannot drift from them.
const WORKBENCH_LIST: &str = include_str!("../../ide-app/src/web/invoke.rs");
const APP_LIST: &str = include_str!("../../../src-tauri/src/web_access/table.rs");
const OUTSIDE_LIST: &str = include_str!("../../../src-tauri/src/web_access/outside_agents.rs");

fn listed(source: &str) -> Vec<String> {
    let after = source
        .split_once("COMMANDS: &[&str] = &[")
        .map_or("", |(_, rest)| rest);
    let body = after.split_once("];").map_or("", |(body, _)| body);
    body.split('"')
        .skip(1)
        .step_by(2)
        .map(str::to_owned)
        .collect()
}

/// One line of the log the test reads.
fn report(line: &Value) {
    let mut out = std::io::stdout().lock();
    // A closed pipe means the test is gone; stdin closes too and ends the process.
    let _ = writeln!(out, "{line}").and_then(|()| out.flush());
}

/// Why a command failed, in the shape the workbench's errors have.
fn failure(kind: &str, message: &str) -> Value {
    json!({ "kind": kind, "message": message })
}

#[derive(Default)]
struct State {
    browsers: BTreeMap<String, Client>,
    files: files::Files,
    git: git::Git,
    folder: PathBuf,
    chat: chat::Chat,
    host: host::Host,
    outside: outside::Outside,
}

/// The path the browser is told the project is at. The real folder is a temporary one, whose path
/// names this computer's user.
const ROOT: &str = if cfg!(windows) {
    "C:/demo/demo-project"
} else {
    "/demo/demo-project"
};

struct Demo {
    dist: PathBuf,
    state: Mutex<State>,
}

impl Demo {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn run(&self, client: &Client, cmd: &str, args: &Value) -> Result<Value, Value> {
        let mut state = self.state();
        let State {
            browsers,
            files,
            git,
            folder,
            chat,
            host,
            outside,
        } = &mut *state;
        if let Some((answer, events)) = git::search(ROOT, folder, cmd, args) {
            let channel = args["onEvent"]["$channel"].as_u64();
            if let Some(channel) = channel.and_then(|id| u32::try_from(id).ok()) {
                for event in &events {
                    client.channel(channel, event.clone());
                }
            }
            return Ok(answer);
        }
        files
            .run(cmd, args)
            .or_else(|| git.run(folder, cmd, args))
            .or_else(|| chat.run(browsers, client, ROOT, cmd, args))
            .or_else(|| outside.run(client, ROOT, cmd, args))
            .or_else(|| host.run(browsers, client, ROOT, cmd, args))
            .unwrap_or_else(|| {
                report(&json!({ "unanswered": cmd }));
                Err(failure("unavailable", "the demo does not answer this"))
            })
    }
}

fn mime_of(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

impl Backend for Demo {
    fn asset(&self, path: &str) -> Option<Asset> {
        let file = self.dist.join(path.trim_start_matches('/'));
        Some(Asset {
            mime: mime_of(&file).to_owned(),
            bytes: std::fs::read(file).ok()?,
        })
    }

    fn info(&self) -> Hello {
        Hello {
            version: env!("CARGO_PKG_VERSION").to_owned(),
            os: std::env::consts::OS.to_owned(),
        }
    }

    fn login_theme(&self) -> Option<LoginTheme> {
        Some(LoginTheme {
            dark: true,
            background: "#1a1b26".to_owned(),
            card: "#16161e".to_owned(),
            text: "#c0caf5".to_owned(),
            muted: "#565f89".to_owned(),
            border: "#414868".to_owned(),
            accent: "#7aa2f7".to_owned(),
            on_accent: "#1a1b26".to_owned(),
            error: "#f7768e".to_owned(),
            square: false,
        })
    }

    fn commands(&self) -> Vec<String> {
        let mut commands = listed(WORKBENCH_LIST);
        commands.extend(listed(APP_LIST));
        commands.extend(listed(OUTSIDE_LIST));
        commands
    }

    fn connected(&self, client: Client) {
        report(&json!({ "connected": client.label() }));
        self.state()
            .browsers
            .insert(client.label().to_owned(), client);
    }

    fn invoke(&self, client: Client, cmd: String, args: Value) -> Reply {
        // Reported and answered here, so both happen in the order the messages arrived.
        report(&json!({ "invoke": cmd, "args": args }));
        let outcome = self.run(&client, &cmd, &args);
        Box::pin(std::future::ready(outcome))
    }

    fn disconnected(&self, label: &str) {
        report(&json!({ "disconnected": label }));
        let mut state = self.state();
        state.browsers.remove(label);
        state.chat.left(label);
        state.host.left(label);
        state.outside.left(label);
    }
}

/// What the desktop app does for a sign-in by QR code, asked on stdin: `{"pair":true}` makes a
/// link, `{"confirm":{"id":…,"code":…}}` types a code. `{"scene":{…}}` fills the chat.
fn desktop(server: &WebServer, demo: &Demo, url: &str, asked: &Value) {
    let confirm = &asked["confirm"];
    if asked["scene"].is_object() {
        let mut state = demo.state();
        let State { browsers, chat, .. } = &mut *state;
        chat.set_scene(browsers, ROOT, &asked["scene"]);
    } else if asked["pair"] == json!(true) {
        match server.start_pairing(url) {
            Ok(offer) => report(&json!({ "pairing": { "id": offer.id, "link": offer.link } })),
            Err(error) => report(&json!({ "failed": error.to_string() })),
        }
    } else if let (Some(id), Some(code)) = (confirm["id"].as_u64(), confirm["code"].as_str()) {
        report(&json!({ "confirmed": server.confirm_pairing(id, code) }));
    }
}

fn required(name: &str) -> Result<String, Box<dyn std::error::Error>> {
    std::env::var(name).map_err(|_| format!("set {name}").into())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let username = required("DEMO_USER")?;
    let password = required("DEMO_PASSWORD")?;
    let port = std::env::var("DEMO_PORT")
        .ok()
        .map_or(Ok(0), |p| p.parse::<u16>())?;
    let dist = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../dist");
    if !dist.join("index.html").is_file() {
        return Err("dist/index.html is missing: build the frontend first".into());
    }

    let temp = tempfile::tempdir()?;
    let project = temp.path().join("demo-project");
    files::write_project(&project)?;
    let config = WebConfig {
        username,
        password_hash: hash_password(&password)?,
        port,
        network: false,
    };
    let demo = Arc::new(Demo {
        dist,
        state: Mutex::new(State {
            files: files::Files::new(ROOT, &project),
            git: git::Git::new(ROOT, &project),
            folder: project.clone(),
            ..State::default()
        }),
    });
    let runtime = tokio::runtime::Runtime::new()?;
    let tls = temp.path().join("tls");
    let server: Result<WebServer, WebError> =
        WebServer::start(config, tls, demo.clone(), runtime.handle());
    let server = server?;
    let url = format!("http://127.0.0.1:{}", server.port());
    report(&json!({ "ready": true, "url": url, "root": ROOT, "folder": project }));

    // Until the pipe closes: nothing is left running when the test or its shell ends.
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if let Ok(asked) = serde_json::from_str::<Value>(&line) {
            desktop(&server, &demo, &url, &asked);
        }
    }
    server.stop();
    Ok(())
}
