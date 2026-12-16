//! Reviewing a versioned PDF together (Prompt 32): share one PDF into a project, comment on a passage or a page of the
//! revision you saw, upload a revised copy with pages moved and removed, and see which notes point at the old copy.

use crate::common;
use base64::Engine;
use common::*;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

fn pdf(tag: &str) -> Vec<u8> {
    format!("%PDF-1.4\n% review fixture {tag}\n%%EOF\n").into_bytes()
}

fn upload(file: &str, bytes: &[u8], pages: &[&str]) -> Value {
    json!({"fileName": file, "pdf": B64.encode(bytes), "pages": pages.iter().map(|t| json!({"text": t})).collect::<Vec<_>>()})
}

fn sha(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

const V1: [&str; 3] = [
    "Release plan\nThis document proposes the 1.4 release.",
    "Results\nThe error rate fell to two percent after the fix.",
    "Appendix A lists the raw measurements.",
];
// Revision 2: the results page moved to the front, the appendix is gone.
const V2: [&str; 2] = ["Results\nThe error rate fell to two percent after the fix.", "Release plan\nThis document proposes the 1.4 release."];

fn share(p: &TestPortal, c: &Crew) -> (String, Value) {
    let mut body = upload("release-plan.pdf", &pdf("v1"), &V1);
    body["title"] = json!("Release plan");
    let v = p.ok(p.post(&format!("/projects/{}/document-reviews", c.w.project), &c.rahul, body));
    (v["review"]["id"].as_str().unwrap().to_string(), v)
}

fn note<'a>(view: &'a Value, id: &str) -> &'a Value {
    view["comments"].as_array().unwrap().iter().find(|c| c["id"] == id).expect("note")
}

