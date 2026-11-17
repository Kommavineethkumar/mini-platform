//! In-memory clipboard history for the global command palette (strictly cleared when locked).

use serde::Serialize;
use std::collections::VecDeque;

/// Maximum entries retained in memory.
pub const MAX_ENTRIES: usize = 50;
/// Maximum byte size of a single clipboard entry stored in history.
pub const MAX_ENTRY_BYTES: usize = 64 * 1024;
/// Maximum preview characters sent to the palette UI.
const MAX_PREVIEW_CHARS: usize = 160;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardEntry {
    pub id: String,
    pub text: String,
    pub preview: String,
    pub chars: usize,
    pub copied_at: u64,
}

#[derive(Debug, Default)]
pub struct ClipboardHistory {
    entries: VecDeque<ClipboardEntry>,
    next_id: u64,
    last_change_count: Option<isize>,
}

impl ClipboardHistory {
    pub fn observe_change(&mut self, change_count: isize) -> bool {
        if self.last_change_count == Some(change_count) {
            return false;
        }
        self.last_change_count = Some(change_count);
        true
    }

    pub fn push(&mut self, text: String, now_ms: u64) -> bool {
        let trimmed = text.trim();
        if trimmed.is_empty() || text.len() > MAX_ENTRY_BYTES {
            return false;
        }
        // Deduplicate: move identical entry to front.
        self.entries.retain(|e| e.text != text);
        self.next_id += 1;
        let single_line: String = trimmed.chars().map(|c| if c == '\n' || c == '\r' || c == '\t' { ' ' } else { c }).collect();
        let preview: String = single_line.chars().take(MAX_PREVIEW_CHARS).collect();
        let chars = text.chars().count();
        self.entries.push_front(ClipboardEntry {
            id: format!("cb_{}", self.next_id),
            text,
            preview,
            chars,
            copied_at: now_ms,
        });
        while self.entries.len() > MAX_ENTRIES {
            self.entries.pop_back();
        }
        true
    }

    pub fn clear(&mut self) {
        self.entries.clear();
    }

    pub fn list(&self) -> Vec<ClipboardEntry> {
        self.entries.iter().cloned().collect()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deduplicates_caps_and_clears_history() {
        let mut h = ClipboardHistory::default();
        assert!(!h.push("   \n ".into(), 1));
        assert!(h.push("first".into(), 2));
        assert!(h.push("second".into(), 3));
        assert!(h.push("first".into(), 4));
        let list = h.list();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].text, "first");
        assert_eq!(list[1].text, "second");

        for i in 0..(MAX_ENTRIES + 10) {
            assert!(h.push(format!("item-{i}"), i as u64 + 10));
        }
        assert_eq!(h.list().len(), MAX_ENTRIES);
        h.clear();
        assert!(h.is_empty());
    }

    #[test]
    fn skips_oversized_entries() {
        let mut h = ClipboardHistory::default();
        assert!(!h.push("x".repeat(MAX_ENTRY_BYTES + 1), 1));
        assert!(h.is_empty());
    }
}
