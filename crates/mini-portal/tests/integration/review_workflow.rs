//! A project review workflow is enforced in Portal, not only in the board view.
use crate::common;
use common::*;
use serde_json::{json, Value};

#[test]
fn the_review_gate_and_done_identity_follow_the_current_project_configuration() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let cfg = format!("{project}/apps/dev.mini.teamboard/config");
    let board = format!("{project}/board");
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string();
    let cols = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let input = |reviewer: &str| json!({"values": {"reviewWorkflow": {"reviewColumn": "review", "doneColumn": "done", "reviewerId": reviewer}, "columns": cols}});
    assert_eq!(p.put(&cfg, &c.rahul, input(&priya_id)).0, 403);
    p.ok(p.put(&cfg, &c.w.op, input(&priya_id)));
    let revision = || p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"].as_str().unwrap().to_string();
    let old = revision();
    // Ancestor template resets must retain the pinned project setup, even before a board row exists.
    p.ok(p.post(&format!("/orgs/{}/board-templates/software/apply", c.w.org), &c.w.op,
        json!({"level": "org", "resetBelow": true})));
    assert_eq!(revision(), old);
    assert_eq!(p.ok(p.get(&board, &c.rahul))["board"]["columns"], cols);
    let milestone = p.ok(p.post(&format!("{project}/milestones"), &c.w.op, json!({"title": "Release"})))["milestone"]["id"].as_str().unwrap().to_string();
    let make = |title: &str, column: &str, ms: Option<&str>| p.ok(p.post(&format!("{project}/tasks"), &c.rahul, json!({"title": title, "column": column, "milestoneId": ms})))["task"]["id"].as_str().unwrap().to_string();
    let card = make("Reviewed task", "todo", Some(&milestone));
    let neighbor = make("Neighbor still in review", "review", Some(&milestone));
    let task = |id: &str| -> Value { p.ok(p.get(&format!("/tasks/{id}"), &c.rahul))["task"].clone() };
    let moved = |id: &str, by: &str, col: &str, rev: &str| p.post(&format!("/tasks/{id}/move"), by, json!({"column": col, "workflowRevision": rev}));
    let reason = |r: Resp, code, reason| { assert_eq!(r.0, code, "{}", r.1); assert_eq!(r.1["error"]["detail"]["reason"], reason, "{}", r.1); };
    reason(p.post(&format!("{project}/tasks"), &c.priya, json!({"title": "Skip", "column": "done"})), 409, "review_required");
    reason(moved(&card, &c.priya, "done", &old), 409, "review_required");
    assert_eq!(task(&card)["column"], "todo");
    p.ok(moved(&card, &c.rahul, "review", &old));
    reason(moved(&card, &c.rahul, "done", &old), 403, "reviewer_required");
    reason(p.patch(&format!("/tasks/{card}"), &c.priya, json!({"column": "done", "workflowRevision": old, "via": "Agent"})), 403, "via_cannot_finish");
    p.ok(p.put(&cfg, &c.w.op, input(&c.rahul_id)));
    let current = revision();
    assert_ne!(old, current);
    reason(p.patch(&format!("/tasks/{card}"), &c.rahul,
        json!({"column": "done", "notes": "should not apply", "workflowRevision": old})), 409, "stale_workflow");
    assert_eq!(task(&card)["notes"], "");
    assert_eq!(task(&card)["column"], "review");
    let done_count = || p.ok(p.get(&format!("{project}/milestones"), &c.rahul))["milestones"][0]["doneTasks"].clone();
    assert_eq!(done_count(), 0);
    let read_for_completion = || p.ok(p.get(&format!("/tasks/{card}"), &c.rahul))["reviewedRevision"].clone();
    let seen = read_for_completion();
    p.ok(p.patch(&format!("/tasks/{card}"), &c.priya, json!({"notes":"Release checklist changed after the reviewer opened this."})));
    let finish = |binding: Value| p.post(&format!("/tasks/{card}/move"), &c.rahul,
        json!({"column":"done","workflowRevision":current,"reviewedRevision":binding}));
    reason(finish(seen), 409, "reviewed_task_changed");
    assert_eq!(task(&card)["column"], "review");
    assert_eq!(task(&card)["notes"], "Release checklist changed after the reviewer opened this.");
    assert_eq!(done_count(), 0);
    let hooks = format!("/orgs/{}/webhooks", c.w.org);
    let hook = p.ok(p.post(&hooks, &c.w.op, json!({"url":"https://receiver.invalid/fixture","events":["*"]})));
    let hook_id = hook["webhook"]["id"].as_str().unwrap();
    let reread = read_for_completion();
    p.ok(p.patch(&format!("/tasks/{card}"), &c.rahul,
        json!({"column":"done","workflowRevision":current,"reviewedRevision":reread})));
    reason(finish(reread.clone()), 409, "reviewed_task_changed");
    assert_eq!(done_count(), 1);
    let waiting_a = make("Depends on reviewed", "todo", None);
    let waiting_b = make("Depends on neighbor", "todo", None);
    for (id, blocker) in [(&waiting_a, &card), (&waiting_b, &neighbor)] {
        p.ok(p.post(&format!("/tasks/{id}/dependencies"), &c.rahul, json!({"dependsOnTaskId": blocker})));
    }
    p.ok(p.put(&cfg, &c.w.op, json!({"values":{"columns":[
        {"id":"todo","name":"To do"},{"id":"doing","name":"Doing"},
        {"id":"done","name":"Shipped"},{"id":"review","name":"Ready to check"}
    ]}})));
    assert_eq!(done_count(), 1);
    for (id, completed, blocker) in [(waiting_a, true, card.clone()), (waiting_b, false, neighbor)] {
        let state = task(&id);
        assert_eq!(state["blockedBy"][0]["id"], blocker);
        assert_eq!(state["blockedBy"][0]["done"], completed);
    }
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=task.move&limit=50", c.w.org), &c.w.op));
    let finishes: Vec<_> = audit["audit"].as_array().unwrap().iter().filter(|r| r["targetId"] == card && r["detail"]["to"] == "Done").collect();
    assert_eq!(finishes.len(), 1);
    assert_eq!(finishes[0]["actorUserId"], c.rahul_id);

    let audit_route = format!("/orgs/{}/audit?action=task.review.complete", c.w.org);
    let legacy = make("Completion from an older client", "review", None);
    p.ok(moved(&legacy, &c.rahul, "done", &revision()));
    let review_and_edit = make("Edited while closing", "review", None);
    let review_and_edit_route = format!("/tasks/{review_and_edit}");
    let before_edit = p.ok(p.get(&review_and_edit_route, &c.rahul))["reviewedRevision"].clone();
    p.ok(p.patch(&review_and_edit_route, &c.rahul,
        json!({"column":"done","notes":"Changed in the same write","reviewedRevision":before_edit,"workflowRevision":revision()})));
    assert_eq!(p.get(&audit_route, &c.priya).0, 403);
    let events = p.ok(p.get(&format!("/orgs/{}/events?since=0&limit=500", c.w.org), &c.priya));
    let events = events["events"].as_array().unwrap();
    assert!(events.iter().any(|e| e["type"] == "task.moved" && e["target"]["id"] == card));
    assert!(!events.iter().any(|e| e["type"] == "task.review.complete" || e["data"].to_string().contains(reread.as_str().unwrap())));

    let deliveries = p.ok(p.get(&format!("{hooks}/{hook_id}/deliveries"), &c.w.op));
    let deliveries = deliveries["deliveries"].as_array().unwrap();
    assert!(deliveries.iter().any(|d| d["eventAction"] == "task.moved" && d["payload"]["targetId"] == card));
    assert!(!deliveries.iter().any(|d| d["eventAction"] == "task.review.complete" || d["payload"].to_string().contains(reread.as_str().unwrap())));

    let receipts = p.ok(p.get(&audit_route, &c.w.op));
    let receipts = receipts["audit"].as_array().unwrap();
    assert_eq!(receipts.len(), 1, "only the fresh reviewed move gets a record");
    assert_eq!(receipts[0]["targetId"], card);
    assert_eq!(receipts[0]["actorUserId"], c.rahul_id);
    assert_eq!(receipts[0]["detail"], json!({"taskRevision":reread,"workflowRevision":current,
        "workspaceId":c.w.eng,"projectId":c.w.project,"outcome":"completed"}));
    drop(p);
    let reopened = start_at(dir.path(), false, vec![]);
    assert_eq!(reopened.ok(reopened.get(&audit_route, &c.w.op))["audit"], json!(receipts));
}

