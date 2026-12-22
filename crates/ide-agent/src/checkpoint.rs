//! What the files of a task's repository looked like when a message was sent, so rewinding
//! to that message can put them back.
//!
//! A checkpoint is the `HEAD` commit plus the files that differed from it, with copies of those.
//! The files are compared against now by git, so changes made by shell commands count as well.

use crate::model::{AgentRewindFile, AgentRewindFiles};
use crate::worktree::{self, Stamp};
use ide_core::{IdeError, IdeResult, IpcPath};
use ide_vcs::{ChangeKind, Repo};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Larger files that differ from the commit keep no copy: they can't be put back.
const FILE_MAX: u64 = 8 * 1024 * 1024;
/// New copies made for one checkpoint; files beyond it keep none.
const TOTAL_MAX: u64 = 256 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Saved {
    stamp: Stamp,
    /// Name of the copy; `None` when the file was too large to keep.
    copy: Option<String>,
    #[serde(default)]
    executable: bool,
}

#[derive(Serialize, Deserialize)]
struct Checkpoint {
    commit: String,
    taken_ms: u64,
    /// The files that differed from `commit`, by path in the repository; `None` for one missing then.
    files: BTreeMap<String, Option<Saved>>,
}

/// A file that differs from the checkpoint.
struct Difference {
    rel: String,
    kind: ChangeKind,
    /// The checkpoint holds no copy of it.
    lost: bool,
}

fn record_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.json"))
}

fn load(dir: &Path, id: &str) -> IdeResult<Checkpoint> {
    let bytes = std::fs::read(record_path(dir, id))?;
    serde_json::from_slice(&bytes).map_err(|e| IdeError::internal(format!("reading checkpoint {id}: {e}")))
}

fn write_new(dir: &Path, path: &Path, bytes: &[u8]) -> IdeResult<()> {
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    std::io::Write::write_all(&mut file, bytes)?;
    file.persist(path).map_err(|e| IdeError::from(e.error))?;
    Ok(())
}

/// A file or a symbolic link, not a folder (a nested repository shows as one).
fn is_there(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| !m.is_dir())
}

#[cfg(unix)]
fn is_executable(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o100 != 0
}
#[cfg(not(unix))]
fn is_executable(_: &std::fs::Metadata) -> bool {
    false
}

#[cfg(unix)]
fn make_executable(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mut permissions = std::fs::metadata(path)?.permissions();
    permissions.set_mode(permissions.mode() | 0o111);
    std::fs::set_permissions(path, permissions)
}
#[cfg(not(unix))]
fn make_executable(_: &Path) -> std::io::Result<()> {
    Ok(())
}

/// The paths where the working tree differs from `rev`, and whether `rev` has the path.
fn differing(repo: &Repo, rev: &str) -> IdeResult<BTreeMap<String, bool>> {
    let mut out = BTreeMap::new();
    for file in repo.diff_with_worktree(rev)? {
        if let Some(old) = file.old_path {
            out.insert(old, true);
            out.insert(file.path, false);
        } else {
            out.insert(file.path, file.kind != ChangeKind::Added);
        }
    }
    for file in repo.status()? {
        if file.unstaged == Some(ChangeKind::Untracked) {
            out.entry(file.rel_path).or_insert(false);
        }
    }
    Ok(out)
}

