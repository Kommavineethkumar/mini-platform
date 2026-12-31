//! Asking to join a workspace you cannot see, and deciding the request (docs/PORTAL_API.md § Workspace access requests).

use crate::common;
use common::*;
use serde_json::{json, Value};

fn overview(p: &TestPortal, org: &str, token: &str) -> Value {
    p.ok(p.get(&format!("/orgs/{org}/workspace-access"), token))
}
fn ask(ws: &str) -> String {
    format!("/workspaces/{ws}/access-requests")
}
fn decide(ws: &str, id: &str) -> String {
    format!("/workspaces/{ws}/access-requests/{id}/decision")
}
fn member_ids(p: &TestPortal, ws: &str, token: &str) -> Vec<(String, String)> {
    let v = p.ok(p.get(&format!("/workspaces/{ws}/members"), token));
    v["members"].as_array().unwrap().iter()
        .map(|m| (m["userId"].as_str().unwrap().into(), m["role"].as_str().unwrap().into())).collect()
}

#[test]
fn a_member_sees_what_they_can_ask_for_and_who_decides() {
    let p = start();
    let c = crew(&p);
    let v = overview(&p, &c.w.org, &c.outsider);
    let avail = v["available"].as_array().unwrap();
    assert_eq!(avail.len(), 1, "olga is in Support, so only Engineering is available: {v}");
    assert_eq!(avail[0]["workspaceId"], json!(c.w.eng));
    assert_eq!(avail[0]["name"], "Engineering");
    assert_eq!(avail[0]["approvers"], json!(["priya"]), "the workspace admin's display name only");
    assert!(avail[0]["request"].is_null());
    // Nothing else about the workspace leaks: no member counts, project lists, ids of approvers or emails.
    let keys: Vec<&String> = avail[0].as_object().unwrap().keys().collect();
    assert_eq!(keys.len(), 5, "{keys:?}");
    assert!(!avail[0].to_string().contains("priya@acme.test"));
}

#[test]
fn requesting_is_recorded_and_repeating_it_changes_nothing() {
    let p = start();
    let c = crew(&p);
    let first = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    assert_eq!(first["request"]["status"], "pending");
    assert_eq!(first["approvers"], json!(["priya"]));
    let again = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    assert_eq!(again["request"]["id"], first["request"]["id"]);
    // It survives a reload: the overview carries it on the available row and in the caller's own list.
    let v = overview(&p, &c.w.org, &c.outsider);
    assert_eq!(v["available"][0]["request"]["status"], "pending");
    assert_eq!(v["mine"].as_array().unwrap().len(), 1);
    assert_eq!(v["mine"][0]["workspaceName"], "Engineering");
    let pending = p.ok(p.get(&ask(&c.w.eng), &c.priya));
    assert_eq!(pending["requests"].as_array().unwrap().len(), 1);
    assert_eq!(pending["requests"][0]["requester"]["name"], "olga");
}

#[test]
fn only_org_members_who_are_not_in_yet_can_ask() {
    let p = start();
    let c = crew(&p);
    // Already a member.
    assert_eq!(p.post(&ask(&c.w.eng), &c.rahul, json!({})).0, 409);
    // An org admin can already open every workspace.
    assert_eq!(p.post(&ask(&c.w.eng), &c.w.op, json!({})).0, 409);
    // A guest cannot ask, and sees nothing to ask for.
    assert_eq!(p.post(&ask(&c.w.support), &c.lena, json!({})).0, 403);
    assert!(overview(&p, &c.w.org, &c.lena)["available"].as_array().unwrap().is_empty());
    // Someone outside the organization is refused outright.
    let (stranger, _) = p.register("sam@elsewhere.test", "Sam", None);
    assert_ne!(p.post(&ask(&c.w.eng), &stranger, json!({})).0, 200);
    assert_ne!(p.get(&format!("/orgs/{}/workspace-access", c.w.org), &stranger).0, 200);
    assert_eq!(p.post("/workspaces/ws_nope/access-requests", &c.outsider, json!({})).0, 404);
}

