//! Local, user-initiated creation. No shell launcher, login, or user-supplied path.
mod settings;
use super::{Candidate, binding_key, has_account_override, has_native_route, named};
use crate::{AgentChatProfile, AgentManager, provider::ProviderSpec};
use ide_core::{IdeError, IdeResult};
use serde_json::{Map, Value};
use settings::Directory;
use std::fs::{self, DirBuilder, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

const EXISTS: &str = "A Claude profile with this name already exists.";
const SOURCE: &str = "Cannot safely copy these preferences. Choose a different profile or start empty.";
const UNAVAILABLE: &str = "Use a native Claude configuration without account overrides to create profiles.";
const IO_ERROR: &str = "Cannot prepare this local Claude profile. Check your home folder permissions.";
const INCOMPLETE: &str = "The folder was created but could not be verified. Check it before using this profile.";
const MAX_BYTES: u64 = 1024 * 1024;

impl AgentManager {
    pub fn create_claude_profile(
        &self,
        name: &str,
        source_id: Option<&str>,
        source_binding_key: Option<&str>,
    ) -> IdeResult<AgentChatProfile> {
        let spec = self.shared.spec("claude").ok_or_else(|| IdeError::invalid(UNAVAILABLE))?;
        let home = self.shared.paths.home_dir.as_deref().ok_or_else(|| IdeError::invalid(IO_ERROR))?;
        create(&spec, home, name, source_id, source_binding_key, has_account_override(&spec, true))
    }
}

fn direct(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return false;
        }
    }
    !meta.file_type().is_symlink()
}

fn check_available(home: &Path, name: &str) -> IdeResult<()> {
    // Discovery accepts both spellings in claude-profiles. Check even hidden, broken and
    // case-variant entries, not just the visible, capped registry. A launcher is not a config.
    let nested = home.join("claude-profiles");
    let top = format!(".claude-{name}");
    let alias = format!("claude-{name}");
    for root in [home, &nested] {
        if root == nested {
            match fs::symlink_metadata(root) {
                Err(e) if e.kind() == ErrorKind::NotFound => continue,
                Ok(m) if direct(&m) && m.is_dir() => {}
                _ => return Err(IdeError::invalid(IO_ERROR)),
            }
        }
        for entry in fs::read_dir(root).map_err(|_| IdeError::invalid(IO_ERROR))? {
            let entry = entry.map_err(|_| IdeError::invalid(IO_ERROR))?;
            let file = entry.file_name();
            let Some(file) = file.to_str() else { continue };
            if (root == home && file.eq_ignore_ascii_case(&top))
                || (root == nested && (file.eq_ignore_ascii_case(name) || file.eq_ignore_ascii_case(&alias)))
            {
                return Err(IdeError::invalid(EXISTS));
            }
        }
    }
    Ok(())
}

fn source_path(home: &Path, source: &Candidate) -> Option<PathBuf> {
    let suffix = source.public.profile_id.strip_prefix("claude-")?;
    let nested = home.join("claude-profiles");
    // The registry canonicalizes existing profiles. Never import from redirected paths.
    let dir = Path::new(&source.directory);
    let allowed = [home.join(format!(".claude-{suffix}")), nested.join(suffix), nested.join(&source.public.profile_id)];
    if !allowed.iter().any(|p| p == dir) || !direct(&fs::symlink_metadata(dir).ok()?) {
        return None;
    }
    if dir.starts_with(&nested) && !direct(&fs::symlink_metadata(&nested).ok()?) {
        return None;
    }
    Some(dir.to_owned())
}

fn import(home: &Path, source: &Candidate) -> Option<Map<String, Value>> {
    let dir = source_path(home, source)?;
    let handle = Directory::open(home, &dir).ok()?;
    let valid = || {
        handle.matches(&dir)
            && binding_key(&source.public.profile_id, &source.directory).as_deref()
                == Some(source.public.profile_binding_key.as_str())
    };
    if !valid() {
        return None;
    }
    let preferences = safe_preferences(handle.settings(false).ok()?)?;
    valid().then_some(preferences)
}