/// Records the files at `cwd` in `dir` and returns the checkpoint's id. `previous` is the
/// checkpoint before it: files untouched since then share its copies. `None` outside a
/// repository or before its first commit.
pub(crate) fn take(cwd: &Path, dir: &Path, previous: Option<&str>) -> IdeResult<Option<String>> {
    let Some(repo) = worktree::discover(cwd)? else { return Ok(None) };
    let Some(commit) = repo.head()?.1 else { return Ok(None) };
    let taken_ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    let previous = previous.and_then(|id| load(dir, id).ok()).map(|c| c.files).unwrap_or_default();
    std::fs::create_dir_all(dir)?;
    let mut budget = TOTAL_MAX;
    let mut files = BTreeMap::new();
    for rel in differing(&repo, &commit)?.into_keys() {
        let path = repo.root().join(&rel);
        let meta = match std::fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_dir() => continue,
            Ok(meta) => meta,
            Err(_) => {
                files.insert(rel, None);
                continue;
            }
        };
        let stamp = worktree::stamp(&path);
        if let Some(Some(same)) = previous.get(&rel)
            && same.copy.is_some()
            && stamp.is_some()
            && same.stamp == stamp
        {
            files.insert(rel, Some(same.clone()));
            continue;
        }
        let mut saved = Saved { stamp, copy: None, executable: is_executable(&meta) };
        // A link's own target isn't kept: copying would follow it out of the project.
        if meta.is_file() && meta.len() <= FILE_MAX.min(budget) {
            let bytes = std::fs::read(&path)?;
            let name = blake3::hash(&bytes).to_hex().to_string();
            let copy = dir.join(&name);
            if !copy.exists() {
                budget = budget.saturating_sub(bytes.len() as u64);
                write_new(dir, &copy, &bytes)?;
            }
            saved.copy = Some(name);
        }
        files.insert(rel, Some(saved));
    }
    let id = uuid::Uuid::new_v4().simple().to_string();
    let bytes =
        serde_json::to_vec(&Checkpoint { commit, taken_ms, files }).map_err(|e| IdeError::internal(e.to_string()))?;
    write_new(dir, &record_path(dir, &id), &bytes)?;
    Ok(Some(id))
}

/// Whether the file was already there when the checkpoint was taken.
fn older_than(path: &Path, taken_ms: u64) -> bool {
    std::fs::symlink_metadata(path)
        .and_then(|m| m.created().or_else(|_| m.modified()))
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .is_some_and(|t| (t.as_millis() as u64) < taken_ms)
}

fn unchanged(path: &Path, saved: &Saved) -> bool {
    if saved.stamp.is_some() && saved.stamp == worktree::stamp(path) {
        return true;
    }
    let Some(copy) = &saved.copy else { return false };
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.len() <= FILE_MAX)
        && std::fs::read(path).is_ok_and(|bytes| blake3::hash(&bytes).to_hex().as_str() == copy)
}

/// Whether the file is as `commit` has it, line endings aside. Git reports one that only left
/// the index (`git rm --cached`, the old name of a `git mv`) as deleted, even when it is there.
fn same_as_commit(repo: &Repo, commit: &str, path: &Path) -> bool {
    if !std::fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.len() <= FILE_MAX) {
        return false;
    }
    let (Ok(now), Ok(Some(then))) = (std::fs::read(path), repo.file_bytes_at(path, Some(commit))) else { return false };
    let unix = |bytes: &[u8]| String::from_utf8_lossy(bytes).replace("\r\n", "\n");
    now == then
        || (std::str::from_utf8(&now).is_ok() && std::str::from_utf8(&then).is_ok() && unix(&now) == unix(&then))
}

fn differences(repo: &Repo, checkpoint: &Checkpoint) -> IdeResult<Vec<Difference>> {
    let mut candidates = differing(repo, &checkpoint.commit)?;
    // With the ignore rules changed, files that were ignored (so unknown to the checkpoint)
    // can look new. Putting files back deletes new ones: only list those created since.
    let ignores_changed = candidates.keys().any(|rel| rel == ".gitignore" || rel.ends_with("/.gitignore"));
    for rel in checkpoint.files.keys() {
        candidates.entry(rel.clone()).or_insert(false);
    }
    let mut out = Vec::new();
    for (rel, in_commit) in candidates {
        let path = repo.root().join(&rel);
        // A submodule or a nested repository is not ours to change.
        if path.join(".git").exists() {
            continue;
        }
        let there = is_there(&path);
        let mut lost = false;
        let kind = match checkpoint.files.get(&rel) {
            Some(Some(saved)) => {
                if there && unchanged(&path, saved) {
                    continue;
                }
                lost = saved.copy.is_none();
                if there { ChangeKind::Modified } else { ChangeKind::Deleted }
            }
            None if in_commit => {
                if !there {
                    ChangeKind::Deleted
                } else if same_as_commit(repo, &checkpoint.commit, &path) {
                    continue;
                } else {
                    ChangeKind::Modified
                }
            }
            Some(None) | None => {
                let known = checkpoint.files.contains_key(&rel);
                if !there || (!known && ignores_changed && older_than(&path, checkpoint.taken_ms)) {
                    continue;
                }
                ChangeKind::Added
            }
        };
        out.push(Difference { rel, kind, lost });
    }
    Ok(out)
}

