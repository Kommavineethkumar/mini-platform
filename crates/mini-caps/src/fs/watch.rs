//! `host.fs` `watch` / `unwatch`: report changes to one file, one folder (not its subfolders), or with
//! `recursive: true` a whole folder tree.
//!
//! One shared hub serves every watch of every app:
//!
//! ```text
//!  OS notifications (FSEvents on macOS, inotify on Linux) --mark_dirty(id)--> hub (one "fs-watch" thread)
//!                                                                              | debounce, rescan that one path,
//!                                                                              v diff against its last snapshot
//!                                                                         fs.changed -> owning app
//! ```
//!
//! The OS only says *that* something under a watched path moved; the hub then takes a `(size, mtime)` snapshot of
//! that one path and diffs it, so every OS reports the same changes. Where no notification is available (other OSes,
//! a failed subscription, a watched folder that was deleted on Linux) the hub rescans the path on a timer instead,
//! still on the one shared thread: every [`POLL_MS`] for a small path, less often the more entries it has and the
//! longer its last rescan took ([`poll_interval`]), so one large tree cannot keep the thread from the other watches.
//! An idle hub sleeps without timers.
//!
//! A change sends the owning app `fs.changed {watchId, path, changes: [{name?, kind}]}` with `kind` one of `created`,
//! `modified`, `removed`. A folder reports the entry `name`; a file reports a change of itself (no `name`). Changes
//! within one [`DEBOUNCE_MS`] window arrive as one event. Watches end on `unwatch` or when the host process ends; each
//! app may hold [`MAX_WATCHES`].
//!
//! A recursive watch (a [`Tree`]) counts as one watch. Its snapshot is the whole tree below the folder, keyed by the
//! path below it (`src/app/main.rs`), and it is bounded so that a huge folder costs a fixed amount of work:
//!
//! * at most [`MAX_TREE_ENTRIES`] entries and [`MAX_TREE_DEPTH`] folders deep (a caller may ask for less, never more);
//! * folders named in [`DEFAULT_IGNORE`] (plus names the caller adds) are neither read nor reported, at any depth;
//! * a symlink is an entry and is never followed, so a link out of the granted folder or round a loop is not read.
//!   Every folder is opened from the watched folder down, one name at a time, refusing a link at each step
//!   (`openat` with `O_NOFOLLOW`, see `below`), so swapping a folder on the way for a link in the middle of a walk
//!   does not lead it out either; a Linux subscription is taken on the folder opened that way, never on a path;
//! * all of one app's recursive watches together follow at most [`MAX_TREE_FOLDERS_PER_APP`] folders, and all apps'
//!   together [`MAX_TREE_FOLDERS`] (on Linux each followed folder holds one inotify watch of the user's allowance);
//! * one event carries at most [`MAX_CHANGE_BYTES`] of changes.
//!
//! Whatever a bound cuts off is said, never dropped quietly: the change `{kind: "overflow", reason}` stands in for
//! the list (see [`report`]), and the app looks at the folder again itself. On Linux every folder of the tree gets
//! its own inotify watch, added as folders appear (see `follow`); when the kernel has no more to give, the tree is
//! polled instead. On macOS one FSEvents stream covers the tree.
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Shortest rescan interval for a watch the OS cannot notify about. A larger path is rescanned less often
/// ([`poll_interval`]); the answer to `watch` reports the interval in force as `pollMs`.
pub const POLL_MS: u64 = 250;
/// A polled path waits one more [`POLL_MS`] between rescans for every this many entries it has.
pub const POLL_ENTRIES_PER_STEP: usize = 2000;
/// A polled path waits at least this many times as long as its last rescan took, so polling it takes at most about a
/// tenth of the shared thread.
const POLL_COST_FACTOR: u32 = 10;
/// The longest a polled path waits between rescans.
pub const POLL_MAX_MS: u64 = 60_000;
/// All of one app's recursive watches together follow at most this many folders.
pub const MAX_TREE_FOLDERS_PER_APP: usize = 4096;
/// All recursive watches of all apps together follow at most this many folders.
pub const MAX_TREE_FOLDERS: usize = 8192;
/// Changes that arrive within this window after the first one are reported together.
pub const DEBOUNCE_MS: u64 = 50;
pub const MAX_WATCHES: usize = 16;
const MAX_ENTRIES: usize = 5000;
/// A recursive watch follows at most this many entries (files, folders and links together).
pub const MAX_TREE_ENTRIES: usize = 20_000;
/// A recursive watch reads at most this many folders deep (the watched folder's own entries are depth 1).
pub const MAX_TREE_DEPTH: usize = 24;
/// Folder and file names a recursive watch always skips, at any depth.
pub const DEFAULT_IGNORE: [&str; 4] = [".git", "node_modules", "target", ".mini-trash"];
/// A caller may add this many names to [`DEFAULT_IGNORE`].
const MAX_IGNORE: usize = 32;
/// The changes of one recursive event, as JSON, stay under this (the event allowlist hands on at most 4096 bytes).
const MAX_CHANGE_BYTES: usize = 4000;

type Snap = BTreeMap<String, (u64, Option<i64>, bool)>;

/// What a recursive watch follows: its bounds and the names it skips.
pub(super) struct Tree {
    max_entries: usize,
    max_depth: usize,
    ignore: Vec<String>,
}

impl Tree {
    /// The options of `watch {recursive: true, ignore?, maxEntries?, maxDepth?}`. A caller can only make the watch
    /// stricter: more names to skip, lower bounds.
    pub(super) fn from_args(args: &Value) -> MiniResult<Tree> {
        let bound = |key: &str, max: usize| -> MiniResult<usize> {
            Ok(match opt_u64(args, key)? {
                Some(0) => return Err(MiniError::invalid(format!("`{key}` must be at least 1"))),
                Some(n) => usize::try_from(n).unwrap_or(max).min(max),
                None => max,
            })
        };
        let mut ignore: Vec<String> = DEFAULT_IGNORE.iter().map(|s| s.to_string()).collect();
        match args.get("ignore") {
            None | Some(Value::Null) => {}
            Some(Value::Array(names)) if names.len() <= MAX_IGNORE => {
                for n in names {
                    let ok = n.as_str().filter(|n| {
                        !n.is_empty() && n.len() <= 255 && *n != "." && *n != ".." && !n.contains(['/', '\\', '\0'])
                    });
                    let Some(n) = ok else {
                        return Err(MiniError::invalid(
                            "`ignore` takes plain file or folder names, like \"dist\" (no slashes)",
                        ));
                    };
                    if !ignore.iter().any(|i| i.eq_ignore_ascii_case(n)) {
                        ignore.push(n.to_string());
                    }
                }
            }
            Some(_) => {
                return Err(MiniError::invalid(format!("`ignore` must be a list of at most {MAX_IGNORE} names")));
            }
        }
        Ok(Tree {
            max_entries: bound("maxEntries", MAX_TREE_ENTRIES)?,
            max_depth: bound("maxDepth", MAX_TREE_DEPTH)?,
            ignore,
        })
    }

    fn ignores(&self, name: &str) -> bool {
        self.ignore.iter().any(|i| i.eq_ignore_ascii_case(name))
    }
}

/// How a tree snapshot was cut short. `Entries` and `Folders` outrank `Depth`: past either cap the snapshot is an
/// arbitrary part of the tree and cannot be compared entry by entry.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Overflow {
    None,
    Depth,
    Entries,
    /// The app's, or everyone's, allowance of followed folders ran out ([`MAX_TREE_FOLDERS_PER_APP`], [`MAX_TREE_FOLDERS`]).
    Folders,
}

impl Overflow {
    fn reason(self) -> Option<&'static str> {
        match self {
            Overflow::None => None,
            Overflow::Depth => Some("depth"),
            Overflow::Entries => Some("entries"),
            Overflow::Folders => Some("folders"),
        }
    }

    /// Only part of the tree is in the snapshot.
    fn cut(self) -> bool {
        matches!(self, Overflow::Entries | Overflow::Folders)
    }
}

