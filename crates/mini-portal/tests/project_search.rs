//! "Search this project" (Prompt 24): shared task titles, published notes and research packets of one project, with
//! visibility re-checked on every call and old revisions marked historical.
mod common;
use common::*;
use serde_json::{json, Value};

fn search(p: &TestPortal, project: &str, tok: &str, q: &str) -> (u16, Value) {
    p.get(
        &format!("/projects/{project}/search?q={}", q.replace(' ', "%20")),
        tok,
    )
}

fn titles(v: &Value) -> Vec<String> {
    let mut t: Vec<String> = v["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["title"].as_str().unwrap().to_string())
        .collect();
    t.sort();
    t
}

fn snap(p: &TestPortal, org: &str, tok: &str, body: Value) -> String {
    p.ok(p.post(&format!("/orgs/{org}/snapshots"), tok, body))["snapshot"]["id"]
        .as_str()
        .unwrap()
        .to_string()
}

fn packet(title: &str, revision: i64, urls: &[(&str, &str)]) -> String {
    let entries: Vec<Value> = urls
        .iter()
        .map(|(t, u)| json!({"url": u, "title": t, "addedAt": 1}))
        .collect();
    json!({"type": "research-packet", "version": 1, "title": title, "revision": revision, "entries": entries}).to_string()
}

fn by_title<'a>(v: &'a Value, title: &str) -> &'a Value {
    v["results"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["title"] == title)
        .unwrap_or_else(|| panic!("no result {title}: {v}"))
}

