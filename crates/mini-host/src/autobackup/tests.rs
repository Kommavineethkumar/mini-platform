use super::*;
use crate::apps::migrate::Hold;
use mini_seal::recovery::RecoveryKey;
use std::sync::atomic::AtomicI64;

const NOTES: &str = "app:a.notes:local:ws_1";
const START: i64 = 1_800_000_000_000;

struct Fx {
    dir: tempfile::TempDir,
    now: Arc<AtomicI64>,
    auto: AutoBackup,
}

impl Fx {
    fn new() -> Fx {
        let dir = tempfile::tempdir().unwrap();
        let state = Self::host(dir.path());
        state.store.kv_set(NOTES, "n1", &json!("a note")).unwrap();
        std::fs::create_dir(dir.path().join("Backups")).unwrap();
        let now = Arc::new(AtomicI64::new(START));
        let clock = now.clone();
        let auto = AutoBackup::with(state, Box::new(move || clock.load(Ordering::Relaxed)), Argon2Params::insecure_for_tests());
        Fx { dir, now, auto }
    }
    /// The host of this folder, also when it was here before: its keys are in a file.
    fn host(dir: &Path) -> S {
        let keys = mini_seal::osstore::KeyFileStore::new(dir.join("kf"));
        crate::HostBuilder::new(dir.join("profile")).os_keystore(keys).port(0).ui_dir(None).build().unwrap().state
    }
    fn folder(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap().join("Backups")
    }
    fn state(&self) -> &S {
        &self.auto.state
    }
    fn recovery_key(&self) -> String {
        self.state().protection.recovery_for_display().unwrap().unwrap().key
    }
    fn body(&self) -> Value {
        json!({ "on": true, "every": "day", "folder": self.folder(), "keep": 2, "passphrase": "correct horse battery" })
    }
    /// Turned on, with changes to the usual body.
    fn on(self, change: Value) -> Fx {
        let mut body = self.body();
        for (k, v) in change.as_object().unwrap() {
            body[k] = v.clone();
        }
        self.auto.set(&body).unwrap();
        self
    }
    fn after(&self, ms: i64) -> Look {
        self.now.fetch_add(ms, Ordering::Relaxed);
        self.auto.look()
    }
    fn status(&self) -> Value {
        self.auto.status().unwrap()
    }
    /// The names in the folder, in order.
    fn names(&self) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(self.folder()).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        v.sort();
        v
    }
    fn plan(&self) -> Plan {
        self.auto.read().unwrap()
    }
    fn open(&self, name: &str, secret: &BackupSecret<'_>) -> Value {
        let bytes = std::fs::read(self.folder().join(name)).unwrap();
        serde_json::from_slice(&mini_seal::backup::open(&bytes, secret).unwrap()).unwrap()
    }
}

fn made(l: Look) -> bool {
    matches!(l, Look::Made { .. })
}
fn reason(f: &Fx) -> Value {
    f.status()["problem"]["reason"].clone()
}
fn refusal(r: MiniResult<impl std::fmt::Debug>) -> String {
    r.unwrap_err().detail.unwrap()["reason"].as_str().unwrap().to_string()
}

// ---------------------------------------------------------------- the schedule

#[test]
fn it_is_off_until_turned_on_then_makes_one_a_day_and_makes_up_for_a_missed_one() {
    let f = Fx::new();
    assert_eq!(f.auto.look(), Look::Off);
    assert_eq!((&f.status()["on"], &f.status()["keep"]), (&json!(false), &json!(7)));
    let f = f.on(json!({}));
    assert_eq!(f.auto.look(), Look::Made { next: START + DAY_MS }, "the first one at once");
    assert_eq!(f.after(HOUR_MS), Look::NotDue { next: START + DAY_MS });
    assert_eq!(f.auto.wait(Look::NotDue { next: START + DAY_MS }), Duration::from_millis(HOUR_MS as u64), "never asleep for longer than an hour");
    f.now.store(START + DAY_MS - 60_000, Ordering::Relaxed);
    let soon = f.auto.look();
    assert_eq!(f.auto.wait(soon), Duration::from_secs(60), "and awake when it is due");
    assert!(made(f.after(60_000)));
    // Off for ten days: one backup, not ten.
    assert!(made(f.after(10 * DAY_MS)));
    assert!(matches!(f.after(1000), Look::NotDue { .. }));
    let s = f.status();
    assert_eq!((&s["last"]["at"], &s["nextAt"]), (&json!(START + 11 * DAY_MS), &json!(START + 12 * DAY_MS)));
    assert_eq!(f.state().store.setting_get(backup::LAST_AT).unwrap(), Some(json!(START + 11 * DAY_MS)), "the other row knows about it too");
}

