//! Refuses password guessing: per client and username, per client, and for all strangers together.
//!
//! Locks are temporary on purpose: a permanent one would let anyone who knows the username keep the
//! owner out. All of it is in memory and starts again with the server.

use std::collections::{HashMap, VecDeque};
use std::hash::Hash;
use std::net::IpAddr;
use std::time::{Duration, Instant};

use parking_lot::Mutex;

use crate::devices::DeviceKey;
use crate::SignInLock;

/// Wrong attempts for one username from one client before the pair is locked.
pub(crate) const PAIR_FAILURES: usize = 5;
/// Wrong attempts from one client, whatever the usernames, before all of them are locked.
pub(crate) const CLIENT_FAILURES: usize = 20;
/// Wrong attempts older than this no longer count; a lock this long over no longer doubles.
const WINDOW: Duration = Duration::from_secs(15 * 60);
const FIRST_LOCK: Duration = Duration::from_secs(60);
const LONGEST_LOCK: Duration = Duration::from_secs(60 * 60);
/// The wait while attempts still being checked fill the limit.
const BUSY_WAIT: Duration = Duration::from_secs(1);
/// All clients that never signed in, together: bounds the hashing a flood can cause.
pub(crate) const STRANGERS_PER_MINUTE: usize = 30;
const MINUTE: Duration = Duration::from_secs(60);
pub(crate) const MAX_KEYS: usize = 4096;

/// Who is guessing. A browser that signed in before counts on its own: behind a local tunnel every
/// browser arrives as `127.0.0.1`, and a stranger must not lock the owner out. `X-Forwarded-For` is
/// not trusted: the caller sets it.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(crate) enum Guest {
    Address(IpAddr),
    Device(DeviceKey),
}

#[derive(Default)]
struct Tracker {
    failures: Vec<Instant>,
    /// Attempts whose password is still being checked. They count as wrong, so parallel ones
    /// cannot slip past the limit.
    pending: usize,
    level: u32,
    until: Option<Instant>,
    seen: u64,
}

impl Tracker {
    fn locked(&self, now: Instant) -> bool {
        self.until.is_some_and(|until| until > now)
    }

    fn refresh(&mut self, now: Instant) {
        self.failures
            .retain(|at| now.saturating_duration_since(*at) < WINDOW);
        let quiet = self.pending == 0 && self.failures.is_empty();
        if quiet && self.until.is_none_or(|until| now >= until + WINDOW) {
            self.level = 0;
        }
    }

    fn wait(&self, limit: usize, now: Instant) -> Duration {
        match self.until {
            Some(until) if until > now => until - now,
            _ if self.failures.len() + self.pending >= limit => BUSY_WAIT,
            _ => Duration::ZERO,
        }
    }

    fn fail(&mut self, limit: usize, now: Instant) -> Option<Duration> {
        self.failures.push(now);
        if self.failures.len() < limit {
            return None;
        }
        let lock = (FIRST_LOCK * 2u32.saturating_pow(self.level.min(8))).min(LONGEST_LOCK);
        self.level += 1;
        self.until = Some(now + lock);
        self.failures.clear();
        Some(lock)
    }
}

type Pair = (Guest, String);

#[derive(Default)]
pub(crate) struct Lockout {
    pairs: HashMap<Pair, Tracker>,
    guests: HashMap<Guest, Tracker>,
    strangers: VecDeque<Instant>,
    turn: u64,
}

