//! The folders `schedule/set` with `when` waits on (docs/design/recipes-when.md). One task per host follows them through the
//! shared watch hub of `mini-caps` and starts runs through the scheduler's own [`fire`]; `arrivals.rs` decides what counts as
//! an arrival. With nothing watched the task is parked: no timer, no event subscription.

use super::arrivals::{flood_reason, Arrivals, Start, FLOOD_STARTS, SETTLE_MS};
use super::*;
use mini_caps::fs::{folder_files, folder_to_watch, FolderWatch, Listing, WatchedFolder, MAX_FOLDER_ENTRIES};
use std::sync::atomic::{AtomicBool, AtomicI64};
use std::time::Instant;
use tokio::sync::{broadcast, watch, Notify};

/// The most folders one app may have the host watch, over all workspaces (its own `host.fs` watches count apart).
const MAX_FOLDERS_PER_APP: usize = 20;
/// An entry whose folder cannot be used now (its drive is away, a link leads out of the granted folders) is tried again after
/// this long, then ever less often: nothing says when that ends.
const RETRY_MS: (i64, i64) = (2_000, 60_000);
/// At most this many files are listed in one event; `count` has the true number.
const MAX_LISTED: usize = 20;

/// What a host watches now. Lives in `HostState`.
pub struct Watching {
    inner: Mutex<Inner>,
    /// The entries, apps or folders may have changed: compare what is watched with what should be.
    stale: AtomicBool,
    /// An app or a workspace was removed: entries that lost theirs go, as they would at their next run.
    sweep: AtomicBool,
    wake: Arc<Notify>,
    settle: AtomicI64,
}

#[derive(Default)]
struct Inner {
    armed: HashMap<String, Armed>,
    /// Entries that could not be watched, already logged.
    refused: HashSet<String>,
    /// When to try the refused ones again, and how long the wait was.
    retry: Option<(i64, i64)>,
    /// Entries that are on, watched or not. None: the task parks.
    wanted: usize,
}

struct Armed {
    /// What is waited for, to see when the entry was set to something else.
    spec: Spec,
    folder: WatchedFolder,
    watch: FolderWatch,
    /// Set by the hub: the folder changed since the last look.
    dirty: Arc<AtomicBool>,
    missing: bool,
    arrivals: Arrivals,
}

impl Default for Watching {
    fn default() -> Self {
        Watching { inner: Mutex::default(), stale: AtomicBool::new(true), sweep: AtomicBool::new(false), wake: Arc::default(), settle: AtomicI64::new(SETTLE_MS) }
    }
}

impl Watching {
    /// Something that decides what is watched changed.
    pub fn changed(&self) {
        self.stale.store(true, Ordering::SeqCst);
        self.wake.notify_one();
    }
    /// For tests: how long a file must keep its size, for entries set from now on.
    pub fn set_settle(&self, ms: i64) {
        self.settle.store(ms, Ordering::SeqCst);
    }
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Milliseconds of a clock that only goes forward (a wall clock put right must not settle or hold back a file).
fn mono() -> i64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as i64
}

/// What `set` was given as `when`.
pub fn parse_when(when: &Value) -> MiniResult<Spec> {
    let bad = |m: &str| Err(MiniError::invalid(m));
    let Some(fields) = when.as_object() else { return bad("when looks like {\"folder\": \"${workspace}/Invoices\", \"match\": \"*.pdf\"}") };
    if let Some(other) = fields.keys().find(|k| !matches!(k.as_str(), "folder" | "match")) {
        return Err(MiniError::invalid(format!("when has no field {other}; it takes folder and match.")));
    }
    let folder = match fields.get("folder").and_then(Value::as_str).map(str::trim) {
        Some(f) if !f.is_empty() && f.len() <= 1_000 && !f.contains('\0') => f.to_string(),
        _ => return bad("when.folder must name a folder."),
    };
    let pattern = match fields.get("match") {
        None | Some(Value::Null) => None,
        Some(Value::String(m)) if m.chars().count() <= 200 && !m.contains(['/', '\\', '\0']) => Some(m.trim().to_string()).filter(|m| !m.is_empty()),
        _ => return bad("when.match is a file name pattern like *.pdf, *.csv (at most 200 characters, no folders)."),
    };
    Ok(Spec::Arrives { folder, pattern })
}

/// "When a file arrives in Invoices (*.pdf)".
pub fn describe(folder: &str, pattern: Option<&str>) -> String {
    let path = folder.trim_end_matches(std::path::is_separator);
    let place = match path {
        "${workspace}" | "." => "the workspace folder",
        "${home}" | "~" => "your home folder",
        _ => path.rsplit(std::path::is_separator).next().filter(|n| !n.is_empty()).unwrap_or(folder),
    };
    match pattern {
        Some(p) => format!("When a file arrives in {place} ({p})"),
        None => format!("When a file arrives in {place}"),
    }
}