#[test]
fn every_week_waits_a_week_and_a_clock_that_was_wrong_does_not_stop_it() {
    let f = Fx::new().on(json!({ "every": "week" }));
    assert!(made(f.auto.look()));
    assert!(matches!(f.after(6 * DAY_MS), Look::NotDue { .. }));
    assert!(made(f.after(DAY_MS)));
    // The clock had been years ahead and is right again.
    f.now.store(START - 400 * DAY_MS, Ordering::Relaxed);
    assert!(made(f.auto.look()));
}

#[test]
fn it_waits_while_mini_is_locked_and_runs_once_it_is_unlocked() {
    let f = Fx::new();
    let key = f.recovery_key();
    let f = f.on(json!({}));
    f.state().protection.lock_now(&f.state().store).unwrap();
    assert_eq!(f.auto.look(), Look::NotNow);
    assert_eq!(f.auto.make(true), Look::NotNow);
    assert_eq!(f.status(), json!({ "locked": true }));
    assert!(f.auto.set(&f.body()).is_err());
    assert!(f.names().is_empty());
    f.state().protection.unlock_recovery(&f.state().store, &key).unwrap();
    assert_eq!((&f.status()["on"], &f.status()["problem"]), (&json!(true), &Value::Null), "waiting is not failing");
    assert!(made(f.auto.look()));
}

#[test]
fn it_waits_while_an_apps_data_is_being_moved_and_while_another_run_is_on() {
    let f = Fx::new().on(json!({}));
    {
        let _hold = Hold::new(f.state(), "a.notes");
        assert_eq!(f.auto.look(), Look::NotNow);
        assert_eq!(f.auto.wait(Look::NotNow), SOON);
    }
    {
        let _running = f.auto.run.lock().unwrap();
        assert_eq!(f.auto.look(), Look::NotNow);
    }
    assert_eq!((f.names().len(), f.plan().failures), (0, 0));
    assert!(made(f.auto.look()));
}

// ---------------------------------------------------------------- the file and its key

#[test]
fn the_file_opens_with_what_the_person_entered_and_the_key_is_in_no_file_and_no_answer() {
    let f = Fx::new();
    let rk = f.recovery_key();
    for (secret, wrap) in [(json!({ "passphrase": "correct horse battery" }), "passphrase"), (json!({ "passphrase": null, "recoveryKey": rk }), "recovery")] {
        let mut body = f.body();
        for (k, v) in secret.as_object().unwrap() {
            body[k] = v.clone();
        }
        f.auto.set(&body).unwrap();
        assert!(made(f.auto.make(false)));
        assert_eq!(f.status()["opensWith"], wrap);
        let name = f.plan().last.unwrap().name;
        let typed = RecoveryKey::parse(&rk).unwrap();
        let doc = f.open(&name, &if wrap == "passphrase" { BackupSecret::Passphrase("correct horse battery") } else { BackupSecret::Recovery(&typed) });
        let kv = doc["kv"].as_array().unwrap();
        assert!(kv.iter().any(|e| e["value"] == "a note"));
        assert!(kv.iter().all(|e| e["namespace"] != NS));
        let kept = f.state().store.kv_get(NS, KEY).unwrap().unwrap();
        let kept: Value = serde_json::from_str(kept.as_str().unwrap()).unwrap();
        for text in [doc.to_string(), f.status().to_string()] {
            assert!(!text.contains(kept["key"].as_str().unwrap()) && !text.contains("correct horse"));
        }
        assert!(!kept.to_string().contains("correct horse") && !kept.to_string().contains(&rk), "neither secret is kept");
        assert!(mini_store::protect::kv_sealed(NS));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(f.folder().join(&name)).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }
}

