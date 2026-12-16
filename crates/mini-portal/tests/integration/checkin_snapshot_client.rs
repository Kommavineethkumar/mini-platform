//! Rehearse the Check-ins mini-app against an isolated Portal.
use crate::common;
use common::*;
use serde_json::json;
use std::process::Command;

#[test]
#[ignore = "requires offline-installed Check-ins UI dependencies and Corepack"]
fn check_in_stays_posted_when_snapshot_is_refused() {
    check_in_snapshot(true, false);
}

#[test]
#[ignore = "requires offline-installed Check-ins UI dependencies and Corepack"]
fn check_in_snapshot_is_visible_only_in_its_project() {
    check_in_snapshot(false, false);
}

#[test]
#[ignore = "requires offline-installed Check-ins UI dependencies and Corepack"]
fn release_report_uses_only_reviewed_readiness_and_exact_scope() {
    check_in_snapshot(false, true);
}

fn check_in_snapshot(refuse_snapshot: bool, release_report: bool) {
    let portal = start();
    let crew = crew(&portal);
    let w = &crew.w;
    let other = portal.ok(portal.post(
        &format!("/workspaces/{}/projects", w.support),
        &w.op,
        json!({"name": "Mini 1.4"}),
    ));
    let other_id = other["project"]["id"].as_str().unwrap();
    if release_report {
        let milestone = portal.ok(portal.post(
            &format!("/projects/{}/milestones", w.project), &w.op,
            json!({"title": "Fixture release"}),
        ));
        portal.ok(portal.post(
            &format!("/projects/{}/tasks", w.project), &w.op,
            json!({"title": "Private task detail fixture", "milestoneId": milestone["milestone"]["id"], "column": "done"}),
        ));
    }
    let status = Command::new("corepack")
        .args([
            "pnpm", "--filter", "@mini-app/checkin", "exec", "vitest", "run",
            "test/portal-snapshot.integration.test.tsx",
        ])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P207_LOOPBACK", &portal.base)
        .env("MINI_P207_MEMBER", &crew.rahul)
        .env("MINI_P207_RECIPIENT", &crew.priya)
        .env("MINI_P207_OUTSIDE", &crew.outsider)
        .env("MINI_P207_ORG", &w.org)
        .env("MINI_P207_WORKSPACE", &w.eng)
        .env("MINI_P207_PROJECT", &w.project)
        .env("MINI_P207_REJECT_SNAPSHOT", if refuse_snapshot { "1" } else { "0" })
        .env("MINI_P207_RELEASE", if release_report { "1" } else { "0" })
        .status()
        .unwrap();
    assert!(status.success());

    let check_ins = format!("/projects/{}/updates", w.project);
    let updates = portal.ok(portal.get(&check_ins, &crew.priya));
    let updates = updates["updates"].as_array().unwrap();
    assert_eq!(updates.len(), 1);
    assert!(updates[0]["body"].as_str().unwrap().contains(if release_report { "Release snapshot captured." } else { "Fixture submitted check-in" }));
    let unrelated = portal.ok(portal.get(&format!("/projects/{other_id}/updates"), &crew.outsider));
    assert!(unrelated["updates"].as_array().unwrap().is_empty());
    let snapshots = portal.ok(portal.get(&format!("/orgs/{}/snapshots", w.org), &w.op));
    let rows = snapshots["snapshots"].as_array().unwrap();
    if refuse_snapshot {
        assert!(rows.is_empty());
    } else {
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["kind"], if release_report { "report" } else { "note" });
        assert_eq!(rows[0]["projectId"], w.project);
        assert_eq!(rows[0]["workspaceId"], w.eng);
        assert_eq!(rows[0]["visibility"], "org");
        let entitled = portal.ok(portal.get(&format!("/orgs/{}/snapshots", w.org), &crew.priya));
        assert_eq!(entitled["snapshots"].as_array().unwrap().len(), 1);
        let outside = portal.ok(portal.get(&format!("/orgs/{}/snapshots", w.org), &crew.outsider));
        assert!(outside["snapshots"].as_array().unwrap().is_empty());
    }
}
