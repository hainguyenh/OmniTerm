use std::time::Duration;

use serde_json::json;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::time::timeout;

use super::*;

const SOON: Duration = Duration::from_millis(100);

fn new() -> (Client, UnboundedReceiver<Frame>) {
    Client::new("web-main-1".to_owned())
}

/// What the writer does once a frame is sent.
fn drain(client: &Client, queue: &mut UnboundedReceiver<Frame>) {
    while let Ok(frame) = queue.try_recv() {
        client.sent(frame.message.len(), frame.kind());
    }
}

#[test]
fn a_backlog_over_8_mib_disconnects() {
    let (client, _queue) = new();
    let chunk = vec![0u8; 3 << 20];
    assert!(client.bytes(1, chunk.clone()));
    assert!(client.bytes(1, chunk.clone()));
    assert!(client.bytes(1, chunk.clone()));
    assert!(!client.event("one too many", json!(null)));
    assert_eq!(client.close_code(), Some(close::OVERFLOW));
    assert!(client.gone().is_cancelled());
    assert!(!client.channel(1, json!(1)));
}

#[test]
fn one_large_frame_fits_into_an_empty_queue() {
    let (client, mut queue) = new();
    assert!(client.bytes(1, vec![0u8; 12 << 20]));
    drain(&client, &mut queue);
    assert!(client.event("after", json!(null)));
}

#[test]
fn many_empty_frames_are_bounded_too() {
    let (client, _queue) = new();
    let limit = QUEUE_LIMIT / FRAME_COST + 2;
    assert!((0..limit).any(|_| !client.bytes(0, Vec::new())));
}

#[tokio::test]
async fn room_waits_for_the_writer() {
    let (client, mut queue) = new();
    assert!(client.room().await);
    assert!(client.bytes(1, vec![0u8; 5 << 20]));
    assert!(timeout(SOON, client.room()).await.is_err());
    let waiting = tokio::spawn({
        let client = client.clone();
        async move { client.room().await }
    });
    tokio::time::sleep(SOON).await;
    drain(&client, &mut queue);
    assert!(waiting.await.expect("the task"));
}

#[tokio::test]
async fn a_large_result_waits_and_does_not_count_against_pushes() {
    let (client, mut queue) = new();
    assert!(client.result("r".repeat(20 << 20)).await);
    // An event during a big download must not look like an overflow.
    assert!(client.event("meanwhile", json!(null)));
    assert!(timeout(SOON, client.result("next".to_owned()))
        .await
        .is_err());
    drain(&client, &mut queue);
    assert!(client.result("next".to_owned()).await);
}

#[tokio::test]
async fn closing_releases_whoever_waits() {
    let (client, _queue) = new();
    assert!(client.bytes(1, vec![0u8; 5 << 20]));
    let waiting = tokio::spawn({
        let client = client.clone();
        async move { client.room().await }
    });
    tokio::time::sleep(SOON).await;
    client.close(close::SIGNED_OUT);
    client.close(close::SWITCHED_OFF);
    assert!(!waiting.await.expect("the task"));
    assert!(!client.result("late".to_owned()).await);
    assert_eq!(client.close_code(), Some(4401), "the first reason wins");
}

#[test]
fn answers_to_a_peer_that_never_reads_are_bounded() {
    let (client, _queue) = new();
    let answer = "a".repeat(1 << 20);
    assert!((0..20).any(|_| !client.answer(answer.clone())));
    assert_eq!(client.close_code(), Some(close::OVERFLOW));
}