#[test]
fn a_change_without_a_secret_keeps_the_one_there_is_and_turning_it_off_forgets_it() {
    let f = Fx::new();
    let mut plain = f.body();
    plain.as_object_mut().unwrap().remove("passphrase");
    assert_eq!(refusal(f.auto.set(&plain)), "needs_secret");
    let f = f.on(json!({}));
    let before = f.state().store.kv_get(NS, KEY).unwrap();
    plain["every"] = json!("week");
    f.auto.set(&plain).unwrap();
    assert_eq!((f.status()["every"].clone(), f.state().store.kv_get(NS, KEY).unwrap()), (json!("week"), before));
    f.auto.set(&json!({ "on": false })).unwrap();
    assert_eq!(f.state().store.kv_get(NS, KEY).unwrap(), None);
    assert_eq!(f.auto.look(), Look::Off);
    assert_eq!(f.status()["folderName"], "Backups", "the choices are there for the next time");
    assert_eq!(refusal(f.auto.set(&plain)), "needs_secret");
    let mut other = plain.clone();
    other["recoveryKey"] = json!(&*RecoveryKey::generate().unwrap().to_text());
    assert_eq!(refusal(f.auto.set(&other)), "not_my_recovery_key");
    other["recoveryKey"] = Value::Null;
    other["passphrase"] = json!("short");
    assert!(f.auto.set(&other).is_err());
    assert!(!f.plan().on);
}

#[test]
fn a_new_recovery_key_stops_it_until_the_new_one_is_entered() {
    let f = Fx::new();
    let old = f.recovery_key();
    let f = f.on(json!({ "passphrase": null, "recoveryKey": old }));
    assert!(made(f.auto.look()));
    let new = f.state().protection.regenerate(&f.state().store, false).unwrap().key;
    assert_eq!(reason(&f), "recovery_key_changed", "said at once");
    assert_eq!(f.after(DAY_MS), Look::Failed);
    assert_eq!(f.names().len(), 1);
    let f = f.on(json!({ "passphrase": null, "recoveryKey": new }));
    assert_eq!(reason(&f), Value::Null);
    assert!(made(f.auto.look()));
}

#[test]
fn the_vault_is_in_only_when_ticked_and_open_and_the_status_says_which() {
    let f = Fx::new();
    let vault = f.state().vault().unwrap().clone();
    vault.create(json!({ "kind": "login", "name": "Bank", "username": "sam", "password": "pw", "site": "https://bank.example" })).unwrap();
    let f = f.on(json!({}));
    let last = |f: &Fx| (f.plan().last.unwrap().vault, f.open(&f.plan().last.unwrap().name, &BackupSecret::Passphrase("correct horse battery"))["vault"].as_array().map(Vec::len));
    assert!(made(f.auto.look()));
    assert_eq!(last(&f), ("off".into(), None));
    let f = f.on(json!({ "includeVault": true }));
    assert!(made(f.after(DAY_MS)));
    assert_eq!(last(&f), ("in".into(), Some(1)));
    vault.lock().unwrap();
    assert!(made(f.after(DAY_MS)));
    assert_eq!(last(&f), ("locked".into(), None));
    assert_eq!(f.status()["last"]["vault"], "locked");
}

/// A backup without the passwords would push out the last ones that have them.
#[test]
fn a_damaged_vault_stops_the_backups_and_the_earlier_ones_stay() {
    let f = Fx::new();
    f.state().vault().unwrap().create(json!({ "kind": "login", "name": "Bank", "username": "sam", "password": "pw", "site": "https://bank.example" })).unwrap();
    let f = f.on(json!({ "includeVault": true, "keep": 2 }));
    assert!(made(f.auto.look()));
    assert!(made(f.after(DAY_MS)));
    let good = f.names();
    let Fx { dir, now, auto } = f;
    let profile = dir.path().join("profile");
    drop(auto);
    let damaged = b"{\"version\":2,\"items\":[{\"id\"";
    std::fs::write(profile.join("vault/vault.json.enc"), damaged).unwrap();
    // The same database under the same keys; only the vault is opened again.
    let state = Fx::host(dir.path());
    let clock = now.clone();
    let f = Fx { dir, now, auto: AutoBackup::with(state, Box::new(move || clock.load(Ordering::Relaxed)), Argon2Params::insecure_for_tests()) };
    for _ in 0..3 {
        assert_eq!(f.after(DAY_MS), Look::Failed);
    }
    assert_eq!(f.names(), good, "both are still there, with the password in them");
    assert_eq!(f.open(&good[1], &BackupSecret::Passphrase("correct horse battery"))["vault"].as_array().unwrap().len(), 1);
    let e = f.state().vault().unwrap().list(None).unwrap_err();
    assert!(e.message.contains("damaged"), "a person is told what it is: {}", e.message);
    assert_eq!(std::fs::read(profile.join("vault/vault.json.enc")).unwrap(), damaged, "and the file is as it was");
}

