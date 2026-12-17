use super::*;
use ide_core::{IdeEvent, NullSink};
use std::sync::atomic::Ordering;

const WAIT: Duration = Duration::from_secs(30);

struct Fixture {
    _dir: tempfile::TempDir,
    root: PathBuf,
    cache: PathBuf,
}

impl Fixture {
    fn new(files: &[(&str, &str)]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("proj");
        std::fs::create_dir_all(&root).unwrap();
        let root = dunce::canonicalize(root).unwrap();
        let cache = dir.path().join("cache");
        let f = Self { _dir: dir, root, cache };
        for (rel, text) in files {
            f.write(rel, text);
        }
        f
    }

    fn write(&self, rel: &str, text: &str) -> PathBuf {
        let p = self.root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, text).unwrap();
        p
    }

    fn open_with(&self, sink: SharedSink) -> Arc<ProjectIndex> {
        let languages = Arc::new(LanguageRegistry::load(None).unwrap());
        let syntax = Arc::new(Syntax::new());
        let idx = ProjectIndex::open(
            &self.root,
            &self.cache,
            Vec::new(),
            vec!["**/node_modules".into(), "**/target".into()],
            languages,
            syntax,
            sink,
        )
        .unwrap();
        assert!(idx.wait_idle(WAIT), "indexing did not finish");
        idx
    }

    fn open(&self) -> Arc<ProjectIndex> {
        self.open_with(Arc::new(NullSink))
    }
}

fn files(idx: &ProjectIndex, q: &str) -> Vec<String> {
    idx.find_files(q, 20).into_iter().map(|m| m.rel_path).collect()
}

#[test]
fn exact_file_names_keep_all_source_candidates() {
    let f = Fixture::new(&[
        ("src/OtherOrders.kt", "package other"),
        ("src/Orders.kt.bak", "backup"),
        ("target/Orders.kt", "excluded"),
        ("src/orders.kt", "different case"),
    ]);
    for i in 0..65 {
        f.write(&format!("module{i}/Orders.kt"), &format!("package module{i}"));
    }
    let source = f.write("service/src/Orders.kt", "package com.example.orders");
    let idx = f.open();
    let candidates = idx.files_named("Orders.kt");
    assert_eq!(candidates.len(), 66);
    assert!(candidates.contains(&source));
    assert!(candidates.iter().all(|path| path.file_name().unwrap() == "Orders.kt"));
    assert_eq!(candidates, idx.files_named("Orders.kt"));
    assert!(idx.files_named("Missing.kt").is_empty());
}

fn symbols(idx: &ProjectIndex, q: &str, filter: SymbolFilter) -> Vec<String> {
    idx.find_symbols(q, filter, 20).into_iter().map(|m| m.name).collect()
}

fn sample() -> Fixture {
    Fixture::new(&[
        ("src/main.rs", "fn main() {}\nstruct Config { port: u16 }\nimpl Config { fn load() -> Self { todo!() } }\n"),
        ("src/order/OrderController.java", "class OrderController {\n  void save() {}\n  void cancel() {}\n}\n"),
        ("src/order/Order.java", "class Order { int id; }\n"),
        ("src/other/OtherCollection.ts", "export class OtherCollection {\n  add(x: number) {}\n}\n"),
        ("src/ui/Button.tsx", "export function Button() { return <button/>; }\n"),
        ("web/app.py", "class App:\n    def run(self):\n        pass\n\ndef main():\n    pass\n"),
        ("docs/maintenance.md", "# Maintenance\n"),
        ("node_modules/lib/index.js", "function hidden() {}\n"),
        ("target/debug/gen.rs", "fn generated() {}\n"),
        ("data.json", "{\"a\": 1}\n"),
    ])
}

#[test]
fn indexes_files_and_symbols_honouring_excludes() {
    let fx = sample();
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink: SharedSink = {
        let events = events.clone();
        Arc::new(move |e: IdeEvent| events.lock().push(e))
    };
    let idx = fx.open_with(sink);
    let st = idx.status();
    assert!(!st.indexing);
    assert_eq!(st.files, 8, "node_modules and target are excluded");
    assert!(st.symbols >= 12, "{st:?}");
    assert!(files(&idx, "index.js").is_empty());
    assert!(symbols(&idx, "generated", SymbolFilter::All).is_empty());

    // Stop Scan binds the typed state to exactly one cancellable task, in order.
    {
        let events = events.lock();
        let Some(IdeEvent::IndexState { task: Some(task), indexing: true, .. }) = events.first() else {
            panic!("missing the active scan ID")
        };
        assert!(matches!(events[1], IdeEvent::Task { id, done: false, cancellable: true, .. } if id == *task));
        assert!(matches!(events[events.len() - 2], IdeEvent::Task { id, done: true, .. } if id == *task));
        assert!(matches!(events.last(), Some(IdeEvent::IndexState { task: None, indexing: false, .. })));
    }

    let m = &idx.find_symbols("load", SymbolFilter::All, 5)[0];
    assert_eq!((m.name.as_str(), m.container.as_deref(), m.kind), ("load", Some("Config"), SymbolKind::Method));
    assert_eq!(m.rel_path, "src/main.rs");
    assert_eq!(m.range.start.line, 2);
    assert_eq!(m.path, fx.root.join("src/main.rs"));
}

#[test]
fn counts_file_extensions_most_common_first() {
    let fx = Fixture::new(&[
        ("src/a.rs", "fn a() {}\n"),
        ("src/b.RS", "fn b() {}\n"),
        ("src/lib.rs", "fn c() {}\n"),
        ("Cargo.toml", "[package]\n"),
        ("README.md", "# r\n"),
        ("docs/guide.md", "# g\n"),
        (".gitignore", "target\n"),
        ("Makefile", "all:\n"),
        ("target/debug/gen.rs", "fn generated() {}\n"),
    ]);
    let idx = fx.open();
    let counts: Vec<(String, u32)> = idx.file_extensions().into_iter().map(|c| (c.extension, c.files)).collect();
    assert_eq!(
        counts,
        [("rs".into(), 3), ("md".into(), 2), ("toml".into(), 1)],
        "case-folded, excluded folders and extension-less files left out"
    );
}

#[test]
fn file_ranking_is_idea_like() {
    let fx = sample();
    let idx = fx.open();
    // File-name matches beat directory matches.
    assert_eq!(files(&idx, "main")[..2], ["src/main.rs".to_owned(), "docs/maintenance.md".to_owned()]);
    assert_eq!(files(&idx, "order")[0], "src/order/Order.java");
    // Path segments.
    assert_eq!(files(&idx, "ui/btn")[0], "src/ui/Button.tsx");
    assert_eq!(files(&idx, "src/order/")[..2].len(), 2);
    assert!(files(&idx, "web/main").is_empty());
    // CamelHump.
    let oco = files(&idx, "OCo");
    assert!(oco[..2].contains(&"src/order/OrderController.java".to_owned()), "{oco:?}");
    assert!(oco[..2].contains(&"src/other/OtherCollection.ts".to_owned()), "{oco:?}");
    assert_eq!(files(&idx, "OrCo")[0], "src/order/OrderController.java");
    assert_eq!(files(&idx, "ordcon")[0], "src/order/OrderController.java");
    // `file:line` suffixes are ignored.
    assert_eq!(files(&idx, "Button.tsx:12")[0], "src/ui/Button.tsx");

    let m = &idx.find_files("main", 1)[0];
    assert_eq!(m.indices, vec![4, 5, 6, 7]);
    let m = &idx.find_files("ui/btn", 1)[0];
    let shown: String = m.indices.iter().map(|&i| m.rel_path.chars().nth(i as usize).unwrap()).collect();
    assert_eq!(shown.to_lowercase(), "uibtn");
}

