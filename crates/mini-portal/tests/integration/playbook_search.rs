use crate::common;
use common::*;
use mini_portal::store::PlaybookRow;
use serde_json::json;

#[test]
fn title_search_finds_an_older_active_revision_without_exposing_method_or_retired_rows() {
    let p = start();
    let c = crew(&p);
    let project = c.w.project.clone();
    let publisher = c.rahul_id.clone();
    let state = p.portal.as_ref().unwrap().state().clone();
    p.rt.block_on(state.store.write(move |tx| {
        for i in 0..105 {
            tx.insert_playbook_revision(&PlaybookRow {
                project_id: project.clone(), publisher_id: publisher.clone(),
                playbook_id: format!("fixture-{i:03}"), revision: 1,
                method_hash: "a".repeat(64),
                title: if i < 2 { "Older Handoff 100%".to_string() } else { format!("Fixture {i}") },
                method: json!({"fixture":"Method body must not be returned by discovery"}),
                published_at: i + 1, retired_at: (i == 1).then_some(999),
            })?;
        }
        Ok(())
    })).unwrap();

    let base = format!("/projects/{}/playbooks", c.w.project);
    let old = p.ok(p.get(&base, &c.rahul));
    let visible = old["playbooks"].as_array().unwrap();
    assert_eq!(visible.len(), 100);
    assert_eq!(old["hasMore"], true);
    assert!(visible.iter().all(|row| row["playbookId"] != "fixture-000"));
    assert!(old.get("query").is_none());

    let query = format!("{base}?q=older%20handoff");
    let found = p.ok(p.get(&query, &c.rahul));
    assert_eq!(found["query"], "older handoff");
    let rows = found["playbooks"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    let row = &rows[0];
    assert_eq!(row["playbookId"], "fixture-000");
    assert_eq!(row["publisherId"], c.rahul_id);
    assert!(row.get("method").is_none());
    assert_eq!(found["hasMore"], false);

    let literal = p.ok(p.get(&format!("{base}?q=%25"), &c.rahul));
    assert_eq!(literal["playbooks"], found["playbooks"]);
    assert!(matches!(p.get(&query, &c.outsider).0, 403 | 404));
    assert_eq!(p.get(&format!("{base}?q={}", "z".repeat(121)), &c.rahul).0, 400);
    assert_eq!(p.get(&format!("{base}?q=%00"), &c.rahul).0, 400);
}

#[test]
fn pages_tied_publications_after_retiring_the_boundary_without_skipping_or_duplicating() {
    let p = start();
    let c = crew(&p);
    let project = c.w.project.clone();
    let publisher = c.rahul_id.clone();
    let state = p.portal.as_ref().unwrap().state().clone();
    p.rt.block_on(state.store.write(move |tx| {
        for i in 0..5 {
            tx.insert_playbook_revision(&PlaybookRow {
                project_id: project.clone(), publisher_id: publisher.clone(),
                playbook_id: format!("tied-{i}"), revision: 1, method_hash: "a".repeat(64),
                title: "Shared checklist".into(), method: json!({}), published_at: 100, retired_at: None,
            })?;
        }
        Ok(())
    })).unwrap();
    let base = format!("/projects/{}/playbooks", c.w.project);
    let get_ids = |page: &serde_json::Value| {
        page["playbooks"].as_array().unwrap().iter().map(|r| r["playbookId"].as_str().unwrap().to_string()).collect::<Vec<_>>()
    };
    let first = p.ok(p.get(&format!("{base}?q=shared&limit=2"), &c.rahul));
    assert_eq!(get_ids(&first), ["tied-0", "tied-1"]);
    let cursor = first["nextCursor"].as_str().expect("more pages");
    assert_eq!(p.get(&format!("{base}?q=checklist&cursor={cursor}"), &c.rahul).0, 400);
    assert_eq!(p.get(&format!("{base}?q=shared&cursor=not-a-cursor"), &c.rahul).0, 400);
    assert_eq!(p.get(&format!("{base}?limit=101"), &c.rahul).0, 400);

    let retire = format!("{base}/{}/tied-1/1", c.rahul_id);
    assert_eq!(p.ok(p.call("DELETE", &retire, Some(&c.rahul), None))["changed"], true);
    let second = p.ok(p.get(&format!("{base}?q=shared&limit=2&cursor={cursor}"), &c.rahul));
    assert_eq!(get_ids(&second), ["tied-2", "tied-3"]);
    let next = second["nextCursor"].as_str().expect("last page");
    let last = p.ok(p.get(&format!("{base}?q=shared&limit=2&cursor={next}"), &c.rahul));
    assert_eq!(get_ids(&last), ["tied-4"]);
    assert_eq!(last["hasMore"], false);
    assert!(last["nextCursor"].is_null());

    let other = p.ok(p.post(&format!("/workspaces/{}/projects", c.w.eng), &c.w.op, json!({"name":"Another project"})));
    let pid = other["project"]["id"].as_str().unwrap();
    assert_eq!(p.get(&format!("/projects/{pid}/playbooks?q=shared&cursor={cursor}"), &c.rahul).0, 400);
}

#[test]
fn recommendation_is_an_exact_publisher_choice_and_never_follows_a_chain() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let project = c.w.project.clone();
    let publisher = c.rahul_id.clone();
    let other = p.ok(p.post(&format!("/workspaces/{}/projects", c.w.eng), &c.w.op, json!({"name":"Another project"})));
    let other_project = other["project"]["id"].as_str().unwrap().to_owned();
    let state = p.portal.as_ref().unwrap().state().clone();
    p.rt.block_on(state.store.write(move |tx| {
        for (project, id, hash) in [
            (&project, "old", "a"), (&project, "chosen", "b"), (&project, "same-title", "c"),
            (&other_project, "another-project", "d"), (&project, "legacy", "e"),
        ] {
            tx.insert_playbook_revision(&PlaybookRow {
                project_id: project.clone(), publisher_id: publisher.clone(),
                playbook_id: id.into(), revision: 1, method_hash: hash.repeat(64),
                title: "Shared checklist".into(), method: json!({
                    "title": "Shared checklist", "summary": "Read this checklist", "outcome": "Reviewed",
                    "steps": [{"id": "step", "text": format!("fixture step for {id}")}],
                    "params": [], "tools": [{"action":"fixture.read", "sideEffect":"read", "schemaHash":hash}],
                    "reviewPoints": [],
                }),
                published_at: 100, retired_at: None,
            })?;
        }
        Ok(())
    })).unwrap();

    let path = |id: &str| format!("/projects/{}/playbooks/{}/{id}/1", c.w.project, c.rahul_id);
    let old = path("old");
    let recommend = |source_hash: &str, id: &str, hash: &str| json!({
        "methodHash": source_hash.repeat(64),
        "successor": { "publisherId": c.rahul_id, "playbookId": id, "revision": 1, "methodHash": hash.repeat(64) }
    });
    let action = format!("{old}/retire-with-successor");
    let preview_path = |path: &str| format!("{path}/successor-preview");
    let mut reviewed = recommend("a", "chosen", "b");
    assert_eq!(p.post(&action, &c.rahul, reviewed.clone()).0, 409);
    assert!(matches!(p.post(&preview_path(&old), &c.priya, reviewed.clone()).0, 403 | 404));
    let preview = p.ok(p.post(&preview_path(&old), &c.rahul, reviewed.clone()));
    assert_eq!(preview["source"]["playbookId"], "old");
    assert_eq!(preview["successor"]["playbookId"], "chosen");
    assert_eq!(preview["comparison"]["steps"]["changedPositions"], json!([1]));
    assert_eq!(preview["comparison"]["actionContracts"]["changedPositions"], json!([1]));
    assert_eq!(preview["comparison"]["reviewPoints"]["changedPositions"], json!([]));
    assert!(!preview.to_string().contains("fixture step"));
    reviewed["previewKey"] = preview["previewKey"].clone();

    let legacy = path("legacy");
    let mut stale = recommend("a", "legacy", "e");
    let stale_preview = p.ok(p.post(&preview_path(&old), &c.rahul, stale.clone()));
    stale["previewKey"] = stale_preview["previewKey"].clone();
    let retired = p.ok(p.call("DELETE", &legacy, Some(&c.rahul), None));
    assert_eq!(retired["changed"], true);
    assert!(p.ok(p.get(&legacy, &c.priya))["playbook"].get("successor").is_none());
    assert_eq!(p.post(&action, &c.rahul, stale).0, 409);
    for body in [
        recommend("0", "chosen", "b"), recommend("a", "chosen", "0"),
        recommend("a", "another-project", "d"), recommend("a", "old", "a"),
    ] {
        assert_eq!(p.post(&action, &c.rahul, body).0, 409);
    }
    assert!(matches!(p.post(&action, &c.priya, reviewed.clone()).0, 403 | 409));
    assert_eq!(p.ok(p.get(&old, &c.priya))["playbook"]["method"]["steps"][0]["text"], "fixture step for old");
    assert_eq!(p.ok(p.post(&action, &c.rahul, reviewed.clone()))["changed"], true);
    assert_eq!(p.ok(p.post(&action, &c.rahul, reviewed))["changed"], false);
    assert_eq!(p.post(&action, &c.rahul, recommend("a", "same-title", "c")).0, 409);

    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let pinned = p.ok(p.get(&old, &c.priya));
    assert_eq!(pinned["playbook"]["playbookId"], "old");
    assert_eq!(pinned["playbook"]["methodHash"], "a".repeat(64));
    assert!(pinned["playbook"].get("method").is_none());
    assert_eq!(pinned["playbook"]["successor"]["status"], "available");
    assert_eq!(pinned["playbook"]["successor"]["revision"]["playbookId"], "chosen");
    assert_eq!(pinned["playbook"]["successor"]["revision"]["methodHash"], "b".repeat(64));
    assert!(pinned["playbook"]["successor"].get("method").is_none());
    assert_eq!(pinned["playbook"]["successor"]["comparison"], preview["comparison"]);
    assert!(!pinned.to_string().contains("fixture step"));
    assert!(!pinned.to_string().contains("previewKey"));
    assert!(matches!(p.get(&old, &c.outsider).0, 403 | 404));

    let next = path("chosen");
    let action_next = format!("{next}/retire-with-successor");
    let mut next_choice = recommend("b", "same-title", "c");
    let next_preview = p.ok(p.post(&preview_path(&next), &c.rahul, next_choice.clone()));
    next_choice["previewKey"] = next_preview["previewKey"].clone();
    assert_eq!(p.ok(p.post(&action_next, &c.rahul, next_choice))["changed"], true);
    assert_eq!(p.ok(p.get(&old, &c.priya))["playbook"]["successor"], json!({"status":"unavailable"}));
    assert_eq!(p.ok(p.get(&next, &c.priya))["playbook"]["successor"]["revision"]["playbookId"], "same-title");

    let withdraw = format!("{old}/withdraw-successor");
    let request = recommend("a", "chosen", "b");
    let unavailable = p.ok(p.get(&old, &c.rahul));
    assert_eq!(unavailable["playbook"]["successor"]["status"], "unavailable");
    assert_eq!(unavailable["playbook"]["successor"]["revision"], request["successor"]);
    assert_eq!(p.post(&withdraw, &c.rahul, recommend("0", "chosen", "b")).0, 409);
    assert!(matches!(p.post(&withdraw, &c.priya, request.clone()).0, 403 | 404));
    assert_eq!(p.post(&withdraw, &c.rahul, recommend("a", "same-title", "c")).0, 409);
    assert_eq!(p.ok(p.get(&old, &c.priya))["playbook"]["successor"]["status"], "unavailable");
    assert_eq!(p.ok(p.post(&withdraw, &c.rahul, request.clone()))["changed"], true);
    assert_eq!(p.ok(p.post(&withdraw, &c.rahul, request.clone()))["changed"], false);
    assert_eq!(p.post(&action, &c.rahul, request).0, 409); // Delayed retirement cannot put it back.
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let old_revision = p.ok(p.get(&old, &c.priya));
    assert!(old_revision["playbook"]["retiredAt"].is_number());
    assert!(old_revision["playbook"].get("method").is_none());
    assert!(old_revision["playbook"].get("successor").is_none());
    assert_eq!(p.ok(p.get(&next, &c.priya))["playbook"]["successor"]["revision"]["playbookId"], "same-title");
}

