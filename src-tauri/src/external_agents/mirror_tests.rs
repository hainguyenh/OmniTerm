//! The desktop side of a mirror, with a stand-in for the helper.

use super::*;
use std::sync::mpsc;
use std::time::Duration;

/// Prints one frame, then repeats its first line of input and ends.
#[cfg(windows)]
fn stand_in() -> Command {
    let mut command = Command::new("cmd");
    command.args([
        "/d",
        "/q",
        "/v:on",
        "/c",
        r#"echo {"kind":"size","cols":80,"rows":24}& set /p typed=& echo {"kind":"data","data":!typed!}& echo {"kind":"end","reason":"exited"}"#,
    ]);
    command
}

#[cfg(not(windows))]
fn stand_in() -> Command {
    let mut command = Command::new("sh");
    command.args([
        "-c",
        r#"echo '{"kind":"size","cols":80,"rows":24}'; read typed; echo "{\"kind\":\"data\",\"data\":$typed}"; echo '{"kind":"end","reason":"exited"}'"#,
    ]);
    command
}

fn open(state: &ExternalAgentsState, owner: Option<&str>) -> (u32, mpsc::Receiver<MirrorFrame>) {
    let (sender, frames) = mpsc::channel();
    let sink: Sink = Box::new(move |frame| sender.send(frame).is_ok());
    let id = state
        .open(raw(stand_in()), owner.map(str::to_string), sink)
        .expect("the stand-in starts");
    (id, frames)
}

/// `cmd` must see its script as written, not with the quotes Rust adds.
#[cfg(windows)]
fn raw(command: Command) -> Command {
    use std::os::windows::process::CommandExt;
    let mut unquoted = Command::new(command.get_program());
    for arg in command.get_args() {
        unquoted.raw_arg(arg);
    }
    unquoted
}

#[cfg(not(windows))]
fn raw(command: Command) -> Command {
    command
}

fn next(frames: &mpsc::Receiver<MirrorFrame>) -> MirrorFrame {
    frames
        .recv_timeout(Duration::from_secs(20))
        .expect("a frame")
}

const SIZE: MirrorFrame = MirrorFrame::Size { cols: 80, rows: 24 };

#[test]
fn passes_frames_on_and_input_back_until_the_agent_exits() {
    let state = ExternalAgentsState::default();
    let (id, frames) = open(&state, None);
    assert_eq!(next(&frames), SIZE);
    state.input(id, None, "hello").expect("the helper reads");
    assert_eq!(
        next(&frames),
        MirrorFrame::Data {
            data: "hello".to_string()
        }
    );
    assert_eq!(
        next(&frames),
        MirrorFrame::End {
            reason: MirrorEnd::Exited
        }
    );
    assert!(
        frames.recv_timeout(Duration::from_secs(20)).is_err(),
        "nothing after the end"
    );
    assert!(state.input(id, None, "x").is_err());
}

#[test]
fn a_browser_reaches_only_what_it_opened() {
    let state = ExternalAgentsState::default();
    let (desktop, _desktop_frames) = open(&state, None);
    let (phone, phone_frames) = open(&state, Some("web-1"));
    assert_eq!(next(&phone_frames), SIZE);
    assert!(state.input(desktop, Some("web-1"), "x").is_err());
    assert!(state.input(phone, Some("web-2"), "x").is_err());
    state.close(desktop, Some("web-1"));
    state.close_of("web-2");
    assert_eq!(lock(&state.0).open.len(), 2);

    state.close_browsers();
    assert_eq!(
        next(&phone_frames),
        MirrorFrame::End {
            reason: MirrorEnd::Closed
        }
    );
    assert!(lock(&state.0).open.contains_key(&desktop));
    state.close(desktop, None);
    assert!(lock(&state.0).open.is_empty());
}

#[test]
fn a_very_large_paste_is_refused() {
    let state = ExternalAgentsState::default();
    let (id, _frames) = open(&state, None);
    assert!(state
        .input(id, None, &"x".repeat(MAX_INPUT_BYTES + 1))
        .is_err());
    state.close(id, None);
}

#[test]
fn frames_have_the_shape_the_page_reads() {
    let frame = |frame: MirrorFrame| serde_json::to_value(frame).expect("plain data");
    assert_eq!(
        frame(SIZE),
        serde_json::json!({ "kind": "size", "cols": 80, "rows": 24 })
    );
    assert_eq!(
        frame(MirrorFrame::End {
            reason: MirrorEnd::NoConsole
        }),
        serde_json::json!({ "kind": "end", "reason": "noConsole" })
    );
}

#[test]
fn a_helper_that_stops_reading_does_not_hold_up_the_others() {
    let deaf = if cfg!(windows) {
        let mut command = Command::new("ping");
        command.args(["-n", "60", "127.0.0.1"]);
        command
    } else {
        let mut command = Command::new("sleep");
        command.arg("60");
        command
    };
    let state = std::sync::Arc::new(ExternalAgentsState::default());
    let id = state
        .open(deaf, Some("web-1".to_string()), Box::new(|_| true))
        .expect("it starts");
    let typing = std::sync::Arc::clone(&state);
    let (sender, typed) = mpsc::channel();
    std::thread::spawn(move || {
        sender.send(typing.input(id, Some("web-1"), &"x".repeat(MAX_INPUT_BYTES)))
    });
    assert!(
        typed.recv_timeout(Duration::from_millis(500)).is_err(),
        "more than the pipe holds"
    );
    let closing = std::sync::Arc::clone(&state);
    let (sender, closed) = mpsc::channel();
    std::thread::spawn(move || {
        closing.close_browsers();
        sender.send(())
    });
    closed
        .recv_timeout(Duration::from_secs(10))
        .expect("closing does not wait for the text");
    assert!(typed
        .recv_timeout(Duration::from_secs(10))
        .expect("the text gives up")
        .is_err());
}
