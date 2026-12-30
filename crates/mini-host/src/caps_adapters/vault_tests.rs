//! A vault file that is gone, or that is no vault, is said and never taken for an empty vault.
use super::*;
use crate::state::S;
use serde_json::json;

struct Computer(tempfile::TempDir);

impl Computer {
    fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }
    fn profile(&self) -> PathBuf {
        self.0.path().join("profile")
    }
    fn file(&self) -> PathBuf {
        self.profile().join("vault/vault.json.enc")
    }
    fn host(&self) -> crate::Host {
        let keys = mini_seal::osstore::KeyFileStore::new(self.0.path().join("kf"));
        crate::HostBuilder::new(self.profile()).os_keystore(keys).port(0).ui_dir(None).write_runtime_file(false).build().unwrap()
    }
    fn start(&self) -> S {
        self.host().state
    }
    /// Kept in the vault by one run of Mini.
    fn with(self, item: Value) -> Self {
        self.start().vault().unwrap().create(item).unwrap();
        self
    }
}

fn bank() -> Value {
    json!({ "kind": "login", "name": "Bank", "username": "sam", "password": "pw", "site": "https://bank.example" })
}

fn reason(s: &S) -> Value {
    s.vault().unwrap().status().unwrap()["reason"].clone()
}

fn told(s: &S) -> usize {
    crate::damage::at_start(s);
    let all = s.store.activity_query(&mini_store::ActivityQuery { limit: 200, ..Default::default() }).unwrap();
    all.iter().filter(|a| a.kind == crate::damage::EVENT).count()
}

#[test]
fn a_vault_file_that_is_gone_is_missed_and_nothing_is_saved_in_a_new_one() {
    let c = Computer::new().with(bank());
    let kept = std::fs::read(c.file()).unwrap();
    std::fs::remove_dir_all(c.profile().join("vault")).unwrap();
    let s = c.start();
    assert_eq!((reason(&s), told(&s)), (json!("vault_missing"), 1));
    let vault = s.vault().unwrap();
    assert!(vault.list(None).unwrap_err().message.contains("missing"));
    assert!(vault.create(bank()).is_err() && vault.unlock(None).is_err() && vault.export_all().is_err());
    // The way apps go, which does not pass the host's adapter.
    assert_eq!(vault::reason(&Vault::open(&c.profile()).err().unwrap()), Some(vault::MISSING));
    assert!(!c.file().exists());

    // Put back while Mini runs.
    std::fs::create_dir_all(c.profile().join("vault")).unwrap();
    std::fs::write(c.file(), kept).unwrap();
    assert_eq!(vault.list(None).unwrap()[0]["name"], "Bank");
    assert_eq!(reason(&s), Value::Null);
}

#[test]
fn an_empty_vault_is_started_only_when_the_person_says_so_and_that_is_remembered() {
    let c = Computer::new().with(bank());
    std::fs::remove_file(c.file()).unwrap();
    let s = c.start();
    assert_eq!(s.vault().unwrap().start_empty().unwrap()["initialized"], false);
    drop(s);
    let s = c.start();
    assert_eq!((reason(&s), told(&s)), (Value::Null, 0));
    s.vault().unwrap().create(bank()).unwrap();
    assert_eq!(s.vault().unwrap().start_empty().unwrap()["itemCount"], 1, "a vault that opens is never emptied");
}

#[test]
fn a_damaged_vault_is_kept_beside_the_new_one() {
    let c = Computer::new().with(bank());
    std::fs::write(c.file(), b"{\"version\":2,\"items\":[{\"id\"").unwrap();
    let s = c.start();
    assert_eq!((reason(&s), told(&s)), (json!("vault_damaged"), 1));
    s.vault().unwrap().start_empty().unwrap();
    s.vault().unwrap().create(bank()).unwrap();
    let kept: Vec<_> = std::fs::read_dir(c.profile().join("vault")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().contains("damaged-")).collect();
    assert_eq!(kept.len(), 1);
    assert_eq!(std::fs::read(kept[0].path()).unwrap(), b"{\"version\":2,\"items\":[{\"id\"");
}

#[test]
fn a_vault_with_nothing_of_the_persons_in_it_is_not_missed() {
    // What Mini keeps for itself, and a vault that was emptied.
    let c = Computer::new().with(json!({ "kind": "login", "name": "Mini personal portal", "username": "owner@personal.mini", "password": "pw", "site": "http://127.0.0.1:1" }));
    let s = c.start();
    let id = s.vault().unwrap().create(bank()).unwrap()["id"].as_str().unwrap().to_string();
    s.vault().unwrap().delete(&id).unwrap();
    drop(s);
    std::fs::remove_file(c.file()).unwrap();
    assert_eq!(reason(&c.start()), Value::Null);
}

/// A vault from before Mini noted what is in it is noted when it opens.
#[test]
fn a_vault_of_an_earlier_mini_is_missed_from_the_first_start_on() {
    let c = Computer::new().with(bank());
    c.start().store.setting_delete("vault.held").unwrap();
    drop(c.start());
    std::fs::remove_file(c.file()).unwrap();
    assert_eq!(reason(&c.start()), "vault_missing");
}

/// "Erase sealed data" on the lock screen: the key is gone, and so is what it sealed. A backup is made and brought back after it.
#[test]
fn after_an_erase_a_backup_brings_the_passwords_back() {
    let c = Computer::new().with(bank());
    let saved = c.start().vault().unwrap().export_all().unwrap();
    std::fs::remove_dir_all(c.0.path().join("kf")).unwrap();
    let s = c.start();
    assert!(!s.store.protection().is_ready(), "the key is gone");
    s.protection.erase(&s.store).unwrap();
    let vault = s.vault().unwrap();
    assert!(vault.export_all().unwrap().is_empty(), "and a backup can be made");
    assert_eq!(vault.import_items(saved, &mut |_| Ok(())).unwrap(), 1);
    assert_eq!(vault.list(None).unwrap()[0]["name"], "Bank");
    let kept = std::fs::read_dir(c.profile().join("vault")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().contains("damaged-")).count();
    assert_eq!(kept, 1, "what was there is kept beside it");
}
