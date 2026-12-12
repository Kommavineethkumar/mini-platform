//! `mini serve` and `mini portal` stop gracefully, and promptly, on SIGTERM and SIGINT.
#![cfg(unix)]

use std::fs::{self, File};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

/// An idle server has nothing to drain: well inside the 5 s the binary allows before it gives up.
const PROMPT: Duration = Duration::from_secs(2);

// Reap the process even when an assertion fails.
struct Proc(Child);

impl Drop for Proc {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn spawn(dir: &Path, args: &[&str], stdout: &Path) -> Proc {
    Proc(
        Command::new(env!("CARGO_BIN_EXE_mini"))
            .args(args)
            .arg(dir)
            .env("MINI_HOME", dir)
            .env("MINI_KEYSTORE", "keyfile")
            .env("MINI_LOG_DIR", dir.join("logs"))
            .stdin(Stdio::null())
            .stdout(File::create(stdout).unwrap())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    )
}

fn wait_ready(proc: &mut Proc, stdout: &Path, banner: &str) {
    let deadline = Instant::now() + Duration::from_secs(60);
    while !fs::read_to_string(stdout).unwrap().contains(banner) {
        assert!(proc.0.try_wait().unwrap().is_none(), "exited before readiness");
        assert!(Instant::now() < deadline, "did not become ready");
        thread::sleep(Duration::from_millis(10));
    }
}

/// Send `signal` and return how long the process took to exit; it must exit 0.
fn stop(proc: &mut Proc, signal: &str) -> Duration {
    let sent = Instant::now();
    assert!(Command::new("kill")
        .args(["-s", signal, &proc.0.id().to_string()])
        .status()
        .unwrap()
        .success());
    loop {
        if let Some(status) = proc.0.try_wait().unwrap() {
            assert!(status.success(), "{signal} must end in a clean exit, got {status}");
            return sent.elapsed();
        }
        assert!(sent.elapsed() < Duration::from_secs(10), "still running 10 s after {signal}");
        thread::sleep(Duration::from_millis(2));
    }
}

fn portal_stops_on(signal: &str) {
    let dir = tempfile::tempdir().unwrap();
    let stdout = dir.path().join("stdout.log");
    let mut portal = spawn(dir.path(), &["portal", "--listen", "127.0.0.1:0", "--data"], &stdout);
    wait_ready(&mut portal, &stdout, "Mini portal running at ");
    let took = stop(&mut portal, signal);
    println!("portal {signal}-to-exit: {took:?}");
    assert!(took < PROMPT, "portal took {took:?} to stop after {signal}");
}

#[test]
fn portal_stops_on_sigterm() {
    portal_stops_on("TERM");
}

#[test]
fn portal_stops_on_sigint() {
    portal_stops_on("INT");
}

#[test]
fn serve_stops_promptly_on_sigterm() {
    let dir = tempfile::tempdir().unwrap();
    let stdout = dir.path().join("stdout.log");
    let mut host = spawn(dir.path(), &["serve", "--port", "0", "--profile"], &stdout);
    wait_ready(&mut host, &stdout, "Mini host running at ");
    let took = stop(&mut host, "TERM");
    println!("serve TERM-to-exit: {took:?}");
    assert!(took < PROMPT, "serve took {took:?} to stop after TERM");
    assert!(!dir.path().join("runtime.json").exists(), "a graceful stop removes the runtime file");
}