/// The folder, if the app may read it now: its own `host.fs` grant decides, by the rules of `host.fs` itself.
fn resolve(state: &S, app: &InstalledApp, ctx: &Context, folder: &str) -> MiniResult<WatchedFolder> {
    let name = &app.manifest.name;
    let plain = |e: MiniError, message: String| MiniError { message, ..e };
    let grant = dispatch::grant_constraints(state, app, "host.fs").map_err(|e| plain(e, format!("{name} is not allowed to read files, so it cannot wait for files to arrive.")))?;
    folder_to_watch(&grant, crate::env::host_env(state).as_ref(), ctx, folder).map_err(|e| match e.code {
        ErrorCode::Forbidden if e.detail.is_none() => plain(e, format!("{name} may not read that folder, so it cannot wait for files there. Pick a folder it can already use.")),
        _ => e,
    })
}

/// May `app` wait on this folder? `before` is the entry being set again: one whose folder is the same is not refused because a
/// drive is away, and one being switched off is not refused at all.
pub fn check_set(state: &S, app: &InstalledApp, ctx: &Context, id: &str, folder: &str, enabled: bool, before: Option<&Entry>) -> MiniResult<()> {
    let same = before.is_some_and(|x| matches!(&x.spec, Spec::Arrives { folder: f, .. } if f == folder));
    if same && !enabled {
        return Ok(());
    }
    let found = resolve(state, app, ctx, folder)?;
    if !found.exists && !same {
        return Err(MiniError::not_found("That folder is not there. Make it first, or pick another one."));
    }
    if folder_files(&found.path) == Listing::TooMany {
        return Err(MiniError::invalid(too_many()));
    }
    let key = entry_key(&app.id, &ctx.workspace, id);
    let others = load_all(state, &format!("e{SEP}{}{SEP}", app.id))?.into_iter().filter(|(k, e)| e.enabled && *k != key && matches!(e.spec, Spec::Arrives { .. })).count();
    if enabled && others >= MAX_FOLDERS_PER_APP {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{} already waits for files in {MAX_FOLDERS_PER_APP} folders. Turn one off first.", app.manifest.name)).with_detail(json!({ "reason": "too_many_watches" })));
    }
    Ok(())
}

fn too_many() -> String {
    format!("That folder holds more than {MAX_FOLDER_ENTRIES} files, which is too many to watch.")
}

/// Make what is watched match the entries. A new watch starts from what its folder holds at this moment.
pub fn sync(state: &S) {
    sync_locked(state, &mut state.watching.lock());
    state.watching.wake.notify_one();
}

fn sync_locked(state: &S, inner: &mut Inner) {
    let all = match load_all(state, "e") {
        Ok(all) => all,
        Err(e) => return tracing::warn!(error = %e, "scheduler: could not read what to watch"),
    };
    let on: Vec<(String, Entry)> = all.into_iter().filter(|(_, e)| e.enabled && matches!(e.spec, Spec::Arrives { .. })).collect();
    let keys: HashSet<&String> = on.iter().map(|(k, _)| k).collect();
    inner.armed.retain(|k, _| keys.contains(k));
    inner.refused.retain(|k| keys.contains(k));
    inner.wanted = on.len();
    let sweep = state.watching.sweep.swap(false, Ordering::SeqCst);
    let mut again = false;
    for (key, e) in on {
        let app = match visible(state, &e) {
            Ok((ctx, app)) if app.enabled => Some((ctx, app)),
            Ok(_) => None,
            Err(NotHere::Gone(why)) if sweep => {
                remove_gone(state, &e, why);
                None
            }
            Err(_) => None,
        };
        let Some((ctx, app)) = app else {
            inner.armed.remove(&key);
            continue;
        };
        let Spec::Arrives { folder, pattern } = &e.spec else { continue };
        let watched = resolve(state, &app, &ctx, folder).and_then(|found| {
            if inner.armed.get(&key).is_some_and(|a| a.spec == e.spec && a.folder.path == found.path) {
                return Ok(());
            }
            let dirty = Arc::new(AtomicBool::new(false));
            // The watch first, then the first look: a file that comes in between is seen by one of them.
            let watch = follow(state, &found, &dirty)?;
            let mut armed = Armed { spec: e.spec.clone(), folder: found, watch, dirty, missing: false, arrivals: Arrivals::new(pattern.clone(), state.watching.settle.load(Ordering::SeqCst)) };
            let looked = armed.look(state);
            inner.armed.insert(key.clone(), armed);
            looked
        });
        match watched {
            Ok(()) => {
                inner.refused.remove(&key);
            }
            Err(err) => {
                inner.armed.remove(&key);
                // A grant changes only with an event.
                again |= !matches!(err.code, ErrorCode::CapabilityNotDeclared | ErrorCode::CapabilityNotGranted);
                if inner.refused.insert(key) {
                    state.log(&Actor::App { app_id: e.app_id.clone() }, Some(&e.app_id), "schedule.unwatched", Some(&e.action), format!("{} is not waiting for files: {}", title_of(&e), err.message), "error", json!({ "schedule": e.id, "error": err }), None, Some(&e.context));
                }
            }
        }
    }
    inner.retry = again.then(|| match inner.retry {
        // Synced for another reason: that try is still to come.
        Some((at, wait)) if at > mono() => (at, wait),
        last => {
            let wait = last.map_or(RETRY_MS.0, |(_, wait)| (wait * 2).min(RETRY_MS.1));
            (mono() + wait, wait)
        }
    });
}

