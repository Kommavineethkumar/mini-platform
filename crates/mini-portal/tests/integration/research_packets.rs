//! The Portal's packet contract over real loopback HTTP with a disposable SQLite database.
use crate::common;
use common::*;
use serde_json::{json, Value};

const PACKET: &str = "packet-client-uuid-a";
const OTHER_PACKET: &str = "packet-client-uuid-b";

fn payload(base: i64, key: &str, note: &str) -> Value {
    json!({"baseRevision":base,"submissionId":key,"title":"Release notes",
        "entries":[{"url":"https://example.test/release","title":"Release notes","note":note}]})
}

fn content(p: &TestPortal, token: &str, revision: &Value) -> Value {
    let id = revision["snapshotId"].as_str().unwrap();
    let opened = p.ok(p.get(&format!("/snapshots/{id}"), token));
    serde_json::from_str(opened["content"].as_str().unwrap()).unwrap()
}

#[test]
fn receipt_survives_another_device_a_newer_revision_and_portal_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let path = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let profile_two = p.ok(p.call(
        "POST",
        "/auth/login",
        None,
        Some(json!({"email":"priya@acme.test","password":"correct horse"})),
    ))["token"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_ne!(profile_two, c.priya);
    let first = payload(0, "reviewed-submission-1", "BRAVO");
    // The application loses this response. Retain it only as the test's expected receipt.
    let original = p.ok(p.post(&path, &c.priya, first.clone()));
    assert_eq!(original["receipt"]["revision"], 1);
    let next = p.ok(p.post(
        &path,
        &profile_two,
        payload(1, "reviewed-submission-2", "CHARLIE"),
    ));
    assert_eq!(next["receipt"]["revision"], 2);
    assert_ne!(
        original["receipt"]["snapshotId"],
        next["receipt"]["snapshotId"]
    );

    let stale = p.post(&path, &c.priya, payload(1, "competing-submission", "OTHER"));
    assert_eq!(stale.0, 409, "{}", stale.1);
    let changed = p.post(
        &path,
        &c.priya,
        payload(0, "reviewed-submission-1", "CHANGED"),
    );
    assert_eq!(changed.0, 409, "{}", changed.1);
    assert_eq!(
        p.post(&path, &c.rahul, payload(2, "different-author", "OTHER"))
            .0,
        404
    );
    assert_eq!(p.get(&path, &c.outsider).0, 404);
    assert_eq!(
        p.get(
            &format!(
                "/snapshots/{}",
                original["receipt"]["snapshotId"].as_str().unwrap()
            ),
            &c.outsider
        )
        .0,
        404
    );

    let other_path = format!("/projects/{}/research-packets/{OTHER_PACKET}", c.w.project);
    let other = p.ok(p.post(
        &other_path,
        &c.rahul,
        payload(0, "another-submission", "ALPHA"),
    ));
    assert_eq!(other["receipt"]["revision"], 1);
    assert_ne!(
        other["receipt"]["snapshotId"],
        original["receipt"]["snapshotId"]
    );

    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    let submission = format!("{path}/submissions/reviewed-submission-1");
    assert_eq!(
        p.ok(p.get(&submission, &profile_two))["receipt"],
        original["receipt"]
    );
    assert_eq!(p.get(&submission, &c.rahul).0, 404);
    assert_eq!(
        p.get(&format!("{path}/submissions/unknown-submission"), &c.priya)
            .0,
        404
    );
    let replay = p.ok(p.post(&path, &c.priya, first));
    assert_eq!(replay["receipt"], original["receipt"]);
    assert_eq!(replay["replayed"], true);
    let history = p.ok(p.get(&path, &c.rahul));
    assert_eq!(
        history["revisions"],
        json!([next["receipt"], original["receipt"]])
    );
    let bravo = content(&p, &c.rahul, &history["revisions"][1]);
    let charlie = content(&p, &c.rahul, &history["revisions"][0]);
    assert_eq!(bravo["entries"][0]["note"], "BRAVO");
    let opened = p.ok(p.get(
        &format!(
            "/snapshots/{}",
            original["receipt"]["snapshotId"].as_str().unwrap()
        ),
        &c.rahul,
    ));
    assert_eq!(
        opened["snapshot"]["packetLineage"],
        json!({"packetId":PACKET,"revision":1})
    );
    let another = p.ok(p.get(
        &format!(
            "/snapshots/{}",
            other["receipt"]["snapshotId"].as_str().unwrap()
        ),
        &c.rahul,
    ));
    assert_eq!(
        another["snapshot"]["packetLineage"],
        json!({"packetId":OTHER_PACKET,"revision":1})
    );
    assert_eq!(bravo["revision"], 1);
    assert_eq!(charlie["entries"][0]["note"], "CHARLIE");
    assert_eq!(charlie["revision"], 2);
    let search = p.ok(p.get(
        &format!("/projects/{}/search?q=Release", c.w.project),
        &c.rahul,
    ));
    let row = |rev: &Value| {
        search["results"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == rev["snapshotId"])
            .unwrap()
    };
    assert_eq!(
        row(&original["receipt"])["supersededBy"],
        next["receipt"]["snapshotId"]
    );
    assert_eq!(row(&next["receipt"])["historical"], false);
    assert_eq!(row(&other["receipt"])["historical"], false);
    assert_eq!(row(&other["receipt"])["packetId"], OTHER_PACKET);
    let all = p.ok(p.get(&format!("/orgs/{}/snapshots", c.w.org), &c.rahul));
    assert_eq!(
        all["snapshots"].as_array().unwrap().len(),
        3,
        "no orphaned snapshots from rejected or repeated writes"
    );
}