#[test]
fn find_dirs_ranks_folder_names() {
    let f = sample();
    let idx = f.open();
    let dirs = |q: &str| idx.find_dirs(q, 20).into_iter().map(|m| m.rel_path).collect::<Vec<_>>();
    assert_eq!(dirs("order"), ["src/order/"]);
    assert_eq!(dirs("src")[0], "src/");
    assert!(dirs("src").contains(&"src/ui/".to_owned()), "{:?}", dirs("src"));
    assert_eq!(dirs("src/ui/"), ["src/ui/"]);
    assert!(dirs("").is_empty());
    assert!(dirs("main").is_empty());

    let m = &idx.find_dirs("ui", 1)[0];
    assert_eq!(m.path.0, f.root.join("src/ui"));
    assert_eq!(m.indices, vec![4, 5]);
}

#[test]
fn shorter_paths_win_ties_and_recent_files_boost() {
    let fx = Fixture::new(&[("a/b/c/util.rs", ""), ("x/util.rs", ""), ("y/util.rs", "")]);
    let idx = fx.open();
    assert_eq!(files(&idx, "util"), vec!["x/util.rs", "y/util.rs", "a/b/c/util.rs"]);
    idx.mark_recent(&fx.root.join("a/b/c/util.rs"));
    assert_eq!(files(&idx, "util")[0], "a/b/c/util.rs");
    // Empty query lists recent files.
    assert_eq!(files(&idx, ""), vec!["a/b/c/util.rs"]);
}

#[test]
fn symbol_ranking_is_idea_like() {
    let fx = sample();
    let idx = fx.open();
    assert_eq!(symbols(&idx, "OrCo", SymbolFilter::Types)[0], "OrderController");
    assert_eq!(symbols(&idx, "OtCo", SymbolFilter::Types)[0], "OtherCollection");
    assert_eq!(symbols(&idx, "ordcon", SymbolFilter::All)[0], "OrderController");
    assert_eq!(
        symbols(&idx, "OC", SymbolFilter::Types)[..2],
        ["OrderController".to_owned(), "OtherCollection".to_owned()]
    );
    // Exact beats prefix.
    assert_eq!(symbols(&idx, "order", SymbolFilter::Types)[0], "Order");
    // Types filter.
    let types = symbols(&idx, "a", SymbolFilter::Types);
    assert!(types.contains(&"App".to_owned()));
    assert!(!types.contains(&"add".to_owned()));
    // Container-qualified queries.
    let m = idx.find_symbols("OrderController.save", SymbolFilter::All, 5);
    assert_eq!(m.len(), 1);
    assert_eq!(m[0].container.as_deref(), Some("OrderController"));
    let m = idx.find_symbols("App.run", SymbolFilter::All, 5);
    assert_eq!(m[0].name, "run");
    // Indices into the name.
    let m = &idx.find_symbols("OCo", SymbolFilter::Types, 1)[0];
    assert_eq!(m.indices, vec![0, 5, 6]);
    assert!(idx.find_symbols("", SymbolFilter::All, 5).is_empty());
}

#[test]
fn recent_files_skip_deleted_files_but_keep_virtual_documents() {
    let fx = sample();
    let idx = fx.open();
    let app = fx.root.join("web/app.py");
    let virt = PathBuf::from("jdt://contents/rt.jar/java.lang/String.class");
    idx.mark_recent(&app);
    idx.mark_recent(&virt);
    assert_eq!(idx.recent_files(), vec![virt.clone(), app.clone()]);
    std::fs::remove_file(&app).unwrap();
    assert_eq!(idx.recent_files(), vec![virt]);
}

#[test]
fn persistence_skips_unchanged_files_on_reopen() {
    let fx = sample();
    {
        let idx = fx.open();
        assert_eq!(idx.shared.parsed.load(Ordering::SeqCst), 8);
        idx.mark_recent(&fx.root.join("web/app.py"));
        assert!(idx.wait_idle(WAIT));
    }
    {
        let idx = fx.open();
        assert_eq!(idx.shared.parsed.load(Ordering::SeqCst), 0, "nothing changed");
        assert_eq!(idx.status().files, 8);
        assert_eq!(symbols(&idx, "OrderController", SymbolFilter::Types)[0], "OrderController");
        assert_eq!(idx.recent_files(), vec![fx.root.join("web/app.py")]);
        idx.remove_recent(&fx.root.join("web/app.py"));
        assert!(idx.recent_files().is_empty());
        assert!(idx.wait_idle(WAIT));
    }
    assert!(fx.open().recent_files().is_empty(), "removal is persisted");
    std::thread::sleep(Duration::from_millis(20));
    fx.write("src/main.rs", "fn main() {}\nfn renamed_fn() {}\n");
    std::fs::remove_file(fx.root.join("docs/maintenance.md")).unwrap();
    {
        let idx = fx.open();
        assert_eq!(idx.shared.parsed.load(Ordering::SeqCst), 1, "only the changed file is re-parsed");
        assert_eq!(idx.status().files, 7);
        assert_eq!(symbols(&idx, "renamed_fn", SymbolFilter::All), vec!["renamed_fn"]);
        assert!(symbols(&idx, "Config", SymbolFilter::Types).is_empty());
    }
}

#[test]
fn reindex_finds_files_created_behind_the_watchers() {
    let fx = sample();
    let idx = fx.open();
    let before = idx.status().files;
    // Written without `update`: no watcher event reaches the index.
    fx.write(
        "src/missed/Quiet.kt",
        "class QuietThing {}
",
    );
    assert!(symbols(&idx, "QuietThing", SymbolFilter::Types).is_empty());
    idx.reindex();
    assert!(idx.wait_idle(WAIT));
    assert_eq!(symbols(&idx, "QuietThing", SymbolFilter::Types), vec!["QuietThing"]);
    assert_eq!(idx.status().files, before + 1);
}

#[test]
fn incremental_updates() {
    let fx = sample();
    let idx = fx.open();
    let before = idx.status();

    // New file.
    let p = fx.write("src/new/Fresh.kt", "class FreshThing {\n  fun go() {}\n}\n");
    idx.update(std::slice::from_ref(&p), &[]);
    assert!(idx.wait_idle(WAIT));
    assert_eq!(symbols(&idx, "FreshThing", SymbolFilter::Types), vec!["FreshThing"]);
    assert_eq!(idx.status().files, before.files + 1);

    // Modified file.
    std::thread::sleep(Duration::from_millis(20));
    fx.write("src/new/Fresh.kt", "class Renamed {\n}\n");
    idx.update(std::slice::from_ref(&p), &[]);
    assert!(idx.wait_idle(WAIT));
    assert!(symbols(&idx, "FreshThing", SymbolFilter::Types).is_empty());
    assert_eq!(symbols(&idx, "Renamed", SymbolFilter::Types), vec!["Renamed"]);

    // Removed file and removed directory.
    std::fs::remove_file(&p).unwrap();
    std::fs::remove_dir_all(fx.root.join("src/order")).unwrap();
    idx.update(&[], &[p, fx.root.join("src/order")]);
    assert!(idx.wait_idle(WAIT));
    assert!(files(&idx, "Fresh").is_empty());
    assert!(symbols(&idx, "OrderController", SymbolFilter::All).is_empty());
    assert_eq!(idx.status().files, before.files - 2);

    // New directory (reported as a directory), excluded and outside paths are ignored.
    fx.write("lib/a/one.go", "package a\nfunc One() {}\n");
    fx.write("lib/a/two.go", "package a\nfunc Two() {}\n");
    let ignored = fx.write("node_modules/x/y.js", "function nope() {}\n");
    idx.update(&[fx.root.join("lib"), ignored, PathBuf::from("/definitely/not/here.rs")], &[]);
    assert!(idx.wait_idle(WAIT));
    assert_eq!(symbols(&idx, "One", SymbolFilter::All), vec!["One"]);
    assert_eq!(symbols(&idx, "Two", SymbolFilter::All), vec!["Two"]);
    assert!(symbols(&idx, "nope", SymbolFilter::All).is_empty());
}

