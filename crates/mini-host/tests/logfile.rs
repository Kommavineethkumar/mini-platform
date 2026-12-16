//! The log files (docs/dev/LOGS.md): everything that reaches the file went through the hygiene scrubber, and a
//! panic leaves its place and a backtrace in the file before the process ends.

use mini_host::logfile::{FileSink, Kind, Limits, RollingFile};
use std::path::PathBuf;
use std::sync::OnceLock;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

const CANARY: &str = "FILE-CANARY-7c2e90-never-in-the-log-file";
const PASSPHRASE: &str = "correct horse battery staple 8841";

static DIR: OnceLock<PathBuf> = OnceLock::new();

fn setup() -> &'static PathBuf {
    DIR.get_or_init(|| {
        let dir = tempfile::tempdir().unwrap().keep();
        let file = RollingFile::new(&dir, Kind::Mini, Limits::default());
        tracing_subscriber::registry()
            .with(tracing_subscriber::fmt::layer().with_ansi(false).with_target(true).with_writer(FileSink(file)))
            .with(tracing_subscriber::filter::LevelFilter::TRACE)
            .try_init()
            .unwrap();
        mini_host::hygiene::install_panic_hook();
        dir
    })
}

fn log_text(dir: &std::path::Path) -> String {
    mini_host::logfile::list_files(dir)
        .iter()
        .map(|(n, _)| std::fs::read_to_string(dir.join(n)).unwrap())
        .collect()
}

#[test]
fn secrets_logged_by_mistake_never_reach_the_file() {
    let dir = setup();
    mini_host::hygiene::register_secret(PASSPHRASE);
    mini_host::hygiene::register_secret(CANARY);
    // every way a careless line could carry one
    tracing::info!("user typed {PASSPHRASE} into the box");
    tracing::debug!(value = CANARY, "plain field");
    tracing::warn!("request failed: GET /api/v1/x?token=0123456789abcdef0123456789abcdef0123456789abcdef");
    tracing::error!("stored mini-seal:1:QUJDREVGR0hJSktMTU5PUA== for kv");
    tracing::info!("recovery key 7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1 shown");
    tracing::info!("Authorization: Bearer abcdefghijklmnop");
    tracing::info!("an ordinary line stays readable: opened 3 apps in 12 ms");
    let log = log_text(dir);
    for secret in [PASSPHRASE, CANARY, "0123456789abcdef0123", "QUJDREVG", "7QX3-9MBD", "abcdefghijklmnop"] {
        assert!(!log.contains(secret), "{secret} reached the log file:\n{log}");
    }
    assert!(!log.contains("mini-seal:1:"), "{log}");
    assert!(log.contains("an ordinary line stays readable: opened 3 apps in 12 ms"), "{log}");
    assert!(log.contains("INFO") && log.contains("WARN") && log.contains("ERROR"), "levels are written: {log}");
    // a timestamp such as 2026-11-08T10:00:00.123456Z
    assert!(log.lines().next().is_some_and(|l| l.chars().next().is_some_and(|c| c.is_ascii_digit()) && l.contains('T') && l.contains('Z')), "timestamped lines: {log}");
}

#[test]
fn a_panic_writes_its_place_and_a_backtrace_but_not_the_payload() {
    let dir = setup();
    let payload = "PANIC-FILE-CANARY-31ab payload that may be private";
    let r = std::panic::catch_unwind(|| {
        let v: Result<(), String> = Err(payload.to_string());
        #[allow(clippy::unnecessary_literal_unwrap)] // the panic is the point of this test
        v.expect(payload);
    });
    assert!(r.is_err());
    let log = log_text(dir);
    assert!(log.contains("internal error"), "{log}");
    assert!(log.contains("logfile.rs"), "the place is in the file: {log}");
    assert!(log.contains("backtrace:"), "{log}");
    assert!(!log.contains("PANIC-FILE-CANARY"), "the payload reached the file: {log}");
}