#[test]
fn revoking_one_revision_keeps_history_and_leaves_legacy_links_independent() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let org = format!("/orgs/{}/snapshots", c.w.org);
    let legacy = p.ok(p.post(&org, &c.priya, json!({"title":"Release notes","kind":"report","projectId":c.w.project,
        "content":json!({"type":"research-packet","revision":1,"entries":[{"note":"LEGACY"}]}).to_string()})));
    let rev1 = p.ok(p.post(
        &path,
        &c.priya,
        payload(0, "reviewed-submission-1", "BRAVO"),
    ));
    let rev2 = p.ok(p.post(
        &path,
        &c.priya,
        payload(1, "reviewed-submission-2", "CHARLIE"),
    ));
    let id2 = rev2["receipt"]["snapshotId"].as_str().unwrap();
    p.ok(p.delete(&format!("{org}/{id2}"), &c.priya));
    assert_eq!(p.get(&format!("/snapshots/{id2}"), &c.rahul).0, 404);
    let got = p.ok(p.get(&path, &c.rahul));
    assert_eq!(got["revisions"].as_array().unwrap().len(), 2);
    assert_eq!(got["revisions"][0]["readable"], false);
    assert_eq!(got["revisions"][1], rev1["receipt"]);
    assert_eq!(
        content(&p, &c.rahul, &got["revisions"][1])["entries"][0]["note"],
        "BRAVO"
    );
    let legacy_path = format!("/snapshots/{}", legacy["token"].as_str().unwrap());
    let old = p.ok(p.get(&legacy_path, &c.rahul));
    assert!(old["content"].as_str().unwrap().contains("LEGACY"));
    assert!(old["snapshot"]["packetLineage"].is_null());
    let replay = p.ok(p.post(
        &path,
        &c.priya,
        payload(1, "reviewed-submission-2", "CHARLIE"),
    ));
    assert_eq!(replay["receipt"], got["revisions"][0]);
    assert_eq!(replay["replayed"], true);
}

#[test]
fn history_pages_without_moving_when_a_new_revision_is_shared() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    for base in 0..51 {
        let write = p.ok(p.post(
            &path,
            &c.priya,
            payload(
                base,
                &format!("reviewed-submission-{base}"),
                "Reviewed entry",
            ),
        ));
        assert_eq!(write["receipt"]["revision"], base + 1);
    }
    let first = p.ok(p.get(&path, &c.rahul));
    let revs = first["revisions"].as_array().unwrap();
    assert_eq!(revs.len(), 50);
    assert_eq!(revs[0]["revision"], 51);
    assert_eq!(revs[49]["revision"], 2);
    assert_eq!(first["nextBefore"], 2);
    p.ok(p.post(
        &path,
        &c.priya,
        payload(51, "reviewed-submission-51", "Newer"),
    ));
    let second = p.ok(p.get(&format!("{path}?before=2"), &c.rahul));
    assert_eq!(second["revisions"].as_array().unwrap().len(), 1);
    assert_eq!(second["revisions"][0]["revision"], 1);
    assert!(second["nextBefore"].is_null());
}

#[test]
fn competing_writes_from_the_same_base_leave_one_revision() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    p.ok(p.post(
        &path,
        &c.priya,
        payload(0, "reviewed-submission-0", "First"),
    ));
    let gate = std::sync::Barrier::new(2);
    let a = || {
        gate.wait();
        p.post(&path, &c.priya, payload(1, "reviewed-submission-a", "A"))
    };
    let b = || {
        gate.wait();
        p.post(&path, &c.priya, payload(1, "reviewed-submission-b", "B"))
    };
    let (left, right) = std::thread::scope(|s| {
        let left = s.spawn(a);
        let right = b();
        (left.join().unwrap(), right)
    });
    let (winner, loser) = if left.0 == 200 {
        (left, right)
    } else {
        (right, left)
    };
    assert_eq!(loser.0, 409, "{}", loser.1);
    let winner = p.ok(winner);
    let saved = p.ok(p.get(&path, &c.rahul));
    assert_eq!(saved["revisions"].as_array().unwrap().len(), 2);
    assert_eq!(saved["revisions"][0], winner["receipt"]);
    let count = p.ok(p.get(&format!("/orgs/{}/snapshots", c.w.org), &c.rahul));
    assert_eq!(count["snapshots"].as_array().unwrap().len(), 2);
}

