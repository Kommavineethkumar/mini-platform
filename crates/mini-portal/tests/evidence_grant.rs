//! Evidence grants (Prompt 54): one team lends another a frozen, redacted excerpt of a snapshot for one named run
//! on one work order. Covers the lender's preview, who can read and for which run, expiry and revocation checked
//! before every read, a queued run that lost its access before it started, what revoking cannot take back, and
//! what the audit keeps.

mod common;
use common::*;
use mini_contract::{new_id, now_ms, ErrorCode, MiniResult};
use mini_portal::model::{SnapshotRow, User};
use mini_portal::service::evidence_grant::{self as eg, ReadIn};
use mini_portal::store::Tx;
use serde_json::{json, Value};

const HOUR: i64 = 3600 * 1000;
const RUN: &str = "run-refunds-42";
const NOTES: &str = "Refund notes, week 14\nForty tickets came in.\nThirty-one were double charges.\nNine were late deliveries.\nNext review is on Friday.";
/// Lines 2-4 of `NOTES`: what the standard grant lends.
const EXCERPT: &str = "Forty tickets came in.\nThirty-one were double charges.\nNine were late deliveries.";

/// Engineering (priya leads it, rahul is a member, lena a guest) asked Support (sam leads it, omar and olga are
/// members) for a piece of work, and Support accepted. Engineering holds the evidence Support's run needs.
struct Teams {
    c: Crew,
    sam: String,
    omar: String,
    omar_id: String,
    /// In the organization, in neither team.
    nadia: String,
    /// The accepted work order between the two teams.
    order: String,
}

fn teams(p: &TestPortal) -> Teams {
    let c = crew(p);
    let (op, org, sup) = (c.w.op.clone(), c.w.org.clone(), c.w.support.clone());
    let (sam, sam_id) = p.join(&op, &org, "sam@acme.test", "member", &[&sup]);
    p.ok(p.post(&format!("/workspaces/{sup}/members"), &op, json!({"userId": sam_id, "role": "admin"})));
    let (omar, omar_id) = p.join(&op, &org, "omar@acme.test", "member", &[&sup]);
    let (nadia, _) = p.join(&op, &org, "nadia@acme.test", "member", &[]);
    let order = submit(p, &c, "Answer: how many refunds were double charges?");
    p.ok(p.post(&format!("/work-orders/{order}/accept"), &sam, json!({})));
    Teams { c, sam, omar, omar_id, nadia, order }
}

/// Rahul (Engineering) asks Support for a piece of work; returns the order's id.
fn submit(p: &TestPortal, c: &Crew, objective: &str) -> String {
    let body = json!({"to": c.w.support, "objective": objective, "acceptance": "A number with its source"});
    p.ok(p.post(&format!("/workspaces/{}/work-orders", c.w.eng), &c.rahul, body))["order"]["id"].as_str().unwrap().to_string()
}

fn snaps(t: &Teams) -> String {
    format!("/orgs/{}/snapshots", t.c.w.org)
}

/// Shares a snapshot as `token`; returns what the Portal says about it.
fn share(p: &TestPortal, t: &Teams, token: &str, body: Value) -> Value {
    p.ok(p.post(&snaps(t), token, body))["snapshot"].clone()
}

fn id_of(v: &Value) -> String {
    v["id"].as_str().unwrap().to_string()
}

/// Rahul shares the refund notes with Engineering; returns the snapshot's id.
fn notes(p: &TestPortal, t: &Teams) -> String {
    id_of(&share(p, t, &t.c.rahul, json!({"title": "Refund notes", "kind": "note", "content": NOTES, "workspaceId": t.c.w.eng})))
}

fn grants(order: &str) -> String {
    format!("/work-orders/{order}/evidence-grants")
}

fn grant(id: &str) -> String {
    format!("/evidence-grants/{id}")
}

fn read_path(id: &str) -> String {
    format!("/evidence-grants/{id}/read")
}

fn revoke_path(id: &str) -> String {
    format!("/evidence-grants/{id}/revoke")
}

/// Lines 2-4 of a snapshot, for the standard run.
fn ask(snapshot: &str) -> Value {
    json!({"snapshotId": snapshot, "runId": RUN, "fromLine": 2, "toLine": 4})
}