/// How long a polled path with this many entries, whose last rescan took `cost`, waits before the next one.
pub(super) fn poll_interval(entries: usize, cost: Duration) -> Duration {
    let steps = entries.div_ceil(POLL_ENTRIES_PER_STEP).max(1) as u64;
    let by_size = Duration::from_millis(POLL_MS.saturating_mul(steps));
    by_size.max(cost.saturating_mul(POLL_COST_FACTOR)).min(Duration::from_millis(POLL_MAX_MS))
}

/// The folders a tree may follow when its app's other trees follow `owner_others` and every other tree `all_others`.
/// Never less than one: the watched folder itself.
fn folder_budget(owner_others: usize, all_others: usize) -> usize {
    MAX_TREE_FOLDERS_PER_APP.saturating_sub(owner_others).min(MAX_TREE_FOLDERS.saturating_sub(all_others)).max(1)
}

/// The folders a tree snapshot follows: the watched folder and every folder entry in it.
fn folders_in(snap: &Snap) -> usize {
    1 + snap.values().filter(|e| e.2).count()
}

struct Scan {
    snap: Snap,
    overflow: Overflow,
    /// A tree's folder is not there (or is no longer a folder).
    gone: bool,
}

struct Watch {
    owner: String,
    path: PathBuf,
    shown: String,
    env: Arc<dyn HostEnv>,
    last: Snap,
    /// `Some` for a recursive watch.
    tree: Option<Arc<Tree>>,
    /// How `last` was cut short (always `None` for a plain watch).
    over: Overflow,
    /// A tree's per-folder OS subscriptions, by path below the watched folder (only where the OS needs one per
    /// folder). Dropped outside the hub lock, like `sub`.
    subs: HashMap<String, native::Sub>,
    /// `start` has finished subscribing; until then the hub leaves `subs` alone.
    ready: bool,
    /// The OS reported a change since the last rescan (a poll tick or a catch-up rescan leaves this unset).
    nudged: bool,
    /// A tree: how many folders `last` follows (counted against the per-app and global allowance).
    folders: usize,
    /// How long the last rescan took (sets the pace of polling).
    cost: Duration,
    /// A polled watch: when it is rescanned next.
    poll_at: Option<Instant>,
    /// Rescan at this time (set by a notification or the poll timer, cleared when the rescan starts).
    due: Option<Instant>,
    /// No OS notification for this watch: the hub rescans it on a timer ([`poll_interval`]).
    polled: bool,
    /// The OS subscription; dropping it unsubscribes. Always dropped outside the hub lock.
    sub: Option<native::Sub>,
}

#[derive(Default)]
struct State {
    watches: HashMap<u64, Watch>,
    worker: bool,
}

impl State {
    /// The folder allowance of tree `id` of `owner`: what the other trees leave of the per-app and global caps.
    fn folder_budget(&self, id: u64, owner: &str) -> usize {
        let others = self.watches.iter().filter(|(k, w)| **k != id && w.tree.is_some());
        let (mut mine, mut all) = (0usize, 0usize);
        for (_, w) in others {
            all += w.folders;
            if w.owner == owner {
                mine += w.folders;
            }
        }
        folder_budget(mine, all)
    }
}

struct Hub {
    state: Mutex<State>,
    wake: Condvar,
}

fn hub() -> &'static Hub {
    static H: OnceLock<Hub> = OnceLock::new();
    H.get_or_init(|| Hub { state: Mutex::default(), wake: Condvar::new() })
}

fn watch_id(n: u64) -> String {
    format!("fsw_{n}")
}

/// Called by the OS backends: something under watch `id` changed. Rescans once the debounce window closes.
fn mark_dirty(id: u64) {
    let h = hub();
    let mut st = lock(&h.state);
    if let Some(w) = st.watches.get_mut(&id) {
        w.nudged = true;
        if w.due.is_none() {
            w.due = Some(Instant::now() + Duration::from_millis(DEBOUNCE_MS));
            h.wake.notify_one();
        }
    }
}

/// The backend lost the subscription `key` of watch `id` (its folder was deleted or moved away). For the watched
/// path itself: rescan now and poll it from here on, so a folder created again at the same path is still seen. For a
/// folder inside a tree: forget that subscription and rescan now; `follow` subscribes again if the folder is there.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn fall_back(id: u64, key: i32) {
    let h = hub();
    let mut st = lock(&h.state);
    let mut dropped = Vec::new();
    if let Some(w) = st.watches.get_mut(&id) {
        w.due = Some(Instant::now());
        w.nudged = true;
        if w.tree.is_some() && !w.sub.as_ref().is_some_and(|s| s.is(key)) {
            let lost: Vec<String> = w.subs.iter().filter(|(_, s)| s.is(key)).map(|(k, _)| k.clone()).collect();
            dropped.extend(lost.iter().filter_map(|k| w.subs.remove(k)));
        } else {
            dropped = poll_from_now(w);
        }
    }
    h.wake.notify_one();
    drop(st);
    drop(dropped);
}

/// Give up OS notifications for `w`. Returns its subscriptions, to drop outside the hub lock.
fn poll_from_now(w: &mut Watch) -> Vec<native::Sub> {
    w.polled = true;
    w.poll_at = None;
    w.sub.take().into_iter().chain(w.subs.drain().map(|(_, s)| s)).collect()
}

/// The folders of a tree that still need a subscription (by path below the watched folder), and the subscriptions of
/// folders that are gone.
fn follow(w: &mut Watch) -> (Vec<String>, Vec<native::Sub>) {
    if w.tree.is_none() || w.polled || !w.ready || native::TREE {
        return (Vec::new(), Vec::new());
    }
    let last = &w.last;
    let gone: Vec<String> = w.subs.keys().filter(|k| !last.get(*k).is_some_and(|e| e.2)).cloned().collect();
    let stale = gone.iter().filter_map(|k| w.subs.remove(k)).collect();
    let add = last
        .iter()
        .filter(|(k, e)| e.2 && !w.subs.contains_key(*k))
        .map(|(k, _)| k.clone())
        .collect();
    (add, stale)
}

/// Subscribe to the folders `dirs` (paths below `root`) of tree watch `id` (outside the hub lock: a backend callback
/// takes it) and keep the result. Each folder is reached from `root` one name at a time without following a link
/// (`native::subscribe_below`), so a folder on the way that was swapped for a link since the scan is refused, not
/// followed out of the tree. One refusal (the kernel's watch limit, a folder that just went away or became a link)
/// turns the whole tree to polling, so nothing is half followed. New subscriptions are followed by one rescan, for
/// whatever changed before they were live.
fn subscribe_dirs(id: u64, root: &Path, dirs: Vec<String>) {
    if dirs.is_empty() {
        return;
    }
    let mut failed = false;
    let mut subs: Vec<(String, native::Sub)> = Vec::with_capacity(dirs.len());
    let base = native::Base::open(root);
    for rel in dirs {
        match base.as_ref().and_then(|b| native::subscribe_below(id, b, &rel)) {
            Some(s) => subs.push((rel, s)),
            None => {
                failed = true;
                break;
            }
        }
    }
    let h = hub();
    let mut st = lock(&h.state);
    let mut dropped: Vec<native::Sub> = Vec::new();
    match st.watches.get_mut(&id) {
        Some(w) if !w.polled => {
            if failed {
                dropped = poll_from_now(w);
                dropped.extend(subs.into_iter().map(|(_, s)| s));
            } else {
                dropped.extend(subs.into_iter().filter_map(|(rel, s)| w.subs.insert(rel, s)));
            }
            w.due = Some(Instant::now());
            h.wake.notify_one();
        }
        // Unwatched, or turned to polling, while subscribing.
        _ => dropped.extend(subs.into_iter().map(|(_, s)| s)),
    }
    drop(st);
    drop(dropped);
}

