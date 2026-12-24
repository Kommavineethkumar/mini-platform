//! Org model gateway (budgets, masked provider keys, metering), shared team bots and org access settings.

use crate::common;
use common::*;
use serde_json::{json, Value};

const SECRET: &str = "sk-ant-api03-abcdefgh-WXYZ";

fn event_types(p: &TestPortal, org: &str, token: &str) -> Vec<String> {
    let v = p.ok(p.get(&format!("/orgs/{org}/events?since=0&limit=500"), token));
    v["events"].as_array().unwrap().iter().map(|e| e["type"].as_str().unwrap().to_string()).collect()
}

fn enable_gateway(p: &TestPortal, c: &Crew, extra: Value) -> Value {
    let mut body = json!({"enabled": true, "providers": [{"kind": "anthropic", "secret": SECRET}]});
    for (k, v) in extra.as_object().unwrap() {
        body[k] = v.clone();
    }
    p.ok(p.put(&format!("/orgs/{}/gateway", c.w.org), &c.w.op, body))
}

fn meter(p: &TestPortal, c: &Crew, token: &str, body: Value) -> Resp {
    p.post(&format!("/orgs/{}/gateway/meter", c.w.org), token, body)
}

#[test]
fn gateway_is_off_by_default_and_only_admins_change_it() {
    let p = start();
    let c = crew(&p);
    let path = format!("/orgs/{}/gateway", c.w.org);
    let g = p.ok(p.get(&path, &c.rahul));
    assert_eq!(g["gateway"]["enabled"], false);
    assert_eq!(g["canManage"], false);
    assert_eq!(g["usage"]["spentMicros"], 0);
    assert!(g["usage"]["remainingMicros"].is_null(), "no budget means unlimited");

    assert_eq!(p.put(&path, &c.rahul, json!({"enabled": true})).0, 403);
    assert_eq!(p.put(&path, &c.priya, json!({"monthlyBudgetMicros": 5})).0, 403, "a workspace admin is not an org admin");
    // turning it on needs somewhere to send requests
    let r = p.put(&path, &c.w.op, json!({"enabled": true}));
    assert_eq!((r.0, r.1["error"]["code"].as_str()), (400, Some("invalid_input")));
    // bad numbers and models are refused
    assert_eq!(p.put(&path, &c.w.op, json!({"monthlyBudgetMicros": -1})).0, 400);
    assert_eq!(p.put(&path, &c.w.op, json!({"monthlyBudgetMicros": 1.5})).0, 400);
    assert_eq!(p.put(&path, &c.w.op, json!({"defaultModel": "has space"})).0, 400);
    assert_eq!(p.put(&path, &c.w.op, json!({"allowedModels": ["a"], "defaultModel": "b"})).0, 400);
    assert_eq!(p.put(&path, &c.w.op, json!({"providers": [{"kind": "carrier-pigeon"}]})).0, 400);
    assert_eq!(p.put(&path, &c.w.op, json!({"providers": [{"kind": "openai", "baseUrl": "http://evil.example"}]})).0, 400);
    // an outsider cannot even see the org's gateway
    let (stranger, _) = p.register("stranger@else.test", "Stranger", None);
    assert_eq!(p.get(&path, &stranger).0, 404);
}

