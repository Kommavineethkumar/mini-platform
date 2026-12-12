//! Cost of one log event on the path every `tracing` event takes: `hygiene::scrub` then the rolling log file.
//! `cargo test -p mini-host --test log_event_bench -- --ignored --nocapture`
use mini_host::hygiene;
use mini_host::logfile::{Kind, Limits, RollingFile, Scrubbed};
use std::io::Write;
use std::time::Instant;

const LINE: &[u8] = b"2026-12-04T10:00:00.000123Z  INFO mini_host::api: request served path=/api/v1/catalog status=200 ms=3 app=dev.test.board\n";

fn per_event_us(n: u32, mut f: impl FnMut()) -> f64 {
    for _ in 0..500 {
        f();
    }
    let t = Instant::now();
    for _ in 0..n {
        f();
    }
    t.elapsed().as_nanos() as f64 / n as f64 / 1000.0
}

#[test]
#[ignore = "bench"]
fn bench_log_event() {
    for i in 0..32 {
        hygiene::register_secret(&format!("bench-secret-{i:04}-value"));
    }
    let dir = tempfile::tempdir().unwrap();
    let text = std::str::from_utf8(LINE).unwrap();
    let scrub = per_event_us(20_000, || {
        std::hint::black_box(hygiene::scrub(std::hint::black_box(text)));
    });
    let mut file = RollingFile::new(&dir.path().join("a"), Kind::Mini, Limits::default());
    let write = per_event_us(20_000, || file.write_all(LINE).unwrap());
    let mut both = Scrubbed(RollingFile::new(&dir.path().join("b"), Kind::Mini, Limits::default()));
    let event = per_event_us(20_000, || both.write_all(LINE).unwrap());
    println!("BENCH log us/event: scrub={scrub:.2} file_write={write:.2} scrubbed_file={event:.2}");
}
