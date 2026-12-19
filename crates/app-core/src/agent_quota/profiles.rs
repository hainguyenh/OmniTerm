//! Every agent profile this user can start, for the Profiles dashboard.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use super::deps::{env_var, Platform, ProviderDeps};
use super::launcher::{is_launcher_name, is_profile_suffix};
use super::launcher_config::{launcher_config_dir, MAX_LAUNCHER_BYTES};
use super::types::{AgentKind, DiscoveredProfile};

/// Claude only for now: codex profiles are not offered until their quota reading is supported.
const AGENTS: [AgentKind; 1] = [AgentKind::Claude];
/// Only launchers that can be run again by name (see `SystemDeps::resolve_launcher`) are listed.
const WINDOWS_LAUNCHER_EXTENSIONS: [&str; 3] = [".cmd", ".bat", ".exe"];
/// A PATH with hundreds of `claude-*` files is not a real setup; the dashboard stays readable.
const MAX_PROFILES: usize = 50;

/// `claude-work.CMD` → `claude-work` on Windows; unix launchers are extensionless scripts.
fn launcher_base(file: &str, platform: Platform) -> Option<String> {
    if platform == Platform::Unix {
        return Some(file.to_string());
    }
    let dot = file.rfind('.').filter(|at| *at > 0)?;
    let ext = file[dot..].to_ascii_lowercase();
    WINDOWS_LAUNCHER_EXTENSIONS
        .contains(&ext.as_str())
        .then(|| file[..dot].to_string())
}

/// Case-insensitive, then ordinal: the same order on every machine, whatever its locale.
fn by_name(left: &str, right: &str) -> std::cmp::Ordering {
    left.to_lowercase()
        .cmp(&right.to_lowercase())
        .then_with(|| left.cmp(right))
}

fn key(name: &str, platform: Platform) -> String {
    match platform {
        Platform::Windows => name.to_lowercase(),
        Platform::Unix => name.to_string(),
    }
}

fn search_dirs(deps: &dyn ProviderDeps, platform: Platform) -> Vec<PathBuf> {
    let path = env_var(deps.env(), "PATH")
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default();
    let from_path = path
        .split(platform.path_separator())
        .map(str::trim)
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from);
    let mut seen = HashSet::new();
    std::iter::once(deps.home().join(".local").join("bin"))
        .chain(from_path)
        .filter(|dir| seen.insert(key(&dir.to_string_lossy(), platform)))
        .collect()
}

fn exists(deps: &dyn ProviderDeps, dir: &Path) -> bool {
    matches!(deps.mtime(dir), Ok(Some(_)))
}

/// Record a profile directory found by its folder name, filling in a launcher's missing one.
fn add_directory(
    profiles: &mut BTreeMap<String, DiscoveredProfile>,
    platform: Platform,
    name: String,
    dir: PathBuf,
) {
    let entry = profiles
        .entry(key(&name, platform))
        .or_insert_with(|| DiscoveredProfile {
            agent: AgentKind::Claude,
            profile_name: name,
            profile_dir: None,
            launcher: None,
        });
    if entry.profile_dir.is_none() {
        entry.profile_dir = Some(dir);
    }
}

/// Each agent's default profile when its directory exists (`~/.claude`), then every profile
/// launcher (`claude-work`) found in `~/.local/bin` or on PATH — the same places
/// `resolve_launcher` looks, so each listed launcher can be probed by name — then the profile
/// directories `~/.claude-<name>` and `~/claude-profiles/<name>`. Names are matched with the
/// launcher rule, never executed here, and de-duplicated the way the OS resolves them
/// (case-insensitively on Windows). Unreadable entries are skipped, never fatal.
pub fn list_profiles(deps: &dyn ProviderDeps, platform: Platform) -> Vec<DiscoveredProfile> {
    let home = deps.home().to_path_buf();
    let defaults: Vec<DiscoveredProfile> = AGENTS
        .iter()
        .map(|agent| (*agent, home.join(agent.default_dir())))
        .filter(|(_, dir)| exists(deps, dir))
        .map(|(agent, dir)| DiscoveredProfile {
            agent,
            profile_name: agent.as_str().to_string(),
            profile_dir: Some(dir),
            launcher: None,
        })
        .collect();

    let mut profiles: BTreeMap<String, DiscoveredProfile> = BTreeMap::new();
    for dir in search_dirs(deps, platform) {
        for file in deps.list_dir(&dir).unwrap_or_default() {
            let Some(base) = launcher_base(&file, platform) else {
                continue;
            };
            let Some(agent) = AGENTS
                .iter()
                .copied()
                .find(|agent| is_launcher_name(&base, *agent))
            else {
                continue;
            };
            let id = key(&base, platform);
            profiles.entry(id).or_insert_with(|| DiscoveredProfile {
                agent,
                profile_name: base.clone(),
                profile_dir: None,
                launcher: Some(base),
            });
        }
    }

    collect_profile_dirs(
        &home,
        platform,
        &mut profiles,
        |dir| deps.list_dir(dir).unwrap_or_default(),
        |dir| exists(deps, dir),
    );

    let mut sorted: Vec<DiscoveredProfile> = profiles.into_values().collect();
    sorted.sort_by(|left, right| by_name(&left.profile_name, &right.profile_name));
    defaults
        .into_iter()
        .chain(sorted)
        .take(MAX_PROFILES)
        .collect()
}

