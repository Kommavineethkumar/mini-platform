//! Reading a database that another program may be using, without that program ever noticing.
//!
//! SQLite's own way of reading takes a lock, and for a file in WAL mode it creates or writes a `-shm` file beside it. Neither
//! may happen here, and the newest rows of such a file are in its `-wal`, which a plain read would miss. So:
//! * a file at rest (no `-wal` with content, no transaction half written) is read where it is, as `immutable`: no lock, no
//!   file made. Its size, time and change counter are looked at before and after, and a read it changed under is done again;
//! * otherwise the file and what lies beside it are copied to a private folder of Mini's (a clone where the disk can do that),
//!   and SQLite puts the pieces together there. The copy is one moment of the database: see [`copy_once`].
use super::guard::{busy, file_error, harden, Look};
use super::{beside, trouble, Copies};
use crate::util::*;
use mini_contract::*;
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

/// How long a private copy is kept for the next question about the same file.
pub const KEEP: Duration = Duration::from_secs(30);
/// How long a mark lasts with nobody asking about it.
const MARK_KEEP: Duration = Duration::from_secs(2 * 60 * 60);
const MARKS_EACH: usize = 2;
const COPY_MAX: u64 = 1024 * 1024 * 1024;

const MAGIC: &[u8; 16] = b"SQLite format 3\0";
const JOURNAL_MAGIC: [u8; 8] = [0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7];

/// What tells one state of the file from the next.
#[derive(Clone, PartialEq, Debug)]
struct State {
    size: u64,
    time: Option<SystemTime>,
    /// The file's own count of its changes. It stands still while changes go to the `-wal`.
    counter: [u8; 4],
    wal: Option<Beside>,
    journal: Option<Beside>,
}
#[derive(Clone, PartialEq, Debug)]
struct Beside {
    size: u64,
    time: Option<SystemTime>,
    /// For a `-wal`: the numbers it was last started over with.
    salt: [u8; 12],
}

/// The first bytes and the size of a file beside the database, when it is a file (a link there is not followed) with something
/// in it that SQLite would read. One that is there and may not be read is an error: the newest rows would be missing unsaid.
fn read_beside(path: &Path, real: impl Fn(&[u8; 32]) -> bool) -> MiniResult<Option<Beside>> {
    let Some(md) = std::fs::symlink_metadata(path)
        .ok()
        .filter(|md| md.is_file() && md.len() >= 32)
    else {
        return Ok(None);
    };
    let mut head = [0u8; 32];
    match std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut head)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            return Err(io_err(e, "file"))
        }
        // Gone or emptied since: as if it had not been there.
        Err(_) => return Ok(None),
    }
    let mut salt = [0u8; 12];
    salt.copy_from_slice(&head[12..24]);
    Ok(real(&head).then_some(Beside {
        size: md.len(),
        time: md.modified().ok(),
        salt,
    }))
}

fn state_of(path: &Path) -> MiniResult<State> {
    let md = std::fs::metadata(path).map_err(|e| io_err(e, "file"))?;
    if !md.is_file() {
        return Err(MiniError::invalid("that path is not a file"));
    }
    let mut head = Vec::with_capacity(4096);
    std::fs::File::open(path)
        .and_then(|f| f.take(4096).read_to_end(&mut head))
        .map_err(|e| io_err(e, "file"))?;
    if md.len() > 0 && !head.starts_with(MAGIC) {
        return Err(not_a_database(&head, md.len()));
    }
    let mut counter = [0u8; 4];
    if let Some(c) = head.get(24..28) {
        counter.copy_from_slice(c);
    }
    let wal = read_beside(&beside(path, "-wal"), |h| {
        h[..3] == [0x37, 0x7f, 0x06] && (h[3] == 0x82 || h[3] == 0x83)
    })?;
    let journal = read_beside(&beside(path, "-journal"), |h| h[..8] == JOURNAL_MAGIC)?;
    Ok(State {
        size: md.len(),
        time: md.modified().ok(),
        counter,
        wal,
        journal,
    })
}

