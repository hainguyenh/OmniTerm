//! One wrapper task's real process owners. Neither the renderer nor a shim
//! supplies process ids. Closing a child also removes its pause authority.
use ide_core::process::session::{self, SessionTree};
use parking_lot::Mutex;
use std::collections::BTreeMap;
use std::future::poll_fn;
use std::io;
use std::process::ExitStatus;
use std::sync::Arc;
use std::task::{Poll, Waker};
use tokio::process::{Child, ChildStderr, ChildStdin, ChildStdout, Command};

#[derive(Default)]
struct State {
    paused: bool,
    launches: BTreeMap<u32, Launch>,
}

struct Launch {
    tree: SessionTree,
    waiter: Option<Waker>,
}

/// Each task owns exactly one set. Shims can replace their process during the
/// task's lifetime; probes, other tasks, and the desktop are never registered.
#[derive(Clone, Default)]
pub struct SessionProcesses(Arc<Mutex<State>>);

impl SessionProcesses {
    pub fn spawn(&self, cmd: &mut Command) -> io::Result<ManagedChild> {
        let mut state = self.0.lock();
        if state.paused {
            return Err(io::Error::other("Resume the session before launching a process"));
        }
        session::prepare(cmd.as_std_mut());
        let child = cmd.kill_on_drop(true).spawn()?;
        let pid = child.id().ok_or_else(|| io::Error::other("Session process unavailable"))?;
        let tree = SessionTree::attach(pid)?;
        state.launches.insert(pid, Launch { tree, waiter: None });
        Ok(ManagedChild::new(child, Some(self.clone())))
    }

    /// True after a successful pause or an incomplete rollback. A failed
    /// release must leave the UI a live, retryable Resume action.
    pub fn needs_resume(&self) -> bool {
        self.0.lock().paused
    }

    /// A running session must have an owned child. Never claim a pause by just
    /// toggling a UI bit when the only connection is remote or still starting.
    pub fn set_paused(&self, paused: bool, require_process: bool) -> io::Result<()> {
        let mut state = self.0.lock();
        if state.paused == paused {
            return Ok(());
        }
        if paused && require_process && state.launches.is_empty() {
            return Err(io::Error::other("No local session process is available to suspend yet"));
        }
        let failure = if paused {
            let attempt = state.launches.values_mut().try_for_each(|launch| launch.tree.set_paused(true));
            if attempt.is_ok() {
                state.paused = true;
                return Ok(());
            }
            attempt.err()
        } else {
            None
        };
        // Always release ALL launches, including the one that failed to
        // suspend. Keep partial releases latched so Resume can retry safely.
        let mut remaining = None;
        for launch in state.launches.values_mut() {
            if let Err(error) = launch.tree.set_paused(false) {
                remaining = Some(error);
            }
        }
        state.paused = remaining.is_some();
        if let Some(error) = remaining {
            return Err(io::Error::other(format!("Some local work may still be suspended. Retry Resume: {error}")));
        }
        for launch in state.launches.values_mut() {
            if let Some(waiter) = launch.waiter.take() {
                waiter.wake();
            }
        }
        if let Some(error) = failure {
            return Err(error);
        }
        Ok(())
    }
}

/// Owns a child and its registration together. The only wait path below
/// serializes reaping with pause, so a recycled process id is never signalled.
pub struct ManagedChild {
    pub stdin: Option<ChildStdin>,
    pub stdout: Option<ChildStdout>,
    pub stderr: Option<ChildStderr>,
    processes: Option<SessionProcesses>,
    child: Child,
}

impl ManagedChild {
    pub(super) fn new(mut child: Child, processes: Option<SessionProcesses>) -> Self {
        Self { stdin: child.stdin.take(), stdout: child.stdout.take(), stderr: child.stderr.take(), processes, child }
    }

    pub fn id(&self) -> Option<u32> {
        self.child.id()
    }

    pub async fn wait(&mut self) -> io::Result<ExitStatus> {
        // Match Child::wait for plain peers whose stdin was not handed off.
        drop(self.stdin.take());
        let (Some(processes), Some(pid)) = (&self.processes, self.child.id()) else {
            return self.child.wait().await;
        };
        let mut wait = std::pin::pin!(self.child.wait());
        poll_fn(|cx| {
            let mut state = processes.0.lock();
            if state.paused
                && let Some(launch) = state.launches.get_mut(&pid)
            {
                launch.waiter = Some(cx.waker().clone());
                return Poll::Pending;
            }
            let ready = wait.as_mut().poll(cx);
            if ready.is_ready() {
                state.launches.remove(&pid);
            }
            ready
        })
        .await
    }