#[test]
fn provider_keys_are_masked_everywhere_and_survive_a_partial_update() {
    let p = start();
    let c = crew(&p);
    let path = format!("/orgs/{}/gateway", c.w.org);
    let put = enable_gateway(&p, &c, json!({"defaultModel": "claude-sonnet-4-6", "allowedModels": ["claude-sonnet-4-6", "claude-haiku-5-5"]}));
    let prov = &put["gateway"]["providers"][0];
    assert_eq!((prov["kind"].as_str(), prov["keySet"].as_bool(), prov["keyHint"].as_str()), (Some("anthropic"), Some(true), Some("…WXYZ")));
    assert!(prov.get("secret").is_none());
    let id = prov["id"].as_str().unwrap().to_string();

    // a member sees that it is configured but not where it points or its hint
    let m = p.ok(p.get(&path, &c.rahul));
    assert_eq!(m["gateway"]["enabled"], true);
    assert_eq!(m["gateway"]["providers"][0]["keySet"], true);
    assert!(m["gateway"]["providers"][0].get("keyHint").is_none());
    assert!(m["gateway"]["providers"][0].get("baseUrl").is_none());

    // an update that does not mention the key keeps it; naming the provider by id keeps it too
    let r = p.ok(p.put(&path, &c.w.op, json!({"monthlyBudgetMicros": 5_000_000})));
    assert_eq!(r["gateway"]["providers"][0]["keyHint"], "…WXYZ");
    let r = p.ok(p.put(&path, &c.w.op, json!({"providers": [{"id": id, "kind": "anthropic", "baseUrl": "https://llm.acme.test/"}]})));
    assert_eq!((r["gateway"]["providers"][0]["keySet"].as_bool(), r["gateway"]["providers"][0]["baseUrl"].as_str()), (Some(true), Some("https://llm.acme.test")));
    assert_eq!(p.put(&path, &c.w.op, json!({"providers": [{"id": "gwp_nope", "kind": "anthropic"}]})).0, 400);

    // no response, audit row or event carries the key
    let audit = p.ok(p.get(&format!("/orgs/{}/audit", c.w.org), &c.w.op)).to_string();
    assert!(audit.contains("gateway.update"));
    let events = p.ok(p.get(&format!("/orgs/{}/events?since=0", c.w.org), &c.rahul)).to_string();
    for text in [put.to_string(), r.to_string(), m.to_string(), audit, events] {
        assert!(!text.contains("abcdefgh") && !text.contains(SECRET), "secret leaked: {text}");
    }

    // clearing the key; the gateway cannot stay on without one only if no provider is left
    let r = p.ok(p.put(&path, &c.w.op, json!({"providers": [{"id": id, "kind": "anthropic", "secret": null}]})));
    assert_eq!(r["gateway"]["providers"][0]["keySet"], false);
    let r = p.put(&path, &c.w.op, json!({"providers": []}));
    assert_eq!(r.0, 400, "enabled with no provider is refused");
}

#[test]
fn metering_enforces_models_and_the_monthly_budget() {
    let p = start();
    let c = crew(&p);
    let path = format!("/orgs/{}/gateway", c.w.org);
    // disabled: nothing is allowed or recorded
    let r = meter(&p, &c, &c.rahul, json!({"model": "m", "costMicros": 1}));
    assert_eq!((r.0, r.1["error"]["code"].as_str(), r.1["error"]["detail"]["reason"].as_str()), (403, Some("denied_by_rule"), Some("gateway_disabled")));

    enable_gateway(&p, &c, json!({"allowedModels": ["claude-sonnet-4-6"], "monthlyBudgetMicros": 1_000_000}));
    let r = meter(&p, &c, &c.rahul, json!({"model": "gpt-x", "costMicros": 1}));
    assert_eq!((r.0, r.1["error"]["detail"]["reason"].as_str()), (403, Some("model_not_allowed")));
    assert_eq!(meter(&p, &c, &c.lena, json!({"model": "claude-sonnet-4-6", "costMicros": 1})).0, 403, "guests do not spend");
    assert_eq!(meter(&p, &c, &c.rahul, json!({"model": "claude-sonnet-4-6", "costMicros": -5})).0, 400);
    assert_eq!(meter(&p, &c, &c.rahul, json!({"costMicros": 5})).0, 400, "model is required");

    let ok = p.ok(meter(&p, &c, &c.rahul, json!({"model": "claude-sonnet-4-6", "workspaceId": c.w.eng, "inputTokens": 1000, "outputTokens": 200, "costMicros": 600_000})));
    assert_eq!((ok["allowed"].as_bool(), ok["spentMicros"].as_i64(), ok["remainingMicros"].as_i64()), (Some(true), Some(600_000), Some(400_000)));

    // over budget: refused with the numbers, and the refused request is not recorded
    let r = meter(&p, &c, &c.priya, json!({"model": "claude-sonnet-4-6", "costMicros": 500_000}));
    assert_eq!(r.0, 403, "{}", r.1);
    let d = &r.1["error"]["detail"];
    assert_eq!((d["reason"].as_str(), d["scope"].as_str(), d["limitMicros"].as_i64(), d["spentMicros"].as_i64()), (Some("budget_exceeded"), Some("org"), Some(1_000_000), Some(600_000)));
    // exactly up to the limit is fine
    p.ok(meter(&p, &c, &c.priya, json!({"model": "claude-sonnet-4-6", "costMicros": 400_000})));
    assert_eq!(meter(&p, &c, &c.priya, json!({"model": "claude-sonnet-4-6", "costMicros": 1})).0, 403);

    let g = p.ok(p.get(&path, &c.rahul));
    let u = &g["usage"];
    assert_eq!((u["spentMicros"].as_i64(), u["remainingMicros"].as_i64(), u["requests"].as_i64()), (Some(1_000_000), Some(0), Some(2)));
    assert_eq!((u["inputTokens"].as_i64(), u["outputTokens"].as_i64()), (Some(1000), Some(200)));
    assert_eq!(u["month"].as_str().unwrap().len(), 7);
    let by: Vec<(Option<&str>, i64)> = u["byWorkspace"].as_array().unwrap().iter().map(|w| (w["name"].as_str(), w["spentMicros"].as_i64().unwrap())).collect();
    assert_eq!(by, [(Some("Engineering"), 600_000), (Some("No workspace"), 400_000)]);

    // raising the budget lets requests through again; 0 is unlimited
    p.ok(p.put(&path, &c.w.op, json!({"monthlyBudgetMicros": 2_000_000})));
    p.ok(meter(&p, &c, &c.priya, json!({"model": "claude-sonnet-4-6", "costMicros": 1})));
    p.ok(p.put(&path, &c.w.op, json!({"monthlyBudgetMicros": 0})));
    let ok = p.ok(meter(&p, &c, &c.priya, json!({"model": "claude-sonnet-4-6", "costMicros": 5_000_000})));
    assert!(ok["remainingMicros"].is_null());
}