/// A watch to rescan: its id, path, tree, the folders it may follow, and whether the OS reported a change.
type Due = (u64, PathBuf, Option<Arc<Tree>>, usize, bool);

/// The hub thread: wait for the earliest due watch (or poll tick), rescan due watches outside the lock, emit.
fn worker() {
    let h = hub();
    let mut st = lock(&h.state);
    loop {
        let now = Instant::now();
        // Each polled watch keeps its own pace, set by its size and by what its last rescan cost.
        for w in st.watches.values_mut().filter(|w| w.polled) {
            let every = poll_interval(w.last.len(), w.cost);
            match w.poll_at {
                Some(t) if now >= t => {
                    w.due.get_or_insert(now);
                    w.poll_at = Some(now + every);
                }
                Some(_) => {}
                None => w.poll_at = Some(now + every),
            }
        }
        let due_ids: Vec<u64> = st.watches.iter().filter(|(_, w)| w.due.is_some_and(|t| t <= now)).map(|(id, _)| *id).collect();
        if due_ids.is_empty() {
            let next = st.watches.values().flat_map(|w| [w.due, w.poll_at.filter(|_| w.polled)]).flatten().min();
            st = match next {
                Some(t) => {
                    h.wake
                        .wait_timeout(st, t.saturating_duration_since(now))
                        .unwrap_or_else(|e| e.into_inner())
                        .0
                }
                None => h.wake.wait(st).unwrap_or_else(|e| e.into_inner()),
            };
            continue;
        }
        let mut due: Vec<Due> = Vec::with_capacity(due_ids.len());
        for id in due_ids {
            let budget = match st.watches.get(&id) {
                Some(w) if w.tree.is_some() => st.folder_budget(id, &w.owner),
                _ => 0,
            };
            if let Some(w) = st.watches.get_mut(&id) {
                w.due = None;
                due.push((id, w.path.clone(), w.tree.clone(), budget, std::mem::take(&mut w.nudged)));
            }
        }
        drop(st);
        // Reading up to MAX_ENTRIES entries (MAX_TREE_ENTRIES for a tree) is slow next to a notification, so it
        // happens without the lock.
        let scans: Vec<(u64, Scan, bool, Duration)> = due
            .into_iter()
            .map(|(id, p, tree, budget, nudged)| {
                let began = Instant::now();
                let scan = match tree {
                    Some(t) => tree_scan(&p, &t, budget),
                    None => Scan { snap: snapshot(&p), overflow: Overflow::None, gone: false },
                };
                (id, scan, nudged, began.elapsed())
            })
            .collect();
        let mut out = Vec::new();
        let mut stale: Vec<native::Sub> = Vec::new();
        let mut wanted: Vec<(u64, PathBuf, Vec<String>)> = Vec::new();
        st = lock(&h.state);
        for (id, scan, nudged, cost) in scans {
            let Some(w) = st.watches.get_mut(&id) else { continue };
            w.cost = cost;
            let changes = if w.tree.is_some() {
                let changes = report(&w.last, w.over, &scan, nudged);
                w.folders = folders_in(&scan.snap);
                w.last = scan.snap;
                w.over = scan.overflow;
                if scan.gone && !w.polled {
                    // The watched folder itself went away: poll, so one made again at the same path is seen.
                    stale.extend(poll_from_now(w));
                }
                let (add, old) = follow(w);
                stale.extend(old);
                if !add.is_empty() {
                    wanted.push((id, w.path.clone(), add));
                }
                changes
            } else {
                let changes = diff(&w.last, &scan.snap, false);
                if !changes.is_empty() {
                    w.last = scan.snap;
                }
                changes
            };
            if !changes.is_empty() {
                let ev = Event::new(
                    "fs.changed",
                    json!({ "watchId": watch_id(id), "path": w.shown, "changes": changes }),
                )
                .for_app(&w.owner);
                out.push((w.env.clone(), ev));
            }
        }
        if !out.is_empty() || !stale.is_empty() || !wanted.is_empty() {
            drop(st);
            for (env, ev) in out {
                env.emit(ev);
            }
            // Old subscriptions go before new ones are made: a renamed folder keeps its kernel watch.
            drop(stale);
            for (id, root, dirs) in wanted {
                subscribe_dirs(id, &root, dirs);
            }
            st = lock(&h.state);
        }
    }
}

fn snapshot(path: &Path) -> Snap {
    let mut out = Snap::new();
    let Ok(md) = std::fs::symlink_metadata(path) else {
        return out;
    };
    if md.is_dir() {
        if let Ok(rd) = std::fs::read_dir(path) {
            for ent in rd.flatten().take(MAX_ENTRIES) {
                if let Ok(m) = ent.metadata() {
                    out.insert(
                        ent.file_name().to_string_lossy().into_owned(),
                        (m.len(), ms(m.modified()), m.is_dir()),
                    );
                }
            }
        }
    } else {
        out.insert(String::new(), (md.len(), ms(md.modified()), false));
    }
    out
}

/// The whole tree below `root`, within `t`'s bounds and following at most `max_folders` folders (the watched folder
/// counts as one). Symlinks are entries and are never followed, and every folder is opened from `root` down one name
/// at a time, refusing a link at each step ([`below`]): a folder that is swapped for a link while the walk is under way,
/// at any level, is skipped, so the walk cannot leave `root` or go round a loop.
fn tree_scan(root: &Path, t: &Tree, max_folders: usize) -> Scan {
    let mut scan = Scan { snap: Snap::new(), overflow: Overflow::None, gone: false };
    let Some(base) = below::Base::open(root) else {
        scan.gone = true;
        return scan;
    };
    // (the folder's names below the root, the same as a prefix with a trailing slash, depth of its entries)
    let mut todo: Vec<(Vec<std::ffi::OsString>, String, usize)> = vec![(Vec::new(), String::new(), 1)];
    let mut folders = 1usize;
    'walk: while let Some((parts, prefix, depth)) = todo.pop() {
        #[cfg(test)]
        test_hook::before_read(&prefix);
        // Opened from the root again for every folder: whatever was swapped since it was listed, no link is crossed.
        let Some(dir) = base.open_below(&parts) else { continue };
        let mut stop = false;
        dir.each(|ent| {
            let name = ent.name.to_string_lossy().into_owned();
            if t.ignores(&name) {
                return true;
            }
            if scan.snap.len() >= t.max_entries {
                scan.overflow = Overflow::Entries;
                stop = true;
                return false;
            }
            let rel = format!("{prefix}{name}");
            if ent.is_dir {
                if depth < t.max_depth {
                    if folders >= max_folders {
                        scan.overflow = Overflow::Folders;
                        stop = true;
                        return false;
                    }
                    folders += 1;
                    let mut child = parts.clone();
                    child.push(ent.name.clone());
                    todo.push((child, format!("{rel}/"), depth + 1));
                } else if scan.overflow == Overflow::None && ent.has_entries() {
                    scan.overflow = Overflow::Depth;
                }
            }
            scan.snap.insert(rel, (ent.len, ent.modified_ms, ent.is_dir));
            true
        });
        if stop {
            break 'walk;
        }
    }
    scan
}

