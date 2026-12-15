//! One exact, no-touch project Board projection over a disposable Portal.
mod common;

use common::*;
use mini_portal::{boardcfg::TEAMBOARD_ID, service::hash_token};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

fn spec(c: &Crew, task: &Value) -> String {
    path(
        task["id"].as_str().unwrap(),
        &c.w.org,
        &c.w.eng,
        &c.w.project,
        task["boardId"].as_str().unwrap(),
    )
}

fn path(id: &str, org: &str, workspace: &str, project: &str, board: &str) -> String {
    format!("/tasks/{id}/visible-blockers?orgId={org}&workspaceId={workspace}&projectId={project}&boardId={board}")
}

fn node(task: &Value, column: Option<&str>, state: &str) -> Value {
    json!({"id": task["id"], "title": task["title"], "columnLabel": column, "state": state})
}

fn read(p: &TestPortal, path: &str, token: Option<&str>) -> Resp {
    let (status, headers, body) = p.get_with_headers(path, token, &[]);
    assert!(headers.iter().any(|(k, v)| k == "cache-control" && v == "no-store"));
    (status, body)
}

fn successful_read(p: &TestPortal, path: &str, token: &str) -> Resp {
    let (status, headers, body) = p.get_with_headers(path, Some(token), &[]);
    // On a build without this route, report its actual status and body first.
    assert_eq!(status, 200, "authenticated blocker map returned {status}: {body}");
    assert!(headers.iter().any(|(k, v)| k == "cache-control" && v == "no-store"));
    (status, body)
}

#[test]
fn projects_only_exact_visible_direct_edges_and_current_columns() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let settings = format!("{project}/apps/{TEAMBOARD_ID}/config");
    p.ok(p.put(&settings, &c.w.op, json!({"values": {
        "columns": [
            {"id":"todo","name":"Open"},
            {"id":"review","name":"Review"},
            {"id":"done","name":"Shipped"},
            {"id":"parked","name":"Parked"}
        ],
        "reviewWorkflow": {"reviewColumn":"review","doneColumn":"done","reviewerId":c.rahul_id}
    }})));
    let add = |actor: &str, title: &str, column: &str| {
        p.ok(p.post(&format!("{project}/tasks"), actor, json!({
            "title":title,"column":column,"notes":"Notes are not part of this projection."
        })))["task"].clone()
    };
    let source = add(&c.priya, "Release", "parked");
    let blocker = add(&c.priya, "Documentation", "review");
    let transitive = add(&c.rahul, "Open before documentation", "todo");
    let hidden = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.support), &c.w.op,
        json!({"title":"Documentation"})))["task"].clone();
    let root = source["id"].as_str().unwrap();
    let blocked_by = blocker["id"].as_str().unwrap();
    let board = source["boardId"].as_str().unwrap();
    let map = spec(&c, &source);
    p.ok(p.post(&format!("/tasks/{root}/comments"), &c.priya, json!({"body":"Do not load this task discussion."})));
    p.ok(p.post(&format!("/tasks/{blocked_by}/comments"), &c.priya, json!({"body":"Do not load blocker discussion."})));

    let empty = json!({
        "scope": {"orgId":c.w.org,"workspaceId":c.w.eng,"projectId":c.w.project,"boardId":board},
        "source": node(&source, Some("Parked"), "notDone"),
        "blockers": []
    });
    assert_eq!(successful_read(&p, &map, &c.lena), (200, empty.clone()));
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let ids = (root.to_string(), hidden["id"].as_str().unwrap().to_string());
    let board_id = board.to_string();
    p.rt.block_on(store.write(move |tx| {
        let mis_scoped = tx.task_by_id(&ids.1)?.unwrap();
        let by = mis_scoped.created_by.clone();
        // Old imported links can point off-board. A malformed row can even claim this
        // Board id with a different persisted project/workspace; neither is this Board.
        tx.insert_task_dependency(&ids.0, &ids.1, &by, 1)?;
        let mut mis_scoped = mis_scoped;
        mis_scoped.id = mini_contract::new_id("tsk");
        mis_scoped.board_id = board_id;
        tx.insert_task(&mis_scoped)?;
        tx.insert_task_dependency(&ids.0, &mis_scoped.id, &by, 1)
    })).unwrap();
    assert_eq!(successful_read(&p, &map, &c.lena), (200, empty.clone()));
    assert_eq!(successful_read(&p, &map, &c.w.op), (200, empty.clone()), "the foreign edge is excluded even for admins");

    let denied = read(&p, &map, Some(&c.outsider));
    assert_eq!(denied.0, 404);
    assert_eq!(denied, read(&p, &path("tsk_missing", &c.w.org, &c.w.eng, &c.w.project, board), Some(&c.outsider)));
    for wrong in [
        path("tsk_missing", &c.w.org, &c.w.eng, &c.w.project, board),
        path(root, &c.w.org, &c.w.eng, "prj_missing", board),
        path(root, &c.w.org, &c.w.eng, &c.w.project, "brd_wrong"),
        path(root, &c.w.org, &c.w.support, &c.w.project, board),
        path(root, "org_wrong", &c.w.eng, &c.w.project, board),
        format!("/tasks/{root}/visible-blockers"),
    ] {
        assert_eq!(denied, read(&p, &wrong, Some(&c.rahul)));
    }
    assert_eq!(read(&p, &map, None).0, 401);

    p.ok(p.post(&format!("/tasks/{blocked_by}/dependencies"), &c.rahul,
        json!({"dependsOnTaskId":transitive["id"]})));
    p.ok(p.post(&format!("/tasks/{root}/dependencies"), &c.priya, json!({"dependsOnTaskId":blocked_by})));
    let mut visible = empty.clone();
    visible["blockers"] = json!([node(&blocker, Some("Review"), "notDone")]);
    assert_eq!(successful_read(&p, &map, &c.priya), (200, visible.clone()));
    assert_eq!(successful_read(&p, &map, &c.lena), (200, visible.clone()));

    let board_view = p.ok(p.get(&format!("{project}/board"), &c.rahul));
    let workflow = board_view["board"]["reviewWorkflow"]["revision"].as_str().unwrap();
    p.ok(p.post(&format!("/tasks/{blocked_by}/move"), &c.rahul,
        json!({"column":"done","workflowRevision":workflow})));
    visible["blockers"] = json!([node(&blocker, Some("Shipped"), "done")]);
    assert_eq!(successful_read(&p, &map, &c.priya), (200, visible));

    // An orphan column is unresolved, and malformed workflow must not silently make its last column Done.
    let (org, project_id, blocker_id) = (c.w.org.clone(), c.w.project.clone(), blocked_by.to_string());
    p.rt.block_on(store.write(move |tx| {
        let mut cfg = tx.app_config(&org, TEAMBOARD_ID, "project", &project_id)?.unwrap();
        cfg.values.insert("reviewWorkflow".into(), json!("invalid workflow"));
        tx.put_app_config(&cfg)?;
        let mut row = tx.task_by_id(&blocker_id)?.unwrap();
        row.column_id = "old_column".into();
        tx.update_task(&row)
    })).unwrap();
    let mut unknown = empty.clone();
    unknown["source"] = node(&source, Some("Parked"), "unknown");
    unknown["blockers"] = json!([node(&blocker, None, "unknown")]);
    assert_eq!(successful_read(&p, &map, &c.priya), (200, unknown.clone()));

    p.ok(p.delete(&format!("/tasks/{blocked_by}"), &c.priya));
    unknown["blockers"] = json!([]);
    assert_eq!(successful_read(&p, &map, &c.priya), (200, unknown));
}

