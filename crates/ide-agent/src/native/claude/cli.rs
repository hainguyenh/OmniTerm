//! Starting `claude` in stream-json mode, one process per session.

use ide_core::CancellationToken;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use tokio::io::{AsyncRead, AsyncWrite};

/// The flags every session runs with: the Agent SDK's, as its process transport passes them.
pub(super) const BASE_ARGS: &[&str] = &[
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-prompt-tool",
    "stdio",
    "--include-partial-messages",
    "--thinking-display",
    "summarized",
    "--allow-dangerously-skip-permissions",
];

/// Asks for a `prompt_suggestion` message after each turn. Only for a CLI that knows it (see
/// [`Cli::supports`]).
pub(super) const PROMPT_SUGGESTIONS: &str = "--prompt-suggestions";

/// How a session's process starts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Start {
    New {
        id: String,
    },
    Resume {
        id: String,
        at: Option<String>,
    },
    /// A copy of `from` (up to `at`) under the id `id`.
    Fork {
        from: String,
        id: String,
        at: Option<String>,
    },
}

impl Start {
    pub fn args(&self) -> Vec<String> {
        let mut out: Vec<String> = BASE_ARGS.iter().map(|a| (*a).to_owned()).collect();
        let mut push = |a: &str, v: &str| {
            out.push(a.to_owned());
            out.push(v.to_owned());
        };
        match self {
            Start::New { id } => push("--session-id", id),
            Start::Resume { id, at } => {
                push("--resume", id);
                if let Some(at) = at {
                    push("--resume-session-at", at);
                }
            }
            Start::Fork { from, id, at } => {
                push("--resume", from);
                if let Some(at) = at {
                    push("--resume-session-at", at);
                }
                out.push("--fork-session".into());
                out.push("--session-id".into());
                out.push(id.clone());
            }
        }
        out
    }
}

pub(super) struct Launch {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    pub named_profile: bool,
}

/// A running CLI: its stdio, and a token that kills it when cancelled. Its stdout ending
/// means it is gone.
pub(super) struct CliIo {
    pub stdin: Pin<Box<dyn AsyncWrite + Send>>,
    pub stdout: Pin<Box<dyn AsyncRead + Send>>,
    pub kill: CancellationToken,
}

pub(super) type OnStderr = Arc<dyn Fn(String) + Send + Sync>;

pub(super) trait Cli: Send + Sync + 'static {
    /// Whether `program` knows the flag `flag`. Unknown counts as no: an unknown flag stops
    /// the CLI from starting.
    fn supports(&self, _program: &str, _flag: &str) -> bool {
        false
    }

    fn launch(&self, launch: &Launch, on_stderr: OnStderr) -> std::io::Result<CliIo>;
}

/// Read presence only, using the finished command rather than a prior shell snapshot.
fn verify_launch_account(command: &std::process::Command) -> std::io::Result<()> {
    let allowed = crate::chat_profiles::named_claude_launch_allowed(|key| {
        command
            .get_envs()
            .find(|(candidate, _)| {
                if cfg!(windows) {
                    candidate.to_string_lossy().eq_ignore_ascii_case(key)
                } else {
                    *candidate == std::ffi::OsStr::new(key)
                }
            })
            .map_or_else(|| std::env::var_os(key).is_some(), |(_, value)| value.is_some())
    });
    if !allowed {
        return Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "Cannot start this named Claude profile while an account or backend override is active.",
        ));
    }
    Ok(())
}

/// The real `claude`.
#[derive(Default)]
pub(super) struct Process(pub ide_jsonrpc::session::SessionProcesses);

impl Cli for Process {
    /// Asks the program itself: its `--help` starts no session and needs no account.
    fn supports(&self, program: &str, flag: &str) -> bool {
        let mut cmd = std::process::Command::new(program);
        ide_core::process::prepare(&mut cmd);
        cmd.arg("--help").envs(ide_core::process::shell_env()).env_remove("CLAUDECODE");
        cmd.output().is_ok_and(|out| {
            out.status.success() && help_lists(&ide_core::output_encoding::decode_tool_output(&out.stdout), flag)
        })
    }

