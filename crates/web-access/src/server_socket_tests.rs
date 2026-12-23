use std::time::Duration;

use futures_util::SinkExt as _;
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::Message;

use crate::test_support::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_browser_gets_hello_first_and_is_listed() {
    let running = start();
    let session = sign_in(running.port).await;
    let mut first = socket(running.port, &session).await;
    let hello = json_message(&mut first).await;
    let label = hello["label"].as_str().expect("a label").to_owned();
    assert_eq!(
        hello,
        json!({
            "t": "hello", "label": label, "version": "9.9.9", "os": "test-os",
            "commands": ["echo", "fail", "wait", "panic", "push", "huge"],
        })
    );
    assert_eq!(running.fake.client().label(), label);
    let number = |label: &str| -> u64 {
        let number = label.strip_prefix("web-main-").expect("the prefix");
        number.parse().expect("a number")
    };

    let mut second = socket(running.port, &session).await;
    let other = json_message(&mut second).await;
    let other = other["label"].as_str().expect("a label").to_owned();
    assert!(number(&other) > number(&label));

    let clients = running.server.clients();
    let labels: Vec<_> = clients.iter().map(|c| c.label.clone()).collect();
    assert_eq!(labels, [label.clone(), other]);
    assert_eq!(clients[0].address, "127.0.0.1");
    assert!(clients[0].since > 1_700_000_000_000);

    first.close(None).await.expect("closes");
    until(|| *running.fake.disconnected.lock() == std::slice::from_ref(&label)).await;
    assert_eq!(running.server.clients().len(), 1);
    assert!(!running.fake.clients.lock()[0].event("late", Value::Null));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn calls_are_answered_and_pushes_arrive_in_order() {
    let running = start();
    let session = sign_in(running.port).await;
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;

    invoke(&mut ws, 1, "echo", json!({ "a": [1] })).await;
    let answer = json_message(&mut ws).await;
    assert_eq!(
        answer,
        json!({ "t": "result", "id": 1, "ok": { "a": [1] } })
    );
    invoke(&mut ws, 2, "fail", json!("why")).await;
    let answer = json_message(&mut ws).await;
    assert_eq!(answer, json!({ "t": "result", "id": 2, "err": "why" }));

    invoke(&mut ws, 3, "push", Value::Null).await;
    let channel = json_message(&mut ws).await;
    assert_eq!(channel, json!({ "t": "channel", "id": 7, "data": "text" }));
    match message(&mut ws).await {
        Message::Binary(bytes) => assert_eq!(&bytes[..], [4, 3, 2, 1, 9, 8]),
        other => panic!("expected bytes, got {other:?}"),
    }
    let event = json_message(&mut ws).await;
    assert_eq!(
        event,
        json!({ "t": "event", "name": "changed", "payload": { "n": 1 } })
    );
    assert_eq!(json_message(&mut ws).await["id"], 3);

    ws.send(Message::text(r#"{"t":"ping"}"#))
        .await
        .expect("sends");
    assert_eq!(json_message(&mut ws).await, json!({ "t": "pong" }));

    invoke(&mut ws, 4, "panic", Value::Null).await;
    assert_eq!(json_message(&mut ws).await["err"]["kind"], "internal");
    invoke(&mut ws, 5, "huge", Value::Null).await;
    assert_eq!(json_message(&mut ws).await["err"]["kind"], "too_large");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unlisted_command_never_reaches_the_backend() {
    let running = start();
    let session = sign_in(running.port).await;
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;
    invoke(&mut ws, 9, "secrets_read", json!({})).await;
    let answer = json_message(&mut ws).await;
    assert_eq!(answer["id"], 9);
    assert_eq!(answer["err"]["kind"], "forbidden");
    assert!(answer["err"]["message"].is_string());
    assert!(running.fake.invoked.lock().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn at_most_64_calls_run_at_once() {
    let running = start();
    let session = sign_in(running.port).await;
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;
    for id in 1..=65 {
        invoke(&mut ws, id, "wait", Value::Null).await;
    }
    let refused = json_message(&mut ws).await;
    assert_eq!(
        (&refused["id"], &refused["err"]["kind"]),
        (&json!(65), &json!("busy"))
    );
    assert_eq!(running.fake.invoked.lock().len(), 64);
    running.fake.release.add_permits(64);
    for _ in 0..64 {
        assert!(json_message(&mut ws).await.get("ok").is_some());
    }
    invoke(&mut ws, 66, "echo", json!(true)).await;
    assert_eq!(json_message(&mut ws).await["ok"], true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn messages_outside_the_protocol_close_the_socket() {
    let running = start();
    let session = sign_in(running.port).await;
    for (sent, code) in [
        (Message::text("not json"), 1008),
        (Message::text(r#"{"t":"other"}"#), 1008),
        (Message::binary(vec![1, 2, 3]), 1003),
    ] {
        let mut ws = socket(running.port, &session).await;
        json_message(&mut ws).await;
        ws.send(sent).await.expect("sends");
        assert_eq!(close_code(&mut ws).await, code);
    }
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;
    let huge = "x".repeat(crate::MAX_MESSAGE_BYTES + 1);
    let _ = ws.send(Message::text(huge)).await;
    until(|| running.fake.disconnected.lock().len() == 4).await;
    assert!(running.fake.invoked.lock().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn signing_everyone_out_closes_with_4401() {
    let running = start();
    let session = sign_in(running.port).await;
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;
    running.server.sign_out_all();
    assert!(running.server.clients().is_empty());
    assert!(!running.fake.client().event("late", Value::Null));
    assert_eq!(close_code(&mut ws).await, 4401);
    assert_eq!(
        get(running.port, "/assets/app.js", &session).await.status,
        401
    );
    until(|| running.fake.disconnected.lock().len() == 1).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_expired_session_closes_its_socket() {
    let running = start_with(false, |limits| {
        limits.session_absolute = Duration::from_millis(1500);
        limits.check_every = Duration::from_millis(50);
    });
    let session = sign_in(running.port).await;
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;
    assert_eq!(close_code(&mut ws).await, 4401);
    assert_eq!(get(running.port, "/", &session).await.status, 303);
}

async fn stopped(
    running: &Running,
    ws: &mut tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>,
) {
    assert_eq!(close_code(ws).await, 4403);
    let port = running.port;
    assert!(tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .is_err());
    until(|| running.fake.disconnected.lock().len() == 1).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stopping_closes_the_port_and_the_sockets() {
    let running = start();
    let session = sign_in(running.port).await;
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;
    running.server.stop();
    // Closed already, so a restart can take the same port at once.
    let again = std::net::TcpListener::bind(("127.0.0.1", running.port));
    assert!(again.is_ok(), "{again:?}");
    drop(again);
    assert!(running.server.clients().is_empty());
    stopped(&running, &mut ws).await;
    running.server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dropping_the_server_stops_it() {
    let running = start();
    let session = sign_in(running.port).await;
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;
    let Running {
        server, fake, port, ..
    } = running;
    drop(server);
    assert_eq!(close_code(&mut ws).await, 4403);
    assert!(tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .is_err());
    until(|| fake.disconnected.lock().len() == 1).await;
}

fn quick_idle(limits: &mut crate::server::Limits) {
    limits.ping_every = Duration::from_millis(100);
    limits.idle_timeout = Duration::from_millis(600);
    limits.check_every = Duration::from_millis(50);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_peer_that_stops_answering_is_dropped() {
    let running = start_with(false, quick_idle);
    let session = sign_in(running.port).await;
    // Never read, so no ping is answered: a sleeping or vanished device.
    let _silent = socket(running.port, &session).await;
    until(|| running.fake.disconnected.lock().len() == 1).await;
    assert!(running.server.clients().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_quiet_but_living_peer_stays() {
    let running = start_with(false, quick_idle);
    let session = sign_in(running.port).await;
    let mut ws = socket(running.port, &session).await;
    json_message(&mut ws).await;
    // Reading answers the pings.
    let quiet = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if let Message::Close(_) = message(&mut ws).await {
                return;
            }
        }
    });
    assert!(quiet.await.is_err());
    assert!(running.fake.disconnected.lock().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_browser_that_does_not_keep_up_is_disconnected() {
    let running = start();
    let session = sign_in(running.port).await;
    let _unread = socket(running.port, &session).await;
    until(|| !running.fake.clients.lock().is_empty()).await;
    let client = running.fake.client();
    let chunk = vec![0u8; 1 << 20];
    let sent = (0..200)
        .take_while(|_| client.bytes(1, chunk.clone()))
        .count();
    assert!(sent < 200, "the queue has no bound");
    assert!(!client.room().await);
    until(|| running.fake.disconnected.lock().len() == 1).await;
}
