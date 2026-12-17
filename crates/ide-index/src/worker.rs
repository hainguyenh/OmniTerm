//! The background indexing thread: initial load + full scan, then incremental
//! updates queued by the watcher.

use crate::IndexOptions;
use crate::data::{FileEntry, FileRecord, IndexData, StoredSymbol};
use crate::filter::{Found, PathFilter};
use crate::stores::{Records, Stores};
use ide_core::{IdeEvent, LanguageId, SharedSink, TaskId};
use ide_language::{LanguageRegistry, Syntax};
use parking_lot::{Condvar, Mutex, RwLock};
use rayon::prelude::*;
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Files larger than this are listed but not parsed for symbols.
pub const MAX_SYMBOL_FILE: u64 = 2 * 1024 * 1024;
const CHUNK: usize = 512;
const PROGRESS_EVERY: Duration = Duration::from_millis(250);
pub(crate) const MAX_RECENT: usize = 50;

pub(crate) enum Job {
    Changed(Vec<PathBuf>),
    Removed(Vec<PathBuf>),
    SaveRecent,
    /// A scope change must remove newly excluded hits even if its scan is stopped.
    ScopeChanged,
    Rescan,
    IgnoreRules(Vec<PathBuf>),
    /// File types changed: re-parse the indexed files whose language under the
    /// previous registry differs from the current one.
    Reparse(std::sync::Arc<LanguageRegistry>),
}

#[derive(Clone, Copy)]
enum Scan<'a> {
    Initial,
    Rescan { scope_changed: bool },
    IgnoreRules(&'a [PathBuf]),
}

#[derive(Default)]
struct Queue {
    jobs: VecDeque<Job>,
    busy: bool,
    started: bool,
    scan_task: Option<TaskId>,
}

pub(crate) struct Shared {
    filter: RwLock<std::sync::Arc<PathFilter>>,
    pub languages: std::sync::Arc<LanguageRegistry>,
    pub syntax: std::sync::Arc<Syntax>,
    pub sink: SharedSink,
    pub data: RwLock<IndexData>,
    /// Most recent first.
    pub recent: Mutex<Vec<PathBuf>>,
    pub(crate) stores: Stores,
    pub indexing: AtomicBool,
    pub cancelled: AtomicBool,
    /// Stops the scan in progress: the user cancelled it, or the project closed. Unlike
    /// `cancelled`, a new scan clears it, so a cancelled scan can be started again.
    scan_stop: AtomicBool,
    /// Waiting for `release` before the first load and scan ([`IndexOptions::held`]).
    held: AtomicBool,
    /// Files whose content was (re)read and parsed; observability for tests.
    pub parsed: std::sync::atomic::AtomicUsize,
    queue: Mutex<Queue>,
    wake: Condvar,
    idle: Condvar,
    /// `None`: every language's symbols.
    symbol_languages: Option<BTreeSet<String>>,
    scan_delay: Duration,
    /// Parses files; `None` uses rayon's global pool.
    pool: Option<rayon::ThreadPool>,
}

impl Shared {
    pub(crate) fn new(
        filter: PathFilter,
        languages: std::sync::Arc<LanguageRegistry>,
        syntax: std::sync::Arc<Syntax>,
        sink: SharedSink,
        stores: Stores,
        options: IndexOptions,
    ) -> Self {
        let pool = if options.threads == 0 {
            None
        } else {
            rayon::ThreadPoolBuilder::new()
                .num_threads(options.threads)
                .thread_name(|i| format!("omniterm-index-parse-{i}"))
                .build()
                .map_err(|e| tracing::warn!("index: cannot start {} parser threads: {e}", options.threads))
                .ok()
        };
        Self {
            symbol_languages: options.symbol_languages,
            scan_delay: options.scan_delay,
            pool,
            filter: RwLock::new(std::sync::Arc::new(filter)),
            languages,
            syntax,
            sink,
            data: RwLock::default(),
            recent: Mutex::default(),
            stores,
            indexing: AtomicBool::new(!options.held),
            cancelled: AtomicBool::new(false),
            scan_stop: AtomicBool::new(false),
            held: AtomicBool::new(options.held),
            parsed: Default::default(),
            queue: Mutex::default(),
            wake: Condvar::new(),
            idle: Condvar::new(),
        }
    }

