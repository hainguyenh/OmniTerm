//! A console's screen as terminal output: whole lines, sent again only when they changed.

/// One cell as Windows keeps it: a UTF-16 unit and its attribute bits.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cell {
    pub unit: u16,
    pub attributes: u16,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Screen {
    pub cols: u16,
    pub rows: u16,
    /// Row by row, `cols` each.
    pub cells: Vec<Cell>,
    /// Column and row inside the window, or `None` when hidden or scrolled away.
    pub cursor: Option<(u16, u16)>,
}

const REVERSE: u16 = 0x4000;
const UNDERSCORE: u16 = 0x8000;
/// The second half of a character two cells wide: the first half already printed it.
const TRAILING: u16 = 0x0200;
/// Grey on black, which every console starts with: shown in the theme's own colours.
const PLAIN: u16 = 0x07;
const LOOK: u16 = 0xff | REVERSE | UNDERSCORE;

/// Windows orders the colour bits blue, green, red; terminals red, green, blue.
fn ansi(bits: u16) -> u16 {
    ((bits & 1) << 2) | (bits & 2) | ((bits & 4) >> 2)
}

fn colour(bits: u16, base: u16, bright: u16) -> u16 {
    if bits & 8 == 0 {
        base + ansi(bits)
    } else {
        bright + ansi(bits)
    }
}

fn style(attributes: u16) -> String {
    let (fg, bg) = (attributes & 0x0f, (attributes >> 4) & 0x0f);
    let mut codes = vec!["0".to_string()];
    if fg != PLAIN {
        codes.push(colour(fg, 30, 90).to_string());
    }
    if bg != 0 {
        codes.push(colour(bg, 40, 100).to_string());
    }
    if attributes & UNDERSCORE != 0 {
        codes.push("4".to_string());
    }
    if attributes & REVERSE != 0 {
        codes.push("7".to_string());
    }
    format!("\x1b[{}m", codes.join(";"))
}

fn line(cells: &[Cell]) -> String {
    let blank = |cell: &Cell| matches!(cell.unit, 0 | 0x20) && cell.attributes & LOOK == PLAIN;
    let end = cells
        .iter()
        .rposition(|cell| !blank(cell))
        .map_or(0, |last| last + 1);
    let mut out = String::new();
    let mut look = PLAIN;
    let mut units: Vec<u16> = Vec::new();
    let flush = |units: &mut Vec<u16>, out: &mut String| {
        out.push_str(&String::from_utf16_lossy(units));
        units.clear();
    };
    for cell in &cells[..end] {
        if cell.attributes & TRAILING != 0 {
            continue;
        }
        if cell.attributes & LOOK != look {
            flush(&mut units, &mut out);
            look = cell.attributes & LOOK;
            out.push_str(&style(look));
        }
        // A control character in a cell is a picture there, but would act in a terminal.
        let unit = match cell.unit {
            0..=0x1f | 0x7f..=0x9f => 0x20,
            unit => unit,
        };
        units.push(unit);
    }
    flush(&mut units, &mut out);
    out
}

/// What turns a terminal showing `before` into one showing `now`; empty when nothing changed. The
/// caller resizes the terminal first when the size differs, and then everything is drawn.
pub fn draw(before: Option<&Screen>, now: &Screen) -> String {
    let same_size = before.filter(|b| b.cols == now.cols && b.rows == now.rows);
    let width = usize::from(now.cols.max(1));
    let mut out = String::new();
    for (index, cells) in now.cells.chunks(width).enumerate() {
        let start = index * width;
        if same_size.is_some_and(|b| b.cells.get(start..start + cells.len()) == Some(cells)) {
            continue;
        }
        out.push_str(&format!(
            "\x1b[{};1H\x1b[0m\x1b[2K{}",
            index + 1,
            line(cells)
        ));
    }
    if out.is_empty() && same_size.is_some_and(|b| b.cursor == now.cursor) {
        return out;
    }
    let cursor = match now.cursor {
        Some((col, row)) => format!("\x1b[0m\x1b[{};{}H\x1b[?25h", row + 1, col + 1),
        None => "\x1b[0m".to_string(),
    };
    // No wrapping: a line that fills the width must not push the one below.
    format!("\x1b[?25l\x1b[?7l{out}{cursor}")
}

#[cfg(test)]
#[path = "console_frame_tests.rs"]
mod tests;
