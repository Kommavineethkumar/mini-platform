//! Optional rendered Team Board task-sheet proof on disposable Portal storage.
use crate::common;
use common::*;
use serde_json::json;

#[test]
#[ignore = "requires offline-installed Team Board JS dependencies and Corepack"]
fn one_shared_edit_is_visible_to_a_teammate() {
    run(false);
}

#[test]
#[ignore = "requires offline-installed Team Board JS dependencies and Corepack"]
fn conflicting_shared_edit_keeps_the_teammates_title() {
    run(true);
}

fn run(conflict: bool) {
    let p = start();
    let c = crew(&p);
    let w = &c.w;
    let path = format!("/projects/{}/tasks", w.project);
    let task = p.ok(p.post(&path, &c.priya, json!({"title": "Shared fixture task"})));
    let neighbor = p.ok(p.post(&path, &c.priya, json!({"title": "Shared fixture task"})));
    let id = task["task"]["id"].as_str().unwrap();
    let neighbor_id = neighbor["task"]["id"].as_str().unwrap();
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/teamboard", "exec", "vitest", "run",
            "test/task-sheet-save.test.tsx", "-t", "against disposable Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_TASK_SHEET_PORTAL", &p.base)
        .env("MINI_TASK_SHEET_WRITER", &c.rahul)
        .env("MINI_TASK_SHEET_PEER", &c.priya)
        .env("MINI_TASK_SHEET_ORG", &w.org)
        .env("MINI_TASK_SHEET_WS", &w.eng)
        .env("MINI_TASK_SHEET_PROJECT", &w.project)
        .env("MINI_TASK_SHEET_TASK", id)
        .env("MINI_TASK_SHEET_CONFLICT", if conflict { "1" } else { "0" })
        .status().unwrap();
    assert!(status.success());

    let board = p.ok(p.get(&format!("/projects/{}/board", w.project), &c.priya));
    let rows = board["tasks"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    let expected = if conflict { "Teammate edited first" } else { "Exact shared edit" };
    assert!(rows.iter().any(|row| row["id"] == id && row["title"] == expected));
    assert!(rows.iter().any(|row| row["id"] == neighbor_id && row["title"] == "Shared fixture task"));
}
