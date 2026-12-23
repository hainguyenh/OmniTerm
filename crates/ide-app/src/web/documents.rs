//! Which documents each browser holds open. A document is shared and reference counted, so a
//! browser only ever gives back the references it took itself.

use super::Clients;
use ide_core::DocId;
use ide_workspace::Documents;
use std::collections::HashMap;
use std::sync::{Arc, Weak};

/// One browser's references to a document.
pub(super) struct Held {
    documents: Weak<Documents>,
    doc: DocId,
    count: u32,
}

#[derive(Default)]
pub(super) struct Opened {
    held: HashMap<DocId, Held>,
    /// The browser disconnected: nothing more is recorded.
    gone: bool,
}

impl Opened {
    /// Records a reference the browser took; false once it is gone (give it back at once).
    pub(super) fn add(&mut self, documents: &Arc<Documents>, doc: DocId) -> bool {
        if !self.gone {
            let held = self.held.entry(doc);
            held.or_insert_with(|| Held { documents: Arc::downgrade(documents), doc, count: 0 }).count += 1;
        }
        !self.gone
    }

    pub(super) fn holds(&self, doc: DocId) -> bool {
        self.held.contains_key(&doc)
    }

    /// Gives up one reference; false when the browser holds none.
    pub(super) fn take(&mut self, doc: DocId) -> bool {
        let Some(held) = self.held.get_mut(&doc) else { return false };
        held.count -= 1;
        if held.count == 0 {
            self.held.remove(&doc);
        }
        true
    }

    /// Everything held, forgotten: its project is gone from the browser's view.
    pub(super) fn forget(&mut self) -> Vec<Held> {
        self.held.drain().map(|(_, held)| held).collect()
    }

    pub(super) fn close(&mut self) -> Vec<Held> {
        self.gone = true;
        self.forget()
    }
}

impl Clients {
    /// Takes over the references of a browser that no longer wants them.
    pub(super) fn orphan(&self, held: Vec<Held>) {
        self.orphans.lock().extend(held);
        self.sweep();
    }

    /// Releases the orphaned references. One to a document with unsaved changes is kept, so the
    /// changes are still there when the desktop opens the file, until they have been saved.
    pub(crate) fn sweep(&self) {
        self.orphans.lock().retain(|held| {
            let Some(documents) = held.documents.upgrade() else { return false };
            if documents.is_dirty(held.doc).unwrap_or(false) {
                return true;
            }
            (0..held.count).for_each(|_| documents.close(held.doc));
            false
        });
    }
}
