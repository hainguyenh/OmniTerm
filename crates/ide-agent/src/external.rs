//! Sessions the user started outside OmniTerm (a terminal, another editor, the CLI):
//! scanned so they can be listed and imported as tasks instead of re-explained (#312).
//!
//! Only the native providers keep transcripts on disk in a readable form: Claude Code
//! (`<config>/projects/*/<id>.jsonl`, see `native::claude::history`) and Codex
//! (`<home>/.codex/sessions/**`, rollout files with a `session_meta` line).

use super::native::claude::history;
use ide_core::settings::SessionStoreKind;
use serde::Serialize;
use specta::Type;
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

mod antigravity;
mod scan;
pub(crate) use antigravity::sessions as antigravity_sessions;
use scan::{Budget, Candidate, Parsed};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ExternalSessionSource {
    Desktop,
    Cli,
}

/// A session on this machine that no task holds yet.
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalSession {
    /// The agent provider that owns the session.
    pub provider: String,
    /// The client that created the session, when known.
    pub source: Option<ExternalSessionSource>,
    /// The id resuming it names (`--resume`, `thread/resume`).
    pub session_id: String,
    pub title: String,
    /// Where it ran, when the transcript names one.
    pub cwd: Option<String>,
    /// File modification time, ms since the epoch.
    pub updated_ms: f64,
    /// The store folder that holds the transcript (a Claude configuration directory or a Codex
    /// home); importing passes it back so the task runs under the account that owns the session.
    pub config_dir: Option<String>,
}

pub(crate) fn browse(mut sessions: Vec<ExternalSession>, query: Option<&str>) -> Vec<ExternalSession> {
    const LIMIT_PER_SOURCE: usize = 50;
    let query = query.unwrap_or_default().to_lowercase();
    if !query.is_empty() {
        sessions.retain(|session| {
            let source = match session.source {
                Some(ExternalSessionSource::Desktop) => "desktop",
                Some(ExternalSessionSource::Cli) => "cli",
                None => "",
            };
            let provider = match session.provider.as_str() {
                "agy" => "agy antigravity",
                "claude" => "claude code",
                other => other,
            };
            let searchable = format!(
                "{} {} {} {provider} {source}",
                session.title,
                session.session_id,
                session.cwd.as_deref().unwrap_or_default()
            )
            .to_lowercase();
            query.split_whitespace().all(|term| searchable.contains(term))
        });
    }
    sessions.sort_by(|left, right| {
        right.updated_ms.total_cmp(&left.updated_ms).then_with(|| left.session_id.cmp(&right.session_id))
    });
    let mut counts = HashMap::new();
    let mut seen = HashSet::new();
    sessions.retain(|session| {
        let key = (session.provider.clone(), session.source);
        if !seen.insert((key.clone(), session.session_id.clone())) {
            return false;
        }
        let count = counts.entry(key).or_insert(0);
        if *count >= LIMIT_PER_SOURCE {
            return false;
        }
        *count += 1;
        true
    });
    sessions
}

