//! Partner review (Prompt 40, docs/design/partner-review.md): one read-only project snapshot shared with one named person
//! on another portal. Two real portals talk over signed HTTP: preview, the reference message, the per-open check at the
//! origin, wrong recipient, duplicate delivery, revocation before the next open, the pilot gate, a denied peer and an
//! origin that is offline.

use crate::common;
use common::*;
use mini_portal::federation::outbox;
use mini_portal::PortalState;
use serde_json::{json, Value};

struct Org {
    id: String,
    token: String,
    user: String,
}

fn state(p: &TestPortal) -> &PortalState {
    p.portal.as_ref().unwrap().state()
}

fn host(p: &TestPortal) -> String {
    state(p).federation().identity().expect("federation identity").host.to_string()
}

fn restart_origin(p: &mut TestPortal) {
    restart_at(p, "127.0.0.1:0".parse().unwrap());
}

fn restart_at(p: &mut TestPortal, listen: std::net::SocketAddr) {
    let public_url = Some(format!("http://{}", host(p)));
    let previous = p.portal.take().unwrap();
    p.rt.block_on(previous.shutdown());
    let reopened = p.rt.block_on(mini_portal::serve(mini_portal::PortalConfig {
        data_dir: p._dir.as_ref().unwrap().path().to_path_buf(),
        listen,
        public_url,
        seed_demo: false,
        closed: Some(false),
        seed_packages: vec![],
        federation: Some(true),
        federation_insecure_local: Some(true),
        shared_bots: None,
    })).unwrap();
    p.base = format!("http://{}/portal/v1", reopened.addr());
    p.portal = Some(reopened);
}

fn new_org(p: &TestPortal, email: &str, slug: &str) -> Org {
    let (token, v) = p.register(email, email.split('@').next().unwrap(), None);
    let id = p.ok(p.post("/orgs", &token, json!({"name": slug, "slug": slug})))["org"]["id"].as_str().unwrap().to_string();
    Org { id, token, user: v["user"]["id"].as_str().unwrap().to_string() }
}

fn allow(p: &TestPortal, o: &Org, allow: &[&str]) {
    p.ok(p.put(&format!("/orgs/{}/federation", o.id), &o.token, json!({"enabled": true, "allow": allow, "deny": []})));
}

fn deliver(p: &TestPortal) {
    p.rt.block_on(outbox::deliver_due(state(p), mini_portal::mini_contract::now_ms())).unwrap();
}

fn code(r: &Resp) -> (u16, Option<&str>) {
    (r.0, r.1["error"]["detail"]["code"].as_str())
}

fn shares(o: &Org) -> String {
    format!("/orgs/{}/partner-shares", o.id)
}

fn mailbox(p: &TestPortal, o: &Org) -> Vec<Value> {
    p.ok(p.get(&format!("/orgs/{}/mailbox", o.id), &o.token))["mail"].as_array().unwrap().clone()
}

fn dms(p: &TestPortal, o: &Org) -> Vec<Value> {
    p.ok(p.get(&format!("/orgs/{}/conversations?kind=dm", o.id), &o.token))["conversations"].as_array().unwrap().clone()
}

fn history(p: &TestPortal, o: &Org, conv: &str) -> Vec<Value> {
    p.ok(p.get(&format!("/orgs/{}/conversations/{conv}/messages", o.id), &o.token))["messages"].as_array().unwrap().clone()
}

fn open(p: &TestPortal, token: &str, reference: &str) -> Resp {
    p.post("/me/partner-shares/open", token, json!({"reference": reference}))
}

const CONTENT: &str = "{\"type\":\"research-packet\",\"items\":[\"Q3 plan\"]}";

/// Origin `a` on `p1` with a workspace, a project and a project snapshot; recipient `b` on `p2`. Both orgs allow each
/// other; the pilot is still off.
struct Pair {
    p1: TestPortal,
    p2: TestPortal,
    a: Org,
    b: Org,
    project: String,
    snapshot: String,
    bob: String,
}

fn pair() -> Pair {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    allow(&p1, &a, &[&h2]);
    allow(&p2, &b, &[&format!("{h1}/acme")]);
    let ws = p1.ok(p1.post(&format!("/orgs/{}/workspaces", a.id), &a.token, json!({"name": "Research"})))["workspace"]["id"].as_str().unwrap().to_string();
    let project = p1.ok(p1.post(&format!("/workspaces/{ws}/projects"), &a.token, json!({"name": "Launch"})))["project"]["id"].as_str().unwrap().to_string();
    let snapshot = p1.ok(p1.post(
        &format!("/orgs/{}/snapshots", a.id),
        &a.token,
        json!({"title": "Launch packet", "kind": "report", "content": CONTENT, "projectId": project}),
    ))["snapshot"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let bob = format!("user:{}@{h2}", b.user);
    Pair { p1, p2, a, b, project, snapshot, bob }
}

fn pilot(p: &TestPortal, o: &Org, on: bool) {
    p.ok(p.put(&format!("{}/pilot", shares(o)), &o.token, json!({"enabled": on})));
}

/// Shares and delivers; returns (share id, the reference Bob received).
fn share_and_deliver(x: &Pair) -> (String, String) {
    let made = x.p1.ok(x.p1.post(&shares(&x.a), &x.a.token, json!({"snapshotId": x.snapshot, "recipient": x.bob, "note": "Please check section 2"})));
    let id = made["share"]["id"].as_str().unwrap().to_string();
    deliver(&x.p1);
    let got = dms(&x.p2, &x.b);
    assert_eq!(got.len(), 1, "{got:?}");
    let msgs = history(&x.p2, &x.b, got[0]["id"].as_str().unwrap());
    let body = msgs.last().unwrap()["body"].as_str().unwrap().to_string();
    let reference = body.split_whitespace().find(|w| w.starts_with("mini-share:")).expect("reference in the message").to_string();
    (id, reference)
}

#[test]
fn preview_shows_the_recipient_and_exactly_what_leaves_and_the_pilot_gates_it() {
    let x = pair();
    let input = json!({"snapshotId": x.snapshot, "recipient": x.bob, "note": "Please check section 2"});
    // Off by default: the preview says why, and sharing is refused.
    let pv = x.p1.ok(x.p1.post(&format!("{}/preview", shares(&x.a)), &x.a.token, input.clone()));
    assert_eq!(pv["allowed"], false);
    assert_eq!(pv["blockers"][0]["code"], "share_pilot_off");
    let r = x.p1.post(&shares(&x.a), &x.a.token, input.clone());
    assert_eq!(code(&r), (403, Some("share_pilot_off")), "{}", r.1);
    // Only an owner or admin turns it on.
    let (member, _) = x.p1.join(&x.a.token, &x.a.id, "mo@acme.test", "member", &[]);
    assert_eq!(x.p1.put(&format!("{}/pilot", shares(&x.a)), &member, json!({"enabled": true})).0, 403);
    pilot(&x.p1, &x.a, true);

    let pv = x.p1.ok(x.p1.post(&format!("{}/preview", shares(&x.a)), &x.a.token, input.clone()));
    assert_eq!(pv["allowed"], true, "{pv}");
    assert_eq!(pv["recipient"], json!({"address": x.bob, "portal": host(&x.p2)}));
    let now = pv["leavesNow"]["body"].as_str().unwrap();
    assert!(now.contains("Launch packet") && now.contains("Please check section 2") && now.contains("mini-share:"), "{now}");
    assert!(!now.contains("Q3 plan"), "the content does not travel in the message");
    assert_eq!(pv["leavesOnEachOpen"]["content"], CONTENT);
    assert_eq!(pv["leavesOnEachOpen"]["bytes"], CONTENT.len());
    assert!(pv["cannotRecall"].as_str().unwrap().contains("cannot recall"));
    // Nothing was recorded or sent by a preview.
    assert_eq!(x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token))["shares"].as_array().unwrap().len(), 0);

    // Wrong kinds of recipient are refused up front.
    for bad in [format!("user:{}", x.a.user), format!("bot:{}/scout@{}", x.b.user, host(&x.p2)), "not an address".to_string()] {
        let r = x.p1.post(&format!("{}/preview", shares(&x.a)), &x.a.token, json!({"snapshotId": x.snapshot, "recipient": bad}));
        assert_eq!(r.0, 400, "{bad}: {}", r.1);
    }
}

#[test]
fn the_named_partner_opens_it_read_only_and_nobody_else_can() {
    let x = pair();
    pilot(&x.p1, &x.a, true);
    let (id, reference) = share_and_deliver(&x);
    assert_eq!(reference, format!("mini-share:{}/{id}", host(&x.p1)));

    let got = x.p2.ok(open(&x.p2, &x.b.token, &reference))["share"].clone();
    assert_eq!(got["content"], CONTENT);
    assert_eq!(got["title"], "Launch packet");
    assert_eq!(got["readOnly"], true);
    assert_eq!(got["origin"], host(&x.p1));
    // Only the expected fields come back; no project, workspace or org ids.
    let mut keys: Vec<&str> = got.as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort();
    assert_eq!(keys, ["cannotRecall", "content", "id", "kind", "origin", "readOnly", "sharedAt", "sharedBy", "title"]);

    // A colleague of Bob's on the same portal: same answer as an unknown share.
    let (carol, _) = x.p2.join(&x.b.token, &x.b.id, "carol@beta.test", "member", &[]);
    assert_eq!(code(&open(&x.p2, &carol, &reference)), (404, Some("share_unavailable")));
    // A person on a third portal.
    let p3 = start_federated(true, None);
    let c = new_org(&p3, "cy@gamma.test", "gamma");
    assert_eq!(code(&open(&p3, &c.token, &reference)), (404, Some("share_unavailable")));
    // A made-up id.
    let fake = format!("mini-share:{}/psh_doesnotexist", host(&x.p1));
    assert_eq!(code(&open(&x.p2, &x.b.token, &fake)), (404, Some("share_unavailable")));
    // Origin itself refuses an unsigned or wrongly signed open.
    let r = x.p1.agent.post(&format!("http://{}/fed/v1/share", host(&x.p1))).header("content-type", "application/json").send(br#"{"share":"x","recipient":"y"}"#.as_slice()).unwrap();
    assert_eq!(r.status().as_u16(), 401);

    // Receiving the reference grants nothing on the origin: the snapshot id, the project and the org stay closed.
    let (stranger, _) = x.p1.register("bob-lookalike@beta.test", "Bob", None);
    assert_eq!(x.p1.get(&format!("/snapshots/{}", x.snapshot), &stranger).0, 404);
    assert_eq!(x.p1.get(&format!("/orgs/{}/workspaces", x.a.id), &stranger).0, 404);

    // The origin records the opens; only Bob's counted.
    let rec = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    let s = &rec["shares"][0];
    assert_eq!((s["id"].as_str(), s["recipient"].as_str(), s["state"].as_str()), (Some(id.as_str()), Some(x.bob.as_str()), Some("live")));
    assert_eq!(s["openCount"], 1);
    assert!(s["lastOpenedAt"].is_i64());
    assert_eq!(s["delivery"]["state"], "delivered");
}

#[test]
fn duplicate_delivery_leaves_one_copy_and_one_share() {
    let x = pair();
    pilot(&x.p1, &x.a, true);
    share_and_deliver(&x);
    // Every outbox row of the message back to pending, as after a crash between delivering and recording.
    let conv = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token))["shares"][0]["conversationId"].as_str().unwrap().to_string();
    let msgs = x.p1.ok(x.p1.get(&format!("/orgs/{}/conversations/{conv}/messages", x.a.id), &x.a.token))["messages"].as_array().unwrap().clone();
    let mid = msgs[0]["id"].as_str().unwrap().to_string();
    x.p1.rt
        .block_on(state(&x.p1).store.write(move |tx| {
            for r in tx.fed_outbox_for_message(&mid)? {
                tx.fed_outbox_update(&r.id, mini_portal::federation::OutboxState::Pending, r.attempts, 0, None)?;
            }
            Ok(())
        }))
        .unwrap();
    deliver(&x.p1);
    let got = dms(&x.p2, &x.b);
    assert_eq!(got.len(), 1);
    assert_eq!(history(&x.p2, &x.b, got[0]["id"].as_str().unwrap()).len(), 1, "one copy after a repeat delivery");
    // Sharing the same snapshot with the same person again is refused while one is live.
    let r = x.p1.post(&shares(&x.a), &x.a.token, json!({"snapshotId": x.snapshot, "recipient": x.bob}));
    assert_eq!(code(&r), (409, Some("share_exists")), "{}", r.1);
    assert!(mailbox(&x.p2, &x.b).is_empty(), "a DM, not mail");
}

#[test]
fn revoking_stops_the_next_open_and_is_audited() {
    let x = pair();
    pilot(&x.p1, &x.a, true);
    let (id, reference) = share_and_deliver(&x);
    x.p2.ok(open(&x.p2, &x.b.token, &reference));
    // Only the sharer or an org admin revokes.
    let (member, _) = x.p1.join(&x.a.token, &x.a.id, "mo@acme.test", "member", &[]);
    assert_eq!(x.p1.delete(&format!("{}/{id}", shares(&x.a)), &member).0, 404);
    let r = x.p1.ok(x.p1.delete(&format!("{}/{id}", shares(&x.a)), &x.a.token));
    assert_eq!((r["alreadyRevoked"].as_bool(), r["share"]["state"].as_str()), (Some(false), Some("revoked")));
    assert!(r["cannotRecall"].as_str().unwrap().contains("cannot recall"));
    assert_eq!(code(&open(&x.p2, &x.b.token, &reference)), (403, Some("share_revoked")));
    // Bob's copy of the message remains (it was delivered), but it carries only the reference.
    let got = dms(&x.p2, &x.b);
    let body = history(&x.p2, &x.b, got[0]["id"].as_str().unwrap())[0]["body"].as_str().unwrap().to_string();
    assert!(!body.contains("Q3 plan"));
    // Again: idempotent.
    assert_eq!(x.p1.ok(x.p1.delete(&format!("{}/{id}", shares(&x.a)), &x.a.token))["alreadyRevoked"], true);
    // A new share is allowed once the old one is revoked.
    x.p1.ok(x.p1.post(&shares(&x.a), &x.a.token, json!({"snapshotId": x.snapshot, "recipient": x.bob})));
    let audit = x.p1.ok(x.p1.get(&format!("/orgs/{}/audit?action=partner_share&limit=100", x.a.id), &x.a.token));
    let actions: Vec<&str> = audit["audit"].as_array().unwrap().iter().filter_map(|r| r["action"].as_str()).collect();
    for want in ["partner_share.pilot", "partner_share.create", "partner_share.open", "partner_share.open_refused", "partner_share.revoke"] {
        assert!(actions.contains(&want), "{want} in {actions:?}");
    }
}

#[test]
fn the_pilot_switch_the_snapshot_and_the_peer_policy_each_stop_future_opens() {
    let x = pair();
    pilot(&x.p1, &x.a, true);
    let (_, reference) = share_and_deliver(&x);
    x.p2.ok(open(&x.p2, &x.b.token, &reference));

    pilot(&x.p1, &x.a, false);
    assert_eq!(code(&open(&x.p2, &x.b.token, &reference)), (403, Some("share_revoked")));
    pilot(&x.p1, &x.a, true);
    x.p2.ok(open(&x.p2, &x.b.token, &reference));

    // The origin org stops talking to Bob's portal: the peer is disabled for it.
    allow(&x.p1, &x.a, &[]);
    assert_eq!(code(&open(&x.p2, &x.b.token, &reference)), (403, Some("share_revoked")));
    allow(&x.p1, &x.a, &[&host(&x.p2)]);
    x.p2.ok(open(&x.p2, &x.b.token, &reference));

    // Revoking the snapshot underneath stops it too.
    x.p1.ok(x.p1.call("DELETE", &format!("/orgs/{}/snapshots/{}", x.a.id, x.snapshot), Some(&x.a.token), None));
    assert_eq!(code(&open(&x.p2, &x.b.token, &reference)), (403, Some("share_revoked")));
    let rec = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    assert_eq!(rec["shares"][0]["state"], "snapshot_gone");
}

#[test]
fn re_enabling_partner_review_restores_only_the_share_that_was_not_revoked() {
    let mut x = pair();
    pilot(&x.p1, &x.a, true);
    let (revoked_id, revoked_reference) = share_and_deliver(&x);
    let live_content = "Only the second snapshot may reopen";
    x.snapshot = x.p1.ok(x.p1.post(
        &format!("/orgs/{}/snapshots", x.a.id),
        &x.a.token,
        json!({"title": "Second review", "kind": "report", "content": live_content, "projectId": x.project}),
    ))["snapshot"]["id"].as_str().unwrap().to_string();
    let (live_id, live_reference) = share_and_deliver(&x);
    assert_ne!(revoked_reference, live_reference);
    x.p2.ok(open(&x.p2, &x.b.token, &revoked_reference));
    x.p2.ok(open(&x.p2, &x.b.token, &live_reference));

    x.p1.ok(x.p1.delete(&format!("{}/{revoked_id}", shares(&x.a)), &x.a.token));
    pilot(&x.p1, &x.a, false);
    for reference in [&revoked_reference, &live_reference] {
        assert_eq!(code(&open(&x.p2, &x.b.token, reference)), (403, Some("share_revoked")));
    }

    pilot(&x.p1, &x.a, true);
    let reopened = x.p2.ok(open(&x.p2, &x.b.token, &live_reference));
    assert_eq!(reopened["share"]["id"], live_id);
    assert_eq!(reopened["share"]["content"], live_content);
    assert_eq!(reopened["share"]["readOnly"], true);
    assert_eq!(code(&open(&x.p2, &x.b.token, &revoked_reference)), (403, Some("share_revoked")));
}

