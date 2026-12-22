use std::thread::sleep;

use super::*;

const LONG: Duration = Duration::from_secs(60);
const SHORT: Duration = Duration::from_millis(100);

#[test]
fn a_token_is_32_random_bytes_and_only_its_digest_is_kept() {
    let sessions = Sessions::new(LONG, LONG);
    let token = sessions.create().expect("a session");
    assert_eq!(token.len(), 64);
    assert_ne!(token, sessions.create().expect("a session"));
    let open = sessions.open.lock();
    assert!(open.contains_key(&blake3::hash(token.as_bytes())));
}

#[test]
fn idle_and_absolute_limits_end_a_session() {
    let idle = Sessions::new(SHORT, LONG);
    let key = Sessions::key(&idle.create().expect("a session"));
    let ended = idle.touch(&key).expect("live");
    sleep(SHORT * 2);
    assert!(!idle.alive(&key));
    assert!(ended.is_cancelled());
    assert!(idle.touch(&key).is_none());

    let absolute = Sessions::new(LONG, SHORT * 3);
    let key = Sessions::key(&absolute.create().expect("a session"));
    for _ in 0..2 {
        sleep(SHORT);
        assert!(absolute.touch(&key).is_some(), "use does not expire it");
    }
    sleep(SHORT * 2);
    assert!(absolute.touch(&key).is_none(), "but age does");
}

#[test]
fn ending_cancels_what_waits_on_it() {
    let sessions = Sessions::new(LONG, LONG);
    let first = Sessions::key(&sessions.create().expect("a session"));
    let second = Sessions::key(&sessions.create().expect("a session"));
    let first_ended = sessions.touch(&first).expect("live");
    let second_ended = sessions.touch(&second).expect("live");
    sessions.end(&first);
    assert!(first_ended.is_cancelled() && !second_ended.is_cancelled());
    sessions.end_all();
    assert!(second_ended.is_cancelled());
    assert!(!sessions.alive(&second));
}

#[test]
fn the_number_of_sessions_is_bounded() {
    let sessions = Sessions::new(LONG, LONG);
    let first = Sessions::key(&sessions.create().expect("a session"));
    let ended = sessions.touch(&first).expect("live");
    for _ in 0..MAX_SESSIONS {
        sleep(Duration::from_millis(1));
        sessions.create().expect("a session");
    }
    assert_eq!(sessions.open.lock().len(), MAX_SESSIONS);
    assert!(ended.is_cancelled(), "the one used longest ago goes");
}