#[test]
fn reserved_packet_needs_its_own_live_portal_reservation_and_recovers_the_receipt() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let path = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let other_path = format!("/projects/{}/research-packets/{OTHER_PACKET}", c.w.project);
    let reserve = format!("{path}/reservations");
    let snapshots = format!("/orgs/{}/snapshots?project={}", c.w.org, c.w.project);
    let original = p.ok(p.get(&snapshots, &c.rahul));
    assert_eq!(p.post(&reserve, &c.outsider, json!({"baseRevision":0})).0, 404);
    let live = p.ok(p.post(&reserve, &c.priya, json!({"baseRevision":0})));
    let id = live["submissionId"].as_str().unwrap();
    assert!(id.starts_with("r1."));
    assert_eq!(live["packetId"], PACKET);
    assert_eq!(live["projectId"], c.w.project);
    assert_eq!(p.ok(p.get("/me", &c.priya))["researchPacketClosure"], 1);
    assert_eq!(live["baseRevision"], 0);
    assert!(live["expiresAt"].as_i64().unwrap() > mini_contract::now_ms());
    let expired = p.ok(p.post(&reserve, &c.priya, json!({"baseRevision":0})));
    let expired_id = expired["submissionId"].as_str().unwrap();
    assert_ne!(expired_id, id);
    let lookup = format!("{path}/submissions/{id}");
    assert_eq!(p.get(&lookup, &c.priya).0, 404);
    assert_eq!(p.post(&path, &c.rahul, payload(0, id, "WRONG AUTHOR")).0, 404);
    assert_eq!(p.post(&other_path, &c.priya, payload(0, id, "WRONG PACKET")).0, 404);
    assert_eq!(p.post(&path, &c.priya, payload(0, "r1.unreserved-identifier", "NO RESERVATION")).0, 404);
    assert_eq!(p.ok(p.get(&snapshots, &c.rahul)), original);
    drop(p);
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    assert_eq!(db.execute("UPDATE research_packet_reservations SET expires_at=0 WHERE id=?1", [expired_id]).unwrap(), 1);
    drop(db);
    let p = start_at(dir.path(), false, vec![]);
    let expired_publish = p.post(&path, &c.priya, payload(0, expired_id, "EXPIRED"));
    assert_eq!(expired_publish.0, 409, "{}", expired_publish.1);
    assert_eq!(expired_publish.1["error"]["detail"]["code"], "packet_reservation_expired");
    let reviewed = payload(0, id, "REVIEWED");
    let saved = p.ok(p.post(&path, &c.priya, reviewed.clone()));
    assert_eq!(saved["receipt"]["revision"], 1);
    assert_eq!(p.get(&lookup, &c.rahul).0, 404);
    assert_eq!(p.ok(p.get(&lookup, &c.priya))["receipt"], saved["receipt"]);
    assert_eq!(p.ok(p.post(&path, &c.priya, reviewed))["receipt"], saved["receipt"]);
    assert_eq!(content(&p, &c.rahul, &saved["receipt"])["entries"][0]["note"], "REVIEWED");
    assert_eq!(p.post(&reserve, &c.priya, json!({"baseRevision":0})).0, 409);
    assert_eq!(p.ok(p.get(&snapshots, &c.rahul))["snapshots"].as_array().unwrap().len(),
        original["snapshots"].as_array().unwrap().len() + 1);
}

#[test]
fn exact_packet_closure_is_private_terminal_and_keeps_a_published_receipt() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let path = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let other = format!("/projects/{}/research-packets/{OTHER_PACKET}", c.w.project);
    let reserve = format!("{path}/reservations");
    let request = json!({"baseRevision":0});
    let unposted = p.ok(p.post(&reserve, &c.priya, request.clone()));
    let id = unposted["submissionId"].as_str().unwrap();
    let committed = p.ok(p.post(&reserve, &c.priya, request.clone()));
    let published_id = committed["submissionId"].as_str().unwrap();
    let lookup = format!("{path}/submissions/{id}");
    let close = format!("{lookup}/close");
    let early = p.post(&close, &c.priya, request.clone());
    assert_eq!(early.0, 409, "{}", early.1);
    assert_eq!(early.1["error"]["detail"]["code"], "packet_reservation_open");
    assert_eq!(p.get(&lookup, &c.priya).0, 404);
    assert_eq!(p.post(&close, &c.rahul, request.clone()).0, 404);
    assert_eq!(p.post(&close, &c.priya, json!({"baseRevision":1})).0, 404);
    assert_eq!(p.post(&format!("{other}/submissions/{id}/close"), &c.priya, request.clone()).0, 404);
    let peer_login = p.ok(p.call("POST", "/auth/login", None,
        Some(json!({"email":"priya@acme.test","password":"correct horse"}))));
    let other_device = peer_login["token"].as_str().unwrap();
    assert_ne!(other_device, c.priya);
    let published = p.ok(p.post(&path, other_device, payload(0, published_id, "PUBLISHED")));
    let settled = p.ok(p.post(&format!("{path}/submissions/{published_id}/close"), &c.priya, request.clone()));
    assert_eq!(settled["state"], "published");
    assert_eq!(settled["projectId"], c.w.project);
    assert_eq!(settled["submissionId"], published_id);
    assert_eq!(settled["baseRevision"], 0);
    assert_eq!(p.ok(p.get(&format!("{path}/submissions/{published_id}"), &c.priya)), settled);
    assert_eq!(settled["receipt"], published["receipt"]);
    assert_eq!(p.post(&format!("{path}/submissions/legacy-client-key/close"), &c.priya, request.clone()).0, 404);
    drop(p);

    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    db.execute("UPDATE research_packet_reservations SET expires_at=?2 WHERE id=?1", (id, mini_contract::now_ms() - 1_000)).unwrap();
    drop(db);
    let p = start_at(dir.path(), false, vec![]);
    let gate = std::sync::Barrier::new(2);
    let (closed, late) = std::thread::scope(|s| {
        let left = s.spawn(|| {
            gate.wait();
            p.post(&close, &c.priya, request.clone())
        });
        gate.wait();
        let late = p.post(&path, other_device, payload(0, id, "DO NOT SHARE"));
        (left.join().unwrap(), late)
    });
    assert_eq!(late.0, 409, "{}", late.1);
    assert!(matches!(late.1["error"]["detail"]["code"].as_str(), Some("packet_reservation_expired" | "packet_submission_closed")));
    let closed = p.ok(closed); // Fixture withholds this reply from the recovering client.
    assert_eq!(closed["state"], "closed_without_publication");
    assert_eq!(closed["submissionId"], id);
    assert_eq!(closed["projectId"], c.w.project);
    assert_eq!(closed["baseRevision"], 0);
    assert_eq!(p.ok(p.post(&close, other_device, request.clone())), closed);
    drop(p);

    // Simulate an earlier Portal clock relative to the saved deadline without changing the host clock.
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    db.execute("UPDATE research_packet_reservations SET expires_at=?2 WHERE id=?1", (id, mini_contract::now_ms() + 60_000)).unwrap();
    drop(db);
    let p = start_at(dir.path(), false, vec![]);
    let blocked = p.post(&path, &c.priya, payload(0, id, "DO NOT SHARE"));
    assert_eq!(blocked.0, 409);
    assert_eq!(blocked.1["error"]["detail"]["code"], "packet_submission_closed");
    assert_eq!(p.ok(p.get(&lookup, other_device)), closed);
    assert_eq!(p.get(&lookup, &c.rahul).0, 404);
    assert_eq!(p.ok(p.get(&path, &c.rahul))["revisions"], json!([published["receipt"]]));
    assert_eq!(content(&p, &c.rahul, &published["receipt"])["entries"][0]["note"], "PUBLISHED");
    assert_eq!(p.ok(p.get(&format!("/orgs/{}/snapshots", c.w.org), &c.rahul))["snapshots"].as_array().unwrap().len(), 1);
}

