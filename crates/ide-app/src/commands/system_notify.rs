//! System notifications and the unread badge on the app icon. Both are driven
//! from here, so the webview needs no capability for either.

use std::collections::BTreeMap;

use ide_core::{IdeError, IdeResult};
use parking_lot::Mutex;
use tauri::plugin::{PermissionState, Plugin, TauriPlugin};
use tauri::{AppHandle, Manager, WebviewWindow, Window, Wry};
use tauri_plugin_notification::Notification;

/// Windows drops a toast over its payload limit without a word, so both are cut.
const MAX_TITLE: usize = 100;
const MAX_BODY: usize = 300;

const BADGE_SIZE: u32 = 32;
const BADGE_RED: [u8; 4] = [219, 55, 55, 255];
const BADGE_WHITE: [u8; 4] = [255, 255, 255, 255];

/// Unread notifications per window label; the dock and launcher badges are app-wide.
static UNREAD: Mutex<BTreeMap<String, u32>> = Mutex::new(BTreeMap::new());

/// `tauri-plugin-notification` for Rust callers only: without the script that
/// replaces `window.Notification` with IPC calls no capability grants, and
/// without those commands.
pub fn notification_plugin() -> impl Plugin<Wry> {
    RustOnly(tauri_plugin_notification::init())
}

struct RustOnly(TauriPlugin<Wry>);

impl Plugin<Wry> for RustOnly {
    fn name(&self) -> &'static str {
        self.0.name()
    }

    fn initialize(
        &mut self,
        app: &AppHandle<Wry>,
        config: serde_json::Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.0.initialize(app, config)
    }
}

/// Whether the system shows this app's notifications. Windows drops those of an app without a
/// Start menu shortcut, as a portable copy is, and reports nothing.
#[tauri::command]
#[specta::specta]
pub fn window_can_notify_os(window: WebviewWindow) -> bool {
    can_notify(&window.config().identifier)
}

#[cfg(not(windows))]
fn can_notify(_app_id: &str) -> bool {
    true
}

#[cfg(windows)]
fn can_notify(app_id: &str) -> bool {
    static KNOWN: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *KNOWN.get_or_init(|| {
        let exe = std::env::current_exe().unwrap_or_default();
        borrows_an_app_id(&exe) || is_registered(app_id)
    })
}

/// The plugin sends a development build's notifications as Windows PowerShell's.
#[cfg(any(windows, test))]
fn borrows_an_app_id(exe: &std::path::Path) -> bool {
    exe.parent().is_some_and(|dir| dir.ends_with("target/debug") || dir.ends_with("target/release"))
}

/// Whether a Start menu shortcut carries `app_id`. The shell lists those in its Apps folder.
#[cfg(windows)]
fn is_registered(app_id: &str) -> bool {
    use windows::Win32::UI::Shell::{IShellItem, SHCreateItemFromParsingName};
    use windows::core::HSTRING;
    let name = HSTRING::from(format!("shell:AppsFolder\\{app_id}"));
    unsafe { SHCreateItemFromParsingName::<_, _, IShellItem>(&name, None) }.is_ok()
}

/// Shows a system notification. An error means none was sent; the platform does
/// not say whether an accepted one was displayed.
#[tauri::command]
#[specta::specta]
pub fn window_notify_os(window: WebviewWindow, title: String, body: Option<String>) -> IdeResult<()> {
    if !can_notify(&window.config().identifier) {
        return Err(IdeError::unavailable("this copy of the app is not registered for notifications"));
    }
    let failed = |e: tauri_plugin_notification::Error| IdeError::internal(e.to_string());
    let Some(system) = window.try_state::<Notification<Wry>>() else {
        return Err(IdeError::internal("system notifications are not set up"));
    };
    if system.permission_state().map_err(failed)? != PermissionState::Granted {
        return Err(IdeError::internal("system notifications are not allowed"));
    }
    let mut toast = system.builder().title(plain_text(&title, MAX_TITLE));
    if let Some(body) = body {
        toast = toast.body(plain_text(&body, MAX_BODY));
    }
    // No sound: the app plays its own chime ("Play sound").
    toast.show().map_err(failed)
}

