use std::thread::sleep;

use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};

use super::*;

const WAIT: Duration = Duration::from_millis(100);

#[tokio::test]
async fn written_bytes_count_only_while_a_large_frame_is_sent() {
    let meter = Arc::new(Meter::new());
    let (near, mut far) = tokio::io::duplex(64);
    let mut near = Watched::new(near, meter.clone());

    sleep(WAIT);
    near.write_all(b"out").await.expect("writes");
    assert!(meter.quiet_for() >= WAIT, "output alone proves nothing");

    far.write_all(b"in").await.expect("writes");
    near.read_exact(&mut [0u8; 2]).await.expect("reads");
    assert!(meter.quiet_for() < WAIT, "input does");

    meter.sending_large(true);
    sleep(WAIT);
    assert!(meter.quiet_for() >= WAIT, "a stalled send is silence");
    near.write_all(b"more").await.expect("writes");
    assert!(meter.quiet_for() < WAIT, "a moving one is not");

    sleep(WAIT);
    meter.sending_large(false);
    assert!(meter.quiet_for() < WAIT, "nor is the moment it ends");
}
