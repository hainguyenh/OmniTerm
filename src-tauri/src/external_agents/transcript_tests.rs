//! Following the conversation of a Claude session outside OmniTerm, on made-up files.

use super::*;
use std::fs;

const FIRST: &str = "11111111-1111-4111-8111-111111111111";
const SECOND: &str = "22222222-2222-4222-8222-222222222222";

fn say(text: &str) -> String {
    format!("{{\"type\":\"user\",\"message\":{{\"content\":\"{text}\"}}}}\n")
}

struct Mock {
    profile: tempfile::TempDir,
    agent: ExternalAgent,
}

impl Mock {
    fn new() -> Self {
        let profile = tempfile::tempdir().expect("a temporary folder");
        let projects = profile.path().join("projects").join("C--mock-project");
        fs::create_dir_all(&projects).expect("a project folder");
        fs::create_dir_all(profile.path().join("sessions")).expect("a sessions folder");
        let agent = ExternalAgent {
            pid: 4242,
            started_at: 0,
            agent: AgentKind::Claude,
            folder: Some("C:\\mock\\project".to_string()),
            profile_name: "claude".to_string(),
            profile_dir: Some(profile.path().to_string_lossy().into_owned()),
        };
        Self { profile, agent }
    }

    fn session(&self, id: &str, text: &str) {
        let path = self
            .profile
            .path()
            .join("projects/C--mock-project")
            .join(format!("{id}.jsonl"));
        fs::write(path, text).expect("a transcript");
    }

    fn register(&self, id: &str) {
        let entry = format!("{{\"pid\":4242,\"sessionId\":\"{id}\"}}");
        fs::write(self.profile.path().join("sessions/4242.json"), entry).expect("an entry");
    }

    fn read(&self, session: Option<&str>, offset: u64) -> Option<ExternalTranscript> {
        read(&self.agent, session, offset, None).expect("a readable transcript")
    }
}

#[test]
fn follows_the_session_the_process_registered_and_starts_over_when_it_changes() {
    let mock = Mock::new();
    mock.session(FIRST, &say("one"));
    mock.session(SECOND, &say("two"));
    mock.register(FIRST);
    let first = mock.read(None, 0).expect("a session");
    assert_eq!(first.session_id, FIRST);
    assert!(first.chunk.text.contains("one") && first.chunk.reset);

    let more = mock
        .read(Some(FIRST), first.chunk.next_offset)
        .expect("a session");
    assert!(more.chunk.text.is_empty() && !more.chunk.reset);

    mock.register(SECOND);
    let second = mock
        .read(Some(FIRST), first.chunk.next_offset)
        .expect("a session");
    assert_eq!(second.session_id, SECOND);
    assert!(second.chunk.text.contains("two") && second.chunk.reset);
}

#[test]
fn falls_back_to_the_newest_session_of_the_folder() {
    let mut mock = Mock::new();
    assert!(mock.read(None, 0).is_none());
    mock.session(FIRST, &say("one"));
    assert_eq!(mock.read(None, 0).expect("a session").session_id, FIRST);
    // An entry that names no session file, or was written before this process started.
    mock.register("../../secrets");
    assert_eq!(mock.read(None, 0).expect("a session").session_id, FIRST);
    mock.register(SECOND);
    mock.agent.started_at = u64::MAX - 10;
    assert!(mock.read(None, 0).is_none());
}

#[test]
fn other_agents_have_no_conversation_to_follow() {
    let mut mock = Mock::new();
    mock.session(FIRST, &say("one"));
    mock.agent.agent = AgentKind::Codex;
    assert!(mock.read(None, 0).is_none());
}