#[test]
fn binary_and_huge_files_are_listed_without_symbols() {
    let fx = Fixture::new(&[("img/logo.rs", "")]);
    std::fs::write(fx.root.join("img/logo.rs"), b"fn a() {}\0\x01\x02").unwrap();
    let huge = "fn x() {}\n".repeat((MAX_SYMBOL_FILE as usize / 10) + 10);
    fx.write("big/huge.rs", &huge);
    let idx = fx.open();
    assert_eq!(files(&idx, "logo"), vec!["img/logo.rs"]);
    assert_eq!(files(&idx, "huge"), vec!["big/huge.rs"]);
    assert_eq!(idx.status().symbols, 0);
}

#[test]
fn go_to_file_finds_ignored_files_but_not_their_symbols() {
    let fx = Fixture::new(&[
        (".gitignore", ".env\n*.local.ts\ndist/\n"),
        (".env", "SECRET=1\n"),
        ("src/app.ts", "export function app() {}\n"),
        ("src/config.local.ts", "export function localOnly() {}\n"),
        ("dist/bundle.js", "function bundled() {}\n"),
    ]);
    let idx = fx.open();
    assert_eq!(files(&idx, ".env"), vec![".env"], "the reported case: a git-ignored root file");
    assert_eq!(files(&idx, "config.local"), vec!["src/config.local.ts"]);
    assert!(files(&idx, "bundle").is_empty(), "ignored directories stay out");
    assert!(symbols(&idx, "localOnly", SymbolFilter::All).is_empty(), "ignored files are listed by name only");
    assert_eq!(symbols(&idx, "app", SymbolFilter::All), vec!["app"]);

    // Watcher updates keep the distinction.
    let fresh = fx.write("src/fresh.local.ts", "export function freshLocal() {}\n");
    let bundled = fx.write("dist/more.js", "function more() {}\n");
    idx.update(&[fresh, bundled], &[]);
    assert!(idx.wait_idle(WAIT));
    assert_eq!(files(&idx, "fresh.local"), vec!["src/fresh.local.ts"]);
    assert!(symbols(&idx, "freshLocal", SymbolFilter::All).is_empty());
    assert!(files(&idx, "more.js").is_empty());

    // Nested ignore files apply to watcher updates as they do to the scan.
    fx.write("pkg/.gitignore", "gen.ts\n");
    let generated = fx.write("pkg/gen.ts", "export function generatedThing() {}\n");
    let kept = fx.write("pkg/kept.ts", "export function keptThing() {}\n");
    idx.update(&[generated, kept], &[]);
    assert!(idx.wait_idle(WAIT));
    assert_eq!(files(&idx, "pkg/gen"), vec!["pkg/gen.ts"]);
    assert!(symbols(&idx, "generatedThing", SymbolFilter::All).is_empty());
    assert_eq!(symbols(&idx, "keptThing", SymbolFilter::All), vec!["keptThing"]);
    drop(idx);

    // No longer ignored: the next scan parses it although its mtime is unchanged.
    std::fs::write(fx.root.join(".gitignore"), ".env\ndist/\n").unwrap();
    let idx = fx.open();
    assert_eq!(symbols(&idx, "localOnly", SymbolFilter::All), vec!["localOnly"]);
    assert_eq!(files(&idx, ".env"), vec![".env"]);
    drop(idx);

    // Ignored again: its symbols are dropped.
    std::fs::write(fx.root.join(".gitignore"), "*.local.ts\n").unwrap();
    let idx = fx.open();
    assert!(symbols(&idx, "localOnly", SymbolFilter::All).is_empty());
    assert_eq!(files(&idx, "bundle"), vec!["dist/bundle.js"]);
}

#[test]
fn second_window_on_same_project_shares_its_store() {
    let fx = sample();
    let a = fx.open();
    let b = fx.open();
    assert_eq!(a.status().files, b.status().files);
    assert_eq!(symbols(&b, "Order", SymbolFilter::Types)[0], "Order");
    assert_eq!(b.shared.parsed.load(Ordering::SeqCst), 0, "the open store is shared, not re-parsed in memory");
}

/// Synthetic 100k-file project. Run with:
/// `cargo test --release -p ide-index bench_large_project -- --ignored --nocapture`
#[test]
#[ignore]
fn bench_large_project() {
    use std::time::Instant;
    let n: usize = std::env::var("OMNITERM_BENCH_FILES").ok().and_then(|v| v.parse().ok()).unwrap_or(100_000);
    let fx = Fixture::new(&[]);
    let t = Instant::now();
    let words = ["order", "user", "invoice", "payment", "cart", "session", "report", "config", "event", "queue"];
    for i in 0..n {
        let w = words[i % words.len()];
        let w2 = words[(i / 10) % words.len()];
        let cap = |s: &str| format!("{}{}", s[..1].to_uppercase(), &s[1..]);
        let dir = format!("mod{}/{}/{}", i % 50, w2, i % 7);
        let (rel, text) = match i % 4 {
            0 => (
                format!("{dir}/{w}_{i}.rs"),
                format!(
                    "pub struct {C}{i} {{ id: u64 }}\nimpl {C}{i} {{\n    pub fn new() -> Self {{ Self {{ id: {i} }} }}\n    pub fn process_{w}(&self) {{}}\n}}\n",
                    C = cap(w)
                ),
            ),
            1 => (
                format!("{dir}/{C}{D}Service{i}.ts", C = cap(w), D = cap(w2)),
                format!(
                    "export class {C}{D}Service{i} {{\n  handle{C}(x: number) {{ return x; }}\n}}\n",
                    C = cap(w),
                    D = cap(w2)
                ),
            ),
            2 => (
                format!("{dir}/{w}_{i}.py"),
                format!("class {C}Model{i}:\n    def save(self):\n        pass\n", C = cap(w)),
            ),
            _ => (
                format!("{dir}/{C}Controller{i}.java", C = cap(w)),
                format!("class {C}Controller{i} {{\n  void get() {{}}\n}}\n", C = cap(w)),
            ),
        };
        fx.write(&rel, &text);
    }
    eprintln!("generated {n} files in {:?}", t.elapsed());

    let t = Instant::now();
    let idx = fx.open();
    let first = t.elapsed();
    let st = idx.status();
    eprintln!("first index: {first:?} ({} files, {} symbols)", st.files, st.symbols);
    assert_eq!(st.files as usize, n);
    drop(idx);

    let t = Instant::now();
    let idx = fx.open();
    eprintln!("re-open (cache hit): {:?}, parsed {}", t.elapsed(), idx.shared.parsed.load(Ordering::SeqCst));

    let mut times = Vec::new();
    for q in ["order", "OCo", "usrsvc", "mod3/cart", "payment_1234", "Contr", "x", "InvoiceUserService", "zzzz"] {
        for _ in 0..5 {
            let t = Instant::now();
            let r = idx.find_files(q, 50);
            times.push(t.elapsed());
            std::hint::black_box(r);
        }
    }
    let mut stimes = Vec::new();
    for q in ["OCo", "process_order", "handleCart", "save", "UserModel1", "Order.new", "q", "zzzz"] {
        for _ in 0..5 {
            let t = Instant::now();
            let r = idx.find_symbols(q, SymbolFilter::All, 50);
            stimes.push(t.elapsed());
            std::hint::black_box(r);
        }
    }
    times.sort();
    stimes.sort();
    eprintln!(
        "find_files p50 {:?} p90 {:?} max {:?}",
        times[times.len() / 2],
        times[times.len() * 9 / 10],
        times.last().unwrap()
    );
    eprintln!(
        "find_symbols p50 {:?} p90 {:?} max {:?}",
        stimes[stimes.len() / 2],
        stimes[stimes.len() * 9 / 10],
        stimes.last().unwrap()
    );
    if n >= 100_000 {
        assert!(first < Duration::from_secs(30), "first index took {first:?}");
    }
}

