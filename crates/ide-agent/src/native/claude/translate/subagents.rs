//! A subagent's life as the CLI's `task_*` frames report it.
//!
//! A task keeps its `task_id` when it is resumed (a `SendMessage`, or the CLI itself) and
//! gets a new `run_id`; run ids sort in the order the runs opened. A run ends in a tool
//! result, a task notification or a task update, depending on how it was started, and
//! `background_tasks_changed` lists what runs in the background right now.

use super::{Child, Translator, Update, tools};
use crate::BACKGROUND_TASKS_UPDATE;
use app_core::agent_model::format_effort;
use app_core::claude_model_label::model_label;
use app_core::claude_session_tail::SessionTail;
use app_core::claude_subagents::subagent_path;
use serde_json::{Value, json};

const AGENT_TASK: &str = "local_agent";
/// The transcript can lag behind the stream, and a model without effort levels never has one.
const MAX_EFFORT_READS: u8 = 5;

fn text<'a>(msg: &'a Value, key: &str) -> Option<&'a str> {
    msg.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// The ACP stop reason of a task's terminal status; `None` while it isn't one.
fn stop_of(status: &str) -> Option<&'static str> {
    Some(match status {
        "completed" => "end_turn",
        "failed" => "error",
        "killed" | "stopped" | "cancelled" => "cancelled",
        _ => return None,
    })
}

impl Child {
    /// A frame of a run that a later one replaced.
    fn is_late(&self, run: Option<&str>) -> bool {
        matches!((run, self.run.as_deref()), (Some(frame), Some(current)) if frame < current)
    }
}

impl Translator {
    /// The model and effort subagent `card` runs on, from its message `msg`, when they changed.
    pub(super) fn child_runs_on(&mut self, card: &str, msg: &Value) -> Option<Update> {
        let child = self.children.get(card)?;
        let model = msg
            .pointer("/message/model")
            .and_then(Value::as_str)
            .filter(|m| !m.is_empty() && *m != "<synthetic>")
            .map(|m| model_label(m).unwrap_or_else(|| m.to_owned()));
        let mut effort = text(msg, "effort").map(format_effort);
        let read = effort.is_none() && child.effort.is_none() && child.effort_reads < MAX_EFFORT_READS;
        if read {
            effort = self.transcript_effort(card);
        }
        let child = self.children.get_mut(card)?;
        child.effort_reads += u8::from(read);
        let mut update = json!({ "sessionUpdate": "subagent_update", "sessionId": card });
        let mut changed = false;
        for (key, new, shown) in [("model", model, &mut child.model), ("effort", effort, &mut child.effort)] {
            if new.is_some() && new != *shown {
                update[key] = json!(new);
                *shown = new;
                changed = true;
            }
        }
        changed.then(|| Update { session: child.parent.clone(), update })
    }

    /// The effort in the subagent's own transcript: the stream doesn't always carry it.
    fn transcript_effort(&self, card: &str) -> Option<String> {
        let (agent, _) = self.agent_ids.iter().find(|(_, owner)| *owner == card)?;
        let path = subagent_path(self.transcript.as_deref()?, agent)?;
        let mut tail = SessionTail::new(true);
        tail.poll(&path).ok()?;
        tail.state().effort.as_deref().map(format_effort)
    }

    /// The subagent a task frame is about, by its task id, else the tool use it names.
    fn card_of(&self, msg: &Value) -> Option<String> {
        let by_task = text(msg, "task_id").and_then(|id| self.agent_ids.get(id));
        let tool = text(msg, "tool_use_id");
        by_task
            .cloned()
            .or_else(|| tool.filter(|t| self.children.contains_key(*t)).map(str::to_owned))
            .or_else(|| tool.and_then(|t| self.aliases.get(t)).cloned())
    }

    /// Whether the card's Agent tool call still has a result to bring the report.
    fn awaits_result(&self, card: &str) -> bool {
        self.children.get(card).is_some_and(|c| !c.resumed && c.background == Some(false))
            && self.tools.get(card).is_some_and(|t| tools::is_agent(&t.name))
    }

