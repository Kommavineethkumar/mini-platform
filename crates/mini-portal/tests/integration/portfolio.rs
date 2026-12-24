//! Prompt 50: a portfolio over two fixture projects, single shared commitments, cross-project dependencies with a
//! cycle check, and a limited viewer who sees only what was shared. One test per case so a failure names it.

use crate::common;
use common::*;
use serde_json::{json, Value};

struct Fx {
    p: TestPortal,
    c: Crew,
    a: String,
    b: String,
    pf: String,
}

fn id_of(v: &Value, key: &str) -> String {
    v[key]["id"].as_str().unwrap().to_string()
}

/// Two projects (API, Billing), a portfolio led by the org admin; Olga (outside Engineering) is a limited viewer.
fn fx() -> Fx {
    let p = start();
    let c = crew(&p);
    let a = c.w.project.clone();
    let b = id_of(&p.ok(p.post(&format!("/workspaces/{}/projects", c.w.eng), &c.w.op, json!({"name": "Billing"}))), "project");
    let olga = id_of(&p.ok(p.get("/me", &c.outsider)), "user");
    let made = p.ok(p.post(
        &format!("/orgs/{}/portfolios", c.w.org),
        &c.w.op,
        json!({"name": "Q3 delivery", "projectIds": [a, b], "viewerUserIds": [olga]}),
    ));
    let pf = id_of(&made, "portfolio");
    Fx { p, c, a, b, pf }
}

impl Fx {
    fn milestone(&self, project: &str, title: &str, due: &str) -> String {
        id_of(
            &self.p.ok(self.p.post(
                &format!("/projects/{project}/milestones"),
                &self.c.w.op,
                json!({"title": title, "description": "secret detail", "dueDate": due}),
            )),
            "milestone",
        )
    }
    fn task(&self, project: &str, title: &str, milestone: Option<&str>) -> String {
        id_of(
            &self.p.ok(self.p.post(
                &format!("/projects/{project}/tasks"),
                &self.c.w.op,
                json!({"title": title, "notes": "secret notes", "milestoneId": milestone}),
            )),
            "task",
        )
    }
    fn share(&self, kind: &str, item: &str) -> String {
        id_of(&self.p.ok(self.p.post(&format!("/portfolios/{}/shares", self.pf), &self.c.w.op, json!({"kind": kind, "itemId": item}))), "share")
    }
    fn depend(&self, kind: &str, item: &str, share: &str) -> Resp {
        self.p.post(
            &format!("/portfolios/{}/dependencies", self.pf),
            &self.c.w.op,
            json!({"dependentKind": kind, "dependentId": item, "shareId": share}),
        )
    }
    fn lead(&self) -> Value {
        self.p.ok(self.p.get(&format!("/portfolios/{}", self.pf), &self.c.w.op))
    }
    fn record_current_review(&self) -> Resp {
        self.p.post(&format!("/portfolios/{}/reviews", self.pf), &self.c.w.op, json!({"reviewVersion": self.lead()["reviewVersion"]}))
    }
    fn viewer(&self) -> Value {
        self.p.ok(self.p.get(&format!("/portfolios/{}", self.pf), &self.c.outsider))
    }
}

fn is_cycle(r: &Resp) -> bool {
    r.0 == 400 && r.1["error"]["detail"]["reason"] == "dependency_cycle"
}

#[test]
fn only_the_lead_and_listed_viewers_can_open_a_portfolio() {
    let f = fx();
    assert_eq!(f.p.get(&format!("/portfolios/{}", f.pf), &f.c.rahul).0, 404);
    assert_eq!(f.lead()["view"], "lead");
    assert_eq!(f.viewer()["view"], "limited");
}

#[test]
fn sharing_needs_a_manager_of_the_owning_project() {
    let f = fx();
    let m = f.milestone(&f.a, "Ship API", "2030-01-01");
    let r = f.p.post(&format!("/portfolios/{}/shares", f.pf), &f.c.rahul, json!({"kind": "milestone", "itemId": m}));
    assert_eq!(r.0, 403);
    f.share("milestone", &m);
}

