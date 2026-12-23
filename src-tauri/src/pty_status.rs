use app_protocol::session_status::{ReplayMetadata, SessionStatus};
use session_protocol::DaemonStatus;
use tauri::ipc::Channel;

pub(crate) fn to_tauri_status(status: DaemonStatus) -> SessionStatus {
    match status {
        DaemonStatus::Ready { label } => SessionStatus::Ready {
            label,
            replay: None,
        },
        DaemonStatus::Error { message } => SessionStatus::Error { message },
        DaemonStatus::Closed { code } => SessionStatus::Closed { code },
        DaemonStatus::Activity { busy } => SessionStatus::Activity { busy },
    }
}

pub(crate) fn send_initial_status(
    on_status: &Channel<SessionStatus>,
    snapshot: &session_protocol::AttachSnapshot,
    replay_bytes: usize,
) {
    for status in initial_statuses(snapshot, replay_bytes) {
        let _ = on_status.send(status);
    }
}

/// What a viewer that has just attached is told, before the replay.
pub(crate) fn initial_statuses(
    snapshot: &session_protocol::AttachSnapshot,
    replay_bytes: usize,
) -> Vec<SessionStatus> {
    match snapshot.status.as_str() {
        "ready" => vec![
            SessionStatus::Ready {
                label: snapshot
                    .label
                    .clone()
                    .unwrap_or_else(|| "Terminal".to_string()),
                replay: Some(ReplayMetadata {
                    available: snapshot.replay_available,
                    bytes: replay_bytes,
                    generation: snapshot.generation,
                }),
            },
            SessionStatus::Activity {
                busy: snapshot.busy,
            },
        ],
        "error" => vec![SessionStatus::Error {
            message: snapshot
                .error
                .clone()
                .unwrap_or_else(|| "Terminal session failed".to_string()),
        }],
        "closed" => vec![SessionStatus::Closed { code: 0 }],
        _ => Vec::new(),
    }
}

#[cfg(test)]
#[path = "pty_status_tests.rs"]
mod tests;
