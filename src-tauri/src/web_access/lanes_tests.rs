use std::time::Duration;

use super::*;

#[tokio::test]
async fn calls_on_one_session_run_in_the_order_they_joined() {
    let lanes = Arc::new(Lanes::default());
    let order = Arc::new(Mutex::new(Vec::new()));
    let turns: Vec<Turn> = (0..20).map(|_| lanes.join("s")).collect();
    // Started back to front, and the early ones are the slowest.
    let mut running = Vec::new();
    for (number, mut turn) in turns.into_iter().enumerate().rev() {
        let order = Arc::clone(&order);
        running.push(tokio::spawn(async move {
            turn.wait().await;
            tokio::time::sleep(Duration::from_millis(20 - number as u64)).await;
            order.lock().expect("order").push(number);
        }));
    }
    for task in running {
        task.await.expect("a call");
    }
    assert_eq!(*order.lock().expect("order"), (0..20).collect::<Vec<_>>());
    assert!(lanes.tails.lock().expect("tails").is_empty());
}

#[tokio::test]
async fn one_session_does_not_wait_for_another_and_a_dropped_call_frees_the_line() {
    let lanes = Arc::new(Lanes::default());
    let blocked = lanes.join("a");
    let mut other = lanes.join("b");
    other.wait().await;
    let mut next = lanes.join("a");
    drop(blocked);
    next.wait().await;
}