fn run() -> Value {
    json!({"runId": RUN})
}

/// `token` lends the standard excerpt of `snapshot` on the accepted order; returns the grant.
fn lend_as(p: &TestPortal, t: &Teams, token: &str, snapshot: &str) -> Value {
    p.ok(p.post(&grants(&t.order), token, ask(snapshot)))["grant"].clone()
}

fn seen(p: &TestPortal, id: &str, token: &str) -> Value {
    p.ok(p.get(&grant(id), token))["grant"].clone()
}

/// The status a refused read reports.
fn refused(p: &TestPortal, id: &str, token: &str) -> String {
    let r = p.post(&read_path(id), token, run());
    assert_eq!(r.0, 409, "{}", r.1);
    r.1["error"]["detail"]["status"].as_str().unwrap().to_string()
}

/// Calls the service as the token's user, so a test can say what time it is.
fn as_user<T: Send + 'static>(p: &TestPortal, token: &str, f: impl FnOnce(&mut dyn Tx, &User) -> MiniResult<T> + Send + 'static) -> MiniResult<T> {
    let me = p.ok(p.get("/me", token))["user"]["id"].as_str().unwrap().to_string();
    p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        let u = tx.user_by_id(&me)?.unwrap();
        f(tx, &u)
    }))
}

fn read_at(p: &TestPortal, token: &str, id: &str, now: i64) -> MiniResult<Value> {
    let id = id.to_string();
    as_user(p, token, move |tx, u| eg::read_at(tx, u, &id, ReadIn { run_id: RUN.into() }, now))
}

/// Puts a snapshot straight into the store as `token`'s, the way one shared before the scanner knew a kind of
/// secret would be there: with the secret still in it.
fn store_snapshot(p: &TestPortal, t: &Teams, token: &str, content: &str) -> String {
    let id = new_id("snap");
    let (org_id, workspace_id, content, row_id) = (t.c.w.org.clone(), t.c.w.eng.clone(), content.to_string(), id.clone());
    as_user(p, token, move |tx, u| {
        let now = now_ms();
        tx.insert_snapshot(&SnapshotRow {
            token_hash: format!("test-{row_id}"),
            id: row_id,
            org_id,
            title: "Deploy notes".into(),
            kind: "note".into(),
            content,
            visibility: "org".into(),
            workspace_id: Some(workspace_id),
            project_id: None,
            created_by: u.id.clone(),
            created_at: now,
            expires_at: now + 24 * HOUR,
            revoked_at: None,
            revoked_by: None,
            pinned_at: None,
            pinned_by: None,
        })
    })
    .unwrap();
    id
}

