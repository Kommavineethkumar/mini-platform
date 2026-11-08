//! `mini logs`: the path, the last N lines, scrubbed, from a folder set with MINI_LOG_DIR.

use std::process::Command;

fn mini(dir: &std::path::Path, args: &[&str]) -> (bool, String, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_mini")).args(args).env("MINI_LOG_DIR", dir).output().unwrap();
    (out.status.success(), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
}

#[test]
fn prints_the_path() {
    let t = tempfile::tempdir().unwrap();
    let (ok, out, _) = mini(t.path(), &["logs", "--path"]);
    assert!(ok);
    assert_eq!(out.trim(), t.path().to_string_lossy());
}

#[test]
fn tail_prints_the_last_lines_and_scrubs_them() {
    let t = tempfile::tempdir().unwrap();
    let old = (1..=5).map(|i| format!("2026-11-07T10:00:0{i}Z INFO old line {i}\n")).collect::<String>();
    std::fs::write(t.path().join("mini.2026-11-07.log"), old).unwrap();
    let new = "2026-11-08T09:00:00Z INFO new one\n2026-11-08T09:00:01Z WARN call failed token=SUPERSECRETVALUE9 and mini-seal:1:QUJDRA==\n2026-11-08T09:00:02Z INFO new three\n";
    std::fs::write(t.path().join("mini.log"), new).unwrap();
    std::fs::write(t.path().join("portal.log"), "2026-11-08T09:00:00Z INFO portal only\n").unwrap();

    let (ok, out, _) = mini(t.path(), &["logs", "--tail", "4"]);
    assert!(ok);
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines.len(), 4, "{out}");
    assert!(lines[0].ends_with("old line 5"), "continues into the previous day's file: {out}");
    assert!(lines[3].ends_with("new three"));
    assert!(!out.contains("SUPERSECRETVALUE9") && !out.contains("QUJDRA"), "scrubbed: {out}");
    assert!(out.contains("token=[redacted]"));
    assert!(!out.contains("portal only"));

    let (_, all, _) = mini(t.path(), &["logs"]);
    assert_eq!(all.lines().count(), 8, "the default shows up to 200 lines");
    let (_, portal, _) = mini(t.path(), &["logs", "--portal"]);
    assert!(portal.contains("portal only") && !portal.contains("new one"));
}

#[test]
fn no_log_yet_says_so_and_bad_input_fails() {
    let t = tempfile::tempdir().unwrap();
    let (ok, out, err) = mini(t.path(), &["logs"]);
    assert!(ok && out.is_empty());
    assert!(err.contains("no mini.log"), "{err}");
    let (ok, _, err) = mini(t.path(), &["logs", "--tail", "many"]);
    assert!(!ok && err.contains("--tail"), "{err}");
}
