//! The helper process behind one mirror: it joins the console of a running agent, writes that
//! console's screen to its own output and types what it reads from its input.
//!
//! It never signals or stops the agent. It leaves when its input closes (OmniTerm closed the
//! mirror, or is gone) or when the agent has exited.

use std::io::Write;

use super::mirror::{MirrorEnd, MirrorFrame};

/// Runs the helper mode; the result is the process's exit code.
pub fn run(args: &[String]) -> i32 {
    let target = args
        .iter()
        .position(|arg| arg == super::MIRROR_FLAG)
        .and_then(|at| {
            let pid = args.get(at + 1)?.parse().ok()?;
            let started_at = args.get(at + 2)?.parse().ok()?;
            Some((pid, started_at))
        });
    let Some((pid, started_at)) = target else {
        return 2;
    };
    let mut output = os::own_output();
    let end = os::mirror(pid, started_at, &mut |frame| send(&mut output, frame));
    send(&mut output, &MirrorFrame::End { reason: end });
    0
}

/// One frame per line. `false` once nobody reads them any more.
fn send(output: &mut impl Write, frame: &MirrorFrame) -> bool {
    let Ok(mut line) = serde_json::to_vec(frame) else {
        return false;
    };
    line.push(b'\n');
    output
        .write_all(&line)
        .and_then(|()| output.flush())
        .is_ok()
}

#[cfg(not(windows))]
mod os {
    use super::{MirrorEnd, MirrorFrame};

    pub fn own_output() -> impl std::io::Write {
        std::io::stdout()
    }

    pub fn mirror(_: u32, _: u64, _: &mut dyn FnMut(&MirrorFrame) -> bool) -> MirrorEnd {
        MirrorEnd::Unsupported
    }
}

#[cfg(windows)]
mod os {
    use std::fs::File;
    use std::io::{BufRead, BufReader};
    use std::mem::ManuallyDrop;
    use std::os::windows::io::{AsRawHandle, FromRawHandle};
    use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
    use std::time::{Duration, Instant};

    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{
        CloseHandle, BOOL, ERROR_ACCESS_DENIED, FILETIME, HANDLE, WAIT_TIMEOUT,
    };
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_GENERIC_READ, FILE_GENERIC_WRITE,
        FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    use windows::Win32::System::Console::{
        AttachConsole, FreeConsole, GetConsoleCursorInfo, GetConsoleScreenBufferInfo,
        ReadConsoleOutputW, SetConsoleCtrlHandler, WriteConsoleInputW, CHAR_INFO,
        CONSOLE_CURSOR_INFO, CONSOLE_SCREEN_BUFFER_INFO, COORD, CTRL_BREAK_EVENT, CTRL_C_EVENT,
        INPUT_RECORD, INPUT_RECORD_0, KEY_EVENT, KEY_EVENT_RECORD, KEY_EVENT_RECORD_0, SMALL_RECT,
    };
    use windows::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SYNCHRONIZE,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{MapVirtualKeyW, MAPVK_VK_TO_VSC};

    use super::super::console_frame::{draw, Cell, Screen};
    use super::super::console_keys::{keys, Key};
    use super::{MirrorEnd, MirrorFrame};

    /// Between two looks at the screen while it changes, and while it does not.
    const BUSY: Duration = Duration::from_millis(40);
    const IDLE: Duration = Duration::from_millis(120);
    const STAYS_BUSY: Duration = Duration::from_secs(2);
    /// Old Windows versions refuse to copy more of a screen than this at once.
    const MAX_COPY_CELLS: usize = 8 * 1024;
    /// 1601 to 1970, in the 100 ns steps of a `FILETIME`.
    const UNIX_EPOCH_TICKS: u64 = 116_444_736_000_000_000;

    struct Owned(HANDLE);

    impl Drop for Owned {
        fn drop(&mut self) {
            // SAFETY: the handle was opened by this module and is closed once.
            let _ = unsafe { CloseHandle(self.0) };
        }
    }

    /// The pipes OmniTerm started this process with, taken before a console changes hands: joining
    /// one may replace the standard handles.
    fn pipe(handle: std::os::windows::io::RawHandle) -> ManuallyDrop<File> {
        // SAFETY: a standard handle stays open for the life of the process; it is never closed here.
        ManuallyDrop::new(unsafe { File::from_raw_handle(handle) })
    }

    pub struct Output(ManuallyDrop<File>);

    impl std::io::Write for Output {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.write(bytes)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    pub fn own_output() -> Output {
        Output(pipe(std::io::stdout().as_raw_handle()))
    }

