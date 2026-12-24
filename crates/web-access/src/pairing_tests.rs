use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use super::*;

const PHONE: &str =
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36";
const LONG: Duration = Duration::from_secs(60);

fn phone() -> Device {
    Device::new(IpAddr::V4(Ipv4Addr::new(192, 0, 2, 10)), PHONE)
}

/// Offers and lets the first device claim.
fn claimed(pairings: &Pairings) -> (u64, String, Claim) {
    let (id, token) = pairings.offer().expect("an offer");
    let claim = pairings
        .claim(&token, phone())
        .expect("random bytes")
        .expect("claimed");
    (id, token, claim)
}

/// A six digit code that is not `code`.
fn other(code: &str) -> String {
    let number: u32 = code.parse().expect("digits");
    format!("{:06}", (number + 1) % 1_000_000)
}

fn poll(pairings: &Pairings, secret: &str) -> Poll<&'static str> {
    pairings
        .poll(secret, || Ok("session"))
        .expect("no sign-in error")
}

#[test]
fn a_token_has_256_random_bits_and_a_code_six_digits() {
    let pairings = Pairings::new(LONG);
    let (_, token, claim) = claimed(&pairings);
    assert_eq!(token.len(), 64);
    assert!(token.bytes().all(|b| b.is_ascii_hexdigit()));
    assert_eq!(claim.code.len(), 6);
    assert!(claim.code.bytes().all(|b| b.is_ascii_digit()));
    assert_eq!(claim.secret.len(), 64);
    assert_ne!(claim.secret, token);
}

#[test]
fn the_first_device_takes_the_token_and_nobody_else_can() {
    let pairings = Pairings::new(LONG);
    let (id, token, claim) = claimed(&pairings);
    assert!(pairings.claim(&token, phone()).expect("random").is_none());
    assert_eq!(
        pairings.status(id),
        PairingStatus::Connected {
            expires_in: 60,
            address: "192.0.2.10".to_owned(),
            browser: Some("Chrome"),
            system: Some("Android"),
            attempts_left: MAX_CODE_ATTEMPTS,
        }
    );
    // The second claimer changed nothing for the first.
    assert_eq!(poll(&pairings, &claim.secret), Poll::Waiting);
}

#[test]
fn a_wrong_token_is_refused_and_leaves_the_offer() {
    let pairings = Pairings::new(LONG);
    let (id, token) = pairings.offer().expect("an offer");
    let wrong = "0".repeat(64);
    assert!(pairings.claim(&wrong, phone()).expect("random").is_none());
    assert_eq!(
        pairings.status(id),
        PairingStatus::Waiting { expires_in: 60 }
    );
    assert!(pairings.claim(&token, phone()).expect("random").is_some());
}

#[test]
fn the_right_code_signs_that_device_in_once() {
    let pairings = Pairings::new(LONG);
    let (id, _, claim) = claimed(&pairings);
    assert_eq!(
        pairings.confirm(id, &claim.code),
        PairingStatus::Approved { expires_in: 60 }
    );
    // Another device's secret gets nothing from the approval.
    assert_eq!(poll(&pairings, &"0".repeat(64)), Poll::Unknown);
    assert_eq!(poll(&pairings, &claim.secret), Poll::SignedIn("session"));
    assert_eq!(pairings.status(id), PairingStatus::SignedIn);
    assert_eq!(poll(&pairings, &claim.secret), Poll::Gone);
}

#[test]
fn nothing_is_signed_in_without_the_code() {
    let pairings = Pairings::new(LONG);
    let (id, token) = pairings.offer().expect("an offer");
    assert_eq!(
        pairings.confirm(id, "000000"),
        PairingStatus::Waiting { expires_in: 60 }
    );
    let claim = pairings
        .claim(&token, phone())
        .expect("random")
        .expect("claimed");
    assert_eq!(poll(&pairings, &claim.secret), Poll::Waiting);
    // Confirming before the claim cost none of its attempts.
    assert!(matches!(
        pairings.status(id),
        PairingStatus::Connected {
            attempts_left: MAX_CODE_ATTEMPTS,
            ..
        }
    ));
}

