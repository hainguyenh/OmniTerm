//! The settings file, `web-access.json`.

use std::fmt;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::files::write_private;
use crate::WebError;

/// The port used until the user picks another.
pub const DEFAULT_PORT: u16 = 7681;
const FILE_NAME: &str = "web-access.json";

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct WebConfig {
    pub username: String,
    /// Argon2id PHC string, from [`crate::hash_password`].
    pub password_hash: String,
    pub port: u16,
    /// Listen on every interface (HTTPS only) instead of loopback (HTTP).
    pub network: bool,
}

impl Default for WebConfig {
    fn default() -> Self {
        Self {
            username: String::new(),
            password_hash: String::new(),
            port: DEFAULT_PORT,
            network: false,
        }
    }
}

/// Leaves out the username and the hash, so a config can be logged safely.
impl fmt::Debug for WebConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let state = |value: &str| {
            if value.is_empty() {
                "<unset>"
            } else {
                "<redacted>"
            }
        };
        f.debug_struct("WebConfig")
            .field("username", &state(&self.username))
            .field("password_hash", &state(&self.password_hash))
            .field("port", &self.port)
            .field("network", &self.network)
            .finish()
    }
}

/// Reads and writes the settings file in one directory.
#[derive(Clone, Debug)]
pub struct ConfigStore {
    path: PathBuf,
}

impl ConfigStore {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self {
            path: dir.into().join(FILE_NAME),
        }
    }

    /// The stored settings. A missing or unreadable file gives the defaults,
    /// which have no credentials, so the server will not start from them.
    pub fn load(&self) -> WebConfig {
        let bytes = match std::fs::read(&self.path) {
            Ok(bytes) => bytes,
            Err(e) => {
                if e.kind() != std::io::ErrorKind::NotFound {
                    log::warn!("web access settings not read: {}", e.kind());
                }
                return WebConfig::default();
            }
        };
        serde_json::from_slice(&bytes).unwrap_or_else(|e| {
            // The error text may quote the file, so only its position is logged.
            log::warn!(
                "web access settings not parsed (line {}, column {})",
                e.line(),
                e.column()
            );
            WebConfig::default()
        })
    }

    pub fn save(&self, config: &WebConfig) -> Result<(), WebError> {
        let bytes = serde_json::to_vec_pretty(config).map_err(std::io::Error::other)?;
        write_private(&self.path, &bytes)?;
        Ok(())
    }
}

#[cfg(test)]
#[path = "config_tests.rs"]
mod config_tests;