#[test]
fn a_teammate_comments_on_the_revision_they_saw_and_a_revised_copy_never_moves_the_notes() {
    let p = start();
    let c = crew(&p);
    let (id, shared) = share(&p, &c);
    let v1_hash = sha(&pdf("v1"));
    assert_eq!(shared["review"]["latestRevision"], 1);
    assert_eq!(shared["revisions"][0]["sha256"], v1_hash);
    assert_eq!(shared["revisions"][0]["pages"], 3);
    assert_eq!(shared["revisions"][0]["fileName"], "release-plan.pdf");

    // A reviewer comments on a passage of revision 1, quoting the hash of the copy they saw.
    let comments = format!("/document-reviews/{id}/comments");
    let mut passage = json!({"revision": 1, "contentHash": v1_hash, "page": 2, "quote": "error rate fell to  two percent", "suffix": " after", "body": "Which build was measured?"});
    let mut bad = passage.clone();
    bad["contentHash"] = json!("0".repeat(64));
    let r = p.post(&comments, &c.priya, bad);
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (409, Some("version_mismatch")), "{}", r.1);
    let mut elsewhere = passage.clone();
    elsewhere["page"] = json!(1);
    let r = p.post(&comments, &c.priya, elsewhere);
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (400, Some("quote_not_on_page")), "{}", r.1);
    let made = p.ok(p.post(&comments, &c.priya, passage.take()));
    let passage_id = made["comment"]["id"].as_str().unwrap().to_string();
    assert_eq!(made["comment"]["anchor"]["quote"], "error rate fell to two percent");
    assert_eq!(made["comment"]["anchor"]["suffix"], " after");
    assert_eq!(made["comment"]["onLatest"]["state"], "current");
    assert_eq!(made["comment"]["reference"], json!({"reviewId": id, "revision": 1, "page": 2, "quote": "error rate fell to two percent", "commentId": passage_id}));
    // And a note on the whole appendix page.
    let page_note = p.ok(p.post(&comments, &c.rahul, json!({"revision": 1, "contentHash": v1_hash, "page": 3, "body": "Drop this page?"})));
    let page_id = page_note["comment"]["id"].as_str().unwrap().to_string();
    assert_eq!(page_note["comment"]["anchor"]["kind"], "page");

    // The author uploads a revised copy: the results page moved to page 1, the appendix removed.
    let revisions = format!("/document-reviews/{id}/revisions");
    let mut stale = upload("release-plan.pdf", &pdf("v2"), &V2);
    stale["baseRevision"] = json!(0);
    let r = p.post(&revisions, &c.rahul, stale.clone());
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (409, Some("stale_revision")), "{}", r.1);
    stale["baseRevision"] = json!(1);
    let r = p.post(&revisions, &c.lena, stale.clone());
    assert!(r.0 == 403 || r.0 == 404, "a guest who did not share it cannot revise: {:?}", r);
    let after = p.ok(p.post(&revisions, &c.rahul, stale));
    assert_eq!(after["review"]["latestRevision"], 2);
    assert_eq!(after["revisions"].as_array().unwrap().len(), 2);

    // Nothing moved: both notes still point at revision 1, page 2 and page 3; the view says where they stand now.
    let view = p.ok(p.get(&format!("/document-reviews/{id}"), &c.priya));
    let n = note(&view, &passage_id);
    assert_eq!((n["revision"].as_i64(), n["anchor"]["page"].as_i64(), n["outdated"].as_bool()), (Some(1), Some(2), Some(true)));
    assert_eq!((n["onLatest"]["state"].as_str(), n["onLatest"]["pages"].clone()), (Some("moved"), json!([1])));
    let n = note(&view, &page_id);
    assert_eq!((n["revision"].as_i64(), n["anchor"]["page"].as_i64()), (Some(1), Some(3)));
    assert_eq!(n["onLatest"]["state"], "not_found");
    // A reviewer still reading revision 1 can add a note there; it is reported against revision 2 at once.
    let late = p.ok(p.post(&comments, &c.priya, json!({"revision": 1, "contentHash": v1_hash, "page": 1, "quote": "proposes the 1.4 release", "body": "Date?"})));
    assert_eq!((late["comment"]["onLatest"]["state"].as_str(), late["comment"]["onLatest"]["pages"].clone()), (Some("moved"), json!([2])));
    let listed = p.ok(p.get(&format!("/projects/{}/document-reviews", c.w.project), &c.priya));
    assert_eq!((listed["reviews"][0]["comments"].as_i64(), listed["reviews"][0]["onOlderRevisions"].as_i64()), (Some(3), Some(3)));

    // The author's answer cites the exact revision and passage the reviewer saw, not the new copy.
    let reply = p.ok(p.post(&format!("/document-reviews/{id}/comments/{passage_id}/replies"), &c.rahul, json!({"body": "The nightly from 12 May; see rev 2."})));
    let cites = &reply["reply"]["cites"];
    assert_eq!((cites["revision"].as_i64(), cites["contentHash"].as_str(), cites["page"].as_i64()), (Some(1), Some(v1_hash.as_str()), Some(2)));
    assert_eq!(cites["text"], "[Release plan, rev 1, p. 2] “error rate fell to two percent”");
    let view = p.ok(p.get(&format!("/document-reviews/{id}"), &c.priya));
    assert_eq!(note(&view, &passage_id)["replies"][0]["cites"]["revision"], 1);

    // Revision 1 is still there to read (the reviewer's copy): bytes on request, page text always.
    let rev1 = p.ok(p.get(&format!("/document-reviews/{id}/revisions/1?pdf=1"), &c.priya));
    assert_eq!(B64.decode(rev1["pdf"].as_str().unwrap()).unwrap(), pdf("v1"));
    assert_eq!(rev1["pages"].as_array().unwrap().len(), 3);
    assert!(p.ok(p.get(&format!("/document-reviews/{id}/revisions/2"), &c.priya)).get("pdf").is_none());

    // Audit names the steps, never the text.
    let a = p.ok(p.get(&format!("/orgs/{}/audit?action=document_review&limit=50", c.w.org), &c.w.op));
    let actions: Vec<&str> = a["audit"].as_array().unwrap().iter().map(|r| r["action"].as_str().unwrap()).collect();
    for want in ["document_review.share", "document_review.comment", "document_review.revise", "document_review.reply"] {
        assert!(actions.contains(&want), "{want} missing from {actions:?}");
    }
    assert!(!a.to_string().contains("Which build was measured?"));
}

