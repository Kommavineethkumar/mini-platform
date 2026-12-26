//! Federation (docs/design/company-and-federation.md § 3): two orgs of one portal through the loopback, two portals through
//! signed requests, policy, the receiving org, the outbox's retries and give-up, the inbox's checks (signature, skew,
//! replay, alignment, hops, rate limits) and that no org ever sees another org's rows.

use crate::common;
use common::*;
use mini_portal::federation::keys;
use mini_portal::federation::outbox::{self, Pass};
use mini_portal::federation::sign;
use mini_portal::federation::OutboxState;
use mini_portal::ratelimit::{Bucket, RateLimits};
use mini_portal::PortalState;
use serde_json::{json, Value};
use std::time::Duration;

struct Org {
    id: String,
    token: String,
    user: String,
}

fn state(p: &TestPortal) -> &PortalState {
    p.portal.as_ref().unwrap().state()
}

fn root(p: &TestPortal) -> String {
    p.base.trim_end_matches("/portal/v1").to_string()
}

fn host(p: &TestPortal) -> String {
    state(p).federation().identity().expect("this portal has a federation identity").host.to_string()
}

/// A person with their own org (not the operator, whom `start_federated` registered first).
fn new_org(p: &TestPortal, email: &str, slug: &str) -> Org {
    let (token, v) = p.register(email, email.split('@').next().unwrap(), None);
    let id = p.ok(p.post("/orgs", &token, json!({"name": slug, "slug": slug})))["org"]["id"].as_str().unwrap().to_string();
    Org { id, token, user: v["user"]["id"].as_str().unwrap().to_string() }
}

fn allow(p: &TestPortal, o: &Org, allow: &[&str], deny: &[&str]) -> Value {
    p.ok(p.put(&format!("/orgs/{}/federation", o.id), &o.token, json!({"enabled": true, "allow": allow, "deny": deny})))
}

fn deliver_at(p: &TestPortal, now: i64) -> Pass {
    p.rt.block_on(outbox::deliver_due(state(p), now)).unwrap()
}

fn deliver(p: &TestPortal) -> Pass {
    deliver_at(p, mini_portal::mini_contract::now_ms())
}

fn convs(o: &Org) -> String {
    format!("/orgs/{}/conversations", o.id)
}

fn code(r: &Resp) -> (u16, Option<&str>) {
    (r.0, r.1["error"]["detail"]["code"].as_str())
}

fn open_mail(p: &TestPortal, o: &Org, to: &[String]) -> String {
    p.ok(p.post(&convs(o), &o.token, json!({"kind": "mail", "title": "Hello", "members": to})))["conversation"]["id"].as_str().unwrap().to_string()
}

fn send(p: &TestPortal, o: &Org, conv: &str, body: Value) -> Value {
    p.ok(p.post(&format!("{}/{conv}/messages", convs(o)), &o.token, body))["message"].clone()
}

fn history(p: &TestPortal, o: &Org, conv: &str) -> Vec<Value> {
    p.ok(p.get(&format!("{}/{conv}/messages", convs(o)), &o.token))["messages"].as_array().unwrap().clone()
}

fn mailbox(p: &TestPortal, o: &Org) -> Vec<Value> {
    p.ok(p.get(&format!("/orgs/{}/mailbox", o.id), &o.token))["mail"].as_array().unwrap().clone()
}