#[test]
fn compact_keeps_results() {
    let f = Fixture::new(&[("src/order.rs", "struct Order;\nfn place_order() {}\n"), ("b.rs", "fn b() {}\n")]);
    let idx = f.open();
    let before = (files(&idx, "order"), symbols(&idx, "Order", SymbolFilter::All));
    std::fs::remove_file(f.root.join("b.rs")).unwrap();
    idx.update(&[], &[f.root.join("b.rs")]);
    assert!(idx.wait_idle(WAIT));
    idx.compact();
    assert_eq!((files(&idx, "order"), symbols(&idx, "Order", SymbolFilter::All)), before);
    assert_eq!(idx.status().files, 1);
}

#[test]
fn synthetic_index_answers_queries() {
    let s = bench_support::SyntheticIndex::new(3_000, 4);
    assert_eq!((s.file_count(), s.symbol_count()), (3_000, 12_000));
    assert!(!s.find_files("ordcon", 20).is_empty());
    assert!(!s.find_symbols("PaySe", SymbolFilter::All, 20).is_empty());
    assert!(s.find_symbols("PaySe", SymbolFilter::Types, 20).iter().all(|m| m.kind == SymbolKind::Class));
}

#[test]
fn css_selectors_are_found_by_exact_name() {
    let f = Fixture::new(&[
        ("web/a.css", ".card { --gap: 1px }\n.cardigan {}\n"),
        ("web/b.scss", ".list { .card { } }\n"),
        ("web/index.html", "<style>.card{}</style>\n<div class=\"card\"></div>\n"),
    ]);
    let idx = f.open();
    let found: Vec<(String, u32)> = idx
        .symbols_named(".card", Some(SymbolKind::Class), 10)
        .into_iter()
        .map(|m| (m.rel_path, m.range.start.line))
        .collect();
    assert_eq!(found, vec![("web/a.css".into(), 0), ("web/b.scss".into(), 0), ("web/index.html".into(), 0)]);
    assert_eq!(idx.symbols_named("--gap", None, 10).len(), 1);
    assert!(idx.symbols_named(".card", Some(SymbolKind::Field), 10).is_empty());
}

#[test]
fn symbols_named_within_keeps_out_of_root_matches_from_evicting_a_root() {
    let f = Fixture::new(&[
        ("a/w.rs", "struct Decoder;\nstruct Decoder;\n"),
        ("b/x.rs", "struct Decoder;\nstruct Decoder;\nstruct Decoder;\n"),
        ("dep/b.rs", "struct Decoder;\n"),
    ]);
    let idx = f.open();
    let own = f.root.join("a");
    let dep = f.root.join("dep");
    // Unfiltered, the cap fills in rel-path order — own root, then the out-of-root
    // content root b/ — so dep/ is evicted before the caller's root filter runs.
    let unfiltered = idx.symbols_named("Decoder", None, 3);
    let unfiltered: Vec<&str> = unfiltered.iter().map(|m| m.rel_path.as_ref()).collect();
    assert_eq!(unfiltered, vec!["a/w.rs", "a/w.rs", "b/x.rs"]);
    let found: Vec<String> =
        idx.symbols_named_within("Decoder", None, &[own, dep], 3).into_iter().map(|m| m.rel_path).collect();
    assert_eq!(found, vec!["a/w.rs".to_string(), "a/w.rs".to_string(), "dep/b.rs".to_string()]);
    assert!(idx.symbols_named_within("Decoder", None, &[f.root.join("none")], 3).is_empty());
}

#[test]
fn content_roots_and_excludes_change_without_reopening() {
    let fx = Fixture::new(&[("src/main.rs", "fn alpha() {}\n"), ("src/gen/out.rs", "fn generated() {}\n")]);
    let shared = fx._dir.path().join("shared-lib");
    std::fs::create_dir_all(shared.join("src")).unwrap();
    std::fs::write(shared.join("src/lib.rs"), "fn gamma() {}\n").unwrap();
    let idx = fx.open();
    assert!(files(&idx, "lib.rs").is_empty());

    let excludes = vec!["**/node_modules".to_owned(), "**/target".to_owned()];
    assert!(idx.set_scope(vec![shared.clone()], excludes.clone()));
    assert!(!idx.set_scope(vec![shared.clone()], excludes.clone()), "unchanged scope");
    assert!(idx.wait_idle(WAIT));
    assert_eq!(files(&idx, "lib.rs"), ["shared-lib/src/lib.rs"]);
    let gamma = &idx.find_symbols("gamma", SymbolFilter::All, 5)[0];
    assert_eq!(gamma.path, dunce::canonicalize(shared.join("src/lib.rs")).unwrap());

    // Files created in a content root are picked up incrementally.
    std::fs::write(shared.join("src/more.rs"), "fn delta() {}\n").unwrap();
    idx.update(&[shared.join("src/more.rs")], &[]);
    assert!(idx.wait_idle(WAIT));
    assert_eq!(symbols(&idx, "delta", SymbolFilter::All), ["delta"]);

    // A new exclude drops what it matches; removing the root drops its files.
    let mut more = excludes.clone();
    more.push("gen".into());
    idx.set_scope(Vec::new(), more);
    assert!(idx.wait_idle(WAIT));
    assert!(files(&idx, "out.rs").is_empty());
    assert!(files(&idx, "lib.rs").is_empty());
    assert_eq!(idx.status().files, 1);
    drop(idx);

    // Extra roots are not persisted: reopening without them lists only the project.
    let idx = fx.open();
    assert!(symbols(&idx, "gamma", SymbolFilter::All).is_empty());
}

#[test]
fn stopping_a_scope_change_keeps_only_in_scope_results() {
    let fx = Fixture::new(&[("src/main.rs", "fn alpha() {}"), ("dist/bundle.js", "function bundle() {}")]);
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let requested = stop.clone();
    let idx = fx.open_with(Arc::new(move |e: IdeEvent| {
        if let IdeEvent::IndexState { task: Some(id), .. } = e
            && requested.swap(false, Ordering::SeqCst)
        {
            assert!(ide_core::task::cancel(id));
        }
    }));
    assert_eq!(idx.status().files, 2);
    stop.store(true, Ordering::SeqCst);
    fx.write("src/new.rs", "fn new() {}");
    idx.set_scope(Vec::new(), vec!["/dist".into()]);
    assert!(idx.wait_idle(WAIT));
    assert!(!stop.load(Ordering::SeqCst));
    assert_eq!(files(&idx, "main.rs"), ["src/main.rs"]);
    assert!(files(&idx, "bundle.js").is_empty());
    assert!(files(&idx, "new.rs").is_empty());
}

