//! Projects, milestones, dependencies, check-ins, event routing and rollup summaries.

use crate::common;
use common::*;
use serde_json::{json, Value};

#[test]
fn migration_and_project_metadata_follow_project_roles() {
    let p = start();
    let c = crew(&p);
    let created = p.ok(p.post(
        &format!("/workspaces/{}/projects", c.w.eng),
        &c.priya,
        json!({
            "name": "Planning project",
            "description": "  project\nmetadata  ",
            "status": "planned",
            "targetDate": "2027-03-01",
            "leadUserId": c.rahul_id
        }),
    ));
    assert_eq!(created["project"]["description"], "project\nmetadata");
    assert_eq!(created["project"]["status"], "planned");
    assert_eq!(created["project"]["targetDate"], "2027-03-01");
    assert_eq!(created["project"]["leadUserId"], c.rahul_id);
    assert_eq!(
        p.post(
            &format!("/workspaces/{}/projects", c.w.eng),
            &c.priya,
            json!({"name": "Invalid lead", "leadUserId": "usr_missing"})
        )
        .0,
        400
    );

    let db_path = p._dir.as_ref().unwrap().path().join("portal.db");
    let db = rusqlite::Connection::open(db_path).unwrap();
    let version: i64 = db
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(version, mini_portal::store::sqlite::SCHEMA_VERSION);
    for (table, expected) in [
        (
            "projects",
            vec!["description", "status", "target_date", "lead_user_id"],
        ),
        ("tasks", vec!["milestone_id"]),
    ] {
        let mut stmt = db.prepare(&format!("PRAGMA table_info({table})")).unwrap();
        let names: Vec<String> = stmt
            .query_map([], |r| r.get(1))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for column in expected {
            assert!(
                names.iter().any(|n| n == column),
                "missing {table}.{column}"
            );
        }
    }
    for table in ["milestones", "task_dependencies", "project_updates"] {
        let found: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                [table],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(found, 1, "missing table {table}");
    }

    let project = format!("/projects/{}", c.w.project);
    // Workspace/project member cannot change metadata until made a project manager.
    assert_eq!(
        p.patch(&project, &c.rahul, json!({"description": "delivery"}))
            .0,
        403
    );
    assert_eq!(
        p.patch(&project, &c.lena, json!({"status": "paused"})).0,
        403
    );
    assert_eq!(
        p.patch(&project, &c.outsider, json!({"status": "paused"}))
            .0,
        404
    );

    p.ok(p.put(
        &format!("{project}/members"),
        &c.w.op,
        json!({"members": [{"userId": c.rahul_id, "role": "manager"}]}),
    ));
    let changed = p.ok(p.patch(&project, &c.rahul, json!({
        "description": "  Ship the release  ", "status": "at_risk", "targetDate": "2027-01-15", "leadUserId": c.rahul_id
    })));
    assert_eq!(changed["project"]["description"], "Ship the release");
    assert_eq!(changed["project"]["status"], "at_risk");
    assert_eq!(changed["project"]["targetDate"], "2027-01-15");
    assert_eq!(changed["project"]["leadUserId"], c.rahul_id);
    assert_eq!(
        p.patch(&project, &c.rahul, json!({"status": "unknown"})).0,
        400
    );
    assert_eq!(
        p.patch(&project, &c.rahul, json!({"targetDate": "2027-02-30"}))
            .0,
        400
    );
    let cleared = p.ok(p.patch(
        &project,
        &c.rahul,
        json!({"targetDate": null, "leadUserId": null}),
    ));
    assert!(cleared["project"]["targetDate"].is_null());
    assert!(cleared["project"]["leadUserId"].is_null());
}