/// The changes to send for a tree whose last snapshot was `old` (cut short as `was`) and is now `scan`.
///
/// * Past the entry cap or the folder allowance, before or now, entries cannot be compared: any difference, and any
///   change the OS reported (`nudged`) in the part of the tree that is followed, is the one change
///   `{kind: "overflow", reason: "entries"}` (`reason: "folders"` for the folder allowance), or `reason: "recovered"`
///   once the tree fits again. A change in the part that did not fit may go unseen: the
///   app was told the tree is cut (in the answer to `watch`, or by the event that started the overflow).
/// * A tree that newly reaches below the depth cap adds `{kind: "overflow", reason: "depth"}` to its changes.
/// * A list too long for one event becomes `{kind: "overflow", reason: "changes"}`.
fn report(old: &Snap, was: Overflow, scan: &Scan, nudged: bool) -> Vec<Value> {
    let overflow = |reason: &str| vec![json!({ "kind": "overflow", "reason": reason })];
    let mut changes = diff(old, &scan.snap, true);
    if was.cut() || scan.overflow.cut() {
        if changes.is_empty() && was == scan.overflow && !nudged {
            return changes;
        }
        return overflow(scan.overflow.reason().filter(|_| scan.overflow.cut()).unwrap_or("recovered"));
    }
    if scan.overflow == Overflow::Depth && was == Overflow::None {
        changes.extend(overflow("depth"));
    }
    let mut bytes = 2;
    for c in &changes {
        bytes += c.to_string().len() + 1;
        if bytes > MAX_CHANGE_BYTES {
            return overflow("changes");
        }
    }
    changes
}

/// `tree`: names are paths below the watched folder, and a removed folder is one change (its entries are left out).
fn diff(old: &Snap, new: &Snap, tree: bool) -> Vec<Value> {
    let mut ch = Vec::new();
    let mut push = |n: &str, kind: &str| {
        ch.push(if n.is_empty() { json!({ "kind": kind }) } else { json!({ "name": n, "kind": kind }) });
    };
    for (n, v) in new {
        match old.get(n) {
            None => push(n, "created"),
            // A folder's own mtime changes whenever its children do; its children are not watched.
            Some(o) if o != v && !(v.2 && o.2) => push(n, "modified"),
            _ => {}
        }
    }
    for n in old.keys() {
        if !new.contains_key(n) {
            if tree && n.rsplit_once('/').is_some_and(|(parent, _)| !new.contains_key(parent)) {
                continue;
            }
            push(n, "removed");
        }
    }
    ch
}

pub(super) fn start(
    env: Arc<dyn HostEnv>,
    owner: &str,
    path: PathBuf,
    shown: &str,
    tree: Option<Tree>,
) -> MiniResult<Value> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let tree = tree.map(Arc::new);
    let began = Instant::now();
    let first = match &tree {
        // What the app's other trees, and everyone's, already follow is taken off this tree's folder allowance.
        Some(t) => tree_scan(&path, t, lock(&hub().state).folder_budget(id, owner)),
        None => Scan { snap: snapshot(&path), overflow: Overflow::None, gone: false },
    };
    let cost = began.elapsed();
    // The pace this path is rescanned at when the OS cannot notify about it.
    let poll_ms = u64::try_from(poll_interval(first.snap.len(), cost).as_millis()).unwrap_or(POLL_MAX_MS);
    let mut answer = json!({ "watchId": watch_id(id), "pollMs": poll_ms });
    if let Some(t) = &tree {
        answer["recursive"] = json!(true);
        answer["maxEntries"] = json!(t.max_entries);
        answer["maxDepth"] = json!(t.max_depth);
        answer["ignore"] = json!(t.ignore);
        if let Some(reason) = first.overflow.reason() {
            answer["overflow"] = json!(reason);
        }
    }
    let folders = if tree.is_some() { folders_in(&first.snap) } else { 0 };
    let h = hub();
    {
        let mut st = lock(&h.state);
        if st.watches.values().filter(|w| w.owner == owner).count() >= MAX_WATCHES {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                format!("this app already watches {MAX_WATCHES} paths; unwatch one first"),
            )
            .with_detail(json!({ "reason": "too_many_watches" })));
        }
        if !st.worker {
            std::thread::Builder::new()
                .name("fs-watch".into())
                .spawn(worker)
                .map_err(|e| MiniError::internal(format!("could not start a helper thread: {e}")))?;
            st.worker = true;
        }
        st.watches.insert(
            id,
            Watch {
                owner: owner.to_string(),
                path: path.clone(),
                shown: shown.to_string(),
                env,
                tree: tree.clone(),
                last: first.snap,
                over: first.overflow,
                subs: HashMap::new(),
                ready: false,
                nudged: false,
                folders,
                cost,
                poll_at: None,
                due: None,
                polled: false,
                sub: None,
            },
        );
    }
    // Subscribe outside the hub lock: a backend callback takes that lock.
    let sub = native::subscribe(id, &path, tree.is_some());
    let mut st = lock(&h.state);
    let mut dirs = Vec::new();
    let mut orphan = None;
    match st.watches.get_mut(&id) {
        Some(w) => {
            match sub {
                // The path was lost while subscribing (`fall_back` ran first): it stays polled.
                Some(s) if w.polled => orphan = Some(s),
                Some(s) => w.sub = Some(s),
                None => w.polled = true,
            }
            w.ready = true;
            if w.tree.is_some() {
                // Every folder of the tree is subscribed before the answer, so the watch is live when the app
                // hears of it; one rescan then covers whatever changed since the first snapshot.
                dirs = follow(w).0;
                w.due = Some(Instant::now());
            }
            h.wake.notify_one();
        }
        // Unwatched while subscribing.
        None => orphan = sub,
    }
    drop(st);
    drop(orphan);
    subscribe_dirs(id, &path, dirs);
    Ok(answer)
}

/// Stop one of `owner`'s watches. Another app's id is treated as unknown.
pub(super) fn stop(owner: &str, id: &str) -> bool {
    let Some(n) = id.strip_prefix("fsw_").and_then(|n| n.parse::<u64>().ok()) else {
        return false;
    };
    let removed = {
        let mut st = lock(&hub().state);
        match st.watches.get(&n) {
            Some(w) if w.owner == owner => st.watches.remove(&n),
            _ => None,
        }
    };
    // Unsubscribing waits for an in-flight backend callback, which takes the hub lock: drop it after releasing.
    removed.is_some()
}

// ------------------------------------------------------------------ folders below a root, never through a link

/// Reading the folders of a tree so that no symlink is ever crossed, whatever another process does to the tree
/// meanwhile. A path such as `root/a/b` is resolved by the kernel one name at a time, and only a check of the last name
/// can be made on it: if `a` is swapped for a link after `b` was listed, `root/a/b` leads wherever the link points and
/// still looks like a real folder. So nothing here is opened by path. The root is opened once, and every folder below it
/// is reached with `openat(parent, name, O_NOFOLLOW | O_DIRECTORY)` one name at a time: a link at any step is refused by
/// the kernel in the same call that opens it, so there is nothing to race. Entries are then read and looked at through
/// the open folder (`fstatat` with `AT_SYMLINK_NOFOLLOW`), never by path.
#[cfg(unix)]
mod below {
    use std::ffi::{CStr, CString, OsStr, OsString};
    use std::os::fd::{AsRawFd, FromRawFd, IntoRawFd, OwnedFd};
    use std::os::unix::ffi::{OsStrExt, OsStringExt};
    use std::path::Path;

    const OPEN: libc::c_int = libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC;

    fn open_at(parent: Option<&OwnedFd>, name: &OsStr) -> Option<OwnedFd> {
        let c = CString::new(name.as_bytes()).ok()?;
        let at = parent.map_or(libc::AT_FDCWD, |p| p.as_raw_fd());
        // SAFETY: `c` is a valid C string and `at` is an open descriptor (or AT_FDCWD); a new descriptor is returned.
        let fd = unsafe { libc::openat(at, c.as_ptr(), OPEN) };
        // SAFETY: `fd` was just opened and is owned by nothing else.
        (fd >= 0).then(|| unsafe { OwnedFd::from_raw_fd(fd) })
    }

    /// The watched folder, held open: everything below is reached from it.
    pub(super) struct Base(OwnedFd);

