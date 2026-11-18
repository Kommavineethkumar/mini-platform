//! Federation (docs/design/company-and-federation.md § 3): two orgs of one portal through the loopback, two portals through
//! signed requests, policy, the receiving org, the outbox's retries and give-up, the inbox's checks (signature, skew,
//! replay, alignment, hops, rate limits) and that no org ever sees another org's rows.

mod common;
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
    assert_eq!((notice["from"].as_str(), notice["replyTo"].as_str(), notice["hops"].as_i64()), (m["from"].as_str(), m["id"].as_str(), Some(0)));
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
