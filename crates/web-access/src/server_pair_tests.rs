use serde_json::Value;

use crate::pairing::PairingStatus;
use crate::test_support::*;

/// Offers a pairing on the running server; returns its id and the token in its link.
fn offer(running: &Running) -> (u64, String) {
    let url = running.server.urls().remove(0);
    let offer = running.server.start_pairing(&url).expect("an offer");
    let token = offer
        .link
        .strip_prefix(&format!("{url}/pair#"))
        .expect("the token is in the fragment")
        .to_owned();
    (offer.id, token)
}

async fn claim(port: u16, token: &str) -> Answer {
    let more = format!(
        "{}Content-Type: application/x-www-form-urlencoded\r\n",
        origin(port)
    );
    send(
        "POST",
        port,
        "/pair/claim",
        &more,
        &format!("token={token}"),
    )
    .await
}

async fn ask(port: u16, cookie: &str) -> Answer {
    let more = format!("{}Cookie: {cookie}\r\n", origin(port));
    send("POST", port, "/pair/status", &more, "").await
}

fn json(answer: &Answer) -> Value {
    serde_json::from_str(&answer.body).expect("JSON")
}

fn cookies(answer: &Answer) -> Vec<&str> {
    answer
        .headers
        .iter()
        .filter(|(name, _)| name.eq_ignore_ascii_case("set-cookie"))
        .map(|(_, value)| value.as_str())
        .collect()
}

/// The pending device's `name=value` cookie and the code it shows.
fn pending(answer: &Answer) -> (String, String) {
    assert_eq!(answer.status, 200, "{}", answer.body);
    let cookie = cookies(answer)[0];
    for part in ["HttpOnly", "SameSite=Strict", "Path=/pair", "Max-Age=120"] {
        assert!(cookie.contains(part), "{cookie}");
    }
    let code = json(answer)["code"].as_str().expect("a code").to_owned();
    (cookie.split(';').next().expect("a value").to_owned(), code)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_link_page_needs_no_session_and_holds_no_token() {
    let running = start();
    let (_, token) = offer(&running);
    let page = get(running.port, "/pair", "").await;
    assert_eq!(page.status, 200);
    assert!(page.body.contains("<script>"));
    assert!(page.body.contains("/pair/claim"));
    assert!(page.body.contains("history.replaceState"));
    assert!(page.body.contains("--accent: #0a0b0c;"), "the app's theme");
    assert!(!page.body.contains(&token));
    assert_eq!(page.header("cache-control"), Some("no-store"));
    assert!(page.header("content-security-policy").is_some());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_device_is_signed_in_after_its_code_is_confirmed() {
    let running = start();
    let port = running.port;
    let (id, token) = offer(&running);
    let (cookie, code) = pending(&claim(port, &token).await);

    let waiting = ask(port, &cookie).await;
    assert_eq!(json(&waiting)["state"], "waiting");
    assert!(cookies(&waiting).is_empty(), "no session before the code");
    let status = running.server.pairing_status(id);
    assert!(
        matches!(status, PairingStatus::Connected { ref address, .. } if address == "127.0.0.1"),
        "{status:?}"
    );

    running.server.confirm_pairing(id, &code);
    let done = ask(port, &cookie).await;
    assert_eq!(
        (done.status, json(&done)["state"].clone()),
        (200, "signedIn".into())
    );
    let set = cookies(&done);
    let session = set
        .iter()
        .find(|c| c.starts_with("omniterm_session="))
        .expect("a session cookie");
    for part in ["HttpOnly", "SameSite=Strict", "Path=/"] {
        assert!(session.contains(part), "{session}");
    }
    assert!(set.iter().any(|c| c.starts_with("omniterm_device=")));
    let session = session.split(';').next().expect("a value");
    assert_eq!(get(port, "/", session).await.status, 200);
    assert_eq!(running.server.pairing_status(id), PairingStatus::SignedIn);

    // Single use: neither the token nor the pending cookie works again.
    assert_eq!(claim(port, &token).await.status, 410);
    let again = ask(port, &cookie).await;
    assert_eq!(again.status, 410);
    assert!(cookies(&again).is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_endpoints_refuse_other_origins() {
    let running = start();
    let port = running.port;
    let (id, token) = offer(&running);
    for path in ["/pair/claim", "/pair/status"] {
        let more = "Origin: http://evil.example\r\n";
        let answer = send("POST", port, path, more, &format!("token={token}")).await;
        assert_eq!(answer.status, 403, "{path}");
        let none = send("POST", port, path, "", &format!("token={token}")).await;
        assert_eq!(none.status, 403, "{path}");
    }
    assert!(matches!(
        running.server.pairing_status(id),
        PairingStatus::Waiting { .. }
    ));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn guessing_tokens_locks_the_guesser_out() {
    let running = start();
    let port = running.port;
    let (_, token) = offer(&running);
    for _ in 0..5 {
        assert_eq!(claim(port, &"0".repeat(64)).await.status, 410);
    }
    let locked = claim(port, &token).await;
    assert_eq!(locked.status, 429, "even with the right token");
    assert!(locked.header("retry-after").is_some());
    assert!(cookies(&locked).is_empty());
    assert_eq!(running.fake.locks.lock().len(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_client_locked_for_wrong_passwords_cannot_claim() {
    let running = start();
    let port = running.port;
    let (_, token) = offer(&running);
    for name in ["a", "b", "c", "d"] {
        for _ in 0..5 {
            assert_eq!(login(port, name, "wrong").await.status, 401);
        }
    }
    assert_eq!(claim(port, &token).await.status, 429);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn signing_all_devices_out_and_stopping_cancel_a_pairing() {
    let running = start();
    let port = running.port;
    let (id, token) = offer(&running);
    let (cookie, code) = pending(&claim(port, &token).await);
    running.server.confirm_pairing(id, &code);
    running.server.sign_out_all();
    assert_eq!(running.server.pairing_status(id), PairingStatus::Cancelled);
    assert_eq!(ask(port, &cookie).await.status, 410);

    let (id, _) = offer(&running);
    running.server.stop();
    assert_eq!(running.server.pairing_status(id), PairingStatus::Cancelled);
    let url = running.server.urls().remove(0);
    assert!(running.server.start_pairing(&url).is_err(), "stopped");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn only_the_server_s_own_addresses_get_a_link_and_it_is_masked() {
    let running = start();
    assert!(running.server.start_pairing("http://evil.example").is_err());
    let url = running.server.urls().remove(0);
    let offer = running.server.start_pairing(&url).expect("an offer");
    assert_eq!(offer.expires_in, 120);
    assert!(offer.qr.len() >= 21);
    assert!(offer.qr.iter().all(|row| row.len() == offer.qr.len()));
    assert!(offer
        .qr
        .iter()
        .all(|row| row.bytes().all(|b| b == b'0' || b == b'1')));
    let shown = format!("{offer:?}");
    assert!(!shown.contains("pair#"), "{shown}");
    assert!(!shown.contains(&offer.qr[0]), "{shown}");
}