    impl Base {
        /// `None` when `root` is not there, is not a folder, or is itself a link.
        pub(super) fn open(root: &Path) -> Option<Base> {
            open_at(None, root.as_os_str()).map(Base)
        }

        /// The folder `parts` below the root (the root itself for no parts). `None` when any step is missing, is not
        /// a folder, or is a link.
        pub(super) fn open_below(&self, parts: &[OsString]) -> Option<Dir> {
            let mut cur: Option<OwnedFd> = None;
            for part in parts {
                let name = part.as_bytes();
                if name.is_empty() || name == b"." || name == b".." || name.contains(&b'/') {
                    return None;
                }
                cur = Some(open_at(Some(cur.as_ref().unwrap_or(&self.0)), part)?);
            }
            match cur {
                Some(fd) => Some(Dir(fd)),
                None => self.0.try_clone().ok().map(Dir),
            }
        }

        /// [`Base::open_below`] for a path below the root written with `/` between names (a snapshot key).
        #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
        pub(super) fn open_rel(&self, rel: &str) -> Option<Dir> {
            let parts: Vec<OsString> = rel.split('/').filter(|p| !p.is_empty()).map(OsString::from).collect();
            self.open_below(&parts)
        }
    }

    /// One open folder of the tree.
    pub(super) struct Dir(OwnedFd);

    /// One entry of a folder, as `lstat` sees it: a link is an entry that is not a folder.
    pub(super) struct Entry<'a> {
        pub name: OsString,
        pub len: u64,
        pub modified_ms: Option<i64>,
        pub is_dir: bool,
        parent: &'a OwnedFd,
    }

    impl Entry<'_> {
        /// A folder entry: does it hold anything? Opened through its parent, never through a link.
        pub(super) fn has_entries(&self) -> bool {
            let mut any = false;
            if let Some(fd) = open_at(Some(self.parent), &self.name) {
                Dir(fd).each(|_| {
                    any = true;
                    false
                });
            }
            any
        }
    }

    impl Dir {
        /// The open folder's descriptor (for a subscription on exactly this folder).
        #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
        pub(super) fn fd(&self) -> &OwnedFd {
            &self.0
        }

        /// Call `f` for every entry until it returns false. Entries that vanish while being read are skipped.
        pub(super) fn each(self, mut f: impl FnMut(Entry<'_>) -> bool) {
            // The stream takes over a second descriptor; `self.0` stays open for `fstatat` and `openat`.
            let Ok(dup) = self.0.try_clone() else { return };
            let raw = dup.into_raw_fd();
            // SAFETY: `raw` is an open folder descriptor that the stream now owns (closed by `closedir`).
            let stream = unsafe { libc::fdopendir(raw) };
            if stream.is_null() {
                // SAFETY: the stream did not take `raw`.
                unsafe { libc::close(raw) };
                return;
            }
            loop {
                // SAFETY: `stream` is a valid, open directory stream used only here.
                let ent = unsafe { libc::readdir(stream) };
                if ent.is_null() {
                    break;
                }
                // SAFETY: `d_name` is a NUL-terminated name inside the entry `readdir` returned.
                let name = unsafe { CStr::from_ptr((*ent).d_name.as_ptr()) };
                let bytes = name.to_bytes();
                if bytes == b"." || bytes == b".." {
                    continue;
                }
                // SAFETY: an all-zero `stat` is a valid value for the kernel to fill in.
                let mut md: libc::stat = unsafe { std::mem::zeroed() };
                // SAFETY: valid descriptor, C string and out pointer; the entry itself is looked at, never a link's target.
                if unsafe { libc::fstatat(self.0.as_raw_fd(), name.as_ptr(), &mut md, libc::AT_SYMLINK_NOFOLLOW) } != 0 {
                    continue;
                }
                #[allow(clippy::unnecessary_cast)]
                let entry = Entry {
                    name: OsString::from_vec(bytes.to_vec()),
                    len: md.st_size as u64,
                    modified_ms: Some((md.st_mtime as i64).saturating_mul(1000).saturating_add(md.st_mtime_nsec as i64 / 1_000_000)),
                    is_dir: (md.st_mode & libc::S_IFMT) == libc::S_IFDIR,
                    parent: &self.0,
                };
                if !f(entry) {
                    break;
                }
            }
            // SAFETY: `stream` came from `fdopendir` above and is closed once.
            unsafe { libc::closedir(stream) };
        }
    }
}

/// Where folders cannot be opened relative to an open folder: each folder's real path is resolved and must still be
/// inside the root's real path immediately before it is read, and entries are looked at without following links.
#[cfg(not(unix))]
mod below {
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};

    pub(super) struct Base(PathBuf);

    impl Base {
        pub(super) fn open(root: &Path) -> Option<Base> {
            let md = std::fs::symlink_metadata(root).ok()?;
            if !md.is_dir() {
                return None;
            }
            root.canonicalize().ok().map(Base)
        }

        pub(super) fn open_below(&self, parts: &[OsString]) -> Option<Dir> {
            let mut path = self.0.clone();
            for part in parts {
                let name = part.to_string_lossy();
                if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\']) {
                    return None;
                }
                path.push(part);
            }
            // The real path of the folder as it is now: a link anywhere on the way shows as a path outside the root,
            // or as one that differs from the names walked.
            let real = path.canonicalize().ok()?;
            (real == path && real.starts_with(&self.0) && std::fs::symlink_metadata(&real).is_ok_and(|m| m.is_dir())).then_some(Dir(real))
        }
    }

    pub(super) struct Dir(PathBuf);

    pub(super) struct Entry<'a> {
        pub name: OsString,
        pub len: u64,
        pub modified_ms: Option<i64>,
        pub is_dir: bool,
        parent: &'a Path,
    }

    impl Entry<'_> {
        pub(super) fn has_entries(&self) -> bool {
            let path = self.parent.join(&self.name);
            std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir()) && std::fs::read_dir(&path).is_ok_and(|mut d| d.next().is_some())
        }
    }

    impl Dir {
        pub(super) fn each(self, mut f: impl FnMut(Entry<'_>) -> bool) {
            let Ok(rd) = std::fs::read_dir(&self.0) else { return };
            for ent in rd.flatten() {
                let Ok(m) = ent.metadata() else { continue };
                let entry = Entry { name: ent.file_name(), len: m.len(), modified_ms: crate::util::ms(m.modified()), is_dir: m.is_dir(), parent: &self.0 };
                if !f(entry) {
                    break;
                }
            }
        }
    }
}

/// Tests only: a callback run right before a tree's folder is opened, named by its path below the root with a trailing
/// slash ("" for the root). It stands for another process changing the tree in the middle of a walk.
#[cfg(test)]
mod test_hook {
    use std::cell::RefCell;

    type Hook = Box<dyn FnMut(&str)>;
    thread_local! { static HOOK: RefCell<Option<Hook>> = const { RefCell::new(None) }; }

    pub(super) fn set(hook: Option<Hook>) {
        HOOK.with(|h| *h.borrow_mut() = hook);
    }

