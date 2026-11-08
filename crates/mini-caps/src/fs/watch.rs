//! `host.fs` `watch` / `unwatch`: report changes to one file or one folder (not its subfolders).
//!
//! Implemented by polling `(size, mtime)` every [`POLL_MS`] so it behaves the same on every OS and adds
//! no dependency. A change sends the owning app `fs.changed {watchId, path, changes: [{name?, kind}]}`
//! with `kind` one of `created`, `modified`, `removed`. A folder reports the entry `name`; a file
//! reports a change of itself (no `name`). Changes within one poll arrive as one event.
//! Watches end on `unwatch` or when the host process ends; each app may hold [`MAX_WATCHES`].
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

pub const POLL_MS: u64 = 250;
pub const MAX_WATCHES: usize = 16;
const MAX_ENTRIES: usize = 5000;

type Snap = BTreeMap<String, (u64, Option<i64>, bool)>;

struct Entry {
    owner: String,
    stop: Arc<AtomicBool>,
}

fn registry() -> &'static Mutex<HashMap<String, Entry>> {
    static R: OnceLock<Mutex<HashMap<String, Entry>>> = OnceLock::new();
    R.get_or_init(Mutex::default)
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

fn diff(old: &Snap, new: &Snap) -> Vec<Value> {
    let mut ch = Vec::new();
    let named = |n: &str| {
        if n.is_empty() {
            json!({})
        } else {
            json!({ "name": n })
        }
    };
    let mut push = |n: &str, kind: &str| {
        let mut v = named(n);
        v["kind"] = json!(kind);
        ch.push(v);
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
) -> MiniResult<Value> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = format!("fsw_{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut reg = lock(registry());
        if reg.values().filter(|e| e.owner == owner).count() >= MAX_WATCHES {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                format!("this app already watches {MAX_WATCHES} paths; unwatch one first"),
            )
            .with_detail(json!({ "reason": "too_many_watches" })));
        }
        reg.insert(
            id.clone(),
            Entry {
                owner: owner.to_string(),
                stop: stop.clone(),
            },
        );
    }
    let (wid, own, shown_path) = (id.clone(), owner.to_string(), shown.to_string());
    let first = snapshot(&path);
    let spawned = std::thread::Builder::new()
        .name("fs-watch".into())
        .spawn(move || {
            let mut last = first;
            while !stop.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(POLL_MS));
                if stop.load(Ordering::SeqCst) {
                    break;
                }
                let now = snapshot(&path);
                let changes = diff(&last, &now);
                if !changes.is_empty() {
                    env.emit(
                        Event::new(
                            "fs.changed",
                            json!({ "watchId": wid, "path": shown_path, "changes": changes }),
                        )
                        .for_app(&own),
                    );
                    last = now;
                }
            }
            lock(registry()).remove(&wid);
        });
    if let Err(e) = spawned {
        lock(registry()).remove(&id);
        return Err(MiniError::internal(format!(
            "could not start a helper thread: {e}"
        )));
    }
    Ok(json!({ "watchId": id, "pollMs": POLL_MS }))
}

/// Stop one of `owner`'s watches. Another app's id is treated as unknown.
pub(super) fn stop(owner: &str, id: &str) -> bool {
    let reg = lock(registry());
    match reg.get(id) {
        Some(e) if e.owner == owner => {
            e.stop.store(true, Ordering::SeqCst);
            true
        }
        _ => false,
    }
}
