//! The installed `mini` binary is the detached terminal host (`mini pty-host <folder>`), so a shipped Mini needs no
//! second file beside it for terminals to outlive it.
#![cfg(unix)]
use mini_caps::pty_host::{socket_dir, Req};
use mini_caps::pty_remote::Remote;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[test]
fn mini_pty_host_serves_the_terminal_host_and_stops_on_request() {
    let profile = tempfile::tempdir().unwrap();
    let dir = socket_dir(profile.path());
    let mut child = Command::new(env!("CARGO_BIN_EXE_mini"))
        .arg("pty-host")
        .arg(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("mini starts");
    let host = Remote::existing(profile.path());
    let end = Instant::now() + Duration::from_secs(10);
    while host.call(&Req::Hello).is_err() {
        assert!(Instant::now() < end, "the host did not answer");
        std::thread::sleep(Duration::from_millis(25));
    }
    assert_eq!(host.list().unwrap().len(), 0);
    host.call(&Req::Shutdown).unwrap();
    let end = Instant::now() + Duration::from_secs(10);
    while child.try_wait().unwrap().is_none() {
        if Instant::now() >= end {
            let _ = child.kill();
            panic!("the host did not stop after Shutdown");
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}
