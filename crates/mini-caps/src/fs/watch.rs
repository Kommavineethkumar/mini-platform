//! `host.fs` `watch` / `unwatch`: report changes to one file or one folder (not its subfolders).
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
//! app may hold [`MAX_WATCHES`]. An app that holds that many first loses those of pages that are gone: a page that crashed
//! ended none, so a watch that names its `window` and `load` takes the place of the ones an earlier load of that window left.
//!
//! The host itself watches folders through the same hub ([`FolderWatch`], for "when a file arrives"). Such a watch only says
//! "look again": the host reads [`folder_files`] and decides. It belongs to no app, so it takes none of an app's watches.
use super::replace::is_temp;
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
/// The host is told a little later than an app: it waits for files to settle anyway, and a file being copied in changes
/// many times a second.
const HOST_DEBOUNCE_MS: u64 = 200;
/// The most entries a folder the host watches may hold. A listing is never cut short: a name left out of one look and seen
/// in the next would pass for a new file.
pub const MAX_FOLDER_ENTRIES: usize = 20_000;

type Snap = BTreeMap<String, (u64, Option<i64>, bool)>;

/// The page that asked for a watch, as the shell named it to the app: the window it is in, and which load of that window.
struct Page {
    window: String,
    load: String,
}

impl Page {
    fn of(args: &Value) -> Option<Page> {
        let word = |k: &str| opt_str(args, k).filter(|s| !s.is_empty() && s.len() <= 128).map(str::to_string);
        Some(Page { window: word("window")?, load: word("load")? })
    }
    /// `self` is in an earlier load of the window that `now` is in: a window has one load at a time.
    fn replaced_by(&self, now: &Page) -> bool {
        self.window == now.window && self.load != now.load
    }
}

/// Who hears of a change.
enum Sink {
    /// An app's `watch`: the owning app gets `fs.changed`.
    App { owner: String, shown: String, page: Option<Page>, env: Arc<dyn HostEnv> },
    /// The host's own [`FolderWatch`].
    Host(Arc<dyn Fn() + Send + Sync>),
}

impl Sink {
    fn is_host(&self) -> bool {
        matches!(self, Sink::Host(_))
    }
    fn owned_by(&self, app: &str) -> bool {
        matches!(self, Sink::App { owner, .. } if owner == app)
    }
}

struct Watch {
    sink: Sink,
    path: PathBuf,
    last: Snap,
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
        if w.due.is_none() {
            let wait = if w.sink.is_host() { HOST_DEBOUNCE_MS } else { DEBOUNCE_MS };
            w.due = Some(Instant::now() + Duration::from_millis(wait));
            h.wake.notify_one();
        }
    }
}

/// The backend lost watch `id` (its folder was deleted or moved away): rescan now and poll it from here on, so a
/// folder created again at the same path is still seen.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn fall_back(id: u64) {
    let h = hub();
    let mut st = lock(&h.state);
    let sub = st.watches.get_mut(&id).and_then(|w| {
        w.polled = true;
        w.due.get_or_insert_with(Instant::now);
        w.sub.take()
    });
    h.wake.notify_one();
    drop(st);
    drop(sub);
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
        let due: Vec<(u64, PathBuf, bool)> = st
            .watches
            .iter_mut()
            .filter(|(_, w)| w.due.is_some_and(|t| t <= now))
            .map(|(id, w)| {
                w.due = None;
                (*id, w.path.clone(), w.sink.is_host())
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
        // Reading up to MAX_ENTRIES entries is slow next to a notification, so it happens without the lock.
        let snaps: Vec<(u64, Snap)> = due.into_iter().map(|(id, p, host)| (id, snapshot(&p, host))).collect();
        let (mut out, mut told) = (Vec::new(), Vec::new());
        st = lock(&h.state);
        for (id, now_snap) in snaps {
            let Some(w) = st.watches.get_mut(&id) else { continue };
            let changes = diff(&w.last, &now_snap);
            if !changes.is_empty() {
                w.last = now_snap;
                match &w.sink {
                    Sink::App { owner, shown, env, .. } => {
                        let ev = Event::new(
                            "fs.changed",
                            json!({ "watchId": watch_id(id), "path": shown, "changes": changes }),
                        )
                        .for_app(owner);
                        out.push((env.clone(), ev));
                    }
                    Sink::Host(tell) => told.push(tell.clone()),
                }
            }
        }
        if !out.is_empty() || !told.is_empty() {
            drop(st);
            for (env, ev) in out {
                env.emit(ev);
            }
            for tell in told {
                tell();
            }
            st = lock(&h.state);
        }
    }
}

