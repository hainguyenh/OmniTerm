//! Incremental reader of one Claude Code transcript (`<session id>.jsonl`, or a sub-agent's
//! `agent-<id>.jsonl`) that keeps only numbers: the last model and effort, token usage, and whether
//! the agent is still mid-turn. No prompt or reply text is retained.
//!
//! A transcript grows for hours and can reach hundreds of megabytes, so each [`SessionTail::poll`]
//! reads only the bytes appended since the previous one. The first poll streams the file once, line
//! by line, to build the session totals. A line that is not yet newline-terminated is left for the
//! next poll, so a half-written record is never parsed or skipped.

use serde_json::Value;
use std::collections::HashSet;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Seek, SeekFrom};
use std::path::Path;

#[cfg(test)]
#[path = "claude_session_tail_tests.rs"]
mod tests;

/// Prompt tokens of one request, split the way the API bills them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Usage {
    pub input: u64,
    pub cache_creation: u64,
    pub cache_read: u64,
}

impl Usage {
    /// Everything the request sent, which is what fills the context window.
    pub fn context_tokens(self) -> u64 {
        self.input + self.cache_creation + self.cache_read
    }

    /// `cache_read / (input + cache_creation + cache_read)`; `None` for an empty request.
    pub fn cache_hit_rate(self) -> Option<f64> {
        let total = self.context_tokens();
        (total > 0).then_some(self.cache_read as f64 / total as f64)
    }

    fn add(&mut self, other: Usage) {
        self.input += other.input;
        self.cache_creation += other.cache_creation;
        self.cache_read += other.cache_read;
    }

    fn from_message(usage: &Value) -> Option<Usage> {
        let field = |name: &str| usage.get(name).and_then(Value::as_u64).unwrap_or(0);
        let parsed = Usage {
            input: field("input_tokens"),
            cache_creation: field("cache_creation_input_tokens"),
            cache_read: field("cache_read_input_tokens"),
        };
        (parsed.context_tokens() > 0).then_some(parsed)
    }
}

/// What a transcript says so far. All of it comes from the last matching record, except
/// `session_usage`, which sums every distinct API response.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TailState {
    pub model_id: Option<String>,
    pub effort: Option<String>,
    pub last_usage: Option<Usage>,
    pub session_usage: Usage,
    /// `stop_reason` of the newest assistant record (`tool_use`, `end_turn`, ...).
    pub last_stop_reason: Option<String>,
    /// A user record (prompt or tool result) came after the newest assistant record.
    pub awaiting_reply: bool,
    pub records_seen: u64,
}

/// Reads one transcript forward and remembers where it stopped.
#[derive(Debug, Default)]
pub struct SessionTail {
    offset: u64,
    include_sidechain: bool,
    seen_responses: HashSet<String>,
    state: TailState,
}

impl SessionTail {
    /// `include_sidechain`: a sub-agent's own file marks every record `isSidechain`; the main
    /// transcript must ignore such records (older Claude versions inline them).
    pub fn new(include_sidechain: bool) -> Self {
        Self {
            include_sidechain,
            ..Self::default()
        }
    }

    pub fn state(&self) -> &TailState {
        &self.state
    }

    /// Consume whatever was appended since the last call. A file that shrank was replaced, so the
    /// tail starts over. Returns whether anything new was read.
    pub fn poll(&mut self, path: &Path) -> io::Result<bool> {
        let mut file = File::open(path)?;
        let len = file.metadata()?.len();
        if len < self.offset {
            *self = Self::new(self.include_sidechain);
        }
        if len == self.offset {
            return Ok(false);
        }
        file.seek(SeekFrom::Start(self.offset))?;
        let mut reader = BufReader::new(file);
        let mut line = Vec::new();
        let start = self.offset;
        loop {
            line.clear();
            let read = reader.read_until(b'\n', &mut line)?;
            if read == 0 || line.last() != Some(&b'\n') {
                break;
            }
            self.offset += read as u64;
            self.record(&line);
        }
        Ok(self.offset > start)
    }

    fn record(&mut self, line: &[u8]) {
        // Cheap reject: only prompt and reply records matter, and most lines are bookkeeping.
        if !contains(line, b"\"assistant\"") && !contains(line, b"\"user\"") {
            return;
        }
        let Ok(record) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        let sidechain = record.get("isSidechain").and_then(Value::as_bool) == Some(true);
        if sidechain && !self.include_sidechain {
            return;
        }
        match record.get("type").and_then(Value::as_str) {
            Some("assistant") => self.assistant(&record),
            Some("user") => {
                self.state.awaiting_reply = true;
                self.state.records_seen += 1;
            }
            _ => {}
        }
    }

    fn assistant(&mut self, record: &Value) {
        let message = record.get("message").unwrap_or(&Value::Null);
        let model = message.get("model").and_then(Value::as_str);
        // `<synthetic>` marks locally generated notices (interrupts, errors), not a real request.
        let Some(model) = model.filter(|model| !model.starts_with('<')) else {
            return;
        };
        let state = &mut self.state;
        state.records_seen += 1;
        state.awaiting_reply = false;
        state.model_id = Some(model.to_string());
        state.last_stop_reason = message
            .get("stop_reason")
            .and_then(Value::as_str)
            .map(str::to_string);
        // The effort the request actually ran with: it changes with `/effort` between turns.
        let effort = ["effort", "perTurnEffort"]
            .iter()
            .find_map(|key| record.get(*key).and_then(Value::as_str))
            .filter(|effort| !effort.is_empty());
        if let Some(effort) = effort {
            state.effort = Some(effort.to_string());
        }
        let Some(usage) = message.get("usage").and_then(Usage::from_message) else {
            return;
        };
        state.last_usage = Some(usage);
        // Claude writes one line per content block of a response; count each response once.
        let id = message.get("id").and_then(Value::as_str);
        let first_time = match id {
            Some(id) => self.seen_responses.insert(id.to_string()),
            None => true,
        };
        if first_time {
            state.session_usage.add(usage);
        }
    }
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}
