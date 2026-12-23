//! Passwords: hashing, and checking a sign-in attempt.

use std::sync::Arc;

use argon2::password_hash::phc::PasswordHash;
use argon2::{Argon2, PasswordHasher as _, PasswordVerifier as _, ARGON2ID_IDENT};
use tokio::sync::Semaphore;

use crate::WebError;

pub const MIN_PASSWORD_CHARS: usize = 12;
pub const MAX_PASSWORD_CHARS: usize = 256;
pub const MAX_USERNAME_CHARS: usize = 64;
/// Password hashes computed at the same time; each takes about 19 MiB.
pub(crate) const HASH_SLOTS: usize = 2;

pub fn validate_username(username: &str) -> Result<(), WebError> {
    match username.chars().count() {
        1..=MAX_USERNAME_CHARS => Ok(()),
        _ => Err(WebError::InvalidUsername),
    }
}

/// The Argon2id PHC string of `password`, with a new random salt. Blocking.
pub fn hash_password(password: &str) -> Result<String, WebError> {
    let length = password.chars().count();
    if !(MIN_PASSWORD_CHARS..=MAX_PASSWORD_CHARS).contains(&length) {
        return Err(WebError::InvalidPassword);
    }
    Argon2::default()
        .hash_password(password.as_bytes())
        .map(|hash| hash.to_string())
        .map_err(|e| WebError::Hash(e.to_string()))
}

/// Checks sign-in attempts against the one configured account.
pub(crate) struct Verifier {
    username: blake3::Hash,
    password_hash: Arc<str>,
    pub(crate) slots: Arc<Semaphore>,
}

impl Verifier {
    /// `NotConfigured` unless there is a username and an Argon2id hash.
    pub(crate) fn new(username: &str, password_hash: &str) -> Result<Self, WebError> {
        if username.is_empty() {
            return Err(WebError::NotConfigured);
        }
        validate_username(username)?;
        let usable =
            PasswordHash::new(password_hash).is_ok_and(|hash| hash.algorithm == ARGON2ID_IDENT);
        if !usable {
            return Err(WebError::NotConfigured);
        }
        Ok(Self {
            username: blake3::hash(username.as_bytes()),
            password_hash: password_hash.into(),
            slots: Arc::new(Semaphore::new(HASH_SLOTS)),
        })
    }

    /// Whether both are right. The password is always hashed against the real
    /// hash, so an unknown username takes as long as a wrong password.
    pub(crate) async fn verify(&self, username: &str, password: String) -> bool {
        // `blake3::Hash` equality is constant time, whatever the lengths.
        let known = blake3::hash(username.as_bytes()) == self.username;
        let Ok(slot) = self.slots.clone().acquire_owned().await else {
            return false;
        };
        let expected = self.password_hash.clone();
        let matches = tokio::task::spawn_blocking(move || {
            // Held until the hash is done, even if the request is dropped.
            let _slot = slot;
            PasswordHash::new(&expected).is_ok_and(|hash| {
                Argon2::default()
                    .verify_password(password.as_bytes(), &hash)
                    .is_ok()
            })
        })
        .await
        .unwrap_or(false);
        known & matches
    }
}

#[cfg(test)]
#[path = "auth_tests.rs"]
mod auth_tests;