#[test]
fn a_dependency_inside_one_project_is_refused() {
    let f = fx();
    let m1 = f.milestone(&f.a, "One", "2030-01-01");
    let m2 = f.milestone(&f.a, "Two", "2030-01-02");
    let s = f.share("milestone", &m1);
    assert_eq!(f.depend("milestone", &m2, &s).0, 400);
}

#[test]
fn a_cross_project_cycle_is_refused() {
    let f = fx();
    let ma = f.milestone(&f.a, "Ship API", "2030-01-01");
    let mb = f.milestone(&f.b, "Launch billing", "2030-02-01");
    let (sa, sb) = (f.share("milestone", &ma), f.share("milestone", &mb));
    assert_eq!(f.depend("milestone", &mb, &sa).0, 200);
    assert!(is_cycle(&f.depend("milestone", &ma, &sb)));
}

#[test]
fn task_level_dependencies_are_recorded_and_cycle_checked() {
    let f = fx();
    let ta = f.task(&f.a, "API endpoint", None);
    let ta2 = f.task(&f.a, "API docs", None);
    let tb = f.task(&f.b, "Invoice screen", None);
    let (sa, sb) = (f.share("task", &ta), f.share("task", &tb));
    // Invoice screen waits on the API endpoint.
    assert_eq!(f.depend("task", &tb, &sa).0, 200);
    // API docs wait on the invoice screen; docs are not shared, but the edge is still recorded for the lead.
    assert_eq!(f.depend("task", &ta2, &sb).0, 200);
    // The endpoint waiting on the invoice screen would close the loop endpoint -> screen -> endpoint.
    assert!(is_cycle(&f.depend("task", &ta, &sb)));
    let lead = f.lead();
    assert_eq!(lead["dependencies"].as_array().unwrap().len(), 2);
}

#[test]
fn a_cycle_through_a_milestones_tasks_is_refused() {
    let f = fx();
    let ma = f.milestone(&f.a, "API milestone", "2030-01-01");
    let mb = f.milestone(&f.b, "Billing milestone", "2030-01-01");
    let ta = f.task(&f.a, "API task", Some(&ma));
    let tb = f.task(&f.b, "Billing task", Some(&mb));
    let (sma, smb) = (f.share("milestone", &ma), f.share("milestone", &mb));
    // API task waits on the Billing milestone, which waits on the Billing task...
    assert_eq!(f.depend("task", &ta, &smb).0, 200);
    // ...so the Billing task waiting on the API milestone (which waits on the API task) closes a loop.
    let r = f.depend("task", &tb, &sma);
    assert!(is_cycle(&r), "{:?}", r);
}

#[test]
fn an_in_project_task_dependency_added_after_cross_project_links_cannot_close_a_loop() {
    let f = fx();
    let ta = f.task(&f.a, "API endpoint", None);
    let ta2 = f.task(&f.a, "API docs", None);
    let tb = f.task(&f.b, "Invoice screen", None);
    let (sa, sb) = (f.share("task", &ta), f.share("task", &tb));
    // Invoice screen waits on the API endpoint, and the API docs wait on the invoice screen.
    assert_eq!(f.depend("task", &tb, &sa).0, 200);
    assert_eq!(f.depend("task", &ta2, &sb).0, 200);
    // The endpoint waiting on the docs (same project, so a plain task dependency) closes endpoint -> docs -> screen -> endpoint.
    let r = f.p.post(&format!("/tasks/{ta}/dependencies"), &f.c.w.op, json!({"dependsOnTaskId": ta2}));
    assert!(is_cycle(&r), "{:?}", r);
    // The reverse direction is not a loop and still works.
    let ok = f.p.post(&format!("/tasks/{ta2}/dependencies"), &f.c.w.op, json!({"dependsOnTaskId": ta}));
    assert_eq!(ok.0, 200, "{:?}", ok);
}

