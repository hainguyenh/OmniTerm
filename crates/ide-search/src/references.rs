//! An explicit, transient name search for chat references. Never start the index,
//! open matching files, or follow a link. Directories have a trailing slash.

use crate::{FileMask, ScopeFile, engine::rel_path};
use ide_core::{CancellationToken, IdeError, IdeResult};
use ignore::WalkBuilder;
use std::collections::BinaryHeap;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};
use std::time::{Duration, Instant};

const MAX_RESULTS: usize = 50;
const MAX_VISITED: usize = 50_000;
const DEADLINE: Duration = Duration::from_millis(380);

#[cfg(windows)]
fn is_reparse(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    // A junction may be a directory, not FileType::is_symlink.
    std::fs::symlink_metadata(path).map_or(true, |meta| meta.file_attributes() & 0x400 != 0)
}

#[cfg(not(windows))]
fn is_reparse(_: &Path) -> bool {
    false
}

// The ignore walker can silently skip a whole directory listing *before*
// filter_entry runs. Count names before allowing descent so those names,
// mask misses and pruned subtrees all share the same cooperative budget.
// No stat on individual children here; the second pass applies ignore's
// normal nested, project and global rules. OS calls are not preemptible.
struct Budget {
    cancel: CancellationToken,
    start: Instant,
    visited: AtomicUsize,
    clipped: AtomicBool,
}

impl Budget {
    fn stopped(&self) -> bool {
        self.cancel.is_cancelled() || self.start.elapsed() >= DEADLINE || self.visited.load(Relaxed) > MAX_VISITED
    }

    fn admit(&self, directory: &Path) -> bool {
        if self.stopped() {
            return false;
        }
        let Ok(entries) = std::fs::read_dir(directory) else {
            self.clipped.store(true, Relaxed);
            return false;
        };
        for name in entries {
            self.visited.fetch_add(1, Relaxed);
            if self.stopped() {
                return false;
            }
            if name.is_err() {
                self.clipped.store(true, Relaxed);
            }
        }
        true
    }
}