#[test]
fn it_holds_the_look_the_settings_the_skills_and_the_pictures_too() {
    let f = Fx::new();
    let s = f.state();
    s.store.setting_set("appearance.mode", &json!("dark")).unwrap();
    s.store.setting_set("remote.enabled", &json!(true)).unwrap();
    let skill = f.dir.path().join("profile/skills/triage");
    std::fs::create_dir_all(&skill).unwrap();
    std::fs::write(skill.join("SKILL.md"), "---\nname: triage\ndescription: Sort the mail\n---\n\nRead it first.\n").unwrap();
    let f = f.on(json!({}));
    assert!(made(f.auto.look()));
    let doc = f.open(&f.names()[0], &BackupSecret::Passphrase("correct horse battery"));
    let keys: Vec<&str> = doc["settings"].as_array().unwrap().iter().filter_map(|r| r["key"].as_str()).collect();
    assert!(keys.contains(&"appearance.mode") && !keys.contains(&"remote.enabled"), "{keys:?}");
    assert_eq!(doc["skills"].as_array().map(Vec::len), Some(1));
    assert!(doc["installed"].is_array(), "{doc}");
}

// ---------------------------------------------------------------- the folder

#[test]
fn a_folder_must_be_a_full_path_to_a_folder_outside_minis_own_that_it_may_write_in() {
    let f = Fx::new();
    let root = f.dir.path();
    let profile = root.join("profile");
    let pick = |p: &str| choose_folder(p, &profile);
    std::fs::write(root.join("a file"), "x").unwrap();
    std::fs::create_dir_all(profile.join("inside")).unwrap();
    assert_eq!(refusal(pick("  ")), "folder_empty");
    assert_eq!(refusal(pick("Backups")), "folder_not_full");
    assert_eq!(refusal(pick(root.join("nowhere").to_str().unwrap())), "folder_missing");
    assert_eq!(refusal(pick(root.join("a file").to_str().unwrap())), "folder_is_file");
    for inside in [profile.clone(), profile.join("inside"), root.join("Backups/../profile/inside")] {
        assert_eq!(refusal(pick(inside.to_str().unwrap())), "folder_in_mini", "{inside:?}");
    }
    assert_eq!(pick(&format!(" {} ", f.folder().display())).unwrap(), f.folder());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(profile.join("inside"), root.join("sneaky")).unwrap();
        assert_eq!(refusal(pick(root.join("sneaky").to_str().unwrap())), "folder_in_mini", "a link is followed first");
        std::os::unix::fs::symlink(f.folder(), root.join("link")).unwrap();
        assert_eq!(pick(root.join("link").to_str().unwrap()).unwrap(), f.folder());
        assert!(!refusal(pick("/proc")).is_empty());
    }
    assert!(f.names().is_empty(), "looking leaves nothing behind");
}

#[test]
fn only_its_own_older_files_go_and_only_down_to_the_number_kept() {
    let f = Fx::new();
    let others = ["holiday.jpg", "mini-backup-2020-01-01-0000.minibackup", "mini-backup-2020-01-01.minibackup"];
    for name in others {
        std::fs::write(f.folder().join(name), "not Mini's to remove").unwrap();
    }
    let f = f.on(json!({}));
    assert!(made(f.auto.look()));
    let first = f.plan().files[0].name.clone();
    assert!(made(f.after(DAY_MS)));
    let second = f.plan().files[1].name.clone();
    // The person put something of theirs under the second one's name.
    std::fs::write(f.folder().join(&second), "mine now").unwrap();
    for _ in 0..3 {
        assert!(made(f.after(DAY_MS)));
    }
    let names = f.names();
    for name in others {
        assert!(names.contains(&name.to_string()), "{name}");
    }
    assert!(!names.contains(&first) && names.contains(&second));
    assert_eq!(std::fs::read_to_string(f.folder().join(&second)).unwrap(), "mine now");
    assert_eq!(f.plan().files.len(), 2);
    assert_eq!(names.len(), others.len() + 1 + 2, "{names:?}");
}

