//! Bounded scanning of transcript stores: a store can hold tens of thousands of files, so the
//! files are only listed (no reads), ordered newest first, and parsed until a budget is spent.

use super::ExternalSession;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// One transcript file found by listing, before any of it was read.
pub(crate) struct Candidate {
    pub path: PathBuf,
    /// Index of the store (Claude config directory) that holds it.
    pub store: usize,
    /// Lowercase text that can be matched without reading the file (id, project folder).
    pub hint: String,
    pub mtime: f64,
}

/// How much of a store is read: parse at most `parse` files, stop at `want` sessions.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Budget {
    pub want: usize,
    pub parse: usize,
}

impl Budget {
    /// The first page: enough newest files for 50 rows of each client.
    const BROWSE: Self = Self { want: 150, parse: 500 };
    /// A search reaches further back, but still never reads a whole 30k-file store.
    const SEARCH: Self = Self { want: usize::MAX, parse: 2500 };

    pub fn for_query(query: &str) -> Self {
        if query.is_empty() { Self::BROWSE } else { Self::SEARCH }
    }
}

/// Modification time of a listed file in ms since the epoch, else 0.
pub(crate) fn modified_ms(meta: &std::fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

/// Orders candidates newest first. With a query, files whose cheap text already matches every
/// term come first, so a search finds an old session by its id or folder without reading it.
fn ordered(mut candidates: Vec<Candidate>, query: &str) -> Vec<Candidate> {
    let terms: Vec<&str> = query.split_whitespace().collect();
    let hit = |c: &Candidate| !terms.is_empty() && terms.iter().all(|t| c.hint.contains(t));
    candidates.sort_by(|a, b| {
        hit(b).cmp(&hit(a)).then_with(|| b.mtime.total_cmp(&a.mtime)).then_with(|| a.path.cmp(&b.path))
    });
    candidates
}

/// What parsing one candidate found.
pub(crate) enum Parsed {
    Session(ExternalSession),
    /// Unreadable, or not a session to resume.
    Nothing,
    /// A transcript left by an automated run (only slash commands such as a `/usage` probe).
    /// Tools can write one every minute, so it does not spend the budget meant for sessions.
    Noise,
}

impl From<Option<ExternalSession>> for Parsed {
    fn from(session: Option<ExternalSession>) -> Self {
        session.map_or(Self::Nothing, Self::Session)
    }
}

/// However many automated transcripts there are, a scan reads at most this many beyond its budget.
const NOISE_READS: usize = 1500;
/// A folder whose newest transcripts were all automated runs is where a tool keeps writing them
/// (a probe runs in one fixed directory), so its older files are not read either.
const NOISY_FOLDER: usize = 20;

/// Parses candidates in order until the budget is spent.
pub(crate) fn parse_within<R: Into<Parsed>>(
    candidates: Vec<Candidate>,
    query: &str,
    budget: Budget,
    mut parse: impl FnMut(&Candidate) -> R,
) -> Vec<ExternalSession> {
    let mut out = Vec::new();
    let mut spent = 0;
    let mut noise = 0;
    // Per folder: automated transcripts seen, or `None` once it held a real one.
    let mut folders: HashMap<&Path, Option<usize>> = HashMap::new();
    let candidates = ordered(candidates, &query.to_lowercase());
    for candidate in &candidates {
        if spent >= budget.parse || noise >= NOISE_READS {
            break;
        }
        let folder = candidate.path.parent().unwrap_or(Path::new(""));
        if folders.get(folder).copied().flatten().is_some_and(|seen| seen >= NOISY_FOLDER) {
            continue;
        }
        match parse(candidate).into() {
            Parsed::Noise => {
                noise += 1;
                if let Some(seen) = folders.entry(folder).or_insert(Some(0)) {
                    *seen += 1;
                }
            }
            Parsed::Nothing => spent += 1,
            Parsed::Session(session) => {
                spent += 1;
                folders.insert(folder, None);
                out.push(session);
                if out.len() >= budget.want {
                    break;
                }
            }
        }
    }
    out
}

/// Lists `*.jsonl` files directly below each directory of `projects`, by metadata only.
pub(crate) fn claude_candidates(config_dir: &Path, store: usize) -> Vec<Candidate> {
    let mut out = Vec::new();
    for project in std::fs::read_dir(config_dir.join("projects")).into_iter().flatten().flatten() {
        let folder = project.file_name().to_string_lossy().to_lowercase();
        for entry in std::fs::read_dir(project.path()).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.extension().is_none_or(|e| e != "jsonl") {
                continue;
            }
            let Some(meta) = entry.metadata().ok().filter(std::fs::Metadata::is_file) else { continue };
            let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_lowercase();
            out.push(Candidate { hint: format!("{id} {folder}"), mtime: modified_ms(&meta), path, store });
        }
    }
    out
}

/// Lists `*.jsonl` below `dir`, up to `depth` levels (`sessions/YYYY/MM/DD/<rollout>`).
pub(crate) fn rollout_candidates(dir: &Path, depth: usize, store: usize, out: &mut Vec<Candidate>) {
    if depth == 0 {
        return;
    }
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            rollout_candidates(&path, depth - 1, store, out);
        } else if path.extension().is_some_and(|e| e == "jsonl") {
            let hint = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_lowercase();
            out.push(Candidate { hint, mtime: modified_ms(&meta), path, store });
        }
    }
}
