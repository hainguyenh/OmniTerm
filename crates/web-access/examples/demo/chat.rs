//! One made-up chat: a message is answered with a permission request, and the answer ends the
//! turn. The shapes are those of `ide-agent` (`AgentTask`, `AgentEntry`, `AgentEvent`).

use std::collections::BTreeMap;

use serde_json::{json, Value};
use web_access::Client;

use super::failure;
use super::scene::Scene;

pub(super) const TASK: &str = "demo-task";
const BRANCH: &str = "feature/a-rather-long-branch-name";

#[derive(Default)]
pub(super) struct Chat {
    /// Browser label → the channel its `agent_subscribe` gave.
    subscribers: BTreeMap<String, u32>,
    entries: Vec<Value>,
    status: &'static str,
    /// Set once the test asks for the chat full of made-up data.
    scene: Option<Scene>,
}

/// The model and mode pickers under a message.
fn config() -> Value {
    let option = |id: &str, name: &str, current: &str, values: [(&str, &str); 2]| {
        json!({
            "id": id, "name": name, "description": null, "category": id, "current": current,
            "values": values.map(|(value, name)| {
                json!({ "value": value, "name": name, "description": null })
            }),
            "via": "option",
        })
    };
    json!([
        option(
            "model",
            "Model",
            "demo-large",
            [("demo-large", "Demo Large"), ("demo-small", "Demo Small")]
        ),
        option(
            "mode",
            "Mode",
            "default",
            [("default", "Always Ask"), ("plan", "Plan Mode")]
        ),
    ])
}

fn task(root: &str, status: &str) -> Value {
    json!({
        "projectRoot": root,
        "id": TASK,
        "title": "Greet the reader",
        "provider": "claude",
        "model": null,
        "status": status,
        "isolation": "local",
        "cwd": root,
        "branch": null,
        "base": null,
        "baseCommit": null,
        "error": null,
        "createdMs": 1_790_000_000_000_u64,
        "updatedMs": 1_790_000_000_000_u64,
        "config": config(),
        "commands": [],
        "usage": null,
        "queue": [],
        "paused": false,
        "pauseReason": null,
        "quotaBlocked": false,
        "capabilities": {},
        "resetsMs": null,
        "retry": null,
        "background": [],
    })
}

fn provider() -> Value {
    json!({
        "id": "claude",
        "name": "Claude Code",
        "command": "claude-agent-acp",
        "program": "claude-agent-acp",
        "args": [],
        "defaultProgram": null,
        "defaultArgs": [],
        "loginHint": null,
        "commandOverridden": false,
        "commandEditable": false,
        "commandReadOnlyReason": null,
        "installed": true,
        "env": {},
        "config": [],
        "commands": [],
        "source": { "kind": "builtin" },
    })
}

fn session(root: &str, number: u32, title: &str) -> Value {
    json!({
        "provider": "claude",
        "source": "cli",
        "sessionId": format!("00000000-0000-4000-8000-{number:012}"),
        "title": title,
        "cwd": root,
        "updatedMs": 1_790_000_000_000_u64,
        "configDir": null,
    })
}

impl Chat {
    fn start(&mut self) {
        if self.status.is_empty() {
            self.status = "ready";
            self.entries = vec![
                json!({ "type": "user", "text": "Say hello to the reader.", "attachments": [] }),
                json!({ "type": "agent", "text": "Hello from the demo agent. Send me a message." }),
            ];
        }
    }

    fn emit(&self, browsers: &BTreeMap<String, Client>, event: &Value) {
        for (label, channel) in &self.subscribers {
            if let Some(browser) = browsers.get(label) {
                browser.channel(*channel, event.clone());
            }
        }
    }

    fn add(&mut self, browsers: &BTreeMap<String, Client>, entry: Value) {
        let event = json!({
            "type": "entry", "task": TASK, "subagent": null,
            "index": self.entries.len(), "entry": entry,
        });
        self.entries.push(entry);
        self.emit(browsers, &event);
    }

    fn task(&self, root: &str, status: &str) -> Value {
        let mut task = task(root, status);
        if let Some(scene) = &self.scene {
            scene.apply(&mut task);
        }
        task
    }

    fn publish(&self, browsers: &BTreeMap<String, Client>, root: &str) {
        self.emit(
            browsers,
            &json!({ "type": "task", "task": self.task(root, self.status) }),
        );
    }

    /// Streams `text` onto the end of the last message, as the app batches a reply's chunks.
    fn append(&mut self, browsers: &BTreeMap<String, Client>, text: &str) {
        let Some(index) = self.entries.len().checked_sub(1) else {
            return;
        };
        let Some(old) = self.entries[index]["text"].as_str() else {
            return;
        };
        let from = old.encode_utf16().count();
        self.entries[index]["text"] = json!(format!("{old}{text}"));
        let event = json!({
            "type": "append", "task": TASK, "subagent": null,
            "index": index, "from": from, "text": text,
        });
        self.emit(browsers, &event);
    }