#[test]
fn a_changed_due_date_shows_as_a_late_commitment_and_at_risk() {
    let f = fx();
    let ma = f.milestone(&f.a, "Ship API", "2030-01-01");
    let mb = f.milestone(&f.b, "Launch billing", "2030-02-01");
    let sa = f.share("milestone", &ma);
    f.share("milestone", &mb);
    f.depend("milestone", &mb, &sa);
    assert!(f.lead()["atRisk"].as_array().unwrap().is_empty());
    f.p.ok(f.p.patch(&format!("/milestones/{ma}"), &f.c.w.op, json!({"dueDate": "2020-01-01"})));
    let lead = f.lead();
    assert_eq!(lead["atRisk"].as_array().unwrap().len(), 1);
    let item = lead["items"].as_array().unwrap().iter().find(|i| i["itemId"] == ma.as_str()).unwrap();
    assert_eq!(item["due"], "2020-01-01");
    assert_eq!(item["late"], true);
}

#[test]
fn withdrawn_sharing_disappears_for_the_viewer_but_not_the_lead() {
    let f = fx();
    let ma = f.milestone(&f.a, "Ship API", "2030-01-01");
    let mb = f.milestone(&f.b, "Launch billing", "2030-02-01");
    let sa = f.share("milestone", &ma);
    f.share("milestone", &mb);
    f.depend("milestone", &mb, &sa);
    assert_eq!(f.viewer()["dependencies"].as_array().unwrap().len(), 1);
    f.p.ok(f.p.delete(&format!("/portfolios/{}/shares/{sa}", f.pf), &f.c.w.op));
    let v = f.viewer();
    assert_eq!(v["items"].as_array().unwrap().len(), 1);
    assert!(v["dependencies"].as_array().unwrap().is_empty());
    assert!(!v.to_string().contains("Ship API"));
    assert_eq!(f.lead()["withdrawn"].as_array().unwrap().len(), 1);
    // A withdrawn commitment cannot take new dependencies.
    let mc = f.milestone(&f.b, "Other", "2030-03-01");
    assert_eq!(f.depend("milestone", &mc, &sa).0, 400);
}

#[test]
fn the_viewer_sees_no_notes_unshared_titles_or_counts() {
    let f = fx();
    let ma = f.milestone(&f.a, "Ship API", "2030-01-01");
    f.milestone(&f.a, "Internal cleanup", "2030-01-01");
    f.task(&f.a, "Hidden task title", Some(&ma));
    f.share("milestone", &ma);
    let text = f.viewer().to_string();
    for leak in ["secret detail", "secret notes", "Internal cleanup", "Hidden task title", "totalTasks", "doneTasks", "atRisk", "risks", "review", "removedSince", "changes", "previousDue", "decisionOwner"] {
        assert!(!text.contains(leak), "viewer view leaks {leak}: {text}");
    }
    assert_eq!(f.viewer()["items"].as_array().unwrap().len(), 1);
}

fn item<'a>(v: &'a Value, id: &str) -> &'a Value {
    v["items"].as_array().unwrap().iter().find(|i| i["itemId"] == id).unwrap()
}

fn changes(v: &Value, id: &str) -> Vec<String> {
    item(v, id)["changes"].as_array().unwrap().iter().map(|c| c.as_str().unwrap().to_owned()).collect()
}

fn reasons(v: &Value) -> Vec<String> {
    v["risks"][0]["reasons"].as_array().unwrap().iter().map(|c| c.as_str().unwrap().to_owned()).collect()
}

#[test]
fn nothing_is_marked_changed_until_the_lead_reviews() {
    let f = fx();
    let ma = f.milestone(&f.a, "Ship API", "2030-01-01");
    f.share("milestone", &ma);
    let lead = f.lead();
    assert!(lead["review"].is_null());
    assert!(item(&lead, &ma).get("changes").is_none());
}

