//! `palette.quicklinks` (PARITY § 5.12, P5) through `PUT /api/v1/settings`: a good list is stored, a bad one is refused
//! and nothing in that body is stored, flat or nested under `palette`.
use mini_host::HostBuilder;
use serde_json::{json, Value};

#[tokio::test]
async fn quicklinks_setting_is_checked_on_write() {
    let profile = tempfile::tempdir().unwrap();
    let keys = mini_host::seal::osstore::MemoryKeyStore::new();
    let client = reqwest::Client::new();
    let host = HostBuilder::new(profile.path()).os_keystore(keys).port(0).build().unwrap().serve().await.unwrap();
    let url = format!("{}/api/v1/settings", host.url());
    let put = |body: Value| client.put(&url).bearer_auth(&host.shell_token).json(&body).send();

    let good = json!([{ "title": "Docs", "url": "https://docs.example.com/?q={query}" }]);
    let res = put(json!({ "palette.quicklinks": good })).await.unwrap();
    assert!(res.status().is_success(), "{}", res.status());
    let settings: Value = res.json().await.unwrap();
    assert_eq!(settings["palette.quicklinks"], good);

    for bad in [
        json!({ "palette.quicklinks": [{ "title": "x", "url": "javascript:alert(1)" }], "theme": "dark" }),
        json!({ "palette": { "quicklinks": [{ "title": "x", "url": "file:///etc/passwd" }] } }),
        json!({ "palette.quicklinks": "https://example.com" }),
    ] {
        let res = put(bad.clone()).await.unwrap();
        assert_eq!(res.status().as_u16(), 400, "{bad}");
        let body: Value = res.json().await.unwrap();
        assert_eq!(body["error"]["code"], "invalid_input", "{body}");
    }
    let settings: Value = client.get(&url).bearer_auth(&host.shell_token).send().await.unwrap().json().await.unwrap();
    assert_eq!(settings["palette.quicklinks"], good);
    assert_eq!(settings["theme"], "system");
    assert!(settings.get("palette").is_none());

    // `null` deletes the list.
    put(json!({ "palette.quicklinks": null })).await.unwrap().error_for_status().unwrap();
    let settings: Value = client.get(&url).bearer_auth(&host.shell_token).send().await.unwrap().json().await.unwrap();
    assert!(settings.get("palette.quicklinks").is_none());
    host.stop().await.unwrap();
}