#[test]
fn identical_titles_in_two_projects_stay_in_their_own_project() {
    let p = start();
    let c = crew(&p);
    let a = c.w.project.clone();
    // A second project with the very same name, in another workspace.
    let b = p.ok(p.post(
        &format!("/workspaces/{}/projects", c.w.support),
        &c.w.op,
        json!({"name": "Mini 1.4"}),
    ))["project"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    for (project, tok) in [(&a, &c.rahul), (&b, &c.outsider)] {
        p.ok(p.post(
            &format!("/projects/{project}/tasks"),
            tok,
            json!({"title": "Pick the database"}),
        ));
        snap(
            &p,
            &c.w.org,
            tok,
            json!({"title": "Database decision", "kind": "note", "visibility": "org", "projectId": project, "content": format!("Decided for {project}")}),
        );
    }
    // Shared elsewhere or privately: never part of project A's search.
    snap(
        &p,
        &c.w.org,
        &c.rahul,
        json!({"title": "Database decision (private link)", "kind": "note", "visibility": "link", "projectId": a, "content": "link only"}),
    );
    snap(
        &p,
        &c.w.org,
        &c.rahul,
        json!({"title": "Database decision (workspace)", "kind": "note", "visibility": "org", "workspaceId": c.w.eng, "content": "workspace only"}),
    );
    snap(
        &p,
        &c.w.org,
        &c.rahul,
        json!({"title": "Database chat", "kind": "conversation", "visibility": "org", "projectId": a, "content": "User: hi"}),
    );

    for tok in [&c.rahul, &c.w.op] {
        let found = p.ok(search(&p, &a, tok, "database"));
        assert_eq!(
            titles(&found),
            vec!["Database decision", "Pick the database"],
            "{found}"
        );
        for r in found["results"].as_array().unwrap() {
            assert_eq!(r["projectId"], a.as_str());
            assert_eq!(r["projectName"], "Mini 1.4");
        }
        assert_eq!(found["project"]["workspaceName"], "Engineering");
        assert_eq!(
            by_title(&found, "Database decision")["snippet"],
            format!("Decided for {a}")
        );
        assert_eq!(by_title(&found, "Database decision")["source"], "note");
        assert_eq!(by_title(&found, "Pick the database")["source"], "task");
    }
    // B's members find B's twin items only; Engineering's members cannot even see that B exists.
    let other = p.ok(search(&p, &b, &c.outsider, "database"));
    assert_eq!(
        titles(&other),
        vec!["Database decision", "Pick the database"]
    );
    assert!(other["results"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["projectId"] == b.as_str()));
    assert_eq!(search(&p, &b, &c.rahul, "database").0, 404);
    assert_eq!(search(&p, &a, &c.outsider, "database").0, 404);
    // A query that matches nothing, and an empty query that lists everything shared here.
    assert!(p.ok(search(&p, &a, &c.rahul, "kubernetes"))["results"]
        .as_array()
        .unwrap()
        .is_empty());
    assert_eq!(p.ok(search(&p, &a, &c.rahul, ""))["total"], 2);
}

#[test]
fn a_newly_revoked_membership_stops_results_and_opening() {
    let p = start();
    let c = crew(&p);
    let project = c.w.project.clone();
    let (tess, tess_id) = p.join(
        &c.w.op,
        &c.w.org,
        "tess@acme.test",
        "member",
        &[&c.w.support],
    );
    p.ok(p.post(
        &format!("/projects/{project}/members"),
        &c.w.op,
        json!({"userId": tess_id, "role": "member"}),
    ));
    let task = p.ok(p.post(
        &format!("/projects/{project}/tasks"),
        &c.rahul,
        json!({"title": "Rollout checklist"}),
    ))["task"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let note = snap(
        &p,
        &c.w.org,
        &c.rahul,
        json!({"title": "Rollout decision", "kind": "note", "visibility": "org", "projectId": project, "content": "Ship Tuesday"}),
    );
    // Tess shared something herself while she was a member.
    let own = snap(
        &p,
        &c.w.org,
        &tess,
        json!({"title": "Rollout notes from Tess", "kind": "note", "visibility": "org", "projectId": project, "content": "mine"}),
    );

    let before = p.ok(search(&p, &project, &tess, "rollout"));
    assert_eq!(
        titles(&before),
        vec![
            "Rollout checklist",
            "Rollout decision",
            "Rollout notes from Tess"
        ]
    );
    assert_eq!(p.get(&format!("/snapshots/{note}"), &tess).0, 200);

    p.ok(p.delete(&format!("/projects/{project}/members/{tess_id}"), &c.w.op));
    // Every call re-checks: no results, the project is hidden, and the results she already has no longer open.
    assert_eq!(search(&p, &project, &tess, "rollout").0, 404);
    assert_eq!(p.get(&format!("/snapshots/{note}"), &tess).0, 404);
    assert_eq!(
        p.get(&format!("/snapshots/{own}"), &tess).0,
        404,
        "not even her own project snapshot"
    );
    assert_eq!(p.get(&format!("/tasks/{task}"), &tess).0, 404);
    // Members who still belong are unaffected.
    assert_eq!(p.ok(search(&p, &project, &c.rahul, "rollout"))["total"], 3);
}

#[test]
fn the_current_decision_is_marked_and_superseded_context_is_historical() {
    let p = start();
    let c = crew(&p);
    let project = c.w.project.clone();
    let org = c.w.org.clone();
    let note = |title: &str, content: &str| {
        snap(
            &p,
            &org,
            &c.rahul,
            json!({"title": title, "kind": "note", "visibility": "org", "projectId": project, "content": content}),
        )
    };
    let old_note = note("Database decision", "We will use MySQL.");
    std::thread::sleep(std::time::Duration::from_millis(5));
    let new_note = note("Database decision", "Superseded: we will use Postgres.");
    let report = |title: &str, content: String| {
        snap(
            &p,
            &org,
            &c.rahul,
            json!({"title": title, "kind": "report", "visibility": "org", "projectId": project, "content": content}),
        )
    };
    let v1 = report(
        "Vendor shortlist",
        packet(
            "Vendor shortlist",
            1,
            &[("Acme pricing", "https://acme.example/pricing")],
        ),
    );
    let v2 = report(
        "Vendor shortlist (v2)",
        packet(
            "Vendor shortlist",
            2,
            &[("Globex pricing", "https://globex.example/pricing")],
        ),
    );

    let all = p.ok(search(&p, &project, &c.rahul, ""));
    let row = |id: &str| {
        all["results"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == id)
            .unwrap()
            .clone()
    };
    assert_eq!(row(&new_note)["historical"], false);
    assert!(row(&new_note)["supersededBy"].is_null());
    assert_eq!(row(&old_note)["historical"], true);
    assert_eq!(row(&old_note)["supersededBy"], new_note.as_str());
    assert_eq!(row(&v2)["source"], "packet");
    assert_eq!(row(&v2)["revision"], 2);
    assert_eq!(row(&v2)["historical"], false);
    assert_eq!(row(&v1)["historical"], true);
    assert_eq!(row(&v1)["supersededBy"], v2.as_str());
    // Newest first.
    let order: Vec<&str> = all["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap())
        .collect();
    assert!(
        order.iter().position(|i| *i == v2).unwrap() < order.iter().position(|i| *i == v1).unwrap()
    );

    // A match only in the old context still names the current decision it was replaced by.
    let mysql = p.ok(search(&p, &project, &c.rahul, "mysql"));
    assert_eq!(mysql["results"].as_array().unwrap().len(), 1);
    assert_eq!(mysql["results"][0]["supersededBy"], new_note.as_str());
    // Packet entries are searchable; the snippet lists the pages.
    let acme = p.ok(search(&p, &project, &c.rahul, "acme.example"));
    assert_eq!(acme["results"][0]["id"], v1.as_str());
    assert!(acme["results"][0]["snippet"]
        .as_str()
        .unwrap()
        .starts_with("1 page: Acme pricing"));

    // Deleting (revoking) the current revision makes the previous one current again; the revoked one is gone.
    p.ok(p.delete(&format!("/orgs/{org}/snapshots/{v2}"), &c.rahul));
    let after = p.ok(search(&p, &project, &c.rahul, "vendor"));
    assert_eq!(after["results"].as_array().unwrap().len(), 1);
    assert_eq!(after["results"][0]["id"], v1.as_str());
    assert_eq!(after["results"][0]["historical"], false);
    assert_eq!(p.get(&format!("/snapshots/{v2}"), &c.rahul).0, 404);
}

#[test]
fn long_or_control_queries_are_refused() {
    let p = start();
    let c = crew(&p);
    assert_eq!(search(&p, &c.w.project, &c.rahul, &"x".repeat(201)).0, 400);
    assert_eq!(
        p.get(&format!("/projects/{}/search?q=%07", c.w.project), &c.rahul)
            .0,
        400
    );
    assert_eq!(search(&p, "prj_missing", &c.rahul, "x").0, 404);
}