    /// Fills the chat for the chat screens: see `scene.rs`. `entries` replaces the made-up
    /// conversation with the test's own, and `append` only streams onto its last message.
    pub(super) fn set_scene(
        &mut self,
        browsers: &BTreeMap<String, Client>,
        root: &str,
        asked: &Value,
    ) {
        if let Some(text) = asked["append"].as_str() {
            return self.append(browsers, text);
        }
        self.status = if asked["status"] == "ready" {
            "ready"
        } else {
            "running"
        };
        let title = self.scene.take().and_then(|scene| scene.title);
        let mut scene = Scene::new(asked["queue"] == true);
        scene.title = title;
        self.scene = Some(scene);
        self.entries.clear();
        self.publish(browsers, root);
        self.emit(
            browsers,
            &json!({ "type": "truncated", "task": TASK, "length": 0 }),
        );
        let entries = asked["entries"].as_array().cloned();
        for entry in entries.unwrap_or_else(Scene::entries) {
            self.add(browsers, entry);
        }
        for event in Scene::reports() {
            self.emit(browsers, &event);
        }
    }

    fn become_(&mut self, browsers: &BTreeMap<String, Client>, root: &str, status: &'static str) {
        self.status = status;
        self.publish(browsers, root);
    }

    /// `None` for a command that is not about chats.
    pub(super) fn run(
        &mut self,
        browsers: &BTreeMap<String, Client>,
        client: &Client,
        root: &str,
        cmd: &str,
        args: &Value,
    ) -> Option<Result<Value, Value>> {
        self.start();
        let outcome = match cmd {
            "agent_subscribe" => {
                let channel = args["onEvent"]["$channel"]
                    .as_u64()
                    .and_then(|id| u32::try_from(id).ok());
                match channel {
                    Some(channel) => {
                        self.subscribers.insert(client.label().to_owned(), channel);
                        if self.scene.is_some() {
                            for event in Scene::reports() {
                                client.channel(channel, event);
                            }
                        }
                        Ok(json!([self.task(root, self.status)]))
                    }
                    None => Err(failure("invalidInput", "argument onEvent")),
                }
            }
            "agent_providers" => Ok(json!([provider()])),
            "agent_entries" => Ok(Value::Array(self.entries.clone())),
            "agent_prompt" => {
                let text = args["prompt"]["text"].clone();
                self.add(
                    browsers,
                    json!({ "type": "user", "text": text, "attachments": [] }),
                );
                self.become_(browsers, root, "running");
                self.add(
                    browsers,
                    json!({
                        "type": "permission",
                        "id": 1,
                        "title": "Run the demo command `echo hello`",
                        "options": [
                            { "id": "allow", "name": "Allow", "kind": "allow_once" },
                            { "id": "reject", "name": "Reject", "kind": "reject_once" },
                        ],
                        "chosen": null,
                    }),
                );
                self.become_(browsers, root, "needsInput");
                Ok(Value::Null)
            }
            "agent_respond" => {
                self.respond(browsers, root, args);
                Ok(Value::Null)
            }
            "agent_move_queued" | "agent_merge_queued" | "agent_unqueue" => {
                let done = self.scene.as_mut().and_then(|s| s.edit_queue(cmd, args));
                match done {
                    Some(item) => {
                        self.publish(browsers, root);
                        Ok(item)
                    }
                    None => Err(failure("notFound", "already sent")),
                }
            }
            "agent_rename" => {
                let title = args["title"].as_str().unwrap_or("").to_owned();
                if let Some(scene) = &mut self.scene {
                    scene.title = Some(title).filter(|title| !title.is_empty());
                }
                self.publish(browsers, root);
                Ok(Value::Null)
            }
            "agent_commands" => Ok(match &self.scene {
                Some(_) => super::scene::commands(),
                None => json!([]),
            }),
            "agent_changes"
            | "agent_external_sessions"
            | "agent_session_folders"
            | "agent_mcp_list"
            | "list_agent_chat_profiles" => Ok(json!([])),
            "agent_profile_sessions" => Ok(json!([
                session(
                    root,
                    1,
                    "Make the made-up project greet people in several languages"
                ),
                session(root, 2, "Short one"),
            ])),
            "vcs_branches" => Ok(json!([{
                "name": BRANCH, "remote": false, "current": true, "upstream": null,
                "ahead": 0, "behind": 0, "lastCommitMs": null,
            }])),
            "agent_global_mcp" | "agent_live_mcp" => Ok(Value::Null),
            "vcs_branch_info" => Ok(json!({
                "head": BRANCH, "headCommit": null, "upstream": null,
                "ahead": 0, "behind": 0, "operation": null,
            })),
            _ => return None,
        };
        Some(outcome)
    }

    fn respond(&mut self, browsers: &BTreeMap<String, Client>, root: &str, args: &Value) {
        let waiting = self
            .entries
            .iter()
            .position(|e| e["type"] == "permission" && e["chosen"].is_null());
        let Some(index) = waiting else { return };
        let chosen = self.entries[index]["options"]
            .as_array()
            .and_then(|options| options.iter().find(|o| o["id"] == args["option"]))
            .map_or_else(|| json!("Cancelled"), |o| o["name"].clone());
        self.entries[index]["chosen"] = chosen;
        let event = json!({
            "type": "entry", "task": TASK, "subagent": null,
            "index": index, "entry": self.entries[index],
        });
        self.emit(browsers, &event);
        self.add(
            browsers,
            json!({ "type": "agent", "text": "Done: the demo command printed hello." }),
        );
        self.become_(browsers, root, "ready");
        self.emit(browsers, &json!({ "type": "turnCompleted", "task": TASK }));
    }

    pub(super) fn left(&mut self, label: &str) {
        self.subscribers.remove(label);
    }
}
