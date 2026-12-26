use super::*;
use axum::body::{to_bytes, Body};
use axum::{http::Request, Router};
use mini_caps::model::{self, policy as model_policy};
use mini_contract::{CapCall, CapOutput, Capability, InstalledApp, Scope, ScopeKind};
use tower::ServiceExt;

async fn request(router: &Router, method: &str, path: &str, token: &str, body: Value, status: u16) -> Value {
    let req = Request::builder()
        .method(method)
        .uri(format!("/portal/v1{path}"))
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let res = router.clone().oneshot(req).await.unwrap();
    let code = res.status();
    let json: Value = serde_json::from_slice(&to_bytes(res.into_body(), usize::MAX).await.unwrap()).unwrap();
    assert_eq!(code.as_u16(), status, "{method} {path}: {json}");
    json
}

fn model_message(policy: &Value) -> String {
    let args = json!({"messages": [{"role": "user", "content": "deploy password=hunter2hunter2 please"}]});
    let mut prompt = model::wire::Request::parse(&args).unwrap();
    if model_policy::block_secrets(policy) {
        model_policy::scrub_request(&mut prompt);
    }
    model::wire::ollama_body(&prompt, "second", None)["messages"][0]["content"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn fixture_c_ac4_effective_policy_readers() {
    let dir = tempfile::tempdir().unwrap();
    let portal = mini_portal::open_state(&dir.path().join("portal"), None, Some(false)).unwrap();
    let code = portal.store.write(|tx| mini_portal::setup_code::issue(tx)).await.unwrap();
    let router = mini_portal::http::router(portal.clone());
    let session = request(&router, "POST", "/auth/register", "", json!({
        "name":"Admin", "email":"admin@ac4.test", "password":"correct horse", "setupCode":code
    }), 200).await;
    let admin = session["token"].as_str().unwrap();
    let created = request(&router, "POST", "/orgs", admin, json!({"name":"AC4"}), 200).await;
    let org = created["org"]["id"].as_str().unwrap();
    let base = format!("/orgs/{org}");
    let host = crate::HostBuilder::new(dir.path().join("host")).memory_keystore().build().unwrap();
    let state = &host.state;
    let ctx = Context { account: Some("acct".into()), org: Some(org.into()), workspace: "acct/ws".into(), ..Default::default() };
    state.store.active_set(&ctx).unwrap();
    let mut manifest = crate::dispatch::blank_manifest();
    manifest.id = "test.policy".into();
    manifest.actions.push(serde_json::from_value(json!({
        "id":"policy.visit.v1", "title":"Visit", "sideEffect":"local", "handler":"worker",
        "input":{"type":"object","properties":{"url":{"type":"string"}}}
    })).unwrap());
    state.store.app_upsert(&InstalledApp {
        id: manifest.id.clone(), manifest: manifest.into(), version: "1.0.0".into(),
        scope: Scope { kind: ScopeKind::User, id: None },
        enabled: true, required: false, source: "local".into(), sha256: String::new(), installed_at: 0, dir: Default::default(),
    }).unwrap();
    host.env().kv_set("core:models", "providers", &json!([{"id":"local","kind":"ollama","models":["first","second"]}])).unwrap();

    assert_eq!(model_message(&host.env().org_policy(&ctx)), "deploy password=hunter2hunter2 please");

    // The same published rows a connected host caches, including the five stored-only fields.
    for stored_only in [false, true] {
        let areas = json!({
            "agent":{"domains":["shop.example"]},
            "models":{"defaultModel":"second"},
            "data":{"auditRetentionDays":35,"blockSecretsInPrompts":true,"allowExport":stored_only,"syncEnabled":stored_only,
                    "defaultSnapshotRetentionDays":2,"maxSnapshotRetentionDays":4},
            "devices":{"approval":"manual","blockAfterDays":if stored_only {30} else {0},"requireEncryption":stored_only},
            "browser":{"allowExtensions":stored_only},
            "publishing":{"publishRequires":"developer","approverCanApproveOrg":true}
        });
        for (area, value) in areas.as_object().unwrap() {
            let path = format!("{base}/policies/{area}");
            request(&router, "PUT", &path, admin, value.clone(), 200).await;
            request(&router, "POST", &format!("{path}/publish"), admin, json!({}), 200).await;
        }
        let policy = request(&router, "GET", &format!("{base}/policy"), admin, Value::Null, 200).await;
        orgdata::put(state, "acct", org, orgdata::OrgEntry { policies: policy["policies"].as_object().unwrap().clone(), ..Default::default() });
        let domains = agent_domains(&effective(state, &ctx)).unwrap();
        assert!(domains.allows("https://shop.example/").is_ok());
        assert!(domains.allows("https://other.example/").is_err());
        let visit = serde_json::from_value(json!({"action":"policy.visit.v1","input":{"url":"https://other.example/"}})).unwrap();
        let actor = Actor::Agent { app_id: "test.policy".into(), run_id: "run".into() };
        let verdict = json!(crate::dispatch::invoke(state, actor, visit).await.unwrap());
        assert_eq!(verdict["error"]["detail"]["policy"], "agent.domains", "{verdict}");
        assert_eq!(crate::retention::days_of(state, "audit"), 35);
        let message = model_message(&host.env().org_policy(&ctx));
        assert!(message.contains(model_policy::SECRET_MARK) && !message.contains("hunter2hunter2"), "{message}");
        let result = model::ModelCap::default().call(CapCall {
            actor: Actor::User, app_id: None, context: ctx.clone(), env: host.env(),
            op: "models".into(), args: json!({}), constraints: Value::Null,
        }).await.unwrap();
        let CapOutput::Json(catalog) = result else { panic!("expected model catalog") };
        let defaults: Vec<_> = catalog["models"].as_array().unwrap().iter().filter(|m| m["default"] == true).map(|m| &m["id"]).collect();
        assert_eq!(defaults, [&json!("second")]);
    }

    use mini_portal::perm::{allowed, org_policy, Perm, Roles, TargetKind};
    use mini_portal::model::OrgRole;
    let org_id = org.to_owned();
    let policy = portal.store.read(move |tx| org_policy(tx, &org_id)).await.unwrap();
    let member = Roles { org: Some(OrgRole::Member), target: TargetKind::Org, policy, ..Default::default() };
    assert!(!allowed(&member, Perm::Publish));
    assert!(allowed(&Roles { org: Some(OrgRole::Approver), ..member }, Perm::Approve));

    let login = request(&router, "POST", "/auth/login", "", json!({
        "email":"admin@ac4.test","password":"correct horse","device":{"name":"New laptop","os":"linux","miniVersion":"1.0.0"}
    }), 200).await;
    assert_eq!(login["device"]["status"], "pending");
    let token = login["token"].as_str().unwrap();
    let id = login["device"]["id"].as_str().unwrap();
    let action = format!("{base}/workspaces");
    let body = json!({"name":"Engineering"});
    assert_eq!(request(&router, "POST", &action, token, body.clone(), 403).await["error"]["detail"]["code"], "device_pending");
    request(&router, "POST", &format!("{base}/devices/{id}/approve"), admin, json!({}), 200).await;
    request(&router, "POST", &action, token, body, 200).await;

    let snapshots = format!("{base}/snapshots");
    let mut snapshot = json!({"title":"Policy check","kind":"note","content":"hello"});
    let made = request(&router, "POST", &snapshots, token, snapshot.clone(), 200).await;
    let row = &made["snapshot"];
    assert_eq!(row["expiresAt"].as_i64().unwrap() - row["createdAt"].as_i64().unwrap(), 2 * crate::retention::DAY_MS);
    snapshot["ttlSec"] = json!(5 * 86400);
    request(&router, "POST", &snapshots, token, snapshot, 400).await;

    // With both limits published, each class’s hold wins over its cap.
    for (kind, expected) in [("maxDays", 17), ("minDays", 41)] {
        let mut data = json!({"auditRetentionDays":35});
        for (class, _) in crate::retention::CLASSES {
            data[format!("retention.{class}.maxDays")] = json!(17);
            data[format!("retention.{class}.{kind}")] = json!(expected);
        }
        orgdata::put(state, "acct", org, orgdata::OrgEntry {
            policies: json!({"data":{"json":data}}).as_object().unwrap().clone(), ..Default::default()
        });
        for (class, _) in crate::retention::CLASSES {
            assert_eq!(crate::retention::days_of(state, class), expected, "{class}.{kind}");
        }
    }
}