#[test]
fn five_wrong_codes_cancel_it() {
    let pairings = Pairings::new(LONG);
    let (id, _, claim) = claimed(&pairings);
    for left in (1..MAX_CODE_ATTEMPTS).rev() {
        let status = pairings.confirm(id, &other(&claim.code));
        assert!(
            matches!(status, PairingStatus::Connected { attempts_left, .. } if attempts_left == left),
            "{status:?}"
        );
    }
    assert_eq!(
        pairings.confirm(id, &other(&claim.code)),
        PairingStatus::TooManyAttempts
    );
    // The right code is too late now.
    assert_eq!(
        pairings.confirm(id, &claim.code),
        PairingStatus::TooManyAttempts
    );
    assert_eq!(poll(&pairings, &claim.secret), Poll::Gone);
}

#[test]
fn a_new_offer_replaces_the_old_one() {
    let pairings = Pairings::new(LONG);
    let (old, _, first) = claimed(&pairings);
    let (new, token) = pairings.offer().expect("an offer");
    assert_ne!(old, new);
    assert_eq!(pairings.status(old), PairingStatus::Cancelled);
    assert_eq!(poll(&pairings, &first.secret), Poll::Unknown);
    let second = pairings
        .claim(&token, phone())
        .expect("random")
        .expect("claimed");
    // A confirmation for the earlier popup approves nothing.
    assert_eq!(
        pairings.confirm(old, &second.code),
        PairingStatus::Cancelled
    );
    assert_eq!(poll(&pairings, &second.secret), Poll::Waiting);
}

#[test]
fn cancelling_ends_it_for_the_device_too() {
    let pairings = Pairings::new(LONG);
    let (id, _, claim) = claimed(&pairings);
    // Another popup's id cancels nothing.
    pairings.cancel(id + 1000);
    assert_eq!(poll(&pairings, &claim.secret), Poll::Waiting);
    pairings.confirm(id, &claim.code);
    pairings.cancel(id);
    assert_eq!(pairings.status(id), PairingStatus::Cancelled);
    assert_eq!(poll(&pairings, &claim.secret), Poll::Gone);

    let (id, token) = pairings.offer().expect("an offer");
    pairings.cancel_all();
    assert_eq!(pairings.status(id), PairingStatus::Cancelled);
    assert!(pairings.claim(&token, phone()).expect("random").is_none());
}

#[test]
fn it_expires_at_every_stage() {
    let pairings = Pairings::new(Duration::from_millis(500));
    let (id, token) = pairings.offer().expect("an offer");
    std::thread::sleep(Duration::from_millis(600));
    assert!(pairings.claim(&token, phone()).expect("random").is_none());
    assert_eq!(pairings.status(id), PairingStatus::Expired);

    let (id, _, claim) = claimed(&pairings);
    std::thread::sleep(Duration::from_millis(600));
    assert_eq!(pairings.confirm(id, &claim.code), PairingStatus::Expired);
    assert_eq!(poll(&pairings, &claim.secret), Poll::Gone);

    let (id, _, claim) = claimed(&pairings);
    pairings.confirm(id, &claim.code);
    std::thread::sleep(Duration::from_millis(600));
    assert_eq!(poll(&pairings, &claim.secret), Poll::Gone);
    assert_eq!(pairings.status(id), PairingStatus::Expired);
}

#[test]
fn the_browser_and_system_are_named_and_nothing_else_is_echoed() {
    let named = |agent: &str| {
        let device = Device::new(IpAddr::V4(Ipv4Addr::LOCALHOST), agent);
        (device.browser, device.system)
    };
    assert_eq!(named(PHONE), (Some("Chrome"), Some("Android")));
    assert_eq!(
        named("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1"),
        (Some("Safari"), Some("iPhone"))
    );
    assert_eq!(
        named("Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36 Edg/130.0"),
        (Some("Edge"), Some("Windows"))
    );
    assert_eq!(
        named("Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0"),
        (Some("Firefox"), Some("Linux"))
    );
    assert_eq!(named("<script>alert(1)</script>"), (None, None));
}

#[test]
fn a_restarted_server_never_reuses_an_id() {
    // A popup from before the restart must not confirm or cancel the new pairing.
    let (before, _) = Pairings::new(LONG).offer().expect("an offer");
    let (after, _) = Pairings::new(LONG).offer().expect("an offer");
    assert_ne!(before, after);
}