#[test]
fn file_type_changes_reparse_affected_files() {
    let fx = Fixture::new(&[("src/main.rs", "fn alpha() {}\n"), ("src/legacy.inc", "fn beta() {}\n")]);
    let languages = Arc::new(LanguageRegistry::load(None).unwrap());
    let idx = ProjectIndex::open(
        &fx.root,
        &fx.cache,
        Vec::new(),
        Vec::new(),
        languages.clone(),
        Arc::new(Syntax::new()),
        Arc::new(NullSink),
    )
    .unwrap();
    assert!(idx.wait_idle(WAIT));
    assert!(symbols(&idx, "beta", SymbolFilter::All).is_empty(), "plain text has no symbols");
    let parsed = idx.shared.parsed.load(Ordering::SeqCst);

    let before = Arc::new(languages.snapshot());
    let mut ft = ide_language::FileTypes::default();
    ft.associations.insert(
        "rust".into(),
        ide_core::settings::FileTypeAssociation { patterns: vec!["*.inc".into()], ..Default::default() },
    );
    assert!(languages.set_file_types(ft));
    idx.languages_changed(before);
    assert!(idx.wait_idle(WAIT));
    assert_eq!(symbols(&idx, "beta", SymbolFilter::All), ["beta"]);
    assert_eq!(idx.shared.parsed.load(Ordering::SeqCst), parsed + 1, "only the affected file is re-parsed");
}

#[test]
fn unindexed_index_never_scans_or_persists() {
    let fx = Fixture::new(&[("a.rs", "fn alpha() {}\n")]);
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink: SharedSink = {
        let events = events.clone();
        Arc::new(move |e: IdeEvent| events.lock().push(e))
    };
    let languages = Arc::new(LanguageRegistry::load(None).unwrap());
    let idx = ProjectIndex::unindexed(&fx.root, languages, Arc::new(Syntax::new()), sink).unwrap();
    assert!(idx.wait_idle(WAIT));
    let st = idx.status();
    assert!(!st.indexing);
    assert_eq!(st.files, 0);
    assert!(files(&idx, "a").is_empty());
    // A live exclusion edit, watcher event or explicit retry must not start a disabled index.
    idx.set_scope(Vec::new(), ide_core::settings::IndexSettings::default().exclude);
    idx.update(&[fx.root.join("a.rs")], &[]);
    idx.ignore_rules_changed(std::slice::from_ref(&fx.root));
    idx.reindex();
    assert!(idx.wait_idle(WAIT));
    assert_eq!(idx.status().files, 0);
    idx.mark_recent(&fx.root.join("a.rs"));
    assert!(idx.wait_idle(WAIT));
    assert_eq!(idx.recent_files(), vec![fx.root.join("a.rs")]);
    assert!(!fx.cache.exists());
    assert!(!events.lock().iter().any(|e| matches!(e, IdeEvent::Task { .. })), "no indexing task");
}

#[test]
fn generated_paths_stay_excluded_when_a_nested_ignore_file_changes() {
    let fx = Fixture::new(&[
        ("packages/web/node_modules/dependency/index.ts", "export class Dependency {}"),
        ("crate/target/debug/generated.rs", "fn generated() {}"),
        ("dist/assets/app.js", "function bundled() {}"),
        ("src/build/real.ts", "export class Real {}"),
        ("src/bin/main.rs", "fn main() {}"),
        (".cargo/config.toml", ""),
    ]);
    let idx = ProjectIndex::open(
        &fx.root,
        &fx.cache,
        Vec::new(),
        ide_core::settings::IndexSettings::default().exclude,
        Arc::new(LanguageRegistry::load(None).unwrap()),
        Arc::new(Syntax::new()),
        Arc::new(NullSink),
    )
    .unwrap();
    assert!(idx.wait_idle(WAIT));
    assert_eq!(idx.status().files, 3);
    for dir in ["packages/web/node_modules/dependency", "crate/target/debug", "dist/assets"] {
        let changed = fx.write(&format!("{dir}/.gitignore"), "ignored.txt\n");
        idx.ignore_rules_changed(&[fx.root.join(dir)]);
        idx.update(&[changed], &[]);
    }
    assert!(idx.wait_idle(WAIT));
    assert_eq!(idx.status().files, 3, "a subtree scan must not bypass an excluded ancestor");
    assert_eq!(files(&idx, "real.ts"), ["src/build/real.ts"]);
    assert_eq!(files(&idx, "main.rs"), ["src/bin/main.rs"]);
    assert_eq!(files(&idx, "config.toml"), [".cargo/config.toml"]);
}

#[test]
fn workspace_scope_excludes_state_from_scans_updates_and_cached_results() {
    let fx = Fixture::new(&[(".omniterm/workspace.json", "{}"), ("internal.rs", "fn hidden() {}")]);
    // Simulate a cache produced before the settings root was excluded.
    let old = fx.open();
    old.mark_recent(&fx.root.join("internal.rs"));
    assert!(old.wait_idle(WAIT));
    drop(old);
    let member = fx.root.join("member");
    std::fs::create_dir_all(&member).unwrap();
    std::fs::write(member.join("visible.rs"), "fn visible() {}").unwrap();
    let idx = ProjectIndex::open(
        &fx.root,
        &fx.cache,
        crate::IndexRoots { include_root: false, folders: vec![member.clone()] },
        Vec::new(),
        Arc::new(LanguageRegistry::load(None).unwrap()),
        Arc::new(Syntax::new()),
        Arc::new(NullSink),
    )
    .unwrap();
    assert!(idx.wait_idle(WAIT));
    assert!(idx.find_files("internal", 100).is_empty());
    assert!(idx.find_files("workspace.json", 100).is_empty());
    assert!(idx.recent_files().is_empty());
    assert_eq!(idx.find_files("visible", 100).len(), 1);
    idx.update(&[fx.root.join("internal.rs"), fx.root.join(".omniterm/workspace.json")], &[]);
    assert!(idx.wait_idle(WAIT));
    assert!(symbols(&idx, "hidden", SymbolFilter::All).is_empty());
    assert_eq!(symbols(&idx, "visible", SymbolFilter::All), ["visible"]);
    idx.set_scope(crate::IndexRoots { include_root: false, folders: Vec::new() }, Vec::new());
    assert!(idx.wait_idle(WAIT));
    assert!(idx.find_files("", 100).is_empty());
}

#[test]
fn plugin_inventory_respects_excludes_and_symbols_require_matching_text() {
    let java = "package demo; interface UserMapper { void find(); }";
    let f = Fixture::new(&[
        ("src/UserMapper.java", java),
        ("src/mapper.xml", "<mapper/>"),
        ("target/Generated.java", "class Generated {}"),
        ("other.txt", "ignored"),
    ]);
    let index = f.open();
    let paths = index.files_with_extensions(&["java".into(), "xml".into()], 100);
    assert_eq!(paths.len(), 2);
    assert!(paths.iter().all(|p| p.starts_with(f.root.join("src"))));
    assert_eq!(index.files_with_extensions(&["java".into(), "xml".into()], 1).len(), 1);
    let path = f.root.join("src/UserMapper.java");
    let symbols = index.symbols_for_text(&path, java).unwrap();
    assert!(symbols.iter().any(|s| s.name == "find"));
    assert!(index.symbols_for_text(&path, &java.replace("find", "renamed")).is_none());
}

#[test]
fn symbol_search_can_stop_during_scanning_and_lock_waits() {
    use std::sync::atomic::AtomicUsize;
    let fx = sample();
    let idx = fx.open();
    let calls = AtomicUsize::new(0);
    let stopped = || calls.fetch_add(1, Ordering::Relaxed) >= 5;
    assert!(idx.find_symbols_until("a", SymbolFilter::All, 20, &|_| true, &stopped).is_none());
    assert!(calls.load(Ordering::Relaxed) > 5);
    for recent in [false, true] {
        let _data = (!recent).then(|| idx.shared.data.write());
        let _recent = recent.then(|| idx.shared.recent.lock());
        let deadline = std::time::Instant::now() + Duration::from_millis(10);
        assert!(
            idx.find_symbols_until("a", SymbolFilter::All, 20, &|_| true, &|| std::time::Instant::now() >= deadline)
                .is_none()
        );
    }
}

