use mini_host::apps::{is_bundled_package, local_package_bytes, parse_package, InstallOptions};

#[test]
fn express_option_is_explicit_and_bundled_package_is_identified_by_hash() {
    let default: InstallOptions = serde_json::from_str("{}").unwrap();
    let express: InstallOptions = serde_json::from_str(r#"{"trustFirstParty":true}"#).unwrap();
    assert!(!default.trust_first_party);
    assert!(express.trust_first_party);
    let package = parse_package(local_package_bytes("dev.mini.notes").unwrap()).unwrap();
    assert!(is_bundled_package(&package.sha256));
    assert!(!is_bundled_package(&"0".repeat(64)));
}

async fn call(method: &str, url: String, token: &str, body: Option<serde_json::Value>) -> (u16, serde_json::Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(std::time::Duration::from_secs(30))).build().into();
        let mut resp = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &token).call().unwrap(),
            _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(serde_json::to_vec(&body.unwrap_or_default()).unwrap()).unwrap(),
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(serde_json::Value::String(text)))
    })
    .await
    .unwrap()
}

/// CHANGE_REQUESTS P32-1: the bundled Reader asks for and gets `portal.api` exactly as the bundled Browser does (a review
/// that lists it on a plain install, a grant with no review on the express first-party install), and the bundled Portal
/// app's `open.review` intent reaches Reader's main view with the review reference as its params.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bundled_reader_gets_portal_api_like_browser_and_opens_reviews_from_portal() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let host = mini_host::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    let url = |p: &str| format!("{}{p}", host.url());
    let install = |id: &str, express: bool| json!({"source": {"kind": "catalog", "from": "local", "packageId": id}, "scope": {"kind": "user"}, "trustFirstParty": express});

    for id in ["dev.mini.browser", "dev.mini.reader"] {
        let (st, r) = call("POST", url("/api/v1/apps/install"), &shell, Some(install(id, false))).await;
        assert_eq!(st, 200, "{r}");
        assert_eq!(r["status"], "review", "{id}: a plain install asks first: {r}");
        let line = r["review"]["capabilities"].as_array().unwrap().iter().find(|c| c["id"] == "portal.api").cloned();
        assert_eq!(line.map(|l| l["autoGranted"].clone()), Some(json!(false)), "{id} lists portal.api on its review: {r}");
    }
    let mut granted = Vec::new();
    for id in ["dev.mini.browser", "dev.mini.reader", "dev.mini.portal"] {
        let (st, r) = call("POST", url("/api/v1/apps/install"), &shell, Some(install(id, true))).await;
        assert_eq!(st, 200, "{r}");
        assert_eq!(r["status"], "installed", "{id}: the express install of a bundled app asks nothing: {r}");
        let (st, grants) = call("GET", url(&format!("/api/v1/grants?app={id}")), &shell, None).await;
        assert_eq!(st, 200, "{grants}");
        let g = grants.as_array().unwrap().iter().find(|g| g["capability"] == "portal.api").cloned().unwrap_or_else(|| panic!("{id} has no portal.api grant: {grants}"));
        granted.push((g["decision"].clone(), g["grantedBy"].clone(), g["scope"].clone()));
    }
    assert_eq!(granted[0].0, json!("allow"), "{granted:?}");
    assert_eq!(granted[0], granted[1], "Reader's portal.api grant is the same as Browser's");

    let (st, r) = call("GET", url("/api/v1/intents?intent=open.review&context=current"), &shell, None).await;
    assert_eq!(st, 200, "{r}");
    let ids: Vec<&str> = r["handlers"].as_array().unwrap().iter().filter_map(|h| h["id"].as_str()).collect();
    assert_eq!(ids, ["dev.mini.reader/view:main"], "{r}");
    let data = json!({"review": {"reviewId": "drv_1", "revision": 2, "page": 3, "quote": "a passage"}});
    let deliver = json!({"from": "dev.mini.portal", "intent": "open.review", "data": data, "handler": "dev.mini.reader/view:main"});
    let (st, r) = call("POST", url("/api/v1/intents/deliver"), &shell, Some(deliver)).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["status"], "opened", "{r}");
    assert_eq!(r["view"]["viewId"], "main");
    assert_eq!(r["view"]["params"], json!({"intent": "open.review", "data": data, "from": "dev.mini.portal"}));
    assert_eq!(r["view"]["by"], json!({"kind": "app", "appId": "dev.mini.portal"}));
}