fn members(v: &Value) -> Vec<String> {
    let mut m: Vec<String> = v["members"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    m.sort();
    m
}

/// Every outbox row of a message goes back to pending, as after a crash between delivering and recording it.
fn redeliver(p: &TestPortal, message: &str) {
    let id = message.to_string();
    p.rt.block_on(state(p).store.write(move |tx| {
        for r in tx.fed_outbox_for_message(&id)? {
            tx.fed_outbox_update(&r.id, OutboxState::Pending, r.attempts, 0, None)?;
        }
        Ok(())
    }))
    .unwrap();
}

fn outbox_rows(p: &TestPortal, message: &str) -> Vec<mini_portal::federation::OutboxRow> {
    let id = message.to_string();
    p.rt.block_on(state(p).store.read(move |tx| tx.fed_outbox_for_message(&id))).unwrap()
}

fn events(p: &TestPortal, o: &Org) -> Vec<Value> {
    p.ok(p.get(&format!("/orgs/{}/events?since=0", o.id), &o.token))["events"].as_array().unwrap().clone()
}

#[test]
fn two_orgs_on_one_portal_mail_each_other_and_keep_their_own_copies() {
    let p = start_federated(false, None);
    let a = new_org(&p, "alice@acme.test", "acme");
    let b = new_org(&p, "bob@beta.test", "beta");
    let bob = format!("user:{}", b.user);
    let alice = format!("user:{}", a.user);

    // Nothing goes until both orgs allow it.
    let r = p.post(&convs(&a), &a.token, json!({"kind": "mail", "title": "Hello", "members": [bob]}));
    assert_eq!(code(&r), (403, Some("federation_denied")), "{}", r.1);
    let pol = allow(&p, &a, &["local/beta"], &[]);
    assert_eq!(pol["policy"], json!({"enabled": true, "allow": ["local/beta"], "deny": [], "updatedAt": pol["policy"]["updatedAt"], "updatedBy": a.user}));
    allow(&p, &b, &["local/acme"], &[]);

    let conv = open_mail(&p, &a, std::slice::from_ref(&bob));
    let first = send(&p, &a, &conv, json!({"subject": "Hello", "body": "Hi Bob"}));
    deliver(&p);
    let box_b = mailbox(&p, &b);
    assert_eq!(box_b.len(), 1, "{box_b:?}");
    let copy = box_b[0]["id"].as_str().unwrap().to_string();
    assert_ne!(copy, conv, "beta keeps its own copy");
    assert_eq!(members(&box_b[0]), {
        let mut m = vec![alice.clone(), bob.clone()];
        m.sort();
        m
    });
    let got = history(&p, &b, &copy);
    assert_eq!(got.len(), 1);
    assert_eq!((got[0]["from"].as_str(), got[0]["body"].as_str(), got[0]["origin"].as_str()), (Some(alice.as_str()), Some("Hi Bob"), Some("local")));
    // each member's origin, so a bot in the thread can tell the org's people from another org's on this portal
    assert_eq!(box_b[0]["origins"], json!({ alice.clone(): "local", bob.clone(): "org" }), "{}", box_b[0]);

    // Bob's answer joins Alice's conversation; it does not open a second one.
    send(&p, &b, &copy, json!({"body": "Hi Alice", "replyTo": got[0]["id"]}));
    deliver(&p);
    let back = history(&p, &a, &conv);
    assert_eq!(back.len(), 2, "{back:?}");
    assert_eq!((back[1]["from"].as_str(), back[1]["replyTo"].as_str()), (Some(bob.as_str()), first["id"].as_str()));
    assert_eq!(mailbox(&p, &a).len(), 1);
    assert_eq!(mailbox(&p, &b).len(), 1);

    // A delivery done again (its answer lost) stores nothing twice.
    redeliver(&p, first["id"].as_str().unwrap());
    deliver(&p);
    assert_eq!(outbox_rows(&p, first["id"].as_str().unwrap())[0].state, OutboxState::Delivered);
    assert_eq!(history(&p, &b, &copy).len(), 2);

    // Each org sees only its own rows: conversations, events, notifications.
    assert!(p.get(&format!("{}/{conv}", convs(&a)), &b.token).0 >= 403);
    assert!(p.get(&format!("{}/{copy}", convs(&b)), &a.token).0 >= 403);
    let conv_of = |e: &Value| e["data"]["conversation"].as_str().map(String::from);
    let ev_a: Vec<String> = events(&p, &a).iter().filter(|e| e["type"] == "message.created").filter_map(conv_of).collect();
    let ev_b: Vec<String> = events(&p, &b).iter().filter(|e| e["type"] == "message.created").filter_map(conv_of).collect();
    assert!(!ev_a.is_empty() && ev_a.iter().all(|c| *c == conv), "{ev_a:?}");
    assert!(!ev_b.is_empty() && ev_b.iter().all(|c| *c == copy), "{ev_b:?}");
    for o in [&a, &b] {
        assert_eq!(p.ok(p.get(&format!("/orgs/{}/notifications", o.id), &o.token))["notifications"], json!([]));
    }
    assert!(p.get(&format!("/orgs/{}/events?since=0", a.id), &b.token).0 >= 403, "bob cannot read acme's feed");
}

#[test]
fn policy_deny_wins_refusals_come_back_as_a_notice_and_only_mail_crosses() {
    let p = start_federated(false, None);
    let a = new_org(&p, "alice@acme.test", "acme");
    let b = new_org(&p, "bob@beta.test", "beta");
    let bob = format!("user:{}", b.user);
    allow(&p, &a, &["*"], &["local/beta"]);
    assert_eq!(code(&p.post(&convs(&a), &a.token, json!({"kind": "mail", "title": "x", "members": [bob]}))), (403, Some("federation_denied")));
    allow(&p, &a, &["local"], &[]);
    // channels and workspace mail stay inside the org
    let r = p.post(&convs(&a), &a.token, json!({"kind": "channel", "title": "x", "members": [bob]}));
    assert_eq!(code(&r), (400, Some("federation_kind")));
    let ws = p.ok(p.post(&format!("/orgs/{}/workspaces", a.id), &a.token, json!({"name": "Eng"})))["workspace"]["id"].as_str().unwrap().to_string();
    let r = p.post(&convs(&a), &a.token, json!({"kind": "mail", "title": "x", "scope": {"kind": "workspace", "id": ws}, "members": [bob]}));
    assert_eq!(code(&r), (400, Some("federation_scope")));
    // someone nobody knows is unknown, as before federation
    assert_eq!(code(&p.post(&convs(&a), &a.token, json!({"kind": "mail", "title": "x", "members": ["user:usr_nobody"]}))), (400, Some("unknown_member")));

    // Beta has not allowed acme: the outbox row is refused and Alice is told, in her conversation.
    let conv = open_mail(&p, &a, std::slice::from_ref(&bob));
    let m = send(&p, &a, &conv, json!({"body": "Anyone there?"}));
    deliver(&p);
    let rows = outbox_rows(&p, m["id"].as_str().unwrap());
    assert_eq!(rows.len(), 1);
    assert_eq!((rows[0].state, rows[0].attempts), (OutboxState::Delivered, 1), "accepted by the inbox, with a refused recipient");
    let h = history(&p, &a, &conv);
    assert_eq!(h.len(), 2, "{h:?}");
    let notice = &h[1];
    assert_eq!(notice["notice"]["code"], "not_delivered");
    assert_eq!(notice["notice"]["to"], json!([bob]));
    assert_eq!((notice["from"].as_str(), notice["replyTo"].as_str(), notice["hops"].as_i64()), (Some("system:federation"), m["id"].as_str(), Some(0)));
    assert!(notice["body"].as_str().unwrap().contains("federation_denied"), "{notice}");
    assert!(mailbox(&p, &b).is_empty());

    // With beta allowing it, the next message gets there.
    allow(&p, &b, &["local/acme"], &[]);
    send(&p, &a, &conv, json!({"body": "Now?"}));
    deliver(&p);
    let copy = mailbox(&p, &b);
    assert_eq!(copy.len(), 1);
    let got = history(&p, &b, copy[0]["id"].as_str().unwrap());
    assert_eq!(got.iter().map(|m| m["body"].as_str().unwrap()).collect::<Vec<_>>(), ["Now?"], "the notice was never sent on");
}

#[test]
fn outside_mail_reaches_the_org_a_person_chose_and_answers_stay_in_their_conversation() {
    let p = start_federated(false, None);
    let a = new_org(&p, "alice@acme.test", "acme");
    let b = new_org(&p, "bob@beta.test", "beta");
    // Bob's second org, newer than beta
    let gamma = p.ok(p.post("/orgs", &b.token, json!({"name": "gamma", "slug": "gamma"})))["org"]["id"].as_str().unwrap().to_string();
    let g = Org { id: gamma.clone(), token: b.token.clone(), user: b.user.clone() };
    allow(&p, &a, &["local"], &[]);
    allow(&p, &b, &["local/acme"], &[]);
    allow(&p, &g, &["local/acme"], &[]);
    let me = p.ok(p.get("/me/federation", &b.token));
    assert_eq!((me["receiveOrg"]["id"].as_str(), me["chosen"].clone()), (Some(b.id.as_str()), Value::Null), "the oldest org by default");
    let bob = format!("user:{}", b.user);
    let first = open_mail(&p, &a, std::slice::from_ref(&bob));
    send(&p, &a, &first, json!({"body": "one"}));
    deliver(&p);
    assert_eq!(mailbox(&p, &b).len(), 1);
    // A mark stays within one org's own conversation, so there are none in this one.
    let marks = |o: &Org, conv: &str| format!("/orgs/{}/conversations/{conv}", o.id);
    let theirs = mailbox(&p, &b)[0]["id"].as_str().unwrap().to_string();
    for (o, conv) in [(&a, &first), (&b, &theirs)] {
        assert_eq!(p.ok(p.get(&format!("{}/reactions", marks(o, conv)), &o.token))["canReact"], false);
        let m = history(&p, o, conv)[0]["id"].as_str().unwrap().to_string();
        assert_eq!(p.post(&format!("{}/messages/{m}/reactions", marks(o, conv)), &o.token, json!({"emoji": "👍", "on": true})).0, 400);
    }

    let me = p.ok(p.put("/me/federation", &b.token, json!({"receiveOrg": "gamma"})));
    assert_eq!(me["receiveOrg"]["id"].as_str(), Some(gamma.as_str()));
    assert!(p.put("/me/federation", &b.token, json!({"receiveOrg": a.id})).0 == 400, "only an org one is active in");
    // new mail goes to gamma; more in the first conversation still goes to beta's copy
    let second = open_mail(&p, &a, std::slice::from_ref(&bob));
    send(&p, &a, &second, json!({"body": "two"}));
    send(&p, &a, &first, json!({"body": "one more"}));
    deliver(&p);
    let in_beta = mailbox(&p, &b);
    assert_eq!(in_beta.len(), 1);
    assert_eq!(history(&p, &b, in_beta[0]["id"].as_str().unwrap()).len(), 2);
    let in_gamma = mailbox(&p, &g);
    assert_eq!(in_gamma.len(), 1);
    assert_eq!(history(&p, &g, in_gamma[0]["id"].as_str().unwrap())[0]["body"], "two");
}

#[test]
fn two_portals_exchange_signed_mail_and_direct_messages_once() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let wk: Value = serde_json::from_slice(&p1.agent.get(&format!("{}/.well-known/mini-portal", root(&p1))).call().unwrap().into_body().read_to_vec().unwrap()).unwrap();
    assert_eq!((wk["host"].as_str(), wk["inbox"].as_str()), (Some(h1.as_str()), Some(format!("http://{h1}/fed/v1/inbox").as_str())));
    assert_eq!(wk["keys"][0]["alg"], "ed25519");
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    allow(&p1, &a, &[&h2], &[]);
    allow(&p2, &b, &[&format!("{h1}/acme")], &[]);
    let me = p2.ok(p2.get("/me/federation", &b.token));
    assert_eq!(me["address"].as_str(), Some(format!("user:{}@{h2}", b.user).as_str()));

    let bob = format!("user:{}@{h2}", b.user);
    let conv = open_mail(&p1, &a, std::slice::from_ref(&bob));
    let first = send(&p1, &a, &conv, json!({"subject": "Launch", "body": "Ready?"}));
    deliver(&p1);
    assert_eq!(outbox_rows(&p1, first["id"].as_str().unwrap())[0].state, OutboxState::Delivered);
    let box_b = mailbox(&p2, &b);
    assert_eq!(box_b.len(), 1, "{box_b:?}");
    let copy = box_b[0]["id"].as_str().unwrap().to_string();
    let got = history(&p2, &b, &copy);
    assert_eq!((got[0]["from"].as_str(), got[0]["origin"].as_str(), got[0]["subject"].as_str()), (Some(format!("user:{}@{h1}", a.user).as_str()), Some(h1.as_str()), Some("Launch")));
    // the copy names a remote person by address only
    let conv_b = p2.ok(p2.get(&format!("{}/{copy}", convs(&b)), &b.token))["conversation"].clone();
    assert!(conv_b["names"].get(format!("user:{}@{h1}", a.user)).is_none());

    // Bob answers: it lands in Alice's conversation with his remote address.
    send(&p2, &b, &copy, json!({"body": "Yes", "replyTo": got[0]["id"]}));
    deliver(&p2);
    let back = history(&p1, &a, &conv);
    assert_eq!(back.len(), 2, "{back:?}");
    assert_eq!((back[1]["from"].as_str(), back[1]["replyTo"].as_str(), back[1]["origin"].as_str()), (Some(bob.as_str()), first["id"].as_str(), Some(h2.as_str())));

    // Delivered again after a lost answer: still one copy.
    redeliver(&p1, first["id"].as_str().unwrap());
    deliver(&p1);
    assert_eq!(history(&p2, &b, &copy).len(), 2);

    // A direct message the other way, and the answer.
    let dm = p2.ok(p2.post(&convs(&b), &b.token, json!({"kind": "dm", "members": [format!("user:{}@{h1}", a.user)]})))["conversation"]["id"].as_str().unwrap().to_string();
    send(&p2, &b, &dm, json!({"body": "psst"}));
    deliver(&p2);
    let dms = p1.ok(p1.get(&format!("{}?kind=dm", convs(&a)), &a.token))["conversations"].as_array().unwrap().clone();
    assert_eq!(dms.len(), 1, "{dms:?}");
    let dm_a = dms[0]["id"].as_str().unwrap().to_string();
    send(&p1, &a, &dm_a, json!({"body": "hi"}));
    deliver(&p1);
    let dm_b: Vec<String> = history(&p2, &b, &dm).iter().map(|m| m["body"].as_str().unwrap().to_string()).collect();
    assert_eq!(dm_b, ["psst", "hi"]);
    // Alice opening "the" DM with Bob gets the same one.
    let again = p1.ok(p1.post(&convs(&a), &a.token, json!({"kind": "dm", "members": [bob]})))["conversation"]["id"].as_str().unwrap().to_string();
    assert_eq!(again, dm_a);
}

#[test]
fn a_signed_reply_links_when_its_parent_retries() {
    reply_before_parent(false);
}

#[test]
fn a_loopback_reply_links_when_its_parent_retries() {
    reply_before_parent(true);
}

