//! What a guest is shown of the people in an organisation: names everywhere, and an email address only of themself.
//! Members keep seeing addresses, in the same answers.

use crate::common;
use common::*;
use serde_json::{json, Value};
use std::collections::BTreeSet;

/// Every address anywhere in an answer.
fn addresses(v: &Value) -> BTreeSet<String> {
    match v {
        Value::Object(o) => o.values().flat_map(addresses).collect(),
        Value::Array(a) => a.iter().flat_map(addresses).collect(),
        Value::String(s) => s.split(|c: char| c.is_whitespace() || "<>(),;\"'".contains(c)).filter(|w| w.contains("@acme.test")).map(str::to_owned).collect(),
        _ => BTreeSet::new(),
    }
}

/// The crew with something of each kind on the Portal that says who made it. Lena is a guest of the team and its project.
fn busy(p: &TestPortal) -> Crew {
    let c = crew(p);
    let (org, eng, project) = (&c.w.org, &c.w.eng, &c.w.project);
    let rahul = &c.rahul;
    p.ok(p.post(&format!("/projects/{project}/members"), &c.w.op, json!({"userId": c.rahul_id, "role": "member"})));
    p.ok(p.patch(&format!("/projects/{project}"), &c.w.op, json!({"leadUserId": c.rahul_id})));
    p.ok(p.post(&format!("/orgs/{org}/skills"), &c.w.op, json!({"name": "release", "body": "How we release."})));
    for at in [format!("/workspaces/{eng}/skills"), format!("/projects/{project}/skills")] {
        p.ok(p.post(&at, &c.w.op, json!({"name": "triage", "body": "How we triage."})));
    }
    p.ok(p.post(&format!("/orgs/{org}/kits"), &c.w.op, json!({"name": "starter", "description": "First day", "body": super::kits::body()})));
    p.ok(p.post(&format!("/orgs/{org}/bots"), &c.w.op, json!({"name": "Triage", "role": "Triage", "instructions": "Triage."})));
    p.ok(p.put(&format!("/orgs/{org}/access"), &c.w.op, json!({"joinMode": "domain_auto_join", "allowedDomains": ["elsewhere.test"]})));
    p.ok(p.put(&format!("/orgs/{org}/gateway"), &c.w.op, json!({"enabled": true, "providers": [{"kind": "anthropic", "secret": "sk-ant-test-0000"}]})));
    let update = p.post(&format!("/projects/{project}/updates"), rahul, json!({"health": "on_track", "title": "Week 1", "body": "Going well."}));
    assert_eq!(update.0, 201, "{}", update.1);
    p.ok(p.upload(&c.w.op, &settings_package("mini.guestview", json!([])), &[("scopeKind", "org"), ("scopeId", org), ("availability", "available")]));
    c
}

#[test]
fn an_answer_has_addresses_for_a_member_and_only_their_own_for_a_guest() {
    let p = start();
    let c = busy(&p);
    let own = BTreeSet::from(["lena@acme.test".to_string()]);
    // Every GET route of the API, with the ids the guest knows in place of its parameters.
    let source = include_str!("../../src/http.rs");
    let (mut tried, mut for_a_member) = (0, 0);
    for at in source.match_indices(".route(").map(|(i, _)| &source[i + 7..]) {
        let Some(path) = at.trim_start().strip_prefix('"').and_then(|s| s.split('"').next()) else { continue };
        let filled = [("{org}", &c.w.org), ("{ws}", &c.w.eng), ("{p}", &c.w.project), ("{pid}", &c.w.project), ("{project}", &c.w.project)]
            .iter()
            .fold(path.to_string(), |path, (k, v)| path.replace(k, v));
        if filled.contains('{') || filled.ends_with("/events") || filled == "/" {
            continue;
        }
        let (status, answer) = p.get(&filled, &c.lena);
        assert!(addresses(&answer).is_subset(&own), "GET {path} answered {status}: {answer}");
        tried += usize::from(status == 200);
        // The same place, read by a member, still has them.
        for_a_member += usize::from(status == 200 && !addresses(&p.get(&filled, &c.rahul).1).is_subset(&BTreeSet::from(["rahul@acme.test".to_string()])));
    }
    assert_eq!(addresses(&p.ok(p.get("/me", &c.lena))), own);
    assert!(for_a_member > 10, "a member reads addresses in only {for_a_member} answers");
    assert!(tried > 40, "only {tried} answers were read");
}

#[test]
fn whoever_runs_the_team_or_only_looks_as_a_member_still_reads_addresses() {
    let p = start();
    let c = busy(&p);
    let (vera, _) = p.join(&c.w.op, &c.w.org, "vera@acme.test", "member", &[&c.w.eng]);
    let vera_id = p.ok(p.get("/me", &vera))["user"]["id"].clone();
    p.ok(p.post(&format!("/workspaces/{}/members", c.w.eng), &c.w.op, json!({"userId": vera_id, "role": "viewer"})));
    let path = format!("/workspaces/{}/members", c.w.eng);
    for who in [&c.w.op, &c.priya, &c.rahul, &vera] {
        let seen = addresses(&p.ok(p.get(&path, who)));
        for a in ["rahul@acme.test", "lena@acme.test"] {
            assert!(seen.contains(a), "{seen:?}");
        }
    }
}

#[test]
fn a_guest_here_who_is_a_member_elsewhere_sees_the_addresses_of_colleagues_there() {
    let p = start();
    let c = busy(&p);
    let own = "lena@acme.test".to_string();
    // Lena runs an organisation of her own, which Rahul joins; in Acme she stays a guest.
    let mine = p.ok(p.post("/orgs", &c.lena, json!({"name": "Lena Ltd", "slug": "lena"})))["org"]["id"].as_str().unwrap().to_string();
    let invite = p.ok(p.post(&format!("/orgs/{mine}/invites"), &c.lena, json!({"email": "rahul@acme.test", "role": "member"})));
    assert_eq!(invite["invite"]["email"], "rahul@acme.test");
    p.ok(p.post("/invites/accept", &c.rahul, json!({"token": invite["token"]})));
    assert_eq!(addresses(&p.ok(p.get(&format!("/orgs/{mine}/members"), &c.lena))), BTreeSet::from([own.clone(), "rahul@acme.test".into()]));
    let here = addresses(&p.ok(p.get(&format!("/workspaces/{}/members", c.w.eng), &c.lena)));
    assert_eq!(here, BTreeSet::from([own.clone(), "rahul@acme.test".into()]), "a colleague of hers, and nobody else of Acme");
    // As soon as she is more than a guest in Acme, she reads what its members read.
    let lena_id = p.ok(p.get("/me", &c.lena))["user"]["id"].as_str().unwrap().to_string();
    p.ok(p.patch(&format!("/orgs/{}/members/{lena_id}", c.w.org), &c.w.op, json!({"role": "member"})));
    let now = addresses(&p.ok(p.get(&format!("/workspaces/{}/members", c.w.eng), &c.lena)));
    assert!(now.len() > here.len() && now.contains("priya@acme.test"), "{now:?}");
}

#[test]
fn signing_in_with_an_old_token_sent_along_still_works() {
    let p = start();
    let c = busy(&p);
    p.ok(p.post("/auth/logout", &c.lena, json!({})));
    let (status, answer) = p.post("/auth/login", &c.lena, json!({"email": "lena@acme.test", "password": "correct horse"}));
    assert_eq!((status, &answer["user"]["email"]), (200, &json!("lena@acme.test")), "{answer}");
}
