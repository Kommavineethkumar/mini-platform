//! Prompt 57: preview the impact of an Agent policy change across teams.
//! Pure evaluation first, then the API: authorization, pinning to the draft, staleness and publish.

use crate::common;
use common::*;
use mini_portal::policy_preview::*;
use serde_json::{json, Value};

fn current() -> Value {
    json!({"highRisk": [
        {"action": "shell.run rm", "decision": "admin", "routeTo": "approvers"},
        {"action": "email.send", "decision": "member"},
        {"action": "payments.send", "decision": "admin", "routeTo": "admins"},
        {"action": "files.write", "decision": "blocked"},
    ]})
}

fn draft() -> Value {
    json!({"highRisk": [
        {"action": "shell.run rm", "decision": "blocked"},
        {"action": "payments.send", "decision": "admin", "routeTo": "approvers"},
    ]})
}

fn run(cur: Option<&Value>, prop: &Value) -> Report {
    let (teams, orders) = default_fixtures();
    simulate(&Inputs { current: cur, proposed: prop, teams: &teams, orders: &orders })
}

fn case<'a>(r: &'a Report, id: &str) -> &'a CaseResult {
    r.queued.iter().chain(r.running.iter()).find(|c| c.order_id == id).unwrap()
}

// ------------------------------------------------------------------ pure evaluation

#[test]
fn shows_blocked_newly_allowed_and_other_approver_with_the_deciding_rule() {
    let (cur, prop) = (current(), draft());
    let r = run(Some(&cur), &prop);

    let wo1 = case(&r, "wo-1");
    assert_eq!(wo1.change, Change::BecomesBlocked);
    assert_eq!(wo1.proposed.deciding, Deciding { source: Source::Org, rule: Some("shell.run rm".into()) });
    assert_eq!(wo1.current.decision.approver(), "approvers");

    // the person was asked, now nobody is: a different approver (none)
    let wo5 = case(&r, "wo-5");
    assert_eq!(wo5.change, Change::ApproverChanged);
    assert_eq!(wo5.current.decision.approver(), "person");
    assert_eq!(wo5.proposed.decision.approver(), "none");

    // blocked by an org rule before, no rule after
    let wo4 = case(&r, "wo-4");
    assert_eq!(wo4.change, Change::NewlyAllowed);
    assert_eq!(wo4.current.deciding.rule.as_deref(), Some("files.write"));
    assert_eq!(wo4.proposed.deciding.source, Source::None);

    // finance's own team rule blocks payments either way: the draft changes nothing for it
    let wo3 = case(&r, "wo-3");
    assert_eq!(wo3.change, Change::Unchanged);
    assert_eq!(wo3.proposed.deciding.source, Source::Team);

    assert_eq!(r.counts, Counts { unchanged: 1, becomes_blocked: 1, newly_allowed: 1, approver_changed: 2 });
}

#[test]
fn routing_to_another_approver_group_is_reported() {
    let cur = json!({"highRisk": [{"action": "email.send", "decision": "admin", "routeTo": "admins"}]});
    let prop = json!({"highRisk": [{"action": "email.send", "decision": "admin", "routeTo": "approvers"}]});
    let r = run(Some(&cur), &prop);
    let c = case(&r, "wo-2");
    assert_eq!(c.change, Change::ApproverChanged);
    assert_eq!((c.current.decision.approver(), c.proposed.decision.approver()), ("admins".into(), "approvers".into()));
    // The wire shape is camelCase like the rest of the API, and matches what the rule was written with.
    assert_eq!(serde_json::to_value(&c.proposed.decision).unwrap(), json!({"kind": "admin", "routeTo": "approvers", "slaMinutes": 30}));
}

#[test]
fn queued_and_running_cases_are_separated_and_need_a_fresh_authorization_when_affected() {
    let (cur, prop) = (current(), draft());
    let r = run(Some(&cur), &prop);
    assert!(r.queued.iter().all(|c| c.state == RunState::Queued));
    assert!(r.running.iter().all(|c| c.state == RunState::Running));
    assert_eq!(r.queued.len() + r.running.len(), 5);
    for c in r.queued.iter().chain(r.running.iter()) {
        assert_eq!(c.fresh_authorization_required, c.change != Change::Unchanged, "{}", c.order_id);
    }
    assert!(case(&r, "wo-1").guidance.starts_with("Queued"));
    assert!(case(&r, "wo-2").guidance.starts_with("Running"));
}