/// What differs from checkpoint `id` now.
pub(crate) fn preview(cwd: &Path, dir: &Path, id: &str) -> IdeResult<AgentRewindFiles> {
    let checkpoint = load(dir, id)?;
    let repo = worktree::discover(cwd)?.ok_or_else(|| IdeError::invalid("not in a git repository"))?;
    let differences = differences(&repo, &checkpoint)?;
    // Files that match a later commit: a commit, a pull or a branch switch changed them.
    let uncommitted = match repo.head()?.1 {
        Some(head) if head != checkpoint.commit => Some(differing(&repo, &head)?),
        _ => None,
    };
    let skipped = differences.iter().filter(|d| d.lost).count() as u32;
    let files = differences
        .into_iter()
        .filter(|d| !d.lost)
        .map(|d| AgentRewindFile {
            path: IpcPath(repo.root().join(&d.rel)),
            committed: uncommitted.as_ref().is_some_and(|u| !u.contains_key(&d.rel)),
            rel_path: d.rel,
            kind: d.kind,
        })
        .collect();
    Ok(AgentRewindFiles { files, skipped })
}

/// Whether the folder `path` is in resolves inside `root`: a folder replaced by a link must
/// not lead writes out of the project.
fn stays_inside(root: &Path, path: &Path) -> bool {
    let Ok(root) = dunce::canonicalize(root) else { return false };
    path.ancestors().skip(1).find_map(|dir| dunce::canonicalize(dir).ok()).is_some_and(|dir| dir.starts_with(&root))
}

