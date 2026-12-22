//! The settings page's commands. Desktop only and main window only; none is on a web list.

use tauri::{AppHandle, Runtime};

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