#[test]
fn only_the_chosen_file_leaves_the_device_under_its_name_alone() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}/document-reviews", c.w.project);
    let mut with_path = upload("/Users/rahul/Private/release-plan.pdf", &pdf("v1"), &V1);
    with_path["title"] = json!("Release plan");
    assert_eq!(p.post(&path, &c.rahul, with_path).0, 400);
    let mut not_pdf = upload("notes.pdf", b"just text", &["x"]);
    not_pdf["title"] = json!("Notes");
    let r = p.post(&path, &c.rahul, not_pdf);
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (400, Some("not_a_pdf")));
    let mut extra = upload("a.pdf", &pdf("x"), &["x"]);
    extra["title"] = json!("A");
    extra["path"] = json!("/Users/rahul/a.pdf");
    assert_eq!(p.post(&path, &c.rahul, extra).0, 400, "unknown fields (a path, other files) are refused");
    let mut secret = upload("a.pdf", &pdf("x"), &["key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ"]);
    secret["title"] = json!("A");
    let r = p.post(&path, &c.rahul, secret);
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (400, Some("secrets_detected")), "{}", r.1);

    // The stored revision is a project snapshot holding this one file and its text: nothing else.
    let (_, shared) = share(&p, &c);
    let snap = shared["revisions"][0]["snapshotId"].as_str().unwrap();
    let open = p.ok(p.get(&format!("/snapshots/{snap}"), &c.priya));
    assert_eq!(open["snapshot"]["kind"], "document");
    assert_eq!(open["snapshot"]["projectId"], c.w.project.as_str());
    let content: Value = serde_json::from_str(open["content"].as_str().unwrap()).unwrap();
    let mut keys: Vec<&str> = content.as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort();
    assert_eq!(keys, ["bytes", "fileName", "pages", "pdf", "reviewId", "revision", "sha256", "type", "version"]);
    assert!(!open.to_string().contains("/Users/"));
}

#[test]
fn a_viewer_without_access_sees_nothing_and_a_pdf_without_text_takes_page_notes() {
    let p = start();
    let c = crew(&p);
    let (id, shared) = share(&p, &c);
    let hash = shared["revisions"][0]["sha256"].as_str().unwrap().to_string();
    // Olga is in the org but not in the project's workspace: every route says "not found".
    for path in [format!("/document-reviews/{id}"), format!("/document-reviews/{id}/revisions/1?pdf=1"), format!("/projects/{}/document-reviews", c.w.project)] {
        assert_eq!(p.get(&path, &c.outsider).0, 404, "{path}");
    }
    let r = p.post(&format!("/document-reviews/{id}/comments"), &c.outsider, json!({"revision": 1, "contentHash": hash, "page": 1, "body": "hi"}));
    assert_eq!(r.0, 404);
    let snap = shared["revisions"][0]["snapshotId"].as_str().unwrap();
    assert_eq!(p.get(&format!("/snapshots/{snap}"), &c.outsider).0, 404, "the revision's snapshot is not reachable around the review");

    // A scanned PDF: no text layer. A passage cannot be marked, a page can, and the fallback says there is no text.
    let mut scan = upload("scan.pdf", &pdf("scan"), &["", "  "]);
    scan["title"] = json!("Signed form");
    let v = p.ok(p.post(&format!("/projects/{}/document-reviews", c.w.project), &c.rahul, scan));
    let sid = v["review"]["id"].as_str().unwrap().to_string();
    let shash = v["revisions"][0]["sha256"].as_str().unwrap().to_string();
    assert_eq!(v["revisions"][0]["textPages"], 0);
    let fallback = p.ok(p.get(&format!("/document-reviews/{sid}/revisions/1"), &c.priya));
    assert_eq!(fallback["textLayer"], false);
    assert_eq!(fallback["pages"][1]["hasText"], false);
    let comments = format!("/document-reviews/{sid}/comments");
    let r = p.post(&comments, &c.priya, json!({"revision": 1, "contentHash": shash, "page": 2, "quote": "signature", "body": "Unsigned?"}));
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (400, Some("no_text_layer")));
    let made = p.ok(p.post(&comments, &c.priya, json!({"revision": 1, "contentHash": shash, "page": 2, "body": "Unsigned?"})));
    let nid = made["comment"]["id"].as_str().unwrap().to_string();
    let mut v2 = upload("scan.pdf", &pdf("scan2"), &["", ""]);
    v2["baseRevision"] = json!(1);
    p.ok(p.post(&format!("/document-reviews/{sid}/revisions"), &c.rahul, v2));
    let view = p.ok(p.get(&format!("/document-reviews/{sid}"), &c.priya));
    let n = note(&view, &nid);
    assert_eq!((n["onLatest"]["state"].as_str(), n["onLatest"]["reason"].as_str()), (Some("unknown"), Some("no_text_layer")));
    assert_eq!(n["revision"], 1);

    // When the revision a note was written on stops being shared, the note stays listed, its copy is unreadable,
    // and nobody can add to it.
    p.ok(p.delete(&format!("/orgs/{}/snapshots/{snap}", c.w.org), &c.rahul));
    let view = p.ok(p.get(&format!("/document-reviews/{id}"), &c.priya));
    assert_eq!(view["revisions"][0]["readable"], false);
    let r = p.post(&format!("/document-reviews/{id}/comments"), &c.priya, json!({"revision": 1, "contentHash": hash, "page": 1, "body": "late"}));
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (409, Some("revision_unavailable")));
    assert_eq!(p.get(&format!("/document-reviews/{id}/revisions/1"), &c.priya).0, 409);
}

