//! A made-up agent running in a terminal OmniTerm did not start.

use std::collections::BTreeMap;

use serde_json::{json, Value};
use web_access::Client;

use crate::report;

const PID: u32 = 4242;
const STARTED: u64 = 1_790_000_000;
const SCREEN: &str = "\x1b[1;1H\x1b[0m\x1b[2K> Tidy the made-up notes\x1b[2;1H\x1b[0m\x1b[2K\
    \x1b[0;32mThe notes are tidy.\x1b[3;1H\x1b[0m\x1b[2K> ";
const CONVERSATION: &str =
    "## User\n\nTidy the made-up notes\n\n## Claude\n\nThe notes are tidy.\n\n";

#[derive(Default)]
pub(super) struct Outside {
    opened: u32,
    mirrors: BTreeMap<u32, (Client, u32)>,
}

impl Outside {
    pub(super) fn run(
        &mut self,
        client: &Client,
        root: &str,
        cmd: &str,
        args: &Value,
    ) -> Option<Result<Value, Value>> {
        let id = || args["id"].as_u64().and_then(|id| u32::try_from(id).ok());
        let value = match cmd {
            "outside_agents_list" => json!([{
                "pid": PID, "startedAt": STARTED, "agent": "claude",
                "folder": root, "profileName": "claude-demo",
            }]),
            "outside_agent_attach" => {
                let channel = args["onFrame"]["$channel"].as_u64()?;
                let channel = u32::try_from(channel).ok()?;
                self.opened += 1;
                client.channel(channel, json!({ "kind": "size", "cols": 100, "rows": 30 }));
                client.channel(channel, json!({ "kind": "data", "data": SCREEN }));
                self.mirrors.insert(self.opened, (client.clone(), channel));
                json!(self.opened)
            }
            "outside_agent_input" => {
                let data = args["data"].as_str().unwrap_or("");
                report(&json!({ "outside": data }));
                if let Some((client, channel)) = self.mirrors.get(&id()?) {
                    client.channel(*channel, json!({ "kind": "data", "data": data }));
                }
                Value::Null
            }
            "outside_agent_detach" => {
                self.mirrors.remove(&id()?);
                Value::Null
            }
            "outside_agent_transcript" => {
                let start = args["offset"].as_u64() == Some(0);
                json!({ "sessionId": "00000000-0000-4000-8000-000000000001", "chunk": {
                    "text": if start { CONVERSATION } else { "" },
                    "nextOffset": CONVERSATION.len(), "reset": start, "more": false,
                    "speaker": "Claude",
                } })
            }
            _ => return None,
        };
        Some(Ok(value))
    }

    pub(super) fn left(&mut self, label: &str) {
        self.mirrors
            .retain(|_, (client, _)| client.label() != label);
    }
}
