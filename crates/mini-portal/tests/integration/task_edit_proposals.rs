//! A read-only, two-person preview of typed proposal snapshots on a shared project task.
use crate::common;
use common::*;
use serde_json::{json, Value};

fn seed(p: &TestPortal, c: &Crew) -> String {
    p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.priya,
        json!({"title":"Release checklist","notes":"Original checklist"})))["task"]["id"].as_str().unwrap().to_owned()
}

fn proposal(p: &TestPortal, task: &str, token: &str, mut draft: Value) -> String {
    let base = format!("/tasks/{task}");
    draft["reviewedRevision"] = p.ok(p.get(&base, token))["reviewedRevision"].clone();
    let r = p.ok(p.post(&format!("{base}/edit-proposals"), token, draft));
    assert!(r.get("token").is_none() && r.get("url").is_none());
    r["proposal"]["id"].as_str().unwrap().to_owned()
}

#[test]
fn project_members_preview_disjoint_and_conflicting_proposals_without_writing() {
    let p = start();
    let c = crew(&p);
    let (partner, partner_id) = p.join(&c.w.op, &c.w.org, "qa@acme.test", "member", &[&c.w.support]);
    // The second teammate belongs to a separate workspace and is explicitly invited into the destination project.
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members":[{"userId":partner_id,"role":"member"}]})));
    let task = seed(&p, &c);
    let left = proposal(&p, &task, &c.priya, json!({"title":"Engineering checklist"}));
    let right = proposal(&p, &task, &partner, json!({"notes":"QA tested the upgrade."}));
    let list_path = format!("/tasks/{task}/edit-proposals");
    let list = p.ok(p.get(&list_path, &partner));
    assert_eq!(list["proposals"].as_array().unwrap().len(), 2);
    assert!(!list.to_string().contains("QA tested the upgrade."));
    assert!(matches!(p.get(&list_path, &c.outsider).0, 403 | 404));
    let endpoint = format!("/tasks/{task}/edit-proposals/preview");
    let pair = |l: &str, r: &str| json!({"leftId":l,"rightId":r});
    let result = p.ok(p.post(&endpoint, &partner, pair(&left, &right)));
    assert_eq!(result["safePatch"], json!({"title":"Engineering checklist","notes":"QA tested the upgrade."}));
    assert_eq!(result["conflicts"], json!([]));
    assert_eq!(result["right"]["createdBy"]["id"], partner_id);
    assert!(matches!(p.post(&endpoint, &c.outsider, pair(&left, &right)).0, 403 | 404));
    let export = p.ok(p.get(&format!("/projects/{}/export", c.w.project), &c.w.op));
    for id in [&left, &right] {
        let item = export["artifacts"].as_array().unwrap().iter().find(|a| a["id"] == *id).unwrap();
        assert_eq!(item["eligible"], false, "a proposal cannot travel to another task or Portal");
    }
    assert_eq!(p.post(&endpoint, &partner, pair(&left, &left)).0, 400);
    let contradictory = proposal(&p, &task, &partner, json!({"title":"QA checklist","notes":""}));
    let result = p.ok(p.post(&endpoint, &c.priya, pair(&left, &contradictory)));
    assert_eq!(result["safePatch"], json!({"notes":""}));
    assert_eq!(result["conflicts"], json!([{"field":"title","current":"Release checklist","left":"Engineering checklist","right":"QA checklist"}]));
    assert_eq!(p.ok(p.get(&format!("/tasks/{task}"), &c.priya))["task"]["notes"], "Original checklist");

    p.ok(p.delete(&format!("/orgs/{}/snapshots/{right}", c.w.org), &partner));
    assert_eq!(p.post(&endpoint, &c.priya, pair(&left, &right)).0, 404);
    let remaining = p.ok(p.get(&list_path, &c.priya));
    assert!(!remaining["proposals"].as_array().unwrap().iter().any(|s| s["id"] == right));

    let other = seed(&p, &c);
    assert_eq!(p.post(&format!("/tasks/{other}/edit-proposals/preview"), &c.priya, pair(&left, &contradictory)).0, 404);
    p.ok(p.patch(&format!("/tasks/{task}"), &c.priya, json!({"title":"Release moved"})));
    assert_eq!(p.ok(p.get(&list_path, &c.priya))["proposals"], json!([]));
    let r = p.post(&endpoint, &c.priya, pair(&left, &contradictory));
    assert_eq!((r.0, r.1["error"]["detail"]["reason"].as_str()), (409, Some("proposal_base_changed")));
    p.ok(p.delete(&format!("/projects/{}/members/{partner_id}", c.w.project), &c.w.op));
    assert!(matches!(p.post(&endpoint, &partner, pair(&left, &contradictory)).0, 403 | 404));
}