#[test]
fn workspace_and_org_admins_list_pending_requests_and_nobody_else_does() {
    let p = start();
    let c = crew(&p);
    p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    assert_eq!(p.ok(p.get(&ask(&c.w.eng), &c.w.op))["requests"].as_array().unwrap().len(), 1);
    assert_eq!(p.get(&ask(&c.w.eng), &c.rahul).0, 403);
    // A non-member cannot even tell the workspace is there.
    assert_eq!(p.get(&ask(&c.w.eng), &c.outsider).0, 404);
    // The overview's decide list holds it for the admin, and is empty for a plain member.
    assert_eq!(overview(&p, &c.w.org, &c.priya)["toDecide"].as_array().unwrap().len(), 1);
    assert_eq!(overview(&p, &c.w.org, &c.w.op)["toDecide"][0]["workspaceName"], "Engineering");
    assert!(overview(&p, &c.w.org, &c.rahul)["toDecide"].as_array().unwrap().is_empty());
}

#[test]
fn approving_adds_the_person_as_a_member_and_is_audited() {
    let p = start();
    let c = crew(&p);
    let r = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let id = r["request"]["id"].as_str().unwrap();
    assert_eq!(p.get(&format!("/workspaces/{}", c.w.eng), &c.outsider).0, 404);
    let done = p.ok(p.post(&decide(&c.w.eng, id), &c.priya, json!({"decision": "approve"})));
    assert_eq!(done["request"]["status"], "approved");
    let members = member_ids(&p, &c.w.eng, &c.priya);
    assert!(members.iter().any(|(_, role)| role == "member") && members.len() >= 3, "{members:?}");
    assert_eq!(p.get(&format!("/workspaces/{}", c.w.eng), &c.outsider).0, 200);
    assert!(p.ok(p.get(&ask(&c.w.eng), &c.priya))["requests"].as_array().unwrap().is_empty());
    let v = overview(&p, &c.w.org, &c.outsider);
    assert!(v["available"].as_array().unwrap().is_empty());
    assert_eq!(v["mine"][0]["status"], "approved");
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=workspace.access_request.decide&limit=10", c.w.org), &c.w.op));
    let row = &audit["audit"][0];
    assert_eq!(row["detail"]["decision"], "approved");
    assert_eq!(row["detail"]["requestId"], json!(id));
    // A decision is final.
    assert_eq!(p.post(&decide(&c.w.eng, id), &c.priya, json!({"decision": "deny"})).0, 409);
}

#[test]
fn denying_adds_nobody_and_the_person_can_ask_again() {
    let p = start();
    let c = crew(&p);
    let r = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let id = r["request"]["id"].as_str().unwrap().to_string();
    let before = member_ids(&p, &c.w.eng, &c.priya).len();
    let done = p.ok(p.post(&decide(&c.w.eng, &id), &c.w.op, json!({"decision": "deny"})));
    assert_eq!(done["request"]["status"], "denied");
    assert_eq!(member_ids(&p, &c.w.eng, &c.priya).len(), before);
    assert_eq!(overview(&p, &c.w.org, &c.outsider)["available"][0]["request"], Value::Null);
    let again = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    assert_ne!(again["request"]["id"], json!(id));
    assert_eq!(p.post(&decide(&c.w.eng, &id), &c.priya, json!({"decision": "maybe"})).0, 400);
}

#[test]
fn only_that_workspaces_managers_can_decide() {
    let p = start();
    let c = crew(&p);
    let r = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let id = r["request"]["id"].as_str().unwrap().to_string();
    for who in [&c.rahul, &c.lena] {
        assert_eq!(p.post(&decide(&c.w.eng, &id), who, json!({"decision": "approve"})).0, 403);
    }
    // The requester cannot approve themselves; outside the workspace it does not even exist.
    assert_eq!(p.post(&decide(&c.w.eng, &id), &c.outsider, json!({"decision": "approve"})).0, 404);
    // Priya runs Engineering, not Support: she cannot decide for Support, nor name this request there.
    assert_eq!(p.post(&decide(&c.w.support, &id), &c.priya, json!({"decision": "approve"})).0, 404);
    assert_eq!(p.post(&decide(&c.w.support, &id), &c.w.op, json!({"decision": "approve"})).0, 404);
    assert_eq!(overview(&p, &c.w.org, &c.outsider)["mine"][0]["status"], "pending");
}

