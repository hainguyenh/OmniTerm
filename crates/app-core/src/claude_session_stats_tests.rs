use super::*;
use serde_json::json;
use std::fs;
use std::io::Write;
use tempfile::{tempdir, TempDir};

const SESSION: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";

fn reply(id: &str, model: &str, usage: [u64; 3], effort: Option<&str>, stop: &str) -> String {
    let mut record = json!({
        "type": "assistant",
        "message": {
            "id": id,
            "model": model,
            "stop_reason": stop,
            "usage": {
                "input_tokens": usage[0],
                "cache_creation_input_tokens": usage[1],
                "cache_read_input_tokens": usage[2],
            },
        },
    });
    if let Some(effort) = effort {
        record["effort"] = json!(effort);
    }
    format!("{record}\n")
}

fn append(path: &Path, text: &str) {
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .expect("open for append");
    file.write_all(text.as_bytes()).expect("append");
}

struct Fixture {
    _dir: TempDir,
    profile: PathBuf,
    transcript: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempdir().expect("tempdir");
        let project = dir.path().join("projects").join("D--work-proj");
        fs::create_dir_all(&project).expect("create project dir");
        Self {
            profile: dir.path().to_path_buf(),
            transcript: project.join(format!("{SESSION}.jsonl")),
            _dir: dir,
        }
    }

    fn sub_agent(&self, id: &str, meta: &str, transcript: &str) -> PathBuf {
        let dir = crate::claude_subagents::subagents_dir(&self.transcript);
        fs::create_dir_all(&dir).expect("create subagents dir");
        fs::write(dir.join(format!("agent-{id}.meta.json")), meta).expect("write meta");
        let path = dir.join(format!("agent-{id}.jsonl"));
        fs::write(&path, transcript).expect("write sub-agent");
        path
    }
}

fn stats(registry: &StatsRegistry, fixture: &Fixture) -> ClaudeSessionStats {
    registry
        .session_stats(
            &fixture.profile,
            SESSION,
            &AgentEnv::default(),
            SystemTime::now(),
        )
        .expect("stats for the session")
}

#[test]
fn reports_the_real_model_effort_context_and_cache_rates() {
    let fixture = Fixture::new();
    append(
        &fixture.transcript,
        &(reply(
            "m1",
            "claude-opus-5-5",
            [10, 30_000, 70_000],
            Some("high"),
            "tool_use",
        ) + &reply(
            "m2",
            "claude-opus-5-5",
            [3, 3_000, 119_997],
            Some("medium"),
            "end_turn",
        )),
    );
    let registry = StatsRegistry::default();

    let stats = stats(&registry, &fixture);

    assert_eq!(stats.model_id.as_deref(), Some("claude-opus-5-5"));
    assert_eq!(stats.model_label.as_deref(), Some("Opus 5.5"));
    assert_eq!(stats.effort.as_deref(), Some("Medium"));
    assert_eq!(stats.display.as_deref(), Some("Opus 5.5 - Medium"));
    assert_eq!(
        stats.context,
        ContextUsage {
            tokens: 123_000,
            window: 200_000,
            auto_compact_threshold: 167_000,
        }
    );
    assert_eq!(stats.cache.last_turn, Some(119_997.0 / 123_000.0));
    assert_eq!(stats.cache.session, Some(189_997.0 / 223_010.0));
    assert!(stats.sub_agents.is_empty());
}

#[test]
fn effort_falls_back_to_the_profile_settings_when_the_transcript_has_none() {
    let fixture = Fixture::new();
    append(
        &fixture.transcript,
        &reply("m1", "claude-sonnet-5-5", [1, 0, 9], None, "end_turn"),
    );
    fs::write(
        fixture.profile.join("settings.json"),
        r#"{ "modelSettings": { "claude-sonnet-5-5": { "effortLevel": "high" } } }"#,
    )
    .expect("write settings");
    let registry = StatsRegistry::default();

    let info = registry
        .model_info(&fixture.profile, SESSION)
        .expect("model info from the transcript");

    assert_eq!(info.model, "Sonnet 5.5");
    assert_eq!(info.effort.as_deref(), Some("High"));
    assert_eq!(info.display, "Sonnet 5.5 - High");
}

#[test]
fn a_session_without_a_reply_yet_has_no_model_so_the_caller_can_fall_back() {
    let fixture = Fixture::new();
    append(
        &fixture.transcript,
        &format!(
            "{}\n",
            json!({ "type": "user", "message": { "content": "hi" } })
        ),
    );
    let registry = StatsRegistry::default();

    assert_eq!(registry.model_info(&fixture.profile, SESSION), None);
    let stats = stats(&registry, &fixture);
    assert_eq!(stats.model_label, None);
    assert_eq!(stats.display, None);
    assert_eq!(stats.context.tokens, 0);
    assert_eq!(stats.cache, CacheHitRates::default());
}

#[test]
fn an_unknown_session_has_no_stats() {
    let fixture = Fixture::new();
    let registry = StatsRegistry::default();

    assert_eq!(registry.model_info(&fixture.profile, SESSION), None);
    assert!(registry
        .session_stats(
            &fixture.profile,
            SESSION,
            &AgentEnv::default(),
            SystemTime::now()
        )
        .is_none());
}

