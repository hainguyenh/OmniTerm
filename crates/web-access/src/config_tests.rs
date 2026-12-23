use super::*;
use crate::hash_password;

fn dir() -> tempfile::TempDir {
    tempfile::tempdir().expect("a temporary folder")
}

#[test]
fn the_default_is_off_and_local() {
    let config = WebConfig::default();
    assert_eq!(
        (config.username.as_str(), config.password_hash.as_str()),
        ("", "")
    );
    assert_eq!((config.port, config.network), (7681, false));
    assert_eq!(ConfigStore::new(dir().path()).load(), config);
}

#[test]
fn saving_replaces_the_file_and_leaves_nothing_behind() {
    let dir = dir();
    let store = ConfigStore::new(dir.path().join("nested"));
    let mut config = WebConfig {
        username: "someone".to_owned(),
        password_hash: "hash".to_owned(),
        port: 1234,
        network: true,
    };
    store.save(&config).expect("saves");
    config.port = 4321;
    store.save(&config).expect("saves again");
    assert_eq!(store.load(), config);
    let names: Vec<_> = std::fs::read_dir(dir.path().join("nested"))
        .expect("lists")
        .map(|entry| entry.expect("an entry").file_name())
        .collect();
    assert_eq!(names, ["web-access.json"]);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let file = dir.path().join("nested/web-access.json");
        let mode = std::fs::metadata(file).expect("metadata").permissions();
        assert_eq!(mode.mode() & 0o777, 0o600);
    }
}

#[test]
fn a_damaged_file_gives_the_defaults() {
    let dir = dir();
    std::fs::write(dir.path().join("web-access.json"), "{ half").expect("writes");
    assert_eq!(ConfigStore::new(dir.path()).load(), WebConfig::default());
}

#[test]
fn the_password_is_stored_and_shown_only_as_a_hash() {
    let dir = dir();
    let store = ConfigStore::new(dir.path());
    let mut bytes = [0u8; 12];
    getrandom::fill(&mut bytes).expect("random bytes");
    let password: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let config = WebConfig {
        username: "someone".to_owned(),
        password_hash: hash_password(&password).expect("hashes"),
        ..WebConfig::default()
    };
    store.save(&config).expect("saves");
    let written = std::fs::read_to_string(dir.path().join("web-access.json")).expect("reads");
    assert!(written.contains("$argon2id$"));
    assert!(!written.contains(&password));
    let debug = format!("{config:?} {config:#?}");
    assert!(!debug.contains(&password));
    assert!(!debug.contains("argon2"));
    assert!(!debug.contains("someone"));
    assert!(debug.contains("<redacted>"));
}
