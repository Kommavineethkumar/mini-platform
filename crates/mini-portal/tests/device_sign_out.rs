//! `POST /me/devices/{id}/revoke`: a person signs one of their own devices out. Real Portal HTTP over a disposable store.

mod common;
use common::*;
use mini_portal::model::AuditQuery;
use serde_json::{json, Value};

const EMAIL: &str = "ann@acme.test";
const PASSWORD: &str = "correct horse";

/// Signs in as a named device; returns its token and device id.
fn device(p: &TestPortal, email: &str, name: &str) -> (String, String) {
    let r = p.call("POST", "/auth/login", None, Some(json!({"email": email, "password": PASSWORD, "device": {"name": name, "os": "linux", "miniVersion": "1"}})));
    assert_eq!(r.0, 200, "{}", r.1);
    let token = r.1["token"].as_str().unwrap().to_owned();
    assert_eq!(p.get("/me", &token).0, 200, "warm the auth cache");
    (token, r.1["device"]["id"].as_str().unwrap().to_owned())
}

fn revoke(p: &TestPortal, token: &str, id: &str) -> (u16, Value) {
    p.post(&format!("/me/devices/{id}/revoke"), token, json!({}))
}

fn statuses(p: &TestPortal, token: &str) -> Vec<(String, String)> {
    let v = p.ok(p.get("/me/devices", token));
    v["devices"].as_array().unwrap().iter().map(|d| (d["name"].as_str().unwrap().to_owned(), d["status"].as_str().unwrap().to_owned())).collect()
}

#[test]
fn signs_out_one_device_and_leaves_the_others() {
    let p = start();
    let (web, v) = p.register(EMAIL, "Ann", None);
    let (laptop, laptop_id) = device(&p, EMAIL, "Laptop");
    let (phone, phone_id) = device(&p, EMAIL, "Phone");
    let (st, body) = revoke(&p, &laptop, &phone_id);
    assert_eq!(st, 200, "{body}");
    assert_eq!((body["ok"].as_bool(), body["sessionsRevoked"].as_i64(), body["device"]["status"].as_str()), (Some(true), Some(1), Some("revoked")));
    assert_eq!(p.get("/me", &phone).0, 401, "that device is signed out at once");
    assert_eq!(p.get("/me", &laptop).0, 200, "the device that asked stays");
    assert_eq!(p.get("/me", &web).0, 200, "a session without a device stays");
    let mut seen = statuses(&p, &laptop);
    seen.sort();
    assert_eq!(seen, vec![("Laptop".to_owned(), "approved".to_owned()), ("Phone".to_owned(), "revoked".to_owned())]);
    // Doing it again is harmless, and the password is unchanged: the phone can sign in again, as a new device.
    assert_eq!(revoke(&p, &laptop, &phone_id).0, 200);
    let (again, again_id) = device(&p, EMAIL, "Phone");
    assert_ne!(again_id, phone_id);
    assert_eq!(p.get("/me", &again).0, 200);

    let store = p.portal.as_ref().unwrap().state().store.clone();
    let rows = p.rt.block_on(store.read(move |tx| tx.audit(&AuditQuery { action: Some("device.revoke".into()), limit: 100, ..Default::default() }))).unwrap();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|r| r.target_id == phone_id && r.detail["by"] == "self" && r.actor_user_id.as_deref() == v["user"]["id"].as_str()));
    assert!(rows.iter().any(|r| r.detail["tokensRevoked"] == 1));
    let _ = laptop_id;
}

#[test]
fn the_device_in_use_is_refused_and_stays_signed_in() {
    let p = start();
    p.register(EMAIL, "Ann", None);
    let (laptop, laptop_id) = device(&p, EMAIL, "Laptop");
    let (st, body) = revoke(&p, &laptop, &laptop_id);
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (400, Some("current_device")), "{body}");
    assert_eq!(p.get("/me", &laptop).0, 200);
    assert_eq!(statuses(&p, &laptop), vec![("Laptop".to_owned(), "approved".to_owned())]);
}

#[test]
fn another_persons_device_is_not_found_and_stays_signed_in() {
    let p = start();
    p.register(EMAIL, "Ann", None);
    p.register("bea@acme.test", "Bea", None);
    let (ann, _) = device(&p, EMAIL, "Laptop");
    let (bea, bea_id) = device(&p, "bea@acme.test", "Desk");
    for id in [bea_id.as_str(), "dev_nobody"] {
        let (st, body) = revoke(&p, &ann, id);
        assert_eq!((st, body["error"]["message"].as_str()), (404, Some("Device not found.")), "{body}");
    }
    assert_eq!(p.get("/me", &bea).0, 200);
    assert_eq!(statuses(&p, &bea), vec![("Desk".to_owned(), "approved".to_owned())]);
}

#[test]
fn a_missing_or_ended_session_or_a_waiting_device_cannot() {
    let p = start();
    let w = world(&p);
    p.join(&w.op, &w.org, EMAIL, "member", &[]);
    let (laptop, laptop_id) = device(&p, EMAIL, "Laptop");
    let (phone, phone_id) = device(&p, EMAIL, "Phone");
    assert_eq!(p.call("POST", &format!("/me/devices/{laptop_id}/revoke"), None, Some(json!({}))).0, 401);
    assert_eq!(p.post("/auth/logout", &phone, json!({})).0, 200);
    assert_eq!(revoke(&p, &phone, &laptop_id).0, 401);
    // A device an admin has not approved yet cannot sign the approved one out.
    p.ok(p.put(&format!("/orgs/{}/policies/devices", w.org), &w.op, json!({"approval": "manual"})));
    p.ok(p.post(&format!("/orgs/{}/policies/devices/publish", w.org), &w.op, json!({})));
    let r = p.call("POST", "/auth/login", None, Some(json!({"email": EMAIL, "password": PASSWORD, "device": {"name": "Tablet", "os": "linux", "miniVersion": "1"}})));
    assert_eq!(r.1["device"]["status"], "pending", "{}", r.1);
    assert_eq!(revoke(&p, r.1["token"].as_str().unwrap(), &laptop_id).0, 403);
    assert_eq!(p.get("/me", &laptop).0, 200);
    // The approved device can sign the waiting one out.
    assert_eq!(revoke(&p, &laptop, r.1["device"]["id"].as_str().unwrap()).0, 200);
    let _ = phone_id;
}
