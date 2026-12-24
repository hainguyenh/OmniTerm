//! Signed-in browsers. Kept in memory, by the digest of their cookie.

use std::collections::HashMap;
use std::time::{Duration, Instant, SystemTime};

use parking_lot::Mutex;
use tokio_util::sync::CancellationToken;

pub(crate) const IDLE_LIMIT: Duration = Duration::from_secs(24 * 60 * 60);
pub(crate) const ABSOLUTE_LIMIT: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// More sign-ins than this end the one used longest ago.
pub(crate) const MAX_SESSIONS: usize = 32;
const TOKEN_BYTES: usize = 32;

/// A point in time on both clocks: the monotonic one may stand still while the
/// computer sleeps, and the wall clock may be set back.
#[derive(Clone, Copy)]
pub(crate) struct Stamp(Instant, SystemTime);

impl Stamp {
    pub(crate) fn now() -> Self {
        Self(Instant::now(), SystemTime::now())
    }

    pub(crate) fn age(&self) -> Duration {
        self.0.elapsed().max(self.1.elapsed().unwrap_or_default())
    }
}

struct Session {
    created: Stamp,
    used: Stamp,
    ended: CancellationToken,
}

/// A cookie value: 32 random bytes in hex.
pub(crate) fn token() -> std::io::Result<String> {
    let mut bytes = [0u8; TOKEN_BYTES];
    getrandom::fill(&mut bytes).map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// The digest that identifies a session; the cookie itself is not kept.
pub(crate) type SessionKey = blake3::Hash;

pub(crate) struct Sessions {
    open: Mutex<HashMap<SessionKey, Session>>,
    idle: Duration,
    absolute: Duration,
}

impl Sessions {
    pub(crate) fn new(idle: Duration, absolute: Duration) -> Self {
        Self {
            open: Mutex::default(),
            idle,
            absolute,
        }
    }

    /// A new session; returns the cookie value.
    pub(crate) fn create(&self) -> std::io::Result<String> {
        let token = token()?;
        let now = Stamp::now();
        let session = Session {
            created: now,
            used: now,
            ended: CancellationToken::new(),
        };
        let mut open = self.open.lock();
        open.retain(|_, s| self.keep(s));
        while open.len() >= MAX_SESSIONS {
            let Some(oldest) = open
                .iter()
                .max_by_key(|(_, s)| s.used.age())
                .map(|(k, _)| *k)
            else {
                break;
            };
            if let Some(session) = open.remove(&oldest) {
                session.ended.cancel();
            }
        }
        open.insert(Self::key(&token), session);
        Ok(token)
    }

    pub(crate) fn key(token: &str) -> SessionKey {
        blake3::hash(token.as_bytes())
    }

    /// Marks the session as used and returns what is cancelled when it ends,
    /// or `None` when there is no such live session.
    pub(crate) fn touch(&self, key: &SessionKey) -> Option<CancellationToken> {
        let mut open = self.open.lock();
        let session = open.get_mut(key)?;
        if !self.keep(session) {
            open.remove(key);
            return None;
        }
        session.used = Stamp::now();
        Some(session.ended.clone())
    }

    /// Whether the session is still live, without counting as use.
    pub(crate) fn alive(&self, key: &SessionKey) -> bool {
        let mut open = self.open.lock();
        let alive = open.get(key).is_some_and(|s| self.keep(s));
        if !alive {
            open.remove(key);
        }
        alive
    }

    pub(crate) fn end(&self, key: &SessionKey) {
        if let Some(session) = self.open.lock().remove(key) {
            session.ended.cancel();
        }
    }

    pub(crate) fn end_all(&self) {
        for (_, session) in self.open.lock().drain() {
            session.ended.cancel();
        }
    }

    /// Whether `session` is within both limits; ends it when it is not.
    fn keep(&self, session: &Session) -> bool {
        let live = session.used.age() < self.idle && session.created.age() < self.absolute;
        if !live {
            session.ended.cancel();
        }
        live
    }
}

#[cfg(test)]
#[path = "sessions_tests.rs"]
mod sessions_tests;
