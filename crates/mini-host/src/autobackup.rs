//! Backups Mini makes by itself (docs/design/data-protection.md § 9): every day or every week, into a folder the person
//! chose, the same `.minibackup` file as one made by hand (`backup.rs`).
//!
//! **The secret.** Nobody is there to type it, and neither the recovery key nor a passphrase is kept. When the person turns
//! this on they enter one of them once; the host derives the key of these files from it (`mini_seal::backup::StandingKey`)
//! and keeps only that, in a sealed kv namespace ([`NS`]) that is in no backup, no export and no answer. It opens these
//! files and nothing else. Turning automatic backups off forgets it.
//!
//! **When.** A look a little after start, then at least hourly and at the moment one is due; each look reads one row. A
//! missed backup is made at the next look. Never while Mini is locked or an app's data is being moved, and one at a time.
//!
//! **The folder.** The file is written under a temporary name, read back and opened, and only then gets its own name. An
//! older one goes only after that, and only when this host wrote it: its name is on the list kept here and its header still
//! says so. Everything else in the folder is left alone.
//!
//! Who: Mini's own window on this computer. The command line may read the state; apps and external agents get nothing.

use crate::auth::Caller;
use crate::backup::{self, Contents, Secret, Vault};
use crate::error::{forbidden, ApiError, ApiResult};
use crate::protect::map;
use crate::state::S;
use axum::extract::Extension;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{Actor, ErrorCode, Event, MiniError, MiniResult};
use mini_seal::backup::{BackupSecret, StandingKey};
use mini_seal::kdf::Argon2Params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};
use std::time::Duration;
use tokio::sync::{broadcast, watch};

/// Sealed. Holds the plan and, in its own row, the key of the files.
pub(crate) const NS: &str = "core:auto-backup";
const PLAN: &str = "plan";
const KEY: &str = "key";
/// Something a settings page shows has changed. No content.
pub const CHANGED_EVENT: &str = "backup.auto.changed";
/// Backups have failed twice in a row: said once until one works again.
pub const FAILED_EVENT: &str = "backup.auto.failed";
const HOUR_MS: i64 = 60 * 60 * 1000;
const DAY_MS: i64 = 24 * HOUR_MS;
/// The app has its own work to do first.
const FIRST_LOOK: Duration = Duration::from_secs(2 * 60);
const SOON: Duration = Duration::from_secs(5 * 60);
const KEEP: std::ops::RangeInclusive<u32> = 1..=100;
/// Failures in a row before the person is told outside the settings page.
const TELL_AFTER: u32 = 2;
/// How much of a file is read to see its header (`mini_seal::backup`: at most 4096 bytes and the lengths).
const HEAD: u64 = 8 * 1024;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Every {
    #[default]
    Day,
    Week,
}

impl Every {
    fn ms(self) -> i64 {
        match self {
            Every::Day => DAY_MS,
            Every::Week => 7 * DAY_MS,
        }
    }
}

/// A file this host wrote.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Written {
    folder: PathBuf,
    name: String,
    bytes: u64,
    /// The time in the file's own header, by which it is known again.
    made_at: u64,
    /// Whether the vault is in it. `None`: a file from before this was noted, or one that could not be looked into.
    #[serde(default)]
    vault: Option<bool>,
    /// How many saved things could not be read, and so are not in it.
    #[serde(default)]
    unreadable: usize,
}

/// Names in use while a file is being written, so that what a crash leaves behind is cleared by the next run.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Writing {
    folder: PathBuf,
    temporary: String,
    name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Last {
    at: i64,
    name: String,
    folder: PathBuf,
    /// `in`, `locked` (wanted, but the vault was locked) or `off`.
    vault: String,
    /// How many rows could not be read, and so are not in it.
    #[serde(default)]
    unreadable: usize,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Plan {
    on: bool,
    every: Every,
    folder: PathBuf,
    keep: u32,
    vault: bool,
    last: Option<Last>,
    /// In a row, up to now.
    failures: u32,
    problem: Option<Trouble>,
    files: Vec<Written>,
    writing: Option<Writing>,
}

impl Plan {
    fn due(&self, now: i64) -> bool {
        // A last time well ahead of now means the clock was wrong then: waiting for it could take years.
        self.last.as_ref().is_none_or(|l| now >= l.at + self.every.ms() || l.at > now + DAY_MS)
    }
}

/// Why there is no new backup.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Trouble {
    FolderMissing,
    FolderMoved,
    NotWritable,
    DiskFull,
    WriteFailed,
    CheckFailed,
    RecoveryKeyChanged,
    KeyMissing,
    /// The data itself could not be read or packed.
    NotMade,
}

