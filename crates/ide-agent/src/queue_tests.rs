use super::*;

/// A task whose turn waits, with `queued` messages behind it.
async fn waiting(dir: &Path, agent: Arc<FakeAgent>, queued: &[&str]) -> (AgentManager, Arc<crate::Task>) {
    let mgr = manager(dir, agent);
    let task = mgr
        .create(NewAgentTask {
            project_root: None,
            prompt: text("wait"),
            provider: "claude".into(),
            config: vec![],
            isolation: Isolation::Local,
            base: None,
        })
        .await
        .unwrap();
    wait_for(&mgr, &task.id, AgentStatus::Running).await;
    for message in queued {
        mgr.prompt(&task.id, text(message), false).await.unwrap();
    }
    let handle = mgr.task(&task.id).unwrap();
    (mgr, handle)
}

fn queue(task: &crate::Task) -> Vec<AgentQueued> {
    task.state.lock().task.queue.clone()
}

fn texts(queue: &[AgentQueued]) -> Vec<&str> {
    queue.iter().map(|q| q.prompt.text.as_str()).collect()
}

/// The queues reported to another window from now on.
fn watch(mgr: &AgentManager) -> Arc<Mutex<Vec<Vec<String>>>> {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = seen.clone();
    mgr.subscribe(
        "other-window",
        Arc::new(move |event| {
            if let AgentEvent::Task { task } = event {
                sink.lock().push(task.queue.iter().map(|q| q.prompt.text.clone()).collect());
            }
        }),
    );
    seen
}