#[test]
fn the_read_path_marks_what_changed_since_the_last_review() {
    let f = fx();
    let (m1, m2, m3) = (
        f.milestone(&f.a, "Ship API", "2030-01-01"),
        f.milestone(&f.a, "Docs", "2030-01-01"),
        f.milestone(&f.b, "Billing", "2030-01-01"),
    );
    f.share("milestone", &m1);
    let s2 = f.share("milestone", &m2);
    f.share("milestone", &m3);
    let before = f.p.ok(f.record_current_review());
    assert!(before["review"]["id"].as_str().unwrap().starts_with("pfr_"));
    let quiet = f.lead();
    assert!(quiet["review"]["reviewedAt"].is_number());
    assert!(changes(&quiet, &m1).is_empty());
    // After the review: m1 moves its date, m2 is withdrawn, m3 closes and a new milestone is shared.
    f.p.ok(f.p.patch(&format!("/milestones/{m1}"), &f.c.w.op, json!({"dueDate": "2030-06-01"})));
    f.p.ok(f.p.delete(&format!("/portfolios/{}/shares/{s2}", f.pf), &f.c.w.op));
    f.p.ok(f.p.patch(&format!("/milestones/{m3}"), &f.c.w.op, json!({"status": "closed"})));
    let m4 = f.milestone(&f.b, "Pricing", "2030-02-01");
    f.share("milestone", &m4);
    let lead = f.lead();
    assert_eq!(changes(&lead, &m1), ["due_changed"]);
    assert_eq!(item(&lead, &m1)["previousDue"], "2030-01-01");
    assert_eq!(changes(&lead, &m3), ["completed"]);
    assert_eq!(changes(&lead, &m4), ["added"]);
    let gone = lead["removedSince"]["items"].as_array().unwrap();
    assert_eq!(gone.len(), 1);
    assert_eq!(gone[0]["itemId"], m2.as_str());
    // Reopening the closed one is a change from the earlier snapshot only if it was closed then; here it is back to its old state.
    f.p.ok(f.p.patch(&format!("/milestones/{m3}"), &f.c.w.op, json!({"status": "open"})));
    assert!(changes(&f.lead(), &m3).is_empty());
    // A new review resets the marks.
    f.p.ok(f.record_current_review());
    assert!(changes(&f.lead(), &m1).is_empty());
}

#[test]
fn a_reopened_blocker_is_at_risk_and_names_who_decides() {
    let f = fx();
    let ma = f.milestone(&f.a, "Ship API", "2030-01-01");
    let mb = f.milestone(&f.b, "Launch billing", "2030-03-01");
    f.p.ok(f.p.patch(&format!("/projects/{}", f.a), &f.c.w.op, json!({"leadUserId": f.c.rahul_id})));
    f.p.ok(f.p.patch(&format!("/milestones/{ma}"), &f.c.w.op, json!({"status": "closed"})));
    let sa = f.share("milestone", &ma);
    f.share("milestone", &mb);
    assert_eq!(f.depend("milestone", &mb, &sa).0, 200);
    f.p.ok(f.record_current_review());
    assert!(f.lead()["risks"].as_array().unwrap().is_empty());
    // The blocker was done at the review and is open again: at risk, owned by the blocker project's lead.
    f.p.ok(f.p.patch(&format!("/milestones/{ma}"), &f.c.w.op, json!({"status": "open"})));
    let lead = f.lead();
    assert_eq!(changes(&lead, &ma), ["reopened"]);
    assert_eq!(reasons(&lead), ["reopened_blocker"]);
    assert_eq!(lead["atRisk"].as_array().unwrap().len(), 1);
    let owner = &lead["risks"][0]["decisionOwner"];
    assert_eq!(owner["userId"], f.c.rahul_id.as_str());
    assert_eq!(owner["source"], "project_lead");
}

#[test]
fn a_blocker_due_after_its_dependent_is_at_risk_and_falls_back_to_the_portfolio_lead() {
    let f = fx();
    let ma = f.milestone(&f.a, "Ship API", "2030-06-01");
    let mb = f.milestone(&f.b, "Launch billing", "2030-03-01");
    let sa = f.share("milestone", &ma);
    f.share("milestone", &mb);
    assert_eq!(f.depend("milestone", &mb, &sa).0, 200);
    let lead = f.lead();
    assert_eq!(reasons(&lead), ["blocker_due_after_dependent"]);
    // Project A has no lead, so the decision falls to the portfolio lead, and says so.
    assert_eq!(lead["risks"][0]["decisionOwner"]["source"], "portfolio_lead");
    assert_eq!(lead["risks"][0]["decisionOwner"]["userId"], lead["portfolio"]["leadUserId"]);
    // A late blocker adds its own reason.
    f.p.ok(f.p.patch(&format!("/milestones/{ma}"), &f.c.w.op, json!({"dueDate": "2020-01-01"})));
    f.p.ok(f.p.patch(&format!("/milestones/{mb}"), &f.c.w.op, json!({"dueDate": "2030-03-01"})));
    assert_eq!(reasons(&f.lead()), ["late_blocker"]);
    // Once the blocker is done there is no risk left.
    f.p.ok(f.p.patch(&format!("/milestones/{ma}"), &f.c.w.op, json!({"status": "closed"})));
    assert!(f.lead()["risks"].as_array().unwrap().is_empty());
}

