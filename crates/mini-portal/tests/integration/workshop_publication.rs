use crate::common;
use common::*;
use serde_json::{json, Value};

fn proposal(assignee: &str) -> Value {
    json!({"workshopKey":"workshopabc123","title":"Keep the checklist",
        "notesBeforeTasks":"## Decision\nUse the checklist.\n\nFollow-up tasks:",
        "notesAfterTasks":"\n## Review date\n2027-01-07\n\nWorkshop ref: wkworkshopabc123d",
        "followUps":[{"title":"Write the checklist","notes":"Workshop ref: wkworkshopabc123f0","assignee":assignee}]})
}

#[test]
fn concurrent_same_review_has_one_decision_and_follow_up_and_replays_after_restart() {
    let d = tempfile::tempdir().unwrap();
    let p = start_at(d.path(), false, vec![]);
    let c = crew(&p);
    let scope = format!("/projects/{}", c.w.project);
    let route = format!("{scope}/workshop-publication");
    let body = proposal(&c.rahul_id);
    let both = std::sync::Barrier::new(2);
    let out = std::thread::scope(|s| {
        let a = s.spawn(|| { both.wait(); p.ok(p.post(&route, &c.priya, body.clone())) });
        let b = s.spawn(|| { both.wait(); p.ok(p.post(&route, &c.priya, body.clone())) });
        [a.join().unwrap(), b.join().unwrap()]
    });
    assert_eq!(out.iter().filter(|r| r["repeated"] == true).count(), 1);
    assert_eq!(out[0]["publication"], out[1]["publication"]);
    let receipt = out[0]["publication"].clone();
    let tasks = p.ok(p.get(&format!("{scope}/board"), &c.rahul))["tasks"].as_array().unwrap().clone();
    assert_eq!(tasks.len(), 2);
    let follow = receipt["tasks"][0]["id"].as_str().unwrap();
    let decided = tasks.iter().find(|t| t["id"] == receipt["decisionTask"]["id"]).unwrap();
    assert!(decided["notes"].as_str().unwrap().contains(&format!("Write the checklist - rahul (task {follow})")));
    assert_eq!(tasks.iter().find(|t| t["id"] == follow).unwrap()["assignee"], format!("user:{}", c.rahul_id));

    let mut changed = body.clone();
    changed["title"] = json!("Other reviewer decision");
    assert_eq!(p.post(&route, &c.priya, changed).0, 409);
    assert!(matches!(p.post(&route, &c.outsider, body.clone()).0, 403 | 404));
    assert!(matches!(p.post(&route, &c.lena, body.clone()).0, 403 | 404));

    drop(p);
    let p = start_at(d.path(), false, vec![]);
    assert_eq!(p.ok(p.post(&route, &c.priya, body.clone()))["publication"], receipt);
    p.ok(p.delete(&format!("/tasks/{follow}"), &c.priya));
    assert_eq!(p.post(&route, &c.priya, body).0, 409);
    assert_eq!(p.ok(p.get(&format!("{scope}/board"), &c.rahul))["tasks"].as_array().unwrap().len(), 1);
}

#[test]
fn invalid_batch_rolls_back_and_legacy_partial_publication_is_not_duplicated() {
    let p = start();
    let c = crew(&p);
    let scope = format!("/workspaces/{}", c.w.eng);
    let route = format!("{scope}/workshop-publication");
    let body = proposal(&c.rahul_id);
    let mut wrong = body.clone();
    wrong["followUps"].as_array_mut().unwrap().push(json!({"title":"Invalid","notes":"","assignee":"missing"}));
    assert_eq!(p.post(&route, &c.priya, wrong).0, 400);
    assert_eq!(p.ok(p.get(&format!("{scope}/board"), &c.rahul))["tasks"], json!([]));

    p.ok(p.post(&format!("{scope}/tasks"), &c.priya,
        json!({"title":"Legacy task", "notes":"Workshop ref: wkworkshopabc123f0", "labels":["Workshop"]})));
    assert_eq!(p.post(&route, &c.priya, body.clone()).0, 409);
    assert_eq!(p.ok(p.get(&format!("{scope}/board"), &c.rahul))["tasks"].as_array().unwrap().len(), 1);
    let project = format!("/projects/{}", c.w.project);
    assert_eq!(p.ok(p.post(&format!("{project}/workshop-publication"), &c.priya, body))["repeated"], false);
}