fn remove(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

fn put_back(path: &Path, copy: &Path, executable: bool) -> std::io::Result<()> {
    let bytes = std::fs::read(copy)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    // Writing to a link would change the file it points to.
    if std::fs::symlink_metadata(path).is_ok_and(|m| m.is_symlink()) {
        remove(path)?;
    }
    std::fs::write(path, bytes)?;
    if executable { make_executable(path) } else { Ok(()) }
}

/// Puts the files among `rel_paths` that differ from checkpoint `id` back as they were; returns
/// the ones it wrote or deleted. Tries every file before it reports a failure.
pub(crate) fn restore(cwd: &Path, dir: &Path, id: &str, rel_paths: &[String]) -> IdeResult<Vec<(String, PathBuf)>> {
    let checkpoint = load(dir, id)?;
    let repo = worktree::discover(cwd)?.ok_or_else(|| IdeError::invalid("not in a git repository"))?;
    let root = repo.root().to_path_buf();
    let wanted: BTreeSet<&str> = rel_paths.iter().map(String::as_str).collect();
    let mut chosen = differences(&repo, &checkpoint)?;
    chosen.retain(|d| !d.lost && wanted.contains(d.rel.as_str()));

    let mut failed: Vec<String> = Vec::new();
    let mut from_commit = Vec::new();
    // Deleting first frees names a file and a folder both used.
    chosen.sort_by_key(|d| d.kind != ChangeKind::Added);
    for Difference { rel, kind, .. } in &chosen {
        let path = root.join(rel);
        if !stays_inside(&root, &path) {
            failed.push(format!("{rel} (its folder is a link out of the project)"));
            continue;
        }
        let done = match (kind, checkpoint.files.get(rel)) {
            (ChangeKind::Added, _) => remove(&path).inspect(|()| prune_empty(&path, &root, cwd)),
            (_, Some(Some(Saved { copy: Some(copy), executable, .. }))) => {
                put_back(&path, &dir.join(copy), *executable)
            }
            _ => {
                from_commit.push(rel.clone());
                continue;
            }
        };
        if let Err(e) = done {
            failed.push(format!("{rel} ({e})"));
        }
    }
    // Through git, for its line endings, filters, links and modes.
    if repo.restore_worktree_from(&checkpoint.commit, &from_commit).is_err() {
        // One locked file stops the rest of its batch: go one by one to name it.
        for rel in &from_commit {
            if let Err(e) = repo.restore_worktree_from(&checkpoint.commit, std::slice::from_ref(rel)) {
                failed.push(format!("{rel} ({e})"));
            }
        }
    }
    if !failed.is_empty() {
        return Err(IdeError::internal(format!("these files could not be put back: {}", failed.join(", "))));
    }
    Ok(chosen.into_iter().map(|d| (d.rel.clone(), root.join(&d.rel))).collect())
}

/// Removes the folders above `path` that are empty now, up to the repository or the task's folder.
fn prune_empty(path: &Path, root: &Path, cwd: &Path) {
    let cwd = dunce::canonicalize(cwd).unwrap_or_else(|_| cwd.to_path_buf());
    for dir in path.ancestors().skip(1) {
        let keep = dir == root || dunce::canonicalize(dir).is_ok_and(|d| cwd.starts_with(d));
        // Fails on a folder that still holds something.
        if keep || std::fs::remove_dir(dir).is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Project {
        _tmp: tempfile::TempDir,
        repo: PathBuf,
        store: PathBuf,
    }

    impl Project {
        /// `a.txt` and `gone.txt` committed.
        fn new() -> Self {
            let tmp = tempfile::tempdir().unwrap();
            let base = dunce::canonicalize(tmp.path()).unwrap();
            let project = Self { repo: base.join("repo"), store: base.join("store"), _tmp: tmp };
            std::fs::create_dir(&project.repo).unwrap();
            project.git(&["init", "-q", "-b", "main"]);
            project.write("a.txt", "one\n");
            project.write("gone.txt", "gone\n");
            project.commit("init");
            project
        }
        fn git(&self, args: &[&str]) {
            let ok = std::process::Command::new("git")
                .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"])
                .args(args)
                .current_dir(&self.repo)
                .status()
                .unwrap()
                .success();
            assert!(ok, "git {args:?}");
        }
        fn commit(&self, message: &str) {
            self.git(&["add", "-A"]);
            self.git(&["commit", "-q", "-m", message]);
        }
        fn write(&self, rel: &str, text: &str) {
            let path = self.repo.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        fn read(&self, rel: &str) -> Option<String> {
            std::fs::read_to_string(self.repo.join(rel)).ok()
        }
        fn take(&self, previous: Option<&str>) -> String {
            take(&self.repo, &self.store, previous).unwrap().expect("a checkpoint")
        }
        fn listed(&self, id: &str) -> Vec<(String, ChangeKind, bool)> {
            let preview = preview(&self.repo, &self.store, id).unwrap();
            preview.files.into_iter().map(|f| (f.rel_path, f.kind, f.committed)).collect()
        }
        fn restore_all(&self, id: &str) {
            let all: Vec<String> = self.listed(id).into_iter().map(|(rel, ..)| rel).collect();
            restore(&self.repo, &self.store, id, &all).unwrap();
            assert_eq!(self.listed(id), []);
        }
    }

    fn row(rel: &str, kind: ChangeKind, committed: bool) -> (String, ChangeKind, bool) {
        (rel.into(), kind, committed)
    }

    #[test]
    fn puts_every_kind_of_change_back() {
        let p = Project::new();
        p.write("a.txt", "mine\n");
        p.write("draft.txt", "draft\n");
        p.write("lost.txt", "untracked\n");
        std::fs::remove_file(p.repo.join("gone.txt")).unwrap();
        let id = p.take(None);
        assert_eq!(p.listed(&id), []);

        p.write("a.txt", "agent\n");
        p.write("draft.txt", "agent\n");
        std::fs::remove_file(p.repo.join("lost.txt")).unwrap();
        p.write("gone.txt", "back\n");
        p.write("new/deep/file.txt", "agent\n");
        assert_eq!(
            p.listed(&id),
            [
                row("a.txt", ChangeKind::Modified, false),
                row("draft.txt", ChangeKind::Modified, false),
                row("gone.txt", ChangeKind::Added, false),
                row("lost.txt", ChangeKind::Deleted, false),
                row("new/deep/file.txt", ChangeKind::Added, false),
            ]
        );
        p.restore_all(&id);
        assert_eq!(p.read("a.txt").as_deref(), Some("mine\n"));
        assert_eq!(p.read("draft.txt").as_deref(), Some("draft\n"));
        assert_eq!(p.read("lost.txt").as_deref(), Some("untracked\n"));
        assert_eq!(p.read("gone.txt"), None);
        assert!(!p.repo.join("new").exists(), "folders left empty go too");
    }

    #[test]
    fn a_dirty_file_the_agent_reverted_gets_its_edits_back() {
        let p = Project::new();
        p.write("a.txt", "mine\n");
        let id = p.take(None);
        p.git(&["checkout", "-q", "--", "a.txt"]);
        assert_eq!(p.listed(&id), [row("a.txt", ChangeKind::Modified, false)]);
        p.restore_all(&id);
        assert_eq!(p.read("a.txt").as_deref(), Some("mine\n"));
    }

    #[test]
    fn restores_only_the_chosen_files() {
        let p = Project::new();
        let id = p.take(None);
        p.write("a.txt", "agent\n");
        p.write("gone.txt", "agent\n");
        restore(&p.repo, &p.store, &id, &["a.txt".into(), "../outside.txt".into()]).unwrap();
        assert_eq!(p.read("a.txt").as_deref(), Some("one\n"));
        assert_eq!(p.read("gone.txt").as_deref(), Some("agent\n"));
    }

    #[test]
    fn marks_what_a_later_commit_changed_and_keeps_the_commit() {
        let p = Project::new();
        let id = p.take(None);
        p.write("a.txt", "committed\n");
        p.commit("agent");
        p.write("gone.txt", "edited\n");
        assert_eq!(
            p.listed(&id),
            [row("a.txt", ChangeKind::Modified, true), row("gone.txt", ChangeKind::Modified, false)]
        );
        p.restore_all(&id);
        assert_eq!(p.read("a.txt").as_deref(), Some("one\n"));
        let head = Repo::discover(&p.repo).unwrap().unwrap();
        assert_eq!(
            head.file_at(&p.repo.join("a.txt"), None, encoding_rs::UTF_8).unwrap().as_deref(),
            Some("committed\n")
        );
    }

    #[test]
    fn undoes_a_rename() {
        let p = Project::new();
        let id = p.take(None);
        p.git(&["mv", "a.txt", "b.txt"]);
        std::fs::rename(p.repo.join("gone.txt"), p.repo.join("moved.txt")).unwrap();
        p.restore_all(&id);
        assert_eq!(p.read("a.txt").as_deref(), Some("one\n"));
        assert_eq!(p.read("gone.txt").as_deref(), Some("gone\n"));
        assert_eq!((p.read("b.txt"), p.read("moved.txt")), (None, None));
    }

    #[test]
    fn never_deletes_a_file_that_was_only_ignored_before() {
        let p = Project::new();
        p.write(".gitignore", "local.cfg\n");
        p.write("local.cfg", "keep\n");
        p.commit("ignore");
        std::thread::sleep(std::time::Duration::from_millis(20));
        let id = p.take(None);
        p.write(".gitignore", "");
        assert_eq!(p.listed(&id), [row(".gitignore", ChangeKind::Modified, false)]);
        p.restore_all(&id);
        assert_eq!(p.read("local.cfg").as_deref(), Some("keep\n"));
    }

    #[test]
    fn keeps_the_line_endings_git_checks_out() {
        let p = Project::new();
        p.write(".gitattributes", "*.txt text eol=crlf\n");
        p.commit("line endings");
        std::fs::remove_file(p.repo.join("a.txt")).unwrap();
        p.git(&["checkout", "-q", "--", "a.txt"]);
        assert_eq!(p.read("a.txt").as_deref(), Some("one\r\n"));
        let id = p.take(None);
        p.write("a.txt", "agent\r\n");
        p.restore_all(&id);
        assert_eq!(p.read("a.txt").as_deref(), Some("one\r\n"));
    }

    #[test]
    fn swaps_a_folder_back_for_the_file_it_replaced() {
        let p = Project::new();
        p.write("item", "file\n");
        let id = p.take(None);
        std::fs::remove_file(p.repo.join("item")).unwrap();
        p.write("item/inner.txt", "agent\n");
        p.restore_all(&id);
        assert_eq!(p.read("item").as_deref(), Some("file\n"));
    }

    #[test]
    fn counts_files_too_large_to_keep_instead_of_listing_them() {
        let p = Project::new();
        let big = p.repo.join("big.bin");
        std::fs::File::create(&big).unwrap().set_len(FILE_MAX + 1).unwrap();
        let id = p.take(None);
        std::fs::File::create(&big).unwrap().set_len(FILE_MAX + 2).unwrap();
        let shown = preview(&p.repo, &p.store, &id).unwrap();
        assert!(shown.files.is_empty());
        assert_eq!(shown.skipped, 1);
        restore(&p.repo, &p.store, &id, &["big.bin".into()]).unwrap();
        assert_eq!(std::fs::metadata(&big).unwrap().len(), FILE_MAX + 2);
    }

    #[test]
    fn shares_copies_between_checkpoints() {
        let p = Project::new();
        p.write("a.txt", "mine\n");
        let first = p.take(None);
        p.take(Some(&first));
        let copies = std::fs::read_dir(&p.store)
            .unwrap()
            .filter(|f| f.as_ref().is_ok_and(|f| f.path().extension().is_none()))
            .count();
        assert_eq!(copies, 1);
    }

    #[test]
    fn needs_a_repository_with_a_commit() {
        let tmp = tempfile::tempdir().unwrap();
        let store = tmp.path().join("store");
        let plain = tmp.path().join("plain");
        std::fs::create_dir(&plain).unwrap();
        assert_eq!(take(&plain, &store, None).unwrap(), None);
        assert!(!store.exists());
    }

    #[cfg(unix)]
    #[test]
    fn does_not_write_through_links() {
        let p = Project::new();
        let outside = p.store.parent().unwrap().join("outside");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join("f.txt"), "outside\n").unwrap();
        p.write("dir/f.txt", "mine\n");
        p.write("a.txt", "mine\n");
        let id = p.take(None);
        std::fs::remove_dir_all(p.repo.join("dir")).unwrap();
        std::os::unix::fs::symlink(&outside, p.repo.join("dir")).unwrap();
        std::fs::remove_file(p.repo.join("a.txt")).unwrap();
        std::os::unix::fs::symlink(outside.join("f.txt"), p.repo.join("a.txt")).unwrap();
        assert!(restore(&p.repo, &p.store, &id, &["dir/f.txt".into(), "a.txt".into()]).is_err());
        assert_eq!(p.read("a.txt").as_deref(), Some("mine\n"));
        assert_eq!(std::fs::read_to_string(outside.join("f.txt")).unwrap(), "outside\n");
    }
}