#[test]
fn an_offline_origin_or_peer_fails_plainly() {
    let mut x = pair();
    pilot(&x.p1, &x.a, true);
    let (_, reference) = share_and_deliver(&x);

    // Bob's own portal has no federation: it says so rather than trying.
    let local = start();
    let (t, _) = local.register("dee@local.test", "Dee", None);
    assert_eq!(code(&open(&local, &t, &reference)), (400, Some("federation_disabled")));

    // A share to a portal that is down: the message stays queued for retry, the record shows it.
    let p3 = start_federated(true, None);
    let h3 = host(&p3);
    let c = new_org(&p3, "cy@gamma.test", "gamma");
    drop(p3);
    allow(&x.p1, &x.a, &[&host(&x.p2), &h3]);
    // One live share per snapshot in the pilot, so a second snapshot of the same project.
    let second = x.p1.ok(x.p1.post(&format!("/orgs/{}/snapshots", x.a.id), &x.a.token, json!({"title": "Second", "kind": "report", "content": "x", "projectId": x.project})))["snapshot"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let r = x.p1.ok(x.p1.post(&shares(&x.a), &x.a.token, json!({"snapshotId": second, "recipient": format!("user:{}@{h3}", c.user)})));
    deliver(&x.p1);
    let rec = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    let s = rec["shares"].as_array().unwrap().iter().find(|s| s["id"] == r["share"]["id"]).unwrap().clone();
    assert_eq!(s["delivery"]["state"], "retrying", "{s}");

    // The origin goes offline: Bob gets an explicit failure, not stale content.
    let p1 = x.p1.portal.take().unwrap();
    x.p1.rt.block_on(p1.shutdown());
    assert_eq!(code(&open(&x.p2, &x.b.token, &reference)), (502, Some("origin_unreachable")));
}

/// Ruling 20 d, e, f: share events go to the sharing org's project audience only (the pilot switch and the federation policy,
/// which every member reads, to the org), carry only ids, and nothing reaches the recipient's org through the feed.
#[test]
fn share_and_federation_events_stay_with_the_sharing_project() {
    let x = pair();
    let (insider, insider_id) = x.p1.join(&x.a.token, &x.a.id, "pat@acme.test", "member", &[]);
    x.p1.ok(x.p1.post(&format!("/projects/{}/members", x.project), &x.a.token, json!({"userId": insider_id, "role": "member"})));
    let (outsider, _) = x.p1.join(&x.a.token, &x.a.id, "mo@acme.test", "member", &[]);
    let events = |o: &str| format!("/orgs/{o}/events");
    let since_a = x.p1.ok(x.p1.get(&events(&x.a.id), &x.a.token))["cursor"].as_u64().unwrap();
    let since_b = x.p2.ok(x.p2.get(&events(&x.b.id), &x.b.token))["cursor"].as_u64().unwrap();

    pilot(&x.p1, &x.a, true);
    let (id, reference) = share_and_deliver(&x);
    x.p2.ok(open(&x.p2, &x.b.token, &reference));
    x.p1.ok(x.p1.delete(&format!("{}/{id}", shares(&x.a)), &x.a.token));
    allow(&x.p1, &x.a, &[&host(&x.p2)]);

    let seen = |p: &TestPortal, org: &str, token: &str, since: u64| -> Vec<Value> {
        let v = p.ok(p.get(&format!("{}?since={since}&limit=500", events(org)), token));
        v["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| ["partner_share.", "federation."].iter().any(|a| e["type"].as_str().unwrap().starts_with(a)))
            .cloned()
            .collect()
    };
    let kinds = |v: &[Value]| v.iter().map(|e| e["type"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let all = ["partner_share.pilot", "partner_share.created", "partner_share.opened", "partner_share.revoked", "federation.policy"];
    let owner = seen(&x.p1, &x.a.id, &x.a.token, since_a);
    assert_eq!(kinds(&owner), all);
    assert_eq!(kinds(&seen(&x.p1, &x.a.id, &insider, since_a)), all, "a member of the shared project");
    assert_eq!(kinds(&seen(&x.p1, &x.a.id, &outsider, since_a)), ["partner_share.pilot", "federation.policy"], "a member outside the project");
    assert!(seen(&x.p2, &x.b.id, &x.b.token, since_b).is_empty(), "the recipient's org hears nothing through the feed");
    for e in &owner {
        assert_eq!(e["data"], json!({}), "only ids travel: {e}");
    }
    let created = owner.iter().find(|e| e["type"] == "partner_share.created").unwrap();
    assert_eq!(created["scope"]["projectId"], x.project.as_str());
    let text = serde_json::to_string(&owner).unwrap();
    assert!(!text.contains("bob@") && !text.contains("Please check"), "{text}");
}

#[test]
fn partner_order_preview_is_exact_but_does_not_contact_or_create_work_for_the_partner() {
    let x = pair();
    let path = format!("/orgs/{}/partner-work-orders/preview", x.a.id);
    let input = json!({"recipient": x.bob, "objective": "  Review the release notes  ", "acceptanceCondition": "Return two actionable edits"});
    let preview = |body: Value| x.p1.ok(x.p1.post(&path, &x.a.token, body));
    let off = preview(input.clone());
    assert_eq!(off["blockers"][0]["code"], "share_pilot_off");
    pilot(&x.p1, &x.a, true);
    let v = preview(input.clone());
    assert_eq!(v, preview(input.clone()));
    assert_eq!(v["state"], "previewOnly");
    assert_eq!(v["candidate"], json!({
        "recipient": {"address": x.bob, "portal": host(&x.p2)},
        "objective": "Review the release notes",
        "acceptanceCondition": "Return two actionable edits",
    }));
    assert_eq!(v["blockers"], json!([]));
    assert_eq!(v["reviewDigest"].as_str().unwrap().len(), 64);
    let mut changed = input.clone();
    changed["acceptanceCondition"] = json!("Return three actionable edits");
    assert_ne!(v["reviewDigest"], preview(changed)["reviewDigest"]);
    let mut another_recipient = input.clone();
    another_recipient["recipient"] = json!(format!("user:u_another@{}", host(&x.p2)));
    assert_ne!(v["reviewDigest"], preview(another_recipient)["reviewDigest"]);
    deliver(&x.p1);
    assert!(dms(&x.p1, &x.a).is_empty());
    assert!(mailbox(&x.p2, &x.b).is_empty());
    assert_eq!(x.p1.post(path.trim_end_matches("/preview"), &x.a.token, input).0, 404);
}

#[test]
fn partner_order_preview_requires_local_authority_and_limited_human_terms() {
    let x = pair();
    let outsider = new_org(&x.p1, "outsider@other.test", "other");
    let path = format!("/orgs/{}/partner-work-orders/preview", x.a.id);
    let input = json!({"recipient": x.bob, "objective": "Check copy", "acceptanceCondition": "Return a checklist"});
    assert_eq!(x.p1.post(&path, &outsider.token, input.clone()).0, 404);
    allow(&x.p1, &x.a, &["unrelated.example"]);
    pilot(&x.p1, &x.a, true);
    let v = x.p1.ok(x.p1.post(&path, &x.a.token, input.clone()));
    assert_eq!(v["blockers"][0]["code"], "federation_denied");

    for address in [format!("user:{}@{}", x.a.user, host(&x.p1)), format!("bot:owner/worker@{}", host(&x.p2))] {
        let mut bad = input.clone();
        bad["recipient"] = json!(address);
        assert_eq!(x.p1.post(&path, &x.a.token, bad).0, 400);
    }
    let mut bad = input.clone();
    bad["attachmentId"] = json!("internal-attachment");
    assert_eq!(x.p1.post(&path, &x.a.token, bad).0, 400);
    let mut bad = input.clone();
    bad["objective"] = json!("a".repeat(2049));
    assert_eq!(x.p1.post(&path, &x.a.token, bad).0, 400);
    let mut bad = input;
    let marker = format!("ghp_{}", "F1X".repeat(9));
    bad["objective"] = json!(format!("Check this {marker}"));
    let r = x.p1.post(&path, &x.a.token, bad);
    assert_eq!(r.0, 400);
    assert!(!r.1.to_string().contains(&marker));
}

#[test]
fn reviewed_partner_draft_saves_once_and_reopens_privately_after_restart() {
    let mut x = pair();
    let base = format!("/orgs/{}/partner-work-orders", x.a.id);
    let review_path = format!("{base}/preview");
    let save_path = format!("{base}/drafts");
    let get_path = format!("{save_path}/draft-test-1");
    let proposal = json!({"recipient": x.bob, "objective": "Review release notes", "acceptanceCondition": "Return two actionable edits"});
    let review = x.p1.ok(x.p1.post(&review_path, &x.a.token, proposal.clone()));
    let save = json!({"requestId": "draft-test-1", "reviewDigest": review["reviewDigest"], "proposal": proposal});
    assert_eq!(code(&x.p1.post(&save_path, &x.a.token, save.clone())), (403, Some("partner_draft_blocked")));
    assert_eq!(code(&x.p1.get(&get_path, &x.a.token)), (404, Some("partner_draft_missing")));
    pilot(&x.p1, &x.a, true);
    let mut wrong = save.clone();
    wrong["proposal"]["acceptanceCondition"] = json!("Return a full implementation");
    assert_eq!(code(&x.p1.post(&save_path, &x.a.token, wrong.clone())), (409, Some("partner_review_changed")));
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| x.p1.post(&save_path, &x.a.token, save.clone()));
        let b = s.spawn(|| x.p1.post(&save_path, &x.a.token, save.clone()));
        (a.join().unwrap(), b.join().unwrap())
    });
    let draft = x.p1.ok(a);
    assert_eq!(draft, x.p1.ok(b));
    assert_eq!(draft["state"], "privateDraft");
    assert_eq!(draft["candidate"], review["candidate"]);
    wrong["reviewDigest"] = x.p1.ok(x.p1.post(&review_path, &x.a.token, wrong["proposal"].clone()))["reviewDigest"].clone();
    assert_eq!(code(&x.p1.post(&save_path, &x.a.token, wrong)), (409, Some("partner_draft_request_reused")));

    let (admin, admin_id) = x.p1.join(&x.a.token, &x.a.id, "second-admin@acme.test", "admin", &[]);
    assert_eq!(x.p1.get(&get_path, &admin).0, 404);
    let admin_review = x.p1.ok(x.p1.post(&review_path, &admin, save["proposal"].clone()));
    assert_ne!(admin_review["reviewDigest"], draft["reviewDigest"]);
    let admin_save = json!({"requestId": "draft-test-1", "reviewDigest": admin_review["reviewDigest"], "proposal": save["proposal"]});
    let own = x.p1.ok(x.p1.post(&save_path, &admin, admin_save));
    assert_eq!(own["reviewDigest"], admin_review["reviewDigest"]);
    assert_eq!(x.p1.ok(x.p1.get(&get_path, &admin)), own);
    let other_id = x.p1.ok(x.p1.post("/orgs", &x.a.token, json!({"name": "Elsewhere", "slug": "elsewhere"})))["org"]["id"].as_str().unwrap().to_owned();
    assert_eq!(x.p1.get(&format!("/orgs/{other_id}/partner-work-orders/drafts/draft-test-1"), &x.a.token).0, 404);
    assert_eq!(x.p2.get(&get_path, &x.b.token).0, 404);

    restart_origin(&mut x.p1);
    assert_eq!(draft, x.p1.ok(x.p1.get(&get_path, &x.a.token)));

    // A policy change is made visible, while retaining the author's own historical terms.
    allow(&x.p1, &x.a, &["unrelated.example"]);
    let stale = x.p1.ok(x.p1.get(&get_path, &x.a.token));
    assert_eq!(stale["candidate"], draft["candidate"]);
    assert_eq!(stale["blockers"][0]["code"], "federation_denied");
    assert_eq!(stale, x.p1.ok(x.p1.post(&save_path, &x.a.token, save.clone())));
    let member_path = format!("/orgs/{}/members/{admin_id}", x.a.id);
    x.p1.ok(x.p1.patch(&member_path, &x.a.token, json!({"role": "member"})));
    assert_eq!(x.p1.get(&get_path, &admin).0, 403);
    deliver(&x.p1);
    assert!(dms(&x.p1, &x.a).is_empty());
    assert!(mailbox(&x.p2, &x.b).is_empty());
}

#[test]
fn private_draft_list_pages_by_save_time_without_exposing_terms_or_other_authors() {
    let x = pair();
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let drafts = format!("{root}/drafts");
    let (other, _) = x.p1.join(&x.a.token, &x.a.id, "more-admin@acme.test", "admin", &[]);
    pilot(&x.p1, &x.a, true);
    let proposal = json!({"recipient": x.bob, "objective": "Private objective text", "acceptanceCondition": "Private terms"});
    let save = |token: &str, id: &str| -> Value {
        let plan = x.p1.ok(x.p1.post(&format!("{root}/preview"), token, proposal.clone()));
        x.p1.ok(x.p1.post(&drafts, token, json!({"requestId": id, "reviewDigest": plan["reviewDigest"], "proposal": proposal})))
    };
    let mut author_rows = [save(&x.a.token, "draft-one"), save(&x.a.token, "draft-two")];
    save(&other, "draft-two");
    save(&other, "other-only");
    author_rows.sort_by(|a, b| {
        (b["savedAt"].as_i64().unwrap(), b["requestId"].as_str().unwrap())
            .cmp(&(a["savedAt"].as_i64().unwrap(), a["requestId"].as_str().unwrap()))
    });
    let first = x.p1.ok(x.p1.get(&format!("{drafts}?limit=1"), &x.a.token));
    assert_eq!(first["drafts"], json!([{
        "requestId": author_rows[0]["requestId"], "recipient": x.bob, "savedAt": author_rows[0]["savedAt"]
    }]));
    let next = first["next"].as_str().unwrap();
    // A newer save must not shift the old next page, as offset pagination would.
    let late = save(&x.a.token, "draft-zz-late");
    let newest = &author_rows[0];
    assert!((late["savedAt"].as_i64().unwrap(), "draft-zz-late")
        > (newest["savedAt"].as_i64().unwrap(), newest["requestId"].as_str().unwrap()));
    let second = x.p1.ok(x.p1.get(&format!("{drafts}?limit=1&before={next}"), &x.a.token));
    assert_eq!(second["drafts"], json!([{
        "requestId": author_rows[1]["requestId"], "recipient": x.bob, "savedAt": author_rows[1]["savedAt"]
    }]));
    assert!(second["next"].is_null());
    assert!(!format!("{first} {second}").contains("Private"));

    let other_list = x.p1.ok(x.p1.get(&drafts, &other));
    assert_eq!(other_list["drafts"].as_array().unwrap().len(), 2);
    assert!(other_list["drafts"].as_array().unwrap().iter().any(|r| r["requestId"] == "other-only"));
    assert!(!other_list.to_string().contains("draft-zz-late"));
    let (member, _) = x.p1.join(&x.a.token, &x.a.id, "limited@acme.test", "member", &[]);
    assert_eq!(x.p1.get(&drafts, &member).0, 403);
    let outsider = new_org(&x.p1, "someone@else.test", "elsewhere");
    assert_eq!(x.p1.get(&drafts, &outsider.token).0, 404);
    assert_eq!(x.p1.get(&format!("{drafts}?limit=51"), &x.a.token).0, 400);
    assert_eq!(x.p1.get(&format!("{drafts}?before=invalid"), &x.a.token).0, 400);
    let reopened = x.p1.ok(x.p1.get(&format!("{drafts}/{}", author_rows[1]["requestId"].as_str().unwrap()), &x.a.token));
    assert_eq!(reopened, author_rows[1]);
    assert!(mailbox(&x.p2, &x.b).is_empty());
}

#[test]
fn discarding_a_private_draft_scrubs_terms_and_cannot_be_replayed_after_restart() {
    let mut x = pair();
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let drafts = format!("{root}/drafts");
    let exact = format!("{drafts}/draft-discard-1");
    let (other, _) = x.p1.join(&x.a.token, &x.a.id, "neighbor@acme.test", "admin", &[]);
    pilot(&x.p1, &x.a, true);
    let proposal = json!({"recipient": x.bob, "objective": "Unsent objective", "acceptanceCondition": "Unsent terms"});
    let payload = |token: &str| {
        let review = x.p1.ok(x.p1.post(&format!("{root}/preview"), token, proposal.clone()));
        json!({"requestId": "draft-discard-1", "proposal": proposal, "reviewDigest": review["reviewDigest"]})
    };
    let author_body = payload(&x.a.token);
    x.p1.ok(x.p1.post(&drafts, &x.a.token, author_body.clone()));
    assert_eq!(x.p1.delete(&exact, &other).0, 404);
    let neighbor = x.p1.ok(x.p1.post(&drafts, &other, payload(&other)));
    assert_ne!(author_body["reviewDigest"], neighbor["reviewDigest"]);

    pilot(&x.p1, &x.a, false);
    allow(&x.p1, &x.a, &["unrelated.example"]);
    let receipt = x.p1.ok(x.p1.delete(&exact, &x.a.token));
    assert_eq!(receipt, json!({"state":"discarded","requestId":"draft-discard-1"}));
    assert_eq!(x.p1.ok(x.p1.delete(&exact, &x.a.token)), receipt);
    assert_eq!(x.p1.get(&exact, &x.a.token).0, 404);
    assert_eq!(x.p1.ok(x.p1.get(&drafts, &x.a.token))["drafts"], json!([]));
    assert_eq!(x.p1.ok(x.p1.get(&exact, &other))["candidate"], neighbor["candidate"]);
    assert_eq!(code(&x.p1.post(&drafts, &x.a.token, author_body.clone())), (409, Some("partner_draft_discarded")));

    restart_origin(&mut x.p1);
    assert_eq!(x.p1.ok(x.p1.delete(&exact, &x.a.token)), receipt);
    {
        let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
        let saved: (String, String, String, String, i64) = db.query_row(
            "SELECT recipient, objective, acceptance_condition, review_digest, discarded_at
              FROM p69_partner_order_drafts WHERE org_id=?1 AND author_id=?2 AND request_id='draft-discard-1'",
            [&x.a.id, &x.a.user], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?)),
        ).unwrap();
        assert_eq!((&*saved.0,&*saved.1,&*saved.2,&*saved.3), ("","","",""));
        assert!(saved.4 > 0);
    }
    allow(&x.p1, &x.a, &[&host(&x.p2)]);
    pilot(&x.p1, &x.a, true);
    assert_eq!(code(&x.p1.post(&drafts, &x.a.token, author_body.clone())), (409, Some("partner_draft_discarded")));
    let mut next = author_body;
    next["requestId"] = json!("draft-discard-2");
    let saved = x.p1.ok(x.p1.post(&drafts, &x.a.token, next));
    assert_eq!(saved["requestId"], "draft-discard-2");
    assert_eq!(x.p1.ok(x.p1.get(&drafts, &x.a.token))["drafts"].as_array().unwrap().len(), 1);
    assert_eq!(x.p1.ok(x.p1.get(&exact, &other)), neighbor);
    deliver(&x.p1);
    assert!(dms(&x.p1, &x.a).is_empty());
    assert!(mailbox(&x.p2, &x.b).is_empty());
}

#[test]
#[ignore = "requires installed Portal JS dependencies and Corepack"]
fn rendered_partner_work_order_sends_and_accepts_only_the_explicitly_reviewed_proposal() {
    let x = pair();
    let (neighbor, _) = x.p1.join(&x.a.token, &x.a.id, "draft-neighbor@acme.test", "admin", &[]);
    pilot(&x.p1, &x.a, true);
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let result = std::process::Command::new("corepack")
        .current_dir(root)
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/partner-work-orders.test.ts","-t","^P69 "])
        .env("MINI_P69_BASE", &x.p1.base)
        .env("MINI_P69_AUTHOR_TOKEN", &x.a.token)
        .env("MINI_P69_NEIGHBOR_TOKEN", &neighbor)
        .env("MINI_P69_ORG", &x.a.id)
        .env("MINI_P69_RECIPIENT", &x.bob)
        .status().expect("Corepack runs rendered fixture");
    assert!(result.success(), "rendered private partner draft and proposal journey");
    deliver(&x.p1);
    let threads = dms(&x.p2, &x.b);
    assert_eq!(threads.len(), 1);
    let received = history(&x.p2, &x.b, threads[0]["id"].as_str().unwrap());
    assert_eq!(received.len(), 1);
    assert_eq!(received[0]["subject"], "Partner work-order proposal");
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let recipient_view = std::process::Command::new("corepack")
        .current_dir(root)
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/received-partner-proposal.test.ts","-t","only explicitly checks the exact remote DM|requires confirmation and checks the exact recorded acceptance"])
        .env("MINI_P69_RECEIVER_BASE", &x.p2.base)
        .env("MINI_P69_RECEIVER_TOKEN", &x.b.token)
        .env("MINI_P69_RECEIVER_ORG", &x.b.id)
        .env("MINI_P69_RECEIVER_USER", &x.b.user)
        .env("MINI_P69_REVIEW_ORIGIN", host(&x.p1))
        .env("MINI_P69_REVIEW_CONVERSATION", threads[0]["id"].as_str().unwrap())
        .env("MINI_P69_REVIEW_MESSAGE", received[0]["id"].as_str().unwrap())
        .status().expect("Corepack runs rendered recipient review");
    assert!(recipient_view.success(), "rendered partner proposal recipient");
    let history = x.p1.ok(x.p1.get(&format!("/orgs/{}/partner-work-orders/proposals", x.a.id), &x.a.token));
    let proposals = history["proposals"].as_array().unwrap();
    assert_eq!(proposals.len(), 1);
    assert_eq!(proposals[0]["accepted"], true);
    assert_eq!(proposals[0]["delivery"], "delivered");
    let origin_db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    assert_eq!(origin_db.query_row("SELECT count(*) FROM p69_partner_proposal_acceptance", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    assert_eq!(origin_db.query_row("SELECT count(*) FROM work_orders", [], |r| r.get::<_, i64>(0)).unwrap(), 0);

    assert_eq!(received[0]["body"], "This is a proposal, not accepted work. It grants no access and starts nothing.\n\nObjective:\nVerify the partner release\n\nAcceptance condition:\nReturn two deployment notes");
    let db = rusqlite::Connection::open(x.p2._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    let order_count: i64 = db.query_row("SELECT count(*) FROM work_orders", [], |r| r.get(0)).unwrap();
    assert_eq!(order_count, 0);
}

#[test]
fn reviewed_partner_proposal_delivers_exactly_once_without_starting_work() {
    let mut x = pair();
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let (neighbor, _) = x.p1.join(&x.a.token, &x.a.id, "other-lead@acme.test", "admin", &[]);
    pilot(&x.p1, &x.a, true);
    let draft = json!({"recipient": x.bob, "objective": "Check the release notes", "acceptanceCondition": "Reply with two edits"});
    let request = "proposal-test-1";
    let preview = x.p1.ok(x.p1.post(&format!("{root}/preview"), &x.a.token, draft.clone()));
    let save = json!({"requestId":request,"reviewDigest":preview["reviewDigest"],"proposal":draft});
    x.p1.ok(x.p1.post(&format!("{root}/drafts"), &x.a.token, save.clone()));
    let exact = format!("{root}/drafts/{request}");
    let send_preview = format!("{exact}/send-preview");
    let receipt = format!("{root}/proposals/{request}");
    let review = x.p1.ok(x.p1.get(&send_preview, &x.a.token));
    assert_eq!(review["recipient"], x.bob);
    assert_eq!(review["blockers"], json!([]));
    assert_eq!(review["state"], "sendPreviewOnly");
    assert!(dms(&x.p1, &x.a).is_empty());
    assert!(mailbox(&x.p2, &x.b).is_empty());
    assert_eq!(x.p1.get(&receipt, &neighbor).0, 404);
    let send = json!({"sendDigest":review["sendDigest"]});
    assert_eq!(code(&x.p1.post(&receipt, &x.a.token, json!({"sendDigest":preview["reviewDigest"]}))), (409, Some("partner_review_changed")));
    pilot(&x.p1, &x.a, false);
    assert_eq!(code(&x.p1.post(&receipt, &x.a.token, send.clone())), (403, Some("partner_proposal_blocked")));
    assert!(dms(&x.p1, &x.a).is_empty());
    pilot(&x.p1, &x.a, true);
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| x.p1.post(&receipt, &x.a.token, send.clone()));
        let b = s.spawn(|| x.p1.post(&receipt, &x.a.token, send.clone()));
        (a.join().unwrap(), b.join().unwrap())
    });
    let one = x.p1.ok(a);
    let two = x.p1.ok(b);
    assert_eq!(one["state"], "proposed");
    assert_eq!(one["accepted"], false);
    assert_eq!(one["proposedAt"], two["proposedAt"]);
    deliver(&x.p1);
    for _ in 0..40 {
        if x.p1.ok(x.p1.get(&receipt, &x.a.token))["delivery"] == "delivered" { break; }
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
    let convs = dms(&x.p2, &x.b);
    assert_eq!(convs.len(), 1);
    let messages = history(&x.p2, &x.b, convs[0]["id"].as_str().unwrap());
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0]["subject"], review["subject"]);
    assert_eq!(messages[0]["body"], review["body"]);
    assert!(!messages[0]["body"].as_str().unwrap().contains(request));
    let ready = x.p1.ok(x.p1.get(&receipt, &x.a.token));
    assert_eq!(ready["delivery"], "delivered");
    assert_eq!(ready["accepted"], false);
    let db = rusqlite::Connection::open(x.p2._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    let order_count: i64 = db.query_row("SELECT count(*) FROM work_orders", [], |r| r.get(0)).unwrap();
    assert_eq!(order_count, 0);

    assert_eq!(x.p1.get(&exact, &x.a.token).0, 409);
    assert_eq!(x.p1.delete(&exact, &x.a.token).0, 409);
    assert_eq!(x.p1.ok(x.p1.get(&format!("{root}/drafts"), &x.a.token))["drafts"], json!([]));
    restart_origin(&mut x.p1);
    assert_eq!(x.p1.ok(x.p1.post(&receipt, &x.a.token, send)), ready);
    assert_eq!(x.p1.ok(x.p1.get(&receipt, &x.a.token)), ready);
    assert_eq!(x.p1.get(&receipt, &neighbor).0, 404);
    deliver(&x.p1);
    assert_eq!(history(&x.p2, &x.b, convs[0]["id"].as_str().unwrap()).len(), 1);
}

