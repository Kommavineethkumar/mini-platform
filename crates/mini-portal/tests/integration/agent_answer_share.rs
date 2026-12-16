//! One reviewed answer becomes one ordinary project snapshot, with an author-only readback.
use crate::common;
use common::*;
use serde_json::json;

fn attempt(at: i64) -> String {
    format!("{at}.025c3967bce74e0c89cf3a940cc923fe")
}

#[test]
fn reviewed_answer_recovers_the_exact_saved_snapshot_without_writing_again() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let project = &c.w.project;
    assert_eq!(p.ok(p.get("/me", &c.rahul))["projectAnswerSharing"], 1);
    let op = attempt(mini_contract::now_ms());
    let path = format!("/projects/{project}/answer-shares/{op}");
    let body = json!({"title":"Reviewed Agent answer", "content":"Exact synthetic answer."});

    assert_eq!(p.get(&path, &c.rahul).0, 404);
    let saved = p.ok(p.post(&path, &c.rahul, body.clone()));
    let snapshot = saved["snapshotId"].as_str().unwrap();
    assert_eq!(saved["state"], "shared");
    assert_eq!(saved["projectId"], *project);
    assert!(saved["contentSha256"].as_str().is_some_and(|digest| digest.len() == 64));
    assert_eq!(p.ok(p.get(&path, &c.rahul)), saved);
    assert_eq!(p.ok(p.post(&path, &c.rahul, body.clone())), saved);
    assert_eq!(p.post(&path, &c.rahul, json!({"title":"Reviewed Agent answer", "content":"Different draft."})).0, 409);
    assert_eq!(p.get(&path, &c.priya).0, 404, "another member can read the result but not the author's receipt");
    assert_eq!(p.get(&format!("/snapshots/{snapshot}"), &c.outsider).0, 404);
    assert_eq!(p.ok(p.get(&format!("/snapshots/{snapshot}"), &c.priya))["content"], "Exact synthetic answer.");
    let listing = p.ok(p.get(&format!("/orgs/{org}/snapshots"), &c.priya));
    assert_eq!(listing["snapshots"].as_array().unwrap().len(), 1);

    let other = p.ok(p.post(&format!("/workspaces/{}/projects", c.w.eng), &c.w.op, json!({"name":"Another project"})));
    let other_path = format!("/projects/{}/answer-shares/{op}", other["project"]["id"].as_str().unwrap());
    assert_eq!(p.get(&other_path, &c.rahul).0, 404);
    assert_eq!(p.post(&other_path, &c.rahul, body.clone()).0, 409);

    p.ok(p.delete(&format!("/orgs/{org}/snapshots/{snapshot}"), &c.rahul));
    assert_eq!(p.ok(p.get(&path, &c.rahul))["state"], "unavailable");
    assert_eq!(p.ok(p.post(&path, &c.rahul, body))["state"], "unavailable");
    assert_eq!(p.get(&format!("/snapshots/{snapshot}"), &c.priya).0, 404);
}

#[test]
fn answer_share_does_not_accept_extra_transcript_fields_or_unscoped_visibility() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}/answer-shares/{}", c.w.project, attempt(mini_contract::now_ms()));
    assert!(!matches!(p.post(&path, &c.rahul, json!({"title":"Fixture", "content":"Answer only.", "transcript":"Do not permit."})).0, 200..=299));
    assert!(!matches!(p.post(&path, &c.rahul, json!({"title":"Fixture", "content":"Answer only.", "visibility":"link"})).0, 200..=299));
    assert!(!matches!(p.post(&path, &c.outsider, json!({"title":"Fixture", "content":"Answer only."})).0, 200..=299));
    assert_eq!(p.get(&path, &c.rahul).0, 404);
}

#[test]
fn an_old_missing_attempt_cannot_recreate_an_answer() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}/answer-shares/{}", c.w.project, attempt(mini_contract::now_ms() - 86_400_000));
    assert_eq!(p.post(&path, &c.rahul, json!({"title":"Fixture", "content":"Answer only."})).0, 409);
    assert_eq!(p.get(&path, &c.rahul).0, 404);
    let read = p.ok(p.get(&format!("/orgs/{}/snapshots", c.w.org), &c.rahul));
    assert_eq!(read["snapshots"].as_array().unwrap().len(), 0);
}

#[test]
#[ignore = "requires offline-installed Agent UI dependencies and Corepack"]
fn rendered_agent_chat_shares_one_answer_with_the_project() {
    let p = start();
    let c = crew(&p);
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/agent", "exec", "vitest", "run", "test/chat-answer-share.test.tsx", "-t", "real Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("COREPACK_ENABLE_NETWORK", "0")
        .env("MINI_P426_FIXTURE", json!({
            "base": p.base, "org": c.w.org, "workspace": c.w.eng, "project": c.w.project,
            "author": c.rahul, "reader": c.priya, "outside": c.outsider
        }).to_string())
        .status().unwrap();
    assert!(status.success());
}

#[test]
#[ignore = "requires offline-installed Agent UI dependencies and Corepack"]
fn browser_selection_reaches_a_teammate_through_agent_chat() {
    let p = start();
    let c = crew(&p);
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/agent", "exec", "vitest", "run", "test/composer-handoff.test.tsx", "-t", "joins Browser selection"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("COREPACK_ENABLE_NETWORK", "0")
        .env("MINI_P427_FIXTURE", json!({
            "base": p.base, "org": c.w.org, "workspace": c.w.eng, "project": c.w.project,
            "author": c.rahul, "reader": c.priya, "outside": c.outsider
        }).to_string())
        .status().unwrap();
    assert!(status.success());
    let list = p.ok(p.get(&format!("/orgs/{}/snapshots", c.w.org), &c.priya));
    let rows = list["snapshots"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "the recipient must see the sender's original saved answer");
    assert_eq!(rows[0]["kind"], "run");
    assert_eq!(rows[0]["projectId"], c.w.project);
    let snapshot = rows[0]["id"].as_str().unwrap();
    let recipient = p.ok(p.get("/me", &c.priya));
    let control = p.ok(p.get("/me", &c.outsider));
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/packet-history-ui.test.ts", "-t", "reads only the exact project Agent answer fixture"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("COREPACK_ENABLE_NETWORK", "0")
        .env("MINI_P428_RECIPIENT", json!({
            "base": p.base, "org": c.w.org, "project": c.w.project,
            "author": { "id": c.rahul_id, "token": c.rahul },
            "peer": { "id": recipient["user"]["id"], "token": c.priya },
            "control": { "id": control["user"]["id"], "token": c.outsider },
            "existing": { "id": snapshot, "title": "Agent answer",
                "content": "REVIEWED-FIXTURE-ANSWER: remember the handover list." }
        }).to_string())
        .status().unwrap();
    assert!(status.success());
    let after = p.ok(p.get(&format!("/orgs/{}/snapshots", c.w.org), &c.priya));
    assert_eq!(after["snapshots"].as_array().unwrap().len(), 1, "the recipient check performs no additional write");

}