#[test]
fn a_project_move_leaves_document_reviews_whole_on_the_source() {
    let p = start();
    let c = crew(&p);
    let (_, shared) = share(&p, &c);
    let snap = shared["revisions"][0]["snapshotId"].as_str().unwrap();
    let pv = p.ok(p.get(&format!("/projects/{}/export", c.w.project), &c.w.op));
    let art = pv["artifacts"].as_array().unwrap().iter().find(|a| a["id"] == snap).expect("the revision is listed");
    assert_eq!(art["eligible"], false, "{art}");
    let row = pv["excluded"].as_array().unwrap().iter().find(|e| e["what"] == "Document reviews (revisions, notes and replies)").expect("exclusion row");
    assert_eq!(row["count"], 1);
}

#[test]
fn quota_refusal_does_not_create_a_pdf_review_or_snapshot() {
    let p = start(); let c = crew(&p); let org = &c.w.org; let op = &c.w.op;
    p.ok(p.put(&format!("/orgs/{org}/policies/data"), op, json!({"snapshotPayloadLimitBytes": 2})));
    p.ok(p.post(&format!("/orgs/{org}/policies/data/publish"), op, json!({})));
    let mut body = upload("release-plan.pdf", &pdf("v1"), &V1); body["title"] = json!("Release plan");
    let refused = p.post(&format!("/projects/{}/document-reviews", c.w.project), &c.rahul, body);
    assert_eq!(refused.0, 409, "{}", refused.1);
    assert_eq!(refused.1["error"]["detail"]["code"], "snapshot_storage_limit");
    let snaps = p.ok(p.get(&format!("/orgs/{org}/snapshots"), op));
    assert!(snaps["snapshots"].as_array().unwrap().is_empty());
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit?action=snapshot&limit=100"), op));
    assert!(audit["audit"].as_array().unwrap().iter().all(|a| a["action"] != "snapshot.create"));
}

/// The rendered Reader runs the two-revision workflow against this disposable Portal.
#[test]
#[ignore = "requires the offline Reader JS test dependencies"]
fn rendered_reader_keeps_comment_on_its_reviewed_passage() {
    let p = start();
    let c = crew(&p);
    let (id, _) = share(&p, &c);
    let mut next = upload("release-plan-revised.pdf", &pdf("v2"), &V2);
    next["baseRevision"] = json!(1);
    p.ok(p.post(&format!("/document-reviews/{id}/revisions"), &c.rahul, next));
    let input = json!({"base":p.base,"reviewId":id,"author":c.priya,"teammate":c.rahul,
        "authorEmail":"priya@acme.test","teammateEmail":"rahul@acme.test","password":"correct horse",
        "org":c.w.org,"workspace":c.w.eng});
    rendered_reader_fixture("MINI_P105_REVIEW_FIXTURE", "P105 real Portal", input);
}

