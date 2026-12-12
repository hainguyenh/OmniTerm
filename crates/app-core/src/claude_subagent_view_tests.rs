use super::*;
use crate::claude_subagents::subagents_dir;
use serde_json::json;
use std::io::Write;
use tempfile::tempdir;

fn setup() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
    let dir = tempdir().expect("tempdir");
    let transcript = dir.path().join("sess.jsonl");
    let subs = subagents_dir(&transcript);
    std::fs::create_dir_all(&subs).expect("create subagents dir");
    let file = subs.join("agent-abc.jsonl");
    (dir, transcript, file)
}

fn record(role: &str, text: &str) -> String {
    let content = if role == "user" {
        json!(text)
    } else {
        json!([{ "type": "text", "text": text }])
    };
    format!(
        "{}\n",
        json!({ "type": role, "isSidechain": true, "message": { "content": content } })
    )
}

fn append(path: &Path, text: &str) {
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .expect("open sub-agent file");
    file.write_all(text.as_bytes()).expect("append");
}

#[test]
fn tails_a_growing_file_without_repeating_or_losing_text() {
    let (_dir, transcript, file) = setup();
    append(&file, &record("user", "Do the thing"));
    append(&file, &record("assistant", "On it."));

    let first = read_subagent_chunk(&transcript, "abc", 0, None).expect("first chunk");
    assert_eq!(
        first.text,
        "## User\n\nDo the thing\n\n## Claude\n\nOn it.\n\n"
    );
    assert!(!first.more && !first.reset);

    let idle = read_subagent_chunk(
        &transcript,
        "abc",
        first.next_offset,
        first.speaker.as_deref(),
    )
    .expect("idle chunk");
    assert_eq!(idle.text, "");
    assert_eq!(idle.next_offset, first.next_offset);

    append(&file, &record("assistant", "Done."));
    let next = read_subagent_chunk(
        &transcript,
        "abc",
        first.next_offset,
        first.speaker.as_deref(),
    )
    .expect("next chunk");
    assert_eq!(
        next.text, "Done.\n\n",
        "the reply continues under the same heading"
    );
}

#[test]
fn leaves_a_half_written_line_for_the_next_read() {
    let (_dir, transcript, file) = setup();
    let line = record("assistant", "Complete thought");
    let (head, rest) = line.split_at(line.len() / 2);
    append(&file, head);

    let partial = read_subagent_chunk(&transcript, "abc", 0, None).expect("partial");
    assert_eq!((partial.text.as_str(), partial.next_offset), ("", 0));
    assert!(!partial.more, "a pending line is not a backlog");

    append(&file, rest);
    let whole = read_subagent_chunk(&transcript, "abc", 0, None).expect("whole");
    assert!(whole.text.contains("Complete thought"), "{}", whole.text);
}

#[test]
fn a_file_shorter_than_the_offset_is_read_again_from_the_start() {
    let (_dir, transcript, file) = setup();
    append(&file, &record("assistant", "Fresh"));

    let chunk = read_subagent_chunk(&transcript, "abc", 99_999, Some("user")).expect("chunk");

    assert!(chunk.reset);
    assert_eq!(chunk.text, "## Claude\n\nFresh\n\n");
}

#[test]
fn refuses_unsafe_or_unknown_agents() {
    let (_dir, transcript, _file) = setup();
    for id in ["missing", "../sess", ""] {
        let error = read_subagent_chunk(&transcript, id, 0, None).expect_err(id);
        assert_eq!(error.kind(), io::ErrorKind::NotFound, "{id:?}");
    }
}
