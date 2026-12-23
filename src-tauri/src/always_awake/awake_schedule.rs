//! The Always Awake rules: what is stored, what the frontend sees, and the two questions the poller
//! asks on every tick — is this schedule still running, and is any terminal actually working?
//!
//! Split out of `always_awake.rs` so the decisions live apart from the runtime plumbing that applies
//! them. Nothing here touches Tauri, the filesystem or the OS, which is what makes it testable.

use super::native::SleepRequest;
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum AwakeMode {
    Always,
    #[default]
    ActiveOnly,
}

/// What survives a restart. Note the field names are *not* camelCased: this is the on-disk format,
/// not the wire format, and renaming it would orphan every saved schedule.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default)]
pub(super) struct StoredState {
    /// The overall switch: off, nothing below applies, and all of it is kept.
    pub(super) enabled: bool,
    /// Awake without a condition or an end: `mode` and `expires_at_ms` do not apply.
    pub(super) always_awake: bool,
    /// The screen may turn off while the machine is kept awake.
    pub(super) allow_screen_sleep: bool,
    pub(super) mode: AwakeMode,
    pub(super) expires_at_ms: i64,
}

impl Default for StoredState {
    fn default() -> Self {
        Self {
            enabled: false,
            always_awake: false,
            allow_screen_sleep: true,
            mode: AwakeMode::ActiveOnly,
            expires_at_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AwakeStatus {
    pub enabled: bool,
    pub always_awake: bool,
    pub allow_screen_sleep: bool,
    pub mode: AwakeMode,
    pub expires_at_ms: i64,
    pub active_session_count: usize,
    pub keeping_awake: bool,
    pub supported: bool,
    pub error: Option<String>,
}

pub(super) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

/// One session as Always Awake sees it, copied out of the DashMap so no shard guard is held across
/// the process snapshot. Same reason the session-daemon activity target exists — and, like it, this is what
/// makes the activity rule testable without standing up a real PTY.
pub struct AwakeTarget {
    pub ssh: bool,
    pub launched_with_command: bool,
    pub pid: Option<u32>,
}

pub(super) fn session_is_active(
    target: &AwakeTarget,
    table: &crate::proc_activity::ProcTable,
) -> bool {
    // SSH is intentionally conservative: Windows OpenSSH exposes the transport process but not
    // whether the remote shell is at a prompt, so any connected SSH PTY counts as active.
    target.ssh
        || target.launched_with_command
        || target.pid.is_some_and(|pid| table.has_descendant(pid))
}

pub(super) fn active_session_count(
    targets: &[AwakeTarget],
    table: &crate::proc_activity::ProcTable,
) -> usize {
    targets
        .iter()
        .filter(|target| session_is_active(target, table))
        .count()
}

/// What to ask of the machine now. `active_count` is the working terminals and chats together.
pub(super) fn wanted_request(stored: &StoredState, active_count: usize) -> SleepRequest {
    let awake = stored.always_awake || stored.mode == AwakeMode::Always || active_count > 0;
    if !stored.enabled || !awake || !cfg!(windows) {
        SleepRequest::None
    } else if stored.allow_screen_sleep {
        SleepRequest::System
    } else {
        SleepRequest::SystemAndScreen
    }
}

/// Whether the deadline applies: only the schedule mode has one.
pub(super) fn has_deadline(stored: &StoredState) -> bool {
    stored.enabled && !stored.always_awake && stored.mode == AwakeMode::Always
}

pub(super) fn is_expired(stored: &StoredState, now: i64) -> bool {
    has_deadline(stored) && stored.expires_at_ms > 0 && stored.expires_at_ms <= now
}

#[cfg(test)]
#[path = "awake_schedule_tests.rs"]
mod tests;