#[test]
fn later_polls_see_appended_replies() {
    let fixture = Fixture::new();
    append(
        &fixture.transcript,
        &reply("m1", "claude-opus-5-5", [1, 0, 99], Some("low"), "end_turn"),
    );
    let registry = StatsRegistry::default();
    assert_eq!(stats(&registry, &fixture).context.tokens, 100);

    append(
        &fixture.transcript,
        &reply(
            "m2",
            "claude-fable-5-2",
            [1, 0, 499],
            Some("high"),
            "end_turn",
        ),
    );
    let later = stats(&registry, &fixture);

    assert_eq!(later.display.as_deref(), Some("Fable 5.2 - High"));
    assert_eq!(later.context.tokens, 500);
    assert_eq!(later.cache.session, Some(598.0 / 600.0));
}

#[test]
fn lists_sub_agents_running_first_with_their_own_model_and_context() {
    let fixture = Fixture::new();
    append(
        &fixture.transcript,
        &reply(
            "m1",
            "claude-opus-5-5",
            [1, 0, 9],
            Some("medium"),
            "end_turn",
        ),
    );
    let sidechain = |id: &str, model: &str, tokens: u64, stop: &str, effort: &str| {
        let mut line = reply(id, model, [1, 0, tokens], Some(effort), stop);
        line = line.replace(
            "\"type\":\"assistant\"",
            "\"type\":\"assistant\",\"isSidechain\":true",
        );
        line
    };
    fixture.sub_agent(
        "done1",
        r#"{ "description": "Check the build", "agentType": "general-purpose", "model": "sonnet" }"#,
        &sidechain("s1", "claude-sonnet-5-5", 40_000, "end_turn", "high"),
    );
    fixture.sub_agent(
        "busy2",
        r#"{ "description": "Review the diff", "agentType": "code-reviewer" }"#,
        &sidechain("s2", "claude-haiku-5-5", 5_000, "tool_use", "low"),
    );
    fixture.sub_agent("fresh3", r#"{ "model": "opus" }"#, "");
    let registry = StatsRegistry::default();

    let stats = stats(&registry, &fixture);

    let by_id = |id: &str| {
        stats
            .sub_agents
            .iter()
            .find(|agent| agent.agent_id == id)
            .unwrap_or_else(|| panic!("sub-agent {id} listed"))
    };
    assert_eq!(stats.sub_agents.len(), 3);
    assert!(
        stats.sub_agents[..2]
            .iter()
            .all(|agent| agent.state == SubAgentState::Running),
        "running agents come first: {:?}",
        stats.sub_agents
    );
    let done = by_id("done1");
    assert_eq!(done.state, SubAgentState::Finished);
    assert_eq!(done.description.as_deref(), Some("Check the build"));
    assert_eq!(done.agent_type.as_deref(), Some("general-purpose"));
    assert_eq!(done.model_label.as_deref(), Some("Sonnet 5.5"));
    assert_eq!(done.effort.as_deref(), Some("High"));
    assert_eq!(done.context.tokens, 40_001);
    let busy = by_id("busy2");
    assert_eq!(busy.state, SubAgentState::Running);
    assert_eq!(busy.model_label.as_deref(), Some("Haiku 5.5"));
    let fresh = by_id("fresh3");
    assert_eq!(fresh.state, SubAgentState::Running);
    assert_eq!(
        fresh.model_label.as_deref(),
        Some("Opus"),
        "launch model, no reply yet"
    );
    assert_eq!(fresh.context.tokens, 0);
}

#[test]
fn a_sub_agent_finishing_flips_its_state_on_the_next_poll() {
    let fixture = Fixture::new();
    append(
        &fixture.transcript,
        &reply("m1", "claude-opus-5-5", [1, 0, 9], None, "end_turn"),
    );
    let path = fixture.sub_agent("w1", "{}", "");
    let registry = StatsRegistry::default();
    assert_eq!(
        stats(&registry, &fixture).sub_agents[0].state,
        SubAgentState::Running
    );

    append(
        &path,
        &reply("s1", "claude-sonnet-5-5", [1, 0, 9], None, "end_turn").replace(
            "\"type\":\"assistant\"",
            "\"type\":\"assistant\",\"isSidechain\":true",
        ),
    );

    assert_eq!(
        stats(&registry, &fixture).sub_agents[0].state,
        SubAgentState::Finished
    );
}

#[test]
fn caps_the_warm_tails_by_dropping_the_least_recently_used() {
    let fixture = Fixture::new();
    let registry = StatsRegistry::default();
    let files: Vec<PathBuf> = (0..MAX_TAILS + 3)
        .map(|n| {
            fixture.sub_agent(
                &format!("a{n}"),
                "{}",
                &reply("m", "claude-opus-5-5", [1, 0, 1], None, "end_turn"),
            )
        })
        .collect();

    for file in &files {
        assert!(registry.poll(file, true).is_some());
    }

    assert_eq!(registry.lock().tails.len(), MAX_TAILS);
    assert!(
        !registry.lock().tails.contains_key(&files[0]),
        "oldest evicted"
    );
}