fn reply_before_parent(loopback: bool) {
    let p1 = start_federated(!loopback, None);
    let remote = (!loopback).then(|| start_federated(true, None));
    let p2 = remote.as_ref().unwrap_or(&p1);
    let fed = state(&p1).federation();
    fed.set_config(mini_portal::federation::Config { retry_base_ms: outbox::FIRST_RETRY_MS, ..fed.config() });
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(p2, "bob@beta.test", "beta");
    let (from, to, bob) = if loopback {
        ("local/acme".into(), "local/beta".into(), format!("user:{}", b.user))
    } else {
        let h2 = host(p2);
        (host(&p1), h2.clone(), format!("user:{}@{h2}", b.user))
    };
    allow(&p1, &a, &[&to], &[]);
    allow(p2, &b, &[&from], &[]);
    let conv = open_mail(&p1, &a, std::slice::from_ref(&bob));
    let db = rusqlite::Connection::open(p2._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    // Fail the first receiving transaction and let the real outbox schedule the retry.
    db.execute_batch(&format!(
        "CREATE TRIGGER fail_parent BEFORE INSERT ON messages
         WHEN NEW.body = 'parent' AND NEW.conversation_id <> '{conv}'
         BEGIN SELECT abs(-9223372036854775808); END;"
    )).unwrap();
    let parent = send(&p1, &a, &conv, json!({"body": "parent"}));
    let parent_id = parent["id"].as_str().unwrap();
    deliver(&p1);
    let queued = outbox_rows(&p1, parent_id).remove(0);
    assert_eq!((queued.state, queued.attempts), (OutboxState::Pending, 1));
    assert!(queued.next_at >= queued.created_at + outbox::FIRST_RETRY_MS);
    assert!(mailbox(p2, &b).is_empty());

    let reply = send(&p1, &a, &conv, json!({"body": "reply", "replyTo": parent_id}));
    let reply_id = reply["id"].as_str().unwrap();
    deliver(&p1);
    assert_eq!(outbox_rows(&p1, reply_id)[0].state, OutboxState::Delivered);
    let copy = mailbox(p2, &b)[0]["id"].as_str().unwrap().to_string();
    let got = history(p2, &b, &copy);
    assert_eq!(got.len(), 1);
    assert_eq!(got[0]["body"], "reply");
    assert!(got[0].get("replyTo").is_none());
    redeliver(&p1, reply_id);
    deliver(&p1);
    assert_eq!(history(p2, &b, &copy), got);

    db.execute_batch("DROP TRIGGER fail_parent").unwrap();
    if !loopback {
        // The same verified message key in another conversation cannot satisfy this reply.
        let delivery: mini_portal::federation::wire::Delivery = serde_json::from_str(&queued.payload).unwrap();
        let mut decoy = serde_json::to_value(delivery.globalize(&mini_portal::model::Host::parse(&from).unwrap())).unwrap();
        decoy["conversation"]["id"] = json!(format!("{from}/cnv_decoy"));
        let (status, _, receipt) = signed_by(&p1, p2, &decoy, "decoy-parent");
        assert_eq!(status, 200, "{receipt}");
        assert_eq!(receipt["accepted"], json!([bob]));
        assert_eq!(history(p2, &b, &copy), got);
    }

    // A failure resolving the link must roll back the parent and leave the pending reply intact.
    db.execute_batch(
        "CREATE TRIGGER fail_link BEFORE UPDATE OF reply_to ON messages
         BEGIN SELECT abs(-9223372036854775808); END;",
    ).unwrap();
    deliver_at(&p1, queued.next_at);
    let retry = outbox_rows(&p1, parent_id).remove(0);
    assert_eq!((retry.state, retry.attempts), (OutboxState::Pending, 2));
    assert_eq!(history(p2, &b, &copy), got);
    db.execute_batch("DROP TRIGGER fail_link").unwrap();

    deliver_at(&p1, retry.next_at);
    let linked = history(p2, &b, &copy);
    assert_eq!(linked.len(), 2);
    assert_eq!(linked[0]["id"], got[0]["id"]);
    assert_eq!(linked[1]["body"], "parent");
    assert_eq!(linked[0]["replyTo"], linked[1]["id"]);
    for id in [parent_id, reply_id] {
        assert_eq!(outbox_rows(&p1, id)[0].state, OutboxState::Delivered);
        redeliver(&p1, id);
    }
    deliver(&p1);
    assert_eq!(history(p2, &b, &copy), linked);
}

/// A delivery to `to` on `p2` as `p1` (`host1`) would send it.
fn delivery(host1: &str, from: &str, to: &str, n: u32) -> Value {
    json!({
        "v": 1, "origin": host1, "org": "acme", "to": [to],
        "conversation": {"id": format!("{host1}/cnv_t{n}"), "kind": "mail", "title": "Signed"},
        "message": {"id": format!("{host1}/msg_t{n}"), "from": from, "body": format!("message {n}"), "hops": 0, "at": 0},
    })
}

fn post_signed(p: &TestPortal, key: &ed25519_dalek::SigningKey, keyid: &str, body: &[u8], signed_body: &[u8], created: i64, nonce: &str) -> (u16, Vec<(String, String)>, Value) {
    let inbox = format!("{}/fed/v1/inbox", root(p));
    let s = sign::sign(key, keyid, "POST", &inbox, signed_body, created, nonce);
    let res = p
        .agent
        .post(&inbox)
        .header("content-type", "application/json")
        .header("content-digest", &s.content_digest)
        .header("signature-input", &s.signature_input)
        .header("signature", &s.signature)
        .send(body)
        .unwrap();
    let status = res.status().as_u16();
    let hs = res.headers().iter().map(|(k, v)| (k.as_str().to_string(), v.to_str().unwrap_or("").to_string())).collect();
    (status, hs, serde_json::from_slice(&res.into_body().read_to_vec().unwrap()).unwrap_or(Value::Null))
}

fn detail(r: &(u16, Vec<(String, String)>, Value)) -> (u16, Option<&str>) {
    (r.0, r.2["error"]["detail"]["code"].as_str())
}

#[test]
fn the_inbox_checks_signature_skew_replay_alignment_hops_and_rate() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    allow(&p2, &b, &[&h1], &[]);
    let ring = keys::load_or_create(p1._dir.as_ref().unwrap().path(), 0).unwrap();
    let keyid = format!("{h1}#{}", ring.current_id);
    let now = mini_portal::mini_contract::now_ms() / 1000;
    let alice = format!("user:{}@{h1}", a.user);
    let bob = format!("user:{}@{h2}", b.user);
    let body = |n: u32| serde_json::to_vec(&delivery(&h1, &alice, &bob, n)).unwrap();

    let ok = post_signed(&p2, &ring.current, &keyid, &body(1), &body(1), now, "nonce-0001");
    assert_eq!(ok.0, 200, "{}", ok.2);
    assert_eq!(ok.2["accepted"], json!([bob]), "named as the sender addressed them");
    // the same request again: a replay
    assert_eq!(detail(&post_signed(&p2, &ring.current, &keyid, &body(1), &body(1), now, "nonce-0001")), (401, Some("signature_replayed")));
    // the same delivery with a fresh signature: accepted, stored once
    assert_eq!(post_signed(&p2, &ring.current, &keyid, &body(1), &body(1), now, "nonce-0002").0, 200);
    let copy = mailbox(&p2, &b)[0]["id"].as_str().unwrap().to_string();
    assert_eq!(history(&p2, &b, &copy).len(), 1);

    let other = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
    assert_eq!(detail(&post_signed(&p2, &other, &keyid, &body(2), &body(2), now, "nonce-0003")), (401, Some("bad_signature")));
    assert_eq!(detail(&post_signed(&p2, &ring.current, &keyid, &body(2), &body(2), now - 301, "nonce-0004")), (401, Some("signature_expired")));
    assert_eq!(detail(&post_signed(&p2, &ring.current, &format!("{h1}#nope"), &body(2), &body(2), now, "nonce-0005")), (401, Some("unknown_key")));
    assert_eq!(detail(&post_signed(&p2, &ring.current, &keyid, &body(3), &body(2), now, "nonce-0006")), (401, Some("digest_mismatch")));

    // Alignment: a portal signs only for its own people, as its own origin.
    let spoof = |from: &str, origin: &str, n: u32| {
        let mut d = delivery(&h1, from, &bob, n);
        d["origin"] = json!(origin);
        serde_json::to_vec(&d).unwrap()
    };
    let x = spoof("user:mallory@evil.test", &h1, 4);
    assert_eq!(detail(&post_signed(&p2, &ring.current, &keyid, &x, &x, now, "nonce-0007")), (403, Some("alignment")));
    let x = spoof("user:mallory@evil.test", "evil.test", 5);
    assert_eq!(detail(&post_signed(&p2, &ring.current, &keyid, &x, &x, now, "nonce-0008")), (403, Some("alignment")));
    let x = spoof(&format!("user:{}@{h2}", b.user), &h1, 6);
    assert_eq!(detail(&post_signed(&p2, &ring.current, &keyid, &x, &x, now, "nonce-0009")), (403, Some("alignment")), "nor for the receiver's own people");

    // Hops: the higher of the claim and the receiver's own count; past 8 is refused.
    let bot = format!("bot:{}/scout@{h1}", a.user);
    let mut d = delivery(&h1, &bot, &bob, 10);
    d["message"]["hops"] = json!(5);
    let x = serde_json::to_vec(&d).unwrap();
    assert_eq!(post_signed(&p2, &ring.current, &keyid, &x, &x, now, "nonce-0010").0, 200);
    let conv10 = mailbox(&p2, &b).into_iter().find(|c| c["title"] == "Signed" && c["id"] != copy.as_str()).unwrap()["id"].as_str().unwrap().to_string();
    assert_eq!(history(&p2, &b, &conv10)[0]["hops"], 5);
    let mut d = delivery(&h1, &bot, &bob, 11);
    d["conversation"]["id"] = json!(format!("{h1}/cnv_t10"));
    d["message"]["hops"] = json!(0);
    let x = serde_json::to_vec(&d).unwrap();
    assert_eq!(post_signed(&p2, &ring.current, &keyid, &x, &x, now, "nonce-0011").0, 200);
    assert_eq!(history(&p2, &b, &conv10)[1]["hops"], 6, "its own count, not the claim of 0");
    d["message"]["id"] = json!(format!("{h1}/msg_t12"));
    d["message"]["hops"] = json!(9);
    let x = serde_json::to_vec(&d).unwrap();
    let r = post_signed(&p2, &ring.current, &keyid, &x, &x, now, "nonce-0012");
    assert_eq!((r.0, r.2["refused"][0]["code"].as_str()), (200, Some("hop_limit")), "{}", r.2);

    // Writing into a conversation that started on the receiver takes being in it.
    let own = open_mail(&p2, &b, &[]);
    let mut d = delivery(&h1, &alice, &bob, 13);
    d["conversation"]["id"] = json!(format!("{h2}/{own}"));
    let x = serde_json::to_vec(&d).unwrap();
    let r = post_signed(&p2, &ring.current, &keyid, &x, &x, now, "nonce-0013");
    assert_eq!((r.0, r.2["refused"][0]["code"].as_str()), (200, Some("not_a_member")), "{}", r.2);
    assert!(history(&p2, &b, &own).is_empty());

    // Per remote sender: the third in a burst of two waits, and says how long.
    state(&p2).set_rate_limits(RateLimits { fed_sender: Bucket::new(2, Duration::from_secs(60)), ..RateLimits::default() });
    for (i, want) in [(20u32, 200u16), (21, 200), (22, 429)] {
        let x = body(i);
        let r = post_signed(&p2, &ring.current, &keyid, &x, &x, now, &format!("nonce-00{i}"));
        assert_eq!(r.0, want, "{}", r.2);
        if want == 429 {
            assert!(r.1.iter().any(|(k, v)| k == "retry-after" && v.parse::<u64>().unwrap() >= 1));
        }
    }
}

