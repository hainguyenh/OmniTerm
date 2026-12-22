use std::fs;
use tauri::{AppHandle, Manager, Runtime};

#[cfg(test)]
#[path = "themes_coverage_tail_tests.rs"]
mod coverage_tail_tests;
#[cfg(test)]
#[path = "themes_tests.rs"]
mod tests;

fn get_themes_dir<R: Runtime>(app: &AppHandle<R>) -> Result<std::path::PathBuf, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;
    let themes_dir = data_dir.join("themes");

    if !themes_dir.exists() {
        fs::create_dir_all(&themes_dir)
            .map_err(|e| format!("Failed to create themes directory: {}", e))?;
    }

    Ok(themes_dir)
}

/// Every `*.json` under `dir` that parses as JSON, in whatever order the filesystem lists them.
///
/// Both theme roots are read this way, so the rules are stated once. A missing or unreadable
/// directory, a non-JSON file, a file that cannot be read and a malformed theme are all "nothing to
/// add" rather than an error: a single hand-edited file must not cost the user every other theme.
fn read_theme_dir(dir: &std::path::Path) -> Vec<serde_json::Value> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
        .filter_map(|entry| fs::read_to_string(entry.path()).ok())
        .filter_map(|contents| serde_json::from_str::<serde_json::Value>(&contents).ok())
        .collect()
}

fn theme_id(theme: &serde_json::Value) -> Option<&str> {
    theme.get("id").and_then(|v| v.as_str())
}

/// Fold the user's themes into the built-ins, an id in both roots resolving to the user's copy.
///
/// `save_theme` always writes to the user root, keeping the theme's id — so editing a *built-in*
/// theme produces two entries with the same id. Concatenated blindly, the renderer's
/// `themes.find(t => t.id === …)` keeps picking the bundled one and every edit to a built-in looks
/// like it was silently discarded (and the theme is listed twice).
fn merge_theme_roots(
    builtin: Vec<serde_json::Value>,
    user: Vec<serde_json::Value>,
) -> Vec<serde_json::Value> {
    let mut themes = builtin;
    for theme in user {
        let existing = theme_id(&theme)
            .and_then(|id| themes.iter().position(|other| theme_id(other) == Some(id)));
        match existing {
            Some(index) => themes[index] = theme,
            None => themes.push(theme),
        }
    }
    themes
}

/// The ids of the built-in themes the app ships (`src-tauri/builtinThemes/*.json`).
const BUILTIN_THEME_IDS: [&str; 4] = ["claude", "tokyo-night", "tokyo-hot", "terminal-paper"];

/// Built-in themes compiled directly into the binary so installers, single-file executables and
/// dev runs always ship them even when `resource_dir()/builtinThemes` is absent.
const EMBEDDED_BUILTIN_THEMES: [&str; 4] = [
    include_str!("../builtinThemes/claude.json"),
    include_str!("../builtinThemes/tokyoNight.json"),
    include_str!("../builtinThemes/tokyoHot.json"),
    include_str!("../builtinThemes/terminalPaper.json"),
];