#[test]
fn proposal_creation_requires_a_fresh_task_review_and_typed_server_provenance() {
    let p = start();
    let c = crew(&p);
    let id = seed(&p, &c);
    let path = format!("/tasks/{id}");
    let post = format!("{path}/edit-proposals");
    let rev = p.ok(p.get(&path, &c.priya))["reviewedRevision"].clone();
    assert_eq!(p.post(&post, &c.priya, json!({"reviewedRevision":rev,"title":"Release checklist"})).0, 400);
    assert_eq!(p.post(&post, &c.priya, json!({"reviewedRevision":rev,"title":"Change","assignee":"other"})).0, 400);
    assert_eq!(p.post(&post, &c.priya, json!({"reviewedRevision":rev,
        "notes":"-----BEGIN OPENSSH PRIVATE KEY-----\nDUMMY FIXTURE\n-----END OPENSSH PRIVATE KEY-----"})).0, 400);
    let proposal = proposal(&p, &id, &c.priya, json!({"notes":"New evidence"}));
    let unauthorized_kind = p.post(&format!("/orgs/{}/snapshots", c.w.org), &c.priya,
        json!({"kind":"task_edit_proposal","content":"untrusted","title":"Fake","projectId":c.w.project}));
    assert_eq!(unauthorized_kind.0, 400);
    assert!(matches!(p.get(&format!("/snapshots/{proposal}"), &c.outsider).0, 403 | 404));
    p.ok(p.patch(&path, &c.priya, json!({"notes":"Edited after review"})));
    assert_eq!(p.post(&post, &c.priya, json!({"reviewedRevision":rev,"notes":"Old draft"})).0, 409);
}

#[test]
fn a_human_resolves_conflicts_and_two_simultaneous_applies_save_once() {
    let p = start();
    let c = crew(&p);
    let id = seed(&p, &c);
    let left = proposal(&p, &id, &c.priya, json!({"title":"Engineering title"}));
    let right = proposal(&p, &id, &c.rahul, json!({"title":"QA title","notes":"QA evidence"}));
    let preview = format!("/tasks/{id}/edit-proposals/preview");
    let apply = format!("/tasks/{id}/edit-proposals/apply");
    let pair = json!({"leftId":left,"rightId":right});
    let mut body = pair.clone();
    body["mergeRevision"] = p.ok(p.post(&preview, &c.priya, pair.clone()))["mergeRevision"].clone();
    assert_eq!(p.post(&apply, &c.priya, body.clone()).0, 400, "a conflict must be resolved");
    body["choices"] = json!({"title":"right","notes":"right"});
    assert_eq!(p.post(&apply, &c.priya, body.clone()).0, 400, "a safe field is not an arbitrary override");
    body["choices"] = json!({"title":"right"});
    assert_eq!(p.post(&apply, &c.rahul, body.clone()).0, 409, "review not transferable");
    let mut swapped = body.clone();
    swapped["leftId"] = json!(right);
    swapped["rightId"] = json!(left);
    assert_eq!(p.post(&apply, &c.priya, swapped).0, 409, "ordered inputs are locked");
    let mut other = body.clone();
    other["title"] = json!("Unreviewed replacement");
    assert_eq!(p.post(&apply, &c.priya, other).0, 400);
    let second = p.ok(p.post(&preview, &c.rahul, pair))["mergeRevision"].clone();
    let mut body2 = body.clone();
    body2["mergeRevision"] = second;
    let barrier = std::sync::Barrier::new(2);
    let outcomes = std::thread::scope(|s| {
        let a = s.spawn(|| { barrier.wait(); p.post(&apply, &c.priya, body.clone()) });
        let b = s.spawn(|| { barrier.wait(); p.post(&apply, &c.rahul, body2.clone()) });
        [a.join().unwrap(), b.join().unwrap()]
    });
    assert_eq!(outcomes.iter().filter(|r| r.0 == 409).count(), 1);
    let success = outcomes.iter().find(|r| r.0 == 200).unwrap();
    assert_eq!(success.1["applied"], true);
    let saved = p.ok(p.get(&format!("/tasks/{id}"), &c.rahul));
    assert_eq!(saved["task"]["title"], "QA title");
    assert_eq!(saved["task"]["notes"], "QA evidence");
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=task.proposals.apply", c.w.org), &c.w.op));
    assert_eq!(audit["audit"].as_array().unwrap().len(), 1);
    assert_eq!(audit["audit"][0]["detail"]["choices"]["title"], "right");
    assert!(!audit.to_string().contains("QA evidence"));
}