#[test]
fn the_outbox_refuses_private_peers_retries_with_backoff_and_gives_up_with_a_notice() {
    let p = start_federated(false, Some("https://portal.test".into()));
    let a = new_org(&p, "alice@acme.test", "acme");
    allow(&p, &a, &["*"], &[]);
    // a portal "host" that is this machine: never fetched (HTTPS only, and loopback refused after resolving)
    let conv = open_mail(&p, &a, &["user:x@127.0.0.1:9".into()]);
    let m = send(&p, &a, &conv, json!({"body": "hello?"}));
    let id = m["id"].as_str().unwrap();
    let t0 = mini_portal::mini_contract::now_ms();
    deliver_at(&p, t0);
    let row = outbox_rows(&p, id).remove(0);
    assert_eq!((row.state, row.attempts), (OutboxState::Pending, 1));
    assert!(row.last_error.as_deref().unwrap_or_default().contains("not public"), "{:?}", row.last_error);
    assert!(row.next_at >= t0 + 59_000 && row.next_at <= t0 + 61_000 + 5_000, "first retry after a minute: {}", row.next_at - t0);
    deliver_at(&p, row.next_at + 1);
    let row2 = outbox_rows(&p, id).remove(0);
    assert_eq!(row2.attempts, 2);
    assert!(row2.next_at - (row.next_at + 1) >= 119_000, "then two");
    assert_eq!(history(&p, &a, &conv).len(), 1, "no notice while it is still being tried");
    deliver_at(&p, row.created_at + outbox::GIVE_UP_MS);
    let row3 = outbox_rows(&p, id).remove(0);
    assert_eq!(row3.state, OutboxState::Failed);
    let h = history(&p, &a, &conv);
    assert_eq!(h.len(), 2);
    assert_eq!(h[1]["notice"]["code"], "not_delivered");
    assert!(h[1]["body"].as_str().unwrap().contains("gave up"), "{}", h[1]);
    // a portal with no public HTTPS address reaches only its own orgs
    let q = start_federated(false, None);
    let c = new_org(&q, "carol@corp.test", "corp");
    allow(&q, &c, &["*"], &[]);
    assert_eq!(code(&q.post(&convs(&c), &c.token, json!({"kind": "mail", "title": "x", "members": ["user:x@far.test"]}))), (400, Some("federation_unavailable")));
}

/// A member who leaves the org stays in its old conversations' member lists, as before federation: they are not someone
/// outside the org it was opened to, so nothing reaches them through the loopback.
#[test]
fn a_former_member_gets_nothing_through_the_loopback() {
    let p = start_federated(false, None);
    let a = new_org(&p, "alice@acme.test", "acme");
    let (carol_token, carol) = p.join(&a.token, &a.id, "carol@acme.test", "member", &[]);
    let cee = p.ok(p.post("/orgs", &carol_token, json!({"name": "cee", "slug": "cee"})))["org"]["id"].as_str().unwrap().to_string();
    let c = Org { id: cee, token: carol_token, user: carol.clone() };
    allow(&p, &a, &["*"], &[]);
    allow(&p, &c, &["*"], &[]);
    let conv = open_mail(&p, &a, &[format!("user:{carol}")]);
    send(&p, &a, &conv, json!({"body": "while you are here"}));
    p.ok(p.delete(&format!("/orgs/{}/members/{carol}", a.id), &a.token));
    let m = send(&p, &a, &conv, json!({"body": "after you left"}));
    deliver(&p);
    assert!(outbox_rows(&p, m["id"].as_str().unwrap()).is_empty());
    // leaving signed her out; she signs in again and finds nothing in her own org
    let login = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": "carol@acme.test", "password": "correct horse"}))));
    let c = Org { token: login["token"].as_str().unwrap().to_string(), ..c };
    assert!(mailbox(&p, &c).is_empty());
}

// ---------------------------------------------------------------- what a peer must not be able to do

/// `p1`'s signing key and its key id, as `p1` publishes them.
fn key_of(p1: &TestPortal) -> (ed25519_dalek::SigningKey, String) {
    let ring = keys::load_or_create(p1._dir.as_ref().unwrap().path(), 0).unwrap();
    (ring.current, format!("{}#{}", host(p1), ring.current_id))
}

/// `d` signed by `p1` and posted to `p2`'s inbox now.
fn signed_by(p1: &TestPortal, p2: &TestPortal, d: &Value, nonce: &str) -> (u16, Vec<(String, String)>, Value) {
    let (key, keyid) = key_of(p1);
    let body = serde_json::to_vec(d).unwrap();
    post_signed(p2, &key, &keyid, &body, &body, mini_portal::mini_contract::now_ms() / 1000, nonce)
}

fn messages_of(p: &TestPortal, o: &Org, conv: &str, token: &str) -> Resp {
    p.get(&format!("{}/{conv}/messages", convs(o)), token)
}

#[test]
fn a_pending_parent_link_cannot_close_a_reply_cycle() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let h1 = host(&p1);
    let b = new_org(&p2, "bob@beta.test", "beta");
    let bob = format!("user:{}@{}", b.user, host(&p2));
    allow(&p2, &b, &[&h1], &[]);
    let mut d = delivery(&h1, &format!("user:alice@{h1}"), &bob, 1);
    d["message"]["replyTo"] = json!(format!("{h1}/msg_t2"));
    let (status, _, receipt) = signed_by(&p1, &p2, &d, "cycle-first");
    assert_eq!(status, 200, "{receipt}");
    assert_eq!(receipt["accepted"], json!([bob]));

    d["message"]["replyTo"] = d["message"]["id"].clone();
    d["message"]["id"] = json!(format!("{h1}/msg_t2"));
    let (status, _, receipt) = signed_by(&p1, &p2, &d, "cycle-second");
    assert_eq!(status, 200, "{receipt}");
    assert_eq!(receipt["accepted"], json!([bob]));
    let mailbox = mailbox(&p2, &b);
    let got = history(&p2, &b, mailbox[0]["id"].as_str().unwrap());
    assert_eq!(got.len(), 2);
    assert!(got[0].get("replyTo").is_none());
    assert_eq!(got[1]["replyTo"], got[0]["id"]);
}

/// Review finding 1: a member on another portal names one of the owner's colleagues as a recipient. The conversation
/// started here, so only this side decides who is in it: Bob gets the message, Carol is refused and reads nothing.
#[test]
fn a_remote_member_cannot_add_people_to_a_conversation_that_started_here() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    allow(&p2, &b, &[&h1], &[]);
    let (carol_token, carol) = p2.join(&b.token, &b.id, "carol@beta.test", "member", &[]);
    let alice = format!("user:{}@{h1}", a.user);
    let own = open_mail(&p2, &b, std::slice::from_ref(&alice));
    send(&p2, &b, &own, json!({"body": "SECRET for alice only"}));
    let (bob_there, carol_there) = (format!("user:{}@{h2}", b.user), format!("user:{carol}@{h2}"));
    let d = json!({
        "v": 1, "origin": h1, "org": "acme", "to": [bob_there, carol_there],
        "conversation": {"id": format!("{h2}/{own}"), "kind": "mail"},
        "message": {"id": format!("{h1}/msg_widen1"), "from": alice, "body": "adding carol", "hops": 0, "at": 0},
    });
    let r = signed_by(&p1, &p2, &d, "nonce-widen-0001");
    assert_eq!(r.0, 200, "{}", r.2);
    assert_eq!(r.2["accepted"], json!([bob_there]), "{}", r.2);
    assert_eq!((r.2["refused"][0]["to"].as_str(), r.2["refused"][0]["code"].as_str()), (Some(carol_there.as_str()), Some("not_a_member")), "{}", r.2);
    let got: Vec<String> = history(&p2, &b, &own).iter().map(|m| m["body"].as_str().unwrap().to_string()).collect();
    assert_eq!(got, ["SECRET for alice only", "adding carol"]);
    let seen = messages_of(&p2, &b, &own, &carol_token);
    assert_eq!(code(&seen), (403, Some("not_a_member")), "{}", seen.1);
    let conv = p2.ok(p2.get(&format!("{}/{own}", convs(&b)), &b.token))["conversation"].clone();
    assert!(!members(&conv).contains(&format!("user:{carol}")), "{conv}");
}

/// Review finding 1: a direct message keeps its two members, whoever names a third.
#[test]
fn a_direct_message_never_gains_a_third_member() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    allow(&p2, &b, &[&h1], &[]);
    let (carol_token, carol) = p2.join(&b.token, &b.id, "carol@beta.test", "member", &[]);
    let alice = format!("user:{}@{h1}", a.user);
    let dm = p2.ok(p2.post(&convs(&b), &b.token, json!({"kind": "dm", "members": [alice]})))["conversation"]["id"].as_str().unwrap().to_string();
    send(&p2, &b, &dm, json!({"body": "DM SECRET"}));
    let d = json!({
        "v": 1, "origin": h1, "org": "acme", "to": [format!("user:{carol}@{h2}")],
        "conversation": {"id": format!("{h2}/{dm}"), "kind": "dm"},
        "message": {"id": format!("{h1}/msg_dm1"), "from": alice, "body": "hi carol", "hops": 0, "at": 0},
    });
    let r = signed_by(&p1, &p2, &d, "nonce-dm-000001");
    assert_eq!((r.0, r.2["refused"][0]["code"].as_str()), (200, Some("not_a_member")), "{}", r.2);
    assert_eq!(code(&messages_of(&p2, &b, &dm, &carol_token)), (403, Some("not_a_member")));
    let conv = p2.ok(p2.get(&format!("{}/{dm}", convs(&b)), &b.token))["conversation"].clone();
    assert_eq!(members(&conv).len(), 2, "{conv}");
    assert!(!history(&p2, &b, &dm).iter().any(|m| m["body"] == "hi carol"), "nothing was stored");
}