#[test]
fn competing_decisions_cannot_mix_follow_ups_and_text() {
    let p = start();
    let c = crew(&p);
    let base = format!("/workspaces/{}", c.w.eng);
    let route = format!("{base}/workshop-publication");
    let first = proposal(&c.rahul_id);
    let mut second = first.clone();
    second["title"] = json!("Put signup first");
    second["followUps"][0]["title"] = json!("Shorten signup");
    let gate = std::sync::Barrier::new(2);
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| { gate.wait(); p.post(&route, &c.priya, first) });
        let b = s.spawn(|| { gate.wait(); p.post(&route, &c.priya, second) });
        (a.join().unwrap(), b.join().unwrap())
    });
    assert!(matches!((a.0, b.0), (200, 409) | (409, 200)));
    let tasks = p.ok(p.get(&format!("{base}/board"), &c.rahul))["tasks"].as_array().unwrap().clone();
    assert_eq!(tasks.len(), 2);
    let mut titles: Vec<_> = tasks.iter().map(|t| t["title"].as_str().unwrap()).collect();
    titles.sort_unstable();
    let expected = if a.0 == 200 { ["Keep the checklist", "Write the checklist"] } else { ["Put signup first", "Shorten signup"] };
    assert_eq!(titles, expected);
}

/// Runs the rendered Canvas collaboration panel through a disposable Portal, after offline JS dependencies are installed.
#[test]
#[ignore = "requires Corepack and Canvas JS dependencies"]
fn rendered_workshop_publication() {
    run_rendered_workshop_publication(WorkshopScenario::LostReply);
}

#[test]
#[ignore = "requires Corepack and Canvas JS dependencies"]
fn rendered_workshop_cancelled_retry() {
    run_rendered_workshop_publication(WorkshopScenario::CancelledRetry);
}

#[test]
#[ignore = "requires Corepack and Canvas JS dependencies"]
fn rendered_workshop_stopped_receipt_check() {
    run_rendered_workshop_publication(WorkshopScenario::StoppedCheck);
}

#[test]
#[ignore = "requires Corepack and Canvas JS dependencies"]
fn rendered_workshop_waits_for_composition() {
    run_rendered_workshop_publication(WorkshopScenario::Composition);
}

enum WorkshopScenario { LostReply, CancelledRetry, StoppedCheck, Composition }

fn run_rendered_workshop_publication(scenario: WorkshopScenario) {
    let p = start();
    let c = crew(&p);
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/canvas", "exec", "vitest", "run", "test/workshop.ui.test.tsx", "-t", "real Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P44_PORTAL", &p.base)
        .env("MINI_P44_FACILITATOR", &c.priya)
        .env("MINI_P44_REVIEWER", &c.rahul)
        .env("MINI_P44_WORKSPACE", &c.w.eng)
        .env("MINI_P499_CANCEL_RETRY", if matches!(scenario, WorkshopScenario::CancelledRetry | WorkshopScenario::StoppedCheck) { "1" } else { "0" })
        .env("MINI_P712_STOP_RECEIPT_CHECK", if matches!(scenario, WorkshopScenario::StoppedCheck) { "1" } else { "0" })
        .env("MINI_P717_COMPOSITION", if matches!(scenario, WorkshopScenario::Composition) { "1" } else { "0" })
        .status().unwrap();
    assert!(status.success());
}

/// Started by tools/portal-drill/workshop-version-transition.py using a copy of a disposable older Portal DB.
#[test]
#[ignore = "requires a disposable older Portal, Corepack, and Canvas JS dependencies"]
fn rendered_workshop_version_transition() {
    let snapshot = std::path::PathBuf::from(std::env::var_os("MINI_P89_FIXTURE_SNAPSHOT").expect("use the version-transition drill"));
    let dir = tempfile::tempdir().unwrap();
    std::fs::copy(snapshot, dir.path().join("portal.db")).unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let facilitator = std::env::var("MINI_P44_FACILITATOR").unwrap();
    let reviewer = std::env::var("MINI_P44_REVIEWER").unwrap();
    let workspace = std::env::var("MINI_P44_WORKSPACE").unwrap();
    assert_eq!(p.ok(p.get("/me", &facilitator))["workshopPublication"], 1);
    assert_eq!(p.ok(p.get(&format!("/workspaces/{workspace}/board"), &reviewer))["tasks"], json!([]));
    let (package, file) = if std::env::var_os("MINI_P89_BROWSER_PROJECT").is_some() {
        ("@mini-app/browser", "src/ui/PacketDialog.test.tsx")
    } else {
        ("@mini-app/canvas", "test/workshop.ui.test.tsx")
    };
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", package, "exec", "vitest", "run", file, "-t", "real Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P44_PORTAL", &p.base)
        .env_remove("MINI_P89_EXPECT_OLD")
        .status().unwrap();
    assert!(status.success());
}

