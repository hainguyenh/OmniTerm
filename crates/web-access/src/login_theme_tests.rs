use super::*;

fn theme() -> LoginTheme {
    LoginTheme {
        dark: true,
        background: "#1a1b26".into(),
        card: "#16161e".into(),
        text: "#c0caf5".into(),
        muted: "#565f89".into(),
        border: "rgba(23, 23, 22, 0.16)".into(),
        accent: "#7aa2f7".into(),
        on_accent: "#1a1b26".into(),
        error: "#f7768e".into(),
        square: false,
    }
}

#[test]
fn the_colours_of_the_theme_are_declared() {
    let css = theme().css();
    for part in [
        "color-scheme: dark;",
        "--bg: #1a1b26;",
        "--line: rgba(23, 23, 22, 0.16);",
        "--accent: #7aa2f7;",
        "--on-accent: #1a1b26;",
    ] {
        assert!(css.contains(part), "{part} in {css}");
    }
    assert!(!css.contains("--radius"));
}

#[test]
fn a_square_light_theme_says_so() {
    let css = LoginTheme {
        dark: false,
        square: true,
        ..theme()
    }
    .css();
    assert!(css.contains("color-scheme: light;"));
    assert!(css.contains("--radius: 0;"));
}

#[test]
fn a_value_that_is_not_a_plain_colour_is_left_out() {
    for value in [
        "",
        "#12",
        "#gggggg",
        "red;} body{display:none",
        "url(https://example.test/x)",
        "rgb(1,2,3);} </style><script>",
        "rgb(var(--x))",
    ] {
        let css = LoginTheme {
            accent: value.into(),
            ..theme()
        }
        .css();
        assert!(!css.contains("--accent:"), "{value}");
        assert!(!css.contains('<'), "{value}");
    }
}
