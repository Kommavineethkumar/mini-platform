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
//! a failed subscription, a watched folder that was deleted on Linux) the hub rescans the path every [`POLL_MS`]
//! instead, still on the one shared thread. An idle hub sleeps without timers.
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
//! * a symlink is an entry and is never followed, so a link out of the granted folder or round a loop is not read;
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

/// Rescan interval for a watch the OS cannot notify about (also reported to apps as the worst-case latency).
pub const POLL_MS: u64 = 250;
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

/// How a tree snapshot was cut short. `Entries` outranks `Depth`: past the entry cap the snapshot is an arbitrary
/// part of the tree and cannot be compared entry by entry.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Overflow {
    None,
    Depth,
    Entries,
}

impl Overflow {
    fn reason(self) -> Option<&'static str> {
        match self {
            Overflow::None => None,
            Overflow::Depth => Some("depth"),
            Overflow::Entries => Some("entries"),
        }
    }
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
    /// Rescan at this time (set by a notification or the poll timer, cleared when the rescan starts).
    due: Option<Instant>,
    /// No OS notification for this watch: the hub rescans it every [`POLL_MS`].
    polled: bool,
    /// The OS subscription; dropping it unsubscribes. Always dropped outside the hub lock.
    sub: Option<native::Sub>,
}

#[derive(Default)]
struct State {
    watches: HashMap<u64, Watch>,
    worker: bool,
    next_poll: Option<Instant>,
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
    w.sub.take().into_iter().chain(w.subs.drain().map(|(_, s)| s)).collect()
}

/// The folders of a tree that still need a subscription, and the subscriptions of folders that are gone.
fn follow(w: &mut Watch) -> (Vec<(String, PathBuf)>, Vec<native::Sub>) {
    if w.tree.is_none() || w.polled || !w.ready || native::TREE {
        return (Vec::new(), Vec::new());
    }
    let last = &w.last;
    let gone: Vec<String> = w.subs.keys().filter(|k| !last.get(*k).is_some_and(|e| e.2)).cloned().collect();
    let stale = gone.iter().filter_map(|k| w.subs.remove(k)).collect();
    let add = last
        .iter()
        .filter(|(k, e)| e.2 && !w.subs.contains_key(*k))
        .map(|(k, _)| (k.clone(), w.path.join(k)))
        .collect();
    (add, stale)
}

