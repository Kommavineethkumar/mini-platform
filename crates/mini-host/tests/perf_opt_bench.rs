//! Targeted host hot-path benchmark (before/after verification).
//! Run: `cargo test -p mini-host --test perf_opt_bench -- --nocapture`

use mini_host::dispatch::glob_match;
use std::time::Instant;

#[test]
fn bench_host_glob_match() {
    let patterns = [
        "terminal.*",
        "browser.*.v1",
        "*.example.com",
        "/Users/test/projects/*",
        "notes.create.v1",
        "dev.mini.*.read",
    ];
    let texts = [
        "terminal.run.v1",
        "browser.navigate.v1",
        "docs.api.example.com",
        "/Users/test/projects/mini/src/main.rs",
        "notes.create.v1",
        "dev.mini.files.write",
    ];
    let rounds = 10_000;
    let t0 = Instant::now();
    let mut hits = 0usize;
    for _ in 0..rounds {
        for p in &patterns {
            for t in &texts {
                if glob_match(p, t) {
                    hits += 1;
                }
            }
        }
    }
    let ms = t0.elapsed().as_secs_f64() * 1e3;
    let calls = rounds * patterns.len() * texts.len();
    assert_eq!(hits, rounds * 5);
    assert!(glob_match("café.*", "café.open.v1"));
    assert!(!glob_match("café.*", "cafe.open.v1"));
    assert!(glob_match("*", "anything"));
    println!(
        "{{\"bench\":\"rust.host_glob_match\",\"calls\":{calls},\"totalMs\":{ms:.2},\"nsPerCall\":{:.1},\"hits\":{hits}}}",
        ms * 1e6 / calls as f64
    );
}