/// Explicit `@` only. Independent of index state: inspect metadata under this one
/// validated checkout, honor both ignore files and project search masks, and tell
/// the caller if narrowing the query could uncover additional matches.
pub fn references(
    root: &Path,
    query: &str,
    mask: FileMask,
    cancel: &CancellationToken,
) -> IdeResult<(Vec<ScopeFile>, bool)> {
    if cancel.is_cancelled() {
        return Err(IdeError::cancelled());
    }
    if query.len() > 1024
        || query.chars().any(char::is_control)
        || root.is_symlink()
        || is_reparse(root)
        || !root.is_dir()
    {
        return Err(IdeError::invalid("Invalid file search"));
    }
    let query = query.replace('\\', "/");
    if query.starts_with('/') || query.split('/').any(|part| part == "..") || query.as_bytes().get(1) == Some(&b':') {
        return Err(IdeError::invalid("Search inside this project"));
    }
    let query = query.strip_prefix("./").unwrap_or(&query).to_lowercase();
    let (prefix, needle) = query.split_at(query.rfind('/').map_or(0, |i| i + 1));
    let browsing = needle.is_empty();
    let folder = root.to_owned();
    let prefix_filter = prefix.to_owned();
    let depth = if browsing { 1 + prefix.matches('/').count() } else { 48 };
    let budget = Arc::new(Budget {
        cancel: cancel.clone(),
        start: Instant::now(),
        visited: AtomicUsize::new(0),
        clipped: AtomicBool::new(false),
    });
    // Root is never passed through ignore's filter_entry.
    if !budget.admit(root) {
        return if cancel.is_cancelled() { Err(IdeError::cancelled()) } else { Ok((Vec::new(), true)) };
    }
    let filter_budget = Arc::clone(&budget);
    let mut walk = WalkBuilder::new(root);
    walk.hidden(false)
        .follow_links(false)
        .require_git(ide_core::ignored::inside_git_repo(root))
        .max_depth(Some(depth))
        .filter_entry(move |entry| {
            if filter_budget.stopped() || entry.path_is_symlink() || is_reparse(entry.path()) {
                return false;
            }
            let Some(name) = entry.file_name().to_str() else { return false };
            if name.eq_ignore_ascii_case(".git") || name.contains('"') || name.chars().any(char::is_control) {
                return false;
            }
            let rel = rel_path(&folder, entry.path());
            if !mask.matches(&rel) {
                return false;
            }
            if entry.file_type().is_some_and(|ft| ft.is_dir()) {
                let child = format!("{}/", rel.to_lowercase());
                let on_route = prefix_filter.starts_with(&child);
                if mask.prunes(&rel) || (!on_route && (name.starts_with('.') || !child.starts_with(&prefix_filter))) {
                    return false;
                }
                if entry.depth() < depth {
                    return filter_budget.admit(entry.path());
                }
                if !browsing {
                    filter_budget.clipped.store(true, Relaxed);
                }
            }
            true
        });
    let mut best = BinaryHeap::new();
    let mut clipped = false;
    for (index, entry) in walk.build().enumerate() {
        if cancel.is_cancelled() {
            return Err(IdeError::cancelled());
        }
        if index >= MAX_VISITED || budget.stopped() {
            clipped = true;
            break;
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => {
                clipped = true;
                continue;
            }
        };
        if entry.depth() == 0 {
            continue;
        }
        let Some(kind) = entry.file_type() else { continue };
        if !(kind.is_file() || kind.is_dir()) {
            continue;
        }
        let rel = rel_path(root, entry.path());
        let lower = rel.to_lowercase();
        let Some(rest) = lower.strip_prefix(prefix) else { continue };
        let Some(name) = entry.file_name().to_str() else { continue };
        if rest.is_empty() || (name.starts_with('.') && !needle.starts_with('.')) {
            continue;
        }
        let Some(rank) = crate::ignored::rank(rest.rsplit('/').next().unwrap_or(rest), needle) else { continue };
        let dir = kind.is_dir();
        // Keep only the best matches. All files have rank 1 when browsing.
        let key = if browsing { (!dir, 0) } else { (dir, rel.len()) };
        best.push((rank, key, lower, rel, dir, entry.into_path()));
        if best.len() > MAX_RESULTS {
            clipped = true;
            best.pop();
        }
    }
    // Even an all-ignored or completely pruned branch can exhaust the budget.
    if cancel.is_cancelled() {
        return Err(IdeError::cancelled());
    }
    clipped |= budget.stopped() || budget.clipped.load(Relaxed);
    let matches = best
        .into_sorted_vec()
        .into_iter()
        .map(|(_, _, _, mut rel_path, dir, path)| {
            if dir {
                rel_path.push('/');
            }
            ScopeFile { path, rel_path }
        })
        .collect();
    Ok((matches, clipped))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_only_fuzzy_rank_exclusions_links_and_cancellation() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for path in [
            ".git/private.ts",
            ".hidden/Other.ts",
            ".gitignore",
            "private.ts",
            "src/private.ts",
            "src/TestFile.ts",
            "src/More/TestFile.ts",
            "src/More/TestFile.tsx",
            "src/More/Other.ts",
            "node_modules/pkg/TestFile.ts",
            "custom/TestFile.ts",
            "ignored/TestFile.ts",
        ] {
            let file = root.join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "").unwrap();
        }
        std::fs::write(root.join(".gitignore"), "private.ts\nignored/\n").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("src"), root.join("linked")).unwrap();
            std::os::unix::fs::symlink(root.join("src/TestFile.ts"), root.join("linked.ts")).unwrap();
        }
        let cancel = CancellationToken::new();
        let mask = FileMask::new(&[], &["**/node_modules/**".into(), "custom/**".into()]).unwrap();
        let find = |q| {
            let (rows, clipped) = references(root, q, mask.clone(), &cancel).unwrap();
            assert!(!clipped);
            rows.into_iter().map(|f| f.rel_path).collect::<Vec<_>>()
        };
        assert_eq!(find(""), ["src/"]);
        assert_eq!(find("tf"), ["src/TestFile.ts", "src/More/TestFile.ts", "src/More/TestFile.tsx"]);
        assert_eq!(find("src\\"), ["src/More/", "src/TestFile.ts"]);
        assert_eq!(find("src/more/oth"), ["src/More/Other.ts"]);
        assert_eq!(find("./src/Mo"), ["src/More/"]);
        assert_eq!(find("testfile.ts")[0], "src/TestFile.ts");
        assert_eq!(find("src/More/").len(), 3);
        assert!(find("private").is_empty());
        assert!(find("linked").is_empty());
        assert_eq!(find("oth"), ["src/More/Other.ts"]);
        assert_eq!(find(".hidden/oth"), [".hidden/Other.ts"]);
        for outside in ["../x", "src/../x", "/a", "C:/f", "//host/s"] {
            assert!(references(root, outside, mask.clone(), &cancel).is_err());
        }
        assert!(find("ignored").is_empty());
        cancel.cancel();
        assert!(references(root, "tf", mask, &cancel).is_err());
    }

    #[test]
    fn budget_counts_ignored_names_before_descent() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join(".gitignore"), "*").unwrap();
        std::fs::write(tmp.path().join("ignored"), "").unwrap();
        let budget = Budget {
            cancel: CancellationToken::new(),
            start: Instant::now(),
            visited: AtomicUsize::new(MAX_VISITED - 1),
            clipped: AtomicBool::new(false),
        };
        assert!(!budget.admit(tmp.path()));
        assert!(budget.stopped());
        budget.visited.store(0, Relaxed);
        budget.cancel.cancel();
        assert!(!budget.admit(tmp.path()));
        assert_eq!(budget.visited.load(Relaxed), 0);
    }

    #[test]
    fn caps_results_but_keeps_an_exact_name() {
        let tmp = tempfile::tempdir().unwrap();
        for index in 0..80 {
            std::fs::write(tmp.path().join(format!("data-{index}.ts")), "").unwrap();
        }
        let mask = FileMask::new(&[], &[]).unwrap();
        let (results, clipped) = references(tmp.path(), "data-7", mask.clone(), &CancellationToken::new()).unwrap();
        assert!(!clipped);
        assert_eq!(results[0].rel_path, "data-7.ts");
        let (results, clipped) = references(tmp.path(), "data", mask, &CancellationToken::new()).unwrap();
        assert!(clipped);
        assert_eq!(results.len(), 50);
    }
}
