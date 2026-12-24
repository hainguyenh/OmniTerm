//! A chat full of made-up data for the chat screens: queued messages, a command with an argument
//! hint, a named profile, earlier turns with edits, a background run, cost and quota. The test
//! asks for it on stdin: `{"scene":{"status":"running","queue":true}}`.

use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use super::chat::TASK;

/// What the scene adds to the chat's task, and the queued messages it can edit.
pub(super) struct Scene {
    pub(super) queue: Vec<Value>,
    pub(super) title: Option<String>,
}

pub(super) const TITLE: &str = "Greet the reader";

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0))
}

fn queued(id: &str, text: &str) -> Value {
    json!({ "id": id, "prompt": { "text": text, "files": [], "images": [] }, "deliveryUncertain": false })
}

pub(super) fn commands() -> Value {
    json!([{
        "name": "review", "description": "Review a made-up pull request",
        "hint": "<pr-number> [--quick]", "source": "skill",
    }])
}

impl Scene {
    pub(super) fn new(queue: bool) -> Self {
        let queue = if queue {
            vec![
                queued("q1", "First queued: greet in Norwegian."),
                queued("q2", "Second queued: greet in Swedish, and keep this message long enough that it has to be cut off on a narrow screen."),
                queued("q3", "Third queued: greet in Korean."),
            ]
        } else {
            Vec::new()
        };
        Self { queue, title: None }
    }

    /// The fields the scene sets on the plain demo task.
    pub(super) fn apply(&self, task: &mut Value) {
        task["title"] = json!(self.title.as_deref().unwrap_or(TITLE));
        if self.title.is_some() {
            task["originalTitle"] = json!(TITLE);
        }
        task["profileId"] = json!("work");
        task["profileBindingKey"] = json!("demo-binding");
        task["commands"] = commands();
        task["queue"] = json!(self.queue);
        task["capabilities"] =
            json!({ "rollback": true, "steer": true, "backgroundTasks": true, "images": true });
        task["usage"] = json!({
            "used": 84_000, "size": 200_000, "cost": { "amount": 12.34, "currency": "USD" },
        });
        task["background"] = json!([{
            "id": "bg1", "kind": "local_bash", "toolUseId": "tool-bg",
            "description": "Watch the made-up test suite of the greeting project",
            "command": "pnpm vitest --watch --reporter=verbose src/greetings/very/deeply/nested/folder/greet.test.ts",
            "output": (1..=60)
                .map(|n| format!("ok {n} - greets reader number {n} in the made-up language without a line break at all"))
                .collect::<Vec<_>>()
                .join("\n"),
            "startedMs": now_ms() - 95_000,
        }]);
    }

    pub(super) fn entries() -> Vec<Value> {
        let now = now_ms();
        let user = |text: &str, ago: u64, took: u64| {
            json!({
                "type": "user", "text": text, "attachments": [],
                "sentMs": now - ago, "doneMs": now - ago + took,
            })
        };
        let edit = |id: &str, added: u32, removed: u32| {
            json!({
                "type": "tool", "id": id, "title": "Edit src/greet.ts", "kind": "edit",
                "status": "completed", "locations": [], "output": null,
                "diffs": [{ "path": "C:/demo/demo-project/src/greet.ts", "added": added, "removed": removed }],
            })
        };
        vec![
            user("Say hello to the reader.", 90_000_000, 40_000),
            json!({ "type": "agent", "text": "Hello from the demo agent. Send me a message." }),
            user(
                "Rewrite the greeting so that it covers several languages, keeps the reader's name, \
                 and explains every choice in a comment above the function. This prompt is long on purpose.",
                3_600_000,
                754_000,
            ),
            edit("tool-1", 128, 17),
            json!({ "type": "agent", "text": "I rewrote the greeting." }),
            user(
                "Averyveryverylongunbrokenidentifierthatmustwrapinsteadofwideningtherewindlist_0123456789_0123456789",
                600_000,
                61_000,
            ),
            edit("tool-2", 3, 2),
            json!({ "type": "agent", "text": "Done: the demo project greets people." }),
        ]
    }

    /// Account quota and credits, as a session reports them after it starts.
    pub(super) fn reports() -> [Value; 2] {
        let now = now_ms();
        [
            json!({
                "type": "limits", "task": TASK, "provider": "claude", "reportedMs": now,
                "credits": { "hasCredits": true, "unlimited": false, "balance": "25.00 USD" },
                "limits": [
                    { "window": "five_hour", "usedPercent": 42, "resetsMs": now + 7_200_000 },
                    { "window": "seven_day", "usedPercent": 87, "resetsMs": now + 259_200_000 },
                ],
            }),
            json!({ "type": "account", "task": TASK, "credits": null, "resetCredits": 2 }),
        ]
    }

    /// Moves, merges or drops a queued message; `false` when it is not there any more.
    pub(super) fn edit_queue(&mut self, cmd: &str, args: &Value) -> Option<Value> {
        let position = |queue: &[Value], id: &Value| queue.iter().position(|q| &q["id"] == id);
        let from = position(&self.queue, &args["queued"])?;
        let item = self.queue.remove(from);
        match cmd {
            "agent_move_queued" => {
                let to = position(&self.queue, &args["before"]).unwrap_or(self.queue.len());
                self.queue.insert(to, item.clone());
            }
            "agent_merge_queued" => {
                let into = position(&self.queue, &args["into"])?;
                let text = format!(
                    "{}\n{}",
                    self.queue[into]["prompt"]["text"].as_str().unwrap_or(""),
                    item["prompt"]["text"].as_str().unwrap_or(""),
                );
                self.queue[into]["prompt"]["text"] = json!(text);
            }
            _ => {}
        }
        Some(item)
    }
}