    pub async fn kill_tree(&mut self) {
        if let Some(pid) = self.child.id() {
            let _ = tokio::task::spawn_blocking(move || ide_core::process::kill_tree_of(pid)).await;
        }
        self.unregister();
        let _ = self.child.start_kill();
    }

    fn unregister(&mut self) {
        if let (Some(processes), Some(pid)) = (self.processes.take(), self.child.id()) {
            processes.0.lock().launches.remove(&pid);
        }
    }
}

impl Drop for ManagedChild {
    fn drop(&mut self) {
        self.unregister();
    }
}

#[cfg(all(test, any(unix, windows)))]
mod tests {
    use super::*;
    use crate::{NoopHandler, Peer};
    use std::io::Write;
    use std::path::Path;
    use std::time::{Duration, Instant};

    // A self-contained fake agent. No shell, network, GUI, or user configuration.
    // Parent and child each append to an independent local heartbeat.
    const FIXTURE: &str = "session::tests::pulse_fixture";
    const KEY: &str = "OMNITERM_PRIVATE_TEST_PULSE";

    #[test]
    fn pulse_fixture() {
        let Ok(role) = std::env::var(KEY) else { return };
        assert!(matches!(role.as_str(), "root" | "child" | "other"));
        let mut nested = (role == "root").then(|| {
            std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", FIXTURE])
                .env(KEY, "child")
                .spawn()
                .unwrap()
        });
        let mut file = std::fs::File::create_new(&role).unwrap();
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(25) && !Path::new("done").exists() {
            file.write_all(b".").unwrap();
            std::thread::sleep(Duration::from_millis(20));
        }
        if let Some(child) = nested.as_mut() {
            child.wait().unwrap();
        }
    }

    fn pulses(root: &Path, role: &str) -> u64 {
        std::fs::metadata(root.join(role)).map_or(0, |m| m.len())
    }

    async fn wait_until(condition: impl Fn() -> bool) {
        tokio::time::timeout(Duration::from_secs(8), async {
            while !condition() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("expected heartbeat change");
    }

    #[tokio::test]
    async fn session_freezes_and_resumes_its_own_tree_only() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let session = SessionProcesses::default();
        let other = SessionProcesses::default();
        let start = |role: &str, set: &SessionProcesses| {
            Peer::spawn_session(
                std::env::current_exe().unwrap().to_str().unwrap(),
                &["--exact".into(), FIXTURE.into()],
                root,
                &[(KEY.into(), role.into())],
                Arc::new(NoopHandler),
                Box::new(|_| {}),
                set,
            )
            .unwrap()
        };
        let a = start("root", &session);
        let b = start("other", &other);
        wait_until(|| ["root", "child", "other"].iter().all(|role| pulses(root, role) >= 2)).await;
        session.set_paused(true, true).unwrap();
        session.set_paused(true, true).unwrap();
        assert!(session.spawn(&mut Command::new("must-not-launch")).is_err());
        tokio::time::sleep(Duration::from_millis(80)).await;
        let first = pulses(root, "root");
        let second = pulses(root, "child");
        let third = pulses(root, "other");
        wait_until(|| pulses(root, "other") >= third + 5).await;
        assert_eq!((pulses(root, "root"), pulses(root, "child")), (first, second));
        session.set_paused(false, true).unwrap();
        wait_until(|| pulses(root, "root") > first && pulses(root, "child") > second).await;
        session.set_paused(true, true).unwrap();
        a.kill();
        tokio::time::timeout(Duration::from_secs(8), a.exited()).await.unwrap();
        session.set_paused(false, false).unwrap();
        assert!(session.set_paused(true, true).is_err(), "no stale authority after reaping");
        let still_running = pulses(root, "other");
        wait_until(|| pulses(root, "other") > still_running).await;
        std::fs::write(root.join("done"), b"").unwrap();
        tokio::time::timeout(Duration::from_secs(8), b.exited()).await.unwrap();
        assert!(other.0.lock().launches.is_empty());
    }
}
