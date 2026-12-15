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

#[test]
#[ignore = "requires offline Team Board JS dependencies and a disposable loopback Portal"]
fn rendered_visible_blocker_map_uses_exact_ordinary_portal_scope() {
    use std::{path::Path, process::Command};

    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    p.ok(p.put(&format!("{project}/apps/{TEAMBOARD_ID}/config"), &c.w.op, json!({"values": {
        "columns": [
            {"id":"todo","name":"Ready"},
            {"id":"review","name":"Review"},
            {"id":"done","name":"Shipped"}
        ]
    }})));
    let make = |title: &str, column: &str| {
        p.ok(p.post(&format!("{project}/tasks"), &c.priya, json!({
            "title":title,"column":column,"notes":"Not part of the blocker map."
        })))["task"].clone()
    };
    let source = make("Release handoff", "todo");
    let blocker = make("QA verification", "review");
    let decoy = make("QA verification", "todo");
    let id = |task: &Value| task["id"].as_str().unwrap().to_string();
    let (source_id, blocker_id, decoy_id) = (id(&source), id(&blocker), id(&decoy));
    let board_id = source["boardId"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/tasks/{source_id}/dependencies"), &c.priya, json!({"dependsOnTaskId":blocker_id})));

    let viewer_id = p.ok(p.get("/me", &c.lena))["user"]["id"].as_str().unwrap().to_string();
    let outsider_id = p.ok(p.get("/me", &c.outsider))["user"]["id"].as_str().unwrap().to_string();
    let addr = p.portal.as_ref().unwrap().addr();
    assert_eq!(addr.ip(), std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
    assert_eq!(p.base, format!("http://127.0.0.1:{}/portal/v1", addr.port()));

    let store = p.portal.as_ref().unwrap().state().store.clone();
    let snapshot = || {
        let (org, project, board, source, blocker, decoy) = (
            c.w.org.clone(), c.w.project.clone(), board_id.clone(), source_id.clone(), blocker_id.clone(), decoy_id.clone()
        );
        p.rt.block_on(store.read(move |tx| {
            let mut unaffected = tx.tasks_for_board(&board)?.into_iter().filter(|task| task.id != blocker)
                .map(|task| (task.id.clone(), format!("{task:?}"))).collect::<Vec<_>>();
            unaffected.sort_unstable();
            let edges = tx.task_dependencies_for(&[source.as_str(), blocker.as_str(), decoy.as_str()])?;
            let comments = [source, blocker.clone(), decoy].into_iter().map(|id| {
                tx.task_comments(&id).map(|rows| format!("{rows:?}"))
            }).collect::<mini_contract::MiniResult<Vec<_>>>()?;
            let stored_board = format!("{:?}", tx.board_by_key(&project)?);
            let settings = format!("{:?}", tx.app_config(&org, TEAMBOARD_ID, "project", &project)?);
            let row = tx.task_by_id(&blocker)?.unwrap();
            let audit = tx.audit(&mini_portal::model::AuditQuery { org_id: Some(org), limit: 1000, ..Default::default() })?;
            Ok(((unaffected, edges, comments, stored_board, settings), row, audit))
        })).unwrap()
    };
    let (fixed, blocker_before, audit_before) = snapshot();
    let wire = json!({
        "port":addr.port(),
        "org":c.w.org, "workspace":c.w.eng, "project":c.w.project, "board":board_id,
        "source":source_id, "blocker":blocker_id, "decoy":decoy_id,
        "viewer":{"id":viewer_id,"token":c.lena},
        "teammate":{"id":c.rahul_id,"token":c.rahul},
        "outsider":{"id":outsider_id,"token":c.outsider}
    });
    // Use the fixed renderer entry point in this checkout and already-installed dependencies.
    // The private disposable bearer bundle exists only in this child environment, never a file or argv.
    let app = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/teamboard");
    let mut cmd = Command::new("node");
    cmd.current_dir(app).env_clear()
        .args(["node_modules/vitest/vitest.mjs", "run", "--maxWorkers=1", "--no-file-parallelism",
            "--testTimeout=12000", "--no-cache", "test/visible-blocker-map.wire.test.tsx"])
        .env("CI", "1").env("NO_COLOR", "1")
        .env("COREPACK_ENABLE_NETWORK", "0").env("npm_config_offline", "true")
        .env("MINI_P3430_BOARD_WIRE", wire.to_string());
    for name in ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "SystemRoot", "USERPROFILE", "TEMP"] {
        if let Some(value) = std::env::var_os(name) { cmd.env(name, value); }
    }
    let output = cmd.output().expect("start the offline Team Board renderer fixture");
    for bytes in [&output.stdout, &output.stderr] {
        let mut scrubbed = String::from_utf8_lossy(bytes).into_owned();
        for bearer in [&c.lena, &c.rahul, &c.outsider] {
            scrubbed = scrubbed.replace(bearer.as_str(), "[disposable bearer]");
        }
        print!("{scrubbed}");
    }
    assert!(output.status.success(), "combined Portal→Team Board fixture failed");

    let (fixed_after, mut blocker_after, audit_after) = snapshot();
    assert_eq!(fixed_after, fixed, "the read-only map left other task rows, edges, comments, board and setup untouched");
    assert_eq!(blocker_after.column_id, "done");
    assert_eq!(blocker_after.updated_by, c.rahul_id);
    assert!(blocker_after.updated_at > blocker_before.updated_at);
    // Ignore only the fields changed by the deliberate move when comparing the underlying task row.
    blocker_after.column_id = blocker_before.column_id.clone();
    blocker_after.position = blocker_before.position;
    blocker_after.updated_at = blocker_before.updated_at;
    blocker_after.updated_by = blocker_before.updated_by.clone();
    assert_eq!(format!("{blocker_after:?}"), format!("{blocker_before:?}"));
    let previous_ids = audit_before.iter().map(|row| row.id.as_str()).collect::<std::collections::HashSet<_>>();
    assert_eq!(audit_after.len(), audit_before.len() + 1);
    let added = audit_after.iter().filter(|row| !previous_ids.contains(row.id.as_str())).collect::<Vec<_>>();
    assert_eq!(added.len(), 1);
    assert_eq!(added[0].action, "task.move");
    assert_eq!(added[0].target_id, blocker_id);
    assert_eq!(added[0].actor_user_id.as_deref(), Some(c.rahul_id.as_str()));
}
