//! Web Access: serves OmniTerm's own UI to a signed-in browser.
//!
//! This is a security boundary: a signed-in user gets a shell on the host.
//! Everything except the sign-in page needs a session, and the app behind the
//! [`Backend`] trait only ever sees commands that are on its own allow list.
//!
//! No Tauri dependency lives here.

use std::future::Future;
use std::pin::Pin;

use serde::Serialize;
use serde_json::Value;

mod auth;
mod client;
mod config;
mod devices;
mod files;
mod http;
mod io_watch;
mod lan;
mod lockout;
mod login;
mod login_page;
mod login_theme;
mod pair_http;
mod pair_page;
mod pairing;
mod protocol;
mod server;
mod sessions;
mod socket;
mod tls;

pub use auth::{
    hash_password, validate_username, MAX_PASSWORD_CHARS, MAX_USERNAME_CHARS, MIN_PASSWORD_CHARS,
};
pub use client::Client;
pub use config::{ConfigStore, WebConfig, DEFAULT_PORT};
pub use login_theme::LoginTheme;
pub use pairing::{PairingOffer, PairingStatus};
pub use protocol::MAX_MESSAGE_BYTES;
pub use server::WebServer;

/// One file of the app's frontend bundle.
pub struct Asset {
    pub bytes: Vec<u8>,
    pub mime: String,
}

/// The answer to one command: a value, or an error value.
pub type Reply = Pin<Box<dyn Future<Output = Result<Value, Value>> + Send>>;

/// What a browser is told about the host.
#[derive(Clone, Debug, Serialize)]
pub struct Hello {
    pub version: String,
    pub os: String,
}

/// A connected browser, for the settings page.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ClientInfo {
    pub label: String,
    /// The peer's IP address.
    pub address: String,
    /// When it connected, in milliseconds since the Unix epoch.
    pub since: u64,
}

/// Sign-in refused for a while after repeated wrong passwords.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SignInLock {
    /// The peer's IP address.
    pub address: String,
    pub seconds: u64,
}

/// The application behind the server.
///
/// The server has already authenticated the caller and checked the command
/// against [`Backend::commands`] when it calls in here.
pub trait Backend: Send + Sync + 'static {
    /// The bundle file at `path` (`/index.html`, `/assets/x.js`), already
    /// checked for traversal. Return `None` for anything that is not a file of
    /// the bundle: an unknown path must not fall back to `index.html`.
    fn asset(&self, path: &str) -> Option<Asset>;
    fn info(&self) -> Hello;
    /// How the sign-in page looks, asked each time it is shown. `None` keeps its own colours.
    /// Called without a session and may read files.
    fn login_theme(&self) -> Option<LoginTheme> {
        None
    }
    /// Wrong passwords just locked a client out.
    fn sign_in_locked(&self, _lock: SignInLock) {}
    /// The allow list. Everything else is refused before it reaches `invoke`.
    fn commands(&self) -> Vec<String>;
    /// A browser connected; called before it receives its `hello`.
    fn connected(&self, client: Client);
    /// One command. Called in the order the messages arrive (the returned
    /// futures run concurrently), so it must not block.
    fn invoke(&self, client: Client, cmd: String, args: Value) -> Reply;
    /// The browser with this label is gone. Called once per `connected`.
    fn disconnected(&self, label: &str);
}

#[derive(Debug, thiserror::Error)]
pub enum WebError {
    #[error("set a username and a password first")]
    NotConfigured,
    #[error("port {0} is already in use")]
    PortInUse(u16),
    #[error("Web Access is not serving that address")]
    NotServing,
    #[error("the username must be 1 to {MAX_USERNAME_CHARS} characters")]
    InvalidUsername,
    #[error("the password must be {MIN_PASSWORD_CHARS} to {MAX_PASSWORD_CHARS} characters")]
    InvalidPassword,
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("HTTPS certificate: {0}")]
    Certificate(String),
    #[error("password hashing failed: {0}")]
    Hash(String),
}

#[cfg(test)]
mod test_support;
