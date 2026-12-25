//! A pending review coverage offer is exact, durable and does not let the invitee close the task.
use crate::common;
use common::*;
use serde_json::json;

#[test]
fn an_offer_is_scoped_to_one_task_and_does_not_transfer_review_authority() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let (other, other_id) = p.join(&c.w.op, &c.w.org, "other@acme.test", "member", &[&c.w.eng]);
    let project = format!("/projects/{}", c.w.project);
    let board = format!("{project}/board");
    let columns = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string();
    p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"), &c.w.op, json!({"values":{
        "columns":columns, "reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":c.rahul_id,"requireExactReview":true}
    }})));
    let workflow = p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"].clone();
    let task = |title: &str| p.ok(p.post(&format!("{project}/tasks"), &c.rahul,
        json!({"title":title,"column":"review"})))["task"]["id"].as_str().unwrap().to_owned();
    let target = task("Review that needs coverage");
    let other_task = task("Review that should be unaffected");
    let path = format!("/tasks/{target}/review-coverage");
    let read = |id: &str, by: &str| p.ok(p.get(&format!("/tasks/{id}"), by))["reviewedRevision"].clone();
    let exact = read(&target, &c.rahul);
    let unchanged = read(&other_task, &c.rahul);
    let offer = |request: &str, to: &str| json!({"requestId":request,"toUserId":to,
        "workflowRevision":workflow,"reviewedTaskRevision":exact});
    let body = offer("offer-id-fixture-1", &priya_id);
    assert_eq!(p.post(&path, &other, body.clone()).0, 403);
    assert!(matches!(p.post(&path, &c.outsider, body.clone()).0, 403 | 404));
    let mut old = body.clone();
    old["reviewedTaskRevision"] = json!("not-current");
    assert_eq!(p.post(&path, &c.rahul, old).0, 409);
    assert_eq!(p.post(&path, &c.rahul, offer("offer-id-fixture-1", &c.rahul_id)).0, 400);

    let created = p.ok(p.post(&path, &c.rahul, body.clone()));
    assert_eq!(created["created"], true);
    let row = created["offer"].clone();
    assert_eq!(row["status"], "offered");
    assert_eq!(row["taskId"], target);
    assert_eq!(row["offeredTo"], priya_id);
    assert!(row.get("reviewedTaskRevision").is_none());
    assert_eq!(p.ok(p.get(&path, &c.priya))["offer"], row);
    assert!(p.ok(p.get(&path, &other))["offer"].is_null());
    assert_eq!(p.post(&path, &c.rahul, offer("offer-id-fixture-1", &other_id)).0, 409);
    assert_eq!(p.post(&path, &c.rahul, offer("offer-id-fixture-2", &other_id)).0, 409);

    let still_no = p.patch(&format!("/tasks/{target}"), &c.priya, json!({
        "column":"done","workflowRevision":workflow,"reviewedRevision":read(&target, &c.priya)
    }));
    assert_eq!(still_no.0, 403, "{:?}", still_no);
    assert_eq!(still_no.1["error"]["detail"]["reason"], "reviewer_required");
    assert_eq!(read(&other_task, &c.rahul), unchanged);
    assert_eq!(p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"], workflow);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&path, &c.priya))["offer"], row);
    let recovered = p.ok(p.post(&path, &c.rahul, body.clone()));
    assert_eq!(recovered, json!({"offer":row,"created":false}));
    let events = p.ok(p.get(&format!("/orgs/{}/audit?action=task.review.coverage.offer&limit=50", c.w.org), &c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(), 1);
    p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"), &c.w.op, json!({"values":{
        "columns":columns, "reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":priya_id,"requireExactReview":true}
    }})));
    assert!(p.ok(p.get(&path, &c.priya))["offer"].is_null());
    let invalidated = p.ok(p.post(&path, &c.rahul, body));
    assert_eq!(invalidated["created"], false);
    assert_eq!(invalidated["offer"]["id"], row["id"]);
    assert_eq!(invalidated["offer"]["status"], "invalidated");
}

