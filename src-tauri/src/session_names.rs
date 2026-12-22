//! Names the user gave to running terminals. Kept here, not in a window, so that OmniTerm's tabs and
//! a signed-in browser show the same name, also after a restart: the sessions outlive the window.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use tauri::{AppHandle, Emitter, Manager, Runtime};

#[cfg(test)]
#[path = "session_names_tests.rs"]
mod tests;

pub const CHANGED_EVENT: &str = "session-names:changed";
const FILE: &str = "session-names.json";
const MAX_ID_BYTES: usize = 256;
const MAX_NAME_CHARS: usize = 120;
/// Names of ended sessions are dropped once there are more than this.
const MAX_NAMES: usize = 200;

type Names = BTreeMap<String, String>;

/// Held to use the file: a rename reads it, changes it and writes it back.
static FILE_IN_USE: Mutex<()> = Mutex::new(());

fn file<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data dir: {error}"))?;
    Ok(dir.join(FILE))
}

/// Session id → name. A missing or damaged file means no names.
pub fn read<R: Runtime>(app: &AppHandle<R>) -> Names {
    let _in_use = FILE_IN_USE.lock().unwrap_or_else(PoisonError::into_inner);
    stored(app)
}

fn stored<R: Runtime>(app: &AppHandle<R>) -> Names {
    file(app)
        .ok()
        .and_then(|path| std::fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn checked(id: &str, name: &str) -> Result<Option<String>, String> {
    if id.is_empty() || id.len() > MAX_ID_BYTES || id.chars().any(char::is_control) {
        return Err("That is not a session.".to_string());
    }
    let name = name.trim();
    if name.chars().any(char::is_control) {
        return Err("A name is a single line of text.".to_string());
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return Err(format!("A name has at most {MAX_NAME_CHARS} characters."));
    }
    Ok((!name.is_empty()).then(|| name.to_string()))
}

/// Drops names of sessions `lives` does not know, once there are too many.
fn tidy(names: &mut Names, keep: &str, lives: impl Fn(&str) -> bool) {
    if names.len() > MAX_NAMES {
        names.retain(|id, _| id == keep || lives(id));
    }
}

/// Names a session; an empty name gives it its own name back.
pub fn rename<R: Runtime>(app: &AppHandle<R>, id: &str, name: &str) -> Result<(), String> {
    let name = checked(id, name)?;
    let path = file(app)?;
    let names = {
        let _in_use = FILE_IN_USE.lock().unwrap_or_else(PoisonError::into_inner);
        let mut names = stored(app);
        match name {
            Some(name) => names.insert(id.to_string(), name),
            None => names.remove(id),
        };
        if let Some(manager) = app.try_state::<crate::pty::PtyManager>() {
            tidy(&mut names, id, |id| manager.sessions.contains_key(id));
        }
        let text = serde_json::to_vec_pretty(&names).map_err(|error| error.to_string())?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
        }
        // Into place in one step: a crash halfway must not lose every name.
        let new = path.with_extension("json.new");
        let written = std::fs::write(&new, text).and_then(|()| std::fs::rename(&new, &path));
        written.map_err(|error| format!("Could not save the name: {error}"))?;
        names
    };
    app.emit(CHANGED_EVENT, names)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn session_names<R: Runtime>(app: AppHandle<R>) -> Result<Names, String> {
    Ok(read(&app))
}

#[tauri::command]
pub async fn session_rename<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    name: String,
) -> Result<(), String> {
    rename(&app, &id, &name)
}
