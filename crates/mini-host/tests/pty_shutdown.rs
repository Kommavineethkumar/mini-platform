#![cfg(unix)]

use mini_host::caps_crate::pty::{PtyManager, SpawnOptions};
use mini_host::{HostBuilder, RunningHost};
use std::path::Path;
use std::time::Duration;

fn spawn_terminal(host: &RunningHost, ready: &Path) -> u32 {
    let session = PtyManager::global()
        .spawn(
            SpawnOptions {
                cwd: ready.parent().unwrap().to_path_buf(),
                shell: Some("/bin/sh".into()),
                args: Some(vec![
                    "-c".into(),
                    "trap '' HUP; echo ready > \"$1\"; exec /bin/sleep 15".into(),
                    "sh".into(),
                    ready.to_str().unwrap().into(),
                ]),
                cols: 80,
                rows: 24,
                env: vec![],
                owner: None,
            },
            host.env(),
        )
        .unwrap();
    session["pid"].as_u64().unwrap() as u32
}

fn alive(pid: u32) -> bool {
    (unsafe { libc::kill(pid as i32, 0) }) == 0
}

#[tokio::test]
async fn stopping_host_reaps_its_own_terminal_before_releasing_the_profile() {
    let root = tempfile::tempdir().unwrap();
    let profile = root.path().join("one");
    let other_profile = root.path().join("two");
    let builder = |path: &Path| HostBuilder::new(path).memory_keystore().port(0);
    let host = builder(&profile).build().unwrap().serve().await.unwrap();
    let other = builder(&other_profile)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();

    let ready = root.path().join("one.ready");
    let other_ready = root.path().join("two.ready");
    let pid = spawn_terminal(&host, &ready);
    let other_pid = spawn_terminal(&other, &other_ready);
    tokio::time::timeout(Duration::from_secs(3), async {
        while !ready.exists() || !other_ready.exists() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();

    let stopped = tokio::time::timeout(Duration::from_secs(5), host.stop()).await;
    let first_reaped = !alive(pid);
    let other_alive = alive(other_pid);
    let profile_released = builder(&profile).build().is_ok();
    other.stop().await.unwrap();

    stopped.unwrap().unwrap();
    assert!(
        first_reaped,
        "shutdown must reap a terminal that ignores SIGHUP"
    );
    assert!(other_alive, "a second Host's terminal must keep running");
    assert!(profile_released, "the first Host must release its profile");
    assert!(
        !alive(other_pid),
        "the second Host must reap its terminal on stop"
    );
}