#[test]
fn with_no_workspace_admin_the_org_admins_are_named() {
    let p = start();
    let c = crew(&p);
    let v = overview(&p, &c.w.org, &c.rahul);
    let support = v["available"].as_array().unwrap().iter().find(|a| a["name"] == "Support").unwrap();
    assert_eq!(support["approvers"], json!(["Admin"]));
}

fn withdraw(ws: &str, id: &str) -> String {
    format!("/workspaces/{ws}/access-requests/{id}/withdraw")
}

#[test]
fn the_requester_withdraws_their_own_pending_request_and_can_ask_again() {
    let p = start();
    let c = crew(&p);
    let r = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let id = r["request"]["id"].as_str().unwrap().to_string();
    let done = p.ok(p.post(&withdraw(&c.w.eng, &id), &c.outsider, json!({})));
    assert_eq!(done["withdrawn"], true);
    // It leaves the admin's queue and the requester's own list; the workspace is askable again.
    assert!(p.ok(p.get(&ask(&c.w.eng), &c.priya))["requests"].as_array().unwrap().is_empty());
    assert!(overview(&p, &c.w.org, &c.priya)["toDecide"].as_array().unwrap().is_empty());
    let v = overview(&p, &c.w.org, &c.outsider);
    assert!(v["mine"].as_array().unwrap().is_empty(), "{v}");
    assert_eq!(v["available"][0]["request"], Value::Null);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=workspace.access_request.withdraw&limit=10", c.w.org), &c.w.op));
    assert_eq!(audit["audit"][0]["detail"]["requestId"], json!(id));
    // Withdrawing twice finds nothing; asking again makes a new request.
    assert_eq!(p.post(&withdraw(&c.w.eng, &id), &c.outsider, json!({})).0, 404);
    let again = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    assert_ne!(again["request"]["id"], json!(id));
}

#[test]
fn nobody_else_can_withdraw_a_request_and_a_decided_one_stays() {
    let p = start();
    let c = crew(&p);
    let r = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let id = r["request"]["id"].as_str().unwrap().to_string();
    // Not the requester: not found, whether a plain member or the people who decide (they deny instead).
    for who in [&c.rahul, &c.priya, &c.w.op] {
        assert_eq!(p.post(&withdraw(&c.w.eng, &id), who, json!({})).0, 404);
    }
    // The wrong workspace in the path does not find it either.
    assert_eq!(p.post(&withdraw(&c.w.support, &id), &c.outsider, json!({})).0, 404);
    assert_eq!(overview(&p, &c.w.org, &c.outsider)["mine"][0]["status"], "pending");
    // Once approved, withdrawing is refused and the membership stays.
    p.ok(p.post(&decide(&c.w.eng, &id), &c.priya, json!({"decision": "approve"})));
    assert_eq!(p.post(&withdraw(&c.w.eng, &id), &c.outsider, json!({})).0, 409);
    assert_eq!(p.get(&format!("/workspaces/{}", c.w.eng), &c.outsider).0, 200);
    assert_eq!(overview(&p, &c.w.org, &c.outsider)["mine"][0]["status"], "approved");
}

#[test]
fn the_requester_never_learns_who_decided_their_workspace_request() {
    let p = start();
    let c = crew(&p);
    let r = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let id = r["request"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&decide(&c.w.eng, &id), &c.priya, json!({"decision": "deny"})));
    let mine = &overview(&p, &c.w.org, &c.outsider)["mine"][0];
    assert_eq!(mine["status"], "denied");
    assert!(mine.get("decidedBy").is_none(), "{mine}");
    assert!(!mine.to_string().contains("priya"), "{mine}");
}

