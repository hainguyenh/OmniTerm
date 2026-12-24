//! The HTTP side: sign-in, sign-out, the app's files and the way to `/ws`.

use std::convert::Infallible;
use std::net::IpAddr;
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use http_body_util::Full;
use hyper::body::Incoming;
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::OwnedSemaphorePermit;
use tokio::time::timeout;
use tokio_util::sync::CancellationToken;

use crate::login;
use crate::pair_http;
use crate::server::Shared;
use crate::sessions::{SessionKey, Sessions};
use crate::socket::{self, Peer};

pub(crate) const SESSION_COOKIE: &str = "omniterm_session";
const MARKER: &str = r#"<meta name="omniterm-web" content="1">"#;

pub(crate) type Answer = Response<Full<Bytes>>;
pub(crate) type Session = Option<(SessionKey, CancellationToken)>;

/// Serves one connection, until it closes or turns into a WebSocket.
pub(crate) async fn serve<S>(
    shared: Arc<Shared>,
    stream: S,
    address: IpAddr,
    slot: Arc<OwnedSemaphorePermit>,
) where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let limits = shared.limits.clone();
    let service = hyper::service::service_fn(move |request| {
        let (shared, slot) = (shared.clone(), slot.clone());
        async move { Ok::<_, Infallible>(respond(shared, address, slot, request).await) }
    });
    let connection = hyper::server::conn::http1::Builder::new()
        .timer(TokioTimer::new())
        .header_read_timeout(limits.header_timeout)
        .max_buf_size(32 << 10)
        .serve_connection(TokioIo::new(stream), service)
        .with_upgrades();
    tokio::pin!(connection);
    let finished = tokio::select! {
        finished = connection.as_mut() => finished,
        () = tokio::time::sleep(limits.http_lifetime) => {
            connection.as_mut().graceful_shutdown();
            match timeout(Duration::from_secs(30), connection).await {
                Ok(finished) => finished,
                Err(_) => return,
            }
        }
    };
    if let Err(e) = finished {
        log::debug!("web access connection: {e}");
    }
}

async fn respond(
    shared: Arc<Shared>,
    address: IpAddr,
    slot: Arc<OwnedSemaphorePermit>,
    request: Request<Incoming>,
) -> Answer {
    let Some(host) = host_of(request.headers()) else {
        let answer = text(StatusCode::BAD_REQUEST, "bad Host header");
        return secured(answer, None, shared.tls);
    };
    let tls = shared.tls;
    let answer = route(shared, address, slot, &host, request).await;
    secured(answer, Some(&host), tls)
}

async fn route(
    shared: Arc<Shared>,
    address: IpAddr,
    slot: Arc<OwnedSemaphorePermit>,
    host: &str,
    request: Request<Incoming>,
) -> Answer {
    let session = session_of(&shared.sessions, request.headers());
    let method = request.method().clone();
    let path = request.uri().path().to_owned();
    if method == Method::POST {
        if !same_origin(request.headers(), host) {
            return text(
                StatusCode::FORBIDDEN,
                "requests from other sites are refused",
            );
        }
        return match path.as_str() {
            "/login" => login::login(&shared, address, request).await,
            "/logout" => login::logout(&shared, session, request.headers()),
            "/pair/claim" => pair_http::claim(&shared, address, request).await,
            "/pair/status" => pair_http::status(&shared, address, request.headers()),
            _ => text(StatusCode::NOT_FOUND, "not found"),
        };
    }
    if method != Method::GET && method != Method::HEAD {
        let mut answer = text(StatusCode::METHOD_NOT_ALLOWED, "method not allowed");
        set(&mut answer, header::ALLOW, "GET, HEAD, POST");
        return answer;
    }
    // Where a sign-in link leads: no session yet, and nothing of the app on it.
    if path == "/pair" {
        return pair_http::page(&shared).await;
    }
    if path == "/login" {
        return match session {
            Some(_) => redirect("/"),
            None => login::page(&shared, StatusCode::OK, None, "").await,
        };
    }
    let Some((key, ended)) = session else {
        return match path.as_str() {
            "/" => redirect("/login"),
            _ => text(StatusCode::UNAUTHORIZED, "sign in first"),
        };
    };
    if path == "/ws" {
        // How the app asks whether it is still signed in: 401 above, else this.
        if !request.headers().contains_key(header::UPGRADE) {
            return text(StatusCode::UPGRADE_REQUIRED, "WebSocket only");
        }
        if method != Method::GET || !same_origin(request.headers(), host) {
            return text(
                StatusCode::FORBIDDEN,
                "requests from other sites are refused",
            );
        }
        let peer = Peer {
            address,
            key,
            ended,
            slot,
        };
        return socket::upgrade(shared, request, peer);
    }
    asset(shared, &path).await
}

fn session_of(sessions: &Sessions, headers: &HeaderMap) -> Session {
    cookies(headers, SESSION_COOKIE).find_map(|token| {
        let key = Sessions::key(token);
        sessions.touch(&key).map(|ended| (key, ended))
    })
}

/// The values of the cookie `name`.
pub(crate) fn cookies<'a>(headers: &'a HeaderMap, name: &'a str) -> impl Iterator<Item = &'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .filter(move |(found, _)| *found == name)
        .map(|(_, value)| value)
}

