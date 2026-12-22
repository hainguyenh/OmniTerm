//! Reading the arguments a browser sent. Errors are plain strings, as the desktop's commands give.

use std::future::Future;

use serde_json::Value;
use web_server::Reply;

const MAX_SESSION_ID_BYTES: usize = 256;

pub(crate) fn text<'a>(args: &'a Value, name: &str, max_bytes: usize) -> Result<&'a str, String> {
    let value = args
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("argument {name}: expected text"))?;
    if value.len() > max_bytes {
        return Err(format!("argument {name}: too long"));
    }
    Ok(value)
}

pub(crate) fn number(args: &Value, name: &str) -> Result<u64, String> {
    args.get(name)
        .and_then(Value::as_u64)
        .ok_or_else(|| format!("argument {name}: expected a number"))
}

/// The id of a channel argument, `{"$channel": n}`.
pub(crate) fn channel(args: &Value, name: &str) -> Result<u32, String> {
    args.get(name)
        .and_then(|value| value.get("$channel"))
        .and_then(Value::as_u64)
        .and_then(|id| u32::try_from(id).ok())
        .ok_or_else(|| format!("argument {name}: expected a channel"))
}

pub(crate) fn session_id(args: &Value) -> Result<String, String> {
    let id = text(args, "id", MAX_SESSION_ID_BYTES)?;
    if id.is_empty() || id.chars().any(char::is_control) {
        return Err("argument id: not a session id".to_string());
    }
    Ok(id.to_string())
}

/// A command's outcome in the shape the server sends.
pub(crate) fn reply(work: impl Future<Output = Result<Value, String>> + Send + 'static) -> Reply {
    Box::pin(async move { work.await.map_err(Value::String) })
}

/// An outcome known at once.
pub(crate) fn ready(outcome: Result<Value, String>) -> Reply {
    reply(std::future::ready(outcome))
}
