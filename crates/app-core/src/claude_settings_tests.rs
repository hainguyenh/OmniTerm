use super::*;
use serde_json::json;
use tempfile::tempdir;

fn settings(value: Value) -> ClaudeSettings {
    ClaudeSettings::parse(&value)
}

#[test]
fn effort_prefers_the_transcript_then_env_then_model_then_global_settings() {
    let configured = settings(json!({
        "effortLevel": "low",
        "modelSettings": { "claude-opus-5-5": { "effortLevel": "high" } },
    }));
    let env = AgentEnv {
        effort: Some("xhigh".to_string()),
        ..AgentEnv::default()
    };
    let none = AgentEnv::default();
    let opus = Some("claude-opus-5-5");

    let from_transcript = resolve_effort(Some("medium"), &env, &configured, opus);
    let from_env = resolve_effort(None, &env, &configured, opus);
    let from_model = resolve_effort(None, &none, &configured, opus);
    let from_global = resolve_effort(None, &none, &configured, Some("claude-haiku-5-5"));
    let nothing = resolve_effort(Some(""), &none, &ClaudeSettings::default(), opus);

    assert_eq!(from_transcript.as_deref(), Some("medium"));
    assert_eq!(from_env.as_deref(), Some("xhigh"));
    assert_eq!(from_model.as_deref(), Some("high"));
    assert_eq!(from_global.as_deref(), Some("low"));
    assert_eq!(nothing, None);
}

#[test]
fn standard_window_compacts_at_167k() {
    let usage = context_usage(
        123_000,
        Some("claude-opus-5-5"),
        &AgentEnv::default(),
        &ClaudeSettings::default(),
        true,
    );

    assert_eq!(usage.tokens, 123_000);
    assert_eq!(usage.window, 200_000);
    assert_eq!(usage.auto_compact_threshold, 167_000);
}

#[test]
fn the_one_million_suffix_or_a_fuller_context_selects_the_large_window() {
    let by_suffix = settings(json!({ "model": "opus[1M]" }));
    let from_settings = context_usage(10, None, &AgentEnv::default(), &by_suffix, true);
    assert_eq!(from_settings.window, 1_000_000);
    assert_eq!(from_settings.auto_compact_threshold, 967_000);

    let env = AgentEnv {
        model: Some("sonnet[1m]".to_string()),
        ..AgentEnv::default()
    };
    let main = context_usage(10, None, &env, &ClaudeSettings::default(), true);
    let sub_agent = context_usage(10, None, &env, &ClaudeSettings::default(), false);
    assert_eq!(main.window, 1_000_000);
    assert_eq!(
        sub_agent.window, 200_000,
        "a sub-agent does not inherit the main model's suffix"
    );

    let overfull = context_usage(
        250_000,
        None,
        &AgentEnv::default(),
        &ClaudeSettings::default(),
        false,
    );
    assert_eq!(overfull.window, 1_000_000);
}

#[test]
fn window_caps_apply_env_first_then_model_then_global() {
    let configured = settings(json!({
        "autoCompactWindow": 400_000,
        "modelSettings": {
            "claude-opus-5-5": { "autoCompactWindow": 300_000 },
            "claude-sonnet-5-5": { "autoCompactWindow": "auto" },
        },
        "model": "opus[1m]",
    }));
    let env_cap = AgentEnv {
        compact_window: Some(250_000),
        ..AgentEnv::default()
    };
    let threshold = |model, env: &AgentEnv| {
        context_usage(1, Some(model), env, &configured, true).auto_compact_threshold
    };

    assert_eq!(threshold("claude-opus-5-5", &env_cap), 217_000);
    assert_eq!(threshold("claude-opus-5-5", &AgentEnv::default()), 267_000);
    assert_eq!(
        threshold("claude-sonnet-5-5", &AgentEnv::default()),
        367_000,
        "`auto` falls through to the global cap"
    );
}

#[test]
fn a_cap_above_200k_implies_the_large_window_and_a_lower_cap_shrinks_it() {
    let capped = settings(json!({ "autoCompactWindow": 400_000 }));
    let large = context_usage(1, None, &AgentEnv::default(), &capped, true);
    assert_eq!(large.window, 1_000_000);
    assert_eq!(large.auto_compact_threshold, 367_000);

    let small = settings(json!({ "autoCompactWindow": 100_000 }));
    let shrunk = context_usage(1, None, &AgentEnv::default(), &small, true);
    assert_eq!(shrunk.window, 200_000);
    assert_eq!(shrunk.auto_compact_threshold, 67_000);
}

#[test]
fn the_shared_cap_only_vouches_for_the_main_sessions_model() {
    let capped = settings(json!({
        "autoCompactWindow": 400_000,
        "modelSettings": { "claude-opus-5-5": { "autoCompactWindow": 300_000 } },
    }));
    let env = AgentEnv::default();

    let sub_agent = context_usage(1, Some("claude-haiku-5-5"), &env, &capped, false);
    let explicit = context_usage(1, Some("claude-opus-5-5"), &env, &capped, false);

    assert_eq!(sub_agent.window, 200_000);
    assert_eq!(sub_agent.auto_compact_threshold, 167_000);
    assert_eq!(
        explicit.window, 1_000_000,
        "its own per-model cap is explicit"
    );
    assert_eq!(explicit.auto_compact_threshold, 267_000);
}

#[test]
fn percentage_override_only_lowers_the_trigger() {
    let at = |pct| {
        let env = AgentEnv {
            compact_pct: Some(pct),
            ..AgentEnv::default()
        };
        context_usage(1, None, &env, &ClaudeSettings::default(), true).auto_compact_threshold
    };

    assert_eq!(at(50.0), 90_000);
    assert_eq!(at(99.0), 167_000, "never above the built-in trigger");
    assert_eq!(at(0.0), 167_000, "an out-of-range value is ignored");
    assert_eq!(at(150.0), 167_000);
}

#[test]
fn loads_settings_from_the_profile_and_tolerates_a_missing_or_broken_file() {
    let dir = tempdir().expect("tempdir");
    assert_eq!(ClaudeSettings::load(dir.path()), ClaudeSettings::default());
    std::fs::write(dir.path().join("settings.json"), "{ nope").expect("write broken settings");
    assert_eq!(ClaudeSettings::load(dir.path()), ClaudeSettings::default());
    std::fs::write(
        dir.path().join("settings.json"),
        r#"{ "effortLevel": " medium ", "autoCompactWindow": 300000 }"#,
    )
    .expect("write settings");

    let loaded = ClaudeSettings::load(dir.path());

    assert_eq!(
        resolve_effort(None, &AgentEnv::default(), &loaded, None).as_deref(),
        Some("medium")
    );
    assert_eq!(loaded.compact_window, Some(300_000));
}