fn collect_profile_dirs(
    home: &Path,
    platform: Platform,
    profiles: &mut BTreeMap<String, DiscoveredProfile>,
    read_dir: impl Fn(&Path) -> Vec<String>,
    is_directory: impl Fn(&Path) -> bool,
) {
    for entry in read_dir(home) {
        let Some(suffix) = entry
            .strip_prefix(".claude-")
            .filter(|suffix| is_profile_suffix(suffix))
        else {
            continue;
        };
        let dir = home.join(&entry);
        if is_directory(&dir) {
            add_directory(profiles, platform, format!("claude-{suffix}"), dir);
        }
    }

    let profiles_dir = home.join("claude-profiles");
    for sub in read_dir(&profiles_dir) {
        let suffix = sub.strip_prefix("claude-").unwrap_or(&sub);
        if !is_profile_suffix(suffix) {
            continue;
        }
        let dir = profiles_dir.join(&sub);
        if is_directory(&dir) {
            add_directory(profiles, platform, format!("claude-{suffix}"), dir);
        }
    }
}

/// The extensions the OS tries for a bare command name, in `PATHEXT`'s default order.
const WINDOWS_RUN_ORDER: [&str; 4] = [".com", ".exe", ".bat", ".cmd"];

/// The script a bare launcher name runs: the first match in `dirs`, as the shell resolves it.
/// A launcher found first as a program (`.exe`) has no readable text, so it selects nothing here.
fn resolve_script(dirs: &[PathBuf], name: &str, platform: Platform) -> Option<PathBuf> {
    for dir in dirs {
        if platform == Platform::Unix {
            let file = dir.join(name);
            if file.is_file() {
                return Some(file);
            }
            continue;
        }
        for ext in WINDOWS_RUN_ORDER {
            let file = dir.join(format!("{name}{ext}"));
            if file.is_file() {
                return matches!(ext, ".bat" | ".cmd").then_some(file);
            }
        }
    }
    None
}

fn read_launcher(file: &Path) -> Option<String> {
    let size = std::fs::metadata(file).ok()?.len();
    if size > MAX_LAUNCHER_BYTES {
        return None;
    }
    std::fs::read_to_string(file).ok()
}

/// Launchers in `dirs` whose text only selects a configuration directory inside `home` (see
/// `launcher_config`), named by the launcher. The launcher's own directory wins over a same-named
/// profile folder, because the name is what the user runs.
fn launcher_dirs(
    home: &Path,
    dirs: &[PathBuf],
    platform: Platform,
    profiles: &mut BTreeMap<String, DiscoveredProfile>,
) {
    let names: BTreeMap<String, String> = dirs
        .iter()
        .flat_map(|dir| {
            std::fs::read_dir(dir)
                .into_iter()
                .flatten()
                .filter_map(Result::ok)
        })
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter_map(|file| launcher_base(&file, platform))
        .filter(|base| is_launcher_name(base, AgentKind::Claude))
        .map(|base| (key(&base, platform), base))
        .collect();
    // Like every other profile folder, a launcher's must be inside this home.
    let Ok(root) = dunce::canonicalize(home) else {
        return;
    };
    for (id, name) in names {
        let Some(dir) = resolve_script(dirs, &name, platform)
            .and_then(|file| read_launcher(&file))
            .and_then(|text| launcher_config_dir(&text, platform, home))
            .and_then(|dir| dunce::canonicalize(dir).ok())
            .filter(|dir| dir.starts_with(&root))
        else {
            continue;
        };
        profiles.insert(
            id,
            DiscoveredProfile {
                agent: AgentKind::Claude,
                profile_name: name.clone(),
                profile_dir: Some(dir),
                launcher: Some(name),
            },
        );
    }
}

/// `~/.local/bin`, then each `PATH` entry once: where the dashboard finds launchers.
fn host_search_dirs(home: &Path, platform: Platform) -> Vec<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut seen = HashSet::new();
    std::iter::once(home.join(".local").join("bin"))
        .chain(std::env::split_paths(&path))
        .filter(|dir| !dir.as_os_str().is_empty())
        .filter(|dir| seen.insert(key(&dir.to_string_lossy(), platform)))
        .collect()
}

/// Directory-backed named Claude profiles for the native chat driver. The driver starts Claude
/// directly with `CLAUDE_CONFIG_DIR`, so a launcher is listed only when its text shows that the
/// variable is all it sets; launchers are read, never run, and the CLI is never probed.
pub fn wrapper_profiles(home: &Path) -> Vec<DiscoveredProfile> {
    wrapper_profiles_in(home, &host_search_dirs(home, Platform::CURRENT))
}

fn wrapper_profiles_in(home: &Path, search: &[PathBuf]) -> Vec<DiscoveredProfile> {
    let mut profiles = BTreeMap::new();
    launcher_dirs(home, search, Platform::CURRENT, &mut profiles);
    collect_profile_dirs(
        home,
        Platform::CURRENT,
        &mut profiles,
        |dir| {
            std::fs::read_dir(dir)
                .into_iter()
                .flatten()
                .filter_map(Result::ok)
                .filter_map(|entry| entry.file_name().into_string().ok())
                .collect()
        },
        Path::is_dir,
    );
    let default_dir = dunce::canonicalize(home.join(".claude")).ok();
    let mut sorted: Vec<_> = profiles
        .into_values()
        .filter_map(|mut profile| {
            if profile.profile_name["claude-".len()..]
                .bytes()
                .all(|b| b == b'.')
            {
                return None;
            }
            let dir = dunce::canonicalize(profile.profile_dir.as_ref()?).ok()?;
            if Some(&dir) == default_dir.as_ref() || !dir.is_absolute() || dir.to_str().is_none() {
                return None;
            }
            profile.profile_dir = Some(dir);
            Some(profile)
        })
        .collect();
    sorted.sort_by(|left, right| by_name(&left.profile_name, &right.profile_name));
    sorted.truncate(MAX_PROFILES);
    sorted
}

#[cfg(test)]
#[path = "profiles_tests.rs"]
mod tests;
