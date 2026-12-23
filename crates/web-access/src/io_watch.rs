//! Notes when bytes last moved on a socket, to find peers that are gone.

use std::io;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::time::Instant;

pub(crate) struct Meter {
    epoch: Instant,
    /// Milliseconds since `epoch`.
    read: AtomicU64,
    written: AtomicU64,
    /// A large frame is being sent: pings wait behind it, so its progress
    /// counts as a sign of life.
    large: AtomicBool,
}

impl Meter {
    pub(crate) fn new() -> Self {
        Self {
            epoch: Instant::now(),
            read: AtomicU64::new(0),
            written: AtomicU64::new(0),
            large: AtomicBool::new(false),
        }
    }

    fn now(&self) -> u64 {
        u64::try_from(self.epoch.elapsed().as_millis()).unwrap_or(u64::MAX)
    }

    pub(crate) fn sending_large(&self, large: bool) {
        // Its end is progress too: the peer could not answer a ping before.
        self.read.store(self.now(), Ordering::Relaxed);
        self.large.store(large, Ordering::Relaxed);
    }

    /// How long nothing has been heard from the peer.
    pub(crate) fn quiet_for(&self) -> Duration {
        let mut last = self.read.load(Ordering::Relaxed);
        if self.large.load(Ordering::Relaxed) {
            last = last.max(self.written.load(Ordering::Relaxed));
        }
        Duration::from_millis(self.now().saturating_sub(last))
    }
}

pub(crate) struct Watched<T> {
    inner: T,
    meter: Arc<Meter>,
}

impl<T> Watched<T> {
    pub(crate) fn new(inner: T, meter: Arc<Meter>) -> Self {
        Self { inner, meter }
    }
}

impl<T: AsyncRead + Unpin> AsyncRead for Watched<T> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let before = buf.filled().len();
        let polled = Pin::new(&mut self.inner).poll_read(cx, buf);
        if buf.filled().len() > before {
            self.meter.read.store(self.meter.now(), Ordering::Relaxed);
        }
        polled
    }
}

impl<T: AsyncWrite + Unpin> AsyncWrite for Watched<T> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        let polled = Pin::new(&mut self.inner).poll_write(cx, buf);
        if matches!(polled, Poll::Ready(Ok(n)) if n > 0) {
            self.meter
                .written
                .store(self.meter.now(), Ordering::Relaxed);
        }
        polled
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
#[path = "io_watch_tests.rs"]
mod io_watch_tests;
