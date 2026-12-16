//! Cross-app delivery, caching, grant stability, and store KV batch benchmark.
//!
//! `app_pages_and_the_shared_kit_css_carry_their_delivery_headers` runs in the normal suite and checks, without a clock,
//! what the delivery pipeline is for: a pre-compressed kit.css, immutable content-addressed app HTML, its preload
//! header and its CSP. The timings are `bench_kv_get_many_and_shared_kit_css`, ignored in the normal suite; the command
//! to run it is in its `ignore` reason.

use mini_host::HostBuilder;
use serde_json::{json, Value};
use std::io::Write;
use std::time::{Duration, Instant};

fn raw_client() -> reqwest::Client {
    reqwest::Client::builder()
        .no_gzip()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap()
}

fn make_minipkg_zip(id: &str, version: &str) -> Vec<u8> {
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut zip = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        let manifest = json!({
            "schema": "mini.app/v1",
            "id": id,
            "name": "Bench App",
            "version": version,
            "publisher": { "id": "dev.bench", "name": "Bench" },
            "entry": { "ui": "ui/index.html" },
            "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }]
        });
        zip.start_file("manifest.json", opts).unwrap();
        zip.write_all(manifest.to_string().as_bytes()).unwrap();

        zip.start_file("ui/index.html", opts).unwrap();
        zip.write_all(
            b"<!doctype html><html><head><link rel=\"stylesheet\" href=\"/shared/v1/kit.css\"></head><body><script type=\"module\" src=\"./assets/main-abc123.js\"></script></body></html>",
        )
        .unwrap();

        zip.start_file("ui/assets/main-abc123.js", opts).unwrap();
        let js_payload = "export const hello = () => '".to_string() + &"a".repeat(32 * 1024) + "';";
        zip.write_all(js_payload.as_bytes()).unwrap();
        zip.finish().unwrap();
    }
    buf.into_inner()
}

/// The host with the bench app installed, and what the first look at kit.css and the app's page answered.
struct Delivery {
    host: mini_host::RunningHost,
    client: reqwest::Client,
    kit_url: String,
    kit_ce: String,
    kit_cc: String,
    kit_bytes: usize,
    entry1: String,
    grant_reused: bool,
    html_cc: String,
    html_csp: String,
    html_link: String,
}

fn header(resp: &reqwest::Response, name: &str) -> String {
    resp.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string()
}

/// Boots a host, fetches `/shared/v1/kit.css` once, installs the bench app through the real API, asks for its token
/// twice and fetches its page once.
async fn deliver(dir: &std::path::Path) -> Delivery {
    let host = HostBuilder::new(dir.join("profile"))
        .memory_keystore()
        .port(0)
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();

    let client = raw_client();
    let kit_url = format!("{}/shared/v1/kit.css", host.url());
    let resp = client.get(&kit_url).header("accept-encoding", "gzip").send().await.unwrap();
    assert_eq!(resp.status().as_u16(), 200);
    let kit_ce = match header(&resp, "content-encoding") {
        ce if ce.is_empty() => "none".to_string(),
        ce => ce,
    };
    let kit_cc = header(&resp, "cache-control");
    let kit_bytes = resp.bytes().await.unwrap().len();

    let pkg_path = dir.join("bench.minipkg");
    std::fs::write(&pkg_path, make_minipkg_zip("dev.bench.app", "1.0.0")).unwrap();
    let auth = format!("Bearer {}", host.shell_token);
    let install_resp = client
        .post(format!("{}/api/v1/apps/install", host.url()))
        .header("authorization", &auth)
        .json(&json!({ "source": { "kind": "file", "path": pkg_path.to_string_lossy() }, "scope": { "kind": "user" } }))
        .send()
        .await
        .unwrap();
    assert_eq!(install_resp.status().as_u16(), 200, "{}", install_resp.text().await.unwrap());

    let token_url = format!("{}/api/v1/apps/dev.bench.app/token", host.url());
    let mut entries = Vec::new();
    for _ in 0..2 {
        let r: Value = client.post(&token_url).header("authorization", &auth).json(&json!({})).send().await.unwrap().json().await.unwrap();
        entries.push(r["entryUrl"].as_str().unwrap_or("").to_string());
    }
    let grant_reused = !entries[0].is_empty() && entries[0] == entries[1];
    let entry1 = entries.swap_remove(0);

    let html_resp = client.get(format!("{}{entry1}", host.url())).send().await.unwrap();
    assert_eq!(html_resp.status().as_u16(), 200);
    let html_cc = header(&html_resp, "cache-control");
    let html_csp = header(&html_resp, "content-security-policy");
    let html_link = header(&html_resp, "link");
    let _ = html_resp.bytes().await.unwrap();

    Delivery { host, client, kit_url, kit_ce, kit_cc, kit_bytes, entry1, grant_reused, html_cc, html_csp, html_link }
}