/// An encrypted database has no heading: every byte of it looks like chance, and it is still made of whole pages.
fn not_a_database(head: &[u8], size: u64) -> MiniError {
    let kinds = head.iter().collect::<HashSet<_>>().len();
    if head.len() >= 1024 && size.is_multiple_of(512) && kinds > 240 {
        return trouble(
            ErrorCode::InvalidInput,
            "encrypted",
            "This looks like an encrypted database. Mini cannot read it without its key.",
        );
    }
    trouble(
        ErrorCode::InvalidInput,
        "not_a_database",
        "This file is not a SQLite database.",
    )
}

impl State {
    fn at_rest(&self) -> bool {
        self.wal.is_none() && self.journal.is_none()
    }
    fn stamp(&self) -> String {
        let ms = |t: Option<SystemTime>| {
            t.and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_nanos())
        };
        let wal = self
            .wal
            .as_ref()
            .map(|w| format!("-{:x}-{:x}", w.size, ms(w.time)))
            .unwrap_or_default();
        format!(
            "{:x}-{:x}-{:x}{wal}",
            self.size,
            ms(self.time),
            u32::from_be_bytes(self.counter)
        )
    }
}

/// The file as an address SQLite takes, so that `immutable` can be asked for. Percent-escaped: a name may hold `?` or `#`.
fn address(path: &Path) -> String {
    let plain = start_folder(path.to_path_buf());
    let text = plain.to_string_lossy();
    let text = if cfg!(windows) {
        format!("/{}", text.replace('\\', "/"))
    } else {
        text.into_owned()
    };
    let mut out = String::from("file:");
    #[cfg(unix)]
    let bytes = {
        use std::os::unix::ffi::OsStrExt;
        let _ = &text;
        plain.as_os_str().as_bytes().to_vec()
    };
    #[cfg(not(unix))]
    let bytes = text.into_bytes();
    for b in bytes {
        if b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'-' | b'_' | b':') {
            out.push(b as char)
        } else {
            out.push_str(&format!("%{b:02X}"))
        }
    }
    out + "?mode=ro&immutable=1"
}

fn open_still(path: &Path, state: &State) -> MiniResult<Look> {
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY
        | OpenFlags::SQLITE_OPEN_URI
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(address(path), flags).map_err(file_error)?;
    harden(&conn).map_err(file_error)?;
    Look::new(
        conn,
        state.stamp(),
        state.size + state.wal.as_ref().map_or(0, |w| w.size),
        state.wal.is_some(),
    )
    .map_err(file_error)
}

// ---------------------------------------------------------------------------------------------- copies

/// A folder of Mini's own that is gone when nobody needs it.
struct Folder(PathBuf);
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
impl Folder {
    fn new(under: &Path) -> std::io::Result<Folder> {
        // What an earlier run of Mini left behind (it was stopped at once) goes first.
        static CLEANED: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
        if lock(CLEANED.get_or_init(Default::default)).insert(under.to_path_buf()) {
            let _ = std::fs::remove_dir_all(under);
        }
        let mut make = std::fs::DirBuilder::new();
        make.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut make, 0o700);
        make.create(under)?;
        let own = under.join(hex::encode(rand::random::<[u8; 12]>()));
        make.recursive(false).create(&own)?;
        Ok(Folder(own))
    }
}

/// The database as a file of its own, at one moment.
struct Copy {
    look: Mutex<Look>,
    state: State,
    used: Mutex<Instant>,
    /// Only where an open file cannot be deleted; elsewhere it already is, so nothing is left even if Mini is killed.
    _folder: Option<Folder>,
}

