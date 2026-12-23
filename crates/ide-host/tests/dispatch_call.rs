//! Running commands for a client that is not the stdio peer, and saving without overwriting a
//! change on disk that client may not have heard of.

use ide_core::NullSink;
use ide_core::error::ErrorKind;
use ide_host::rpc::{ChannelEmit, Dispatcher};
use ide_host::{Host, HostConfig, ops};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;

fn host(tmp: &Path) -> (Arc<Host>, PathBuf) {
    let root = dunce::canonicalize(tmp).unwrap().join("project");
    std::fs::create_dir_all(root.join("src")).unwrap();
    std::fs::write(root.join("src/main.py"), "print('needle')\n").unwrap();
    let host = Arc::new(Host::new(HostConfig {
        config_dir: tmp.join("config"),
        data_dir: tmp.join("data"),
        local_data_dir: tmp.join("data"),
        languages: Arc::new(ide_language::LanguageRegistry::load(None).unwrap()),
        syntax: Arc::default(),
        sink_for: Box::new(|_| Arc::new(NullSink)),
        owner: |w| w,
        runtime: tokio::runtime::Handle::current(),
        project_environment: false,
    }));
    host.trust.decide(&root, true, false).unwrap();
    (host, root)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_direct_call_streams_to_its_own_emitter() {
    let tmp = tempfile::tempdir().unwrap();
    let (host, root) = host(tmp.path());
    let opening = host.clone();
    tokio::task::spawn_blocking(move || opening.open_project("main", &root)).await.unwrap().unwrap();
    let dispatcher = Dispatcher::standard();
    let seen: Arc<Mutex<Vec<(u64, Value)>>> = Arc::default();
    let sink = seen.clone();
    let emit: ChannelEmit = Arc::new(move |id, data| sink.lock().push((id, data)));

    let query = json!({ "pattern": "needle", "isRegex": false, "caseSensitive": false, "wholeWord": false,
        "include": [], "exclude": [], "scope": { "kind": "project" }, "maxMatches": 0 });
    let args = json!({ "request": 7, "query": query, "onEvent": { "$channel": 41 } });
    let call = dispatcher.call(host.clone(), "main".into(), "search_start", args, emit.clone()).unwrap();
    call.await.unwrap();

    let seen = seen.lock();
    assert!(seen.iter().all(|(id, _)| *id == 41));
    assert!(seen.iter().any(|(_, data)| data["type"] == "file" && data["file"]["relPath"] == "src/main.py"));
    assert!(dispatcher.call(host, "main".into(), "no_such_command", json!({}), emit).is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_save_is_refused_when_the_file_changed_under_the_buffer() {
    let tmp = tempfile::tempdir().unwrap();
    let (host, root) = host(tmp.path());
    let opening = host.clone();
    let file = root.join("src/main.py");
    tokio::task::spawn_blocking(move || opening.open_project("main", &root)).await.unwrap().unwrap();
    let doc = ops::doc::open(&host, "main", file.clone()).await.unwrap();
    let edit = |version: u32, text: &str| {
        let changes = serde_json::from_value(json!({ "changes": [{ "from": 0, "to": 0, "insert": text }] })).unwrap();
        ops::doc::edit(&host, "main", doc.id, version, changes).unwrap()
    };

    let version = edit(doc.version, "# one\n");
    std::fs::write(&file, "written elsewhere\n").unwrap();
    let refused = ops::doc::save_unchanged(&host, "main", doc.id).await.unwrap_err();
    assert_eq!(refused.kind, ErrorKind::OutOfSync);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "written elsewhere\n");
    // The watcher noticing it does not clear the refusal.
    ops::doc::sync_from_disk(&host, "main").await.unwrap();
    assert!(ops::doc::save_unchanged(&host, "main", doc.id).await.is_err());

    // Once the desktop has decided to overwrite, the buffer and the file agree again.
    ops::doc::save(&host, "main", doc.id).await.unwrap();
    edit(version, "# two\n");
    ops::doc::save_unchanged(&host, "main", doc.id).await.unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "# two\n# one\nprint('needle')\n");

    // A clean buffer follows the file, and edits on top of it save.
    std::fs::write(&file, "fresh\n").unwrap();
    std::fs::OpenOptions::new()
        .write(true)
        .open(&file)
        .unwrap()
        .set_modified(std::time::SystemTime::UNIX_EPOCH)
        .unwrap();
    ops::doc::sync_from_disk(&host, "main").await.unwrap();
    let reloaded = ops::doc::snapshot(&host, "main", doc.id).await.unwrap();
    assert_eq!(reloaded.text, "fresh\n");
    edit(reloaded.version, "# three\n");
    ops::doc::save_unchanged(&host, "main", doc.id).await.unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "# three\nfresh\n");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_changed_language_does_not_make_an_unseen_change_on_disk_look_seen() {
    let tmp = tempfile::tempdir().unwrap();
    let (host, root) = host(tmp.path());
    let file = root.join("src/tool");
    std::fs::write(&file, "print('needle')\n").unwrap();
    let opening = host.clone();
    let project = tokio::task::spawn_blocking(move || {
        opening.open_project("main", &root)?;
        opening.project("main")
    })
    .await
    .unwrap()
    .unwrap();
    let doc = ops::doc::open(&host, "main", file.clone()).await.unwrap();
    let type_first_line = |version: u32, text: &str| {
        let changes = serde_json::from_value(json!({ "changes": [{ "from": 0, "to": 0, "insert": text }] })).unwrap();
        ops::doc::edit(&host, "main", doc.id, version, changes).unwrap()
    };

    // The first line decides the language of a file without an extension.
    let version = type_first_line(doc.version, "#!/usr/bin/env python3\n");
    assert_eq!(project.documents.redetect_languages(), vec![doc.id]);
    ops::doc::save_unchanged(&host, "main", doc.id).await.expect("the file is as it was opened");

    type_first_line(version, "#!/bin/bash\n");
    std::fs::write(&file, "written elsewhere\n").unwrap();
    assert_eq!(project.documents.redetect_languages(), vec![doc.id]);
    let refused = ops::doc::save_unchanged(&host, "main", doc.id).await.unwrap_err();
    assert_eq!(refused.kind, ErrorKind::OutOfSync);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "written elsewhere\n");
}
