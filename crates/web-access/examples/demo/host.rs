//! What the made-up desktop knows besides files and chats: the project, its settings, the
//! plugins and built-in features, and its terminals.

use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use serde_json::{json, Value};
use web_access::Client;

use super::{chat, failure, report};

/// `ide_core::Settings::default()`, as the workbench serializes it.
const SETTINGS: &str = include_str!("settings.json");

const PROMPT: &str = "demo$ ";
const REPLAY: &str = "demo$ echo replayed\r\nreplayed\r\ndemo$ ";
const TERMINAL: &str = "demo-terminal_0a1b2c3d";
/// A shell with no agent in it, which a browser does not list.
const PLAIN: &str = "demo-plain_4e5f6a7b";

#[derive(Default)]
pub(super) struct Host {
    /// Built-in features and IDE plugins that were switched away from their default.
    switched: BTreeSet<String>,
    plugin_channels: BTreeMap<String, u32>,
    /// (browser label, session) → the channel its terminal output goes to.
    terminals: BTreeMap<(String, String), u32>,
    launched: u32,
    renamed: Option<String>,
}

fn channel_of(args: &Value, name: &str) -> Result<u32, Value> {
    args[name]["$channel"]
        .as_u64()
        .and_then(|id| u32::try_from(id).ok())
        .ok_or_else(|| failure("invalidInput", "expected a channel"))
}

fn settings() -> Value {
    serde_json::from_str(SETTINGS).unwrap_or_default()
}

fn project(root: &str) -> Value {
    json!({
        "trusted": true,
        "root": root,
        "name": "demo-project",
        "displayName": "demo-project",
        "isGit": true,
        "settings": settings(),
    })
}

fn language(id: &str, name: &str, extension: &str) -> Value {
    json!({
        "id": id,
        "name": name,
        "extensions": [extension],
        "uiMode": null,
        "lineComment": null,
        "blockComment": null,
        "indent": null,
    })
}

/// For the performance test: with `DEMO_OUTPUT_MS` set, an attached terminal keeps printing,
/// as a working agent's does, until its browser is gone.
fn print_steadily(client: Client, channel: u32) {
    let period = std::env::var("DEMO_OUTPUT_MS")
        .ok()
        .and_then(|ms| ms.parse().ok());
    let Some(period) = period.map(Duration::from_millis) else {
        return;
    };
    std::thread::spawn(move || {
        for line in 1_u64.. {
            std::thread::sleep(period);
            let text = format!(
                "\x1b[32mok\x1b[0m {line} - made-up check of the greeting project\r\n\
                 \x1b[2m    at src/greet.test.ts:{}\x1b[0m\r\n",
                line % 900
            );
            if !client.bytes(channel, text.into_bytes()) {
                break;
            }
        }
    });
}

impl Host {
    fn features(&self) -> Value {
        let rows = [
            ("omniterm.agent-quota", "Agent Quota", true),
            ("omniterm.always-awake", "Always Awake", true),
            ("omniterm.web-access", "Web Access", false),
        ]
        .map(|(id, name, default_on)| {
            // Web Access is on while a browser can ask.
            let on = id == "omniterm.web-access" || default_on != self.switched.contains(id);
            json!({
                "id": id,
                "name": name,
                "description": format!("The built-in {name} feature (made-up description)."),
                "version": env!("CARGO_PKG_VERSION"),
                "permissions": ["renderer"],
                "source": "bundled",
                "enabled": on,
                "status": if on { "loaded" } else { "disabled" },
            })
        });
        json!(rows)
    }

    fn plugins(&self) -> Value {
        let on = !self.switched.contains("demo.words");
        json!({
            "plugins": [{
                "id": "demo.words",
                "name": "Demo Word Count",
                "version": "1.0.0",
                "description": "A made-up plugin for the browser test.",
                "authors": [],
                "homepage": null,
                "changeNotes": null,
                "icon": null,
                "source": "installed",
                "path": "",
                "enabled": on,
                "status": if on { "static" } else { "disabled" },
                "error": null,
                "hasCode": false,
                "capabilities": [],
                "netHosts": [],
                "contributions": [],
                "activation": [],
                "warnings": [],
                "stats": {
                    "activations": 0, "activationMs": null, "calls": 0, "errors": 0,
                    "maxCallMs": null, "p95CallMs": null, "slowCalls": 0,
                    "crashes": 0, "reclaims": 0,
                },
                "publisher": null,
                "previousVersion": null,
                "depends": [],
                "dependents": [],
                "extensionPoints": [],
            }],
            "activeTheme": null,
            "ui": [],
        })
    }

    fn switch(&mut self, id: &str, enabled: bool, default_on: bool) {
        if enabled == default_on {
            self.switched.remove(id);
        } else {
            self.switched.insert(id.to_owned());
        }
    }

    /// The terminals, and the chat, the made-up desktop has open.
    fn sessions(&self) -> Value {
        let session = |id: String, label: String, agent: Option<&str>| {
            json!({ "id": id, "label": label, "busy": false, "agent": agent, "open": true,
                    "folder": "C:/demo/demo-project", "cols": null, "rows": null })
        };
        let name = self
            .renamed
            .clone()
            .unwrap_or_else(|| "Demo shell".to_owned());
        let mut list = vec![
            session(TERMINAL.to_owned(), name, Some("codex")),
            session(PLAIN.to_owned(), "Plain shell".to_owned(), None),
        ];
        list.extend((1..=self.launched).map(|n| {
            let label = format!("Launched shell {n}");
            session(format!("demo-launched-{n}"), label, None)
        }));
        json!({ "sessions": list, "chats": [chat::TASK] })
    }