#[test]
fn preparation_read_recovers_a_lost_reply_without_reserving_again_or_publishing() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let path = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let other = format!("/projects/{}/research-packets/{OTHER_PACKET}", c.w.project);
    let prepare_key = "client-unique-prepare-key";
    let reserve = format!("{path}/reservations");
    let check = format!("{reserve}/{prepare_key}");
    let snapshots = format!("/orgs/{}/snapshots?project={}", c.w.org, c.w.project);
    let body = json!({"baseRevision":0,"prepareKey":prepare_key});
    let original = p.ok(p.get(&snapshots, &c.rahul));
    assert_eq!(p.ok(p.get("/me", &c.priya))["researchPacketPrepareReceipt"], 1);
    assert_eq!(p.get(&check, &c.priya).0, 404);
    // The first prepare commits; the fixture withholds this response.
    let prepared = p.ok(p.post(&reserve, &c.priya, body.clone()));
    assert_eq!(prepared["prepareKey"], prepare_key);
    assert_eq!(prepared["projectId"], c.w.project);
    let id = prepared["submissionId"].as_str().unwrap();
    assert!(id.starts_with("r1."));
    let second_account = p.ok(p.call("POST", "/auth/login", None,
        Some(json!({"email":"priya@acme.test","password":"correct horse"}))));
    let other_device = second_account["token"].as_str().unwrap();
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&check, other_device)), prepared);
    assert_eq!(p.get(&check, &c.rahul).0, 404);
    assert_eq!(p.get(&format!("{other}/reservations/{prepare_key}"), &c.priya).0, 404);
    assert_eq!(p.ok(p.post(&reserve, other_device, body.clone())), prepared);
    let mismatch = p.post(&format!("{other}/reservations"), &c.priya, body.clone());
    assert_eq!(mismatch.0, 409);
    assert_eq!(mismatch.1["error"]["detail"]["code"], "packet_preparation_changed");
    assert_eq!(p.post(&reserve, &c.priya, json!({"baseRevision":1,"prepareKey":prepare_key})).0, 409);
    assert_eq!(p.ok(p.get(&snapshots, &c.rahul)), original);
    let final_receipt = p.ok(p.post(&path, &c.priya, payload(0, id, "ONE PACKET")));
    let consumed = p.post(&reserve, other_device, body.clone());
    assert_eq!(consumed.0, 409);
    assert_eq!(consumed.1["error"]["detail"]["code"], "packet_preparation_settled");
    assert_eq!(p.get(&check, &c.priya).0, 409);
    assert_eq!(p.post(&format!("{other}/reservations"), &c.priya, body).0, 409);
    assert_eq!(p.ok(p.get(&path, &c.rahul))["revisions"], json!([final_receipt["receipt"]]));
    assert_eq!(content(&p, &c.rahul, &final_receipt["receipt"])["entries"][0]["note"], "ONE PACKET");
    drop(p);
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    assert_eq!(db.query_row("SELECT COUNT(*) FROM research_packet_reservations WHERE prepare_key=?1", [prepare_key],
        |row| row.get::<_, i64>(0)).unwrap(), 1);
}

