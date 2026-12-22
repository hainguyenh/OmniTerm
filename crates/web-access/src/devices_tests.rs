use super::*;

#[test]
fn a_browser_is_known_for_30_days() {
    let devices = Devices::default();
    let now = Instant::now();
    let token = devices.issue(now).expect("random bytes");
    assert_eq!(token.len(), 64);
    let key = devices.recognize(&token, now);
    assert_eq!(key, Some(blake3::hash(token.as_bytes())));
    assert_eq!(devices.recognize("made up", now), None);
    assert_eq!(devices.recognize(&token, now + DEVICE_LIFETIME), None);
}

#[test]
fn only_so_many_are_remembered() {
    let devices = Devices::default();
    let now = Instant::now();
    let first = devices.issue(now).expect("random bytes");
    for _ in 0..MAX_DEVICES {
        devices.issue(now).expect("random bytes");
    }
    assert_eq!(devices.recognize(&first, now), None);
    assert_eq!(devices.known.lock().len(), MAX_DEVICES);
}