#[test]
fn publishers_page_their_retired_methods_without_listing_other_publishers_or_bodies() {
    let p = start();
    let c = crew(&p);
    let (peer, peer_id) = p.join(&c.w.op, &c.w.org, "peer@acme.test", "member", &[&c.w.eng]);
    let project = c.w.project.clone();
    let own_id = c.rahul_id.clone();
    let state = p.portal.as_ref().unwrap().state().clone();
    p.rt.block_on(state.store.write(move |tx| {
        for (id, publisher, retired) in [
            ("retired-a", &own_id, true), ("retired-b", &own_id, true),
            ("active-a", &own_id, false), ("peer-a", &peer_id, true),
        ] {
            tx.insert_playbook_revision(&PlaybookRow {
                project_id: project.clone(), publisher_id: publisher.clone(), playbook_id: id.into(),
                revision: 1, method_hash: "a".repeat(64), title: "Same title".into(),
                method: json!({"fixture":"must not appear"}), published_at: 100, retired_at: retired.then_some(200),
            })?;
        }
        Ok(())
    })).unwrap();
    let base = format!("/projects/{}/playbooks", c.w.project);
    let archive = format!("{base}/retired-by-me");
    let first_route = format!("{archive}?q=same&limit=1");
    let first = p.ok(p.get(&first_route, &c.rahul));
    assert_eq!(first["view"], "retired-by-me");
    assert_eq!(first["playbooks"].as_array().unwrap().len(), 1);
    let row = &first["playbooks"][0];
    assert_eq!(row["playbookId"], "retired-a");
    assert_eq!(row["retiredAt"], 200);
    assert!(row.get("method").is_none());
    assert!(row.get("successor").is_none());
    let cursor = first["nextCursor"].as_str().unwrap();
    let next = format!("{first_route}&cursor={cursor}");
    assert_eq!(p.get(&next, &peer).0, 400);
    assert_eq!(p.get(&format!("{base}?q=same&limit=1&cursor={cursor}"), &c.rahul).0, 400);
    let page2 = p.ok(p.get(&next, &c.rahul));
    assert_eq!(page2["playbooks"][0]["playbookId"], "retired-b");
    assert_eq!(page2["hasMore"], false);
    assert!(page2["nextCursor"].is_null());
    assert_eq!(p.ok(p.get(&archive, &peer))["playbooks"][0]["playbookId"], "peer-a");
    assert_eq!(p.ok(p.get(&base, &c.rahul))["playbooks"][0]["playbookId"], "active-a");
    assert!(matches!(p.get(&archive, &c.outsider).0, 403 | 404));
    assert!(matches!(p.get(&archive, &c.lena).0, 403 | 404));
}

