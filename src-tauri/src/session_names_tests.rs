//! Naming terminals.

use super::*;

#[test]
fn a_name_is_kept_until_it_is_cleared() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let app = app.handle();
    rename(app, "mock_1", "  Build box ").expect("a name");
    assert_eq!(
        read(app).get("mock_1").map(String::as_str),
        Some("Build box")
    );
    rename(app, "mock_1", "").expect("cleared");
    assert!(!read(app).contains_key("mock_1"));
}

#[test]
fn a_damaged_file_means_no_names() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let app = app.handle();
    rename(app, "mock_1", "x").expect("a name");
    std::fs::write(file(app).expect("a path"), "{").expect("written");
    assert!(read(app).is_empty());
    rename(app, "mock_1", "").expect("written again");
}

#[test]
fn refuses_what_is_no_session_or_no_name() {
    assert!(checked("", "x").is_err());
    assert!(checked("a\nb", "x").is_err());
    assert!(checked(&"a".repeat(MAX_ID_BYTES + 1), "x").is_err());
    assert!(checked("a", "one\ntwo").is_err());
    assert!(checked("a", &"é".repeat(MAX_NAME_CHARS + 1)).is_err());
    assert!(checked("a", &"é".repeat(MAX_NAME_CHARS)).is_ok());
}

#[test]
fn names_of_ended_sessions_go_only_when_there_are_too_many() {
    let mut names: Names = (0..MAX_NAMES)
        .map(|n| (format!("s{n}"), "x".to_string()))
        .collect();
    tidy(&mut names, "new", |_| false);
    assert_eq!(names.len(), MAX_NAMES);
    names.insert("new".to_string(), "x".to_string());
    tidy(&mut names, "new", |id| id == "s1");
    assert_eq!(names.keys().collect::<Vec<_>>(), ["new", "s1"]);
}

#[test]
fn a_reader_never_sees_a_half_written_file() {
    let _guard = crate::test_support::lock();
    let app = crate::test_support::mock_app();
    let app = app.handle();
    rename(app, "mock_kept", "Build box").expect("a name");
    let done = std::sync::atomic::AtomicBool::new(false);
    std::thread::scope(|scope| {
        scope.spawn(|| {
            for n in 0..200 {
                rename(app, "mock_other", &format!("name {n}")).expect("a name");
            }
            done.store(true, std::sync::atomic::Ordering::Release);
        });
        while !done.load(std::sync::atomic::Ordering::Acquire) {
            assert!(read(app).contains_key("mock_kept"));
        }
    });
    rename(app, "mock_other", "").expect("cleared");
    rename(app, "mock_kept", "").expect("cleared");
}
