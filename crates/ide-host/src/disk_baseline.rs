//! What each open document's file held when its buffer last agreed with it, so a save can be
//! refused when something else has written the file since (the watcher may not have said so yet).
use ide_core::{DocId, IdeResult};
use ide_text::AppliedChange;
use ide_workspace::DocumentInfo;
use ide_workspace::documents::DocumentObserver;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::Path;
use std::time::SystemTime;

#[derive(Clone, Copy)]
struct Stamp {
    content: blake3::Hash,
    /// The file's time when it was last compared with the buffer, whether or not they agreed.
    compared: Option<SystemTime>,
}

#[derive(Default)]
struct Stamps {
    open: HashMap<DocId, Stamp>,
    /// The document closed last. A changed language closes and at once opens the same document
    /// around a buffer that may hold edits, which says nothing new about its file.
    closed: Option<(DocId, Stamp)>,
}

#[derive(Default)]
pub struct DiskBaseline(Mutex<Stamps>);

fn read(path: &Path) -> Option<Stamp> {
    let modified = std::fs::metadata(path).and_then(|m| m.modified()).ok();
    let mut content = blake3::Hasher::new();
    content.update_reader(std::fs::File::open(path).ok()?).ok()?;
    Some(Stamp { content: content.finalize(), compared: modified })
}

fn holds_text(path: &Path, text: &str) -> bool {
    ide_vfs::load_text(path).is_ok_and(|loaded| ide_text::normalize_line_endings(&loaded.text) == text)
}

impl DiskBaseline {
    /// Runs `reload`, which makes the buffer read like the file, and remembers the file as it
    /// was just before: a write made in between is then noticed by the next save.
    pub(crate) fn reloaded<T>(&self, doc: DocId, path: &Path, reload: impl FnOnce() -> IdeResult<T>) -> IdeResult<T> {
        let stamp = read(path);
        let value = reload()?;
        if let Some(stamp) = stamp {
            self.0.lock().open.insert(doc, stamp);
        }
        Ok(value)
    }

    fn record(&self, doc: DocId, path: &Path) {
        let mut stamps = self.0.lock();
        match read(path) {
            Some(stamp) => stamps.open.insert(doc, stamp),
            None => stamps.open.remove(&doc),
        };
    }

    /// Whether saving `buffer` over `path` loses nothing: the file is as the buffer last saw
    /// it, or already reads the same. A file that is gone or was never seen is not.
    pub fn is_current(&self, doc: DocId, path: &Path, buffer: &str) -> bool {
        let stamp = self.0.lock().open.get(&doc).copied();
        let unchanged = stamp.zip(read(path)).is_some_and(|(then, now)| then.content == now.content);
        unchanged || holds_text(path, buffer)
    }
}

impl DocumentObserver for DiskBaseline {
    fn opened(&self, info: &DocumentInfo) {
        let mut stamps = self.0.lock();
        if let Some((_, stamp)) = stamps.closed.take_if(|(doc, _)| *doc == info.id) {
            stamps.open.insert(info.id, stamp);
            return;
        }
        drop(stamps);
        self.record(info.id, info.path.as_ref());
    }

    fn saved(&self, doc: DocId, path: &Path, _text: &str) {
        self.record(doc, path);
    }

    /// The backend reloads a clean buffer after another program writes its file: the buffer
    /// then reads like the file again. The file is read once per change on disk; typing on only
    /// costs a `stat`.
    fn changed(&self, doc: DocId, path: &Path, _: u32, _: &[AppliedChange], full_text: &dyn Fn() -> String) {
        let compared = self.0.lock().open.get(&doc).and_then(|stamp| stamp.compared);
        let now = std::fs::metadata(path).and_then(|m| m.modified()).ok();
        if compared == now {
            return;
        }
        if holds_text(path, &full_text()) {
            self.record(doc, path);
        } else if let Some(stamp) = self.0.lock().open.get_mut(&doc) {
            stamp.compared = now;
        }
    }

    fn closed(&self, doc: DocId, _path: &Path) {
        let mut stamps = self.0.lock();
        stamps.closed = stamps.open.remove(&doc).map(|stamp| (doc, stamp));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn typing_over_a_changed_file_compares_it_once_and_still_counts_it_as_unseen() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("a.txt");
        let (baseline, doc) = (DiskBaseline::default(), DocId(1));
        std::fs::write(&path, "one").unwrap();
        baseline.record(doc, &path);
        std::fs::write(&path, "theirs").unwrap();
        let later = SystemTime::now() + std::time::Duration::from_secs(5);
        std::fs::File::options().write(true).open(&path).unwrap().set_modified(later).unwrap();

        let compared = Cell::new(0);
        let buffer = || {
            compared.set(compared.get() + 1);
            "one, mine".to_owned()
        };
        for version in 1..4 {
            baseline.changed(doc, &path, version, &[], &buffer);
        }
        assert_eq!(compared.get(), 1);
        assert!(!baseline.is_current(doc, &path, "one, mine"));
    }
}