/// Modification time of `path` in ms, else 0.
fn mtime(path: &Path) -> f64 {
    path.metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

/// Short display text: collapsed whitespace, truncated to `MAX_TITLE` chars.
fn short(text: &str) -> String {
    const MAX_TITLE: usize = 80;
    let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= MAX_TITLE {
        flat
    } else {
        format!("{}…", flat.chars().take(MAX_TITLE - 1).collect::<String>())
    }
}

const MAX_METADATA_BYTES: u64 = 128 * 1024;
/// The most lines of a transcript read for its metadata.
const PREFIX_LINES: usize = 80;

fn transcript_prefix(path: &Path) -> impl Iterator<Item = serde_json::Value> {
    std::fs::File::open(path).ok().into_iter().flat_map(|file| {
        BufReader::new(file.take(MAX_METADATA_BYTES))
            .lines()
            .map_while(Result::ok)
            .take(PREFIX_LINES)
            .filter_map(|line| serde_json::from_str(&line).ok())
    })
}

fn recent_claude_title(path: &Path) -> Option<String> {
    const TAIL_BYTES: u64 = 16 * 1024;
    let mut file = std::fs::File::open(path).ok()?;
    let length = file.metadata().ok()?.len();
    if length <= MAX_METADATA_BYTES {
        return None;
    }
    file.seek(SeekFrom::Start(length - TAIL_BYTES)).ok()?;
    let entries: Vec<_> = BufReader::new(file.take(TAIL_BYTES))
        .split(b'\n')
        .skip(1)
        .map_while(Result::ok)
        .filter_map(|line| serde_json::from_slice(&line).ok())
        .collect();
    history::title(&entries)
}

fn claude_source(entries: &[serde_json::Value]) -> Option<ExternalSessionSource> {
    use ExternalSessionSource::{Cli, Desktop};
    entries.iter().find_map(|entry| match entry.get("entrypoint")?.as_str()? {
        "claude-desktop" => Some(Desktop),
        "cli" | "sdk-cli" => Some(Cli),
        _ => None,
    })
}

/// The text of a Claude Code transcript entry's message, when it carries prose.
fn message_text(e: &serde_json::Value) -> Option<String> {
    match e.pointer("/message/content") {
        Some(serde_json::Value::String(s)) => Some(s.clone()),
        Some(serde_json::Value::Array(blocks)) => {
            let text: Vec<&str> = blocks
                .iter()
                .filter(|b| b.get("type").and_then(serde_json::Value::as_str) == Some("text"))
                .filter_map(|b| b.get("text").and_then(serde_json::Value::as_str))
                .collect();
            (!text.is_empty()).then(|| text.join("\n"))
        }
        _ => None,
    }
}

/// Claude Code transcripts of one configuration directory, newest first within the first page.
#[cfg(test)]
pub fn claude_sessions(config_dir: &Path) -> Vec<ExternalSession> {
    claude_sessions_in(&[config_dir.to_path_buf()], None)
}

/// The Claude configuration directories to read: every existing one once, in the order given
/// (the account's own directory first), however many names reach the same folder.
pub(crate) fn claude_config_dirs(candidates: impl IntoIterator<Item = PathBuf>) -> Vec<PathBuf> {
    store_dirs(candidates, SessionStoreKind::Claude)
}

/// The Codex homes to read, the same way.
pub(crate) fn codex_homes(candidates: impl IntoIterator<Item = PathBuf>) -> Vec<PathBuf> {
    store_dirs(candidates, SessionStoreKind::Codex)
}

fn store_subfolder(kind: SessionStoreKind) -> &'static str {
    match kind {
        SessionStoreKind::Claude => "projects",
        SessionStoreKind::Codex => "sessions",
    }
}

fn store_dirs(candidates: impl IntoIterator<Item = PathBuf>, kind: SessionStoreKind) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    candidates
        .into_iter()
        .filter(|dir| dir.is_absolute() && dir.join(store_subfolder(kind)).is_dir())
        .filter(|dir| seen.insert(dunce::canonicalize(dir).unwrap_or_else(|_| dir.clone())))
        .collect()
}

/// Checks a folder the user added: an absolute path to an existing directory holding the
/// store's own subfolder. Existence only: nothing in it is opened, so credentials beside the
/// sessions are never read.
pub fn validate_session_folder(kind: SessionStoreKind, path: &str) -> Result<PathBuf, String> {
    let dir = PathBuf::from(path.trim());
    if !dir.is_absolute() {
        return Err("Use the full path of the folder.".to_owned());
    }
    if !dir.is_dir() {
        return Err("That folder does not exist.".to_owned());
    }
    let (app, sub) = match kind {
        SessionStoreKind::Claude => ("Claude Code", "projects"),
        SessionStoreKind::Codex => ("Codex", "sessions"),
    };
    if !dir.join(sub).is_dir() {
        return Err(format!("This is not a {app} folder: it has no \"{sub}\" folder."));
    }
    Ok(dir)
}

/// A folder the user added, with what is wrong with it now (a folder can vanish).
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SessionFolderStatus {
    pub kind: SessionStoreKind,
    pub path: String,
    pub error: Option<String>,
}

