//! `devices.approval` (PL-4): what the Portal form writes is what the portal enforces for new devices.

use crate::common;
use common::*;
use serde_json::{json, Value};

fn publish(p: &TestPortal, op: &str, org: &str, policy: Value) {
    p.ok(p.put(&format!("/orgs/{org}/policies/devices"), op, policy));
    p.ok(p.post(&format!("/orgs/{org}/policies/devices/publish"), op, json!({})));
}

/// Signs in with a device that runs `version`; returns the device's status.
fn sign_in(p: &TestPortal, email: &str, name: &str, version: &str) -> (String, String) {
    let v = p.ok(p.call(
        "POST",
        "/auth/login",
        None,
        Some(json!({"email": email, "password": "correct horse", "device": {"name": name, "os": "linux", "miniVersion": version}})),
    ));
    (v["token"].as_str().unwrap().to_string(), v["device"]["status"].as_str().unwrap().to_string())
}

#[test]
fn the_approval_choice_in_the_form_makes_new_devices_pending_or_not() {
    let p = start();
    let w = world(&p);
    let org = w.org.clone();
    let (_t, _) = p.join(&w.op, &org, "rahul@acme.test", "member", &[&w.eng]);
    let device = |name: &str, version: &str| sign_in(&p, "rahul@acme.test", name, version);

    // nothing published: devices are approved
    assert_eq!(device("Laptop 0", "1.0.0").1, "approved");

    // "An admin approves each one"
    publish(&p, &w.op, &org, json!({"approval": "manual", "minVersion": "", "allowDeveloperMode": true}));
    let (tok, status) = device("Laptop 1", "9.9.9");
    assert_eq!(status, "pending", "the form's manual choice must make the device wait");
    let (st, body) = p.get(&format!("/orgs/{org}"), &tok);
    assert_eq!((st, body["error"]["detail"]["code"].as_str()), (403, Some("device_pending")), "{body}");
    // an admin approves it and the same token works
    let devs = p.ok(p.get(&format!("/orgs/{org}/devices"), &w.op));
    let id = devs["devices"].as_array().unwrap().iter().find(|d| d["name"] == "Laptop 1").unwrap()["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/orgs/{org}/devices/{id}/approve"), &w.op, json!({})));
    p.ok(p.get(&format!("/orgs/{org}"), &tok));

    // "Automatically"
    publish(&p, &w.op, &org, json!({"approval": "auto"}));
    assert_eq!(device("Laptop 2", "0.1.0").1, "approved");

    // "If compliant": a Mini at least the minimum version goes straight in, an older one waits for an admin
    publish(&p, &w.op, &org, json!({"approval": "if_compliant", "minVersion": "1.4.0"}));
    assert_eq!(device("Laptop 3", "1.4.0").1, "approved");
    assert_eq!(device("Laptop 4", "1.10.2").1, "approved", "1.10 is newer than 1.4");
    assert_eq!(device("Laptop 5", "1.3.9").1, "pending");
    assert_eq!(device("Laptop 6", "unknown").1, "pending", "a device that does not say what it runs is not shown to comply");
    publish(&p, &w.op, &org, json!({"approval": "if_compliant"}));
    assert_eq!(device("Laptop 7", "0.0.1").1, "approved", "no minimum, nothing to fail");

    // the older boolean, as an API client or an old policy would write it, still means the same
    publish(&p, &w.op, &org, json!({"requireApproval": true}));
    assert_eq!(device("Laptop 8", "9.9.9").1, "pending");
    publish(&p, &w.op, &org, json!({"requireApproval": false}));
    assert_eq!(device("Laptop 9", "9.9.9").1, "approved");
}

#[test]
fn a_new_device_of_a_member_of_two_orgs_waits_if_either_asks() {
    let p = start();
    let w = world(&p);
    let (mia, _) = p.join(&w.op, &w.org, "mia@acme.test", "member", &[&w.eng]);
    let other = p.ok(p.post("/orgs", &w.op, json!({"name": "Globex", "slug": "globex"})))["org"]["id"].as_str().unwrap().to_string();
    let inv = p.ok(p.post(&format!("/orgs/{other}/invites"), &w.op, json!({"email": "mia@acme.test", "role": "member", "workspaceIds": []})));
    p.ok(p.post("/invites/accept", &mia, json!({"token": inv["token"]})));
    assert_eq!(sign_in(&p, "mia@acme.test", "Early laptop", "1.0.0").1, "approved");
    publish(&p, &w.op, &other, json!({"approval": "manual"}));
    assert_eq!(sign_in(&p, "mia@acme.test", "Mia's laptop", "1.0.0").1, "pending", "Globex wants every device approved");
}