    pub(crate) fn filter(&self) -> std::sync::Arc<PathFilter> {
        self.filter.read().clone()
    }

    pub(crate) fn set_filter(&self, filter: PathFilter) {
        *self.filter.write() = std::sync::Arc::new(filter);
    }

    pub(crate) fn enqueue(&self, job: Job) {
        // A held index has scanned nothing yet: its first full scan covers every
        // change, so queuing them would only grow the queue while it waits.
        if self.is_held() && !matches!(job, Job::SaveRecent) {
            return;
        }
        self.queue.lock().jobs.push_back(job);
        self.wake.notify_one();
    }

    pub(crate) fn is_held(&self) -> bool {
        self.held.load(Ordering::SeqCst)
    }

    pub(crate) fn release(&self) {
        let mut q = self.queue.lock();
        if self.held.swap(false, Ordering::SeqCst) {
            self.indexing.store(true, Ordering::SeqCst);
            // Busy until the worker wakes and scans, so a `wait_idle` right after
            // the release waits for the scan instead of seeing the held idle state.
            q.busy = true;
            self.wake.notify_all();
        }
    }

    /// Blocks while the index is held; `false` when the index closed meanwhile.
    fn wait_released(&self) -> bool {
        let mut q = self.queue.lock();
        while self.is_held() && !self.is_cancelled() {
            self.wake.wait(&mut q);
        }
        !self.is_cancelled()
    }

    pub(crate) fn cancel(&self) {
        let _q = self.queue.lock();
        self.cancelled.store(true, Ordering::SeqCst);
        self.scan_stop.store(true, Ordering::SeqCst);
        self.wake.notify_all();
        self.idle.notify_all();
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }

    /// Stops the scan in progress (the user's "cancel" on the Indexing task). What it indexed
    /// so far is kept; files it did not reach are picked up by the next scan.
    pub(crate) fn stop_scan(&self) {
        self.request_stop(None);
    }

    fn request_stop(&self, task: Option<TaskId>) {
        let q = self.queue.lock();
        // A callback racing the end of its task must not cancel a newer scan.
        if self.indexing.load(Ordering::SeqCst) && (task.is_none() || task == q.scan_task) {
            self.scan_stop.store(true, Ordering::SeqCst);
            self.wake.notify_all();
        }
    }

    fn scan_stopped(&self) -> bool {
        self.scan_stop.load(Ordering::Relaxed)
    }

    /// Runs parallel work on the index's own threads when it has them.
    fn in_pool<R: Send>(&self, op: impl FnOnce() -> R + Send) -> R {
        match &self.pool {
            Some(pool) => pool.install(op),
            None => op(),
        }
    }

    /// Sleeps for the scan delay; stopping or closing ends it early. Jobs queued
    /// meanwhile wait for the scan.
    fn wait_scan_delay(&self) {
        if self.scan_delay.is_zero() {
            return;
        }
        let deadline = Instant::now() + self.scan_delay;
        let mut q = self.queue.lock();
        while !self.scan_stopped() && !self.wake.wait_until(&mut q, deadline).timed_out() {}
    }

    fn extracts_symbols(&self, lang: &LanguageId) -> bool {
        self.symbol_languages.as_ref().is_none_or(|langs| langs.contains(lang.as_str()))
            && self.syntax.has_symbols(lang)
    }

    /// Blocks until the initial scan and all queued updates are done.
    pub(crate) fn wait_idle(&self, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        let mut q = self.queue.lock();
        // A held index runs no jobs until its release, so the ones it keeps
        // (`SaveRecent`) don't make it busy.
        let idle = |q: &Queue| q.started && !q.busy && (q.jobs.is_empty() || self.is_held());
        while !idle(&q) {
            if self.is_cancelled() || self.idle.wait_until(&mut q, deadline).timed_out() {
                return idle(&q);
            }
        }
        true
    }

    fn emit_state(&self) {
        let (files, symbols) = {
            let d = self.data.read();
            (d.file_count, d.symbol_count)
        };
        let task = self.queue.lock().scan_task;
        self.sink.emit(IdeEvent::IndexState { indexing: self.indexing.load(Ordering::SeqCst), files, symbols, task });
    }

    // ---------------------------------------------------------------- thread

