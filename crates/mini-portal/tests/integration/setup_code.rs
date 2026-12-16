//! Operator bootstrap: the first account of a new portal needs the one-time setup code the server printed.
//! Closes "whoever reaches a fresh public server first becomes its operator" (docs/PORTAL_API.md § Hosting).

use crate::common;
use common::*;
use mini_portal::setup_code::{self, hash_code};
use serde_json::{json, Value};

fn reg(p: &TestPortal, email: &str, code: Option<&str>) -> (u16, Value) {
    p.call("POST", "/auth/register", None, Some(json!({"email": email, "name": "Op", "password": "correct horse", "setupCode": code})))
}
fn reason(v: &Value) -> &str {
    v["error"]["detail"]["reason"].as_str().unwrap_or("")
}
fn users(p: &TestPortal) -> i64 {
    let s = p.portal.as_ref().unwrap().state().store.clone();
    p.rt.block_on(s.read(|tx| tx.user_count())).unwrap()
}
fn pending(p: &TestPortal) -> Option<(String, i64)> {
    let s = p.portal.as_ref().unwrap().state().store.clone();
    p.rt.block_on(s.read(|tx| tx.setup_code_get())).unwrap()
}

#[test]
fn the_first_account_needs_the_setup_code_and_nobody_else_does() {
    let p = start();
    let code = p.setup_code.clone().expect("a fresh portal has a setup code");

    // Without a code, with an empty one and with a wrong one: refused, and no account appears.
    let (st, v) = reg(&p, "squatter@evil.test", None);
    assert_eq!(st, 403, "{v}");
    assert_eq!(reason(&v), "setup_code_required");
    assert!(v["error"]["message"].as_str().unwrap().contains("setup code"), "{v}");
    assert_eq!(reg(&p, "squatter@evil.test", Some("  ")).0, 403);
    let (st, v) = reg(&p, "squatter@evil.test", Some("AAAAA-AAAAA-AAAAA-AAAAA-AAAAA"));
    assert_eq!((st, reason(&v)), (403, "setup_code_invalid"), "{v}");
    assert_eq!(reg(&p, "squatter@evil.test", Some(&"A".repeat(500))).0, 403);
    assert_eq!(users(&p), 0, "refused attempts create nothing");
    // A wrong guess does not burn the real code.
    assert!(pending(&p).is_some());

    // The stored value is a hash, never the code itself.
    let (stored, expires) = pending(&p).unwrap();
    assert_ne!(stored, code);
    assert!(!stored.contains(&code.replace('-', "")));
    assert_eq!(stored, hash_code(&code));
    let now = mini_portal::mini_contract::now_ms();
    assert!(expires > now + 23 * 3600 * 1000 && expires <= now + 24 * 3600 * 1000 + 5000, "expires in 24 h: {expires} vs {now}");

    // The right code, typed the way people type it (lower case, spaces), makes the operator.
    let typed = code.to_lowercase().replace('-', " ");
    let (st, v) = reg(&p, "it@acme.test", Some(&typed));
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["user"]["isOperator"], true, "{v}");
    let op = v["token"].as_str().unwrap().to_string();

    // Used: gone, cannot be used again, and a rotation is refused because the portal has an operator.
    assert!(pending(&p).is_none());
    let (st, v) = reg(&p, "it2@acme.test", Some(&code));
    assert_eq!(st, 200, "an open portal registers members without any code: {v}");
    assert_eq!(v["user"]["isOperator"], false, "a used code never makes a second operator: {v}");
    let err = mini_portal::rotate_setup_code(p._dir.as_ref().unwrap().path()).unwrap_err().to_string();
    assert!(err.contains("already has an operator"), "{err}");

    // Members, invites and org creation work as before.
    let acme = p.ok(p.post("/orgs", &op, json!({"name": "Acme", "slug": "acme"})))["org"]["id"].as_str().unwrap().to_string();
    let (member, id) = p.join(&op, &acme, "ana@acme.test", "member", &[]);
    assert!(!member.is_empty() && !id.is_empty());
    assert_eq!(p.get("/admin/orgs", &member).0, 403, "only the operator runs the hosting");
    assert_eq!(p.get("/admin/orgs", &op).0, 200);
}