#[test]
fn competing_managers_and_requester_leave_one_workspace_access_outcome() {
    let p = start();
    let c = crew(&p);
    let requested = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let id = requested["request"]["id"].as_str().unwrap();
    for manager in [&c.priya, &c.w.op] {
        assert_eq!(overview(&p, &c.w.org, manager)["toDecide"][0]["id"], id);
    }

    let decision_path = decide(&c.w.eng, id);
    let withdrawal_path = withdraw(&c.w.eng, id);
    let gate = std::sync::Barrier::new(3);
    let mutate = |path: &str, token: &str, body: Value| {
        gate.wait();
        p.post(path, token, body).0
    };
    let (approve, deny, withdrawn) = std::thread::scope(|scope| {
        let a = scope.spawn(|| mutate(&decision_path, &c.priya, json!({"decision": "approve"})));
        let d = scope.spawn(|| mutate(&decision_path, &c.w.op, json!({"decision": "deny"})));
        let w = scope.spawn(|| mutate(&withdrawal_path, &c.outsider, json!({})));
        (a.join().unwrap(), d.join().unwrap(), w.join().unwrap())
    });
    let statuses = [approve, deny, withdrawn];
    assert_eq!(statuses.into_iter().filter(|&status| status == 200).count(), 1, "{statuses:?}");
    assert!(statuses.into_iter().all(|status| matches!(status, 200 | 404 | 409)), "{statuses:?}");

    // Look up state independently, without using any response body from the writes.
    let seen = overview(&p, &c.w.org, &c.outsider);
    let row = seen["mine"].as_array().unwrap().iter().find(|r| r["id"] == id);
    if withdrawn == 200 {
        assert!(row.is_none(), "legacy withdrawal leaves no requester receipt");
    } else {
        let row = row.unwrap();
        assert_eq!(row["status"], if approve == 200 { "approved" } else { "denied" });
        assert!(row.get("decidedBy").is_none());
    }
    let workspace = p.get(&format!("/workspaces/{}", c.w.eng), &c.outsider).0;
    assert_eq!(workspace, if approve == 200 { 200 } else { 404 });
    for manager in [&c.priya, &c.w.op] {
        assert!(overview(&p, &c.w.org, manager)["toDecide"].as_array().unwrap().is_empty());
    }
    let count = |suffix: &str| {
        let v = p.ok(p.get(&format!("/orgs/{}/audit?action=workspace.access_request.{suffix}&limit=10", c.w.org), &c.w.op));
        v["audit"].as_array().unwrap().iter().filter(|r| r["detail"]["requestId"] == id).count()
    };
    assert_eq!(count("decide") + count("withdraw"), 1);
}

#[test]
fn requester_reads_the_exact_workspace_request_without_replaying_a_decision() {
    let p = start();
    let c = crew(&p);
    let request = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let id = request["request"]["id"].as_str().unwrap();
    let path = format!("{}/{id}", ask(&c.w.eng));
    assert_eq!(p.ok(p.get(&path, &c.outsider))["request"]["status"], "pending");

    p.ok(p.post(&decide(&c.w.eng, id), &c.priya, json!({"decision": "deny"})));
    let again = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    assert_ne!(again["request"]["id"], id);
    let read = p.ok(p.get(&path, &c.outsider));
    assert_eq!(read["request"]["id"], id);
    assert_eq!(read["request"]["status"], "denied");
    assert!(read["request"].get("decidedBy").is_none());
    assert!(read["request"].get("requester").is_none());
    assert_eq!(p.get(&path, &c.priya).0, 404);
    assert_eq!(p.get(&format!("{}/{id}", ask(&c.w.support)), &c.outsider).0, 404);

    let duplicate = p.ok(p.get(&path, &c.outsider));
    assert_eq!(duplicate, read);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=workspace.access_request.decide&limit=10", c.w.org), &c.w.op));
    assert_eq!(audit["audit"].as_array().unwrap().len(), 1);

    let newer = again["request"]["id"].as_str().unwrap();
    p.ok(p.post(&withdraw(&c.w.eng, newer), &c.outsider, json!({})));
    assert_eq!(p.ok(p.get(&format!("{}/{newer}", ask(&c.w.eng)), &c.outsider))["request"]["status"], "withdrawn");
    assert_eq!(p.ok(p.get(&path, &c.outsider)), read);
}

