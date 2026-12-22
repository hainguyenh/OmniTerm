//! Browsers that signed in before. Each is limited on its own (see `lockout`), so a stranger who
//! shares its address cannot lock it out. Being known gives no access.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use parking_lot::Mutex;

pub(crate) const DEVICE_LIFETIME: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// More than this forgets the one that signed in longest ago.
pub(crate) const MAX_DEVICES: usize = 64;

/// The digest of a device cookie; the cookie itself is not kept.
pub(crate) type DeviceKey = blake3::Hash;

#[derive(Default)]
pub(crate) struct Devices {
    known: Mutex<VecDeque<(DeviceKey, Instant)>>,
}

impl Devices {
    /// Remembers a new browser; returns the cookie value.
    pub(crate) fn issue(&self, now: Instant) -> std::io::Result<String> {
        let token = crate::sessions::token()?;
        let mut known = self.known.lock();
        while known.len() >= MAX_DEVICES {
            known.pop_front();
        }
        known.push_back((blake3::hash(token.as_bytes()), now + DEVICE_LIFETIME));
        Ok(token)
    }

    pub(crate) fn recognize(&self, token: &str, now: Instant) -> Option<DeviceKey> {
        let key = blake3::hash(token.as_bytes());
        let mut known = self.known.lock();
        known.retain(|(_, until)| *until > now);
        known.iter().any(|(known, _)| *known == key).then_some(key)
    }
}

#[cfg(test)]
#[path = "devices_tests.rs"]
mod devices_tests;
