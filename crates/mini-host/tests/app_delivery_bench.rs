//! Cross-app delivery, caching, grant stability, and store KV batch benchmark.
//! Run: `cargo test -p mini-host --test app_delivery_bench -- --nocapture`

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

#[tokio::test]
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
    let host = HostBuilder::new(dir.path().join("profile"))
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
    let resp = client
        .get(&kit_url)
        .header("accept-encoding", "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status().as_u16(), 200);
    let kit_ce = resp
        .headers()
        .get("content-encoding")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("none")
        .to_string();
    let kit_cc = resp
        .headers()
        .get("cache-control")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let kit_bytes = resp.bytes().await.unwrap().len();

    let kit_rounds = 100;
    let t1 = Instant::now();
    for _ in 0..kit_rounds {
        let r = client
            .get(&kit_url)
            .header("accept-encoding", "gzip")
            .send()
            .await
            .unwrap();
        let _ = r.bytes().await.unwrap();
    }
    let kit_ms = t1.elapsed().as_secs_f64() * 1e3 / kit_rounds as f64;

    // 3) Install package via real API and test repeat app token entryUrl stability + asset serving
    let pkg_path = dir.path().join("bench.minipkg");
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
    let r1: Value = client
        .post(&token_url)
        .header("authorization", &auth)
        .json(&json!({}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let r2: Value = client
        .post(&token_url)
        .header("authorization", &auth)
        .json(&json!({}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let entry1 = r1["entryUrl"].as_str().unwrap_or("");
    let entry2 = r2["entryUrl"].as_str().unwrap_or("");
    let grant_reused = !entry1.is_empty() && entry1 == entry2;

    let html_resp = client
        .get(format!("{}{entry1}", host.url()))
        .send()
        .await
        .unwrap();
    assert_eq!(html_resp.status().as_u16(), 200);
    let html_cc = html_resp
        .headers()
        .get("cache-control")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let html_csp = html_resp
        .headers()
        .get("content-security-policy")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let html_link = html_resp
        .headers()
        .get("link")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let csp_allows_shared_css = html_csp.contains("style-src") && html_csp.contains("/shared/v1/kit.css");
    let _ = html_resp.bytes().await.unwrap();

    // Permanent performance regression guards for common app delivery pipeline:
    assert_eq!(kit_ce, "gzip", "/shared/v1/kit.css must be served pre-compressed with gzip");
    assert!(kit_bytes < 32_768, "/shared/v1/kit.css gzipped size regressed: {kit_bytes}B");
    assert_eq!(
        html_cc, "public, max-age=31536000, immutable",
        "content-addressed version~sha256 app HTML must be immutable"
    );
    assert!(
        html_link.contains("/shared/v1/kit.css") && html_link.contains("GoogleSans-Variable-Latin.woff2"),
        "app HTML must emit HTTP Link preload headers for shared kit.css and primary font: {html_link}"
    );
    assert!(
        csp_allows_shared_css,
        "app CSP style-src must explicitly allow /shared/v1/kit.css: {html_csp}"
    );

    let js_url = format!(
        "{}{}",
        host.url(),
        entry1.replace("ui/index.html", "ui/assets/main-abc123.js")
    );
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
        "[BENCH rust.delivery] kv_get_many_50={kv_ms:.3}ms kit_css={kit_bytes}B (ce={kit_ce}, cc='{kit_cc}', avg={kit_ms:.3}ms) grant_reused={grant_reused} html_cc='{html_cc}' csp_shared_css={csp_allows_shared_css} asset_32k_avg={asset_ms:.3}ms"
    );

    host.stop().await.unwrap();
}