#[test]
fn decline_and_withdraw_target_one_offer_and_recover_without_changing_the_task() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let (other, _) = p.join(&c.w.op, &c.w.org, "unrelated@acme.test", "member", &[&c.w.eng]);
    let project = format!("/projects/{}", c.w.project);
    let board = format!("{project}/board");
    let columns = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string();
    p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"), &c.w.op, json!({"values":{
        "columns":columns, "reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":c.rahul_id,"requireExactReview":true}
    }})));
    let workflow = p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"].clone();
    let task = |title: &str| p.ok(p.post(&format!("{project}/tasks"), &c.rahul,
        json!({"title":title,"column":"review"})))["task"]["id"].as_str().unwrap().to_owned();
    let id = task("One review");
    let neighboring = task("Unrelated review");
    let task_path = format!("/tasks/{id}");
    let path = format!("{task_path}/review-coverage");
    let exact = p.ok(p.get(&task_path, &c.rahul))["reviewedRevision"].clone();
    let send = |request: &str| p.ok(p.post(&path, &c.rahul, json!({"requestId":request,"toUserId":priya_id,
        "workflowRevision":workflow,"reviewedTaskRevision":exact})))["offer"]["id"].as_str().unwrap().to_owned();
    let first = send("coverage-disposition-1");
    let first_path = format!("{path}/{first}");
    let decide = |path: &str, token: &str, decision: &str| p.post(&format!("{path}/decision"), token, json!({"decision":decision}));
    assert_eq!(p.get(&first_path, &other).0, 404);
    assert_eq!(p.get(&format!("/tasks/{neighboring}/review-coverage/{first}"), &c.rahul).0, 404);
    assert_eq!(p.get(&first_path, &c.outsider).0, 404);
    assert_eq!(decide(&first_path, &c.rahul, "decline").0, 403);
    assert_eq!(decide(&first_path, &c.priya, "withdraw").0, 403);
    assert_eq!(p.ok(decide(&first_path, &c.priya, "decline"))["changed"], true);
    assert_eq!(p.ok(decide(&first_path, &c.priya, "decline"))["changed"], false);
    assert_eq!(decide(&first_path, &c.rahul, "withdraw").0, 409);

    let second = send("coverage-disposition-2");
    let second_path = format!("{path}/{second}");
    assert_ne!(first, second);
    assert_eq!(p.ok(p.get(&path, &c.priya))["offer"]["id"], second);
    // The first reply can be lost, followed by a decline and a different active offer on the same task.
    let first_receipt = format!("{path}/requests/coverage-disposition-1");
    let recovered = p.ok(p.get(&first_receipt, &c.rahul));
    assert_eq!(recovered["requestId"], "coverage-disposition-1");
    assert_eq!(recovered["reviewedTaskRevision"], exact);
    assert_eq!(recovered["offer"]["id"], first);
    assert_eq!(recovered["offer"]["status"], "declined");
    assert_eq!(p.get(&first_receipt, &c.priya).0, 404);
    assert_eq!(p.get(&first_receipt, &c.w.op).0, 404);
    assert_eq!(p.get(&first_receipt, &c.outsider).0, 404);
    assert_eq!(p.get(&format!("{path}/requests/coverage-never-sent"), &c.rahul).0, 404);
    assert_eq!(p.get(&format!("/tasks/{neighboring}/review-coverage/requests/coverage-disposition-1"), &c.rahul).0, 404);
    let active = p.ok(p.get(&path, &c.priya));
    assert_eq!(active["offer"]["id"], second);
    assert!(active["offer"].get("requestId").is_none());
    assert!(active["offer"].get("reviewedTaskRevision").is_none());
    assert_eq!(p.ok(decide(&second_path, &c.rahul, "withdraw"))["changed"], true);
    assert_eq!(decide(&second_path, &c.priya, "decline").0, 409);
    assert!(p.ok(p.get(&path, &c.priya))["offer"].is_null());
    assert_eq!(p.ok(p.get(&task_path, &c.rahul))["reviewedRevision"], exact);
    assert_eq!(p.ok(p.get(&task_path, &c.rahul))["task"]["column"], "review");
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&first_path, &c.priya))["offer"]["status"], "declined");
    assert_eq!(p.ok(p.get(&second_path, &c.rahul))["offer"]["status"], "withdrawn");
    assert_eq!(p.ok(p.get(&first_receipt, &c.rahul)), recovered);
    assert_eq!(p.ok(p.get(&format!("{path}/requests/coverage-disposition-2"), &c.rahul))["offer"]["status"], "withdrawn");
    for action in ["offer", "decline", "withdraw"] {
        let events = p.ok(p.get(&format!("/orgs/{}/audit?action=task.review.coverage.{action}&limit=50", c.w.org), &c.w.op));
        assert_eq!(events["audit"].as_array().unwrap().len(), if action == "offer" { 2 } else { 1 });
    }
}

