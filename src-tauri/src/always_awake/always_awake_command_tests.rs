//! The commands the Always Awake dialog invokes.

use super::*;

#[test]
fn get_state_loads_from_disk_on_the_first_call() {
    let fixture = Fixture::new();
    fixture.write_state_file(r#"{"enabled":true,"mode":"always","expires_at_ms":4102444800000}"#);

    let status = block_on(get_state(fixture.handle(), fixture.state())).expect("get_state");
    assert!(status.enabled);
    assert_eq!(status.mode, AwakeMode::Always);
    assert_eq!(status.expires_at_ms, 4_102_444_800_000);
}

#[test]
fn set_state_rejects_an_expiry_that_has_already_passed() {
    let fixture = Fixture::new();
    let error = block_on(set_state(
        fixture.handle(),
        fixture.state(),
        true,
        false,
        true,
        AwakeMode::Always,
        1,
    ))
    .expect_err("a past expiry is not a schedule");
    // Elsewhere the platform is refused before the schedule is looked at.
    let reason = if cfg!(windows) { "future" } else { "Windows" };
    assert!(error.contains(reason), "unexpected message: {error}");
    assert!(
        !fixture.state_file().exists(),
        "a rejected schedule is not persisted"
    );
}

#[test]
fn enabling_reports_the_platform_it_needs() {
    let fixture = Fixture::new();
    let result = block_on(set_state(
        fixture.handle(),
        fixture.state(),
        true,
        false,
        true,
        AwakeMode::Always,
        4_102_444_800_000,
    ));
    if cfg!(windows) {
        let status = result.expect("Windows accepts a future schedule");
        assert!(status.enabled);
        assert_eq!(status.expires_at_ms, 4_102_444_800_000);
        assert!(
            fixture.state_file().exists(),
            "an accepted schedule is persisted"
        );
    } else {
        let error = result.expect_err("Always Awake is Windows-only");
        assert!(error.contains("Windows"), "unexpected message: {error}");
    }
}

#[test]
fn switching_off_keeps_the_configuration_and_is_allowed_on_every_platform() {
    let fixture = Fixture::new();
    let status = block_on(set_state(
        fixture.handle(),
        fixture.state(),
        false,
        true,
        false,
        AwakeMode::Always,
        1,
    ))
    .expect("switch off");
    assert!(!status.enabled && status.always_awake && !status.allow_screen_sleep);
    assert_eq!((status.mode, status.expires_at_ms), (AwakeMode::Always, 1));
    assert_eq!(
        wanted_request(&fixture.state().stored.lock().unwrap(), 5),
        SleepRequest::None
    );
}

#[test]
fn only_the_schedule_mode_needs_a_deadline() {
    let fixture = Fixture::new();
    for (always_awake, mode) in [(true, AwakeMode::Always), (false, AwakeMode::ActiveOnly)] {
        let result = block_on(set_state(
            fixture.handle(),
            fixture.state(),
            true,
            always_awake,
            true,
            mode,
            0,
        ));
        assert_eq!(result.is_ok(), cfg!(windows));
    }
}
