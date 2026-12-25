//! Signing another device in by QR code, without the password: one pairing at a time, in memory.
//!
//! The link carries a one-time token. The first device that trades it in gets a secret of its own
//! and a code to show; it is signed in only after that code is typed into OmniTerm. Token, secret
//! and code are kept as digests, and nothing here is logged or printable.

use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use qrcodegen::{QrCode, QrCodeEcc};
use serde::Serialize;

use crate::sessions::{self, Stamp};

/// The whole exchange has this long, from the moment the link is made.
pub(crate) const PAIRING_TTL: Duration = Duration::from_secs(120);
/// Wrong codes typed before the pairing is cancelled.
pub(crate) const MAX_CODE_ATTEMPTS: u32 = 5;
const CODES: u32 = 1_000_000;

/// What the popup in OmniTerm shows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PairingStatus {
    /// The link is not used yet.
    Waiting {
        expires_in: u64,
    },
    /// A device shows its code.
    Connected {
        expires_in: u64,
        address: String,
        browser: Option<&'static str>,
        system: Option<&'static str>,
        attempts_left: u32,
    },
    /// The code was right; the device has not collected its session yet.
    Approved {
        expires_in: u64,
    },
    SignedIn,
    Expired,
    Cancelled,
    TooManyAttempts,
}

/// What the popup needs to show the link. The link holds the token, so neither it nor its picture
/// is printed.
pub struct PairingOffer {
    pub id: u64,
    pub link: String,
    /// Seconds.
    pub expires_in: u64,
    /// The QR code of `link`, one string per row, `1` for a dark module; no quiet zone.
    pub qr: Vec<String>,
}

impl std::fmt::Debug for PairingOffer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PairingOffer")
            .field("id", &self.id)
            .field("link", &"[hidden]")
            .field("expires_in", &self.expires_in)
            .field("qr", &"[hidden]")
            .finish()
    }
}

/// The device that used the link, as far as it may be shown. Only names from a fixed list: the
/// `User-Agent` is the caller's own text.
#[derive(Clone)]
pub(crate) struct Device {
    address: IpAddr,
    pub(crate) browser: Option<&'static str>,
    pub(crate) system: Option<&'static str>,
}

impl Device {
    pub(crate) fn new(address: IpAddr, agent: &str) -> Self {
        let first = |names: &[(&str, &'static str)]| {
            names
                .iter()
                .find(|(mark, _)| agent.contains(mark))
                .map(|(_, name)| *name)
        };
        Self {
            address,
            // Most browsers also call themselves Chrome and Safari: the narrow names come first.
            browser: first(&[
                ("Edg", "Edge"),
                ("OPR/", "Opera"),
                ("SamsungBrowser", "Samsung Internet"),
                ("Firefox/", "Firefox"),
                ("FxiOS", "Firefox"),
                ("CriOS", "Chrome"),
                ("Chrome/", "Chrome"),
                ("Safari/", "Safari"),
            ]),
            system: first(&[
                ("Android", "Android"),
                ("iPhone", "iPhone"),
                ("iPad", "iPad"),
                ("Windows", "Windows"),
                ("Mac OS X", "macOS"),
                ("Linux", "Linux"),
            ]),
        }
    }
}

/// What the claiming device receives, once. No `Debug`: both are secrets.
pub(crate) struct Claim {
    pub(crate) secret: String,
    pub(crate) code: String,
}

/// The answer to the pending device. `Debug` in tests only: it can hold the session cookie.
#[cfg_attr(test, derive(Debug, PartialEq, Eq))]
pub(crate) enum Poll<T> {
    Waiting,
    SignedIn(T),
    /// Its pairing is over.
    Gone,
    /// No pairing has this secret.
    Unknown,
}

enum Stage {
    Offered {
        token: blake3::Hash,
    },
    Claimed {
        secret: blake3::Hash,
        code: blake3::Hash,
        device: Device,
        wrong: u32,
    },
    Approved {
        secret: blake3::Hash,
    },
    /// Kept, so that the popup and the device can be told why.
    Ended {
        secret: Option<blake3::Hash>,
        how: PairingStatus,
    },
}

struct Pairing {
    id: u64,
    made: Stamp,
    stage: Stage,
}

impl Pairing {
    fn secret(&self) -> Option<blake3::Hash> {
        match &self.stage {
            Stage::Offered { .. } => None,
            Stage::Claimed { secret, .. } | Stage::Approved { secret } => Some(*secret),
            Stage::Ended { secret, .. } => *secret,
        }
    }

    fn end(&mut self, how: PairingStatus) {
        let secret = self.secret();
        self.stage = Stage::Ended { secret, how };
    }

    fn end_if_open(&mut self, how: PairingStatus) {
        if !matches!(self.stage, Stage::Ended { .. }) {
            self.end(how);
        }
    }

    fn status(&self, ttl: Duration) -> PairingStatus {
        // Rounded up: a countdown shows 0 only once it is over.
        let left = ttl.saturating_sub(self.made.age());
        let expires_in = left.as_secs() + u64::from(left.subsec_nanos() > 0);
        match &self.stage {
            Stage::Offered { .. } => PairingStatus::Waiting { expires_in },
            Stage::Claimed { device, wrong, .. } => PairingStatus::Connected {
                expires_in,
                address: device.address.to_string(),
                browser: device.browser,
                system: device.system,
                attempts_left: MAX_CODE_ATTEMPTS.saturating_sub(*wrong),
            },
            Stage::Approved { .. } => PairingStatus::Approved { expires_in },
            Stage::Ended { how, .. } => how.clone(),
        }
    }
}

pub(crate) struct Pairings {
    current: Mutex<Option<Pairing>>,
    ttl: Duration,
}

impl Pairings {
    pub(crate) fn new(ttl: Duration) -> Self {
        Self {
            current: Mutex::default(),
            ttl,
        }
    }

