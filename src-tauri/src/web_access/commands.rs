//! The settings page's commands. Desktop only and main window only; none is on a web list.

use tauri::{AppHandle, Runtime};
use web_server::PairingStatus;

use super::pairing::{self, PairingView};
use super::sessions::OpenTerminal;
use super::{SaveRequest, WebAccessStatus};

const MAIN_WINDOW: &str = "main";

fn main_window_only<R: Runtime>(window: &tauri::Window<R>) -> Result<(), String> {
    if window.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err("Web Access is set up in OmniTerm's main window.".to_string())
    }
}

#[tauri::command]
pub async fn web_access_status<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
) -> Result<WebAccessStatus, String> {
    main_window_only(&window)?;
    super::status(&app)
}

#[tauri::command]
pub async fn web_access_save<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    username: String,
    password: Option<String>,
    port: u16,
    network: bool,
) -> Result<WebAccessStatus, String> {
    main_window_only(&window)?;
    let request = SaveRequest {
        username,
        password,
        port,
        network,
    };
    // Argon2 is slow on purpose.
    tauri::async_runtime::spawn_blocking(move || super::save(&app, request))
        .await
        .map_err(|error| format!("Saving failed: {error}"))?
}

#[tauri::command]
pub async fn web_access_sign_out_all<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
) -> Result<(), String> {
    main_window_only(&window)?;
    super::sign_out_all(&app)
}

/// A new QR code for `url`, replacing any earlier one.
#[tauri::command]
pub async fn web_access_pair_start<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    url: String,
) -> Result<PairingView, String> {
    main_window_only(&window)?;
    pairing::start(&app, &url)
}

#[tauri::command]
pub async fn web_access_pair_status<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    id: u64,
) -> Result<PairingStatus, String> {
    main_window_only(&window)?;
    pairing::status(&app, id)
}

/// The code the other device shows. The only way a pairing is approved.
#[tauri::command]
pub async fn web_access_pair_confirm<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    id: u64,
    code: String,
) -> Result<PairingStatus, String> {
    main_window_only(&window)?;
    pairing::confirm(&app, id, &code)
}

#[tauri::command]
pub async fn web_access_pair_cancel<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    id: u64,
) -> Result<(), String> {
    main_window_only(&window)?;
    pairing::cancel(&app, id)
}

/// The main window says which terminals and chats it has open; a browser's list shows only those.
#[tauri::command]
pub async fn web_access_open_sessions<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    terminals: Vec<OpenTerminal>,
    chats: Vec<String>,
) -> Result<(), String> {
    main_window_only(&window)?;
    super::state(&app)?.open.report(terminals, chats)
}
