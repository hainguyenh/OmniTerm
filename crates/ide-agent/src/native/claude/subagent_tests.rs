//! Subagent lifecycles as Claude Code reports them in `task_*` frames (synthetic, shaped as
//! `tests/fixtures/claude/subagent.jsonl` and the frame schema of Claude Code 2.1.356).

use super::translate::{Translator, Update};
use crate::BACKGROUND_TASKS_UPDATE;
use serde_json::{Value, json};
use std::path::PathBuf;

fn translator() -> Translator {
    Translator::new("root", PathBuf::from("/w"), true)
}

fn tool_use(t: &mut Translator, parent: Value, id: &str, name: &str) -> Vec<Update> {
    t.on_message(&json!({"type": "assistant", "parent_tool_use_id": parent, "message": {"id": id, "model": "x",
        "content": [{"type": "tool_use", "id": id, "name": name, "input": {"description": "Build it"}}]}}))
}

fn system(t: &mut Translator, subtype: &str, mut fields: Value) -> Vec<Update> {
    fields["type"] = json!("system");
    fields["subtype"] = json!(subtype);
    t.on_message(&fields)
}

fn started(t: &mut Translator, task: &str, tool: &str, background: bool, run: &str) -> Vec<Update> {
    system(
        t,
        "task_started",
        json!({"task_type": "local_agent", "task_id": task, "tool_use_id": tool, "is_backgrounded": background,
            "run_id": run, "subagent_type": "general-purpose", "description": "Build it"}),
    )
}

fn notified(t: &mut Translator, task: &str, tool: &str, status: &str, run: &str) -> Vec<Update> {
    system(
        t,
        "task_notification",
        json!({"task_id": task, "tool_use_id": tool, "status": status, "summary": "all done", "run_id": run}),
    )
}

fn updated(t: &mut Translator, task: &str, patch: Value, run: &str) -> Vec<Update> {
    system(t, "task_updated", json!({"task_id": task, "patch": patch, "run_id": run}))
}

fn level(t: &mut Translator, tasks: &[&str]) -> Vec<Update> {
    let tasks: Vec<Value> = tasks.iter().map(|id| json!({"task_id": id, "task_type": "local_agent"})).collect();
    system(t, "background_tasks_changed", json!({ "tasks": tasks }))
}

fn result(t: &mut Translator, id: &str, structured: Value) -> Vec<Update> {
    t.on_message(&json!({"type": "user", "parent_tool_use_id": null,
        "message": {"content": [{"type": "tool_result", "tool_use_id": id, "content": "ok"}]},
        "tool_use_result": structured}))
}

/// The `(card, state, stopReason)` of each subagent report in `out`.
fn states(out: &[Update]) -> Vec<(String, String, String)> {
    let s = |v: &Value| v.as_str().unwrap_or_default().to_owned();
    out.iter()
        .filter(|u| u.update["sessionUpdate"] == "subagent_update")
        .map(|u| (s(&u.update["sessionId"]), s(&u.update["state"]["state"]), s(&u.update["state"]["stopReason"])))
        .collect()
}

fn running(card: &str) -> Vec<(String, String, String)> {
    vec![(card.to_owned(), "running".to_owned(), String::new())]
}

fn idle(card: &str, stop: &str) -> Vec<(String, String, String)> {
    vec![(card.to_owned(), "idle".to_owned(), stop.to_owned())]
}

/// A subagent launched by the Agent tool in the background that has finished its first run.
fn finished_builder(t: &mut Translator) {
    tool_use(t, Value::Null, "ag", "Agent");
    started(t, "a1", "ag", true, "r1");
    result(t, "ag", json!({"status": "async_launched"}));
    assert_eq!(states(&notified(t, "a1", "ag", "completed", "r1")), idle("ag", "end_turn"));
}

