use crate::common;
use common::{crew, start, world};
use mini_contract::now_ms;
use mini_portal::service::hmac_sha256;
use serde_json::json;

#[test]
fn project_health_checkins_and_summary_stay_aligned() {
    let p = start();
    let c = crew(&p);
    let created = p.ok(p.post(
        &format!("/workspaces/{}/projects", c.w.eng),
        &c.w.op,
        json!({"name":"Health override","health":"at_risk"}),
    ));
    assert_eq!(created["project"]["health"], "at_risk");
    let project = format!("/projects/{}", c.w.project);
    let updated = p.ok(p.patch(&project, &c.w.op, json!({"health":"off_track"})));
    assert_eq!(updated["project"]["health"], "off_track");
    assert_eq!(
        p.post(
            &format!("{project}/updates"),
            &c.rahul,
            json!({"health":"at_risk","body":"Check-in"})
        )
        .0,
        201
    );
    let summary = p.ok(p.get(&format!("{project}/summary"), &c.rahul))["summary"].clone();
    assert_eq!(summary["effectiveHealth"], "at_risk");
    assert_eq!(summary["project"]["health"], "at_risk");
    assert_eq!(
        p.post(
            &format!("{project}/updates"),
            &c.rahul,
            json!({"health":"on_track","syncProjectHealth":false,"body":"Historical check-in"})
        )
        .0,
        201
    );
    assert_eq!(
        p.ok(p.get(&project, &c.rahul))["project"]["health"],
        "at_risk"
    );
    p.ok(p.patch(&project, &c.w.op, json!({"health":null})));
    assert_eq!(
        p.ok(p.get(&format!("{project}/summary"), &c.rahul))["summary"]["effectiveHealth"],
        "on_track"
    );
}

#[test]
fn scoped_skills_override_nearer_scope_and_keep_org_api_compatible() {
    let p = start();
    let c = crew(&p);
    let org_skills = format!("/orgs/{}/skills", c.w.org);
    p.ok(p.post(&org_skills, &c.w.op, json!({"name":"release","body":"org"})));
    p.ok(p.post(
        &format!("/workspaces/{}/skills", c.w.eng),
        &c.priya,
        json!({"name":"release","body":"workspace"}),
    ));
    p.ok(p.post(
        &format!("/workspaces/{}/skills", c.w.eng),
        &c.priya,
        json!({"name":"release","body":"workspace v2"}),
    ));
    p.ok(p.post(
        &format!("/projects/{}/skills", c.w.project),
        &c.w.op,
        json!({"name":"release","body":"project"}),
    ));
    let legacy = p.ok(p.get(&org_skills, &c.rahul));
    assert_eq!(legacy["skills"][0]["body"], "org");
    assert!(legacy["skills"][0].get("scopeKind").is_none());
    let merged = p.ok(p.get(
        &format!("{org_skills}?workspace={}&project={}", c.w.eng, c.w.project),
        &c.rahul,
    ));
    assert_eq!(merged["skills"][0]["body"], "project");
    assert_eq!(merged["skills"][0]["scopeKind"], "project");
    assert_eq!(
        p.ok(p.get(
            &format!("/workspaces/{}/skills/release?version=1", c.w.eng),
            &c.rahul,
        ))["skill"]["body"],
        "workspace"
    );
    let workspace_versions = p.ok(p.get(
        &format!("/workspaces/{}/skills/release/versions", c.w.eng),
        &c.rahul,
    ));
    assert_eq!(workspace_versions["versions"].as_array().unwrap().len(), 2);
    assert!(workspace_versions["versions"][0].get("body").is_none());
    assert_eq!(
        p.ok(p.get(
            &format!("/projects/{}/skills/release?version=1", c.w.project),
            &c.rahul,
        ))["skill"]["body"],
        "project"
    );
    assert_eq!(
        p.ok(p.get(
            &format!("/projects/{}/skills/release/versions", c.w.project),
            &c.rahul,
        ))["versions"][0]["version"],
        1
    );
    assert_eq!(
        p.get(&format!("/projects/{}/skills", c.w.project), &c.rahul)
            .0,
        200
    );
    assert_eq!(
        p.delete(
            &format!("/projects/{}/skills/release", c.w.project),
            &c.rahul
        )
        .0,
        403
    );
}

