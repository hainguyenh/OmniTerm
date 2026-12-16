//! Process-level pause for one managed launch. Never accept a PID over IPC.
//! The supervisor serializes these methods with child.wait and drops this guard
//! before relinquishing the actual child (so its group id cannot be reused).
use std::io;
use std::process::Command;

#[cfg(windows)]
#[path = "session_windows.rs"]
mod platform;

#[cfg(unix)]
mod platform {
    use super::*;

    pub(super) struct Tree(libc::pid_t);

    impl Tree {
        pub(super) fn attach(pid: u32) -> io::Result<Self> {
            let pid = libc::pid_t::try_from(pid).map_err(io::Error::other)?;
            if pid <= 1 {
                return Err(io::Error::other("Invalid child process group"));
            }
            Ok(Self(pid))
        }

        pub(super) fn suspend(&mut self) -> io::Result<()> {
            // SAFETY: only our unreaped launch, created by own_group; never this
            // application's group or a group inferred from an arbitrary PID.
            if unsafe { libc::getpgid(self.0) } != self.0 || unsafe { libc::getpgrp() } == self.0 {
                return Err(io::Error::other("This session has no private process group"));
            }
            self.signal(libc::SIGSTOP)
        }

        pub(super) fn resume(&mut self) -> io::Result<()> {
            match self.signal(libc::SIGCONT) {
                // The group may have exited while our waiter was parked. Let it
                // reap the owned child rather than trapping Resume in a loop.
                Err(e) if e.raw_os_error() == Some(libc::ESRCH) => Ok(()),
                result => result,
            }
        }

        fn signal(&self, signal: libc::c_int) -> io::Result<()> {
            // SAFETY: pid > 1 and the supervisor cannot reap our leader until resume.
            if unsafe { libc::kill(-self.0, signal) } != 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        }
    }
}

#[cfg(not(any(unix, windows)))]
mod platform {
    use super::*;
    pub(super) struct Tree;
    impl Tree {
        pub(super) fn attach(_: u32) -> io::Result<Self> {
            Ok(Self)
        }
        pub(super) fn suspend(&mut self) -> io::Result<()> {
            Err(io::Error::other("Process suspension is unavailable on this platform"))
        }
        pub(super) fn resume(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
}

/// Only use for a command that goes directly through SessionTree::attach before
/// it runs. Windows assigns the private job before launchers can spawn children.
pub fn prepare(cmd: &mut Command) {
    super::own_group(cmd);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_SUSPENDED;
        cmd.creation_flags(super::CREATE_NO_WINDOW | CREATE_SUSPENDED);
    }
}

pub struct SessionTree {
    tree: platform::Tree,
    suspended: bool,
}

impl SessionTree {
    /// The caller holds the freshly spawned child until this guard is dropped.
    pub fn attach(pid: u32) -> io::Result<Self> {
        Ok(Self { tree: platform::Tree::attach(pid)?, suspended: false })
    }

    pub fn set_paused(&mut self, paused: bool) -> io::Result<()> {
        if self.suspended == paused {
            return Ok(());
        }
        if paused {
            // A Windows snapshot can fail after the first thread was stopped.
            // Mark the obligation before the call so rollback can release it.
            #[cfg(windows)]
            {
                self.suspended = true;
            }
            self.tree.suspend()?;
        } else {
            self.tree.resume()?;
        }
        self.suspended = paused;
        Ok(())
    }
}

impl Drop for SessionTree {
    fn drop(&mut self) {
        let _ = self.set_paused(false);
    }
}