#[test]
fn a_team_rule_cannot_loosen_the_org_rule_and_the_conflict_is_named() {
    let org = json!({"highRisk": [{"action": "email.send", "decision": "blocked"}]});
    let teams = vec![FixtureTeam {
        id: "t".into(),
        label: "T".into(),
        role: None,
        rules: vec![json!({"action": "email.send", "decision": "member"})],
    }];
    let orders = vec![WorkOrder { id: "o".into(), team_id: "t".into(), state: RunState::Queued, action: "email.send".into(), input: json!({}) }];
    let r = simulate(&Inputs { current: Some(&org), proposed: &org, teams: &teams, orders: &orders });
    let c = &r.queued[0];
    assert_eq!(c.proposed.decision, Decision::Blocked);
    assert_eq!(c.proposed.deciding.source, Source::Org);
    assert!(c.proposed.conflict.as_deref().unwrap().contains("org rule wins"));

    // a stricter team rule tightens without a conflict
    let strict = vec![FixtureTeam { rules: vec![json!({"action": "email.send", "decision": "blocked"})], ..teams[0].clone() }];
    let lax = json!({"highRisk": [{"action": "email.send", "decision": "member"}]});
    let r = simulate(&Inputs { current: Some(&lax), proposed: &lax, teams: &strict, orders: &orders });
    assert_eq!(r.queued[0].proposed.decision, Decision::Blocked);
    assert_eq!(r.queued[0].proposed.deciding.source, Source::Team);
    assert!(r.queued[0].proposed.conflict.is_none());
}

#[test]
fn missing_and_malformed_policy_data_is_reported_not_guessed() {
    let prop = json!({"highRisk": [{"decision": "blocked"}, {"action": "shell.run", "decision": "blocked"}]});
    let (teams, mut orders) = default_fixtures();
    orders.push(WorkOrder { id: "ghost".into(), team_id: "nobody".into(), state: RunState::Queued, action: "shell.run".into(), input: json!({}) });
    let r = simulate(&Inputs { current: None, proposed: &prop, teams: &teams, orders: &orders });
    let codes: Vec<&str> = r.warnings.iter().map(|w| w.code.as_str()).collect();
    assert!(codes.contains(&"no_published_policy"));
    assert!(codes.contains(&"invalid_rule"));
    assert!(codes.contains(&"unknown_team"));
    assert_eq!(r.unevaluated, vec!["ghost".to_string()]);
    // with nothing published, everything was allowed before
    assert_eq!(case(&r, "wo-1").current.decision, Decision::Allowed);
    assert_eq!(case(&r, "wo-1").change, Change::BecomesBlocked);

    let bad = json!({"highRisk": "nope"});
    let r = run(Some(&bad), &bad);
    assert!(r.warnings.iter().any(|w| w.code == "rules_not_a_list"));
}

#[test]
fn the_same_inputs_give_the_same_report_and_hash_ignores_key_order() {
    let (cur, prop) = (current(), draft());
    assert_eq!(run(Some(&cur), &prop), run(Some(&cur), &prop));
    assert_eq!(content_hash(&json!({"a": 1, "b": {"x": 1, "y": 2}})), content_hash(&json!({"b": {"y": 2, "x": 1}, "a": 1})));
    assert_ne!(content_hash(&json!({"a": 1})), content_hash(&json!({"a": 2})));
}

#[test]
fn a_teams_view_holds_only_its_own_rules_and_orders() {
    let (cur, prop) = (current(), draft());
    let r = run(Some(&cur), &prop);
    let v = redact_for_team(&r, "support");
    assert_eq!(v.teams.len(), 1);
    assert!(v.queued.iter().chain(v.running.iter()).all(|c| c.team_id == "support"));
    let text = serde_json::to_string(&v).unwrap();
    assert!(!text.contains("payments.send\",\"applies_to") || !text.contains("finance"));
    assert!(!text.contains("finance"), "another team's id or rules leaked: {text}");
    assert_eq!(v.counts.becomes_blocked + v.counts.approver_changed + v.counts.newly_allowed + v.counts.unchanged, 2);
}

#[test]
fn fixtures_are_bounded() {
    let (teams, orders) = default_fixtures();
    assert!(check_fixtures(&teams, &orders).is_ok());
    assert!(check_fixtures(&[], &orders).is_err());
    let mut dup = orders.clone();
    dup.push(orders[0].clone());
    assert!(check_fixtures(&teams, &dup).is_err());
}

