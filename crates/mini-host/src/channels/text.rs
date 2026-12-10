//! Reply chunking and the inbound text limit. Pure.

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
