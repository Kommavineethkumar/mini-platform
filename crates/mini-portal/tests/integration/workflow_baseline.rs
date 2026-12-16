//! Characterizes completion identity when board columns are reordered.
use crate::common;
use common::*;
use serde_json::{json, Value};

#[test]
fn reordering_columns_swaps_completed_task_identity_with_the_same_total() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let config = format!("{project}/apps/dev.mini.teamboard/config");
    p.ok(p.put(&format!("{project}/members"), &c.w.op, json!({"members": [{"userId": c.rahul_id, "role": "manager"}]})));
    let milestone = p.ok(p.post(&format!("{project}/milestones"), &c.rahul, json!({"title": "Release"})))["milestone"]["id"].as_str().unwrap().to_string();
    let make = |title: &str, column: &str| -> String {
        p.ok(p.post(&format!("{project}/tasks"), &c.rahul, json!({"title": title, "column": column, "milestoneId": milestone})))["task"]["id"].as_str().unwrap().to_string()
    };
    let review = make("Review card", "review");
    let done = make("Done card", "done");
    // Dependents expose the identity of each task counted as done, rather than only the aggregate.
    let waiting_review = make("Wait for review card", "todo");
    let waiting_done = make("Wait for done card", "todo");
    for (waiting, blocker) in [(&waiting_review, &review), (&waiting_done, &done)] {
        p.ok(p.post(&format!("/tasks/{waiting}/dependencies"), &c.rahul, json!({"dependsOnTaskId": blocker})));
    }
    let read = |id: &str| -> Value { p.ok(p.get(&format!("/tasks/{id}"), &c.rahul))["task"].clone() };
    let count = || -> i64 {
        p.ok(p.get(&format!("{project}/milestones"), &c.rahul))["milestones"].as_array().unwrap().iter()
            .find(|m| m["id"] == milestone).unwrap()["doneTasks"].as_i64().unwrap()
    };
    assert_eq!(count(), 1);
    assert_eq!(read(&waiting_review)["blockedBy"][0]["done"], false);
    assert_eq!(read(&waiting_done)["blockedBy"][0]["done"], true);
    p.ok(p.put(&config, &c.rahul, json!({"values": {"columns": [
        {"id": "todo", "name": "To do"}, {"id": "doing", "name": "Doing"},
        {"id": "done", "name": "Done"}, {"id": "review", "name": "Review"}
    ]}})));
    assert_eq!(count(), 1, "aggregate alone masks the identity swap");
    assert_eq!(read(&waiting_review)["blockedBy"][0]["done"], true);
    assert_eq!(read(&waiting_done)["blockedBy"][0]["done"], false);
}