#[test]
fn facilitator_reads_exact_workshop_receipt_without_writing_after_restart() {
    use mini_portal::{service::hash_token, tasks::WorkshopPublicationIn};
    let d = tempfile::tempdir().unwrap();
    let mut p = start_at(d.path(), false, vec![]);
    let c = crew(&p);
    let board = format!("/projects/{}", c.w.project);
    let scope = format!("{board}/workshop-publication");
    let key = "workshopabc123";
    let mut body = proposal(&c.rahul_id);
    body["notesBeforeTasks"] = json!("## Decision\nPrivate fixture context is not part of the receipt.");
    let exact: WorkshopPublicationIn = serde_json::from_value(body.clone()).unwrap();
    let digest = hash_token(&serde_json::to_string(&exact).unwrap());
    let check = format!("{scope}/{key}?digest={digest}");
    let rows = || {
        let db = rusqlite::Connection::open(d.path().join("portal.db")).unwrap();
        ["task_boards", "tasks", "workshop_publications"].map(|table|
            db.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| row.get::<_, i64>(0)).unwrap())
    };
    let before = rows();
    let empty = p.get(&check, &c.priya);
    assert_eq!(empty.0, 404);
    assert_eq!(empty.1["error"]["detail"]["code"], "workshop_publication_missing");
    assert_eq!(rows(), before, "the lookup did not materialize a board");
    let capability = p.ok(p.get("/me", &c.priya));
    assert_eq!(capability["workshopPublicationReceipt"], 1);

    // Commit once and discard the write response; reopen and use only an explicit receipt read.
    assert_eq!(p.post(&scope, &c.priya, body).0, 200);
    let created = rows();
    assert_eq!(created, [before[0] + 1, before[1] + 2, before[2] + 1]);
    drop(p);
    p = start_at(d.path(), false, vec![]);
    let receipt = p.ok(p.get(&check, &c.priya));
    assert_eq!(receipt["workshopKey"], key);
    assert_eq!(receipt["digest"], digest);
    assert_eq!(receipt["publication"]["decisionTask"]["title"], "Keep the checklist");
    assert_eq!(receipt["publication"]["tasks"][0]["title"], "Write the checklist");
    assert!(!receipt.to_string().contains("Private fixture context"));
    assert_eq!(p.ok(p.get(&check, &c.priya)), receipt);
    assert_eq!(p.get(&check, &c.rahul).0, 404);
    assert!(matches!(p.get(&check, &c.outsider).0, 403 | 404));
    let different_board = format!("/workspaces/{}/workshop-publication/{key}?digest={digest}", c.w.eng);
    assert_eq!(p.get(&different_board, &c.priya).0, 404);
    let mismatch = p.get(&format!("{scope}/{key}?digest={}", "b".repeat(64)), &c.priya);
    assert_eq!(mismatch.0, 409);
    assert_eq!(mismatch.1["error"]["detail"]["code"], "workshop_publication_changed");
    assert!(mismatch.1.get("publication").is_none());
    assert_eq!(p.get(&format!("{scope}/{key}?digest=bad"), &c.priya).0, 400);
    assert_eq!(rows(), created);
    let teammate = p.ok(p.get(&format!("{board}/board"), &c.rahul));
    let ids = teammate["tasks"].as_array().unwrap().iter().map(|t| &t["id"]).collect::<Vec<_>>();
    assert!(ids.contains(&&receipt["publication"]["decisionTask"]["id"]));
    assert!(ids.contains(&&receipt["publication"]["tasks"][0]["id"]));

    let follow = receipt["publication"]["tasks"][0]["id"].as_str().unwrap();
    p.ok(p.delete(&format!("/tasks/{follow}"), &c.priya));
    let after_removal = rows();
    let removed = p.get(&check, &c.priya);
    assert_eq!(removed.0, 409);
    assert_eq!(removed.1["error"]["detail"]["code"], "workshop_publication_tasks_changed");
    assert_eq!(rows(), after_removal);
}

#[test]
fn workshop_receipt_digest_matches_canvas_json_field_order() {
    use mini_portal::{service::hash_token, tasks::WorkshopPublicationIn};
    let body: WorkshopPublicationIn = serde_json::from_value(json!({
        "workshopKey":"workshopabc123","title":"Review ₹ and 🧾",
        "notesBeforeTasks":"Checklist \"quoted\"\nAlong the way","notesAfterTasks":"日本語\nEnd",
        "followUps":[{"title":"Follow-up","notes":"Line 1\nLine 2","assignee":"u_fixture","due":null}],
    })).unwrap();
    // Golden hash of UTF-8 JSON.stringify on Canvas's normal object order, including its explicit null due date.
    assert_eq!(hash_token(&serde_json::to_string(&body).unwrap()),
        "65d5aad8da943e213ed7e923f5a83c86b6755b7a028465fb8b0c4e3c47f21d6b");
}
