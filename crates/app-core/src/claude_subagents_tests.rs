use super::*;
use std::time::UNIX_EPOCH;
use tempfile::tempdir;

fn at(secs: u64) -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(secs)
}

fn tail(stop: Option<&str>, awaiting_reply: bool) -> TailState {
    TailState {
        last_stop_reason: stop.map(str::to_string),
        awaiting_reply,
        ..TailState::default()
    }
}

#[test]
fn agent_ids_cannot_climb_out_of_the_subagents_directory() {
    assert!(is_safe_agent_id("a646b0c50354182ba"));
    assert!(is_safe_agent_id("agent_1-b"));
    for bad in ["", "../x", "a/b", "a\\b", "a.b", "a b", &"x".repeat(65)] {
        assert!(!is_safe_agent_id(bad), "{bad:?}");
    }
}

#[test]
fn discovers_sub_agents_with_their_launch_metadata_newest_first() {
    let dir = tempdir().expect("tempdir");
    let transcript = dir.path().join("sess.jsonl");
    std::fs::write(&transcript, "").expect("write transcript");
    let subs = subagents_dir(&transcript);
    std::fs::create_dir_all(&subs).expect("create subagents dir");
    std::fs::write(subs.join("agent-old1.jsonl"), "{}\n").expect("write old agent");
    std::fs::write(
        subs.join("agent-old1.meta.json"),
        r#"{ "description": "Explore the repo", "agentType": "Explore", "model": "haiku" }"#,
    )
    .expect("write old meta");
    std::fs::File::options()
        .write(true)
        .open(subs.join("agent-old1.jsonl"))
        .and_then(|file| file.set_modified(at(1_000)))
        .expect("backdate old agent");
    std::fs::write(subs.join("agent-new2.jsonl"), "{}\n").expect("write new agent");
    std::fs::write(subs.join("agent-new2.meta.json"), "{ broken").expect("write broken meta");
    std::fs::write(subs.join("notes.txt"), "x").expect("write unrelated file");
    std::fs::write(subs.join("agent-.jsonl"), "x").expect("write nameless agent");

    let found = discover(&transcript);

    let ids: Vec<_> = found.iter().map(|f| f.agent_id.as_str()).collect();
    assert_eq!(ids, ["new2", "old1"]);
    assert_eq!(
        found[1].meta.description.as_deref(),
        Some("Explore the repo")
    );
    assert_eq!(found[1].meta.agent_type.as_deref(), Some("Explore"));
    assert_eq!(found[1].meta.model.as_deref(), Some("haiku"));
    assert_eq!(
        found[0].meta,
        SubAgentMeta::default(),
        "broken meta is empty"
    );
}

#[test]
fn a_session_without_a_subagents_directory_has_none() {
    let dir = tempdir().expect("tempdir");
    assert!(discover(&dir.path().join("sess.jsonl")).is_empty());
}

#[test]
fn resolves_a_sub_agent_transcript_only_for_a_safe_existing_id() {
    let dir = tempdir().expect("tempdir");
    let transcript = dir.path().join("sess.jsonl");
    let subs = subagents_dir(&transcript);
    std::fs::create_dir_all(&subs).expect("create subagents dir");
    std::fs::write(subs.join("agent-abc.jsonl"), "{}\n").expect("write agent");
    std::fs::write(dir.path().join("secret.jsonl"), "{}\n").expect("write sibling file");

    assert_eq!(
        subagent_path(&transcript, "abc"),
        Some(subs.join("agent-abc.jsonl"))
    );
    assert_eq!(subagent_path(&transcript, "missing"), None);
    assert_eq!(subagent_path(&transcript, "../../secret"), None);
}

#[test]
fn a_sub_agent_is_finished_once_its_last_reply_is_final() {
    let now = at(10_000);
    let fresh = at(9_990);

    assert_eq!(
        state_of(&tail(Some("end_turn"), false), fresh, now),
        SubAgentState::Finished
    );
    assert_eq!(
        state_of(&tail(Some("tool_use"), false), fresh, now),
        SubAgentState::Running,
        "waiting for a tool"
    );
    assert_eq!(
        state_of(&tail(Some("end_turn"), true), fresh, now),
        SubAgentState::Running,
        "a prompt arrived after the reply"
    );
    assert_eq!(
        state_of(&tail(None, false), fresh, now),
        SubAgentState::Running,
        "launched but no reply yet"
    );
}

#[test]
fn a_sub_agent_that_went_quiet_is_treated_as_ended() {
    let now = at(100_000);

    assert_eq!(
        state_of(&tail(Some("tool_use"), false), at(100_000 - 601), now),
        SubAgentState::Finished
    );
    assert_eq!(
        state_of(&tail(Some("tool_use"), false), at(100_000 - 599), now),
        SubAgentState::Running
    );
}