// ------------------------------------------------------------------ API

fn base(org: &str) -> String {
    format!("/orgs/{org}/policies/agent")
}

fn set_published(p: &TestPortal, op: &str, org: &str, policy: &Value) {
    p.ok(p.put(&base(org), op, policy.clone()));
    p.ok(p.post(&format!("{}/publish", base(org)), op, json!({})));
}

fn effective(p: &TestPortal, op: &str, org: &str) -> Value {
    p.ok(p.get(&format!("/orgs/{org}/policy"), op))["policies"].clone()
}

#[test]
fn only_policy_admins_can_preview_read_or_publish_a_preview() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    set_published(&p, &c.w.op, org, &current());
    p.ok(p.put(&base(org), &c.w.op, draft()));
    let path = format!("{}/previews", base(org));
    for who in [&c.rahul, &c.priya, &c.lena, &c.outsider] {
        assert_eq!(p.post(&path, who, json!({})).0, 403);
    }
    let v = p.ok(p.post(&path, &c.w.op, json!({})));
    let id = v["preview"]["id"].as_str().unwrap().to_string();
    for who in [&c.rahul, &c.lena] {
        assert_eq!(p.get(&format!("{path}/{id}"), who).0, 403);
        assert_eq!(p.post(&format!("{path}/{id}/publish"), who, json!({})).0, 403);
    }
    // a preview of one org is not found through another route
    assert_eq!(p.get(&format!("/orgs/{org}/policies/models/previews/{id}"), &c.w.op).0, 400);
}

#[test]
fn a_preview_changes_no_policy_and_reports_the_impact() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    set_published(&p, &c.w.op, org, &current());
    p.ok(p.put(&base(org), &c.w.op, draft()));
    let before = effective(&p, &c.rahul, org);
    let list_before = p.ok(p.get(&format!("/orgs/{org}/policies"), &c.w.op));

    let v = p.ok(p.post(&format!("{}/previews", base(org)), &c.w.op, json!({})));
    assert_eq!(v["preview"]["freshness"], "fresh");
    assert_eq!(v["report"]["counts"]["becomesBlocked"], 1);
    assert_eq!(v["report"]["counts"]["newlyAllowed"], 1);
    assert_eq!(v["report"]["queued"].as_array().unwrap().len(), 3);
    assert_eq!(v["report"]["running"].as_array().unwrap().len(), 2);

    assert_eq!(effective(&p, &c.rahul, org), before, "effective policy must not move");
    assert_eq!(p.ok(p.get(&format!("/orgs/{org}/policies"), &c.w.op)), list_before, "draft and published must not move");
}

#[test]
fn a_draft_edited_after_the_preview_makes_it_stale_and_publish_refuses_it() {
    let p = start();
    let c = crew(&p);
    let (org, op) = (&c.w.org, &c.w.op);
    set_published(&p, op, org, &current());
    p.ok(p.put(&base(org), op, draft()));
    let v = p.ok(p.post(&format!("{}/previews", base(org)), op, json!({})));
    let id = v["preview"]["id"].as_str().unwrap().to_string();
    let get = |team: &str| p.ok(p.get(&format!("{}/previews/{id}{team}", base(org)), op));

    // saving the very same content again is not a change
    p.ok(p.put(&base(org), op, draft()));
    assert_eq!(get("")["preview"]["freshness"], "fresh");

    // an edit is
    let mut edited = draft();
    edited["highRisk"].as_array_mut().unwrap().push(json!({"action": "email.send", "decision": "blocked"}));
    p.ok(p.put(&base(org), op, edited));
    let s = get("");
    assert_eq!(s["preview"]["freshness"], "draft_changed");
    assert_eq!(s["preview"]["stale"], true);

    let (status, body) = p.post(&format!("{}/previews/{id}/publish", base(org)), op, json!({}));
    assert_eq!(status, 409);
    assert_eq!(body["error"]["detail"]["freshness"], "draft_changed");
    assert_eq!(effective(&p, op, org)["agent"]["json"], current(), "a refused publish must not publish");
}