    pub(super) fn on_task_started(&mut self, msg: &Value) -> Option<Vec<Update>> {
        if !self.subagents || text(msg, "task_type") != Some(AGENT_TASK) {
            return None;
        }
        let task = text(msg, "task_id")?;
        let tool = text(msg, "tool_use_id");
        let run = text(msg, "run_id");
        let background = msg.get("is_backgrounded").and_then(Value::as_bool);
        if let Some(card) = self.agent_ids.get(task).cloned() {
            return Some(self.restarted(&card, tool, run, background, text(msg, "prompt")));
        }
        let card = tool.map_or_else(|| format!("task:{task}"), str::to_owned);
        let launcher = text(msg, "parent_task_id")
            .map(|id| self.agent_ids.get(id).cloned().unwrap_or_else(|| format!("task:{id}")));
        let mut out = Vec::new();
        if let Some(child) = self.children.get_mut(&card) {
            // Another task already runs under this tool use.
            if child.done || self.agent_ids.values().any(|owner| owner == &card) {
                return Some(Vec::new());
            }
            child.background = background;
            child.run = run.map(str::to_owned);
            child.launcher = launcher;
        } else {
            // Streamed task events may precede the completed Agent tool-use block.
            if card == self.root {
                return Some(out);
            }
            let Some(owner) = self.owner(msg.get("parent_tool_use_id").and_then(Value::as_str)) else {
                return Some(out);
            };
            let mut child = Child::new(owner.clone(), background);
            child.run = run.map(str::to_owned);
            child.launcher = launcher;
            self.children.insert(card.clone(), child);
            let title = text(msg, "subagent_type").or_else(|| text(msg, "agent_type")).unwrap_or("Agent");
            let update = json!({
                "sessionUpdate": "subagent_update", "sessionId": card, "title": title,
                "description": msg.get("description"), "capabilities": { "cancel": {} },
                "state": { "state": "running" },
            });
            out.push(Update { session: owner, update });
        }
        self.agent_ids.insert(task.to_owned(), card);
        // The list of background tasks may have come first, without the card to name.
        if self.background.iter().any(|t| text(t, "task_id") == Some(task)) {
            out.push(self.background_update());
        }
        Some(out)
    }

    /// `task_started` for a task that has a card: resumed, or the same run reported again.
    fn restarted(
        &mut self,
        card: &str,
        tool: Option<&str>,
        run: Option<&str>,
        background: Option<bool>,
        prompt: Option<&str>,
    ) -> Vec<Update> {
        let Some(child) = self.children.get_mut(card) else { return Vec::new() };
        let newer = matches!((run, child.run.as_deref()), (Some(next), Some(current)) if next > current);
        let other_tool = tool.filter(|t| *t != card);
        // Without run ids (older CLIs), only another tool use tells a resume from a repeat.
        let resumed = child.done && (newer || run.is_none() && other_tool.is_some());
        if !resumed && !newer {
            if !child.done && other_tool.is_none() {
                child.background = background;
            }
            return Vec::new();
        }
        child.run = run.map(str::to_owned);
        child.background = background;
        if let Some(tool) = other_tool {
            self.aliases.insert(tool.to_owned(), card.to_owned());
        }
        if !resumed {
            return Vec::new();
        }
        child.done = false;
        child.replied = false;
        child.resumed = true;
        child.last_text.clear();
        let parent = child.parent.clone();
        let update = json!({ "sessionUpdate": "subagent_update", "sessionId": card, "state": { "state": "running" } });
        let mut out = vec![Update { session: parent.clone(), update }];
        if let Some(prompt) = prompt {
            let message = json!({
                "sessionUpdate": "session_message", "messageId": format!("{card}:{}", run.unwrap_or("resume")),
                "senderSessionId": parent, "recipientSessionId": card,
                "content": [{ "type": "text", "text": prompt }],
            });
            out.push(Update { session: parent, update: message.clone() });
            out.push(Update { session: card.to_owned(), update: message });
        }
        out
    }

    /// A status change, or a foreground subagent moved to the background.
    pub(super) fn on_task_updated(&mut self, msg: &Value) -> Vec<Update> {
        let Some(card) = self.card_of(msg) else { return Vec::new() };
        let Some(child) = self.children.get_mut(&card) else { return Vec::new() };
        if child.is_late(text(msg, "run_id")) {
            return Vec::new();
        }
        if msg.pointer("/patch/is_backgrounded").and_then(Value::as_bool) == Some(true) {
            child.background = Some(true);
        }
        let stop = msg.pointer("/patch/status").and_then(Value::as_str).and_then(stop_of);
        match stop {
            Some(stop) if !self.awaits_result(&card) => self.finish_child(&card, stop, None),
            _ => Vec::new(),
        }
    }

    pub(super) fn on_task_notification(&mut self, msg: &Value) -> Vec<Update> {
        let Some(card) = self.card_of(msg) else { return Vec::new() };
        if self.awaits_result(&card) {
            return Vec::new();
        }
        let Some(child) = self.children.get(&card) else { return Vec::new() };
        if child.is_late(text(msg, "run_id")) {
            return Vec::new();
        }
        let stop = text(msg, "status").and_then(stop_of).unwrap_or("end_turn");
        let last = Some(child.last_text.clone()).filter(|t| !t.is_empty());
        let reply = last.or_else(|| text(msg, "summary").map(str::to_owned));
        if !child.done {
            return self.finish_child(&card, stop, reply);
        }
        // The card was settled by an earlier frame: the report still belongs on it.
        match reply {
            Some(reply) if !child.replied && stop == "end_turn" => {
                let parent = child.parent.clone();
                if let Some(child) = self.children.get_mut(&card) {
                    child.replied = true;
                }
                vec![super::reply_message(&card, &parent, &reply)]
            }
            _ => Vec::new(),
        }
    }

