//! Rehearse the Check-ins mini-app against an isolated Portal.
mod common;
use common::*;
use std::process::Command;

#[test]
#[ignore = "requires offline-installed Check-ins UI dependencies and Corepack"]
fn check_in_stays_posted_when_snapshot_is_refused() {
    let portal = start();
    let crew = crew(&portal);
    let w = &crew.w;
    let status = Command::new("corepack")
        .args([
            "pnpm", "--filter", "@mini-app/checkin", "exec", "vitest", "run",
            "test/portal-snapshot.integration.test.tsx",
        ])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P207_LOOPBACK", &portal.base)
        .env("MINI_P207_MEMBER", &crew.rahul)
        .env("MINI_P207_ORG", &w.org)
        .env("MINI_P207_WORKSPACE", &w.eng)
        .env("MINI_P207_PROJECT", &w.project)
        .status()
        .unwrap();
    assert!(status.success());

    let check_ins = format!("/projects/{}/updates", w.project);
    let updates = portal.ok(portal.get(&check_ins, &crew.priya));
    let updates = updates["updates"].as_array().unwrap();
    assert_eq!(updates.len(), 1);
    assert!(updates[0]["body"].as_str().unwrap().contains("Fixture submitted check-in"));
    let snapshots = portal.ok(portal.get(&format!("/orgs/{}/snapshots", w.org), &w.op));
    assert_eq!(snapshots["snapshots"].as_array().unwrap().len(), 0);
}
