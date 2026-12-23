//! What a terminal sends when someone types, as the key presses a Windows console expects.

pub const SHIFT: u32 = 0x10;
pub const CTRL: u32 = 0x08;
pub const ALT: u32 = 0x02;
/// Arrows and the block above them, as opposed to the same keys on the number pad.
pub const ENHANCED: u32 = 0x100;

/// One key press: its virtual key code (0 when only the character matters), the UTF-16 unit it
/// types and the modifier keys held.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Key {
    pub code: u16,
    pub unit: u16,
    pub held: u32,
}

const BACK: u16 = 0x08;
const TAB: u16 = 0x09;
const RETURN: u16 = 0x0d;
const ESCAPE: u16 = 0x1b;

const fn key(code: u16, unit: u16, held: u32) -> Key {
    Key { code, unit, held }
}

fn control(unit: u16) -> Key {
    match unit {
        0x08 => key(BACK, 0x7f, CTRL),
        0x7f => key(BACK, 0x08, 0),
        0x09 => key(TAB, 0x09, 0),
        0x0d => key(RETURN, 0x0d, 0),
        0x1b => key(ESCAPE, 0x1b, 0),
        0x00 => key(0x20, 0, CTRL),
        // Ctrl+A is 1, and the code of a letter key is its capital.
        1..=26 => key(unit + 0x40, unit, CTRL),
        other => key(0, other, CTRL),
    }
}

/// `ESC [ A`, `ESC [ 1 ; 5 A`, `ESC O A`, `ESC [ 3 ~`…: the key and how many units it took.
fn sequence(units: &[u16]) -> Option<(Key, usize)> {
    let start = *units.get(1)?;
    if start != u16::from(b'[') && start != u16::from(b'O') {
        return None;
    }
    let length = units[2..]
        .iter()
        .position(|unit| (0x40..=0x7e).contains(unit))?;
    let numbers = String::from_utf16(&units[2..2 + length]).ok()?;
    let mut numbers = numbers
        .split(';')
        .map(|number| number.parse::<u32>().unwrap_or(1));
    let first = numbers.next().unwrap_or(1);
    let modifiers = numbers.next().unwrap_or(1).saturating_sub(1);
    let mut held = 0;
    for (bit, flag) in [(1, SHIFT), (2, ALT), (4, CTRL)] {
        if modifiers & bit != 0 {
            held |= flag;
        }
    }
    let last = u8::try_from(units[2 + length]).ok()?;
    let code = match (last, first) {
        (b'A', _) => 0x26,
        (b'B', _) => 0x28,
        (b'C', _) => 0x27,
        (b'D', _) => 0x25,
        (b'H', _) | (b'~', 1 | 7) => 0x24,
        (b'F', _) | (b'~', 4 | 8) => 0x23,
        (b'~', 2) => 0x2d,
        (b'~', 3) => 0x2e,
        (b'~', 5) => 0x21,
        (b'~', 6) => 0x22,
        (b'P'..=b'S', _) => 0x70 + u16::from(last - b'P'),
        (b'~', 11..=15) => 0x70 + (first as u16 - 11),
        (b'~', 17..=21) => 0x75 + (first as u16 - 17),
        (b'~', 23..=24) => 0x7a + (first as u16 - 23),
        (b'Z', _) => return Some((key(TAB, 0x09, held | SHIFT), length + 3)),
        _ => return None,
    };
    let enhanced = if code < 0x70 { ENHANCED } else { 0 };
    Some((key(code, 0, held | enhanced), length + 3))
}

/// The key presses for one message of input. Several characters at once are a paste, whose line
/// breaks become Ctrl+J: agents take that as a new line, while Enter would send every line.
pub fn keys(input: &str) -> Vec<Key> {
    let units: Vec<u16> = input.replace("\r\n", "\r").encode_utf16().collect();
    let escape = units.first() == Some(&ESCAPE);
    let paste = !escape && units.len() > 1;
    let mut out = Vec::with_capacity(units.len());
    let mut at = 0;
    while at < units.len() {
        let unit = units[at];
        if unit == ESCAPE {
            if let Some((found, used)) = sequence(&units[at..]) {
                out.push(found);
                at += used;
                continue;
            }
            // ESC and one more character is that key with Alt held.
            if let Some(&next) = units.get(at + 1).filter(|next| **next != ESCAPE) {
                let base = if next < 0x20 || next == 0x7f {
                    control(next)
                } else {
                    key(0, next, 0)
                };
                out.push(key(base.code, base.unit, base.held | ALT));
                at += 2;
                continue;
            }
        }
        out.push(match unit {
            0x0d if paste => control(0x0a),
            0x00..=0x1f | 0x7f => control(unit),
            _ => key(0, unit, 0),
        });
        at += 1;
    }
    out
}

#[cfg(test)]
#[path = "console_keys_tests.rs"]
mod tests;
