//! DOM key names to what AppKit expects in a key `NSEvent`: the hardware key code (the Carbon `kVK_*` values, which are
//! positions on an ANSI keyboard), and the private-use character AppKit gives non-text keys (arrows, Home, F-keys…). Plain
//! data, so the table is tested on every platform; only `auto_mac_ui.rs` uses it.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

/// `KeyboardEvent.code` → the macOS virtual key code (`NSEvent.keyCode`), for the keys a script can type or press.
pub fn key_code(code: &str) -> Option<u16> {
    Some(match code {
        "KeyA" => 0,
        "KeyS" => 1,
        "KeyD" => 2,
        "KeyF" => 3,
        "KeyH" => 4,
        "KeyG" => 5,
        "KeyZ" => 6,
        "KeyX" => 7,
        "KeyC" => 8,
        "KeyV" => 9,
        "KeyB" => 11,
        "KeyQ" => 12,
        "KeyW" => 13,
        "KeyE" => 14,
        "KeyR" => 15,
        "KeyY" => 16,
        "KeyT" => 17,
        "Digit1" => 18,
        "Digit2" => 19,
        "Digit3" => 20,
        "Digit4" => 21,
        "Digit6" => 22,
        "Digit5" => 23,
        "Equal" => 24,
        "Digit9" => 25,
        "Digit7" => 26,
        "Minus" => 27,
        "Digit8" => 28,
        "Digit0" => 29,
        "BracketRight" => 30,
        "KeyO" => 31,
        "KeyU" => 32,
        "BracketLeft" => 33,
        "KeyI" => 34,
        "KeyP" => 35,
        "Enter" => 36,
        "KeyL" => 37,
        "KeyJ" => 38,
        "Quote" => 39,
        "KeyK" => 40,
        "Semicolon" => 41,
        "Backslash" => 42,
        "Comma" => 43,
        "Slash" => 44,
        "KeyN" => 45,
        "KeyM" => 46,
        "Period" => 47,
        "Tab" => 48,
        "Space" => 49,
        "Backquote" => 50,
        "Backspace" => 51,
        "Escape" => 53,
        "MetaLeft" => 55,
        "ShiftLeft" => 56,
        "AltLeft" => 58,
        "ControlLeft" => 59,
        "NumpadDecimal" => 65,
        "NumpadMultiply" => 67,
        "NumpadAdd" => 69,
        "NumpadDivide" => 75,
        "NumpadEnter" => 76,
        "NumpadSubtract" => 78,
        "Numpad0" => 82,
        "Numpad1" => 83,
        "Numpad2" => 84,
        "Numpad3" => 85,
        "Numpad4" => 86,
        "Numpad5" => 87,
        "Numpad6" => 88,
        "Numpad7" => 89,
        "Numpad8" => 91,
        "Numpad9" => 92,
        "F5" => 96,
        "F6" => 97,
        "F7" => 98,
        "F3" => 99,
        "F8" => 100,
        "F9" => 101,
        "F11" => 103,
        "F10" => 109,
        "F12" => 111,
        "Insert" => 114,
        "Home" => 115,
        "PageUp" => 116,
        "Delete" => 117,
        "F4" => 118,
        "End" => 119,
        "F2" => 120,
        "PageDown" => 121,
        "F1" => 122,
        "ArrowLeft" => 123,
        "ArrowRight" => 124,
        "ArrowDown" => 125,
        "ArrowUp" => 126,
        _ => return None,
    })
}

