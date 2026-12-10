//! Reply chunking, the inbound text limit, and names made safe to show. Pure.

/// Inbound text longer than this (in characters) is refused with a reply.
pub const MAX_INBOUND_CHARS: usize = 100_000;

/// Split `text` into messages of at most `max` UTF-16 code units (Telegram's rule).
///
/// A cut prefers the last paragraph break that fits, then the last line break, then the last space, and
/// otherwise falls on a character boundary. Only the one separator at a cut is dropped, so text with no
/// whitespace re-joins exactly. Chunks are never empty or whitespace-only. A `max` smaller than one
/// character (0, or 1 against a two-unit character) still yields one character per chunk.
pub fn chunks(text: &str, max: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while !rest.is_empty() {
        let limit = fit(rest, max);
        let (chunk, next) = if limit == rest.len() {
            (rest, "")
        } else {
            let window = &rest[..limit];
            let cut = window
                .rfind("\n\n")
                .map(|at| (at, 2))
                .or_else(|| window.rfind('\n').map(|at| (at, 1)))
                .or_else(|| window.rfind(' ').map(|at| (at, 1)));
            match cut {
                Some((at, skip)) => (&rest[..at], &rest[at + skip..]),
                None => (window, &rest[limit..]),
            }
        };
        if !chunk.trim().is_empty() {
            out.push(chunk.to_owned());
        }
        rest = next;
    }
    out
}

/// A name someone else chose (a sender's name or handle, an app's name) as one plain line of at most `max`
/// characters, or `None` when nothing visible is left.
///
/// Characters that draw nothing or reorder what is drawn are removed first: bidirectional controls, zero-width
/// and other format characters, and fillers that render as blank. So a stranger's name cannot be made to read
/// as another, or hide part of itself. Control characters and line breaks become spaces and runs of spaces
/// collapse (`delivery::clean`, as a notification's title is cleaned).
pub fn label(text: &str, max: usize) -> Option<String> {
    let visible: String = text.chars().filter(|c| !invisible(*c)).collect();
    Some(crate::delivery::clean(&visible, max)).filter(|label| !label.is_empty())
}

fn invisible(c: char) -> bool {
    matches!(
        c,
        '\u{00ad}'                   // soft hyphen
            | '\u{034f}'             // combining grapheme joiner
            | '\u{061c}'             // Arabic letter mark
            | '\u{115f}' | '\u{1160}' | '\u{3164}' | '\u{ffa0}' // Hangul fillers
            | '\u{17b4}' | '\u{17b5}' // Khmer inherent vowels
            | '\u{180b}'..='\u{180f}' // Mongolian separators and selectors
            | '\u{200b}'..='\u{200f}' // zero-width space, joiners, direction marks
            | '\u{2028}'..='\u{202e}' // line and paragraph separators, embeddings and overrides
            | '\u{2060}'..='\u{206f}' // word joiner, invisible operators, isolates
            | '\u{2800}'             // braille blank
            | '\u{fe00}'..='\u{fe0f}' // variation selectors
            | '\u{feff}'             // byte order mark
            | '\u{fff9}'..='\u{fffb}' // interlinear annotation
            | '\u{1d173}'..='\u{1d17a}' // musical format characters
            | '\u{e0000}'..='\u{e0fff}' // tags and more variation selectors
    )
}

/// Byte length of the longest prefix of `text` within `max` UTF-16 units; always at least one character.
fn fit(text: &str, max: usize) -> usize {
    let mut units = 0;
    for (at, c) in text.char_indices() {
        units += c.len_utf16();
        if units > max && at > 0 {
            return at;
        }
    }
    text.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn units(s: &str) -> usize {
        s.encode_utf16().count()
    }

    #[test]
    fn a_label_keeps_what_is_visible_on_one_line() {
        assert_eq!(label("Ada Byron", 64).as_deref(), Some("Ada Byron"));
        assert_eq!(label("  Ada\n\tByron\0 ", 64).as_deref(), Some("Ada Byron"));
        // Right-to-left override and isolates, zero-width characters, a byte order mark, a tag character.
        assert_eq!(label("\u{202e}Ada\u{200b} \u{2066}By\u{200d}ron\u{2069}\u{feff}\u{e0041}", 64).as_deref(), Some("Ada Byron"));
        assert_eq!(label("\u{200b}\u{202e}\u{3164} \n", 64), None);
        assert_eq!(label("", 64), None);
        assert_eq!(label(&"x".repeat(70), 64).map(|label| label.chars().count()), Some(64));
        // Other scripts and emoji are names too.
        assert_eq!(label("علي 🙂 李", 64).as_deref(), Some("علي 🙂 李"));
    }

    #[test]
    fn empty_text_has_no_chunks() {
        assert!(chunks("", 10).is_empty());
        assert!(chunks("  \n\n ", 10).is_empty());
    }

    #[test]
    fn short_text_is_one_chunk() {
        assert_eq!(chunks("hello there", 4096), vec!["hello there"]);
    }

    #[test]
    fn unbroken_ascii_is_hard_split_and_rejoins() {
        let input = "x".repeat(9_000);
        let out = chunks(&input, 4096);
        assert_eq!(out.len(), 3);
        assert!(out.iter().all(|c| !c.is_empty() && units(c) <= 4096));
        assert_eq!(out.concat(), input);
    }

    #[test]
    fn multibyte_text_splits_on_char_boundaries() {
        // Review Focus 2: each "😀" is 4 bytes and 2 UTF-16 units, so 4096 units is 2048 of them.
        let input = "😀".repeat(5_000);
        let out = chunks(&input, 4096);
        assert_eq!(out.len(), 3);
        assert!(out.iter().all(|c| !c.is_empty() && units(c) <= 4096));
        assert_eq!(out.concat(), input);
    }

    #[test]
    fn odd_limit_never_cuts_a_surrogate_pair() {
        let input = format!("a{}", "😀".repeat(10));
        let out = chunks(&input, 4);
        assert!(out.iter().all(|c| !c.is_empty() && units(c) <= 4));
        assert_eq!(out.concat(), input);
    }

    #[test]
    fn a_limit_below_one_character_still_makes_progress() {
        assert_eq!(chunks("😀😀", 1), vec!["😀", "😀"]);
        assert_eq!(chunks("ab", 0), vec!["a", "b"]);
    }

    #[test]
    fn paragraph_break_is_preferred_over_a_mid_word_cut() {
        let first = "a".repeat(3_000);
        let second = "b ".repeat(1_000);
        let input = format!("{first}\n\n{second}");
        let out = chunks(&input, 4096);
        assert_eq!(out[0], first);
        assert!(out[1].starts_with("b b"));
        assert!(out.iter().all(|c| units(c) <= 4096));
    }

    #[test]
    fn line_break_then_space_are_the_next_choices() {
        assert_eq!(chunks("one two\nthree four", 12), vec!["one two", "three four"]);
        assert_eq!(chunks("alpha beta gamma", 12), vec!["alpha beta", "gamma"]);
    }

    #[test]
    fn only_the_separator_at_a_cut_is_dropped() {
        // Indentation after a line cut survives; nothing but the one separator goes missing.
        assert_eq!(chunks("fn a() {\n    body\n}", 9), vec!["fn a() {", "    body", "}"]);
    }
}