/// Claude Code transcripts: `<config>/projects/*/<id>.jsonl` of every directory, within a
/// budget shared by all of them so the newest sessions win wherever they live.
pub(crate) fn claude_sessions_in(dirs: &[PathBuf], query: Option<&str>) -> Vec<ExternalSession> {
    let query = query.unwrap_or_default().trim();
    let candidates: Vec<Candidate> =
        dirs.iter().enumerate().flat_map(|(store, dir)| scan::claude_candidates(dir, store)).collect();
    scan::parse_within(candidates, query, Budget::for_query(&query.to_lowercase()), |c| {
        claude_file(&c.path, &dirs[c.store])
    })
}

/// Prompts that Claude Code writes for a slash command, not text the user typed.
fn is_command_text(text: &str) -> bool {
    let text = text.trim_start();
    text.starts_with("<command-name>") || text.starts_with("<command-message>") || text.starts_with("<local-command")
}

/// A whole transcript (no longer than the prefix read) in which nobody typed a prompt: only slash
/// commands, such as the `/usage` probes quota tools run every minute or so.
fn is_command_only(path: &Path, entries: &[serde_json::Value]) -> bool {
    let whole = std::fs::metadata(path).is_ok_and(|m| m.len() <= MAX_METADATA_BYTES) && entries.len() < PREFIX_LINES;
    whole
        && !entries
            .iter()
            .filter(|e| history::is_turn_start(e))
            .filter_map(message_text)
            .any(|text| !is_command_text(&text))
}

/// One transcript of the Claude Code session `target_id`, looked up by file name (an import).
pub(crate) fn claude_sessions_matching(config_dir: &Path, target_id: &str) -> Vec<ExternalSession> {
    scan::claude_candidates(config_dir, 0)
        .into_iter()
        .filter(|c| c.path.file_stem().and_then(|s| s.to_str()) == Some(target_id))
        .filter_map(|c| claude_session(&c.path, config_dir, transcript_prefix(&c.path).collect()))
        .collect()
}

fn claude_file(path: &Path, config_dir: &Path) -> Parsed {
    let entries: Vec<_> = transcript_prefix(path).collect();
    if is_command_only(path, &entries) {
        return Parsed::Noise;
    }
    claude_session(path, config_dir, entries).into()
}

fn claude_session(path: &Path, config_dir: &Path, entries: Vec<serde_json::Value>) -> Option<ExternalSession> {
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_owned();
    if id.is_empty() || entries.is_empty() {
        return None;
    }
    let title = recent_claude_title(path)
        .or_else(|| history::title(&entries))
        .or_else(|| entries.iter().filter(|e| history::is_turn_start(e)).filter_map(message_text).next())
        .map(|t| short(&t))
        .unwrap_or_else(|| format!("Claude Code session {}", id.chars().take(8).collect::<String>()));
    let cwd = entries.iter().filter_map(|e| e.get("cwd").and_then(serde_json::Value::as_str)).next().map(str::to_owned);
    Some(ExternalSession {
        provider: "claude".to_owned(),
        source: claude_source(&entries),
        session_id: id,
        title,
        cwd,
        updated_ms: mtime(path),
        config_dir: Some(config_dir.to_string_lossy().into_owned()),
    })
}

type CodexMeta = (String, Option<String>, Option<ExternalSessionSource>);

/// The identity, working directory, and source recorded by Codex.
fn codex_meta(line: &serde_json::Value) -> Option<CodexMeta> {
    let payload = line.get("payload");
    let inner = if line.get("type").and_then(serde_json::Value::as_str) == Some("session_meta") {
        payload.filter(|meta| meta.get("id").is_some()).unwrap_or(line)
    } else {
        payload.filter(|p| p.get("type").and_then(serde_json::Value::as_str) == Some("session_meta"))?.get("payload")?
    };
    // A spawned subagent thread is part of its parent session, not a session to resume.
    if inner.get("source").is_some_and(|source| source.get("subagent").is_some()) {
        return None;
    }
    let id = inner.get("id").and_then(serde_json::Value::as_str)?.to_owned();
    let cwd = inner.get("cwd").and_then(serde_json::Value::as_str).map(str::to_owned);
    let origin = inner.get("originator").and_then(serde_json::Value::as_str).unwrap_or_default();
    let desktop = origin.eq_ignore_ascii_case("Codex Desktop") || origin.eq_ignore_ascii_case("codex_desktop");
    // A string source is the client (`cli`, `exec`, `vscode`); an object is a spawned subagent
    // thread, which still belongs to the client named by the originator.
    let cli_origin = matches!(origin, "codex_cli_rs" | "codex_exec" | "codex-tui");
    let source = match inner.get("source").and_then(serde_json::Value::as_str) {
        Some("cli" | "exec") => Some(ExternalSessionSource::Cli),
        _ if desktop => Some(ExternalSessionSource::Desktop),
        _ if cli_origin => Some(ExternalSessionSource::Cli),
        _ => None,
    };
    Some((id, cwd, source))
}