    pub(super) fn before_read(prefix: &str) {
        HOOK.with(|h| {
            if let Some(f) = h.borrow_mut().as_mut() {
                f(prefix);
            }
        });
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::rc::Rc;

    fn tree() -> Tree {
        Tree { max_entries: MAX_TREE_ENTRIES, max_depth: MAX_TREE_DEPTH, ignore: Vec::new() }
    }

    /// M3: `granted/a/b` is queued while `a` is a real folder; before `a/b` is read, `a` is swapped for a link to a folder
    /// outside the grant that also has a `b`. Checking only the last component (`b` is a real folder, out there) would
    /// read `outside/b` and report its names. The walk must never leave the granted folder.
    #[test]
    fn a_folder_swapped_for_a_link_in_the_middle_of_a_walk_is_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let (root, outside) = (dir.path().join("granted"), dir.path().join("outside"));
        std::fs::create_dir_all(root.join("a/b")).unwrap();
        std::fs::write(root.join("a/b/inside.txt"), "in").unwrap();
        std::fs::create_dir_all(outside.join("b")).unwrap();
        std::fs::write(outside.join("b/secret.txt"), "out").unwrap();
        let swapped = Rc::new(Cell::new(false));
        let (r, o, done) = (root.clone(), outside.clone(), swapped.clone());
        test_hook::set(Some(Box::new(move |prefix| {
            if prefix == "a/b/" && !done.get() {
                std::fs::rename(r.join("a"), r.join("a-was")).unwrap();
                std::os::unix::fs::symlink(&o, r.join("a")).unwrap();
                done.set(true);
            }
        })));
        let scan = tree_scan(&root, &tree(), usize::MAX);
        test_hook::set(None);
        assert!(swapped.get(), "the walk never reached a/b");
        let names: Vec<&String> = scan.snap.keys().collect();
        assert!(!names.iter().any(|n| n.contains("secret")), "the walk left the granted folder: {names:?}");
        // The next walk sees the link as an entry and still reads nothing through it.
        let again = tree_scan(&root, &tree(), usize::MAX);
        assert_eq!(again.snap.get("a").map(|e| e.2), Some(false), "a link is an entry, not a folder");
        assert!(!again.snap.keys().any(|n| n.starts_with("a/")), "{:?}", again.snap.keys().collect::<Vec<_>>());
    }

    /// The same swap, for the Linux subscription: a folder of the tree is subscribed by walking to it from the root
    /// without crossing a link, so `a/b` behind a swapped `a` is refused (and the tree is then polled, inside its root).
    #[cfg(target_os = "linux")]
    #[test]
    fn a_folder_behind_a_swapped_link_is_never_subscribed() {
        let dir = tempfile::tempdir().unwrap();
        let (root, outside) = (dir.path().join("granted"), dir.path().join("outside"));
        std::fs::create_dir_all(root.join("a/b")).unwrap();
        std::fs::create_dir_all(root.join("real/b")).unwrap();
        std::fs::create_dir_all(outside.join("b")).unwrap();
        let base = native::Base::open(&root).unwrap();
        assert!(native::subscribe_below(u64::MAX, &base, "real/b").is_some(), "a real folder of the tree is subscribed");
        std::fs::rename(root.join("a"), root.join("a-was")).unwrap();
        std::os::unix::fs::symlink(&outside, root.join("a")).unwrap();
        assert!(root.join("a/b").is_dir(), "by path, a/b now looks like a folder (outside the tree)");
        assert!(native::subscribe_below(u64::MAX, &base, "a/b").is_none(), "subscribed a folder outside the tree");
        assert!(native::subscribe_below(u64::MAX, &base, "a").is_none(), "subscribed through a link");
        assert!(native::subscribe_below(u64::MAX, &base, "../outside").is_none());
        // A root that is itself a link is not opened at all.
        std::os::unix::fs::symlink(&outside, dir.path().join("root-link")).unwrap();
        assert!(native::Base::open(&dir.path().join("root-link")).is_none());
    }

    /// L3: a tree follows no more folders than it is given; what is cut is said as an overflow, never dropped quietly.
    #[test]
    fn a_tree_follows_no_more_folders_than_its_allowance_and_says_so() {
        let dir = tempfile::tempdir().unwrap();
        for n in 0..10 {
            std::fs::create_dir_all(dir.path().join(format!("d{n}/inner"))).unwrap();
        }
        let whole = tree_scan(dir.path(), &tree(), usize::MAX);
        assert_eq!((whole.overflow, folders_in(&whole.snap)), (Overflow::None, 21));
        let cut = tree_scan(dir.path(), &tree(), 5);
        assert_eq!(cut.overflow, Overflow::Folders);
        assert!(folders_in(&cut.snap) <= 5, "{}", folders_in(&cut.snap));
        assert_eq!(cut.overflow.reason(), Some("folders"));
        // Reported like a tree past its entry cap: one overflow change, then `recovered` once it fits again.
        let was = Scan { snap: Snap::new(), overflow: Overflow::None, gone: false };
        assert_eq!(report(&was.snap, Overflow::None, &cut, false), vec![json!({ "kind": "overflow", "reason": "folders" })]);
        assert!(report(&cut.snap, Overflow::Folders, &cut, false).is_empty(), "nothing changed, nothing said");
        assert_eq!(report(&cut.snap, Overflow::Folders, &cut, true), vec![json!({ "kind": "overflow", "reason": "folders" })]);
        assert_eq!(report(&cut.snap, Overflow::Folders, &whole, false), vec![json!({ "kind": "overflow", "reason": "recovered" })]);
    }

    #[test]
    fn the_folder_allowance_is_per_app_and_for_everyone_together() {
        assert_eq!(folder_budget(0, 0), MAX_TREE_FOLDERS_PER_APP);
        assert_eq!(folder_budget(1000, 1000), MAX_TREE_FOLDERS_PER_APP - 1000);
        // Other apps' trees take from the global allowance only.
        assert_eq!(folder_budget(0, MAX_TREE_FOLDERS - 100), 100);
        assert_eq!(folder_budget(0, MAX_TREE_FOLDERS_PER_APP), MAX_TREE_FOLDERS_PER_APP.min(MAX_TREE_FOLDERS - MAX_TREE_FOLDERS_PER_APP));
        // Used up: the watched folder itself is still read, and the rest is an overflow.
        assert_eq!(folder_budget(MAX_TREE_FOLDERS_PER_APP, MAX_TREE_FOLDERS_PER_APP), 1);
        assert_eq!(folder_budget(0, MAX_TREE_FOLDERS + 5), 1);
    }

    /// L3: a polled path is rescanned less often the larger it is and the longer a rescan takes, so one big tree
    /// cannot keep the shared thread busy.
    #[test]
    fn a_polled_path_is_rescanned_less_often_the_larger_and_slower_it_is() {
        let ms = |entries, cost| poll_interval(entries, Duration::from_millis(cost)).as_millis() as u64;
        assert_eq!(ms(0, 0), POLL_MS);
        assert_eq!(ms(1, 0), POLL_MS);
        assert_eq!(ms(POLL_ENTRIES_PER_STEP, 0), POLL_MS);
        assert_eq!(ms(POLL_ENTRIES_PER_STEP + 1, 0), 2 * POLL_MS);
        assert_eq!(ms(MAX_TREE_ENTRIES, 0), 10 * POLL_MS);
        // A rescan that took 400 ms is not started again for 4 s, whatever the size.
        assert_eq!(ms(10, 400), 4000);
        assert_eq!(ms(MAX_TREE_ENTRIES, 100), 10 * POLL_MS, "the larger of the two");
        assert_eq!(ms(usize::MAX, 0), POLL_MAX_MS);
        assert_eq!(ms(1, 3_600_000), POLL_MAX_MS);
    }
}

// ------------------------------------------------------------------ macOS: FSEvents

#[cfg(target_os = "macos")]
mod native {
    //! One FSEvents stream per watch, all delivered on one shared serial dispatch queue. A stream reports paths;
    //! the callback keeps only those that touch the watched file or the watched folder's direct entries (any entry
    //! below it for a recursive watch).
    use std::ffi::{c_char, c_void, CStr};
    use std::os::unix::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::ptr::{addr_of, null};
    use std::sync::{Arc, OnceLock};

    type Ref = *const c_void;
    type Callback = extern "C" fn(Ref, *mut c_void, usize, *mut c_void, *const u32, *const u64);

    #[repr(C)]
    struct StreamContext {
        version: isize,
        info: *mut c_void,
        retain: Option<extern "C" fn(*const c_void) -> *const c_void>,
        release: Option<extern "C" fn(*const c_void)>,
        copy_description: Option<extern "C" fn(*const c_void) -> Ref>,
    }