#[test]
fn proposal_apply_rechecks_access_revocation_and_task_changes() {
    let p = start();
    let c = crew(&p);
    let id = seed(&p, &c);
    let left = proposal(&p, &id, &c.priya, json!({"title":"Engineering title"}));
    let right = proposal(&p, &id, &c.rahul, json!({"title":"QA title"}));
    let preview = format!("/tasks/{id}/edit-proposals/preview");
    let apply = format!("/tasks/{id}/edit-proposals/apply");
    let pair = json!({"leftId":left,"rightId":right});
    let mut body = pair.clone();
    body["mergeRevision"] = p.ok(p.post(&preview, &c.priya, pair.clone()))["mergeRevision"].clone();
    body["choices"] = json!({"title":"keep_current"});
    assert_eq!(p.ok(p.post(&apply, &c.priya, body.clone())), json!({"applied":false}));
    body["choices"] = json!({"title":"left"});

    // A reviewer loses write access after loading the comparison; the preview is not a grant.
    let (viewer, viewer_id) = p.join(&c.w.op, &c.w.org, "external-qa@acme.test", "member", &[&c.w.support]);
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members":[{"userId":viewer_id,"role":"member"}]})));
    let mut viewer_body = body.clone();
    viewer_body["mergeRevision"] = p.ok(p.post(&preview, &viewer, pair.clone()))["mergeRevision"].clone();
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members":[{"userId":viewer_id,"role":"viewer"}]})));
    assert!(matches!(p.post(&apply, &viewer, viewer_body).0, 403 | 404));

    p.ok(p.patch(&format!("/tasks/{id}"), &c.priya, json!({"notes":"Changed while reviewing"})));
    assert_eq!(p.post(&apply, &c.priya, body.clone()).0, 409);
    p.ok(p.delete(&format!("/orgs/{}/snapshots/{right}", c.w.org), &c.rahul));
    assert_eq!(p.post(&apply, &c.priya, body).0, 404);
    let final_task = p.ok(p.get(&format!("/tasks/{id}"), &c.priya));
    assert_eq!(final_task["task"]["title"], "Release checklist");
    assert_eq!(final_task["task"]["notes"], "Changed while reviewing");
}

