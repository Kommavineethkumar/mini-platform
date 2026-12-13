//! Wave 6 baseline & regression benchmark for Web (non-relayed) & API HTTP compression,
//! ETag/304 caching, and wire-byte efficiency.

use mini_host::HostBuilder;
use std::time::Instant;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn wave6_web_http_compression_and_caching_bench() {
    let tmp = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(tmp.path().join("profile"))
        .memory_keystore()
        .port(0)
        .ui_dir(None)
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let base = host.url();
    let auth = format!("Bearer {}", host.shell_token);
    // Disable reqwest automatic decompression so we measure exact wire bytes and Content-Encoding header!
    let client = reqwest::Client::builder().no_gzip().no_brotli().no_deflate().build().unwrap();

    // 1. GET /api/v1/bootstrap with Accept-Encoding: gzip
    let t0 = Instant::now();
    let r_boot = client
        .get(format!("{base}/api/v1/bootstrap?apps=slim"))
        .header("authorization", &auth)
        .header("accept-encoding", "gzip")
        .send()
        .await
        .unwrap();
    assert!(r_boot.status().is_success());
    let boot_ce = r_boot
        .headers()
        .get("content-encoding")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("none")
        .to_string();
    let boot_bytes = r_boot.bytes().await.unwrap().len();
    let boot_ms = t0.elapsed().as_secs_f64() * 1000.0;

    // 2. GET /api/v1/catalog?context=current&local=1 with Accept-Encoding: gzip (cold fill + warm pre-gzipped hit + 304)
    let t1 = Instant::now();
    let r_cat = client
        .get(format!("{base}/api/v1/catalog?context=current&local=1"))
        .header("authorization", &auth)
        .header("accept-encoding", "gzip")
        .send()
        .await
        .unwrap();
    assert!(r_cat.status().is_success());
    let cat_ce = r_cat
        .headers()
        .get("content-encoding")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("none")
        .to_string();
    let cat_etag = r_cat
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let cat_bytes = r_cat.bytes().await.unwrap().len();
    let cat_cold_ms = t1.elapsed().as_secs_f64() * 1000.0;

    // Warm pre-gzipped catalog hit (10x loop to measure steady-state latency)
    let t_warm = Instant::now();
    for _ in 0..10 {
        let r = client
            .get(format!("{base}/api/v1/catalog?context=current&local=1"))
            .header("authorization", &auth)
            .header("accept-encoding", "gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(r.status().as_u16(), 200);
        assert_eq!(r.headers().get("content-encoding").and_then(|v| v.to_str().ok()), Some("gzip"));
        let b = r.bytes().await.unwrap();
        assert_eq!(b.len(), cat_bytes);
    }
    let cat_warm_us = (t_warm.elapsed().as_secs_f64() * 1_000_000.0) / 10.0;

    // Conditional ETag 304 fast path on catalog (10x loop)
    assert!(!cat_etag.is_empty(), "cached catalog must emit ETag");
    let t_304 = Instant::now();
    for _ in 0..10 {
        let r = client
            .get(format!("{base}/api/v1/catalog?context=current&local=1"))
            .header("authorization", &auth)
            .header("accept-encoding", "gzip")
            .header("if-none-match", &cat_etag)
            .send()
            .await
            .unwrap();
        assert_eq!(r.status().as_u16(), 304);
        assert_eq!(r.bytes().await.unwrap().len(), 0);
    }
    let cat_304_us = (t_304.elapsed().as_secs_f64() * 1_000_000.0) / 10.0;

    // 3. GET /licenses/third-party-licenses.json (pre-gzipped + ETag 304)
    let t_lic = Instant::now();
    let r_lic = client
        .get(format!("{base}/licenses/third-party-licenses.json"))
        .header("accept-encoding", "gzip")
        .send()
        .await
        .unwrap();
    let lic_status = r_lic.status().as_u16();
    let lic_ce = r_lic
        .headers()
        .get("content-encoding")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("none")
        .to_string();
    let lic_etag = r_lic
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let lic_bytes = r_lic.bytes().await.unwrap().len();
    let lic_us = t_lic.elapsed().as_secs_f64() * 1_000_000.0;
    assert!(!lic_etag.is_empty(), "licenses must emit ETag");
    let r_lic_304 = client
        .get(format!("{base}/licenses/third-party-licenses.json"))
        .header("accept-encoding", "gzip")
        .header("if-none-match", &lic_etag)
        .send()
        .await
        .unwrap();
    assert_eq!(r_lic_304.status().as_u16(), 304);
    assert_eq!(r_lic_304.bytes().await.unwrap().len(), 0);

    // 4. GET /shared/v1/kit.css (pre-gzipped + ETag 304)
    let r_kit = client
        .get(format!("{base}/shared/v1/kit.css"))
        .header("accept-encoding", "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r_kit.status().as_u16(), 200);
    let kit_ce = r_kit.headers().get("content-encoding").and_then(|v| v.to_str().ok()).unwrap_or("none").to_string();
    let kit_etag = r_kit.headers().get("etag").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let kit_bytes = r_kit.bytes().await.unwrap().len();
    let r_kit_304 = client
        .get(format!("{base}/shared/v1/kit.css"))
        .header("accept-encoding", "gzip")
        .header("if-none-match", &kit_etag)
        .send()
        .await
        .unwrap();
    assert_eq!(r_kit_304.status().as_u16(), 304);

    println!(
        "[WAVE6 GUARD web/HTTP] bootstrap={boot_bytes}B (ce={boot_ce}, {boot_ms:.2}ms) | catalog cold={cat_cold_ms:.2}ms warm_gz={cat_warm_us:.0}us ({cat_bytes}B, ce={cat_ce}) 304={cat_304_us:.0}us | licenses={lic_bytes}B (st={lic_status}, ce={lic_ce}, {lic_us:.0}us) + 304 | kit.css={kit_bytes}B (ce={kit_ce}) + 304"
    );

    // Permanent regression assertions:
    assert_eq!(boot_ce, "gzip", "bootstrap JSON must be gzip-compressed for gzip-capable clients");
    assert_eq!(cat_ce, "gzip", "catalog JSON must be pre-gzipped");
    assert!(cat_bytes < 160_000, "catalog gzipped bytes regressed: {cat_bytes}B (raw was ~371KB)");
    assert_eq!(lic_status, 200);
    assert_eq!(lic_ce, "gzip", "third-party-licenses.json must be served pre-gzipped");
    assert!(lic_bytes < 90_000, "licenses gzipped bytes regressed: {lic_bytes}B (raw was ~323KB)");
    assert_eq!(kit_ce, "gzip", "shared kit.css must be served pre-gzipped");
}
