use super::*;

#[test]
fn only_plain_bundle_paths_pass() {
    assert_eq!(asset_path("/assets/x.js").as_deref(), Some("/assets/x.js"));
    assert_eq!(asset_path("/a%20b.png").as_deref(), Some("/a b.png"));
    assert_eq!(asset_path("/a..b.js").as_deref(), Some("/a..b.js"));
    for bad in [
        "",
        "x",
        "/..",
        "/../x",
        "/assets/../../x",
        "/./x",
        "//x",
        "/x/",
        "/a\\b",
        "/c:/x",
        "/%2e%2e/x",
        "/%2E%2E/x",
        "/a%2fb",
        "/a%5Cb",
        "/a%00",
        "/%252e%252e/x",
        "/%0a",
        "/%ff",
    ] {
        assert_eq!(asset_path(bad), None, "{bad}");
    }
}

#[test]
fn the_marker_follows_the_head_tag() {
    let marked_text = |html: &str| String::from_utf8(marked(html.into())).expect("UTF-8");
    assert_eq!(
        marked_text("<html><HEAD lang=\"en\"><title>"),
        format!("<html><HEAD lang=\"en\">{MARKER}<title>")
    );
    assert_eq!(
        marked_text("<header></header><head>x"),
        format!("<header></header><head>{MARKER}x")
    );
    assert_eq!(marked_text("plain"), format!("{MARKER}plain"));
}

#[test]
fn the_origin_must_name_the_host() {
    let origin = |values: &[&str]| {
        let mut headers = HeaderMap::new();
        for value in values {
            let value = HeaderValue::from_str(value).expect("a header");
            headers.append(header::ORIGIN, value);
        }
        same_origin(&headers, "Host.example:7681")
    };
    assert!(origin(&["http://host.example:7681"]));
    assert!(origin(&["https://host.example:7681"]));
    assert!(!origin(&[]));
    assert!(!origin(&["null"]));
    assert!(!origin(&["host.example:7681"]));
    assert!(!origin(&["http://host.example"]));
    assert!(!origin(&["http://host.example:7681.evil"]));
    assert!(!origin(&[
        "http://host.example:7681",
        "http://host.example:7681"
    ]));
}