    /// `scan`: load the persisted index and scan the roots before serving updates.
    pub(crate) fn run(self: &Arc<Self>, scan: bool) {
        {
            let mut q = self.queue.lock();
            q.busy = true;
        }
        if scan && self.is_held() {
            // Queries answer empty and `wait_idle` reports idle until the release.
            {
                let mut q = self.queue.lock();
                q.busy = false;
                q.started = true;
                self.idle.notify_all();
            }
            if !self.wait_released() {
                return;
            }
            self.queue.lock().busy = true;
        }
        if scan {
            self.scan(Scan::Initial);
        } else {
            self.indexing.store(false, Ordering::SeqCst);
        }
        {
            let mut q = self.queue.lock();
            q.busy = false;
            q.started = true;
            self.idle.notify_all();
        }
        loop {
            let jobs: Vec<Job> = {
                let mut q = self.queue.lock();
                while q.jobs.is_empty() && !self.is_cancelled() {
                    self.wake.wait(&mut q);
                }
                if self.is_cancelled() {
                    return;
                }
                q.busy = true;
                q.jobs.drain(..).collect()
            };
            self.process(jobs);
            let mut q = self.queue.lock();
            q.busy = false;
            if q.jobs.is_empty() {
                self.idle.notify_all();
            }
        }
    }

    fn load_persisted(&self) {
        let filter = self.filter();
        let (own, moved) = self.stores.load_home(&filter);
        let mut records = self.stores.load_folders(&filter);
        records.extend(own);
        self.insert_loaded(&filter, records);
        // What an earlier version kept of the content roots in the project's store moves to their
        // own stores, so the upgrade parses nothing again.
        let moved = self.insert_loaded(&filter, moved);
        if !moved.is_empty() {
            let puts: Records = {
                let d = self.data.read();
                moved.into_iter().filter_map(|path| Some((path.clone(), d.get(&path)?.record()))).collect()
            };
            self.persist(&filter, puts, &[], true);
        }
        let Some(store) = self.stores.home() else { return };
        let recent: Vec<PathBuf> = store.load_recent().into_iter().map(|key| filter.path_of_key(&key)).collect();
        let mut r = self.recent.lock();
        for p in recent {
            if !r.contains(&p) {
                r.push(p);
            }
        }
        r.truncate(MAX_RECENT);
    }

    /// Adds the persisted records of files still in scope to memory, except files already there;
    /// returns the paths added. A record of a content root no longer indexed stays on disk for
    /// when it is again.
    fn insert_loaded(&self, filter: &PathFilter, records: Records) -> Vec<PathBuf> {
        let entries: Vec<FileEntry> = records
            .into_par_iter()
            .filter_map(|(path, rec)| {
                let rel = filter.rel(&path)?;
                let live =
                    !filter.is_excluded(&path, false) && dunce::canonicalize(&path).is_ok_and(|real| real == path);
                live.then(|| FileEntry::new(path, rel, rec))
            })
            .collect();
        let mut added = Vec::new();
        let mut d = self.data.write();
        for e in entries {
            if d.get(&e.path).is_none() {
                added.push(e.path.clone());
                d.insert(e);
            }
        }
        added
    }

    /// Stopping a scan keeps its completed work, without reporting 100% progress.
    fn end_scan(&self, task: TaskId) {
        if !self.is_cancelled() {
            self.flush();
        }
        {
            let mut q = self.queue.lock();
            q.scan_task = None;
            self.indexing.store(false, Ordering::SeqCst);
        }
        self.sink.emit(IdeEvent::Task {
            id: task,
            title: "Indexing".into(),
            message: None,
            fraction: (!self.scan_stopped()).then_some(1.0),
            done: true,
            cancellable: false,
        });
        self.emit_state();
    }

