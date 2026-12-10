//! The Claude Code processes whose pane paused quota monitoring ("Monitoring paused for this
//! terminal"). The pause belongs to one running agent, not to its profile, so it is not in the
//! app settings: the app keeps the list in the profile's bridge folder, and the sub-agent guard
//! (claude_bridge_run.rs) lets a sub-agent start when the hook runs under one of these processes.
//!
//! A process is named by its pid and start time, so a pid the system reuses later is not exempt.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

use super::claude_bridge::bridge_file;
use super::claude_bridge_run::write_atomic;
use super::types::AgentKind;

const UNGUARDED_FILE: &str = "unguarded.json";
/// How far up the process tree the guard looks: hook shell, Claude Code, its launcher wrappers.
const MAX_ANCESTORS: usize = 16;

/// One running agent process, as the app's process detection names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnguardedProcess {
    pub pid: u32,
    /// Seconds since the Unix epoch, as `sysinfo` reports it.
    pub start_time: u64,
}

fn unguarded_file(profile: &Path) -> PathBuf {
    bridge_file(profile).with_file_name(UNGUARDED_FILE)
}

/// The default Claude profile (`~/.claude`) under `home`.
pub fn default_claude_profile(home: &Path) -> PathBuf {
    home.join(AgentKind::Claude.default_dir())
}

/// Replace the profile's list. Only a profile with the bridge installed has a guard to exempt
/// from, so any other folder is refused rather than written into.
pub fn write_unguarded(profile: &Path, processes: &[UnguardedProcess]) -> Result<(), String> {
    if !bridge_file(profile).is_file() {
        return Err("The Claude status line bridge is not installed in this profile.".to_string());
    }
    let text = serde_json::to_string(processes).map_err(|error| error.to_string())?;
    write_atomic(&unguarded_file(profile), &text)
        .map_err(|error| format!("Failed to save the paused agents: {error}"))
}

/// The profile's list; empty when there is none or it cannot be read.
pub(crate) fn read_unguarded(profile: &Path) -> Vec<UnguardedProcess> {
    std::fs::read_to_string(unguarded_file(profile))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Whether one of `ancestors` is a listed process.
pub(crate) fn runs_under(listed: &[UnguardedProcess], ancestors: &[UnguardedProcess]) -> bool {
    ancestors.iter().any(|process| listed.contains(process))
}

/// This process's parent, grandparent and so on, nearest first.
pub(crate) fn ancestors() -> Vec<UnguardedProcess> {
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    let mut chain = Vec::new();
    let mut next = system
        .process(Pid::from_u32(std::process::id()))
        .and_then(|process| process.parent());
    while let Some(pid) = next {
        let Some(process) = system.process(pid) else {
            break;
        };
        chain.push(UnguardedProcess {
            pid: pid.as_u32(),
            start_time: process.start_time(),
        });
        if chain.len() >= MAX_ANCESTORS {
            break;
        }
        next = process.parent().filter(|parent| *parent != pid);
    }
    chain
}

#[cfg(test)]
#[path = "claude_unguarded_tests.rs"]
mod tests;
