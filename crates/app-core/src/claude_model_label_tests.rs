use super::*;

#[test]
fn labels_current_families_with_a_dotted_version() {
    for (id, label) in [
        ("claude-opus-5-5", "Opus 5.5"),
        ("claude-sonnet-5-5", "Sonnet 5.5"),
        ("claude-haiku-5-5", "Haiku 5.5"),
        ("claude-fable-5-2", "Fable 5.2"),
        ("claude-fable-5", "Fable 5"),
        ("claude-mythos-5-1", "Mythos 5.1"),
        ("claude-opus-4-8", "Opus 4.8"),
    ] {
        assert_eq!(model_label(id).as_deref(), Some(label), "{id}");
    }
}

#[test]
fn drops_build_dates_and_noise_and_reads_legacy_orderings() {
    for (id, label) in [
        ("claude-opus-4-1-20250805", "Opus 4.1"),
        ("claude-sonnet-4-20250514", "Sonnet 4"),
        ("claude-3-5-sonnet-20241022", "Sonnet 3.5"),
        ("claude-3-opus-20240229", "Opus 3"),
        ("claude-3-7-sonnet-latest", "Sonnet 3.7"),
        ("claude-sonnet-5-5-thinking", "Sonnet 5.5"),
        ("CLAUDE-OPUS-5-5", "Opus 5.5"),
    ] {
        assert_eq!(model_label(id).as_deref(), Some(label), "{id}");
    }
}

#[test]
fn reads_provider_prefixed_ids_and_ignores_the_context_suffix() {
    assert_eq!(
        model_label("us.anthropic.claude-opus-4-1-20250805-v1:0").as_deref(),
        Some("Opus 4.1")
    );
    assert_eq!(
        model_label("claude-opus-4@20250514").as_deref(),
        Some("Opus 4")
    );
    assert_eq!(
        model_label("claude-opus-5-5[1m]").as_deref(),
        Some("Opus 5.5")
    );
}

#[test]
fn labels_aliases_by_family_only() {
    assert_eq!(model_label("opus").as_deref(), Some("Opus"));
    assert_eq!(model_label(" Sonnet[1m] ").as_deref(), Some("Sonnet"));
    assert_eq!(model_label("fable").as_deref(), Some("Fable"));
}

#[test]
fn rejects_ids_that_are_not_claude_models() {
    for id in ["", "gpt-5", "default", "<synthetic>", "claude-", "claude-5"] {
        assert_eq!(model_label(id), None, "{id:?}");
    }
}
