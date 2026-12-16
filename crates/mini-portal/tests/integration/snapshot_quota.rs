//! Portal snapshot quota covers every retained payload and remains isolated per organization.
use crate::common;
use common::*;
use serde_json::{json, Value};
use std::sync::{Arc, Barrier};

fn set_limit(p: &TestPortal, org: &str, op: &str, n: u64) {
    p.ok(p.put(&format!("/orgs/{org}/policies/data"), op, json!({"snapshotPayloadLimitBytes":n})));
    p.ok(p.post(&format!("/orgs/{org}/policies/data/publish"), op, json!({})));
}
fn body(t: &str, content: &str) -> Value { json!({"title":t,"kind":"note","content":content,"visibility":"org"}) }

#[test]
fn retained_bytes_limit_is_atomic_scoped_and_survives_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let o = c.w.org.clone(); let token = c.w.op.clone();
    let second = p.ok(p.post("/orgs", &token, json!({"name":"Other","slug":"other"})))["org"]["id"].as_str().unwrap().to_owned();
    let initially = p.ok(p.get(&format!("/orgs/{o}/snapshot-storage"), &token));
    assert_eq!(initially["usedBytes"], 0);
    assert_eq!(initially["limitBytes"], Value::Null);
    set_limit(&p, &o, &token, 8);
    assert_eq!(p.put(&format!("/orgs/{o}/policies/data"), &token, json!({"snapshotPayloadLimitBytes":-1})).0, 400);
    assert_eq!(p.get(&format!("/orgs/{o}/snapshot-storage"), &c.rahul).0, 403);
    let gate = Arc::new(Barrier::new(3));
    let url = format!("{}/orgs/{o}/snapshots", p.base);
    let mut jobs = vec![];
    for i in 0..2 {
        let gate = gate.clone(); let url = url.clone(); let token = token.clone();
        jobs.push(std::thread::spawn(move || {
            let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None).build().into();
            gate.wait();
            let mut res = agent.post(&url).header("Authorization", format!("Bearer {token}"))
                .send_json(body(&format!("race{i}"), "123456" )).unwrap();
            let status = res.status().as_u16(); let data: Value = res.body_mut().read_json().unwrap();
            (status, data)
        }));
    }
    gate.wait();
    let results: Vec<_> = jobs.into_iter().map(|j| j.join().unwrap()).collect();
    assert_eq!(results.iter().filter(|r| r.0 == 200 || r.0 == 201).count(), 1, "{results:?}");
    assert_eq!(results.iter().filter(|r| r.0 == 409).count(), 1, "{results:?}");
    let created = results.iter().find(|r| r.0 == 200 || r.0 == 201).unwrap().1.clone();
    let id = created["snapshot"]["id"].as_str().unwrap();
    let link = created["token"].as_str().unwrap().to_owned();
    let usage = || p.ok(p.get(&format!("/orgs/{o}/snapshot-storage"), &token));
    assert_eq!(usage()["usedBytes"], 6); assert_eq!(usage()["remainingBytes"], 2);
    let audit = p.ok(p.get(&format!("/orgs/{o}/audit?action=snapshot&limit=100"), &token));
    assert_eq!(audit["audit"].as_array().unwrap().iter().filter(|x| x["action"] == "snapshot.create").count(), 1);
    p.ok(p.post(&format!("/orgs/{second}/snapshots"), &token, body("other", "123456789")));
    set_limit(&p, &o, &token, 5);
    assert_eq!(p.get(&format!("/snapshots/{link}"), &token).0, 200);
    assert_eq!(usage()["remainingBytes"], 0);
    // A retained payload counts even when its expiry is in the past.
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    db.execute("UPDATE snapshots SET expires_at = ?1 WHERE id = ?2", rusqlite::params![mini_contract::now_ms() - 1, id]).unwrap();
    assert_eq!(p.get(&format!("/snapshots/{link}"), &token).0, 404);
    assert_eq!(usage()["usedBytes"], 6);
    drop(db);
    p.ok(p.call("DELETE", &format!("/orgs/{o}/snapshots/{id}"), Some(&token), None));
    assert_eq!(usage()["usedBytes"], 6, "revocation retains the payload");
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    let u = p.ok(p.get(&format!("/orgs/{o}/snapshot-storage"), &token));
    assert_eq!(u["usedBytes"], 6); assert_eq!(u["limitBytes"], 5);
    assert_eq!(p.post(&format!("/orgs/{o}/snapshots"), &token, body("no", "x")).0, 409);
}
