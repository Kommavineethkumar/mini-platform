//! `mini app dev`: link an app folder into a running developer host, then keep it linked while the files change.
//!
//! The watcher polls file sizes and modification times, so it needs no platform file-event backend and behaves the same
//! on every system. A burst of saves (a build writing many files) is waited out before the folder is checked and linked
//! again, and a folder that does not pass the install check is reported in plain words without stopping the watch.
//!
//! It watches the package root (the built `dist/` of a source project), so saving a source file that has not been
//! rebuilt does not report a link. It relinks only: the host answers a relink with `apps.changed {change: "relinked"}`, and
//! the shell reloads the app's open views by itself. The watch ends when the reader of the output goes away (see [`watch`]); Ctrl+C and SIGTERM
//! end the process through their default handling.

use crate::appdev;
use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// Folders that hold other people's code or tool output; a change in them is never the developer's edit.
const IGNORED_DIRS: &[&str] = &["node_modules", "target"];
/// How many files an event names before it says "and N more".
const NAMED_FILES: usize = 3;
/// A build that keeps writing for longer than this many polls is treated as settled anyway.
const MAX_SETTLE_POLLS: u32 = 40;

type Snapshot = BTreeMap<PathBuf, (SystemTime, u64)>;

/// What the watcher reports, in order.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// A source project is waiting for its first output.
    Waiting,
    /// The folder passed the install check and the host linked it. `first` is true for the link made at start.
    Linked {
        id: String,
        version: String,
        root: PathBuf,
        first: bool,
    },
    /// Files changed since the last link (paths relative to the folder).
    Changed { files: Vec<String> },
    /// The folder does not pass the install check, so nothing was linked; the host keeps the last good link.
    Invalid { errors: Vec<String> },
    /// The folder passed the check but the host refused the link.
    Refused { message: String },
    /// One line the `--build` command printed.
    Build { line: String },
    /// The `--build` command is gone (finished, failed or stopped). Linking carries on.
    BuildEnded { message: String },
}

impl Event {
    pub fn to_json(&self) -> Value {
        match self {
            Event::Waiting => json!({"event": "waiting"}),
            Event::Linked {
                id,
                version,
                root,
                first,
            } => {
                json!({ "event": if *first { "linked" } else { "relinked" }, "id": id, "version": version, "root": root.display().to_string() })
            }
            Event::Changed { files } => json!({ "event": "changed", "files": files }),
            Event::Invalid { errors } => json!({ "event": "invalid", "errors": errors }),
            Event::Refused { message } => json!({ "event": "refused", "message": message }),
            Event::Build { line } => json!({ "event": "build", "line": line }),
            Event::BuildEnded { message } => json!({ "event": "build-ended", "message": message }),
        }
    }

    pub fn text(&self) -> String {
        match self {
            Event::Waiting => {
                "Waiting for dist/manifest.json. Use --build to run a build watcher.".into()
            }
            Event::Linked {
                id,
                version,
                root,
                first: true,
            } => format!(
                "Linked {id} {version} from {}. Watching for changes; press Ctrl+C to stop.",
                root.display()
            ),
            Event::Linked {
                id,
                version,
                first: false,
                ..
            } => format!("Linked {id} {version} again. Open views reload automatically."),
            Event::Changed { files } => {
                let named = files
                    .iter()
                    .take(NAMED_FILES)
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ");
                match files.len().saturating_sub(NAMED_FILES) {
                    0 => format!("Changed: {named}"),
                    more => format!("Changed: {named} and {more} more"),
                }
            }
            Event::Invalid { errors } => {
                let lines = errors
                    .iter()
                    .map(|e| format!("error: {e}"))
                    .collect::<Vec<_>>()
                    .join("\n");
                format!("{lines}\nNot linked. Fix this and save; still watching.")
            }
            Event::Refused { message } => format!("error: {message}\nNot linked; still watching."),
            Event::Build { line } => format!("build: {line}"),
            Event::BuildEnded { message } => message.clone(),
        }
    }
}

/// Every file under `root` with its modification time and size, leaving out hidden entries and tool folders.
fn snapshot(root: &Path) -> Snapshot {
    let mut out = Snapshot::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.') || name.ends_with(".minipkg") {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                if !IGNORED_DIRS.contains(&name.as_ref()) {
                    pending.push(entry.path());
                }
            } else if let Ok(meta) = entry.metadata() {
                if let Ok(modified) = meta.modified() {
                    out.insert(entry.path(), (modified, meta.len()));
                }
            }
        }
    }
    out
}