fn embedded_builtins() -> Vec<serde_json::Value> {
    EMBEDDED_BUILTIN_THEMES
        .iter()
        .filter_map(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .collect()
}

/// The shipped built-ins among `themes`. A retired theme's file can outlive its release: a dev
/// build's resource copy and an in-place upgrade both leave old files behind, which would
/// otherwise keep offering themes the app no longer has.
fn shipped_builtins(themes: Vec<serde_json::Value>) -> Vec<serde_json::Value> {
    themes
        .into_iter()
        .filter(|theme| theme_id(theme).is_some_and(|id| BUILTIN_THEME_IDS.contains(&id)))
        .collect()
}

#[tauri::command]
pub async fn list_themes<R: Runtime>(app: AppHandle<R>) -> Result<Vec<serde_json::Value>, String> {
    all_themes(&app)
}

/// Every theme the app offers: the built-in ones, then the user's own.
pub(crate) fn all_themes<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<serde_json::Value>, String> {
    // 1. Built-in themes: start with the compiled-in copies so any bundle or single-exe build
    //    always includes them, then layer any shipped files from `resource_dir()/builtinThemes`.
    let disk_builtin = match app.path().resource_dir() {
        Ok(resource_dir) => shipped_builtins(read_theme_dir(&resource_dir.join("builtinThemes"))),
        Err(_) => Vec::new(),
    };
    let builtin = merge_theme_roots(embedded_builtins(), disk_builtin);

    // 2. The user's own themes. Unlike the built-ins, this root is created if absent — failing to
    //    create it is a real error, because it is where `save_theme` is about to write.
    let user = read_theme_dir(&get_themes_dir(app)?);

    Ok(merge_theme_roots(builtin, user))
}

/// Max length of a theme id, so a filename cannot be pushed past the OS limit.
const MAX_THEME_ID: usize = 64;

/// Validate a theme id that is about to become a filename.
///
/// A theme id arrives from the webview and is interpolated straight into `<themesDir>/<id>.json`, so
/// without this `save_theme`/`delete_theme` will happily write or delete any `.json` file on disk —
/// `{"id": "../../../../Users/me/AppData/Roaming/OmniTerm/connections"}` overwrites the connection
/// vault. Restricted to a conservative charset rather than filtered for `..`, so no separator,
/// drive prefix, or reserved character can get through.
pub fn validate_theme_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > MAX_THEME_ID {
        return Err(format!(
            "Theme id must be 1-{MAX_THEME_ID} characters long."
        ));
    }
    // A leading dot would make the file hidden and allows the `..` and `.` special names.
    if id.starts_with('.') {
        return Err("Theme id may not start with a dot.".to_string());
    }
    if !id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err("Theme id may only contain letters, digits, '-', '_' and '.'.".to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn save_theme<R: Runtime>(
    app: AppHandle<R>,
    theme: serde_json::Value,
) -> Result<(), String> {
    write_user_theme(&app, theme)
}

/// Persist one user theme, validating its id before it can touch the filesystem.
/// Shared by `save_theme` and the settings-transfer importer.
pub(crate) fn write_user_theme<R: Runtime>(
    app: &AppHandle<R>,
    theme: serde_json::Value,
) -> Result<(), String> {
    let themes_dir = get_themes_dir(app)?;

    let id = theme
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Theme object missing string 'id' field".to_string())?;
    validate_theme_id(id)?;

    let theme_path = themes_dir.join(format!("{id}.json"));

    let contents = serde_json::to_string_pretty(&theme)
        .map_err(|e| format!("Failed to serialize theme: {e}"))?;

    fs::write(&theme_path, contents).map_err(|e| format!("Failed to write theme file: {e}"))?;

    Ok(())
}

/// The user's own themes (never the bundled built-ins) — the exportable set.
pub(crate) fn user_theme_files<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Vec<serde_json::Value>, String> {
    Ok(read_theme_dir(&get_themes_dir(app)?))
}

/// Remove every user theme file. Returns how many were deleted. Used by replace-mode import;
/// built-in themes are untouched because they live in the resource dir, not here.
pub(crate) fn clear_user_themes<R: Runtime>(app: &AppHandle<R>) -> Result<usize, String> {
    let themes_dir = get_themes_dir(app)?;
    let mut removed = 0usize;
    if themes_dir.exists() {
        for entry in fs::read_dir(&themes_dir)
            .map_err(|e| e.to_string())?
            .flatten()
        {
            if entry.path().extension().is_some_and(|ext| ext == "json") {
                fs::remove_file(entry.path()).map_err(|e| e.to_string())?;
                removed += 1;
            }
        }
    }
    Ok(removed)
}

#[tauri::command]
pub async fn delete_theme<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), String> {
    validate_theme_id(&id)?;
    let themes_dir = get_themes_dir(&app)?;
    let theme_path = themes_dir.join(format!("{id}.json"));

    if theme_path.exists() {
        fs::remove_file(&theme_path).map_err(|e| format!("Failed to delete theme file: {e}"))?;
    }

    Ok(())
}

#[tauri::command]
pub async fn open_themes_folder<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let themes_dir = get_themes_dir(&app)?;
    app.state::<crate::os_actions::ExternalLauncherState>()
        .open_folder(&themes_dir)?;
    Ok(())
}