    /// Ctrl+C and Ctrl+Break in the agent's console are the agent's. Anything else means the
    /// console is closing, and this process with it.
    unsafe extern "system" fn on_control(event: u32) -> BOOL {
        BOOL::from(event == CTRL_C_EVENT || event == CTRL_BREAK_EVENT)
    }

    fn console(name: PCWSTR) -> windows::core::Result<Owned> {
        // SAFETY: `name` is a literal and every pointer argument is absent.
        unsafe {
            CreateFileW(
                name,
                (FILE_GENERIC_READ | FILE_GENERIC_WRITE).0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_FLAGS_AND_ATTRIBUTES(0),
                None,
            )
        }
        .map(Owned)
    }

    /// The process itself, if it is still the one that started at `started_at`.
    fn process(pid: u32, started_at: u64) -> Result<Owned, MirrorEnd> {
        // SAFETY: plain values in, an owned handle out.
        let opened = unsafe {
            OpenProcess(
                PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
                false,
                pid,
            )
        };
        let process = opened.map(Owned).map_err(|error| refusal(&error))?;
        let mut times = [FILETIME::default(); 4];
        let [created, exited, kernel, user] = &mut times;
        // SAFETY: four valid places to write to.
        unsafe { GetProcessTimes(process.0, created, exited, kernel, user) }
            .map_err(|error| refusal(&error))?;
        let ticks = (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
        let seconds = ticks.saturating_sub(UNIX_EPOCH_TICKS) / 10_000_000;
        // The process list may round the other way.
        if seconds.abs_diff(started_at) > 1 {
            return Err(MirrorEnd::Exited);
        }
        Ok(process)
    }

    fn refusal(error: &windows::core::Error) -> MirrorEnd {
        if error.code() == ERROR_ACCESS_DENIED.to_hresult() {
            MirrorEnd::Elevated
        } else {
            MirrorEnd::NoConsole
        }
    }

    fn read(output: &Owned) -> Option<Screen> {
        let mut info = CONSOLE_SCREEN_BUFFER_INFO::default();
        // SAFETY: `info` is a valid place to write to.
        unsafe { GetConsoleScreenBufferInfo(output.0, &mut info) }.ok()?;
        let window = info.srWindow;
        let cols = u16::try_from(window.Right - window.Left + 1).ok()?;
        let rows = u16::try_from(window.Bottom - window.Top + 1).ok()?;
        let width = usize::from(cols);
        let at_once = u16::try_from((MAX_COPY_CELLS / width.max(1)).max(1)).ok()?;
        let mut cells = Vec::with_capacity(width * usize::from(rows));
        let mut first = 0;
        while first < rows {
            let count = at_once.min(rows - first);
            let mut copy = vec![CHAR_INFO::default(); width * usize::from(count)];
            let top = window.Top + i16::try_from(first).ok()?;
            let mut region = SMALL_RECT {
                Left: window.Left,
                Top: top,
                Right: window.Right,
                Bottom: top + i16::try_from(count).ok()? - 1,
            };
            let size = COORD {
                X: i16::try_from(cols).ok()?,
                Y: i16::try_from(count).ok()?,
            };
            // SAFETY: `copy` holds exactly `size` cells.
            unsafe {
                ReadConsoleOutputW(
                    output.0,
                    copy.as_mut_ptr(),
                    size,
                    COORD::default(),
                    &mut region,
                )
            }
            .ok()?;
            cells.extend(copy.iter().map(|cell| Cell {
                // SAFETY: the W function fills the UTF-16 member.
                unit: unsafe { cell.Char.UnicodeChar },
                attributes: cell.Attributes,
            }));
            first += count;
        }
        Some(Screen {
            cols,
            rows,
            cells,
            cursor: cursor(output, &info),
        })
    }

    fn cursor(output: &Owned, info: &CONSOLE_SCREEN_BUFFER_INFO) -> Option<(u16, u16)> {
        let mut shape = CONSOLE_CURSOR_INFO::default();
        // SAFETY: `shape` is a valid place to write to.
        unsafe { GetConsoleCursorInfo(output.0, &mut shape) }.ok()?;
        let (at, window) = (info.dwCursorPosition, info.srWindow);
        let inside = (window.Left..=window.Right).contains(&at.X)
            && (window.Top..=window.Bottom).contains(&at.Y);
        if !shape.bVisible.as_bool() || !inside {
            return None;
        }
        Some((
            u16::try_from(at.X - window.Left).ok()?,
            u16::try_from(at.Y - window.Top).ok()?,
        ))
    }

    fn record(key: Key, down: bool) -> INPUT_RECORD {
        // SAFETY: a table lookup.
        let scan = unsafe { MapVirtualKeyW(u32::from(key.code), MAPVK_VK_TO_VSC) };
        INPUT_RECORD {
            EventType: KEY_EVENT as u16,
            Event: INPUT_RECORD_0 {
                KeyEvent: KEY_EVENT_RECORD {
                    bKeyDown: BOOL::from(down),
                    wRepeatCount: 1,
                    wVirtualKeyCode: key.code,
                    wVirtualScanCode: scan as u16,
                    uChar: KEY_EVENT_RECORD_0 {
                        UnicodeChar: key.unit,
                    },
                    dwControlKeyState: key.held,
                },
            },
        }
    }

    fn press(input: &Owned, typed: &str) {
        let records: Vec<INPUT_RECORD> = keys(typed)
            .into_iter()
            .flat_map(|key| [record(key, true), record(key, false)])
            .collect();
        for part in records.chunks(512) {
            let mut written = 0;
            // SAFETY: a slice of valid records.
            if unsafe { WriteConsoleInputW(input.0, part, &mut written) }.is_err() {
                return;
            }
        }
    }

    /// The lines OmniTerm writes: each is the JSON of what was typed.
    fn typed(input: ManuallyDrop<File>) -> Receiver<String> {
        let (sender, receiver) = mpsc::channel();
        std::thread::spawn(move || {
            let file = ManuallyDrop::into_inner(input);
            for line in BufReader::new(file).lines() {
                let Ok(line) = line else { return };
                let Ok(text) = serde_json::from_str::<String>(&line) else {
                    continue;
                };
                if sender.send(text).is_err() {
                    return;
                }
            }
        });
        receiver
    }

    pub fn mirror(
        pid: u32,
        started_at: u64,
        send: &mut dyn FnMut(&MirrorFrame) -> bool,
    ) -> MirrorEnd {
        let typed = typed(pipe(std::io::stdin().as_raw_handle()));
        let agent = match process(pid, started_at) {
            Ok(agent) => agent,
            Err(end) => return end,
        };
        // SAFETY: leaves this process's own console, if any, and joins the agent's.
        let joined = unsafe {
            let _ = FreeConsole();
            AttachConsole(pid)
        };
        if let Err(error) = joined {
            return refusal(&error);
        }
        // SAFETY: a handler that only looks at its argument.
        if unsafe { SetConsoleCtrlHandler(Some(on_control), true) }.is_err() {
            return MirrorEnd::NoConsole;
        }
        let end = follow(&agent, &typed, send);
        // SAFETY: no console handle is used after this.
        let _ = unsafe { FreeConsole() };
        end
    }

    fn follow(
        agent: &Owned,
        typed: &Receiver<String>,
        send: &mut dyn FnMut(&MirrorFrame) -> bool,
    ) -> MirrorEnd {
        let Ok(input) = console(w!("CONIN$")) else {
            return MirrorEnd::NoConsole;
        };
        let mut shown: Option<Screen> = None;
        let mut changed = Instant::now();
        loop {
            // SAFETY: a live process handle; returns at once.
            if unsafe { WaitForSingleObject(agent.0, 0) } != WAIT_TIMEOUT {
                return MirrorEnd::Exited;
            }
            // Opened every time: a full-screen program shows another buffer than the shell did.
            if let Some(now) = console(w!("CONOUT$")).ok().and_then(|output| read(&output)) {
                let resized = shown.as_ref().map_or(true, |before| {
                    (before.cols, before.rows) != (now.cols, now.rows)
                });
                if resized
                    && !send(&MirrorFrame::Size {
                        cols: now.cols,
                        rows: now.rows,
                    })
                {
                    return MirrorEnd::Closed;
                }
                let data = draw(shown.as_ref(), &now);
                if !data.is_empty() {
                    changed = Instant::now();
                    if !send(&MirrorFrame::Data { data }) {
                        return MirrorEnd::Closed;
                    }
                    shown = Some(now);
                }
            }
            let pause = if changed.elapsed() < STAYS_BUSY {
                BUSY
            } else {
                IDLE
            };
            match typed.recv_timeout(pause) {
                Ok(text) => {
                    press(&input, &text);
                    changed = Instant::now();
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return MirrorEnd::Closed,
            }
        }
    }
}