#[test]
fn somebody_outside_the_org_is_not_told_that_a_task_waits_for_approval() {
    let p = start();
    let c = crew(&p);
    let task = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "Deploy", "risk": "high"})))["task"].clone();
    let (stranger, _) = p.register("who@else.test", "Who", None);
    for decide in ["approve", "reject"] {
        let path = format!("/tasks/{}/{decide}", task["id"].as_str().unwrap());
        let (real, made_up) = (p.post(&path, &stranger, json!({})), p.post(&format!("/tasks/tsk_none/{decide}"), &stranger, json!({})));
        assert_eq!((real.0, &real.1), (404, &made_up.1));
        for colleague in [&c.rahul, &c.lena, &c.outsider] {
            assert_eq!(p.post(&path, colleague, json!({})).0, 403, "a colleague is told who decides");
        }
    }
}

#[test]
fn high_risk_tasks_require_approval_and_edits_invalidate_it() {
    let p = start();
    let c = crew(&p);
    let task = p.ok(p.post(
        &format!("/workspaces/{}/tasks", c.w.eng),
        &c.rahul,
        json!({"title":"Deploy","risk":"high"}),
    ))["task"]
        .clone();
    let id = task["id"].as_str().unwrap();
    assert_eq!(task["risk"], "high");
    assert_eq!(task["approvalStatus"], "pending");
    assert_eq!(
        p.post(
            &format!("/tasks/{id}/approve"),
            &c.rahul,
            json!({"decision":"approve"})
        )
        .0,
        403
    );
    let decided = p.ok(p.post(
        &format!("/tasks/{id}/approve"),
        &c.priya,
        json!({}),
    ));
    assert_eq!(decided["task"]["approvalStatus"], "approved");
    let edited = p.ok(p.patch(
        &format!("/tasks/{id}"),
        &c.rahul,
        json!({"title":"Deploy production"}),
    ));
    assert_eq!(edited["task"]["approvalStatus"], "pending");
    assert!(edited["task"]["approvedBy"].is_null());
    assert!(edited["task"]["approvedAt"].is_null());
    p.ok(p.post(
        &format!("/tasks/{id}/request-approval"),
        &c.rahul,
        json!({"note":"Ready"}),
    ));
    assert_eq!(
        p.ok(p.post(
            &format!("/tasks/{id}/reject"),
            &c.priya,
            json!({})
        ))["task"]["approvalStatus"],
        "rejected"
    );
    p.ok(p.post(
        &format!("/tasks/{id}/request-approval"),
        &c.rahul,
        json!({}),
    ));
    p.ok(p.post(
        &format!("/tasks/{id}/approve"),
        &c.priya,
        json!({"decision":"approve"}),
    ));
    let lowered = p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"risk":"medium"})));
    assert_eq!(lowered["task"]["approvalStatus"], "none");
    assert!(lowered["task"]["approvedBy"].is_null());
}

#[test]
fn snapshot_retention_defaults_and_maximum_are_enforced() {
    let p = start();
    let c = crew(&p);
    let policy = format!("/orgs/{}/policies/data", c.w.org);
    p.ok(p.put(
        &policy,
        &c.w.op,
        json!({"defaultSnapshotRetentionDays":2,"maxSnapshotRetentionDays":4}),
    ));
    p.ok(p.post(
        &format!("/orgs/{}/policies/data/publish", c.w.org),
        &c.w.op,
        json!({}),
    ));
    let before = now_ms();
    let made = p.ok(p.post(
        &format!("/orgs/{}/snapshots", c.w.org),
        &c.rahul,
        json!({"title":"two days","kind":"note","content":"hello"}),
    ));
    let ttl = made["snapshot"]["expiresAt"].as_i64().unwrap()
        - made["snapshot"]["createdAt"].as_i64().unwrap();
    assert!((ttl - 2 * 86_400_000).abs() < 1000);
    assert!(made["snapshot"]["createdAt"].as_i64().unwrap() >= before);
    assert_eq!(
        p.post(
            &format!("/orgs/{}/snapshots", c.w.org),
            &c.rahul,
            json!({"title":"too long","kind":"note","content":"hello","ttlSec":5*86_400})
        )
        .0,
        400
    );
    assert_eq!(
        p.post(
            &format!("/orgs/{}/snapshots", c.w.org),
            &c.rahul,
            json!({"title":"too far","kind":"note","content":"hello","expiresAt":now_ms()+5*86_400_000})
        )
        .0,
        400
    );
    let clamped = p.ok(p.post(
        &format!("/orgs/{}/snapshots", c.w.org),
        &c.rahul,
        json!({"title":"clamped","kind":"note","content":"hello"}),
    ));
    assert!(
        clamped["snapshot"]["expiresAt"].as_i64().unwrap()
            - clamped["snapshot"]["createdAt"].as_i64().unwrap()
            <= 4 * 86_400_000
    );
}