#[test]
fn a_requester_can_read_their_withdrawal_receipt_after_portal_restart() {
    let data = tempfile::tempdir().unwrap();
    let p = start_at(data.path(), false, vec![]);
    let c = crew(&p);
    let requested = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let id = requested["request"]["id"].as_str().unwrap();
    assert_eq!(p.post(&withdraw(&c.w.eng, id), &c.outsider, json!({})).0, 200);
    let again = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    assert_ne!(again["request"]["id"], id);
    drop(p);

    let p = start_at(data.path(), false, vec![]);
    let path = format!("{}/{id}", ask(&c.w.eng));
    let receipt = p.ok(p.get(&path, &c.outsider));
    assert_eq!(receipt["request"]["id"], id);
    assert_eq!(receipt["request"]["workspaceId"], c.w.eng);
    assert_eq!(receipt["request"]["status"], "withdrawn");
    assert!(receipt["request"]["decidedAt"].as_i64().is_some());
    assert_eq!(p.ok(p.get(&path, &c.outsider)), receipt);
    assert_eq!(p.get(&path, &c.priya).0, 404);
    assert_eq!(p.get(&format!("{}/{id}", ask(&c.w.support)), &c.outsider).0, 404);
    let listed = overview(&p, &c.w.org, &c.outsider);
    let mine = listed["mine"].as_array().unwrap();
    assert_eq!(mine.len(), 1);
    assert_eq!(mine[0]["id"], again["request"]["id"]);
    assert_eq!(mine[0]["status"], "pending");
    let history = listed["recentWithdrawals"].as_array().expect("requester withdrawal history");
    assert_eq!(history.len(), 1);
    assert_eq!(history[0]["id"], id);
    assert_eq!(history[0]["status"], "withdrawn");
    assert_eq!(history[0]["workspaceName"], "Engineering");
    assert!(history[0].get("decidedBy").is_none());
    assert!(overview(&p, &c.w.org, &c.priya)["recentWithdrawals"].as_array().unwrap().is_empty());
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=workspace.access_request.withdraw&limit=10", c.w.org), &c.w.op));
    assert_eq!(audit["audit"].as_array().unwrap().len(), 1);
}

#[test]
#[ignore = "requires offline Portal JS test dependencies"]
fn rendered_my_requests_shows_withdrawal_after_disposable_portal_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let old = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let old_id = old["request"]["id"].as_str().unwrap().to_owned();
    p.ok(p.post(&withdraw(&c.w.eng, &old_id), &c.outsider, json!({})));
    let current = p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    let new_id = current["request"]["id"].as_str().unwrap().to_owned();
    assert_ne!(old_id, new_id);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let before = overview(&p, &c.w.org, &c.outsider);
    let status = std::process::Command::new("bun")
        .args(["run", "test", "src/myrequests-withdrawal-live.test.tsx"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/portal"))
        .env("MINI_P198_BASE", &p.base)
        .env("MINI_P198_ORG", &c.w.org)
        .env("MINI_P198_REQUESTER", &c.outsider)
        .env("MINI_P198_SECOND", &c.priya)
        .status().expect("run offline rendered Portal test");
    assert!(status.success(), "rendered My Requests check failed");
    assert_eq!(overview(&p, &c.w.org, &c.outsider), before);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=workspace.access_request.withdraw&limit=10", c.w.org), &c.w.op));
    assert_eq!(audit["audit"].as_array().unwrap().len(), 1);
}

/// Whoever decides, another who could, and the one who asked look again when somebody asks, is answered or takes it back. Nobody is
/// told who it was about.
#[test]
fn asking_and_deciding_are_told_to_open_apps_without_saying_who() {
    let p = start();
    let c = crew(&p);
    let feed = format!("/orgs/{}/events", c.w.org);
    let head = || p.ok(p.get(&feed, &c.w.op))["cursor"].as_u64().unwrap();
    let after = |since: u64, token: &str| p.ok(p.get(&format!("{feed}?since={since}&limit=500"), token))["events"].as_array().unwrap().clone();
    let told = |since: u64, what: &str| {
        for reader in [&c.w.op, &c.priya, &c.outsider, &c.lena] {
            let seen = after(since, reader);
            assert_eq!(seen.iter().map(|e| e["type"].as_str().unwrap()).collect::<Vec<_>>(), ["org.tree_changed"], "{what}");
            assert!(seen[0]["actorId"].is_null() && !json!(seen).to_string().contains(&c.w.eng), "{what}: {seen:?}");
        }
    };
    let ask_now = || p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})))["request"]["id"].as_str().unwrap().to_string();

    let since = head();
    let id = ask_now();
    told(since, "asked");
    let since = head();
    p.ok(p.post(&format!("{}/{id}/withdraw", ask(&c.w.eng)), &c.outsider, json!({})));
    told(since, "taken back");
    let id = ask_now();
    let since = head();
    p.ok(p.post(&decide(&c.w.eng, &id), &c.priya, json!({"decision": "deny"})));
    told(since, "denied");
    let id = ask_now();
    let since = head();
    p.ok(p.post(&decide(&c.w.eng, &id), &c.priya, json!({"decision": "approve"})));
    told(since, "approved");
    assert_eq!(p.get(&format!("/workspaces/{}", c.w.eng), &c.outsider).0, 200, "and reading again shows the workspace");
}