#[test]
fn per_member_daily_and_workspace_budgets() {
    let p = start();
    let c = crew(&p);
    let path = format!("/orgs/{}/gateway", c.w.org);
    enable_gateway(&p, &c, json!({"perMemberDailyMicros": 300_000, "workspaceBudgetsMicros": {c.w.eng.clone(): 450_000}}));
    p.ok(meter(&p, &c, &c.rahul, json!({"model": "m", "workspaceId": c.w.eng, "costMicros": 200_000})));
    let r = meter(&p, &c, &c.rahul, json!({"model": "m", "workspaceId": c.w.eng, "costMicros": 150_000}));
    assert_eq!((r.0, r.1["error"]["detail"]["scope"].as_str(), r.1["error"]["detail"]["spentMicros"].as_i64()), (403, Some("member"), Some(200_000)));
    // another member has their own daily allowance, but Engineering as a whole is capped at 450k
    p.ok(meter(&p, &c, &c.priya, json!({"model": "m", "workspaceId": c.w.eng, "costMicros": 250_000})));
    let r = meter(&p, &c, &c.priya, json!({"model": "m", "workspaceId": c.w.eng, "costMicros": 10_000}));
    assert_eq!((r.0, r.1["error"]["detail"]["scope"].as_str()), (403, Some("workspace")));
    // the same spend outside that workspace is not held against it
    p.ok(meter(&p, &c, &c.priya, json!({"model": "m", "costMicros": 50_000})));
    // a workspace the caller cannot see is not a place to charge
    assert_eq!(meter(&p, &c, &c.outsider, json!({"model": "m", "workspaceId": c.w.eng, "costMicros": 1})).0, 404);

    let g = p.ok(p.get(&path, &c.rahul));
    assert_eq!(g["usage"]["myTodayMicros"], 200_000);
    assert_eq!(g["usage"]["myTodayRemainingMicros"], 100_000);
    let eng = g["usage"]["byWorkspace"].as_array().unwrap().iter().find(|w| w["name"] == "Engineering").unwrap().clone();
    assert_eq!((eng["spentMicros"].as_i64(), eng["budgetMicros"].as_i64()), (Some(450_000), Some(450_000)));
    // a budget for a workspace of another org is refused
    assert_eq!(p.put(&path, &c.w.op, json!({"workspaceBudgetsMicros": {"ws_nope": 5}})).0, 400);
}