#[test]
fn a_lender_previews_an_excerpt_and_lends_it_to_one_run() {
    let p = start();
    let t = teams(&p);
    let snap = notes(&p, &t);

    // The lender is shown what would be handed over before anything is.
    let pre = p.ok(p.post(&format!("{}/preview", grants(&t.order)), &t.c.rahul, ask(&snap)))["preview"].clone();
    assert!(pre["id"].is_null() && pre["path"].is_null());
    assert_eq!(pre["evidence"]["content"], EXCERPT);
    assert_eq!((pre["from"]["name"].as_str(), pre["to"]["name"].as_str()), (Some("Engineering"), Some("Support")));
    assert_eq!(pre["runId"], RUN);
    assert_eq!(pre["shareBack"], false, "derived output is not shared back unless the lender says so");
    assert_eq!(pre["source"], json!({"snapshotId": snap, "title": "Refund notes", "kind": "note", "fromLine": 2, "toLine": 4, "lines": 5}));
    assert_eq!(pre["bytes"], EXCERPT.len());
    let model = pre["evidence"]["modelContext"].as_str().unwrap();
    assert!(model.contains(EXCERPT) && model.contains("Engineering") && model.contains(RUN), "{model}");
    assert!(model.contains("Do not repeat it"), "{model}");
    assert!(!pre.to_string().contains("Friday"), "lines outside the excerpt are not part of it");
    assert_eq!(p.ok(p.get(&grants(&t.order), &t.c.rahul))["grants"], json!([]), "a preview lends nothing");

    let g = lend_as(&p, &t, &t.c.rahul, &snap);
    let id = id_of(&g);
    assert_eq!(g["status"], "active");
    assert_eq!((&g["evidence"], &g["hash"]), (&pre["evidence"], &pre["hash"]), "what is lent is what was previewed");
    assert_eq!(g["expiresAt"].as_i64().unwrap() - g["grantedAt"].as_i64().unwrap(), 24 * HOUR, "a day unless said otherwise");
    assert_eq!(g["can"], json!({"read": false, "revoke": true}));

    // The borrowing team sees what it was lent and for which run, but the text only comes from a read.
    let theirs = seen(&p, &id, &t.omar);
    assert!(theirs["evidence"].is_null());
    assert_eq!((theirs["side"].as_str(), theirs["runId"].as_str()), (Some("borrower"), Some(RUN)));
    assert_eq!(theirs["can"], json!({"read": true, "revoke": false}));
    assert!(!p.ok(p.get(&grants(&t.order), &t.omar)).to_string().contains("double charges"));

    let got = p.ok(p.post(&read_path(&id), &t.omar, run()));
    assert_eq!(got["evidence"]["content"], EXCERPT);
    assert_eq!(got["modelContext"], pre["evidence"]["modelContext"], "the model receives exactly what the lender was shown");
    assert_eq!(got["terms"], json!({"runId": RUN, "expiresAt": g["expiresAt"], "shareBack": false}));
    assert!(!got.to_string().contains("Friday"));

    // Support was lent three lines, not a way into Engineering or to the snapshot they came from.
    assert_eq!(p.get(&format!("/workspaces/{}/projects", t.c.w.eng), &t.omar).0, 404);
    let visible = p.ok(p.get(&snaps(&t), &t.omar));
    assert!(visible["snapshots"].as_array().unwrap().iter().all(|s| s["id"] != json!(snap)));

    // Lending with shareBack says so to the model too.
    let mut body = ask(&snap);
    body["shareBack"] = json!(true);
    let shared = p.ok(p.post(&grants(&t.order), &t.c.rahul, body))["grant"].clone();
    assert_eq!(shared["shareBack"], true);
    assert!(shared["evidence"]["modelContext"].as_str().unwrap().contains("may be shared back on the work order"));
}

#[test]
fn only_the_named_run_in_the_borrowing_team_can_read() {
    let p = start();
    let t = teams(&p);
    let id = id_of(&lend_as(&p, &t, &t.c.rahul, &notes(&p, &t)));

    // The same link, a different run.
    for other in ["run-refunds-43", "", "RUN-REFUNDS-42"] {
        assert_eq!(p.post(&read_path(&id), &t.omar, json!({"runId": other})).0, 403, "{other:?}");
    }
    // The lending team reads its own snapshot, not the grant; a guest of it gets nothing more.
    for lender_side in [&t.c.rahul, &t.c.priya, &t.c.lena] {
        assert_eq!(p.post(&read_path(&id), lender_side, run()).0, 403);
    }
    // Someone on neither team is told there is no such grant, and no such list.
    assert_eq!(p.post(&read_path(&id), &t.nadia, run()).0, 404);
    assert_eq!(p.get(&grant(&id), &t.nadia).0, 404);
    assert_eq!(p.get(&grants(&t.order), &t.nadia).0, 404);
    assert_eq!(p.post(&read_path("eg_nope"), &t.omar, run()).0, 404);
    assert_eq!(seen(&p, &id, &t.c.rahul)["reads"]["count"], 0, "a refused read is not a read");

    // Anyone working in the borrowing team may read for that run; each read is counted and named.
    p.ok(p.post(&read_path(&id), &t.c.outsider, run()));
    p.ok(p.post(&read_path(&id), &t.sam, run()));
    let reads = seen(&p, &id, &t.c.rahul)["reads"].clone();
    assert_eq!(reads["count"], 2);
    let who: Vec<&str> = reads["recent"].as_array().unwrap().iter().map(|r| r["by"]["name"].as_str().unwrap()).collect();
    assert_eq!(who, vec!["olga", "sam"]);
    assert!(reads["firstAt"].is_i64());
}