    #[repr(C)]
    struct ArrayCallBacks {
        version: isize,
        retain: Ref,
        release: Ref,
        copy_description: Ref,
        equal: Ref,
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFTypeArrayCallBacks: ArrayCallBacks;
        fn CFStringCreateWithBytes(alloc: Ref, bytes: *const u8, len: isize, encoding: u32, external: u8) -> Ref;
        fn CFArrayCreate(alloc: Ref, values: *const Ref, n: isize, callbacks: *const ArrayCallBacks) -> Ref;
        fn CFRelease(cf: Ref);
    }

    #[link(name = "CoreServices", kind = "framework")]
    unsafe extern "C" {
        fn FSEventStreamCreate(
            alloc: Ref,
            callback: Callback,
            context: *const StreamContext,
            paths: Ref,
            since: u64,
            latency: f64,
            flags: u32,
        ) -> *mut c_void;
        fn FSEventStreamSetDispatchQueue(stream: *mut c_void, queue: *mut c_void);
        fn FSEventStreamStart(stream: *mut c_void) -> u8;
        fn FSEventStreamStop(stream: *mut c_void);
        fn FSEventStreamInvalidate(stream: *mut c_void);
        fn FSEventStreamRelease(stream: *mut c_void);
    }

    unsafe extern "C" {
        fn dispatch_queue_create(label: *const c_char, attr: *const c_void) -> *mut c_void;
    }

    const UTF8: u32 = 0x0800_0100;
    const SINCE_NOW: u64 = u64::MAX;
    const LATENCY: f64 = 0.03;
    /// NoDefer (first change of a quiet period at once) | WatchRoot (the path itself moved) | FileEvents.
    const FLAGS: u32 = 0x02 | 0x04 | 0x10;
    /// MustScanSubDirs | UserDropped | KernelDropped | RootChanged | Unmount: events were lost or the root moved.
    const RESCAN: u32 = 0x01 | 0x02 | 0x04 | 0x20 | 0x80;

    /// One stream covers a whole tree: a recursive watch needs no subscription per folder.
    pub(super) const TREE: bool = true;

    struct Target {
        id: u64,
        path: PathBuf,
        dir: bool,
        recursive: bool,
    }

    impl Target {
        fn relevant(&self, p: &[u8]) -> bool {
            let p = p.strip_suffix(b"/").unwrap_or(p);
            let t = self.path.as_os_str().as_bytes();
            // APFS and HFS+ are usually case-insensitive; a spurious match only costs one rescan.
            if p.eq_ignore_ascii_case(t) {
                return true;
            }
            self.dir
                && p.len() > t.len() + 1
                && p[..t.len()].eq_ignore_ascii_case(t)
                && p[t.len()] == b'/'
                && (self.recursive || !p[t.len() + 1..].contains(&b'/'))
        }
    }

    extern "C" fn retain(info: *const c_void) -> *const c_void {
        // SAFETY: `info` came from `Arc::into_raw` in `subscribe` and the stream holds a reference while it uses it.
        unsafe { Arc::increment_strong_count(info.cast::<Target>()) };
        info
    }

    extern "C" fn release(info: *const c_void) {
        // SAFETY: balances a `retain` above.
        unsafe { Arc::decrement_strong_count(info.cast::<Target>()) };
    }

    extern "C" fn on_events(_s: Ref, info: *mut c_void, n: usize, paths: *mut c_void, flags: *const u32, _ids: *const u64) {
        // SAFETY: the stream retains `info` (an `Arc<Target>`) for as long as it can call back; without
        // kFSEventStreamCreateFlagUseCFTypes `paths` is an array of `n` C strings and `flags` has `n` entries.
        let t = unsafe { &*info.cast::<Target>() };
        let paths = paths.cast::<*const c_char>();
        for i in 0..n {
            let (path, flag) = unsafe { (CStr::from_ptr(*paths.add(i)), *flags.add(i)) };
            if flag & RESCAN != 0 || t.relevant(path.to_bytes()) {
                super::mark_dirty(t.id);
                return;
            }
        }
    }

    fn queue() -> *mut c_void {
        static Q: OnceLock<usize> = OnceLock::new();
        // SAFETY: a NULL attribute makes a serial queue; it lives for the whole process.
        *Q.get_or_init(|| unsafe { dispatch_queue_create(c"mini.fs-watch".as_ptr(), null()) } as usize) as *mut c_void
    }

    /// A running stream; dropping it stops and releases it.
    pub(super) struct Sub(*mut c_void);

    // SAFETY: an FSEventStreamRef scheduled on a dispatch queue may be stopped and released from any thread.
    unsafe impl Send for Sub {}

    impl Sub {
        /// Streams are never reported lost one by one.
        pub(super) fn is(&self, _key: i32) -> bool {
            false
        }
    }

    impl Drop for Sub {
        fn drop(&mut self) {
            // SAFETY: `self.0` is a started stream owned by this handle; Invalidate waits out a running callback.
            unsafe {
                FSEventStreamStop(self.0);
                FSEventStreamInvalidate(self.0);
                FSEventStreamRelease(self.0);
            }
        }
    }

    /// One stream covers a tree, so no folder below the root is ever subscribed by itself.
    pub(super) struct Base;

    impl Base {
        pub(super) fn open(_root: &Path) -> Option<Base> {
            None
        }
    }

    pub(super) fn subscribe_below(_id: u64, _base: &Base, _rel: &str) -> Option<Sub> {
        None
    }

    pub(super) fn subscribe(id: u64, target: &Path, recursive: bool) -> Option<Sub> {
        let dir = target.is_dir();
        let root = if dir { target } else { target.parent()? };
        let bytes = root.as_os_str().as_bytes();
        let queue = queue();
        if queue.is_null() {
            return None;
        }
        let info = Arc::into_raw(Arc::new(Target { id, path: target.to_path_buf(), dir, recursive }));
        // SAFETY: plain CoreFoundation / FSEvents calls; every object created here is released on every path, and
        // the stream keeps its own reference to `info` through the context's retain/release callbacks.
        unsafe {
            let stream = 'create: {
                let s = CFStringCreateWithBytes(null(), bytes.as_ptr(), bytes.len() as isize, UTF8, 0);
                if s.is_null() {
                    break 'create None;
                }
                let arr = CFArrayCreate(null(), &s, 1, addr_of!(kCFTypeArrayCallBacks));
                CFRelease(s);
                if arr.is_null() {
                    break 'create None;
                }
                let ctx = StreamContext {
                    version: 0,
                    info: info.cast_mut().cast(),
                    retain: Some(retain),
                    release: Some(release),
                    copy_description: None,
                };
                let stream = FSEventStreamCreate(null(), on_events, &ctx, arr, SINCE_NOW, LATENCY, FLAGS);
                CFRelease(arr);
                (!stream.is_null()).then_some(stream)
            };
            drop(Arc::from_raw(info));
            let stream = stream?;
            FSEventStreamSetDispatchQueue(stream, queue);
            if FSEventStreamStart(stream) == 0 {
                FSEventStreamInvalidate(stream);
                FSEventStreamRelease(stream);
                return None;
            }
            Some(Sub(stream))
        }
    }
}

// ------------------------------------------------------------------ Linux: inotify

