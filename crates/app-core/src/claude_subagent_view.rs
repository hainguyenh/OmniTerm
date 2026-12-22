//! Read-only, resumable reading of one sub-agent's transcript for a live viewer.
//!
//! The viewer asks for everything after a byte offset and appends what comes back; the file is only
//! ever opened for reading. Nothing here talks to the agent's terminal or process.

use crate::claude_subagents::subagent_path;
use crate::claude_transcript::{render_session_chunk, render_subagent_chunk};
use app_protocol::claude_session::SubAgentTranscriptChunk;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Seek, SeekFrom};
use std::path::Path;

#[cfg(test)]
#[path = "claude_subagent_view_tests.rs"]
mod tests;

/// How much of the file one call consumes, so opening a very long sub-agent does not stall the
/// viewer; the response says when there is `more`.
pub const MAX_CHUNK_BYTES: u64 = 2 * 1024 * 1024;

/// Render the whole lines of the sub-agent's file that follow `offset`.
pub fn read_subagent_chunk(
    transcript: &Path,
    agent_id: &str,
    offset: u64,
    speaker: Option<&str>,
) -> io::Result<SubAgentTranscriptChunk> {
    let path = subagent_path(transcript, agent_id)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "sub-agent transcript not found"))?;
    read_chunk(&path, offset, speaker, render_subagent_chunk)
}

/// The same for a session's own conversation, without its sub-agents'.
pub fn read_session_chunk(
    transcript: &Path,
    offset: u64,
    speaker: Option<&str>,
) -> io::Result<SubAgentTranscriptChunk> {
    read_chunk(transcript, offset, speaker, render_session_chunk)
}

fn read_chunk(
    path: &Path,
    offset: u64,
    speaker: Option<&str>,
    render: impl Fn(&str, Option<&str>) -> (String, Option<String>),
) -> io::Result<SubAgentTranscriptChunk> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    // A file shorter than where the viewer stopped was replaced: begin again.
    let reset = offset > len;
    let (start, speaker) = if reset { (0, None) } else { (offset, speaker) };
    file.seek(SeekFrom::Start(start))?;

    let mut reader = BufReader::new(file);
    let mut raw = Vec::new();
    let mut consumed = 0u64;
    let mut line = Vec::new();
    while consumed < MAX_CHUNK_BYTES {
        line.clear();
        let read = reader.read_until(b'\n', &mut line)?;
        // A trailing line without its newline is still being written; leave it for next time.
        if read == 0 || line.last() != Some(&b'\n') {
            break;
        }
        consumed += read as u64;
        raw.extend_from_slice(&line);
    }
    let next_offset = start + consumed;
    let (text, speaker) = render(&String::from_utf8_lossy(&raw), speaker);
    Ok(SubAgentTranscriptChunk {
        text,
        next_offset,
        speaker,
        more: consumed >= MAX_CHUNK_BYTES && next_offset < len,
        reset,
    })
}