#[test]
fn accepted_coverage_binds_only_one_task_and_expiry_requires_a_new_review() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let board = format!("{project}/board");
    let columns = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let priya = p.ok(p.get("/me", &c.priya))["user"]["id"].clone();
    p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"), &c.w.op, json!({"values":{
        "columns":columns, "reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":c.rahul_id,"requireExactReview":true}
    }})));
    let workflow = p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"].clone();
    let make_task = |title: &str| {
        let task = p.ok(p.post(&format!("{project}/tasks"), &c.rahul, json!({"title":title,"column":"review"})));
        format!("/tasks/{}", task["task"]["id"].as_str().unwrap())
    };
    // Keep this card ahead of the covered one. Existing column compaction can change
    // the displayed order number of cards below a completed task (not coverage itself).
    let neighbor = make_task("Review without coverage");
    let task = make_task("Review with coverage");
    let read = |path: &str, who: &str| p.ok(p.get(path, who))["reviewedRevision"].clone();
    let completion = |who: &str| {
        let view = p.ok(p.get(&task, who));
        let proof = view["completionReviewedRevision"].clone();
        assert!(proof.as_str().is_some_and(|s| s.len() == 64));
        assert_ne!(proof, view["reviewedRevision"]);
        proof
    };
    let old_owner_completion = completion(&c.rahul);
    let old_owner = read(&task, &c.rahul);
    let old_recipient = read(&task, &c.priya);
    let neighbor_rev = read(&neighbor, &c.rahul);
    let offer_path = format!("{task}/review-coverage");
    let offer = |request: &str, revision: &serde_json::Value| {
        p.ok(p.post(&offer_path, &c.rahul, json!({"requestId":request, "toUserId":priya,
            "workflowRevision":workflow,"reviewedTaskRevision":revision})))["offer"]["id"].as_str().unwrap().to_owned()
    };
    let done = |path: &str, who: &str, rev: &serde_json::Value| p.patch(path, who, json!({
        "column":"done","workflowRevision":workflow,"reviewedRevision":rev
    }));
    let first = offer("acceptance-fixture-1", &old_owner);
    assert_eq!(p.post(&format!("{offer_path}/{first}/decision"), &c.priya, json!({"decision":"accept"})).0, 400);
    let accept = |id: &str, who: &str, revision: &serde_json::Value| p.post(
        &format!("{offer_path}/{id}/accept"), who, json!({"reviewedTaskRevision":revision}));
    assert_eq!(accept(&first, &c.rahul, &old_owner).0, 403);
    assert_eq!(accept(&first, &c.w.op, &old_owner).0, 403);
    assert_eq!(accept(&first, &c.priya, &old_owner).0, 409);
    assert_eq!(accept(&first, &c.priya, &json!("not-a-review")).0, 400);
    let first_results = std::thread::scope(|threads| {
        let left = threads.spawn(|| p.ok(accept(&first, &c.priya, &old_recipient)));
        let right = threads.spawn(|| p.ok(accept(&first, &c.priya, &old_recipient)));
        [left.join().unwrap(), right.join().unwrap()]
    });
    assert_eq!(first_results.iter().filter(|r| r["changed"] == true).count(), 1);
    assert!(first_results.iter().all(|r| r["offer"]["status"] == "accepted"));
    assert!(first_results[0]["offer"].get("acceptedTaskRevision").is_none());
    assert_eq!(p.ok(p.get(&task, &c.priya))["task"]["column"], "review");
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    let authority = |path: &str, actor: &str| p.ok(p.get(path, actor))["completionAuthority"].clone();
    assert_eq!(authority(&task, &c.priya), json!({"workflowRevision":workflow,"canComplete":true}));
    assert_eq!(authority(&task, &c.rahul), json!({"workflowRevision":workflow,"canComplete":false}));
    assert_eq!(authority(&neighbor, &c.rahul)["canComplete"], true);
    assert_eq!(authority(&neighbor, &c.priya)["canComplete"], false);
    let initial_backup = read(&task, &c.priya);
    let first_coverage_completion = completion(&c.priya);
    assert_ne!(old_recipient, initial_backup);
    assert_eq!(done(&task, &c.priya, &old_recipient).0, 409);
    assert_eq!(done(&task, &c.rahul, &read(&task, &c.rahul)).0, 403);
    assert_eq!(read(&neighbor, &c.rahul), neighbor_rev);
    assert_eq!(done(&neighbor, &c.priya, &read(&neighbor, &c.priya)).0, 403);
    assert_eq!(db.execute("UPDATE task_review_coverage SET expires_at=0 WHERE id=?1", [&first]).unwrap(), 1);

    assert_eq!(authority(&task, &c.rahul)["canComplete"], true);
    assert_eq!(authority(&task, &c.priya)["canComplete"], false);
    let after_expiry = read(&task, &c.rahul);
    assert_ne!(after_expiry, old_owner);
    assert_eq!(done(&task, &c.rahul, &old_owner).0, 409);
    assert_eq!(done(&task, &c.rahul, &old_owner_completion).0, 409);
    assert_eq!(done(&task, &c.priya, &initial_backup).0, 409);
    let stale_coverage = done(&task, &c.priya, &first_coverage_completion);
    assert_eq!(stale_coverage.0, 409);
    assert_eq!(stale_coverage.1["error"]["detail"]["reason"], "reviewed_task_changed");
    assert_eq!(done(&task, &c.priya, &read(&task, &c.priya)).0, 403);
    let second = offer("acceptance-fixture-2", &after_expiry);
    assert_eq!(p.ok(accept(&first, &c.priya, &old_recipient))["offer"]["status"], "expired");
    let second_recipient = read(&task, &c.priya);
    assert_eq!(p.ok(accept(&second, &c.priya, &second_recipient))["changed"], true);
    assert_eq!(done(&task, &c.priya, &initial_backup).0, 409);
    let stale_coverage = done(&task, &c.priya, &first_coverage_completion);
    assert_eq!(stale_coverage.0, 409);
    assert_eq!(stale_coverage.1["error"]["detail"]["reason"], "reviewed_task_changed");

    let before_edit = completion(&c.priya);
    assert_eq!(done(&task, &c.w.op, &read(&task, &c.w.op)).0, 403);
    p.ok(p.patch(&task, &c.rahul, json!({"notes":"New content to review"})));
    assert_eq!(done(&task, &c.priya, &before_edit).0, 409);
    let latest = completion(&c.priya);
    assert_eq!(done(&task, &c.priya, &latest).0, 200);
    assert_eq!(p.ok(p.get(&format!("{offer_path}/{second}"), &c.priya))["offer"]["status"], "completed");
    assert_eq!(p.ok(accept(&second, &c.priya, &second_recipient))["changed"], false);
    assert_eq!(p.ok(accept(&second, &c.priya, &second_recipient))["offer"]["status"], "completed");
    assert_eq!(accept(&second, &c.priya, &latest).0, 409);
    let events = p.ok(p.get(&format!("/orgs/{}/audit?action=task.review.coverage.accept&limit=50", c.w.org), &c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(), 2);
    let receipt = format!("{task}/completion-receipt?taskRevision={}&workflowRevision={}",
        latest.as_str().unwrap(), workflow.as_str().unwrap());
    assert!(p.ok(p.get(&receipt, &c.priya))["receipt"]["recordedAt"].is_i64());
    assert!(p.ok(p.get(&receipt, &c.rahul))["receipt"].is_null());
    assert_eq!(read(&neighbor, &c.rahul), neighbor_rev);
    assert_eq!(p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"], workflow);
    drop(db);
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    let restarted = p.ok(p.post(&format!("{offer_path}/{second}/accept"), &c.priya,
        json!({"reviewedTaskRevision":second_recipient})));
    assert_eq!(restarted["changed"], false);
    assert_eq!(restarted["offer"]["status"], "completed");
    assert!(p.ok(p.get(&receipt, &c.priya))["receipt"]["recordedAt"].is_i64());
}

#[test]
fn withdrawing_or_losing_access_ends_coverage_without_revival_after_regrant() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let board = format!("{project}/board");
    let members = format!("{project}/members");
    let columns = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"), &c.w.op, json!({"values":{
        "columns":columns, "reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":c.rahul_id,"requireExactReview":true}
    }})));
    let workflow = p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"].clone();
    let task = |title: &str| {
        let r = p.ok(p.post(&format!("{project}/tasks"), &c.rahul, json!({"title":title,"column":"review"})));
        format!("/tasks/{}", r["task"]["id"].as_str().unwrap())
    };
    let first = task("Manually withdrawn");
    let second = task("Downgraded to read-only");
    let third = task("Loses all project access");
    let read = |path: &str, who: &str| p.ok(p.get(path, who))["reviewedRevision"].clone();
    let accept_offer = |path: &str, request: &str| {
        let offers = format!("{path}/review-coverage");
        let response = p.ok(p.post(&offers, &c.rahul, json!({
            "requestId":request,"toUserId":priya_id,"workflowRevision":workflow,
            "reviewedTaskRevision":read(path, &c.rahul)
        })));
        let offer = format!("{offers}/{}", response["offer"]["id"].as_str().unwrap());
        assert_eq!(p.ok(p.post(&format!("{offer}/accept"), &c.priya,
            json!({"reviewedTaskRevision":read(path, &c.priya)})))["changed"], true);
        offer
    };
    let status = |path: &str| p.ok(p.get(path, &c.rahul))["offer"]["status"].clone();
    let done = |path: &str, who: &str, rev: &serde_json::Value| p.patch(path, who, json!({
        "column":"done","workflowRevision":workflow,"reviewedRevision":rev
    }));

    let before_offer = read(&first, &c.rahul);
    let exact = accept_offer(&first, "access-fixture-withdraw");
    let backup = read(&first, &c.priya);
    let decision = format!("{exact}/decision");
    assert_eq!(p.post(&decision, &c.priya, json!({"decision":"decline"})).0, 409);
    assert_eq!(p.ok(p.post(&decision, &c.rahul, json!({"decision":"withdraw"})))["changed"], true);
    assert_eq!(p.ok(p.post(&decision, &c.rahul, json!({"decision":"withdraw"})))["changed"], false);
    assert_eq!(status(&exact), "withdrawn");
    assert_eq!(done(&first, &c.rahul, &before_offer).0, 409);
    assert_eq!(done(&first, &c.priya, &backup).0, 409);
    assert_eq!(done(&first, &c.priya, &read(&first, &c.priya)).0, 403);

    let role = |role: &str| p.ok(p.post(&members, &c.w.op, json!({"userId":priya_id,"role":role})));
    let second_offer = accept_offer(&second, "access-fixture-downgrade");
    let previous = read(&second, &c.priya);
    role("viewer");
    assert_eq!(status(&second_offer), "accepted", "workspace admin still allows editing");
    p.ok(p.post(&format!("/workspaces/{}/members", c.w.eng), &c.w.op, json!({"userId":priya_id,"role":"member"})));
    assert_eq!(status(&second_offer), "withdrawn");
    role("member");
    assert_eq!(status(&second_offer), "withdrawn");
    assert_eq!(p.post(&format!("{second_offer}/accept"), &c.priya,
        json!({"reviewedTaskRevision":read(&second, &c.priya)})).0, 409);
    assert_eq!(done(&second, &c.priya, &previous).0, 409);
    assert_eq!(done(&second, &c.priya, &read(&second, &c.priya)).0, 403);

    let third_offer = accept_offer(&third, "access-fixture-replacement");
    let workspace_member = format!("/workspaces/{}/members/{}", c.w.eng, priya_id);
    p.ok(p.delete(&workspace_member, &c.w.op));
    assert_eq!(status(&third_offer), "accepted", "direct project membership still allows editing");
    p.ok(p.put(&members, &c.w.op, json!({"members":[{"userId":priya_id,"role":"member"}]})));
    assert_eq!(status(&third_offer), "accepted", "an unchanged bulk member is not momentarily revoked");
    p.ok(p.put(&members, &c.w.op, json!({"members":[]})));
    assert_eq!(p.get(&third_offer, &c.priya).0, 404);
    assert_eq!(status(&third_offer), "withdrawn");
    role("member");
    assert_eq!(status(&third_offer), "withdrawn");
    assert_eq!(done(&third, &c.priya, &read(&third, &c.priya)).0, 403);

    let fourth = task("Loses organisation write access");
    let fourth_offer = accept_offer(&fourth, "access-fixture-org-role");
    let org_member = format!("/orgs/{}/members/{priya_id}", c.w.org);
    p.ok(p.patch(&org_member, &c.w.op, json!({"role":"guest"})));
    assert_eq!(status(&fourth_offer), "withdrawn");
    p.ok(p.patch(&org_member, &c.w.op, json!({"role":"member"})));
    assert_eq!(status(&fourth_offer), "withdrawn");
    assert_eq!(done(&fourth, &c.priya, &read(&fourth, &c.priya)).0, 403);

    let audit = |action: &str| {
        p.ok(p.get(&format!("/orgs/{}/audit?action={action}&limit=50", c.w.org), &c.w.op))["audit"]
            .as_array().unwrap().len()
    };
    assert_eq!(audit("task.review.coverage.withdraw"), 1);
    assert_eq!(audit("task.review.coverage.access_ended"), 3);
    assert_eq!(p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"], workflow);
}

