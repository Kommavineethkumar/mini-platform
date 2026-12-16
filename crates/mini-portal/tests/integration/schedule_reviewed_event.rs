//! Schedule editor and SDK against a real disposable Portal with two members.
use crate::common;
use common::*;

#[test]
#[ignore = "requires offline-installed Schedule UI dependencies and Corepack"]
fn delayed_schedule_save_refuses_newer_event() {
    run("save");
}

#[test]
#[ignore = "requires offline-installed Schedule UI dependencies and Corepack"]
fn delayed_schedule_series_deletion_refuses_newer_event() {
    run("delete");
}

fn run(which: &str) {
    let p = start();
    let c = crew(&p);
    let w = &c.w;
    let peer = p.ok(p.get("/me", &c.priya));
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/schedule", "exec", "vitest", "run", "test/reviewed-event-portal.test.tsx"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_SCHED_PORTAL", &p.base)
        .env("MINI_SCHED_AUTHOR", &c.rahul)
        .env("MINI_SCHED_AUTHOR_ID", &c.rahul_id)
        .env("MINI_SCHED_PEER", &c.priya)
        .env("MINI_SCHED_PEER_ID", peer["user"]["id"].as_str().unwrap())
        .env("MINI_SCHED_ORG", &w.org)
        .env("MINI_SCHED_WORKSPACE", &w.eng)
        .env("MINI_SCHED_ACTION", which)
        .status().unwrap();
    assert!(status.success());

    let path = format!("/orgs/{}/collab/workspace/{}/dev.mini.schedule/schedule", w.org, w.eng);
    let doc = p.ok(p.get(&path, &c.priya));
    let rows = doc["entries"].as_object().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(doc["head"], 2);
    assert_eq!(rows["fixture-event"]["value"]["title"], "Teammate changed the series");
    assert_eq!(rows["fixture-event"]["value"]["notes"], "Teammate notes are intact");
}
