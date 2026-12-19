use std::path::PathBuf;

use super::*;

fn home() -> PathBuf {
    if cfg!(windows) {
        PathBuf::from(r"C:\Users\someone")
    } else {
        PathBuf::from("/home/someone")
    }
}

fn windows(text: &str) -> Option<PathBuf> {
    launcher_config_dir(text, Platform::Windows, &home())
}

fn unix(text: &str) -> Option<PathBuf> {
    launcher_config_dir(text, Platform::Unix, &home())
}

const WINDOWS_LAUNCHER: &str = "@echo off\r\nsetlocal\r\nset \"CLAUDE_CONFIG_DIR=C:\\Users\\someone\\.quotashift\\claude-profiles\\5\"\r\nset \"ANTHROPIC_AUTH_TOKEN=\"\r\nset \"ANTHROPIC_API_KEY=\"\r\ncall claude %*\r\nexit /b %ERRORLEVEL%\r\n";

#[test]
fn reads_the_directory_of_a_windows_launcher_that_only_selects_a_profile() {
    let expected = PathBuf::from(r"C:\Users\someone\.quotashift\claude-profiles\5");
    if cfg!(windows) {
        assert_eq!(windows(WINDOWS_LAUNCHER), Some(expected));
    }
    let relative =
        windows("@echo off\nset CLAUDE_CONFIG_DIR=%USERPROFILE%\\.claude-work\nclaude.exe %*\n");
    assert_eq!(relative, Some(home().join(".claude-work")));
    let quiet = windows("rem profile\n:: work\nset \"CLAUDE_CODE_OAUTH_TOKEN=\"\nset \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\"\n@call claude %*\n");
    assert_eq!(quiet, Some(home().join("w")));
}

#[test]
fn refuses_windows_launchers_that_do_more_than_select_a_directory() {
    for text in [
        // Sets a credential or another variable the driver would not reproduce.
        "set \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\"\nset \"ANTHROPIC_API_KEY=secret\"\ncall claude %*\n",
        "set \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\"\nset \"NODE_OPTIONS=--inspect\"\ncall claude %*\n",
        // No directory, a directory after the run, or a run without forwarded arguments.
        "call claude %*\n",
        "call claude %*\nset \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\"\n",
        "set \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\"\ncall claude\n",
        "set \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\"\ncall claude %*\ncall claude %*\n",
        // Expansion, conditions, other commands, or a relative directory.
        "set \"CLAUDE_CONFIG_DIR=%APPDATA%\\w\"\ncall claude %*\n",
        "set \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\" & calc\ncall claude %*\n",
        "if exist x set \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\"\ncall claude %*\n",
        "set \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\"\ncall other %*\n",
        "set \"CLAUDE_CONFIG_DIR=profiles\\w\"\ncall claude %*\n",
        "setlocal enabledelayedexpansion\nset \"CLAUDE_CONFIG_DIR=%USERPROFILE%\\w\"\ncall claude %*\n",
        "",
    ] {
        assert_eq!(windows(text), None, "{text:?}");
    }
}

#[test]
fn reads_the_directory_of_a_unix_launcher_that_only_selects_a_profile() {
    let expected = home().join(".claude-work");
    for text in [
        "#!/bin/sh\nexport CLAUDE_CONFIG_DIR=\"$HOME/.claude-work\"\nexec claude \"$@\"\n",
        "#!/usr/bin/env bash\nset -euo pipefail\nunset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN\nexport CLAUDE_CONFIG_DIR=~/.claude-work\nclaude \"$@\"\n",
        "#!/bin/sh\nCLAUDE_CONFIG_DIR=${HOME}/.claude-work ANTHROPIC_API_KEY= exec claude \"$@\"\n",
    ] {
        assert_eq!(unix(text), Some(expected.clone()), "{text:?}");
    }
}

#[test]
fn refuses_unix_launchers_that_do_more_than_select_a_directory() {
    for text in [
        "export CLAUDE_CONFIG_DIR=$HOME/w\nexport ANTHROPIC_BASE_URL=https://example.test\nexec claude \"$@\"\n",
        "export CLAUDE_CONFIG_DIR=$(pwd)/w\nexec claude \"$@\"\n",
        "export CLAUDE_CONFIG_DIR=$XDG_CONFIG_HOME/w\nexec claude \"$@\"\n",
        "export CLAUDE_CONFIG_DIR=$HOME/w\nexec claude\n",
        "export CLAUDE_CONFIG_DIR=$HOME/w\nexec claude \"$@\" --model x\n",
        "export CLAUDE_CONFIG_DIR=$HOME/w\n[ -f x ] && exit 1\nexec claude \"$@\"\n",
        "export CLAUDE_CONFIG_DIR=w\nexec claude \"$@\"\n",
        "unset CLAUDE_CONFIG_DIR\nexec claude \"$@\"\n",
        "exec claude \"$@\"\n",
        // Quotes stop the shell from expanding `~` and, single, `$HOME`.
        "export CLAUDE_CONFIG_DIR=\"~/w\"\nexec claude \"$@\"\n",
        "export CLAUDE_CONFIG_DIR='$HOME/w'\nexec claude \"$@\"\n",
        // A bare `export NAME` line is not one of the accepted forms.
        "CLAUDE_CONFIG_DIR=$HOME/w\nexport CLAUDE_CONFIG_DIR\nexec claude \"$@\"\n",
    ] {
        assert_eq!(unix(text), None, "{text:?}");
    }
}