impl Trouble {
    /// What happened and what to do, for the settings row.
    fn words(self, folder: &Path) -> String {
        let folder = folder_name(folder);
        match self {
            Trouble::FolderMissing => format!("The folder {folder} is not there. Connect the disk it is on, or choose another folder."),
            Trouble::FolderMoved => format!("The folder {folder} now leads to another place. Choose the folder again."),
            Trouble::NotWritable => format!("Mini is not allowed to save in {folder}. Allow it for that folder, or choose another one."),
            Trouble::DiskFull => format!("There is no room left on the disk with {folder}. Free some space there, or choose another folder."),
            Trouble::WriteFailed => format!("Mini could not save the backup in {folder}. Check the disk, or choose another folder."),
            Trouble::CheckFailed => format!("The new backup in {folder} could not be read back, so it was removed. Your earlier backups are still there. Check the disk, or choose another folder."),
            Trouble::RecoveryKeyChanged => "You have a new recovery key. Enter it here, so that new backups open with it.".into(),
            Trouble::KeyMissing => "Mini no longer has what it needs to lock these backups. Enter your recovery key or a passphrase again.".into(),
            Trouble::NotMade => "Mini could not put the backup together. Try again, or make a backup by hand.".into(),
        }
    }

    fn of(e: &std::io::Error) -> Trouble {
        use std::io::ErrorKind as K;
        match e.kind() {
            K::StorageFull | K::QuotaExceeded | K::FileTooLarge => Trouble::DiskFull,
            K::PermissionDenied | K::ReadOnlyFilesystem => Trouble::NotWritable,
            K::NotFound | K::NotADirectory => Trouble::FolderMissing,
            _ => Trouble::WriteFailed,
        }
    }
}

/// The last part of the path: what a person calls the folder.
fn folder_name(folder: &Path) -> String {
    folder.file_name().map_or_else(|| folder.display().to_string(), |n| n.to_string_lossy().into_owned())
}

/// What a look came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Look {
    Off,
    NotDue { next: i64 },
    /// Mini is locked, an app's data is being moved, or a backup is being made.
    NotNow,
    Made { next: i64 },
    Failed,
}

type Clock = Box<dyn Fn() -> i64 + Send + Sync>;

pub struct AutoBackup {
    state: S,
    clock: Clock,
    kdf: Argon2Params,
    /// Held for each change of the plan row.
    plan: Mutex<()>,
    /// Held for a whole run.
    run: Mutex<()>,
    running: AtomicBool,
}