#[test]
fn audit_target_csv_escapes_formulas_and_hmac_matches_rfc_vector() {
    let p = start();
    let c = crew(&p);
    let org_id = c.w.org.clone();
    p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        tx.insert_audit(&mini_portal::model::AuditRow {
            id: "aud_test".into(),
            org_id: Some(org_id),
            actor_user_id: None,
            actor_kind: "system".into(),
            action: "test.csv".into(),
            target_kind: "task".into(),
            target_id: "=1+1".into(),
            detail: json!({"value":"+SUM(A1:A2)"}),
            at: now_ms(),
        })
    }))
    .unwrap();
    let filtered = p.ok(p.get(&format!("/orgs/{}/audit?target=%3D1%2B1", c.w.org), &c.w.op));
    assert_eq!(filtered["audit"][0]["targetId"], "=1+1");
    let response = p
        .agent
        .get(&format!(
            "{}/orgs/{}/audit.csv?target=%3D1%2B1",
            p.base, c.w.org
        ))
        .header("Authorization", &format!("Bearer {}", c.w.op))
        .call()
        .unwrap();
    assert_eq!(response.status().as_u16(), 200);
    let csv = response.into_body().read_to_string().unwrap();
    assert!(csv.contains("'=1+1"));
    assert_eq!(
        hmac_sha256(b"Jefe", b"what do ya want for nothing?"),
        "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
    );
}

#[test]
fn v10_migration_bootstraps_existing_team_board_schema() {
    let p = start();
    let c = crew(&p);
    let task = p.ok(p.post(
        &format!("/workspaces/{}/tasks", c.w.eng),
        &c.rahul,
        json!({"title":"preexisting-style task"}),
    ));
    assert_eq!(task["task"]["risk"], "low");
    assert_eq!(task["task"]["approvalStatus"], "none");
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    let version: i64 = db
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(version, mini_portal::store::sqlite::SCHEMA_VERSION);
}

#[test]
fn webhook_secrets_are_masked_and_test_events_are_signed_and_queued() {
    let p = start();
    let c = crew(&p);
    let base = format!("/orgs/{}/webhooks", c.w.org);
    assert_eq!(p.post(&base, &c.priya, json!({"url":"https://hooks.example.test/mini","events":["task.created"],"secret":"0123456789abcdef"})).0, 403);
    let created = p.ok(p.post(&base, &c.w.op, json!({"url":"HTTPS://hooks.example.test/mini","description":"Mini SIEM","secret":"0123456789abcdef"})));
    let id = created["webhook"]["id"].as_str().unwrap();
    assert_eq!(created["webhook"]["secret"], "0123456789abcdef");
    assert_eq!(created["webhook"]["description"], "Mini SIEM");
    assert_eq!(created["webhook"]["events"][0], "*");
    assert_eq!(
        p.ok(p.get(&base, &c.w.op))["webhooks"][0]["secret"],
        "0123***"
    );
    assert_eq!(
        p.patch(
            &format!("{base}/{id}"),
            &c.w.op,
            json!({"url":"file:///etc/passwd"})
        )
        .0,
        400
    );
    p.ok(p.post(
        &format!("/workspaces/{}/tasks", c.w.eng),
        &c.rahul,
        json!({"title":"Webhook event"}),
    ));
    let queued = p.ok(p.post(&format!("{base}/{id}/test"), &c.w.op, json!({})));
    assert_eq!(queued["delivery"]["status"], "pending");
    let deliveries = p.ok(p.get(&format!("{base}/{id}/deliveries"), &c.w.op))["deliveries"].clone();
    assert!(
        deliveries
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["eventAction"] == "task.created")
    );
    let delivery = deliveries
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["eventAction"] == "webhook.test")
        .unwrap();
    let body = serde_json::to_vec(&delivery["payload"]).unwrap();
    let expected = format!("sha256={}", hmac_sha256(b"0123456789abcdef", &body));
    assert_eq!(delivery["signature"], expected);
    let org_id = c.w.org.clone();
    let mut dispatches = p.rt.block_on(p.portal.as_ref().unwrap().state().store.read(move |tx| {
        mini_portal::service::webhooks::pending_dispatches(tx, &org_id, Some(100))
    })).unwrap();
    let test_dispatch = dispatches
        .drain(..)
        .find(|d| d.delivery.event_action == "webhook.test")
        .unwrap();
    assert_eq!(test_dispatch.url, "HTTPS://hooks.example.test/mini");
    let sent = p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        mini_portal::service::webhooks::record_attempt(tx, test_dispatch, Ok(()))
    })).unwrap();
    assert_eq!(sent["delivery"]["status"], "delivered");
    let after_send = p.ok(p.get(&format!("{base}/{id}/deliveries"), &c.w.op));
    assert_eq!(
        after_send["deliveries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["eventAction"] == "webhook.test")
            .unwrap()["status"],
        "delivered"
    );
    p.ok(p.delete(&format!("{base}/{id}"), &c.w.op));
    assert_eq!(p.get(&base, &c.w.op).1["webhooks"].as_array().unwrap().len(), 0);
}

