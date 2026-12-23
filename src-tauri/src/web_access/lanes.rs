//! Keeps the calls on one session in the order the browser sent them.
//!
//! The server calls `invoke` in message order but runs the returned futures at the same time.
//! `join` takes a place in the session's line synchronously; the future then waits for the calls
//! in front of it, so keystrokes reach the terminal as typed.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use tokio::sync::oneshot;

#[derive(Default)]
pub(crate) struct Lanes {
    /// Session id → the last call that joined, and the signal that it has finished.
    tails: Mutex<HashMap<String, (u64, oneshot::Receiver<()>)>>,
    next: AtomicU64,
}

/// One call's place in a line. Dropping it lets the next one run.
pub(crate) struct Turn {
    lanes: Arc<Lanes>,
    id: String,
    number: u64,
    before: Option<oneshot::Receiver<()>>,
    _done: oneshot::Sender<()>,
}

impl Lanes {
    pub(crate) fn join(self: &Arc<Self>, id: &str) -> Turn {
        let (done, finished) = oneshot::channel();
        let number = self.next.fetch_add(1, Ordering::Relaxed);
        let before = self
            .tails
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(id.to_string(), (number, finished))
            .map(|(_, finished)| finished);
        Turn {
            lanes: Arc::clone(self),
            id: id.to_string(),
            number,
            before,
            _done: done,
        }
    }
}

impl Turn {
    pub(crate) async fn wait(&mut self) {
        if let Some(before) = self.before.take() {
            // An error means the call in front is gone, which frees the line too.
            let _ = before.await;
        }
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        let mut tails = self
            .lanes
            .tails
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if tails
            .get(&self.id)
            .is_some_and(|(number, _)| *number == self.number)
        {
            tails.remove(&self.id);
        }
    }
}

#[cfg(test)]
#[path = "lanes_tests.rs"]
mod tests;