/// The character AppKit puts in a key event for keys that type nothing (NSUpArrowFunctionKey and its relatives, U+F700…), or
/// the control character the key stands for (Return, Tab, Backspace, Escape).
pub fn special_chars(code: &str) -> Option<&'static str> {
    Some(match code {
        "ArrowUp" => "\u{f700}",
        "ArrowDown" => "\u{f701}",
        "ArrowLeft" => "\u{f702}",
        "ArrowRight" => "\u{f703}",
        "F1" => "\u{f704}",
        "F2" => "\u{f705}",
        "F3" => "\u{f706}",
        "F4" => "\u{f707}",
        "F5" => "\u{f708}",
        "F6" => "\u{f709}",
        "F7" => "\u{f70a}",
        "F8" => "\u{f70b}",
        "F9" => "\u{f70c}",
        "F10" => "\u{f70d}",
        "F11" => "\u{f70e}",
        "F12" => "\u{f70f}",
        "Insert" => "\u{f727}",
        "Delete" => "\u{f728}",
        "Home" => "\u{f729}",
        "End" => "\u{f72b}",
        "PageUp" => "\u{f72c}",
        "PageDown" => "\u{f72d}",
        "Enter" | "NumpadEnter" => "\r",
        "Tab" => "\t",
        "Backspace" => "\u{7f}",
        "Escape" => "\u{1b}",
        _ => return None,
    })
}

// `NSEventModifierFlags`
pub const FLAG_SHIFT: usize = 1 << 17;
pub const FLAG_CONTROL: usize = 1 << 18;
pub const FLAG_OPTION: usize = 1 << 19;
pub const FLAG_COMMAND: usize = 1 << 20;

pub fn modifier_flags(shift: bool, ctrl: bool, alt: bool, meta: bool) -> usize {
    (if shift { FLAG_SHIFT } else { 0 }) | (if ctrl { FLAG_CONTROL } else { 0 }) | (if alt { FLAG_OPTION } else { 0 }) | (if meta { FLAG_COMMAND } else { 0 })
}

/// One Edit menu command: its title, its key equivalent and whether the chord has Shift (all of them have Command).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EditChord {
    pub title: &'static str,
    pub key: &'static str,
    pub shift: bool,
}

/// The Edit menu's commands, in menu order. The menu is built from this table and so is the answer to "does the page
/// get this chord before the menu does" ([`is_edit_chord`]), so the two cannot drift apart.
pub const EDIT_CHORDS: [EditChord; 6] = [
    EditChord { title: "Undo", key: "z", shift: false },
    EditChord { title: "Redo", key: "z", shift: true },
    EditChord { title: "Cut", key: "x", shift: false },
    EditChord { title: "Copy", key: "c", shift: false },
    EditChord { title: "Paste", key: "v", shift: false },
    EditChord { title: "Select All", key: "a", shift: false },
];

