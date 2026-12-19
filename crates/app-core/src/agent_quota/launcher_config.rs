//! The configuration directory a Claude profile launcher selects, read from its text.
//!
//! The native chat driver starts Claude itself with `CLAUDE_CONFIG_DIR`, so a launcher can stand
//! for a chat profile only when that variable is all it changes. A script is accepted only when
//! every line is one of a few plain forms: comments, `@echo off`/`setlocal`/`exit`, setting
//! `CLAUDE_CONFIG_DIR`, clearing Claude or Anthropic variables, and running `claude` with the
//! caller's arguments. Anything else (another variable, a condition, a different command) means the
//! launcher does more than select a directory, and it stays a terminal-only shortcut. The script is
//! never executed.

use std::path::{Path, PathBuf};

use super::deps::Platform;

const CONFIG_DIR: &str = "CLAUDE_CONFIG_DIR";
/// Launchers are a few lines; a large file is not one of the plain forms read here.
pub(crate) const MAX_LAUNCHER_BYTES: u64 = 8 * 1024;

#[derive(Default)]
struct Script {
    dir: Option<PathBuf>,
    ran: bool,
}

impl Script {
    /// Records one assignment; `false` refuses the whole launcher.
    fn assign(&mut self, name: &str, value: Option<PathBuf>) -> bool {
        if self.ran {
            return false;
        }
        match value {
            Some(dir) if name == CONFIG_DIR => {
                self.dir = Some(dir);
                true
            }
            // Clearing a variable only removes an inherited override, which the driver refuses anyway.
            None => is_clearable(name),
            Some(_) => false,
        }
    }

    fn run(&mut self) -> bool {
        let first = !self.ran && self.dir.is_some();
        self.ran = true;
        first
    }

    fn finish(self) -> Option<PathBuf> {
        self.ran.then_some(self.dir).flatten()
    }
}

fn is_clearable(name: &str) -> bool {
    name != CONFIG_DIR
        && (name.starts_with("ANTHROPIC_") || name.starts_with("CLAUDE_CODE_"))
        && name
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
}

/// The absolute directory `text` sets in `CLAUDE_CONFIG_DIR` before running `claude`, or `None`
/// when the launcher is not one of the plain forms described above.
pub(crate) fn launcher_config_dir(text: &str, platform: Platform, home: &Path) -> Option<PathBuf> {
    let mut script = Script::default();
    for line in text.lines().map(str::trim) {
        let accepted = match platform {
            Platform::Windows => windows_line(line, home, &mut script),
            Platform::Unix => unix_line(line, home, &mut script),
        };
        if !accepted {
            return None;
        }
    }
    script.finish().filter(|dir| dir.is_absolute())
}

fn windows_line(line: &str, home: &Path, script: &mut Script) -> bool {
    let lower = line.to_ascii_lowercase();
    let bare = lower.strip_prefix('@').unwrap_or(&lower);
    if bare.is_empty()
        || matches!(
            bare,
            "echo off" | "setlocal" | "endlocal" | "exit /b %errorlevel%" | "exit /b"
        )
        || bare == "rem"
        || bare.starts_with("rem ")
        || bare.starts_with("::")
    {
        return true;
    }
    if let Some(rest) = line.get(4..).filter(|_| bare.starts_with("set ")) {
        let rest = rest.trim();
        let pair = match rest.strip_prefix('"') {
            Some(quoted) => quoted.strip_suffix('"'),
            None => Some(rest),
        };
        let Some((name, value)) = pair.and_then(|pair| pair.split_once('=')) else {
            return false;
        };
        let value = if value.is_empty() {
            None
        } else {
            match windows_path(value, home) {
                Some(dir) => Some(dir),
                None => return false,
            }
        };
        return script.assign(&name.to_ascii_uppercase(), value);
    }
    let command = bare.strip_prefix("call ").unwrap_or(bare);
    matches!(command, "claude %*" | "claude.cmd %*" | "claude.exe %*") && script.run()
}

/// `C:\dir` or `%USERPROFILE%\dir`; no other expansion or shell syntax.
fn windows_path(value: &str, home: &Path) -> Option<PathBuf> {
    let (base, rest) = match value.get(..13) {
        Some(prefix) if prefix.eq_ignore_ascii_case("%USERPROFILE%") => (Some(home), &value[13..]),
        _ => (None, value),
    };
    if rest.contains(['%', '!', '^', '&', '|', '<', '>', '"']) {
        return None;
    }
    Some(match base {
        Some(home) => home.join(rest.trim_start_matches(['\\', '/'])),
        None => PathBuf::from(rest),
    })
}

fn unix_line(line: &str, home: &Path, script: &mut Script) -> bool {
    if line.is_empty()
        || line.starts_with('#')
        || matches!(line, "set -e" | "set -eu" | "set -euo pipefail")
    {
        return true;
    }
    if let Some(names) = line.strip_prefix("unset ") {
        return names
            .split_whitespace()
            .all(|name| script.assign(name, None));
    }
    let mut words = line.split_whitespace().peekable();
    if words.peek() == Some(&"export") {
        words.next();
    }
    let mut assigned = false;
    while let Some((name, value)) = words.peek().and_then(|word| word.split_once('=')) {
        let value = match unquote(value) {
            Some((_, "")) => None,
            Some((quote, value)) => match unix_path(value, quote, home) {
                Some(dir) => Some(dir),
                None => return false,
            },
            None => return false,
        };
        if !script.assign(name, value) {
            return false;
        }
        assigned = true;
        words.next();
    }
    let rest: Vec<&str> = words.collect();
    match rest.as_slice() {
        [] => assigned,
        ["exec", "claude", "\"$@\""] | ["claude", "\"$@\""] => script.run(),
        _ => false,
    }
}

/// The value without its quotes, and the quote character used, if any.
fn unquote(value: &str) -> Option<(Option<char>, &str)> {
    for quote in ['"', '\''] {
        if let Some(inner) = value.strip_prefix(quote) {
            return inner
                .strip_suffix(quote)
                .filter(|inner| !inner.contains(quote))
                .map(|inner| (Some(quote), inner));
        }
    }
    Some((None, value))
}

/// `/dir`, `~/dir` unquoted, `$HOME/dir` or `${HOME}/dir` outside single quotes; no other
/// expansion or shell syntax.
fn unix_path(value: &str, quote: Option<char>, home: &Path) -> Option<PathBuf> {
    let prefixes: &[&str] = match quote {
        None => &["$HOME/", "${HOME}/", "~/"],
        Some('"') => &["$HOME/", "${HOME}/"],
        Some(_) => &[],
    };
    let rest = prefixes
        .iter()
        .find_map(|prefix| value.strip_prefix(prefix));
    let tail = rest.unwrap_or(value);
    if tail.starts_with('~')
        || tail.contains([
            '$', '`', '\\', '"', '\'', ';', '&', '|', '<', '>', '(', ')', '*', '?',
        ])
    {
        return None;
    }
    Some(match rest {
        Some(rest) => home.join(rest),
        None => PathBuf::from(value),
    })
}

#[cfg(test)]
#[path = "launcher_config_tests.rs"]
mod tests;