fn is_session_meta(line: &serde_json::Value) -> bool {
    let kind = |v: &serde_json::Value| v.get("type").and_then(serde_json::Value::as_str) == Some("session_meta");
    kind(line) || line.get("payload").is_some_and(kind)
}

/// A prose line of a Codex rollout file (a user message), across shapes.
fn codex_user_text(line: &serde_json::Value) -> Option<String> {
    let payload = line.get("payload")?;
    let ty = payload.get("type").and_then(serde_json::Value::as_str)?;
    if !(ty == "user_message" || ty == "userMessage" || ty == "event_msg") {
        return None;
    }
    let inner = payload.get("payload").unwrap_or(&serde_json::Value::Null);
    for v in [payload, inner] {
        if let Some(s) = v.get("message").and_then(serde_json::Value::as_str) {
            return Some(s.to_owned());
        }
        if let Some(s) = v.get("text").and_then(serde_json::Value::as_str) {
            return Some(s.to_owned());
        }
    }
    None
}

/// One rollout file's session, or `None` when it names no `session_meta`.
fn codex_file(path: &Path, codex_home: &Path) -> Option<ExternalSession> {
    let mut id = None;
    let mut title: Option<String> = None;
    for v in transcript_prefix(path) {
        if id.is_none() {
            id = codex_meta(&v);
            // The first `session_meta` decides: a rollout without a usable one is not listed.
            if id.is_none() && is_session_meta(&v) {
                return None;
            }
        }
        if title.is_none()
            && let Some(t) = codex_user_text(&v)
        {
            title = Some(short(&t));
        }
        if id.is_some() && title.is_some() {
            break;
        }
    }
    let (session_id, cwd, source) = id?;
    Some(ExternalSession {
        provider: "codex".to_owned(),
        source,
        title: title.unwrap_or_else(|| format!("Codex session {}", session_id.chars().take(8).collect::<String>())),
        session_id,
        cwd,
        updated_ms: mtime(path),
        config_dir: Some(codex_home.to_string_lossy().into_owned()),
    })
}

/// Codex sessions: `<home>/sessions/**` of every Codex home, newest rollouts first within
/// the one budget they share.
pub(crate) fn codex_sessions_in(homes: &[PathBuf], query: Option<&str>) -> Vec<ExternalSession> {
    let query = query.unwrap_or_default().trim();
    let mut candidates = Vec::new();
    for (store, home) in homes.iter().enumerate() {
        scan::rollout_candidates(&home.join("sessions"), 4, store, &mut candidates);
    }
    scan::parse_within(candidates, query, Budget::for_query(&query.to_lowercase()), |c| {
        codex_file(&c.path, &homes[c.store])
    })
}

#[cfg(test)]
pub fn codex_sessions(codex_home: &Path) -> Vec<ExternalSession> {
    codex_sessions_in(&[codex_home.to_path_buf()], None)
}

