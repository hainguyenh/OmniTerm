//! The colours of the sign-in page, taken from the app's own theme.

/// The app's theme as the sign-in page needs it. Values come from theme files a user can edit, so
/// the page uses only those that are plain colours and keeps its own for the rest.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LoginTheme {
    pub dark: bool,
    pub background: String,
    pub card: String,
    pub text: String,
    pub muted: String,
    pub border: String,
    pub accent: String,
    pub on_accent: String,
    pub error: String,
    /// The app draws this theme without rounded corners.
    pub square: bool,
}

impl LoginTheme {
    /// Custom properties that replace the page's own, in every colour scheme.
    pub(crate) fn css(&self) -> String {
        let scheme = if self.dark { "dark" } else { "light" };
        let mut css = format!(":root:root {{ color-scheme: {scheme};");
        for (name, value) in [
            ("bg", &self.background),
            ("card", &self.card),
            ("text", &self.text),
            ("muted", &self.muted),
            ("line", &self.border),
            ("accent", &self.accent),
            ("on-accent", &self.on_accent),
            ("error", &self.error),
        ] {
            if is_color(value) {
                css.push_str(&format!(" --{name}: {value};"));
            }
        }
        if self.square {
            css.push_str(" --radius: 0; --radius-card: 0;");
        }
        css.push_str(" }");
        css
    }
}

/// `#rgb` to `#rrggbbaa`, or `rgb()`/`rgba()` holding numbers only: nothing that could end the
/// declaration or load something.
fn is_color(value: &str) -> bool {
    if let Some(hex) = value.strip_prefix('#') {
        return matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit());
    }
    let inner = value
        .strip_prefix("rgba(")
        .or_else(|| value.strip_prefix("rgb("))
        .and_then(|rest| rest.strip_suffix(')'));
    inner.is_some_and(|inner| {
        inner.len() <= 40
            && inner
                .chars()
                .all(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | ' ' | '%' | '/'))
    })
}

#[cfg(test)]
#[path = "login_theme_tests.rs"]
mod login_theme_tests;