#[test]
fn a_grant_stops_at_its_expiry_and_never_outlives_its_snapshot() {
    let p = start();
    let t = teams(&p);
    let snap = notes(&p, &t);
    let now = now_ms();

    let mut body = ask(&snap);
    body["expiresAt"] = json!(now + 2 * HOUR);
    let id = id_of(&p.ok(p.post(&grants(&t.order), &t.c.rahul, body))["grant"]);
    assert!(read_at(&p, &t.omar, &id, now + HOUR).is_ok());
    // The clock is read on every read: an earlier read does not keep the grant open.
    for late in [now + 2 * HOUR, now + 3 * HOUR] {
        let err = read_at(&p, &t.omar, &id, late).unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict);
        assert_eq!(err.detail.unwrap()["status"], "expired");
    }
    assert_eq!(seen(&p, &id, &t.c.rahul)["reads"]["count"], 1);

    for bad in [now + 30 * 1000, now + 31 * 24 * HOUR] {
        let mut body = ask(&snap);
        body["expiresAt"] = json!(bad);
        assert_eq!(p.post(&grants(&t.order), &t.c.rahul, body).0, 400, "{}", bad - now);
    }

    // A snapshot that is gone in an hour cannot be lent for longer than that.
    let brief = share(&p, &t, &t.c.rahul, json!({"title": "Brief", "kind": "note", "content": NOTES, "workspaceId": t.c.w.eng, "expiresInSec": 3600}));
    let g = lend_as(&p, &t, &t.c.rahul, &id_of(&brief));
    assert_eq!(g["expiresAt"], brief["expiresAt"], "the default is cut to the snapshot's own expiry");
    let mut body = ask(&id_of(&brief));
    body["expiresAt"] = json!(now_ms() + 2 * HOUR);
    let r = p.post(&grants(&t.order), &t.c.rahul, body);
    assert_eq!(r.0, 400);
    assert_eq!(r.1["error"]["detail"]["latest"], brief["expiresAt"]);

    // Nor for longer than the organization lets anything shared now live.
    p.ok(p.put(&format!("/orgs/{}/policies/data", t.c.w.org), &t.c.w.op, json!({"maxSnapshotRetentionDays": 1})));
    p.ok(p.post(&format!("/orgs/{}/policies/data/publish", t.c.w.org), &t.c.w.op, json!({})));
    let mut body = ask(&snap);
    body["expiresAt"] = json!(now_ms() + 48 * HOUR);
    assert_eq!(p.post(&grants(&t.order), &t.c.rahul, body.clone()).0, 400);
    body["expiresAt"] = json!(now_ms() + 12 * HOUR);
    p.ok(p.post(&grants(&t.order), &t.c.rahul, body));
}

#[test]
fn revoking_stops_future_reads_and_says_what_it_cannot_take_back() {
    let p = start();
    let t = teams(&p);
    let snap = notes(&p, &t);
    let g = lend_as(&p, &t, &t.c.rahul, &snap);
    let id = id_of(&g);

    // What the Portal checks, and what it cannot, is part of every answer.
    assert_eq!(
        g["enforced"],
        json!({"reader": true, "run": true, "expiry": true, "revocation": true, "recallAfterRead": false, "derivedOutput": false})
    );
    assert_eq!(g["recall"]["possible"], true, "nothing has been read yet");
    p.ok(p.post(&read_path(&id), &t.omar, run()));

    // The borrowing team cannot revoke, and neither can its lead.
    for (who, code) in [(&t.omar, 403), (&t.sam, 403), (&t.nadia, 404)] {
        assert_eq!(p.post(&revoke_path(&id), who, json!({})).0, code);
    }
    assert_eq!(p.post(&revoke_path(&id), &t.c.rahul, json!({"reason": "key sk-proj-AbCd1234EfGh5678IjKl9012"})).0, 400);

    let r = p.ok(p.post(&revoke_path(&id), &t.c.rahul, json!({"reason": "Sent the wrong week"})));
    assert_eq!(r["repeated"], false);
    let after = &r["grant"];
    assert_eq!(after["status"], "revoked");
    assert_eq!((after["revoked"]["by"]["name"].as_str(), after["revoked"]["reason"].as_str()), (Some("rahul"), Some("Sent the wrong week")));
    assert_eq!(after["reads"]["count"], 1);
    assert_eq!(after["recall"]["possible"], false, "one read already happened");
    let note = after["recall"]["note"].as_str().unwrap();
    assert!(note.contains("Read 1 time") && note.contains("cannot take back what was already read"), "{note}");

    assert_eq!(refused(&p, &id, &t.omar), "revoked");
    assert_eq!(seen(&p, &id, &t.omar)["can"]["read"], false);
    assert_eq!(seen(&p, &id, &t.c.rahul)["reads"]["count"], 1);
    assert_eq!(p.ok(p.post(&revoke_path(&id), &t.c.rahul, json!({})))["repeated"], true);

    // A lead of the lending team can revoke a colleague's grant; one revoked before any read was fully stopped.
    let other = id_of(&lend_as(&p, &t, &t.c.rahul, &snap));
    let r = p.ok(p.post(&revoke_path(&other), &t.c.priya, json!({})));
    assert_eq!((r["grant"]["status"].as_str(), r["grant"]["revoked"]["by"]["name"].as_str()), (Some("revoked"), Some("priya")));
    assert_eq!(r["grant"]["recall"]["possible"], true);
    assert_eq!(refused(&p, &other, &t.omar), "revoked");
}