#[test]
#[ignore = "requires the offline Reader JS test dependencies"]
fn rendered_reader_checks_a_saved_reply_without_reposting() {
    let p = start();
    let c = crew(&p);
    let (id, _) = share(&p, &c);
    let note = p.ok(p.post(&format!("/document-reviews/{id}/comments"), &c.rahul, json!({
        "revision":1, "contentHash":sha(&pdf("v1")), "page":2, "quote":"two percent", "body":"Please confirm the measured results."
    })));
    let mut next = upload("release-plan-revised.pdf", &pdf("v2"), &V2);
    next["baseRevision"] = json!(1);
    p.ok(p.post(&format!("/document-reviews/{id}/revisions"), &c.rahul, next));
    let input = json!({"base":p.base,"reviewId":id,"parentId":note["comment"]["id"],
        "author":c.priya,"authorId":p.ok(p.get("/me", &c.priya))["user"]["id"],"teammate":c.rahul,
        "authorEmail":"priya@acme.test","teammateEmail":"rahul@acme.test","password":"correct horse",
        "org":c.w.org,"workspace":c.w.eng});
    rendered_reader_fixture("MINI_P164_REPLY_FIXTURE", "P164 real Portal", input);
}

fn rendered_reader_fixture(fixture_env: &str, filter: &str, input: Value) {
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/reader", "exec", "vitest", "run",
            "test/review-panel.test.tsx", "-t", filter])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env(fixture_env, input.to_string())
        .status().unwrap();
    assert!(status.success(), "rendered Reader fixture failed: {filter}");
}

#[test]
fn a_comment_receipt_distinguishes_identical_earlier_and_unsent_actions() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let (id, _) = share(&p, &c);
    let route = format!("/document-reviews/{id}");
    let make = |request_id: &str| json!({
        "requestId": request_id, "revision": 1, "contentHash": sha(&pdf("v1")),
        "page": 2, "quote": "two percent", "suffix": " after", "body": "Which version measured this?"
    });
    let first_key = "first-fixture-request";
    let new_key = "second-fixture-request";
    let absent_key = "absent-fixture-request";
    let first = p.ok(p.post(&format!("{route}/comments"), &c.priya, make(first_key)));
    let first_id = first["comment"]["id"].as_str().unwrap().to_string();
    assert_eq!(first["requestId"], first_key);
    assert_eq!(first["created"], true);
    let saved_but_reply_lost = p.ok(p.post(&format!("{route}/comments"), &c.priya, make(new_key)));
    let second_id = saved_but_reply_lost["comment"]["id"].as_str().unwrap().to_string();
    assert_ne!(first_id, second_id, "equal text is not the same user action");
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let lookup = |key: &str, token: &str| p.get(&format!("{route}/comment-requests/{key}"), token);
    assert_eq!(p.ok(lookup(first_key, &c.priya))["commentId"], first_id);
    assert_eq!(p.ok(lookup(new_key, &c.priya)), json!({
        "requestId": new_key, "commentId": second_id, "revision": 1, "contentHash": sha(&pdf("v1")), "page": 2
    }));
    for (request, expected_status) in [(new_key, 200), (absent_key, 404)] {
        let response = p.agent.get(format!("{}{route}/comment-requests/{request}", p.base))
            .header("Authorization", format!("Bearer {}", c.priya)).call().unwrap();
        assert_eq!(response.status().as_u16(), expected_status);
        assert_eq!(response.headers().get("Cache-Control").unwrap(), "no-store");
    }
    let missing = lookup(absent_key, &c.priya);
    assert_eq!(missing.0, 404);
    assert_eq!(missing.1["error"]["message"], "Review comment request not found.");
    assert_eq!(lookup(new_key, &c.rahul).0, 404, "a teammate sees the comment, not its private receipt");
    assert_eq!(lookup(new_key, &c.outsider).0, 404, "access is checked at lookup");
    assert_eq!(p.ok(p.get(&route, &c.rahul))["comments"].as_array().unwrap().len(), 2);
    let again = p.ok(p.post(&format!("{route}/comments"), &c.priya, make(new_key)));
    assert_eq!(again["created"], false);
    assert_eq!(again["comment"]["id"], second_id);
    let mut changed = make(new_key);
    changed["body"] = json!("A genuinely different comment");
    let reused = p.post(&format!("{route}/comments"), &c.priya, changed);
    assert_eq!((reused.0, reused.1["error"]["detail"]["code"].as_str()), (409, Some("comment_request_conflict")));
    let invalid = p.post(&format!("{route}/comments"), &c.priya, make("invalid"));
    assert_eq!(invalid.0, 400);

    let visible = p.ok(p.get(&route, &c.rahul));
    assert_eq!(visible["commentReceipts"], 1);
    let notes = visible["comments"].as_array().unwrap();
    assert_eq!(notes.len(), 2);
    assert!(notes.iter().any(|x| x["id"] == first_id) && notes.iter().any(|x| x["id"] == second_id));
    assert!(!visible.to_string().contains(new_key));
    let events = p.ok(p.get(&format!("/orgs/{}/audit?action=document_review.comment&limit=50", c.w.org), &c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(), 2, "lookups and exact retries must not write or audit");
}