fn csp_allows_shared_css(csp: &str) -> bool {
    csp.contains("style-src") && csp.contains("/shared/v1/kit.css")
}

/// Permanent regression guards for the common app delivery pipeline. No clock: these hold or not whatever the machine.
#[tokio::test]
async fn app_pages_and_the_shared_kit_css_carry_their_delivery_headers() {
    let dir = tempfile::tempdir().unwrap();
    let d = deliver(dir.path()).await;

    assert_eq!(d.kit_ce, "gzip", "/shared/v1/kit.css must be served pre-compressed with gzip");
    assert!(d.kit_bytes < 32_768, "/shared/v1/kit.css gzipped size regressed: {}B", d.kit_bytes);
    assert_eq!(
        d.html_cc, "public, max-age=31536000, immutable",
        "content-addressed version~sha256 app HTML must be immutable"
    );
    assert!(
        d.html_link.contains("/shared/v1/kit.css") && d.html_link.contains("GoogleSans-Variable-Latin.woff2"),
        "app HTML must emit HTTP Link preload headers for shared kit.css and primary font: {}",
        d.html_link
    );
    assert!(
        csp_allows_shared_css(&d.html_csp),
        "app CSP style-src must explicitly allow /shared/v1/kit.css: {}",
        d.html_csp
    );
    // The page's own module is served beside it under the same grant.
    let js_url = format!("{}{}", d.host.url(), d.entry1.replace("ui/index.html", "ui/assets/main-abc123.js"));
    let js = d.client.get(&js_url).send().await.unwrap();
    assert_eq!(js.status().as_u16(), 200, "{js_url}");

    d.host.stop().await.unwrap();
}

/// Timings of the delivery pipeline: `kv_get_many` on 50 keys, repeat kit.css fetches and repeat 32 KB asset fetches.
/// Wall-clock, so not part of the normal suite; the headers it relies on are checked by
/// `app_pages_and_the_shared_kit_css_carry_their_delivery_headers`.
#[tokio::test]
#[ignore = "bench: cargo test -p mini-host --release --test integration app_delivery_bench::bench_kv_get_many_and_shared_kit_css -- --ignored --nocapture"]
async fn bench_kv_get_many_and_shared_kit_css() {
    let dir = tempfile::tempdir().unwrap();

    // 1) Benchmark mini_store::Store::kv_get_many on 50 keys across 200 iterations
    let store = mini_store::Store::open(&dir.path().join("bench.db")).unwrap();
    let ns = "app:dev.bench.notes:ws:local:main";
    let mut keys = Vec::with_capacity(50);
    for i in 0..50 {
        let k = format!("note:{i:03}");
        store
            .kv_set(ns, &k, &json!({ "id": i, "title": format!("Note {i}"), "body": "hello world ".repeat(8) }))
            .unwrap();
        keys.push(k);
    }
    let _ = store.kv_get_many(ns, &keys).unwrap();
    let rounds = 200;
    let t0 = Instant::now();
    for _ in 0..rounds {
        let map = store.kv_get_many(ns, &keys).unwrap();
        assert_eq!(map.len(), 50);
    }
    let kv_ms = t0.elapsed().as_secs_f64() * 1e3 / rounds as f64;

    // 2) Boot host and benchmark GET /shared/v1/kit.css + repeat app opens + asset serving
    let d = deliver(dir.path()).await;
    let client = &d.client;
    let kit_rounds = 100;
    let t1 = Instant::now();
    for _ in 0..kit_rounds {
        let r = client.get(&d.kit_url).header("accept-encoding", "gzip").send().await.unwrap();
        let _ = r.bytes().await.unwrap();
    }
    let kit_ms = t1.elapsed().as_secs_f64() * 1e3 / kit_rounds as f64;

    // 3) Asset serving under the app's grant entry
    let js_url = format!("{}{}", d.host.url(), d.entry1.replace("ui/index.html", "ui/assets/main-abc123.js"));
    let _ = client.get(&js_url).send().await.unwrap().bytes().await.unwrap();
    let asset_rounds = 100;
    let t2 = Instant::now();
    for _ in 0..asset_rounds {
        let r = client.get(&js_url).send().await.unwrap();
        assert_eq!(r.status().as_u16(), 200);
        let _ = r.bytes().await.unwrap();
    }
    let asset_ms = t2.elapsed().as_secs_f64() * 1e3 / asset_rounds as f64;

    println!(
        "[BENCH rust.delivery] kv_get_many_50={kv_ms:.3}ms kit_css={}B (ce={}, cc='{}', avg={kit_ms:.3}ms) grant_reused={} html_cc='{}' csp_shared_css={} asset_32k_avg={asset_ms:.3}ms",
        d.kit_bytes,
        d.kit_ce,
        d.kit_cc,
        d.grant_reused,
        d.html_cc,
        csp_allows_shared_css(&d.html_csp),
    );

    d.host.stop().await.unwrap();
}
