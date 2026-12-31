//! Restoring a removed member (`POST /orgs/{o}/members/{u}/restore`) and listing the people who can still be
//! restored (`GET /orgs/{o}/members?status=removed`).

use crate::common;
use common::*;
use serde_json::json;

const DAY: i64 = 86_400_000;

fn restore_path(org: &str, user: &str) -> String {
    format!("/orgs/{org}/members/{user}/restore")
}

fn remove(p: &TestPortal, by: &str, org: &str, user: &str) -> Resp {
    p.call("DELETE", &format!("/orgs/{org}/members/{user}"), Some(by), None)
}

/// Moves the removal back in time, as if it had happened `ago` ms ago.
fn removed_ago(p: &TestPortal, org: &str, user: &str, ago: i64) {
    let state = p.portal.as_ref().unwrap().state().clone();
    let (org, user) = (org.to_string(), user.to_string());
    p.rt.block_on(state.store.write(move |tx| {
        let mut m = tx.org_member(&org, &user)?.expect("member row");
        m.offboard_at = Some(mini_portal::mini_contract::now_ms() - ago);
        tx.upsert_org_member(&m)
    }))
    .unwrap();
}

fn restore_rows(p: &TestPortal, op: &str, org: &str) -> usize {
    let a = p.ok(p.get(&format!("/orgs/{org}/audit?action=member.restore&limit=500"), op));
    a["audit"].as_array().unwrap().len()
}

fn status_of(p: &TestPortal, op: &str, org: &str, user: &str) -> String {
    let all = p.ok(p.get(&format!("/orgs/{org}/members?status=removed"), op));
    let active = p.ok(p.get(&format!("/orgs/{org}/members"), op));
    [all, active]
        .iter()
        .flat_map(|v| v["members"].as_array().unwrap().clone())
        .find(|m| m["userId"] == user)
        .map(|m| m["status"].as_str().unwrap().to_string())
        .unwrap_or_else(|| "gone".into())
}

#[test]
fn restore_keeps_the_role_writes_one_audit_row_and_is_idempotent() {
    let p = start();
    let w = world(&p);
    let (_, ana) = p.join(&w.op, &w.org, "ana@acme.test", "approver", &[&w.eng]);
    p.ok(remove(&p, &w.op, &w.org, &ana));
    assert_eq!(status_of(&p, &w.op, &w.org, &ana), "removed");

    let r = p.ok(p.post(&restore_path(&w.org, &ana), &w.op, json!({})));
    assert_eq!(r["member"]["userId"], ana.as_str());
    assert_eq!(r["member"]["status"], "active");
    assert_eq!(r["member"]["role"], "approver", "the previous role comes back");
    assert!(r["member"]["offboardAt"].is_null());
    assert!(r["member"]["transferTo"].is_null());
    assert_eq!(restore_rows(&p, &w.op, &w.org), 1);

    // again: the same answer, no second audit row
    let again = p.ok(p.post(&restore_path(&w.org, &ana), &w.op, json!({})));
    assert_eq!(again["member"], r["member"]);
    assert_eq!(restore_rows(&p, &w.op, &w.org), 1);
    assert_eq!(status_of(&p, &w.op, &w.org, &ana), "active");

    // a person who was never removed is just as fine
    let (_, ben) = p.join(&w.op, &w.org, "ben@acme.test", "member", &[]);
    assert_eq!(p.post(&restore_path(&w.org, &ben), &w.op, json!({})).0, 200);
    assert_eq!(restore_rows(&p, &w.op, &w.org), 1);
}

