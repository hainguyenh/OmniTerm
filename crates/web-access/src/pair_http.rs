//! The pages and calls of a device that opened a sign-in link (see `pairing`). It has no session,
//! so all it can do here is trade the link's token for a code and ask whether that was confirmed.

use std::net::IpAddr;
use std::time::Instant;

use hyper::body::Incoming;
use hyper::header::{self, HeaderMap};
use hyper::{Request, StatusCode};
use serde_json::{json, Value};

use crate::http::{cookies, set, typed, Answer, SESSION_COOKIE};
use crate::lockout::{Attempt, Guest};
use crate::login::{add_cookie, forwarded_https, read_body, remember_device};
use crate::pair_page;
use crate::pairing::{Device, Poll};
use crate::server::Shared;

/// The secret of a device waiting for its code to be confirmed.
const PAIR_COOKIE: &str = "omniterm_pair";
/// What wrong links count against in `lockout`, where a username stands for a password sign-in.
const SUBJECT: &str = "\u{1}pair";

pub(crate) async fn page(shared: &Shared) -> Answer {
    let backend = shared.backend.clone();
    let theme = tokio::task::spawn_blocking(move || backend.login_theme())
        .await
        .unwrap_or_default();
    let body = pair_page::render(theme.as_ref());
    typed(StatusCode::OK, "text/html; charset=utf-8", body)
}

/// Trades the link's token for a pending sign-in and the code to show.
pub(crate) async fn claim(shared: &Shared, address: IpAddr, request: Request<Incoming>) -> Answer {
    let secure = shared.tls || forwarded_https(request.headers());
    let agent = request
        .headers()
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    let device = Device::new(address, agent);
    let body = match read_body(shared, request).await {
        Ok(body) => body,
        Err(answer) => return *answer,
    };
    let token = form_urlencoded::parse(&body)
        .find_map(|(name, value)| (name == "token").then(|| value.into_owned()))
        .unwrap_or_default();
    // Before the token is looked at: a locked client learns nothing, even when it is right.
    let guest = Guest::Address(address);
    let attempt = match Attempt::begin(&shared.lockout, guest, SUBJECT, Instant::now()) {
        Ok(attempt) => attempt,
        Err(wait) => return locked(wait.as_secs().max(1)),
    };
    let claim = match shared.pairings.claim(&token, device) {
        Ok(Some(claim)) => claim,
        Ok(None) => {
            wrong(shared, attempt, address);
            return gone();
        }
        Err(_) => return reply(StatusCode::INTERNAL_SERVER_ERROR, &json!({})),
    };
    attempt.succeed();
    let mut answer = reply(StatusCode::OK, &json!({ "code": claim.code }));
    let scope = format!("Path=/pair; Max-Age={}", shared.pairings.ttl().as_secs());
    add_cookie(&mut answer, PAIR_COOKIE, &claim.secret, &scope, secure);
    answer
}

/// Whether the code was confirmed; signs the device in when it was.
pub(crate) fn status(shared: &Shared, address: IpAddr, headers: &HeaderMap) -> Answer {
    let secret = cookies(headers, PAIR_COOKIE).next().unwrap_or_default();
    let secure = shared.tls || forwarded_https(headers);
    let poll = shared.pairings.poll(secret, || shared.sessions.create());
    match poll {
        Ok(Poll::Waiting) => reply(StatusCode::OK, &json!({ "state": "waiting" })),
        Ok(Poll::SignedIn(session)) => {
            let mut answer = reply(StatusCode::OK, &json!({ "state": "signedIn" }));
            add_cookie(&mut answer, SESSION_COOKIE, &session, "Path=/", secure);
            add_cookie(
                &mut answer,
                PAIR_COOKIE,
                "",
                "Path=/pair; Max-Age=0",
                secure,
            );
            remember_device(shared, &mut answer, secure);
            answer
        }
        Ok(Poll::Gone) => gone(),
        Ok(Poll::Unknown) => {
            let guest = Guest::Address(address);
            match Attempt::begin(&shared.lockout, guest, SUBJECT, Instant::now()) {
                Ok(attempt) => {
                    wrong(shared, attempt, address);
                    gone()
                }
                Err(wait) => locked(wait.as_secs().max(1)),
            }
        }
        Err(_) => reply(StatusCode::INTERNAL_SERVER_ERROR, &json!({})),
    }
}

fn wrong(shared: &Shared, attempt: Attempt<'_>, address: IpAddr) {
    if let Some(lock) = attempt.fail(address, Instant::now()) {
        log::warn!("web access sign-in locked for {} s", lock.seconds);
        shared.backend.sign_in_locked(lock);
    }
}

fn reply(status: StatusCode, body: &Value) -> Answer {
    typed(status, "application/json", body.to_string())
}

fn gone() -> Answer {
    reply(StatusCode::GONE, &json!({ "state": "gone" }))
}

fn locked(seconds: u64) -> Answer {
    let mut answer = reply(StatusCode::TOO_MANY_REQUESTS, &json!({ "state": "locked" }));
    set(&mut answer, header::RETRY_AFTER, &seconds.to_string());
    answer
}