#[test]
fn scoped_symbol_search_preserves_fuzzy_ranking_within_allowed_paths() {
    let fx = sample();
    let idx = fx.open();
    let allowed = fx.root.join("src/order");
    let symbols =
        idx.find_symbols_until("OCo", SymbolFilter::All, 1, &|path| path.starts_with(&allowed), &|| false).unwrap();
    assert_eq!(symbols.len(), 1);
    assert_eq!(symbols[0].name, "OrderController");
    assert!(
        idx.find_symbols_until("OtherCollection", SymbolFilter::All, 1, &|path| path.starts_with(&allowed), &|| false)
            .unwrap()
            .is_empty()
    );
}

#[cfg(unix)]
#[test]
fn incremental_symbols_resolve_symlink_ancestors_before_scope_checks() {
    let fx = Fixture::new(&[("src/inside.rs", "fn inside_symbol() {}\n")]);
    let outside = fx._dir.path().join("outside");
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(outside.join("secret.rs"), "fn secret_symbol() {}\n").unwrap();
    std::os::unix::fs::symlink(&outside, fx.root.join("escape")).unwrap();
    std::os::unix::fs::symlink(fx.root.join("src"), fx.root.join("alias")).unwrap();
    let idx = fx.open();
    idx.update(&[fx.root.join("escape/secret.rs"), fx.root.join("alias/inside.rs")], &[]);
    assert!(idx.wait_idle(WAIT));
    assert!(symbols(&idx, "secret_symbol", SymbolFilter::All).is_empty());
    let inside = idx.find_symbols("inside_symbol", SymbolFilter::All, 10);
    assert_eq!(inside.len(), 1);
    assert_eq!(inside[0].path.0, fx.root.join("src/inside.rs"));
}

#[cfg(unix)]
#[test]
fn persisted_symbols_do_not_load_through_escaping_symlink_ancestors() {
    let fx = Fixture::new(&[("src/old.rs", "fn old_symbol() {}\n")]);
    drop(fx.open());
    let outside = fx._dir.path().join("outside");
    std::fs::rename(fx.root.join("src"), &outside).unwrap();
    std::os::unix::fs::symlink(outside, fx.root.join("src")).unwrap();
    let initial = Arc::new(Mutex::new(Vec::new()));
    let events = initial.clone();
    let sink: SharedSink = Arc::new(move |event: IdeEvent| {
        if let IdeEvent::IndexState { symbols, .. } = event {
            events.lock().push(symbols);
        }
    });
    let languages = Arc::new(LanguageRegistry::load(None).unwrap());
    let idx = ProjectIndex::open(&fx.root, &fx.cache, Vec::new(), Vec::new(), languages, Arc::new(Syntax::new()), sink)
        .unwrap();
    assert!(idx.wait_idle(WAIT));
    assert!(symbols(&idx, "old_symbol", SymbolFilter::All).is_empty());
    assert_eq!(initial.lock()[0], 0, "unsafe cached symbols must never be published");
}

#[test]
fn rule_changes_refresh_only_the_affected_index_subtree() {
    for (rule, subtree) in [(".git/info/exclude", ""), ("sub/.gitignore", "sub"), ("sub/.ignore", "sub")] {
        let fx = Fixture::new(&[
            (".git/HEAD", "ref: refs/heads/main\n"),
            ("sub/generated/file.ts", "export function generated() {}\n"),
            ("sub/local.ts", "export function localOnly() {}\n"),
            ("other/keep.ts", "export function keep() {}\n"),
        ]);
        fx.write(rule, "");
        let idx = fx.open();
        assert_eq!(files(&idx, "file.ts"), ["sub/generated/file.ts"]);
        fx.write(rule, "generated/\nlocal.ts\n");
        let dirs = [fx.root.join(subtree)];
        idx.ignore_rules_changed(&dirs);
        assert!(idx.wait_idle(WAIT));
        assert!(files(&idx, "file.ts").is_empty(), "{rule}: ignored directory remained indexed");
        assert_eq!(files(&idx, "local.ts"), ["sub/local.ts"]);
        assert!(symbols(&idx, "localOnly", SymbolFilter::All).is_empty());
        assert_eq!(files(&idx, "keep.ts"), ["other/keep.ts"]);

        fx.write(rule, "");
        idx.ignore_rules_changed(&dirs);
        assert!(idx.wait_idle(WAIT));
        assert_eq!(files(&idx, "file.ts"), ["sub/generated/file.ts"]);
        assert_eq!(symbols(&idx, "localOnly", SymbolFilter::All), ["localOnly"]);
        // The cached root matcher must also follow the rules for later watcher updates.
        let fresh = fx.write("sub/generated/new.ts", "export function fresh() {}\n");
        idx.update(&[fresh], &[]);
        assert!(idx.wait_idle(WAIT));
        assert_eq!(files(&idx, "new.ts"), ["sub/generated/new.ts"]);
    }
}

#[test]
fn repository_rule_changes_refresh_members_of_an_unindexed_container() {
    let fx = Fixture::new(&[
        (".git/HEAD", "ref: refs/heads/main\n"),
        (".git/info/exclude", ""),
        ("member/generated/item.txt", "x"),
    ]);
    let idx = ProjectIndex::open(
        &fx.root,
        &fx.cache,
        IndexRoots { include_root: false, folders: vec![fx.root.join("member")] },
        vec![],
        Arc::new(LanguageRegistry::load(None).unwrap()),
        Arc::new(Syntax::new()),
        Arc::new(NullSink),
    )
    .unwrap();
    assert!(idx.wait_idle(WAIT));
    assert_eq!(files(&idx, "item.txt"), ["member/generated/item.txt"]);
    fx.write(".git/info/exclude", "generated/\n");
    idx.ignore_rules_changed(std::slice::from_ref(&fx.root));
    assert!(idx.wait_idle(WAIT));
    assert!(files(&idx, "item.txt").is_empty());
    fx.write(".git/info/exclude", "");
    idx.ignore_rules_changed(std::slice::from_ref(&fx.root));
    assert!(idx.wait_idle(WAIT));
    assert_eq!(files(&idx, "item.txt"), ["member/generated/item.txt"]);
}

fn open_options(fx: &Fixture, options: IndexOptions) -> Arc<ProjectIndex> {
    ProjectIndex::open_with(
        &fx.root,
        &fx.cache,
        Vec::new(),
        vec!["**/node_modules".into(), "**/target".into()],
        Arc::new(LanguageRegistry::load(None).unwrap()),
        Arc::new(Syntax::new()),
        Arc::new(NullSink),
        options,
    )
    .unwrap()
}

#[test]
fn symbols_are_extracted_only_for_the_configured_languages() {
    let fx = sample();
    let rust_only =
        IndexOptions { symbol_languages: Some(BTreeSet::from(["rust".to_owned()])), threads: 1, ..Default::default() };
    let idx = open_options(&fx, rust_only);
    assert!(idx.wait_idle(WAIT), "indexing did not finish");
    assert_eq!(symbols(&idx, "Config", SymbolFilter::Types), ["Config"]);
    assert!(symbols(&idx, "OrderController", SymbolFilter::All).is_empty());
    assert!(symbols(&idx, "OtherCollection", SymbolFilter::All).is_empty());
    // Every file stays listed for Go to File.
    assert_eq!(files(&idx, "OrderController"), ["src/order/OrderController.java"]);
    assert_eq!(idx.status().files, 8);
    drop(idx);

    // A different language list must not reuse the cached (symbol-less) records.
    let idx = open_options(&fx, IndexOptions::default());
    assert!(idx.wait_idle(WAIT), "indexing did not finish");
    assert_eq!(symbols(&idx, "OrderController", SymbolFilter::Types), ["OrderController"]);
}