fn guard(m: &Mutex<()>) -> MutexGuard<'_, ()> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl AutoBackup {
    pub fn new(state: S) -> Arc<Self> {
        Arc::new(Self::with(state, Box::new(mini_contract::now_ms), Argon2Params::recommended()))
    }

    fn with(state: S, clock: Clock, kdf: Argon2Params) -> Self {
        AutoBackup { state, clock, kdf, plan: Mutex::new(()), run: Mutex::new(()), running: AtomicBool::new(false) }
    }

    fn read(&self) -> MiniResult<Plan> {
        Ok(self.state.store.kv_get(NS, PLAN)?.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default())
    }

    /// Change the plan in one step, so a person's change and a run that is ending never undo each other.
    fn change<T>(&self, f: impl FnOnce(&mut Plan) -> T) -> MiniResult<T> {
        let _one = guard(&self.plan);
        let mut plan = self.read()?;
        let out = f(&mut plan);
        self.state.store.kv_set(NS, PLAN, &serde_json::to_value(&plan).map_err(|e| MiniError::internal(e.to_string()))?)?;
        Ok(out)
    }

    fn key(&self) -> MiniResult<Option<StandingKey>> {
        let text = self.state.store.kv_get(NS, KEY)?;
        Ok(text.as_ref().and_then(Value::as_str).and_then(|t| StandingKey::from_secret_text(t).ok()))
    }

    fn locked(&self) -> bool {
        !self.state.store.protection().is_ready()
    }

    // ------------------------------------------------------------ the schedule

    /// Make a backup if one is due. Blocking.
    fn look(&self) -> Look {
        if self.locked() {
            return Look::NotNow;
        }
        let Ok(plan) = self.read() else { return Look::NotNow };
        if !plan.on {
            return Look::Off;
        }
        if !plan.due((self.clock)()) {
            let next = plan.last.map_or(0, |l| l.at) + plan.every.ms();
            return Look::NotDue { next };
        }
        self.make(false)
    }

    /// How long until the next look.
    fn wait(&self, after: Look) -> Duration {
        match after {
            Look::Off | Look::Failed => Duration::from_millis(HOUR_MS as u64),
            Look::NotNow => SOON,
            Look::NotDue { next } | Look::Made { next } => Duration::from_millis((next - (self.clock)()).clamp(1000, HOUR_MS) as u64),
        }
    }

    pub fn spawn(self: &Arc<Self>, mut stop: watch::Receiver<bool>) {
        let me = self.clone();
        tokio::spawn(async move {
            let mut events = me.state.events.subscribe();
            let mut delay = FIRST_LOOK;
            loop {
                if !sleep_or_unlock(delay, &mut events, &mut stop).await {
                    break;
                }
                let it = me.clone();
                let look = tokio::task::spawn_blocking(move || it.look()).await.unwrap_or(Look::Failed);
                delay = me.wait(look);
            }
        });
    }

    // ------------------------------------------------------------ making one

    /// Make a backup now. `asked`: the person pressed a button and reads the answer, so a failure is not counted toward a
    /// notice. Blocking.
    fn make(&self, asked: bool) -> Look {
        let _one = match self.run.try_lock() {
            Ok(g) => g,
            Err(TryLockError::Poisoned(e)) => e.into_inner(),
            Err(TryLockError::WouldBlock) => return Look::NotNow,
        };
        let made = {
            let _shown = Shown::new(&self.running);
            self.made()
        };
        let look = match made {
            Ok(None) => return Look::NotNow,
            Ok(Some((written, vault, unreadable))) => self.succeeded(written, vault, unreadable),
            Err(trouble) => self.failed(trouble, asked),
        };
        self.state.emit(Event::new(CHANGED_EVENT, json!({})));
        look.unwrap_or(Look::Failed)
    }

    /// Collect, seal, write and read back. `None`: not now.
    fn made(&self) -> Result<Option<(Written, &'static str, usize)>, Trouble> {
        let s = &self.state;
        if self.locked() {
            return Ok(None);
        }
        let plan = self.read().map_err(|_| Trouble::NotMade)?;
        self.clear_leftovers(&plan);
        let folder = still_there(&plan.folder)?;
        let key = self.key().ok().flatten().ok_or(Trouble::KeyMissing)?;
        if self.key_changed(&key) {
            return Err(Trouble::RecoveryKeyChanged);
        }
        let vault = match plan.vault {
            false => Vault::LeaveOut,
            true => Vault::IfOpen,
        };
        // No app's data starts moving to a new version while it is read; one that is moving already is waited for.
        let doc = match crate::apps::migrate::while_still(s, || backup::document(s, Contents { vault, pictures: true })) {
            Some(Ok(doc)) => doc,
            None => return Ok(None),
            // Locked in the middle: like locked before it.
            Some(Err(_)) if self.locked() => return Ok(None),
            Some(Err(e)) => {
                tracing::warn!(code = ?e.code, "the data for an automatic backup could not be read");
                return Err(Trouble::NotMade);
            }
        };
        let vault = match (plan.vault, doc.vault) {
            (false, _) => "off",
            (true, true) => "in",
            (true, false) => "locked",
        };
        let unreadable = doc.left_out.unreadable;
        let digest = Sha256::digest(&doc.plain);
        let secret = BackupSecret::Standing(&key);
        let bytes = backup::seal(&doc.plain, &secret).map_err(|_| Trouble::NotMade)?;
        drop(doc);
        let made_at = mini_seal::backup::inspect(&bytes).map_err(|_| Trouble::NotMade)?.created_at;
        let name = file_name((self.clock)());
        let written = self.write(&folder, &name, bytes, |back| mini_seal::backup::open(back, &secret).is_ok_and(|plain| Sha256::digest(&plain) == digest))?;
        Ok(Some((Written { made_at, vault: Some(vault == "in"), unreadable, ..written }, vault, unreadable)))
    }

    /// Write `bytes` in `folder` under a temporary name, let `check` read them back, then give the file a name nothing there has.
    fn write(&self, folder: &Path, name: &str, bytes: Vec<u8>, check: impl FnOnce(&[u8]) -> bool) -> Result<Written, Trouble> {
        let io = |e: std::io::Error| Trouble::of(&e);
        let temporary = format!(".mini-backup-{}.part", hex::encode(rand::random::<[u8; 6]>()));
        let part = folder.join(&temporary);
        let note = |name: &str| self.change(|p| p.writing = Some(Writing { folder: folder.into(), temporary: temporary.clone(), name: name.into() })).map_err(|_| Trouble::NotMade);
        note("")?;
        let result = (|| {
            let mut file = create_private(&part).map_err(io)?;
            file.write_all(&bytes).map_err(io)?;
            file.sync_all().map_err(io)?;
            drop(file);
            let (length, digest) = (bytes.len() as u64, Sha256::digest(&bytes));
            // Not both copies in memory at once: a backup can be hundreds of megabytes.
            drop(bytes);
            let back = std::fs::read(&part).map_err(|_| Trouble::CheckFailed)?;
            if Sha256::digest(&back) != digest || !check(&back) {
                return Err(Trouble::CheckFailed);
            }
            // An empty file made with "only if there is none" holds the name, so the rename never lands on someone else's file.
            for n in 1..1000 {
                let name = if n == 1 { format!("{name}.{EXT}") } else { format!("{name}-{n}.{EXT}") };
                match create_private(&folder.join(&name)) {
                    Ok(_) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(e) => return Err(io(e)),
                }
                if let Err(e) = note(&name) {
                    remove_if_empty(&folder.join(&name));
                    return Err(e);
                }
                if let Err(e) = std::fs::rename(&part, folder.join(&name)) {
                    remove_if_empty(&folder.join(&name));
                    return Err(io(e));
                }
                #[cfg(unix)]
                if let Ok(dir) = std::fs::File::open(folder) {
                    let _ = dir.sync_all();
                }
                return Ok(Written { folder: folder.into(), name, bytes: length, made_at: 0, vault: None, unreadable: 0 });
            }
            Err(Trouble::WriteFailed)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&part);
            let _ = self.change(|p| p.writing = None);
        }
        result
    }

    /// What a run that was cut short left behind: only the names this host noted before it made them.
    fn clear_leftovers(&self, plan: &Plan) {
        let Some(w) = &plan.writing else { return };
        if plain_name(&w.temporary) && w.temporary.starts_with(".mini-backup-") && w.temporary.ends_with(".part") {
            let _ = std::fs::remove_file(w.folder.join(&w.temporary));
        }
        if plain_name(&w.name) {
            remove_if_empty(&w.folder.join(&w.name));
        }
        let _ = self.change(|p| p.writing = None);
    }

    fn succeeded(&self, written: Written, vault: &str, unreadable: usize) -> MiniResult<Look> {
        let now = (self.clock)();
        let last = Last { at: now, name: written.name.clone(), folder: written.folder.clone(), vault: vault.into(), unreadable };
        let key = self.key().ok().flatten();
        let next = self.change(|p| {
            p.files.push(written);
            p.last = Some(last);
            p.failures = 0;
            p.problem = None;
            p.writing = None;
            prune(p, |f| has_vault(f, key.as_ref()?));
            now + p.every.ms()
        })?;
        self.state.store.setting_set(backup::LAST_AT, &json!(now))?;
        self.state.log(&Actor::System, None, "data.backup", Some("data.backup"), "Made an automatic backup", "ok", json!({ "automatic": true, "vault": vault, "unreadable": unreadable }), None, None);
        Ok(Look::Made { next })
    }

    fn failed(&self, trouble: Trouble, asked: bool) -> MiniResult<Look> {
        let (failures, folder) = self.change(|p| {
            p.problem = Some(trouble);
            p.failures = if asked { p.failures.max(1) } else { p.failures.saturating_add(1) };
            (p.failures, p.folder.clone())
        })?;
        if failures == 1 {
            self.state.log(&Actor::System, None, "data.backup", Some("data.backup"), "An automatic backup could not be made", "error", json!({ "automatic": true, "reason": trouble }), None, None);
        }
        if failures == TELL_AFTER && !asked {
            self.state.emit(Event::new(FAILED_EVENT, json!({ "reason": trouble, "message": trouble.words(&folder) })));
        }
        Ok(Look::Failed)
    }

    /// The files open with a recovery key the person has replaced since: one more of them would be no use to anyone.
    fn key_changed(&self, key: &StandingKey) -> bool {
        key.recovery_fingerprint().is_some_and(|f| self.state.protection.recovery_fingerprint().is_some_and(|now| now != f))
    }

    // ------------------------------------------------------------ what the settings page sees

    /// No key, no fingerprint, no content.
    fn status(&self) -> MiniResult<Value> {
        if self.locked() {
            return Ok(json!({ "locked": true }));
        }
        let plan = self.read()?;
        let key = if plan.on { self.key()? } else { None };
        // Said as soon as it is so, not only at the next backup.
        let problem = match &key {
            None if plan.on => Some(Trouble::KeyMissing),
            Some(k) if self.key_changed(k) => Some(Trouble::RecoveryKeyChanged),
            _ => plan.problem.filter(|p| plan.on && !matches!(p, Trouble::KeyMissing | Trouble::RecoveryKeyChanged)),
        };
        let next = plan.last.as_ref().map(|l| l.at + plan.every.ms());
        Ok(json!({
            "on": plan.on,
            "every": plan.every,
            "folder": plan.folder,
            "folderName": folder_name(&plan.folder),
            "keep": if plan.keep == 0 { DEFAULT_KEEP } else { plan.keep },
            "includeVault": plan.vault,
            "opensWith": key.as_ref().map(StandingKey::wrap),
            "running": self.running.load(Ordering::Relaxed),
            "last": plan.last.as_ref().map(|l| json!({ "at": l.at, "name": l.name, "folderName": folder_name(&l.folder), "vault": l.vault, "unreadable": l.unreadable })),
            "nextAt": if plan.on { next } else { None },
            "problem": problem.map(|p| json!({ "reason": p, "message": p.words(&plan.folder) })),
        }))
    }

    /// Turn on, change, or turn off. Everything is checked before anything is kept. Blocking.
    fn set(&self, b: &Value) -> MiniResult<()> {
        if self.locked() {
            return Err(mini_store::protect::locked_error(&self.state.store.protection().lock_reason().unwrap_or_default()));
        }
        match b["on"].as_bool() {
            Some(true) => {}
            Some(false) => {
                self.change(|p| {
                    p.on = false;
                    p.failures = 0;
                    p.problem = None;
                })?;
                self.state.store.kv_delete(NS, KEY)?;
                return self.announce("Turned automatic backups off");
            }
            None => return Err(MiniError::invalid("`on` is true or false.")),
        }
        let every: Every = serde_json::from_value(b["every"].clone()).map_err(|_| MiniError::invalid("`every` is \"day\" or \"week\"."))?;
        let keep = match &b["keep"] {
            Value::Null => DEFAULT_KEEP,
            v => v.as_u64().and_then(|n| u32::try_from(n).ok()).filter(|n| KEEP.contains(n)).ok_or_else(|| MiniError::invalid(format!("Keep between {} and {} backups.", KEEP.start(), KEEP.end())).with_detail(json!({ "reason": "keep" })))?,
        };
        let folder = choose_folder(b["folder"].as_str().unwrap_or_default(), &self.state.profile)?;
        let given = b["passphrase"].as_str().is_some_and(|p| !p.is_empty()) || b["recoveryKey"].as_str().is_some_and(|k| !k.is_empty());
        let key = if given {
            let secret = backup::secret_of(b).map_err(|e| e.0)?;
            if let Secret::Recovery(k) = &secret {
                backup::must_be_mine(&self.state, k)?;
            }
            Some(StandingKey::new(&backup::as_backup_secret(&secret), self.kdf).map_err(map)?)
        } else {
            match self.key()? {
                Some(k) if !self.key_changed(&k) => None,
                Some(_) => return Err(MiniError::invalid(Trouble::RecoveryKeyChanged.words(&folder)).with_detail(json!({ "reason": "needs_secret" }))),
                None => return Err(MiniError::invalid("Enter your recovery key, or choose a passphrase for these backups.").with_detail(json!({ "reason": "needs_secret" }))),
            }
        };
        if let Some(key) = key {
            self.state.store.kv_set(NS, KEY, &json!(&*key.to_secret_text().map_err(map)?))?;
        }
        let vault = b["includeVault"] == true;
        self.change(|p| {
            if p.folder != folder {
                // A backup in the new folder is what they expect to see, not one that waits for tomorrow.
                p.last = None;
            }
            (p.on, p.every, p.keep, p.vault, p.folder) = (true, every, keep, vault, folder);
            p.failures = 0;
            p.problem = None;
        })?;
        self.announce("Set up automatic backups")
    }

    fn announce(&self, what: &str) -> MiniResult<()> {
        self.state.log(&Actor::User, None, "data.backup.auto", None, what, "ok", json!({}), None, None);
        self.state.emit(Event::new(CHANGED_EVENT, json!({})));
        Ok(())
    }
}