#[test]
fn receipt_checks_distinguish_my_recorded_review_from_someone_elses_close() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let board = format!("{project}/board");
    let cols = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let priya = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let reviewer = |user_id: &str| {
        p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"), &c.w.op,
            json!({"values":{"columns":cols,"reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":user_id}}})));
        p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"].as_str().unwrap().to_owned()
    };
    let make = |title: &str| {
        let ms = p.ok(p.post(&format!("{project}/milestones"), &c.w.op, json!({"title":title})))["milestone"]["id"].as_str().unwrap().to_owned();
        let card = p.ok(p.post(&format!("{project}/tasks"), &c.rahul, json!({
            "title":title,"notes":"Same checklist throughout","column":"review","milestoneId":ms
        })))["task"]["id"].as_str().unwrap().to_owned();
        (card, ms)
    };
    let preview = |id: &str, by: &str| p.ok(p.get(&format!("/tasks/{id}"), by))["reviewedRevision"].as_str().unwrap().to_owned();
    let lookup = |id: &str, task_rev: &str, wf_rev: &str|
        format!("/tasks/{id}/completion-receipt?taskRevision={task_rev}&workflowRevision={wf_rev}");
    let finish = |id: &str, by: &str, task_rev: &str, wf_rev: &str|
        p.patch(&format!("/tasks/{id}"), by, json!({"column":"done","workflowRevision":wf_rev,"reviewedRevision":task_rev}));
    let a_workflow = reviewer(&c.rahul_id);
    let (accepted, accepted_ms) = make("A's accepted review");
    let (other, other_ms) = make("B finishes it instead");
    let a_accepted = preview(&accepted, &c.rahul);
    let a_missed = preview(&other, &c.rahul);
    let accepted_receipt = lookup(&accepted, &a_accepted, &a_workflow);
    let missed_receipt = lookup(&other, &a_missed, &a_workflow);
    assert_eq!(p.ok(p.get(&accepted_receipt, &c.rahul)), json!({"column":"review","receipt":null}));

    // The simulated client ignores A's accepted reply. In the second history A cancels before submitting.
    assert_eq!(finish(&accepted, &c.rahul, &a_accepted, &a_workflow).0, 200);
    let b_workflow = reviewer(&priya);
    let b_reviewed = preview(&other, &c.priya);
    assert_ne!(b_reviewed, a_missed, "the same saved task has a different reviewer binding");
    assert_eq!(finish(&other, &c.priya, &b_reviewed, &b_workflow).0, 200);
    let b_receipt = lookup(&other, &b_reviewed, &b_workflow);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let confirmed = p.ok(p.get(&accepted_receipt, &c.rahul));
    assert_eq!(confirmed["column"], "done");
    assert!(confirmed["receipt"]["recordedAt"].as_i64().is_some());
    assert_eq!(p.ok(p.get(&missed_receipt, &c.rahul)), json!({"column":"done","receipt":null}));
    assert!(p.ok(p.get(&b_receipt, &c.priya))["receipt"]["recordedAt"].as_i64().is_some());
    for (route, token) in [(&b_receipt, &c.rahul), (&accepted_receipt, &c.priya)] {
        assert_eq!(p.ok(p.get(route, token)), json!({"column":"done","receipt":null}));
    }
    assert_eq!(p.ok(p.get(&lookup(&accepted, &a_accepted, &b_workflow), &c.rahul))["receipt"], Value::Null);
    assert_eq!(p.ok(p.get(&lookup(&other, &a_accepted, &a_workflow), &c.rahul))["receipt"], Value::Null);
    assert_eq!(p.get(&lookup(&accepted, "invalid", &a_workflow), &c.rahul).0, 400);
    assert_eq!(p.get(&accepted_receipt, &c.outsider).0, 404);
    let all = p.ok(p.get(&format!("{project}/milestones"), &c.rahul));
    for ms in [accepted_ms, other_ms] {
        assert_eq!(all["milestones"].as_array().unwrap().iter().find(|m| m["id"] == ms).unwrap()["doneTasks"], 1);
    }
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=task.review.complete", c.w.org), &c.w.op));
    for id in [accepted, other] {
        assert_eq!(audit["audit"].as_array().unwrap().iter().filter(|r| r["targetId"] == id).count(), 1);
    }
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", c.w.eng, c.rahul_id), &c.w.op));
    assert_eq!(p.get(&accepted_receipt, &c.rahul).0, 404, "a former task reader cannot recover a receipt");
}