#[test]
fn partner_proposal_history_paginates_private_receipts_and_reports_peer_refusal_separately() {
    let mut x = pair();
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let proposals = format!("{root}/proposals");
    let (neighbor, _) = x.p1.join(&x.a.token, &x.a.id, "proposal-neighbor@acme.test", "admin", &[]);
    pilot(&x.p1, &x.a, true);
    let unknown = format!("user:absent_fixture_recipient@{}", host(&x.p2));
    let send = |p: &TestPortal, admin: &str, id: &str, recipient: &str| {
        let terms = json!({"recipient":recipient,"objective":"Fixture objective terms","acceptanceCondition":"Fixture acceptance terms"});
        let review = p.ok(p.post(&format!("{root}/preview"), admin, terms.clone()));
        p.ok(p.post(&format!("{root}/drafts"), admin, json!({"requestId":id,"proposal":terms,"reviewDigest":review["reviewDigest"]})));
        let exact = p.ok(p.get(&format!("{root}/drafts/{id}/send-preview"), admin));
        p.ok(p.post(&format!("{proposals}/{id}"), admin, json!({"sendDigest":exact["sendDigest"]})))
    };
    let mut receipts = [
        (send(&x.p1, &x.a.token, "receipt-one", &x.bob), x.bob.clone()),
        (send(&x.p1, &x.a.token, "receipt-two", &unknown), unknown.clone()),
    ];
    send(&x.p1, &neighbor, "receipt-two", &x.bob);
    receipts.sort_by(|(a,_),(b,_)| {
        (b["proposedAt"].as_i64().unwrap(),b["requestId"].as_str().unwrap())
            .cmp(&(a["proposedAt"].as_i64().unwrap(),a["requestId"].as_str().unwrap()))
    });
    deliver(&x.p1);
    for _ in 0..50 {
        let all = x.p1.ok(x.p1.get(&proposals, &x.a.token));
        let states: Vec<_> = all["proposals"].as_array().unwrap().iter().map(|r| r["delivery"].as_str().unwrap()).collect();
        if states.contains(&"delivered") && states.contains(&"refused") { break; }
        std::thread::sleep(std::time::Duration::from_millis(30));
    }

    let first = x.p1.ok(x.p1.get(&format!("{proposals}?limit=1"), &x.a.token));
    let cursor = first["next"].as_str().unwrap();
    let next_url = format!("{proposals}?limit=1&before={cursor}");
    let second = x.p1.ok(x.p1.get(&next_url, &x.a.token));
    for ((original, recipient), page) in receipts.iter().zip([&first, &second]) {
        let rows = page["proposals"].as_array().unwrap();
        assert_eq!(rows.len(), 1);
        let row = &rows[0];
        assert_eq!(row["requestId"], original["requestId"]);
        assert_eq!(row["recipient"], *recipient);
        assert_eq!(row["delivery"], if recipient == &unknown { "refused" } else { "delivered" });
        assert_eq!(row["accepted"], false);
        assert_eq!(row.as_object().unwrap().len(), 6, "metadata only");
        assert!(!row.to_string().contains("Fixture"));
    }
    assert!(second["next"].is_null());
    let other = x.p1.ok(x.p1.get(&proposals, &neighbor));
    assert_eq!(other["proposals"].as_array().unwrap().len(), 1);
    assert_eq!(other["proposals"][0]["recipient"], x.bob);
    assert_eq!(other["proposals"][0]["requestId"], "receipt-two");

    // The generic outbox sweeps terminal rows. Proposal delivery outcomes outlive that queue.
    let past_retention = mini_portal::mini_contract::now_ms() + 1;
    x.p1.rt.block_on(state(&x.p1).store.write(move |tx| tx.fed_sweep(0, past_retention))).unwrap();
    allow(&x.p1, &x.a, &["unrelated.example"]);
    restart_origin(&mut x.p1);
    assert_eq!(first, x.p1.ok(x.p1.get(&format!("{proposals}?limit=1"), &x.a.token)));
    assert_eq!(second, x.p1.ok(x.p1.get(&next_url, &x.a.token)));
    let outsider = new_org(&x.p1, "different@org.test", "different");
    assert_eq!(x.p1.get(&proposals, &outsider.token).0, 404);
    assert_eq!(x.p1.get(&proposals, &x.b.token).0, 401);
    assert_eq!(x.p1.get(&format!("{proposals}?limit=51"), &x.a.token).0, 400);
    assert_eq!(x.p1.get(&format!("{proposals}?before=invalid"), &x.a.token).0, 400);
}

fn signed_proposal_review(origin: &TestPortal, signer: &TestPortal, body: Value, nonce: &str) -> Resp {
    signed_proposal_call(origin, signer, mini_portal::federation::partner_orders::REVIEW, body, nonce)
}
fn signed_proposal_call(origin: &TestPortal, signer: &TestPortal, endpoint: &str, body: Value, nonce: &str) -> Resp {
    use mini_portal::federation::sign;
    let from = state(signer).federation();
    let keys = from.keys().unwrap();
    let keyid = format!("{}#{}", host(signer), keys.current_id);
    let base = &state(origin).federation().identity().unwrap().base;
    let url = format!("{base}{endpoint}");
    let data = serde_json::to_vec(&body).unwrap();
    let sig = sign::sign(&keys.current, &keyid, "POST", &url, &data, mini_portal::mini_contract::now_ms() / 1000, nonce);
    // The test restart changes the listening socket while preserving the canonical signing origin.
    let http_url = format!("{}{endpoint}", origin.base.trim_end_matches("/portal/v1"));
    let res = origin.agent.post(http_url).header("content-type", "application/json")
        .header("content-digest", &sig.content_digest)
        .header("signature-input", &sig.signature_input)
        .header("signature", &sig.signature)
        .send(&data).unwrap();
    (res.status().as_u16(), serde_json::from_slice(&res.into_body().read_to_vec().unwrap()).unwrap())
}

