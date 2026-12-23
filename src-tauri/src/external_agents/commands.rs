//! The commands of the main window. The browser's way in is `web_access/outside_agents.rs`, which
//! asks for the setting first.

use std::process::Command;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime};

use super::mirror::{self, ExternalAgentsState, MirrorFrame, Sink};
use super::scan::{self, ExternalAgent};
use super::transcript::{self, ExternalTranscript};

#[cfg(test)]
#[path = "commands_tests.rs"]
mod tests;

const MAIN_WINDOW: &str = "main";
const GONE: &str = "That agent is not running any more.";

fn main_window_only<R: Runtime>(window: &tauri::Window<R>) -> Result<(), String> {
    if window.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err("Agents outside OmniTerm are controlled from its main window.".to_string())
    }
}

/// The shells of OmniTerm's own terminals: what runs in them is not outside.
fn own_shells<R: Runtime>(app: &AppHandle<R>) -> Vec<u32> {
    let Some(manager) = app.try_state::<crate::pty::PtyManager>() else {
        return Vec::new();
    };
    manager
        .sessions
        .iter()
        .filter_map(|entry| entry.pid)
        .collect()
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| format!("Looking for agents failed: {error}"))?
}

pub(crate) async fn list<R: Runtime>(app: AppHandle<R>) -> Result<Vec<ExternalAgent>, String> {
    let own = own_shells(&app);
    blocking(move || Ok(scan::list(own))).await
}

pub(crate) async fn attach<R: Runtime>(
    app: AppHandle<R>,
    pid: u32,
    started_at: u64,
    owner: Option<String>,
    sink: Sink,
) -> Result<u32, String> {
    let own = own_shells(&app);
    blocking(move || {
        // Only what the list offers can be joined, whatever pid was asked for.
        scan::find(own, pid, started_at).ok_or_else(|| GONE.to_string())?;
        open(&app, mirror::helper(pid, started_at)?, owner, sink)
    })
    .await
}

/// Opens a mirror, and for a browser lets go of it again when the setting was switched off since
/// the browser asked: that closed only the mirrors which were open by then.
fn open<R: Runtime>(
    app: &AppHandle<R>,
    helper: Command,
    owner: Option<String>,
    sink: Sink,
) -> Result<u32, String> {
    let state = app.state::<ExternalAgentsState>();
    let id = state.open(helper, owner.clone(), sink)?;
    if owner.is_some() && !super::browser_allowed(app) {
        state.close(id, owner.as_deref());
        return Err(super::BROWSER_REFUSAL.to_string());
    }
    Ok(id)
}

pub(crate) async fn transcript<R: Runtime>(
    app: AppHandle<R>,
    pid: u32,
    started_at: u64,
    session: Option<String>,
    offset: u64,
    speaker: Option<String>,
) -> Result<Option<ExternalTranscript>, String> {
    let own = own_shells(&app);
    blocking(move || {
        let agent = scan::find(own, pid, started_at).ok_or_else(|| GONE.to_string())?;
        transcript::read(&agent, session.as_deref(), offset, speaker.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn outside_agents_list<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
) -> Result<Vec<ExternalAgent>, String> {
    main_window_only(&window)?;
    list(app).await
}

#[tauri::command]
pub async fn outside_agent_attach<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    pid: u32,
    started_at: u64,
    on_frame: Channel<MirrorFrame>,
) -> Result<u32, String> {
    main_window_only(&window)?;
    let sink: Sink = Box::new(move |frame| on_frame.send(frame).is_ok());
    attach(app, pid, started_at, None, sink).await
}

#[tauri::command]
pub fn outside_agent_input<R: Runtime>(
    window: tauri::Window<R>,
    state: tauri::State<'_, ExternalAgentsState>,
    id: u32,
    data: String,
) -> Result<(), String> {
    main_window_only(&window)?;
    state.input(id, None, &data)
}

#[tauri::command]
pub fn outside_agent_detach<R: Runtime>(
    window: tauri::Window<R>,
    state: tauri::State<'_, ExternalAgentsState>,
    id: u32,
) -> Result<(), String> {
    main_window_only(&window)?;
    state.close(id, None);
    Ok(())
}

#[tauri::command]
pub async fn outside_agent_transcript<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    pid: u32,
    started_at: u64,
    session_id: Option<String>,
    offset: u64,
    speaker: Option<String>,
) -> Result<Option<ExternalTranscript>, String> {
    main_window_only(&window)?;
    transcript(app, pid, started_at, session_id, offset, speaker).await
}