/// Is this key press one of the Edit menu's chords? `chars` is the event's `charactersIgnoringModifiers` (AppKit keeps
/// Shift in it, so Redo arrives as "Z") and `flags` its `modifierFlags`; bits other than the four modifier keys (Caps
/// Lock, the numeric pad, the function-key bit) do not count. Mini's own chords (Close Window, the palette, Quit…) are
/// deliberately not here: a page must not be able to swallow those.
pub fn is_edit_chord(chars: &str, flags: usize) -> bool {
    let held = flags & (FLAG_SHIFT | FLAG_CONTROL | FLAG_OPTION | FLAG_COMMAND);
    EDIT_CHORDS.iter().any(|c| held == modifier_flags(c.shift, false, false, true) && chars.eq_ignore_ascii_case(c.key))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_letters_digits_and_editing_keys_have_their_ansi_codes() {
        assert_eq!(key_code("KeyA"), Some(0));
        assert_eq!(key_code("KeyM"), Some(46));
        assert_eq!(key_code("Digit1"), Some(18));
        assert_eq!(key_code("Digit0"), Some(29));
        assert_eq!(key_code("Enter"), Some(36));
        assert_eq!(key_code("Space"), Some(49));
        assert_eq!(key_code("ArrowUp"), Some(126));
        assert_eq!(key_code("Escape"), Some(53));
        assert_eq!(key_code("ShiftLeft"), Some(56));
        assert_eq!(key_code("ControlLeft"), Some(59));
        assert_eq!(key_code("AltLeft"), Some(58));
        assert_eq!(key_code("MetaLeft"), Some(55));
        assert_eq!(key_code("F12"), Some(111));
        assert_eq!(key_code("NoSuchKey"), None);
    }

    #[test]
    fn no_two_keys_share_a_code() {
        let names: Vec<String> = ('A'..='Z').map(|c| format!("Key{c}")).chain((0..=9).map(|d| format!("Digit{d}"))).chain((1..=12).map(|f| format!("F{f}"))).chain((0..=9).map(|d| format!("Numpad{d}")))
            .chain(["Equal", "Minus", "BracketRight", "BracketLeft", "Enter", "Quote", "Semicolon", "Backslash", "Comma", "Slash", "Period", "Tab", "Space", "Backquote", "Backspace", "Escape", "Insert", "Home", "PageUp", "Delete", "End", "PageDown", "ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "NumpadEnter", "NumpadAdd", "NumpadSubtract", "NumpadMultiply", "NumpadDivide", "NumpadDecimal"].map(String::from))
            .collect();
        let mut seen = std::collections::HashMap::new();
        for n in &names {
            let c = key_code(n).unwrap_or_else(|| panic!("{n} has no code"));
            assert!(seen.insert(c, n.clone()).is_none(), "{n} and {:?} share {c}", seen.get(&c));
        }
    }

    #[test]
    fn keys_without_text_carry_appkits_function_characters() {
        assert_eq!(special_chars("ArrowLeft"), Some("\u{f702}"));
        assert_eq!(special_chars("Enter"), Some("\r"));
        assert_eq!(special_chars("KeyA"), None);
    }

    #[test]
    fn modifier_flags_are_appkits_bits() {
        assert_eq!(modifier_flags(true, false, false, false), 0x20000);
        assert_eq!(modifier_flags(false, true, true, true), 0x100000 | 0x80000 | 0x40000);
        assert_eq!(modifier_flags(false, false, false, false), 0);
    }

    #[test]
    fn the_edit_menus_chords_are_the_pages_first() {
        let cmd = FLAG_COMMAND;
        // Select All, Undo, Cut, Copy, Paste: Command and the letter; Redo: with Shift, which AppKit leaves in the letter.
        for key in ["a", "z", "x", "c", "v"] {
            assert!(is_edit_chord(key, cmd), "Cmd+{key}");
        }
        assert!(is_edit_chord("Z", cmd | FLAG_SHIFT));
        assert!(is_edit_chord("z", cmd | FLAG_SHIFT));
        // Caps Lock (1 << 16) and the other device-dependent bits do not change which chord it is.
        assert!(is_edit_chord("A", cmd | (1 << 16) | 0x108));
        // Every row of the table answers yes for itself.
        for c in EDIT_CHORDS {
            assert!(is_edit_chord(c.key, modifier_flags(c.shift, false, false, true)), "{c:?}");
        }
    }

    #[test]
    fn minis_own_chords_and_plain_keys_stay_with_the_menu_and_the_page() {
        let cmd = FLAG_COMMAND;
        // All Apps (Cmd+Shift+A), Close Window (Cmd+W), the palette (Cmd+K), Quit (Cmd+Q): never offered to the page first.
        assert!(!is_edit_chord("A", cmd | FLAG_SHIFT));
        assert!(!is_edit_chord("s", cmd)); // Toggle Sidebar, even inside an app.
        assert!(!is_edit_chord("w", cmd));
        assert!(!is_edit_chord("k", cmd));
        assert!(!is_edit_chord("q", cmd));
        // Another modifier makes it another chord, and without Command it is typing.
        assert!(!is_edit_chord("a", cmd | FLAG_OPTION));
        assert!(!is_edit_chord("a", cmd | FLAG_CONTROL));
        assert!(!is_edit_chord("x", cmd | FLAG_SHIFT));
        assert!(!is_edit_chord("a", 0));
        assert!(!is_edit_chord("", cmd));
    }
}