#[test]
fn signed_partner_review_opens_only_the_exact_delivered_proposal_for_its_named_human() {
    use mini_portal::federation::partner_orders::ACCEPT;
    let mut x = pair();
    pilot(&x.p1, &x.a, true);
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let terms = json!({"recipient":x.bob,"objective":"Review the migration plan","acceptanceCondition":"Return two cautions"});
    let r = x.p1.ok(x.p1.post(&format!("{root}/preview"), &x.a.token, terms.clone()));
    x.p1.ok(x.p1.post(&format!("{root}/drafts"), &x.a.token, json!({
        "requestId":"signed-review-1", "proposal":terms, "reviewDigest":r["reviewDigest"]
    })));
    let s = x.p1.ok(x.p1.get(&format!("{root}/drafts/signed-review-1/send-preview"), &x.a.token));
    let receipt = format!("{root}/proposals/signed-review-1");
    x.p1.ok(x.p1.post(&receipt, &x.a.token, json!({"sendDigest":s["sendDigest"]})));
    deliver(&x.p1);
    for _ in 0..40 {
        if x.p1.ok(x.p1.get(&receipt, &x.a.token))["delivery"] == "delivered" { break; }
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
    assert_eq!(x.p1.ok(x.p1.get(&receipt, &x.a.token))["delivery"], "delivered");

    // The recipient learns the exact origin ID from authenticated federation metadata, not message prose.
    let convs = dms(&x.p2, &x.b);
    let messages = history(&x.p2, &x.b, convs[0]["id"].as_str().unwrap());
    let local_id = messages[0]["id"].as_str().unwrap().to_owned();
    let remote = x.p2.rt.block_on(state(&x.p2).store.read(move |tx| tx.fed_message_key(&local_id))).unwrap().unwrap();
    let request = json!({"message":remote, "recipient": x.bob});
    let opened = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, request.clone(), "review-fixture-one"));
    assert_eq!(opened["proposal"]["message"], remote);
    assert_eq!(opened["proposal"]["recipient"], x.bob);
    assert_eq!(opened["proposal"]["objective"], "Review the migration plan");
    assert_eq!(opened["proposal"]["acceptanceCondition"], "Return two cautions");
    assert_eq!(opened["proposal"]["readOnly"], true);
    assert_eq!(opened["proposal"]["accepted"], false);
    assert_eq!(opened["proposal"]["reviewDigest"].as_str().unwrap().len(), 64);
    assert!(!opened.to_string().contains("signed-review-1"));
    assert_eq!(opened, x.p1.ok(signed_proposal_review(&x.p1, &x.p2, request.clone(), "review-fixture-two")));
    assert_eq!(code(&signed_proposal_review(&x.p1, &x.p2, request.clone(), "review-fixture-one")), (401, Some("replay")));

    let wrong_user = json!({"message":remote, "recipient":format!("user:some_other_fixture@{}", host(&x.p2))});
    let unknown_message = json!({"message":format!("{}/msg_unknown_fixture",host(&x.p1)), "recipient":x.bob});
    let n1 = signed_proposal_review(&x.p1, &x.p2, wrong_user, "review-fixture-wrong-user");
    let n2 = signed_proposal_review(&x.p1, &x.p2, unknown_message, "review-fixture-wrong-message");
    assert_eq!(code(&n1), (404, Some("partner_proposal_unavailable")));
    assert_eq!(n1, n2);
    pilot(&x.p1, &x.a, false);
    let stopped = signed_proposal_review(&x.p1, &x.p2, request.clone(), "review-fixture-disabled");
    assert_eq!(code(&stopped), (403, Some("partner_proposal_review_stopped")));
    assert_eq!(code(&signed_proposal_review(&x.p1, &x.p2, request, "review-fixture-disabled")), (401, Some("replay")));
    pilot(&x.p1, &x.a, true);
    let inbox_path = format!("/orgs/{}/partner-work-orders/received/review", x.b.id);
    let input = json!({"conversationId":convs[0]["id"], "messageId":messages[0]["id"]});
    let local = x.p2.ok(x.p2.post(&inbox_path, &x.b.token, input.clone()));
    assert_eq!(local["messageId"], messages[0]["id"]);
    assert_eq!(local["proposal"], opened["proposal"]);
    let (not_in_dm, _) = x.p2.join(&x.b.token, &x.b.id, "not-recipient@beta.test", "admin", &[]);
    let db1 = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    let count = || -> i64 { db1.query_row("SELECT count(*) FROM fed_nonces", [], |r| r.get(0)).unwrap() };
    let baseline = count();
    assert_eq!(x.p2.post(&inbox_path, &not_in_dm, input.clone()).0, 403);
    let mut wrong = input.clone();
    wrong["messageId"] = json!("msg_unrelated");
    assert_eq!(x.p2.post(&inbox_path, &x.b.token, wrong).0, 404);
    assert_eq!(baseline, count(), "wrong local membership or message must not reach the origin");
    x.p2.ok(x.p2.put(&format!("/orgs/{}/federation", x.b.id), &x.b.token,
        json!({"enabled":true,"allow":[host(&x.p1)],"deny":[format!("{}/acme",host(&x.p1))]})));
    assert_eq!(code(&x.p2.post(&inbox_path, &x.b.token, input.clone())), (403, Some("partner_proposal_local_policy")));
    allow(&x.p2, &x.b, &[&format!("{}/acme",host(&x.p1))]);
    pilot(&x.p1, &x.a, false);
    assert_eq!(code(&x.p2.post(&inbox_path, &x.b.token, input)), (403, Some("partner_proposal_review_stopped")));
    let acceptance = json!({"message":remote, "recipient":x.bob, "reviewDigest":opened["proposal"]["reviewDigest"]});
    let accept = |origin: &TestPortal, signer: &TestPortal, body: Value, nonce: &str|
        signed_proposal_call(origin, signer, ACCEPT, body, nonce);
    assert_eq!(code(&accept(&x.p1, &x.p2, acceptance.clone(), "accept-pilot-disabled")), (403, Some("partner_proposal_review_stopped")));
    pilot(&x.p1, &x.a, true);
    assert_eq!(x.p1.ok(x.p1.get(&receipt, &x.a.token))["accepted"], false);
    let mut stale = acceptance.clone();
    stale["reviewDigest"] = json!("a".repeat(64));
    assert_eq!(code(&accept(&x.p1, &x.p2, stale, "accept-stale-review")), (409, Some("partner_acceptance_review_changed")));
    let mut other = acceptance.clone();
    other["recipient"] = json!(format!("user:fixture_other@{}", host(&x.p2)));
    assert_eq!(code(&accept(&x.p1, &x.p2, other, "accept-other-reader")), (404, Some("partner_proposal_unavailable")));
    let recipient_path = format!("/orgs/{}/partner-work-orders/received/accept", x.b.id);
    let recipient_confirmation = json!({
        "conversationId":convs[0]["id"], "messageId":messages[0]["id"], "reviewDigest":opened["proposal"]["reviewDigest"],
    });
    let nonce_count = count();
    assert_eq!(x.p2.post(&recipient_path, &not_in_dm, recipient_confirmation.clone()).0, 403);
    assert_eq!(nonce_count, count(), "unrelated local user cannot contact origin to accept");
    let mut stale = recipient_confirmation.clone();
    stale["reviewDigest"] = json!("a".repeat(64));
    assert_eq!(code(&x.p2.post(&recipient_path, &x.b.token, stale)), (409, Some("partner_acceptance_review_changed")));
    x.p2.ok(x.p2.put(&format!("/orgs/{}/federation", x.b.id), &x.b.token,
        json!({"enabled":true,"allow":[host(&x.p1)],"deny":[format!("{}/acme",host(&x.p1))]})));
    assert_eq!(code(&x.p2.post(&recipient_path, &x.b.token, recipient_confirmation.clone())), (403, Some("partner_proposal_local_policy")));
    assert_eq!(x.p1.ok(x.p1.get(&receipt, &x.a.token))["accepted"], false, "scoped local denial must stop before signed ACCEPT");
    allow(&x.p2, &x.b, &[&format!("{}/acme",host(&x.p1))]);

    let (first, second) = std::thread::scope(|t| {
        let a = t.spawn(|| x.p2.post(&recipient_path, &x.b.token, recipient_confirmation.clone()));
        let b = t.spawn(|| x.p2.post(&recipient_path, &x.b.token, recipient_confirmation.clone()));
        (a.join().unwrap(), b.join().unwrap())
    });
    let received_acceptance = x.p2.ok(first);
    assert_eq!(received_acceptance, x.p2.ok(second));
    assert_eq!(received_acceptance["messageId"], messages[0]["id"]);
    let agreement = json!({"agreement":received_acceptance["agreement"]});
    assert_eq!(agreement["agreement"]["message"], remote);
    assert_eq!(agreement["agreement"]["recipient"], x.bob);
    assert_eq!(agreement["agreement"]["accepted"], true);
    assert_eq!(agreement["agreement"]["workStarted"], false);
    assert_eq!(x.p1.ok(x.p1.get(&receipt, &x.a.token))["accepted"], true);
    assert_eq!(x.p2.ok(x.p2.post(&inbox_path, &x.b.token, json!({"conversationId":convs[0]["id"], "messageId":messages[0]["id"]})))["proposal"]["accepted"], true);
    restart_origin(&mut x.p1);
    assert_eq!(x.p1.ok(accept(&x.p1, &x.p2, acceptance, "accept-confirm-restart")), agreement);
    assert_eq!(history(&x.p2, &x.b, convs[0]["id"].as_str().unwrap()).len(), 1);
    let db1 = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    assert_eq!(db1.query_row("SELECT count(*) FROM p69_partner_proposal_acceptance", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    assert_eq!(db1.query_row("SELECT count(*) FROM work_orders", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    let db = rusqlite::Connection::open(x.p2._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM work_orders", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

#[test]
fn partner_counter_preserves_original_and_cannot_race_original_acceptance() {
    use mini_portal::federation::partner_orders::{ACCEPT,COUNTER};
    let mut x = pair();
    let (neighbor, _) = x.p1.join(&x.a.token, &x.a.id, "counter-neighbor@acme.test", "admin", &[]);
    pilot(&x.p1, &x.a, true);
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let make = |x: &Pair, id: &str| {
        let proposal = json!({"recipient":x.bob,"objective":"Review the plan","acceptanceCondition":"Return two notes"});
        let d = x.p1.ok(x.p1.post(&format!("{root}/preview"), &x.a.token, proposal.clone()));
        x.p1.ok(x.p1.post(&format!("{root}/drafts"), &x.a.token, json!({
            "requestId":id,"reviewDigest":d["reviewDigest"],"proposal":proposal
        })));
        let p = x.p1.ok(x.p1.get(&format!("{root}/drafts/{id}/send-preview"), &x.a.token));
        let url = format!("{root}/proposals/{id}");
        x.p1.ok(x.p1.post(&url, &x.a.token, json!({"sendDigest":p["sendDigest"]})));
        deliver(&x.p1);
        for _ in 0..40 {
            if x.p1.ok(x.p1.get(&url, &x.a.token))["delivery"] == "delivered" { break; }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        assert_eq!(x.p1.ok(x.p1.get(&url, &x.a.token))["delivery"], "delivered");
        let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
        let message: String = db.query_row("SELECT message_id FROM p69_partner_proposals WHERE request_id=?1", [id], |r| r.get(0)).unwrap();
        format!("{}/{message}", host(&x.p1))
    };
    let m1 = make(&x, "counter-order-1");
    let m2 = make(&x, "counter-order-2");
    let request1 = json!({"message":m1,"recipient":x.bob});
    let request2 = json!({"message":m2,"recipient":x.bob});
    let review1 = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, request1.clone(), "counter-review-a"));
    let review2 = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, request2.clone(), "counter-review-b"));
    let d1 = &review1["proposal"]["reviewDigest"];
    let d2 = &review2["proposal"]["reviewDigest"];
    let new_terms = json!({
        "message":m1,"recipient":x.bob,"reviewDigest":d1,
        "objective":"Review the rollout and restore plans","acceptanceCondition":"Return three notes"
    });
    let path = format!("{root}/proposals/counter-order-1/counter");
    assert!(x.p1.ok(x.p1.get(&path, &x.a.token))["counter"].is_null());

    let mut wrong = new_terms.clone();
    wrong["recipient"] = json!(format!("user:wrong_fixture@{}", host(&x.p2)));
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, COUNTER, wrong, "counter-invalid-reader")), (404, Some("partner_proposal_unavailable")));
    let mut stale = new_terms.clone();
    stale["reviewDigest"] = d2.clone();
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, COUNTER, stale, "counter-stale-base")), (409, Some("partner_acceptance_review_changed")));

    let threads = dms(&x.p2, &x.b);
    let cid = threads[0]["id"].as_str().unwrap();
    let delivered = history(&x.p2, &x.b, cid);
    assert_eq!(delivered.len(), 2);
    let receive = format!("/orgs/{}/partner-work-orders/received", x.b.id);
    let status = format!("{receive}/counter-status");
    let submit = format!("{receive}/counter");
    let ids = json!({"conversationId":cid,"messageId":delivered[0]["id"]});
    let local = json!({
        "conversationId":cid,"messageId":delivered[0]["id"],"reviewDigest":d1,
        "objective":new_terms["objective"],"acceptanceCondition":new_terms["acceptanceCondition"]
    });
    assert!(x.p2.ok(x.p2.post(&status, &x.b.token, ids.clone()))["counter"].is_null());
    assert_eq!(x.p2.post(&submit, &x.b.token, json!({
        "conversationId":cid,"messageId":delivered[0]["id"],"reviewDigest":d2,
        "objective":new_terms["objective"],"acceptanceCondition":new_terms["acceptanceCondition"]
    })).0, 409);
    x.p2.ok(x.p2.put(&format!("/orgs/{}/federation", x.b.id), &x.b.token,
        json!({"enabled":true,"allow":[host(&x.p1)],"deny":[format!("{}/acme",host(&x.p1))]})));
    assert_eq!(code(&x.p2.post(&submit, &x.b.token, local.clone())), (403, Some("partner_proposal_local_policy")));
    assert!(x.p1.ok(x.p1.get(&path, &x.a.token))["counter"].is_null());
    allow(&x.p2, &x.b, &[&format!("{}/acme",host(&x.p1))]);
    let local_receipt = x.p2.ok(x.p2.post(&submit, &x.b.token, local));
    assert_eq!(local_receipt["messageId"], delivered[0]["id"]);
    assert_eq!(local_receipt, x.p2.ok(x.p2.post(&status, &x.b.token, ids)));
    let pending = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, COUNTER, new_terms.clone(), "counter-record-one"));
    assert_eq!(pending["counter"], local_receipt["counter"]);
    let retry = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, COUNTER, new_terms.clone(), "counter-record-again"));
    assert_eq!(pending,retry);
    assert_eq!(pending["counter"]["revision"], 2);
    assert_eq!(pending["counter"]["state"], "pending");
    assert_eq!(pending["counter"]["baseReviewDigest"], *d1);
    assert_eq!(pending["counter"]["objective"], "Review the rollout and restore plans");
    assert_eq!(x.p1.ok(x.p1.get(&path, &x.a.token))["counter"], pending["counter"]);
    assert_eq!(x.p1.get(&path, &neighbor).0, 404);
    let mut other = new_terms.clone();
    other["acceptanceCondition"] = json!("One note");
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, COUNTER, other, "counter-overwrite")), (409, Some("partner_counter_exists")));
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, ACCEPT, json!({"message":m1,"recipient":x.bob,"reviewDigest":d1}), "counter-block-original")), (409, Some("partner_counter_pending")));
    let unchanged = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, request1, "counter-original-unchanged"));
    assert_eq!(unchanged, review1);

    let first_agreement = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, ACCEPT, json!({"message":m2,"recipient":x.bob,"reviewDigest":d2}), "counter-original-accepted"));
    assert_eq!(first_agreement["agreement"]["accepted"], true);
    let mut too_late = new_terms.clone();
    too_late["message"] = json!(m2);
    too_late["reviewDigest"] = d2.clone();
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, COUNTER, too_late, "counter-after-accept")), (409, Some("partner_counter_after_acceptance")));
    let sender_view = x.p1.ok(x.p1.get(&path, &x.a.token));
    assert_eq!(sender_view["original"]["objective"], "Review the plan");
    assert_eq!(sender_view["counter"]["objective"], "Review the rollout and restore plans");
    assert!(sender_view["decision"].is_null());
    let digest = sender_view["counter"]["counterDigest"].clone();
    let decision = json!({"counterDigest":digest, "choice":"accept"});
    assert_eq!(x.p1.post(&path, &neighbor, decision.clone()).0, 404);
    assert_eq!(code(&x.p1.post(&path, &x.a.token, json!({"counterDigest":d1,"choice":"accept"}))), (409, Some("partner_counter_review_changed")));
    pilot(&x.p1, &x.a, false);
    assert_eq!(code(&x.p1.post(&path, &x.a.token, decision.clone())), (403, Some("partner_counter_decision_blocked")));
    pilot(&x.p1, &x.a, true);
    let (a,b) = std::thread::scope(|t| {
        let a = t.spawn(|| x.p1.post(&path, &x.a.token, decision.clone()));
        let b = t.spawn(|| x.p1.post(&path, &x.a.token, decision.clone()));
        (a.join().unwrap(),b.join().unwrap())
    });
    let accepted = x.p1.ok(a);
    assert_eq!(accepted,x.p1.ok(b));
    assert_eq!(accepted["decision"]["choice"], "accept");
    assert_eq!(accepted["decision"]["workStarted"], false);
    assert_eq!(accepted["counter"]["accepted"], true);
    assert_eq!(accepted["counter"]["state"], "accepted");
    assert_eq!(x.p1.ok(x.p1.get(&format!("{root}/proposals/counter-order-1"), &x.a.token))["accepted"], true);
    assert_eq!(code(&x.p1.post(&path, &x.a.token, json!({"counterDigest":digest,"choice":"decline"}))), (409, Some("partner_counter_decided")));
    let original = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, json!({"message":m1,"recipient":x.bob}), "original-not-agreed-after-counter"));
    assert_eq!(original["proposal"]["accepted"], false);
    let observed = x.p2.ok(x.p2.post(&status, &x.b.token, json!({"conversationId":cid,"messageId":delivered[0]["id"]})));
    assert_eq!(observed["counter"]["state"], "accepted");
    assert_eq!(observed["counter"]["counterDigest"], digest);

    let m3 = make(&x, "counter-order-3");
    let initial3 = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, json!({"message":m3,"recipient":x.bob}), "counter-review-c"));
    let d3 = &initial3["proposal"]["reviewDigest"];
    let unused = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, COUNTER, json!({
        "message":m3,"recipient":x.bob,"reviewDigest":d3,"objective":"A different scope","acceptanceCondition":"One note"
    }), "counter-to-decline"));
    let decline_path = format!("{root}/proposals/counter-order-3/counter");
    let reject = json!({"counterDigest":unused["counter"]["counterDigest"],"choice":"decline"});
    let declined = x.p1.ok(x.p1.post(&decline_path, &x.a.token, reject.clone()));
    assert_eq!(declined,x.p1.ok(x.p1.post(&decline_path, &x.a.token, reject)));
    assert_eq!(declined["counter"]["state"], "declined");
    assert_eq!(declined["counter"]["accepted"], false);
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, ACCEPT, json!({"message":m3,"recipient":x.bob,"reviewDigest":d3}), "no-accept-after-decline")), (409, Some("partner_counter_superseded")));
    restart_origin(&mut x.p1);
    let replayed = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, COUNTER, new_terms, "counter-after-restart"));
    assert_eq!(replayed["counter"]["state"], "accepted");
    assert_eq!(replayed["counter"]["proposedAt"], pending["counter"]["proposedAt"]);
    assert_eq!(replayed["counter"]["counterDigest"], digest);
    assert_eq!(x.p1.ok(x.p1.post(&path, &x.a.token, decision)),accepted);
    assert_eq!(x.p1.ok(x.p1.get(&decline_path, &x.a.token)),declined);
    let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM p69_partner_proposal_counters", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
    assert_eq!(db.query_row("SELECT count(*) FROM p69_partner_proposal_acceptance", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
    assert_eq!(db.query_row("SELECT count(*) FROM work_orders", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    let threads = dms(&x.p2, &x.b);
    assert_eq!(history(&x.p2, &x.b, threads[0]["id"].as_str().unwrap()).len(), 3, "only the three explicit initial proposals left the origin");
}

#[test]
#[ignore = "requires installed Portal JS dependencies and Corepack"]
fn rendered_recipient_counter_recovers_without_editing_or_accepting_the_original() {
    let x = pair();
    let workspaces: Vec<_> = [(&x.p1, &x.a), (&x.p2, &x.b)].into_iter().map(|(portal, org)| {
        let workspace = portal.ok(portal.post(&format!("/orgs/{}/workspaces", org.id), &org.token,
            json!({"name":"Counteroffer test workspace"})));
        (portal, org, workspace["workspace"]["id"].as_str().unwrap().to_string())
    }).collect();
    pilot(&x.p1, &x.a, true);
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let terms = json!({"recipient":x.bob,"objective":"Verify the partner release","acceptanceCondition":"Return two deployment notes"});
    let preview = x.p1.ok(x.p1.post(&format!("{root}/preview"), &x.a.token, terms.clone()));
    let id = "rendered-counter-1";
    x.p1.ok(x.p1.post(&format!("{root}/drafts"), &x.a.token, json!({"requestId":id,"proposal":terms,"reviewDigest":preview["reviewDigest"]})));
    let review = x.p1.ok(x.p1.get(&format!("{root}/drafts/{id}/send-preview"), &x.a.token));
    let proposal = format!("{root}/proposals/{id}");
    x.p1.ok(x.p1.post(&proposal, &x.a.token, json!({"sendDigest":review["sendDigest"]})));
    deliver(&x.p1);
    for _ in 0..40 {
        if x.p1.ok(x.p1.get(&proposal, &x.a.token))["delivery"] == "delivered" { break; }
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
    assert_eq!(x.p1.ok(x.p1.get(&proposal, &x.a.token))["delivery"], "delivered");
    let dms = dms(&x.p2, &x.b);
    let cid = dms[0]["id"].as_str().unwrap();
    let incoming = history(&x.p2, &x.b, cid);
    let mut recipient = std::process::Command::new("corepack");
    recipient
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/received-partner-proposal.test.ts"])
        .env("MINI_P69_RECEIVER_BASE", &x.p2.base)
        .env("MINI_P69_RECEIVER_TOKEN", &x.b.token)
        .env("MINI_P69_RECEIVER_ORG", &x.b.id)
        .env("MINI_P69_RECEIVER_USER", &x.b.user)
        .env("MINI_P69_REVIEW_ORIGIN", host(&x.p1))
        .env("MINI_P69_REVIEW_CONVERSATION", cid)
        .env("MINI_P69_REVIEW_MESSAGE", incoming[0]["id"].as_str().unwrap());
    let result = recipient.args(["-t","confirms and recovers one exact counteroffer"])
        .env("MINI_P69_COUNTER_CASE", "1")
        .status().expect("Corepack runs rendered counter fixture");
    assert!(result.success(), "rendered recipient counteroffer");
    let receipt = x.p1.ok(x.p1.get(&format!("{proposal}/counter"), &x.a.token));
    assert_eq!(receipt["counter"]["objective"], "Review release and recovery");
    assert_eq!(receipt["counter"]["accepted"], false);
    assert_eq!(x.p1.ok(x.p1.get(&proposal, &x.a.token))["accepted"], false);

    let sender = std::process::Command::new("corepack")
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/partner-work-orders.test.ts","-t","sender compares and recovers the exact revised agreement"])
        .env("MINI_P69_COUNTER_ORIGIN_BASE", &x.p1.base)
        .env("MINI_P69_AUTHOR_TOKEN", &x.a.token)
        .env("MINI_P69_ORG", &x.a.id)
        .env("MINI_P69_RECIPIENT", &x.bob)
        .status().expect("Corepack runs rendered sender counter decision fixture");
    assert!(sender.success(), "rendered sender decides only the exact revised terms");
    let settled = x.p1.ok(x.p1.get(&format!("{proposal}/counter"), &x.a.token));
    assert_eq!(settled["original"], receipt["original"]);
    assert_eq!(settled["decision"]["choice"], "accept");
    assert_eq!(settled["decision"]["counterDigest"], receipt["counter"]["counterDigest"]);
    assert_eq!(settled["decision"]["workStarted"], false);
    let observed = std::process::Command::new("corepack")
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/received-partner-proposal.test.ts","-t","recipient reads revised agreement"])
        .envs(recipient.get_envs().filter_map(|(key, value)| value.map(|value| (key, value))))
        .env("MINI_P69_SETTLED_COUNTER_CASE", "1")
        .status().expect("Corepack runs rendered recipient decision fixture");
    assert!(observed.success(), "recipient sees the exact revised agreement");
    let ids = json!({"conversationId":cid,"messageId":incoming[0]["id"]});
    let inbox = format!("/orgs/{}/partner-work-orders/received", x.b.id);
    assert_eq!(x.p2.ok(x.p2.post(&format!("{inbox}/counter-status"), &x.b.token, ids.clone()))["counter"], settled["counter"]);
    assert_eq!(x.p2.ok(x.p2.post(&format!("{inbox}/review"), &x.b.token, ids))["proposal"]["accepted"], false);
    assert_eq!(x.p1.ok(x.p1.get(&proposal, &x.a.token))["accepted"], true);
    for (portal, org, workspace) in workspaces {
        let orders = portal.ok(portal.get(&format!("/workspaces/{workspace}/work-orders"), &org.token));
        assert_eq!(orders["sent"], json!([]));
        assert_eq!(orders["received"], json!([]));
    }
    assert_eq!(incoming, history(&x.p2, &x.b, cid));
}

#[test]
fn withdrawal_closes_late_delivery_and_loses_to_an_existing_agreement() {
    exercise_proposal_withdrawal(false);
}

#[test]
#[ignore = "requires installed Portal JS dependencies and Corepack"]
fn rendered_recipient_can_read_withdrawn_terms_after_reconnect() {
    exercise_proposal_withdrawal(true);
}

fn exercise_proposal_withdrawal(rendered: bool) {
    use mini_portal::federation::partner_orders::{ACCEPT, COUNTER};
    const COUNTER_STATUS: &str = "/fed/v1/partner-proposal-counter-status";
    let mut x = pair();
    pilot(&x.p1, &x.a, true);
    let (neighbor, _) = x.p1.join(&x.a.token, &x.a.id, "withdrawal-neighbor@acme.test", "admin", &[]);
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let make = |x: &Pair, id: &str| {
        let proposal = json!({"recipient":x.bob,"objective":"Review the handoff","acceptanceCondition":"Return two notes"});
        let review = x.p1.ok(x.p1.post(&format!("{root}/preview"), &x.a.token, proposal.clone()));
        x.p1.ok(x.p1.post(&format!("{root}/drafts"), &x.a.token, json!({
            "requestId": id, "reviewDigest": review["reviewDigest"], "proposal": proposal
        })));
        let preview = x.p1.ok(x.p1.get(&format!("{root}/drafts/{id}/send-preview"), &x.a.token));
        let path = format!("{root}/proposals/{id}");
        let posted = x.p1.ok(x.p1.post(&path, &x.a.token, json!({"sendDigest":preview["sendDigest"]})));
        assert_eq!(posted["accepted"], false);
        let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
        let m: String = db.query_row("SELECT message_id FROM p69_partner_proposals WHERE request_id=?1", [id], |r| r.get(0)).unwrap();
        (path, format!("{}/{m}", host(&x.p1)))
    };
    let wait_for_delivery = |x: &Pair, path: &str| {
        for _ in 0..40 {
            if x.p1.ok(x.p1.get(path, &x.a.token))["delivery"] == "delivered" { return; }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
        let request = path.rsplit('/').next().unwrap();
        let outbox = db.query_row(
            "SELECT o.state,o.attempts,o.next_at,o.last_error FROM fed_outbox o JOIN p69_partner_proposals p ON p.message_id=o.message_id WHERE p.request_id=?1",
            [request], |r| Ok((r.get::<_, String>(0)?,r.get::<_, i64>(1)?,r.get::<_, i64>(2)?,r.get::<_, Option<String>>(3)?)));
        panic!("Fixture delivery for {request} was not confirmed: {outbox:?}");
    };

    // Keep the recipient genuinely offline until the original has been withdrawn.
    let remote = x.p2.portal.take().unwrap();
    let listen = remote.addr();
    x.p2.rt.block_on(remote.shutdown());
    let (late, lm) = make(&x, "withdrawal-late");
    let w = format!("{late}/withdrawal");
    let preview = x.p1.ok(x.p1.get(&w, &x.a.token));
    assert_eq!(preview["revision"], 1);
    assert_eq!(preview["canWithdraw"], true);
    assert_eq!(preview["objective"], "Review the handoff");
    let exact = json!({"revision":1,"digest":preview["digest"]});
    assert_eq!(x.p1.get(&w, &neighbor).0, 404);
    assert_eq!(x.p1.post(&w, &neighbor, exact.clone()).0, 404);
    let withdrawn = x.p1.ok(x.p1.post(&w, &x.a.token, exact.clone()));
    assert_eq!(withdrawn["withdrawal"]["workStarted"], false);
    assert_ne!(x.p1.ok(x.p1.get(&late, &x.a.token))["delivery"], "delivered");
    assert_eq!(x.p1.ok(x.p1.post(&w, &x.a.token, exact.clone())), withdrawn);

    let reopened = x.p2.rt.block_on(mini_portal::serve(mini_portal::PortalConfig {
        data_dir: x.p2._dir.as_ref().unwrap().path().to_path_buf(),
        listen,
        public_url: None,
        seed_demo: false, closed: Some(false), seed_packages: vec![], federation: Some(true),
        federation_insecure_local: Some(true), shared_bots: None,
    })).unwrap();
    x.p2.portal = Some(reopened);
    // Reconnect the origin at the same address, clearing its cached offline discovery result.
    let origin_listen = x.p1.portal.as_ref().unwrap().addr();
    restart_at(&mut x.p1, origin_listen);
    x.p1.rt.block_on(outbox::deliver_due(state(&x.p1), mini_portal::mini_contract::now_ms() + 150_000)).unwrap();
    wait_for_delivery(&x, &late);
    let received_path = format!("/orgs/{}/partner-work-orders/received", x.b.id);
    let dm = dms(&x.p2, &x.b)[0]["id"].as_str().unwrap().to_owned();
    let late_ids = json!({"conversationId":dm,"messageId":history(&x.p2, &x.b, &dm)[0]["id"]});
    let late_read = json!({"message":lm,"recipient":x.bob});
    let observed = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, late_read.clone(), "withdrawal-read-late"));
    assert_eq!(observed["proposal"]["withdrawnAt"], withdrawn["withdrawal"]["withdrawnAt"]);
    assert_eq!(observed["proposal"]["accepted"], false);
    let late_local = x.p2.ok(x.p2.post(&format!("{received_path}/review"), &x.b.token, late_ids.clone()));
    assert_eq!(late_local["proposal"], observed["proposal"]);
    let local_consent = json!({"conversationId":dm,"messageId":late_ids["messageId"],"reviewDigest":observed["proposal"]["reviewDigest"]});
    assert_eq!(code(&x.p2.post(&format!("{received_path}/accept"), &x.b.token, local_consent)), (409, Some("partner_proposal_withdrawn")));
    let late_accept = json!({"message":lm,"recipient":x.bob,"reviewDigest":observed["proposal"]["reviewDigest"]});
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, ACCEPT, late_accept, "withdrawal-accept-late")), (409, Some("partner_proposal_withdrawn")));

    let mut outcomes = Vec::new();
    for (id, withdrawal_first) in [("withdraw-first", true), ("accept-first", false)] {
        let (path, message) = make(&x, id);
        deliver(&x.p1);
        wait_for_delivery(&x, &path);
        let local_ids = json!({"conversationId":dm,"messageId":history(&x.p2, &x.b, &dm).last().unwrap()["id"]});
        let w_path = format!("{path}/withdrawal");
        let c_path = format!("{path}/counter");
        let old = x.p1.ok(x.p1.get(&w_path, &x.a.token));
        let read_body = json!({"message":message,"recipient":x.bob});
        let original = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, read_body.clone(), &format!("withdrawal-orig-{id}")));
        let consent = json!({"message":message,"recipient":x.bob,"reviewDigest":original["proposal"]["reviewDigest"]});
        let counter_body = json!({
            "message":message,"recipient":x.bob,"reviewDigest":original["proposal"]["reviewDigest"],
            "objective":"Review recovery too","acceptanceCondition":"Return two notes and a recovery check"
        });
        let counter = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, COUNTER, counter_body.clone(), &format!("withdrawal-counter-{id}")));
        assert_eq!(code(&x.p1.post(&w_path, &x.a.token, json!({"revision":1,"digest":old["digest"]}))), (409, Some("partner_withdrawal_review_changed")));
        let preview = x.p1.ok(x.p1.get(&w_path, &x.a.token));
        assert_eq!(preview["revision"], 2);
        assert_eq!(preview["objective"], "Review recovery too");
        assert_eq!(preview["digest"], counter["counter"]["counterDigest"]);
        let withdraw = json!({"revision":2,"digest":preview["digest"]});
        let accept = json!({"choice":"accept","counterDigest":preview["digest"]});
        if withdrawal_first {
            let receipt = if rendered {
                let status = std::process::Command::new("corepack")
                    .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
                    .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/partner-work-orders.test.ts","-t","sender withdraws the reviewed revision once and recovers the receipt"])
                    .env("MINI_P69_WITHDRAWAL_ORIGIN_BASE", &x.p1.base)
                    .env("MINI_P69_WITHDRAWAL_REQUEST", id)
                    .env("MINI_P69_AUTHOR_TOKEN", &x.a.token)
                    .env("MINI_P69_ORG", &x.a.id)
                    .env("MINI_P69_RECIPIENT", &x.bob)
                    .status().expect("Corepack runs the sender withdrawal fixture");
                assert!(status.success(), "sender explicitly withdrew the reviewed revision and recovered its receipt");
                x.p1.ok(x.p1.get(&w_path, &x.a.token))
            } else {
                x.p1.ok(x.p1.post(&w_path, &x.a.token, withdraw.clone()))
            };
            assert_eq!(code(&x.p1.post(&c_path, &x.a.token, accept)), (409, Some("partner_proposal_withdrawn")));
            assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, ACCEPT, consent, "withdrawal-prior-consent")), (409, Some("partner_proposal_withdrawn")));
            assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, COUNTER, counter_body, "withdrawal-stale-counter")), (409, Some("partner_proposal_withdrawn")));
            outcomes.push((path, read_body, original, "withdrawn", receipt["withdrawal"].clone(), local_ids));
        } else {
            let agreement = x.p1.ok(x.p1.post(&c_path, &x.a.token, accept.clone()));
            assert_eq!(code(&x.p1.post(&w_path, &x.a.token, withdraw)), (409, Some("partner_withdrawal_closed")));
            assert_eq!(x.p1.ok(x.p1.post(&c_path, &x.a.token, accept)), agreement);
            outcomes.push((path, read_body, original, "accepted", Value::Null, local_ids));
        }
        assert_eq!(x.p1.ok(x.p1.get(&w_path, &x.a.token))["canWithdraw"], false);
    }

    restart_at(&mut x.p1, origin_listen);
    assert_eq!(x.p1.ok(x.p1.post(&w, &x.a.token, exact)), withdrawn);
    let late_again = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, late_read, "withdrawal-reconnect-late"));
    assert_eq!(late_again, observed);
    for (path, read, original, status, marker, local_ids) in outcomes {
        let sender = x.p1.ok(x.p1.get(&format!("{path}/counter"), &x.a.token));
        let recipient = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, COUNTER_STATUS, read.clone(), &format!("withdrawal-reopen-{status}")));
        assert_eq!(sender["counter"], recipient["counter"]);
        assert_eq!(sender["counter"]["state"], status);
        assert_eq!(sender["withdrawal"], marker);
        assert_eq!(sender["original"]["objective"], "Review the handoff");
        let mut review = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, read, &format!("withdrawal-review-{status}")));
        let local_review = x.p2.ok(x.p2.post(&format!("{received_path}/review"), &x.b.token, local_ids.clone()));
        assert_eq!(local_review["proposal"], review["proposal"]);
        let local_counter = x.p2.ok(x.p2.post(&format!("{received_path}/counter-status"), &x.b.token, local_ids.clone()));
        assert_eq!(local_counter["counter"], sender["counter"]);
        if status == "withdrawn" {
            let stale = json!({"conversationId":dm,"messageId":local_ids["messageId"],"reviewDigest":original["proposal"]["reviewDigest"],
                "objective":"Reopen the retired review","acceptanceCondition":"Return another note"});
            assert_eq!(code(&x.p2.post(&format!("{received_path}/counter"), &x.b.token, stale)), (409, Some("partner_proposal_withdrawn")));
            if rendered {
                let rendered = std::process::Command::new("corepack")
                    .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
                    .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/received-partner-proposal.test.ts","-t","recipient renders the verified withdrawal after reconnect"])
                    .env("MINI_P69_RECEIVER_BASE", &x.p2.base)
                    .env("MINI_P69_RECEIVER_TOKEN", &x.b.token)
                    .env("MINI_P69_RECEIVER_ORG", &x.b.id)
                    .env("MINI_P69_RECEIVER_USER", &x.b.user)
                    .env("MINI_P69_REVIEW_ORIGIN", host(&x.p1))
                    .env("MINI_P69_REVIEW_CONVERSATION", &dm)
                    .env("MINI_P69_REVIEW_MESSAGE", local_ids["messageId"].as_str().unwrap())
                    .env("MINI_P69_RECEIVER_WITHDRAWAL_CASE", "1")
                    .status().expect("Corepack runs the read-only withdrawn-message fixture");
                assert!(rendered.success(), "rendered withdrawal after reconnect");
            }
            assert_eq!(review["proposal"].as_object_mut().unwrap().remove("withdrawnAt").unwrap(), marker["withdrawnAt"]);
        }
        assert_eq!(review, original);
    }
    let threads = dms(&x.p2, &x.b);
    assert_eq!(history(&x.p2, &x.b, threads[0]["id"].as_str().unwrap()).len(), 3);
    assert!(mailbox(&x.p2, &x.b).is_empty());
    for portal in [&x.p1, &x.p2] {
        let db = rusqlite::Connection::open(portal._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
        assert_eq!(db.query_row("SELECT count(*) FROM work_orders", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    }
}

#[test]
fn result_preview_pins_an_existing_named_share_to_the_exact_agreement_without_writing() {
    exercise_partner_result_attachment(false);
}

#[test]
#[ignore = "requires installed Portal JS dependencies and Corepack"]
fn rendered_sender_attaches_an_existing_share_and_recovers_exact_receipt() {
    exercise_partner_result_attachment(true);
}

fn exercise_partner_result_attachment(rendered: bool) {
    use mini_portal::federation::partner_orders::{RESULT_ACCEPT, RESULT_DECISION, RESULT_OPEN, RESULT_STATUS, ACCEPT, COUNTER};
    let mut x = pair();
    pilot(&x.p1, &x.a, true);
    let (neighbor, _) = x.p1.join(&x.a.token, &x.a.id, "result-neighbor@acme.test", "admin", &[]);
    let (local_neighbor, _) = x.p2.join(&x.b.token, &x.b.id, "recipient-result-neighbor@beta.test", "admin", &[]);
    let origin_listen = x.p1.portal.as_ref().unwrap().addr();
    let another = new_org(&x.p2, "another-result@beta.test", "another-result");
    allow(&x.p2, &another, &[&format!("{}/acme",host(&x.p1))]);
    let wrong_recipient = format!("user:{}@{}", another.user, host(&x.p2));
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let snapshot = |author: &str| {
        x.p1.ok(x.p1.post(&format!("/orgs/{}/snapshots", x.a.id), author,
            json!({"title":"Launch packet","kind":"report","content":"Only the approved fixture result","projectId":x.project})))["snapshot"]["id"].clone()
    };
    let make_share = |author: &str, snapshot: Value, recipient: &str| {
        x.p1.ok(x.p1.post(&shares(&x.a), author, json!({"snapshotId":snapshot,"recipient":recipient})))["share"]["id"].clone()
    };
    let named = make_share(&x.a.token, json!(x.snapshot), &x.bob);
    let same_title = make_share(&x.a.token, snapshot(&x.a.token), &x.bob);
    let other_human = make_share(&x.a.token, snapshot(&x.a.token), &wrong_recipient);
    let other_space = x.p1.ok(x.p1.post(&format!("/orgs/{}/workspaces", x.a.id), &neighbor, json!({"name":"Neighbor result workspace"})));
    let other_ws = other_space["workspace"]["id"].as_str().unwrap();
    let other_project = x.p1.ok(x.p1.post(&format!("/workspaces/{other_ws}/projects"), &neighbor, json!({"name":"Neighbor project"})));
    let other_snapshot = x.p1.ok(x.p1.post(&format!("/orgs/{}/snapshots", x.a.id), &neighbor, json!({
        "title":"Launch packet","kind":"report","content":"Neighbor-author fixture","projectId":other_project["project"]["id"],
    })));
    let other_author = make_share(&neighbor, other_snapshot["snapshot"]["id"].clone(), &x.bob);
    let revoked_snapshot = snapshot(&x.a.token);
    let snapshot_share = make_share(&x.a.token, revoked_snapshot.clone(), &x.bob);
    let expired_snapshot = snapshot(&x.a.token);
    let expired_share = make_share(&x.a.token, expired_snapshot.clone(), &x.bob);
    let publish = |x: &Pair, id: &str| {
        let terms = json!({"recipient":x.bob, "objective":"Review the same release", "acceptanceCondition":"Provide two checks"});
        let review = x.p1.ok(x.p1.post(&format!("{root}/preview"), &x.a.token, terms.clone()));
        x.p1.ok(x.p1.post(&format!("{root}/drafts"), &x.a.token, json!({"requestId":id,"proposal":terms,"reviewDigest":review["reviewDigest"]})));
        let send = x.p1.ok(x.p1.get(&format!("{root}/drafts/{id}/send-preview"), &x.a.token));
        let url = format!("{root}/proposals/{id}");
        x.p1.ok(x.p1.post(&url, &x.a.token, json!({"sendDigest":send["sendDigest"]})));
        deliver(&x.p1);
        for _ in 0..40 {
            if x.p1.ok(x.p1.get(&url, &x.a.token))["delivery"] == "delivered" { break; }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        assert_eq!(x.p1.ok(x.p1.get(&url, &x.a.token))["delivery"], "delivered");
        let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
        let id: String = db.query_row("SELECT message_id FROM p69_partner_proposals WHERE request_id=?1", [id], |r| r.get(0)).unwrap();
        (url, format!("{}/{id}",host(&x.p1)))
    };
    let (first, fm) = publish(&x, "result-preview-one");
    let (second, sm) = publish(&x, "result-preview-two");
    let (closed, _) = publish(&x, "result-preview-withdrawn");
    let withdrawn = x.p1.ok(x.p1.get(&format!("{closed}/withdrawal"), &x.a.token));
    x.p1.ok(x.p1.post(&format!("{closed}/withdrawal"), &x.a.token, json!({"revision":1,"digest":withdrawn["digest"]})));
    let first_path = format!("{first}/result-preview");
    let second_path = format!("{second}/result-preview");
    let candidate = json!({"shareId":named});
    for path in [&first_path, &second_path, &format!("{closed}/result-preview")] {
        assert_eq!(code(&x.p1.post(path, &x.a.token, candidate.clone())), (409, Some("partner_result_agreement_required")));
    }
    let first_terms = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, json!({"message":fm,"recipient":x.bob}), "result-first-review"));
    let first_digest = &first_terms["proposal"]["reviewDigest"];
    x.p1.ok(signed_proposal_call(&x.p1, &x.p2, ACCEPT, json!({"message":fm,"recipient":x.bob,"reviewDigest":first_digest}), "result-first-accept"));
    let second_terms = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, json!({"message":sm,"recipient":x.bob}), "result-second-review"));
    let counter = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, COUNTER, json!({
        "message":sm,"recipient":x.bob,"reviewDigest":second_terms["proposal"]["reviewDigest"],
        "objective":"Review release and recovery","acceptanceCondition":"Provide two recovery checks",
    }), "result-second-counter"));
    let v2 = &counter["counter"]["counterDigest"];
    assert_eq!(code(&x.p1.post(&second_path, &x.a.token, candidate.clone())), (409, Some("partner_result_agreement_required")));
    x.p1.ok(x.p1.post(&format!("{second}/counter"), &x.a.token, json!({"counterDigest":v2,"choice":"accept"})));
    let before = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    let receipt_before = x.p1.ok(x.p1.get(&first, &x.a.token));
    let threads = dms(&x.p2, &x.b);
    let cid = threads[0]["id"].as_str().unwrap();
    let message_count = history(&x.p2, &x.b, cid).len();
    let a = x.p1.ok(x.p1.post(&first_path, &x.a.token, candidate.clone()));
    let b = x.p1.ok(x.p1.post(&second_path, &x.a.token, candidate.clone()));
    assert_eq!(a["state"], "resultPreviewOnly");
    assert_eq!(a["shareId"], named);
    assert_eq!(a["recipient"], x.bob);
    assert_eq!(a["title"], "Launch packet");
    assert_eq!(a["kind"], "report");
    assert_eq!(a["agreement"], json!({"revision":1,"digest":first_digest}));
    assert_eq!(b["agreement"], json!({"revision":2,"digest":v2}));
    assert_eq!(a["workStarted"], false);
    assert_eq!(a["resultDigest"].as_str().unwrap().len(), 64);
    assert_ne!(a["resultDigest"], b["resultDigest"]);
    let sibling = x.p1.ok(x.p1.post(&first_path, &x.a.token, json!({"shareId":same_title})));
    assert_eq!(a["title"], sibling["title"]);
    assert_ne!(a["resultDigest"], sibling["resultDigest"]);
    assert!(a.get("content").is_none() && a.get("reference").is_none() && a.get("projectId").is_none() && a.get("snapshotId").is_none());
    assert!(!a.to_string().contains("Q3 plan"));
    assert_eq!(code(&x.p1.post(&first_path, &x.a.token, json!({"shareId":other_human}))), (404, Some("partner_result_share_unavailable")));
    assert_eq!(code(&x.p1.post(&first_path, &x.a.token, json!({"shareId":other_author}))), (404, Some("partner_result_share_unavailable")));
    assert_eq!(x.p1.post(&first_path, &neighbor, candidate.clone()).0, 404);
    assert_eq!(x.p1.post(&first_path, &x.b.token, candidate.clone()).0, 401);
    assert_eq!(x.p1.post(&first_path, &x.a.token, json!({"shareId":named,"agreementDigest":v2})).0, 400);
    let recipient_path = format!("/orgs/{}/partner-work-orders/received/result-status", x.b.id);
    let inbox_ids = |message: &str| {
        let db = rusqlite::Connection::open(x.p2._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
        let (conversation, local): (String,String) = db.query_row("SELECT conversation_id,message_id FROM fed_messages WHERE key=?1",
            [message], |r| Ok((r.get(0)?,r.get(1)?))).unwrap();
        json!({"conversationId":conversation,"messageId":local})
    };
    let first_ids = inbox_ids(&fm);
    let second_ids = inbox_ids(&sm);
    let render_recipient = |x: &Pair, ids: &Value, mode: &str| {
        if !rendered { return; }
        let fixture = std::process::Command::new("corepack")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/received-partner-proposal.test.ts","-t","recipient reads exact result status after opening the verified agreement"])
            .env("MINI_P69_RECEIVER_BASE", &x.p2.base)
            .env("MINI_P69_RECEIVER_TOKEN", &x.b.token)
            .env("MINI_P69_RECEIVER_ORG", &x.b.id)
            .env("MINI_P69_RECEIVER_USER", &x.b.user)
            .env("MINI_P69_REVIEW_ORIGIN", host(&x.p1))
            .env("MINI_P69_REVIEW_CONVERSATION", ids["conversationId"].as_str().unwrap())
            .env("MINI_P69_REVIEW_MESSAGE", ids["messageId"].as_str().unwrap())
            .env("MINI_P69_RESULT_VISIT", mode)
            .status().expect("Corepack runs recipient result view fixture");
        assert!(fixture.success(), "recipient sees exact result status: {mode}");
    };
    let read_wire = json!({"message":fm,"recipient":x.bob});
    assert_eq!(x.p2.ok(x.p2.post(&recipient_path, &x.b.token, first_ids.clone()))["result"], json!({"state":"notAttached"}));
    assert_eq!(x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_STATUS, read_wire.clone(), "partner-result-before"))["result"], json!({"state":"notAttached"}));
    let first_attach = format!("{first}/result");
    let second_attach = format!("{second}/result");
    assert!(x.p1.ok(x.p1.get(&first_attach, &x.a.token))["result"].is_null());
    let exact = json!({"shareId":named, "resultDigest":a["resultDigest"]});
    assert_eq!(code(&x.p1.post(&first_attach, &x.a.token, json!({"shareId":same_title, "resultDigest":a["resultDigest"]}))), (409, Some("partner_result_review_changed")));
    assert_eq!(code(&x.p1.post(&first_attach, &x.a.token, json!({"shareId":named, "resultDigest":b["resultDigest"]}))), (409, Some("partner_result_review_changed")));
    assert_eq!(x.p1.get(&first_attach, &neighbor).0, 404);
    assert_eq!(x.p1.post(&first_attach, &neighbor, exact.clone()).0, 404);
    assert_eq!(code(&x.p1.post(&format!("{closed}/result"), &x.a.token, exact.clone())), (409, Some("partner_result_agreement_required")));
    if rendered {
        let fixture = std::process::Command::new("corepack")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/partner-work-orders.test.ts","-t","sender attaches one reviewed existing result and recovers the receipt"])
            .env("MINI_P69_RESULT_ORIGIN_BASE", &x.p1.base)
            .env("MINI_P69_RESULT_REQUEST", "result-preview-one")
            .env("MINI_P69_RESULT_AUTHOR", &x.a.user)
            .env("MINI_P69_RESULT_SHARE", named.as_str().unwrap())
            .env("MINI_P69_SIBLING_SHARE",same_title.as_str().unwrap())
            .env("MINI_P69_AUTHOR_TOKEN", &x.a.token)
            .env("MINI_P69_ORG", &x.a.id)
            .env("MINI_P69_RECIPIENT", &x.bob)
            .status().expect("Corepack runs sender result attachment fixture");
        assert!(fixture.success(), "sender renders and recovers the exact result attachment");
    }
    let (one, two) = std::thread::scope(|scope| {
        let one = scope.spawn(|| x.p1.post(&first_attach, &x.a.token, exact.clone()));
        let two = scope.spawn(|| x.p1.post(&first_attach, &x.a.token, exact.clone()));
        (one.join().unwrap(), two.join().unwrap())
    });
    let attached = x.p1.ok(x.p1.get(&first_attach, &x.a.token));
    assert_eq!(attached, x.p1.ok(one));
    assert_eq!(attached, x.p1.ok(two));
    assert_eq!(attached["result"]["agreement"], a["agreement"]);
    assert_eq!(attached["result"]["artifact"]["title"], a["title"]);
    assert_eq!(attached["result"]["available"], true);
    assert_eq!(attached["result"]["accepted"], false);
    assert_eq!(attached["result"]["workStarted"], false);
    assert!(!attached.to_string().contains("Q3 plan") && !attached.to_string().contains("mini-share:"));
    assert_eq!(code(&x.p1.post(&first_attach, &x.a.token, json!({"shareId":same_title, "resultDigest":sibling["resultDigest"]}))), (409, Some("partner_result_already_attached")));
    let chosen = x.p1.ok(x.p1.post(&second_path, &x.a.token, json!({"shareId":snapshot_share})));
    let second_exact = json!({"shareId":snapshot_share,"resultDigest":chosen["resultDigest"]});
    let attached_second = x.p1.ok(x.p1.post(&second_attach, &x.a.token, second_exact.clone()));
    assert_eq!(attached_second["result"]["agreement"], b["agreement"]);
    let read = x.p2.ok(x.p2.post(&recipient_path, &x.b.token, first_ids.clone()));
    assert_eq!(read["messageId"], first_ids["messageId"]);
    assert_eq!(read["result"]["state"], "available");
    assert_eq!(read["result"]["agreement"], a["agreement"]);
    assert_eq!(read["result"]["resultDigest"], a["resultDigest"]);
    assert_eq!(read["result"]["artifact"]["title"], a["title"]);
    assert_eq!(read["result"]["readOnly"], true);
    assert_eq!(read["result"]["accepted"], false);
    assert_eq!(read["result"]["workStarted"], false);
    assert!(read["result"].get("shareId").is_none() && read["result"].get("requestId").is_none());
    assert!(read["result"]["artifact"].get("reference").is_none() && read["result"]["artifact"].get("content").is_none());
    let two_read = x.p2.ok(x.p2.post(&recipient_path, &x.b.token, second_ids.clone()));
    assert_eq!(two_read["result"]["agreement"], b["agreement"]);
    assert_eq!(two_read["result"]["resultDigest"], chosen["resultDigest"]);
    assert_eq!(x.p2.post(&recipient_path, &local_neighbor, first_ids.clone()).0, 403);
    assert_eq!(x.p2.post(&recipient_path, &x.b.token, json!({"conversationId":first_ids["conversationId"],"messageId":"msg_other_fixture"})).0, 404);
    let wrong_named = signed_proposal_call(&x.p1, &x.p2, RESULT_STATUS, json!({"message":fm,"recipient":wrong_recipient}), "partner-result-wrong-named");
    let missing = signed_proposal_call(&x.p1, &x.p2, RESULT_STATUS, json!({"message":format!("{}/msg_unknown_fixture",host(&x.p1)),"recipient":x.bob}), "partner-result-unknown");
    assert_eq!(wrong_named, missing);
    let available = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_STATUS, read_wire.clone(), "partner-result-available"));
    assert_eq!(available["result"], read["result"]);
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_STATUS, read_wire.clone(), "partner-result-available")), (401, Some("replay")));
    x.p2.ok(x.p2.put(&format!("/orgs/{}/federation",x.b.id), &x.b.token,
        json!({"enabled":true,"allow":[host(&x.p1)],"deny":[format!("{}/acme",host(&x.p1))]})));
    assert_eq!(code(&x.p2.post(&recipient_path, &x.b.token, first_ids.clone())), (403, Some("partner_proposal_local_policy")));
    allow(&x.p2, &x.b, &[&format!("{}/acme",host(&x.p1))]);
    assert_eq!(before, x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token)));
    assert_eq!(receipt_before, x.p1.ok(x.p1.get(&first, &x.a.token)));
    let first_open = json!({"message":fm,"recipient":x.bob,"resultDigest":a["resultDigest"]});
    let second_open = json!({"message":sm,"recipient":x.bob,"resultDigest":chosen["resultDigest"]});
    let unrelated = json!({"message":fm,"recipient":x.bob,"resultDigest":chosen["resultDigest"]});
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_OPEN, unrelated, "result-open-other-agreement")),
        (409, Some("partner_result_open_changed")));
    let other_human = json!({"message":fm,"recipient":wrong_recipient,"resultDigest":a["resultDigest"]});
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_OPEN, other_human, "result-open-wrong-person")),
        (404, Some("partner_proposal_unavailable")));
    let extra_share = json!({"message":fm,"recipient":x.bob,"resultDigest":a["resultDigest"],"shareId":same_title});
    assert_eq!(signed_proposal_call(&x.p1, &x.p2, RESULT_OPEN, extra_share, "result-open-cannot-select-share").0, 400);
    assert_eq!(before, x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token)));
    let opened = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_OPEN, first_open.clone(), "result-open-exact-one"));
    assert_eq!(opened["agreement"], a["agreement"]);
    assert_eq!(opened["message"], fm);
    assert_eq!(opened["recipient"], x.bob);
    assert_eq!(opened["artifact"]["content"], CONTENT);
    assert_eq!(opened["artifact"]["title"], "Launch packet");
    assert_eq!(opened["readOnly"], true);
    assert_eq!(opened["resultAccepted"], false);
    assert_eq!(opened["workStarted"], false);
    assert!(opened.get("shareId").is_none() && opened["artifact"].get("reference").is_none());
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_OPEN, first_open.clone(), "result-open-exact-one")),
        (401, Some("replay")));
    let opened_other = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_OPEN, second_open.clone(), "result-open-exact-two"));
    assert_eq!(opened_other["agreement"], b["agreement"]);
    assert_eq!(opened_other["artifact"]["content"], "Only the approved fixture result");
    assert_eq!(opened_other["resultAccepted"], false);
    let shares_after = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    for (id, count) in [(&named, 1), (&same_title, 0), (&snapshot_share, 1)] {
        let record = shares_after["shares"].as_array().unwrap().iter().find(|s| &s["id"] == id).unwrap();
        assert_eq!(record["openCount"], count);
    }
    let recipient_open_path = format!("/orgs/{}/partner-work-orders/received/result-open", x.b.id);
    let open_local = |ids: &Value, digest: &Value| json!({"conversationId":ids["conversationId"],"messageId":ids["messageId"],"resultDigest":digest});
    assert_eq!(code(&x.p2.post(&recipient_open_path, &x.b.token, open_local(&first_ids, &chosen["resultDigest"]))),
        (409, Some("partner_result_open_changed")));
    assert_eq!(x.p2.post(&recipient_open_path, &local_neighbor, open_local(&first_ids, &a["resultDigest"])).0, 403);
    let locally_opened = x.p2.ok(x.p2.post(&recipient_open_path, &x.b.token, open_local(&first_ids, &a["resultDigest"])));
    assert_eq!(locally_opened["messageId"], first_ids["messageId"]);
    assert_eq!(locally_opened["agreement"], a["agreement"]);
    assert_eq!(locally_opened["artifact"]["content"], CONTENT);
    assert_eq!(locally_opened["resultAccepted"], false);
    render_recipient(&x, &second_ids, "available-v2");
    let sender_decision = format!("{first}/result-decision");
    assert!(x.p1.ok(x.p1.get(&sender_decision, &x.a.token))["decision"].is_null());
    assert!(x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_DECISION, read_wire.clone(), "result-decision-before-accept"))["decision"].is_null());
    assert_eq!(x.p1.get(&sender_decision, &neighbor).0, 404);
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT,
        json!({"message":fm,"recipient":wrong_recipient,"resultDigest":a["resultDigest"]}), "result-accept-other-person")),
        (404, Some("partner_proposal_unavailable")));
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT,
        json!({"message":fm,"recipient":x.bob,"resultDigest":chosen["resultDigest"]}), "result-accept-other-agreement")),
        (409, Some("partner_result_acceptance_changed")));
    let local_decision = format!("/orgs/{}/partner-work-orders/received/result-decision", x.b.id);
    let local_accept = format!("/orgs/{}/partner-work-orders/received/result-accept", x.b.id);
    assert_eq!(x.p2.post(&local_accept, &local_neighbor, open_local(&first_ids, &a["resultDigest"])).0, 403);
    assert_eq!(code(&x.p2.post(&local_accept, &x.b.token, open_local(&first_ids, &chosen["resultDigest"]))),
        (409, Some("partner_result_open_changed")));
    assert!(x.p2.ok(x.p2.post(&local_decision, &x.b.token, first_ids.clone()))["decision"].is_null());
    if rendered {
        let workspace = if std::env::var_os("MINI_P69_HOST").is_some() {
            x.p2.ok(x.p2.post(&format!("/orgs/{}/workspaces", x.b.id), &x.b.token, json!({"name": "Partner result review"})))
                ["workspace"]["id"].as_str().expect("fixture workspace").to_string()
        } else {
            String::new()
        };
        let shown = std::process::Command::new("corepack")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/received-partner-proposal.test.ts","-t","recipient explicitly accepts one exact result and recovers the receipt"])
            .env("MINI_P69_RECEIVER_WORKSPACE", workspace)
            .env("MINI_P69_RECEIVER_EMAIL", "bob@beta.test")
            .env("MINI_P69_HOST_TEST_PASSWORD", "correct horse")
            .env("MINI_P69_RECEIVER_BASE", &x.p2.base)
            .env("MINI_P69_RECEIVER_TOKEN", &x.b.token)
            .env("MINI_P69_RECEIVER_ORG", &x.b.id)
            .env("MINI_P69_RECEIVER_USER", &x.b.user)
            .env("MINI_P69_REVIEW_ORIGIN", host(&x.p1))
            .env("MINI_P69_REVIEW_CONVERSATION", first_ids["conversationId"].as_str().unwrap())
            .env("MINI_P69_REVIEW_MESSAGE", first_ids["messageId"].as_str().unwrap())
            .env("MINI_P69_APPROVAL_CASE", "1")
            .status().expect("Corepack runs exact result approval fixture");
        assert!(shown.success(), "recipient explicitly accepted and recovered its exact receipt");
    }
    let shares_before_decision = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    let (one, two) = std::thread::scope(|t| {
        let one = t.spawn(|| signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT, first_open.clone(), "result-accept-exact-one"));
        let two = t.spawn(|| signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT, first_open.clone(), "result-accept-exact-two"));
        (one.join().unwrap(),two.join().unwrap())
    });
    let accepted = x.p1.ok(one);
    assert_eq!(accepted, x.p1.ok(two));
    assert_eq!(accepted["message"], fm);
    assert_eq!(accepted["recipient"], x.bob);
    assert_eq!(accepted["decision"]["agreement"], a["agreement"]);
    assert_eq!(accepted["decision"]["resultDigest"], a["resultDigest"]);
    assert_eq!(accepted["decision"]["accepted"], true);
    assert_eq!(accepted["decision"]["workStarted"], false);
    assert!(accepted["decision"].get("artifact").is_none());
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT, first_open.clone(), "result-accept-exact-one")), (401, Some("replay")));
    assert_eq!(x.p1.ok(x.p1.get(&sender_decision, &x.a.token))["decision"], accepted["decision"]);
    let local = x.p2.ok(x.p2.post(&local_decision, &x.b.token, first_ids.clone()));
    assert_eq!(local["decision"], accepted["decision"]);
    assert_eq!(local, x.p2.ok(x.p2.post(&local_accept, &x.b.token, open_local(&first_ids, &a["resultDigest"]))));
    assert_eq!(x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_DECISION, read_wire.clone(), "result-decision-after-accept")), accepted);
    assert_eq!(x.p1.ok(x.p1.get(&first, &x.a.token)), receipt_before);
    assert_eq!(shares_before_decision, x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token)));
    assert_eq!(message_count, history(&x.p2, &x.b, cid).len());
    let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM work_orders", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    assert_eq!(db.query_row("SELECT count(*) FROM p69_partner_proposal_results", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
    db.execute("UPDATE snapshots SET expires_at=1 WHERE id=?1", [expired_snapshot.as_str().unwrap()]).unwrap();
    assert_eq!(code(&x.p1.post(&first_path, &x.a.token, json!({"shareId":expired_share}))), (404, Some("partner_result_share_unavailable")));
    drop(db);
    x.p1.ok(x.p1.delete(&format!("/orgs/{}/snapshots/{}",x.a.id,revoked_snapshot.as_str().unwrap()), &x.a.token));
    assert_eq!(code(&x.p1.post(&first_path, &x.a.token, json!({"shareId":snapshot_share}))), (404, Some("partner_result_share_unavailable")));
    let historic = x.p1.ok(x.p1.get(&second_attach, &x.a.token));
    let stopped = signed_proposal_call(&x.p1, &x.p2, RESULT_OPEN, second_open.clone(), "result-open-after-revoke");
    assert_eq!(code(&stopped), (403, Some("partner_result_unavailable")));
    assert!(!stopped.1.to_string().contains("Only the approved fixture result"));
    let local_stopped = x.p2.post(&recipient_open_path, &x.b.token, open_local(&second_ids, &chosen["resultDigest"]));
    assert_eq!(code(&local_stopped), (403, Some("partner_result_unavailable")));
    assert!(local_stopped.1.get("artifact").is_none());
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT, second_open.clone(), "result-accept-revoked-before-decision")),
        (403, Some("partner_result_unavailable")));
    assert!(x.p1.ok(x.p1.get(&format!("{second}/result-decision"), &x.a.token))["decision"].is_null());
    assert_eq!(historic["result"]["available"], false);
    assert_eq!(x.p2.ok(x.p2.post(&recipient_path, &x.b.token, second_ids.clone()))["result"], json!({"state":"unavailable"}));
    assert!(historic["result"]["artifact"].is_null());
    assert_eq!(historic["result"]["attachedAt"], attached_second["result"]["attachedAt"]);
    assert_eq!(historic, x.p1.ok(x.p1.post(&second_attach, &x.a.token, second_exact)));
    let mut original_result_accepted = attached.clone();
    original_result_accepted["result"]["accepted"] = json!(true);
    assert_eq!(x.p1.ok(x.p1.get(&first_attach, &x.a.token)), original_result_accepted);
    x.p1.ok(x.p1.delete(&format!("{}/{}",shares(&x.a),same_title.as_str().unwrap()), &x.a.token));
    assert_eq!(code(&x.p1.post(&first_path, &x.a.token, json!({"shareId":same_title}))), (404, Some("partner_result_share_unavailable")));
    pilot(&x.p1, &x.a, false);
    assert_eq!(code(&x.p1.post(&first_path, &x.a.token, candidate.clone())), (403, Some("partner_result_blocked")));
    pilot(&x.p1, &x.a, true);
    restart_at(&mut x.p1, origin_listen);
    assert_eq!(x.p1.ok(x.p1.post(&first_path, &x.a.token, candidate)), a);
    assert_eq!(x.p1.ok(x.p1.get(&first_attach, &x.a.token)), original_result_accepted);
    assert_eq!(x.p1.ok(x.p1.post(&first_attach, &x.a.token, exact)), original_result_accepted);
    assert_eq!(x.p1.ok(x.p1.get(&second_attach, &x.a.token)), historic);
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_OPEN, second_open, "result-open-restart-revoked")),
        (403, Some("partner_result_unavailable")));
    assert_eq!(history(&x.p2, &x.b, cid).len(), message_count);
    render_recipient(&x, &second_ids, "unavailable-v2");
    render_recipient(&x, &first_ids, "available-v1");
    let mut read_accepted = read.clone();
    read_accepted["result"]["accepted"] = json!(true);
    assert_eq!(x.p2.ok(x.p2.post(&recipient_path, &x.b.token, first_ids.clone())), read_accepted);
    assert_eq!(x.p2.ok(x.p2.post(&recipient_path, &x.b.token, second_ids))["result"], json!({"state":"unavailable"}));
    x.p1.ok(x.p1.delete(&format!("{}/{}", shares(&x.a), named.as_str().unwrap()), &x.a.token));
    let history = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_DECISION, read_wire, "result-decision-reconnect-revoked"));
    assert_eq!(history, accepted);
    assert_eq!(x.p2.ok(x.p2.post(&local_decision, &x.b.token, first_ids))["decision"], accepted["decision"]);
    let replay = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT, first_open, "result-accept-exact-retry-after-revoke"));
    assert_eq!(replay, accepted);
    assert_eq!(x.p1.ok(x.p1.get(&sender_decision, &x.a.token))["decision"], accepted["decision"]);
    let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM p69_partner_result_acceptance", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    assert_eq!(db.query_row("SELECT count(*) FROM work_orders", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