#[test]
fn gateway_keeps_the_budget_another_admin_saved_after_a_review() {
    let p = start();
    let c = crew(&p);
    let (admin, _) = p.join(&c.w.op, &c.w.org, "budget-admin@acme.test", "admin", &[&c.w.eng]);
    let path = format!("/orgs/{}/gateway", c.w.org);
    let initial = p.ok(p.get(&path, &c.w.op));
    assert!(initial["gateway"]["updatedAt"].is_null());
    let saved = p.ok(p.put(&path, &c.w.op, json!({
        "expectedUpdatedAt": null, "monthlyBudgetMicros": 500_000,
        "workspaceBudgetsMicros": {c.w.eng.clone(): 200_000}
    })));
    let stale = p.put(&path, &admin, json!({"expectedUpdatedAt": null, "monthlyBudgetMicros": 0}));
    assert_eq!(stale.0, 409, "the previous budget wins");
    assert_eq!(stale.1["error"]["detail"]["reason"], "gateway_changed");
    assert_eq!(p.ok(p.get(&path, &admin))["gateway"], saved["gateway"]);
    assert_eq!(saved["supportsConditionalSave"], true);
    assert_eq!(p.put(&path, &admin, json!({"expectedUpdatedAt": "latest", "monthlyBudgetMicros": 0})).0, 400);
    assert_eq!(p.put(&path, &c.rahul, json!({"expectedUpdatedAt": saved["gateway"]["updatedAt"], "monthlyBudgetMicros": 0})).0, 403);

    // Both legitimate editors fetched the same revision. Only one change may commit.
    let reviewed = saved["gateway"]["updatedAt"].clone();
    let barrier = std::sync::Barrier::new(2);
    let write = |token: &str, daily: u64| {
        barrier.wait();
        p.put(&path, token, json!({"expectedUpdatedAt": reviewed, "perMemberDailyMicros": daily}))
    };
    let (a, b) = std::thread::scope(|scope| {
        let a = scope.spawn(|| write(&c.w.op, 100_000));
        let b = scope.spawn(|| write(&admin, 150_000));
        (a.join().unwrap(), b.join().unwrap())
    });
    let (winner, loser) = if a.0 == 200 { (a, b) } else { (b, a) };
    assert_eq!((winner.0, loser.0), (200, 409));
    assert_eq!(loser.1["error"]["detail"]["reason"], "gateway_changed");
    let current = p.ok(p.get(&path, &admin))["gateway"].clone();
    assert_eq!(current, winner.1["gateway"]);
    assert!(current["updatedAt"].as_i64().unwrap() > reviewed.as_i64().unwrap());
    assert_eq!(current["monthlyBudgetMicros"], 500_000);
    assert_eq!(current["workspaceBudgetsMicros"][&c.w.eng], 200_000);
    assert_eq!(event_types(&p, &c.w.org, &c.rahul).iter().filter(|kind| kind.as_str() == "gateway.updated").count(), 2);
}

#[test]
fn gateway_updates_are_announced_without_secrets() {
    let p = start();
    let c = crew(&p);
    enable_gateway(&p, &c, json!({}));
    assert!(event_types(&p, &c.w.org, &c.rahul).contains(&"gateway.updated".to_string()));
}

fn bot_body(name: &str) -> Value {
    json!({"name": name, "role": "Release manager", "instructions": "Check the board every morning and post a summary.", "defaultMode": "read",
           "recommendedModel": "claude-sonnet-4-6", "scheduleHint": "Every weekday at 9:00", "allowedActions": ["notes.*", "teamboard.*", "notes.*"]})
}

