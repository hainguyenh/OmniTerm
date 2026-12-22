use super::*;

#[test]
fn the_form_works_on_a_phone_without_script() {
    let page = render(None, None, "");
    for part in [
        r#"<meta name="viewport" content="width=device-width, initial-scale=1">"#,
        r#"<form method="post" action="/login">"#,
        r#"<label for="username">"#,
        r#"<label for="password">"#,
        r#"autocomplete="username""#,
        r#"autocomplete="current-password""#,
        "prefers-color-scheme: dark",
        "max-width: 360px",
    ] {
        assert!(page.contains(part), "{part}");
    }
    assert!(!page.contains("<script"));
    assert!(!page.contains("role=\"alert\""));
    assert!(!page.contains("http://") && !page.contains("https://"));
}

#[test]
fn it_names_its_own_icon_so_none_is_asked_for_without_a_session() {
    let page = render(None, None, "");
    assert!(page.contains(r#"<link rel="icon" href="data:,">"#));
}

#[test]
fn what_is_echoed_is_escaped() {
    let page = render(None, Some("<b>&</b>"), "\"><script>alert('x')</script>");
    assert!(page.contains(r#"<p role="alert">&lt;b&gt;&amp;&lt;/b&gt;</p>"#));
    assert!(!page.contains("<script"));
    assert!(page.contains("value=\"&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)"));
}

#[test]
fn it_takes_the_colours_of_the_app() {
    let theme = LoginTheme {
        dark: true,
        accent: "#7aa2f7".into(),
        ..LoginTheme::default()
    };
    let page = render(Some(&theme), None, "");
    let own = page.find("--accent: #2457d6").expect("the page's own");
    let app = page.find("--accent: #7aa2f7").expect("the app's");
    assert!(own < app, "the app's colours come last");
}
