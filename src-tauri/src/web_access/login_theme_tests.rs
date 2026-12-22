use serde_json::json;

use super::*;

fn themes() -> Vec<Value> {
    [
        include_str!("../../builtinThemes/tokyoNight.json"),
        include_str!("../../builtinThemes/terminalPaper.json"),
    ]
    .map(|raw| serde_json::from_str(raw).expect("a bundled theme parses"))
    .to_vec()
}

#[test]
fn the_picked_theme_and_mode_give_the_colours() {
    let settings = json!({
        "themeChoice": "plugin:omniterm/terminal-paper@light",
        "themeId": "tokyo-night",
        "darkMode": true,
    });
    let theme = pick(&settings, &themes()).expect("a theme");
    assert!(!theme.dark);
    assert!(theme.square);
    assert_eq!(theme.card, "#DED9CF");
    assert_eq!(theme.accent, "#A96F28");
    assert_eq!(theme.on_accent, "#100F0E");
}

#[test]
fn older_settings_name_the_theme_and_the_mode_apart() {
    let settings = json!({ "themeId": "terminal-paper", "darkMode": false });
    let theme = pick(&settings, &themes()).expect("a theme");
    assert_eq!(theme.accent, "#A96F28");
}

#[test]
fn a_theme_that_is_gone_or_the_workbenchs_own_shows_the_fallback_in_its_mode() {
    for (choice, dark) in [
        ("plugin:omniterm/deleted@dark", true),
        ("plugin:omniterm/deleted@light", false),
        ("dark", true),
        ("light", false),
    ] {
        let settings = json!({ "themeChoice": choice });
        let theme = pick(&settings, &themes()).expect("a theme");
        assert_eq!(theme.dark, dark, "{choice}");
        if dark {
            assert_eq!(theme.accent, "#7aa2f7", "{choice}");
        }
        assert!(!theme.square, "{choice}");
    }
}