#[test]
fn teammates_can_request_one_exact_packet_correction_without_changing_the_packet() {
    let dir = tempfile::TempDir::new().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let (neighbor, _) = p.join(&c.w.op, &c.w.org, "dina@acme.test", "member", &[&c.w.eng]);
    let base = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let neighbor_packet = format!("/projects/{}/research-packets/{OTHER_PACKET}", c.w.project);
    let v1 = p.ok(p.post(&base, &c.priya, payload(0, "p150-initial-revision", "Original note")))["receipt"].clone();
    let same_title = p.ok(p.post(&neighbor_packet, &c.priya, payload(0, "p150-same-title-other", "Unrelated note")))["receipt"].clone();
    let snap = v1["snapshotId"].as_str().unwrap();
    let create = format!("{base}/corrections");
    let list = format!("{create}?revision=1&snapshotId={snap}");
    assert_eq!(p.ok(p.get(&list, &neighbor))["corrections"], json!([]));
    let original = content(&p, &c.rahul, &v1);
    let change = json!({"requestId":"p150-reviewed-request","revision":1,"snapshotId":snap,
        "note":"Please check whether the release date should be next Tuesday."});
    let history_before = p.ok(p.get(&base, &c.priya));
    assert_eq!(p.post(&create, &c.priya, change.clone()).0, 400);
    assert_eq!(p.post(&create, &c.outsider, change.clone()).0, 404);
    assert!(matches!(p.post(&create, &c.lena, change.clone()).0, 403 | 404));
    let mut wrong = change.clone();
    wrong["snapshotId"] = same_title["snapshotId"].clone();
    assert_eq!(p.post(&create, &c.rahul, wrong).0, 404);
    let mut secret = change.clone();
    secret["note"] = json!("-----BEGIN PRIVATE KEY-----
synthetic fixture only
-----END PRIVATE KEY-----");
    let refused = p.post(&create, &c.rahul, secret);
    assert_eq!(refused.0, 400);
    assert!(!refused.1.to_string().contains("synthetic fixture"));
    let replies = std::thread::scope(|s| {
        let go = || p.ok(p.post(&create, &c.rahul, change.clone()));
        let a = s.spawn(go);
        let b = s.spawn(go);
        [a.join().unwrap(), b.join().unwrap()]
    });
    assert_eq!(replies.iter().filter(|r| r["repeated"] == false).count(), 1);
    let correction = replies[0]["correction"].clone();
    assert_eq!(replies[1]["correction"], correction);
    assert_eq!(correction["snapshotId"], snap);
    assert_eq!(correction["note"], change["note"]);
    assert!(correction.get("requestId").is_none());
    assert_eq!(p.ok(p.get(&list, &c.priya))["corrections"], json!([correction]));
    assert_eq!(p.ok(p.get(&list, &c.rahul))["corrections"], json!([correction]));
    for other in [&neighbor, &c.w.op] {
        assert_eq!(p.ok(p.get(&list, other))["corrections"], json!([]));
    }
    assert_eq!(p.get(&list, &c.outsider).0, 404);
    let receipt = format!("{base}/correction-requests/p150-reviewed-request");
    assert_eq!(p.get(&receipt, &c.priya).0, 404, "request check belongs to the sender");
    assert_eq!(p.get(&receipt, &neighbor).0, 404);
    assert_eq!(p.ok(p.get(&receipt, &c.rahul))["current"], true);
    assert_eq!(p.ok(p.get(&base, &c.priya)), history_before);
    assert_eq!(content(&p, &c.priya, &v1), original);

    let mut different = change.clone();
    different["note"] = json!("Different correction.");
    assert_eq!(p.post(&create, &c.rahul, different).0, 409);
    let next = p.ok(p.post(&base, &c.priya, payload(1, "p150-newer-revision", "Newer note")))["receipt"].clone();
    assert_eq!(next["revision"], 2);
    assert_eq!(p.ok(p.get(&list, &c.priya))["current"], false);
    assert_eq!(p.ok(p.post(&create, &c.rahul, change.clone()))["repeated"], true);
    let mut stale = change.clone();
    stale["requestId"] = json!("p150-stale-request-key");
    assert_eq!(p.post(&create, &c.rahul, stale).0, 409);
    let v2_list = format!("{create}?revision=2&snapshotId={}",next["snapshotId"].as_str().unwrap());
    assert_eq!(p.ok(p.get(&v2_list, &c.priya))["corrections"], json!([]));
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=research_packet.correction_requested&limit=20", c.w.org), &c.w.op));
    assert_eq!(audit["audit"].as_array().unwrap().len(), 1);
    assert!(!audit.to_string().contains("next Tuesday"));

    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&receipt, &c.rahul))["correction"], correction);
    assert_eq!(p.ok(p.get(&receipt, &c.rahul))["current"], false);
    p.ok(p.delete(&format!("/orgs/{}/snapshots/{snap}", c.w.org),&c.priya));
    assert_eq!(p.get(&receipt, &c.rahul).0, 404);
    assert_eq!(p.get(&list, &c.priya).0, 404);
    assert_eq!(p.ok(p.get(&v2_list, &c.priya))["current"], true);
    let v2_request = json!({"requestId":"p150-exact-new-request","revision":2,"snapshotId":next["snapshotId"],
        "note":"Check the version number in this release note."});
    p.ok(p.post(&create, &c.rahul, v2_request));
    let v2_receipt = format!("{base}/correction-requests/p150-exact-new-request");
    assert_eq!(p.ok(p.get(&v2_receipt, &c.rahul))["current"], true);
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", c.w.eng, c.rahul_id), &c.w.op));
    assert_eq!(p.get(&v2_receipt, &c.rahul).0, 404);
    assert_eq!(p.get(&v2_list, &c.rahul).0, 404);
    assert_eq!(p.ok(p.get(&v2_list, &c.priya))["corrections"].as_array().unwrap().len(), 1);
}

#[test]
#[ignore = "requires the offline Portal app dependencies"]
fn rendered_packet_correction_recovers_after_reopen() {
    let p = start();
    let c = crew(&p);
    let (neighbor, neighbor_id) = p.join(&c.w.op, &c.w.org, "dina@acme.test", "member", &[&c.w.eng]);
    let base = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let first = p.ok(p.post(&base, &c.priya, payload(0, "p150-rendered-first", "Original fixture note")))["receipt"].clone();
    let owner_id = p.ok(p.get("/me", &c.priya))["user"]["id"].clone();
    let fixture = json!({"base":p.base.trim_end_matches("/portal/v1"),"snapshot":first["snapshotId"],
        "reader":c.rahul,"author":c.priya,"neighbor":neighbor,"uid":c.rahul_id,"ownerId":owner_id,
        "neighborId":neighbor_id,"org":c.w.org,"path":base});
    let status = std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/packet-history-ui.test.ts",
            "-t","recovers a private packet correction after reopening on a real Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P150_FIXTURE", fixture.to_string())
        .status().unwrap();
    assert!(status.success());
}