/// "A backup is being made" for as long as this lives, also through a panic.
struct Shown<'a>(&'a AtomicBool);

impl<'a> Shown<'a> {
    fn new(flag: &'a AtomicBool) -> Self {
        flag.store(true, Ordering::Relaxed);
        Shown(flag)
    }
}

impl Drop for Shown<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Relaxed);
    }
}

const DEFAULT_KEEP: u32 = 7;
const EXT: &str = "minibackup";

/// Sleep, but look again as soon as Mini is unlocked. `false`: the host is stopping.
async fn sleep_or_unlock(delay: Duration, events: &mut broadcast::Receiver<Arc<Event>>, stop: &mut watch::Receiver<bool>) -> bool {
    let sleep = tokio::time::sleep(delay);
    tokio::pin!(sleep);
    loop {
        tokio::select! {
            () = &mut sleep => return true,
            e = events.recv() => match e {
                Ok(e) if e.kind == "dataProtection.changed" && e.payload["state"] == "ready" => {
                    // The unlock has its own work to do first.
                    sleep.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(30));
                }
                Err(broadcast::error::RecvError::Closed) => return false,
                _ => {}
            },
            _ = stop.changed() => return false,
        }
    }
}

// ---------------------------------------------------------------- the folder

/// The folder a person typed, ready to use: a full path that exists, with its links followed, that Mini may write in and that
/// is not where Mini keeps its own data (a copy there is lost together with what it is a copy of).
fn choose_folder(raw: &str, profile: &Path) -> MiniResult<PathBuf> {
    let refuse = |reason: &str, message: &str| Err(MiniError::invalid(message).with_detail(json!({ "reason": reason })));
    if raw.trim().is_empty() {
        return refuse("folder_empty", "Choose a folder for the backups.");
    }
    let typed = crate::state::expand_home(raw)?;
    if !typed.is_absolute() || raw.contains('\0') {
        return refuse("folder_not_full", "Use the full path of the folder.");
    }
    let folder = match typed.canonicalize() {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => return refuse("folder_not_writable", "Mini is not allowed to look in that folder. Choose another one."),
        Err(_) => return refuse("folder_missing", "There is no such folder. Make it first, or check the path."),
    };
    if !folder.is_dir() {
        return refuse("folder_is_file", "That is a file. Choose a folder.");
    }
    let mine = profile.canonicalize().unwrap_or_else(|_| profile.to_path_buf());
    if folder.starts_with(&mine) {
        return refuse("folder_in_mini", "That is inside Mini's own data folder. Choose one outside it, best on another disk.");
    }
    if folder.to_str().is_none() {
        return refuse("folder_not_full", "Mini cannot read that path. Choose another folder.");
    }
    if !crate::app_update_swap::dir_writable(&folder) {
        return refuse("folder_not_writable", "Mini is not allowed to save in that folder. Choose another one.");
    }
    Ok(folder)
}