/// The Codex session `target_id`, looked up by rollout file name (an import).
pub(crate) fn codex_sessions_matching(codex_home: &Path, target_id: &str) -> Vec<ExternalSession> {
    let mut files = Vec::new();
    scan::rollout_candidates(&codex_home.join("sessions"), 4, 0, &mut files);
    files
        .iter()
        .filter(|c| c.path.file_stem().and_then(|stem| stem.to_str()).is_some_and(|name| name.ends_with(target_id)))
        .filter_map(|c| codex_file(&c.path, codex_home))
        .filter(|session| session.session_id == target_id)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Write;

    fn write(path: &Path, lines: &[serde_json::Value]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut f = std::fs::File::create(path).unwrap();
        for line in lines {
            writeln!(f, "{line}").unwrap();
        }
    }

    fn claude_user(uuid: &str, text: &str) -> serde_json::Value {
        json!({"type": "user", "uuid": uuid, "parentUuid": null,
            "message": {"role": "user", "content": text}, "cwd": "/work/app"})
    }

    #[test]
    fn lists_claude_transcripts_with_titles() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("projects/-work-app/abc123.jsonl"),
            &[
                json!({"type": "user", "uuid": "u1", "entrypoint": "claude-desktop",
                    "message": {"role": "user", "content": "fix the login bug"}, "cwd": "/work/app"}),
                json!({"type": "assistant", "uuid": "a1", "parentUuid": "u1",
                    "message": {"role": "assistant", "content": []}}),
                json!({"type": "ai-title", "aiTitle": "Login fix"}),
            ],
        );
        write(&tmp.path().join("projects/-work-app/empty.jsonl"), &[]);
        let sessions = claude_sessions(tmp.path());
        assert_eq!(sessions.len(), 1);
        let s = &sessions[0];
        assert_eq!((s.provider.as_str(), s.session_id.as_str()), ("claude", "abc123"));
        assert_eq!(s.source, Some(ExternalSessionSource::Desktop));
        assert_eq!(s.title, "Login fix");
        assert_eq!(s.cwd.as_deref(), Some("/work/app"));
        assert!(s.updated_ms > 0.0);
    }

    #[test]
    fn claude_title_falls_back_to_the_first_prompt() {
        let tmp = tempfile::tempdir().unwrap();
        write(&tmp.path().join("projects/-x/def456.jsonl"), &[claude_user("u1", "hello there")]);
        let sessions = claude_sessions(tmp.path());
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].title, "hello there");
    }

    #[test]
    fn lists_codex_rollouts_with_meta() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("sessions/2026/01/02/rollout-01.jsonl"),
            &[
                json!({"timestamp": "t", "payload": {"type": "session_meta",
                    "payload": {"id": "thread-1", "cwd": "/work/app", "source": "vscode", "originator": "Codex Desktop"}}}),
                json!({"timestamp": "t", "payload": {"type": "user_message",
                    "payload": {"message": "add tests"}}}),
            ],
        );
        write(&tmp.path().join("sessions/notes.jsonl"), &[json!({"nope": true})]);
        let sessions = codex_sessions(tmp.path());
        assert_eq!(sessions.len(), 1);
        let s = &sessions[0];
        assert_eq!((s.provider.as_str(), s.session_id.as_str()), ("codex", "thread-1"));
        assert_eq!(s.source, Some(ExternalSessionSource::Desktop));
        assert_eq!(s.title, "add tests");
        assert_eq!(s.cwd.as_deref(), Some("/work/app"));
    }

    #[test]
    fn codex_keeps_cli_and_leaves_editor_sources_unlabeled() {
        let row = |source, originator| {
            json!({"type": "session_meta",
            "payload": {"id": "id", "source": source, "originator": originator}})
        };
        assert_eq!(codex_meta(&row("cli", "codex_cli_rs")).unwrap().2, Some(ExternalSessionSource::Cli));
        assert_eq!(codex_meta(&row("vscode", "VS Code")).unwrap().2, None);
    }

    #[test]
    fn codex_labels_every_originator_seen_on_disk() {
        let row = |source: serde_json::Value, originator| {
            json!({"type": "session_meta",
            "payload": {"id": "id", "source": source, "originator": originator}})
        };
        let label = |source, originator| codex_meta(&row(source, originator)).unwrap().2;
        assert_eq!(label(json!("vscode"), "Codex Desktop"), Some(ExternalSessionSource::Desktop));
        assert_eq!(label(json!("exec"), "codex_exec"), Some(ExternalSessionSource::Cli));
        assert_eq!(label(json!("cli"), "codex_cli_rs"), Some(ExternalSessionSource::Cli));
        // The CLI originator alone is enough when the source is not a plain string.
        assert_eq!(label(json!(null), "codex_exec"), Some(ExternalSessionSource::Cli));
        // A spawned subagent thread is part of its parent session and is not listed.
        assert!(codex_meta(&row(json!({"subagent": {"parent": "x"}}), "Codex Desktop")).is_none());
    }

    #[test]
    fn codex_skips_subagent_rollouts_and_labels_cli() {
        let tmp = tempfile::tempdir().unwrap();
        let meta = |id: &str, source: serde_json::Value, originator| {
            json!({"type": "session_meta", "payload": {"id": id, "cwd": "/work/app", "source": source,
                "originator": originator}})
        };
        write(
            &tmp.path().join("sessions/2026/01/02/a.jsonl"),
            &[meta("sub", json!({"subagent": {}}), "Codex Desktop")],
        );
        write(&tmp.path().join("sessions/2026/01/02/b.jsonl"), &[meta("cli-1", json!("exec"), "codex_exec")]);
        let sessions = codex_sessions(tmp.path());
        assert_eq!(sessions.len(), 1);
        assert_eq!((sessions[0].session_id.as_str(), sessions[0].source), ("cli-1", Some(ExternalSessionSource::Cli)));
        assert_eq!(sessions[0].config_dir.as_deref(), Some(tmp.path().to_string_lossy().as_ref()));
    }

    fn claude_file_at(dir: &Path, project: &str, id: &str, cwd: &str, age_secs: u64) {
        let path = dir.join("projects").join(project).join(format!("{id}.jsonl"));
        write(
            &path,
            &[json!({"type": "user", "uuid": id, "entrypoint": "cli", "cwd": cwd,
                "message": {"role": "user", "content": format!("prompt {id}")}})],
        );
        let when = std::time::SystemTime::now() - std::time::Duration::from_secs(age_secs);
        std::fs::File::options().write(true).open(path).unwrap().set_modified(when).unwrap();
    }

    #[test]
    fn scans_the_union_of_config_dirs_once_each_and_names_the_owner() {
        let tmp = tempfile::tempdir().unwrap();
        let (own, default, empty) = (tmp.path().join("own"), tmp.path().join(".claude"), tmp.path().join("empty"));
        claude_file_at(&own, "-a", "s-own", "/work/a", 10);
        claude_file_at(&default, "-b", "s-default", "/work/b", 20);
        std::fs::create_dir_all(&empty).unwrap();
        // The same folder under two names, a folder without history, and a relative path.
        let dirs = claude_config_dirs([
            own.clone(),
            default.clone(),
            own.join("..").join("own"),
            empty,
            PathBuf::from("relative"),
        ]);
        assert_eq!(dirs, vec![own.clone(), default.clone()]);
        let rows = claude_sessions_in(&dirs, None);
        let owner = |id: &str| rows.iter().find(|r| r.session_id == id).unwrap().config_dir.clone();
        assert_eq!(rows.len(), 2);
        assert_eq!(owner("s-own"), Some(own.to_string_lossy().into_owned()));
        assert_eq!(owner("s-default"), Some(default.to_string_lossy().into_owned()));
        let found = claude_sessions_matching(&default, "s-default");
        assert_eq!(found.len(), 1);
        assert!(claude_sessions_matching(&default, "s-own").is_empty());
    }

    fn candidate(name: &str, hint: &str, mtime: f64) -> Candidate {
        Candidate { path: PathBuf::from(name), store: 0, hint: hint.into(), mtime }
    }

    fn session_for(candidate: &Candidate) -> Option<ExternalSession> {
        Some(ExternalSession {
            provider: "claude".into(),
            source: None,
            session_id: candidate.path.to_string_lossy().into_owned(),
            title: String::new(),
            cwd: None,
            updated_ms: candidate.mtime,
            config_dir: None,
        })
    }

    #[test]
    fn slash_command_only_transcripts_are_hidden_and_do_not_crowd_out_older_sessions() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join(".claude");
        claude_file_at(&dir, "-work-app", "real", "/work/app", 3600);
        let probe = json!({"type": "user", "uuid": "p", "entrypoint": "sdk-cli", "cwd": "C:\\windows\\system32",
            "message": {"role": "user", "content": "<command-name>/usage</command-name>\n<command-args></command-args>"}});
        let output = json!({"type": "user", "uuid": "o", "message": {"role": "user",
            "content": "<local-command-stdout>Current session: 3% used</local-command-stdout>"}});
        // Newer than the real session, and more of them than the parse budget allows.
        for n in 0..600 {
            write(
                &dir.join("projects/C--windows-system32").join(format!("probe-{n}.jsonl")),
                &[probe.clone(), output.clone()],
            );
        }
        let rows = claude_sessions_in(std::slice::from_ref(&dir), None);
        assert_eq!(rows.iter().map(|r| r.session_id.as_str()).collect::<Vec<_>>(), ["real"]);
        // Importing one by its id still finds it: only the list hides it.
        assert_eq!(claude_sessions_matching(&dir, "probe-0").len(), 1);
    }

    #[test]
    fn a_slash_command_followed_by_a_prompt_is_a_session() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join(".claude");
        write(
            &dir.join("projects/-work/s.jsonl"),
            &[
                json!({"type": "user", "uuid": "a", "cwd": "/work", "message": {"role": "user", "content": "<command-name>/model</command-name>"}}),
                json!({"type": "user", "uuid": "b", "message": {"role": "user", "content": [{"type": "text", "text": "fix the build"}]}}),
            ],
        );
        assert_eq!(claude_sessions_in(std::slice::from_ref(&dir), None).len(), 1);
    }

    #[test]
    fn noise_does_not_spend_the_parse_budget_and_a_noisy_folder_stops_being_read() {
        let in_folder = |folder: &str, n: u32| candidate(&format!("{folder}/f{n}"), "x", f64::from(n));
        let rows = scan::parse_within(
            (0..10).map(|n| in_folder("p", n)).collect(),
            "",
            Budget { want: usize::MAX, parse: 2 },
            |c| {
                if c.mtime >= 5.0 { Parsed::Noise } else { session_for(c).into() }
            },
        );
        assert_eq!(
            rows.iter().map(|r| r.session_id.rsplit('/').next().unwrap_or_default()).collect::<Vec<_>>(),
            ["f4", "f3"]
        );
        // 5000 probes in one folder, newer than a real session in another: 20 are read.
        let mut files: Vec<_> = (1..=5000).map(|n| in_folder("probes", n)).collect();
        files.push(in_folder("work", 0));
        let mut reads = 0;
        let rows = scan::parse_within(files, "", Budget { want: usize::MAX, parse: 2 }, |c| {
            reads += 1;
            if c.path.starts_with("probes") { Parsed::Noise } else { session_for(c).into() }
        });
        assert_eq!(
            rows.iter().map(|r| r.session_id.rsplit('/').next().unwrap_or_default()).collect::<Vec<_>>(),
            ["f0"]
        );
        assert_eq!(reads, 21);
        // A folder that held a real session keeps being read past its automated runs.
        let mut files: Vec<_> = (1..=30).map(|n| in_folder("mixed", n)).collect();
        files.push(in_folder("mixed", 100));
        let rows = scan::parse_within(files, "", Budget { want: usize::MAX, parse: 5 }, |c| {
            if c.mtime == 100.0 || c.mtime == 1.0 { session_for(c).into() } else { Parsed::Noise }
        });
        assert_eq!(rows.len(), 2);
    }

    #[test]
    fn parses_only_the_newest_files_within_the_budget() {
        let files: Vec<_> = (0..10).map(|n| candidate(&format!("f{n}"), "x", f64::from(n))).collect();
        let mut parsed = Vec::new();
        let rows = scan::parse_within(files, "", Budget { want: usize::MAX, parse: 3 }, |c| {
            parsed.push(c.path.to_string_lossy().into_owned());
            session_for(c)
        });
        assert_eq!(parsed, ["f9", "f8", "f7"]);
        assert_eq!(rows.len(), 3);
        // Files that list nothing do not count toward the wanted sessions.
        let files: Vec<_> = (0..10).map(|n| candidate(&format!("f{n}"), "x", f64::from(n))).collect();
        let rows = scan::parse_within(files, "", Budget { want: 2, parse: 10 }, |c| {
            (c.mtime as u32).is_multiple_of(2).then(|| session_for(c)).flatten()
        });
        assert_eq!(rows.iter().map(|r| r.session_id.as_str()).collect::<Vec<_>>(), ["f8", "f6"]);
    }

    #[test]
    fn a_search_reads_files_whose_id_or_folder_matches_before_newer_ones() {
        let mut files: Vec<_> = (1..10).map(|n| candidate(&format!("f{n}"), "other", f64::from(n))).collect();
        files.push(candidate("old", "0000 -work-needle", 0.0));
        let rows = scan::parse_within(files, "Needle", Budget { want: usize::MAX, parse: 2 }, session_for);
        assert_eq!(rows.iter().map(|r| r.session_id.as_str()).collect::<Vec<_>>(), ["old", "f9"]);
        assert_eq!(Budget::for_query(""), Budget { want: 150, parse: 500 });
        assert!(Budget::for_query("needle").parse > Budget::for_query("").parse);
    }

    #[test]
    fn a_large_store_is_cut_to_the_newest_files() {
        let tmp = tempfile::tempdir().unwrap();
        for n in 0..520_u64 {
            claude_file_at(tmp.path(), "-big", &format!("s{n:04}"), "/work/big", (520 - n) * 10);
        }
        let rows = claude_sessions_in(&[tmp.path().to_path_buf()], None);
        assert_eq!(rows.len(), 150);
        assert!(rows.windows(2).all(|w| w[0].updated_ms >= w[1].updated_ms));
    }

    #[test]
    fn browse_filters_old_sessions_before_capping_each_provider_and_source() {
        let row = |id: usize, source| ExternalSession {
            provider: "claude".into(),
            source: Some(source),
            session_id: format!("id-{id}"),
            title: if id == 0 { "Old desktop project".into() } else { format!("Recent {id}") },
            cwd: None,
            updated_ms: id as f64,
            config_dir: None,
        };
        let mut rows: Vec<_> = (1..=75).map(|id| row(id, ExternalSessionSource::Cli)).collect();
        rows.push(row(0, ExternalSessionSource::Desktop));
        let initial = browse(rows, None);
        assert_eq!(initial.len(), 51);
        assert_eq!(initial.last().unwrap().source, Some(ExternalSessionSource::Desktop));
        let old: Vec<_> = (0..=75).map(|id| row(id, ExternalSessionSource::Desktop)).collect();
        assert_eq!(browse(old, Some("claude code old")).first().unwrap().session_id, "id-0");
    }

    #[test]
    fn an_added_folder_must_be_an_absolute_existing_store() {
        let tmp = tempfile::tempdir().unwrap();
        let path = |p: &Path| p.to_string_lossy().into_owned();
        let claude = tmp.path().join("claude-work");
        let codex = tmp.path().join("codex-work");
        std::fs::create_dir_all(claude.join("projects")).unwrap();
        std::fs::create_dir_all(codex.join("sessions")).unwrap();
        // Credentials beside the sessions are neither needed nor read.
        std::fs::write(codex.join("auth.json"), "{}").unwrap();
        assert_eq!(validate_session_folder(SessionStoreKind::Claude, &path(&claude)).unwrap(), claude);
        assert!(validate_session_folder(SessionStoreKind::Codex, &path(&codex)).is_ok());
        assert!(validate_session_folder(SessionStoreKind::Codex, &path(&claude)).unwrap_err().contains("sessions"));
        assert!(validate_session_folder(SessionStoreKind::Claude, &path(&codex)).unwrap_err().contains("projects"));
        assert!(validate_session_folder(SessionStoreKind::Claude, "relative/dir").unwrap_err().contains("full path"));
        assert!(validate_session_folder(SessionStoreKind::Claude, &path(&tmp.path().join("nope"))).is_err());
        assert!(validate_session_folder(SessionStoreKind::Claude, &path(&codex.join("auth.json"))).is_err());
    }

    #[test]
    fn missing_directories_list_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(claude_sessions(&tmp.path().join("nope")).is_empty());
        assert!(codex_sessions(&tmp.path().join("nope")).is_empty());
    }
}