#[test]
fn author_response_is_immutable_private_and_never_edits_the_reviewed_packet() {
    let dir = tempfile::TempDir::new().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let (neighbor, _) = p.join(&c.w.op, &c.w.org, "dina@acme.test", "member", &[&c.w.eng]);
    let base = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let v1 = p.ok(p.post(&base, &c.priya, payload(0, "p150-response-original", "Original")))["receipt"].clone();
    let snap = v1["snapshotId"].as_str().unwrap();
    let request = |key: &str| p.ok(p.post(&format!("{base}/corrections"), &c.rahul,
        json!({"requestId":key,"revision":1,"snapshotId":snap,"note":"Please verify this reference."})))["correction"].clone();
    let a = request("p150-response-first-request");
    let b = request("p150-response-next-request");
    let c_stale = request("p150-response-stale-request");
    let path = |r: &Value| format!("{base}/corrections/{}/response",r["id"].as_str().unwrap());
    let query = |r: &Value| format!("{}?revision=1&snapshotId={snap}",path(r));
    let ack = json!({"revision":1,"snapshotId":snap,"action":"acknowledged"});
    let no = json!({"revision":1,"snapshotId":snap,"action":"declined"});
    assert!(p.ok(p.get(&query(&a), &c.rahul))["response"].is_null());
    assert_eq!(p.get(&query(&a), &neighbor).0, 404);
    assert_eq!(p.post(&path(&a), &c.rahul, ack.clone()).0, 404);
    let mut wrong = ack.clone(); wrong["snapshotId"] = json!("wrong-snapshot");
    assert_eq!(p.post(&path(&a), &c.priya, wrong).0, 404);
    let responses = std::thread::scope(|s| {
        let submit = || p.ok(p.post(&path(&a), &c.priya, ack.clone()));
        let first = s.spawn(submit);
        let second = s.spawn(submit);
        [first.join().unwrap(), second.join().unwrap()]
    });
    assert_eq!(responses.iter().filter(|r| r["repeated"] == false).count(), 1);
    assert_eq!(responses[0]["response"], responses[1]["response"]);
    assert_eq!(p.ok(p.get(&query(&a), &c.rahul))["response"], responses[0]["response"]);
    assert_eq!(p.post(&path(&a), &c.priya, no.clone()).0, 409);
    assert_eq!(p.ok(p.post(&path(&b), &c.priya, no))["response"]["action"], "declined");
    assert_eq!(p.ok(p.get(&base, &c.priya))["revisions"].as_array().unwrap().len(), 1);
    assert_eq!(content(&p, &c.rahul, &v1)["entries"][0]["note"], "Original");
    p.ok(p.post(&base, &c.priya, payload(1, "p150-response-author-newer", "Separate revision")));
    assert_eq!(p.post(&path(&c_stale), &c.priya, ack.clone()).0, 409);
    assert!(p.ok(p.get(&query(&c_stale), &c.rahul))["response"].is_null());

    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&query(&a), &c.priya))["response"], responses[0]["response"]);
    assert_eq!(p.ok(p.post(&path(&a), &c.priya, ack))["repeated"], true);
    p.ok(p.delete(&format!("/orgs/{}/snapshots/{snap}",c.w.org), &c.priya));
    assert_eq!(p.get(&query(&a), &c.rahul).0, 404);
    assert_eq!(p.get(&query(&a), &c.priya).0, 404);
    drop(p);
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM research_packet_correction_responses", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
    assert!(db.execute("UPDATE research_packet_correction_responses SET recorded_at=0", []).is_err());
}