#[test]
#[ignore = "requires a pinned provider-disabled Mini fixture and offline Agent dependencies"]
fn installed_agent_recovers_a_publication_after_host_restart() {
    installed_agent_receipt_rehearsal(false);
}

#[test]
#[ignore = "requires a pinned provider-disabled Mini fixture and offline Agent dependencies"]
fn installed_agent_checks_retirement_after_host_restarts() {
    installed_agent_receipt_rehearsal(true);
}

fn installed_agent_receipt_rehearsal(retirement: bool) {
    for key in ["MINI_P102_HOST", "MINI_P102_HOST_SHA256", "MINI_P102_APP_SHA256"] {
        assert!(std::env::var_os(key).is_some(), "Missing fixture setting {key}");
    }
    let p = start();
    let c = crew(&p);
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/agent", "exec", "vitest", "run", "test/playbooks-ui.test.tsx",
            "-t", "recovers the exact publication after a packaged Agent host restart"])
        .current_dir(std::env::current_dir().unwrap().join("../.."))
        .env("MINI_P102_PORTAL", &p.base)
        .env("MINI_P102_ORG", &c.w.org)
        .env("MINI_P102_WORKSPACE", &c.w.eng)
        .env("MINI_P102_PROJECT", &c.w.project)
        .env("MINI_P91_PACKAGED_RETIREMENT", if retirement { "1" } else { "0" })
        .status().unwrap();
    assert!(status.success(), "{status}");
    let recorded = p.ok(p.get(&format!("/projects/{}/playbooks", c.w.project), &c.priya));
    let rows = recorded["playbooks"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["publisherId"], c.rahul_id);
    assert_eq!(rows[0]["revision"], 1);
    if retirement {
        assert_eq!(rows[0]["title"], "P91 neighboring active revision");
        let archive = p.ok(p.get(&format!("/projects/{}/playbooks/retired-by-me", c.w.project), &c.rahul));
        assert_eq!(archive["playbooks"].as_array().unwrap().len(), 1);
        assert_ne!(archive["playbooks"][0]["playbookId"], rows[0]["playbookId"]);
    }
}
