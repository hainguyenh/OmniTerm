//! A made-up repository over the demo's files: what changed since they were written, and committing.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{json, Value};

use super::failure;

const FIRST: &str = "1111111111111111111111111111111111111111";
const BRANCH: &str = "feature/a-rather-long-branch-name";

#[derive(Default)]
pub(super) struct Git {
    root: String,
    /// Relative path → text at the last commit.
    committed: BTreeMap<String, String>,
    /// Newest first: the commit and its files.
    commits: Vec<(Value, Value)>,
}

fn text_files(folder: &Path, prefix: &str, found: &mut BTreeMap<String, String>) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = format!("{prefix}{}", entry.file_name().to_string_lossy());
        if entry.path().is_dir() {
            text_files(&entry.path(), &format!("{name}/"), found);
        } else if let Ok(text) = std::fs::read_to_string(entry.path()) {
            found.insert(name, text);
        }
    }
}

fn read(folder: &Path) -> BTreeMap<String, String> {
    let mut found = BTreeMap::new();
    text_files(folder, "", &mut found);
    found
}

fn commit(id: &str, parents: &[&str], summary: &str) -> Value {
    json!({
        "id": id, "shortId": &id[..8], "parents": parents, "author": "Demo", "email": "",
        "committer": "Demo", "committerEmail": "", "timeMs": 1_760_000_000_000_u64,
        "summary": summary, "message": summary, "refs": [],
    })
}

/// The one changed block between two texts.
fn hunks(old: &str, new: &str) -> Value {
    let (old, new): (Vec<&str>, Vec<&str>) = (old.split('\n').collect(), new.split('\n').collect());
    let least = old.len().min(new.len());
    let start = (0..least).take_while(|&i| old[i] == new[i]).count();
    let end = (0..least - start)
        .take_while(|&i| old[old.len() - 1 - i] == new[new.len() - 1 - i])
        .count();
    let (before, after) = (old.len() - start - end, new.len() - start - end);
    let kind = match (before, after) {
        (0, 0) => return json!([]),
        (0, _) => "added",
        (_, 0) => "deleted",
        _ => "modified",
    };
    json!([{
        "kind": kind, "start": start, "lines": after, "oldStart": start, "oldLines": before,
        "oldText": old[start..start + before].join("\n"),
    }])
}

impl Git {
    pub(super) fn new(root: &str, folder: &Path) -> Self {
        let mut committed = read(folder);
        // So that there is something to look at from the start.
        committed.insert("README.md".to_owned(), "# Demo\n".to_owned());
        let files: Vec<Value> = committed
            .keys()
            .map(|path| json!({ "path": path, "kind": "added", "oldPath": null }))
            .collect();
        Self {
            root: root.to_owned(),
            commits: vec![(commit(FIRST, &[], "Start the demo project"), json!(files))],
            committed,
        }
    }

    fn head(&self) -> String {
        let newest = self.commits.first();
        newest.map_or(String::new(), |(commit, _)| {
            commit["id"].as_str().unwrap_or("").to_owned()
        })
    }

    fn relative<'a>(&self, path: &'a str) -> &'a str {
        path.strip_prefix(&self.root)
            .unwrap_or(path)
            .trim_start_matches('/')
    }

    fn status(&self, folder: &Path) -> Vec<Value> {
        let now = read(folder);
        let changed = now.iter().filter_map(|(path, text)| {
            let kind = match self.committed.get(path) {
                None => "untracked",
                Some(old) if old != text => "modified",
                Some(_) => return None,
            };
            Some(json!({
                "path": format!("{}/{path}", self.root), "relPath": path,
                "staged": null, "unstaged": kind, "renamedFrom": null,
            }))
        });
        changed.collect()
    }

    fn commit(&mut self, folder: &Path, args: &Value) -> Result<Value, Value> {
        let now = read(folder);
        let mut files = Vec::new();
        for path in args["options"]["stage"].as_array().into_iter().flatten() {
            let path = self.relative(path.as_str().unwrap_or("")).to_owned();
            let text = now
                .get(&path)
                .ok_or_else(|| failure("notFound", "no such file"))?;
            self.committed.insert(path.clone(), text.clone());
            files.push(json!({ "path": path, "kind": "modified", "oldPath": null }));
        }
        let id = format!("{:040x}", self.commits.len() + 0xabcd);
        let summary = args["message"].as_str().unwrap_or("");
        let made = commit(&id, &[&self.head()], summary);
        self.commits.insert(0, (made, json!(files)));
        Ok(json!(id))
    }

    /// `None` for a command that is not about Git.
    pub(super) fn run(
        &mut self,
        folder: &Path,
        cmd: &str,
        args: &Value,
    ) -> Option<Result<Value, Value>> {
        let text = |name: &str| args[name].as_str().unwrap_or("");
        Some(Ok(match cmd {
            "vcs_roots" => json!([{
                "root": self.root, "operation": null, "head": BRANCH,
                "headCommit": self.head(), "linkedWorktree": false,
            }]),
            "vcs_status" => json!(self.status(folder)),
            "vcs_file_at" => json!(self.committed.get(self.relative(text("path")))),
            "vcs_diff_hunks" => hunks(text("oldText"), text("newText")),
            "vcs_log" => self
                .commits
                .iter()
                .map(|(commit, _)| commit.clone())
                .collect(),
            "vcs_commit_files" => self
                .commits
                .iter()
                .find(|(commit, _)| commit["id"] == args["commit"])
                .map_or(json!([]), |(_, files)| files.clone()),
            "vcs_commit" => return Some(self.commit(folder, args)),
            _ => return None,
        }))
    }
}

/// `find_files` and `search_start` over the demo's files.
pub(super) fn search(
    root: &str,
    folder: &Path,
    cmd: &str,
    args: &Value,
) -> Option<(Value, Vec<Value>)> {
    let files = read(folder);
    let whole = |path: &str| format!("{root}/{path}");
    match cmd {
        "find_files" => {
            let query = args["query"].as_str().unwrap_or("").to_lowercase();
            let found = files.keys().filter(|p| p.to_lowercase().contains(&query));
            let rows =
                found.map(|p| json!({ "path": whole(p), "relPath": p, "score": 1, "indices": [] }));
            Some((rows.collect(), Vec::new()))
        }
        "search_start" => {
            let pattern = args["query"]["pattern"].as_str().unwrap_or("");
            let mut events: Vec<Value> = Vec::new();
            for (path, text) in &files {
                let lines = text.lines().enumerate().filter_map(|(line, text)| {
                    let from = text.find(pattern)?;
                    Some(json!({ "line": line, "text": text, "textOffset": 0,
                                 "ranges": [[from, from + pattern.len()]] }))
                });
                let matches: Vec<Value> = lines.collect();
                if !matches.is_empty() {
                    events.push(json!({ "type": "file", "file": {
                        "path": whole(path), "relPath": path, "matches": matches } }));
                }
            }
            events.push(json!({ "type": "done", "summary": {
                "files": events.len(), "matches": events.len(), "limitHit": false,
                "cancelled": false, "elapsedMs": 1 } }));
            Some((Value::Null, events))
        }
        _ => None,
    }
}
