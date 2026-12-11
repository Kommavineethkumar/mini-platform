//! `mini app dev --build <command>`: run the author's own build command beside the watcher and report what it prints.
//!
//! The command is the one the author would run by hand, usually `pnpm build --watch` for a Vite app. Every line it writes to
//! standard output or standard error becomes a `Build` event, so a compile error reaches the terminal (or a coding agent that is
//! reading `--json`) next to the link events instead of scrolling past in another window. The build stays in Mini's process
//! group, so Ctrl+C stops it together with the watcher; a watcher that ends for another reason stops it explicitly.

use crate::appdev_watch::Event;
use anyhow::{Context, Result};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// A running build command. Dropping it stops the command.
pub struct Build {
    child: Arc<Mutex<Child>>,
}

impl Build {
    /// Start `command` in `folder` through the platform shell. `emit` receives `Build` events from the reader threads and a final
    /// `BuildEnded` when the command is gone, and returns false once nobody is reading the output any more.
    pub fn start<E>(folder: &Path, command: &str, emit: Arc<E>) -> Result<Build>
    where
        E: Fn(&Event) -> bool + Send + Sync + 'static,
    {
        let mut shell = shell(command);
        let mut child = shell
            .current_dir(folder)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .with_context(|| format!("cannot run the build command `{command}`"))?;
        let readers = [
            child.stdout.take().map(boxed),
            child.stderr.take().map(boxed),
        ]
        .into_iter()
        .flatten()
        .map(|pipe| {
            let emit = Arc::clone(&emit);
            thread::spawn(move || {
                for line in BufReader::new(pipe).lines().map_while(|l| l.ok()) {
                    let line = line.trim_end().to_string();
                    if !line.is_empty() {
                        emit(&Event::Build { line });
                    }
                }
            })
        })
        .collect::<Vec<_>>();
        let child = Arc::new(Mutex::new(child));
        let waiting = Arc::clone(&child);
        thread::spawn(move || {
            for reader in readers {
                let _ = reader.join();
            }
            // Polled, never waited on while holding the lock, so `Drop` can always take it to stop the command.
            let code = loop {
                match waiting.lock().unwrap_or_else(|e| e.into_inner()).try_wait() {
                    Ok(Some(status)) => break status.code(),
                    Ok(None) => {}
                    Err(_) => break None,
                }
                thread::sleep(Duration::from_millis(50));
            };
            emit(&Event::BuildEnded {
                message: ended_text(code),
            });
        });
        Ok(Build { child })
    }
}

impl Drop for Build {
    fn drop(&mut self) {
        let _ = self.child.lock().unwrap_or_else(|e| e.into_inner()).kill();
    }
}

fn boxed<R: Read + Send + 'static>(r: R) -> Box<dyn Read + Send> {
    Box::new(r)
}

/// The plain sentence for a command that is gone. `None` is a command a signal ended.
pub fn ended_text(code: Option<i32>) -> String {
    match code {
        Some(0) => "The build command finished. Links still follow your saves; run it again to keep building.".into(),
        Some(code) => format!("The build command stopped with exit code {code}. Links still follow your saves; fix the error and run it again."),
        None => "The build command was stopped. Links still follow your saves; run it again to keep building.".into(),
    }
}

#[cfg(unix)]
fn shell(command: &str) -> Command {
    let mut c = Command::new("sh");
    c.arg("-c").arg(command);
    c
}

#[cfg(windows)]
fn shell(command: &str) -> Command {
    let mut c = Command::new("cmd");
    c.arg("/C").arg(command);
    c
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn run(command: &str) -> Vec<Event> {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let build = Build::start(
            dir.path(),
            command,
            Arc::new(move |e: &Event| tx.lock().unwrap().send(e.clone()).is_ok()),
        )
        .unwrap();
        let mut seen = Vec::new();
        while let Ok(event) = rx.recv_timeout(Duration::from_secs(20)) {
            let end = matches!(event, Event::BuildEnded { .. });
            seen.push(event);
            if end {
                break;
            }
        }
        drop(build);
        seen
    }

    #[cfg(unix)]
    #[test]
    fn output_from_both_streams_arrives_line_by_line_then_the_end() {
        let seen = run("echo compiling; echo 'error: nope' 1>&2; exit 3");
        let lines: Vec<&str> = seen
            .iter()
            .filter_map(|e| {
                if let Event::Build { line } = e {
                    Some(line.as_str())
                } else {
                    None
                }
            })
            .collect();
        assert!(lines.contains(&"compiling"), "{seen:?}");
        assert!(lines.contains(&"error: nope"), "{seen:?}");
        assert_eq!(
            seen.last(),
            Some(&Event::BuildEnded {
                message: ended_text(Some(3))
            })
        );
    }

    #[cfg(unix)]
    #[test]
    fn the_command_runs_in_the_app_folder() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("marker.txt"), "x").unwrap();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let _build = Build::start(
            dir.path(),
            "ls",
            Arc::new(move |e: &Event| tx.lock().unwrap().send(e.clone()).is_ok()),
        )
        .unwrap();
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(20)).unwrap(),
            Event::Build {
                line: "marker.txt".into()
            }
        );
    }

    #[cfg(unix)]
    #[test]
    fn dropping_the_build_stops_a_command_that_never_ends() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let build = Build::start(
            dir.path(),
            "exec sleep 600",
            Arc::new(move |e: &Event| tx.lock().unwrap().send(e.clone()).is_ok()),
        )
        .unwrap();
        drop(build);
        assert!(matches!(
            rx.recv_timeout(Duration::from_secs(20)),
            Ok(Event::BuildEnded { .. })
        ));
    }

    #[test]
    fn the_end_is_said_in_plain_words() {
        assert!(ended_text(Some(1)).contains("exit code 1"));
        assert!(ended_text(None).contains("stopped"));
    }
}