#[test]
fn correction_follow_up_is_private_immutable_and_points_to_one_published_revision() {
    let dir = tempfile::TempDir::new().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let (neighbor, neighbor_id) = p.join(
        &c.w.op,
        &c.w.org,
        "p154-neighbor@acme.test",
        "member",
        &[&c.w.eng],
    );
    let base = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let other = format!("/projects/{}/research-packets/{OTHER_PACKET}", c.w.project);
    let publish = |base: &str, n, key, note| {
        p.ok(p.post(base, &c.priya, payload(n, key, note)))["receipt"].clone()
    };
    let v1 = publish(&base, 0, "p154-original-revision", "Original version");
    let snap = v1["snapshotId"].as_str().unwrap();
    let request = |key: &str| {
        p.ok(p.post(&format!("{base}/corrections"), &c.rahul,
        json!({"requestId":key,"revision":1,"snapshotId":snap,"note":"Private: please check this claim."})))["correction"]["id"].as_str().unwrap().to_owned()
    };
    let acknowledged = request("p154-acknowledged-request");
    let declined = request("p154-declined-request");
    let pending = request("p154-pending-request");
    let reply = |id: &str, action| {
        p.ok(p.post(
            &format!("{base}/corrections/{id}/response"),
            &c.priya,
            json!({"revision":1,"snapshotId":snap,"action":action}),
        ))
    };
    reply(&acknowledged, "acknowledged");
    reply(&declined, "declined");
    let endpoint = format!("{base}/corrections/{acknowledged}/follow-up");
    let get = format!("{endpoint}?revision=1&snapshotId={snap}");
    assert!(p.ok(p.get(&get, &c.rahul))["followUp"].is_null());

    let v2 = publish(
        &base,
        1,
        "p154-precise-follow-up",
        "Revision the author wants reviewed",
    );
    let v3 = publish(
        &base,
        2,
        "p154-new-unrelated-version",
        "A later version, not the follow-up",
    );
    publish(&other, 0, "p154-same-title-neighbor", "Another packet");
    let other_v2 = publish(
        &other,
        1,
        "p154-same-title-next",
        "Wrong packet, same title",
    );
    let put = |target: &Value, source: &str| json!({"revision":1,"snapshotId":source,"targetRevision":target["revision"],"targetSnapshotId":target["snapshotId"]});
    let exact = put(&v2, snap);
    let wrong_project = p.ok(p.post(
        &format!("/workspaces/{}/projects", c.w.eng),
        &c.w.op,
        json!({"name":"P154 separate project"}),
    ))["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let wrong = format!("/projects/{wrong_project}/research-packets/{PACKET}/corrections/{acknowledged}/follow-up?revision=1&snapshotId={snap}");
    assert_eq!(p.get(&wrong, &c.rahul).0, 404);
    assert_eq!(p.get(&get, &neighbor).0, 404);
    assert_eq!(p.get(&get, &c.outsider).0, 404);
    assert_eq!(p.post(&endpoint, &c.rahul, exact.clone()).0, 404);
    assert_eq!(p.post(&endpoint, &c.priya, put(&v1, snap)).0, 404);
    assert_eq!(p.post(&endpoint, &c.priya, put(&other_v2, snap)).0, 404);
    assert_eq!(p.post(&endpoint, &c.priya, put(&v2, "wrong-source")).0, 404);
    for refused in [&pending, &declined] {
        assert_eq!(
            p.post(
                &format!("{base}/corrections/{refused}/follow-up"),
                &c.priya,
                exact.clone()
            )
            .0,
            409
        );
    }
    let history = p.ok(p.get(&base, &c.priya));
    let render_follow_up = |p: &TestPortal, author_flow: bool, race: &str| {
        let owner_id = p.ok(p.get("/me", &c.priya))["user"]["id"].clone();
        let fixture = json!({"base":p.base.trim_end_matches("/portal/v1"),"original":snap,
            "followUp":v2["snapshotId"],"latest":v3["snapshotId"],"reader":c.rahul,"author":c.priya,
            "neighbor":neighbor,"uid":c.rahul_id,"ownerId":owner_id,"neighborId":neighbor_id,"org":c.w.org,"authorFlow":author_flow,"race":race});
        let result = std::process::Command::new("corepack")
            .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/packet-history-ui.test.ts",
                "-t","opens one verified correction follow-up on a real Portal"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P154_READ_FIXTURE", fixture.to_string())
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&result.stdout);
        assert!(result.status.success() && stdout.lines().any(|l| l.contains("Tests") && l.contains("1 passed")),
            "{stdout}
{}",String::from_utf8_lossy(&result.stderr));
        if !race.is_empty() {
            println!("P155: rendered {race} kept exactly one correct requester outcome");
        } else if author_flow {
            println!("P154: the author chose revision 2, recovered a lost confirmation without another write, and the requester opened the exact saved revision");
        } else {
            println!("P154: Portal Shared rechecked and opened exact revision 2 without writing or revealing it after an account switch");
        }
    };
    let race = std::env::var("MINI_P155_RENDER").unwrap_or_default();
    assert!(matches!(race.as_str(), "" | "close-first" | "save-first"));
    let author_flow = !race.is_empty() || std::env::var_os("MINI_P154_RENDER_AUTHOR").is_some();
    if author_flow {
        render_follow_up(&p,true,&race);
    } else {
        // Commit the selection but recover later by exact GET, not a second write.
        let _omitted = p.post(&endpoint, &c.priya, exact.clone());
    }
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    let saved = p.ok(p.get(&get, &c.priya));
    assert_eq!(saved["correctionId"], acknowledged);
    assert_eq!(saved["snapshotId"], snap);
    assert_eq!(saved["followUp"]["targetRevision"], 2);
    assert_eq!(saved["followUp"]["targetSnapshotId"], v2["snapshotId"]);
    assert!(!saved.to_string().contains("Private:"));
    assert_eq!(p.ok(p.get(&get, &c.rahul)), saved);
    if !author_flow && std::env::var_os("MINI_P154_RENDER_READ").is_some() {
        render_follow_up(&p,false,"");
    }
    assert_eq!(p.ok(p.post(&endpoint, &c.priya, exact)), saved);
    assert_eq!(p.post(&endpoint, &c.priya, put(&v3, snap)).0, 409);
    assert_eq!(p.ok(p.get(&get, &c.rahul)), saved);
    assert_eq!(
        p.get(
            &format!(
                "{endpoint}?revision=2&snapshotId={}",
                v2["snapshotId"].as_str().unwrap()
            ),
            &c.rahul
        )
        .0,
        404
    );
    assert_eq!(
        content(&p, &c.rahul, &v2)["entries"][0]["note"],
        "Revision the author wants reviewed"
    );
    assert_eq!(p.ok(p.get(&base, &c.priya)), history);
    p.ok(p.delete(
        &format!("/workspaces/{}/members/{}", c.w.eng, c.rahul_id),
        &c.w.op,
    ));
    assert_eq!(p.get(&get, &c.priya).0, 404);
    assert_eq!(p.get(&get, &c.rahul).0, 404);
    p.ok(p.post(
        &format!("/workspaces/{}/members", c.w.eng),
        &c.w.op,
        json!({"userId":c.rahul_id,"role":"member"}),
    ));
    assert_eq!(p.ok(p.get(&get, &c.rahul)), saved);
    p.ok(p.delete(
        &format!(
            "/orgs/{}/snapshots/{}",
            c.w.org,
            v2["snapshotId"].as_str().unwrap()
        ),
        &c.priya,
    ));
    assert_eq!(p.get(&get, &c.priya).0, 404);
    assert_eq!(p.get(&get, &c.rahul).0, 404);
    assert_eq!(p.post(&endpoint, &c.priya, put(&v3, snap)).0, 404);
    drop(p);
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM research_packet_correction_follow_ups",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        1
    );
    assert!(db
        .execute(
            "UPDATE research_packet_correction_follow_ups SET target_revision=3",
            []
        )
        .is_err());
}