/// Paths added, removed or rewritten between two snapshots, relative to `root`, sorted.
fn changed_files(root: &Path, before: &Snapshot, after: &Snapshot) -> Vec<String> {
    let mut files: Vec<String> = before
        .keys()
        .chain(after.keys())
        .filter(|path| before.get(*path) != after.get(*path))
        .map(|path| {
            path.strip_prefix(root)
                .unwrap_or(path)
                .to_string_lossy()
                .replace('\\', "/")
        })
        .collect();
    files.sort();
    files.dedup();
    files
}

/// Check the folder and link it. `link` receives the package root (the folder holding `manifest.json`) and returns an
/// error carrying the host's own words when it refuses.
fn sync<L>(folder: &Path, first: bool, link: &mut L) -> Event
where
    L: FnMut(&Path) -> Result<()>,
{
    if folder.join("package.json").is_file() && !folder.join("dist/manifest.json").is_file() {
        return Event::Waiting;
    }
    let report = match appdev::check(folder) {
        Ok(report) => report,
        Err(e) => {
            return Event::Invalid {
                errors: vec![e.to_string()],
            }
        }
    };
    if !report.ok() {
        return Event::Invalid {
            errors: report
                .errors
                .into_iter()
                .map(|(_, message)| message)
                .collect(),
        };
    }
    let root = appdev::package_root(folder);
    match link(&root) {
        Ok(()) => Event::Linked {
            id: report.id.unwrap_or_default(),
            version: report.version.unwrap_or_default(),
            root,
            first,
        },
        Err(e) => Event::Refused {
            message: e.to_string(),
        },
    }
}