#[test]
fn workspace_access_review_snapshots_members_and_applies_removal() {
    let p = start();
    let c = crew(&p);
    let path = format!("/orgs/{}/access-reviews", c.w.org);
    let review = p.ok(p.post(
        &path,
        &c.priya,
        json!({"scopeKind":"workspace","scopeId":c.w.eng}),
    ));
    assert_eq!(review["review"]["title"], "Access review");
    assert_eq!(review["review"]["status"], "open");
    let id = review["review"]["id"].as_str().unwrap();
    assert!(
        review["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["user"]["id"] == c.rahul_id)
    );
    let decided = p.ok(p.post(
        &format!("/access-reviews/{id}/items/{}/decide", c.rahul_id),
        &c.priya,
        json!({"decision":"remove","note":"No longer assigned","applyImmediately":true}),
    ));
    assert!(
        decided["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["user"]["id"] == c.rahul_id)
            .unwrap()["decision"]
            == "remove"
    );
    assert_eq!(p.get(&format!("/workspaces/{}", c.w.eng), &c.rahul).0, 404);
    let told = |t: &str, kind: &str| {
        let feed = p.ok(p.get(&format!("/orgs/{}/events?since=0&limit=200", c.w.org), t));
        feed["events"].as_array().unwrap().iter().rev().take(3).any(|e| e["type"] == kind)
    };
    assert!(told(&c.priya, "workspace.members"), "whoever has the member list open reads it again");
    assert!(told(&c.rahul, "org.tree_changed"), "and the person's own Mini drops the workspace");
    // The admin of the workspace has the review open too. Nobody it is about hears that there is one.
    assert!(told(&c.priya, "access_review.changed") && !told(&c.rahul, "access_review.changed"));
    assert_eq!(
        p.ok(p.post(&format!("/access-reviews/{id}/close"), &c.priya, json!({})))["review"]["status"],
        "closed"
    );
}

#[test]
fn access_review_closes_with_removals_and_protects_the_last_owner() {
    let p = start();
    let c = crew(&p);
    let outsider_id = p.ok(p.get("/me", &c.outsider))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let owner_id = p.ok(p.get("/me", &c.w.op))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let base = format!("/orgs/{}/access-reviews", c.w.org);
    let review = p.ok(p.post(
        &base,
        &c.w.op,
        json!({"scopeKind":"workspace","scopeId":c.w.support}),
    ));
    let id = review["review"]["id"].as_str().unwrap();
    p.ok(p.post(
        &format!("/access-reviews/{id}/items/{outsider_id}/decide"),
        &c.w.op,
        json!({"decision":"remove","note":"Access no longer required"}),
    ));
    p.ok(p.post(&format!("/access-reviews/{id}/close"), &c.w.op, json!({})));
    assert_eq!(
        p.get(&format!("/workspaces/{}", c.w.support), &c.outsider)
            .0,
        404
    );

    let org_review = p.ok(p.post(&base, &c.w.op, json!({"scopeKind":"org"})));
    let org_review_id = org_review["review"]["id"].as_str().unwrap();
    assert_eq!(
        p.post(
            &format!("/access-reviews/{org_review_id}/items/{owner_id}/decide"),
            &c.w.op,
            json!({"decision":"remove","note":"Try last owner removal","applyImmediately":true}),
        )
        .0,
        403
    );
    let still_pending = p.ok(p.get(&format!("/access-reviews/{org_review_id}"), &c.w.op));
    assert_eq!(
        still_pending["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["user"]["id"] == owner_id)
            .unwrap()["decision"],
        "pending"
    );
}

#[test]
fn oidc_sso_config_is_not_an_identity_exchange() {
    let p = start();
    let c = crew(&p);
    let sso_path = format!("/orgs/{}/sso", c.w.org);

    assert_eq!(p.get(&sso_path, &c.rahul).0, 403);
    let initial = p.ok(p.get(&sso_path, &c.w.op));
    assert_eq!(initial["sso"]["enabled"], false);
    assert_eq!(initial["sso"]["clientSecretSet"], false);

    let saved = p.ok(p.put(
        &sso_path,
        &c.w.op,
        json!({
            "enabled": true,
            "issuer": "https://idp.acme.test",
            "authorizationEndpoint": "https://idp.acme.test/oauth2/authorize",
            "tokenEndpoint": "https://idp.acme.test/oauth2/token",
            "clientId": "mini-acme-client",
            "clientSecret": "super-secret-oidc-client-value",
            "defaultRole": "developer",
            "jitProvisioning": true
        }),
    ));
    assert_eq!(saved["sso"]["enabled"], true);
    assert_eq!(saved["sso"]["clientSecretSet"], true);

    // Updating without clientSecret preserves the stored secret.
    let updated = p.ok(p.put(
        &sso_path,
        &c.w.op,
        json!({
            "enabled": true,
            "issuer": "https://idp.acme.test",
            "authorizationEndpoint": "https://idp.acme.test/oauth2/authorize",
            "tokenEndpoint": "https://idp.acme.test/oauth2/token",
            "clientId": "mini-acme-client",
            "defaultRole": "developer",
            "jitProvisioning": true
        }),
    ));
    assert_eq!(updated["sso"]["clientSecretSet"], true);

    assert_eq!(p.post("/auth/oidc/acme/start", "", json!({})).0, 404);
    let exchange = p.post("/auth/oidc/acme/exchange", "", json!({
        "state": "attacker", "codeVerifier": "attacker", "subject": "admin", "email": "admin@acme.test", "emailVerified": true
    }));
    assert_eq!(exchange.0, 404);
    assert!(exchange.1.get("token").is_none());
}

#[test]
fn single_sign_on_is_turned_on_with_its_endpoints_left_empty() {
    let p = start();
    let c = crew(&p);
    let put = |issuer: &str, auth: &str| p.ok(p.put(&format!("/orgs/{}/sso", c.w.org), &c.w.op,
        json!({"enabled": true, "issuer": issuer, "clientId": "mini", "authorizationEndpoint": auth, "tokenEndpoint": ""})))["sso"].clone();
    assert_eq!(put("https://idp.acme.test", "https://idp.acme.test/v2/login")["authorizationEndpoint"], "https://idp.acme.test/v2/login");
    // Emptied again, they follow from the issuer, and not from what was there.
    let now = put("https://new.acme.test/", "");
    assert_eq!((&now["authorizationEndpoint"], &now["tokenEndpoint"]), (&json!("https://new.acme.test/authorize"), &json!("https://new.acme.test/oauth/token")));
}

#[test]
fn of_two_admins_who_save_single_sign_on_or_group_mappings_the_second_hears_of_the_first() {
    let p = start();
    let c = crew(&p);
    let (ada, _) = p.join(&c.w.op, &c.w.org, "ada@acme.test", "admin", &[&c.w.eng]);
    let (sso, groups) = (format!("/orgs/{}/sso", c.w.org), format!("/orgs/{}/idp/mappings", c.w.org));
    let refused = |r: &(u16, serde_json::Value)| (r.0, r.1["error"]["detail"]["reason"].clone(), r.1["error"]["detail"]["conflicts"].clone());

    // Both have the same page open. The endpoints may stay empty, as the form says.
    let shown = json!({"enabled": false, "issuer": "", "clientId": "", "authorizationEndpoint": "", "tokenEndpoint": "", "defaultRole": "member", "jitProvisioning": true});
    let form = |client: &str, on: bool, base: &serde_json::Value| {
        let mut v = json!({"enabled": on, "issuer": "https://idp.acme.test", "clientId": client, "authorizationEndpoint": "", "tokenEndpoint": "", "defaultRole": "member", "jitProvisioning": true});
        v["base"] = base.clone();
        v
    };
    let first = p.ok(p.put(&sso, &c.w.op, form("one", true, &shown)))["sso"].clone();
    assert_eq!(first["authorizationEndpoint"], "https://idp.acme.test/authorize");
    let second = p.put(&sso, &ada, form("two", false, &shown));
    // Only what they made differently: the issuer is the same.
    assert_eq!(refused(&second), (409, json!("field_conflict"), json!({"clientId": "one", "enabled": true})));
    assert_eq!(p.ok(p.get(&sso, &ada))["sso"]["clientId"], "one");
    // Having seen it, theirs is used. An older app sends no base and is served as before.
    p.ok(p.put(&sso, &ada, form("two", false, &first)));
    p.ok(p.put(&sso, &c.w.op, json!({"enabled": false, "clientId": "three"})));

    // Two who each type a new secret from the same page: the second hears of it, and neither secret is in an answer.
    let shown = p.ok(p.get(&sso, &ada))["sso"].clone();
    let secret = |s: &str, base: &serde_json::Value| json!({"enabled": false, "clientId": "three", "clientSecret": s, "base": {"clientId": base["clientId"], "updatedAt": base["updatedAt"]}});
    std::thread::sleep(std::time::Duration::from_millis(3));
    let first = p.ok(p.put(&sso, &c.w.op, secret("hush-one", &shown)))["sso"].clone();
    let second = p.put(&sso, &ada, secret("hush-two", &shown));
    assert_eq!(refused(&second), (409, json!("field_conflict"), json!({"updatedAt": first["updatedAt"]})));
    assert!(!format!("{first}{second:?}").contains("hush"));
    // Without a new secret the time says nothing, and from what is there now it is saved.
    p.ok(p.put(&sso, &ada, secret(" ", &shown)));
    let now = p.ok(p.get(&sso, &ada))["sso"].clone();
    p.ok(p.put(&sso, &ada, secret("hush-two", &now)));

    let map = |role: &str, base: serde_json::Value| json!({"mappings": [{"group": "eng", "workspaceId": c.w.eng, "role": role}], "base": {"mappings": base}});
    let one = p.ok(p.put(&groups, &c.w.op, map("member", json!([]))))["mappings"].clone();
    assert_eq!(refused(&p.put(&groups, &ada, map("admin", json!([])))), (409, json!("field_conflict"), json!({"mappings": one})));
    assert_eq!(p.ok(p.get(&groups, &ada))["mappings"], one);
    p.ok(p.put(&groups, &ada, map("admin", one)));
    p.ok(p.put(&groups, &ada, json!({"mappings": []})));
}

#[test]
fn an_approver_decides_where_they_have_a_seat() {
    let p = start();
    let c = crew(&p);
    let (sara, sara_id) = p.join(&c.w.op, &c.w.org, "sara@acme.test", "approver", &[&c.w.support]);
    let ask = |title: &str| {
        let t = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.rahul, json!({"title": title, "risk": "high"})));
        let id = t["task"]["id"].as_str().unwrap().to_string();
        p.ok(p.post(&format!("/tasks/{id}/request-approval"), &c.rahul, json!({})));
        id
    };
    let first = ask("Deploy");
    assert_eq!(p.post(&format!("/tasks/{first}/approve"), &sara, json!({})).0, 403);
    // a seat in the project is enough, whatever the role there
    p.ok(p.post(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"userId": sara_id, "role": "viewer"})));
    assert_eq!(p.ok(p.post(&format!("/tasks/{first}/approve"), &sara, json!({})))["task"]["approvalStatus"], "approved");
    // the organization's owner needs none
    let second = ask("Roll back");
    assert_eq!(p.ok(p.post(&format!("/tasks/{second}/approve"), &c.w.op, json!({})))["task"]["approvalStatus"], "approved");
}