    fn launch(&self, l: &Launch, on_stderr: OnStderr) -> std::io::Result<CliIo> {
        use std::process::Stdio;
        let mut cmd = tokio::process::Command::new(&l.program);
        ide_core::process::prepare(cmd.as_std_mut());
        // `claude` may be a wrapper (`claude.cmd` → node): stopping it stops what it started.
        ide_core::process::own_group(cmd.as_std_mut());
        cmd.args(&l.args)
            .current_dir(&l.cwd)
            .envs(ide_core::process::shell_env())
            .envs(l.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            // Started from inside Claude Code (a terminal in it), the CLI would think it is nested.
            .env_remove("CLAUDECODE")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if l.named_profile {
            verify_launch_account(cmd.as_std())?;
        }
        let mut child = self.0.spawn(&mut cmd)?;
        let stdin = child.stdin.take().ok_or_else(|| std::io::Error::other("no stdin"))?;
        let stdout = child.stdout.take().ok_or_else(|| std::io::Error::other("no stdout"))?;
        if let Some(stderr) = child.stderr.take() {
            tokio::spawn(ide_jsonrpc::output::read_lines(stderr, move |line| on_stderr(line)));
        }
        let kill = CancellationToken::new();
        let token = kill.clone();
        tokio::spawn(async move {
            tokio::select! {
                _ = child.wait() => {}
                _ = token.cancelled() => {
                    child.kill_tree().await;
                    let _ = child.wait().await;
                }
            }
        });
        Ok(CliIo { stdin: Box::pin(stdin), stdout: Box::pin(stdout), kill })
    }
}

/// Whether `--help` output defines the option `flag` (rather than only mentioning it).
fn help_lists(help: &str, flag: &str) -> bool {
    // An option's own line starts with its name, two columns in; wrapped text sits further in.
    help.lines().filter_map(|line| line.strip_prefix("  ")).any(|line| {
        line.strip_prefix(flag).is_some_and(|rest| rest.is_empty() || rest.starts_with(char::is_whitespace))
    })
}

/// Claude Code's configuration directory (`CLAUDE_CONFIG_DIR`, else `~/.claude`).
pub(crate) fn config_dir(env: &[(String, String)]) -> Option<PathBuf> {
    let set = env
        .iter()
        .find(|(k, _)| k == "CLAUDE_CONFIG_DIR")
        .map(|(_, v)| PathBuf::from(v))
        .or_else(|| std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from));
    set.or_else(|| {
        std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(|h| Path::new(&h).join(".claude"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn named_launch_checks_fresh_effective_account_overrides() {
        let mut command = std::process::Command::new("not-executed");
        crate::chat_profiles::named_claude_launch_allowed(|key| {
            command.env_remove(key);
            false
        });
        // The explicit per-task directory is expected and is not an account override.
        command.env("CLAUDE_CONFIG_DIR", "fixture-profile");
        assert!(verify_launch_account(&command).is_ok());
        // This simulates a freshly reloaded host/shell overlay after a shim was retained.
        command.env("ANTHROPIC_AUTH_TOKEN", "synthetic-presence-only");
        let error = verify_launch_account(&command).unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::PermissionDenied);
        assert!(!error.to_string().contains("synthetic-presence-only"));
        command.env_remove("ANTHROPIC_AUTH_TOKEN");
        command.env("CLAUDE_CODE_USE_VERTEX", "1");
        assert!(verify_launch_account(&command).is_err());
        command.env_remove("CLAUDE_CODE_USE_VERTEX");
        assert!(verify_launch_account(&command).is_ok());
    }

    #[test]
    fn prompt_suggestion_support_is_read_from_the_option_list() {
        let help = "Options:\n  --print\n  --prompt-suggestions [value]          Turn on prompt suggestions.\n";
        assert!(help_lists(help, "--prompt-suggestions"));
        // An older CLI, and one that only mentions the flag in another option's text.
        assert!(!help_lists("Options:\n  -p, --print  Print\n", "--prompt-suggestions"));
        let mentioned = "  --resume <id>   Resume (see\n                  --prompt-suggestions)\n";
        assert!(!help_lists(mentioned, "--prompt-suggestions"));
        assert!(!help_lists("  --prompt-suggestions-file <path>\n", "--prompt-suggestions"));
    }

    #[test]
    fn prompt_suggestion_support_is_asked_of_the_program_itself() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(if cfg!(windows) { "claude.cmd" } else { "claude" });
        let script = if cfg!(windows) {
            "@echo off\r\necho   --prompt-suggestions [value]  Turn on\r\n"
        } else {
            "#!/bin/sh\necho '  --prompt-suggestions [value]  Turn on'\n"
        };
        std::fs::write(&path, script).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let cli = Process::default();
        assert!(cli.supports(&path.to_string_lossy(), "--prompt-suggestions"));
        assert!(!cli.supports(&dir.path().join("missing").to_string_lossy(), "--prompt-suggestions"));
    }

    #[test]
    fn session_flags() {
        let tail = |s: Start| s.args()[BASE_ARGS.len()..].join(" ");
        assert_eq!(tail(Start::New { id: "a".into() }), "--session-id a");
        assert_eq!(tail(Start::Resume { id: "a".into(), at: Some("u".into()) }), "--resume a --resume-session-at u");
        assert_eq!(
            tail(Start::Fork { from: "a".into(), id: "b".into(), at: None }),
            "--resume a --fork-session --session-id b"
        );
    }
}
