//! The WebSocket messages: JSON text frames, and binary channel frames.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::Hello;

/// Largest WebSocket message, either way.
pub const MAX_MESSAGE_BYTES: usize = 32 << 20;
pub(crate) const PONG: &str = r#"{"t":"pong"}"#;

/// Close codes. The 4000 range is the app's own.
pub(crate) mod close {
    /// The peer stopped answering.
    pub(crate) const GONE: u16 = 1001;
    pub(crate) const UNSUPPORTED: u16 = 1003;
    pub(crate) const POLICY: u16 = 1008;
    pub(crate) const TOO_BIG: u16 = 1009;
    /// The browser does not keep up with what is sent to it.
    pub(crate) const OVERFLOW: u16 = 1013;
    pub(crate) const SIGNED_OUT: u16 = 4401;
    pub(crate) const SWITCHED_OFF: u16 = 4403;
}

#[derive(Debug, PartialEq, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub(crate) enum Request {
    Invoke {
        id: u64,
        cmd: String,
        #[serde(default)]
        args: Value,
    },
    Ping,
}

pub(crate) fn parse(text: &str) -> Option<Request> {
    serde_json::from_str(text).ok()
}

pub(crate) fn hello(label: &str, host: &Hello, commands: &[String]) -> String {
    json!({
        "t": "hello",
        "label": label,
        "version": host.version,
        "os": host.os,
        "commands": commands,
    })
    .to_string()
}

pub(crate) fn result(id: u64, outcome: Result<Value, Value>) -> String {
    match outcome {
        Ok(value) => json!({ "t": "result", "id": id, "ok": value }),
        Err(value) => json!({ "t": "result", "id": id, "err": value }),
    }
    .to_string()
}

/// The error value of a command the server itself refuses.
pub(crate) fn error(kind: &str, message: &str) -> Value {
    json!({ "kind": kind, "message": message })
}

pub(crate) fn channel(id: u32, data: Value) -> String {
    json!({ "t": "channel", "id": id, "data": data }).to_string()
}

pub(crate) fn event(name: &str, payload: Value) -> String {
    json!({ "t": "event", "name": name, "payload": payload }).to_string()
}

/// A binary frame: the channel id as `u32` little endian, then the bytes.
pub(crate) fn binary(id: u32, bytes: &[u8]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(4 + bytes.len());
    frame.extend_from_slice(&id.to_le_bytes());
    frame.extend_from_slice(bytes);
    frame
}

#[cfg(test)]
#[path = "protocol_tests.rs"]
mod protocol_tests;