    fn attach(&mut self, client: &Client, args: &Value) -> Result<Value, Value> {
        let id = args["id"].as_str().unwrap_or("").to_owned();
        let data = channel_of(args, "onData")?;
        let status = channel_of(args, "onStatus")?;
        self.terminals.insert((client.label().to_owned(), id), data);
        client.channel(
            status,
            json!({ "kind": "ready", "label": "demo shell",
                    "replay": { "available": true, "bytes": REPLAY.len(), "generation": 1 } }),
        );
        client.channel(status, json!({ "kind": "activity", "busy": false }));
        client.bytes(data, REPLAY.as_bytes().to_vec());
        print_steadily(client.clone(), data);
        Ok(json!({
            "status": "ready", "label": "demo shell", "error": null, "busy": false,
            "generation": 1, "replayAvailable": true, "replayBytes": REPLAY.len(),
        }))
    }

    /// Records the exact bytes and echoes them, a new prompt after Enter.
    fn input(&self, client: &Client, args: &Value) -> Value {
        let id = args["id"].as_str().unwrap_or("").to_owned();
        let data = args["data"].as_str().unwrap_or("");
        report(&json!({ "input": id, "bytes": data.as_bytes() }));
        if let Some(channel) = self.terminals.get(&(client.label().to_owned(), id)) {
            let echo = data.replace('\r', &format!("\r\n{PROMPT}"));
            client.bytes(*channel, echo.into_bytes());
        }
        Value::Null
    }

    fn notify_plugins(&self, browsers: &BTreeMap<String, Client>) {
        for (label, channel) in &self.plugin_channels {
            if let Some(browser) = browsers.get(label) {
                browser.channel(*channel, json!({ "type": "commandsChanged" }));
            }
        }
    }

    /// `None` for a command this desktop does not answer.
    pub(super) fn run(
        &mut self,
        browsers: &BTreeMap<String, Client>,
        client: &Client,
        root: &str,
        cmd: &str,
        args: &Value,
    ) -> Option<Result<Value, Value>> {
        let text = |name: &str| args[name].as_str().unwrap_or("").to_owned();
        let enabled = args["enabled"].as_bool().unwrap_or(false);
        let value = match cmd {
            "app_info" => json!({
                "version": env!("CARGO_PKG_VERSION"), "platform": std::env::consts::OS,
                "windowsBuildNumber": null, "configDir": "", "wayland": false,
            }),
            "get_version" => json!(env!("CARGO_PKG_VERSION")),
            "project_current" => project(root),
            "project_roots" => json!({ "roots": [], "detected": [] }),
            "project_trust_status" => {
                json!({ "root": root, "trusted": true, "decided": true })
            }
            "settings_get" => settings(),
            "get_settings" => json!({ "fontSize": 14, "darkMode": true }),
            "languages" => json!([
                language("markdown", "Markdown", "md"),
                language("rust", "Rust", "rs"),
                language("plaintext", "Plain text", "txt"),
            ]),
            "list_workspaces" => json!([{
                "id": "demo", "name": "Demo",
                "folders": [{ "id": "demo-folder", "name": "demo-project", "path": root }],
            }]),
            "list_themes"
            | "recent_files"
            | "jvm_file_presentations"
            | "agent_sessions_load"
            | "plugin_assets" => json!([]),
            "mark_recent" | "cancel_request" | "ack_session_output" | "resize_session" => {
                Value::Null
            }
            "builtin_plugin_ids" => json!([]),
            "omni_plugin_list" => self.features(),
            "omni_plugin_set_enabled" => {
                let id = text("id");
                self.switch(&id, enabled, id != "omniterm.web-access");
                for browser in browsers.values() {
                    browser.event("omniterm://plugins-changed", Value::Null);
                }
                Value::Null
            }
            "plugin_list" => self.plugins(),
            "plugin_subscribe" => match channel_of(args, "onEvent") {
                Ok(channel) => {
                    self.plugin_channels
                        .insert(client.label().to_owned(), channel);
                    Value::Null
                }
                Err(error) => return Some(Err(error)),
            },
            "plugin_set_enabled" => {
                self.switch(&text("id"), enabled, true);
                self.notify_plugins(browsers);
                Value::Null
            }
            "web_sessions_list" => self.sessions(),
            "session_rename" => {
                self.renamed = Some(text("name")).filter(|name| !name.is_empty());
                Value::Null
            }
            "web_launch_terminal" => {
                self.launched += 1;
                Value::Null
            }
            "web_upload" => json!(format!("{root}/uploads/{}", text("name"))),
            "attach_session" => return Some(self.attach(client, args)),
            "send_session_input" => self.input(client, args),
            _ => return None,
        };
        Some(Ok(value))
    }

    pub(super) fn left(&mut self, label: &str) {
        self.plugin_channels.remove(label);
        self.terminals.retain(|(browser, _), _| browser != label);
    }
}
