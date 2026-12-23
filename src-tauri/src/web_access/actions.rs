//! What a browser asks the desktop to do for it: open a terminal, and keep an uploaded file.

use base64::Engine as _;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use super::args;

/// Asks the main window to open a terminal; it applies its own launch rules to the request.
pub(super) const LAUNCH_EVENT: &str = "omniterm://web-launch-terminal";
pub(super) const MAX_UPLOAD_BYTES: usize = 20 * 1024 * 1024;
const MAX_FOLDER_BYTES: usize = 4096;
const MAX_PROFILE_BYTES: usize = 128;
const MAX_NAME_BYTES: usize = 1024;

/// `web_launch_terminal({ folder, profileId })`: only the shape is checked here. The window holds
/// the open folders and the known profiles, and refuses anything else.
pub(super) fn launch<R: Runtime>(app: &AppHandle<R>, args: &Value) -> Result<Value, String> {
    let folder = args::text(args, "folder", MAX_FOLDER_BYTES)?;
    if folder.trim().is_empty() || folder.chars().any(char::is_control) {
        return Err("argument folder: not a folder".to_string());
    }
    let profile = match args.get("profileId") {
        None | Some(Value::Null) => None,
        Some(_) => Some(args::text(args, "profileId", MAX_PROFILE_BYTES)?),
    };
    if profile.is_some_and(|profile| profile.chars().any(char::is_control)) {
        return Err("argument profileId: not a profile".to_string());
    }
    if app.get_webview_window("main").is_none() {
        return Err("OmniTerm's main window is not open.".to_string());
    }
    let request = json!({ "folder": folder, "profileId": profile.filter(|p| !p.is_empty()) });
    app.emit_to("main", LAUNCH_EVENT, request)
        .map_err(|error| error.to_string())?;
    Ok(Value::Null)
}

fn too_large() -> String {
    "The file is larger than 20 MB.".to_string()
}

/// `web_upload({ name, data })`: `data` is base64. Stored in the attachment folder the desktop's
/// pasted files go to, under a name made safe there; returns its path.
pub(super) async fn upload<R: Runtime>(
    app: AppHandle<R>,
    mut args: Value,
) -> Result<Value, String> {
    let name = args::text(&args, "name", MAX_NAME_BYTES)?.to_string();
    let Some(Value::String(data)) = args.get_mut("data").map(Value::take) else {
        return Err("argument data: expected text".to_string());
    };
    // Checked on the encoded length, before anything that size is decoded.
    if data.len() > MAX_UPLOAD_BYTES.div_ceil(3) * 4 {
        return Err(too_large());
    }
    let dir = crate::attachments::attachments_dir(&app, None)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data.as_bytes())
            .map_err(|_| "argument data: not base64".to_string())?;
        if bytes.len() > MAX_UPLOAD_BYTES {
            return Err(too_large());
        }
        app_core::attachments::save_attachment(&dir, &name, &bytes, crate::attachments::stamp())
            .map(|info| Value::String(info.path))
            .map_err(|error| format!("Could not save the file: {error}"))
    })
    .await
    .map_err(|error| format!("Saving failed: {error}"))?
}