#[test]
fn the_viewer_gets_no_review_marker_risk_or_counts_after_a_review_and_changes() {
    let f = fx();
    let ma = f.milestone(&f.a, "Ship API", "2030-06-01");
    let mb = f.milestone(&f.b, "Launch billing", "2030-03-01");
    let sa = f.share("milestone", &ma);
    f.share("milestone", &mb);
    f.depend("milestone", &mb, &sa);
    f.p.ok(f.record_current_review());
    f.p.ok(f.p.patch(&format!("/milestones/{ma}"), &f.c.w.op, json!({"dueDate": "2020-01-01"})));
    let viewer = f.viewer();
    for key in ["review", "risks", "atRisk", "removedSince", "withdrawn"] {
        assert!(viewer.get(key).is_none(), "viewer has {key}");
    }
    assert!(item(&viewer, &ma).get("changes").is_none());
    assert!(item(&viewer, &ma).get("previousDue").is_none());
    for dep in viewer["dependencies"].as_array().unwrap() {
        assert!(dep.get("changes").is_none() && dep.get("decisionOwner").is_none());
    }
    // A viewer cannot mark the portfolio reviewed, and a stranger cannot find it.
    assert_eq!(f.p.post(&format!("/portfolios/{}/reviews", f.pf), &f.c.outsider, json!({})).0, 403);
    assert_eq!(f.p.post(&format!("/portfolios/{}/reviews", f.pf), &f.c.lena, json!({})).0, 404);
}

#[test]
fn a_person_lists_only_the_portfolios_they_lead_or_may_view() {
    let f = fx();
    let url = format!("/orgs/{}/portfolios", f.c.w.org);
    let lead = f.p.ok(f.p.get(&url, &f.c.w.op));
    assert_eq!(lead["portfolios"][0]["id"], f.pf.as_str());
    assert_eq!(lead["portfolios"][0]["role"], "lead");
    let viewer = f.p.ok(f.p.get(&url, &f.c.outsider));
    assert_eq!(viewer["portfolios"][0]["role"], "viewer");
    assert_eq!(viewer["portfolios"][0].as_object().unwrap().len(), 3);
    // Lena was never listed: she sees an empty list, not a refusal that hints the portfolio exists.
    assert!(f.p.ok(f.p.get(&url, &f.c.lena))["portfolios"].as_array().unwrap().is_empty());
}

