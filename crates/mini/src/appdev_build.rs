//! `mini app dev --build <command>`: run the author's own build command beside the watcher and report what it prints.
//!
//! The command is the one the author would run by hand, usually `pnpm build --watch` for a Vite app. Every line it writes to
//! standard output or standard error becomes a `Build` event, so a compile error reaches the terminal (or a coding agent that is
//! reading `--json`) next to the link events instead of scrolling past in another window.
//!
//! `pnpm build --watch` is a shell, then pnpm, then node: killing the shell alone would leave the real watcher running. So the
//! command starts in a process group of its own (a job tree is stopped with `taskkill /T` on Windows) and stopping it ends the
//! whole tree. Because Ctrl+C then no longer reaches the build by itself, [`Build::stopper`] lets the caller stop it on a signal.

use crate::appdev_watch::Event;
use anyhow::{Context, Result};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// How long the output may keep arriving after the command itself has gone, for example from a process it left behind.
const DRAIN: Duration = Duration::from_millis(500);

/// A running build command. Dropping it stops the command and everything it started.
pub struct Build {
    stopper: Stopper,
}

/// A handle that stops the build's whole process tree. Cloneable, so a signal handler can hold one.
#[derive(Clone)]
pub struct Stopper {
    child: Arc<Mutex<Child>>,
    pid: u32,
    /// Set by the waiter, under the child lock, in the same step that reaps the shell.
    reaped: Arc<AtomicBool>,
    /// Set in that same step when processes of the group were still alive (unix). The kernel does not hand out a group id while a
    /// member lives, so the group can still be signalled safely after the reap. Without survivors the pid is free for reuse and
    /// the group is never signalled again.
    left_behind: Arc<AtomicBool>,
}

impl Stopper {
    /// Kill the command and every process it started. Safe to call more than once.
    pub fn stop(&self) {
        // Holding the lock keeps the waiter from reaping between the check and the signal.
        let mut child = self.child.lock().unwrap_or_else(|e| e.into_inner());
        if !self.reaped.load(Ordering::SeqCst) {
            kill_tree(self.pid);
            let _ = child.kill();
        } else if self.left_behind.load(Ordering::SeqCst) && group_alive(self.pid) {
            // The shell is gone but it left work behind (`vite --watch &`): the group id is still held by those processes.
            kill_tree(self.pid);
        }
    }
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
        // Set once the end event has gone out, so a straggler's late output does not follow it.
        let over = Arc::new(AtomicBool::new(false));
        let (done_tx, done_rx) = mpsc::channel::<()>();
        let readers = [
            child.stdout.take().map(boxed),
            child.stderr.take().map(boxed),
        ]
        .into_iter()
        .flatten()
        .map(|pipe| {
            let emit = Arc::clone(&emit);
            let over = Arc::clone(&over);
            let done = done_tx.clone();
            thread::spawn(move || {
                read_lines(pipe, |line| {
                    if !over.load(Ordering::SeqCst) {
                        emit(&Event::Build { line });
                    }
                });
                let _ = done.send(());
            });
        })
        .count();
        drop(done_tx);
        let pid = child.id();
        let child = Arc::new(Mutex::new(child));
        let waiting = Arc::clone(&child);
        let reaped = Arc::new(AtomicBool::new(false));
        let reaped_by_waiter = Arc::clone(&reaped);
        let left_behind = Arc::new(AtomicBool::new(false));
        let left_behind_by_waiter = Arc::clone(&left_behind);
        thread::spawn(move || {
            // Polled, never waited on while holding the lock, so a stop can always take it. The readers are not waited for
            // first: a process the command left behind can hold the pipes open long after the command has exited.
            let code = loop {
                let mut guard = waiting.lock().unwrap_or_else(|e| e.into_inner());
                match guard.try_wait() {
                    Ok(Some(status)) => {
                        left_behind_by_waiter.store(group_alive(pid), Ordering::SeqCst);
                        reaped_by_waiter.store(true, Ordering::SeqCst);
                        break status.code();
                    }
                    Ok(None) => {}
                    Err(_) => break None,
                }
                drop(guard);
                thread::sleep(Duration::from_millis(50));
            };
            let deadline = Instant::now() + DRAIN;
            for _ in 0..readers {
                let left = deadline.saturating_duration_since(Instant::now());
                if done_rx.recv_timeout(left).is_err() {
                    break;
                }
            }
            over.store(true, Ordering::SeqCst);
            emit(&Event::BuildEnded {
                message: ended_text(code),
            });
        });
        Ok(Build {
            stopper: Stopper {
                child,
                pid,
                reaped,
                left_behind,
            },
        })
    }

    /// A handle that can stop the build from another thread, such as a signal handler.
    pub fn stopper(&self) -> Stopper {
        self.stopper.clone()
    }
}

impl Drop for Build {
    fn drop(&mut self) {
        self.stopper.stop();
    }
}