fn snapshot(path: &Path, host: bool) -> Snap {
    let mut out = Snap::new();
    let Ok(md) = std::fs::symlink_metadata(path) else {
        return out;
    };
    if md.is_dir() {
        if host {
            // An empty folder is not a missing one: the host hears of a folder that goes or comes back.
            out.insert(".".into(), (0, None, true));
        }
        if let Ok(rd) = std::fs::read_dir(path) {
            for ent in rd.flatten().take(if host { MAX_FOLDER_ENTRIES + 1 } else { MAX_ENTRIES }) {
                let name = ent.file_name().to_string_lossy().into_owned();
                if is_temp(&name) {
                    continue;
                }
                if let Ok(m) = ent.metadata() {
                    out.insert(name, (m.len(), ms(m.modified()), m.is_dir()));
                }
            }
        }
    } else {
        out.insert(String::new(), (md.len(), ms(md.modified()), false));
    }
    out
}

fn diff(old: &Snap, new: &Snap) -> Vec<Value> {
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
    args: &Value,
) -> MiniResult<Value> {
    let id = add(Sink::App { owner: owner.to_string(), shown: shown.to_string(), page: Page::of(args), env }, path)?;
    Ok(json!({ "watchId": watch_id(id), "pollMs": POLL_MS }))
}

/// The next watch's number. It counts on from the time Mini started, not from 1: a page that outlived the Mini before this one
/// still knows its ids from then, and must neither hear of another view's folder under one of them nor end that view's watch.
fn next_id() -> u64 {
    static NEXT: OnceLock<AtomicU64> = OnceLock::new();
    NEXT.get_or_init(|| AtomicU64::new((now_ms().max(0) as u64) << 10)).fetch_add(1, Ordering::Relaxed)
}

fn add(sink: Sink, path: PathBuf) -> MiniResult<u64> {
    let id = next_id();
    let first = snapshot(&path, sink.is_host());
    let h = hub();
    // Dropped after the lock is let go, as in [`stop`].
    let _gone: Vec<Watch>;
    {
        let mut st = lock(&h.state);
        if let Sink::App { owner, page, .. } = &sink {
            let full = st.watches.values().filter(|w| w.sink.owned_by(owner)).count() >= MAX_WATCHES;
            // A page that crashed ended none of its watches. The page its window shows now takes their place.
            _gone = match page {
                Some(now) if full => {
                    let left = |w: &Watch| matches!(&w.sink, Sink::App { owner: o, page: Some(p), .. } if o == owner && p.replaced_by(now));
                    let ids: Vec<u64> = st.watches.iter().filter(|(_, w)| left(w)).map(|(n, _)| *n).collect();
                    ids.iter().filter_map(|n| st.watches.remove(n)).collect()
                }
                _ => Vec::new(),
            };
            if st.watches.values().filter(|w| w.sink.owned_by(owner)).count() >= MAX_WATCHES {
                return Err(MiniError::new(
                    ErrorCode::Conflict,
                    format!("this app already watches {MAX_WATCHES} paths; unwatch one first"),
                )
                .with_detail(json!({ "reason": "too_many_watches" })));
            }
        }
        if !st.worker {
            std::thread::Builder::new()
                .name("fs-watch".into())
                .spawn(worker)
                .map_err(|e| MiniError::internal(format!("could not start a helper thread: {e}")))?;
            st.worker = true;
        }
        st.watches.insert(id, Watch { sink, path: path.clone(), last: first, due: None, polled: false, sub: None });
    }
    // Subscribe outside the hub lock: a backend callback takes that lock.
    let sub = native::subscribe(id, &path);
    let mut st = lock(&h.state);
    let orphan = match st.watches.get_mut(&id) {
        Some(w) => match sub {
            Some(s) => {
                w.sub = Some(s);
                None
            }
            None => {
                w.polled = true;
                h.wake.notify_one();
                None
            }
        },
        // Unwatched while subscribing.
        None => sub,
    };
    drop(st);
    drop(orphan);
    Ok(id)
}

/// Stop one of `owner`'s watches. Another app's id is treated as unknown.
pub(super) fn stop(owner: &str, id: &str) -> bool {
    let Some(n) = id.strip_prefix("fsw_").and_then(|n| n.parse::<u64>().ok()) else {
        return false;
    };
    let removed = {
        let mut st = lock(&hub().state);
        match st.watches.get(&n) {
            Some(w) if w.sink.owned_by(owner) => st.watches.remove(&n),
            _ => None,
        }
    };
    // Unsubscribing waits for an in-flight backend callback, which takes the hub lock: drop it after releasing.
    removed.is_some()
}