/// One try. `Ok(None)`: the file changed in a way that may have left the copy half old and half new.
///
/// In WAL mode the main file changes only when the program moves pages into it from the `-wal`, and the `-wal` keeps those
/// pages until it is started over with new numbers in its heading. So with the main file copied first and the `-wal` after it,
/// and the same numbers before and after, every page that was moved meanwhile is in the copied `-wal` too, whole. A last
/// change that was cut off has no valid sum and SQLite leaves it out. Without a `-wal`, nothing at all may have changed; a
/// transaction half written is undone in the copy from its `-journal`, as it is after a crash.
fn copy_once(path: &Path, to: &Path) -> MiniResult<Option<State>> {
    let before = state_of(path)?;
    if before.size + before.wal.as_ref().map_or(0, |w| w.size) > COPY_MAX {
        return Err(trouble(ErrorCode::InvalidInput, "too_large", "This database is larger than 1 GB and in use. Close the program that owns it, then try again."));
    }
    let bring = |end: &str| -> MiniResult<()> {
        let (from, to) = (beside(path, end), beside(to, end));
        let _ = std::fs::remove_file(&to);
        std::fs::copy(&from, &to).map_err(|e| {
            if e.kind() == std::io::ErrorKind::StorageFull {
                full()
            } else {
                io_err(e, "file")
            }
        })?;
        #[cfg(unix)]
        std::fs::set_permissions(&to, std::os::unix::fs::PermissionsExt::from_mode(0o600))
            .map_err(|e| io_err(e, "file"))?;
        Ok(())
    };
    bring("")?;
    for (end, there) in [
        ("-wal", before.wal.is_some()),
        ("-journal", before.journal.is_some()),
    ] {
        let _ = std::fs::remove_file(beside(to, end));
        // Gone again since it was seen: the look afterwards says so too.
        if there && bring(end).is_err() {
            return Ok(None);
        }
    }
    let after = state_of(path)?;
    let whole = match (&before.wal, &after.wal) {
        (Some(a), Some(b)) => {
            a.salt == b.salt
                && b.size >= a.size
                && before.journal.is_none()
                && after.journal.is_none()
        }
        _ => before == after,
    };
    Ok(whole.then_some(before))
}

fn full() -> MiniError {
    trouble(
        ErrorCode::Internal,
        "disk_full",
        "There is not enough free space on this computer to read this database while it is in use.",
    )
}