#[test]
fn a_subagent_resumed_by_message_shows_running_again_and_finishes() {
    let mut t = translator();
    finished_builder(&mut t);
    tool_use(&mut t, Value::Null, "sm", "SendMessage");
    assert_eq!(states(&started(&mut t, "a1", "sm", true, "r2")), running("ag"));
    assert_eq!(t.agent_of("ag").as_deref(), Some("a1"), "it can be stopped again");
    // Its work goes to its own session, whichever tool use the CLI files it under.
    for parent in ["ag", "sm"] {
        let out = tool_use(&mut t, json!(parent), &format!("bash-{parent}"), "Bash");
        assert_eq!(out[0].session, "ag", "{parent}");
    }
    assert_eq!(level(&mut t, &["a1"])[0].update["tasks"][0]["tool_use_id"], "ag");
    assert_eq!(states(&notified(&mut t, "a1", "sm", "completed", "r2")), idle("ag", "end_turn"));
}

#[test]
fn late_frames_of_an_earlier_run_do_not_settle_a_resumed_one() {
    let mut t = translator();
    finished_builder(&mut t);
    tool_use(&mut t, Value::Null, "sm", "SendMessage");
    started(&mut t, "a1", "sm", true, "r2");
    assert!(states(&updated(&mut t, "a1", json!({"status": "completed"}), "r1")).is_empty());
    assert!(states(&notified(&mut t, "a1", "ag", "completed", "r1")).is_empty());
    assert_eq!(t.agent_of("ag").as_deref(), Some("a1"));
    // A repeated start of a run that ended does not bring it back.
    notified(&mut t, "a1", "sm", "completed", "r2");
    assert!(started(&mut t, "a1", "sm", true, "r2").is_empty());
}

#[test]
fn a_subagent_moved_to_the_background_still_finishes() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "ag", "Task");
    started(&mut t, "a1", "ag", false, "r1");
    updated(&mut t, "a1", json!({"is_backgrounded": true}), "r1");
    assert!(result(&mut t, "ag", json!({"status": "async_launched"})).is_empty());
    assert_eq!(states(&notified(&mut t, "a1", "ag", "completed", "r1")), idle("ag", "end_turn"));
}

#[test]
fn a_stop_reported_only_as_a_task_update_settles_the_card() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "ag", "Agent");
    started(&mut t, "a1", "ag", true, "r1");
    assert!(states(&updated(&mut t, "a1", json!({"status": "running"}), "r1")).is_empty());
    assert_eq!(states(&updated(&mut t, "a1", json!({"status": "killed"}), "r1")), idle("ag", "cancelled"));
}

#[test]
fn a_foreground_subagent_waits_for_the_result_that_carries_its_report() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "ag", "Agent");
    started(&mut t, "a1", "ag", false, "r1");
    assert!(states(&updated(&mut t, "a1", json!({"status": "completed"}), "r1")).is_empty());
    assert!(notified(&mut t, "a1", "ag", "completed", "r1").is_empty());
    let done = result(&mut t, "ag", json!({"status": "completed", "content": [{"type": "text", "text": "built"}]}));
    assert_eq!(states(&done), idle("ag", "end_turn"));
    assert_eq!(done[1].update["content"][0]["text"], "built");
}

#[test]
fn a_subagent_not_launched_by_the_agent_tool_finishes_on_its_notification() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "sk", "Skill");
    assert_eq!(states(&started(&mut t, "a1", "sk", false, "r1")), running("sk"));
    assert_eq!(states(&notified(&mut t, "a1", "sk", "completed", "r1")), idle("sk", "end_turn"));
}

/// After the process was restarted the translator knows nothing of the first run.
#[test]
fn a_subagent_resumed_after_a_restart_gets_a_card_that_finishes() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "sm", "SendMessage");
    let out = started(&mut t, "a1", "sm", true, "r2");
    assert_eq!(states(&out), running("sm"));
    assert_eq!(out[0].update["title"], "general-purpose");
    assert!(states(&result(&mut t, "sm", json!({}))).is_empty());
    assert_eq!(states(&notified(&mut t, "a1", "sm", "completed", "r2")), idle("sm", "end_turn"));
}

