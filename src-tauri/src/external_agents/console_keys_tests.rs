//! Typed text as key presses.

use super::*;

fn chars(text: &str) -> Vec<Key> {
    text.encode_utf16().map(|unit| key(0, unit, 0)).collect()
}

#[test]
fn text_is_typed_as_it_is_whatever_the_language() {
    assert_eq!(keys("é"), chars("é"));
    assert_eq!(keys("Việt 你 🙂"), chars("Việt 你 🙂"));
}

#[test]
fn enter_sends_but_a_line_break_in_a_paste_does_not() {
    assert_eq!(keys("\r"), [key(RETURN, 0x0d, 0)]);
    let pasted = keys("a\r\nb\r");
    assert_eq!(
        pasted,
        [
            chars("a")[0],
            key(0x4a, 0x0a, CTRL),
            chars("b")[0],
            key(0x4a, 0x0a, CTRL)
        ]
    );
}

#[test]
fn control_keys_have_their_own_codes() {
    assert_eq!(keys("\x03"), [key(0x43, 3, CTRL)]);
    assert_eq!(keys("\t"), [key(TAB, 9, 0)]);
    assert_eq!(keys("\x7f"), [key(BACK, 8, 0)]);
    assert_eq!(keys("\x1b"), [key(ESCAPE, 0x1b, 0)]);
}

#[test]
fn escape_sequences_become_the_keys_they_stand_for() {
    assert_eq!(keys("\x1b[A"), [key(0x26, 0, ENHANCED)]);
    assert_eq!(keys("\x1bOB"), [key(0x28, 0, ENHANCED)]);
    assert_eq!(keys("\x1b[1;5C"), [key(0x27, 0, ENHANCED | CTRL)]);
    assert_eq!(keys("\x1b[3~"), [key(0x2e, 0, ENHANCED)]);
    assert_eq!(keys("\x1b[Z"), [key(TAB, 9, SHIFT)]);
    assert_eq!(keys("\x1b[15~"), [key(0x74, 0, 0)]);
    assert_eq!(keys("\x1b[24~"), [key(0x7b, 0, 0)]);
    assert_eq!(keys("\x1b[A\x1b[A").len(), 2);
}

#[test]
fn escape_before_a_character_is_alt() {
    assert_eq!(keys("\x1bb"), [key(0, u16::from(b'b'), ALT)]);
    assert_eq!(keys("\x1b\r"), [key(RETURN, 0x0d, ALT)]);
    // An unknown sequence is not swallowed.
    assert_eq!(keys("\x1b[?").len(), 2);
}
