//! Drawing a console's screen as terminal output.

use super::*;

fn screen(rows: &[&str], cols: u16) -> Screen {
    let cells = rows
        .iter()
        .flat_map(|row| {
            let mut units: Vec<u16> = row.encode_utf16().collect();
            units.resize(usize::from(cols), 0x20);
            units.into_iter().map(|unit| Cell {
                unit,
                attributes: PLAIN,
            })
        })
        .collect();
    Screen {
        cols,
        rows: rows.len() as u16,
        cells,
        cursor: Some((0, 0)),
    }
}

#[test]
fn the_first_frame_draws_every_line_and_later_ones_only_what_changed() {
    let first = screen(&["héllo", ""], 8);
    let drawn = draw(None, &first);
    assert!(drawn.contains("\x1b[1;1H\x1b[0m\x1b[2Khéllo"));
    assert!(drawn.contains("\x1b[2;1H\x1b[0m\x1b[2K"));
    assert!(drawn.ends_with("\x1b[1;1H\x1b[?25h"));

    assert_eq!(draw(Some(&first), &first), "");
    let second = screen(&["héllo", "you"], 8);
    let drawn = draw(Some(&first), &second);
    assert!(!drawn.contains("héllo"));
    assert!(drawn.contains("\x1b[2;1H\x1b[0m\x1b[2Kyou"));
}

#[test]
fn a_moved_or_hidden_cursor_is_a_change_of_its_own() {
    let before = screen(&["ab"], 4);
    let mut now = before.clone();
    now.cursor = Some((2, 0));
    assert!(draw(Some(&before), &now).ends_with("\x1b[1;3H\x1b[?25h"));
    now.cursor = None;
    let drawn = draw(Some(&before), &now);
    assert!(drawn.contains("\x1b[?25l") && !drawn.contains("\x1b[?25h"));
}

#[test]
fn another_size_draws_everything_again() {
    let before = screen(&["same"], 6);
    assert!(draw(Some(&before), &screen(&["same"], 7)).contains("same"));
}

#[test]
fn colours_are_translated_and_the_plain_ones_left_to_the_theme() {
    let mut now = screen(&["abcd"], 4);
    now.cells[1].attributes = 0x0c; // bright red on black
    now.cells[2].attributes = 0x17; // grey on blue
    now.cells[3].attributes = PLAIN | REVERSE | UNDERSCORE;
    let drawn = draw(None, &now);
    assert!(drawn.contains("a\x1b[0;91mb\x1b[0;44mc\x1b[0;4;7md"));
}

#[test]
fn a_wide_character_is_printed_once_and_a_control_character_never() {
    let mut now = screen(&["xx\u{1b}y"], 4);
    now.cells[0].unit = 0x4f60;
    now.cells[0].attributes |= 0x0100;
    now.cells[1].unit = 0x4f60;
    now.cells[1].attributes |= TRAILING;
    assert!(draw(None, &now).contains("\x1b[2K你 y"));
}