#[test]
fn a_task_that_leaves_the_background_list_is_settled() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "ag", "Agent");
    started(&mut t, "a1", "ag", true, "r1");
    tool_use(&mut t, Value::Null, "fg", "Agent");
    started(&mut t, "a2", "fg", false, "r1");
    level(&mut t, &["a1"]);
    let out = level(&mut t, &[]);
    assert_eq!(states(&out), idle("ag", "end_turn"), "the foreground one was never listed");
    assert!(out.iter().any(|u| u.update["sessionUpdate"] == BACKGROUND_TASKS_UPDATE));
    // The notification that was still on its way brings the report, once.
    let late = notified(&mut t, "a1", "ag", "completed", "r1");
    assert_eq!(late.len(), 1);
    assert_eq!(late[0].update["content"][0]["text"], "all done");
    assert!(notified(&mut t, "a1", "ag", "completed", "r1").is_empty());
}

#[test]
fn a_background_list_sent_before_the_task_start_is_completed_with_the_card() {
    let mut t = translator();
    level(&mut t, &["a1"]);
    tool_use(&mut t, Value::Null, "ag", "Agent");
    let out = started(&mut t, "a1", "ag", true, "r1");
    let list = out.iter().find(|u| u.update["sessionUpdate"] == BACKGROUND_TASKS_UPDATE).expect("list sent again");
    assert_eq!(list.update["tasks"][0]["tool_use_id"], "ag");
}

#[test]
fn the_turn_end_settles_only_the_subagents_that_cannot_outlive_it() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "fg", "Agent");
    started(&mut t, "a1", "fg", false, "r1");
    tool_use(&mut t, Value::Null, "bg", "Agent");
    started(&mut t, "a2", "bg", true, "r1");
    // Started by the background one: in the foreground of *it*, not of the turn.
    tool_use(&mut t, json!("bg"), "in", "Agent");
    started(&mut t, "a3", "in", false, "r1");
    system(
        &mut t,
        "task_started",
        json!({"task_type": "local_agent", "task_id": "a4", "tool_use_id": "deep", "is_backgrounded": false,
            "parent_task_id": "a2"}),
    );
    assert_eq!(states(&t.settle_foreground(true)), idle("fg", "cancelled"));
    assert!(t.settle_foreground(true).is_empty());
    for card in ["bg", "in", "deep"] {
        assert!(t.agent_of(card).is_some(), "{card} still runs");
    }
}

/// A subagent that waits on a command of its own is not in `tasks`; `waiting_task_ids` names
/// it until Claude Code starts it again.
#[test]
fn a_subagent_waiting_to_be_started_again_still_runs_and_stays_listed() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "ag", "Agent");
    started(&mut t, "a1", "ag", true, "r1");
    level(&mut t, &["a1"]);
    let out = system(&mut t, "background_tasks_changed", json!({"tasks": [], "waiting_task_ids": ["a1"]}));
    assert!(states(&out).is_empty());
    let list = out.iter().find(|u| u.update["sessionUpdate"] == BACKGROUND_TASKS_UPDATE).expect("a list");
    assert_eq!(
        list.update["tasks"],
        json!([{"task_id": "a1", "task_type": "local_agent", "description": "Build it", "tool_use_id": "ag"}])
    );
    assert_eq!(states(&level(&mut t, &[])), idle("ag", "end_turn"), "given up: no longer waited for");
}

/// A foreground subagent blocks the call of the one that launched it, so it cannot be left
/// running once that one is done, whether or not its own end arrived.
#[test]
fn a_foreground_subagent_of_a_subagent_ends_with_its_parent() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "bg", "Agent");
    started(&mut t, "a1", "bg", true, "r1");
    // Launched through the parent's own tool use, and one the CLI only names by parent task.
    tool_use(&mut t, json!("bg"), "in", "Agent");
    started(&mut t, "a2", "in", false, "r1");
    system(
        &mut t,
        "task_started",
        json!({"task_type": "local_agent", "task_id": "a3", "tool_use_id": "deep", "is_backgrounded": false,
            "parent_task_id": "a1"}),
    );
    tool_use(&mut t, json!("bg"), "side", "Agent");
    started(&mut t, "a4", "side", true, "r1");
    let mut ended: Vec<String> = states(&notified(&mut t, "a1", "bg", "completed", "r1"))
        .into_iter()
        .filter(|(_, state, _)| state == "idle")
        .map(|(card, _, _)| card)
        .collect();
    ended.sort();
    assert_eq!(ended, ["bg", "deep", "in"]);
    assert!(t.agent_of("side").is_some(), "a background one works on");
}