fn safe_preferences(file: File) -> Option<Map<String, Value>> {
    let meta = file.metadata().ok()?;
    if !direct(&meta) || !meta.is_file() || meta.len() > MAX_BYTES {
        return None;
    }
    let mut buf = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut buf).ok()?;
    if buf.len() as u64 > MAX_BYTES {
        return None;
    }
    let input: Value = serde_json::from_slice(&buf).ok()?;
    // Rebuild preferences, never merge an entire settings object. Even allowlisted keys
    // must have the expected type; no arbitrary strings, paths, objects or instructions.
    let mut out = Map::new();
    for (key, value) in input.as_object()? {
        let keep = match key.as_str() {
            "alwaysThinkingEnabled"
            | "spinnerTipsEnabled"
            | "showTurnDuration"
            | "includeCoAuthoredBy"
            | "respectGitignore"
            | "terminalProgressBarEnabled"
            | "prefersReducedMotion" => value.is_boolean(),
            "theme" => matches!(
                value.as_str(),
                Some("dark" | "light" | "dark-daltonized" | "light-daltonized" | "dark-ansi" | "light-ansi")
            ),
            "model" => matches!(value.as_str(), Some("opus" | "sonnet" | "haiku" | "opusplan")),
            _ => false,
        };
        if keep {
            out.insert(key.clone(), value.clone());
        }
    }
    Some(out)
}

fn create(
    spec: &ProviderSpec,
    home: &Path,
    name: &str,
    source_id: Option<&str>,
    proof: Option<&str>,
    overridden: bool,
) -> IdeResult<AgentChatProfile> {
    // Serialize the case-insensitive collision check and insertion across local windows.
    static CREATING: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
    let _guard = CREATING.lock();
    if spec.id != "claude" || !has_native_route(spec) || overridden {
        return Err(IdeError::invalid(UNAVAILABLE));
    }
    if !(1..=40).contains(&name.len())
        || !name.as_bytes()[0].is_ascii_alphanumeric()
        || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return Err(IdeError::invalid("Use 1–40 letters, digits or underscores, starting with a letter or digit."));
    }
    if !home.is_absolute() {
        return Err(IdeError::invalid(IO_ERROR));
    }
    let home = dunce::canonicalize(home).map_err(|_| IdeError::invalid(IO_ERROR))?;
    check_available(&home, name)?;
    let candidates = named(spec, Some(&home), false);
    let alias = format!("claude-{name}");
    // A launcher of this name already selects its own directory, so the name would not reach a new one.
    if candidates.iter().any(|p| p.public.profile_id.eq_ignore_ascii_case(&alias)) {
        return Err(IdeError::invalid(EXISTS));
    }
    if app_core::agent_quota::wrapper_profiles(&home).len() >= 50 {
        return Err(IdeError::invalid("The local Claude profile list is full."));
    }
    let preferences = match (source_id, proof) {
        (None, None) => Map::new(),
        (Some(id), Some(key)) => candidates
            .iter()
            .find(|p| p.public.profile_id == id && p.public.profile_binding_key == key)
            .and_then(|p| import(&home, p))
            .ok_or_else(|| IdeError::invalid(SOURCE))?,
        _ => return Err(IdeError::invalid(SOURCE)),
    };
    let dir = home.join(format!(".{alias}"));
    let directory = dir.to_str().ok_or_else(|| IdeError::invalid(IO_ERROR))?;
    #[cfg(unix)]
    let created = {
        use std::os::unix::fs::DirBuilderExt;
        DirBuilder::new().mode(0o700).create(&dir)
    };
    #[cfg(not(unix))]
    let created = DirBuilder::new().create(&dir);
    created.map_err(|e| IdeError::invalid(if e.kind() == ErrorKind::AlreadyExists { EXISTS } else { IO_ERROR }))?;
    // Never clean up recursively on failure: a concurrent user may already have added data.
    let handle = Directory::open(&home, &dir).map_err(|_| IdeError::invalid(INCOMPLETE))?;
    let valid = || handle.matches(&dir);
    if !valid() {
        return Err(IdeError::invalid(INCOMPLETE));
    }
    let binding = binding_key(&alias, directory).ok_or_else(|| IdeError::invalid(INCOMPLETE))?;
    let mut settings = handle.settings(true).map_err(|_| IdeError::invalid(INCOMPLETE))?;
    writeln!(settings, "{}", Value::Object(preferences))
        .and_then(|_| settings.sync_all())
        .map_err(|_| IdeError::invalid(INCOMPLETE))?;
    named(spec, Some(&home), false)
        .into_iter()
        .find(|p| {
            valid()
                && p.directory == directory
                && p.public.profile_id == alias
                && p.public.profile_binding_key == binding
        })
        .map(|p| p.public)
        .ok_or_else(|| IdeError::invalid(INCOMPLETE))
}

#[cfg(test)]
mod tests;