#[test]
fn a_queued_run_gets_nothing_once_the_grant_no_longer_holds() {
    let p = start();
    let t = teams(&p);
    let (eng, sup) = (t.c.w.eng.clone(), t.c.w.support.clone());

    // Each grant below was good when the run was queued; nothing has been read from any of them.
    // The snapshot is withdrawn before the run starts.
    let snap = notes(&p, &t);
    let withdrawn = id_of(&lend_as(&p, &t, &t.c.rahul, &snap));
    p.ok(p.delete(&format!("{}/{snap}", snaps(&t)), &t.c.rahul));
    assert_eq!(refused(&p, &withdrawn, &t.omar), "source_gone");
    assert_eq!(seen(&p, &withdrawn, &t.omar)["can"]["read"], false);

    // The lender leaves the team that lent it.
    let lapsed = id_of(&lend_as(&p, &t, &t.c.rahul, &notes(&p, &t)));
    p.ok(p.delete(&format!("/workspaces/{eng}/members/{}", t.c.rahul_id), &t.c.w.op));
    assert_eq!(refused(&p, &lapsed, &t.omar), "lapsed");
    assert_eq!(seen(&p, &lapsed, &t.c.priya)["status"], "lapsed");

    // The person the run acts for leaves the borrowing team: the grant no longer exists for them.
    let priyas = id_of(&share(&p, &t, &t.c.priya, json!({"title": "Refund notes", "kind": "note", "content": NOTES, "workspaceId": eng})));
    let live = id_of(&lend_as(&p, &t, &t.c.priya, &priyas));
    p.ok(p.delete(&format!("/workspaces/{sup}/members/{}", t.omar_id), &t.c.w.op));
    assert_eq!(p.post(&read_path(&live), &t.omar, run()).0, 404);
    assert_eq!(seen(&p, &live, &t.sam)["reads"]["count"], 0);

    // The work is delivered: the order is closed, and so is everything lent for it.
    p.ok(p.post(&format!("/work-orders/{}/deliver", t.order), &t.sam, json!({"summary": "Thirty-one"})));
    assert_eq!(refused(&p, &live, &t.sam), "closed");
    assert_eq!(p.post(&grants(&t.order), &t.c.priya, ask(&priyas)).0, 409, "nothing more can be lent on a closed order");
    assert_eq!(p.post(&format!("{}/preview", grants(&t.order)), &t.c.priya, ask(&priyas)).0, 409);
}