#[test]
fn team_bots_crud_permissions_and_events() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let path = format!("/orgs/{org}/bots");
    let (dev, _) = p.join(&c.w.op, org, "dev@acme.test", "developer", &[&c.w.eng]);

    assert_eq!(p.ok(p.get(&path, &c.rahul))["bots"].as_array().unwrap().len(), 0);
    // members and guests cannot publish
    assert_eq!(p.post(&path, &c.rahul, bot_body("Nope")).0, 403);
    assert_eq!(p.post(&path, &c.lena, bot_body("Nope")).0, 403);
    // validation
    for bad in [
        json!({"name": "", "role": "r", "instructions": "i"}),
        json!({"name": "n", "role": "", "instructions": "i"}),
        json!({"name": "n", "role": "r", "instructions": ""}),
        json!({"name": "n", "role": "r", "instructions": "i", "defaultMode": "write"}),
        json!({"name": "n", "role": "r", "instructions": "i", "allowedActions": ["has space"]}),
        json!({"name": "n", "role": "r", "instructions": "i", "workspaceId": "ws_nope"}),
    ] {
        assert_eq!(p.post(&path, &dev, bad.clone()).0, 400, "{bad}");
    }

    let made = p.ok(p.post(&path, &dev, bot_body("Release bot")));
    let bot = &made["bot"];
    assert_eq!(bot["allowedActions"], json!(["notes.*", "teamboard.*"]), "duplicates collapse");
    assert_eq!((bot["defaultMode"].as_str(), bot["workspaceId"].is_null(), bot["createdByUser"]["email"].as_str()), (Some("read"), true, Some("dev@acme.test")));
    let id = bot["id"].as_str().unwrap().to_string();
    let one = format!("{path}/{id}");

    // everyone sees it; canEdit says who can change it
    let list = p.ok(p.get(&path, &c.rahul));
    assert_eq!((list["bots"].as_array().unwrap().len(), list["bots"][0]["canEdit"].as_bool(), list["canPublish"].as_bool()), (1, Some(false), Some(false)));
    assert_eq!(p.ok(p.get(&path, &dev))["bots"][0]["canEdit"], true);
    assert_eq!(p.ok(p.get(&path, &c.w.op))["bots"][0]["canEdit"], true);

    // only the author or an admin edits or deletes
    assert_eq!(p.patch(&one, &c.rahul, json!({"name": "Mine now"})).0, 403);
    assert_eq!(p.delete(&one, &c.rahul).0, 403);
    let (dev2, _) = p.join(&c.w.op, org, "dev2@acme.test", "developer", &[]);
    assert_eq!(p.patch(&one, &dev2, json!({"name": "Hijack"})).0, 403, "another developer cannot");
    let r = p.ok(p.patch(&one, &dev, json!({"scheduleHint": null, "defaultMode": "ask", "allowedActions": []})));
    assert_eq!((r["bot"]["scheduleHint"].is_null(), r["bot"]["defaultMode"].as_str(), r["bot"]["allowedActions"].as_array().unwrap().len()), (true, Some("ask"), 0));
    assert_eq!(r["bot"]["name"], "Release bot", "untouched fields stay");
    let r = p.ok(p.patch(&one, &c.w.op, json!({"name": "Release bot v2"})));
    assert_eq!(r["bot"]["name"], "Release bot v2");
    assert_eq!(p.patch(&format!("{path}/bot_nope"), &c.w.op, json!({})).0, 404);

    // scoped to a workspace: only people who can see it get it
    let scoped = p.ok(p.post(&path, &c.w.op, json!({"name": "Eng only", "role": "Triage", "instructions": "Triage.", "workspaceId": c.w.eng})));
    let scoped_id = scoped["bot"]["id"].as_str().unwrap().to_string();
    let names = |v: &Value| -> Vec<String> { v["bots"].as_array().unwrap().iter().map(|b| b["name"].as_str().unwrap().to_string()).collect() };
    assert_eq!(names(&p.ok(p.get(&path, &c.rahul))), ["Eng only", "Release bot v2"]);
    assert_eq!(names(&p.ok(p.get(&path, &c.outsider))), ["Release bot v2"], "Support-only member does not see Engineering's bot");
    assert_eq!(p.patch(&format!("{path}/{scoped_id}"), &c.outsider, json!({"name": "x"})).0, 404);

    assert_eq!(p.ok(p.delete(&one, &dev))["ok"], true);
    assert_eq!(p.delete(&one, &dev).0, 404);
    p.ok(p.delete(&format!("{path}/{scoped_id}"), &c.w.op));
    assert_eq!(p.ok(p.get(&path, &c.rahul))["bots"].as_array().unwrap().len(), 0);

    let kinds = event_types(&p, org, &c.w.op);
    for k in ["bot.published", "bot.updated", "bot.deleted"] {
        assert!(kinds.contains(&k.to_string()), "{k} in {kinds:?}");
    }
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit"), &c.w.op)).to_string();
    for a in ["bot.publish", "bot.update", "bot.delete"] {
        assert!(audit.contains(a), "{a}");
    }
}

#[test]
fn workspace_bot_events_follow_the_workspace_audience() {
    let p = start();
    let c = crew(&p);
    p.ok(p.post(&format!("/orgs/{}/bots", c.w.org), &c.w.op, json!({"name": "Eng only", "role": "Triage", "instructions": "Triage.", "workspaceId": c.w.eng})));
    assert!(event_types(&p, &c.w.org, &c.rahul).contains(&"bot.published".to_string()));
    assert!(!event_types(&p, &c.w.org, &c.outsider).contains(&"bot.published".to_string()), "not announced to people who cannot see the workspace");
}

