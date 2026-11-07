//! How many tokens of conversation a model can take (`contextWindow` in `model/models`, PARITY PAR8).
//! The Agent measures its context meter against it and compacts at 75%.
//!
//! The provider list may state it (`contextWindows: {"<model>": n}` or `contextWindow: n` for every model of
//! that provider); otherwise a table of well-known families is used. Unknown models report nothing, and the
//! Agent assumes a conservative size rather than guessing high. The numbers are from the providers' model
//! pages (Nov 2026); a smaller figure only makes compaction come earlier.

/// The window of `model` from the built-in table, `None` when the family is not known.
pub fn known_window(model: &str) -> Option<u64> {
    let m = model.to_ascii_lowercase();
    // Strip routing prefixes such as `anthropic/` or `openai/`.
    let m = m.rsplit('/').next().unwrap_or(&m);
    let has = |s: &str| m.contains(s);
    if has("claude") {
        // The first number after "claude" is the major version (claude-3-5-sonnet, claude-sonnet-4-5, claude-sonnet-5-5).
        // Claude 5 and later: 1M. Earlier models: 200K.
        let major = m.split(['-', '.']).filter_map(|t| t.parse::<u32>().ok()).find(|n| *n < 1000);
        return Some(if major.is_some_and(|n| n >= 5) { 1_000_000 } else { 200_000 });
    }
    if has("gpt-4.1") {
        return Some(1_047_576);
    }
    if has("gpt-5") {
        return Some(400_000);
    }
    if has("gpt-4o") || has("gpt-4-turbo") || has("chatgpt-4o") {
        return Some(128_000);
    }
    if m.starts_with("o1") || m.starts_with("o3") || m.starts_with("o4") {
        return Some(200_000);
    }
    if has("gpt-4-32k") {
        return Some(32_768);
    }
    if m.starts_with("gpt-4") {
        return Some(8_192);
    }
    if has("gpt-3.5") {
        return Some(16_385);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn families() {
        assert_eq!(known_window("claude-sonnet-5-5"), Some(1_000_000));
        assert_eq!(known_window("claude-opus-5-5"), Some(1_000_000));
        assert_eq!(known_window("claude-haiku-5-5"), Some(1_000_000));
        assert_eq!(known_window("claude-sonnet-4-5-20250929"), Some(200_000));
        assert_eq!(known_window("claude-3-5-sonnet-latest"), Some(200_000));
        assert_eq!(known_window("claude-3-7-sonnet-20250219"), Some(200_000));
        assert_eq!(known_window("anthropic/claude-sonnet-4-6"), Some(200_000));
        assert_eq!(known_window("gpt-4.1-mini"), Some(1_047_576));
        assert_eq!(known_window("gpt-4o"), Some(128_000));
        assert_eq!(known_window("o3-mini"), Some(200_000));
        assert_eq!(known_window("gpt-5"), Some(400_000));
        assert_eq!(known_window("llama3.2"), None);
        assert_eq!(known_window("qwen2.5-coder:7b"), None);
    }
}