/// Shows this window's unread count on the app icon; zero clears it.
#[tauri::command]
#[specta::specta]
pub fn window_set_unread_badge(window: WebviewWindow, count: u32) -> IdeResult<()> {
    let total = set_count(&mut UNREAD.lock(), window.label(), count);
    show_badge(&window, count, total).map_err(|e| IdeError::internal(e.to_string()))
}

/// Takes a destroyed window out of the app-wide count.
pub fn forget_window(window: &Window<Wry>) {
    let _total = set_count(&mut UNREAD.lock(), window.label(), 0);
    // An overlay goes with its window; the app-wide badge has to be set again.
    #[cfg(not(windows))]
    if let Some(other) = window.app_handle().webview_windows().values().find(|w| w.label() != window.label()) {
        let _ = show_badge(other, 0, _total);
    }
}

/// Windows marks each taskbar button with that window's own count.
#[cfg(windows)]
fn show_badge(window: &WebviewWindow, own: u32, _total: i64) -> tauri::Result<()> {
    let icon = badge_label(own).map(|label| tauri::image::Image::new_owned(badge_rgba(&label), BADGE_SIZE, BADGE_SIZE));
    window.set_overlay_icon(icon)
}

/// The dock (macOS) and launcher (Linux) badge belongs to the app: the sum.
#[cfg(not(windows))]
fn show_badge(window: &WebviewWindow, _own: u32, total: i64) -> tauri::Result<()> {
    window.set_badge_count((total > 0).then_some(total))
}

/// Records a window's count and returns the total over all windows.
fn set_count(counts: &mut BTreeMap<String, u32>, label: &str, count: u32) -> i64 {
    if count == 0 {
        counts.remove(label);
    } else {
        counts.insert(label.to_owned(), count);
    }
    counts.values().map(|&n| i64::from(n)).sum()
}

fn badge_label(count: u32) -> Option<String> {
    match count {
        0 => None,
        1..=9 => Some(count.to_string()),
        _ => Some("9+".to_owned()),
    }
}

/// The badge's 3×5 characters: one row per byte, the leftmost dot in bit 2.
fn glyph(c: char) -> [u8; 5] {
    match c {
        '1' => [0b010, 0b110, 0b010, 0b010, 0b111],
        '2' => [0b111, 0b001, 0b111, 0b100, 0b111],
        '3' => [0b111, 0b001, 0b111, 0b001, 0b111],
        '4' => [0b101, 0b101, 0b111, 0b001, 0b001],
        '5' => [0b111, 0b100, 0b111, 0b001, 0b111],
        '6' => [0b111, 0b100, 0b111, 0b101, 0b111],
        '7' => [0b111, 0b001, 0b001, 0b001, 0b001],
        '8' => [0b111, 0b101, 0b111, 0b101, 0b111],
        '9' => [0b111, 0b101, 0b111, 0b001, 0b111],
        '+' => [0b000, 0b010, 0b111, 0b010, 0b000],
        _ => [0; 5],
    }
}

