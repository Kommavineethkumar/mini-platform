//! Optional rendered Team Board check against a real Portal and SQLite.
//! With the Team Board and Agent JS dependencies installed, run:
//! cargo test -p mini-portal --test p70_rendered_fixture -- --ignored
use crate::common;
use common::*;
use serde_json::json;

#[test]
#[ignore = "requires installed Team Board and Agent JS dependencies and Corepack"]
fn rendered_portal_review() {
    let p = start();
    let c = crew(&p);
    let task = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.priya,
        json!({"title":"Release checklist","notes":"Old checks"})));
    let pair_task = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.priya,
        json!({"title":"Pair review checklist","notes":"Original notes","labels":["Preserve"]})));
    let (partner, partner_id) = p.join(&c.w.op,&c.w.org,"merge-recovery@acme.test","member",&[&c.w.support]);
    p.ok(p.put(&format!("/projects/{}/members",c.w.project),&c.w.op,
        json!({"members":[{"userId":partner_id,"role":"member"}]})));
    let merge_task = p.ok(p.post(&format!("/projects/{}/tasks",c.w.project),&c.priya,
        json!({"title":"Same name receipt review","notes":"Original merge notes"})));
    let neighbor = p.ok(p.post(&format!("/projects/{}/tasks",c.w.project),&c.priya,
        json!({"title":"Same name receipt review","notes":"A different task"})));
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let status = std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/teamboard","exec","vitest","run","test/reviewed-task-edits.test.tsx"])
        .current_dir(root)
        .env("MINI_P70_LOCAL_PORTAL", &p.base)
        .env("MINI_P70_PEER_TOKEN", &c.priya)
        .env("MINI_P70_REVIEWER_TOKEN", &c.rahul)
        .env("MINI_P70_TASK_ID", task["task"]["id"].as_str().unwrap())
        .env("MINI_P70_PAIR_TASK", pair_task["task"]["id"].as_str().unwrap())
        .env("MINI_P70_AUDIT_TOKEN", &c.w.op)
        .env("MINI_P109_PARTNER", &partner)
        .env("MINI_P109_PARTNER_ID", &partner_id)
        .env("MINI_P109_PARTNER_WS", &c.w.support)
        .env("MINI_P109_PEER_WS", &c.w.eng)
        .env("MINI_P109_TASK", merge_task["task"]["id"].as_str().unwrap())
        .env("MINI_P109_NEIGHBOR", neighbor["task"]["id"].as_str().unwrap())
        .env("MINI_P70_ORG_ID", &c.w.org)
        .status().unwrap();
    assert!(status.success());
    let agent_task = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.priya,
        json!({"title":"Agent proposal baseline","notes":"Old checks"})));
    let status = std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/agent","exec","vitest","run","test/task-proposal-draft.test.tsx"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P70_LOCAL_PORTAL", &p.base)
        .env("MINI_P70_PEER_TOKEN", &c.priya)
        .env("MINI_P70_REVIEWER_TOKEN", &c.rahul)
        .env("MINI_P70_AGENT_TASK", agent_task["task"]["id"].as_str().unwrap())
        .status().unwrap();
    assert!(status.success());
}
