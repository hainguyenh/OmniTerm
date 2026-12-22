//! A browser's terminals: its own subscription to a session of the daemon, typing into it and
//! resizing it. A browser never creates, disconnects or changes the policy of a session.
//!
//! The desktop's streams are not involved: each browser view has its own daemon connection and
//! its own credit (`pty_flow`), so a slow browser only stops its own reading.

use std::sync::Arc;

use serde_json::{json, Value};
use session_core::{SessionDaemonClient, SessionSubscription};
use session_protocol::ServerMessage;
use tauri::{AppHandle, Manager, Runtime};
use web_server::{Client, Reply};

use app_protocol::session_status::SessionStatus;

use super::sizes::{self, Asker};
use super::{args, WebAccessState};
use crate::pty::PtyManager;
use crate::pty_flow::OutputCredit;

/// One input message. Far above any typing; a larger paste is refused.
pub(super) const MAX_INPUT_BYTES: usize = 512 * 1024;
const COLS: (u64, u64) = (2, 500);
const ROWS: (u64, u64) = (1, 300);

/// The desktop's own daemon client. Attaching under its id leaves each session owned by the
/// desktop, so a browser leaving changes nothing about its lifetime.
pub(super) fn daemon<R: Runtime>(app: &AppHandle<R>) -> Result<SessionDaemonClient, String> {
    app.try_state::<PtyManager>()
        .ok_or_else(|| "Terminal session daemon is not initialized".to_string())?
        .client()
}

fn state<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, WebAccessState>, String> {
    super::state(app)
}

struct Channels {
    data: u32,
    status: u32,
}

/// `attach_session({ id, onData, onStatus })`, answering like the desktop's command: the replay
/// goes down the data channel first, and `null` means the session is gone.
pub(super) fn attach<R: Runtime>(app: AppHandle<R>, client: Client, args: &Value) -> Reply {
    let parsed = args::session_id(args).and_then(|id| {
        let channels = Channels {
            data: args::channel(args, "onData")?,
            status: args::channel(args, "onStatus")?,
        };
        Ok((id, channels))
    });
    let (id, channels) = match parsed {
        Ok(parsed) => parsed,
        Err(error) => return args::ready(Err(error)),
    };
    let label = client.label().to_string();
    let claimed = state(&app).map(|state| state.hub.claim(&label, &id));
    args::reply(async move {
        let number = claimed?.ok_or_else(|| "this browser is not connected".to_string())?;
        let mut subscription = match daemon(&app)?.attach(id.clone()).await {
            Ok(subscription) => subscription,
            Err(error) if error.contains("Session not found") || error.contains("interrupted") => {
                return Ok(Value::Null);
            }
            Err(error) => return Err(error),
        };
        let snapshot = serde_json::to_value(&subscription.snapshot).map_err(|e| e.to_string())?;
        state(&app)?
            .hub
            .start(&label, &id, number, move |client, credit| {
                let replay = std::mem::take(&mut subscription.replay);
                for status in
                    crate::pty_status::initial_statuses(&subscription.snapshot, replay.len())
                {
                    send_status(&client, channels.status, &status);
                }
                if !replay.is_empty() {
                    credit.sent(replay.len());
                    client.bytes(channels.data, replay);
                }
                tauri::async_runtime::spawn(stream(subscription, client, credit, channels))
            });
        Ok(snapshot)
    })
}

fn send_status(client: &Client, channel: u32, status: &SessionStatus) -> bool {
    match serde_json::to_value(status) {
        Ok(status) => client.channel(channel, status),
        Err(_) => false,
    }
}

/// Forward a session to a browser for as long as it keeps up. While it does not, nothing is read,
/// and the daemon's bounded buffer drops this subscriber alone.
async fn stream(
    mut subscription: SessionSubscription,
    client: Client,
    credit: Arc<OutputCredit>,
    channels: Channels,
) {
    while credit.room().await && client.room().await {
        let status = match subscription.next().await {
            Ok(ServerMessage::Data { data }) => {
                credit.sent(data.len());
                if !client.bytes(channels.data, data) {
                    return;
                }
                continue;
            }
            Ok(ServerMessage::Status { status }) => crate::pty_status::to_tauri_status(status),
            Ok(ServerMessage::Error { message }) => {
                send_status(&client, channels.status, &SessionStatus::Error { message });
                return;
            }
            Ok(_) => continue,
            Err(error) => {
                let message = format!("Terminal session service disconnected: {error}");
                send_status(&client, channels.status, &SessionStatus::Error { message });
                return;
            }
        };
        if !send_status(&client, channels.status, &status) {
            return;
        }
    }
}

/// `send_session_input({ id, data })`. The daemon refuses ids that are not live sessions.
pub(super) fn input<R: Runtime>(app: AppHandle<R>, args: &Value) -> Reply {
    let parsed = args::session_id(args).and_then(|id| {
        let data = args::text(args, "data", MAX_INPUT_BYTES)?.to_string();
        let turn = state(&app)?.lanes.join(&id);
        Ok((id, data, turn))
    });
    let (id, data, mut turn) = match parsed {
        Ok(parsed) => parsed,
        Err(error) => return args::ready(Err(error)),
    };
    args::reply(async move {
        turn.wait().await;
        daemon(&app)?.input(id, data).await?;
        Ok(Value::Null)
    })
}

/// `resize_session({ id, cols, rows })`, in the same line as the session's input.
pub(super) fn resize<R: Runtime>(app: AppHandle<R>, client: Client, args: &Value) -> Reply {
    let clamped = |name, (least, most): (u64, u64)| {
        args::number(args, name)
            .and_then(|n| u16::try_from(n.clamp(least, most)).map_err(|e| e.to_string()))
    };
    let parsed = args::session_id(args).and_then(|id| {
        let (cols, rows) = (clamped("cols", COLS)?, clamped("rows", ROWS)?);
        let turn = state(&app)?.lanes.join(&id);
        Ok((id, cols, rows, turn))
    });
    let (id, cols, rows, mut turn) = match parsed {
        Ok(parsed) => parsed,
        Err(error) => return args::ready(Err(error)),
    };
    args::reply(async move {
        turn.wait().await;
        daemon(&app)?.resize(id.clone(), cols, rows).await?;
        sizes::resized(&app, &id, cols, rows, Asker::Browser(client.label()));
        Ok(Value::Null)
    })
}

/// `ack_session_output({ id, bytes })` for this browser's own view.
pub(super) fn ack<R: Runtime>(app: &AppHandle<R>, client: &Client, args: &Value) -> Reply {
    let outcome = args::session_id(args).and_then(|id| {
        let bytes = usize::try_from(args::number(args, "bytes")?).unwrap_or(usize::MAX);
        state(app)?.hub.ack(client.label(), &id, bytes);
        Ok(json!(null))
    });
    args::ready(outcome)
}
