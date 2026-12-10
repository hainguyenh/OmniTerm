//! Short display names for Claude model ids: `claude-opus-5-5` becomes `Opus 5.5`.

#[cfg(test)]
#[path = "claude_model_label_tests.rs"]
mod tests;

/// Aliases Claude Code accepts in `model` settings and in sub-agent launch options.
const FAMILY_ALIASES: [&str; 5] = ["opus", "sonnet", "haiku", "fable", "mythos"];
/// Words in a model id that say nothing about which model it is.
const NOISE_WORDS: [&str; 3] = ["latest", "thinking", "preview"];

/// `Opus 5.5` for `claude-opus-5-5`, `Sonnet 3.5` for `claude-3-5-sonnet-20241022`, `Opus 4.1` for the
/// Bedrock id `us.anthropic.claude-opus-4-1-20250805-v1:0`, and a bare family (`Opus`) for an alias.
/// `None` when the id is not a Claude model at all (so the caller keeps whatever it already knew).
pub fn model_label(raw: &str) -> Option<String> {
    let lowered = raw.trim().to_ascii_lowercase();
    // `opus[1m]`: the suffix selects the context size, not the model.
    let id = lowered.split('[').next().unwrap_or("").trim();
    if FAMILY_ALIASES.contains(&id) {
        return Some(capitalize(id));
    }
    let rest = &id[id.rfind("claude-")? + "claude-".len()..];

    let mut family: Vec<String> = Vec::new();
    let mut version: Vec<&str> = Vec::new();
    for token in rest
        .split(['-', '_', '@', ':', '.'])
        .filter(|t| !t.is_empty())
    {
        if token.bytes().all(|b| b.is_ascii_digit()) {
            // A build date (`20250514`) is not part of the version.
            if token.len() <= 2 {
                version.push(token);
            }
        } else if is_provider_revision(token) {
            break;
        } else if !NOISE_WORDS.contains(&token) {
            family.push(capitalize(token));
        }
    }
    if family.is_empty() {
        return None;
    }
    let name = family.join(" ");
    Some(if version.is_empty() {
        name
    } else {
        format!("{name} {}", version.join("."))
    })
}

/// `v1` in Bedrock's `...-v1:0`: everything after it is the provider's, not the model's.
fn is_provider_revision(token: &str) -> bool {
    token
        .strip_prefix('v')
        .is_some_and(|digits| !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
}

fn capitalize(word: &str) -> String {
    let mut chars = word.chars();
    chars
        .next()
        .map(|first| first.to_uppercase().collect::<String>() + chars.as_str())
        .unwrap_or_default()
}