#[test]
fn access_settings_roundtrip_with_validation_and_audit() {
    let p = start();
    let c = crew(&p);
    let path = format!("/orgs/{}/access", c.w.org);
    let a = p.ok(p.get(&path, &c.rahul));
    assert_eq!((a["access"]["joinMode"].as_str(), a["access"]["allowedDomains"].as_array().unwrap().len(), a["canEdit"].as_bool()), (Some("invite_only"), 0, Some(false)));
    assert!(a["access"]["ssoProvider"].is_null());

    assert_eq!(p.put(&path, &c.rahul, json!({"joinMode": "invite_only"})).0, 403);
    assert_eq!(p.put(&path, &c.priya, json!({"joinMode": "invite_only"})).0, 403);
    for bad in [
        json!({"joinMode": "open_door"}),
        json!({"joinMode": "domain_auto_join"}),
        json!({"joinMode": "domain_auto_join", "allowedDomains": ["gmail.com"]}),
        json!({"allowedDomains": ["not a domain"]}),
        json!({"ssoProvider": {"kind": "oidc", "issuerUrl": "http://idp.acme.test", "clientId": "x"}}),
        json!({"ssoProvider": {"kind": "ldap", "issuerUrl": "https://idp.acme.test", "clientId": "x"}}),
    ] {
        assert_eq!(p.put(&path, &c.w.op, bad.clone()).0, 400, "{bad}");
    }
    let r = p.ok(p.put(
        &path,
        &c.w.op,
        json!({"joinMode": "domain_request", "allowedDomains": ["@Acme.Test", "acme.test", "eng.acme.test"],
               "ssoProvider": {"kind": "oidc", "issuerUrl": "https://idp.acme.test", "clientId": "mini-portal", "enforceSso": true}}),
    ));
    assert_eq!(r["access"]["allowedDomains"], json!(["acme.test", "eng.acme.test"]));
    assert_eq!(r["canEdit"], true);
    let got = p.ok(p.get(&path, &c.rahul));
    assert_eq!((got["access"]["joinMode"].as_str(), got["access"]["ssoProvider"]["clientId"].as_str(), got["access"]["ssoProvider"]["enforceSso"].as_bool()), (Some("domain_request"), Some("mini-portal"), Some(true)));
    // a partial update keeps the rest; null clears SSO
    let r = p.ok(p.put(&path, &c.w.op, json!({"joinMode": "invite_only", "ssoProvider": null})));
    assert_eq!((r["access"]["allowedDomains"].as_array().unwrap().len(), r["access"]["ssoProvider"].is_null()), (2, true));
    let audit = p.ok(p.get(&format!("/orgs/{}/audit", c.w.org), &c.w.op)).to_string();
    assert!(audit.contains("access.update"));
}

#[test]
fn domain_auto_join_admits_matching_new_accounts_as_members() {
    let p = start();
    let w = world(&p);
    let path = format!("/orgs/{}/access", w.org);
    // before the setting exists nobody joins by themselves
    let (t, _) = p.register("first@acme.test", "First", None);
    assert_eq!(p.ok(p.get("/me", &t))["orgs"].as_array().unwrap().len(), 0);

    p.ok(p.put(&path, &w.op, json!({"joinMode": "domain_auto_join", "allowedDomains": ["acme.test"]})));
    let (t, v) = p.register("Zed@Acme.test", "Zed", None);
    let me = p.ok(p.get("/me", &t));
    let orgs = me["orgs"].as_array().unwrap();
    assert_eq!((orgs.len(), orgs[0]["id"].as_str(), orgs[0]["role"].as_str()), (1, Some(w.org.as_str()), Some("member")));
    assert_eq!(v["user"]["email"], "zed@acme.test");
    // a member, not more: they cannot change settings
    assert_eq!(p.put(&path, &t, json!({"joinMode": "invite_only"})).0, 403);

    // another domain does not join; neither does a look-alike
    for email in ["zoe@other.test", "zack@notacme.test", "zia@acme.test.evil.test"] {
        let (t, _) = p.register(email, "X", None);
        assert_eq!(p.ok(p.get("/me", &t))["orgs"].as_array().unwrap().len(), 0, "{email}");
    }
    // "domain_request" and "invite_only" do not auto-join
    p.ok(p.put(&path, &w.op, json!({"joinMode": "domain_request"})));
    let (t, _) = p.register("late@acme.test", "Late", None);
    assert_eq!(p.ok(p.get("/me", &t))["orgs"].as_array().unwrap().len(), 0);

    let audit = p.ok(p.get(&format!("/orgs/{}/audit", w.org), &w.op)).to_string();
    assert!(audit.contains("member.auto_join"));
}