#[test]
fn caps_visible_rows_after_filtering_and_does_not_touch_the_session_or_board() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let source = p.ok(p.post(&format!("{project}/tasks"), &c.priya, json!({"title":"Release"})))["task"].clone();
    let root_id = source["id"].as_str().unwrap().to_string();
    let hidden = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.support), &c.w.op,
        json!({"title":"Private elsewhere"})))["task"]["id"].as_str().unwrap().to_string();
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let seed = root_id.clone();
    let limit = mini_portal::tasks::MAX_DEPENDENCIES_PER_TASK;
    p.rt.block_on(store.write(move |tx| {
        let mut row = tx.task_by_id(&hidden)?.unwrap();
        row.id = "tsk_0000".into();
        tx.insert_task(&row)?;
        tx.insert_task_dependency(&seed, &row.id, &row.created_by, 1)?;
        let mut row = tx.task_by_id(&seed)?.unwrap();
        // Older/imported data can exceed the ordinary write cap. IDs make ordering deterministic.
        for n in 1..=limit + 1 {
            row.id = format!("tsk_{n:04}");
            row.title = format!("Blocker {n}");
            tx.insert_task(&row)?;
            tx.insert_task_dependency(&seed, &row.id, &row.created_by, 1)?;
        }
        Ok(())
    })).unwrap();
    // Neither bearer has been used since issue. Ordinary auth is a positive touch control.
    let (reader, _) = p.join(&c.w.op, &c.w.org, "viewer@acme.test", "guest", &[&c.w.eng]);
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.busy_timeout(Duration::from_secs(2)).unwrap();
    let reader_hash = hash_token(&reader);
    let control_hash = hash_token(&c.lena);
    for hash in [&reader_hash, &control_hash] {
        assert_eq!(db.execute("UPDATE tokens SET last_used_at = 1 WHERE token_hash = ?1", [hash]).unwrap(), 1);
    }
    let times = |hash: &str| db.query_row(
        "SELECT last_used_at, expires_at FROM tokens WHERE token_hash = ?1",
        [hash], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
    ).unwrap();
    let unchanged = times(&reader_hash);
    let snapshot = || {
        let (id, org) = (root_id.clone(), c.w.org.clone());
        p.rt.block_on(store.read(move |tx| {
            let row = tx.task_by_id(&id)?.unwrap();
            let edges = tx.task_dependencies(&id)?;
            let audit = tx.audit(&mini_portal::model::AuditQuery { org_id: Some(org), limit: 1000, ..Default::default() })?;
            Ok((row.title, row.column_id, row.updated_at, edges, audit.into_iter().map(|row| row.id).collect::<Vec<_>>()))
        })).unwrap()
    };
    let before = snapshot();
    let result = p.ok(successful_read(&p, &spec(&c, &source), &reader));
    let projected = result["blockers"].as_array().unwrap();
    assert_eq!(projected.len(), limit);
    for (i, row) in projected.iter().enumerate() {
        let n = i + 1;
        assert_eq!(row["id"], format!("tsk_{n:04}"));
        assert_eq!(row["title"], format!("Blocker {n}"));
    }

    assert_eq!(times(&control_hash).0, 1);
    p.ok(p.get("/me", &c.lena));
    let deadline = Instant::now() + Duration::from_secs(7);
    while times(&control_hash).0 == 1 && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(times(&control_hash).0 > 1, "ordinary session touch flushed");
    assert_eq!(times(&reader_hash), unchanged, "the projection never performed a sliding session touch");
    assert_eq!(snapshot(), before, "the scope, edges and audit state stayed unchanged");
}