/// Link `folder`, then link it again after every settled change until `stop` says so. The first link must succeed:
/// when the host refuses it (it is not in developer mode, say) this returns that reason instead of watching.
/// `emit` returns false when nobody is reading any more (a closed pipe); the watch then ends instead of linking forever.
pub fn watch<L, E, S>(
    folder: &Path,
    interval: Duration,
    mut link: L,
    mut emit: E,
    mut stop: S,
) -> Result<()>
where
    L: FnMut(&Path) -> Result<()>,
    E: FnMut(&Event) -> bool,
    S: FnMut() -> bool,
{
    // Watch only generated files while a fresh checkout installs dependencies and builds.
    let watch_root = || {
        if folder.join("package.json").is_file() {
            folder.join("dist")
        } else {
            appdev::package_root(folder)
        }
    };
    let mut seen = snapshot(&watch_root());
    let first = sync(folder, true, &mut link);
    if let Event::Refused { message } = &first {
        bail!("{message}");
    }
    let mut linked = matches!(first, Event::Linked { .. });
    if !emit(&first) {
        return Ok(());
    }
    while !stop() {
        std::thread::sleep(interval);
        // `dist/` can appear after the watch starts, so the root is looked up on every poll.
        let root = watch_root();
        let mut now = snapshot(&root);
        if now == seen {
            continue;
        }
        // A build writes many files; wait until two polls in a row agree before looking.
        for _ in 0..MAX_SETTLE_POLLS {
            std::thread::sleep(interval);
            let again = snapshot(&root);
            if again == now {
                break;
            }
            now = again;
        }
        let files = changed_files(&root, &seen, &now);
        seen = now;
        if files.is_empty() {
            continue;
        }
        if !emit(&Event::Changed { files }) {
            break;
        }
        let event = sync(folder, !linked, &mut link);
        if !linked {
            if let Event::Refused { message } = &event {
                bail!("{message}");
            }
            linked = matches!(event, Event::Linked { .. });
        }
        if !emit(&event) {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    const TICK: Duration = Duration::from_millis(15);

    fn manifest(version: &str) -> String {
        json!({ "schema": "mini.app/v1", "id": "dev.acme.watched", "name": "Watched", "version": version, "publisher": { "id": "acme", "name": "Acme" }, "entry": { "ui": "index.html" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }] }).to_string()
    }

    fn app_folder(version: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("manifest.json"), manifest(version)).unwrap();
        std::fs::write(dir.path().join("index.html"), "<p>hi</p>").unwrap();
        dir
    }

    /// Run the watcher on a thread-free script: `act` runs once per poll with the poll number, the watch ends when it returns true.
    fn run(
        folder: &Path,
        link: impl FnMut(&Path) -> Result<()>,
        mut act: impl FnMut(u32) -> bool,
    ) -> (Result<()>, Vec<Event>) {
        let events = RefCell::new(Vec::new());
        let polls = Cell::new(0);
        let result = watch(
            folder,
            TICK,
            link,
            |e| {
                events.borrow_mut().push(e.clone());
                true
            },
            || {
                polls.set(polls.get() + 1);
                act(polls.get())
            },
        );
        (result, events.into_inner())
    }

    #[test]
    fn links_at_start_and_again_after_a_change() {
        let dir = app_folder("1.0.0");
        let linked = RefCell::new(Vec::new());
        let (result, events) = run(
            dir.path(),
            |root| {
                linked.borrow_mut().push(root.to_path_buf());
                Ok(())
            },
            |poll| {
                if poll == 2 {
                    std::fs::write(dir.path().join("manifest.json"), manifest("1.0.1")).unwrap();
                }
                poll > 3
            },
        );
        result.unwrap();
        assert_eq!(
            linked.borrow().len(),
            2,
            "linked once at start and once after the edit"
        );
        assert!(
            matches!(&events[0], Event::Linked { version, first: true, .. } if version == "1.0.0")
        );
        assert_eq!(
            events[1],
            Event::Changed {
                files: vec!["manifest.json".into()]
            }
        );
        assert!(
            matches!(&events[2], Event::Linked { version, first: false, .. } if version == "1.0.1")
        );
    }

    #[test]
    fn a_broken_manifest_is_reported_and_not_linked_then_recovers() {
        let dir = app_folder("1.0.0");
        let links = Cell::new(0);
        let (result, events) = run(
            dir.path(),
            |_| {
                links.set(links.get() + 1);
                Ok(())
            },
            |poll| {
                match poll {
                    2 => std::fs::write(dir.path().join("manifest.json"), "{ nope").unwrap(),
                    5 => {
                        std::fs::write(dir.path().join("manifest.json"), manifest("1.0.2")).unwrap()
                    }
                    _ => {}
                }
                poll > 7
            },
        );
        result.unwrap();
        assert!(events
            .iter()
            .any(|e| matches!(e, Event::Invalid { errors } if !errors.is_empty())));
        assert_eq!(
            links.get(),
            2,
            "the broken save is not linked; the fixed one is"
        );
        assert!(
            matches!(events.last(), Some(Event::Linked { version, first: false, .. }) if version == "1.0.2")
        );
    }

    #[test]
    fn a_host_that_refuses_the_first_link_stops_the_watch_with_its_reason() {
        let dir = app_folder("1.0.0");
        let (result, events) = run(
            dir.path(),
            |_| bail!("Start the host with --dev to link app folders."),
            |_| true,
        );
        assert_eq!(
            result.unwrap_err().to_string(),
            "Start the host with --dev to link app folders."
        );
        assert!(events.is_empty());
    }

    #[test]
    fn a_refusal_after_the_first_link_is_reported_and_the_watch_continues() {
        let dir = app_folder("1.0.0");
        let links = Cell::new(0);
        let (result, events) = run(
            dir.path(),
            |_| {
                links.set(links.get() + 1);
                if links.get() == 1 {
                    Ok(())
                } else {
                    bail!("The host said no.")
                }
            },
            |poll| {
                if poll == 2 {
                    std::fs::write(dir.path().join("index.html"), "<p>changed, longer</p>")
                        .unwrap();
                }
                poll > 3
            },
        );
        result.unwrap();
        assert!(
            matches!(events.last(), Some(Event::Refused { message }) if message == "The host said no.")
        );
    }

    #[test]
    fn the_watch_ends_when_nobody_is_reading_the_output() {
        let dir = app_folder("1.0.0");
        let links = Cell::new(0);
        let emitted = Cell::new(0);
        let polls = Cell::new(0);
        let result = watch(
            dir.path(),
            TICK,
            |_| {
                links.set(links.get() + 1);
                Ok(())
            },
            |_| {
                emitted.set(emitted.get() + 1);
                emitted.get() < 2
            },
            || {
                polls.set(polls.get() + 1);
                if polls.get() == 2 {
                    std::fs::write(dir.path().join("index.html"), "<p>changed, longer</p>")
                        .unwrap();
                }
                assert!(
                    polls.get() < 20,
                    "the watch kept polling after the output closed"
                );
                false
            },
        );
        result.unwrap();
        // The first line was read; the "changed" line was not, so there was no second link.
        assert_eq!(emitted.get(), 2);
        assert_eq!(links.get(), 1);
    }

    #[test]
    fn a_source_save_that_was_not_rebuilt_is_not_linked_again() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("package.json"), "{}").unwrap();
        std::fs::create_dir_all(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("src/main.tsx"), "a").unwrap();
        std::fs::create_dir_all(dir.path().join("dist")).unwrap();
        std::fs::write(dir.path().join("dist/manifest.json"), manifest("1.0.0")).unwrap();
        std::fs::write(dir.path().join("dist/index.html"), "<p>hi</p>").unwrap();
        let links = Cell::new(0);
        let (result, events) = run(
            dir.path(),
            |_| {
                links.set(links.get() + 1);
                Ok(())
            },
            |poll| {
                match poll {
                    2 => std::fs::write(dir.path().join("src/main.tsx"), "edited source").unwrap(),
                    8 => {
                        std::fs::write(dir.path().join("dist/index.html"), "<p>rebuilt, longer</p>")
                            .unwrap()
                    }
                    _ => {}
                }
                poll > 10
            },
        );
        result.unwrap();
        assert_eq!(
            links.get(),
            2,
            "linked at start and once after the rebuild, not after the source save"
        );
        assert!(events.iter().all(
            |e| !matches!(e, Event::Changed { files } if files.iter().any(|f| f.starts_with("src")))
        ));
        assert!(events
            .iter()
            .any(|e| matches!(e, Event::Changed { files } if files == &["index.html"])));
    }

    #[test]
    fn a_fresh_checkout_waits_for_a_real_build() {
        let dir = app_folder("1.0.0");
        std::fs::write(dir.path().join("package.json"), "{}").unwrap();
        let dist = dir.path().join("dist");
        let (result, events) = run(
            dir.path(),
            |path| {
                assert_eq!(path, dist);
                Ok(())
            },
            |poll| {
                if poll == 2 {
                    std::fs::create_dir(&dist).unwrap();
                    for name in ["manifest.json", "index.html"] {
                        std::fs::copy(dir.path().join(name), dist.join(name)).unwrap();
                    }
                }
                poll > 4
            },
        );
        result.unwrap();
        assert_eq!(events[0], Event::Waiting);
        assert!(matches!(
            events.last(),
            Some(Event::Linked { first: true, .. })
        ));
    }

    #[test]
    fn snapshots_skip_hidden_files_tool_folders_and_packages() {
        let dir = app_folder("1.0.0");
        for skipped in [
            "node_modules/x.js",
            "target/y.o",
            ".git/HEAD",
            "out.minipkg",
        ] {
            let path = dir.path().join(skipped);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "x").unwrap();
        }
        let names: Vec<String> = snapshot(dir.path())
            .keys()
            .map(|p| {
                p.strip_prefix(dir.path())
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(names, ["index.html", "manifest.json"]);
    }

    #[test]
    fn events_read_as_plain_sentences_and_as_json() {
        let many = Event::Changed {
            files: (1..=5).map(|n| format!("f{n}")).collect(),
        };
        assert_eq!(many.text(), "Changed: f1, f2, f3 and 2 more");
        let invalid = Event::Invalid {
            errors: vec!["manifest.json is not valid".into()],
        };
        assert_eq!(
            invalid.text(),
            "error: manifest.json is not valid\nNot linked. Fix this and save; still watching."
        );
        assert_eq!(invalid.to_json()["event"], "invalid");
        let again = Event::Linked {
            id: "a.b.c".into(),
            version: "2.0.0".into(),
            root: PathBuf::from("/x"),
            first: false,
        };
        assert_eq!(
            again.to_json(),
            json!({ "event": "relinked", "id": "a.b.c", "version": "2.0.0", "root": "/x" })
        );
    }

    #[test]
    fn build_events_read_as_plain_lines_and_as_json() {
        let line = Event::Build {
            line: "error TS2304: nope".into(),
        };
        assert_eq!(line.text(), "build: error TS2304: nope");
        assert_eq!(
            line.to_json(),
            json!({ "event": "build", "line": "error TS2304: nope" })
        );
        let end = Event::BuildEnded {
            message: "The build command finished.".into(),
        };
        assert_eq!(end.text(), "The build command finished.");
        assert_eq!(end.to_json()["event"], "build-ended");
    }
}