/// The one `Host` header, if it looks like an authority. It is echoed into the
/// content security policy.
fn host_of(headers: &HeaderMap) -> Option<String> {
    let mut hosts = headers.get_all(header::HOST).iter();
    let host = hosts.next()?.to_str().ok()?;
    let plain = |c: char| c.is_ascii_alphanumeric() || ".-_:[]".contains(c);
    (hosts.next().is_none() && !host.is_empty() && host.len() <= 255 && host.chars().all(plain))
        .then(|| host.to_owned())
}

/// Whether the one `Origin` header names the same authority as `Host`.
pub(crate) fn same_origin(headers: &HeaderMap, host: &str) -> bool {
    let mut origins = headers.get_all(header::ORIGIN).iter();
    let (Some(origin), None) = (origins.next(), origins.next()) else {
        return false;
    };
    origin.to_str().is_ok_and(|origin| {
        origin
            .strip_prefix("http://")
            .or_else(|| origin.strip_prefix("https://"))
            .is_some_and(|authority| authority.eq_ignore_ascii_case(host))
    })
}

/// The bundle path a request names, or `None` for anything that could leave
/// the bundle.
pub(crate) fn asset_path(raw: &str) -> Option<String> {
    let lower = raw.to_ascii_lowercase();
    if ["%2e", "%2f", "%5c", "%00"]
        .iter()
        .any(|e| lower.contains(e))
    {
        return None;
    }
    let path = percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .ok()?;
    let forbidden = |c: char| c.is_control() || matches!(c, '\\' | '%' | ':');
    let segments_ok = path
        .strip_prefix('/')?
        .split('/')
        .all(|segment| !matches!(segment, "" | "." | ".."));
    (segments_ok && !path.chars().any(forbidden)).then(|| path.into_owned())
}

async fn asset(shared: Arc<Shared>, raw: &str) -> Answer {
    let path = match raw {
        "/" => Some("/index.html".to_owned()),
        _ => asset_path(raw),
    };
    let Some(path) = path else {
        return text(StatusCode::NOT_FOUND, "not found");
    };
    let wanted = path.clone();
    let found = tokio::task::spawn_blocking(move || shared.backend.asset(&wanted)).await;
    let Ok(Some(asset)) = found else {
        return text(StatusCode::NOT_FOUND, "not found");
    };
    let (body, cache) = if path == "/index.html" {
        (marked(asset.bytes), "no-store")
    } else if path.starts_with("/assets/") {
        (asset.bytes, "private, max-age=31536000, immutable")
    } else {
        (asset.bytes, "private, no-cache")
    };
    let mut answer = Response::new(Full::new(Bytes::from(body)));
    let kind = HeaderValue::from_str(&asset.mime)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    answer.headers_mut().insert(header::CONTENT_TYPE, kind);
    set(&mut answer, header::CACHE_CONTROL, cache);
    answer
}

/// `index.html` with the marker that switches the frontend to the web
/// transport, right after `<head>`.
pub(crate) fn marked(html: Vec<u8>) -> Vec<u8> {
    let lower = html.to_ascii_lowercase();
    let after_head = lower
        .windows(6)
        .position(|w| w.starts_with(b"<head") && (w[5] == b'>' || w[5].is_ascii_whitespace()))
        .and_then(|start| Some(start + lower[start..].iter().position(|b| *b == b'>')? + 1));
    let at = after_head.unwrap_or(0);
    [&html[..at], MARKER.as_bytes(), &html[at..]].concat()
}

pub(crate) fn set(answer: &mut Answer, name: HeaderName, value: &str) {
    if let Ok(value) = HeaderValue::from_str(value) {
        answer.headers_mut().insert(name, value);
    }
}

pub(crate) fn typed(status: StatusCode, kind: &str, body: String) -> Answer {
    let mut answer = Response::new(Full::new(Bytes::from(body)));
    *answer.status_mut() = status;
    set(&mut answer, header::CONTENT_TYPE, kind);
    answer
}

pub(crate) fn text(status: StatusCode, body: &str) -> Answer {
    typed(status, "text/plain; charset=utf-8", body.to_owned())
}

pub(crate) fn redirect(to: &str) -> Answer {
    let mut answer = text(StatusCode::SEE_OTHER, "");
    set(&mut answer, header::LOCATION, to);
    answer
}

/// The headers every answer carries.
fn secured(mut answer: Answer, host: Option<&str>, tls: bool) -> Answer {
    let sockets = host.map_or_else(String::new, |h| format!(" ws://{h} wss://{h}"));
    let policy = format!(
        "default-src 'self'; connect-src 'self'{sockets}; script-src 'self' 'unsafe-inline'; \
         style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; \
         media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; \
         form-action 'self'; frame-ancestors 'none'"
    );
    set(&mut answer, header::CONTENT_SECURITY_POLICY, &policy);
    set(&mut answer, header::X_FRAME_OPTIONS, "DENY");
    set(&mut answer, header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    // Not `no-referrer`: with it browsers send `Origin: null` on form posts.
    set(&mut answer, header::REFERRER_POLICY, "same-origin");
    if tls {
        // Short: it covers every port of a host name, not only this one.
        set(
            &mut answer,
            header::STRICT_TRANSPORT_SECURITY,
            "max-age=86400",
        );
    }
    if !answer.headers().contains_key(header::CACHE_CONTROL) {
        set(&mut answer, header::CACHE_CONTROL, "no-store");
    }
    answer
}

#[cfg(test)]
#[path = "http_tests.rs"]
mod http_tests;
