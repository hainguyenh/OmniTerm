use std::net::Ipv4Addr;

use super::*;

const SECOND: Duration = Duration::from_secs(1);

fn guest(n: u32) -> Guest {
    Guest::Address(IpAddr::V4(Ipv4Addr::from(n)))
}

fn device(n: u8) -> Guest {
    Guest::Device(blake3::hash(&[n]))
}

const HERE: IpAddr = IpAddr::V4(Ipv4Addr::LOCALHOST);

fn wrong(
    lockout: &Mutex<Lockout>,
    who: Guest,
    name: &str,
    now: Instant,
) -> Result<Option<u64>, Duration> {
    let attempt = Attempt::begin(lockout, who, name, now)?;
    Ok(attempt.fail(HERE, now).map(|lock| lock.seconds))
}

#[test]
fn five_wrong_attempts_lock_the_pair_and_each_lock_doubles_up_to_an_hour() {
    let lockout = Mutex::default();
    let mut now = Instant::now();
    for seconds in [60, 120, 240, 480, 960, 1920, 3600, 3600] {
        for attempt in 1..=5 {
            let locked = wrong(&lockout, guest(1), "owner", now).expect("admitted");
            assert_eq!(locked, (attempt == 5).then_some(seconds));
        }
        let wait = wrong(&lockout, guest(1), "owner", now);
        assert_eq!(wait, Err(Duration::from_secs(seconds)));
        now += Duration::from_secs(seconds);
    }
}

#[test]
fn spelling_the_username_differently_is_the_same_pair() {
    let lockout = Mutex::default();
    let now = Instant::now();
    for name in ["owner", "OWNER", " owner ", "Owner", "owner"] {
        wrong(&lockout, guest(1), name, now).expect("admitted");
    }
    assert!(wrong(&lockout, guest(1), "oWner", now).is_err());
    assert!(wrong(&lockout, guest(1), "other", now).is_ok());
    assert!(wrong(&lockout, guest(2), "owner", now).is_ok());
}

#[test]
fn twenty_wrong_attempts_lock_a_client_whatever_the_usernames() {
    let lockout = Mutex::default();
    let now = Instant::now();
    for n in 1..=20 {
        let locked = wrong(&lockout, guest(1), &format!("name{n}"), now).expect("admitted");
        assert_eq!(locked, (n == 20).then_some(60));
    }
    assert_eq!(wrong(&lockout, guest(1), "new", now), Err(60 * SECOND));
}

#[test]
fn old_attempts_and_old_locks_are_forgotten() {
    let lockout = Mutex::default();
    let mut now = Instant::now();
    for _ in 0..4 {
        wrong(&lockout, guest(1), "owner", now).expect("admitted");
    }
    now += WINDOW;
    for attempt in 1..=5 {
        let locked = wrong(&lockout, guest(1), "owner", now).expect("admitted");
        assert_eq!(locked, (attempt == 5).then_some(60));
    }
    now += 60 * SECOND + WINDOW;
    for attempt in 1..=5 {
        let locked = wrong(&lockout, guest(1), "owner", now).expect("admitted");
        assert_eq!(locked, (attempt == 5).then_some(60), "not doubled");
    }
}

#[test]
fn a_right_password_clears_the_pair_but_not_the_client() {
    let lockout = Mutex::default();
    let now = Instant::now();
    for _ in 0..4 {
        for _ in 0..4 {
            wrong(&lockout, guest(1), "owner", now).expect("admitted");
        }
        Attempt::begin(&lockout, guest(1), "owner", now)
            .expect("admitted")
            .succeed();
    }
    for n in 17..=20 {
        let locked = wrong(&lockout, guest(1), "owner", now).expect("admitted");
        assert_eq!(locked, (n == 20).then_some(60));
    }
}

#[test]
fn attempts_still_being_checked_count_and_dropped_ones_are_wrong() {
    let lockout = Mutex::default();
    let now = Instant::now();
    let open: Vec<_> = (0..5)
        .map(|_| Attempt::begin(&lockout, guest(1), "owner", now).expect("admitted"))
        .collect();
    assert_eq!(wrong(&lockout, guest(1), "owner", now), Err(SECOND));
    drop(open);
    let wait = wrong(&lockout, guest(1), "owner", now).expect_err("locked");
    assert!(wait >= 59 * SECOND, "{wait:?}");
}

#[test]
fn strangers_share_30_attempts_a_minute_and_a_known_browser_is_not_among_them() {
    let lockout = Mutex::default();
    let now = Instant::now();
    for n in 0..30 {
        wrong(&lockout, guest(n), "owner", now).expect("admitted");
    }
    let wait = wrong(&lockout, guest(99), "owner", now + SECOND);
    assert_eq!(wait, Err(59 * SECOND));
    assert!(wrong(&lockout, device(1), "owner", now + SECOND).is_ok());
    assert!(wrong(&lockout, guest(99), "owner", now + MINUTE).is_ok());
}

#[test]
fn the_tables_are_bounded_and_keep_a_locked_client() {
    let lockout = Mutex::default();
    let now = Instant::now();
    for _ in 0..5 {
        wrong(&lockout, guest(1), "owner", now).expect("admitted");
    }
    let mut at = now;
    for n in 0..MAX_KEYS as u32 + 50 {
        // Within the first lock, and through devices, which the shared limit leaves out.
        at += Duration::from_millis(1);
        let who = Guest::Device(blake3::hash(&n.to_le_bytes()));
        wrong(&lockout, who, "owner", at).expect("admitted");
    }
    assert_eq!(lockout.lock().pairs.len(), MAX_KEYS);
    assert_eq!(lockout.lock().guests.len(), MAX_KEYS);
    assert!(wrong(&lockout, guest(1), "owner", at).is_err());
}