/// A vault with its own passphrase is locked at each start, so most backups can be without the passwords.
#[test]
fn the_newest_backup_with_the_passwords_stays_when_newer_ones_have_none() {
    let f = Fx::new();
    let vault = f.state().vault().unwrap().clone();
    vault.create(json!({ "kind": "login", "name": "Bank", "username": "sam", "password": "pw", "site": "https://bank.example" })).unwrap();
    let f = f.on(json!({ "includeVault": true }));
    assert!(made(f.auto.look()));
    assert!(made(f.after(DAY_MS)));
    let good = f.names();
    vault.lock().unwrap();
    for _ in 0..5 {
        assert!(made(f.after(DAY_MS)));
    }
    let names = f.names();
    assert_eq!(names.len(), 3, "the newest two and the one with the passwords: {names:?}");
    assert_eq!(names[0], good[1], "the newer of the two that have them");
    assert_eq!(f.open(&names[0], &BackupSecret::Passphrase("correct horse battery"))["vault"].as_array().unwrap().len(), 1);
    // The next one with the passwords takes its place.
    vault.unlock(None).unwrap();
    assert!(made(f.after(DAY_MS)));
    assert_eq!(f.names().len(), 2);
    assert!(!f.names().contains(&good[1]));
}

/// A failing disk damages a saved thing: the backups after it miss that, and the one before is where it can come back from.
#[test]
fn the_newest_backup_with_everything_in_it_stays_when_newer_ones_miss_something() {
    let f = Fx::new().on(json!({ "keep": 1 }));
    f.state().store.kv_set("app:dev.mini.notes:local:ws_1", "note", &json!("hello")).unwrap();
    assert!(made(f.auto.look()));
    let good = f.names()[0].clone();
    rusqlite::Connection::open(f.state().profile.join("mini.db")).unwrap().execute("UPDATE kv SET value = 'damaged' WHERE key = 'note'", []).unwrap();
    for _ in 0..3 {
        assert!(made(f.after(DAY_MS)));
    }
    assert_eq!((f.names().len(), &f.names()[0]), (2, &good));
}

/// One damaged entry, wherever it is, is left out and counted. It stopped every backup from then on.
#[test]
fn a_damaged_entry_of_any_kind_is_left_out_and_the_backup_is_made() {
    let f = Fx::new().on(json!({ "keep": 1 }));
    let store = &f.state().store;
    let app = mini_contract::InstalledApp {
        id: "dev.test.app".into(), version: "1.0.0".into(), manifest: crate::dispatch::blank_manifest().into(), scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
        enabled: true, required: false, source: "local".into(), sha256: String::new(), installed_at: 0, dir: f.dir.path().to_path_buf(),
    };
    store.app_upsert(&app).unwrap();
    store.kv_set("core:app-settings", "dev.test.app", &json!({ "size": 1 })).unwrap();
    store.setting_set("appearance.mode", &json!("dark")).unwrap();
    store.setting_set("theme", &json!("dark")).unwrap();
    let request = json!({ "id": "r1", "kind": "action", "status": "allowed", "actor": { "kind": "user" }, "summary": "May it", "risk": "low", "routedTo": "user", "createdAt": 1, "expiresAt": 99 });
    store.request_insert(&serde_json::from_value(request).unwrap()).unwrap();
    let event = json!({ "id": "a1", "at": 1, "actor": { "kind": "user" }, "kind": "test", "summary": "Did", "result": "ok" });
    store.activity_insert(&serde_json::from_value(event).unwrap()).unwrap();
    assert!(made(f.auto.look()));
    let whole = f.names()[0].clone();
    assert_eq!(f.status()["last"]["unreadable"], 0);
    let db = rusqlite::Connection::open(f.state().profile.join("mini.db")).unwrap();
    for (n, damage) in [
        "UPDATE kv SET value = 'damaged' WHERE namespace = 'core:app-settings'",
        "UPDATE settings SET value = '{\"half' WHERE key = 'appearance.mode'",
        "UPDATE requests SET json = substr(json, 1, 20) WHERE id = 'r1'",
        "UPDATE activity SET json = substr(json, 1, 20) WHERE id = 'a1'",
    ].iter().enumerate() {
        assert_eq!(db.execute(damage, []).unwrap(), 1, "{damage}");
        assert!(made(f.after(DAY_MS)), "{damage}");
        assert_eq!(f.status()["last"]["unreadable"], n + 1, "{damage}");
    }
    let doc = f.open(f.names().last().unwrap(), &BackupSecret::Passphrase("correct horse battery"));
    let keys: Vec<&str> = doc["settings"].as_array().unwrap().iter().filter_map(|r| r["key"].as_str()).collect();
    assert!(keys.contains(&"theme") && !keys.contains(&"appearance.mode"), "{keys:?}");
    assert_eq!(f.names()[0], whole, "the last one with everything in it stays");
}