#[test]
fn exact_completion_is_opt_in_and_legacy_configuration_does_not_disable_it() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let board = format!("{project}/board");
    let cfg = format!("{project}/apps/dev.mini.teamboard/config");
    let cols = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let fresh = p.ok(p.get(&board, &c.rahul));
    assert_eq!(fresh["board"]["exactReviewVersion"], 1);
    assert!(fresh["board"]["reviewWorkflow"].is_null());
    let read_rule = || p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"].clone();
    let settings = |require: Option<bool>| {
        let mut rule = json!({"reviewColumn":"review", "doneColumn":"done", "reviewerId":c.rahul_id});
        if let Some(on) = require { rule["requireExactReview"] = json!(on); }
        json!({"values":{"columns":cols,"reviewWorkflow":rule}})
    };
    let ms = p.ok(p.post(&format!("{project}/milestones"), &c.w.op, json!({"title":"Ship"})))["milestone"]["id"].clone();
    let create = |title, milestone: Value| {
        let task = p.ok(p.post(&format!("{project}/tasks"), &c.priya,
            json!({"title":title,"notes":"Initial checklist","column":"review","milestoneId":milestone})));
        format!("/tasks/{}", task["task"]["id"].as_str().unwrap())
    };
    let reason = |r: Resp, code, reason| {
        assert_eq!(r.0, code, "{}", r.1);
        assert_eq!(r.1["error"]["detail"]["reason"], reason);
    };

    p.ok(p.put(&cfg, &c.w.op, settings(None)));
    let old = read_rule()["revision"].clone();
    let legacy = create("Legacy", Value::Null);
    p.ok(p.post(&format!("{legacy}/move"), &c.rahul, json!({"column":"done", "workflowRevision":old})));
    let current_task = create("Exact", ms);
    let follow = || p.ok(p.get(&current_task, &c.rahul));
    let before = follow()["reviewedRevision"].clone();
    assert_eq!(p.put(&cfg, &c.rahul, settings(Some(true))).0, 403);
    p.ok(p.put(&cfg, &c.w.op, settings(Some(true))));
    let new = read_rule();
    assert_eq!(new["requireExactReview"], true);
    assert_ne!(new["revision"], old);
    let mut stale_setting = settings(Some(false));
    stale_setting["values"]["reviewWorkflow"]["expectedRevision"] = old.clone();
    assert_eq!(p.put(&cfg, &c.w.op, stale_setting).0, 409);
    assert_eq!(read_rule(), new);
    reason(p.patch(&current_task, &c.rahul, json!({"column":"done","workflowRevision":old,"reviewedRevision":before})), 409, "stale_workflow");
    p.ok(p.put(&cfg, &c.w.op, settings(None)));
    assert_eq!(read_rule(), new, "resaving the same rule from an older client must preserve the flag and revision");
    let rev = new["revision"].clone();
    reason(p.patch(&current_task, &c.rahul, json!({"column":"done","workflowRevision":rev})), 409, "exact_review_required");
    reason(p.post(&format!("{current_task}/move"), &c.rahul, json!({"column":"done","workflowRevision":rev})), 409, "exact_review_required");
    let valid = follow()["reviewedRevision"].clone();
    reason(p.patch(&current_task, &c.rahul, json!({"column":"done","workflowRevision":rev,"reviewedRevision":valid,"notes":"Never reviewed"})), 409, "review_separate_edits");
    assert_eq!(follow()["task"]["notes"], "Initial checklist");
    assert_eq!(follow()["task"]["column"], "review");
    let count = || p.ok(p.get(&format!("{project}/milestones"), &c.rahul))["milestones"][0]["doneTasks"].clone();
    assert_eq!(count(), 0);
    p.ok(p.patch(&current_task, &c.priya, json!({"notes":"New checklist"})));
    reason(p.post(&format!("{current_task}/move"), &c.rahul, json!({"column":"done","workflowRevision":rev,"reviewedRevision":valid})), 409, "reviewed_task_changed");
    p.ok(p.post(&format!("{current_task}/move"), &c.rahul,
        json!({"column":"done","workflowRevision":rev,"reviewedRevision":follow()["reviewedRevision"]})));
    assert_eq!(count(), 1);
    p.ok(p.put(&cfg, &c.w.op, settings(Some(false))));
    let disabled = read_rule();
    assert_eq!(disabled["requireExactReview"], false);
    assert_ne!(rev, disabled["revision"]);
    let after = create("Legacy again", Value::Null);
    p.ok(p.patch(&after, &c.rahul, json!({"column":"done","workflowRevision":disabled["revision"]})));
    assert_eq!(count(), 1);
}