    fn scan(self: &Arc<Self>, scan: Scan<'_>) {
        let task = TaskId::next();
        {
            let mut q = self.queue.lock();
            if self.is_cancelled() {
                return;
            }
            // An initial scan is already marked active at open/release. Keep a
            // stop requested before this worker woke; only a later scan resets it.
            if !matches!(scan, Scan::Initial) {
                self.scan_stop.store(false, Ordering::SeqCst);
            }
            q.scan_task = Some(task);
            self.indexing.store(true, Ordering::SeqCst);
        }
        let _cancel = {
            let shared = self.clone();
            ide_core::task::on_cancel(task, move || shared.request_stop(Some(task)))
        };
        self.emit_state();
        self.sink.emit(IdeEvent::Task {
            id: task,
            title: "Indexing".into(),
            message: Some("Scanning files…".into()),
            fraction: None,
            done: false,
            cancellable: true,
        });

        self.scan_files(task, scan);
        if self.scan_stopped() && !self.is_cancelled() && matches!(scan, Scan::Rescan { scope_changed: true }) {
            // Cancelling the walk skips stale-file detection. Apply the new scope
            // to existing hits without reading files or restarting the scan.
            let filter = self.filter();
            let gone: Vec<_> = self.data.read().paths().filter(|p| filter.is_excluded(p, false)).cloned().collect();
            let mut data = self.data.write();
            for path in gone {
                data.remove(&path);
            }
        }
        self.end_scan(task);
    }

    fn scan_files(&self, task: TaskId, scan: Scan<'_>) {
        let started = Instant::now();
        let dirs = match scan {
            Scan::Initial => {
                self.load_persisted();
                self.wait_scan_delay();
                None
            }
            Scan::Rescan { .. } => {
                // A content root that entered the scope starts from its existing store.
                let filter = self.filter();
                self.insert_loaded(&filter, self.stores.load_folders(&filter));
                None
            }
            Scan::IgnoreRules(dirs) => Some(dirs),
        };
        let filter = self.filter();
        let mut found = Vec::new();
        let roots: Vec<&Path> = match dirs {
            Some(dirs) => dirs.iter().map(PathBuf::as_path).collect(),
            None => filter.roots().collect(),
        };
        for root in roots {
            if self.scan_stopped() {
                return;
            }
            found.extend(filter.walk(root, &self.scan_stop));
        }
        if self.scan_stopped() {
            return;
        }
        let seen: HashSet<&Path> = found.iter().map(|f| f.path.as_path()).collect();
        let (todo, stale): (Vec<&Found>, Vec<PathBuf>) = {
            let d = self.data.read();
            let todo = found.iter().filter(|f| d.get(&f.path).is_none_or(|e| e.stale_for(f))).collect();
            let stale = d
                .paths()
                .filter(|p| dirs.is_none_or(|dirs| dirs.iter().any(|dir| p.starts_with(dir))))
                .filter(|p| !seen.contains(p.as_path()))
                .cloned()
                .collect();
            (todo, stale)
        };
        if self.scan_stopped() {
            return;
        }
        if !stale.is_empty() {
            let mut d = self.data.write();
            for path in &stale {
                d.remove(path);
            }
        }
        self.persist(&filter, Vec::new(), &stale, false);

        let total = todo.len();
        let mut done = 0usize;
        let mut last_progress = Instant::now();
        for chunk in todo.chunks(CHUNK) {
            if self.scan_stopped() {
                return;
            }
            self.index_files(chunk.iter().copied(), false, &self.scan_stop);
            if self.scan_stopped() {
                return;
            }
            done += chunk.len();
            if last_progress.elapsed() >= PROGRESS_EVERY {
                last_progress = Instant::now();
                self.sink.emit(IdeEvent::Task {
                    id: task,
                    title: "Indexing".into(),
                    message: Some(format!("{done} / {total} files")),
                    fraction: Some(done as f32 / total.max(1) as f32),
                    done: false,
                    cancellable: true,
                });
            }
        }
        let d = self.data.read();
        tracing::info!(
            "indexed {} files ({} parsed, {} symbols) in {:?}",
            d.file_count,
            total,
            d.symbol_count,
            started.elapsed()
        );
    }

