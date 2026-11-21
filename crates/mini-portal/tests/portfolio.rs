//! Prompt 50: a portfolio over two fixture projects, single shared commitments, cross-project dependencies with a
//! cycle check, and a limited viewer who sees only what was shared. One test per case so a failure names it.

mod common;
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
    for leak in ["secret detail", "secret notes", "Internal cleanup", "Hidden task title", "totalTasks", "doneTasks", "atRisk"] {
        assert!(!text.contains(leak), "viewer view leaks {leak}: {text}");
    }
    assert_eq!(f.viewer()["items"].as_array().unwrap().len(), 1);
}
