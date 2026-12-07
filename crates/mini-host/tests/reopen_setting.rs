use mini_host::HostBuilder;
use serde_json::{json, Value};

#[tokio::test]
async fn reopen_setting_defaults_on_and_survives_restart() {
    let profile = tempfile::tempdir().unwrap();
    let keys = mini_host::seal::osstore::MemoryKeyStore::new();
    let client = reqwest::Client::new();
    let key = "general.reopenWindowsAndTabs";
    for expected in [true, false] {
        let host = HostBuilder::new(profile.path()).os_keystore(keys.clone()).port(0).build().unwrap().serve().await.unwrap();
        let url = format!("{}/api/v1/settings", host.url());
        let settings: Value = client.get(&url).bearer_auth(&host.shell_token).send().await.unwrap().error_for_status().unwrap().json().await.unwrap();
        assert_eq!(settings[key], expected);
        assert_eq!(host.reopen_windows_and_tabs(), expected);
        if expected {
            client.put(&url).bearer_auth(&host.shell_token).json(&json!({(key): false})).send().await.unwrap().error_for_status().unwrap();
        }
        host.stop().await.unwrap();
    }
}