fn follow(state: &S, folder: &WatchedFolder, dirty: &Arc<AtomicBool>) -> MiniResult<FolderWatch> {
    let (dirty, wake) = (dirty.clone(), state.watching.wake.clone());
    FolderWatch::start(&folder.path, move || {
        dirty.store(true, Ordering::SeqCst);
        wake.notify_one();
    })
}

impl Armed {
    /// Read the folder (names and sizes). An error: it can no longer be watched.
    fn look(&mut self, state: &S) -> MiniResult<()> {
        self.dirty.store(false, Ordering::SeqCst);
        let mut listing = folder_files(&self.folder.path);
        if self.missing && listing != Listing::Missing {
            // Back again: the operating system told about the folder that went, not about this one.
            self.watch = follow(state, &self.folder, &self.dirty)?;
            listing = folder_files(&self.folder.path);
        }
        self.missing = listing == Listing::Missing;
        match listing {
            Listing::Files(files) => self.arrivals.look(&files, mono()),
            Listing::Missing => self.arrivals.folder_missing(),
            Listing::TooMany => return Err(MiniError::invalid(too_many())),
        }
        Ok(())
    }
}

/// When the task has to look again by itself.
struct Next {
    wanted: bool,
    at: Option<Duration>,
}

/// One look at everything that changed or settled, starting the runs that are due. Reads folders and the store: off the runtime.
fn step(state: &S, running: &Running) -> Next {
    let mut inner = state.watching.lock();
    if state.watching.stale.swap(false, Ordering::SeqCst) || inner.retry.is_some_and(|(at, _)| at <= mono()) {
        sync_locked(state, &mut inner);
    }
    let paused_until = state.background.paused_until();
    let mut at: Option<i64> = inner.retry.map(|(at, _)| at);
    let mut off: Vec<(String, String)> = Vec::new();
    for (key, a) in inner.armed.iter_mut() {
        if a.dirty.load(Ordering::SeqCst) || a.arrivals.next_look().is_some_and(|t| t <= mono()) {
            if let Err(e) = a.look(state) {
                off.push((key.clone(), e.message));
                continue;
            }
        }
        if a.arrivals.wants_run(mono()) {
            if let Some(until) = paused_until {
                // Resume says so in an event; a pause that runs out does not.
                at = earlier(at, mono() + (until - now_ms()).max(0) + 1);
            } else if let Err(why) = start(state, running, key, a) {
                off.push((key.clone(), why));
                continue;
            }
        }
        for t in [a.arrivals.next_look(), a.arrivals.next_start()].into_iter().flatten() {
            // One already past waits for a run to end, which wakes the task.
            if t > mono() {
                at = earlier(at, t);
            }
        }
    }
    for (key, why) in off {
        inner.armed.remove(&key);
        switch_off(state, &key, why);
    }
    Next { wanted: inner.wanted > 0, at: at.map(|t| Duration::from_millis((t - mono()).max(0) as u64)) }
}

fn earlier(a: Option<i64>, b: i64) -> Option<i64> {
    Some(a.map_or(b, |a| a.min(b)))
}