/// Subscribe to `dirs` of tree watch `id` (outside the hub lock: a backend callback takes it) and keep the result.
/// One refusal (the kernel's watch limit, a folder that just went away) turns the whole tree to polling, so nothing
/// is half followed. New subscriptions are followed by one rescan, for whatever changed before they were live.
fn subscribe_dirs(id: u64, dirs: Vec<(String, PathBuf)>) {
    if dirs.is_empty() {
        return;
    }
    let mut failed = false;
    let mut subs: Vec<(String, native::Sub)> = Vec::with_capacity(dirs.len());
    for (rel, path) in dirs {
        match native::subscribe(id, &path, false) {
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

/// The hub thread: wait for the earliest due watch (or poll tick), rescan due watches outside the lock, emit.
fn worker() {
    let h = hub();
    let poll = Duration::from_millis(POLL_MS);
    let mut st = lock(&h.state);
    loop {
        let now = Instant::now();
        if st.watches.values().any(|w| w.polled) {
            let next = *st.next_poll.get_or_insert(now + poll);
            if now >= next {
                for w in st.watches.values_mut().filter(|w| w.polled) {
                    w.due.get_or_insert(now);
                }
                st.next_poll = Some(now + poll);
            }
        } else {
            st.next_poll = None;
        }
        let due: Vec<(u64, PathBuf, Option<Arc<Tree>>, bool)> = st
            .watches
            .iter_mut()
            .filter(|(_, w)| w.due.is_some_and(|t| t <= now))
            .map(|(id, w)| {
                w.due = None;
                (*id, w.path.clone(), w.tree.clone(), std::mem::take(&mut w.nudged))
            })
            .collect();
        if due.is_empty() {
            let next = st.watches.values().filter_map(|w| w.due).chain(st.next_poll).min();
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
        drop(st);
        // Reading up to MAX_ENTRIES entries (MAX_TREE_ENTRIES for a tree) is slow next to a notification, so it
        // happens without the lock.
        let scans: Vec<(u64, Scan, bool)> = due
            .into_iter()
            .map(|(id, p, tree, nudged)| {
                let scan = match tree {
                    Some(t) => tree_scan(&p, &t),
                    None => Scan { snap: snapshot(&p), overflow: Overflow::None, gone: false },
                };
                (id, scan, nudged)
            })
            .collect();
        let mut out = Vec::new();
        let mut stale: Vec<native::Sub> = Vec::new();
        let mut wanted: Vec<(u64, Vec<(String, PathBuf)>)> = Vec::new();
        st = lock(&h.state);
        for (id, scan, nudged) in scans {
            let Some(w) = st.watches.get_mut(&id) else { continue };
            let changes = if w.tree.is_some() {
                let changes = report(&w.last, w.over, &scan, nudged);
                w.last = scan.snap;
                w.over = scan.overflow;
                if scan.gone && !w.polled {
                    // The watched folder itself went away: poll, so one made again at the same path is seen.
                    stale.extend(poll_from_now(w));
                }
                let (add, old) = follow(w);
                stale.extend(old);
                if !add.is_empty() {
                    wanted.push((id, add));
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
            for (id, dirs) in wanted {
                subscribe_dirs(id, dirs);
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

/// The whole tree below `root`, within `t`'s bounds. Symlinks are entries and are never followed (`DirEntry::metadata`
/// and `symlink_metadata` do not follow one), so the walk cannot leave `root` or go round a loop.
fn tree_scan(root: &Path, t: &Tree) -> Scan {
    let real_dir = |p: &Path| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_dir());
    let mut scan = Scan { snap: Snap::new(), overflow: Overflow::None, gone: !real_dir(root) };
    if scan.gone {
        return scan;
    }
    // (folder, its path below the root with a trailing slash, depth of its entries)
    let mut todo: Vec<(PathBuf, String, usize)> = vec![(root.to_path_buf(), String::new(), 1)];
    'walk: while let Some((dir, prefix, depth)) = todo.pop() {
        // Checked again right before reading, in case the folder was swapped for a link since it was listed.
        if depth > 1 && !real_dir(&dir) {
            continue;
        }
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for ent in rd.flatten() {
            let name = ent.file_name().to_string_lossy().into_owned();
            if t.ignores(&name) {
                continue;
            }
            let Ok(m) = ent.metadata() else { continue };
            if scan.snap.len() >= t.max_entries {
                scan.overflow = Overflow::Entries;
                break 'walk;
            }
            let rel = format!("{prefix}{name}");
            if m.is_dir() {
                if depth < t.max_depth {
                    todo.push((ent.path(), format!("{rel}/"), depth + 1));
                } else if scan.overflow == Overflow::None
                    && std::fs::read_dir(ent.path()).is_ok_and(|mut d| d.next().is_some())
                {
                    scan.overflow = Overflow::Depth;
                }
            }
            scan.snap.insert(rel, (m.len(), ms(m.modified()), m.is_dir()));
        }
    }
    scan
}

/// The changes to send for a tree whose last snapshot was `old` (cut short as `was`) and is now `scan`.
///
/// * Past the entry cap, before or now, entries cannot be compared: any difference, and any change the OS reported
///   (`nudged`) in the part of the tree that is followed, is the one change `{kind: "overflow", reason: "entries"}`,
///   or `reason: "recovered"` once the tree fits again. A change in the part that did not fit may go unseen: the
///   app was told the tree is cut (in the answer to `watch`, or by the event that started the overflow).
/// * A tree that newly reaches below the depth cap adds `{kind: "overflow", reason: "depth"}` to its changes.
/// * A list too long for one event becomes `{kind: "overflow", reason: "changes"}`.
fn report(old: &Snap, was: Overflow, scan: &Scan, nudged: bool) -> Vec<Value> {
    let overflow = |reason: &str| vec![json!({ "kind": "overflow", "reason": reason })];
    let mut changes = diff(old, &scan.snap, true);
    if was == Overflow::Entries || scan.overflow == Overflow::Entries {
        if changes.is_empty() && was == scan.overflow && !nudged {
            return changes;
        }
        return overflow(if scan.overflow == Overflow::Entries { "entries" } else { "recovered" });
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
    let first = match &tree {
        Some(t) => tree_scan(&path, t),
        None => Scan { snap: snapshot(&path), overflow: Overflow::None, gone: false },
    };
    let mut answer = json!({ "watchId": watch_id(id), "pollMs": POLL_MS });
    if let Some(t) = &tree {
        answer["recursive"] = json!(true);
        answer["maxEntries"] = json!(t.max_entries);
        answer["maxDepth"] = json!(t.max_depth);
        answer["ignore"] = json!(t.ignore);
        if let Some(reason) = first.overflow.reason() {
            answer["overflow"] = json!(reason);
        }
    }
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
                last: first.snap,
                tree: tree.clone(),
                over: first.overflow,
                subs: HashMap::new(),
                ready: false,
                nudged: false,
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
    subscribe_dirs(id, dirs);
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

    pub(super) fn subscribe(id: u64, target: &Path, _recursive: bool) -> Option<Sub> {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let ino = inotify()?;
        let (dir, name) = if target.is_dir() {
            (target, None)
        } else {
            (target.parent()?, Some(target.file_name()?.as_bytes().to_vec()))
        };
        let c = CString::new(dir.as_os_str().as_bytes()).ok()?;
        // Held across add_watch so the reader never sees the descriptor before the table knows it.
        let mut by_wd = lock(&ino.by_wd);
        // SAFETY: `c` is a valid C string; the same folder added twice returns the same descriptor and mask.
        // Never through a link: a folder of a tree that was swapped for one is refused, not followed.
        let wd = unsafe { libc::inotify_add_watch(ino.fd, c.as_ptr(), MASK | libc::IN_ONLYDIR | libc::IN_DONT_FOLLOW) };
        if wd < 0 {
            return None;
        }
        let token = NEXT.fetch_add(1, Ordering::Relaxed);
        by_wd.entry(wd).or_default().push(Target { id, token, name });
        Some(Sub { wd, token })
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
}