#[test]
fn a_reply_receipt_recovers_one_exact_send_to_its_original_thread() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let (id, shared) = share(&p, &c);
    let route = format!("/document-reviews/{id}");
    let parent = |body| {
        p.ok(p.post(&format!("{route}/comments"), &c.rahul, json!({
            "revision":1, "contentHash":sha(&pdf("v1")), "page":2, "body":body
        })))["comment"]["id"].as_str().unwrap().to_string()
    };
    let first = parent("First review thread");
    let other = parent("A different review thread");
    let reply = |target| format!("{route}/comments/{target}/replies");
    let body = "I checked the original figures.";
    // An old reply with identical text must not count as confirmation of a new action.
    let older = p.ok(p.post(&reply(&first), &c.priya, json!({"body":body})));
    assert!(older.get("requestId").is_none());
    let keyed = json!({"body":body, "requestId":"reply-fixture-attempt"});
    let send = p.post(&reply(&first), &c.priya, keyed.clone());
    assert_eq!(send.0, 200, "the reviewed send has an exact request ID");
    let saved = send.1;
    assert_eq!(shared["replyReceipts"], 1);
    assert_eq!(saved["created"], true);
    assert_ne!(older["reply"]["id"], saved["reply"]["id"]);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let lookup = |key: &str| format!("{route}/reply-requests/{key}");
    let check = lookup("reply-fixture-attempt");
    assert_eq!(p.ok(p.get(&check, &c.priya)), json!({
        "requestId":"reply-fixture-attempt", "replyId":saved["reply"]["id"], "commentId":first,
        "revision":1, "contentHash":sha(&pdf("v1")), "page":2
    }));
    let missing = lookup("absent-reply-attempt");
    for (path, token, status) in [
        (check.as_str(), c.priya.as_str(), 200), (check.as_str(), c.rahul.as_str(), 404),
        (check.as_str(), c.outsider.as_str(), 404),
        (missing.as_str(), c.priya.as_str(), 404),
    ] {
        let response = p.agent.get(format!("{}{path}", p.base))
            .header("Authorization", format!("Bearer {token}")).call().unwrap();
        assert_eq!(response.status().as_u16(), status);
        assert_eq!(response.headers().get("Cache-Control").unwrap(), "no-store");
    }
    assert_eq!(p.get(&format!("{route}/comment-requests/reply-fixture-attempt"), &c.priya).0, 404);
    let same = p.ok(p.post(&reply(&first), &c.priya, keyed.clone()));
    assert_eq!(same["created"], false);
    assert_eq!(same["reply"]["id"], saved["reply"]["id"]);
    for (target, input) in [
        (&other, keyed),
        (&first, json!({"body":"Changed after review.", "requestId":"reply-fixture-attempt"})),
    ] {
        let refusal = p.post(&reply(target), &c.priya, input);
        assert_eq!((refusal.0, refusal.1["error"]["detail"]["code"].as_str()), (409, Some("reply_request_conflict")));
    }
    let visible = p.ok(p.get(&route, &c.rahul));
    assert_eq!(note(&visible, &first)["replies"].as_array().unwrap().len(), 2);
    assert_eq!(note(&visible, &other)["replies"], json!([]));
    let events = p.ok(p.get(&format!("/orgs/{}/audit?action=document_review.reply&limit=50", c.w.org), &c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(), 2, "no extra reply or audit for recovery or refusal");
}