#[test]
fn acceptance_requires_a_current_offer_and_both_teammates_current_task_views() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let board = format!("{project}/board");
    let columns = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let priya = p.ok(p.get("/me", &c.priya))["user"]["id"].clone();
    let policy = |reviewer: &serde_json::Value| {
        p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"), &c.w.op, json!({"values":{
            "columns":columns, "reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":reviewer,"requireExactReview":true}
        }})));
    };
    policy(&json!(c.rahul_id));
    let workflow = p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"].clone();
    let task = |title: &str| {
        let r = p.ok(p.post(&format!("{project}/tasks"), &c.rahul, json!({"title":title,"column":"review"})));
        format!("/tasks/{}", r["task"]["id"].as_str().unwrap())
    };
    let read = |path: &str, who: &str| p.ok(p.get(path, who))["reviewedRevision"].clone();
    let issue = |path: &str, request: &str, who: &str| {
        let offers = format!("{path}/review-coverage");
        let r = p.ok(p.post(&offers, who, json!({
            "requestId":request,"toUserId":priya,"workflowRevision":workflow,"reviewedTaskRevision":read(path, who)
        })));
        format!("{offers}/{}", r["offer"]["id"].as_str().unwrap())
    };
    let accept = |offer: &str, path: &str| {
        p.post(&format!("{offer}/accept"), &c.priya, json!({"reviewedTaskRevision":read(path, &c.priya)}))
    };

    let edited = task("Sender reviewed an earlier task");
    let stale = issue(&edited, "offer-before-task-edit", &c.rahul);
    p.ok(p.patch(&edited, &c.rahul, json!({"notes":"Different since sender approved"})));
    assert_eq!(accept(&stale, &edited).0, 409, "even the recipient's fresh view cannot repair the sender's stale offer");
    p.ok(p.post(&format!("{stale}/decision"), &c.rahul, json!({"decision":"withdraw"})));
    assert_eq!(accept(&stale, &edited).0, 409);

    let declined = task("Already declined");
    let declined_offer = issue(&declined, "offer-before-decline", &c.rahul);
    p.ok(p.post(&format!("{declined_offer}/decision"), &c.priya, json!({"decision":"decline"})));
    assert_eq!(accept(&declined_offer, &declined).0, 409);

    let manager_task = task("Issued by a project manager");
    let (manager, manager_id) = p.join(&c.w.op, &c.w.org, "teamlead@acme.test", "member", &[&c.w.eng]);
    let member_role = |role: &str| {
        p.ok(p.post(&format!("{project}/members"), &c.w.op, json!({"userId":manager_id,"role":role})));
    };
    member_role("manager");
    let manager_offer = issue(&manager_task, "offer-before-manager-loss", &manager);
    member_role("member");
    assert_eq!(accept(&manager_offer, &manager_task).0, 409);

    let policy_task = task("Review policy changed");
    let policy_offer = issue(&policy_task, "offer-before-policy-edit", &c.rahul);
    policy(&priya);
    assert_eq!(accept(&policy_offer, &policy_task).0, 409);
    let events = p.ok(p.get(&format!("/orgs/{}/audit?action=task.review.coverage.accept&limit=50", c.w.org), &c.w.op));
    assert!(events["audit"].as_array().unwrap().is_empty());
}