/// The plan as the Mini before kept it does not say which files have the passwords: the files themselves do.
#[test]
fn a_backup_with_the_passwords_from_an_earlier_mini_stays_too() {
    let f = Fx::new();
    let vault = f.state().vault().unwrap().clone();
    vault.create(json!({ "kind": "login", "name": "Bank", "username": "sam", "password": "pw", "site": "https://bank.example" })).unwrap();
    let f = f.on(json!({ "includeVault": true }));
    assert!(made(f.auto.look()));
    let good = f.names()[0].clone();
    vault.lock().unwrap();
    assert!(made(f.after(DAY_MS)));
    let mut plan = f.state().store.kv_get(NS, PLAN).unwrap().unwrap();
    for file in plan["files"].as_array_mut().unwrap() {
        file.as_object_mut().unwrap().remove("vault");
    }
    f.state().store.kv_set(NS, PLAN, &plan).unwrap();
    for _ in 0..3 {
        assert!(made(f.after(DAY_MS)));
    }
    assert_eq!((f.names().len(), &f.names()[0]), (3, &good));
}

#[test]
fn a_backup_of_the_same_size_that_someone_put_there_is_not_taken_for_its_own() {
    let f = Fx::new().on(json!({ "keep": 1 }));
    assert!(made(f.auto.look()));
    let own = f.plan().files[0].clone();
    let path = f.folder().join(&own.name);
    let mut bytes = std::fs::read(&path).unwrap();
    let time = own.made_at.to_string();
    let at = bytes.windows(time.len()).position(|w| w == time.as_bytes()).unwrap();
    bytes[at] = b'9';
    std::fs::write(&path, bytes).unwrap();
    assert!(made(f.after(DAY_MS)));
    assert!(path.exists());
    assert_eq!(f.plan().files.len(), 1);
}

#[test]
fn a_name_that_is_taken_is_never_written_over() {
    let f = Fx::new().on(json!({}));
    let taken = format!("{}.{EXT}", file_name(START));
    std::fs::write(f.folder().join(&taken), "").unwrap();
    assert!(made(f.auto.look()));
    assert_eq!(f.plan().last.unwrap().name, format!("{}-2.{EXT}", file_name(START)));
    assert_eq!(std::fs::metadata(f.folder().join(&taken)).unwrap().len(), 0);
}

#[test]
fn a_file_that_cannot_be_read_back_goes_and_the_earlier_ones_stay() {
    let f = Fx::new().on(json!({ "keep": 1 }));
    assert!(made(f.auto.look()));
    let before = f.names();
    assert_eq!(f.auto.write(&f.folder(), "bad", b"bytes".to_vec(), |_| false), Err(Trouble::CheckFailed));
    assert_eq!(f.names(), before);
    assert!(f.plan().writing.is_none());
}

#[test]
fn what_a_crash_left_behind_is_cleared_and_nothing_else() {
    let f = Fx::new().on(json!({}));
    let folder = f.folder();
    for (name, text) in [(".mini-backup-aabbcc.part", "half"), (".mini-backup-other.part", "not on the list"), ("held.minibackup", ""), ("full.minibackup", "x")] {
        std::fs::write(folder.join(name), text).unwrap();
    }
    let left = |temporary: &str, name: &str| f.auto.change(|p| p.writing = Some(Writing { folder: folder.clone(), temporary: temporary.into(), name: name.into() })).unwrap();
    left(".mini-backup-aabbcc.part", "held.minibackup");
    assert!(made(f.auto.look()));
    let names = f.names();
    assert!(!names.contains(&".mini-backup-aabbcc.part".to_string()) && !names.contains(&"held.minibackup".to_string()), "{names:?}");
    // A list that was tampered with still removes only names of that kind, and only empty held names.
    std::fs::write(f.dir.path().join("precious"), "").unwrap();
    left("../precious", "full.minibackup");
    assert!(made(f.after(DAY_MS)));
    left("full.minibackup", "../precious");
    assert!(made(f.after(DAY_MS)));
    assert!(f.dir.path().join("precious").exists());
    assert!(folder.join("full.minibackup").exists() && folder.join(".mini-backup-other.part").exists());
}

