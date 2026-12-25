//! Telling the person when part of what Mini saved is damaged on the disk (a failing disk, a power cut). The store keeps the
//! copy (`mini_store::damage`); here it is said: one notice, a row in Activity and a line in the log. A damaged journal is found
//! before the database opens; damaged pages by the look that goes with the daily sweep, or at once when a sweep fails.

use crate::state::S;
use mini_contract::{Actor, Event};
use serde_json::json;
use std::path::Path;

pub const EVENT: &str = "data.damaged";

/// What was found at the open. Call when somebody can hear it.
pub fn at_start(s: &S) {
    if let Some(copy) = s.store.kept_copy() {
        tell(s, "Part of what you saved last is damaged and may be missing. Mini kept a copy of it.", copy);
    }
    // The vault is a file of its own.
    let status = s.vault.as_ref().and_then(|v| v.status().ok()).unwrap_or_default();
    let message = match status["reason"].as_str() {
        Some("vault_missing") => "The file with your saved passwords and keys is missing. Open Vault in Settings to bring them back.",
        Some("vault_damaged") => "The file with your saved passwords and keys is damaged. Open Vault in Settings to see what you can do.",
        _ => return,
    };
    s.log(&Actor::System, None, EVENT, None, message, "error", json!({}), None, None);
    s.emit(Event::new(EVENT, json!({ "message": message, "section": "vault" })));
}

/// Look through the whole database (about a second for each gigabyte). Blocking.
pub fn look(s: &S) {
    match s.store.keep_if_damaged() {
        Ok(None) => {}
        Ok(Some((copy, true))) => tell(s, "Part of your data is damaged. Mini kept a copy. Restore your last backup in Settings.", &copy),
        Ok(Some((copy, false))) => tracing::warn!(copy = %copy.display(), "the database is still damaged; a copy was kept earlier"),
        Err(e) => {
            tracing::warn!(error = %e.message, "the database could not be checked, or is damaged and no copy could be kept");
        }
    }
}

fn tell(s: &S, message: &str, copy: &Path) {
    tracing::warn!(copy = %copy.display(), "{message}");
    s.log(&Actor::System, None, "data.damaged", None, message, "error", json!({ "copy": copy.to_string_lossy() }), None, None);
    s.emit(Event::new(EVENT, json!({ "message": message })));
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_store::ActivityQuery;

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_damaged_journal_is_told_once_with_where_the_copy_is() {
        let dir = tempfile::tempdir().unwrap();
        let build = |profile: &Path| {
            let keys = mini_seal::osstore::KeyFileStore::new(dir.path().join("kf"));
            crate::HostBuilder::new(profile).os_keystore(keys).port(0).ui_dir(None).write_runtime_file(false).build().unwrap()
        };
        let (live, profile) = (dir.path().join("live"), dir.path().join("profile"));
        {
            let s = build(&live).state;
            for n in 0..50 {
                s.store.kv_set("app:a.notes:local:ws_1", &format!("n{n:02}"), &json!("x".repeat(5000))).unwrap();
            }
            // As a kill leaves it: the saves are in the journal.
            std::fs::create_dir_all(profile.join("keys")).unwrap();
            for f in ["mini.db", "mini.db-wal", "keys/keyring.json"] {
                std::fs::copy(live.join(f), profile.join(f)).unwrap();
            }
        }
        let wal = profile.join("mini.db-wal");
        let mut bytes = std::fs::read(&wal).unwrap();
        let at = bytes.len() * 3 / 4;
        bytes[at..at + 32].fill(0xa5);
        std::fs::write(&wal, bytes).unwrap();

        let host = build(&profile);
        let s = host.state.clone();
        let mut events = s.events.subscribe();
        let told = |s: &S| s.store.activity_query(&ActivityQuery { limit: 200, ..Default::default() }).unwrap().into_iter().filter(|a| a.kind == EVENT).collect::<Vec<_>>();
        let running = host.serve().await.unwrap();
        let heard = std::iter::from_fn(|| events.try_recv().ok()).filter(|e| e.kind == EVENT).count();
        assert_eq!(heard, 1);
        let rows = told(&s);
        assert_eq!(rows.len(), 1);
        let copy = rows[0].detail["copy"].as_str().unwrap().to_string();
        assert!(Path::new(&copy).exists() && copy.contains("mini.db.damaged-"), "{copy}");
        assert!(s.store.kv_get("app:a.notes:local:ws_1", "n00").unwrap().is_some(), "what was saved before the damage is here");
        running.stop().await.unwrap();
        drop(s);

        let s = build(&profile).state;
        at_start(&s);
        assert_eq!(told(&s).len(), 1, "only once");
    }
}
