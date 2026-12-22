//! The desktop's current theme, for the sign-in page a browser sees first.

use serde_json::Value;
use tauri::{AppHandle, Runtime};
use web_server::LoginTheme;

/// How the workbench names an OmniTerm theme: `plugin:omniterm/<id>@<dark|light>`.
const CHOICE_PREFIX: &str = "plugin:omniterm/";
/// What the app paints for a theme it does not know (`FALLBACK_THEME` in `unifiedTheme.ts`).
const FALLBACK_ID: &str = "tokyo-night";

pub(super) fn of<R: Runtime>(app: &AppHandle<R>) -> Option<LoginTheme> {
    let settings = crate::settings::read_settings(app);
    let themes = crate::themes::all_themes(app).ok()?;
    pick(&settings, &themes)
}

/// The colours of the theme `settings` selects among `themes`.
fn pick(settings: &Value, themes: &[Value]) -> Option<LoginTheme> {
    let (id, dark) = selected(settings);
    let by_id = |id: &str| themes.iter().find(|theme| theme["id"] == id);
    let theme = by_id(&id).or_else(|| by_id(FALLBACK_ID))?;
    Some(colors(theme, dark))
}

/// The id and mode of the selected theme. `themeChoice` mirrors the workbench's picker; settings
/// from before it have only `themeId` and `darkMode`.
fn selected(settings: &Value) -> (String, bool) {
    if let Some(choice) = settings["themeChoice"].as_str() {
        let named = choice
            .strip_prefix(CHOICE_PREFIX)
            .and_then(|named| named.rsplit_once('@'));
        return match named {
            Some((id, mode)) => (id.to_string(), mode != "light"),
            // One of the workbench's own themes, which the app paints as the fallback theme.
            None => (FALLBACK_ID.to_string(), !choice.contains("light")),
        };
    }
    let id = settings["themeId"].as_str().unwrap_or(FALLBACK_ID);
    (
        id.to_string(),
        settings["darkMode"].as_bool() != Some(false),
    )
}

fn colors(theme: &Value, dark: bool) -> LoginTheme {
    let mode = if dark { "dark" } else { "light" };
    let (terminal, ui) = (&theme["terminal"][mode], &theme["ui"][mode]);
    let first = |values: &[&Value]| -> String {
        values
            .iter()
            .filter_map(|value| value.as_str())
            .find(|value| !value.is_empty())
            .unwrap_or_default()
            .to_string()
    };
    let background = &terminal["background"];
    LoginTheme {
        dark,
        background: first(&[background]),
        card: first(&[&ui["sidebarBg"], &ui["cardBg"], background]),
        text: first(&[&terminal["foreground"]]),
        muted: first(&[&ui["dimText"], &terminal["brightBlack"]]),
        border: first(&[&ui["border"]]),
        accent: first(&[&ui["accent"], &terminal["blue"]]),
        on_accent: first(&[&ui["accentFg"], background]),
        error: first(&[&ui["error"], &terminal["red"]]),
        square: ui["borderRadiusMd"].as_str() == Some("0"),
    }
}

#[cfg(test)]
#[path = "login_theme_tests.rs"]
mod tests;