#[test]
fn exact_team_merge_receipt_reconciles_without_reapplying_after_a_new_edit_or_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let (partner, partner_id) = p.join(&c.w.op, &c.w.org, "merge-receipt@acme.test", "member", &[&c.w.support]);
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op,
        json!({"members":[{"userId":partner_id,"role":"member"}]})));
    let task = seed(&p, &c);
    let other = seed(&p, &c);
    let left = proposal(&p, &task, &c.priya, json!({"title":"PRIVATE-REVIEWED-ENGINEERING"}));
    let right = proposal(&p, &task, &partner, json!({"title":"PRIVATE-REVIEWED-QA"}));
    let base = format!("/tasks/{task}");
    let preview = format!("{base}/edit-proposals/preview");
    let apply = format!("{base}/edit-proposals/apply");
    let receipt = |request: &str| format!("{base}/edit-proposals/apply-receipts/{request}");
    let pair = json!({"leftId":left,"rightId":right});
    let shown = p.ok(p.post(&preview,&partner,pair.clone()));
    assert_eq!(p.get(&receipt("exact-merge"),&partner).0,404);
    let req = |request, choice| json!({"leftId":left,"rightId":right,"mergeRevision":shown["mergeRevision"],
        "choices":{"title":choice},"requestId":request});
    let invalid = p.post(&apply,&partner,req("invalid/id","left"));
    assert_eq!(invalid.0,400);
    let no_change = req("reviewed-no-op","keep_current");
    let noop = p.ok(p.post(&apply,&partner,no_change));
    assert_eq!(noop["receipt"]["applied"],false);
    assert_eq!(p.ok(p.get(&receipt("reviewed-no-op"),&partner)), noop["receipt"]);
    assert_eq!(p.ok(p.get(&base,&c.priya))["task"]["title"],"Release checklist");

    let original = req("exact-merge","right");
    let (first, second) = std::thread::scope(|s| {
        let confirm = || p.ok(p.post(&apply,&partner,original.clone()));
        let a = s.spawn(confirm);
        let b = s.spawn(confirm);
        (a.join().unwrap(),b.join().unwrap())
    });
    assert_ne!(first["repeated"],second["repeated"]);
    assert_eq!(first["receipt"],second["receipt"]);
    let saved = first["receipt"].clone();
    assert_eq!(saved["taskId"],task);
    assert_eq!(saved["requestId"],"exact-merge");
    assert_eq!(saved["mergeRevision"],shown["mergeRevision"]);
    assert_eq!(saved["applied"],true);
    assert!(saved["recordedAt"].as_i64().unwrap()>0);
    assert_eq!(saved.as_object().unwrap().len(),5);
    assert!(!saved.to_string().contains("PRIVATE-REVIEWED"));
    assert_eq!(p.ok(p.get(&receipt("exact-merge"),&partner)),saved);
    assert_eq!(p.get(&receipt("exact-merge"),&c.priya).0,404);
    assert!(matches!(p.get(&receipt("exact-merge"),&c.outsider).0,403|404));
    assert_eq!(p.get(&format!("/tasks/{other}/edit-proposals/apply-receipts/exact-merge"),&partner).0,404);
    let changed_choices = p.post(&apply,&partner,req("exact-merge","left"));
    assert_eq!(changed_choices.0,409);
    assert_eq!(changed_choices.1["error"]["detail"]["reason"],"proposal_request_reused");
    let mut swapped = original.clone();
    swapped["leftId"]=json!(right);
    swapped["rightId"]=json!(left);
    assert_eq!(p.post(&apply,&partner,swapped).0,409);
    assert_eq!(p.ok(p.get(&base,&c.priya))["task"]["title"],"PRIVATE-REVIEWED-QA");

    p.ok(p.patch(&base,&c.priya,json!({"title":"Newer independently approved title"})));
    assert_eq!(p.ok(p.get(&receipt("exact-merge"),&partner)),saved);
    let repeated = p.ok(p.post(&apply,&partner,original.clone()));
    assert!(repeated.get("task").is_none());
    assert_eq!(repeated["receipt"],saved);
    assert_eq!(p.ok(p.get(&base,&c.priya))["task"]["title"],"Newer independently approved title");
    let audits = format!("/orgs/{}/audit?action=task.proposals.apply",c.w.org);
    assert_eq!(p.ok(p.get(&audits,&c.w.op))["audit"].as_array().unwrap().len(),1);

    drop(p);
    let p = start_at(dir.path(),false,vec![]);
    assert_eq!(p.ok(p.get(&receipt("exact-merge"),&partner)),saved);
    assert_eq!(p.ok(p.get(&receipt("reviewed-no-op"),&partner)),noop["receipt"]);
    assert_eq!(p.ok(p.post(&apply,&partner,original.clone()))["receipt"],saved);
    p.ok(p.delete(&format!("/projects/{}/members/{partner_id}",c.w.project),&c.w.op));
    assert!(matches!(p.get(&receipt("exact-merge"),&partner).0,403|404));
    assert!(matches!(p.post(&apply,&partner,original).0,403|404));
    assert_eq!(p.ok(p.get(&base,&c.priya))["task"]["title"],"Newer independently approved title");
    assert_eq!(p.ok(p.get(&audits,&c.w.op))["audit"].as_array().unwrap().len(),1);
}