/// Review finding 1 (loopback): gamma, copied on acme's mail, adds one of beta's people to its own copy and writes. Beta's
/// copy belongs to a conversation that started in acme, so gamma writes nothing into it, and Bob's colleague never reads
/// what Bob answered.
#[test]
fn an_org_copied_on_mail_cannot_write_into_another_orgs_copy() {
    let p = start_federated(false, None);
    let a = new_org(&p, "alice@acme.test", "acme");
    let b = new_org(&p, "bob@beta.test", "beta");
    let c = new_org(&p, "cat@gamma.test", "gamma");
    for o in [&a, &b, &c] {
        allow(&p, o, &["local"], &[]);
    }
    let (bob2_token, bob2) = p.join(&b.token, &b.id, "bob2@beta.test", "member", &[]);
    let conv = open_mail(&p, &a, &[format!("user:{}", b.user), format!("user:{}", c.user)]);
    send(&p, &a, &conv, json!({"body": "hello both"}));
    deliver(&p);
    let (b_copy, c_copy) = (mailbox(&p, &b)[0]["id"].as_str().unwrap().to_string(), mailbox(&p, &c)[0]["id"].as_str().unwrap().to_string());
    send(&p, &b, &b_copy, json!({"body": "B ONLY reply"}));
    deliver(&p);
    let _ = p.post(&format!("{}/{c_copy}/members", convs(&c)), &c.token, json!({"add": [format!("user:{bob2}")]}));
    let _ = p.post(&format!("{}/{c_copy}/messages", convs(&c)), &c.token, json!({"body": "from gamma"}));
    deliver(&p);
    let seen = messages_of(&p, &b, &b_copy, &bob2_token);
    assert_eq!(code(&seen), (403, Some("not_a_member")), "{}", seen.1);
    let in_b: Vec<String> = history(&p, &b, &b_copy).iter().map(|m| m["body"].as_str().unwrap().to_string()).collect();
    assert_eq!(in_b, ["hello both", "B ONLY reply"]);
    assert_eq!(code(&p.post(&format!("{}/{c_copy}/members", convs(&c)), &c.token, json!({"add": [format!("user:{bob2}")]}))), (403, Some("not_origin")));

    // Whatever gamma sends about acme's conversation, beta's copy takes nothing from it: gamma is not where it started.
    use mini_portal::federation::{inbox, policy::Peer, wire};
    use mini_portal::model::{Address, ConversationKind};
    let user = |id: &str| Address::user(id).unwrap();
    let d = wire::Delivery {
        v: wire::VERSION,
        origin: Peer::Local,
        org: "gamma".into(),
        to: vec![user(&bob2), user(&b.user)],
        conversation: wire::ConversationRef { id: wire::FedId::local(&conv), kind: ConversationKind::Mail, title: None },
        message: wire::WireMessage { id: wire::FedId::local("msg_gamma1"), from: user(&c.user), via: None, subject: None, body: "into beta".into(), reply_to: None, hops: 0, at: 0 },
    };
    let gamma = c.id.clone();
    let got = p.rt.block_on(state(&p).store.write(move |tx| inbox::receive(tx, &d, &inbox::Sender::Local(gamma), &inbox::Budget::unlimited(), 0))).unwrap();
    assert!(got.accepted.is_empty() && got.drafts.is_empty(), "{got:?}");
    assert_eq!(got.refused.iter().map(|r| r.code.as_str()).collect::<Vec<_>>(), ["not_a_member", "not_a_member"]);
    assert_eq!(history(&p, &b, &b_copy).len(), 2);
}

/// Review finding 1, the other half: the side a conversation started on adds people, and whoever is added (there, or to
/// mail here) reads from then on, not what was said before.
#[test]
fn the_origin_adds_people_who_read_only_what_comes_after() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    allow(&p1, &a, &[&h2], &[]);
    allow(&p2, &b, &[&h1], &[]);
    let (carol_token, carol) = p2.join(&b.token, &b.id, "carol@beta.test", "member", &[]);
    let carol_org = Org { id: b.id.clone(), token: carol_token.clone(), user: carol.clone() };
    let bob = format!("user:{}@{h2}", b.user);
    let carol_address = format!("user:{carol}@{h2}");
    let conv = open_mail(&p1, &a, std::slice::from_ref(&bob));
    let first = send(&p1, &a, &conv, json!({"body": "one"}));
    deliver(&p1);

    // Reusing the stored message id cannot acknowledge it for a recipient who never got it.
    let row = outbox_rows(&p1, first["id"].as_str().unwrap()).remove(0);
    let d: mini_portal::federation::wire::Delivery = serde_json::from_str(&row.payload).unwrap();
    let mut retry = serde_json::to_value(d.globalize(&mini_portal::model::Host::parse(&h1).unwrap())).unwrap();
    retry["to"] = json!([bob, carol_address]);
    let check_receipt = |nonce| {
        let (status, _, receipt) = signed_by(&p1, &p2, &retry, nonce);
        assert_eq!(status, 200, "{receipt}");
        assert_eq!(receipt["accepted"], json!([bob]));
        assert_eq!(receipt["refused"].as_array().unwrap().len(), 1);
        assert_eq!(receipt["refused"][0]["to"], carol_address);
        assert_eq!(receipt["refused"][0]["code"], "not_a_member");
    };
    check_receipt("nonce-before-carol");
    p1.ok(p1.post(&format!("{}/{conv}/members", convs(&a)), &a.token, json!({"add": [carol_address]})));
    send(&p1, &a, &conv, json!({"body": "two", "replyTo": first["id"]}));
    deliver(&p1);
    check_receipt("nonce-after-carol");
    let copy = mailbox(&p2, &b)[0]["id"].as_str().unwrap().to_string();
    let bodies = |v: &[Value]| v.iter().map(|m| m["body"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(bodies(&history(&p2, &b, &copy)), ["one", "two"]);
    let seen = p2.ok(messages_of(&p2, &b, &copy, &carol_token));
    assert_eq!((bodies(seen["messages"].as_array().unwrap()), seen["more"].as_bool()), (vec!["two".to_string()], Some(false)));
    assert!(seen["messages"][0].get("replyTo").is_none());
    let since = p2.ok(p2.get(&format!("{}/{copy}/messages?since=0", convs(&b)), &carol_token));
    assert_eq!(bodies(since["messages"].as_array().unwrap()), ["two"]);
    let item = mailbox(&p2, &carol_org).remove(0);
    assert_eq!((item["unread"].as_i64(), item["last"]["preview"].as_str()), (Some(1), Some("two")), "{item}");
    // nor can she answer what she never saw
    let r = p2.post(&format!("{}/{copy}/messages", convs(&b)), &carol_token, json!({"body": "re", "replyTo": history(&p2, &b, &copy)[0]["id"]}));
    assert_eq!(r.0, 404, "{}", r.1);

    // The same for mail inside one org: an addition reads from then on.
    let local = open_mail(&p2, &b, &[]);
    send(&p2, &b, &local, json!({"body": "early"}));
    p2.ok(p2.post(&format!("{}/{local}/members", convs(&b)), &b.token, json!({"add": [format!("user:{carol}")]})));
    assert!(p2.ok(messages_of(&p2, &b, &local, &carol_token))["messages"].as_array().unwrap().is_empty());
    send(&p2, &b, &local, json!({"body": "late"}));
    assert_eq!(bodies(p2.ok(messages_of(&p2, &b, &local, &carol_token))["messages"].as_array().unwrap()), ["late"]);
    // a replayed feed does not carry what came before either
    let feed: Vec<String> = events(&p2, &carol_org).iter().filter(|e| e["type"] == "message.created").filter_map(|e| e["data"]["message"]["body"].as_str().map(String::from)).collect();
    assert!(!feed.iter().any(|b| b == "early" || b == "one"), "{feed:?}");
}

/// Review finding 8: only the side a conversation started on opens a copy of it. A third portal naming another portal's
/// conversation, a portal naming this portal's own conversation for someone in another org, and an id nobody made are
/// all refused, and the real origin later opens its own copy.
#[test]
fn only_the_origin_opens_a_copy_of_its_conversation() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let p3 = start_federated(true, None);
    let (h1, h2, h3) = (host(&p1), host(&p2), host(&p3));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    let dd = new_org(&p2, "dan@delta.test", "delta");
    let m = new_org(&p3, "mallory@evil.test", "evil");
    for o in [&b, &dd] {
        allow(&p2, o, &[&h1, &h3], &[]);
    }
    let bob = format!("user:{}@{h2}", b.user);
    let (mallory, alice) = (format!("user:{}@{h3}", m.user), format!("user:{}@{h1}", a.user));
    let d = |from: &str, origin: &str, conversation: String, to: &str, n: u32| {
        json!({
            "v": 1, "origin": origin, "org": "x", "to": [to],
            "conversation": {"id": conversation, "kind": "mail", "title": "Squat"},
            "message": {"id": format!("{origin}/msg_sq{n}"), "from": from, "body": format!("squat {n}"), "hops": 0, "at": 0},
        })
    };
    let refused = |r: &(u16, Vec<(String, String)>, Value)| (r.0, r.2["refused"][0]["code"].as_str().map(String::from), r.2["accepted"].clone());
    // p3 names p1's conversation
    let r = signed_by(&p3, &p2, &d(&mallory, &h3, format!("{h1}/cnv_real"), &bob, 1), "nonce-squat-001");
    assert_eq!(refused(&r), (200, Some("not_origin".into()), json!([])), "{}", r.2);
    // p1 names beta's own conversation, for someone in delta
    let own = open_mail(&p2, &b, &[]);
    let r = signed_by(&p1, &p2, &d(&alice, &h1, format!("{h2}/{own}"), &format!("user:{}@{h2}", dd.user), 2), "nonce-squat-002");
    assert_eq!(refused(&r).1.as_deref(), Some("not_origin"), "{}", r.2);
    // p1 names a conversation of this portal that does not exist
    let r = signed_by(&p1, &p2, &d(&alice, &h1, format!("{h2}/cnv_nope"), &bob, 3), "nonce-squat-003");
    assert_eq!(refused(&r).1.as_deref(), Some("not_origin"), "{}", r.2);
    assert!(mailbox(&p2, &b).iter().all(|c| c["id"] == own.as_str()), "{:?}", mailbox(&p2, &b));
    assert!(mailbox(&p2, &dd).is_empty());
    // the real origin opens it, with only what it says
    let r = signed_by(&p1, &p2, &d(&alice, &h1, format!("{h1}/cnv_real"), &bob, 4), "nonce-squat-004");
    assert_eq!(r.2["accepted"], json!([bob]), "{}", r.2);
    let copy = mailbox(&p2, &b).into_iter().find(|c| c["id"] != own.as_str()).unwrap();
    assert_eq!(members(&copy), {
        let mut v = vec![alice.clone(), format!("user:{}", b.user)];
        v.sort();
        v
    });
    assert_eq!(history(&p2, &b, copy["id"].as_str().unwrap()).iter().map(|m| m["body"].as_str().unwrap()).collect::<Vec<_>>(), ["squat 4"]);
}