#[test]
fn a_policy_draft_is_for_the_people_who_edit_policies() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    p.ok(p.put(&format!("/orgs/{org}/policies/devices"), &c.w.op, json!({"requireApproval": true})));
    let row = |who: &str| {
        let v = p.ok(p.get(&format!("/orgs/{org}/policies"), who));
        v["policies"].as_array().unwrap().iter().find(|r| r["area"] == "devices").unwrap().clone()
    };
    assert_eq!(row(&c.w.op)["draft"]["json"]["requireApproval"], true);
    for who in [&c.rahul, &c.lena] {
        assert_eq!(row(who), json!({"area": "devices", "published": null, "draft": null}));
    }
    p.ok(p.post(&format!("/orgs/{org}/policies/devices/publish"), &c.w.op, json!({})));
    assert_eq!(row(&c.rahul)["published"]["json"]["requireApproval"], true, "what is published is for everyone");
}

#[test]
fn the_template_list_names_the_organizations_and_the_readers_own_workspaces() {
    let p = start();
    let c = crew(&p);
    let (org, w) = (&c.w.org, &c.w);
    for (name, kind, scope) in [("Everyone", "org", org), ("Engineering kit", "workspace", &w.eng), ("Support kit", "workspace", &w.support)] {
        p.ok(p.post(&format!("/orgs/{org}/templates"), &w.op, json!({"name": name, "scopeKind": kind, "scopeId": scope, "items": []})));
    }
    let names = |who: &str| {
        let v = p.ok(p.get(&format!("/orgs/{org}/templates"), who));
        let mut n: Vec<String> = v["templates"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect();
        n.retain(|n| n != "Default apps"); // every org starts with it
        n.sort();
        n
    };
    assert_eq!(names(&w.op), ["Engineering kit", "Everyone", "Support kit"]);
    assert_eq!(names(&c.rahul), ["Engineering kit", "Everyone"]);
    assert_eq!(names(&c.lena), ["Engineering kit", "Everyone"]);
    assert_eq!(names(&c.outsider), ["Everyone", "Support kit"]);
}

#[test]
fn an_access_review_lets_only_an_owner_remove_an_owner() {
    let p = start();
    let w = world(&p);
    let (owner, owner_id) = p.join(&w.op, &w.org, "owner@acme.test", "owner", &[]);
    let (admin, admin_id) = p.join(&w.op, &w.org, "sam@acme.test", "admin", &[]);
    let role = |id: &str| p.get(&format!("/orgs/{}/members/{id}", w.org), &w.op).1["member"]["status"].clone();
    let review = |by: &str| p.ok(p.post(&format!("/orgs/{}/access-reviews", w.org), by, json!({})))["review"]["id"].as_str().unwrap().to_string();
    let decide = |by: &str, review: &str, id: &str, now: bool| {
        p.post(&format!("/access-reviews/{review}/items/{id}/decide"), by, json!({"decision": "remove", "note": "Left the team", "applyImmediately": now}))
    };
    let r = review(&admin);
    for now in [true, false] {
        let refused = decide(&admin, &r, &owner_id, now);
        assert_eq!((refused.0, refused.1["error"]["message"].as_str()), (403, Some("Only an owner can remove an owner.")));
    }
    assert_eq!(p.get("/me", &owner).0, 200);
    p.ok(p.post(&format!("/access-reviews/{r}/close"), &admin, json!({})));
    assert_eq!(role(&owner_id), "active");

    // Somebody who became an owner after an admin decided stays, whoever of the two it is that closes the review.
    let (_, kim_id) = p.join(&w.op, &w.org, "kim@acme.test", "member", &[]);
    let r = review(&admin);
    p.ok(decide(&admin, &r, &kim_id, false));
    p.ok(p.patch(&format!("/orgs/{}/members/{kim_id}", w.org), &w.op, json!({"role": "owner"})));
    assert_eq!(p.post(&format!("/access-reviews/{r}/close"), &admin, json!({})).0, 403);
    assert_eq!(role(&kim_id), "active");

    // What an owner decided is carried out by whoever closes it, while that owner still is one.
    let r = review(&admin);
    p.ok(decide(&owner, &r, &kim_id, false));
    p.ok(p.patch(&format!("/orgs/{}/members/{owner_id}", w.org), &w.op, json!({"role": "member"})));
    assert_eq!(p.post(&format!("/access-reviews/{r}/close"), &admin, json!({})).0, 403);
    p.ok(p.patch(&format!("/orgs/{}/members/{owner_id}", w.org), &w.op, json!({"role": "owner"})));
    p.ok(p.post(&format!("/access-reviews/{r}/close"), &admin, json!({})));
    assert_eq!((role(&kim_id), role(&admin_id)), (json!(null), json!("active")), "gone, and nobody else");
}

#[test]
fn an_outsider_gets_the_same_answer_for_an_org_that_exists_and_one_that_does_not() {
    let p = start();
    let c = crew(&p);
    let (stranger, _) = {
        let other = p.ok(p.post("/orgs", &c.w.op, json!({"name": "Other", "slug": "other"})))["org"]["id"].as_str().unwrap().to_string();
        p.join(&c.w.op, &other, "stranger@other.test", "owner", &[])
    };
    let slug = p.ok(p.get(&format!("/orgs/{}", c.w.org), &c.w.op))["org"]["slug"].as_str().unwrap().to_string();
    let rahul = format!("members/{}/password-reset", c.rahul_id);
    for (method, path) in [
        ("GET", ""),
        ("GET", "/members"),
        ("GET", "/access-reviews"),
        ("GET", "/blocked-decisions"),
        ("POST", rahul.as_str()),
        ("POST", "/joint-runs"),
        ("PUT", "/work-orders/wo_1/escalation-owners"),
    ] {
        let path = if path.is_empty() || path.starts_with('/') { path.to_string() } else { format!("/{path}") };
        let ask = |org: &str| p.call(method, &format!("/orgs/{org}{path}"), Some(&stranger), (method != "GET").then(|| json!({})));
        let there = ask(&slug);
        assert_eq!((there.0, &there.1), (404, &ask("no-such-org").1), "{method} {path}");
    }
    for (kind, id) in [("workspaces", &c.w.eng), ("projects", &c.w.project)] {
        assert_eq!(p.get(&format!("/{kind}/{id}"), &stranger), p.get(&format!("/{kind}/nothing"), &stranger));
    }
}

#[test]
fn a_task_or_a_comment_sent_again_after_its_answer_was_lost_is_there_once() {
    let p = start();
    let c = crew(&p);
    let tasks = format!("/workspaces/{}/tasks", c.w.eng);
    let board = || p.ok(p.get(&format!("/workspaces/{}/board", c.w.eng), &c.priya)).to_string();
    let new = json!({"title": "Order paper 📄", "notes": "Two boxes", "clientId": "k1"});
    let first = p.ok(p.post(&tasks, &c.rahul, new.clone()))["task"].clone();
    let path = format!("/tasks/{}", first["id"].as_str().unwrap());
    // Somebody changed it meanwhile: the second answer is the task as it stands.
    p.ok(p.patch(&path, &c.priya, json!({"title": "Order more paper"})));
    let again = p.ok(p.post(&tasks, &c.rahul, new.clone()))["task"].clone();
    assert_eq!((&again["id"], again["title"].as_str()), (&first["id"], Some("Order more paper")));
    assert_eq!(board().matches("Order ").count(), 1);
    let reused = p.post(&tasks, &c.rahul, json!({"title": "Something else", "clientId": "k1"}));
    assert_eq!((reused.0, reused.1["error"]["detail"]["code"].as_str()), (409, Some("client_id_reused")));
    assert_ne!(p.ok(p.post(&tasks, &c.priya, new.clone()))["task"]["id"], first["id"], "a key is its person's own");
    assert_eq!(p.post(&tasks, &c.lena, new.clone()).0, 403);

    let comments = format!("{path}/comments");
    let said = json!({"body": "Which size?", "clientId": "k1"});
    let one = p.ok(p.post(&comments, &c.rahul, said.clone()))["comment"].clone();
    let answer = json!({"body": "A4", "parentId": one["id"], "clientId": "k2"});
    let two = p.ok(p.post(&comments, &c.rahul, answer.clone()))["comment"].clone();
    assert_eq!(p.ok(p.post(&comments, &c.rahul, said))["comment"], one);
    assert_eq!(p.ok(p.post(&comments, &c.rahul, answer))["comment"], two);
    assert_eq!(p.post(&comments, &c.rahul, json!({"body": "A5", "clientId": "k2"})).0, 409);
    assert_eq!(p.ok(p.get(&comments, &c.priya))["comments"].as_array().unwrap().len(), 2);

    // A reaction that says which way it goes is not undone by the same request.
    let react = format!("{comments}/{}/reactions", one["id"].as_str().unwrap());
    let marks = |body: serde_json::Value| p.ok(p.post(&react, &c.priya, body))["reactions"].as_array().unwrap().len();
    assert_eq!([marks(json!({"emoji": "👍", "on": true})), marks(json!({"emoji": "👍", "on": true}))], [1, 1]);
    assert_eq!([marks(json!({"emoji": "👍", "on": false})), marks(json!({"emoji": "👍", "on": false}))], [0, 0]);
    assert_eq!([marks(json!({"emoji": "👍"})), marks(json!({"emoji": "👍"}))], [1, 0], "older Minis turn it round");

    p.ok(p.delete(&path, &c.priya));
    assert_eq!(p.ok(p.post(&tasks, &c.rahul, new)).as_object().unwrap().len(), 1, "a deleted task does not hold its key");
}