/// The chosen folder is still there and still the same place: a link put in its way since could lead anywhere.
fn still_there(folder: &Path) -> Result<PathBuf, Trouble> {
    match folder.canonicalize() {
        Ok(now) if now != folder => Err(Trouble::FolderMoved),
        Ok(now) if now.is_dir() => Ok(now),
        Ok(_) => Err(Trouble::FolderMissing),
        Err(e) => Err(Trouble::of(&e)),
    }
}

/// One plain file name, never a path.
fn plain_name(name: &str) -> bool {
    !name.is_empty() && Path::new(name).file_name().is_some_and(|n| n == name)
}

/// A new file only this account can read. Fails when the name is taken.
fn create_private(path: &Path) -> std::io::Result<std::fs::File> {
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path)
}

fn remove_if_empty(path: &Path) {
    if std::fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.len() == 0) {
        let _ = std::fs::remove_file(path);
    }
}

/// `mini-backup-2026-12-24-0912`, by the clock on the wall.
fn file_name(at: i64) -> String {
    let t = jiff::Timestamp::from_millisecond(at).unwrap_or_default().to_zoned(jiff::tz::TimeZone::system());
    format!("mini-backup-{:04}-{:02}-{:02}-{:02}{:02}", t.year(), t.month(), t.day(), t.hour(), t.minute())
}