#[test]
fn closing_exact_follow_up_attempt_blocks_delayed_save_and_keeps_recorded_winner() {
    let dir = tempfile::TempDir::new().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let base = format!("/projects/{}/research-packets/{PACKET}", c.w.project);
    let v1 = p.ok(p.post(
        &base,
        &c.priya,
        payload(0, "p155-original-revision", "Original"),
    ))["receipt"]
        .clone();
    let snap = v1["snapshotId"].as_str().unwrap();
    let id = p.ok(p.post(&format!("{base}/corrections"), &c.rahul,
        json!({"requestId":"p155-acknowledged-request","revision":1,"snapshotId":snap,"note":"Check the source."})))["correction"]["id"].as_str().unwrap().to_owned();
    let root = format!("{base}/corrections/{id}");
    p.ok(p.post(
        &format!("{root}/response"),
        &c.priya,
        json!({"revision":1,"snapshotId":snap,"action":"acknowledged"}),
    ));
    let v2 = p.ok(p.post(
        &base,
        &c.priya,
        payload(1, "p155-lost-target-revision", "Old choice"),
    ))["receipt"]
        .clone();
    let v3 = p.ok(p.post(
        &base,
        &c.priya,
        payload(2, "p155-fresh-target-revision", "Fresh choice"),
    ))["receipt"]
        .clone();
    let before = p.ok(p.get(&base, &c.priya));
    let follow = format!("{root}/follow-up");
    let attempt = "p155-closed-attempt-01";
    let fresh = "p155-fresh-attempt-02";
    let url = |id: &str| format!("{follow}/attempts/{id}");
    let query = |attempt: &str, target: &Value| {
        format!(
            "{}?revision=1&snapshotId={snap}&targetRevision={}&targetSnapshotId={}",
            url(attempt),
            target["revision"],
            target["snapshotId"].as_str().unwrap()
        )
    };
    let mut old = json!({"revision":1,"snapshotId":snap,"targetRevision":2,"targetSnapshotId":v2["snapshotId"]});
    let mut newer = json!({"revision":1,"snapshotId":snap,"targetRevision":3,"targetSnapshotId":v3["snapshotId"]});
    let unknown = p.ok(p.get(&query(attempt, &v2), &c.priya));
    assert_eq!(unknown["attempt"]["state"], "unknown");
    assert!(unknown["followUp"].is_null());
    assert_eq!(p.get(&query(attempt, &v2), &c.rahul).0, 404);
    assert_eq!(p.post(&url(attempt), &c.rahul, old.clone()).0, 404);
    let _closed_reply_not_delivered = p.post(&url(attempt), &c.priya, old.clone());
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let closed = p.ok(p.get(&query(attempt, &v2), &c.priya));
    assert_eq!(closed["attempt"]["state"], "closed");
    assert_eq!(closed["attempt"]["id"], attempt);
    assert_eq!(closed["attempt"]["targetSnapshotId"], v2["snapshotId"]);
    assert!(closed["followUp"].is_null());
    assert_eq!(p.ok(p.post(&url(attempt), &c.priya, old.clone())), closed);
    assert_eq!(p.post(&url(attempt), &c.priya, newer.clone()).0, 409);
    old["attemptId"] = json!(attempt);
    let denied = p.post(&follow, &c.priya, old);
    assert_eq!(denied.0, 409);
    assert_eq!(
        denied.1["error"]["detail"]["code"],
        "packet_correction_follow_up_closed"
    );
    let ordinary = format!("{follow}?revision=1&snapshotId={snap}");
    assert!(p.ok(p.get(&ordinary, &c.rahul))["followUp"].is_null());

    newer["attemptId"] = json!(fresh);
    let recorded = p.ok(p.post(&follow, &c.priya, newer.clone()));
    let attempted_close = p.ok(p.post(&url(fresh), &c.priya, newer));
    assert_eq!(attempted_close["attempt"]["state"], "recorded");
    assert_eq!(attempted_close["followUp"], recorded["followUp"]);
    assert_eq!(p.ok(p.get(&query(fresh, &v3), &c.priya)), attempted_close);
    assert_eq!(p.ok(p.get(&query(attempt, &v2), &c.priya)), closed);
    assert_eq!(p.ok(p.get(&ordinary, &c.rahul)), recorded);
    assert_eq!(p.ok(p.get(&base, &c.priya)), before);
    drop(p);

    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    let count = |sql| db.query_row(sql, [], |row| row.get::<_, i64>(0)).unwrap();
    assert_eq!(
        count("SELECT count(*) FROM research_packet_correction_follow_up_closures"),
        1
    );
    assert_eq!(
        count("SELECT count(*) FROM research_packet_correction_follow_ups"),
        1
    );
}
