use super::*;

#[test]
fn stats_serialize_with_camel_case_keys_and_lowercase_states() {
    let stats = ClaudeSessionStats {
        session_id: "s".to_string(),
        model_id: Some("claude-opus-5-5".to_string()),
        model_label: Some("Opus 5.5".to_string()),
        effort: Some("Medium".to_string()),
        display: Some("Opus 5.5 - Medium".to_string()),
        context: ContextUsage {
            tokens: 123_000,
            window: 200_000,
            auto_compact_threshold: 167_000,
        },
        cache: CacheHitRates {
            last_turn: Some(0.5),
            session: None,
        },
        sub_agents: vec![SubAgentSummary {
            agent_id: "a1".to_string(),
            description: None,
            agent_type: Some("general-purpose".to_string()),
            state: SubAgentState::Running,
            model_label: None,
            effort: None,
            context: ContextUsage::default(),
        }],
    };

    let value = serde_json::to_value(&stats).expect("serialize stats");

    assert_eq!(value["modelLabel"], "Opus 5.5");
    assert_eq!(value["context"]["autoCompactThreshold"], 167_000);
    assert_eq!(value["cache"]["lastTurn"], 0.5);
    assert_eq!(value["subAgents"][0]["state"], "running");
    assert_eq!(value["subAgents"][0]["agentType"], "general-purpose");
    let back: ClaudeSessionStats = serde_json::from_value(value).expect("round trip");
    assert_eq!(back, stats);
}