/// Remove the oldest of this host's own files in the folder, down to `keep`. A file that is gone, or that is no longer the one
/// that was written, is taken off the list and left alone. Files in a folder used earlier stay where they are.
///
/// The newest one with the vault in it stays as well, however many newer ones were made without it: a vault with a passphrase
/// is locked at each start, and then only that file has the passwords. `look` says it of a file that was not noted; one that
/// may have them stays until a newer one surely does. So does the newest one with everything in it, while later ones miss what a
/// failing disk damaged: it is where that can come back from.
fn prune(plan: &mut Plan, look: impl Fn(&Written) -> Option<bool>) {
    let mut kept = 0;
    let mut passwords = false;
    let mut complete = false;
    let folder = plan.folder.clone();
    let keep = plan.keep.max(1);
    let mut files = std::mem::take(&mut plan.files);
    // The newest is last.
    files.reverse();
    files.retain_mut(|f| {
        if f.folder != folder {
            return true;
        }
        let ours = is_ours(f);
        if ours == Some(true) && !passwords {
            f.vault = f.vault.or_else(|| look(f));
        }
        match ours {
            Some(true) if kept < keep || (!passwords && f.vault != Some(false)) || (!complete && f.unreadable == 0) => {
                kept += 1;
                passwords |= f.vault == Some(true);
                complete |= f.unreadable == 0;
                true
            }
            // One that cannot be removed now is tried again after the next backup.
            Some(true) => std::fs::remove_file(f.folder.join(&f.name)).is_err(),
            Some(false) => false,
            None => true,
        }
    });
    files.reverse();
    plan.files = files;
}

