//! A task a team deleted, and the way back (`tasks::deleted`, docs/design/shared-history.md § Board).
use crate::common::{crew, start, TestPortal};
use serde_json::{json, Value};

struct Team { op: String, org: String, ws: String, priya: String, rahul: String, rahul_id: String, lena: String, olga: String }

fn team(p: &TestPortal) -> Team {
    let c = crew(p);
    Team { op: c.w.op, org: c.w.org, ws: c.w.eng, priya: c.priya, rahul: c.rahul, rahul_id: c.rahul_id, lena: c.lena, olga: c.outsider }
}

fn add(p: &TestPortal, t: &Team, who: &str, body: Value) -> String {
    p.ok(p.post(&format!("/workspaces/{}/tasks", t.ws), who, body))["task"]["id"].as_str().unwrap().to_string()
}
fn gone(p: &TestPortal, t: &Team, who: &str) -> Vec<Value> {
    p.ok(p.get(&format!("/workspaces/{}/board/deleted", t.ws), who))["tasks"].as_array().unwrap().clone()
}
fn titles(p: &TestPortal, t: &Team, column: &str) -> Vec<String> {
    p.ok(p.get(&format!("/workspaces/{}/board", t.ws), &t.rahul))["tasks"].as_array().unwrap().iter()
        .filter(|x| x["column"] == column).map(|x| x["title"].as_str().unwrap().to_string()).collect()
}