    pub(crate) fn ttl(&self) -> Duration {
        self.ttl
    }

    /// Runs `act` on the pairing there is, after ending it when its time is over.
    fn with<T>(&self, act: impl FnOnce(Option<&mut Pairing>) -> T) -> T {
        let mut current = self.current.lock();
        if let Some(pairing) = current.as_mut() {
            if pairing.made.age() >= self.ttl {
                pairing.end_if_open(PairingStatus::Expired);
            }
        }
        act(current.as_mut())
    }

    /// Replaces whatever pairing there is; returns its id and token.
    pub(crate) fn offer(&self) -> std::io::Result<(u64, String)> {
        // Process-wide, so a restarted server never reuses an id.
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let token = sessions::token()?;
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        *self.current.lock() = Some(Pairing {
            id,
            made: Stamp::now(),
            stage: Stage::Offered {
                token: blake3::hash(token.as_bytes()),
            },
        });
        Ok((id, token))
    }

    /// Trades the token in. Only the first device gets anything.
    pub(crate) fn claim(&self, token: &str, device: Device) -> std::io::Result<Option<Claim>> {
        let claim = Claim {
            secret: sessions::token()?,
            code: code()?,
        };
        // `blake3::Hash` equality is constant time.
        let given = blake3::hash(token.as_bytes());
        Ok(self.with(|pairing| {
            let pairing = pairing?;
            if !matches!(pairing.stage, Stage::Offered { token } if token == given) {
                return None;
            }
            pairing.stage = Stage::Claimed {
                secret: blake3::hash(claim.secret.as_bytes()),
                code: blake3::hash(claim.code.as_bytes()),
                device,
                wrong: 0,
            };
            Some(claim)
        }))
    }

    /// The code typed into OmniTerm for the pairing `id`.
    pub(crate) fn confirm(&self, id: u64, typed: &str) -> PairingStatus {
        let typed = blake3::hash(typed.as_bytes());
        self.with(|pairing| {
            let Some(pairing) = pairing.filter(|p| p.id == id) else {
                return PairingStatus::Cancelled;
            };
            if let Stage::Claimed {
                secret,
                code,
                wrong,
                ..
            } = &mut pairing.stage
            {
                if *code == typed {
                    pairing.stage = Stage::Approved { secret: *secret };
                } else {
                    *wrong += 1;
                    if *wrong >= MAX_CODE_ATTEMPTS {
                        pairing.end(PairingStatus::TooManyAttempts);
                    }
                }
            }
            pairing.status(self.ttl)
        })
    }

    pub(crate) fn status(&self, id: u64) -> PairingStatus {
        self.with(|pairing| {
            pairing
                .filter(|p| p.id == id)
                .map_or(PairingStatus::Cancelled, |p| p.status(self.ttl))
        })
    }

    pub(crate) fn cancel(&self, id: u64) {
        self.with(|pairing| {
            if let Some(pairing) = pairing.filter(|p| p.id == id) {
                pairing.end_if_open(PairingStatus::Cancelled);
            }
        });
    }

    pub(crate) fn cancel_all(&self) {
        self.with(|pairing| {
            if let Some(pairing) = pairing {
                pairing.end_if_open(PairingStatus::Cancelled);
            }
        });
    }

    /// The pending device asks how it stands. `sign_in` runs once, for an approved device, while
    /// the pairing is locked: a cancel cannot slip in between.
    pub(crate) fn poll<T>(
        &self,
        secret: &str,
        sign_in: impl FnOnce() -> std::io::Result<T>,
    ) -> std::io::Result<Poll<T>> {
        let given = blake3::hash(secret.as_bytes());
        self.with(|pairing| {
            let Some(pairing) = pairing.filter(|p| p.secret() == Some(given)) else {
                return Ok(Poll::Unknown);
            };
            match pairing.stage {
                Stage::Claimed { .. } => Ok(Poll::Waiting),
                Stage::Approved { .. } => {
                    let session = sign_in()?;
                    pairing.end(PairingStatus::SignedIn);
                    Ok(Poll::SignedIn(session))
                }
                Stage::Offered { .. } | Stage::Ended { .. } => Ok(Poll::Gone),
            }
        })
    }
}

/// Six digits, all equally likely.
fn code() -> std::io::Result<String> {
    let limit = u32::MAX - u32::MAX % CODES;
    loop {
        let mut bytes = [0u8; 4];
        getrandom::fill(&mut bytes).map_err(|e| std::io::Error::other(e.to_string()))?;
        let number = u32::from_le_bytes(bytes);
        if number < limit {
            return Ok(format!("{:06}", number % CODES));
        }
    }
}

/// The QR code of `text` as rows of `1` (dark) and `0`.
pub(crate) fn qr_rows(text: &str) -> std::io::Result<Vec<String>> {
    let qr = QrCode::encode_text(text, QrCodeEcc::Medium)
        .map_err(|e| std::io::Error::other(e.to_string()))?;
    let size = qr.size();
    Ok((0..size)
        .map(|y| {
            (0..size)
                .map(|x| if qr.get_module(x, y) { '1' } else { '0' })
                .collect()
        })
        .collect())
}

#[cfg(test)]
#[path = "pairing_tests.rs"]
mod pairing_tests;
