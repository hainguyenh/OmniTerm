use std::cell::Cell;

use serde_json::json;

use super::super::claude_bridge_run::{guard_reason_under, statusline_output};
use super::*;

const NOW: i64 = 1_790_000_000_000;
const PAUSED: UnguardedProcess = UnguardedProcess {
    pid: 4242,
    start_time: 1_789_990_000,
};

/// A profile with the bridge installed, at `five`% of its 5-hour window, under default limits.
fn profile_at(five: f64) -> tempfile::TempDir {
    let dir = tempfile::tempdir().expect("temp dir");
    let input = json!({ "rate_limits": { "five_hour": { "used_percentage": five } } }).to_string();
    statusline_output(dir.path(), &input, NOW, &|_: &str, _: &str| None);
    std::fs::write(bridge_file(dir.path()), json!({}).to_string()).expect("write bridge");
    dir
}

fn sub_agent() -> String {
    json!({ "hook_event_name": "PreToolUse", "tool_name": "Agent", "tool_input": {} }).to_string()
}

#[test]
fn lets_a_paused_agent_start_sub_agents_past_the_limit() {
    let dir = profile_at(95.0);
    write_unguarded(dir.path(), &[PAUSED]).expect("write");
    let under_paused = || {
        vec![
            UnguardedProcess {
                pid: 9,
                start_time: 1,
            },
            PAUSED,
        ]
    };
    assert_eq!(
        guard_reason_under(dir.path(), &sub_agent(), NOW, under_paused),
        None
    );
}

#[test]
fn still_blocks_every_other_agent_of_the_profile() {
    let dir = profile_at(95.0);
    write_unguarded(dir.path(), &[PAUSED]).expect("write");
    // The same pid started at another time is another process (the system reused the pid).
    let reused = || {
        vec![UnguardedProcess {
            pid: PAUSED.pid,
            start_time: 7,
        }]
    };
    assert!(guard_reason_under(dir.path(), &sub_agent(), NOW, reused).is_some());
    assert!(guard_reason_under(dir.path(), &sub_agent(), NOW, Vec::new).is_some());
}

#[test]
fn walks_the_process_table_only_for_a_blocked_sub_agent_of_a_profile_with_paused_agents() {
    let looked = Cell::new(0);
    let look = || {
        looked.set(looked.get() + 1);
        Vec::new()
    };
    let low = profile_at(10.0);
    write_unguarded(low.path(), &[PAUSED]).expect("write");
    assert_eq!(
        guard_reason_under(low.path(), &sub_agent(), NOW, look),
        None
    );
    let none_paused = profile_at(95.0);
    assert!(guard_reason_under(none_paused.path(), &sub_agent(), NOW, look).is_some());
    assert_eq!(looked.get(), 0);
}

#[test]
fn writes_only_into_a_profile_with_the_bridge_and_replaces_the_list() {
    let bare = tempfile::tempdir().expect("temp dir");
    assert!(write_unguarded(bare.path(), &[PAUSED]).is_err());
    assert!(!unguarded_file(bare.path()).exists());

    let dir = profile_at(50.0);
    write_unguarded(dir.path(), &[PAUSED]).expect("write");
    assert_eq!(read_unguarded(dir.path()), vec![PAUSED]);
    write_unguarded(dir.path(), &[]).expect("clear");
    assert!(read_unguarded(dir.path()).is_empty());
    std::fs::write(unguarded_file(dir.path()), "not json").expect("corrupt");
    assert!(read_unguarded(dir.path()).is_empty());
}

#[test]
fn finds_this_process_among_its_parents_ancestry() {
    // The test runner has a parent; whatever it is, it is named with its start time.
    let chain = ancestors();
    assert!(!chain.is_empty());
    assert!(chain
        .iter()
        .all(|process| process.pid != std::process::id()));
}