#[test]
fn milestones_dependencies_and_project_rollups_stay_consistent() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let ws = format!("/workspaces/{}", c.w.eng);
    p.ok(p.put(
        &format!("{project}/members"),
        &c.w.op,
        json!({"members": [{"userId": c.rahul_id, "role": "manager"}]}),
    ));
    p.ok(p.patch(&project, &c.rahul, json!({"leadUserId": c.rahul_id})));

    let milestone = p.ok(p.post(
        &format!("{project}/milestones"),
        &c.rahul,
        json!({"title": "Release", "description": "1.4", "dueDate": "2026-12-30"}),
    ))["milestone"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    p.ok(p.patch(
        &format!("/milestones/{milestone}"),
        &c.rahul,
        json!({"title": "Release 1.4", "dueDate": "2026-12-31"}),
    ));
    assert_eq!(
        p.patch(
            &format!("/milestones/{milestone}"),
            &c.lena,
            json!({"status": "closed"})
        )
        .0,
        403
    );
    let workspace_milestone = p.ok(p.post(
        &format!("{ws}/milestones"),
        &c.priya,
        json!({"title": "Workspace goal"}),
    ))["milestone"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(
        p.post(
            &format!("{project}/milestones"),
            &c.lena,
            json!({"title": "Guest cannot manage"})
        )
        .0,
        403
    );

    let blocker = p.ok(p.post(
        &format!("{project}/tasks"),
        &c.rahul,
        json!({"title": "Unfinished blocker", "milestoneId": milestone, "due": "2020-01-01"}),
    ))["task"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let waiting = p.ok(p.post(
        &format!("{project}/tasks"),
        &c.rahul,
        json!({"title": "Waiting", "milestoneId": milestone, "due": "2020-01-02"}),
    ))["task"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let workspace_task = p.ok(p.post(&format!("{project}/tasks"), &c.rahul, json!({"title": "Workspace milestone task", "milestoneId": workspace_milestone, "column": "done"})))
        ["task"]["id"].as_str().unwrap().to_string();

    let dep = p.ok(p.post(
        &format!("/tasks/{waiting}/dependencies"),
        &c.rahul,
        json!({"dependsOnTaskId": blocker}),
    ));
    assert_eq!(dep["task"]["blocked"], true);
    assert_eq!(dep["task"]["blockedBy"][0]["id"], blocker);
    let cycle = p.post(
        &format!("/tasks/{blocker}/dependencies"),
        &c.rahul,
        json!({"dependsOnTaskId": waiting}),
    );
    assert_eq!(cycle.0, 400);
    assert_eq!(cycle.1["error"]["detail"]["reason"], "dependency_cycle");
    let self_dependency = p.post(
        &format!("/tasks/{waiting}/dependencies"),
        &c.rahul,
        json!({"dependsOnTaskId": waiting}),
    );
    assert_eq!(self_dependency.0, 400);
    assert_eq!(
        self_dependency.1["error"]["detail"]["reason"],
        "dependency_cycle"
    );

    let blocked_move = p.post(
        &format!("/tasks/{waiting}/move"),
        &c.rahul,
        json!({"column": "doing"}),
    );
    assert_eq!(blocked_move.0, 409);
    assert_eq!(
        blocked_move.1["error"]["detail"]["reason"],
        "blocked_by_dependencies"
    );
    assert_eq!(
        blocked_move.1["error"]["detail"]["blockers"][0]["id"],
        blocker
    );
    p.ok(p.post(
        &format!("/tasks/{waiting}/move"),
        &c.rahul,
        json!({"column": "doing", "force": true}),
    ));
    assert_eq!(
        p.ok(p.get(&format!("{project}/summary"), &c.rahul))["summary"]["tasks"]["blocked"],
        1
    );

    let milestones = p.ok(p.get(&format!("{project}/milestones"), &c.rahul));
    let release = milestones["milestones"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == milestone)
        .unwrap();
    assert_eq!(release["totalTasks"], 2);
    assert_eq!(release["doneTasks"], 0);
    let workspace_list = p.ok(p.get(&format!("{ws}/milestones"), &c.rahul));
    assert_eq!(workspace_list["milestones"].as_array().unwrap().len(), 2);
    assert_eq!(
        ids(
            &p.ok(p.get(&format!("{project}/board?milestone={milestone}"), &c.rahul)),
            "tasks"
        ),
        ["Unfinished blocker", "Waiting"]
    );
    assert_eq!(
        ids(
            &p.ok(p.get(
                &format!("/orgs/{}/tasks?milestone={milestone}", c.w.org),
                &c.rahul
            )),
            "tasks"
        ),
        ["Unfinished blocker", "Waiting"]
    );
    assert_eq!(
        p.ok(p.get(
            &format!("/orgs/{}/tasks?milestone=none", c.w.org),
            &c.rahul
        ))["tasks"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
    assert_eq!(
        p.ok(p.get(&format!("{project}/board?milestone=none"), &c.rahul))["tasks"]
            .as_array()
            .unwrap()
            .len(),
        0
    );

    // Completing the blocker releases the task, and the dependency response reports current progress.
    p.ok(p.post(
        &format!("/tasks/{blocker}/move"),
        &c.rahul,
        json!({"column": "done"}),
    ));
    let progress = p.ok(p.get(&format!("{project}/milestones"), &c.rahul));
    let release = progress["milestones"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == milestone)
        .unwrap();
    assert_eq!(release["doneTasks"], 1);
    let waiting_now = p.ok(p.get(&format!("/tasks/{waiting}"), &c.rahul))["task"].clone();
    assert_eq!(waiting_now["blocked"], false);
    assert_eq!(waiting_now["blockedBy"][0]["done"], true);
    p.ok(p.delete(
        &format!("/tasks/{waiting}/dependencies/{blocker}"),
        &c.rahul,
    ));
    assert_eq!(
        p.ok(p.get(&format!("/tasks/{waiting}"), &c.rahul))["task"]["blockedBy"]
            .as_array()
            .unwrap()
            .len(),
        0
    );

    // Deleting a milestone detaches tasks without deleting them.
    p.ok(p.delete(&format!("/milestones/{workspace_milestone}"), &c.priya));
    assert!(
        p.ok(p.get(&format!("/tasks/{workspace_task}"), &c.rahul))["task"]["milestoneId"].is_null()
    );
    p.ok(p.patch(
        &format!("/tasks/{waiting}"),
        &c.rahul,
        json!({"milestoneId": null}),
    ));
    assert!(p.ok(p.get(&format!("/tasks/{waiting}"), &c.rahul))["task"]["milestoneId"].is_null());

    let summary = p.ok(p.get(&format!("{project}/summary"), &c.rahul))["summary"].clone();
    assert_eq!(summary["tasks"]["total"], 3);
    assert_eq!(summary["tasks"]["done"], 2);
    assert_eq!(summary["tasks"]["open"], 1);
    assert_eq!(
        summary["tasks"]["overdue"], 1,
        "the unfinished task is overdue"
    );
    assert_eq!(summary["tasks"]["blocked"], 0);
    assert_eq!(summary["milestones"]["closed"], 0);
    assert_eq!(summary["lead"]["name"], "rahul");
    assert_eq!(
        summary["tasks"]["byColumn"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["count"].as_u64().unwrap())
            .sum::<u64>(),
        3
    );
    assert_eq!(summary["memberCount"], 1);

    let summaries = p.ok(p.get(&format!("{ws}/projects/summary"), &c.rahul));
    assert_eq!(summaries["projects"].as_array().unwrap().len(), 1);
    assert_eq!(summaries["projects"][0]["tasks"]["total"], 3);
}

#[test]
fn summaries_scope_dependency_reads_and_follow_cross_workspace_blockers() {
    let p = start();
    let w = world(&p);
    let create_project = |workspace, name| {
        p.ok(p.post(
            &format!("/workspaces/{workspace}/projects"),
            &w.op,
            json!({"name": name}),
        ))["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let sibling = create_project(&w.eng, "Sibling");
    let support = create_project(&w.support, "Support project");
    p.ok(p.put(
        &format!("/projects/{support}/board"),
        &w.op,
        json!({"columns": [{"id": "todo", "name": "To do"}, {"id": "doing", "name": "Resolved"}]}),
    ));
    let create_task = |project, title| {
        p.ok(p.post(
            &format!("/projects/{project}/tasks"),
            &w.op,
            json!({"title": title}),
        ))["task"]["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let waiting = create_task(&w.project, "Waiting");
    let sibling_task = create_task(&sibling, "Sibling work");
    let blocker = create_task(&support, "External blocker");
    let unrelated = create_task(&support, "Unrelated dependent");

    let store = &p.portal.as_ref().unwrap().state().store;
    let project_edges = vec![
        (waiting.clone(), blocker.clone()),
        (waiting, sibling_task.clone()),
    ];
    let mut workspace_edges = project_edges.clone();
    workspace_edges.push((sibling_task.clone(), blocker.clone()));
    let mut all_edges = workspace_edges.clone();
    all_edges.push((unrelated, blocker.clone()));
    // The public dependency endpoint accepts only same-board edges.
    p.rt.block_on(store.write(move |tx| {
        let author = tx.task_by_id(&all_edges[0].0)?.unwrap().created_by;
        for (dependent, blocker) in &all_edges {
            tx.insert_task_dependency(dependent, blocker, &author, mini_contract::now_ms())?;
        }
        Ok(())
    }))
    .unwrap();

    for (project_id, mut expected) in [
        (Some(w.project.clone()), project_edges),
        (None, workspace_edges),
    ] {
        let workspace_id = w.eng.clone();
        let mut actual =
            p.rt.block_on(store.read(move |tx| {
                tx.project_summary_dependency_edges(&workspace_id, project_id.as_deref())
            }))
            .unwrap();
        actual.sort_unstable();
        expected.sort_unstable();
        assert_eq!(actual, expected);
    }

    let assert_summary = |blocked| {
        let project = p.ok(p.get(&format!("/projects/{}/summary", w.project), &w.op));
        let workspace = p.ok(p.get(&format!("/workspaces/{}/projects/summary", w.eng), &w.op));
        let in_workspace = workspace["projects"]
            .as_array()
            .unwrap()
            .iter()
            .find(|summary| summary["project"]["id"] == w.project)
            .unwrap();
        assert_eq!(in_workspace["tasks"], project["summary"]["tasks"]);
        assert_eq!(in_workspace["tasks"]["total"], 1);
        assert_eq!(in_workspace["tasks"]["blocked"], blocked);
    };
    assert_summary(1);
    p.ok(p.post(
        &format!("/tasks/{sibling_task}/move"),
        &w.op,
        json!({"column": "done", "force": true}),
    ));
    assert_summary(1);
    p.ok(p.post(
        &format!("/tasks/{blocker}/move"),
        &w.op,
        json!({"column": "doing"}),
    ));
    assert_summary(0);
}

#[test]
fn project_updates_redact_secrets_and_stream_only_to_project_members() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);

    // the crew's joins are events too (ruling 20); the outsider's check below reads what comes after them (the live head)
    let feed = format!("/orgs/{}/events", c.w.org);
    let stream = p.sse(&feed, &c.rahul, None);
    assert_eq!(stream.status, 200);
    let ready = stream.next_event(WAIT).unwrap();
    assert_eq!(ready.event, "ready");
    let feed_head = ready.json()["head"].as_u64().unwrap();
    let secret = p.post(&format!("{project}/updates"), &c.rahul, json!({"health": "at_risk", "title": "Release", "body": "sk-proj-AbCd1234EfGh5678IjKl9012"}));
    assert_eq!(secret.0, 400);
    assert_eq!(secret.1["error"]["detail"]["code"], "secret_detected");

    let (status, created) = p.post(&format!("{project}/updates"), &c.rahul, json!({"health": "on_track", "title": "Weekly check-in", "body": "Build and tests are progressing."}));
    assert_eq!(status, 201, "{created}");
    let update_id = created["update"]["id"].as_str().unwrap().to_string();
    assert_eq!(created["update"]["author"]["name"], "rahul");
    let event = stream
        .collect_until("project_update.created", WAIT)
        .unwrap();
    assert_eq!(event[0].json()["scope"]["projectId"], c.w.project);

    let outsider_events = p.ok(p.get(&format!("{feed}?since={feed_head}"), &c.outsider));
    assert!(outsider_events["events"].as_array().unwrap().is_empty());
    // page by page, back to the first one, each of them once
    for n in 0..4 {
        p.post(&format!("{project}/updates"), &c.rahul, json!({"health": "on_track", "body": format!("Day {n}")}));
    }
    let all: Vec<Value> = p.ok(p.get(&format!("{project}/updates"), &c.rahul))["updates"].as_array().unwrap().clone();
    let (mut seen, mut at): (Vec<Value>, String) = (vec![], String::new());
    loop {
        let page = p.ok(p.get(&format!("{project}/updates?limit=2{at}"), &c.rahul))["updates"].as_array().unwrap().clone();
        let Some(last) = page.last() else { break };
        at = format!("&before={}&beforeId={}", last["createdAt"], last["id"].as_str().unwrap());
        seen.extend(page);
    }
    assert_eq!(seen.len(), 5);
    assert_eq!(seen, all);
    let none = p.ok(p.get(&format!("{project}/updates?before={}", all[4]["createdAt"]), &c.rahul));
    assert!(none["updates"].as_array().unwrap().is_empty());
    for u in &all[..4] {
        p.ok(p.delete(&format!("/project-updates/{}", u["id"].as_str().unwrap()), &c.w.op));
    }
    let list = p.ok(p.get(&format!("{project}/updates?limit=1"), &c.rahul));
    assert_eq!(list["updates"].as_array().unwrap().len(), 1);
    assert_eq!(list["updates"][0]["id"], update_id);
    assert_eq!(
        p.ok(p.get(&format!("{project}/summary"), &c.rahul))["summary"]["latestUpdate"]["health"],
        "on_track"
    );
    assert_eq!(
        p.post(
            &format!("{project}/updates"),
            &c.lena,
            json!({"health": "on_track", "body": "Guest"})
        )
        .0,
        403
    );
    p.ok(p.delete(&format!("/project-updates/{update_id}"), &c.w.op));
    assert!(
        p.ok(p.get(&format!("{project}/summary"), &c.rahul))["summary"]["latestUpdate"].is_null()
    );
}

#[test]
fn summaries_hide_projects_the_caller_cannot_view() {
    let p = start();
    let c = crew(&p);
    assert_eq!(
        p.get(
            &format!("/workspaces/{}/projects/summary", c.w.eng),
            &c.outsider
        )
        .0,
        404
    );
    assert_eq!(
        p.get(&format!("/projects/{}/summary", c.w.project), &c.outsider)
            .0,
        404
    );
    let visible = p.ok(p.get(
        &format!("/workspaces/{}/projects/summary", c.w.eng),
        &c.rahul,
    ));
    assert_eq!(visible["projects"].as_array().unwrap().len(), 1);
    let bad = p.patch(
        &format!("/projects/{}", c.w.project),
        &c.rahul,
        json!({"leadUserId": "usr_missing"}),
    );
    assert_eq!(
        bad.0, 403,
        "ordinary project members cannot update metadata"
    );
}

/// `force` moves a card past its unfinished blockers only for people who run the project: a project manager, a
/// workspace admin, an org owner or admin. A member who sends it gets the same 409 and blocker list as without it,
/// and an agent writing for anyone, a manager included, cannot use it.
#[test]
fn only_project_managers_and_admins_can_force_past_blockers() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let (pat, pat_id) = p.join(&c.w.op, &c.w.org, "pat@acme.test", "member", &[&c.w.eng]);
    p.ok(p.put(&format!("{project}/members"), &c.w.op, json!({"members": [{"userId": pat_id, "role": "manager"}]})));
    let task = |title: &str| {
        p.ok(p.post(&format!("{project}/tasks"), &c.rahul, json!({"title": title})))["task"]["id"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let blocker = task("Unfinished blocker");
    let waiting = |title: &str| {
        let id = task(title);
        p.ok(p.post(&format!("/tasks/{id}/dependencies"), &c.rahul, json!({"dependsOnTaskId": blocker})));
        id
    };
    let force = |id: &str, who: &str, body: serde_json::Value| p.post(&format!("/tasks/{id}/move"), who, body);
    let refused = |r: (u16, serde_json::Value)| {
        assert_eq!(r.0, 409, "{}", r.1);
        assert_eq!(r.1["error"]["detail"]["reason"], "blocked_by_dependencies");
        assert_eq!(r.1["error"]["detail"]["blockers"][0]["id"], blocker);
    };
    let can_force = |who: &str| p.ok(p.get(&format!("{project}/board"), who))["can"]["force"].clone();

    // a member can write tasks but not force: the same answer as an old client that sends no `force`
    let card = waiting("Member tries");
    assert_eq!(can_force(&c.rahul), false);
    refused(force(&card, &c.rahul, json!({"column": "doing", "force": true})));
    refused(force(&card, &c.rahul, json!({"column": "doing"})));

    // an agent writing for a project manager cannot use the manager's override either
    refused(force(&card, &pat, json!({"column": "doing", "force": true, "via": "Triage"})));

    // the project manager, a workspace admin and the org owner can
    for (who, title) in [(&pat, "Manager forces"), (&c.priya, "Workspace admin forces"), (&c.w.op, "Owner forces")] {
        assert_eq!(can_force(who), true, "{title}");
        let card = waiting(title);
        let moved = p.ok(force(&card, who, json!({"column": "doing", "force": true})));
        assert_eq!(moved["task"]["column"], "doing", "{title}");
        assert_eq!(moved["task"]["blocked"], true, "{title}: forcing moves the card, it does not drop the blocker");
    }

    // a guest reads the board but neither writes nor forces
    assert_eq!(can_force(&c.lena), false);
}

#[test]
#[ignore = "requires offline-installed Portal UI dependencies and Corepack"]
fn rendered_workspace_and_check_in_each_post_once_to_a_disposable_portal() {
    let p = start();
    let c = crew(&p);
    let w = &c.w;
    let other = p.ok(p.post(
        &format!("/workspaces/{}/projects", w.support),
        &w.op,
        json!({"name": "Mini 1.4"}),
    ));
    let other_id = other["project"]["id"].as_str().unwrap();
    let status = std::process::Command::new("corepack")
        .args([
            "pnpm",
            "--filter",
            "@mini-app/portal",
            "exec",
            "vitest",
            "run",
            "src/name-dialog.test.ts",
            "src/projects-search-debounce.test.ts",
            "-t",
            "disposable Portal",
        ])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P196_URL", &p.base)
        .env("MINI_P196_ADMIN", &w.op)
        .env("MINI_P196_ORG", &w.org)
        .env("MINI_P196_ENG", &w.eng)
        .env("MINI_P196_SUPPORT", &w.support)
        .env("MINI_P196_PROJECT", &w.project)
        .env("MINI_P196_OTHER", other_id)
        .status()
        .unwrap();
    assert!(status.success());

    let list = p.ok(p.get(&format!("/orgs/{}/workspaces", w.org), &w.op));
    assert_eq!(
        list["workspaces"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|workspace| workspace["name"] == "Design team"
                && workspace["slug"] == "design-team")
            .count(),
        1
    );
    let updates = p.ok(p.get(&format!("/projects/{}/updates", w.project), &w.op));
    let updates = updates["updates"].as_array().unwrap();
    assert_eq!(updates.len(), 1);
    assert_eq!(updates[0]["body"], "One recorded synthetic check-in");
    let neighbour = p.ok(p.get(&format!("/projects/{other_id}/updates"), &w.op));
    assert!(neighbour["updates"].as_array().unwrap().is_empty());
}

#[test]
fn manual_checkin_operation_is_exact_and_removed_operation_cannot_recreate_update() {
    let mut p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let route = format!("{project}/check-in-operations/fixture-checkin-operation-1");
    let body = json!({"health":"on_track","body":"Synthetic update", "expectedAuthorId": c.rahul_id,
        "expectedOrgId": c.w.org, "expectedWorkspaceId": c.w.eng});
    assert_eq!(p.ok(p.get(&route, &c.rahul))["state"], "not_recorded");
    assert_eq!(p.post(&route, &c.w.op, body.clone()).0, 403);
    let mut moved = body.clone();
    moved["expectedWorkspaceId"] = json!(c.w.support);
    assert_eq!(p.post(&route, &c.rahul, moved).0, 409);
    assert_eq!(p.ok(p.get(&route, &c.rahul))["state"], "not_recorded");
    let held_original = body.clone();
    let recorded = p.ok(p.post(&route, &c.rahul, body.clone()));
    assert_eq!(recorded["state"], "recorded");
    let id = recorded["update"]["id"].as_str().unwrap();
    assert_eq!(p.ok(p.get(&route, &c.rahul)), recorded);
    // Deliver the held original after the explicit retry. Both share the same operation.
    assert_eq!(p.ok(p.post(&route, &c.rahul, held_original)), recorded);
    let mut changed = body.clone();
    changed["body"] = json!("Newer draft");
    assert_eq!(p.post(&route, &c.rahul, changed).0, 409);
    assert_eq!(p.get(&route, &c.lena).0, 403);
    assert_eq!(p.ok(p.get(&route, &c.w.op))["state"], "not_recorded");

    // A POST is already recorded when the reply is no longer available to the recovering reader.
    let previous = p.portal.take().unwrap();
    p.rt.block_on(previous.shutdown());
    let p = start_at(p._dir.as_ref().unwrap().path(), false, vec![]);
    assert_eq!(p.ok(p.get(&route, &c.rahul)), recorded);
    assert_eq!(p.ok(p.get(&format!("{project}/updates"), &c.rahul))["updates"].as_array().unwrap().len(), 1);
    p.ok(p.delete(&format!("/project-updates/{id}"), &c.w.op));
    let removed = p.ok(p.get(&route, &c.rahul));
    assert_eq!(removed["state"], "removed");
    assert!(removed.get("update").is_none());
    assert_eq!(p.ok(p.post(&route, &c.rahul, body)), removed);
    assert!(p.ok(p.get(&format!("{project}/updates"), &c.rahul))["updates"].as_array().unwrap().is_empty());
    p.ok(p.delete(&format!("/orgs/{}/members/{}", c.w.org, c.rahul_id), &c.w.op));
    let denied = p.get(&route, &c.rahul);
    assert!(matches!(denied.0, 401 | 403 | 404));
    assert!(denied.1.get("state").is_none());
}

#[test]
#[ignore = "requires offline-installed Check-ins UI dependencies and Corepack"]
fn rendered_checkin_retries_before_delayed_original_without_duplicate_or_snapshot() {
    let portal = start();
    let crew = crew(&portal);
    let w = &crew.w;
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/checkin", "exec", "vitest", "run", "test/receipt-recovery.ui.test.tsx",
            "-t", "joins a delayed original"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P197_LOOPBACK", &portal.base)
        .env("MINI_P197_AUTHOR", &crew.rahul)
        .env("MINI_P197_READER", &crew.priya)
        .env("MINI_P197_ORG", &w.org)
        .env("MINI_P197_WORKSPACE", &w.eng)
        .env("MINI_P197_PROJECT", &w.project)
        .status()
        .unwrap();
    assert!(status.success());

    let updates = portal.ok(portal.get(&format!("/projects/{}/updates", w.project), &crew.priya));
    let rows = updates["updates"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0]["body"].as_str().unwrap().contains("Reviewed pending check-in"));
    assert!(!rows[0]["body"].as_str().unwrap().contains("Newer private typing"));
    let snapshots = portal.ok(portal.get(&format!("/orgs/{}/snapshots", w.org), &w.op));
    assert!(snapshots["snapshots"].as_array().unwrap().is_empty());
}

#[test]
#[ignore = "requires pinned earlier Mini CLI and offline Check-ins UI dependencies"]
fn rendered_checkin_uses_earlier_portal_without_automatically_reposting() {
    use sha2::{Digest, Sha256};
    use std::{path::Path, process::{Child, Command, Stdio}, time::{Duration, Instant}};
    struct StopOnDrop(Child);
    impl Drop for StopOnDrop {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let binary = std::fs::canonicalize(std::env::var_os("MINI_P197_EARLIER_BINARY").expect("earlier Mini CLI path")).unwrap();
    let mut digest = Sha256::new();
    std::io::copy(&mut std::fs::File::open(&binary).unwrap(), &mut digest).unwrap();
    assert_eq!(format!("{:x}", digest.finalize()), std::env::var("MINI_P197_EARLIER_SHA256").expect("earlier fixture digest"));
    let dir = tempfile::tempdir().unwrap();
    let banner = dir.path().join("startup");
    let _process = StopOnDrop(Command::new(binary)
        .args(["portal", "--listen", "127.0.0.1:0", "--data"]).arg(dir.path())
        .env_clear().env("HOME", dir.path()).env("MINI_LOG_DIR", dir.path())
        .stdout(std::fs::File::create(&banner).unwrap()).stderr(Stdio::null()).stdin(Stdio::null())
        .spawn().unwrap());
    let deadline = Instant::now() + Duration::from_secs(8);
    let (url, code) = loop {
        let out = std::fs::read_to_string(&banner).unwrap_or_default();
        let url = out.lines().find_map(|line| line.strip_prefix("Mini portal running at ")).and_then(|rest| rest.split_whitespace().next());
        let code = out.lines().find_map(|line| line.trim().strip_prefix("Setup code: "));
        if let (Some(url), Some(code)) = (url, code) { break (url.to_owned(), code.to_owned()); }
        assert!(Instant::now() < deadline, "earlier Portal must issue a disposable setup code and bind loopback");
        std::thread::sleep(Duration::from_millis(20));
    };
    assert!(url.starts_with("http://127.0.0.1:"));
    std::fs::remove_file(&banner).unwrap();
    let portal = TestPortal {
        rt: tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap(),
        portal: None,
        base: format!("{url}/portal/v1"),
        agent: ureq::Agent::config_builder().http_status_as_error(false).proxy(None).timeout_global(Some(Duration::from_secs(6))).build().into(),
        _dir: None, setup_code: Some(code),
    };
    let crew = crew(&portal);
    let w = &crew.w;
    assert!(Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/checkin", "exec", "vitest", "run",
            "test/receipt-recovery.ui.test.tsx", "-t", "against an earlier Portal"])
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P197_EARLIER_LOOPBACK", &portal.base)
        .env("MINI_P197_AUTHOR", &crew.rahul)
        .env("MINI_P197_READER", &crew.priya)
        .env("MINI_P197_ORG", &w.org)
        .env("MINI_P197_WORKSPACE", &w.eng)
        .env("MINI_P197_PROJECT", &w.project)
        .status().unwrap().success());
    let updates = portal.ok(portal.get(&format!("/projects/{}/updates", w.project), &crew.priya));
    assert_eq!(updates["updates"].as_array().unwrap().len(), 1);
}
