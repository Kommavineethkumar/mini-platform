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

#[test]
fn bench_host_sites_cookie_summary() {
    let hosts: Vec<String> = (0..100).map(|i| format!("sub{i}.site{}.example.com", i % 25)).collect();
    let cookies: Vec<(String, Option<i64>)> = (0..20_000)
        .map(|i| {
            let domain = if i % 4 == 0 {
                format!(".site{}.example.com", i % 25)
            } else {
                format!("other{}.tracker.net", i % 500)
            };
            let exp = if i % 3 == 0 { None } else { Some(1_700_000_000_000 + 86_400_000 * 30) };
            (domain, exp)
        })
        .collect();
    let now_ms = 1_700_000_000_000i64;
    let iters = 10usize;
    let t0 = Instant::now();
    let mut total_count = 0u64;
    for _ in 0..iters {
        let out = mini_host::engines::sites::cookie_summary(cookies.iter().cloned(), &hosts, now_ms);
        total_count += out["count"].as_u64().unwrap_or(0);
    }
    let ms = t0.elapsed().as_secs_f64() * 1e3;
    assert_eq!(total_count, iters as u64 * 5_000);
    println!(
        "{{\"bench\":\"rust.host_sites_cookie_summary_20k\",\"iters\":{iters},\"totalMs\":{ms:.2},\"msPerCall\":{:.3},\"matched\":{total_count}}}",
        ms / iters as f64
    );
}