/// With MINI_P104_HOST set to a provider-disabled fixture bundling Teamboard, run
/// coverage recovery across that real host's normal exit and persisted-profile reopen.
#[test]
#[ignore = "requires a provider-disabled Mini fixture with Teamboard and offline Teamboard test dependencies"]
fn rendered_offer_receipt_after_host_restart() {
    assert!(std::env::var_os("MINI_P104_HOST").is_some(), "supply a disposable Mini fixture binary");
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let board = format!("{project}/board");
    let columns = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"), &c.w.op, json!({"values":{
        "columns":columns, "reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":c.rahul_id,"requireExactReview":true}
    }})));
    let workflow = p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"].clone();
    let task = p.ok(p.post(&format!("{project}/tasks"), &c.rahul,
        json!({"title":"Review the synthetic release","notes":"Text stays out of the fixture receipt.","column":"review"})))["task"].clone();
    let id = task["id"].as_str().unwrap();
    let backup = p.ok(p.get("/me", &c.priya))["user"]["id"].clone();
    let input = json!({"base":p.base,"backup":backup,"token":c.priya,"leadId":c.rahul_id,
        "leadToken":c.rahul,"leadEmail":"rahul@acme.test","leadPassword":"correct horse","org":c.w.org,"workspace":c.w.eng,
        "task":task,"workflow":workflow});
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/teamboard", "exec", "vitest", "run",
            "test/review-coverage.test.tsx", "-t", "P104 real lost reply"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("P93_FIXTURE", input.to_string())
        .status()
        .unwrap();
    assert!(status.success(), "Teamboard host-restart rehearsal failed");
    assert_eq!(p.ok(p.get(&format!("/tasks/{id}/review-coverage"), &c.priya))["offer"]["status"], "offered");
    let events = p.ok(p.get(&format!("/orgs/{}/audit?action=task.review.coverage.offer&limit=10", c.w.org), &c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(), 2);
}
