use super::*;
use serde_json::json;
use std::fs::OpenOptions;
use std::io::Write;
use tempfile::tempdir;

fn assistant(id: &str, model: &str, usage: [u64; 3], effort: &str, stop: &str) -> String {
    json!({
        "type": "assistant",
        "effort": effort,
        "perTurnEffort": effort,
        "message": {
            "id": id,
            "model": model,
            "stop_reason": stop,
            "usage": {
                "input_tokens": usage[0],
                "cache_creation_input_tokens": usage[1],
                "cache_read_input_tokens": usage[2],
                "output_tokens": 9,
            },
        },
    })
    .to_string()
}

fn append(path: &Path, text: &str) {
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .expect("open transcript for append");
    file.write_all(text.as_bytes())
        .expect("append to transcript");
}

#[test]
fn keeps_the_last_model_effort_and_usage() {
    let dir = tempdir().expect("tempdir");
    let path = dir.path().join("s.jsonl");
    append(
        &path,
        &format!(
            "{}\n{}\n{}\n",
            json!({ "type": "user", "message": { "content": "hi" } }),
            assistant("m1", "claude-sonnet-5-5", [2, 100, 900], "high", "tool_use"),
            assistant(
                "m2",
                "claude-opus-5-5",
                [3, 50, 1_000],
                "medium",
                "end_turn"
            ),
        ),
    );
    let mut tail = SessionTail::new(false);

    assert!(tail.poll(&path).expect("first poll"));

    let state = tail.state();
    assert_eq!(state.model_id.as_deref(), Some("claude-opus-5-5"));
    assert_eq!(state.effort.as_deref(), Some("medium"));
    assert_eq!(state.last_stop_reason.as_deref(), Some("end_turn"));
    assert!(!state.awaiting_reply);
    let last = state.last_usage.expect("usage of the last response");
    assert_eq!(last.context_tokens(), 1_053);
    assert_eq!(state.session_usage.cache_read, 1_900);
    assert_eq!(state.session_usage.input, 5);
}

#[test]
fn counts_a_response_once_however_many_lines_it_spans() {
    let dir = tempdir().expect("tempdir");
    let path = dir.path().join("s.jsonl");
    let line = assistant("m1", "claude-opus-5-5", [1, 0, 99], "low", "end_turn");
    append(&path, &format!("{line}\n{line}\n{line}\n"));
    let mut tail = SessionTail::new(false);

    tail.poll(&path).expect("poll");

    let totals = tail.state().session_usage;
    assert_eq!((totals.input, totals.cache_read), (1, 99));
    assert_eq!(totals.cache_hit_rate(), Some(0.99));
}

#[test]
fn reads_only_appended_bytes_and_waits_for_a_complete_line() {
    let dir = tempdir().expect("tempdir");
    let path = dir.path().join("s.jsonl");
    let first = assistant("m1", "claude-opus-5-5", [1, 0, 10], "low", "end_turn");
    append(&path, &format!("{first}\n"));
    let mut tail = SessionTail::new(false);
    tail.poll(&path).expect("first poll");
    assert!(
        !tail.poll(&path).expect("idle poll"),
        "nothing was appended"
    );

    let second = assistant("m2", "claude-opus-5-5", [1, 0, 30], "low", "end_turn");
    let (head, rest) = second.split_at(second.len() / 2);
    append(&path, head);
    assert!(!tail.poll(&path).expect("half a line"));
    assert_eq!(tail.state().session_usage.cache_read, 10);

    append(&path, &format!("{rest}\n"));
    assert!(tail.poll(&path).expect("rest of the line"));
    assert_eq!(tail.state().session_usage.cache_read, 40);
    assert_eq!(tail.state().last_usage.map(Usage::context_tokens), Some(31));
}

#[test]
fn starts_over_when_the_file_is_replaced_by_a_shorter_one() {
    let dir = tempdir().expect("tempdir");
    let path = dir.path().join("s.jsonl");
    let long = assistant("m1", "claude-opus-5-5", [1, 0, 500], "low", "end_turn");
    append(&path, &format!("{long}\n{long}\n"));
    let mut tail = SessionTail::new(false);
    tail.poll(&path).expect("poll");

    std::fs::write(
        &path,
        format!(
            "{}\n",
            assistant("m9", "claude-haiku-5-5", [1, 0, 2], "low", "end_turn")
        ),
    )
    .expect("replace transcript");
    tail.poll(&path).expect("poll after replace");

    assert_eq!(tail.state().model_id.as_deref(), Some("claude-haiku-5-5"));
    assert_eq!(tail.state().session_usage.cache_read, 2);
}

#[test]
fn ignores_synthetic_replies_sidechains_and_malformed_lines() {
    let dir = tempdir().expect("tempdir");
    let path = dir.path().join("s.jsonl");
    let side = json!({
        "type": "assistant",
        "isSidechain": true,
        "message": { "id": "x", "model": "claude-haiku-5-5", "usage": { "input_tokens": 7 } },
    });
    append(
        &path,
        &format!(
            "{}\n{side}\n{{ not json \"assistant\"\n{}\n",
            assistant("m1", "claude-opus-5-5", [4, 0, 6], "high", "end_turn"),
            json!({ "type": "assistant", "message": { "model": "<synthetic>", "usage": { "input_tokens": 0 } } }),
        ),
    );
    let mut main = SessionTail::new(false);
    let mut sub = SessionTail::new(true);

    main.poll(&path).expect("main poll");
    sub.poll(&path).expect("sub poll");

    assert_eq!(main.state().model_id.as_deref(), Some("claude-opus-5-5"));
    assert_eq!(main.state().last_usage.map(Usage::context_tokens), Some(10));
    assert_eq!(sub.state().model_id.as_deref(), Some("claude-haiku-5-5"));
    assert_eq!(sub.state().session_usage.input, 11);
}

#[test]
fn a_prompt_after_the_last_reply_means_the_agent_is_still_working() {
    let dir = tempdir().expect("tempdir");
    let path = dir.path().join("s.jsonl");
    append(
        &path,
        &format!(
            "{}\n{}\n",
            assistant("m1", "claude-opus-5-5", [1, 0, 1], "low", "tool_use"),
            json!({ "type": "user", "message": { "content": [{ "type": "tool_result" }] } }),
        ),
    );
    let mut tail = SessionTail::new(false);

    tail.poll(&path).expect("poll");

    assert!(tail.state().awaiting_reply);
    assert_eq!(tail.state().last_stop_reason.as_deref(), Some("tool_use"));
}

#[test]
fn cache_hit_rate_is_none_for_an_empty_request() {
    assert_eq!(Usage::default().cache_hit_rate(), None);
    let usage = Usage {
        input: 25,
        cache_creation: 25,
        cache_read: 50,
    };
    assert_eq!(usage.cache_hit_rate(), Some(0.5));
}

#[test]
fn a_missing_file_is_an_error_not_a_panic() {
    let dir = tempdir().expect("tempdir");
    let mut tail = SessionTail::new(false);
    assert!(tail.poll(&dir.path().join("gone.jsonl")).is_err());
}