/// A request waits for nobody once the person is in another way, or is gone: it is not left for somebody to decide.
#[test]
fn a_request_that_came_true_another_way_or_whose_person_left_waits_for_nobody() {
    let p = start();
    let c = crew(&p);
    let olga = p.ok(p.get("/me", &c.outsider))["user"]["id"].as_str().unwrap().to_string();
    let waits = |by: &str| (overview(&p, &c.w.org, by)["toDecide"].as_array().unwrap().len(), p.ok(p.get(&ask(&c.w.eng), by))["requests"].as_array().unwrap().len());
    let mine = |token: &str| overview(&p, &c.w.org, token)["mine"][0]["status"].clone();
    p.ok(p.post(&ask(&c.w.eng), &c.outsider, json!({})));
    assert_eq!(waits(&c.priya), (1, 1));
    assert_eq!(mine(&c.outsider), "pending");

    // Added by hand, meanwhile.
    p.ok(p.post(&format!("/workspaces/{}/members", c.w.eng), &c.priya, json!({"userId": olga, "role": "viewer"})));
    assert_eq!(waits(&c.priya), (0, 0));
    assert_eq!(mine(&c.outsider), "approved");
    p.ok(p.delete(&format!("/workspaces/{}/members/{olga}", c.w.eng), &c.priya));
    assert_eq!(waits(&c.priya), (1, 1));

    // Removed from the organisation, and brought back.
    p.ok(p.delete(&format!("/orgs/{}/members/{olga}", c.w.org), &c.w.op));
    assert_eq!(waits(&c.priya), (0, 0));
    p.ok(p.post(&format!("/orgs/{}/members/{olga}/restore", c.w.org), &c.w.op, json!({})));
    assert_eq!(waits(&c.priya), (1, 1));
}

/// Who asks is told of somebody who can answer: a workspace admin who became a guest, or is leaving, cannot.
#[test]
fn a_workspace_admin_who_may_not_decide_any_more_is_not_named() {
    let p = start();
    let c = crew(&p);
    let named = || overview(&p, &c.w.org, &c.outsider)["available"][0]["approvers"].clone();
    let me = p.ok(p.get("/me", &c.w.op))["user"]["name"].clone();
    let role = |r: &str| p.ok(p.patch(&format!("/orgs/{}/members/{}", c.w.org, c.priya_id), &c.w.op, json!({"role": r})));
    assert_eq!(named(), json!(["priya"]));
    role("guest");
    assert_eq!(named(), json!([me]), "the organisation's admins decide");
    role("member");
    assert_eq!(named(), json!(["priya"]));
    let later = mini_portal::mini_contract::now_ms() + 3_600_000;
    p.ok(p.post(&format!("/orgs/{}/members/{}/offboard", c.w.org, c.priya_id), &c.w.op, json!({"at": later})));
    assert_eq!(named(), json!([me]));
}