#[test]
fn portfolio_review_does_not_mark_a_newer_unseen_commitment_as_reviewed() {
    let f = fx();
    let m = f.milestone(&f.a, "Ship API", "2030-01-01");
    f.share("milestone", &m);
    let path = format!("/portfolios/{}/reviews", f.pf);
    let earlier = f.p.ok(f.record_current_review());
    let seen = f.lead();
    let second_session = f.p.ok(f.p.call("POST", "/auth/login", None, Some(json!({"email": "admin@acme.test", "password": "correct horse"}))));
    let second_token = second_session["token"].as_str().unwrap();
    f.p.ok(f.p.call("PATCH", &format!("/milestones/{m}"), Some(second_token), Some(json!({"dueDate": "2030-02-01"}))));
    let (status, refusal) = f.p.post(&path, &f.c.w.op, json!({"reviewVersion": seen["reviewVersion"]}));
    assert_eq!(status, 409, "{refusal}");
    assert_eq!(refusal["error"]["detail"]["reason"], "portfolio_review_stale");
    let current = f.lead();
    assert_ne!(current["reviewVersion"], seen["reviewVersion"]);
    assert_eq!(current["review"], earlier["review"]);
    assert_eq!(current["items"][0]["due"], "2030-02-01");
    assert_eq!(current["items"][0]["changes"], json!(["due_changed"]));
    assert!(f.viewer().get("reviewVersion").is_none());
    for body in [json!({}), json!({"reviewVersion": null})] {
        let (status, refusal) = f.p.post(&path, &f.c.w.op, body);
        assert_eq!(status, 409, "{refusal}");
        assert_eq!(refusal["error"]["detail"]["reason"], "portfolio_review_version_required");
        assert_eq!(refusal["error"]["message"], "Update Team Board before marking this portfolio reviewed.");
    }
    let unchanged = f.lead();
    assert_eq!(unchanged["review"], earlier["review"]);
    assert_eq!(unchanged["items"][0]["changes"], json!(["due_changed"]));

    let recorded = f.p.ok(f.p.post(&path, second_token, json!({"reviewVersion": current["reviewVersion"]})));
    assert_ne!(recorded["review"], earlier["review"]);
    let confirmed = f.lead();
    assert_eq!(confirmed["review"], recorded["review"]);
    assert_eq!(confirmed["items"][0]["changes"], json!([]));
    // Another session's review advances the baseline even without a further milestone edit.
    assert_eq!(f.p.post(&path, &f.c.w.op, json!({"reviewVersion": current["reviewVersion"]})).0, 409);
}

#[test]
fn a_portfolio_opens_for_active_members_and_shows_the_lead_what_their_projects_allow() {
    let f = fx();
    let (org, at) = (&f.c.w.org, format!("/portfolios/{}", f.pf));
    let olga = id_of(&f.p.ok(f.p.get("/me", &f.c.outsider)), "user");
    f.p.ok(f.p.delete(&format!("/orgs/{org}/members/{olga}"), &f.c.w.op));
    let again = f.p.login("olga@acme.test");
    assert_eq!(f.p.get(&at, &again).0, 404, "a listed viewer who left the organization");
    // back in the organization, the portfolio is not among what came back with them
    f.p.ok(f.p.post(&format!("/orgs/{org}/members/{olga}/restore"), &f.c.w.op, json!({})));
    let again = f.p.login("olga@acme.test");
    assert_eq!(f.p.get(&at, &again).0, 404, "the seat ended with the membership");
    assert!(f.p.ok(f.p.get(&format!("/orgs/{org}/portfolios"), &again))["portfolios"].as_array().unwrap().is_empty());

    // Rahul leads one over the same two projects, then keeps a seat in one of them, then in none
    let made = f.p.ok(f.p.post(&format!("/orgs/{org}/portfolios"), &f.c.rahul, json!({"name": "Mine", "projectIds": [f.a, f.b]})));
    let mine = format!("/portfolios/{}", id_of(&made, "portfolio"));
    assert_eq!(f.p.ok(f.p.get(&mine, &f.c.rahul))["view"], "lead");
    f.p.ok(f.p.post(&format!("/projects/{}/members", f.a), &f.c.w.op, json!({"userId": f.c.rahul_id, "role": "member"})));
    f.p.ok(f.p.delete(&format!("/workspaces/{}/members/{}", f.c.w.eng, f.c.rahul_id), &f.c.w.op));
    if f.p.get(&format!("/projects/{}", f.a), &f.c.rahul).0 != 200 {
        f.p.ok(f.p.post(&format!("/projects/{}/members", f.a), &f.c.w.op, json!({"userId": f.c.rahul_id, "role": "member"})));
    }
    let seen = f.p.ok(f.p.get(&mine, &f.c.rahul));
    assert_eq!(seen["view"], "limited", "the whole view needs every project");
    let role = |t: &str| f.p.ok(f.p.get(&format!("/orgs/{org}/portfolios"), t))["portfolios"].clone();
    assert_eq!(role(&f.c.rahul)[0]["role"], "viewer");
    f.p.ok(f.p.delete(&format!("/projects/{}/members/{}", f.a, f.c.rahul_id), &f.c.w.op));
    assert_eq!(f.p.get(&mine, &f.c.rahul).0, 404);
    assert_eq!(role(&f.c.rahul), json!([]));
}
