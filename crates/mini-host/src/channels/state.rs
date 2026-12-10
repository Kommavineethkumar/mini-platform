//! Persisted per-channel state: accounts, conversation map, poll cursor and the de-dup window.
use super::adapter::Sender;
use super::text;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, VecDeque};

/// At most this many accounts (pending and connected together) per channel.
pub const MAX_ACCOUNTS: usize = 5;
/// De-dup window: the last this-many message ids per channel.
pub const SEEN_WINDOW: usize = 512;
/// Longest sender name or handle kept, in characters.
const MAX_LABEL_CHARS: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AccountState {
    /// Sent a valid code; waiting for the owner to press Connect in Mini.
    Pending,
    Connected,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// The platform's sender id.
    pub id: String,
    pub handle: Option<String>,
    pub name: Option<String>,
    pub chat_id: String,
    pub state: AccountState,
    pub since_ms: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChannelState {
    pub enabled: bool,
    pub cursor: Option<String>,
    pub accounts: Vec<Account>,
    /// chat id to conversationId.
    pub conversations: BTreeMap<String, String>,
    /// Oldest first.
    pub seen: VecDeque<String>,
}

impl ChannelState {
    /// Record `message_id`; false if it was already in the window. Trims to `SEEN_WINDOW`.
    pub fn first_sight(&mut self, message_id: &str) -> bool {
        if self.seen.iter().any(|seen| seen == message_id) {
            return false;
        }
        self.seen.push_back(message_id.to_owned());
        while self.seen.len() > SEEN_WINDOW {
            self.seen.pop_front();
        }
        true
    }

    /// The account for `sender_id`, only if it is connected.
    pub fn connected(&self, sender_id: &str) -> Option<&Account> {
        self.accounts.iter().find(|account| account.id == sender_id && account.state == AccountState::Connected)
    }

    /// List `sender` as pending. `Err("full")` at `MAX_ACCOUNTS`. A sender already pending is refreshed
    /// in place; one already connected is left exactly as it is.
    ///
    /// The name and handle are whatever the sender chose, and the owner reads them to decide whether to
    /// connect: they are kept as plain one-line labels (`text::label`). The id is the platform's own.
    pub fn add_pending(&mut self, sender: &Sender, chat_id: &str, now_ms: i64) -> Result<(), &'static str> {
        let label = |text: &Option<String>| text.as_deref().and_then(|text| text::label(text, MAX_LABEL_CHARS));
        let (handle, name) = (label(&sender.handle), label(&sender.name));
        if let Some(account) = self.accounts.iter_mut().find(|account| account.id == sender.id) {
            if account.state == AccountState::Pending {
                account.handle = handle;
                account.name = name;
                chat_id.clone_into(&mut account.chat_id);
                account.since_ms = now_ms;
            }
            return Ok(());
        }
        if self.accounts.len() >= MAX_ACCOUNTS {
            return Err("full");
        }
        self.accounts.push(Account {
            id: sender.id.clone(),
            handle,
            name,
            chat_id: chat_id.to_owned(),
            state: AccountState::Pending,
            since_ms: now_ms,
        });
        Ok(())
    }

    /// True for a pending account the owner did not connect within `ttl_ms` of its code being accepted.
    pub fn lapsed(account: &Account, now_ms: i64, ttl_ms: i64) -> bool {
        account.state == AccountState::Pending && now_ms.saturating_sub(account.since_ms) >= ttl_ms
    }

    /// Drop the pending accounts that have lapsed; true if any went.
    pub fn expire_pending(&mut self, now_ms: i64, ttl_ms: i64) -> bool {
        let before = self.accounts.len();
        self.accounts.retain(|account| !Self::lapsed(account, now_ms, ttl_ms));
        self.accounts.len() != before
    }

    /// Mark the account connected; false if there is no such account.
    pub fn connect(&mut self, account_id: &str) -> bool {
        match self.accounts.iter_mut().find(|account| account.id == account_id) {
            Some(account) => {
                account.state = AccountState::Connected;
                true
            }
            None => false,
        }
    }

    /// Remove the account and that chat's conversation; false if there is no such account.
    pub fn remove(&mut self, account_id: &str) -> bool {
        let Some(at) = self.accounts.iter().position(|account| account.id == account_id) else {
            return false;
        };
        let account = self.accounts.remove(at);
        self.conversations.remove(&account.chat_id);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sender(id: &str) -> Sender {
        Sender { id: id.into(), handle: Some(format!("{id}_h")), name: Some(format!("{id} N")) }
    }

    #[test]
    fn first_sight_is_true_once() {
        let mut state = ChannelState::default();
        assert!(state.first_sight("1:1"));
        assert!(!state.first_sight("1:1"));
        assert!(state.first_sight("1:2"));
    }

    #[test]
    fn the_window_keeps_the_last_512_ids() {
        let mut state = ChannelState::default();
        for i in 0..SEEN_WINDOW {
            assert!(state.first_sight(&format!("m{i}")));
        }
        assert!(!state.first_sight("m0"));
        assert!(state.first_sight("m512")); // the 513th new id evicts the first
        assert_eq!(state.seen.len(), SEEN_WINDOW);
        assert!(state.first_sight("m0"));
        assert!(!state.first_sight("m512"));
    }

    #[test]
    fn the_sixth_account_is_refused() {
        let mut state = ChannelState::default();
        for i in 0..MAX_ACCOUNTS {
            assert_eq!(state.add_pending(&sender(&format!("u{i}")), &format!("c{i}"), 7), Ok(()));
        }
        assert_eq!(state.add_pending(&sender("u5"), "c5", 7), Err("full"));
        assert_eq!(state.accounts.len(), MAX_ACCOUNTS);
        // A sender already listed is refreshed, not counted again.
        assert_eq!(state.add_pending(&sender("u0"), "c0b", 9), Ok(()));
        assert_eq!(state.accounts.len(), MAX_ACCOUNTS);
        assert_eq!(state.accounts[0].chat_id, "c0b");
        assert_eq!(state.accounts[0].since_ms, 9);
    }

    #[test]
    fn pending_is_not_connected_until_connect() {
        let mut state = ChannelState::default();
        state.add_pending(&sender("u1"), "c1", 7).unwrap();
        assert_eq!(state.accounts[0].state, AccountState::Pending);
        assert!(state.connected("u1").is_none());
        assert!(!state.connect("nobody"));
        assert!(state.connect("u1"));
        assert_eq!(state.connected("u1").map(|a| a.chat_id.as_str()), Some("c1"));
        // Sending a code again never downgrades a connected account.
        state.add_pending(&sender("u1"), "c1", 8).unwrap();
        assert!(state.connected("u1").is_some());
    }

    #[test]
    fn only_pending_accounts_lapse_and_only_after_the_ttl() {
        let mut state = ChannelState::default();
        state.add_pending(&sender("u1"), "c1", 1_000).unwrap();
        state.add_pending(&sender("u2"), "c2", 1_000).unwrap();
        state.add_pending(&sender("u3"), "c3", 1_500).unwrap();
        state.connect("u1");
        assert!(!state.expire_pending(1_099, 100));
        assert_eq!(state.accounts.len(), 3);
        assert!(state.expire_pending(1_100, 100));
        assert_eq!(state.accounts.iter().map(|account| account.id.as_str()).collect::<Vec<_>>(), vec!["u1", "u3"]);
        assert!(!state.expire_pending(1_100, 100));
        assert!(state.expire_pending(i64::MAX, 100));
        assert_eq!(state.accounts.len(), 1, "a connected account never lapses");
    }

    #[test]
    fn a_senders_labels_are_kept_plain_and_empty_ones_are_dropped() {
        let mut state = ChannelState::default();
        let disguised = Sender { id: "u1".into(), handle: Some("\u{200b}\u{202e}".into()), name: Some("Ada\u{202e}\nByron".into()) };
        state.add_pending(&disguised, "c1", 7).unwrap();
        assert_eq!((state.accounts[0].handle.as_deref(), state.accounts[0].name.as_deref()), (None, Some("Ada Byron")));
        // And again when a pending sender is refreshed.
        let again = Sender { id: "u1".into(), handle: Some("a\u{feff}da".into()), name: None };
        state.add_pending(&again, "c1", 8).unwrap();
        assert_eq!((state.accounts[0].handle.as_deref(), state.accounts[0].name.as_deref()), (Some("ada"), None));
    }

    #[test]
    fn remove_drops_the_account_and_its_conversation() {
        let mut state = ChannelState::default();
        state.add_pending(&sender("u1"), "c1", 7).unwrap();
        state.add_pending(&sender("u2"), "c2", 7).unwrap();
        state.conversations.insert("c1".into(), "conv-1".into());
        state.conversations.insert("c2".into(), "conv-2".into());
        assert!(state.remove("u1"));
        assert!(!state.remove("u1"));
        assert_eq!(state.accounts.len(), 1);
        assert!(!state.conversations.contains_key("c1"));
        assert_eq!(state.conversations.get("c2").map(String::as_str), Some("conv-2"));
    }

    #[test]
    fn json_round_trip_is_lossless_and_camel_case() {
        let mut state = ChannelState { enabled: true, cursor: Some("42".into()), ..Default::default() };
        state.add_pending(&sender("u1"), "c1", 7).unwrap();
        state.add_pending(&Sender { id: "u2".into(), handle: None, name: None }, "c2", 8).unwrap();
        state.connect("u1");
        state.conversations.insert("c1".into(), "conv-1".into());
        state.first_sight("c1:1");
        state.first_sight("c1:2");

        let json = serde_json::to_value(&state).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "enabled": true,
                "cursor": "42",
                "accounts": [
                    { "id": "u1", "handle": "u1_h", "name": "u1 N", "chatId": "c1", "state": "connected", "sinceMs": 7 },
                    { "id": "u2", "handle": null, "name": null, "chatId": "c2", "state": "pending", "sinceMs": 8 },
                ],
                "conversations": { "c1": "conv-1" },
                "seen": ["c1:1", "c1:2"],
            })
        );
        let back: ChannelState = serde_json::from_value(json).unwrap();
        assert_eq!(back, state);
    }

    #[test]
    fn missing_fields_load_as_defaults() {
        let state: ChannelState = serde_json::from_str("{}").unwrap();
        assert_eq!(state, ChannelState::default());
        assert!(!state.enabled);
    }
}