/// A white `label` (`1`–`9` or `9+`) on a red disc, as `BADGE_SIZE`² RGBA.
fn badge_rgba(label: &str) -> Vec<u8> {
    let size = BADGE_SIZE as i32;
    let glyphs: Vec<[u8; 5]> = label.chars().map(glyph).collect();
    // Pixels per dot, as large as the disc takes; a dot column separates two characters.
    let scale = if glyphs.len() > 1 { 3 } else { 4 };
    let left = (size - scale * (4 * glyphs.len() as i32 - 1)) / 2;
    let top = (size - scale * 5) / 2;
    let lit = |x: i32, y: i32| {
        if x < left || y < top {
            return false;
        }
        let (column, row) = (((x - left) / scale) as usize, ((y - top) / scale) as usize);
        let bits = glyphs.get(column / 4).and_then(|glyph| glyph.get(row));
        column % 4 < 3 && bits.is_some_and(|bits| bits & (0b100 >> (column % 4)) != 0)
    };
    (0..size * size)
        .flat_map(|i| {
            let (x, y) = (i % size, i / size);
            // Doubled coordinates put the disc's centre between the four middle pixels.
            let (dx, dy) = (2 * x + 1 - size, 2 * y + 1 - size);
            if dx * dx + dy * dy > size * size {
                [0; 4]
            } else if lit(x, y) {
                BADGE_WHITE
            } else {
                BADGE_RED
            }
        })
        .collect()
}

/// Text a toast accepts: a control character (ANSI escapes in tool output) makes
/// Windows reject the whole notification.
fn plain_text(text: &str, max: usize) -> String {
    text.chars().map(|c| if c.is_control() && c != '\n' { ' ' } else { c }).take(max).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_app_badge_sums_the_windows_and_drops_a_cleared_one() {
        let mut counts = BTreeMap::new();
        assert_eq!(set_count(&mut counts, "main", 2), 2);
        assert_eq!(set_count(&mut counts, "project-1", 3), 5);
        assert_eq!(set_count(&mut counts, "main", 1), 4);
        assert_eq!(set_count(&mut counts, "project-1", 0), 1);
        assert_eq!(counts.keys().collect::<Vec<_>>(), ["main"]);
    }

    #[test]
    fn the_badge_label_stops_at_nine_plus() {
        let labels: Vec<_> = [0, 1, 9, 10, u32::MAX].into_iter().map(badge_label).collect();
        let shown = |s: &str| Some(s.to_owned());
        assert_eq!(labels, [None, shown("1"), shown("9"), shown("9+"), shown("9+")]);
    }

    #[test]
    fn the_badge_is_a_red_disc_with_the_whole_label_in_white() {
        // Lit dots of the 3×5 glyphs times the pixels per dot.
        for (label, white) in [("1", 8 * 16), ("9+", (12 + 5) * 9)] {
            let rgba = badge_rgba(label);
            assert_eq!(rgba.len(), (BADGE_SIZE * BADGE_SIZE * 4) as usize, "{label}");
            let pixels: Vec<_> = rgba.chunks_exact(4).collect();
            assert_eq!(pixels[0], [0; 4], "{label}: corner is transparent");
            assert_eq!(pixels[(BADGE_SIZE / 2) as usize], BADGE_RED, "{label}: top of the disc");
            assert_eq!(pixels.iter().filter(|p| **p == BADGE_WHITE).count(), white, "{label}");
        }
        assert_ne!(badge_rgba("2"), badge_rgba("5"));
    }

    #[test]
    fn only_a_development_build_borrows_an_app_id() {
        let borrows = |exe: &str| borrows_an_app_id(std::path::Path::new(exe));
        assert!(borrows("/work/target/debug/omniterm.exe"));
        assert!(borrows("/work/target/release/omniterm.exe"));
        assert!(!borrows("/Downloads/OmniTerm-portable/omniterm.exe"));
        assert!(!borrows("/work/target/debug/deps/omniterm.exe"));
    }

    #[cfg(windows)]
    #[test]
    fn an_app_without_a_shortcut_is_not_registered() {
        use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
        // As on the main thread, where commands run.
        let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        assert!(!is_registered("com.omniterm.test.never-installed"));
        assert!(is_registered(r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"));
    }

    #[test]
    fn toast_text_loses_control_characters_and_excess() {
        assert_eq!(plain_text("\u{1b}[31mfail\u{1b}[0m\r\nnext\tline", 100), " [31mfail [0m \nnext line");
        assert_eq!(plain_text("æøå-long", 3), "æøå");
    }
}
