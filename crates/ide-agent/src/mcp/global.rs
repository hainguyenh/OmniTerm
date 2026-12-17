//! Read-only inventory of the *agent's* user configuration. Native CLIs load
//! this themselves: never merge it into the ACP request or OmniTerm settings.
use crate::{AgentManager, chat_profiles, provider};
use ide_core::{IdeError, IdeResult, process::host_var_os};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::{
    collections::BTreeMap,
    fs,
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
};

const MAX_CONFIG_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Serialize, Type)]
pub struct GlobalMcpServer {
    pub name: String,
    pub disabled: bool,
}

// Deserialize only the two flags. Never include the original profile, parser
// diagnostics (which quote lines), arguments, URLs, headers or env in the IPC.
#[derive(Deserialize, Default)]
#[serde(default)]
struct Flags {
    disabled: bool,
    enabled: Option<bool>,
}

#[derive(Deserialize)]
struct JsonProfile {
    #[serde(default, rename = "mcpServers")]
    servers: BTreeMap<String, Flags>,
}

#[derive(Deserialize)]
struct CodexProfile {
    #[serde(default)]
    mcp_servers: BTreeMap<String, Flags>,
}

impl AgentManager {
    /// A missing file is an empty inventory; an unverified route is unknown.
    /// Only the trusted host can resolve a task ID to a local provider/profile.
    pub fn global_mcp(&self, id: &str) -> IdeResult<Option<Vec<GlobalMcpServer>>> {
        let task = self.task(id)?;
        let (provider, profile, binding, env) = {
            let s = task.state.lock();
            (s.task.provider.clone(), s.task.profile_id.clone(), s.task.profile_binding_key.clone(), s.env.clone())
        };
        let Some(home) = self.shared.paths.home_dir.as_deref().filter(|home| home.is_absolute()) else {
            return Ok(None);
        };
        let Some(spec) = self.shared.spec(&provider) else { return Ok(None) };
        let Some((root, file)) = location(&spec, home, &profile, &binding, &env) else { return Ok(None) };
        read_config(&root, file).map(Some)
    }
}

fn location(
    spec: &provider::ProviderSpec,
    home: &Path,
    profile: &Option<Option<String>>,
    binding: &Option<Option<String>>,
    env: &BTreeMap<String, String>,
) -> Option<(PathBuf, &'static str)> {
    if matches!(spec.id.as_str(), "claude" | "codex") {
        // Re-derive the directory with the same proof used by the launcher.
        // Never use a path supplied by the renderer or trust a saved env alone.
        let selected = profile.as_ref()?.as_deref();
        let proof = binding.as_ref()?.as_deref();
        let overridden = chat_profiles::has_account_override(spec, selected.is_some());
        let (verified, key, pinned) = chat_profiles::bind(spec, Some(home), selected, proof, overridden).ok()?;
        if &verified != profile || &key != binding || &pinned != env {
            return None;
        }
        return match spec.id.as_str() {
            "claude" => {
                let root = pinned.get("CLAUDE_CONFIG_DIR").map_or_else(|| home.to_owned(), PathBuf::from);
                Some((root, ".claude.json"))
            }
            "codex" => Some((home.to_owned(), ".codex/config.toml")),
            _ => None,
        };
    }

    // ACP tasks don't have native profile IDs. Only recognize known, unmodified
    // built-ins with their documented defaults. Never guess for a custom agent.
    if profile.is_some()
        || binding.is_some()
        || !env.is_empty()
        || provider::builtin_spec(&spec.id).as_ref() != Some(spec)
    {
        return None;
    }
    let file = match spec.id.as_str() {
        "agy" if host_var_os("GEMINI_CLI_HOME").is_none() && host_var_os("ANTIGRAVITY_HOME").is_none() => {
            ".gemini/config/mcp_config.json"
        }
        "copilot" if host_var_os("COPILOT_HOME").is_none() => ".copilot/mcp-config.json",
        "cursor" if host_var_os("CURSOR_CONFIG_DIR").is_none() => ".cursor/mcp.json",
        "qwen" if host_var_os("QWEN_CODE_HOME").is_none() => ".qwen/settings.json",
        "claude-acp" | "codex-acp" => {
            let native = provider::builtin_spec(spec.id.strip_suffix("-acp")?)?;
            if !chat_profiles::still_default(&native) {
                return None;
            }
            if native.id == "claude" { ".claude.json" } else { ".codex/config.toml" }
        }
        _ => return None,
    };
    Some((home.to_owned(), file))
}

fn unavailable() -> IdeError {
    IdeError::unavailable("Could not read the agent's global MCP configuration.")
}

fn read_config(root: &Path, file: &str) -> IdeResult<Vec<GlobalMcpServer>> {
    let mut path = root.to_owned();
    let mut parts = Path::new(file).iter().peekable();
    while let Some(part) = parts.next() {
        path.push(part);
        let metadata = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return Err(unavailable()),
        };
        let valid = if parts.peek().is_some() {
            metadata.is_dir()
        } else {
            metadata.is_file() && metadata.len() <= MAX_CONFIG_BYTES
        };
        if !valid || metadata.is_symlink() {
            return Err(unavailable());
        }
    }
    let mut text = String::new();
    fs::File::open(path)
        .and_then(|f| f.take(MAX_CONFIG_BYTES + 1).read_to_string(&mut text))
        .map_err(|_| unavailable())?;
    if text.len() as u64 > MAX_CONFIG_BYTES {
        return Err(unavailable());
    }
    let servers = if file.ends_with(".toml") {
        toml::from_str::<CodexProfile>(&text).map_err(|_| unavailable())?.mcp_servers
    } else {
        serde_json::from_str::<JsonProfile>(&text).map_err(|_| unavailable())?.servers
    };
    // Bound the IPC response and menu size even for a nearly empty, dense config.
    if servers.len() > 1024 {
        return Err(unavailable());
    }
    Ok(servers
        .into_iter()
        .filter(|(name, _)| !name.trim().is_empty() && name.len() <= 256 && !name.contains(char::is_control))
        .map(|(name, flags)| GlobalMcpServer { name, disabled: flags.disabled || flags.enabled == Some(false) })
        .collect())
}

#[cfg(test)]
mod tests;
