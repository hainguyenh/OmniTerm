//! The console mirror against a real console: a command prompt this test starts, without a window.
#![cfg(windows)]

use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::Value;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const PATIENCE: Duration = Duration::from_secs(20);

struct Killed(Child);

impl Drop for Killed {
    fn drop(&mut self) {
        // With what it started: the prompt runs inside another one.
        let _ = Command::new("taskkill")
            .args(["/PID", &self.0.id().to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// A prompt with a console of its own, and when it started.
fn prompt() -> (Killed, u64) {
    let child = Command::new("cmd")
        // Inside, on the console itself: the test's own output is a pipe.
        .raw_arg("/d /c \"cmd /d /k prompt $g <CON >CON 2>CON\"")
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("cmd starts");
    let started = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("the clock is past 1970")
        .as_secs();
    (Killed(child), started)
}

fn mirror(pid: u32, started_at: u64) -> (Killed, Receiver<Value>) {
    let mut helper = Command::new(env!("CARGO_BIN_EXE_omniterm"))
        .args([
            "--console-mirror",
            &pid.to_string(),
            &started_at.to_string(),
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("the helper starts");
    let output = helper.stdout.take().expect("a pipe");
    let (sender, frames) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            let frame = serde_json::from_str(&line).expect("every line is a frame");
            if sender.send(frame).is_err() {
                return;
            }
        }
    });
    (Killed(helper), frames)
}

fn type_in(helper: &mut Killed, text: &str) {
    let mut line = serde_json::to_string(text).expect("text is JSON");
    line.push('\n');
    let input = helper.0.stdin.as_mut().expect("a pipe");
    input.write_all(line.as_bytes()).expect("the helper reads");
}

/// Everything drawn until `wanted` appears.
fn until(frames: &Receiver<Value>, wanted: &str) -> String {
    let started = Instant::now();
    let mut seen = String::new();
    while started.elapsed() < PATIENCE {
        let Ok(frame) = frames.recv_timeout(PATIENCE) else {
            break;
        };
        seen.push_str(frame["data"].as_str().unwrap_or_default());
        if seen.contains(wanted) {
            return seen;
        }
    }
    panic!("never saw {wanted:?} in {seen:?}");
}

#[test]
fn shows_and_types_into_a_console_and_leaves_its_program_running() {
    let (mut target, started) = prompt();
    let (mut helper, frames) = mirror(target.0.id(), started);
    let size = frames.recv_timeout(PATIENCE).expect("a first frame");
    assert_eq!(size["kind"], "size");
    assert!(size["cols"].as_u64() > Some(1));
    until(&frames, ">");

    // The caret is cmd's escape: only the printed line reads `héllo`. The Vietnamese is looked for
    // as typed, because cmd prints in its old code page.
    type_in(&mut helper, "echo h^\u{e9}llo Vi\u{1ec7}t");
    until(&frames, "Vi\u{1ec7}t");
    type_in(&mut helper, "\r");
    until(&frames, "h\u{e9}llo");

    drop(helper);
    std::thread::sleep(Duration::from_millis(300));
    assert!(
        target.0.try_wait().expect("a status").is_none(),
        "closing the mirror ended the program"
    );

    // A second mirror finds the same screen, and says so when the program exits.
    let (mut helper, frames) = mirror(target.0.id(), started);
    until(&frames, "h\u{e9}llo");
    type_in(&mut helper, "exit");
    type_in(&mut helper, "\r");
    let end = std::iter::from_fn(|| frames.recv_timeout(PATIENCE).ok())
        .find(|frame| frame["kind"] == "end")
        .expect("an end");
    assert_eq!(end["reason"], "exited");
}

#[test]
fn refuses_a_pid_that_now_belongs_to_another_process() {
    let (target, started) = prompt();
    let (_helper, frames) = mirror(target.0.id(), started - 100);
    let first = frames.recv_timeout(PATIENCE).expect("an answer");
    assert_eq!(first["kind"], "end");
    assert_eq!(first["reason"], "exited");
}
