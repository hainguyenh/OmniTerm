//! The sign-in page: one self-contained document without script.

use crate::LoginTheme;

pub(crate) const STYLE: &str = r#"
:root { color-scheme: light dark; --bg: #f4f5f7; --card: #fff; --text: #1b1d22; --muted: #5a606b; --line: #878d99; --accent: #2457d6; --on-accent: #fff; --error: #a4161a; --radius: 8px; --radius-card: 12px; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #111317; --card: #1b1e24; --text: #e8eaee; --muted: #9aa1ad; --line: #6b7280; --accent: #7aa2ff; --on-accent: #111317; --error: #ff8a8d; }
}
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: flex; align-items: center; justify-content: center; padding: 16px; background: var(--bg); color: var(--text); font: 16px/1.5 "Inter Variable", Inter, "Segoe UI", system-ui, sans-serif; }
main { width: 100%; max-width: 360px; padding: 24px; background: var(--card); border: 1px solid var(--line); border-radius: var(--radius-card); }
h1 { margin: 0 0 16px; font-size: 20px; font-weight: 600; }
label { display: block; margin: 12px 0 4px; font-size: 14px; }
input, button { width: 100%; min-height: 44px; border-radius: var(--radius); font: inherit; }
input { padding: 8px 12px; border: 1px solid var(--muted); background: var(--bg); color: inherit; }
button { margin-top: 20px; border: 0; background: var(--accent); color: var(--on-accent); font-weight: 600; cursor: pointer; }
input:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
p { margin: 0 0 8px; color: var(--error); }
"#;

/// The page in the app's `theme`, with `error` above the form and `username` filled in again.
pub(crate) fn render(theme: Option<&LoginTheme>, error: Option<&str>, username: &str) -> String {
    let theme = theme.map_or_else(String::new, LoginTheme::css);
    let error = error.map_or_else(String::new, |text| {
        format!(r#"<p role="alert">{}</p>"#, escape(text))
    });
    let username = escape(username);
    let longest_username = crate::MAX_USERNAME_CHARS;
    let longest_password = crate::MAX_PASSWORD_CHARS;
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" href="data:,">
<title>Sign in to OmniTerm</title>
<style>{STYLE}{theme}</style>
</head>
<body>
<main>
<h1>Sign in to OmniTerm</h1>
{error}
<form method="post" action="/login">
<label for="username">Username</label>
<input id="username" name="username" type="text" value="{username}" maxlength="{longest_username}" autocomplete="username" autocapitalize="none" spellcheck="false" required>
<label for="password">Password</label>
<input id="password" name="password" type="password" maxlength="{longest_password}" autocomplete="current-password" required>
<button type="submit">Sign in</button>
</form>
</main>
</body>
</html>
"#
    )
}

fn escape(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&#39;"),
            c => escaped.push(c),
        }
    }
    escaped
}

#[cfg(test)]
#[path = "login_page_tests.rs"]
mod login_page_tests;
