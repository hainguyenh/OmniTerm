//! Signing in and out.

use std::net::IpAddr;
use std::time::Instant;

use bytes::Bytes;
use http_body_util::{BodyExt as _, LengthLimitError, Limited};
use hyper::body::Incoming;
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::{Request, StatusCode};
use tokio::time::timeout;

use crate::devices::DEVICE_LIFETIME;
use crate::http::{cookies, redirect, set, text, typed, Answer, Session, SESSION_COOKIE};
use crate::lockout::{Attempt, Guest};
use crate::login_page;
use crate::server::Shared;

/// Tells a browser that signed in before from a stranger. It signs nobody in.
pub(crate) const DEVICE_COOKIE: &str = "omniterm_device";
pub(crate) const MAX_LOGIN_BODY: usize = 8 << 10;

pub(crate) async fn login(shared: &Shared, address: IpAddr, request: Request<Incoming>) -> Answer {
    let secure = shared.tls || forwarded_https(request.headers());
    let device = cookies(request.headers(), DEVICE_COOKIE)
        .find_map(|token| shared.devices.recognize(token, Instant::now()));
    let body = match read_body(shared, request).await {
        Ok(body) => body,
        Err(answer) => return *answer,
    };
    let (mut username, mut password) = (String::new(), String::new());
    for (name, value) in form_urlencoded::parse(&body) {
        match name.as_ref() {
            "username" => username = value.into_owned(),
            "password" => password = value.into_owned(),
            _ => {}
        }
    }
    let shown: String = username.chars().take(crate::MAX_USERNAME_CHARS).collect();
    // Before the hash: a locked client learns nothing, even when it is right.
    let guest = device.map_or(Guest::Address(address), Guest::Device);
    let attempt = match Attempt::begin(&shared.lockout, guest, &username, Instant::now()) {
        Ok(attempt) => attempt,
        Err(wait) => {
            let seconds = wait.as_secs() + u64::from(wait.subsec_nanos() > 0);
            return locked(shared, seconds, &shown).await;
        }
    };
    if !shared.verifier.verify(&username, password).await {
        if let Some(lock) = attempt.fail(address, Instant::now()) {
            log::warn!("web access sign-in locked for {} s", lock.seconds);
            shared.backend.sign_in_locked(lock);
        }
        let message = "Wrong username or password.";
        return page(shared, StatusCode::UNAUTHORIZED, Some(message), &shown).await;
    }
    attempt.succeed();
    let Ok(token) = shared.sessions.create() else {
        return text(StatusCode::INTERNAL_SERVER_ERROR, "no session");
    };
    let mut answer = redirect("/");
    add_cookie(&mut answer, SESSION_COOKIE, &token, "Path=/", secure);
    if device.is_none() {
        remember_device(shared, &mut answer, secure);
    }
    answer
}

/// The request's body, within the limits for a sign-in.
pub(crate) async fn read_body(
    shared: &Shared,
    request: Request<Incoming>,
) -> Result<Bytes, Box<Answer>> {
    let body = Limited::new(request.into_body(), MAX_LOGIN_BODY).collect();
    let (status, why) = match timeout(shared.limits.body_timeout, body).await {
        Ok(Ok(body)) => return Ok(body.to_bytes()),
        Ok(Err(e)) if e.is::<LengthLimitError>() => {
            (StatusCode::PAYLOAD_TOO_LARGE, "request too large")
        }
        Ok(Err(_)) => (StatusCode::BAD_REQUEST, "request not read"),
        Err(_) => (StatusCode::REQUEST_TIMEOUT, "request timed out"),
    };
    Err(Box::new(text(status, why)))
}

/// Gives a browser that just signed in the cookie that gets it limits of its own.
pub(crate) fn remember_device(shared: &Shared, answer: &mut Answer, secure: bool) {
    if let Ok(token) = shared.devices.issue(Instant::now()) {
        let scope = format!("Path=/login; Max-Age={}", DEVICE_LIFETIME.as_secs());
        add_cookie(answer, DEVICE_COOKIE, &token, &scope, secure);
    }
}

pub(crate) fn logout(shared: &Shared, session: Session, headers: &HeaderMap) -> Answer {
    if let Some((key, _)) = session {
        shared.sessions.end(&key);
    }
    let secure = shared.tls || forwarded_https(headers);
    let mut answer = redirect("/login");
    add_cookie(&mut answer, SESSION_COOKIE, "", "Path=/; Max-Age=0", secure);
    answer
}

async fn locked(shared: &Shared, seconds: u64, username: &str) -> Answer {
    let wait = match seconds {
        1 => "1 second".to_owned(),
        2..=119 => format!("{seconds} seconds"),
        _ => format!("{} minutes", seconds.div_ceil(60)),
    };
    let message = format!("Too many attempts. Try again in {wait}.");
    let status = StatusCode::TOO_MANY_REQUESTS;
    let mut answer = page(shared, status, Some(&message), username).await;
    set(&mut answer, header::RETRY_AFTER, &seconds.to_string());
    answer
}

pub(crate) async fn page(
    shared: &Shared,
    status: StatusCode,
    error: Option<&str>,
    username: &str,
) -> Answer {
    let backend = shared.backend.clone();
    // A theme that cannot be read must not keep anyone from signing in.
    let theme = tokio::task::spawn_blocking(move || backend.login_theme())
        .await
        .unwrap_or_default();
    let body = login_page::render(theme.as_ref(), error, username);
    typed(status, "text/html; charset=utf-8", body)
}

pub(crate) fn add_cookie(answer: &mut Answer, name: &str, value: &str, scope: &str, secure: bool) {
    let secure = if secure { "; Secure" } else { "" };
    let cookie = format!("{name}={value}; HttpOnly; SameSite=Strict; {scope}{secure}");
    if let Ok(cookie) = HeaderValue::from_str(&cookie) {
        answer.headers_mut().append(header::SET_COOKIE, cookie);
    }
}

/// A tunnel that ends TLS in front of us says so. It only adds `Secure`.
pub(crate) fn forwarded_https(headers: &HeaderMap) -> bool {
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.trim().eq_ignore_ascii_case("https"))
}