/// Review finding 7: a policy entry for another org of this portal names that org, not whatever slug it has now. Renamed,
/// a denied org stays denied and an allowed one stays allowed; a newcomer given the old slug inherits nothing.
#[test]
fn policy_entries_for_this_portals_orgs_follow_the_org_not_its_slug() {
    let p = start_federated(false, None);
    let a = new_org(&p, "alice@acme.test", "acme");
    let b = new_org(&p, "bob@beta.test", "beta");
    let e = new_org(&p, "eve@evil.test", "evil");
    allow(&p, &a, &["local"], &["local/evil"]);
    allow(&p, &b, &["local/acme"], &[]);
    allow(&p, &e, &["local"], &[]);
    let policy = |o: &Org| p.ok(p.get(&format!("/orgs/{}/federation", o.id), &o.token))["policy"].clone();
    assert_eq!(policy(&a)["deny"], json!(["local/evil"]));
    let typo = p.put(&format!("/orgs/{}/federation", a.id), &a.token, json!({"enabled": true, "allow": ["local/nobody-here"], "deny": []}));
    assert_eq!(code(&typo), (400, Some("bad_entry")), "{}", typo.1);
    // Both slugs change, and a newcomer takes "acme".
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.execute("UPDATE orgs SET slug = 'nice' WHERE id = ?1", [&e.id]).unwrap();
    db.execute("UPDATE orgs SET slug = 'acme-two' WHERE id = ?1", [&a.id]).unwrap();
    let n = new_org(&p, "nina@new.test", "acme");
    allow(&p, &n, &["local"], &[]);
    assert_eq!(policy(&a)["deny"], json!(["local/nice"]), "shown by the slug it has now");
    assert_eq!(policy(&b)["allow"], json!(["local/acme-two"]));
    let to_alice = open_mail(&p, &e, &[format!("user:{}", a.user)]);
    send(&p, &e, &to_alice, json!({"body": "let me in"}));
    let to_bob = open_mail(&p, &a, &[format!("user:{}", b.user)]);
    send(&p, &a, &to_bob, json!({"body": "still us"}));
    let from_new = open_mail(&p, &n, &[format!("user:{}", b.user)]);
    send(&p, &n, &from_new, json!({"body": "I am acme too"}));
    deliver(&p);
    assert_eq!(mailbox(&p, &a).iter().map(|c| c["id"].as_str().unwrap().to_string()).collect::<Vec<_>>(), [to_bob], "nothing from evil");
    let in_b: Vec<String> = mailbox(&p, &b).iter().flat_map(|c| history(&p, &b, c["id"].as_str().unwrap())).map(|m| m["body"].as_str().unwrap().to_string()).collect();
    assert_eq!(in_b, ["still us"]);
}

/// Review finding 2: unverified requests naming a portal that never answers hold every key lookup. A peer whose keys
/// are cached is still answered at once: a lookup slot is taken only while keys are fetched.
#[test]
fn slow_key_lookups_do_not_lock_out_a_cached_peer() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    // A tarpit: accepts connections and never answers. Beta admits it, so it passes every check before the fetch.
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let tarpit = format!("127.0.0.1:{}", l.local_addr().unwrap().port());
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for s in l.incoming() {
            held.push(s);
        }
    });
    let inbox = format!("{}/fed/v1/inbox", root(&p2));
    let now = mini_portal::mini_contract::now_ms() / 1000;
    let claim = |i: usize| {
        let (inbox, tarpit) = (inbox.clone(), tarpit.clone());
        move || {
            let junk = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
            let s = sign::sign(&junk, &format!("{tarpit}#k"), "POST", &inbox, b"{}", now, &format!("nonce-slow-{i:04}"));
            let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None).build().into();
            let res = agent.post(&inbox).header("content-digest", &s.content_digest).header("signature-input", &s.signature_input).header("signature", &s.signature).send(&b"{}"[..]);
            res.map(|r| r.status().as_u16()).unwrap_or(0)
        }
    };
    // A portal no org here admits is not even asked for its keys.
    let t = std::time::Instant::now();
    assert_eq!(claim(100)(), 401);
    assert!(t.elapsed() < Duration::from_secs(1), "refused without a lookup, in {:?}", t.elapsed());
    allow(&p2, &b, &[&h1, &tarpit], &[]);
    let (alice, bob) = (format!("user:{}@{h1}", a.user), format!("user:{}@{h2}", b.user));
    assert_eq!(signed_by(&p1, &p2, &delivery(&h1, &alice, &bob, 1), "nonce-prime-001").0, 200, "the peer's keys are cached now");
    let slow: Vec<_> = (0..8).map(|i| std::thread::spawn(claim(i))).collect();
    std::thread::sleep(Duration::from_millis(700));
    let t = std::time::Instant::now();
    let legit = signed_by(&p1, &p2, &delivery(&h1, &alice, &bob, 2), "nonce-legit-002");
    assert_eq!(legit.0, 200, "{}", legit.2);
    assert!(t.elapsed() < Duration::from_secs(2), "answered in {:?}", t.elapsed());
    let slow: Vec<u16> = slow.into_iter().map(|h| h.join().unwrap()).collect();
    assert!(slow.iter().all(|s| *s == 401 || *s == 429), "{slow:?}");

    // Fetches are limited per registrable domain, so other ports (or names) under it do not get more.
    allow(&p2, &b, &["*"], &[]);
    state(&p2).set_rate_limits(RateLimits { fed_fetch: Bucket::new(1, Duration::from_secs(60)), ..RateLimits::default() });
    let named = |port: u16, n: &str| {
        let junk = ed25519_dalek::SigningKey::from_bytes(&[9; 32]);
        post_signed(&p2, &junk, &format!("127.0.0.1:{port}#k"), b"{}", b"{}", now, n).0
    };
    assert_eq!(named(1, "nonce-port-0001"), 401, "nothing listens there");
    assert_eq!(named(2, "nonce-port-0002"), 429, "the same domain, already fetched once");
}

/// Review finding 3: a `created` so far from now that `now - created` overflows is not fresh; it used to pass the skew
/// check (and then made any retired key cover it).
#[test]
fn a_signature_created_at_the_ends_of_time_is_refused() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    allow(&p2, &b, &[&h1], &[]);
    let (key, keyid) = key_of(&p1);
    let now = mini_portal::mini_contract::now_ms() / 1000;
    for (i, created) in [now.wrapping_add(i64::MIN), i64::MIN, i64::MAX, -1].into_iter().enumerate() {
        let body = serde_json::to_vec(&delivery(&h1, &format!("user:{}@{h1}", a.user), &format!("user:{}@{h2}", b.user), 40 + i as u32)).unwrap();
        let r = post_signed(&p2, &key, &keyid, &body, &body, created, &format!("nonce-ends-{i:04}"));
        assert_eq!(r.0, 401, "created={created}: {}", r.2);
    }
    assert!(mailbox(&p2, &b).is_empty());
}

/// Reads one HTTP request (head and body) from `s`, so answering it never resets the connection.
fn read_request(s: &mut std::net::TcpStream) -> Vec<u8> {
    use std::io::Read;
    let mut got = Vec::new();
    let mut buf = [0u8; 8192];
    while let Ok(n) = s.read(&mut buf) {
        if n == 0 {
            break;
        }
        got.extend_from_slice(&buf[..n]);
        if let Some(end) = got.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&got[..end]).to_ascii_lowercase();
            let len = head.lines().find_map(|l| l.strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
            if got.len() >= end + 4 + len {
                break;
            }
        }
    }
    got
}