// ---------------------------------------------------------------- when it fails

#[test]
fn a_folder_that_is_gone_is_said_in_words_told_once_and_forgotten_when_it_works_again() {
    let f = Fx::new().on(json!({}));
    let mut events = f.state().events.subscribe();
    let mut told = || std::iter::from_fn(|| events.try_recv().ok()).filter(|e| e.kind == FAILED_EVENT).map(|e| e.payload["message"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert!(made(f.auto.look()));
    let away = f.dir.path().join("elsewhere");
    let round = |told: &mut dyn FnMut() -> Vec<String>| {
        std::fs::rename(f.folder(), &away).unwrap();
        assert_eq!(f.after(DAY_MS), Look::Failed);
        assert_eq!(f.auto.wait(Look::Failed), Duration::from_millis(HOUR_MS as u64));
        assert_eq!(f.status()["problem"], json!({ "reason": "folder_missing", "message": "The folder Backups is not there. Connect the disk it is on, or choose another folder." }));
        assert!(told().is_empty(), "once is not worth a notice");
        assert_eq!(f.auto.make(true), Look::Failed, "a press the person made themself does not count");
        assert!(told().is_empty());
        assert_eq!(f.after(HOUR_MS), Look::Failed);
        assert_eq!(told().len(), 1);
        for _ in 0..5 {
            f.after(HOUR_MS);
        }
        assert!(told().is_empty(), "not every time");
        std::fs::rename(&away, f.folder()).unwrap();
        assert!(made(f.after(HOUR_MS)));
        assert_eq!((reason(&f), f.plan().failures), (Value::Null, 0));
    };
    round(&mut told);
    round(&mut told);
}

#[test]
fn a_folder_that_leads_somewhere_else_now_is_not_followed() {
    let f = Fx::new().on(json!({}));
    #[cfg(unix)]
    {
        let other = f.dir.path().join("other");
        std::fs::create_dir(&other).unwrap();
        std::fs::remove_dir(f.folder()).unwrap();
        std::os::unix::fs::symlink(&other, f.folder()).unwrap();
        assert_eq!(f.auto.look(), Look::Failed);
        assert_eq!(reason(&f), "folder_moved");
        assert_eq!(std::fs::read_dir(other).unwrap().count(), 0);
    }
}

#[test]
fn each_kind_of_trouble_says_what_to_do_and_names_only_the_folder() {
    use std::io::{Error, ErrorKind as K};
    for (kind, trouble, word) in [
        (K::StorageFull, Trouble::DiskFull, "Free some space"),
        (K::QuotaExceeded, Trouble::DiskFull, "Free some space"),
        (K::PermissionDenied, Trouble::NotWritable, "Allow it"),
        (K::ReadOnlyFilesystem, Trouble::NotWritable, "Allow it"),
        (K::NotFound, Trouble::FolderMissing, "Connect the disk"),
        (K::TimedOut, Trouble::WriteFailed, "Check the disk"),
    ] {
        assert_eq!(Trouble::of(&Error::from(kind)), trouble);
        let words = trouble.words(Path::new("/home/sam/private/Backups"));
        assert!(words.contains(word) && words.contains("Backups") && !words.contains("/home"), "{words}");
    }
}

#[test]
fn moving_to_another_folder_starts_there_at_once_and_leaves_the_old_files() {
    let f = Fx::new().on(json!({ "keep": 1 }));
    assert!(made(f.auto.look()));
    let other = f.dir.path().canonicalize().unwrap().join("Other");
    std::fs::create_dir(&other).unwrap();
    let f = f.on(json!({ "keep": 1, "folder": other }));
    assert!(made(f.after(1000)));
    assert!(made(f.after(DAY_MS)));
    assert_eq!((f.names().len(), std::fs::read_dir(&other).unwrap().count()), (1, 1));
}
