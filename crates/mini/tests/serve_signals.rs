#![cfg(unix)]

use std::fs::{self, File};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

// Reap the host even when an assertion fails or shutdown times out.
struct Host(Child);

impl Drop for Host {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn serve_exits_cleanly(signal: &str) {
    let profile = tempfile::tempdir().unwrap();
    let stdout_path = profile.path().join("stdout.log");
    let mut host = Host(
        Command::new(env!("CARGO_BIN_EXE_mini"))
            .args(["serve", "--port", "0", "--profile"])
            .arg(profile.path())
            .env("MINI_HOME", profile.path())
            .env("MINI_KEYSTORE", "keyfile")
            .env("MINI_LOG_DIR", profile.path().join("logs"))
            .stdin(Stdio::null())
            .stdout(File::create(&stdout_path).unwrap())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        assert!(
            host.0.try_wait().unwrap().is_none(),
            "host exited before readiness"
        );
        if fs::read_to_string(&stdout_path)
            .unwrap()
            .contains("Mini host running at ")
        {
            break;
        }
        assert!(Instant::now() < deadline, "host did not become ready");
        thread::sleep(Duration::from_millis(10));
    }
    let runtime_path = profile.path().join("runtime.json");
    assert!(
        runtime_path.exists(),
        "ready host must publish its runtime file"
    );
    // Signal as soon as readiness is observed, without a grace period for handler registration.
    assert!(Command::new("kill")
        .args(["-s", signal, &host.0.id().to_string()])
        .status()
        .unwrap()
        .success());
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(status) = host.0.try_wait().unwrap() {
            assert!(
                status.success(),
                "{signal} must trigger graceful exit, got {status}"
            );
            assert!(
                !runtime_path.exists(),
                "shutdown must remove the runtime file"
            );
            break;
        }
        assert!(
            Instant::now() < deadline,
            "host did not shut down after {signal}"
        );
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn serve_exits_cleanly_on_sigint() {
    serve_exits_cleanly("INT");
}

#[test]
fn serve_exits_cleanly_on_sigterm() {
    serve_exits_cleanly("TERM");
}