/// Start one run for what has arrived, unless one is going (its end wakes the task). An error is why to switch the entry off.
fn start(state: &S, running: &Running, key: &str, a: &mut Armed) -> Result<(), String> {
    let Some(busy) = Busy::claim(running, key.to_string()) else { return Ok(()) };
    // A store that cannot answer now is asked again at the next look.
    let Ok(now) = load(state, key) else { return Ok(()) };
    let now = now.filter(|e| e.enabled && e.spec == a.spec);
    // The entry was changed, or the app may no longer read this folder: compare everything again before anything is told.
    let allowed = now.filter(|e| {
        let Spec::Arrives { folder, .. } = &e.spec else { return false };
        visible(state, e).is_ok_and(|(ctx, app)| app.enabled && resolve(state, &app, &ctx, folder).is_ok_and(|f| f.path == a.folder.path))
    });
    let Some(e) = allowed else {
        state.watching.changed();
        return Ok(());
    };
    // Files that waited (behind a run, or a pause) may have gone since.
    a.look(state).map_err(|e| e.message)?;
    if !a.arrivals.wants_run(mono()) {
        return Ok(());
    }
    let files = match a.arrivals.start(mono()) {
        Start::Run(files) => files,
        Start::Flood => return Err(flood_reason()),
    };
    let at = now_ms();
    let inside = |name: &str| if a.folder.shown.is_empty() { name.to_string() } else { format!("{}/{name}", a.folder.shown.trim_end_matches('/')) };
    let listed: Vec<Value> = files.iter().take(MAX_LISTED).map(|f| json!({ "name": f.name, "path": inside(&f.name), "size": f.size })).collect();
    let event = json!({ "type": "file", "folder": a.folder.shown, "files": listed, "count": files.len(), "at": at });
    let (state, key) = (state.clone(), key.to_string());
    tokio::spawn(async move {
        let answer = fire(&state, e, Wake::Occurrence(at), false, Some(event)).await;
        ended(&state, key, answer, busy).await;
    });
    Ok(())
}

/// A run of a waiting entry (or a Run now of it) is over. Files its answer names are its own work and start nothing; what else
/// arrived meanwhile starts the next run.
pub(super) async fn ended(state: &S, key: String, answer: Option<Value>, busy: Busy) {
    let st = state.clone();
    let _ = tokio::task::spawn_blocking(move || {
        let mut inner = st.watching.lock();
        if let (Some(a), Some(answer)) = (inner.armed.get_mut(&key), answer) {
            // What the run just wrote may not have been seen yet. An error here comes back at the next look.
            let _ = a.look(&st);
            a.arrivals.leave_out_named(&answer);
        }
    })
    .await;
    drop(busy);
    state.watching.wake.notify_one();
}

/// Switch an entry off with a reason, as repeated failures do.
fn switch_off(state: &S, key: &str, why: String) {
    let done = update(state, key, |cur| {
        cur.enabled.then(|| {
            cur.switch_off(why.clone());
            cur.clone()
        })
    });
    if let Ok(Some(Some(e))) = done {
        announce_paused(state, &e, &why, format!("Paused {}: {why}", title_of(&e)), json!({ "starts": FLOOD_STARTS }));
    }
}

/// Does this event change what may or can be watched?
fn matters(ev: &Event) -> bool {
    matches!(ev.kind.as_str(), "apps.changed" | "context.changed" | "contexts.changed" | "portal.status")
}

/// The one task (started by the scheduler). Ends, and stops every watch, with the host.
pub(super) fn spawn(state: S, running: Running, mut stop: watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut events: Option<broadcast::Receiver<Arc<Event>>> = None;
        'task: while !*stop.borrow() {
            let (st, run) = (state.clone(), running.clone());
            let Ok(next) = tokio::task::spawn_blocking(move || step(&st, &run)).await else { break };
            if !next.wanted {
                events = None;
            } else if events.is_none() {
                events = Some(state.events.subscribe());
                // Something may have changed just before.
                state.watching.changed();
            }
            let due = next.at.map(|d| tokio::time::Instant::now() + d);
            loop {
                tokio::select! {
                    _ = state.watching.wake.notified() => break,
                    _ = async { tokio::time::sleep_until(due.unwrap()).await }, if due.is_some() => break,
                    ev = async { events.as_mut().unwrap().recv().await }, if events.is_some() => match ev {
                        Ok(ev) if matters(&ev) => {
                            if ev.payload.get("change").is_some_and(|c| c == "uninstalled") || ev.payload.get("deleted").is_some_and(|d| d == true) {
                                state.watching.sweep.store(true, Ordering::SeqCst);
                            }
                            state.watching.stale.store(true, Ordering::SeqCst);
                            break;
                        }
                        Ok(ev) if pause_changed(&ev) => break,
                        Ok(_) => {}
                        Err(broadcast::error::RecvError::Lagged(_)) => {
                            state.watching.stale.store(true, Ordering::SeqCst);
                            break;
                        }
                        Err(broadcast::error::RecvError::Closed) => break 'task,
                    },
                    _ = stop.changed() => break 'task,
                }
            }
        }
        state.watching.lock().armed.clear();
    });
}