#[test]
fn an_excerpt_is_redacted_again_when_it_is_lent() {
    let p = start();
    let t = teams(&p);
    let secret = "sk-proj-AbCd1234EfGh5678IjKl9012";

    let snap = store_snapshot(&p, &t, &t.c.rahul, &format!("Deploy notes\nexport OPENAI_API_KEY={secret}\nRestart the worker afterwards."));
    let body = json!({"snapshotId": snap, "runId": RUN, "fromLine": 2, "toLine": 3});
    let pre = p.ok(p.post(&format!("{}/preview", grants(&t.order)), &t.c.rahul, body.clone()))["preview"].clone();
    let text = pre["evidence"]["content"].as_str().unwrap();
    assert!(text.contains("[REDACTED:") && text.ends_with("Restart the worker afterwards."), "{text}");
    let hits = pre["redactions"].as_array().unwrap();
    assert!(!hits.is_empty() && hits.iter().all(|h| h["line"] == 2), "{hits:?}");
    assert!(!pre.to_string().contains(secret), "the lender's preview already shows the redacted text");

    let id = id_of(&p.ok(p.post(&grants(&t.order), &t.c.rahul, body))["grant"]);
    let got = p.ok(p.post(&read_path(&id), &t.omar, run()));
    assert!(!got.to_string().contains(secret));
    assert_eq!(got["evidence"]["content"], text);

    // A private key that starts above the chosen lines is still caught where it runs into them.
    let key = "Intro\n-----BEGIN RSA PRIVATE KEY-----\nMIIEvQIBADANBgkq\nhkiG9w0BAQEFAASC\n-----END RSA PRIVATE KEY-----\nRotate it monthly.";
    let snap = store_snapshot(&p, &t, &t.c.rahul, key);
    let body = json!({"snapshotId": snap, "runId": RUN, "fromLine": 3, "toLine": 6});
    let pre = p.ok(p.post(&format!("{}/preview", grants(&t.order)), &t.c.rahul, body))["preview"].clone();
    let text = pre["evidence"]["content"].as_str().unwrap();
    assert!(!text.contains("MIIE") && !text.contains("hkiG") && text.ends_with("Rotate it monthly."), "{text}");
    assert_eq!(pre["redactions"], json!([{"kind": "private_key", "line": 3}]));

    // The lines have to exist, in order, and say something.
    for (from, to) in [(0, 1), (3, 2), (1, 7)] {
        let body = json!({"snapshotId": snap, "runId": RUN, "fromLine": from, "toLine": to});
        assert_eq!(p.post(&grants(&t.order), &t.c.rahul, body).0, 400, "{from}-{to}");
    }
    let blank = store_snapshot(&p, &t, &t.c.rahul, "Title\n\n   \nEnd");
    assert_eq!(p.post(&grants(&t.order), &t.c.rahul, json!({"snapshotId": blank, "runId": RUN, "fromLine": 2, "toLine": 3})).0, 400);
}

#[test]
fn lending_needs_the_owner_an_open_order_and_a_direction() {
    let p = start();
    let t = teams(&p);
    let (op, sup) = (t.c.w.op.clone(), t.c.w.support.clone());
    let snap = notes(&p, &t);

    // Only the person who shared a snapshot can lend from it, and only on an order they work on.
    for (who, code) in [(&t.omar, 404), (&t.c.priya, 404), (&t.nadia, 404), (&t.c.lena, 403)] {
        assert_eq!(p.post(&grants(&t.order), who, ask(&snap)).0, code);
    }
    assert_eq!(p.post(&grants("wo_nope"), &t.c.rahul, ask(&snap)).0, 404);
    assert_eq!(p.post(&grants(&t.order), &t.c.rahul, ask("snap_nope")).0, 404);
    for bad_run in ["", "two words", "sk-proj-AbCd1234EfGh5678IjKl9012"] {
        let body = json!({"snapshotId": snap, "runId": bad_run});
        assert_eq!(p.post(&grants(&t.order), &t.c.rahul, body).0, 400, "{bad_run:?}");
    }

    // Someone who works in both teams has to say which one borrows.
    let org_wide = id_of(&share(&p, &t, &op, json!({"title": "Refund policy", "kind": "note", "content": "Refunds within 30 days."})));
    let body = |to: Value| json!({"snapshotId": org_wide, "runId": RUN, "to": to});
    assert_eq!(p.post(&grants(&t.order), &op, json!({"snapshotId": org_wide, "runId": RUN})).0, 400);
    assert_eq!(p.post(&grants(&t.order), &op, body(json!("ws_nope"))).0, 400);
    let g = p.ok(p.post(&grants(&t.order), &op, body(json!(sup))))["grant"].clone();
    assert_eq!((g["from"]["name"].as_str(), g["to"]["name"].as_str(), g["side"].as_str()), (Some("Engineering"), Some("Support"), Some("both")));
    // A team cannot be named as the borrower by someone who does not work in the other one.
    assert_eq!(p.post(&grants(&t.order), &t.c.rahul, json!({"snapshotId": snap, "runId": RUN, "to": t.c.w.eng})).0, 403);

    // A snapshot that belongs to one team is lent by that team, not on the other's behalf.
    let supports = id_of(&share(&p, &t, &op, json!({"title": "Macros", "kind": "note", "content": "Macro 12 covers refunds.", "workspaceId": sup})));
    assert_eq!(p.post(&grants(&t.order), &op, json!({"snapshotId": supports, "runId": RUN, "to": sup})).0, 400);

    // Evidence can go the other way: Support lends Engineering's run something of its own.
    let macros = id_of(&share(&p, &t, &t.omar, json!({"title": "Macros", "kind": "note", "content": "Macro 12 covers refunds.", "workspaceId": sup})));
    let back = p.ok(p.post(&grants(&t.order), &t.omar, json!({"snapshotId": macros, "runId": "run-eng-7"})))["grant"].clone();
    assert_eq!((back["from"]["name"].as_str(), back["to"]["name"].as_str()), (Some("Support"), Some("Engineering")));
    assert_eq!(p.post(&read_path(&id_of(&back)), &t.omar, json!({"runId": "run-eng-7"})).0, 403);
    let got = p.ok(p.post(&read_path(&id_of(&back)), &t.c.rahul, json!({"runId": "run-eng-7"})));
    assert_eq!(got["evidence"]["content"], "Macro 12 covers refunds.");

    // An order that was turned down carries no evidence.
    let declined = submit(&p, &t.c, "Translate the refund macros");
    p.ok(p.post(&format!("/work-orders/{declined}/decline"), &t.sam, json!({"note": "No capacity"})));
    assert_eq!(p.post(&grants(&declined), &t.c.rahul, ask(&snap)).0, 409);
}