#[test]
fn the_first_scan_waits_for_its_delay_and_closing_ends_the_wait() {
    let fx = sample();
    let idx = open_options(&fx, IndexOptions { scan_delay: Duration::from_secs(600), ..Default::default() });
    assert!(!idx.wait_idle(Duration::from_millis(300)), "the scan started before its delay");
    assert!(idx.status().indexing);
    assert_eq!(idx.status().files, 0);
    let closing = std::time::Instant::now();
    drop(idx);
    assert!(closing.elapsed() < Duration::from_secs(10), "closing waited for the scan delay");
}

#[test]
fn stop_scan_during_startup_keeps_cached_results_until_an_explicit_retry() {
    let fx = sample();
    drop(fx.open());
    fx.write("src/Later.kt", "class LaterThing {}\n");
    let (tx, rx) = std::sync::mpsc::channel();
    let sink: SharedSink = Arc::new(move |e: IdeEvent| {
        if let IdeEvent::Task { id, done, fraction, cancellable, .. } = e {
            tx.send((id, done, fraction, cancellable)).unwrap();
        }
    });
    let idx = ProjectIndex::open_with(
        &fx.root,
        &fx.cache,
        Vec::new(),
        vec!["**/node_modules".into(), "**/target".into()],
        Arc::new(LanguageRegistry::load(None).unwrap()),
        Arc::new(Syntax::new()),
        sink,
        IndexOptions { held: true, scan_delay: Duration::from_secs(600), ..Default::default() },
    )
    .unwrap();
    assert!(idx.wait_idle(WAIT));
    assert!(rx.try_recv().is_err(), "no scan before consent");

    idx.release();
    let deadline = Duration::from_secs(5);
    let (task, done, _, cancellable) = rx.recv_timeout(deadline).expect("cancellable during startup");
    assert!(!done && cancellable);
    assert!(!idx.wait_idle(Duration::from_millis(100)));
    assert!(ide_core::task::cancel(task));
    assert!(idx.wait_idle(deadline), "stop wakes the delayed scan");
    assert_eq!(rx.recv_timeout(deadline).unwrap(), (task, true, None, false));
    assert!(!idx.status().indexing);
    assert_eq!(idx.status().files, 8, "cached results stay available");
    assert!(files(&idx, "Later.kt").is_empty());

    idx.release(); // A routine project sync must not resume a stopped scan.
    assert!(idx.wait_idle(deadline));
    assert!(rx.try_recv().is_err());
    idx.reindex();
    let (next, ..) = rx.recv_timeout(deadline).unwrap();
    assert_ne!(next, task);
    assert!(!ide_core::task::cancel(task), "a stale Stop cannot cancel the retry");
    assert!(idx.wait_idle(WAIT));
    assert_eq!(files(&idx, "Later.kt"), ["src/Later.kt"]);
}

#[test]
fn stop_immediately_after_release_is_not_reset_by_the_first_scan() {
    let fx = sample();
    let options = IndexOptions { held: true, scan_delay: Duration::from_secs(600), ..Default::default() };
    let idx = open_options(&fx, options);
    assert!(idx.wait_idle(WAIT));
    idx.release();
    idx.cancel_scan();
    assert!(idx.wait_idle(Duration::from_secs(5)), "startup lost the stop request");
    assert!(!idx.status().indexing);
    assert_eq!(idx.status().files, 0);
}

#[test]
fn half_the_cores_is_at_least_one_thread() {
    assert!(IndexOptions::half_the_cores() >= 1);
}

#[test]
fn a_held_index_reads_nothing_until_it_is_released() {
    let fx = sample();
    let idx = open_options(&fx, IndexOptions { held: true, threads: 1, ..Default::default() });
    // Held: idle at once, nothing listed, changes are not queued.
    assert!(idx.wait_idle(Duration::from_millis(500)), "a held index must report idle");
    assert!(idx.is_held());
    assert!(!idx.status().indexing);
    assert_eq!(idx.status().files, 0);
    idx.update(&[fx.root.join("src/order/OrderController.java")], &[]);
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(idx.status().files, 0, "a held index parsed a changed file");

    idx.release();
    assert!(!idx.is_held());
    assert!(idx.wait_idle(WAIT), "indexing did not finish after the release");
    assert_eq!(idx.status().files, 8);
    assert_eq!(files(&idx, "OrderController"), ["src/order/OrderController.java"]);
    // A second release is a no-op.
    idx.release();
    assert!(idx.wait_idle(WAIT));
}

#[test]
fn a_held_index_with_a_recent_file_is_idle_and_scans_before_idle_after_the_release() {
    let fx = sample();
    let idx = open_options(&fx, IndexOptions { held: true, threads: 1, ..Default::default() });
    // Opening a file while held queues `SaveRecent`, which only runs after the release.
    idx.mark_recent(&fx.root.join("src/order/OrderController.java"));
    assert!(idx.wait_idle(Duration::from_millis(500)), "a held index with a queued recent file must report idle");

    idx.release();
    // No sleep: idle right after the release must mean the scan already ran.
    assert!(idx.wait_idle(WAIT), "indexing did not finish after the release");
    assert_eq!(idx.status().files, 8, "wait_idle returned before the scan");
}

#[test]
fn closing_a_held_index_does_not_wait_for_a_release() {
    let fx = sample();
    let idx = open_options(&fx, IndexOptions { held: true, ..Default::default() });
    let closing = std::time::Instant::now();
    drop(idx);
    assert!(closing.elapsed() < Duration::from_secs(5), "closing waited for a release");
}

#[test]
fn a_cancelled_scan_stops_and_index_project_finishes_it_later() {
    let fx = sample();
    let cancelled = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let sink: SharedSink = {
        let cancelled = cancelled.clone();
        // The user presses Cancel on the first scan's task as soon as it shows up.
        Arc::new(move |e: IdeEvent| {
            if let IdeEvent::Task { id, cancellable: true, done: false, .. } = e
                && !cancelled.swap(true, Ordering::SeqCst)
            {
                assert!(ide_core::task::cancel(id), "the indexing task is cancellable");
            }
        })
    };
    let idx = fx.open_with(sink);
    assert!(cancelled.load(Ordering::SeqCst));
    assert!(!idx.status().indexing, "a cancelled scan ends the indexing state");
    assert_eq!(idx.status().files, 0, "the cancelled scan stopped before indexing anything");

    // The watcher's updates still apply after a cancelled scan.
    let added = fx.write("src/Added.kt", "class AddedLater {}\n");
    idx.update(&[added], &[]);
    assert!(idx.wait_idle(WAIT));
    assert_eq!(symbols(&idx, "AddedLater", SymbolFilter::Types), vec!["AddedLater"]);

    idx.reindex();
    assert!(idx.wait_idle(WAIT));
    assert_eq!(idx.status().files, 9, "Index Project scans what the cancelled scan skipped");
}

#[test]
fn cancel_scan_while_idle_does_not_block_the_next_scan() {
    let fx = sample();
    let idx = fx.open();
    // Nothing runs: cancelling is a no-op and does not block the next scan.
    idx.cancel_scan();
    fx.write("src/Later.kt", "class LaterThing {}\n");
    idx.reindex();
    assert!(idx.wait_idle(WAIT));
    assert_eq!(symbols(&idx, "LaterThing", SymbolFilter::Types), vec!["LaterThing"]);
}

