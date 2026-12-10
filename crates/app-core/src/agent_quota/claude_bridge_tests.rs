use serde_json::json;

use super::*;

const NOW: i64 = 1_790_000_000_000;
const RESET_S: i64 = 1_790_003_600;

fn input(five: f64, week: f64) -> Value {
    json!({
        "session_id": "s1",
        "cost": { "total_cost_usd": 1.25 },
        "rate_limits": {
            "five_hour": { "used_percentage": five, "resets_at": RESET_S },
            "seven_day": { "used_percentage": week, "resets_at": RESET_S + 86_400 },
        },
    })
}

fn record(five: f64, week: f64, written: i64) -> String {
    usage_record(&input(five, week), written)
        .expect("a record")
        .to_string()
}

#[test]
fn keeps_only_the_rate_limit_windows_of_the_status_line_input() {
    let kept = usage_record(&input(42.0, 13.0), NOW).expect("a record");
    assert_eq!(kept["writtenAt"], NOW);
    assert_eq!(kept["rateLimits"]["five_hour"]["used_percentage"], 42.0);
    assert_eq!(
        kept["rateLimits"]["seven_day"]["resets_at"],
        (RESET_S + 86_400) as f64
    );
    assert!(
        kept.get("cost").is_none(),
        "nothing but the windows is stored"
    );
}

#[test]
fn stores_nothing_before_the_first_reply_or_without_numeric_windows() {
    assert_eq!(usage_record(&json!({ "session_id": "s1" }), NOW), None);
    assert_eq!(usage_record(&json!({ "rate_limits": {} }), NOW), None);
    let text = json!({ "rate_limits": { "five_hour": { "used_percentage": "high" } } });
    assert_eq!(usage_record(&text, NOW), None);
}

#[test]
fn reads_a_fresh_record_as_a_statusline_reading_in_milliseconds() {
    let snapshot = parse_usage_record(&record(42.0, 13.0, NOW - 1_000), NOW).expect("a reading");
    assert_eq!(snapshot.source, Some(QuotaSource::Statusline));
    assert_eq!(snapshot.fetched_at, NOW - 1_000);
    assert_eq!(
        snapshot
            .windows
            .iter()
            .map(|window| (window.kind, window.used_pct, window.resets_at))
            .collect::<Vec<_>>(),
        [
            (WindowKind::Session, 42.0, Some(RESET_S * 1000)),
            (WindowKind::Weekly, 13.0, Some((RESET_S + 86_400) * 1000)),
        ]
    );
}

#[test]
fn distrusts_old_future_malformed_and_rolled_over_records() {
    assert_eq!(
        parse_usage_record(&record(42.0, 13.0, NOW - MAX_AGE_MS - 1), NOW),
        None
    );
    assert_eq!(
        parse_usage_record(&record(42.0, 13.0, NOW + 120_000), NOW),
        None
    );
    assert_eq!(parse_usage_record("not json", NOW), None);
    assert_eq!(
        parse_usage_record(&json!({ "writtenAt": NOW }).to_string(), NOW),
        None
    );
    // Written before every reset, read after them: no percentage belongs to the current windows.
    let after_week = (RESET_S + 86_400) * 1000 + 1;
    assert_eq!(
        parse_usage_record(&record(42.0, 13.0, after_week - 1_000), after_week),
        None
    );
}

#[test]
fn leaves_out_only_the_window_that_rolled_over() {
    // The 5-hour window reset since the record was written; the weekly one still holds.
    let after_reset = RESET_S * 1000 + 1;
    let snapshot = parse_usage_record(&record(42.0, 13.0, after_reset - 1_000), after_reset)
        .expect("the weekly window");
    assert_eq!(snapshot.windows.len(), 1);
    assert_eq!(snapshot.windows[0].kind, WindowKind::Weekly);
    assert_eq!(snapshot.windows[0].used_pct, 13.0);
}

#[test]
fn the_last_record_serves_the_status_line_at_any_age() {
    let old = NOW - 5 * MAX_AGE_MS;
    let raw = record(42.0, 13.0, old);
    assert_eq!(parse_usage_record(&raw, NOW), None);
    let last = last_usage_record(&raw, NOW).expect("the last record");
    assert_eq!(last.windows.len(), 2);
    assert_eq!(last_usage_record("not json", NOW), None);
}

