//! OmniTerm's side of a mirror: starting the helper, passing its frames on and sending it what is
//! typed.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};

#[cfg(test)]
#[path = "mirror_tests.rs"]
mod tests;

/// Why a mirror ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MirrorEnd {
    /// The agent exited.
    Exited,
    /// The agent runs as administrator, or as another user.
    Elevated,
    /// The agent has no terminal to join.
    NoConsole,
    /// Not on this system.
    Unsupported,
    /// OmniTerm closed it.
    Closed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum MirrorFrame {
    /// The size of the agent's terminal: the first frame, and again when it changes.
    Size {
        cols: u16,
        rows: u16,
    },
    /// Terminal output that brings the shown screen up to date.
    Data {
        data: String,
    },
    End {
        reason: MirrorEnd,
    },
}

/// Where frames go; `false` when nobody is there any more.
pub type Sink = Box<dyn Fn(MirrorFrame) -> bool + Send>;

/// One message of input. Far above any typing; a larger paste is refused.
pub const MAX_INPUT_BYTES: usize = 512 * 1024;
/// Each mirror is a process; nobody watches this many terminals.
const MAX_MIRRORS: usize = 16;

struct Mirror {
    helper: Child,
    /// Locked apart from the list: a helper that stops reading holds up its own typing only.
    input: Arc<Mutex<ChildStdin>>,
    /// The browser it belongs to, or `None` for the desktop.
    owner: Option<String>,
}

impl Drop for Mirror {
    fn drop(&mut self) {
        // The helper only watches: ending it leaves the agent as it is.
        let _ = self.helper.kill();
        let _ = self.helper.wait();
    }
}

#[derive(Default)]
struct Mirrors {
    last: u32,
    open: HashMap<u32, Mirror>,
}

#[derive(Default)]
pub struct ExternalAgentsState(Arc<Mutex<Mirrors>>);

fn lock(mirrors: &Mutex<Mirrors>) -> MutexGuard<'_, Mirrors> {
    mirrors.lock().unwrap_or_else(PoisonError::into_inner)
}

impl ExternalAgentsState {
    /// Starts `command` as a helper whose frames go to `sink`. Returns the mirror's number.
    pub fn open(
        &self,
        mut command: Command,
        owner: Option<String>,
        sink: Sink,
    ) -> Result<u32, String> {
        let mut mirrors = lock(&self.0);
        if mirrors.open.len() >= MAX_MIRRORS {
            return Err("Too many terminals are being controlled. Close one first.".to_string());
        }
        let mut helper = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("The terminal could not be opened: {error}"))?;
        let (Some(input), Some(output)) = (helper.stdin.take(), helper.stdout.take()) else {
            let _ = helper.kill();
            return Err("The terminal could not be opened.".to_string());
        };
        mirrors.last += 1;
        let id = mirrors.last;
        mirrors.open.insert(
            id,
            Mirror {
                helper,
                input: Arc::new(Mutex::new(input)),
                owner,
            },
        );
        drop(mirrors);

        let state = Arc::clone(&self.0);
        std::thread::spawn(move || {
            let mut ended = false;
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                let Ok(frame) = serde_json::from_str::<MirrorFrame>(&line) else {
                    continue;
                };
                ended = matches!(frame, MirrorFrame::End { .. });
                if !sink(frame) || ended {
                    break;
                }
            }
            if !ended {
                sink(MirrorFrame::End {
                    reason: MirrorEnd::Closed,
                });
            }
            let closed = lock(&state).open.remove(&id);
            drop(closed);
        });
        Ok(id)
    }

    pub fn input(&self, id: u32, owner: Option<&str>, data: &str) -> Result<(), String> {
        if data.len() > MAX_INPUT_BYTES {
            return Err("That is too much text to send at once.".to_string());
        }
        let mut line = serde_json::to_vec(data).map_err(|error| error.to_string())?;
        line.push(b'\n');
        let input = lock(&self.0)
            .open
            .get(&id)
            .filter(|mirror| mirror.owner.as_deref() == owner)
            .map(|mirror| Arc::clone(&mirror.input))
            .ok_or_else(|| "That terminal is no longer open.".to_string())?;
        let mut input = input.lock().unwrap_or_else(PoisonError::into_inner);
        input
            .write_all(&line)
            .map_err(|error| format!("The terminal did not take the text: {error}"))
    }

    pub fn close(&self, id: u32, owner: Option<&str>) {
        let mut mirrors = lock(&self.0);
        let theirs = mirrors
            .open
            .get(&id)
            .is_some_and(|mirror| mirror.owner.as_deref() == owner);
        let closed = if theirs {
            mirrors.open.remove(&id)
        } else {
            None
        };
        drop(mirrors);
        drop(closed);
    }

    /// Ends what one browser opened: it is gone.
    pub fn close_of(&self, browser: &str) {
        self.close_where(|owner| owner == browser);
    }

    /// Ends what browsers opened: the setting that allows it was switched off.
    pub fn close_browsers(&self) {
        self.close_where(|_| true);
    }

    fn close_where(&self, matches: impl Fn(&str) -> bool) {
        let mut mirrors = lock(&self.0);
        let ids: Vec<u32> = mirrors
            .open
            .iter()
            .filter(|(_, mirror)| mirror.owner.as_deref().is_some_and(&matches))
            .map(|(id, _)| *id)
            .collect();
        let closed: Vec<_> = ids
            .iter()
            .filter_map(|id| mirrors.open.remove(id))
            .collect();
        drop(mirrors);
        drop(closed);
    }
}

/// This program again, as the helper for one agent.
pub fn helper(pid: u32, started_at: u64) -> Result<Command, String> {
    let exe =
        std::env::current_exe().map_err(|error| format!("OmniTerm was not found: {error}"))?;
    let mut command = Command::new(exe);
    command.args([
        super::MIRROR_FLAG,
        &pid.to_string(),
        &started_at.to_string(),
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    Ok(command)
}