/// Only the launch result may say that it went to the background.
#[test]
fn a_launch_result_that_says_background_keeps_the_card_past_the_turn() {
    let mut t = translator();
    tool_use(&mut t, Value::Null, "ag", "Agent");
    started(&mut t, "a1", "ag", false, "r1");
    result(&mut t, "ag", json!({"status": "async_launched"}));
    assert!(t.settle_foreground(false).is_empty());
    assert!(t.agent_of("ag").is_some());
}

#[test]
fn a_launch_nothing_was_heard_of_ends_with_the_turn() {
    // Stopped before the CLI said how it runs: no task frame and no result will come.
    let mut t = translator();
    tool_use(&mut t, Value::Null, "tool_a", "Agent");
    assert_eq!(states(&t.settle_foreground(true)), idle("tool_a", "cancelled"));
}

fn says(model: &str) -> Value {
    json!({"type": "assistant", "parent_tool_use_id": "ag", "message": {"id": "m", "model": model,
        "content": [{"type": "text", "text": "hm"}]}})
}

/// The model and effort the card is told of, with the session that is told.
fn runs_on(updates: &[Update]) -> Vec<(String, Value, Value)> {
    updates
        .iter()
        .filter(|u| u.update.get("model").is_some() || u.update.get("effort").is_some())
        .map(|u| (u.session.clone(), u.update["model"].clone(), u.update["effort"].clone()))
        .collect()
}

#[test]
fn a_card_shows_the_model_and_effort_its_subagent_runs_on() {
    let mut t = translator();
    let asked = t.on_message(&json!({"type": "assistant", "message": {"id": "m0", "content": [{"type": "tool_use",
        "id": "ag", "name": "Agent", "input": {"subagent_type": "Explore", "model": "opus", "effort": "low"}}]}}));
    assert_eq!(runs_on(&asked), [("root".into(), json!("Opus"), json!("Low"))]);
    // Its first message names the exact model; saying it again changes nothing.
    assert_eq!(runs_on(&t.on_message(&says("claude-opus-5-6"))), [("root".into(), json!("Opus 5.6"), Value::Null)]);
    assert!(runs_on(&t.on_message(&says("claude-opus-5-6"))).is_empty());
    // The CLI's own messages aren't a model's.
    assert!(runs_on(&t.on_message(&says("<synthetic>"))).is_empty());
}

#[test]
fn an_effort_the_stream_does_not_carry_comes_from_the_subagents_transcript() {
    let dir = tempfile::tempdir().unwrap();
    let mut t = translator().with_transcript(Some(dir.path().join("root.jsonl")));
    tool_use(&mut t, Value::Null, "ag", "Agent");
    started(&mut t, "a1", "ag", false, "r1");
    // Not written yet: read again with the next message.
    assert_eq!(runs_on(&t.on_message(&says("claude-opus-5-6"))), [("root".into(), json!("Opus 5.6"), Value::Null)]);
    let subagents = dir.path().join("root").join("subagents");
    std::fs::create_dir_all(&subagents).unwrap();
    let line = json!({"type": "assistant", "isSidechain": true, "effort": "high",
        "message": {"id": "m", "role": "assistant", "model": "claude-opus-5-6", "content": []}});
    std::fs::write(subagents.join("agent-a1.jsonl"), format!("{line}\n")).unwrap();
    assert_eq!(runs_on(&t.on_message(&says("claude-opus-5-6"))), [("root".into(), Value::Null, json!("High"))]);
}