#[test]
fn an_expired_code_is_refused_and_rotation_replaces_it() {
    let p = start();
    let code = p.setup_code.clone().unwrap();
    let store = p.portal.as_ref().unwrap().state().store.clone();

    // 25 hours old: the right code, but too late.
    let c = code.clone();
    p.rt.block_on(store.write(move |tx| {
        let now = mini_portal::mini_contract::now_ms();
        tx.setup_code_put(&hash_code(&c), now - 25 * 3600 * 1000, now - 3600 * 1000)
    }))
    .unwrap();
    let (st, v) = reg(&p, "late@acme.test", Some(&code));
    assert_eq!((st, reason(&v)), (403, "setup_code_expired"), "{v}");
    assert!(v["error"]["message"].as_str().unwrap().contains("setup-code --rotate"), "tells the operator what to do: {v}");
    assert_eq!(users(&p), 0);

    // `mini portal setup-code --rotate` on the server: a new code; the old one stops working.
    let fresh = mini_portal::rotate_setup_code(p._dir.as_ref().unwrap().path()).unwrap();
    assert_ne!(fresh, code);
    assert_eq!(fresh.len(), 29, "25 symbols in five groups: {fresh}");
    let (st, v) = reg(&p, "late@acme.test", Some(&code));
    assert_eq!((st, reason(&v)), (403, "setup_code_invalid"), "the rotated-out code is dead: {v}");
    let (st, v) = reg(&p, "late@acme.test", Some(&fresh));
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["user"]["isOperator"], true);

    // Rotating twice in a row keeps only the last one.
    let p2 = start();
    let (first, second) = (p2.setup_code.clone().unwrap(), mini_portal::rotate_setup_code(p2._dir.as_ref().unwrap().path()).unwrap());
    assert_eq!(reg(&p2, "a@x.test", Some(&first)).0, 403);
    assert_eq!(reg(&p2, "a@x.test", Some(&second)).0, 200);
}

#[test]
fn no_code_pending_means_no_operator_can_be_made() {
    // A server whose code row is gone (never issued, or removed by hand) fails closed.
    let p = start();
    let store = p.portal.as_ref().unwrap().state().store.clone();
    p.rt.block_on(store.write(|tx| tx.setup_code_delete())).unwrap();
    let (st, v) = reg(&p, "x@x.test", p.setup_code.as_deref());
    assert_eq!((st, reason(&v)), (403, "setup_code_missing"), "{v}");
    assert_eq!(users(&p), 0);
}

#[test]
fn a_portal_that_already_has_an_operator_is_untouched() {
    let dir = tempfile::tempdir().unwrap();
    {
        let p = start_at(dir.path(), false, vec![]);
        let (_op, v) = p.register("it@acme.test", "IT", None);
        assert_eq!(v["user"]["isOperator"], true);
    }
    // Restart on the same data (an install from before setup codes looks exactly like this).
    let p = start_at(dir.path(), false, vec![]);
    assert!(p.setup_code.is_none(), "no code is issued when an operator exists");
    assert!(pending(&p).is_none());
    assert!(mini_portal::rotate_setup_code(dir.path()).is_err());
    let (st, v) = reg(&p, "member@acme.test", None);
    assert_eq!(st, 200, "sign-up needs no code: {v}");
    assert_eq!(v["user"]["isOperator"], false);
    // The operator can still sign in.
    let (st, v) = p.call("POST", "/auth/login", None, Some(json!({"email": "it@acme.test", "password": "correct horse"})));
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["user"]["isOperator"], true);
}

#[test]
fn a_restart_without_an_operator_issues_a_new_code_and_the_demo_seed_needs_none() {
    let dir = tempfile::tempdir().unwrap();
    let old = {
        let p = start_at(dir.path(), false, vec![]);
        p.setup_code.clone().unwrap()
    };
    let p = start_at(dir.path(), false, vec![]);
    let new = p.setup_code.clone().unwrap();
    assert_ne!(old, new);
    assert_eq!(reg(&p, "op@x.test", Some(&old)).0, 403, "the code of the earlier run is replaced");
    drop(p);

    // `--seed-demo` creates its operator in-process (the data directory is already in hand): no code, no pending code.
    let seeded = tempfile::tempdir().unwrap();
    let p = start_at(seeded.path(), true, vec![]);
    assert!(p.setup_code.is_none() && pending(&p).is_none());
    assert!(p.portal.as_ref().unwrap().demo().is_some());
}

#[test]
fn closed_registration_does_not_change_the_bootstrap_and_comparison_is_whole_string() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_closed(dir.path(), false, vec![], Some(true));
    let code = p.setup_code.clone().unwrap();
    assert_eq!(reg(&p, "it@acme.test", None).0, 403, "closed does not drop the code");
    assert_eq!(reg(&p, "it@acme.test", Some(&code)).0, 200);
    assert_eq!(reg(&p, "late@acme.test", None).0, 403, "closed: later sign-ups need an invite");

    // A code that differs only in its last symbol, or is a prefix of the real one, is wrong.
    assert!(setup_code::ct_eq(b"abc123", b"abc123"));
    assert!(!setup_code::ct_eq(b"abc123", b"abc124"));
    assert!(!setup_code::ct_eq(b"abc123", b"abc12"));
    let p2 = start();
    let code2 = p2.setup_code.clone().unwrap();
    let mut near = code2.clone();
    let last = near.pop().unwrap();
    near.push(if last == 'A' { 'B' } else { 'A' });
    assert_eq!(reg(&p2, "a@x.test", Some(&near)).0, 403);
    assert_eq!(reg(&p2, "a@x.test", Some(&code2[..code2.len() - 1])).0, 403);
    assert_eq!(reg(&p2, "a@x.test", Some(&code2)).0, 200);
}