#[test]
fn restore_is_refused_for_the_wrong_people_and_the_wrong_state() {
    let p = start();
    let w = world(&p);
    let (member, _) = p.join(&w.op, &w.org, "mia@acme.test", "member", &[]);
    let (admin, _) = p.join(&w.op, &w.org, "priya@acme.test", "admin", &[]);
    let (olga, olga_id) = p.join(&w.op, &w.org, "olga@acme.test", "owner", &[]);
    let (_, ana) = p.join(&w.op, &w.org, "ana@acme.test", "member", &[]);
    let (outsider, v) = p.register("out@else.test", "Out", None);
    let outsider_id = v["user"]["id"].as_str().unwrap().to_string();
    p.ok(remove(&p, &w.op, &w.org, &ana));

    // someone without ManageMembers, and someone outside the org
    let r = p.post(&restore_path(&w.org, &ana), &member, json!({}));
    assert_eq!(r.0, 403, "{}", r.1);
    assert_eq!(r.1["error"]["code"], "forbidden");
    // the org does not exist for someone outside it
    assert_eq!(p.post(&restore_path(&w.org, &ana), &outsider, json!({})).0, 404);
    assert_eq!(status_of(&p, &w.op, &w.org, &ana), "removed");

    // an admin cannot bring back an owner; an owner can
    p.ok(remove(&p, &w.op, &w.org, &olga_id));
    let r = p.post(&restore_path(&w.org, &olga_id), &admin, json!({}));
    assert_eq!(r.0, 403, "{}", r.1);
    assert_eq!(r.1["error"]["message"], "Only an owner can restore an owner.");
    assert_eq!(status_of(&p, &w.op, &w.org, &olga_id), "removed");
    let r = p.ok(p.post(&restore_path(&w.org, &olga_id), &w.op, json!({})));
    assert_eq!(r["member"]["role"], "owner");
    assert_eq!(restore_rows(&p, &w.op, &w.org), 1);
    let _ = olga;

    // unknown user, and a person who was never a member
    assert_eq!(p.post(&restore_path(&w.org, "usr_nobody"), &w.op, json!({})).0, 404);
    assert_eq!(p.post(&restore_path(&w.org, &outsider_id), &w.op, json!({})).0, 404);

    // someone still being offboarded is not removed yet
    let future = mini_portal::mini_contract::now_ms() + 3_600_000;
    let (_, sam) = p.join(&w.op, &w.org, "sam@acme.test", "member", &[]);
    p.ok(p.post(&format!("/orgs/{}/members/{sam}/offboard", w.org), &w.op, json!({"at": future})));
    let r = p.post(&restore_path(&w.org, &sam), &w.op, json!({}));
    assert_eq!(r.0, 409, "{}", r.1);
    assert_eq!(r.1["error"]["detail"]["code"], "not_removed");
}