/// Whether the file with this name is still the one that was written. `None`: it cannot be read now.
fn is_ours(f: &Written) -> Option<bool> {
    let path = f.folder.join(&f.name);
    if !plain_name(&f.name) {
        return Some(false);
    }
    match std::fs::symlink_metadata(&path) {
        Ok(m) if m.is_file() && m.len() == f.bytes => {}
        Ok(_) => return Some(false),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Some(false),
        Err(_) => return None,
    }
    let mut head = Vec::new();
    std::fs::File::open(&path).ok()?.take(HEAD).read_to_end(&mut head).ok()?;
    Some(mini_seal::backup::inspect(&head).is_ok_and(|i| i.created_at == f.made_at))
}

/// Whether the vault is in a file of this host. `None`: it does not open with the key of now, or cannot be read.
fn has_vault(f: &Written, key: &StandingKey) -> Option<bool> {
    #[derive(Deserialize)]
    struct Holds {
        vault: Option<serde::de::IgnoredAny>,
    }
    let bytes = std::fs::read(f.folder.join(&f.name)).ok()?;
    let plain = mini_seal::backup::open(&bytes, &BackupSecret::Standing(key)).ok()?;
    serde_json::from_slice::<Holds>(&plain).ok().map(|h| h.vault.is_some())
}