#[test]
fn completion_proof_survives_passive_rank_changes_but_not_edits_or_policy_changes() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let cfg = format!("{project}/apps/dev.mini.teamboard/config");
    let board = format!("{project}/board");
    let columns = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let priya = p.ok(p.get("/me", &c.priya))["user"]["id"].clone();
    let configure = |reviewer: &Value| {
        p.ok(p.put(&cfg, &c.w.op, json!({"values":{"columns":columns,"reviewWorkflow":{
            "reviewColumn":"review","doneColumn":"done","reviewerId":reviewer,"requireExactReview":true
        }}})));
        p.ok(p.get(&board, &c.rahul))["board"]["reviewWorkflow"]["revision"].clone()
    };
    let workflow = configure(&json!(c.rahul_id));
    let card = |title: &str| {
        let task = p.ok(p.post(&format!("{project}/tasks"), &c.rahul, json!({"title":title,"column":"review"})));
        format!("/tasks/{}", task["task"]["id"].as_str().unwrap())
    };
    let first = card("First review");
    let second = card("Second review");
    let read = |path: &str| p.ok(p.get(path, &c.rahul));
    let proof = |path: &str| read(path)["completionReviewedRevision"].clone();
    let done = |path: &str, revision: &Value, rule: &Value| p.patch(path, &c.rahul, json!({
        "column":"done","reviewedRevision":revision,"workflowRevision":rule
    }));
    let changed = |r: Resp, reason: &str| {
        assert_eq!(r.0, 409, "{}",r.1);
        assert_eq!(r.1["error"]["detail"]["reason"],reason);
    };
    let old = read(&second);
    assert_ne!(old["reviewedRevision"], old["completionReviewedRevision"]);
    assert_eq!(done(&first, &proof(&first), &workflow).0, 200);
    let current = read(&second);
    assert_eq!(old["task"]["order"], 1);
    assert_eq!(current["task"]["order"], 0);
    assert_ne!(old["reviewedRevision"], current["reviewedRevision"], "editor and proposal proofs retain their original semantics");
    assert_eq!(old["completionReviewedRevision"], current["completionReviewedRevision"]);
    changed(done(&second, &old["reviewedRevision"], &workflow), "reviewed_task_changed");
    changed(p.patch(&second, &c.rahul, json!({
        "title":"Not an authorized edit","reviewedRevision":old["completionReviewedRevision"]
    })), "reviewed_task_changed");
    changed(p.patch(&second, &c.rahul, json!({
        "title":"Do not change the reviewed task while closing","column":"done","reviewedRevision":old["completionReviewedRevision"],
        "workflowRevision":workflow
    })), "review_separate_edits");
    assert_eq!(done(&second, &old["completionReviewedRevision"], &workflow).0, 200);
    let receipt = format!("{second}/completion-receipt?taskRevision={}&workflowRevision={}",
        old["completionReviewedRevision"].as_str().unwrap(), workflow.as_str().unwrap());
    assert!(p.ok(p.get(&receipt, &c.rahul))["receipt"]["recordedAt"].is_i64());

    let changed_task = card("A real content edit");
    let before_notes = proof(&changed_task);
    p.ok(p.patch(&changed_task, &c.priya, json!({"notes":"Checklist revised by the other teammate"})));
    changed(done(&changed_task, &before_notes, &workflow), "reviewed_task_changed");

    let blocker = card("A prerequisite");
    p.ok(p.post(&format!("{changed_task}/dependencies"), &c.rahul, json!({"dependsOnTaskId":blocker.trim_start_matches("/tasks/")})));
    let before_dependency = proof(&changed_task);
    p.ok(done(&blocker, &proof(&blocker), &workflow));
    changed(done(&changed_task, &before_dependency, &workflow), "reviewed_task_changed");
    let before_workflow = proof(&changed_task);
    configure(&priya);
    let new_workflow = configure(&json!(c.rahul_id));
    assert_ne!(new_workflow, workflow);
    changed(done(&changed_task, &before_workflow, &new_workflow), "reviewed_task_changed");
    assert_eq!(done(&changed_task, &proof(&changed_task), &new_workflow).0, 200);
}