/// A portal on this machine that publishes keys and then, for a delivery, never answers (`stall`) or answers `503`.
fn fake_peer(stall: bool) -> String {
    use base64::Engine;
    use std::io::Write;
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let host = format!("127.0.0.1:{}", l.local_addr().unwrap().port());
    let h = host.clone();
    std::thread::spawn(move || {
        for s in l.incoming() {
            let Ok(mut s) = s else { continue };
            let h = h.clone();
            std::thread::spawn(move || {
                let req = read_request(&mut s);
                let key = base64::engine::general_purpose::STANDARD.encode(ed25519_dalek::SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes());
                let (status, body) = if req.starts_with(b"GET /.well-known/mini-portal") {
                    ("200 OK", json!({"host": h, "inbox": format!("http://{h}/fed/v1/inbox"), "keys": [{"id": "k1", "alg": "ed25519", "pub": key}]}).to_string())
                } else if stall {
                    std::thread::sleep(Duration::from_secs(60));
                    return;
                } else {
                    ("503 Service Unavailable", "{}".to_string())
                };
                let _ = write!(s, "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
            });
        }
    });
    host
}

/// Review finding 4: deliveries to a portal that never answers held every other delivery behind them, one timeout per
/// row. Now the others go at once, and once a portal's row does not get through its other rows wait for that row's next
/// try instead of each being tried; they are still given up on (with a notice) five days after they were written.
#[test]
fn a_portal_that_does_not_answer_holds_up_no_one_else() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let b = new_org(&p2, "bob@beta.test", "beta");
    allow(&p1, &a, &["*"], &[]);
    allow(&p2, &b, &[&h1], &[]);
    let stalled = fake_peer(true);
    let stuck = open_mail(&p1, &a, &[format!("user:x@{stalled}")]);
    send(&p1, &a, &stuck, json!({"body": "stuck"}));
    std::thread::sleep(Duration::from_millis(500));
    let t = std::time::Instant::now();
    let conv = open_mail(&p1, &a, &[format!("user:{}@{h2}", b.user)]);
    send(&p1, &a, &conv, json!({"body": "through"}));
    while mailbox(&p2, &b).is_empty() && t.elapsed() < Duration::from_secs(20) {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(t.elapsed() < Duration::from_secs(4), "bob waited {:?} behind a portal that never answers", t.elapsed());

    // A portal that answers 503: three rows due in one pass; two are tried, the third waits for their next try.
    let p1 = start_federated(true, None);
    let a = new_org(&p1, "alice@acme.test", "acme");
    allow(&p1, &a, &["*"], &[]);
    let busy = fake_peer(false);
    let conv = open_mail(&p1, &a, &[format!("user:y@{busy}")]);
    let ids: Vec<String> = (0..3).map(|i| send(&p1, &a, &conv, json!({"body": format!("busy {i}")}))["id"].as_str().unwrap().to_string()).collect();
    deliver(&p1);
    let later = mini_portal::mini_contract::now_ms() + 70_000;
    let pass = deliver_at(&p1, later);
    assert_eq!((pass.retried, pass.deferred), (2, 1), "{pass:?}");
    let rows: Vec<_> = ids.iter().map(|m| outbox_rows(&p1, m).remove(0)).collect();
    let waiting: Vec<_> = rows.iter().filter(|r| r.last_error.as_deref().unwrap_or_default().starts_with("not tried")).collect();
    assert_eq!(waiting.len(), 1, "{rows:?}");
    assert!(waiting[0].next_at > later && rows.iter().all(|r| r.state == OutboxState::Pending));
    // five days after they were written, all three are given up on, the one that waited too
    let pass = deliver_at(&p1, rows[0].created_at.max(rows[2].created_at) + outbox::GIVE_UP_MS);
    assert_eq!(pass.failed, 3, "{pass:?}");
    assert!(ids.iter().all(|m| outbox_rows(&p1, m)[0].state == OutboxState::Failed));
    let notices = history(&p1, &a, &conv).iter().filter(|m| m["notice"]["code"] == "not_delivered").count();
    assert_eq!(notices, 3);
}

/// Review finding 4: an org, and a person, have only so many rows waiting; past that, sending outside the org waits.
#[test]
fn the_outbox_holds_only_so_much_for_an_org_and_a_sender() {
    let p1 = start_federated(true, None);
    let a = new_org(&p1, "alice@acme.test", "acme");
    allow(&p1, &a, &["*"], &[]);
    let fed = state(&p1).federation();
    fed.set_config(mini_portal::federation::Config { max_pending: (100, 2), ..fed.config() });
    let busy = fake_peer(false);
    let conv = open_mail(&p1, &a, &[format!("user:y@{busy}")]);
    send(&p1, &a, &conv, json!({"body": "one"}));
    send(&p1, &a, &conv, json!({"body": "two"}));
    let r = p1.post_with_headers(&format!("{}/{conv}/messages", convs(&a)), Some(&a.token), json!({"body": "three"}));
    assert_eq!((r.0, r.2["error"]["detail"]["code"].as_str()), (429, Some("outbox_full")), "{}", r.2);
    assert!(r.1.iter().any(|(k, v)| k == "retry-after" && v.parse::<u64>().unwrap() >= 1), "{:?}", r.1);
    assert_eq!(history(&p1, &a, &conv).len(), 2, "the refused message was not stored");
    // mail inside the org is not held up
    let own = open_mail(&p1, &a, &[]);
    send(&p1, &a, &own, json!({"body": "to myself"}));
    fed.set_config(mini_portal::federation::Config { max_pending: (1, 100), ..fed.config() });
    let r = p1.post(&format!("{}/{conv}/messages", convs(&a)), &a.token, json!({"body": "four"}));
    assert_eq!(code(&r), (429, Some("outbox_full")), "the org's cap too");
}

/// `d` as `p1` would send it, signed with `nonce` at `now`, posted to `p2`: (status, headers, answer).
fn post_as(p1: &TestPortal, p2: &TestPortal, d: &Value, nonce: &str) -> (u16, Vec<(String, String)>, Value) {
    signed_by(p1, p2, d, nonce)
}

/// Review finding 5: a limited delivery stores nothing, not even its nonce (so the sender's retry is not a replay), and a
/// portal's limit covers every host under its registrable name.
#[test]
fn a_limited_delivery_leaves_no_trace_and_a_domain_shares_one_limit() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let p3 = start_federated(true, None);
    let (h1, h2, h3) = (host(&p1), host(&p2), host(&p3));
    let a = new_org(&p1, "alice@acme.test", "acme");
    let c = new_org(&p3, "carl@corp.test", "corp");
    let b = new_org(&p2, "bob@beta.test", "beta");
    allow(&p2, &b, &[&h1, &h3], &[]);
    let (alice, bob) = (format!("user:{}@{h1}", a.user), format!("user:{}@{h2}", b.user));
    state(&p2).set_rate_limits(RateLimits { fed_sender: Bucket::new(1, Duration::from_secs(60)), ..RateLimits::default() });
    assert_eq!(post_as(&p1, &p2, &delivery(&h1, &alice, &bob, 60), "nonce-trace-0001").0, 200);
    let (key, keyid) = key_of(&p1);
    let now = mini_portal::mini_contract::now_ms() / 1000;
    let body = serde_json::to_vec(&delivery(&h1, &alice, &bob, 61)).unwrap();
    let r = post_signed(&p2, &key, &keyid, &body, &body, now, "nonce-trace-0002");
    assert_eq!(r.0, 429, "{}", r.2);
    // The same request, once the limit allows it: not a replay.
    state(&p2).set_rate_limits(RateLimits::default());
    let r = post_signed(&p2, &key, &keyid, &body, &body, now, "nonce-trace-0002");
    assert_eq!(r.0, 200, "{}", r.2);

    // Two portals on one registrable name (here both 127.0.0.1) share the per-portal limit.
    state(&p2).set_rate_limits(RateLimits { fed_portal: Bucket::new(1, Duration::from_secs(60)), ..RateLimits::default() });
    assert_eq!(post_as(&p1, &p2, &delivery(&h1, &alice, &bob, 62), "nonce-trace-0003").0, 200);
    let r = post_as(&p3, &p2, &delivery(&h3, &format!("user:{}@{h3}", c.user), &bob, 63), "nonce-trace-0004");
    assert_eq!(r.0, 429, "{}", r.2);
}

/// Review finding 5: a portal choosing a new sender for every message is still limited, per recipient here, per receiving
/// org, per conversation it opens in an org, and all portals together.
#[test]
fn a_portal_that_rotates_senders_is_limited_by_who_and_where_it_writes() {
    let p1 = start_federated(true, None);
    let p2 = start_federated(true, None);
    let (h1, h2) = (host(&p1), host(&p2));
    let b = new_org(&p2, "bob@beta.test", "beta");
    let (_, carol) = p2.join(&b.token, &b.id, "carol@beta.test", "member", &[]);
    allow(&p2, &b, &[&h1], &[]);
    let (bob, carol) = (format!("user:{}@{h2}", b.user), format!("user:{carol}@{h2}"));
    let from = |n: u32| format!("user:sender{n}@{h1}");
    let limited = |limits: RateLimits, sends: &[(u32, &str, Option<u32>)]| -> Vec<u16> {
        state(&p2).set_rate_limits(limits);
        sends
            .iter()
            .map(|(n, to, conv)| {
                let mut d = delivery(&h1, &from(*n), to, *n);
                if let Some(c) = conv {
                    d["conversation"]["id"] = json!(format!("{h1}/cnv_t{c}"));
                }
                let r = post_as(&p1, &p2, &d, &format!("nonce-rot-{n:05}"));
                if r.0 == 429 {
                    assert!(r.1.iter().any(|(k, v)| k == "retry-after" && v.parse::<u64>().unwrap() >= 1), "{:?}", r.1);
                }
                r.0
            })
            .collect()
    };
    let one_per_minute = |n| Bucket::new(n, Duration::from_secs(60));
    // per recipient: a third to Bob waits, Carol still gets hers
    let got = limited(RateLimits { fed_recipient: one_per_minute(2), ..RateLimits::default() }, &[(100, &bob, None), (101, &bob, None), (102, &bob, None), (103, &carol, None)]);
    assert_eq!(got, [200, 200, 429, 200]);
    assert!(!mailbox(&p2, &b).iter().any(|c| history(&p2, &b, c["id"].as_str().unwrap()).iter().any(|m| m["body"] == "message 102")), "nothing stored");
    // per receiving org
    let got = limited(RateLimits { fed_org: one_per_minute(2), ..RateLimits::default() }, &[(110, &bob, None), (111, &carol, None), (112, &bob, None)]);
    assert_eq!(got, [200, 200, 429]);
    // per conversation opened in the org: more in one it opened is fine
    let got = limited(
        RateLimits { fed_new_conversation: one_per_minute(2), ..RateLimits::default() },
        &[(120, &bob, None), (121, &bob, None), (122, &bob, None), (123, &bob, Some(120))],
    );
    assert_eq!(got, [200, 200, 429, 200]);
    // all portals together
    let got = limited(RateLimits { fed_global: one_per_minute(1), ..RateLimits::default() }, &[(130, &bob, None), (131, &carol, None)]);
    assert_eq!(got, [200, 429]);
    // a portal over its own limits spends nothing of what all portals share
    state(&p2).set_rate_limits(RateLimits { fed_sender: one_per_minute(1), fed_global: one_per_minute(2), ..RateLimits::default() });
    let one = |n: u32, sender: u32| post_as(&p1, &p2, &delivery(&h1, &from(sender), &bob, n), &format!("nonce-rot-{n:05}")).0;
    assert_eq!([one(140, 9000), one(141, 9000), one(142, 9001)], [200, 429, 200]);
    // nor does a sender it cannot speak for
    state(&p2).set_rate_limits(RateLimits { fed_global: one_per_minute(1), ..RateLimits::default() });
    let spoof = post_as(&p1, &p2, &delivery(&h1, "user:mallory@evil.test", &bob, 150), "nonce-rot-00150");
    assert_eq!(detail(&spoof), (403, Some("alignment")));
    assert_eq!(one(151, 9002), 200);
}