fn copy(path: &Path, copies: &Copies) -> MiniResult<Copy> {
    let folder = Folder::new(&copies.dir).map_err(|e| {
        if e.kind() == std::io::ErrorKind::StorageFull {
            full()
        } else {
            io_err(e, "folder")
        }
    })?;
    let to = folder.0.join("copy.db");
    let mut state = None;
    for wait in [0, 30, 60, 120, 250, 500] {
        std::thread::sleep(Duration::from_millis(wait));
        state = copy_once(path, &to)?;
        if state.is_some() {
            break;
        }
    }
    let state = state.ok_or_else(busy)?;
    if !state.at_rest() {
        // Take the pieces beside it into the file. This writes, to Mini's own copy.
        let conn = Connection::open_with_flags(
            &to,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(file_error)?;
        conn.busy_timeout(Duration::ZERO).map_err(file_error)?;
        conn.execute_batch("PRAGMA synchronous=OFF; PRAGMA locking_mode=EXCLUSIVE;")
            .map_err(file_error)?;
        conn.query_row("PRAGMA journal_mode=DELETE", [], |r| r.get::<_, String>(0))
            .map_err(file_error)?;
        conn.close().map_err(|(_, e)| file_error(e))?;
    }
    let look = open_still(&to, &state)?;
    let folder = if cfg!(unix) {
        drop(folder);
        None
    } else {
        Some(folder)
    };
    Ok(Copy {
        look: Mutex::new(look),
        state,
        used: Mutex::new(Instant::now()),
        _folder: folder,
    })
}

fn kept() -> MutexGuardOf<PathBuf, Arc<Copy>> {
    static KEPT: OnceLock<Mutex<HashMap<PathBuf, Arc<Copy>>>> = OnceLock::new();
    lock(KEPT.get_or_init(Default::default))
}
type MutexGuardOf<K, V> = std::sync::MutexGuard<'static, HashMap<K, V>>;

pub fn any_kept() -> bool {
    !kept().is_empty() || !marks().is_empty()
}
pub fn prune() {
    // Taken out under the lock and closed after it: closing may delete a large file.
    let old: Vec<Arc<Copy>> = {
        let mut all = kept();
        let gone: Vec<PathBuf> = all
            .iter()
            .filter(|(_, c)| lock(&c.used).elapsed() >= KEEP)
            .map(|(p, _)| p.clone())
            .collect();
        gone.iter().filter_map(|p| all.remove(p)).collect()
    };
    let ended: Vec<Arc<Mark>> = {
        let mut all = marks();
        let gone: Vec<String> = all
            .iter()
            .filter(|(_, m)| lock(&m.copy.used).elapsed() >= MARK_KEEP)
            .map(|(id, _)| id.clone())
            .collect();
        gone.iter().filter_map(|id| all.remove(id)).collect()
    };
    drop((old, ended));
}

/// Ask `f` about the file as it is now. `f` may be asked twice, when the file changed under it.
pub fn with(
    path: &Path,
    copies: &Copies,
    limit: Duration,
    f: impl Fn(&Look) -> MiniResult<Value>,
) -> MiniResult<Value> {
    prune();
    let end = Instant::now() + limit;
    let left = || end.saturating_duration_since(Instant::now());
    for _ in 0..3 {
        let state = state_of(path)?;
        if !state.at_rest() || left().is_zero() {
            break;
        }
        let out = open_still(path, &state).and_then(|look| {
            look.allow(left());
            f(&look).map(|v| told(v, &look))
        });
        if state_of(path)? == state {
            return out;
        }
    }
    let state = state_of(path)?;
    let known = kept().get(path).filter(|c| c.state == state).cloned();
    let copy = match known {
        Some(copy) => copy,
        None => {
            let copy = Arc::new(copy(path, copies)?);
            let old = kept().insert(path.to_path_buf(), copy.clone());
            drop(old);
            copy
        }
    };
    let look = lock(&copy.look);
    *lock(&copy.used) = Instant::now();
    look.allow(left().max(Duration::from_millis(500)));
    f(&look).map(|v| told(v, &look))
}

/// The answer with the state of the file it is about.
fn told(mut v: Value, look: &Look) -> Value {
    v["stamp"] = json!(look.stamp);
    v
}

// ---------------------------------------------------------------------------------------------- marks

/// The database as it was when the person pressed Start.
pub struct Mark {
    owner: String,
    path: PathBuf,
    copy: Copy,
    pub at: i64,
}
impl Mark {
    pub fn look<T>(&self, f: impl FnOnce(&Look) -> MiniResult<T>) -> MiniResult<T> {
        *lock(&self.copy.used) = Instant::now();
        f(&lock(&self.copy.look))
    }
}

fn marks() -> MutexGuardOf<String, Arc<Mark>> {
    static MARKS: OnceLock<Mutex<HashMap<String, Arc<Mark>>>> = OnceLock::new();
    lock(MARKS.get_or_init(Default::default))
}

pub fn mark(path: &Path, copies: &Copies) -> MiniResult<Value> {
    prune();
    let copy = copy(path, copies)?;
    let (stamp, at) = (
        lock(&copy.look).stamp.clone(),
        ms(Ok(SystemTime::now())).unwrap_or(0),
    );
    let id = format!("dbm_{}", hex::encode(rand::random::<[u8; 12]>()));
    let mut old = Vec::new();
    let mut all = marks();
    loop {
        let own = all.iter().filter(|(_, m)| m.owner == copies.owner);
        if own.clone().count() < MARKS_EACH {
            break;
        }
        let Some(oldest) = own.min_by_key(|(_, m)| m.at).map(|(id, _)| id.clone()) else {
            break;
        };
        old.extend(all.remove(&oldest));
    }
    all.insert(
        id.clone(),
        Arc::new(Mark {
            owner: copies.owner.clone(),
            path: path.to_path_buf(),
            copy,
            at,
        }),
    );
    drop(all);
    Ok(json!({ "markId": id, "at": at, "stamp": stamp }))
}

pub fn marked(owner: &str, id: &str, path: &Path) -> MiniResult<Arc<Mark>> {
    marks()
        .get(id)
        .filter(|m| m.owner == owner && m.path == path)
        .cloned()
        .ok_or_else(|| {
            trouble(
                ErrorCode::NotFound,
                "no_mark",
                "Mini no longer has the earlier state of this database. Press Start again.",
            )
        })
}

pub fn forget(owner: &str, id: &str) -> bool {
    let mut all = marks();
    let own = all.get(id).is_some_and(|m| m.owner == owner);
    let gone = if own { all.remove(id) } else { None };
    drop(all);
    gone.is_some()
}