/// Every line of `pipe` until it closes, trailing whitespace trimmed and blank lines skipped. Bytes that are not UTF-8 (a
/// Windows console code page, a compiler's own encoding) are shown as replacement characters instead of ending the read, so
/// the pipe is always drained and the build never blocks on a full one.
fn read_lines(pipe: impl Read, mut line: impl FnMut(String)) {
    let mut pipe = BufReader::new(pipe);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match pipe.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let text = String::from_utf8_lossy(&buf);
                let text = text.trim_end();
                if !text.is_empty() {
                    line(text.to_string());
                }
            }
        }
    }
}

/// Whether any process of the group led by `pid` is still alive (signal 0 only checks that the group exists).
#[cfg(unix)]
fn group_alive(pid: u32) -> bool {
    match i32::try_from(pid) {
        // SAFETY: kill(2) takes plain integers and touches no memory.
        Ok(pid) => unsafe { libc::kill(-pid, 0) == 0 },
        Err(_) => false,
    }
}

/// A job tree cannot be found again once its root is gone, so nothing is left to signal after the reap.
#[cfg(windows)]
fn group_alive(_pid: u32) -> bool {
    false
}

#[cfg(unix)]
fn kill_tree(pid: u32) {
    // The command leads its own group (see `shell`), so the negative pid reaches every process it started.
    if let Ok(pid) = i32::try_from(pid) {
        // SAFETY: kill(2) takes plain integers and touches no memory.
        unsafe { libc::kill(-pid, libc::SIGKILL) };
    }
}

#[cfg(windows)]
fn kill_tree(pid: u32) {
    let _ = Command::new("taskkill")
        .args(["/T", "/F", "/PID", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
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
    use std::os::unix::process::CommandExt;
    let mut c = Command::new("sh");
    c.arg("-c").arg(command).process_group(0);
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

    /// Whether a process is still alive.
    #[cfg(unix)]
    fn alive(pid: i32) -> bool {
        // SAFETY: signal 0 only checks that the process exists.
        unsafe { libc::kill(pid, 0) == 0 }
    }

    /// Starts `command`, which must print its grandchild's pid first, and returns the build, the events and that pid.
    #[cfg(unix)]
    fn start_with_grandchild(command: &str) -> (Build, mpsc::Receiver<Event>, i32) {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let build = Build::start(
            dir.path(),
            command,
            Arc::new(move |e: &Event| tx.lock().unwrap().send(e.clone()).is_ok()),
        )
        .unwrap();
        let Event::Build { line } = rx.recv_timeout(Duration::from_secs(20)).unwrap() else {
            panic!("the first event is the grandchild's pid");
        };
        let pid = line.trim().parse().unwrap();
        assert!(alive(pid));
        (build, rx, pid)
    }

    fn wait_until_gone(pid: i32) {
        let deadline = Instant::now() + Duration::from_secs(20);
        while alive(pid) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(50));
        }
        assert!(!alive(pid), "process {pid} is still running");
    }

    // The shell does not `exec`: it stays as the parent of a background sleep, like sh -> pnpm -> node.
    #[cfg(unix)]
    #[test]
    fn dropping_the_build_stops_the_whole_process_tree() {
        let (build, rx, pid) = start_with_grandchild("sleep 600 & echo $!; wait");
        drop(build);
        assert!(matches!(
            rx.recv_timeout(Duration::from_secs(20)),
            Ok(Event::BuildEnded { .. })
        ));
        wait_until_gone(pid);
    }

    #[cfg(unix)]
    #[test]
    fn a_stopper_ends_the_tree_without_dropping_the_build() {
        let (build, _rx, pid) = start_with_grandchild("sleep 600 & echo $!; wait");
        build.stopper().stop();
        wait_until_gone(pid);
    }

    // The shell exits at once but a process it left behind keeps both pipes open: the end must still be reported.
    #[cfg(unix)]
    #[test]
    fn the_end_is_reported_and_the_leftover_stopped_when_a_left_behind_process_holds_the_pipes() {
        let (build, rx, pid) = start_with_grandchild("sleep 600 & echo $!");
        let mut ended = false;
        while let Ok(event) = rx.recv_timeout(Duration::from_secs(20)) {
            if matches!(event, Event::BuildEnded { .. }) {
                ended = true;
                break;
            }
        }
        assert!(ended, "no end event while the pipes were held open");
        // The shell is reaped but its group still has a member, so the group id cannot be reused: dropping must still stop it.
        drop(build);
        wait_until_gone(pid);
    }

    #[test]
    fn output_in_another_encoding_does_not_end_the_reading() {
        let mut lines = Vec::new();
        read_lines(&b"caf\xe9 ok\n\nnext   \n"[..], |l| lines.push(l));
        assert_eq!(lines, ["caf\u{fffd} ok", "next"]);
    }

    #[test]
    fn the_end_is_said_in_plain_words() {
        assert!(ended_text(Some(1)).contains("exit code 1"));
        assert!(ended_text(None).contains("stopped"));
    }
}
