use crate::test_support::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn without_a_session_only_the_sign_in_page_answers() {
    let running = start();
    let port = running.port;
    let root = get(port, "/", "").await;
    assert_eq!(
        (root.status, root.header("location")),
        (303, Some("/login"))
    );
    for path in [
        "/index.html",
        "/assets/app.js",
        "/favicon.svg",
        "/ws",
        "/none",
    ] {
        let answer = get(port, path, "").await;
        assert_eq!(answer.status, 401, "{path}");
        assert!(!answer.body.contains("run()"), "{path}");
    }
    let forged = format!("omniterm_session={}", "0".repeat(64));
    assert_eq!(get(port, "/assets/app.js", &forged).await.status, 401);
    let page = get(port, "/login", "").await;
    assert_eq!(page.status, 200);
    assert!(page.body.contains(r#"action="/login""#));
    assert_eq!(page.header("cache-control"), Some("no-store"));
    assert!(page.body.contains("--accent: #0a0b0c;"), "the app's theme");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn signing_in_opens_the_app() {
    let running = start();
    let port = running.port;
    let answer = login(port, &USERNAME, &PASSWORD).await;
    assert_eq!((answer.status, answer.header("location")), (303, Some("/")));
    let cookie = answer.header("set-cookie").expect("a cookie");
    for part in ["HttpOnly", "SameSite=Strict", "Path=/"] {
        assert!(cookie.contains(part), "{cookie}");
    }
    assert!(!cookie.contains("Secure"), "{cookie}");
    let session = cookie.split(';').next().expect("a value");
    let (name, value) = session.split_once('=').expect("a pair");
    assert_eq!((name, value.len()), ("omniterm_session", 64));
    assert!(value.bytes().all(|b| b.is_ascii_hexdigit()));

    let index = get(port, "/", session).await;
    assert_eq!(index.status, 200);
    assert!(index
        .body
        .contains(r#"<head><meta name="omniterm-web" content="1"><title>"#));
    assert_eq!(index.header("cache-control"), Some("no-store"));
    let named = get(port, "/index.html", session).await;
    assert_eq!(named.body, index.body);

    let script = get(port, "/assets/app.js?v=1", session).await;
    assert_eq!((script.status, script.body.as_str()), (200, "run()"));
    assert_eq!(script.header("content-type"), Some("text/javascript"));
    assert_eq!(
        script.header("cache-control"),
        Some("private, max-age=31536000, immutable")
    );
    let icon = get(port, "/favicon.svg", session).await;
    assert_eq!(icon.header("cache-control"), Some("private, no-cache"));
    let head = send("HEAD", port, "/", &format!("Cookie: {session}\r\n"), "").await;
    assert_eq!((head.status, head.body.as_str()), (200, ""));
    let again = get(port, "/login", session).await;
    assert_eq!(again.header("location"), Some("/"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn unknown_and_escaping_paths_are_not_found() {
    let running = start();
    let session = sign_in(running.port).await;
    for path in [
        "/none",
        "/settings",
        "/assets/none.js",
        "/assets/../index.html",
        "/%2e%2e/secret",
        "/assets%2fapp.js",
        "/assets%5capp.js",
        "/assets\\app.js",
        "/favicon.svg%00",
        "//favicon.svg",
    ] {
        let answer = get(running.port, path, &session).await;
        // hyper itself refuses some of these, with 400.
        assert!(
            matches!(answer.status, 400 | 404),
            "{path}: {}",
            answer.status
        );
        assert!(!answer.body.contains("<title>App"), "{path}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_answer_carries_the_security_headers() {
    let running = start();
    let port = running.port;
    let session = sign_in(port).await;
    let answers = [
        get(port, "/login", "").await,
        get(port, "/", "").await,
        get(port, "/assets/app.js", "").await,
        get(port, "/", &session).await,
        get(port, "/none", &session).await,
        login(port, "nobody", "wrong").await,
    ];
    for answer in &answers {
        let csp = answer.header("content-security-policy").expect("a policy");
        let sockets = format!("connect-src 'self' ws://127.0.0.1:{port} wss://127.0.0.1:{port};");
        for part in [
            "default-src 'self';",
            sockets.as_str(),
            "script-src 'self' 'unsafe-inline';",
            "style-src 'self' 'unsafe-inline';",
            "img-src 'self' data: blob:;",
            "font-src 'self' data:;",
            "media-src 'self' blob:;",
            "worker-src 'self' blob:;",
            "object-src 'none';",
            "base-uri 'self';",
            "form-action 'self';",
            "frame-ancestors 'none'",
        ] {
            assert!(csp.contains(part), "{csp}");
        }
        assert_eq!(answer.header("x-frame-options"), Some("DENY"));
        assert_eq!(answer.header("x-content-type-options"), Some("nosniff"));
        assert_eq!(answer.header("referrer-policy"), Some("same-origin"));
        assert_eq!(answer.header("strict-transport-security"), None);
        assert!(answer.header("cache-control").is_some());
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn five_wrong_passwords_lock_out_even_the_right_one() {
    let running = start();
    let port = running.port;
    for attempt in 0..5 {
        let answer = login(port, &USERNAME, "not the password").await;
        assert_eq!(answer.status, 401, "attempt {attempt}");
        assert!(answer.body.contains(r#"<p role="alert">"#));
        assert!(answer.header("set-cookie").is_none());
    }
    let answer = login(port, &USERNAME, &PASSWORD).await;
    assert_eq!(answer.status, 429);
    assert!(answer.header("set-cookie").is_none());
    let wait: u64 = answer
        .header("retry-after")
        .and_then(|v| v.parse().ok())
        .expect("seconds");
    assert!((50..=60).contains(&wait), "{wait}");
    assert!(answer.body.contains("Too many attempts"));
    let told = running.fake.locks.lock().clone();
    let lock = crate::SignInLock {
        address: "127.0.0.1".to_owned(),
        seconds: 60,
    };
    assert_eq!(told, [lock]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_browser_that_signed_in_before_is_not_locked_out_by_a_stranger() {
    let running = start();
    let port = running.port;
    let answer = login(port, &USERNAME, &PASSWORD).await;
    let device = answer
        .headers
        .iter()
        .find(|(_, value)| value.starts_with("omniterm_device="))
        .map(|(_, value)| value.clone())
        .expect("a device cookie");
    for part in ["HttpOnly", "SameSite=Strict", "Path=/login", "Max-Age="] {
        assert!(device.contains(part), "{device}");
    }
    let device = device.split(';').next().expect("a value");
    // Being known is not being signed in.
    assert_eq!(get(port, "/assets/app.js", device).await.status, 401);

    for _ in 0..5 {
        login(port, &USERNAME, "not the password").await;
    }
    assert_eq!(login(port, &USERNAME, &PASSWORD).await.status, 429);
    let known = |password: &str| {
        let more = format!("{}Cookie: {device}\r\n", origin(port));
        let body = form(&USERNAME, password);
        async move { send("POST", port, "/login", &more, &body).await.status }
    };
    assert_eq!(known(&PASSWORD).await, 303);
    for _ in 0..5 {
        assert_eq!(known("not the password").await, 401);
    }
    assert_eq!(known(&PASSWORD).await, 429, "it has a limit of its own");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_forwarded_address_does_not_escape_the_lockout() {
    let running = start();
    let port = running.port;
    for n in 0..6 {
        let more = format!("{}X-Forwarded-For: 10.0.0.{n}\r\n", origin(port));
        let body = form(&USERNAME, "not the password");
        let answer = send("POST", port, "/login", &more, &body).await;
        assert_eq!(answer.status, if n < 5 { 401 } else { 429 });
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn posts_and_sockets_from_another_origin_are_refused() {
    let running = start();
    let port = running.port;
    let session = sign_in(port).await;
    let body = form(&USERNAME, &PASSWORD);
    let other_port = format!("Origin: http://127.0.0.1:{}\r\n", port.wrapping_add(1));
    for origin in [
        "",
        "Origin: null\r\n",
        "Origin: https://evil.example\r\n",
        other_port.as_str(),
    ] {
        let answer = send("POST", port, "/login", origin, &body).await;
        assert_eq!(answer.status, 403, "{origin}");
        assert!(answer.header("set-cookie").is_none());
        let more = format!("{origin}Cookie: {session}\r\n");
        assert_eq!(send("POST", port, "/logout", &more, "").await.status, 403);
    }
    assert_eq!(get(port, "/", &session).await.status, 200);

    let stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connects");
    let authority = format!("127.0.0.1:{port}");
    let refused = upgrade(stream, &authority, &session, "https://evil.example").await;
    assert_eq!(refused.err(), Some(403));
    assert!(running.fake.clients.lock().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_socket_needs_a_session_before_the_upgrade() {
    let running = start();
    let port = running.port;
    let stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connects");
    let authority = format!("127.0.0.1:{port}");
    let refused = upgrade(stream, &authority, "", &format!("http://{authority}")).await;
    assert_eq!(refused.err(), Some(401));
    assert!(running.fake.clients.lock().is_empty());
    // How the frontend tells "signed out" from "the server is gone".
    let session = sign_in(port).await;
    assert_eq!(get(port, "/ws", &session).await.status, 426);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bad_requests_are_refused() {
    let running = start();
    let port = running.port;
    let big = form(&USERNAME, &"p".repeat(9000));
    let answer = send("POST", port, "/login", &origin(port), &big).await;
    assert!(matches!(answer.status, 413 | 0), "{}", answer.status);
    assert!(answer.header("set-cookie").is_none());

    let fits = form(&USERNAME, &"é".repeat(256));
    let answer = send("POST", port, "/login", &origin(port), &fits).await;
    assert_eq!(answer.status, 401);

    let stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connects");
    let request = "GET /login HTTP/1.1\r\nHost: a b;c\r\nConnection: close\r\n\r\n";
    assert_eq!(exchange(stream, request.as_bytes()).await.status, 400);

    assert_eq!(send("PUT", port, "/", "", "").await.status, 405);
    let posted = send("POST", port, "/other", &origin(port), "").await;
    assert_eq!(posted.status, 404);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_forwarding_proxy_that_ends_tls_gets_a_secure_cookie() {
    let running = start();
    let port = running.port;
    let more = format!("{}X-Forwarded-Proto: https\r\n", origin(port));
    let body = form(&USERNAME, &PASSWORD);
    let answer = send("POST", port, "/login", &more, &body).await;
    let cookie = answer.header("set-cookie").expect("a cookie");
    assert!(cookie.ends_with("; Secure"), "{cookie}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn signing_out_ends_that_session_only() {
    let running = start();
    let port = running.port;
    let first = sign_in(port).await;
    let second = sign_in(port).await;
    assert_ne!(first, second);
    let mut gone = socket(port, &first).await;
    let mut stays = socket(port, &second).await;
    json_message(&mut gone).await;
    json_message(&mut stays).await;

    let more = format!("{}Cookie: {first}\r\n", origin(port));
    let answer = send("POST", port, "/logout", &more, "").await;
    assert_eq!(answer.header("location"), Some("/login"));
    let cleared = answer.header("set-cookie").expect("a cookie");
    assert!(cleared.starts_with("omniterm_session=;") && cleared.contains("Max-Age=0"));

    assert_eq!(close_code(&mut gone).await, 4401);
    assert_eq!(get(port, "/", &first).await.status, 303);
    assert_eq!(get(port, "/", &second).await.status, 200);
    invoke(&mut stays, 1, "echo", serde_json::json!(5)).await;
    assert_eq!(json_message(&mut stays).await["ok"], 5);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_locked_address_is_answered_without_hashing() {
    let running = start();
    let port = running.port;
    for _ in 0..5 {
        login(port, &USERNAME, "not the password").await;
    }
    // Every hash slot is taken: only a path without hashing can answer.
    let slots = running.server.shared.verifier.slots.clone();
    let _held = slots.try_acquire_many_owned(2).expect("both free");
    assert_eq!(login(port, &USERNAME, &PASSWORD).await.status, 429);
}