#[cfg(target_os = "linux")]
mod native {
    //! One inotify descriptor for every watch, read by one thread. A folder is watched directly; a file through its
    //! folder (so an editor's write-to-temp-and-rename is still seen), keeping only events that name it. inotify does
    //! not reach into subfolders, so a recursive watch subscribes each folder of its tree (all under its one id).
    use crate::util::lock;
    use std::collections::HashMap;
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Mutex, OnceLock};

    const MASK: u32 = libc::IN_CREATE
        | libc::IN_DELETE
        | libc::IN_MODIFY
        | libc::IN_ATTRIB
        | libc::IN_CLOSE_WRITE
        | libc::IN_MOVED_FROM
        | libc::IN_MOVED_TO
        | libc::IN_DELETE_SELF
        | libc::IN_MOVE_SELF;

    /// A recursive watch needs one subscription per folder.
    pub(super) const TREE: bool = false;

    struct Target {
        id: u64,
        /// Which [`Sub`] this entry belongs to (one watch may subscribe the same folder twice for a moment).
        token: u64,
        /// For a file watch: the file's name inside the watched folder.
        name: Option<Vec<u8>>,
    }

    struct Inotify {
        fd: libc::c_int,
        by_wd: Mutex<HashMap<libc::c_int, Vec<Target>>>,
    }

    fn inotify() -> Option<&'static Inotify> {
        static I: OnceLock<Option<Inotify>> = OnceLock::new();
        I.get_or_init(|| {
            // SAFETY: plain syscall.
            let fd = unsafe { libc::inotify_init1(libc::IN_CLOEXEC) };
            if fd < 0 {
                return None;
            }
            let spawned = std::thread::Builder::new().name("fs-watch-inotify".into()).spawn(move || read_loop(fd));
            if spawned.is_err() {
                // SAFETY: `fd` is ours and unused.
                unsafe { libc::close(fd) };
                return None;
            }
            Some(Inotify { fd, by_wd: Mutex::default() })
        })
        .as_ref()
    }

    fn read_loop(fd: libc::c_int) {
        let hdr = std::mem::size_of::<libc::inotify_event>();
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            // SAFETY: `buf` is valid for `buf.len()` bytes.
            let n = unsafe { libc::read(fd, buf.as_mut_ptr().cast(), buf.len()) };
            if n <= 0 {
                if n < 0 && std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                    continue;
                }
                return;
            }
            let n = n as usize;
            let Some(ino) = inotify() else { return };
            let (mut dirty, mut lost) = (Vec::new(), Vec::new());
            {
                let mut by_wd = lock(&ino.by_wd);
                let mut off = 0;
                while off + hdr <= n {
                    // SAFETY: the kernel wrote a whole `inotify_event` header at `off`; it may be unaligned in `buf`.
                    let ev: libc::inotify_event = unsafe { std::ptr::read_unaligned(buf.as_ptr().add(off).cast()) };
                    let start = off + hdr;
                    let end = (start + ev.len as usize).min(n);
                    off = start + ev.len as usize;
                    let raw = &buf[start..end];
                    let name = &raw[..raw.iter().position(|&b| b == 0).unwrap_or(raw.len())];
                    if ev.mask & libc::IN_Q_OVERFLOW != 0 {
                        dirty.extend(by_wd.values().flatten().map(|t| t.id));
                        continue;
                    }
                    if ev.mask & (libc::IN_IGNORED | libc::IN_DELETE_SELF | libc::IN_MOVE_SELF) != 0 {
                        if let Some(ts) = by_wd.remove(&ev.wd) {
                            lost.extend(ts.iter().map(|t| (t.id, ev.wd)));
                            // SAFETY: plain syscall on our descriptor (harmless if the kernel already dropped `wd`).
                            unsafe { libc::inotify_rm_watch(fd, ev.wd) };
                        }
                        continue;
                    }
                    if let Some(ts) = by_wd.get(&ev.wd) {
                        dirty.extend(ts.iter().filter(|t| t.name.as_deref().is_none_or(|f| f == name)).map(|t| t.id));
                    }
                }
            }
            // The hub lock is taken (and subscriptions dropped) only after releasing the table lock.
            for (id, wd) in lost {
                super::fall_back(id, wd);
            }
            for id in dirty {
                super::mark_dirty(id);
            }
        }
    }

    pub(super) struct Sub {
        wd: libc::c_int,
        token: u64,
    }

    impl Sub {
        /// Whether this is the subscription the reader reported lost as `wd`.
        pub(super) fn is(&self, wd: i32) -> bool {
            self.wd == wd
        }
    }

    impl Drop for Sub {
        fn drop(&mut self) {
            let Some(ino) = inotify() else { return };
            let mut by_wd = lock(&ino.by_wd);
            if let Some(ts) = by_wd.get_mut(&self.wd) {
                ts.retain(|t| t.token != self.token);
                if ts.is_empty() {
                    by_wd.remove(&self.wd);
                    // SAFETY: plain syscall on our descriptor.
                    unsafe { libc::inotify_rm_watch(ino.fd, self.wd) };
                }
            }
        }
    }

    static NEXT: AtomicU64 = AtomicU64::new(1);

    /// Add `c` to the one inotify descriptor for watch `id`. `flags` say how the path may be resolved.
    fn add(id: u64, c: &CString, flags: u32, name: Option<Vec<u8>>) -> Option<Sub> {
        let ino = inotify()?;
        // Held across add_watch so the reader never sees the descriptor before the table knows it.
        let mut by_wd = lock(&ino.by_wd);
        // SAFETY: `c` is a valid C string; the same folder added twice returns the same descriptor and mask.
        let wd = unsafe { libc::inotify_add_watch(ino.fd, c.as_ptr(), MASK | libc::IN_ONLYDIR | flags) };
        if wd < 0 {
            return None;
        }
        let token = NEXT.fetch_add(1, Ordering::Relaxed);
        by_wd.entry(wd).or_default().push(Target { id, token, name });
        Some(Sub { wd, token })
    }

    /// The watched path itself: a folder directly, a file through its folder.
    pub(super) fn subscribe(id: u64, target: &Path, _recursive: bool) -> Option<Sub> {
        let (dir, name) = if target.is_dir() {
            (target, None)
        } else {
            (target.parent()?, Some(target.file_name()?.as_bytes().to_vec()))
        };
        let c = CString::new(dir.as_os_str().as_bytes()).ok()?;
        // Never through a link, and only a folder: a watched folder that was swapped for a link is refused.
        add(id, &c, libc::IN_DONT_FOLLOW, name)
    }

    /// A tree's watched folder, held open while its folders are subscribed.
    pub(super) struct Base(super::below::Base);

    impl Base {
        pub(super) fn open(root: &Path) -> Option<Base> {
            super::below::Base::open(root).map(Base)
        }
    }

    /// Subscribe the folder `rel` below a tree's root. `IN_DONT_FOLLOW` on a path only guards its last name, so the
    /// folder is not named by path at all: it is opened from the root one name at a time, refusing a link at each step,
    /// and the subscription is taken on that open folder (through `/proc/self/fd`, which names exactly the folder the
    /// descriptor holds). A folder on the way that was swapped for a link is refused here, not followed out of the tree.
    /// Without `/proc` the subscription fails and the tree is polled.
    pub(super) fn subscribe_below(id: u64, base: &Base, rel: &str) -> Option<Sub> {
        use std::os::fd::AsRawFd;
        let dir = base.0.open_rel(rel)?;
        let c = CString::new(format!("/proc/self/fd/{}", dir.fd().as_raw_fd())).ok()?;
        // The magic link is followed (it is the open folder); the kernel watch is on the inode and outlives `dir`.
        add(id, &c, 0, None)
    }
}

// ------------------------------------------------------------------ elsewhere: the hub polls

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
mod native {
    /// Nothing to subscribe: every watch is polled.
    pub(super) const TREE: bool = true;

    pub(super) enum Sub {}

    impl Sub {
        pub(super) fn is(&self, _key: i32) -> bool {
            match *self {}
        }
    }

    pub(super) fn subscribe(_id: u64, _target: &std::path::Path, _recursive: bool) -> Option<Sub> {
        None
    }

    pub(super) struct Base;

    impl Base {
        pub(super) fn open(_root: &std::path::Path) -> Option<Base> {
            None
        }
    }

    pub(super) fn subscribe_below(_id: u64, _base: &Base, _rel: &str) -> Option<Sub> {
        None
    }
}
