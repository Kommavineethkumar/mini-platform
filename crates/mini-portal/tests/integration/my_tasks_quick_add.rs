//! Optional rendered My Tasks quick-add proof using disposable Portal storage.
use crate::common;
use common::*;

#[test]
#[ignore = "requires offline-installed Team Board JS dependencies and Corepack"]
fn one_composed_quick_add_is_visible_to_a_teammate() {
    let p = start();
    let c = crew(&p);
    let w = &c.w;
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/teamboard", "exec", "vitest", "run",
            "test/my-tasks-quick-add.test.tsx", "-t", "against disposable Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_MY_TASKS_PORTAL", &p.base)
        .env("MINI_MY_TASKS_TOKEN", &c.rahul)
        .env("MINI_MY_TASKS_ORG", &w.org)
        .env("MINI_MY_TASKS_WORKSPACE", &w.eng)
        .env("MINI_MY_TASKS_PROJECT", &w.project)
        .status().unwrap();
    assert!(status.success());

    let board = p.ok(p.get(&format!("/projects/{}/board", w.project), &c.priya));
    let rows = board["tasks"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["title"], "候補を確認");
    assert_eq!(rows[0]["assignee"], format!("user:{}", c.rahul_id));
    let workspace_board = p.ok(p.get(&format!("/workspaces/{}/board", w.eng), &c.priya));
    assert!(workspace_board["tasks"].as_array().unwrap().is_empty());
}