/// Regression: a workspace container indexes only folders outside its root, and those were never
/// persisted, so every start parsed every file of the workspace again (45 s at half the cores).
#[test]
fn a_container_reuses_its_projects_symbols_on_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(dir.path()).unwrap();
    let (container, project, cache) = (base.join("container"), base.join("project"), base.join("cache"));
    std::fs::create_dir_all(&container).unwrap();
    std::fs::create_dir_all(project.join("src")).unwrap();
    std::fs::write(project.join("src/main.rs"), "fn alpha() {}\n").unwrap();
    std::fs::write(project.join("src/lib.rs"), "fn beta() {}\n").unwrap();
    let open = || {
        let roots = IndexRoots { include_root: false, folders: vec![project.clone()] };
        let languages = Arc::new(LanguageRegistry::load(None).unwrap());
        let idx = ProjectIndex::open(
            &container,
            &cache,
            roots,
            Vec::new(),
            languages,
            Arc::new(Syntax::new()),
            Arc::new(NullSink),
        )
        .unwrap();
        assert!(idx.wait_idle(WAIT), "indexing did not finish");
        idx
    };
    {
        let idx = open();
        assert_eq!(idx.shared.parsed.load(Ordering::SeqCst), 2);
        idx.mark_recent(&project.join("src/lib.rs"));
        assert!(idx.wait_idle(WAIT));
    }
    let idx = open();
    assert_eq!(idx.shared.parsed.load(Ordering::SeqCst), 0, "the project's files come from the cache");
    assert_eq!(symbols(&idx, "beta", SymbolFilter::All), ["beta"]);
    assert_eq!(files(&idx, "main.rs"), ["project/src/main.rs"]);
    assert_eq!(idx.recent_files(), vec![project.join("src/lib.rs")]);
}

/// Opens `root` as the IDE does: its own store named by [`folder_key`] under `index_dir`, and a
/// store per folder of `roots` outside it, in the same directory.
fn open_shared(index_dir: &Path, root: &Path, roots: IndexRoots) -> Arc<ProjectIndex> {
    let idx = ProjectIndex::open_with(
        root,
        &index_dir.join(folder_key(root)),
        roots,
        Vec::new(),
        Arc::new(LanguageRegistry::load(None).unwrap()),
        Arc::new(Syntax::new()),
        Arc::new(NullSink),
        IndexOptions { folder_stores: Some(index_dir.to_owned()), ..Default::default() },
    )
    .unwrap();
    assert!(idx.wait_idle(WAIT), "indexing did not finish");
    idx
}

fn parsed(idx: &ProjectIndex) -> usize {
    idx.shared.parsed.load(Ordering::SeqCst)
}

fn members(folders: &[&PathBuf]) -> IndexRoots {
    IndexRoots { include_root: false, folders: folders.iter().map(|f| (*f).clone()).collect() }
}

/// Folders `x`, `y` and `z` under a temporary base, each with `src/lib.rs` defining `alpha`,
/// `beta` and `gamma`, and the workspace containers `a` and `b`.
struct Shared3 {
    _dir: tempfile::TempDir,
    index: PathBuf,
    x: PathBuf,
    y: PathBuf,
    z: PathBuf,
    a: PathBuf,
    b: PathBuf,
}

fn shared3() -> Shared3 {
    let dir = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(dir.path()).unwrap();
    let (x, y, z) = (base.join("x"), base.join("y"), base.join("z"));
    for (folder, name) in [(&x, "alpha"), (&y, "beta"), (&z, "gamma")] {
        std::fs::create_dir_all(folder.join("src")).unwrap();
        std::fs::write(folder.join("src/lib.rs"), format!("fn {name}() {{}}\n")).unwrap();
    }
    let (a, b) = (base.join("workspaces/a"), base.join("workspaces/b"));
    std::fs::create_dir_all(&a).unwrap();
    std::fs::create_dir_all(&b).unwrap();
    Shared3 { index: base.join("index"), _dir: dir, x, y, z, a, b }
}

#[test]
fn workspaces_sharing_a_folder_share_its_index() {
    let s = shared3();
    {
        let alone = open_shared(&s.index, &s.x, Vec::new().into());
        assert_eq!(parsed(&alone), 1);
    }
    {
        let a = open_shared(&s.index, &s.a, members(&[&s.x, &s.y]));
        assert_eq!(parsed(&a), 1, "x comes from its index as a folder opened alone; only y is parsed");
        assert_eq!(symbols(&a, "alpha", SymbolFilter::All), ["alpha"]);
        assert_eq!(files(&a, "lib.rs").len(), 2);
    }
    let b = open_shared(&s.index, &s.b, members(&[&s.x, &s.z]));
    assert_eq!(parsed(&b), 1, "x comes from workspace a's index; only z is parsed");
    // Open at the same time (two windows): the stores are shared, not left to memory only.
    let a = open_shared(&s.index, &s.a, members(&[&s.x, &s.y]));
    assert_eq!(parsed(&a), 0);
    std::fs::write(s.x.join("src/lib.rs"), "fn alpha_two() {}\n").unwrap();
    b.update(&[s.x.join("src/lib.rs")], &[]);
    assert!(b.wait_idle(WAIT));
    drop((a, b));
    let alone = open_shared(&s.index, &s.x, Vec::new().into());
    assert_eq!(parsed(&alone), 0, "the change indexed in workspace b reached the folder's own index");
    assert_eq!(symbols(&alone, "alpha_two", SymbolFilter::All), ["alpha_two"]);
}

#[test]
fn a_folder_joining_a_workspace_brings_its_index() {
    let s = shared3();
    drop(open_shared(&s.index, &s.x, Vec::new().into()));
    let a = open_shared(&s.index, &s.a, members(&[&s.y]));
    assert_eq!(parsed(&a), 1);
    assert!(symbols(&a, "alpha", SymbolFilter::All).is_empty());
    assert!(a.set_scope(members(&[&s.y, &s.x]), Vec::new()));
    assert!(a.wait_idle(WAIT));
    assert_eq!(parsed(&a), 1, "x's records come from its store");
    assert_eq!(symbols(&a, "alpha", SymbolFilter::All), ["alpha"]);
    // Leaving and coming back reads its store again: its files left memory meanwhile.
    a.set_scope(members(&[&s.y]), Vec::new());
    assert!(a.wait_idle(WAIT));
    assert!(symbols(&a, "alpha", SymbolFilter::All).is_empty());
    a.set_scope(members(&[&s.y, &s.x]), Vec::new());
    assert!(a.wait_idle(WAIT));
    assert_eq!(parsed(&a), 1);
    assert_eq!(symbols(&a, "alpha", SymbolFilter::All), ["alpha"]);
}

/// Upgrade: a container's own store held its members' files by absolute path. They move to the
/// members' stores without being parsed again; Recent Files stays with the container.
#[test]
fn an_upgraded_container_moves_its_members_records_to_their_own_stores() {
    let s = shared3();
    {
        let old = ProjectIndex::open(
            &s.a,
            &s.index.join(folder_key(&s.a)),
            members(&[&s.x]),
            Vec::new(),
            Arc::new(LanguageRegistry::load(None).unwrap()),
            Arc::new(Syntax::new()),
            Arc::new(NullSink),
        )
        .unwrap();
        assert!(old.wait_idle(WAIT));
        assert_eq!(parsed(&old), 1);
        old.mark_recent(&s.x.join("src/lib.rs"));
        assert!(old.wait_idle(WAIT));
    }
    {
        let a = open_shared(&s.index, &s.a, members(&[&s.x]));
        assert_eq!(parsed(&a), 0, "the upgrade parses nothing again");
        assert_eq!(a.recent_files(), [s.x.join("src/lib.rs")]);
    }
    let alone = open_shared(&s.index, &s.x, Vec::new().into());
    assert_eq!(parsed(&alone), 0, "the member's records moved to its own store");
    assert_eq!(symbols(&alone, "alpha", SymbolFilter::All), ["alpha"]);
    let a = open_shared(&s.index, &s.a, members(&[&s.x]));
    assert_eq!(parsed(&a), 0);
}
