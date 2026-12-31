//! What the host looks at before it opens its database, while the files are still as they were left. SQLite says nothing
//! about two of them: a journal (`-wal`) that is damaged in the middle is read up to there, and what was saved after it is
//! dropped and written over; a database file that is empty is taken for a new one, and the journal beside it is deleted.
//!
//! So a damaged journal is copied first, with its database, and [`Store::kept_copy`] says where; and a profile that was in
//! use never opens as a new one.

use super::*;

const WAL_HEADER: usize = 32;
const FRAME_HEADER: usize = 24;
/// Where a database file keeps `user_version`, from the start of its first page.
const USER_VERSION_AT: usize = 60;

/// The file SQLite keeps beside `path` with `suffix` at its end.
fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

fn size(path: &Path) -> u64 {
    std::fs::metadata(path).map_or(0, |m| m.len())
}

/// An empty or missing database beside a journal with something in it is refused: opening it would delete the journal.
pub(crate) fn journal_without_database(path: &Path) -> MiniResult<()> {
    if size(path) == 0 && size(&beside(path, "-wal")) > WAL_HEADER as u64 {
        return Err(missing(path));
    }
    Ok(())
}

/// For the host's own database, before it is opened. Refuses to start over in a profile that was in use, and keeps a copy
/// of a database whose journal is damaged: the path of that copy.
pub(crate) fn before_opening(path: &Path) -> MiniResult<Option<PathBuf>> {
    journal_without_database(path)?;
    let wal = match std::fs::read(beside(path, "-wal")) {
        Ok(bytes) => Journal::read(&bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Journal::default(),
        Err(e) => return Err(MiniError::internal(format!("Mini could not read its data: {e}"))),
    };
    // The key file is made only after the database is safely on disk, so a database without a single table next to a key
    // file is not a new one.
    let in_use = path.parent().is_some_and(|dir| mini_seal::keyring::Keyring::exists(&dir.join("keys")));
    if in_use && wal.user_version.or_else(|| user_version_in_file(path)).unwrap_or(0) == 0 {
        return Err(missing(path));
    }
    if wal.damaged {
        return keep_copy(path, &mut Vec::new()).map(Some);
    }
    Ok(None)
}

fn missing(path: &Path) -> MiniError {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let dir = path.parent().unwrap_or(Path::new(".")).display();
    MiniError::new(
        ErrorCode::Conflict,
        format!("Mini's data is missing or damaged in a folder that was in use before: {dir}. Mini did not start over and changed nothing. Put a copy of {name} back, or move the folder to a safe place to start with an empty Mini."),
    )
    .with_detail(serde_json::json!({ "reason": "database_missing" }))
}

/// `None` when there is nothing in the file. One that is not a database is no empty one: opening it says what it is.
fn user_version_in_file(path: &Path) -> Option<u32> {
    use std::io::Read;
    let mut page = Vec::new();
    std::fs::File::open(path).ok()?.take(100).read_to_end(&mut page).ok()?;
    if page.is_empty() {
        return None;
    }
    if !page.starts_with(b"SQLite format 3\0") {
        return Some(u32::MAX);
    }
    user_version(&page)
}

fn user_version(first_page: &[u8]) -> Option<u32> {
    word(first_page, USER_VERSION_AT, true)
}

fn word(bytes: &[u8], at: usize, big: bool) -> Option<u32> {
    let b: [u8; 4] = bytes.get(at..at + 4)?.try_into().ok()?;
    Some(if big { u32::from_be_bytes(b) } else { u32::from_le_bytes(b) })
}

/// Copy the database and its journal under a name of their own, together, so that SQLite can open the copy. The copy must
/// be there before anything else happens: without it (a full disk) Mini does not open the database.
///
/// `held` gets the database file, still open. Where this process has the database open, it may not be closed before that is:
/// closing it lets go of SQLite's locks, and the next program that looks at the database deletes the journal in use.
pub(crate) fn keep_copy(path: &Path, held: &mut Vec<std::fs::File>) -> MiniResult<PathBuf> {
    let at = mini_contract::now_ms();
    let copy = beside(path, &format!(".damaged-{at}"));
    let done = (|| {
        if path.exists() {
            held.push(std::fs::File::open(path)?);
            let mut to = std::fs::OpenOptions::new();
            to.write(true).create_new(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut to, 0o600);
            let mut to = to.open(&copy)?;
            std::io::copy(&mut held.last().expect("just opened"), &mut to)?;
            to.sync_all()?;
        }
        let (from, to) = (beside(path, "-wal"), beside(&copy, "-wal"));
        if from.exists() {
            std::fs::copy(from, &to)?;
            std::fs::File::open(to)?.sync_all()?;
        }
        Ok(())
    })();
    done.map_err(|e: std::io::Error| {
        for suffix in ["", "-wal"] {
            let _ = std::fs::remove_file(beside(&copy, suffix));
        }
        MiniError::internal(format!("Part of Mini's data is damaged, and Mini could not keep a copy of it ({e}). Nothing was changed. Free some space and try again."))
    })?;
    Ok(copy)
}

/// A copy of this database made in the last [`COPY_LASTS_MS`].
fn recent_copy(path: &Path) -> Option<PathBuf> {
    let start = format!("{}.damaged-", path.file_name()?.to_string_lossy());
    let made = |p: &PathBuf| p.file_name()?.to_string_lossy().strip_prefix(&start)?.parse::<i64>().ok();
    let copies = std::fs::read_dir(path.parent()?).ok()?.flatten().map(|e| e.path());
    copies.filter(|p| made(p).is_some_and(|at| mini_contract::now_ms() - at < COPY_LASTS_MS)).max()
}

/// While a database stays damaged, one copy a month is enough: it can be large.
const COPY_LASTS_MS: i64 = 30 * 24 * 60 * 60 * 1000;

impl Store {
    /// Look through the whole database for damaged pages, and keep a copy of it when there are any, before more is written to
    /// it. Returns the copy, and whether it is a new one; `None`: nothing is damaged. Reads every page, so not on each start.
    pub fn keep_if_damaged(&self) -> MiniResult<Option<(PathBuf, bool)>> {
        let Some(path) = &self.path else { return Ok(None) };
        let look = self.reader().query_row("PRAGMA quick_check(1)", [], |r| r.get::<_, String>(0));
        match look {
            Ok(said) if said == "ok" => return Ok(None),
            Ok(_) => {}
            Err(e) if matches!(e.sqlite_error_code(), Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase)) => {}
            Err(e) => return Err(db_err(e)),
        }
        if let Some(copy) = recent_copy(path) {
            return Ok(Some((copy, false)));
        }
        // Nothing writes, and nothing moves from the journal to the database, while both are copied.
        let _writer = self.conn();
        let _readers = self.readers.as_ref().map(|r| r.drain());
        let mut held = self.held.lock().unwrap_or_else(|p| p.into_inner());
        keep_copy(path, &mut held).map(|copy| Some((copy, true)))
    }
}

