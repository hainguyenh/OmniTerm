//! Several viewers of one project's chats (the desktop window and browsers).

use super::*;

type Seen = Arc<Mutex<Vec<AgentEvent>>>;

fn listen(mgr: &AgentManager, subscriber: &str) -> Seen {
    let seen = Seen::default();
    let sink = seen.clone();
    mgr.subscribe(subscriber, Arc::new(move |event| sink.lock().push(event)));
    seen
}

fn notified(seen: &Seen) -> usize {
    seen.lock().iter().filter(|e| matches!(e, AgentEvent::Providers)).count()
}

fn chosen(seen: &Seen) -> Option<String> {
    seen.lock().iter().rev().find_map(|e| match e {
        AgentEvent::Entry { entry: AgentEntry::Permission { chosen, .. }, .. } => chosen.clone(),
        _ => None,
    })
}

fn asked(seen: &Seen) -> bool {
    seen.lock()
        .iter()
        .any(|e| matches!(e, AgentEvent::Entry { entry: AgentEntry::Permission { chosen: None, .. }, .. }))
}

#[tokio::test(flavor = "multi_thread")]
async fn each_subscriber_hears_events_and_only_its_own_sink_is_replaced() {
    let tmp = tempfile::tempdir().unwrap();
    let mgr = manager(tmp.path(), Arc::new(FakeAgent::default()));
    let desktop = listen(&mgr, "main");
    let first = listen(&mgr, "web-main-1");

    mgr.reload_providers();
    assert_eq!((notified(&desktop), notified(&first)), (1, 1));

    // A reload subscribes again under the same name: the old sink goes quiet, once.
    let second = listen(&mgr, "web-main-1");
    mgr.reload_providers();
    assert_eq!((notified(&desktop), notified(&first), notified(&second)), (2, 1, 1));

    mgr.unsubscribe("web-main-1");
    mgr.reload_providers();
    assert_eq!((notified(&desktop), notified(&second)), (3, 1));

    mgr.shutdown();
    mgr.reload_providers();
    assert_eq!(notified(&desktop), 3, "a closed project tells nobody");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_permission_answered_by_one_viewer_clears_for_the_other() {
    let tmp = tempfile::tempdir().unwrap();
    let mgr = manager(tmp.path(), Arc::new(FakeAgent::default()));
    let desktop = listen(&mgr, "main");
    let web = listen(&mgr, "web-main-1");
    let task = mgr
        .create(NewAgentTask {
            project_root: None,
            prompt: text("Fix the lexer"),
            provider: "claude".into(),
            config: vec![],
            isolation: Isolation::Local,
            base: None,
        })
        .await
        .unwrap();
    wait_for(&mgr, &task.id, AgentStatus::NeedsInput).await;
    tokio::time::sleep(FLUSH_DELAY * 3).await;
    assert!(asked(&desktop) && asked(&web), "both are asked");

    let permission = mgr
        .entries(&task.id, None)
        .unwrap()
        .iter()
        .find_map(|e| match e {
            AgentEntry::Permission { id, .. } => Some(*id),
            _ => None,
        })
        .unwrap();
    mgr.respond(&task.id, permission, Some("yes".into())).unwrap();
    wait_for(&mgr, &task.id, AgentStatus::Ready).await;
    tokio::time::sleep(FLUSH_DELAY * 3).await;

    assert_eq!(chosen(&desktop).as_deref(), Some("Allow"));
    assert_eq!(chosen(&web).as_deref(), Some("Allow"));
    assert!(mgr.respond(&task.id, permission, Some("yes".into())).is_err(), "answered once");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sink_that_unsubscribes_while_called_does_not_deadlock() {
    let tmp = tempfile::tempdir().unwrap();
    let mgr = Arc::new(manager(tmp.path(), Arc::new(FakeAgent::default())));
    let weak = Arc::downgrade(&mgr);
    mgr.subscribe(
        "web-main-1",
        Arc::new(move |_| {
            if let Some(mgr) = weak.upgrade() {
                mgr.unsubscribe("web-main-1");
            }
        }),
    );
    let desktop = listen(&mgr, "main");
    mgr.reload_providers();
    mgr.reload_providers();
    assert_eq!(notified(&desktop), 2);
}

#[test]
fn only_a_listed_session_store_may_be_named_for_an_import() {
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let _inside = runtime.enter();
    let tmp = tempfile::tempdir().unwrap();
    let mgr = manager(tmp.path(), Arc::new(FakeAgent::default()));
    let added = tmp.path().join("claude-work");
    let other = tmp.path().join("other");
    for dir in [&added, &other] {
        std::fs::create_dir_all(dir.join("projects")).unwrap();
    }
    let folder = ide_core::settings::SessionFolder {
        kind: SessionStoreKind::Claude,
        path: added.to_string_lossy().into_owned(),
    };
    mgr.set_session_folders_hook(Box::new(move || vec![folder.clone()]));

    assert!(mgr.is_session_store("claude", &added));
    assert!(!mgr.is_session_store("claude", &other));
    assert!(!mgr.is_session_store("codex", &added));
    assert!(!mgr.is_session_store("agy", &added));
}