// ---------------------------------------------------------------- routes

pub fn router(auto: Arc<AutoBackup>) -> Router {
    Router::new()
        .route("/api/v1/data/backup/auto", get(status_route).put(set_route))
        .route("/api/v1/data/backup/auto/run", post(run_route))
        .with_state(auto.state.clone())
        .layer(Extension(auto))
}

/// Only the person, in Mini's own window on this computer: the folder is a place on this computer, and a relay session or a
/// surface must not be able to try paths here.
fn here_only(c: &Caller) -> Result<(), ApiError> {
    c.need_shell()?;
    if !on_this_computer(c) {
        return Err(ApiError(MiniError::new(ErrorCode::Forbidden, "Set up automatic backups in Mini on that computer.").with_detail(json!({ "reason": "surface_not_allowed" }))));
    }
    Ok(())
}

fn on_this_computer(c: &Caller) -> bool {
    c.is_shell() && c.is_user() && c.relay_session.is_none() && c.surface.is_none()
}

async fn answer(auto: Arc<AutoBackup>, c: &Caller) -> ApiResult<Json<Value>> {
    let mut status = backup::blocking(move || auto.status()).await?;
    status["canChange"] = json!(on_this_computer(c));
    if c.relay_session.is_some() || c.surface.is_some() {
        // Where things are on this computer stays on it; the folder's name is enough to say where the backups go.
        status.as_object_mut().map(|o| o.remove("folder"));
    }
    Ok(Json(status))
}

async fn status_route(Extension(auto): Extension<Arc<AutoBackup>>, c: Caller) -> ApiResult<Json<Value>> {
    if !c.is_user() {
        return Err(forbidden("Only the Mini window or the command line can do this."));
    }
    answer(auto, &c).await
}

async fn set_route(Extension(auto): Extension<Arc<AutoBackup>>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    here_only(&c)?;
    let it = auto.clone();
    backup::blocking(move || it.set(&b)).await?;
    answer(auto, &c).await
}

/// Make one now, as the button in Settings does. The answer is the state after it; a failure is in its `problem`.
async fn run_route(Extension(auto): Extension<Arc<AutoBackup>>, c: Caller) -> ApiResult<Json<Value>> {
    here_only(&c)?;
    let it = auto.clone();
    backup::blocking(move || {
        if !it.locked() && !it.read()?.on {
            return Err(MiniError::new(ErrorCode::Conflict, "Automatic backups are off."));
        }
        match it.make(true) {
            Look::NotNow => Err(MiniError::new(ErrorCode::Conflict, "Mini is busy with your data right now. The backup is made as soon as it can be.").with_detail(json!({ "reason": "not_now" }))),
            _ => Ok(()),
        }
    })
    .await?;
    answer(auto, &c).await
}

#[cfg(test)]
#[path = "autobackup/tests.rs"]
mod tests;