#[tokio::test(flavor = "multi_thread")]
async fn queued_messages_move_and_are_sent_in_their_new_order() {
    let tmp = tempfile::tempdir().unwrap();
    let (mgr, task) =
        waiting(tmp.path(), Arc::new(FakeAgent::default()), &["again", "background", "late option"]).await;
    let ids: Vec<String> = queue(&task).into_iter().map(|q| q.id).collect();
    let seen = watch(&mgr);

    mgr.move_queued(&task.id, &ids[2], Some(&ids[0])).unwrap();
    assert_eq!(texts(&queue(&task)), ["late option", "again", "background"]);
    assert_eq!(seen.lock().last().unwrap(), &["late option", "again", "background"]);
    mgr.move_queued(&task.id, &ids[2], None).unwrap();
    assert_eq!(texts(&queue(&task)), ["again", "background", "late option"]);
    mgr.move_queued(&task.id, &ids[1], Some(&ids[1])).unwrap();
    assert_eq!(texts(&queue(&task)), ["again", "background", "late option"]);

    // A message that left the queue meanwhile (sent, dropped) changes nothing.
    assert!(mgr.move_queued(&task.id, "gone", Some(&ids[0])).is_err());
    assert!(mgr.move_queued(&task.id, &ids[0], Some("gone")).is_err());
    assert_eq!(texts(&queue(&task)), ["again", "background", "late option"]);

    mgr.move_queued(&task.id, &ids[2], Some(&ids[0])).unwrap();
    mgr.cancel(&task.id, None).unwrap();
    wait_for(&mgr, &task.id, AgentStatus::Ready).await;
    // Only turns that end on their own drain the queue (see FakeAgent).
    mgr.set_paused(&task.id, true).unwrap();
    mgr.set_paused(&task.id, false).unwrap();
    wait_for(&mgr, &task.id, AgentStatus::Ready).await;
    assert!(queue(&task).is_empty());
    let sent: Vec<String> = mgr
        .entries(&task.id, None)
        .unwrap()
        .into_iter()
        .filter_map(|e| match e {
            AgentEntry::User { text, .. } => Some(text),
            _ => None,
        })
        .collect();
    assert_eq!(sent, ["wait", "late option", "again", "background"]);
    mgr.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn merging_joins_the_texts_with_a_line_break_and_keeps_every_attachment() {
    let tmp = tempfile::tempdir().unwrap();
    let (mgr, task) = waiting(tmp.path(), Arc::new(FakeAgent::default()), &["one", "two", "three"]).await;
    let file = |name: &str| IpcPath(tmp.path().join(name));
    let image = |name: &str| AgentImage { mime_type: "image/png".into(), data: "AA==".into(), name: Some(name.into()) };
    {
        let mut s = task.state.lock();
        s.task.queue[0].prompt.files = vec![file("a.rs")];
        s.task.queue[0].prompt.images = vec![image("first.png")];
        s.task.queue[1].prompt.files = vec![file("a.rs"), file("b.rs")];
        s.task.queue[1].prompt.images = vec![image("second.png")];
    }
    let ids: Vec<String> = queue(&task).into_iter().map(|q| q.id).collect();
    let seen = watch(&mgr);

    // Only into the message right before it: the queue may have changed since the click.
    assert!(mgr.merge_queued(&task.id, &ids[2], &ids[0]).is_err());
    assert!(mgr.merge_queued(&task.id, &ids[0], &ids[1]).is_err());
    assert!(mgr.merge_queued(&task.id, &ids[0], &ids[0]).is_err());
    assert_eq!(queue(&task).len(), 3);

    mgr.merge_queued(&task.id, &ids[1], &ids[0]).unwrap();
    let merged = queue(&task);
    assert_eq!(texts(&merged), ["one\ntwo", "three"]);
    assert_eq!(merged[0].id, ids[0]);
    assert_eq!(merged[0].prompt.files, [file("a.rs"), file("b.rs")]);
    assert_eq!(merged[0].prompt.images, [image("first.png"), image("second.png")]);
    assert_eq!(seen.lock().last().unwrap(), &["one\ntwo", "three"]);
    // Clicked twice, or from a second window: nothing is added again.
    assert!(mgr.merge_queued(&task.id, &ids[1], &ids[0]).is_err());

    // A message of images alone adds no empty line.
    task.state.lock().task.queue[0].prompt.text.clear();
    mgr.merge_queued(&task.id, &ids[2], &ids[0]).unwrap();
    assert_eq!(texts(&queue(&task)), ["three"]);
    assert_eq!(queue(&task)[0].prompt.images.len(), 2);
    // The fake turn blocks its thread until cancelled.
    mgr.cancel(&task.id, None).unwrap();
    wait_for(&mgr, &task.id, AgentStatus::Ready).await;
    mgr.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_on_its_way_is_neither_moved_nor_merged() {
    let tmp = tempfile::tempdir().unwrap();
    let (mgr, task) = waiting(tmp.path(), Arc::new(FakeAgent::default()), &["one", "two", "three"]).await;
    let before = queue(&task);
    let ids: Vec<&str> = before.iter().map(|q| q.id.as_str()).collect();

    let sending = task.steering.try_lock().unwrap();
    assert!(mgr.move_queued(&task.id, ids[1], Some(ids[0])).is_err());
    assert!(mgr.merge_queued(&task.id, ids[1], ids[0]).is_err());
    assert_eq!(queue(&task), before);
    drop(sending);

    // Its delivery was never confirmed: it may have arrived, so it stays as it is.
    task.state.lock().task.queue[0].delivery_uncertain = true;
    let before = queue(&task);
    assert!(mgr.move_queued(&task.id, ids[0], None).is_err());
    assert!(mgr.merge_queued(&task.id, ids[1], ids[0]).is_err());
    assert_eq!(queue(&task), before);
    task.state.lock().task.queue[0].delivery_uncertain = false;
    task.state.lock().task.queue[1].delivery_uncertain = true;
    assert!(mgr.merge_queued(&task.id, ids[1], ids[0]).is_err());
    assert_eq!(queue(&task).len(), 3);
    // The others can still be moved and joined.
    mgr.move_queued(&task.id, ids[2], Some(ids[0])).unwrap();
    assert_eq!(texts(&queue(&task)), ["three", "one", "two"]);
    // The fake turn blocks its thread until cancelled.
    mgr.cancel(&task.id, None).unwrap();
    wait_for(&mgr, &task.id, AgentStatus::Ready).await;
    mgr.shutdown();
}
