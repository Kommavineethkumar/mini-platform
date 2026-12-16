use crate::common;
use common::*;
use serde_json::{json, Value};

#[test]
fn goal_preview_is_exact_and_keeps_both_teams_existing_work_unchanged() {
    let store = tempfile::tempdir().unwrap();
    let portal = start_at(store.path(), false, vec![]);
    let c = crew(&portal);
    let (support_lead, support_person) = portal.join(
        &c.w.op,
        &c.w.org,
        "support-lead@acme.test",
        "member",
        &[&c.w.support],
    );
    portal.ok(portal.post(
        &format!("/workspaces/{}/members", c.w.support),
        &c.w.op,
        json!({"userId":support_person,"role":"admin"}),
    ));
    let other = portal.ok(portal.post(
        &format!("/orgs/{}/workspaces", c.w.org),
        &c.w.op,
        json!({"name":"Product"}),
    ));
    let product = other["workspace"]["id"].as_str().unwrap();
    let (product_lead, product_person) = portal.join(
        &c.w.op,
        &c.w.org,
        "product-lead@acme.test",
        "member",
        &[product],
    );
    portal.ok(portal.post(
        &format!("/workspaces/{product}/members"),
        &c.w.op,
        json!({"userId":product_person,"role":"admin"}),
    ));
    let project_for = |workspace: &str, name| {
        portal.ok(portal.post(
            &format!("/workspaces/{workspace}/projects"),
            &c.w.op,
            json!({"name":name}),
        ))["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let support_project = project_for(&c.w.support, "Support Pilot");
    let product_project = project_for(product, "Product Pilot");
    let viewer_id = portal.ok(portal.get("/me", &c.outsider))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let portfolio = portal.ok(portal.post(
        &format!("/orgs/{}/portfolios", c.w.org), &c.w.op,
        json!({"name":"Launch pilot","projectIds":[c.w.project,support_project,product_project],"viewerUserIds":[viewer_id]}),
    ));
    let pf = portfolio["portfolio"]["id"].as_str().unwrap();
    let route = format!("/portfolios/{pf}/goal-change-preview");
    let submit = |from: &str, to: &str, who: &str, objective: &str| {
        portal.ok(portal.post(&format!("/workspaces/{from}/work-orders"), who,
            json!({"to":to,"objective":objective,"acceptance":"Report the fixture result","links":[{"label":"Private link","url":"https://fixture.test/private"}]}),
        ))["order"]["id"].as_str().unwrap().to_owned()
    };
    let write = |id: &str, who: &str, step, body| {
        portal.ok(portal.post(&format!("/work-orders/{id}/{step}"), who, body))
    };
    let open = |id: &str, who: &str| {
        portal.ok(portal.get(&format!("/work-orders/{id}"), who))["order"].clone()
    };
    let first = submit(&c.w.eng, &c.w.support, &c.priya, "Original support work");
    let second = submit(&c.w.eng, product, &c.priya, "Original product work");
    let queued = submit(&c.w.eng, product, &c.priya, "Queued work not dispatched");
    let unrelated = submit(&c.w.eng, product, &c.priya, "Unrelated work");
    let reversed = submit(product, &c.w.eng, &product_lead, "Other requesting team");
    write(
        &first,
        &support_lead,
        "accept",
        json!({"owner":support_person}),
    );
    write(
        &second,
        &product_lead,
        "accept",
        json!({"owner":product_person}),
    );
    let initial_first = open(&first, &support_lead);
    let initial_second = open(&second, &product_lead);
    let initial_queue = open(&queued, &product_lead);
    let initial_unrelated = open(&unrelated, &product_lead);

    let draft = |goal, ids: Vec<&str>| json!({"proposedGoal":goal,"requestingWorkspaceId":c.w.eng,"workOrderIds":ids});
    let selected = |goal| draft(goal, vec![&second, &queued, &first]);
    assert_eq!(
        portal
            .post(&route, &c.outsider, selected("A smaller pilot"))
            .0,
        404
    );
    assert_eq!(
        portal
            .post(
                &route,
                &c.w.op,
                draft("A smaller pilot", vec![&first, &first])
            )
            .0,
        400
    );
    assert_eq!(
        portal
            .post(
                &route,
                &c.w.op,
                draft("A smaller pilot", vec![&first, &reversed])
            )
            .0,
        404
    );
    assert_eq!(
        portal.post(&route, &c.w.op, draft(" ", vec![&first])).0,
        400
    );

    let preview = portal.ok(portal.post(&route, &c.w.op, selected("A smaller pilot")));
    let row = |v: &Value, id: &str| {
        v["impact"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["workOrderId"] == id)
            .unwrap()
            .clone()
    };
    assert_eq!(preview["changesApplied"], false);
    assert_eq!(preview["approvalsCarriedForward"], false);
    for id in [&first, &second] {
        assert_eq!(row(&preview, id)["disposition"], "fresh_team_confirmation");
        assert_eq!(row(&preview, id)["reusableUnderProposedGoal"], false);
    }
    assert_eq!(
        row(&preview, &queued)["disposition"],
        "review_before_dispatch"
    );
    assert!(preview["impact"]
        .as_array()
        .unwrap()
        .iter()
        .all(|item| item["workOrderId"] != unrelated));
    assert!(!preview.to_string().contains("fixture.test"));
    assert!(!preview.to_string().contains("Original support work"));
    assert_eq!(
        portal.ok(portal.post(
            &route,
            &c.w.op,
            draft("A smaller pilot", vec![&first, &second, &queued])
        ))["reviewBinding"],
        preview["reviewBinding"]
    );
    assert_ne!(
        portal.ok(portal.post(&route, &c.w.op, selected("A different pilot")))["reviewBinding"],
        preview["reviewBinding"]
    );
    assert_eq!(open(&first, &support_lead), initial_first);
    assert_eq!(open(&second, &product_lead), initial_second);
    assert_eq!(open(&queued, &product_lead), initial_queue);
    assert_eq!(open(&unrelated, &product_lead), initial_unrelated);

    write(
        &first,
        &support_lead,
        "deliver",
        json!({"summary":"Prior fixture result"}),
    );
    let after = portal.ok(portal.post(&route, &c.w.op, selected("A smaller pilot")));
    assert_ne!(after["reviewBinding"], preview["reviewBinding"]);
    assert_eq!(
        row(&after, &first)["disposition"],
        "historical_evidence_only"
    );
    assert_eq!(row(&after, &first)["reusableUnderProposedGoal"], false);
    assert!(!after.to_string().contains("Prior fixture result"));
    assert_eq!(open(&unrelated, &product_lead), initial_unrelated);

    let proposals = format!("/portfolios/{pf}/goal-proposals");
    let revision_url = |n| format!("{proposals}/{}/{n}", c.w.eng);
    let confirm = |request: &str, preview: &Value, goal| {
        json!({
            "requestId":request,"reviewBinding":preview["reviewBinding"],
            "expectedProposalRevision":preview["latestProposalRevision"],"draft":selected(goal)
        })
    };
    let stale = confirm("p67-stale-proposal", &preview, "A smaller pilot");
    assert_eq!(portal.post(&proposals, &c.w.op, stale).0, 409);
    let alternative = portal.ok(portal.post(&route, &c.w.op, selected("Another direction")));
    let contested_a = confirm("p67-proposal-option-a", &after, "A smaller pilot");
    let contested_b = confirm("p67-proposal-option-b", &alternative, "Another direction");
    let gate = std::sync::Barrier::new(2);
    let outcomes = std::thread::scope(|scope| {
        let a = scope.spawn(|| {
            gate.wait();
            portal.post(&proposals, &c.w.op, contested_a.clone())
        });
        gate.wait();
        let b = portal.post(&proposals, &c.w.op, contested_b.clone());
        [a.join().unwrap(), b]
    });
    assert_eq!(outcomes.iter().filter(|r| r.0 == 200).count(), 1);
    assert_eq!(outcomes.iter().filter(|r| r.0 == 409).count(), 1);
    let (request, original, sent) = if outcomes[0].0 == 200 {
        ("p67-proposal-option-a", &outcomes[0].1, &contested_a)
    } else {
        ("p67-proposal-option-b", &outcomes[1].1, &contested_b)
    };
    assert_eq!(original["proposalRevision"], 1);
    assert_eq!(original["state"], "proposed");
    assert_eq!(original["preview"]["changesApplied"], false);
    assert_eq!(portal.ok(portal.get(&revision_url(1), &c.w.op)), *original);
    assert_eq!(portal.get(&revision_url(1), &c.outsider).0, 404);

    let next = portal.ok(portal.post(&route, &c.w.op, selected("Parallel staging only")));
    assert_eq!(next["latestProposalRevision"], 1);
    let second_proposal = portal.ok(portal.post(
        &proposals,
        &c.w.op,
        confirm("p67-proposal-option-c", &next, "Parallel staging only"),
    ));
    assert_eq!(second_proposal["proposalRevision"], 2);
    assert_eq!(portal.ok(portal.get(&revision_url(1), &c.w.op)), *original);
    assert_eq!(open(&queued, &product_lead), initial_queue);
    assert_eq!(open(&unrelated, &product_lead), initial_unrelated);
    let lookup = format!(
        "{proposals}/{}/receipts/{request}?reviewBinding={}",
        c.w.eng,
        original["preview"]["reviewBinding"].as_str().unwrap()
    );
    let mut changed = sent.clone();
    changed["draft"]["proposedGoal"] = json!("Different approval");
    assert_eq!(portal.post(&proposals, &c.w.op, changed).0, 409);
    drop(portal);
    let portal = start_at(store.path(), false, vec![]);
    assert_eq!(
        portal.ok(portal.get(&lookup, &c.w.op)),
        json!({"state":"recorded","proposal":original})
    );
    assert_eq!(
        portal.ok(portal.post(&proposals, &c.w.op, sent.clone())),
        *original
    );
    let share_path =
        |n, recipient: &str| format!("{proposals}/{}/{n}/review-shares/{recipient}", c.w.eng);
    let review_path = share_path(2, &c.w.support);
    assert_eq!(portal.get(&share_path(1, &c.w.support), &c.w.op).0, 409);
    assert_eq!(portal.get(&review_path, &support_lead).0, 404);
    let for_support = portal.ok(portal.get(&review_path, &c.w.op));
    let first_view = &for_support["proposal"];
    assert_eq!(for_support["shared"], false);
    assert_eq!(first_view["proposedGoal"], "Parallel staging only");
    assert_eq!(first_view["recipient"]["id"], c.w.support);
    assert_eq!(first_view["impact"].as_array().unwrap().len(), 1);
    assert_eq!(first_view["impact"][0]["workOrderId"], first);
    assert!(!first_view.to_string().contains(&second));
    assert!(!first_view.to_string().contains("Prior fixture result"));
    assert_eq!(
        portal
            .post(
                &share_path(2, product),
                &c.w.op,
                json!({"reviewBinding":for_support["reviewBinding"]})
            )
            .0,
        409
    );
    let send = json!({"reviewBinding":for_support["reviewBinding"]});
    let shared = portal.ok(portal.post(&review_path, &c.w.op, send.clone()));
    assert_eq!(portal.ok(portal.post(&review_path, &c.w.op, send)), shared);
    let share_id = shared["shareId"].as_str().unwrap();
    let received = format!("/workspaces/{}/goal-reviews/{share_id}", c.w.support);
    let receiving_view = portal.ok(portal.get(&received, &support_lead));
    assert_eq!(receiving_view["proposal"], shared["proposal"]);
    assert!(!receiving_view["proposal"]
        .to_string()
        .contains("internalTeamState"));
    let ack = json!({"decisionBinding":receiving_view["decisionBinding"],"choice":"acknowledged"});
    let support_response = format!("{received}/decision");
    assert_eq!(
        portal.post(&support_response, &c.outsider, ack.clone()).0,
        404
    );
    assert_eq!(portal.post(&support_response, &support_lead,
        json!({"decisionBinding":receiving_view["decisionBinding"],"choice":"changes_requested"})).0, 400);
    let saved_ack = portal.ok(portal.post(&support_response, &support_lead, ack.clone()));
    assert_eq!(saved_ack["decision"]["choice"], "acknowledged");
    assert_eq!(saved_ack["decision"]["changesApplied"], false);
    assert_eq!(
        portal.ok(portal.post(&support_response, &support_lead, ack.clone())),
        saved_ack
    );
    assert_eq!(portal.post(&support_response, &support_lead,
        json!({"decisionBinding":receiving_view["decisionBinding"],"choice":"changes_requested","reason":"Revise the scope"})).0, 409);

    let product_preview = portal.ok(portal.get(&share_path(2, product), &c.w.op));
    let product_share = portal.ok(portal.post(
        &share_path(2, product),
        &c.w.op,
        json!({"reviewBinding":product_preview["reviewBinding"]}),
    ));
    let product_id = product_share["shareId"].as_str().unwrap();
    let product_read = format!("/workspaces/{product}/goal-reviews/{product_id}");
    let product_view = portal.ok(portal.get(&product_read, &product_lead));
    let product_ack = json!({"decisionBinding":product_view["decisionBinding"],"choice":"changes_requested","reason":"Need a narrower plan"});
    portal.ok(portal.post(
        &format!("/work-orders/{second}/deliver"),
        &product_lead,
        json!({"summary":"Late fixture delivery"}),
    ));
    assert_eq!(
        portal
            .post(
                &format!("{product_read}/decision"),
                &product_lead,
                product_ack
            )
            .0,
        409
    );
    assert!(portal.ok(portal.get(&product_read, &product_lead))["decisionBinding"].is_null());
    assert_eq!(portal.get(&received, &c.outsider).0, 404);
    assert_eq!(
        portal
            .get(
                &format!("/workspaces/{product}/goal-reviews/{share_id}"),
                &product_lead
            )
            .0,
        404
    );
    assert_eq!(portal.get(&revision_url(2), &support_lead).0, 404);
    let third = portal.ok(portal.post(&route, &c.w.op, selected("A private third direction")));
    portal.ok(portal.post(
        &proposals,
        &c.w.op,
        confirm("p67-proposal-option-d", &third, "A private third direction"),
    ));
    let superseded = portal.ok(portal.get(&received, &support_lead));
    assert_eq!(superseded["currentProposal"], false);
    assert_eq!(superseded["decision"]["choice"], "acknowledged");
    assert_eq!(
        portal.ok(portal.post(&support_response, &support_lead, ack)),
        saved_ack
    );
    assert_eq!(
        portal
            .post(
                &format!("{product_read}/decision"),
                &product_lead,
                json!({"decisionBinding":product_view["decisionBinding"],"choice":"acknowledged"})
            )
            .0,
        409
    );
    assert_eq!(superseded["proposal"], shared["proposal"]);
    assert!(!superseded.to_string().contains("A private third direction"));
    let p3 = portal.ok(portal.get(&share_path(3, product), &c.w.op));
    let product_current = portal.ok(portal.post(
        &share_path(3, product),
        &c.w.op,
        json!({"reviewBinding":p3["reviewBinding"]}),
    ));
    let product_new = format!(
        "/workspaces/{product}/goal-reviews/{}",
        product_current["shareId"].as_str().unwrap()
    );
    let p3_view = portal.ok(portal.get(&product_new, &product_lead));
    let requested = portal.ok(portal.post(&format!("{product_new}/decision"), &product_lead, json!({
        "decisionBinding":p3_view["decisionBinding"],"choice":"changes_requested","reason":"Keep the unstarted work paused for review."
    })));
    assert_eq!(requested["decision"]["choice"], "changes_requested");
    assert_eq!(requested["decision"]["changesApplied"], false);
    assert_eq!(portal.get(&product_new, &support_lead).0, 404);
    let hold_path = |order| format!("{product_new}/acceptance-holds/{order}");
    assert_eq!(portal.get(&hold_path(&second), &product_lead).0, 409);
    assert_eq!(portal.get(&hold_path(&unrelated), &product_lead).0, 404);
    assert_eq!(portal.get(&hold_path(&queued), &support_lead).0, 404);
    let hold_preview = portal.ok(portal.get(&hold_path(&queued), &product_lead));
    assert_eq!(hold_preview["runningWorkStopped"], false);
    let hold_body = json!({"holdBinding":hold_preview["holdBinding"]});
    let held = portal.ok(portal.post(&hold_path(&queued), &product_lead, hold_body.clone()));
    assert_eq!(
        portal.ok(portal.post(&hold_path(&queued), &product_lead, hold_body.clone())),
        held
    );
    let queued_accept = format!("/work-orders/{queued}/accept");
    assert_eq!(
        portal
            .post(
                &queued_accept,
                &product_lead,
                json!({"owner":product_person})
            )
            .0,
        409
    );
    let hold_id = held["holdId"].as_str().unwrap();
    let release = format!("/work-orders/{queued}/goal-acceptance-holds/{hold_id}");
    assert_eq!(portal.delete(&release, &support_lead).0, 404);
    let unaffected = portal.ok(portal.post(
        &format!("/work-orders/{unrelated}/accept"),
        &product_lead,
        json!({"owner":product_person}),
    ));
    assert_eq!(unaffected["order"]["status"], "accepted");
    let fourth = portal.ok(portal.post(&route, &c.w.op, selected("A fourth direction")));
    portal.ok(portal.post(
        &proposals,
        &c.w.op,
        confirm("p67-proposal-option-e", &fourth, "A fourth direction"),
    ));
    assert_eq!(
        portal
            .post(
                &queued_accept,
                &product_lead,
                json!({"owner":product_person})
            )
            .0,
        409
    );
    let released = portal.ok(portal.delete(&release, &product_lead));
    assert!(released["releasedAt"].is_number());
    assert_eq!(
        portal.ok(portal.post(&hold_path(&queued), &product_lead, hold_body)),
        released
    );
    assert_eq!(
        portal.ok(portal.post(
            &queued_accept,
            &product_lead,
            json!({"owner":product_person})
        ))["order"]["status"],
        "accepted"
    );
    let db = rusqlite::Connection::open(store.path().join("portal.db")).unwrap();
    let count: i64 = db
        .query_row(
            "SELECT count(*) FROM audit WHERE action='portfolio.goal.propose'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 4);
    let shares: i64 = db
        .query_row(
            "SELECT count(*) FROM audit WHERE action='portfolio.goal.share'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(shares, 3);
    let decisions: i64 = db
        .query_row(
            "SELECT count(*) FROM audit WHERE action='portfolio.goal.team_decision'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(decisions, 2);
    let holds: i64 = db
        .query_row("SELECT count(*) FROM p67_goal_acceptance_holds", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(holds, 1);
}

#[test]
#[ignore = "requires installed Teamboard JS dependencies and Corepack"]
fn rendered_teamboard_recovers_exact_goal_proposal_without_writing_twice() {
    let p = start();
    let c = crew(&p);
    let project = p.ok(p.post(
        &format!("/workspaces/{}/projects", c.w.support),
        &c.w.op,
        json!({"name":"Support Pilot"}),
    ));
    let pf = p.ok(p.post(
        &format!("/orgs/{}/portfolios", c.w.org),
        &c.w.op,
        json!({"name":"Launch pilot","projectIds":[c.w.project,project["project"]["id"]]}),
    ))["portfolio"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let orders = format!("/workspaces/{}/work-orders", c.w.eng);
    let make = |from: &str, to: &str, who: &str, title| {
        p.ok(p.post(
            from,
            who,
            json!({"to":to,"objective":title,"acceptance":"A fixture outcome"}),
        ))
    };
    let order = make(&orders, &c.w.support, &c.priya, "Accept pilot fixture");
    let id = order["order"]["id"].as_str().unwrap();
    let queued = make(
        &orders,
        &c.w.support,
        &c.priya,
        "Hold the unaccepted fixture",
    );
    let queued_id = queued["order"]["id"].as_str().unwrap();
    let support = p.ok(p.get("/me", &c.outsider))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (lead, lead_id) = p.join(
        &c.w.op,
        &c.w.org,
        "support-manager@acme.test",
        "member",
        &[&c.w.support],
    );
    p.ok(p.post(
        &format!("/workspaces/{}/members", c.w.support),
        &c.w.op,
        json!({"userId":lead_id,"role":"admin"}),
    ));
    p.ok(p.post(
        &format!("/work-orders/{id}/accept"),
        &lead,
        json!({"owner":support}),
    ));

    let last = format!(
        "/portfolios/{pf}/goal-change-options?requestingWorkspaceId={}",
        c.w.eng
    );
    assert_eq!(p.get(&last, &c.outsider).0, 404);
    let options = p.ok(p.get(&last, &c.w.op));
    assert!(options["orders"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["workOrderId"] == id));
    assert!(options["orders"][0].get("acceptance").is_none());
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let result = std::process::Command::new("corepack")
        .current_dir(&root)
        .args([
            "pnpm",
            "--filter",
            "@mini-app/teamboard",
            "test",
            "test/portfolio.test.ts",
            "-t",
            "P67 records",
        ])
        .env("MINI_P67_BASE", &p.base)
        .env("MINI_P67_PORTFOLIO", &pf)
        .env("MINI_P67_ORG", &c.w.org)
        .env("MINI_P67_WORKSPACE", &c.w.eng)
        .env("MINI_P67_ORDER", id)
        .env("MINI_P67_TOKEN", &c.w.op)
        .status()
        .unwrap();
    assert!(result.success());
    assert_eq!(
        p.ok(p.get(&format!("/work-orders/{id}"), &lead))["order"]["status"],
        "accepted"
    );
    let share_path = format!(
        "/portfolios/{pf}/goal-proposals/{}/1/review-shares/{}",
        c.w.eng, c.w.support
    );
    let status_path = format!(
        "/portfolios/{pf}/goal-proposals/{}/1/review-shares",
        c.w.eng
    );
    let before = p.ok(p.get(&status_path, &c.w.op));
    let share = before["teams"][0]["share"].clone();
    assert!(
        share["shareId"].is_string(),
        "Teamboard must explicitly create the reviewed share."
    );
    assert_eq!(before["teams"][0]["recipient"]["id"], c.w.support);
    assert_eq!(p.get(&share_path, &lead).0, 404);
    let review = std::process::Command::new("corepack")
        .current_dir(&root)
        .args([
            "pnpm",
            "--filter",
            "@mini-app/portal",
            "test",
            "src/goal-reviews.test.ts",
        ])
        .env("MINI_P67_REVIEW_BASE", &p.base)
        .env("MINI_P67_REVIEW_WS", &c.w.support)
        .env("MINI_P67_REVIEW_TOKEN", &lead)
        .env("MINI_P67_HOLD_ORDER", queued_id)
        .status()
        .unwrap();
    assert!(review.success());
    let queue_after = p.ok(p.get(&format!("/work-orders/{queued_id}"), &lead));
    assert_eq!(queue_after["order"]["status"], "submitted");
    assert!(queue_after["order"].get("acceptanceHold").is_none());
    let receipt = p.ok(p.get(
        &format!(
            "/workspaces/{}/goal-reviews/{}",
            c.w.support,
            share["shareId"].as_str().unwrap()
        ),
        &lead,
    ));
    assert_eq!(receipt["decision"]["choice"], "changes_requested");
    assert_eq!(receipt["decision"]["reason"], "Keep the original deadline.");
    let after = p.ok(p.get(&status_path, &c.w.op));
    assert_eq!(
        after["teams"][0]["decision"]["reason"],
        "Keep the original deadline."
    );

    assert_eq!(
        p.ok(p.get(&format!("/work-orders/{id}"), &lead))["order"]["status"],
        "accepted"
    );
    let saved = p.ok(p.get(
        &format!("/portfolios/{pf}/goal-proposals/{}/1", c.w.eng),
        &c.w.op,
    ));
    assert_eq!(saved["preview"]["proposedGoal"], "Use a smaller pilot");
    assert_eq!(
        p.get(
            &format!("/portfolios/{pf}/goal-proposals/{}/2", c.w.eng),
            &c.w.op
        )
        .0,
        404
    );
}