#[test]
fn publishing_a_fresh_preview_publishes_and_lists_the_cases_to_recheck() {
    let p = start();
    let c = crew(&p);
    let (org, op) = (&c.w.org, &c.w.op);
    set_published(&p, op, org, &current());
    p.ok(p.put(&base(org), op, draft()));
    let v = p.ok(p.post(&format!("{}/previews", base(org)), op, json!({})));
    let id = v["preview"]["id"].as_str().unwrap();

    let out = p.ok(p.post(&format!("{}/previews/{id}/publish", base(org)), op, json!({})));
    assert_eq!(effective(&p, op, org)["agent"]["json"], draft());
    let recheck: Vec<&str> = out["freshAuthorizationRequired"].as_array().unwrap().iter().map(|c| c["orderId"].as_str().unwrap()).collect();
    assert_eq!(recheck, vec!["wo-1", "wo-5", "wo-2", "wo-4"]);
    // the draft is gone, so the same preview cannot publish again
    assert_eq!(p.post(&format!("{}/previews/{id}/publish", base(org)), op, json!({})).0, 409);
    assert_eq!(p.ok(p.get(&format!("{}/previews/{id}", base(org)), op))["preview"]["freshness"], "draft_gone");
}

#[test]
fn another_publish_since_the_preview_moves_the_baseline() {
    let p = start();
    let c = crew(&p);
    let (org, op) = (&c.w.org, &c.w.op);
    set_published(&p, op, org, &current());
    p.ok(p.put(&base(org), op, draft()));
    let v = p.ok(p.post(&format!("{}/previews", base(org)), op, json!({})));
    let id = v["preview"]["id"].as_str().unwrap().to_string();
    // a plain publish (which never relies on a preview) moves what the preview compared against
    p.ok(p.post(&format!("{}/publish", base(org)), op, json!({})));
    p.ok(p.put(&base(org), op, draft()));
    let s = p.ok(p.get(&format!("{}/previews/{id}", base(org)), op));
    assert_eq!(s["preview"]["freshness"], "baseline_moved");
    assert_eq!(p.post(&format!("{}/previews/{id}/publish", base(org)), op, json!({})).0, 409);
}

#[test]
fn missing_data_and_bad_input_are_refused_or_reported() {
    let p = start();
    let c = crew(&p);
    let (org, op) = (&c.w.org, &c.w.op);
    // no draft
    assert_eq!(p.post(&format!("{}/previews", base(org)), op, json!({})).0, 404);
    // nothing published: previewable, with a warning
    p.ok(p.put(&base(org), op, draft()));
    let v = p.ok(p.post(&format!("{}/previews", base(org)), op, json!({})));
    assert!(v["report"]["warnings"].as_array().unwrap().iter().any(|w| w["code"] == "no_published_policy"));
    // fixtures with a duplicate team id
    let t = json!({"id": "a", "label": "A"});
    assert_eq!(p.post(&format!("{}/previews", base(org)), op, json!({"teams": [t, t], "workOrders": []})).0, 400);
    assert_eq!(p.post(&format!("/orgs/{org}/policies/models/previews"), op, json!({})).0, 400);
}

#[test]
fn a_team_view_hides_the_other_teams_rules() {
    let p = start();
    let c = crew(&p);
    let (org, op) = (&c.w.org, &c.w.op);
    set_published(&p, op, org, &current());
    p.ok(p.put(&base(org), op, draft()));
    let v = p.ok(p.post(&format!("{}/previews", base(org)), op, json!({})));
    let id = v["preview"]["id"].as_str().unwrap();
    let s = p.ok(p.get(&format!("{}/previews/{id}?team=support", base(org)), op));
    let text = s.to_string();
    assert!(!text.contains("finance") && !text.contains("Finance"), "{text}");
    assert_eq!(s["report"]["teams"].as_array().unwrap().len(), 1);
}

/// Run the rendered review dialog against a real disposable Portal after installing Portal JS dependencies.
#[test]
#[ignore = "requires Corepack and Portal JS dependencies"]
fn rendered_policy_review_freshness() {
    let p = start();
    let c = crew(&p);
    let me = p.ok(p.get("/me", &c.w.op));
    let person = me["user"]["id"].as_str().unwrap();
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/policyImpact-ui.test.ts", "-t", "real Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P57_PORTAL", &p.base)
        .env("MINI_P57_TOKEN", &c.w.op)
        .env("MINI_P57_ORG", &c.w.org)
        .env("MINI_P57_PERSON", person)
        .status().unwrap();
    assert!(status.success());
}