#[test]
fn partner_change_request_is_one_exact_decision_without_changing_the_agreement() {
    partner_revision_approval_fixture(true);
}

#[test]
fn revoked_partner_revision_cannot_get_a_fresh_approval() {
    partner_revision_approval_fixture(false);
}

fn partner_revision_approval_fixture(approve: bool) {
    use mini_portal::federation::partner_orders::{ACCEPT, RESULT_ACCEPT, RESULT_REQUEST_CHANGES};
    let mut x = pair();
    pilot(&x.p1, &x.a, true);
    let listen = x.p1.portal.as_ref().unwrap().addr();
    let recipient_listen = x.p2.portal.as_ref().unwrap().addr();
    let (neighbor, _) = x.p1.join(&x.a.token, &x.a.id, "partner-changes-neighbor@acme.test", "admin", &[]);
    let (other_reader, other_reader_id) = x.p2.join(&x.b.token, &x.b.id, "changes-neighbor@beta.test", "admin", &[]);
    let root = format!("/orgs/{}/partner-work-orders", x.a.id);
    let share = x.p1.ok(x.p1.post(&shares(&x.a), &x.a.token, json!({"snapshotId":x.snapshot, "recipient":x.bob})))["share"]["id"].clone();
    let share_to = |snap: &Value, recipient: &str| x.p1.ok(x.p1.post(
        &shares(&x.a), &x.a.token, json!({"snapshotId":snap,"recipient":recipient}),
    ))["share"]["id"].clone();
    let make_snapshot = |text: &str| x.p1.ok(x.p1.post(&format!("/orgs/{}/snapshots", x.a.id), &x.a.token,
        json!({"title":"Launch packet","kind":"report","content":text,"projectId":x.project})))["snapshot"]["id"].clone();
    let revised_snapshot = make_snapshot("Only the new fixture recovery evidence");
    let revised_share = share_to(&revised_snapshot, &x.bob);
    let alternate = share_to(&make_snapshot("Different revision for preview comparison"), &x.bob);
    let other_address = format!("user:{}@{}", other_reader_id, host(&x.p2));
    let wrong_recipient_share = share_to(&make_snapshot("Different audience fixture"), &other_address);

    let setup = |x: &Pair, id: &str| {
        let terms = json!({"recipient":x.bob, "objective":"Review a fixture result", "acceptanceCondition":"Both checks are present"});
        let review = x.p1.ok(x.p1.post(&format!("{root}/preview"), &x.a.token, terms.clone()));
        x.p1.ok(x.p1.post(&format!("{root}/drafts"), &x.a.token, json!({"requestId":id,"proposal":terms,"reviewDigest":review["reviewDigest"]})));
        let send = x.p1.ok(x.p1.get(&format!("{root}/drafts/{id}/send-preview"), &x.a.token));
        let path = format!("{root}/proposals/{id}");
        x.p1.ok(x.p1.post(&path, &x.a.token, json!({"sendDigest":send["sendDigest"]})));
        deliver(&x.p1);
        for _ in 0..40 {
            if x.p1.ok(x.p1.get(&path, &x.a.token))["delivery"] == "delivered" { break; }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        let receipt = x.p1.ok(x.p1.get(&path, &x.a.token));
        assert_eq!(receipt["delivery"], "delivered");
        let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
        let key: String = db.query_row("SELECT message_id FROM p69_partner_proposals WHERE request_id=?1", [id], |r| r.get(0)).unwrap();
        let message = format!("{}/{key}", host(&x.p1));
        let decided = x.p1.ok(signed_proposal_review(&x.p1, &x.p2, json!({"message":message,"recipient":x.bob}), &format!("{id}-review")));
        x.p1.ok(signed_proposal_call(&x.p1, &x.p2, ACCEPT, json!({"message":message,"recipient":x.bob,
            "reviewDigest":decided["proposal"]["reviewDigest"]}), &format!("{id}-accept")));
        let preview = x.p1.ok(x.p1.post(&format!("{path}/result-preview"), &x.a.token, json!({"shareId":share})));
        x.p1.ok(x.p1.post(&format!("{path}/result"), &x.a.token, json!({"shareId":share,"resultDigest":preview["resultDigest"]})));
        (path, json!({"message":message,"recipient":x.bob,"resultDigest":preview["resultDigest"]}), preview["agreement"].clone())
    };
    let (path, exact, agreement) = setup(&x, "partner-changes-first");
    let (other, other_exact, _) = setup(&x, "partner-changes-second");
    let replacement = format!("{path}/result-replacement-preview");
    let input = |reviewed: &Value, candidate: &Value| json!({
        "previousResultDigest":reviewed["resultDigest"], "shareId":candidate,
    });
    assert_eq!(code(&x.p1.post(&replacement, &x.a.token, input(&exact, &revised_share))),
        (409, Some("partner_result_replacement_requires_changes")));
    let agreed = x.p1.ok(x.p1.get(&path, &x.a.token));
    let attachment = x.p1.ok(x.p1.get(&format!("{path}/result"), &x.a.token));
    let shares_before = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    let threads = dms(&x.p2, &x.b);
    let channel = threads[0]["id"].as_str().unwrap();
    let message_count = history(&x.p2, &x.b, channel).len();
    let feedback = "Please add the restore check.\nKeep the original acceptance criteria.";
    let wire = |binding: &Value, note: &str| { let mut b = binding.clone(); b["note"] = json!(note); b };
    let change = wire(&exact, feedback);
    let recipient = format!("/orgs/{}/partner-work-orders/received", x.b.id);
    let check = format!("{recipient}/result-change-status");
    let submit = format!("{recipient}/result-request-changes");
    let ids = {
        let db = rusqlite::Connection::open(x.p2._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
        let (conversation, local): (String, String) = db.query_row(
            "SELECT conversation_id,message_id FROM fed_messages WHERE key=?1",
            [exact["message"].as_str().unwrap()], |r| Ok((r.get(0)?, r.get(1)?)),
        ).unwrap();
        json!({"conversationId":conversation,"messageId":local,"resultDigest":exact["resultDigest"]})
    };
    let mut local_request = ids.clone();
    local_request["note"] = json!(feedback);
    let version_path = format!("{recipient}/result-versions");
    let message_scope = json!({"conversationId":ids["conversationId"],"messageId":ids["messageId"]});
    let version_open = format!("{recipient}/result-version-open");
    let original_feedback = format!("{recipient}/result-original-feedback");
    let version_decide = format!("{recipient}/result-version-approve");
    let version_check = format!("{recipient}/result-version-approval");
    let version_to_open = |number: u32, digest: &Value| {
        let mut request = message_scope.clone();
        request["version"] = json!(number);
        request["resultDigest"] = digest.clone();
        request
    };
    assert_eq!(x.p2.post(&version_path, &other_reader, message_scope.clone()).0, 403);
    let original_version = x.p2.ok(x.p2.post(&version_path, &x.b.token, message_scope.clone()));
    assert_eq!(original_version["protocolVersion"], 2);
    assert_eq!(original_version["messageId"], ids["messageId"]);
    assert_eq!(original_version["current"]["version"], 1);
    assert_eq!(original_version["current"]["resultDigest"], exact["resultDigest"]);
    assert_eq!(original_version["current"]["agreement"], agreement);
    assert_eq!(original_version["current"]["reviewState"], "awaitingReview");
    assert_eq!(original_version["current"]["available"], true);
    assert_eq!(original_version["current"]["artifact"]["title"], "Launch packet");
    assert!(original_version["current"]["artifact"].get("content").is_none());
    let mut wrong_id = ids.clone();
    wrong_id["resultDigest"] = other_exact["resultDigest"].clone();
    assert_eq!(code(&x.p2.post(&check, &x.b.token, wrong_id)),
        (404, Some("partner_result_change_status_unverified")));
    assert_eq!(x.p2.post(&check, &other_reader, ids.clone()).0, 403);
    assert_eq!(x.p2.post(&submit, &other_reader, local_request.clone()).0, 403);
    assert_eq!(x.p2.ok(x.p2.post(&check, &x.b.token, ids.clone())),
        json!({"messageId":ids["messageId"],"changeRequest":null}));
    let author = format!("{path}/result-decision");
    assert!(x.p1.ok(x.p1.get(&author, &x.a.token))["changeRequest"].is_null());
    let mut wrong = change.clone();
    wrong["resultDigest"] = other_exact["resultDigest"].clone();
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_REQUEST_CHANGES, wrong, "p125-foreign-result")),
        (409, Some("partner_result_change_request_changed")));
    assert_eq!(signed_proposal_call(&x.p1, &x.p2, RESULT_REQUEST_CHANGES, wire(&exact, &"x".repeat(501)), "p125-long-note").0, 400);
    assert_eq!(x.p1.get(&author, &neighbor).0, 404);
    // Withhold the receiving Portal's committed response; read the exact result through fresh servers.
    let render_receiver = std::env::var("MINI_P125_RENDER_RECIPIENT").as_deref() == Ok("1");
    if render_receiver {
        let workspace = x.p2.ok(x.p2.post(&format!("/orgs/{}/workspaces", x.b.id), &x.b.token,
            json!({"name": "Partner changes rehearsal"})))["workspace"]["id"].as_str().unwrap().to_owned();
        let rendered = std::process::Command::new("corepack")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/received-partner-proposal.test.ts",
                "-t", "P125 installed recipient recovers the exact change request"])
            .env("MINI_P125_INSTALLED_RECEIVER", "1")
            .env("MINI_P125_RESULT_DIGEST", exact["resultDigest"].as_str().unwrap())
            .env("MINI_P69_RECEIVER_BASE", &x.p2.base)
            .env("MINI_P69_RECEIVER_ORG", &x.b.id)
            .env("MINI_P69_RECEIVER_USER", &x.b.user)
            .env("MINI_P69_RECEIVER_WORKSPACE", workspace)
            .env("MINI_P69_RECEIVER_EMAIL", "bob@beta.test")
            .env("MINI_P69_HOST_TEST_PASSWORD", "correct horse")
            .env("MINI_P69_REVIEW_ORIGIN", host(&x.p1))
            .env("MINI_P69_REVIEW_CONVERSATION", ids["conversationId"].as_str().unwrap())
            .env("MINI_P69_REVIEW_MESSAGE", ids["messageId"].as_str().unwrap())
            .output().expect("Corepack runs installed change request fixture");
        let stdout = String::from_utf8_lossy(&rendered.stdout);
        let stderr = String::from_utf8_lossy(&rendered.stderr);
        assert!(rendered.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "Installed change request rehearsal did not pass: {stdout}\n{stderr}");
    } else {
        assert_eq!(x.p2.post(&submit, &x.b.token, local_request).0, 200);
    }
    restart_at(&mut x.p1, listen);
    restart_at(&mut x.p2, recipient_listen);
    let recovered = x.p1.ok(x.p1.get(&author, &x.a.token));
    assert_eq!(x.p2.ok(x.p2.post(&check, &x.b.token, ids.clone())),
        json!({"messageId":ids["messageId"],"changeRequest":recovered["changeRequest"]}));
    assert!(recovered["decision"].is_null());
    let saved = &recovered["changeRequest"];
    assert_eq!(saved["agreement"], agreement);
    assert_eq!(saved["resultDigest"], exact["resultDigest"]);
    assert_eq!(saved["note"], feedback);
    assert_eq!(saved["workStarted"], false);
    assert!(saved["requestedAt"].as_i64().unwrap() > 0);
    assert!(saved.get("artifact").is_none());
    assert_eq!(x.p1.post(&replacement, &neighbor, input(&exact, &revised_share)).0, 404);
    assert_eq!(code(&x.p1.post(&replacement, &x.a.token, input(&other_exact, &revised_share))),
        (409, Some("partner_result_replacement_changed")));
    assert_eq!(code(&x.p1.post(&replacement, &x.a.token, input(&exact, &wrong_recipient_share))),
        (404, Some("partner_result_share_unavailable")));
    let preview = x.p1.ok(x.p1.post(&replacement, &x.a.token, input(&exact, &revised_share)));
    assert_eq!(preview["state"], "resultReplacementPreviewOnly");
    assert_eq!(preview["agreement"], agreement);
    assert_eq!(preview["previousResultDigest"], exact["resultDigest"]);
    assert_eq!(preview["changesRequestedAt"], saved["requestedAt"]);
    assert_eq!(preview["candidate"]["title"], "Launch packet");
    assert_eq!(preview["candidate"]["shareId"], revised_share);
    assert_eq!(preview["candidate"]["recipient"], x.bob);
    assert_eq!(preview["workStarted"], false);
    assert_ne!(preview["candidate"]["resultDigest"], exact["resultDigest"]);
    assert_eq!(preview["reviewDigest"].as_str().unwrap().len(), 64);
    assert!(preview["candidate"].get("snapshotId").is_none());
    assert!(!preview.to_string().contains("Only the new fixture recovery evidence"));
    assert!(feedback.lines().all(|line| !preview.to_string().contains(line)));
    let other_preview = x.p1.ok(x.p1.post(&replacement, &x.a.token, input(&exact, &alternate)));
    assert_ne!(other_preview["reviewDigest"], preview["reviewDigest"]);
    // A matching replay is idempotent; a different decision cannot replace the original.
    let repeat = x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_REQUEST_CHANGES, change, "p125-exact-repeat"));
    assert_eq!(&repeat["changeRequest"], saved);
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_REQUEST_CHANGES, wire(&exact, "Changed feedback"), "p125-new-note")),
        (409, Some("partner_result_already_decided")));
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT, exact.clone(), "p125-accept-after-change")),
        (409, Some("partner_result_already_decided")));
    assert_eq!(x.p1.ok(x.p1.get(&path, &x.a.token)), agreed);
    assert_eq!(x.p1.ok(x.p1.get(&format!("{path}/result"), &x.a.token)), attachment);
    let mut shares_after = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    if render_receiver {
        let sent = shares_after["shares"].as_array_mut().unwrap().iter_mut().find(|row| row["id"] == share).unwrap();
        let before = shares_before["shares"].as_array().unwrap().iter().find(|row| row["id"] == share).unwrap();
        assert_eq!(sent["openCount"].as_i64().unwrap(), before["openCount"].as_i64().unwrap() + 1);
        assert!(sent["lastOpenedAt"].as_i64().unwrap() > 0);
        sent["openCount"] = before["openCount"].clone();
        sent["lastOpenedAt"] = before["lastOpenedAt"].clone();
    }
    assert_eq!(shares_after, shares_before);
    assert_eq!(history(&x.p2, &x.b, channel).len(), message_count);
    assert!(x.p1.ok(x.p1.get(&format!("{other}/result-decision"), &x.a.token))["changeRequest"].is_null());
    x.p1.ok(signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT, other_exact.clone(), "p125-second-accept"));
    assert_eq!(code(&x.p1.post(&format!("{other}/result-replacement-preview"), &x.a.token, input(&other_exact, &revised_share))),
        (409, Some("partner_result_replacement_requires_changes")));

    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_REQUEST_CHANGES, wire(&other_exact, feedback), "p125-change-after-accept")),
        (409, Some("partner_result_already_decided")));
    x.p1.ok(x.p1.delete(&format!("{}/{}", shares(&x.a), alternate.as_str().unwrap()), &x.a.token));
    assert_eq!(code(&x.p1.post(&replacement, &x.a.token, input(&exact, &alternate))),
        (404, Some("partner_result_share_unavailable")));

    let save_path = format!("{path}/result-replacement/{}", exact["resultDigest"].as_str().unwrap());
    assert!(x.p1.ok(x.p1.get(&save_path, &x.a.token))["replacement"].is_null());
    assert_eq!(x.p1.get(&save_path, &neighbor).0, 404);
    let save = json!({"shareId":revised_share, "reviewDigest":preview["reviewDigest"]});
    assert_eq!(x.p1.post(&save_path, &neighbor, save.clone()).0, 404);
    let other_save = json!({"shareId":alternate, "reviewDigest":other_preview["reviewDigest"]});
    assert_eq!(code(&x.p1.post(&save_path, &x.a.token, other_save.clone())),
        (404, Some("partner_result_share_unavailable")));
    assert_eq!(code(&x.p1.post(&save_path, &x.a.token,
        json!({"shareId":revised_share,"reviewDigest":other_preview["reviewDigest"]}))),
        (409, Some("partner_result_replacement_changed")));
    assert_eq!(code(&x.p1.post(&format!("{path}/result-replacement/{}", other_exact["resultDigest"].as_str().unwrap()),
        &x.a.token, save.clone())), (409, Some("partner_result_replacement_changed")));
    assert!(x.p1.ok(x.p1.get(&save_path, &x.a.token))["replacement"].is_null());
    let reviewed_version = x.p2.ok(x.p2.post(&version_path, &x.b.token, message_scope.clone()));
    let mut expected_version = original_version;
    expected_version["current"]["reviewState"] = json!("changesRequested");
    assert_eq!(reviewed_version, expected_version);
    assert!(feedback.lines().all(|line| !reviewed_version.to_string().contains(line)));
    let before_private_save = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    let original_recipient = x.p2.ok(x.p2.post(&format!("{recipient}/result-status"), &x.b.token,
        json!({"conversationId":ids["conversationId"],"messageId":ids["messageId"]})));
    // Lose the committed response, then recover by reading without a second save.
    let render_sender = |x: &Pair, publish: bool| {
        let rendered = std::process::Command::new("corepack")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/partner-work-orders.test.ts",
                "-t", "P126 sender saves the exact reviewed revision"])
            .env("MINI_P69_BASE", &x.p1.base)
            .env("MINI_P69_ORG", &x.a.id)
            .env("MINI_P69_AUTHOR_TOKEN", &x.a.token)
            .env("MINI_P69_RESULT_AUTHOR", &x.a.user)
            .env("MINI_P69_RECIPIENT", &x.bob)
            .env("MINI_P126_SENDER_REQUEST", "partner-changes-first")
            .env("MINI_P126_PREVIOUS_DIGEST", exact["resultDigest"].as_str().unwrap())
            .env("MINI_P126_REVISED_SHARE", revised_share.as_str().unwrap())
            .env("MINI_P126_PUBLISH_SENDER", if publish { "1" } else { "0" })
            .output().expect("Corepack runs sender revision rehearsal");
        let stdout = String::from_utf8_lossy(&rendered.stdout);
        let stderr = String::from_utf8_lossy(&rendered.stderr);
        assert!(rendered.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "Rendered sender revision did not pass: {stdout}\n{stderr}");
    };
    let rendered_sender = approve && std::env::var("MINI_P126_RENDER_SENDER").as_deref() == Ok("1");
    if rendered_sender {
        render_sender(&x, false);
    } else {
        assert_eq!(x.p1.post(&save_path, &x.a.token, save.clone()).0, 200);
    }
    restart_at(&mut x.p1, listen);
    let replacement_saved = x.p1.ok(x.p1.get(&save_path, &x.a.token));
    let saved_row = &replacement_saved["replacement"];
    assert_eq!(saved_row["state"], "privateReplacement");
    assert_eq!(saved_row["previousResultDigest"], exact["resultDigest"]);
    assert_eq!(saved_row["resultDigest"], preview["candidate"]["resultDigest"]);
    assert_eq!(saved_row["shareId"], revised_share);
    assert_eq!(saved_row["reviewDigest"], preview["reviewDigest"]);
    assert_eq!(saved_row["available"], true);
    assert_eq!(saved_row["workStarted"], false);
    assert!(saved_row["savedAt"].as_i64().unwrap() > 0);
    assert_eq!(x.p1.ok(x.p1.post(&save_path, &x.a.token, save.clone())), replacement_saved);
    assert_eq!(code(&x.p1.post(&save_path, &x.a.token, other_save)), (409, Some("partner_result_replacement_already_saved")));
    assert_eq!(x.p1.ok(x.p1.get(&path, &x.a.token)), agreed);
    assert_eq!(x.p1.ok(x.p1.get(&format!("{path}/result"), &x.a.token)), attachment);
    assert_eq!(x.p1.ok(x.p1.get(&author, &x.a.token)), recovered);
    assert_eq!(x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token)), before_private_save);
    assert_eq!(x.p2.ok(x.p2.post(&format!("{recipient}/result-status"), &x.b.token,
        json!({"conversationId":ids["conversationId"],"messageId":ids["messageId"]}))), original_recipient);
    assert_eq!(history(&x.p2, &x.b, channel).len(), message_count);
    assert_eq!(x.p2.ok(x.p2.post(&version_path, &x.b.token, message_scope.clone())), reviewed_version);
    assert!(replacement_saved["replacement"]["publishedAt"].is_null());
    let revised_open = version_to_open(2, &saved_row["resultDigest"]);
    let author_revision = format!("{save_path}/decision/{}", saved_row["resultDigest"].as_str().unwrap());
    assert_eq!(code(&x.p1.get(&author_revision, &x.a.token)), (409, Some("partner_result_revision_changed")));
    assert_eq!(code(&x.p2.post(&version_open, &x.b.token, revised_open.clone())),
        (409, Some("partner_result_open_changed")));

    assert_eq!(code(&x.p2.post(&original_feedback, &x.b.token, revised_open.clone())),
        (409, Some("partner_result_revision_changed")));
    let publish = format!("{save_path}/publish");
    let publish_body = json!({"reviewDigest":preview["reviewDigest"]});
    assert_eq!(x.p1.post(&publish, &neighbor, publish_body.clone()).0, 404);
    assert_eq!(code(&x.p1.post(&publish, &x.a.token, json!({"reviewDigest":other_preview["reviewDigest"]}))),
        (409, Some("partner_result_replacement_changed")));
    let remote = x.p2.portal.take().unwrap();
    x.p2.rt.block_on(remote.shutdown());
    assert_eq!(code(&x.p1.post(&publish, &x.a.token, publish_body.clone())),
        (409, Some("partner_result_versions_not_ready")));
    assert_eq!(x.p1.ok(x.p1.get(&save_path, &x.a.token)), replacement_saved);
    let reopened = x.p2.rt.block_on(mini_portal::serve(mini_portal::PortalConfig {
        data_dir: x.p2._dir.as_ref().unwrap().path().to_path_buf(), listen: recipient_listen,
        public_url: Some(format!("http://{recipient_listen}")), seed_demo: false, closed: Some(false),
        seed_packages: vec![], federation: Some(true), federation_insecure_local: Some(true), shared_bots: None,
    })).unwrap();
    x.p2.portal = Some(reopened);
    // Discard the committed publish reply; read the same durable confirmation after restart.
    if rendered_sender {
        render_sender(&x, true);
    } else {
        assert_eq!(x.p1.post(&publish, &x.a.token, publish_body.clone()).0, 200);
    }
    restart_at(&mut x.p1, listen);
    let published = x.p1.ok(x.p1.get(&save_path, &x.a.token));
    assert!(published["replacement"]["publishedAt"].as_i64().unwrap() > 0);
    assert_eq!(x.p1.ok(x.p1.post(&publish, &x.a.token, publish_body)), published);
    let version_two = x.p2.ok(x.p2.post(&version_path, &x.b.token, message_scope.clone()));
    assert_eq!(version_two["current"]["version"], 2);
    assert_eq!(version_two["current"]["agreement"], reviewed_version["current"]["agreement"]);
    assert_eq!(version_two["current"]["resultDigest"], published["replacement"]["resultDigest"]);
    assert_ne!(version_two["current"]["resultDigest"], reviewed_version["current"]["resultDigest"]);
    assert_eq!(version_two["current"]["artifact"]["title"], reviewed_version["current"]["artifact"]["title"]);
    assert_eq!(version_two["current"]["reviewState"], "awaitingReview");
    assert_eq!(version_two["current"]["available"], true);
    let mut sender_revision = json!({"requestId":"partner-changes-first", "previousResultDigest":exact["resultDigest"],
        "version":2,"resultDigest":version_two["current"]["resultDigest"],"agreement":agreement,
        "publishedAt":version_two["current"]["attachedAt"],"reviewState":"awaitingReview","approval":null,"workStarted":false});
    assert_eq!(x.p1.ok(x.p1.get(&author_revision, &x.a.token)), sender_revision);
    assert_eq!(x.p1.get(&author_revision, &neighbor).0, 404);
    assert_eq!(code(&x.p1.get(&format!("{save_path}/decision/{}", exact["resultDigest"].as_str().unwrap()), &x.a.token)),
        (409, Some("partner_result_revision_changed")));
    let other_author = format!("{other}/result-replacement/{}/decision/{}",
        other_exact["resultDigest"].as_str().unwrap(), version_two["current"]["resultDigest"].as_str().unwrap());
    assert_eq!(code(&x.p1.get(&other_author, &x.a.token)), (409, Some("partner_result_revision_changed")));
    assert!(!version_two.to_string().contains("Only the new fixture recovery evidence"));
    assert_eq!(x.p2.ok(x.p2.post(&format!("{recipient}/result-status"), &x.b.token, message_scope.clone()))["result"],
        json!({"state":"unavailable"}));
    assert_eq!(code(&x.p2.post(&format!("{recipient}/result-open"), &x.b.token, ids.clone())),
        (403, Some("partner_result_unavailable")));
    assert_eq!(code(&signed_proposal_call(&x.p1, &x.p2, RESULT_ACCEPT, exact.clone(), "p126-late-accept-old-version")),
        (409, Some("partner_result_already_decided")));
    assert_eq!(x.p2.ok(x.p2.post(&version_path, &x.b.token, message_scope.clone())), version_two);
    assert_eq!(x.p1.ok(x.p1.get(&author, &x.a.token)), recovered);
    assert_eq!(x.p1.ok(x.p1.get(&path, &x.a.token)), agreed);
    assert_eq!(x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token)), before_private_save);
    assert_eq!(history(&x.p2, &x.b, channel).len(), message_count);
    assert_eq!(x.p2.post(&version_open, &other_reader, revised_open.clone()).0, 403);
    assert_eq!(code(&x.p2.post(&version_open, &x.b.token, version_to_open(1, &reviewed_version["current"]["resultDigest"]))),
        (409, Some("partner_result_open_changed")));
    assert_eq!(code(&x.p2.post(&version_open, &x.b.token, version_to_open(2, &reviewed_version["current"]["resultDigest"]))),
        (409, Some("partner_result_open_changed")));
    let opened_revision = x.p2.ok(x.p2.post(&version_open, &x.b.token, revised_open.clone()));
    assert_eq!(opened_revision["messageId"], ids["messageId"]);
    assert_eq!(opened_revision["agreement"], agreement);
    assert_eq!(opened_revision["version"], 2);
    assert_eq!(opened_revision["resultDigest"], version_two["current"]["resultDigest"]);
    assert_eq!(opened_revision["artifact"]["title"], reviewed_version["current"]["artifact"]["title"]);
    assert_eq!(opened_revision["artifact"]["content"], "Only the new fixture recovery evidence");
    assert_eq!(opened_revision["readOnly"], true);
    assert_eq!(opened_revision["resultAccepted"], false);
    assert_eq!(opened_revision["workStarted"], false);
    assert!(feedback.lines().all(|line| !opened_revision.to_string().contains(line)));
    let mut after_open = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    let revised_row = after_open["shares"].as_array_mut().unwrap().iter_mut().find(|row| row["id"] == revised_share).unwrap();
    let prior_row = before_private_save["shares"].as_array().unwrap().iter().find(|row| row["id"] == revised_share).unwrap();
    assert_eq!(revised_row["openCount"].as_i64().unwrap(), prior_row["openCount"].as_i64().unwrap() + 1);
    revised_row["openCount"] = prior_row["openCount"].clone();
    revised_row["lastOpenedAt"] = prior_row["lastOpenedAt"].clone();
    assert_eq!(after_open, before_private_save);
    assert_eq!(x.p2.ok(x.p2.post(&version_path, &x.b.token, message_scope.clone())), version_two);
    x.p1.ok(x.p1.delete(&format!("{}/{}", shares(&x.a), share.as_str().unwrap()), &x.a.token));
    assert_eq!(x.p2.ok(x.p2.post(&version_path, &x.b.token, message_scope.clone())), version_two);
    assert!(x.p1.ok(x.p1.get(&format!("{path}/result"), &x.a.token))["result"]["artifact"].is_null());
    assert_eq!(x.p1.ok(x.p1.post(&replacement, &x.a.token, input(&exact, &revised_share))), preview);
    let original_duplicate = x.p1.ok(x.p1.post(&shares(&x.a), &x.a.token,
        json!({"snapshotId":x.snapshot, "recipient":x.bob})))["share"]["id"].clone();
    assert_eq!(code(&x.p1.post(&replacement, &x.a.token, input(&exact, &original_duplicate))),
        (409, Some("partner_result_replacement_same_snapshot")));

    assert_eq!(x.p2.ok(x.p2.post(&check, &x.b.token, ids.clone())),
        json!({"messageId":ids["messageId"],"changeRequest":recovered["changeRequest"]}));
    let opened = x.p2.post(&format!("{recipient}/result-open"), &x.b.token, ids);
    assert_eq!(code(&opened), (403, Some("partner_result_unavailable")));
    assert!(opened.1.get("artifact").is_none());
    if approve && std::env::var("MINI_P125_RENDER_SENDER").as_deref() == Ok("1") {
        let rendered = std::process::Command::new("corepack")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/partner-work-orders.test.ts",
                "-t", "P125 author checks the exact result decision"])
            .env("MINI_P69_BASE", &x.p1.base)
            .env("MINI_P69_ORG", &x.a.id)
            .env("MINI_P69_AUTHOR_TOKEN", &x.a.token)
            .env("MINI_P69_RESULT_AUTHOR", &x.a.user)
            .env("MINI_P69_RECIPIENT", &x.bob)
            .env("MINI_P125_SENDER_REQUEST", "partner-changes-first")
            .output().expect("Corepack runs the sender result decision fixture");
        let stdout = String::from_utf8_lossy(&rendered.stdout);
        let stderr = String::from_utf8_lossy(&rendered.stderr);
        assert!(rendered.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "Rendered sender review did not pass: {stdout}\n{stderr}");
    }
    if approve && std::env::var("MINI_P126_RENDER_RECIPIENT").as_deref() == Ok("1") {
        let rendered = std::process::Command::new("corepack")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/received-partner-proposal.test.ts",
                "-t", "P126 opens only the current revised result"])
            .env("MINI_P69_RECEIVER_BASE", &x.p2.base)
            .env("MINI_P69_RECEIVER_TOKEN", &x.b.token)
            .env("MINI_P69_RECEIVER_ORG", &x.b.id)
            .env("MINI_P69_RECEIVER_USER", &x.b.user)
            .env("MINI_P69_REVIEW_ORIGIN", host(&x.p1))
            .env("MINI_P69_REVIEW_CONVERSATION", revised_open["conversationId"].as_str().unwrap())
            .env("MINI_P69_REVIEW_MESSAGE", revised_open["messageId"].as_str().unwrap())
            .env("MINI_P126_RESULT_DIGEST", revised_open["resultDigest"].as_str().unwrap())
            .output().expect("Corepack runs recipient revision rehearsal");
        let stdout = String::from_utf8_lossy(&rendered.stdout);
        let stderr = String::from_utf8_lossy(&rendered.stderr);
        assert!(rendered.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "Rendered recipient revision did not pass: {stdout}\n{stderr}");
    }
    let empty_approval = json!({"messageId":revised_open["messageId"], "version":2, "agreement":agreement,
        "resultDigest":revised_open["resultDigest"], "approval":null});
    let revision_digest = &version_two["current"]["resultDigest"];
    let changes = (409, Some("partner_result_revision_changed"));
    assert_eq!(code(&x.p2.post(&version_decide, &x.b.token, version_to_open(1, revision_digest))), changes);
    assert_eq!(code(&x.p2.post(&version_decide, &x.b.token, version_to_open(2, &exact["resultDigest"]))), changes);
    assert_eq!(x.p2.post(&version_decide, &other_reader, revised_open.clone()).0, 403);
    assert_eq!(x.p2.post(&version_check, &other_reader, revised_open.clone()).0, 403);
    assert_eq!(x.p2.ok(x.p2.post(&version_check, &x.b.token, revised_open.clone())), empty_approval);
    let mut reviewed_version_two = version_two;
    let approval = if approve {
        let mut shares_before_approve = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
        let messages_before_approve = history(&x.p2, &x.b, channel).len();
        // Commit the decision and discard its response. After both Portals
        // restart, explicitly check the receipt without opening or approving again.
        if std::env::var("MINI_P126_RENDER_APPROVAL").as_deref() == Ok("1") {
            let workspace = x.p2.ok(x.p2.post(&format!("/orgs/{}/workspaces", x.b.id), &x.b.token,
                json!({"name": "Revised partner approval rehearsal"})))["workspace"]["id"].as_str().unwrap().to_owned();
            let rendered = std::process::Command::new("corepack")
                .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
                .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/received-partner-proposal.test.ts",
                    "-t", "P126 recipient recovers the exact revised approval"])
                .env("MINI_P126_INSTALLED_APPROVAL", "1")
                .env("MINI_P69_RECEIVER_BASE", &x.p2.base)
                .env("MINI_P69_RECEIVER_ORG", &x.b.id)
                .env("MINI_P69_RECEIVER_USER", &x.b.user)
                .env("MINI_P69_RECEIVER_WORKSPACE", workspace)
                .env("MINI_P69_RECEIVER_EMAIL", "bob@beta.test")
                .env("MINI_P69_HOST_TEST_PASSWORD", "correct horse")
                .env("MINI_P69_REVIEW_ORIGIN", host(&x.p1))
                .env("MINI_P69_REVIEW_CONVERSATION", revised_open["conversationId"].as_str().unwrap())
                .env("MINI_P69_REVIEW_MESSAGE", revised_open["messageId"].as_str().unwrap())
                .env("MINI_P126_RESULT_DIGEST", revised_open["resultDigest"].as_str().unwrap())
                .output().expect("Corepack runs installed revised approval rehearsal");
            let stdout = String::from_utf8_lossy(&rendered.stdout);
            let stderr = String::from_utf8_lossy(&rendered.stderr);
            assert!(rendered.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
                "Installed revised approval did not pass: {stdout}\n{stderr}");
            // The installed recipient opened the exact share once before approving.
            let shares_after = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
            let after = shares_after["shares"].as_array().unwrap().iter().find(|row| row["id"] == revised_share).unwrap();
            let prior = shares_before_approve["shares"].as_array_mut().unwrap().iter_mut().find(|row| row["id"] == revised_share).unwrap();
            assert_eq!(after["openCount"].as_i64().unwrap(), prior["openCount"].as_i64().unwrap() + 1);
            prior["openCount"] = after["openCount"].clone();
            prior["lastOpenedAt"] = after["lastOpenedAt"].clone();
        } else {
            assert_eq!(x.p2.post(&version_decide, &x.b.token, revised_open.clone()).0, 200);
        }
        restart_at(&mut x.p1, listen);
        restart_at(&mut x.p2, recipient_listen);
        let saved = x.p2.ok(x.p2.post(&version_check, &x.b.token, revised_open.clone()));
        let mut expected = empty_approval;
        expected["approval"] = json!({"acceptedAt":saved["approval"]["acceptedAt"],"workStarted":false});
        assert!(saved["approval"]["acceptedAt"].as_i64().unwrap() >= reviewed_version_two["current"]["attachedAt"].as_i64().unwrap());
        assert_eq!(saved, expected);
        assert_eq!(x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token)), shares_before_approve);
        assert_eq!(x.p1.ok(x.p1.get(&author, &x.a.token)), recovered);
        assert_eq!(x.p1.ok(x.p1.get(&path, &x.a.token)), agreed);
        assert_eq!(history(&x.p2, &x.b, channel).len(), messages_before_approve);
        sender_revision["reviewState"] = json!("approved");
        sender_revision["approval"] = saved["approval"].clone();
        assert_eq!(x.p1.ok(x.p1.get(&author_revision, &x.a.token)), sender_revision);
        reviewed_version_two["current"]["reviewState"] = json!("approved");
        assert_eq!(x.p2.ok(x.p2.post(&version_path, &x.b.token, message_scope.clone())), reviewed_version_two);
        let reopened = x.p2.ok(x.p2.post(&version_open, &x.b.token, revised_open.clone()));
        assert_eq!(reopened["resultAccepted"], true);
        assert_eq!(reopened["artifact"], opened_revision["artifact"]);
        saved
    } else { empty_approval };
    x.p1.ok(x.p1.delete(&format!("{}/{}", shares(&x.a), revised_share.as_str().unwrap()), &x.a.token));
    assert_eq!(x.p2.ok(x.p2.post(&version_check, &x.b.token, revised_open.clone())), approval);
    if !approve {
        assert_eq!(code(&x.p2.post(&version_decide, &x.b.token, revised_open.clone())),
            (403, Some("partner_result_unavailable")));
        assert_eq!(x.p2.ok(x.p2.post(&version_check, &x.b.token, revised_open.clone())), approval);
    }
    let mut unavailable = published;
    unavailable["replacement"]["available"] = json!(false);
    assert_eq!(x.p1.ok(x.p1.get(&save_path, &x.a.token)), unavailable);
    assert_eq!(x.p1.ok(x.p1.post(&save_path, &x.a.token, save)), unavailable);
    let before_feedback = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    assert_eq!(x.p2.ok(x.p2.post(&original_feedback, &x.b.token, revised_open.clone())),
        json!({"messageId":revised_open["messageId"], "version":2, "resultDigest":revised_open["resultDigest"],
            "original":recovered["changeRequest"]}));
    assert_eq!(x.p2.post(&original_feedback, &other_reader, revised_open.clone()).0, 403);
    assert_eq!(code(&x.p2.post(&original_feedback, &x.b.token, version_to_open(2, &exact["resultDigest"]))),
        (409, Some("partner_result_revision_changed")));
    if approve && std::env::var("MINI_P126_RENDER_HISTORY").as_deref() == Ok("1") {
        let rendered = std::process::Command::new("corepack")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/received-partner-proposal.test.ts",
                "-t", "P126 keeps original feedback readable"])
            .env("MINI_P69_RECEIVER_BASE", &x.p2.base)
            .env("MINI_P69_RECEIVER_TOKEN", &x.b.token)
            .env("MINI_P69_RECEIVER_ORG", &x.b.id)
            .env("MINI_P69_RECEIVER_USER", &x.b.user)
            .env("MINI_P69_REVIEW_ORIGIN", host(&x.p1))
            .env("MINI_P69_REVIEW_CONVERSATION", revised_open["conversationId"].as_str().unwrap())
            .env("MINI_P69_REVIEW_MESSAGE", revised_open["messageId"].as_str().unwrap())
            .env("MINI_P126_RESULT_DIGEST", revised_open["resultDigest"].as_str().unwrap())
            .output().expect("Corepack runs rendered historical feedback rehearsal");
        let stdout = String::from_utf8_lossy(&rendered.stdout);
        let stderr = String::from_utf8_lossy(&rendered.stderr);
        assert!(rendered.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "Rendered history did not pass: {stdout}\n{stderr}");
    }
    assert_eq!(x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token)), before_feedback);
    let refused = x.p2.post(&version_open, &x.b.token, revised_open);
    assert_eq!(code(&refused), (403, Some("partner_result_unavailable")));
    assert!(refused.1.get("artifact").is_none());
    let mut revoked_version = reviewed_version_two;
    revoked_version["current"]["artifact"] = Value::Null;
    revoked_version["current"]["available"] = json!(false);
    assert_eq!(x.p2.ok(x.p2.post(&version_path, &x.b.token, message_scope)), revoked_version);
    assert!(!revoked_version.to_string().contains("Launch packet"));
    let before_sender_read = x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token));
    let peer = x.p2.portal.take().unwrap();
    x.p2.rt.block_on(peer.shutdown());
    assert_eq!(x.p1.ok(x.p1.get(&author_revision, &x.a.token)), sender_revision);
    if approve && std::env::var("MINI_P127_RENDER_SENDER").as_deref() == Ok("1") {
        let rendered = std::process::Command::new("corepack")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/partner-work-orders.test.ts",
                "-t", "P127 sender checks the exact revised decision"])
            .env("MINI_P127_SENDER_BASE", &x.p1.base)
            .env("MINI_P69_ORG", &x.a.id)
            .env("MINI_P69_AUTHOR_TOKEN", &x.a.token)
            .env("MINI_P69_RESULT_AUTHOR", &x.a.user)
            .env("MINI_P69_RECIPIENT", &x.bob)
            .env("MINI_P126_SENDER_REQUEST", "partner-changes-first")
            .env("MINI_P126_PREVIOUS_DIGEST", exact["resultDigest"].as_str().unwrap())
            .env("MINI_P126_RESULT_DIGEST", sender_revision["resultDigest"].as_str().unwrap())
            .output().expect("Corepack runs rendered sender decision rehearsal");
        let stdout = String::from_utf8_lossy(&rendered.stdout);
        let stderr = String::from_utf8_lossy(&rendered.stderr);
        assert!(rendered.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "Rendered revised decision did not pass: {stdout}\n{stderr}");
    }
    assert_eq!(x.p1.ok(x.p1.get(&shares(&x.a), &x.a.token)), before_sender_read);
    let db = rusqlite::Connection::open(x.p1._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM p126_partner_result_revision_approvals", [], |r| r.get::<_, i64>(0)).unwrap(), i64::from(approve));
    assert_eq!(db.query_row("SELECT count(*) FROM p126_published_partner_result_replacements", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    assert_eq!(db.query_row("SELECT count(*) FROM p126_private_partner_result_replacements", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    assert_eq!(db.query_row("SELECT count(*) FROM p125_partner_result_change_requests", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    assert_eq!(db.query_row("SELECT count(*) FROM work_orders", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

#[test]
#[ignore = "requires a pinned earlier P125 Portal binary and its SHA-256"]
fn p126_mixed_portal_rollout_keeps_v1_readable_until_both_support_v2() {
    use sha2::{Digest, Sha256};
    let binary = std::path::PathBuf::from(std::env::var_os("MINI_P126_EARLIER_PORTAL").expect("earlier fixture path"));
    let expected = std::env::var("MINI_P126_EARLIER_SHA256").expect("earlier fixture digest");
    assert_eq!(format!("{:x}", Sha256::digest(std::fs::read(&binary).unwrap())), expected);

    for earlier_is_origin in [true, false] {
        let (earlier, child, listen) = start_earlier_portal(&binary);
        earlier.register("operator@portal.test", "Operator", None);
        let current = start_federated(true, None);
        let current_host = host(&current);
        let (mut origin, mut receiver, origin_host, receiver_host) = if earlier_is_origin {
            (earlier, current, listen.to_string(), current_host)
        } else {
            (current, earlier, current_host, listen.to_string())
        };
        let a = new_org(&origin, "alice@acme.test", "acme");
        let b = new_org(&receiver, "bob@beta.test", "beta");
        allow(&origin, &a, &[&receiver_host]);
        allow(&receiver, &b, &[&format!("{origin_host}/acme")]);
        pilot(&origin, &a, true);
        let recipient = format!("user:{}@{receiver_host}", b.user);
        let ws = origin.ok(origin.post(&format!("/orgs/{}/workspaces", a.id), &a.token, json!({"name":"Compat"})))["workspace"]["id"].clone();
        let project = origin.ok(origin.post(&format!("/workspaces/{}/projects", ws.as_str().unwrap()), &a.token,
            json!({"name":"Compat project"})))["project"]["id"].clone();
        let share = |p: &TestPortal, text: &str| {
            let snap = p.ok(p.post(&format!("/orgs/{}/snapshots", a.id), &a.token,
                json!({"title":"Launch packet", "kind":"report", "content":text, "projectId":project})))["snapshot"]["id"].clone();
            p.ok(p.post(&shares(&a), &a.token, json!({"snapshotId":snap, "recipient":recipient})))["share"]["id"].clone()
        };
        let prior_share = share(&origin, "Original compatibility fixture");
        let new_share = share(&origin, "Revised compatibility fixture");
        let proposal = json!({"recipient":recipient, "objective":"Review the compatibility fixture", "acceptanceCondition":"Both notes are present"});
        let root = format!("/orgs/{}/partner-work-orders", a.id);
        let id = "mixed-p125-p126";
        let sent = format!("{root}/proposals/{id}");
        let review = origin.ok(origin.post(&format!("{root}/preview"), &a.token, proposal.clone()));
        origin.ok(origin.post(&format!("{root}/drafts"), &a.token, json!({"requestId":id,"proposal":proposal,"reviewDigest":review["reviewDigest"]})));
        let preview = origin.ok(origin.get(&format!("{root}/drafts/{id}/send-preview"), &a.token));
        origin.ok(origin.post(&sent, &a.token, json!({"sendDigest":preview["sendDigest"]})));
        if origin.portal.is_some() { deliver(&origin); }

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(16);
        let key: String = loop {
            let delivery = origin.ok(origin.get(&sent, &a.token));
            if delivery["delivery"] == "delivered" {
                let db = rusqlite::Connection::open(origin._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
                break db.query_row("SELECT message_id FROM p69_partner_proposals WHERE request_id=?1", [id], |r| r.get(0)).unwrap();
            }
            if std::time::Instant::now() >= deadline {
                let db = rusqlite::Connection::open(origin._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
                let delivery_hint: (i64, Option<String>) = db.query_row(
                    "SELECT attempts,last_error FROM fed_outbox ORDER BY created_at DESC LIMIT 1", [],
                    |r| Ok((r.get(0)?,r.get(1)?))).unwrap();
                panic!("mixed pair delivery from earlier origin={earlier_is_origin}: {} ({delivery_hint:?})", delivery["delivery"]);
            }
            std::thread::sleep(std::time::Duration::from_millis(60));
        };
        let scope = {
            let db = rusqlite::Connection::open(receiver._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
            let (c,m): (String,String) = db.query_row("SELECT conversation_id,message_id FROM fed_messages WHERE key=?1",
                [format!("{origin_host}/{key}")], |r| Ok((r.get(0)?,r.get(1)?))).unwrap();
            json!({"conversationId":c,"messageId":m})
        };
        let r = format!("/orgs/{}/partner-work-orders/received", b.id);
        let received_review = receiver.ok(receiver.post(&format!("{r}/review"), &b.token, scope.clone()));
        let mut accept = scope.clone();
        accept["reviewDigest"] = received_review["proposal"]["reviewDigest"].clone();
        receiver.ok(receiver.post(&format!("{r}/accept"), &b.token, accept));
        let agreement = origin.ok(origin.get(&sent, &a.token));
        let preview = origin.ok(origin.post(&format!("{sent}/result-preview"), &a.token, json!({"shareId":prior_share})));
        let previous = preview["resultDigest"].clone();
        origin.ok(origin.post(&format!("{sent}/result"), &a.token, json!({"shareId":prior_share,"resultDigest":previous})));
        let mut original_binding = scope.clone();
        original_binding["resultDigest"] = previous.clone();
        let mut change = original_binding.clone();
        change["note"] = json!("Keep the original compatibility note.");
        let saved = receiver.ok(receiver.post(&format!("{r}/result-request-changes"), &b.token, change));
        let old_status = receiver.ok(receiver.post(&format!("{r}/result-status"), &b.token, scope.clone()));
        assert_eq!(old_status["result"]["resultDigest"], previous);
        assert_eq!(saved["changeRequest"]["note"], "Keep the original compatibility note.");

        let preview_replacement = || format!("{sent}/result-replacement-preview");
        let save_path = format!("{sent}/result-replacement/{}", previous.as_str().unwrap());
        let publish_path = format!("{save_path}/publish");
        let save_revision = |p: &TestPortal| {
            let prepared = p.ok(p.post(&preview_replacement(), &a.token, json!({"previousResultDigest":previous,"shareId":new_share})));
            let receipt = p.ok(p.post(&save_path, &a.token, json!({"shareId":new_share,"reviewDigest":prepared["reviewDigest"]})));
            (receipt, json!({"reviewDigest": prepared["reviewDigest"]}))
        };
        let (staged, publish) = if earlier_is_origin {
            assert_eq!(origin.post(&preview_replacement(), &a.token, json!({"previousResultDigest":previous,"shareId":new_share})).0, 404);
            let unsupported = receiver.post(&format!("{r}/result-versions"), &b.token, scope.clone());
            assert_eq!(unsupported.0, 404);
            assert!(unsupported.1.get("current").is_none());
            bring_earlier_portal_current(&mut origin, child, listen);
            save_revision(&origin)
        } else {
            let (staged, publish) = save_revision(&origin);
            assert_eq!(receiver.post(&format!("{r}/result-versions"), &b.token, scope.clone()).0, 404);
            assert_eq!(code(&origin.post(&publish_path, &a.token, publish.clone())),
                (409, Some("partner_result_versions_not_ready")));
            assert_eq!(origin.ok(origin.get(&save_path, &a.token)), staged);
            assert_eq!(receiver.ok(receiver.post(&format!("{r}/result-status"), &b.token, scope.clone())), old_status);
            assert_eq!(receiver.ok(receiver.post(&format!("{r}/result-change-status"), &b.token, original_binding.clone())), saved);
            bring_earlier_portal_current(&mut receiver, child, listen);
            (staged, publish)
        };

        assert!(staged["replacement"]["publishedAt"].is_null());
        let author_decision = format!("{sent}/result-decision");
        let prior_decision = origin.ok(origin.get(&author_decision, &a.token));
        assert_eq!(prior_decision["changeRequest"], saved["changeRequest"]);
        assert_eq!(origin.ok(origin.get(&sent, &a.token)), agreement);
        assert_eq!(receiver.ok(receiver.post(&format!("{r}/result-change-status"), &b.token, original_binding.clone())), saved);
        assert_eq!(receiver.ok(receiver.post(&format!("{r}/result-status"), &b.token, scope.clone())), old_status);

        let published = origin.ok(origin.post(&publish_path, &a.token, publish));
        let mut current_binding = scope.clone();
        current_binding["version"] = json!(2);
        current_binding["resultDigest"] = published["replacement"]["resultDigest"].clone();
        let versions = receiver.ok(receiver.post(&format!("{r}/result-versions"), &b.token, scope.clone()));
        assert_eq!(versions["current"]["reviewState"], "awaitingReview");
        assert_eq!(code(&receiver.post(&format!("{r}/result-open"), &b.token, original_binding.clone())),
            (403, Some("partner_result_unavailable")));
        assert_eq!(code(&receiver.post(&format!("{r}/result-accept"), &b.token, original_binding.clone())),
            (403, Some("partner_result_unavailable")));
        assert_eq!(receiver.ok(receiver.post(&format!("{r}/result-versions"), &b.token, scope)), versions);
        assert_eq!(receiver.ok(receiver.post(&format!("{r}/result-version-open"), &b.token, current_binding.clone()))
            ["artifact"]["content"], "Revised compatibility fixture");
        let approved = receiver.ok(receiver.post(&format!("{r}/result-version-approve"), &b.token, current_binding.clone()));
        assert!(approved["approval"]["acceptedAt"].as_i64().unwrap() > 0);
        assert_eq!(receiver.ok(receiver.post(&format!("{r}/result-version-approval"), &b.token, current_binding.clone())), approved);
        assert_eq!(receiver.ok(receiver.post(&format!("{r}/result-original-feedback"), &b.token, current_binding))
            ["original"], saved["changeRequest"]);
        assert_eq!(origin.ok(origin.get(&sent, &a.token)), agreement);
        // The author's existing screens report the original decision and publication, not the approval of v2.
        assert_eq!(origin.ok(origin.get(&author_decision, &a.token)), prior_decision);
        assert_eq!(origin.ok(origin.get(&save_path, &a.token)), published);
    }
}