/// Stop every watch of `owner`: the person took its access to files back. How many there were.
pub fn stop_owned_by(owner: &str) -> usize {
    let removed: Vec<Watch> = {
        let mut st = lock(&hub().state);
        let ids: Vec<u64> = st.watches.iter().filter(|(_, w)| w.sink.owned_by(owner)).map(|(n, _)| *n).collect();
        ids.iter().filter_map(|n| st.watches.remove(n)).collect()
    };
    // Dropped after the lock is let go, as in [`stop`].
    removed.len()
}

// ------------------------------------------------------------------ the host's own watches

/// A folder the host itself watches; dropping it stops the watch. `on_change` runs on the hub's thread, so it only leaves a
/// note and returns. A folder that is missing, or is deleted and made again, is still watched (by polling).
pub struct FolderWatch(u64);

impl FolderWatch {
    pub fn start(path: &Path, on_change: impl Fn() + Send + Sync + 'static) -> MiniResult<FolderWatch> {
        add(Sink::Host(Arc::new(on_change)), path.to_path_buf()).map(FolderWatch)
    }
}

impl Drop for FolderWatch {
    fn drop(&mut self) {
        // As in `stop`: what is removed is dropped after the hub lock is released.
        let removed = lock(&hub().state).watches.remove(&self.0);
        drop(removed);
    }
}

/// A file directly inside a watched folder: never its content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FolderFile {
    pub name: String,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Listing {
    /// The folder is not there, cannot be read, or its path now leads somewhere else.
    Missing,
    /// More than [`MAX_FOLDER_ENTRIES`] entries.
    TooMany,
    Files(Vec<FolderFile>),
}

/// The files directly inside `folder`, a canonical path. Folders and links are left out.
pub fn folder_files(folder: &Path) -> Listing {
    // A link put in the place of the folder (or of one above it) after it was checked must not show what is behind it.
    if folder.canonicalize().ok().as_deref() != Some(folder) {
        return Listing::Missing;
    }
    let Ok(entries) = std::fs::read_dir(folder) else { return Listing::Missing };
    let mut out = Vec::new();
    for (n, entry) in entries.enumerate() {
        if n >= MAX_FOLDER_ENTRIES {
            return Listing::TooMany;
        }
        let Ok(entry) = entry else { return Listing::Missing };
        let Ok(md) = entry.metadata() else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        if md.is_file() && !is_temp(&name) {
            out.push(FolderFile { name, size: md.len() });
        }
    }
    Listing::Files(out)
}

// ------------------------------------------------------------------ macOS: FSEvents

#[cfg(target_os = "macos")]
mod native {
    //! One FSEvents stream per watch, all delivered on one shared serial dispatch queue. A stream reports paths;
    //! the callback keeps only those that touch the watched file or the watched folder's direct entries.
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

    struct Target {
        id: u64,
        path: PathBuf,
        dir: bool,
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
                && !p[t.len() + 1..].contains(&b'/')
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

    pub(super) fn subscribe(id: u64, target: &Path) -> Option<Sub> {
        let dir = target.is_dir();
        let root = if dir { target } else { target.parent()? };
        let bytes = root.as_os_str().as_bytes();
        let queue = queue();
        if queue.is_null() {
            return None;
        }
        let info = Arc::into_raw(Arc::new(Target { id, path: target.to_path_buf(), dir }));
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
    //! folder (so an editor's write-to-temp-and-rename is still seen), keeping only events that name it.
    use crate::util::lock;
    use std::collections::HashMap;
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;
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

    struct Target {
        id: u64,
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
                            lost.extend(ts.iter().map(|t| t.id));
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
            for id in lost {
                super::fall_back(id);
            }
            for id in dirty {
                super::mark_dirty(id);
            }
        }
    }

    pub(super) struct Sub {
        wd: libc::c_int,
        id: u64,
    }

    impl Drop for Sub {
        fn drop(&mut self) {
            let Some(ino) = inotify() else { return };
            let mut by_wd = lock(&ino.by_wd);
            if let Some(ts) = by_wd.get_mut(&self.wd) {
                ts.retain(|t| t.id != self.id);
                if ts.is_empty() {
                    by_wd.remove(&self.wd);
                    // SAFETY: plain syscall on our descriptor.
                    unsafe { libc::inotify_rm_watch(ino.fd, self.wd) };
                }
            }
        }
    }

    pub(super) fn subscribe(id: u64, target: &Path) -> Option<Sub> {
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
        let wd = unsafe { libc::inotify_add_watch(ino.fd, c.as_ptr(), MASK) };
        if wd < 0 {
            return None;
        }
        by_wd.entry(wd).or_default().push(Target { id, name });
        Some(Sub { wd, id })
    }
}

// ------------------------------------------------------------------ elsewhere: the hub polls

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
mod native {
    pub(super) enum Sub {}

    pub(super) fn subscribe(_id: u64, _target: &std::path::Path) -> Option<Sub> {
        None
    }
}