#[test]
fn a_teammate_brings_back_a_task_with_its_comments_and_links_where_it_was() {
    let p = start();
    let t = team(&p);
    let first = add(&p, &t, &t.rahul, json!({"title": "First"}));
    let id = add(&p, &t, &t.rahul, json!({"title": "Fix the login page", "notes": "Safari only.", "labels": ["web"], "due": "2027-01-15",
        "assignee": format!("user:{}", t.rahul_id), "parentId": first}));
    let last = add(&p, &t, &t.rahul, json!({"title": "Last"}));
    let child = add(&p, &t, &t.rahul, json!({"title": "A step", "parentId": id, "column": "doing"}));
    p.ok(p.post(&format!("/tasks/{id}/dependencies"), &t.rahul, json!({"dependsOnTaskId": first})));
    p.ok(p.post(&format!("/tasks/{last}/dependencies"), &t.rahul, json!({"dependsOnTaskId": id})));
    let said = p.ok(p.post(&format!("/tasks/{id}/comments"), &t.rahul, json!({"body": "It is the cookie."})))["comment"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/tasks/{id}/comments"), &t.priya, json!({"body": "Then let us change it.", "parentId": said})));
    p.ok(p.post(&format!("/tasks/{id}/comments/{said}/reactions"), &t.priya, json!({"emoji": "👍"})));
    let (before, talk) = (p.ok(p.get(&format!("/tasks/{id}"), &t.rahul))["task"].clone(), p.ok(p.get(&format!("/tasks/{id}/comments"), &t.rahul)));
    assert_eq!(p.ok(p.get(&format!("/workspaces/{}/board", t.ws), &t.rahul))["can"]["restore"], true);

    let answer = p.ok(p.delete(&format!("/tasks/{id}"), &t.priya));
    assert!(answer["keptUntil"].as_i64().unwrap() > mini_portal::mini_contract::now_ms() + 29 * 86_400_000);
    assert_eq!(titles(&p, &t, "todo"), ["First", "Last"]);
    assert_eq!(p.get(&format!("/tasks/{id}/comments"), &t.rahul).0, 404);

    let list = gone(&p, &t, &t.rahul);
    assert_eq!(list.len(), 1);
    assert_eq!((&list[0]["id"], &list[0]["title"], &list[0]["comments"], &list[0]["column"], &list[0]["canForget"]),
        (&json!(id), &json!("Fix the login page"), &json!(2), &json!("To do"), &json!(true)));
    assert_eq!(list[0]["deletedBy"]["name"].as_str().unwrap().to_lowercase(), "priya");

    let back = p.ok(p.post(&format!("/tasks/{id}/restore"), &t.rahul, json!({})))["task"].clone();
    for key in ["id", "title", "notes", "labels", "due", "assignee", "createdBy", "createdAt", "column", "position", "parentId", "blockedBy", "dependsOn", "comments"] {
        assert_eq!(back[key], before[key], "{key}");
    }
    assert_eq!(titles(&p, &t, "todo"), ["First", "Fix the login page", "Last"]);
    assert_eq!(p.ok(p.get(&format!("/tasks/{id}/comments"), &t.rahul)), talk);
    assert_eq!(p.ok(p.get(&format!("/tasks/{child}"), &t.rahul))["task"]["parentId"], json!(id));
    assert!(p.ok(p.get(&format!("/tasks/{last}"), &t.rahul))["task"].to_string().contains(&id), "Last still waits on it");
    assert!(gone(&p, &t, &t.rahul).is_empty());
    assert_eq!(p.post(&format!("/tasks/{id}/restore"), &t.rahul, json!({})).0, 404);
    // deleted and brought back again
    p.ok(p.delete(&format!("/tasks/{id}"), &t.rahul));
    p.ok(p.post(&format!("/tasks/{id}/restore"), &t.priya, json!({})));
    assert_eq!(p.ok(p.get(&format!("/tasks/{id}/comments"), &t.rahul)), talk);
}

#[test]
fn only_the_boards_own_people_see_what_was_deleted_and_only_its_maker_or_an_admin_ends_it() {
    let p = start();
    let t = team(&p);
    let (mine, theirs) = (add(&p, &t, &t.rahul, json!({"title": "Mine"})), add(&p, &t, &t.priya, json!({"title": "Hers"})));
    p.ok(p.delete(&format!("/tasks/{mine}"), &t.rahul));
    p.ok(p.delete(&format!("/tasks/{theirs}"), &t.priya));
    let path = format!("/workspaces/{}/board/deleted", t.ws);
    for who in [&t.lena, &t.olga] {
        assert!([403, 404].contains(&p.get(&path, who).0));
        for id in [&mine, &theirs] {
            assert!([403, 404].contains(&p.post(&format!("/tasks/{id}/restore"), who, json!({})).0));
            assert!([403, 404].contains(&p.delete(&format!("/tasks/{id}/deleted"), who).0));
        }
    }
    assert_eq!(p.post(&format!("/tasks/{mine}/restore"), &t.olga, json!({})).0, 404, "somebody outside is not told it was there");
    let can: Vec<(Value, Value)> = gone(&p, &t, &t.rahul).iter().map(|x| (x["title"].clone(), x["canForget"].clone())).collect();
    assert!(can.contains(&(json!("Mine"), json!(true))) && can.contains(&(json!("Hers"), json!(false))));
    assert_eq!(p.delete(&format!("/tasks/{theirs}/deleted"), &t.rahul).0, 403);
    p.ok(p.delete(&format!("/tasks/{mine}/deleted"), &t.priya));
    assert_eq!(p.post(&format!("/tasks/{mine}/restore"), &t.rahul, json!({})).0, 404);
    assert_eq!(gone(&p, &t, &t.rahul).len(), 1);
}

#[test]
fn what_is_gone_since_is_left_out_and_a_full_circle_is_not_closed() {
    let p = start();
    let t = team(&p);
    let (parent, needed) = (add(&p, &t, &t.rahul, json!({"title": "Parent"})), add(&p, &t, &t.rahul, json!({"title": "Needed"})));
    let id = add(&p, &t, &t.rahul, json!({"title": "Task", "parentId": parent, "column": "doing"}));
    let other = add(&p, &t, &t.rahul, json!({"title": "Other"}));
    for on in [&needed, &other] {
        p.ok(p.post(&format!("/tasks/{id}/dependencies"), &t.rahul, json!({"dependsOnTaskId": on})));
    }
    for gone in [&id, &parent, &needed] {
        p.ok(p.delete(&format!("/tasks/{gone}"), &t.rahul));
    }
    // the board lost the column it was in, and moved on
    p.ok(p.put(&format!("/workspaces/{}/board", t.ws), &t.priya, json!({"columns": [{"id": "todo", "name": "To do"}, {"id": "done", "name": "Done"}]})));
    let back = p.ok(p.post(&format!("/tasks/{id}/restore"), &t.rahul, json!({})))["task"].clone();
    assert_eq!((&back["column"], &back["parentId"]), (&json!("todo"), &Value::Null));
    let text = back.to_string();
    assert!(text.contains(&other) && !text.contains(&needed));
    // the one it needed comes back too: the link belongs to both, and was kept by neither once both were gone
    p.ok(p.post(&format!("/tasks/{needed}/restore"), &t.rahul, json!({})));
    assert!(p.ok(p.get(&format!("/tasks/{id}"), &t.rahul))["task"].to_string().contains(&needed) || gone(&p, &t, &t.rahul).len() == 1);
    // Other now waits on Task's delete: the old link would close a circle
    p.ok(p.delete(&format!("/tasks/{id}"), &t.rahul));
    let mid = add(&p, &t, &t.rahul, json!({"title": "Middle"}));
    p.ok(p.post(&format!("/tasks/{other}/dependencies"), &t.rahul, json!({"dependsOnTaskId": mid})));
    p.ok(p.post(&format!("/tasks/{id}/restore"), &t.rahul, json!({})));
    assert_eq!(p.post(&format!("/tasks/{other}/dependencies"), &t.rahul, json!({"dependsOnTaskId": id})).0, 400);
}

#[test]
fn a_bots_work_does_not_start_again_and_the_board_hears_of_it() {
    let p = start();
    let t = team(&p);
    let bot = format!("bot:{}/helper", t.rahul_id);
    p.ok(p.put(&format!("/orgs/{}/bots/members", t.org), &t.rahul, json!({"address": bot, "name": "Helper", "workspaceId": t.ws})));
    let id = add(&p, &t, &t.rahul, json!({"title": "For the bot", "assignee": bot}));
    assert_eq!(p.ok(p.get(&format!("/tasks/{id}"), &t.rahul))["task"]["work"]["state"], "queued");
    p.ok(p.delete(&format!("/tasks/{id}"), &t.rahul));
    let back = p.ok(p.post(&format!("/tasks/{id}/restore"), &t.priya, json!({})))["task"].clone();
    assert_eq!((&back["work"]["state"], &back["work"]["error"]), (&json!("failed"), &json!("The run stopped early.")));
    let log = p.ok(p.get(&format!("/orgs/{}/audit?limit=20", t.org), &t.op)).to_string();
    assert!(log.contains("task.restore"));
}

/// Only a manager resumes a paused work order: deleting its task and bringing it back is no way round that.
#[test]
fn a_paused_work_order_comes_back_paused() {
    let p = start();
    let t = team(&p);
    let bot = format!("bot:{}/helper", t.rahul_id);
    p.ok(p.put(&format!("/orgs/{}/bots/members", t.org), &t.rahul, json!({"address": bot, "name": "Helper", "workspaceId": t.ws})));
    let id = add(&p, &t, &t.rahul, json!({"title": "For the bot", "assignee": bot}));
    p.ok(p.post(&format!("/tasks/{id}/control/pause"), &t.priya, json!({"revision": 0, "reason": "Wait for the audit."})));
    let resume = || p.post(&format!("/tasks/{id}/control/resume"), &t.rahul, json!({"revision": 1, "reviewed": true})).0;
    assert_eq!(resume(), 403);
    p.ok(p.delete(&format!("/tasks/{id}"), &t.rahul));
    p.ok(p.post(&format!("/tasks/{id}/restore"), &t.rahul, json!({})));
    let order = p.ok(p.get(&format!("/tasks/{id}/control"), &t.priya))["order"].clone();
    assert_eq!((&order["paused"], &order["revision"], &order["control"]["reason"]), (&json!(true), &json!(1), &json!("Wait for the audit.")));
    assert_eq!(resume(), 403);
}

#[test]
fn a_deleted_task_is_kept_for_thirty_days() {
    let p = start();
    let t = team(&p);
    let id = add(&p, &t, &t.rahul, json!({"title": "Old"}));
    p.ok(p.delete(&format!("/tasks/{id}"), &t.rahul));
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let sweep = |days: i64| p.rt.block_on(mini_portal::sweep::run_once(&store, mini_portal::mini_contract::now_ms() + days * 86_400_000)).deleted_tasks;
    let kept = || { let id = id.clone(); p.rt.block_on(store.read(move |tx| tx.deleted_task_body(&id))).unwrap().is_some() };
    assert_eq!((gone(&p, &t, &t.rahul).len(), sweep(29), kept()), (1, None, true));
    assert_eq!((sweep(31), kept()), (Some(1), false));
}

#[test]
fn deleting_a_task_costs_the_same_on_a_long_column_and_closes_its_gap() {
    use mini_portal::store::sqlite::statements_run;
    let p = start();
    let c = crew(&p);
    let state = p.portal.as_ref().unwrap().state().clone();
    let user = p.rt.block_on(state.store.read({
        let id = c.rahul_id.clone();
        move |tx| tx.user_by_id(&id)
    })).unwrap().unwrap();
    let ws = c.w.eng.clone();
    let spent = |len: usize| {
        let (user, ws) = (user.clone(), ws.clone());
        p.rt.block_on(state.store.write(move |tx| {
            use mini_portal::tasks;
            let scope = tasks::ScopeRef::Workspace(ws);
            let mut first = String::new();
            for i in 0..len {
                let made = tasks::create_task(tx, &user, &scope, tasks::TaskIn { title: format!("{len}-{i}"), ..Default::default() })?;
                if i == 0 {
                    first = made["task"]["id"].as_str().unwrap().to_string();
                }
            }
            let before = statements_run();
            tasks::delete_task(tx, &user, &first)?;
            Ok(statements_run() - before)
        })).unwrap()
    };
    let (short, long) = (spent(3), spent(60));
    assert_eq!(short, long, "statements, on a column of 3 and one of 62");
    let board = p.ok(p.get(&format!("/workspaces/{}/board", c.w.eng), &c.rahul));
    let mut left: Vec<(i64, String)> =
        board["tasks"].as_array().unwrap().iter().map(|t| (t["order"].as_i64().unwrap(), t["title"].as_str().unwrap().to_string())).collect();
    left.sort();
    let expected: Vec<String> = (1..3).map(|i| format!("3-{i}")).chain((1..60).map(|i| format!("60-{i}"))).collect();
    assert_eq!(left, expected.into_iter().enumerate().map(|(i, t)| (i as i64, t)).collect::<Vec<_>>());
}
