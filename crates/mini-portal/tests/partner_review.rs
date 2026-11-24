//! Partner review (Prompt 40, docs/design/partner-review.md): one read-only project snapshot shared with one named person
//! on another portal. Two real portals talk over signed HTTP: preview, the reference message, the per-open check at the
//! origin, wrong recipient, duplicate delivery, revocation before the next open, the pilot gate, a denied peer and an
//! origin that is offline.

mod common;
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