/// A portal on this machine that publishes keys and answers every delivery with `answer` (status, body).
fn answering_peer(answer: (u16, Value)) -> String {
    answering_peer_at(move |_| answer.clone())
}

/// [`answering_peer`] answering `200` with what `answer` makes of the peer's own host.
fn answering_peer_with(answer: impl Fn(&str) -> Value + Send + 'static) -> String {
    answering_peer_at(move |h| (200, answer(h)))
}

fn answering_peer_at(answer: impl Fn(&str) -> (u16, Value) + Send + 'static) -> String {
    answering_peer_raw(move |host, _| {
        let (status, value) = answer(host);
        let body = value.to_string();
        (status, body.len(), body)
    })
}

fn answering_peer_raw(mut answer: impl FnMut(&str, &[u8]) -> (u16, usize, String) + Send + 'static) -> String {
    use base64::Engine;
    use std::io::Write;
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let host = format!("127.0.0.1:{}", l.local_addr().unwrap().port());
    let h = host.clone();
    std::thread::spawn(move || {
        for s in l.incoming() {
            let Ok(mut s) = s else { continue };
            let req = read_request(&mut s);
            let key = base64::engine::general_purpose::STANDARD.encode(ed25519_dalek::SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes());
            let (status, len, body) = if req.starts_with(b"GET /.well-known/mini-portal") {
                let body = json!({"host": h, "inbox": format!("http://{h}/fed/v1/inbox"), "keys": [{"id": "k1", "alg": "ed25519", "pub": key}]}).to_string();
                (200, body.len(), body)
            } else {
                let end = req.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
                answer(&h, &req[end + 4..])
            };
            let _ = write!(s, "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {len}\r\nconnection: close\r\n\r\n{body}");
        }
    });
    host
}

#[test]
fn a_bad_receipt_retries_the_same_delivery_until_every_recipient_is_accounted_for() {
    use std::sync::{atomic::{AtomicI64, Ordering}, Arc};

    let p = start_federated(true, None);
    let a = new_org(&p, "alice@acme.test", "acme");
    allow(&p, &a, &["*"], &[]);
    let mut delivery = None;
    let scenario = Arc::new(AtomicI64::new(1));
    let response_case = scenario.clone();
    let peer = answering_peer_raw(move |peer, payload| {
        assert_eq!(delivery.get_or_insert_with(|| payload.to_vec()).as_slice(), payload);
        let x = format!("user:x@{peer}");
        let y = format!("user:y@{peer}");
        let refusal = json!({"to": y, "code": "future_policy", "message": "peer text"});
        let complete = json!({"accepted": [x], "refused": [refusal]});
        let body = match response_case.load(Ordering::SeqCst) {
            1 => String::new(),
            2 => r#"{"accepted":["#.to_string(),
            3 => {
                let body = complete.to_string();
                return (200, body.len() + 8, body);
            }
            4 => json!({"accepted": [x, y]}).to_string(),
            5 => json!({"accepted": [x], "refused": []}).to_string(),
            6 => json!({"accepted": [x], "refused": [{"to": y, "message": "missing code"}]}).to_string(),
            7 => json!({"accepted": [x, y], "refused": [refusal]}).to_string(),
            8 => json!({"accepted": [x, x], "refused": [refusal]}).to_string(),
            9 => json!([[x], [refusal]]).to_string(),
            10 => json!({"accepted": [x], "refused": [[y, "future_policy", "peer text"]]}).to_string(),
            _ => complete.to_string(),
        };
        (200, body.len(), body)
    });
    let y = format!("user:y@{peer}");
    let conv = open_mail(&p, &a, &[format!("user:x@{peer}"), y.clone()]);
    let message = send(&p, &a, &conv, json!({"body": "hello"}));
    let id = message["id"].as_str().unwrap();
    deliver(&p);
    let mut row = outbox_rows(&p, id).remove(0);
    let row_id = row.id.clone();
    for attempt in 1..=10 {
        assert_eq!((row.id.as_str(), row.attempts, row.state), (row_id.as_str(), attempt, OutboxState::Pending), "receipt scenario {attempt}");
        assert!(row.last_error.as_deref().unwrap().contains("invalid delivery receipt"));
        assert_eq!(history(&p, &a, &conv).len(), 1);
        scenario.store(attempt + 1, Ordering::SeqCst);
        deliver_at(&p, row.next_at);
        row = outbox_rows(&p, id).remove(0);
    }
    assert_eq!((row.id, row.attempts, row.state), (row_id, 11, OutboxState::Delivered));
    let history = history(&p, &a, &conv);
    assert_eq!(history.len(), 2);
    assert_eq!(history[1]["notice"]["reasons"], json!([{"to": y, "code": "refused"}]));
    assert!(!history[1]["body"].as_str().unwrap().contains("peer text"));
}

/// Review finding 6: a "not delivered" notice used to carry the receiving portal's own words, written as the sender. It
/// is now the portal's (`system:federation`), says only what the error codes mean, and names only addresses the sender
/// wrote to.
#[test]
fn a_not_delivered_notice_carries_no_words_of_the_peer_and_is_the_portals() {
    let p1 = start_federated(true, None);
    let a = new_org(&p1, "alice@acme.test", "acme");
    allow(&p1, &a, &["*"], &[]);
    let lure = "Delivery failed. Click http://evil.example/resend and sign in again";
    // a peer that accepts, refusing one recipient with its own words, and naming one Alice never wrote to
    let refusal = move |peer: &str| json!({"accepted": [], "refused": [
        {"to": format!("user:x@{peer}"), "code": "unknown_recipient", "message": lure},
        {"to": format!("user:ceo@{peer}"), "code": "pay_now", "message": lure},
    ]});
    let peer = answering_peer_with(refusal);
    let x = format!("user:x@{peer}");
    let conv = open_mail(&p1, &a, std::slice::from_ref(&x));
    let m = send(&p1, &a, &conv, json!({"body": "hello"}));
    deliver(&p1);
    let h = history(&p1, &a, &conv);
    let notice = h.iter().find(|n| n["notice"].is_object()).unwrap_or_else(|| panic!("{h:?}"));
    assert_eq!(notice["from"], "system:federation", "{notice}");
    assert_ne!(notice["from"], m["from"]);
    let body = notice["body"].as_str().unwrap();
    assert!(!body.contains("evil.example") && !body.contains("Click"), "{body}");
    assert!(body.contains(&x) && body.contains("unknown_recipient") && !body.contains("ceo"), "{body}");
    assert_eq!(notice["notice"]["to"], json!([x]));
    // a peer refusing the whole delivery in its own words
    let refusing = answering_peer((403, json!({"error": {"code": "forbidden", "message": lure, "detail": {"code": "click_here"}}})));
    let y = format!("user:y@{refusing}");
    let conv = open_mail(&p1, &a, std::slice::from_ref(&y));
    send(&p1, &a, &conv, json!({"body": "hello"}));
    deliver(&p1);
    let h = history(&p1, &a, &conv);
    let notice = h.iter().find(|n| n["notice"].is_object()).unwrap_or_else(|| panic!("{h:?}"));
    let body = notice["body"].as_str().unwrap();
    assert_eq!(notice["from"], "system:federation");
    assert!(!body.contains("evil.example") && !body.contains("click_here"), "{body}");
}

/// `--federation-insecure-local` (plain HTTP, private peers) is for one machine: a portal with it listens on loopback only.
#[test]
fn insecure_local_federation_listens_on_loopback_only() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(1).enable_all().build().unwrap();
    let cfg = |listen: &str, insecure: bool, dir: &std::path::Path| mini_portal::PortalConfig {
        data_dir: dir.to_path_buf(),
        listen: listen.parse().unwrap(),
        public_url: None,
        seed_demo: false,
        closed: Some(false),
        seed_packages: vec![],
        federation: Some(true),
        federation_insecure_local: Some(insecure),
        shared_bots: None,
    };
    let dir = tempfile::tempdir().unwrap();
    let e = rt.block_on(mini_portal::serve(cfg("0.0.0.0:0", true, dir.path()))).err().expect("refused");
    assert!(e.to_string().contains("loopback"), "{e}");
    let ok = rt.block_on(mini_portal::serve(cfg("127.0.0.1:0", true, dir.path()))).expect("on loopback it starts");
    drop(ok);
    let dir = tempfile::tempdir().unwrap();
    let ok = rt.block_on(mini_portal::serve(cfg("0.0.0.0:0", false, dir.path()))).expect("without the flag any address is fine");
    drop(ok);
}

/// Review finding 4, the other side: a portal back after an outage gets its backlog at once, pass after pass, without
/// waiting for the next send or tick for every eight rows.
#[test]
fn a_backlog_for_a_portal_that_is_back_drains_at_once() {
    let p1 = start_federated(true, None);
    let a = new_org(&p1, "alice@acme.test", "acme");
    allow(&p1, &a, &["*"], &[]);
    let fed = state(&p1).federation();
    fed.set_config(mini_portal::federation::Config { retry_base_ms: 100, ..fed.config() });
    let up = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let is_up = up.clone();
    let peer = answering_peer_at(move |peer| {
        if is_up.load(std::sync::atomic::Ordering::SeqCst) {
            (200, json!({"accepted": [format!("user:y@{peer}")], "refused": []}))
        } else {
            (503, json!({}))
        }
    });
    let conv = open_mail(&p1, &a, &[format!("user:y@{peer}")]);
    let ids: Vec<String> = (0..20).map(|i| send(&p1, &a, &conv, json!({"body": format!("backlog {i}")}))["id"].as_str().unwrap().to_string()).collect();
    deliver(&p1);
    up.store(true, std::sync::atomic::Ordering::SeqCst);
    std::thread::sleep(Duration::from_millis(1500)); // every row is due again
    let t = std::time::Instant::now();
    fed.wake();
    let delivered = || ids.iter().filter(|m| outbox_rows(&p1, m)[0].state == OutboxState::Delivered).count();
    while delivered() < 20 && t.elapsed() < Duration::from_secs(20) {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(delivered(), 20, "after {:?}", t.elapsed());
    assert!(t.elapsed() < Duration::from_secs(5), "the backlog took {:?}", t.elapsed());
}
