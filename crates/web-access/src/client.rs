//! The handle of one connected browser, and its bounded send queue.

use std::fmt;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};

use serde_json::Value;
use tokio::sync::{mpsc, Notify};
use tokio_tungstenite::tungstenite::Message;
use tokio_util::sync::CancellationToken;

use crate::protocol::{self, close, MAX_MESSAGE_BYTES};

/// Bytes that may wait for one browser.
pub(crate) const QUEUE_LIMIT: usize = 8 << 20;
/// What an empty frame costs, so many tiny ones are bounded too.
const FRAME_COST: usize = 64;

/// Pushed frames and command results are counted apart: a large result on its
/// way must not make the next event look like an overflow.
#[derive(Clone, Copy)]
enum Kind {
    Pushed,
    Result,
}

pub(crate) struct Frame {
    pub(crate) message: Message,
    kind: Kind,
}

impl Frame {
    fn cost(message: &Message) -> usize {
        message.len() + FRAME_COST
    }
}

struct Inner {
    label: String,
    frames: mpsc::UnboundedSender<Frame>,
    pushed: AtomicUsize,
    results: AtomicUsize,
    space: Notify,
    gone: CancellationToken,
    code: OnceLock<u16>,
}

/// One connected browser. Cloning gives another handle to the same one.
///
/// Sending returns `false` once the browser is gone. A browser that lets more
/// than 8 MiB of pushed frames pile up is disconnected; producers of streams
/// call [`Client::room`] before each chunk to wait instead.
#[derive(Clone)]
pub struct Client {
    inner: Arc<Inner>,
}

impl fmt::Debug for Client {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_tuple("Client").field(&self.inner.label).finish()
    }
}

impl Client {
    pub(crate) fn new(label: String) -> (Self, mpsc::UnboundedReceiver<Frame>) {
        let (frames, queue) = mpsc::unbounded_channel();
        let inner = Inner {
            label,
            frames,
            pushed: AtomicUsize::new(0),
            results: AtomicUsize::new(0),
            space: Notify::new(),
            gone: CancellationToken::new(),
            code: OnceLock::new(),
        };
        let client = Self {
            inner: Arc::new(inner),
        };
        (client, queue)
    }

    /// The window label, `web-main-<n>`.
    pub fn label(&self) -> &str {
        &self.inner.label
    }

    /// Sends `data` to the frontend channel `id`.
    pub fn channel(&self, id: u32, data: Value) -> bool {
        self.push(Message::text(protocol::channel(id, data)))
    }

    /// Sends raw bytes to the frontend channel `id`.
    pub fn bytes(&self, id: u32, bytes: Vec<u8>) -> bool {
        self.push(Message::binary(protocol::binary(id, &bytes)))
    }

    pub fn event(&self, name: &str, payload: Value) -> bool {
        self.push(Message::text(protocol::event(name, payload)))
    }

    /// Waits until less than half of the queue is in use. `false` when gone.
    pub async fn room(&self) -> bool {
        loop {
            let freed = self.inner.space.notified();
            tokio::pin!(freed);
            freed.as_mut().enable();
            if self.inner.gone.is_cancelled() {
                return false;
            }
            if self.waiting() < QUEUE_LIMIT / 2 {
                return true;
            }
            tokio::select! {
                () = freed => {}
                () = self.inner.gone.cancelled() => return false,
            }
        }
    }

    /// Queues a `hello`, `pong` or refusal without waiting, so reading from
    /// the browser never stops.
    pub(crate) fn answer(&self, text: String) -> bool {
        let message = Message::text(text);
        let cost = Frame::cost(&message);
        if self.inner.results.fetch_add(cost, Ordering::SeqCst) >= QUEUE_LIMIT {
            self.close(close::OVERFLOW);
        }
        self.send(message, Kind::Result)
    }

    /// Queues a command result, waiting while earlier results fill half the
    /// queue. One result may be as large as a message can be.
    pub(crate) async fn result(&self, text: String) -> bool {
        let message = Message::text(text);
        let cost = Frame::cost(&message);
        loop {
            let freed = self.inner.space.notified();
            tokio::pin!(freed);
            freed.as_mut().enable();
            if self.inner.gone.is_cancelled() {
                return false;
            }
            let mut waiting = self.inner.results.load(Ordering::SeqCst);
            while waiting < QUEUE_LIMIT / 2 {
                match self.inner.results.compare_exchange_weak(
                    waiting,
                    waiting + cost,
                    Ordering::SeqCst,
                    Ordering::SeqCst,
                ) {
                    Ok(_) => return self.send(message, Kind::Result),
                    Err(current) => waiting = current,
                }
            }
            tokio::select! {
                () = freed => {}
                () = self.inner.gone.cancelled() => return false,
            }
        }
    }

    fn push(&self, message: Message) -> bool {
        let cost = Frame::cost(&message);
        // The backlog before this frame decides, so one large frame still fits.
        if self.inner.pushed.fetch_add(cost, Ordering::SeqCst) >= QUEUE_LIMIT {
            self.close(close::OVERFLOW);
        }
        self.send(message, Kind::Pushed)
    }

    fn send(&self, message: Message, kind: Kind) -> bool {
        if message.len() > MAX_MESSAGE_BYTES {
            self.close(close::TOO_BIG);
        }
        !self.inner.gone.is_cancelled() && self.inner.frames.send(Frame { message, kind }).is_ok()
    }

    /// The writer has sent `frame`'s message.
    pub(crate) fn sent(&self, message_len: usize, frame: SentKind) {
        let counter = match frame.0 {
            Kind::Pushed => &self.inner.pushed,
            Kind::Result => &self.inner.results,
        };
        counter.fetch_sub(message_len + FRAME_COST, Ordering::SeqCst);
        self.inner.space.notify_waiters();
    }

    fn waiting(&self) -> usize {
        self.inner.pushed.load(Ordering::SeqCst) + self.inner.results.load(Ordering::SeqCst)
    }

    /// Disconnects with a close code. The first reason given wins.
    pub(crate) fn close(&self, code: u16) {
        if !self.inner.gone.is_cancelled() {
            let _ = self.inner.code.set(code);
            self.inner.gone.cancel();
        }
    }

    /// The browser closed the connection itself.
    pub(crate) fn end(&self) {
        self.inner.gone.cancel();
    }

    pub(crate) fn gone(&self) -> &CancellationToken {
        &self.inner.gone
    }

    pub(crate) fn close_code(&self) -> Option<u16> {
        self.inner.code.get().copied()
    }
}

/// Which counter a sent frame came out of.
pub(crate) struct SentKind(Kind);

impl Frame {
    pub(crate) fn kind(&self) -> SentKind {
        SentKind(self.kind)
    }
}

#[cfg(test)]
#[path = "client_tests.rs"]
mod client_tests;