#[test]
fn a_work_order_carries_a_bounded_number_of_grants() {
    let p = start();
    let t = teams(&p);
    let snap = notes(&p, &t);
    for _ in 0..eg::MAX_GRANTS_PER_ORDER {
        lend_as(&p, &t, &t.c.rahul, &snap);
    }
    assert_eq!(p.post(&grants(&t.order), &t.c.rahul, ask(&snap)).0, 409);
    assert_eq!(p.ok(p.get(&grants(&t.order), &t.omar))["grants"].as_array().unwrap().len(), eg::MAX_GRANTS_PER_ORDER);
}

#[test]
fn lending_reading_and_revoking_are_recorded_without_the_text() {
    let p = start();
    let t = teams(&p);
    let id = id_of(&lend_as(&p, &t, &t.c.rahul, &notes(&p, &t)));
    p.ok(p.post(&read_path(&id), &t.omar, run()));
    assert_eq!(p.post(&read_path(&id), &t.omar, json!({"runId": "run-other"})).0, 403);
    p.ok(p.post(&revoke_path(&id), &t.c.rahul, json!({"reason": "Done"})));
    p.ok(p.post(&revoke_path(&id), &t.c.rahul, json!({})));

    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=100", t.c.w.org), &t.c.w.op));
    let rows: Vec<&Value> = audit["audit"].as_array().unwrap().iter().filter(|a| a["targetKind"] == json!("evidence_grant")).collect();
    let mut seen: Vec<&str> = rows.iter().map(|a| a["action"].as_str().unwrap()).collect();
    seen.sort_unstable();
    assert_eq!(seen, vec!["evidence_grant.create", "evidence_grant.read", "evidence_grant.revoke"], "one record per thing that happened");
    assert!(rows.iter().all(|a| a["targetId"] == json!(id)));

    let made = rows.iter().find(|a| a["action"] == json!("evidence_grant.create")).unwrap();
    assert_eq!(made["detail"]["runId"], RUN);
    assert_eq!(made["detail"]["to"], json!(t.c.w.support));
    assert_eq!(made["detail"]["bytes"], EXCERPT.len());
    let revoked = rows.iter().find(|a| a["action"] == json!("evidence_grant.revoke")).unwrap();
    assert_eq!(revoked["detail"]["reads"], 1, "the record says a read had already happened");
    assert!(!audit.to_string().contains("double charges"), "the audit names the excerpt by hash, never by its text");
}