#[test]
fn restore_after_the_window_is_refused_and_the_person_is_not_listed() {
    let p = start();
    let w = world(&p);
    let (_, ana) = p.join(&w.op, &w.org, "ana@acme.test", "member", &[]);
    let (_, ben) = p.join(&w.op, &w.org, "ben@acme.test", "member", &[]);
    p.ok(remove(&p, &w.op, &w.org, &ana));
    p.ok(remove(&p, &w.op, &w.org, &ben));
    removed_ago(&p, &w.org, &ana, 30 * DAY + 1000);
    removed_ago(&p, &w.org, &ben, 29 * DAY + DAY / 2);

    let r = p.post(&restore_path(&w.org, &ana), &w.op, json!({}));
    assert_eq!(r.0, 409, "{}", r.1);
    assert_eq!(r.1["error"]["detail"]["code"], "restore_window_passed");
    assert!(r.1["error"]["message"].as_str().unwrap().contains("30 days"));
    assert_eq!(restore_rows(&p, &w.op, &w.org), 0);

    // the listing: only Ben, with the days he has left (half a day rounds up to 1)
    let l = p.ok(p.get(&format!("/orgs/{}/members?status=removed", w.org), &w.op));
    let rows = l["members"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{l}");
    let b = &rows[0];
    assert_eq!(b["userId"], ben.as_str());
    assert_eq!(b["role"], "member");
    assert_eq!(b["email"], "ben@acme.test");
    assert_eq!(b["daysLeft"], 1);
    let removed_at = b["removedAt"].as_i64().unwrap();
    assert_eq!(b["restoreUntil"].as_i64().unwrap(), removed_at + 30 * DAY);
    assert_eq!(p.post(&restore_path(&w.org, &ben), &w.op, json!({})).0, 200);
}

#[test]
fn the_listing_counts_whole_days_and_is_read_like_the_members_list() {
    let p = start();
    let w = world(&p);
    let (guest, _) = p.join(&w.op, &w.org, "gus@acme.test", "guest", &[]);
    let (_, ana) = p.join(&w.op, &w.org, "ana@acme.test", "admin", &[]);
    p.ok(remove(&p, &w.op, &w.org, &ana));
    let l = p.ok(p.get(&format!("/orgs/{}/members?status=removed", w.org), &w.op));
    assert_eq!(l["members"][0]["daysLeft"], 30);
    assert_eq!(l["members"][0]["role"], "admin", "the previous role");
    removed_ago(&p, &w.org, &ana, 10 * DAY + 3_600_000);
    let l = p.ok(p.get(&format!("/orgs/{}/members?status=removed", w.org), &w.op));
    assert_eq!(l["members"][0]["daysLeft"], 20);
    // the default list is unchanged: no removed people, no window fields
    let all = p.ok(p.get(&format!("/orgs/{}/members", w.org), &w.op));
    assert!(all["members"].as_array().unwrap().iter().all(|m| m["status"] == "active" && m.get("daysLeft").is_none()));
    // a member may read this one like the members list, a guest is told of nobody in it, and a stranger may not
    let (mia, mia_id) = p.join(&w.op, &w.org, "mia@acme.test", "member", &[]);
    let read = |t: &str| p.ok(p.get(&format!("/orgs/{}/members?status=removed", w.org), t))["members"].as_array().unwrap().len();
    assert_eq!((read(&mia), read(&guest)), (1, 0));
    // when somebody leaves, and who takes over from them, is the company's: a guest reads that they are leaving
    let at = mini_portal::mini_contract::now_ms() + DAY;
    let op_id = p.ok(p.get("/me", &w.op))["user"]["id"].as_str().unwrap().to_string();
    let (ned, _) = p.join(&w.op, &w.org, "ned@acme.test", "member", &[]);
    p.ok(p.post(&format!("/orgs/{}/members/{mia_id}/offboard", w.org), &w.op, json!({"transferTo": op_id, "at": at})));
    let row = |t: &str, who: &str| {
        let one = p.ok(p.get(&format!("/orgs/{}/members/{who}", w.org), t))["member"].clone();
        let list = p.ok(p.get(&format!("/orgs/{}/members", w.org), t));
        assert_eq!(list["members"].as_array().unwrap().iter().find(|m| m["userId"] == who), Some(&one));
        (one["status"].clone(), one["offboardAt"].clone(), one["transferTo"].clone())
    };
    assert_eq!(row(&guest, &mia_id), (json!("offboarding"), json!(null), json!(null)));
    assert_eq!(row(&ned, &mia_id), (json!("offboarding"), json!(at), json!(op_id)));
    let (stranger, _) = p.register("who@else.test", "Who", None);
    assert_eq!(p.get(&format!("/orgs/{}/members?status=removed", w.org), &stranger).0, 404);
}

#[test]
fn a_restored_person_signs_in_again_and_gets_none_of_the_old_seats_back() {
    let p = start();
    let w = world(&p);
    let (old, ana) = p.join(&w.op, &w.org, "ana@acme.test", "member", &[&w.eng]);
    p.ok(p.get("/me", &old));
    assert_eq!(p.get(&format!("/workspaces/{}", w.eng), &old).0, 200);
    p.ok(remove(&p, &w.op, &w.org, &ana));
    assert_eq!(p.get("/me", &old).0, 401);

    p.ok(p.post(&restore_path(&w.org, &ana), &w.op, json!({})));
    assert_eq!(p.get("/me", &old).0, 401, "the old token stays dead");
    let login = p.ok(p.call(
        "POST",
        "/auth/login",
        None,
        Some(json!({"email": "ana@acme.test", "password": "correct horse"})),
    ));
    let fresh = login["token"].as_str().unwrap().to_string();
    assert_ne!(fresh, old);
    p.ok(p.get("/me", &fresh));
    let org = p.ok(p.get(&format!("/orgs/{}/members", w.org), &fresh));
    assert!(org["members"].as_array().unwrap().iter().any(|m| m["userId"] == ana.as_str()));
    assert_eq!(p.get(&format!("/workspaces/{}", w.eng), &fresh).0, 404, "the workspace seat is not restored");
}

#[test]
fn remove_and_restore_in_either_order_leave_a_clear_result() {
    let p = start();
    let w = world(&p);
    let (_, ana) = p.join(&w.op, &w.org, "ana@acme.test", "member", &[]);
    // restore first (still active): a no-op; the removal that lands next works
    assert_eq!(p.post(&restore_path(&w.org, &ana), &w.op, json!({})).0, 200);
    assert_eq!(remove(&p, &w.op, &w.org, &ana).0, 200);
    // removing twice answers as it always has
    assert_eq!(remove(&p, &w.op, &w.org, &ana).0, 404);
    // restore, then a second restore and a removal that race behind it
    assert_eq!(p.post(&restore_path(&w.org, &ana), &w.op, json!({})).0, 200);
    assert_eq!(p.post(&restore_path(&w.org, &ana), &w.op, json!({})).0, 200);
    assert_eq!(restore_rows(&p, &w.op, &w.org), 1);
    assert_eq!(remove(&p, &w.op, &w.org, &ana).0, 200);
    assert_eq!(status_of(&p, &w.op, &w.org, &ana), "removed");
    // and they can be restored again: the window starts at the latest removal
    assert_eq!(p.post(&restore_path(&w.org, &ana), &w.op, json!({})).0, 200);
    assert_eq!(restore_rows(&p, &w.op, &w.org), 2);
}

/// The status of every invite of the org, by address.
fn invite_statuses(p: &TestPortal, op: &str, org: &str) -> Vec<(String, String)> {
    let list = p.ok(p.get(&format!("/orgs/{org}/invites"), op));
    let mut out: Vec<(String, String)> = list["invites"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| (i["email"].as_str().unwrap().to_string(), i["status"].as_str().unwrap().to_string()))
        .collect();
    out.sort();
    out
}

#[test]
fn removing_someone_closes_the_invites_to_them_and_the_ones_they_sent() {
    let p = start();
    let w = world(&p);
    let invites = format!("/orgs/{}/invites", w.org);
    let invite = |by: &str, email: &str, ws: &str| p.ok(p.post(&invites, by, json!({"email": email, "workspaceIds": [ws]})))["token"].as_str().unwrap().to_string();
    // two open invites to the same person: joining with one leaves the other, which adds its workspace
    let (first, second) = (invite(&w.op, "ana@acme.test", &w.eng), invite(&w.op, "ana@acme.test", &w.support));
    let (_, v) = p.register("ana@acme.test", "Ana", Some(&first));
    let ana = v["user"]["id"].as_str().unwrap().to_string();
    let (boss, boss_id) = p.join(&w.op, &w.org, "boss@acme.test", "admin", &[]);
    let sent = invite(&boss, "new@acme.test", &w.eng);
    let kept = invite(&w.op, "kept@acme.test", &w.eng);

    p.ok(remove(&p, &w.op, &w.org, &ana));
    p.ok(remove(&p, &w.op, &w.org, &boss_id));
    let is = |email: &str, status: &str| (email.to_string(), status.to_string());
    assert_eq!(
        invite_statuses(&p, &w.op, &w.org),
        [is("ana@acme.test", "accepted"), is("ana@acme.test", "revoked"), is("boss@acme.test", "accepted"), is("kept@acme.test", "pending"), is("new@acme.test", "revoked")]
    );
    let back = p.login("ana@acme.test");
    assert_eq!(p.post("/invites/accept", &back, json!({"token": second})).0, 400);
    let new = json!({"email": "new@acme.test", "name": "New", "password": "correct horse", "inviteToken": sent});
    assert_eq!(p.call("POST", "/auth/register", None, Some(new)).0, 400);
    p.register("kept@acme.test", "Kept", Some(&kept));
    // a new invite brings a removed person back as before
    let again = invite(&w.op, "ana@acme.test", &w.eng);
    p.ok(p.post("/invites/accept", &back, json!({"token": again})));
}

#[test]
fn scheduling_an_offboarding_closes_the_invites_already_out_to_that_person() {
    let p = start();
    let w = world(&p);
    let (ana, ana_id) = p.join(&w.op, &w.org, "ana@acme.test", "member", &[&w.eng]);
    let state = p.portal.as_ref().unwrap().state().clone();
    // an invite from before they joined, still open
    let open = {
        let (org, op) = (w.org.clone(), w.op.clone());
        let by = p.ok(p.get("/me", &op))["user"]["id"].as_str().unwrap().to_string();
        let now = mini_portal::mini_contract::now_ms();
        p.rt.block_on(state.store.write(move |tx| {
            let i = mini_portal::model::Invite {
                id: "inv_open".into(), org_id: org, email: "ana@acme.test".into(), role: mini_portal::model::OrgRole::Member,
                workspace_ids: vec![], project_ids: vec![], message: None, created_by: by, created_at: now, expires_at: now + DAY,
                accepted_at: None, accepted_by: None, revoked_at: None,
            };
            tx.insert_invite(&i, &mini_portal::service::hash_token("open-token"))
        }))
        .unwrap();
        "open-token"
    };
    let later = mini_portal::mini_contract::now_ms() + DAY;
    p.ok(p.post(&format!("/orgs/{}/members/{ana_id}/offboard", w.org), &w.op, json!({"at": later})));
    assert_eq!(p.post("/invites/accept", &ana, json!({"token": open})).0, 400);
    // asking them back by a new invite still calls the offboarding off
    let token = p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": "ana@acme.test"})))["token"].clone();
    p.ok(p.post("/invites/accept", &ana, json!({"token": token})));
    assert_eq!(status_of(&p, &w.op, &w.org, &ana_id), "active");
}

/// The workspace somebody was invited to can be deleted before they accept. They still join, by both ways in.
#[test]
fn an_invite_to_a_workspace_that_was_deleted_still_lets_the_person_in() {
    let p = start();
    let w = world(&p);
    let (kim, _) = p.register("kim@acme.test", "Kim", None);
    let gone = p.ok(p.post(&format!("/orgs/{}/workspaces", w.org), &w.op, json!({"name": "Gone"})))["workspace"]["id"].as_str().unwrap().to_string();
    let invite = |email: &str, places: serde_json::Value| p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": email, "workspaceIds": places})))["token"].clone();
    let (new, both) = (invite("zed@acme.test", json!([gone])), invite("kim@acme.test", json!([gone, w.eng])));
    p.ok(p.call("DELETE", &format!("/workspaces/{gone}"), Some(&w.op), None));

    let zed = p.ok(p.call("POST", "/auth/register", None, Some(json!({"email": "zed@acme.test", "name": "Zed", "password": "correct horse", "inviteToken": new}))));
    let me = p.ok(p.get("/me", zed["token"].as_str().unwrap()));
    assert_eq!((&me["orgs"][0]["id"], &me["orgs"][0]["workspaces"]), (&json!(w.org), &json!([])));
    let joined = p.ok(p.post("/invites/accept", &kim, json!({"token": both})));
    assert_eq!(joined["workspaces"].as_array().unwrap().iter().map(|x| &x["id"]).collect::<Vec<_>>(), [&json!(w.eng)], "the place that is still there");
}

/// Whoever was to take the work over can leave before the day comes. The work then goes the way it does with nobody named.
#[test]
fn work_is_not_handed_to_somebody_who_left_before_the_day() {
    let p = start();
    let w = world(&p);
    let (_, ana) = p.join(&w.op, &w.org, "ana@acme.test", "member", &[&w.eng]);
    let (_, bo) = p.join(&w.op, &w.org, "bo@acme.test", "member", &[&w.eng]);
    let at = mini_portal::mini_contract::now_ms() + DAY;
    p.ok(p.post(&format!("/orgs/{}/members/{ana}/offboard", w.org), &w.op, json!({"at": at, "transferTo": bo})));
    p.ok(remove(&p, &w.op, &w.org, &bo));
    let state = p.portal.as_ref().unwrap().state().clone();
    let n = p.rt.block_on(state.store.write(move |tx| mini_portal::service::orgs::process_due_offboarding(tx, at + 1))).unwrap();
    assert_eq!(n, 1);
    let rows = p.ok(p.get(&format!("/orgs/{}/audit?action=member.remove&limit=20", w.org), &w.op));
    let row = rows["audit"].as_array().unwrap().iter().find(|r| r["targetId"] == ana.as_str()).unwrap().clone();
    assert!(row["detail"]["transferTo"].is_null(), "{row}");
}

/// A removal scheduled for later can be called off: the person is back where they were, with their places and sign-ins.
#[test]
fn a_scheduled_offboarding_is_called_off_by_whoever_may_schedule_it() {
    let p = start();
    let w = world(&p);
    let (admin, _) = p.join(&w.op, &w.org, "adam@acme.test", "admin", &[]);
    let (ana, ana_id) = p.join(&w.op, &w.org, "ana@acme.test", "member", &[&w.eng]);
    let (_, olga_id) = p.join(&w.op, &w.org, "olga@acme.test", "owner", &[]);
    let path = |id: &str| format!("/orgs/{}/members/{id}/offboard", w.org);
    let keep = |by: &str, id: &str| p.call("DELETE", &path(id), Some(by), None);
    let later = mini_portal::mini_contract::now_ms() + DAY;
    let opens = || p.get(&format!("/workspaces/{}", w.eng), &ana).0;

    p.ok(p.post(&path(&ana_id), &admin, json!({"at": later})));
    p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": "ana@acme.test"})));
    assert_eq!(opens(), 404, "their access ends when it is scheduled");
    assert_ne!(keep(&ana, &ana_id).0, 200, "not by the person themself");
    let back = p.ok(keep(&admin, &ana_id));
    assert_eq!((&back["member"]["status"], &back["member"]["offboardAt"], &back["member"]["role"]), (&json!("active"), &json!(null), &json!("member")));
    assert_eq!(opens(), 200, "the same sign-in and the same workspace");
    assert_eq!(invite_statuses(&p, &w.op, &w.org).into_iter().filter(|(e, s)| e == "ana@acme.test" && s == "pending").count(), 0, "nothing is left to accept");
    // Two admins at once: the second changes nothing.
    p.ok(keep(&w.op, &ana_id));
    assert_eq!(restore_rows(&p, &w.op, &w.org), 1);

    // An owner is kept by an owner.
    p.ok(p.post(&path(&olga_id), &w.op, json!({"at": later})));
    assert_eq!(keep(&admin, &olga_id).0, 403);
    p.ok(keep(&w.op, &olga_id));

    // Too late: they were removed meanwhile.
    p.ok(remove(&p, &w.op, &w.org, &ana_id));
    let r = keep(&admin, &ana_id);
    assert_eq!((r.0, &r.1["error"]["detail"]["code"]), (409, &json!("already_removed")), "{}", r.1);
    assert_eq!(keep(&admin, "usr_nobody").0, 404);
}

#[test]
fn an_open_invite_stands_while_whoever_sent_it_may_send_one() {
    let p = start();
    let w = world(&p);
    let invites = format!("/orgs/{}/invites", w.org);
    let invite = |by: &str, email: &str, role: &str| p.ok(p.post(&invites, by, json!({"email": email, "role": role})))["token"].as_str().unwrap().to_string();
    let role = |id: &str, role: &str| p.ok(p.patch(&format!("/orgs/{}/members/{id}", w.org), &w.op, json!({"role": role})));
    let status = |email: &str| invite_statuses(&p, &w.op, &w.org).into_iter().find(|(e, _)| e == email).unwrap().1;
    let (boss, boss_id) = p.join(&w.op, &w.org, "boss@acme.test", "owner", &[]);
    let (lee, lee_id) = p.join(&w.op, &w.org, "lee@acme.test", "admin", &[]);
    invite(&boss, "owner@acme.test", "owner");
    invite(&boss, "one@acme.test", "member");
    invite(&lee, "two@acme.test", "member");
    invite(&w.op, "kept@acme.test", "owner");

    // An admin invites everybody but owners.
    role(&boss_id, "admin");
    assert_eq!((status("owner@acme.test").as_str(), status("one@acme.test").as_str()), ("revoked", "pending"));
    role(&boss_id, "member");
    assert_eq!((status("one@acme.test").as_str(), status("two@acme.test").as_str()), ("revoked", "pending"), "and somebody else's stays");
    // Whoever is on the way out manages nobody.
    let later = mini_portal::mini_contract::now_ms() + DAY;
    p.ok(p.post(&format!("/orgs/{}/members/{lee_id}/offboard", w.org), &w.op, json!({"at": later})));
    assert_eq!((status("two@acme.test").as_str(), status("kept@acme.test").as_str()), ("revoked", "pending"));
}

#[test]
fn an_offboarding_dated_in_the_past_is_a_removal_today() {
    let p = start();
    let w = world(&p);
    let (_, rahul) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[]);
    let before = mini_portal::mini_contract::now_ms();
    let gone = p.ok(p.post(&format!("/orgs/{}/members/{rahul}/offboard", w.org), &w.op, json!({"at": 0})));
    assert_eq!(gone["member"]["status"], "removed");
    assert!(gone["member"]["offboardAt"].as_i64().unwrap() >= before, "{gone}");
    assert_eq!(p.ok(p.post(&restore_path(&w.org, &rahul), &w.op, json!({})))["member"]["status"], "active");
}