#[test]
fn the_last_record_counts_a_window_that_rolled_over_as_unused() {
    // Read after both resets: nothing drew on the new windows, or the agent would have reported.
    let after_week = (RESET_S + 86_400) * 1000 + 1;
    let last = last_usage_record(&record(42.0, 13.0, NOW), after_week).expect("the last record");
    assert_eq!(last.fetched_at, NOW);
    assert_eq!(last.windows.len(), 2);
    assert!(last
        .windows
        .iter()
        .all(|window| window.used_pct == 0.0 && window.resets_at.is_none()));
}

#[test]
fn reads_how_full_the_context_window_is() {
    assert_eq!(
        context_pct(&json!({ "context_window": { "used_percentage": 31.6 } })),
        Some(31.6)
    );
    let worked_out = json!({
        "context_window": {
            "context_window_size": 200_000,
            "current_usage": {
                "input_tokens": 10_000,
                "cache_creation_input_tokens": 20_000,
                "cache_read_input_tokens": 30_000,
                "output_tokens": 99_999,
            },
        },
    });
    assert_eq!(context_pct(&worked_out), Some(30.0));
    assert_eq!(
        context_pct(&json!({ "context_window": { "used_percentage": 250.0 } })),
        Some(100.0)
    );
    for missing in [
        json!({}),
        json!({ "context_window": { "context_window_size": 0, "current_usage": {} } }),
        json!({ "context_window": { "context_window_size": 200_000 } }),
    ] {
        assert_eq!(context_pct(&missing), None, "{missing}");
    }
}

#[test]
fn clamps_percentages_and_ignores_unusable_resets() {
    let raw = json!({
        "writtenAt": NOW,
        "rateLimits": { "five_hour": { "used_percentage": 140.0, "resets_at": null } },
    })
    .to_string();
    let snapshot = parse_usage_record(&raw, NOW).expect("a reading");
    assert_eq!(snapshot.windows[0].used_pct, 100.0);
    assert_eq!(snapshot.windows[0].resets_at, None);
}

#[test]
fn prints_a_short_quota_line() {
    let kept = usage_record(&input(42.4, 13.0), NOW).expect("a record");
    let reading = parse_usage_record(&kept.to_string(), NOW);
    assert_eq!(status_text(reading.as_ref(), None), "5h 42% · wk 13%");
    assert_eq!(
        status_text(reading.as_ref(), Some(31.6)),
        "ctx 32% · 5h 42% · wk 13%"
    );
    assert_eq!(
        status_text(None, None),
        "Claude quota: waiting for the first reply"
    );
    assert_eq!(
        status_text(None, Some(4.0)),
        "ctx 4% · Claude quota: waiting for the first reply"
    );
}

const WORK: &str = r"C:\Users\me\.claude-work";

fn work() -> &'static Path {
    Path::new(WORK)
}

#[test]
fn guards_with_the_apps_claude_limits_or_its_defaults() {
    assert_eq!(guard_limits(None, work()), Some(DEFAULT_LIMITS));
    assert_eq!(guard_limits(Some("not json"), work()), Some(DEFAULT_LIMITS));
    let settings = json!({ "agentQuota": { "agents": { "claude": { "limits": { "session": 70, "weekly": 2 } } } } });
    assert_eq!(
        guard_limits(Some(&settings.to_string()), work()),
        Some(GuardLimits {
            session: 70.0,
            weekly: 5.0
        })
    );
}

/// `agentQuota` with global Claude limits of 70/80 and the guardrails `profiles` holds.
fn with_profiles(profiles: Value) -> String {
    json!({ "agentQuota": {
        "agents": { "claude": { "limits": { "session": 70, "weekly": 80 } } },
        "profiles": profiles,
    } })
    .to_string()
}