    /// A subagent in `waiting_task_ids` isn't in `tasks`, yet Claude Code will start it again
    /// once a command or monitor of its own ends: it stays listed as running until then.
    fn waiting_entry(&self, id: &str) -> Value {
        let call = self.agent_ids.get(id).and_then(|card| self.tools.get(card));
        let description = call.and_then(|t| text(&t.input, "description")).unwrap_or("Subagent");
        json!({ "task_id": id, "task_type": AGENT_TASK, "description": description })
    }

    /// The whole set of live background tasks. A subagent that left it has stopped running,
    /// whatever else was missed.
    pub(super) fn on_background_tasks(&mut self, msg: &Value) -> Vec<Update> {
        let Some(mut tasks) = msg.get("tasks").and_then(Value::as_array).cloned() else { return Vec::new() };
        for id in msg.get("waiting_task_ids").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str)
        {
            if !tasks.iter().any(|t| text(t, "task_id") == Some(id)) {
                tasks.push(self.waiting_entry(id));
            }
        }
        for task in &mut tasks {
            if task.get("task_type").and_then(Value::as_str) != Some("local_bash") {
                continue;
            }
            let call = text(task, "tool_use_id")
                .map(str::to_owned)
                .or_else(|| self.shell_calls.get(text(task, "task_id")?).cloned());
            if let Some(call) = call {
                if let Some(command) =
                    self.tools.get(&call).and_then(|t| t.input.get("command")).and_then(Value::as_str)
                {
                    task["command"] = json!(command);
                }
                task["tool_use_id"] = json!(call);
            }
        }
        let listed = |id: &str| tasks.iter().any(|t| text(t, "task_id") == Some(id));
        let gone: Vec<String> = self
            .background
            .iter()
            .filter(|t| text(t, "task_type") == Some(AGENT_TASK))
            .filter_map(|t| text(t, "task_id"))
            .filter(|id| !listed(id))
            .filter_map(|id| self.agent_ids.get(id).cloned())
            .collect();
        self.background = tasks;
        let mut out = vec![self.background_update()];
        for card in gone {
            if !self.awaits_result(&card) {
                out.extend(self.finish_child(&card, "end_turn", None));
            }
        }
        out
    }

    /// The background list, its subagents naming their cards.
    fn background_update(&mut self) -> Update {
        for task in &mut self.background {
            if let Some(card) = text(task, "task_id").and_then(|id| self.agent_ids.get(id))
                && task.get("task_type").and_then(Value::as_str) == Some(AGENT_TASK)
            {
                task["tool_use_id"] = json!(card);
            }
        }
        Update {
            session: self.root.clone(),
            update: json!({ "sessionUpdate": BACKGROUND_TASKS_UPDATE, "tasks": self.background }),
        }
    }

    /// A turn ended: what ran in its foreground is over, whether or not its end arrived.
    /// Background and nested subagents work on.
    pub fn settle_foreground(&mut self, cancelled: bool) -> Vec<Update> {
        let ids: Vec<String> = self
            .children
            .iter()
            .filter(|(_, c)| !c.done && c.launcher.is_none() && c.parent == self.root)
            // A tool call the CLI said nothing about was not sent to the background either.
            .filter(|(id, c)| match c.background {
                Some(background) => !background,
                None => !c.resumed && self.tools.contains_key(id.as_str()),
            })
            .map(|(id, _)| id.clone())
            .collect();
        let stop = if cancelled { "cancelled" } else { "end_turn" };
        ids.iter().flat_map(|id| self.finish_child(id, stop, None)).collect()
    }

    /// Subagent `card` ended. A foreground one it launched was blocking it, so it is over too.
    pub(super) fn finish_blocking(&mut self, card: &str, stop: &str) -> Vec<Update> {
        let ids: Vec<String> = self
            .children
            .iter()
            .filter(|(_, c)| !c.done && c.background == Some(false))
            .filter(|(_, c)| c.parent == card || c.launcher.as_deref() == Some(card))
            .map(|(id, _)| id.clone())
            .collect();
        let stop = if stop == "end_turn" { "end_turn" } else { "cancelled" };
        ids.iter().flat_map(|id| self.finish_child(id, stop, None)).collect()
    }
}