/// A journal as SQLite reads it (<https://www.sqlite.org/fileformat2.html#walformat>).
#[derive(Default, Debug, PartialEq)]
struct Journal {
    /// Something that was saved comes after the point where SQLite stops reading.
    damaged: bool,
    /// The database's `user_version` by the last whole save in it, when a save has the first page.
    user_version: Option<u32>,
}

impl Journal {
    fn read(bytes: &[u8]) -> Journal {
        let mut out = Journal::default();
        if bytes.len() <= WAL_HEADER {
            return out;
        }
        let header = &bytes[..WAL_HEADER];
        let be = |at| word(header, at, true).unwrap_or(0);
        let (magic, page) = (be(0), if be(8) == 1 { 65536 } else { be(8) as usize });
        let sum = Checksum { big: magic & 1 == 1, a: 0, b: 0 }.over(&header[..24]);
        if magic & !1 != 0x377f_0682 || !page.is_power_of_two() || !(512..=65536).contains(&page) || (sum.a, sum.b) != (be(24), be(28)) {
            // Written in one piece and synced before the first save, so it is never half there after a crash.
            out.damaged = true;
            return out;
        }
        let salt = &header[16..24];
        let mut sum = Some(sum);
        let mut first_page = None;
        for frame in bytes[WAL_HEADER..].chunks_exact(FRAME_HEADER + page) {
            let (head, data) = frame.split_at(FRAME_HEADER);
            let of_this_journal = &head[8..16] == salt;
            // The last page of a save says how large the database is then; the others say 0.
            let ends_a_save = word(head, 4, true) != Some(0);
            let Some(before) = sum else {
                // Past the end. Older pages (another salt) are normal there, and so is the one page that a stop cut in half.
                // The end of a save is not.
                if of_this_journal && ends_a_save {
                    out.damaged = true;
                    break;
                }
                continue;
            };
            let now = before.over(&head[..8]).over(data);
            if !of_this_journal || (Some(now.a), Some(now.b)) != (word(head, 16, true), word(head, 20, true)) {
                sum = None;
                continue;
            }
            sum = Some(now);
            if word(head, 0, true) == Some(1) {
                first_page = user_version(data);
            }
            if ends_a_save {
                out.user_version = first_page.or(out.user_version);
            }
        }
        out
    }
}

#[derive(Clone, Copy)]
struct Checksum {
    big: bool,
    a: u32,
    b: u32,
}

impl Checksum {
    fn over(mut self, bytes: &[u8]) -> Checksum {
        for pair in bytes.as_chunks::<8>().0 {
            let [a, b, c, d, e, f, g, h] = *pair;
            let of = |four| if self.big { u32::from_be_bytes(four) } else { u32::from_le_bytes(four) };
            self.a = self.a.wrapping_add(of([a, b, c, d])).wrapping_add(self.b);
            self.b = self.b.wrapping_add(of([e, f, g, h])).wrapping_add(self.a);
        }
        self
    }
}