#[test]
fn guards_a_profile_with_its_own_limits_and_falls_back_to_the_global_ones() {
    let settings = with_profiles(json!({
        r"claude:c:\users\me\.claude-work": {
            "agent": "claude", "profileDir": "c:/Users/ME/.claude-work/", "updatedAt": 2,
            "limits": { "session": 55 },
        },
        "claude:launcher:old": {
            "agent": "claude", "profileDir": WORK, "updatedAt": 1, "limits": { "session": 10, "weekly": 10 },
        },
        r"codex:c:\users\me\.claude-work": {
            "agent": "codex", "profileDir": WORK, "updatedAt": 3, "limits": { "session": 20 },
        },
    }));
    // The newest Claude entry for this directory (case and separators aside) sets the session
    // limit; the weekly one it does not set comes from the global Claude settings.
    assert_eq!(
        guard_limits(Some(&settings), work()),
        Some(GuardLimits {
            session: 55.0,
            weekly: 80.0
        })
    );
    // Another profile has no entry: the global limits apply.
    assert_eq!(
        guard_limits(Some(&settings), Path::new(r"C:\Users\me\.claude-home")),
        Some(GuardLimits {
            session: 70.0,
            weekly: 80.0
        })
    );
    // A malformed profile value falls back too, rather than to the built-in default.
    let malformed = with_profiles(json!({
        "claude:x": { "agent": "claude", "profileDir": WORK, "limits": { "session": "high" } },
    }));
    assert_eq!(
        guard_limits(Some(&malformed), work()).map(|limits| limits.session),
        Some(70.0)
    );
}

#[test]
fn a_profile_can_turn_its_suspend_off_or_back_on() {
    let off = with_profiles(json!({
        "claude:w": { "agent": "claude", "profileDir": WORK, "suspendAtLimit": false },
    }));
    assert_eq!(guard_limits(Some(&off), work()), None);
    assert!(guard_limits(Some(&off), Path::new("/home/me/.claude-home")).is_some());
    let on = json!({ "agentQuota": {
        "agents": { "claude": { "suspendAtLimit": false } },
        "profiles": { "claude:w": { "agent": "claude", "profileDir": WORK, "suspendAtLimit": true } },
    } })
    .to_string();
    assert_eq!(guard_limits(Some(&on), work()), Some(DEFAULT_LIMITS));
}

#[test]
fn normalizes_profile_directories_like_the_app() {
    assert_eq!(normalize_dir(r" C:/Users/Me/.claude/ "), r"c:\users\me\.claude");
    assert_eq!(normalize_dir("/Home/Me/.claude//"), "/home/me/.claude");
}

#[test]
fn does_not_guard_when_quota_monitoring_or_suspend_is_off() {
    for settings in [
        json!({ "agentQuota": { "enabled": false } }),
        json!({ "disabledBuiltinFeatures": ["omniterm.agent-quota"] }),
        json!({ "agentQuota": { "agents": { "claude": { "enabled": false } } } }),
        json!({ "agentQuota": { "agents": { "claude": { "suspendAtLimit": false } } } }),
    ] {
        assert_eq!(
            guard_limits(Some(&settings.to_string()), work()),
            None,
            "{settings}"
        );
    }
}

#[test]
fn blocks_a_sub_agent_only_at_or_over_a_limit() {
    let limits = GuardLimits {
        session: 90.0,
        weekly: 95.0,
    };
    let reading =
        |five, week| parse_usage_record(&record(five, week, NOW), NOW).expect("a reading");
    assert_eq!(blocked_reason(&reading(89.9, 94.0), limits), None);
    let session = blocked_reason(&reading(90.0, 10.0), limits).expect("blocked");
    assert!(
        session.contains("5-hour quota is at 90% (limit 90%)"),
        "{session}"
    );
    let weekly = blocked_reason(&reading(10.0, 97.0), limits).expect("blocked");
    assert!(
        weekly.contains("weekly quota is at 97% (limit 95%)"),
        "{weekly}"
    );
}

#[test]
fn keeps_its_files_in_the_profiles_omniterm_folder() {
    let profile = Path::new("profile");
    assert_eq!(
        usage_file(profile),
        profile.join("omniterm").join("claude-usage.json")
    );
    assert_eq!(
        bridge_file(profile),
        profile.join("omniterm").join("bridge.json")
    );
}