    /// Extracts records in parallel, then publishes them to memory and disk.
    /// `force` re-parses files whose content is unchanged (their language changed).
    /// Only scans stop at a user's request; watcher jobs stop only when the project closes.
    fn index_files<'a>(&self, files: impl Iterator<Item = &'a Found>, force: bool, stop: &AtomicBool) {
        let files: Vec<&Found> = files.collect();
        let filter = self.filter();
        let extracted: Vec<(String, FileRecord, PathBuf)> = self.in_pool(|| {
            files
                .par_iter()
                .filter_map(|f| {
                    if stop.load(Ordering::Relaxed) {
                        return None;
                    }
                    let rel = filter.rel(&f.path)?;
                    let prev_hash = if force { None } else { self.data.read().get(&f.path).map(|e| e.hash) };
                    match self.extract(f, prev_hash) {
                        Extracted::Unchanged => {
                            // Same content, new mtime: keep the symbols, refresh metadata.
                            let d = self.data.read();
                            let mut rec = d.get(&f.path)?.record();
                            rec.mtime = f.mtime;
                            rec.size = f.size;
                            rec.ignored = f.ignored;
                            Some((rel, rec, f.path.clone()))
                        }
                        Extracted::New(rec) => Some((rel, rec, f.path.clone())),
                    }
                })
                .collect()
        });
        if extracted.is_empty() {
            return;
        }
        let puts: Records = extracted.iter().map(|(_, rec, path)| (path.clone(), rec.clone())).collect();
        {
            let entries: Vec<FileEntry> =
                extracted.into_iter().map(|(rel, rec, path)| FileEntry::new(path, rel, rec)).collect();
            let mut d = self.data.write();
            for e in entries {
                d.insert(e);
            }
        }
        self.persist(&filter, puts, &[], false);
    }

    /// Writes records and deletions, each to the store of its file under `filter` (cheap,
    /// non-durable writes until the next [`Self::flush`]).
    fn persist(&self, filter: &PathFilter, puts: Records, deletes: &[PathBuf], durable: bool) {
        self.stores.apply(filter, puts, deletes, durable);
    }

    /// Makes every write so far durable.
    fn flush(&self) {
        self.stores.apply(&self.filter(), Vec::new(), &[], true);
    }

    fn extract(&self, f: &Found, prev_hash: Option<[u8; 32]>) -> Extracted {
        let mut rec = FileRecord { mtime: f.mtime, size: f.size, ignored: f.ignored, ..Default::default() };
        if f.ignored || f.size > MAX_SYMBOL_FILE {
            return Extracted::New(rec);
        }
        let mut bytes = Vec::with_capacity(f.size as usize);
        match std::fs::File::open(&f.path).and_then(|mut file| file.read_to_end(&mut bytes)) {
            Ok(_) => {}
            Err(e) => {
                tracing::debug!("index: cannot read {}: {e}", f.path.display());
                return Extracted::New(rec);
            }
        }
        rec.hash = *blake3::hash(&bytes).as_bytes();
        if prev_hash == Some(rec.hash) {
            return Extracted::Unchanged;
        }
        self.parsed.fetch_add(1, Ordering::Relaxed);
        if bytes[..bytes.len().min(8192)].contains(&0) {
            return Extracted::New(rec);
        }
        let text = String::from_utf8_lossy(&bytes);
        let lang = self.languages.detect(&f.path, Some(first_line(&text)));
        if self.extracts_symbols(&lang) {
            rec.symbols = self
                .syntax
                .tags(&lang, &text)
                .into_iter()
                .map(|t| StoredSymbol { name: t.name, kind: t.kind, container: t.container, range: t.range })
                .collect();
        }
        Extracted::New(rec)
    }

    fn process(self: &Arc<Self>, jobs: Vec<Job>) {
        let mut changed: Vec<PathBuf> = Vec::new();
        let mut removed: Vec<PathBuf> = Vec::new();
        let mut save_recent = false;
        let mut rescan = false;
        let mut scope_changed = false;
        let mut rule_dirs = Vec::new();
        let mut reparse: Vec<std::sync::Arc<LanguageRegistry>> = Vec::new();
        for job in jobs {
            match job {
                Job::Changed(p) => changed.extend(p),
                Job::Removed(p) => removed.extend(p),
                Job::SaveRecent => save_recent = true,
                Job::Rescan => rescan = true,
                Job::ScopeChanged => scope_changed = true,
                Job::IgnoreRules(dirs) => rule_dirs.extend(dirs),
                Job::Reparse(before) => reparse.push(before),
            }
        }
        let rescan = rescan || scope_changed;
        if !rule_dirs.is_empty() {
            {
                let mut filter = self.filter.write();
                *filter = std::sync::Arc::new(filter.reload());
            }
            rule_dirs.sort();
            rule_dirs.dedup();
            let mut roots: Vec<PathBuf> = Vec::new();
            for dir in rule_dirs {
                if !roots.iter().any(|root| dir.starts_with(root)) {
                    roots.push(dir);
                }
            }
            if !rescan {
                self.scan(Scan::IgnoreRules(&roots));
                changed.retain(|p| !roots.iter().any(|root| p.starts_with(root)));
                removed.retain(|p| !roots.iter().any(|root| p.starts_with(root)));
            }
        }
        if rescan {
            // The scan also picks up whatever `changed` / `removed` reported.
            self.scan(Scan::Rescan { scope_changed });
            changed.clear();
            removed.clear();
        }
        let filter = self.filter();
        let mut touched = false;

        // Removals first; a path removed then re-created shows up in `changed` too.
        let mut deletes = Vec::new();
        for path in removed {
            if path.exists() {
                changed.push(path);
                continue;
            }
            let mut d = self.data.write();
            let gone = match d.remove(&path) {
                Some(_) => vec![path],
                None => d.remove_tree(&path),
            };
            deletes.extend(gone);
        }
        if !deletes.is_empty() {
            touched = true;
            self.persist(&filter, Vec::new(), &deletes, false);
        }

        let mut files: Vec<Found> = Vec::new();
        let mut seen = HashSet::new();
        let mut by_dir: HashMap<PathBuf, HashSet<PathBuf>> = HashMap::new();
        for path in changed {
            // A watcher path may have a symlink ancestor even when its spelling
            // is inside the root. Resolve it on the worker before reading it.
            let Ok(path) = dunce::canonicalize(&path) else { continue };
            if !filter.contains(&path) || !seen.insert(path.clone()) {
                continue;
            }
            let Ok(meta) = std::fs::symlink_metadata(&path) else { continue };
            if filter.is_excluded(&path, meta.is_dir()) {
                continue;
            }
            if meta.is_dir() {
                files.extend(filter.walk(&path, &self.cancelled));
            } else if meta.is_file()
                && let Some(dir) = path.parent()
            {
                by_dir.entry(dir.to_owned()).or_default().insert(path);
            }
        }
        // Listing the folder applies every ignore file (nested, global) to tell ignored files apart.
        for (dir, wanted) in by_dir {
            files.extend(filter.list_dir(&dir).into_iter().filter(|f| wanted.contains(&f.path)));
        }
        let files: Vec<Found> = {
            let d = self.data.read();
            files.into_iter().filter(|f| d.get(&f.path).is_none_or(|e| e.stale_for(f))).collect()
        };
        if !files.is_empty() {
            touched = true;
            for chunk in files.chunks(CHUNK) {
                if self.is_cancelled() {
                    return;
                }
                self.index_files(chunk.iter(), false, &self.cancelled);
            }
        }
        for before in reparse {
            let affected: Vec<Found> = {
                let d = self.data.read();
                d.paths()
                    .filter(|p| before.detect(p, None) != self.languages.detect(p, None))
                    .filter_map(|p| {
                        let e = d.get(p)?;
                        Some(Found { path: p.clone(), mtime: e.mtime, size: e.size, ignored: e.ignored })
                    })
                    .collect()
            };
            if !affected.is_empty() {
                touched = true;
                for chunk in affected.chunks(CHUNK) {
                    if self.is_cancelled() {
                        return;
                    }
                    self.index_files(chunk.iter(), true, &self.cancelled);
                }
            }
        }
        if save_recent && let Some(store) = self.stores.home() {
            let rels: Vec<String> = self.recent.lock().iter().filter_map(|p| filter.store_key(p)).collect();
            if let Err(e) = store.save_recent(&rels) {
                tracing::warn!("index cache: saving recent files failed: {e}");
            }
        }
        if touched {
            self.flush();
            self.emit_state();
        }
    }
}

/// The first line, capped at 256 bytes (for shebang / `<?xml` detection).
fn first_line(text: &str) -> &str {
    let line = text.lines().next().unwrap_or_default();
    let mut end = line.len().min(256);
    while !line.is_char_boundary(end) {
        end -= 1;
    }
    &line[..end]
}

enum Extracted {
    /// Content hash matches the indexed version.
    Unchanged,
    New(FileRecord),
}