impl Lockout {
    fn begin(&mut self, pair: &Pair, now: Instant) -> Result<(), Duration> {
        self.turn += 1;
        let by_pair = track(&mut self.pairs, pair.clone(), self.turn, now);
        let by_guest = track(&mut self.guests, pair.0, self.turn, now);
        let wait = by_pair
            .wait(PAIR_FAILURES, now)
            .max(by_guest.wait(CLIENT_FAILURES, now));
        if !wait.is_zero() {
            return Err(wait);
        }
        if matches!(pair.0, Guest::Address(_)) {
            while self
                .strangers
                .front()
                .is_some_and(|at| now.saturating_duration_since(*at) >= MINUTE)
            {
                self.strangers.pop_front();
            }
            if self.strangers.len() >= STRANGERS_PER_MINUTE {
                if let Some(oldest) = self.strangers.front() {
                    return Err(MINUTE - now.saturating_duration_since(*oldest));
                }
            }
            self.strangers.push_back(now);
        }
        by_pair.pending += 1;
        by_guest.pending += 1;
        Ok(())
    }

    /// The attempt was wrong; returns the longest lock it caused.
    fn fail(&mut self, pair: &Pair, now: Instant) -> Option<Duration> {
        let by_pair = self.pairs.get_mut(pair).and_then(|tracker| {
            tracker.pending = tracker.pending.saturating_sub(1);
            tracker.fail(PAIR_FAILURES, now)
        });
        let by_guest = self.guests.get_mut(&pair.0).and_then(|tracker| {
            tracker.pending = tracker.pending.saturating_sub(1);
            tracker.fail(CLIENT_FAILURES, now)
        });
        by_pair.max(by_guest)
    }

    /// Forgets the pair, so mistyping cannot add up to a lock. The client's count over all
    /// usernames keeps its history.
    fn succeed(&mut self, pair: &Pair) {
        self.pairs.remove(pair);
        if let Some(tracker) = self.guests.get_mut(&pair.0) {
            tracker.pending = tracker.pending.saturating_sub(1);
        }
    }
}

fn track<K: Eq + Hash + Clone>(
    map: &mut HashMap<K, Tracker>,
    key: K,
    turn: u64,
    now: Instant,
) -> &mut Tracker {
    if map.len() >= MAX_KEYS && !map.contains_key(&key) {
        // The one used longest ago; a locked or busy one only when nothing else is left.
        let victim = map
            .iter()
            .min_by_key(|(_, t)| (t.locked(now) || t.pending > 0, t.seen))
            .map(|(key, _)| key.clone());
        if let Some(victim) = victim {
            map.remove(&victim);
        }
    }
    let tracker = map.entry(key).or_default();
    tracker.seen = turn;
    tracker.refresh(now);
    tracker
}

/// One admitted attempt. Dropped without an outcome (the browser went away while its password was
/// checked) it counts as wrong.
pub(crate) struct Attempt<'a> {
    lockout: &'a Mutex<Lockout>,
    pair: Option<Pair>,
}

impl<'a> Attempt<'a> {
    /// Admits an attempt, or says how long to wait.
    pub(crate) fn begin(
        lockout: &'a Mutex<Lockout>,
        guest: Guest,
        username: &str,
        now: Instant,
    ) -> Result<Self, Duration> {
        let username: String = username
            .trim()
            .to_lowercase()
            .chars()
            .take(crate::MAX_USERNAME_CHARS)
            .collect();
        let pair = (guest, username);
        lockout.lock().begin(&pair, now)?;
        Ok(Self {
            lockout,
            pair: Some(pair),
        })
    }

    pub(crate) fn succeed(mut self) {
        if let Some(pair) = self.pair.take() {
            self.lockout.lock().succeed(&pair);
        }
    }

    /// The lock this wrong attempt caused, if any.
    pub(crate) fn fail(mut self, address: IpAddr, now: Instant) -> Option<SignInLock> {
        let pair = self.pair.take()?;
        let lock = self.lockout.lock().fail(&pair, now)?;
        Some(SignInLock {
            address: address.to_string(),
            seconds: lock.as_secs(),
        })
    }
}

impl Drop for Attempt<'_> {
    fn drop(&mut self) {
        if let Some(pair) = self.pair.take() {
            self.lockout.lock().fail(&pair, Instant::now());
        }
    }
}

#[cfg(test)]
#[path = "lockout_tests.rs"]
mod lockout_tests;
