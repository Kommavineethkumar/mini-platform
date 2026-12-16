use crate::common;
use common::*;
use serde_json::{json, Value};

#[test]
fn dispatch_preview_binds_exact_accepted_order_team_fixture_and_pool_policy_without_queueing() {
    verify_goal_dispatch(false);
}

#[test]
#[ignore = "requires an exact provider-disabled packaged Mini fixture"]
fn packaged_replacement_goal_recovers_the_exact_held_job() {
    verify_goal_dispatch(true);
}

fn verify_goal_dispatch(packaged: bool) {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let o = &c.w.op;
    let (lead, lead_id) = p.join(
        o,
        &c.w.org,
        "dispatch-lead@acme.test",
        "member",
        &[&c.w.support],
    );
    p.ok(p.post(
        &format!("/workspaces/{}/members", c.w.support),
        o,
        json!({"userId":lead_id,"role":"admin"}),
    ));
    let orders = format!("/workspaces/{}/work-orders", c.w.eng);
    let make = |key| {
        p.ok(p.post(&orders, &c.priya,
        json!({"to":c.w.support,"objective":"Same title fixture","acceptance":"Receive count","key":key})))["order"]["id"].as_str().unwrap().to_owned()
    };
    let first = make("dispatch-fixture-first");
    let second = make("dispatch-fixture-second");
    let third = make("dispatch-fixture-unaccepted");
    for id in [&first, &second] {
        p.ok(p.post(&format!("/work-orders/{id}/accept"), &lead, json!({})));
    }
    let raw_pool = p.ok(p.post(
        &format!("/orgs/{}/compute/pools", c.w.org),
        o,
        json!({"name":"Fixture only","maxQueue":10}),
    ));
    let pool = raw_pool["pool"]["id"].as_str().unwrap();
    let grant = |n| {
        p.ok(p.put(&format!("/compute/pools/{pool}/grants"), o,
        json!({"team":c.w.org,"maxConcurrent":1,"maxQueued":n,"termsRef":"internal-terms-fixture"})))
    };
    let preview = |id: &str| format!("/work-orders/{id}/fixture-dispatch-preview");
    let draft = json!({"poolId":pool,"fixtureId":"three-counts-v1"});
    assert!(matches!(
        p.post(&preview(&first), &lead, draft.clone()).0,
        403 | 404
    ));
    grant(5);
    assert_eq!(p.post(&preview(&first), &c.priya, draft.clone()).0, 404);
    assert_eq!(p.post(&preview(&first), &c.outsider, draft.clone()).0, 404);
    assert_eq!(p.post(&preview(&third), &lead, draft.clone()).0, 409);
    assert_eq!(
        p.post(
            &preview(&first),
            &lead,
            json!({"poolId":pool,"fixtureId":"arbitrary","input":{"command":"not_allowed"}})
        )
        .0,
        400
    );
    let original = p.ok(p.post(&preview(&first), &lead, draft.clone()));
    let alternate = p.ok(p.post(&preview(&second), &lead, draft.clone()));
    assert_ne!(
        original["acceptedOrderVersion"],
        alternate["acceptedOrderVersion"]
    );
    assert_ne!(original["reviewBinding"], alternate["reviewBinding"]);
    assert_eq!(
        original["fixture"]["input"],
        json!({"op":"sum","values":[2,3,5]})
    );
    assert_eq!(original["dispatchState"], "not_queued");
    assert_eq!(original["grantsAccess"], false);
    assert_eq!(original["goalReview"], Value::Null);
    assert!(!original.to_string().contains("internal-terms-fixture"));
    assert_eq!(
        original,
        p.ok(p.post(&preview(&first), &lead, draft.clone()))
    );
    grant(6);
    assert_ne!(
        original["reviewBinding"],
        p.ok(p.post(&preview(&first), &lead, draft.clone()))["reviewBinding"]
    );

    let project = p.ok(p.post(
        &format!("/workspaces/{}/projects", c.w.support),
        o,
        json!({"name":"Dispatch pilot"}),
    ));
    let portfolio = p.ok(p.post(
        &format!("/orgs/{}/portfolios", c.w.org),
        o,
        json!({"name":"Dispatch rehearsal","projectIds":[c.w.project,project["project"]["id"]]}),
    ));
    let pf = portfolio["portfolio"]["id"].as_str().unwrap();
    let goal = json!({"proposedGoal":"Try only the synthetic count", "requestingWorkspaceId":c.w.eng,"workOrderIds":[first]});
    let gr = p.ok(p.post(
        &format!("/portfolios/{pf}/goal-change-preview"),
        o,
        goal.clone(),
    ));
    p.ok(p.post(&format!("/portfolios/{pf}/goal-proposals"), o, json!({
        "requestId":"dispatch-goal-review-1","reviewBinding":gr["reviewBinding"],"expectedProposalRevision":0,"draft":goal
    })));
    let share_path = format!(
        "/portfolios/{pf}/goal-proposals/{}/1/review-shares/{}",
        c.w.eng, c.w.support
    );
    let review = p.ok(p.get(&share_path, o));
    let share = p.ok(p.post(
        &share_path,
        o,
        json!({"reviewBinding":review["reviewBinding"]}),
    ));
    let share_id = share["shareId"].as_str().unwrap();
    let receiving = format!("/workspaces/{}/goal-reviews/{share_id}", c.w.support);
    let informed = json!({"fixtureId":"three-counts-v1","poolId":pool,"goalReviewId":share_id});
    assert_eq!(p.post(&preview(&first), &lead, informed.clone()).0, 409);
    let rv = p.ok(p.get(&receiving, &lead));
    p.ok(p.post(
        &format!("{receiving}/decision"),
        &lead,
        json!({"decisionBinding":rv["decisionBinding"],"choice":"acknowledged"}),
    ));
    let exact = p.ok(p.post(&preview(&first), &lead, informed.clone()));
    assert_eq!(exact["goalReview"]["proposalRevision"], 1);
    assert_eq!(exact["goalReview"]["goalApplied"], false);
    assert_eq!(
        exact["acceptedOrderVersion"],
        original["acceptedOrderVersion"]
    );
    assert_ne!(exact["reviewBinding"], original["reviewBinding"]);
    assert_eq!(p.post(&preview(&second), &lead, informed.clone()).0, 404);
    let pools = p.ok(p.get(&format!("/orgs/{}/compute/pools", c.w.org), &lead));
    let queue = pools["granted"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == pool)
        .unwrap();
    assert_eq!(queue["queueDepth"], 0);

    let nominee = p.ok(p.get("/me", &c.outsider))["user"]["id"].as_str().unwrap().to_owned();
    let assignment = |id: &str| format!("/work-orders/{id}/assignment-preflight?nominee={nominee}");
    let handoff = p.ok(p.get(&assignment(&first), &lead));
    let assignment_offers = format!("/work-orders/{first}/assignment-offers");
    let saved = p.ok(p.post(&assignment_offers,&lead,json!({
        "nomineeId":nominee,"requestId":"before-dispatch","reviewBinding":handoff["reviewBinding"],
        "confirmedNoKnownActiveWork":true
    })));
    let offer = format!("{assignment_offers}/{}",saved["offer"]["id"].as_str().unwrap());

    let dispatch = format!("/work-orders/{first}/fixture-dispatch");
    let original_receipt = p.ok(p.post(&dispatch, &lead, json!({
        "requestId":"goal-bound-queue", "reviewBinding":exact["reviewBinding"], "draft":informed
    })));
    let order_route = format!("/work-orders/{first}");
    let shared_route = format!("{order_route}/timeline");
    let unchanged_order = p.ok(p.get(&order_route,&c.priya));
    let unchanged_timeline = p.ok(p.get(&shared_route,&c.priya));
    assert_eq!(unchanged_timeline["fixtureDispatch"]["state"],"queued");
    assert_eq!(p.post(&format!("{offer}/accept"),&c.outsider,json!({"confirmed":true})).0,409);
    assert_eq!(p.ok(p.get(&order_route,&c.priya)),unchanged_order);
    assert_eq!(p.ok(p.get(&shared_route,&c.priya)),unchanged_timeline);
    assert_eq!(p.ok(p.get(&offer,&c.outsider))["offer"],saved["offer"]);

    let revision_two = json!({"proposedGoal":"Revisit the synthetic count under the new goal",
        "requestingWorkspaceId":c.w.eng, "workOrderIds":[first]});
    let fresh = p.ok(p.post(&format!("/portfolios/{pf}/goal-change-preview"), o, revision_two.clone()));
    p.ok(p.post(&format!("/portfolios/{pf}/goal-proposals"), o, json!({
        "requestId":"dispatch-goal-review-2", "reviewBinding":fresh["reviewBinding"],
        "expectedProposalRevision":1, "draft":revision_two
    })));
    let renewal = format!("{dispatch}/re-review/preview");
    let (status, rejected) = p.get(&renewal, &lead);
    assert_eq!(status, 409);
    assert_eq!(rejected["error"]["detail"], json!({"reason":"fixture_goal_review_not_current"}));
    assert_eq!(p.get(&renewal, &c.priya).0, 404);
    let timeline = format!("/work-orders/{first}/timeline");
    let safe = p.ok(p.get(&timeline, &c.priya))["fixtureDispatch"].clone();
    assert_eq!(safe, json!({"dispatchId":original_receipt["dispatchId"], "state":"needs_review"}));
    assert_eq!(p.ok(p.get(&timeline, &lead))["fixtureDispatch"], safe);
    assert_eq!(p.post(&format!("{offer}/accept"),&c.outsider,json!({"confirmed":true})).0,409);
    assert_eq!(p.ok(p.get(&order_route,&c.priya)),unchanged_order);
    let review = p.ok(p.get(&assignment(&first), &lead));
    assert_eq!(review["nomineeEligible"], true);
    assert_eq!(review["fixtureState"], "needs_review");
    assert_eq!(review["blockers"], json!(["fixture_dispatch_requires_review"]));
    assert!(!review.to_string().contains(original_receipt["dispatchId"].as_str().unwrap()));
    assert_eq!(p.ok(p.get(&assignment(&second), &lead))["blockers"], json!([]));
    assert_eq!(p.ok(p.get(&timeline, &lead))["fixtureDispatch"], safe);
    let goal_preview = format!("{dispatch}/re-review/goal-preview");
    let goal_choice = format!("{dispatch}/re-review/goal-choice");
    assert_eq!(p.get(&goal_choice, &c.priya).0, 404);
    assert_eq!(p.ok(p.get(&goal_choice, &lead)), json!({"preview":null}));
    let pick = |id: &str| json!({"goalReviewId":id});
    assert_eq!(p.post(&goal_preview, &lead, pick(share_id)).0, 409);
    assert_eq!(p.post(&goal_preview, &c.priya, pick(share_id)).0, 404);
    assert_eq!(p.post(&goal_preview, &lead, json!({"goalReviewId":share_id,"poolId":pool})).0, 400);
    let share_current = |portfolio: &str, revision: i64| {
        let path = format!("/portfolios/{portfolio}/goal-proposals/{}/{revision}/review-shares/{}", c.w.eng, c.w.support);
        let drafted = p.ok(p.get(&path, o));
        p.ok(p.post(&path, o, json!({"reviewBinding":drafted["reviewBinding"]})))["shareId"].as_str().unwrap().to_owned()
    };
    let acknowledge = |id: &str| {
        let path = format!("/workspaces/{}/goal-reviews/{id}", c.w.support);
        let review = p.ok(p.get(&path, &lead));
        p.ok(p.post(&format!("{path}/decision"), &lead,
            json!({"decisionBinding":review["decisionBinding"], "choice":"acknowledged"})));
    };
    let replacement = share_current(pf, 2);
    assert_eq!(p.post(&goal_preview, &lead, pick(&replacement)).0, 409);
    assert_eq!(p.ok(p.get(&goal_choice, &lead)), json!({"preview":null}));

    let unrelated = p.ok(p.post(&format!("/orgs/{}/portfolios", c.w.org), o,
        json!({"name":"Second dispatch portfolio","projectIds":[c.w.project,project["project"]["id"]]})));
    let unrelated = unrelated["portfolio"]["id"].as_str().unwrap();
    let another_goal = json!({"proposedGoal":"Check the same order from a different portfolio","requestingWorkspaceId":c.w.eng,"workOrderIds":[first]});
    let another = p.ok(p.post(&format!("/portfolios/{unrelated}/goal-change-preview"), o, another_goal.clone()));
    p.ok(p.post(&format!("/portfolios/{unrelated}/goal-proposals"), o, json!({
        "requestId":"unrelated-goal-request-v1", "reviewBinding":another["reviewBinding"], "expectedProposalRevision":0, "draft":another_goal
    })));
    let unrelated_review = share_current(unrelated, 1);
    acknowledge(&unrelated_review);
    assert_eq!(p.post(&goal_preview, &lead, pick(&unrelated_review)).0, 404);

    assert_eq!(p.ok(p.get(&goal_choice, &lead)), json!({"preview":null}));
    acknowledge(&replacement);
    let replacement_preview = p.ok(p.post(&goal_preview, &lead, pick(&replacement)));
    assert_eq!(p.ok(p.get(&goal_choice, &lead)), json!({"preview":replacement_preview}));
    assert_eq!(p.ok(p.get(&timeline, &lead))["fixtureDispatch"], safe);
    assert_eq!(replacement_preview["dispatchId"], original_receipt["dispatchId"]);
    assert_eq!(replacement_preview["pool"], exact["pool"]);
    assert_eq!(replacement_preview["fixture"], exact["fixture"]);
    assert_eq!(replacement_preview["replacesGoalRevision"], 1);
    assert_eq!(replacement_preview["goalReview"]["proposalRevision"], 2);
    assert_eq!(replacement_preview["goalReview"]["goalApplied"], false);
    assert_eq!(replacement_preview["previewOnly"], true);
    assert_eq!(replacement_preview["confirmAvailable"], true);
    assert_ne!(replacement_preview["reviewBinding"], original_receipt["reviewBinding"]);
    assert_eq!(p.post(&format!("{dispatch}/re-review"), &lead, json!({
        "requestId":"not-a-confirmation", "dispatchId":original_receipt["dispatchId"],
        "reviewBinding":replacement_preview["reviewBinding"]
    })).0, 409);
    assert_eq!(p.get(&format!("{dispatch}/re-review/receipts/not-a-confirmation"), &lead).0, 404);
    let confirm_goal = format!("{dispatch}/re-review/goal");
    let confirmation = json!({
        "requestId":"confirm-goal-revision-two","dispatchId":original_receipt["dispatchId"],
        "reviewBinding":replacement_preview["reviewBinding"],"goalReviewId":replacement
    });
    assert_eq!(p.post(&confirm_goal, &c.priya, confirmation.clone()).0, 404);
    let saved = p.ok(p.post(&confirm_goal, &lead, confirmation.clone()));
    assert_eq!(saved["transitionedTo"], "held");
    assert_eq!(saved["replacementGoalReviewId"], replacement);
    assert_eq!(p.ok(p.post(&confirm_goal, &lead, confirmation.clone())), saved);
    assert_eq!(p.post(&format!("{dispatch}/re-review"), &lead, json!({
        "requestId":"confirm-goal-revision-two","dispatchId":original_receipt["dispatchId"],
        "reviewBinding":replacement_preview["reviewBinding"]
    })).0, 409);
    let mut wrong_goal = confirmation.clone();
    wrong_goal["goalReviewId"] = json!(share_id);
    assert_eq!(p.post(&confirm_goal, &lead, wrong_goal).0, 409);
    let saved_path = format!("{dispatch}/re-review/receipts/confirm-goal-revision-two");
    assert_eq!(p.get(&saved_path, &c.priya).0, 404);
    assert_eq!(p.ok(p.get(&timeline, &lead))["fixtureDispatch"]["state"], "held");

    let release = format!("{dispatch}/controls/release");
    let release_two = p.ok(p.get(&format!("{release}/preview"), &lead));
    let revision_three = json!({"proposedGoal":"The goal changed again after preview",
        "requestingWorkspaceId":c.w.eng, "workOrderIds":[first]});
    let changed = p.ok(p.post(&format!("/portfolios/{pf}/goal-change-preview"), o, revision_three.clone()));
    p.ok(p.post(&format!("/portfolios/{pf}/goal-proposals"), o, json!({
        "requestId":"dispatch-goal-review-3", "reviewBinding":changed["reviewBinding"],
        "expectedProposalRevision":2, "draft":revision_three
    })));
    assert_eq!(p.post(&goal_preview, &lead, pick(&replacement)).0, 409);
    assert_eq!(p.post(&release, &lead, json!({
        "requestId":"stale-release-goal-two","dispatchId":original_receipt["dispatchId"],"reviewBinding":release_two["reviewBinding"]
    })).0, 409);
    assert_eq!(p.ok(p.get(&timeline, &lead))["fixtureDispatch"]["state"], "held_needs_review");
    assert_eq!(p.ok(p.get(&saved_path, &lead)), saved);
    assert_eq!(p.ok(p.get(&goal_choice, &lead)), json!({"preview":null}));
    let replacement_three = share_current(pf, 3);
    acknowledge(&replacement_three);
    let third_preview = p.ok(p.post(&goal_preview, &lead, pick(&replacement_three)));
    assert_eq!(p.ok(p.get(&goal_choice, &lead)), json!({"preview":third_preview}));
    assert_eq!(third_preview["replacesGoalRevision"], 2);
    assert_eq!(third_preview["fixture"], exact["fixture"]);
    let third = p.ok(p.post(&confirm_goal, &lead, json!({
        "requestId":"confirm-goal-revision-three","dispatchId":original_receipt["dispatchId"],
        "reviewBinding":third_preview["reviewBinding"], "goalReviewId":replacement_three
    })));
    assert_eq!(third["revision"], 2);
    assert_eq!(third["transitionedTo"], "held");
    assert_eq!(third["replacementGoalReviewId"], replacement_three);

    grant(7);
    let pool_review = p.ok(p.get(&renewal, &lead));
    assert_eq!(pool_review["goalReview"]["reviewId"], replacement_three);
    let pool_only = p.ok(p.post(&format!("{dispatch}/re-review"), &lead, json!({
        "requestId":"pool-review-after-goal","dispatchId":original_receipt["dispatchId"],
        "reviewBinding":pool_review["reviewBinding"]
    })));
    assert_eq!(pool_only["revision"], 3);
    assert!(pool_only.get("replacementGoalReviewId").is_none());

    // A release is not a lease. Keep the independent runner idle until a
    // newer acknowledged proposal arrives, then let it claim from both jobs.
    let release_reviewed = |request: &str| {
        let preview = p.ok(p.get(&format!("{release}/preview"), &lead));
        p.ok(p.post(&release, &lead, json!({
            "requestId":request,"dispatchId":original_receipt["dispatchId"],"reviewBinding":preview["reviewBinding"]
        })))
    };
    let runner = p.ok(p.post(
        &format!("/compute/pools/{pool}/runners"), o,
        json!({"name":"Replacement goal fixture runner","kinds":["data.summarize"]}),
    ));
    let token = runner["runner"]["token"].as_str().unwrap();
    let claim = || p.ok(p.post("/compute/runner/claim", token, json!({})));
    assert_eq!(claim()["job"], Value::Null);
    let sent_three = release_reviewed("release-goal-three");
    assert_eq!(sent_three["transitionedTo"], "queued");
    assert_eq!(p.ok(p.get(&timeline, &lead))["fixtureDispatch"]["state"], "queued");

    let newer_goal = |revision| {
        let goal = json!({"proposedGoal":format!("Synthetic count under goal {revision}"),
            "requestingWorkspaceId":c.w.eng,"workOrderIds":[first]});
        let fresh = p.ok(p.post(&format!("/portfolios/{pf}/goal-change-preview"), o, goal.clone()));
        p.ok(p.post(&format!("/portfolios/{pf}/goal-proposals"), o, json!({
            "requestId":format!("dispatch-goal-review-{revision}"),"reviewBinding":fresh["reviewBinding"],
            "expectedProposalRevision":revision - 1,"draft":goal
        })));
        let review = share_current(pf, revision);
        acknowledge(&review);
        review
    };
    let four = newer_goal(4);
    assert_eq!(p.ok(p.get(&timeline, &c.priya))["fixtureDispatch"]["state"], "needs_review");
    let other_dispatch = format!("/work-orders/{second}/fixture-dispatch");
    let other_preview = p.ok(p.post(&preview(&second), &lead, draft.clone()));
    let other = p.ok(p.post(&other_dispatch, &lead, json!({
        "requestId":"queue-unrelated-after-release", "reviewBinding":other_preview["reviewBinding"], "draft":draft
    })));
    let finish = |leased: &Value| {
        let id = leased["id"].as_str().unwrap();
        let result = mini_portal::compute_pool::run_fixture(leased["kind"].as_str().unwrap(), &leased["input"]).unwrap();
        assert_eq!(result, json!({"value":10.0}));
        p.ok(p.post(&format!("/compute/runner/jobs/{id}/finish"), token,
            json!({"leaseToken":leased["leaseToken"],"result":result})));
        p.ok(p.post(&format!("/compute/runner/jobs/{id}/clean"), token, json!({})));
    };
    let other_job = claim();
    assert_eq!(other_job["job"]["id"], other["jobId"]);
    finish(&other_job["job"]);
    assert_eq!(claim()["job"], Value::Null, "goal 3 must not start after goal 4 supersedes it");

    let fourth_preview = p.ok(p.get(&goal_choice, &lead))["preview"].clone();
    assert_eq!(fourth_preview["goalReview"]["reviewId"], four);
    let fourth_request = if packaged {
        let marker = dir.path().join("replacement-goal-request");
        for name in ["MINI_P115_HOST", "MINI_P115_HOST_SHA256", "MINI_P115_APP_SHA256"] {
            assert!(std::env::var_os(name).is_some(), "missing {name}");
        }
        let child = std::process::Command::new("corepack")
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/work-order-history.test.ts",
                "-t", "recovers the exact replacement goal through two installed Portal profiles"])
            .current_dir(std::env::current_dir().unwrap().join("../.."))
            .env("MINI_P115_PORTAL", &p.base)
            .env("MINI_P115_ORG", &c.w.org)
            .env("MINI_P115_PROVIDER_PERSON", &lead_id)
            .env("MINI_P115_FROM", &c.w.eng)
            .env("MINI_P115_TO", &c.w.support)
            .env("MINI_P115_ORDER", &first)
            .env("MINI_P115_JOB", original_receipt["jobId"].as_str().unwrap())
            .env("MINI_P115_GOAL", &four)
            .env("MINI_P115_RECEIPT_MARKER", &marker)
            .status().unwrap();
        assert!(child.success(), "{child}");
        std::fs::read_to_string(marker).unwrap()
    } else {
        let request = "confirm-goal-revision-four";
        p.ok(p.post(&confirm_goal, &lead, json!({
            "requestId":request, "dispatchId":original_receipt["dispatchId"],
            "reviewBinding":fourth_preview["reviewBinding"], "goalReviewId":four
        })));
        request.into()
    };
    let fourth_path = format!("{dispatch}/re-review/receipts/{fourth_request}");
    let fourth = p.ok(p.get(&fourth_path, &lead));
    assert_eq!(fourth["replacementGoalReviewId"], four);
    assert_eq!(p.get(&fourth_path, &c.priya).0, 404);
    assert_eq!(fourth["transitionedTo"], "held");
    assert_eq!(claim()["job"], Value::Null);
    let sent_four = release_reviewed("release-goal-four");
    assert_eq!(sent_four["transitionedTo"], "queued");
    let taken = claim();
    assert_eq!(taken["job"]["id"], original_receipt["jobId"]);
    assert_eq!(taken["job"]["input"], exact["fixture"]["input"]);
    assert_eq!(taken["job"]["attempt"], 1);
    let five = newer_goal(5);
    assert_eq!(p.post(&goal_preview, &lead, pick(&five)).0, 409);
    assert_eq!(p.ok(p.get(&timeline, &c.priya))["fixtureDispatch"]["state"], "claimed");
    finish(&taken["job"]);
    assert_eq!(claim()["job"], Value::Null);

    drop(p);
    let reopened = start_at(dir.path(), false, vec![]);
    assert_eq!(reopened.ok(reopened.get(&saved_path, &lead)), saved);
    assert_eq!(reopened.ok(reopened.get(&format!("{dispatch}/re-review/receipts/confirm-goal-revision-three"), &lead)), third);
    assert_eq!(reopened.ok(reopened.get(&format!("{dispatch}/receipts/goal-bound-queue"), &lead)), original_receipt);
    assert_eq!(reopened.ok(reopened.get(&fourth_path, &lead)), fourth);
    for (request, receipt) in [("release-goal-three", sent_three), ("release-goal-four", sent_four)] {
        let path = format!("{dispatch}/control-receipts/{request}");
        assert_eq!(reopened.ok(reopened.get(&path, &lead)), receipt);
        assert_eq!(reopened.get(&path, &c.priya).0, 404);
    }
    assert_eq!(reopened.ok(reopened.get(&timeline, &c.priya))["fixtureDispatch"]["state"], "finished");
    assert_eq!(reopened.get(&format!("{release}/preview"), &lead).0, 409);
}

#[test]
fn reviewed_queue_admission_recovers_one_receipt_and_runner_skips_a_stale_contract() {
    verify_queue(false);
}

#[test]
#[ignore = "requires Corepack and Portal JS dependencies"]
fn rendered_fixture_dispatch_status() {
    verify_queue(true);
}

fn verify_queue(rendered: bool) {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let o = &c.w.op;
    let (lead, lead_id) = p.join(
        o,
        &c.w.org,
        "queue-lead@acme.test",
        "member",
        &[&c.w.support],
    );
    p.ok(p.post(
        &format!("/workspaces/{}/members", c.w.support),
        o,
        json!({"userId":lead_id,"role":"admin"}),
    ));
    let make = |key| {
        let created = p.ok(p.post(&format!("/workspaces/{}/work-orders", c.w.eng), &c.priya,
            json!({"to":c.w.support,"objective":"Same numeric fixture","acceptance":"Receive count","key":key})));
        let id = created["order"]["id"].as_str().unwrap().to_owned();
        p.ok(p.post(&format!("/work-orders/{id}/accept"), &lead, json!({})));
        id
    };
    let first = make("queue-first");
    let second = make("queue-second");
    let third = make("queue-third");
    let absent = make("queue-absent");
    let held_order = make("queue-held");
    let reported_failure = make("queue-runner-error");
    let (unrelated, _) = p.join(o, &c.w.org, "unrelated@acme.test", "member", &[]);
    let status = |id: &str| {
        let route = format!("/work-orders/{id}/timeline");
        let requester = p.ok(p.get(&route, &c.priya));
        assert_eq!(requester, p.ok(p.get(&route, &lead)));
        assert_eq!(requester, p.ok(p.get(&route, &c.outsider))); // Support member, not a lead.
        assert_eq!(p.get(&route, &unrelated).0, 404);
        assert_eq!(
            requester["coverage"]["agentExecution"],
            "not_observed_by_portal"
        );
        let safe = requester["fixtureDispatch"].as_object().unwrap();
        assert_eq!(safe.len(), 2);
        assert!(safe.contains_key("dispatchId") && safe.contains_key("state"));
        requester["fixtureDispatch"].clone()
    };
    assert_eq!(
        status(&absent),
        json!({"dispatchId":null,"state":"not_queued"})
    );
    let no_store = p
        .agent
        .get(format!("{}/work-orders/{absent}/timeline", p.base))
        .header("Authorization", format!("Bearer {}", c.priya))
        .call()
        .unwrap();
    assert_eq!(no_store.headers().get("Cache-Control").unwrap(), "no-store");
    let pool = p.ok(p.post(
        &format!("/orgs/{}/compute/pools", c.w.org),
        o,
        json!({"name":"Disposable pool"}),
    ))["pool"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let grant = |n| {
        p.ok(p.put(
            &format!("/compute/pools/{pool}/grants"),
            o,
            json!({"team":c.w.org,"maxConcurrent":1,"maxQueued":n}),
        ));
    };
    let path = |id: &str| format!("/work-orders/{id}/fixture-dispatch");
    let draft = json!({"poolId":pool,"fixtureId":"three-counts-v1"});
    let confirm = |id, req| {
        let view = p.ok(p.post(&format!("{}-preview", path(id)), &lead, draft.clone()));
        json!({"requestId":req,"reviewBinding":view["reviewBinding"],"draft":draft})
    };
    grant(4);
    let stale = confirm(&first, "first-request");
    grant(5);
    assert_eq!(p.post(&path(&first), &lead, stale).0, 409);
    let first_body = confirm(&first, "first-request");
    assert_eq!(p.post(&path(&first), &c.priya, first_body.clone()).0, 404);
    let first_route = path(&first);
    let (left, right) = std::thread::scope(|s| {
        let task = || p.post(&first_route, &lead, first_body.clone());
        let a = s.spawn(task);
        let b = s.spawn(task);
        (p.ok(a.join().unwrap()), p.ok(b.join().unwrap()))
    });
    assert_eq!(left, right);
    assert_eq!(left["admissionState"], "queued");
    let first_read = format!("{first_route}/receipts/first-request");
    let first_job = left["jobId"].as_str().unwrap();
    assert_eq!(p.get(&first_read, &c.priya).0, 404);
    assert_eq!(p.get(&first_read, &c.outsider).0, 404);
    assert_eq!(
        p.get(&format!("{first_route}/receipts/never-sent"), &lead)
            .0,
        404
    );
    assert_eq!(p.ok(p.get(&first_read, &lead)), left);
    let mut reused = first_body.clone();
    reused["reviewBinding"] = json!("a".repeat(64));
    assert_eq!(p.post(&first_route, &lead, reused).0, 409);
    assert!(!p
        .ok(p.get(&format!("/work-orders/{first}"), &c.priya))
        .to_string()
        .contains(first_job));

    let queued = status(&first);
    assert_eq!(queued["state"], "queued");
    assert!(!queued.to_string().contains(first_job));
    grant(6);
    grant(5); // Restoring the old values does not restore its review.
    let stale_status = status(&first);
    assert_eq!(stale_status["state"], "needs_review");
    assert_eq!(stale_status["dispatchId"], queued["dispatchId"]);
    let second_body = confirm(&second, "second-request");
    assert_eq!(p.post(&path(&second), &lead, first_body.clone()).0, 409);
    let next = p.ok(p.post(&path(&second), &lead, second_body));
    let second_job = next["jobId"].as_str().unwrap();
    assert_ne!(first_job, second_job);
    let generic = format!("/orgs/{}/compute/jobs", c.w.org);
    assert_eq!(p.ok(p.get(&generic, &c.priya))["jobs"], json!([]));
    assert_eq!(p.get(&format!("{generic}/{first_job}"), &c.priya).0, 404);
    assert_eq!(p.get(&format!("{generic}/{second_job}"), o).0, 404);
    let pools = p.ok(p.get(&format!("/orgs/{}/compute/pools", c.w.org), &lead));
    assert_eq!(
        pools["granted"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == pool)
            .unwrap()["queueDepth"],
        2
    );

    let runner = p.ok(p.post(
        &format!("/compute/pools/{pool}/runners"),
        o,
        json!({"name":"Independent numeric runner","kinds":["data.summarize"]}),
    ));
    let token = runner["runner"]["token"].as_str().unwrap();
    let claim = || p.ok(p.post("/compute/runner/claim", token, json!({})));
    let taken = claim();
    let job = &taken["job"];
    assert_eq!(job["id"], second_job);
    let running = status(&second);
    assert_eq!(running["state"], "claimed");
    assert_ne!(running["dispatchId"], queued["dispatchId"]);
    let result =
        mini_portal::compute_pool::run_fixture(job["kind"].as_str().unwrap(), &job["input"])
            .unwrap();
    assert_eq!(result, json!({"value":10.0}));
    p.ok(p.post(
        &format!("/compute/runner/jobs/{second_job}/finish"),
        token,
        json!({"leaseToken":job["leaseToken"],"result":result}),
    ));
    p.ok(p.post(
        &format!("/compute/runner/jobs/{second_job}/clean"),
        token,
        json!({}),
    ));
    assert_eq!(claim()["job"], Value::Null);

    let finished = status(&second);
    assert_eq!(finished["state"], "finished");
    assert_eq!(finished["dispatchId"], running["dispatchId"]);
    assert!(!finished.to_string().contains("value"));
    let third_body = confirm(&third, "third-request");
    let later = p.ok(p.post(&path(&third), &lead, third_body));
    let third_job = later["jobId"].as_str().unwrap();
    let unfinished = claim();
    assert_eq!(unfinished["job"]["id"], third_job);
    assert_eq!(status(&third)["state"], "claimed");
    let state = p.portal.as_ref().unwrap().state();
    let expiring_job = third_job.to_owned();
    p.rt.block_on(state.store.write(move |tx| {
        let mut job = tx.pool().job_get(&expiring_job)?.unwrap();
        job.lease_expires_at = Some(1);
        tx.pool().job_update(&job)
    }))
    .unwrap();
    let unknown = status(&third);
    assert_eq!(unknown["state"], "outcome_unknown");
    let nominee = p.ok(p.get("/me", &c.outsider))["user"]["id"].as_str().unwrap().to_owned();
    let assignment = format!("/work-orders/{third}/assignment-preflight?nominee={nominee}");
    let preflight = p.ok(p.get(&assignment,&lead));
    assert_eq!(preflight["fixtureState"], "outcome_unknown");
    assert_eq!(preflight["blockers"], json!(["fixture_dispatch_requires_review"]));
    assert_eq!(status(&third), unknown);

    let inspect_job = third_job.to_owned();
    assert_eq!(
        p.rt.block_on(
            state
                .store
                .read(move |tx| Ok(tx.pool().job_get(&inspect_job)?.unwrap().state))
        )
        .unwrap(),
        "leased",
        "reading status must not expire or retry the dispatch"
    );
    let expires = 1;
    assert_eq!(
        p.rt.block_on(
            state
                .store
                .write(move |tx| mini_portal::compute_pool::service::expire_leases(
                    tx,
                    expires + 1
                ))
        )
        .unwrap(),
        1
    );
    assert_eq!(
        p.post(
            &format!("/compute/runner/jobs/{third_job}/finish"),
            token,
            json!({"leaseToken":unfinished["job"]["leaseToken"],"result":{"value":10.0}})
        )
        .0,
        409
    );
    p.ok(p.post(
        &format!("/compute/runner/jobs/{third_job}/clean"),
        token,
        json!({}),
    ));
    assert_eq!(claim()["job"], Value::Null);
    assert_eq!(p.ok(p.get(&first_read, &lead)), left);
    assert_eq!(status(&third), unknown);
    let failed = p.ok(p.post(
        &path(&reported_failure),
        &lead,
        confirm(&reported_failure, "failure-request"),
    ));
    let failed_job = failed["jobId"].as_str().unwrap();
    let running_failure = claim();
    assert_eq!(running_failure["job"]["id"], failed_job);
    p.ok(p.post(
        &format!("/compute/runner/jobs/{failed_job}/finish"),
        token,
        json!({"leaseToken":running_failure["job"]["leaseToken"],"error":"lease_expired"}),
    ));
    assert_eq!(
        status(&reported_failure)["state"],
        "failed",
        "a runner's error text is not a Portal-observed expiry"
    );
    p.ok(p.post(
        &format!("/compute/runner/jobs/{failed_job}/clean"),
        token,
        json!({}),
    ));
    if rendered {
        let twin_pool = p.ok(p.post(
            &format!("/orgs/{}/compute/pools", c.w.org),
            o,
            json!({"name":"Disposable pool"}),
        ));
        let twin_pool = twin_pool["pool"]["id"].as_str().unwrap();
        p.ok(p.put(
            &format!("/compute/pools/{twin_pool}/grants"),
            o,
            json!({"team":c.w.org,"maxConcurrent":1,"maxQueued":5}),
        ));
        let foreign = p.ok(p.post(
            "/orgs",
            o,
            json!({"name":"Foreign fixture team","slug":"foreign-fixture"}),
        ));
        let foreign_org = foreign["org"]["id"].as_str().unwrap();
        let foreign = p.ok(p.post(
            &format!("/orgs/{foreign_org}/compute/pools"),
            o,
            json!({"name":"Shared foreign pool"}),
        ));
        let foreign_pool = foreign["pool"]["id"].as_str().unwrap();
        p.ok(p.put(
            &format!("/compute/pools/{foreign_pool}/grants"),
            o,
            json!({"team":c.w.org,"maxConcurrent":1,"maxQueued":5}),
        ));
        let choices = format!("{}/pool-choices", path(&absent));
        assert_eq!(p.get(&choices, &c.priya).0, 404);
        assert_eq!(p.get(&choices, &c.outsider).0, 404);
        let listed = p.ok(p.get(&choices, &lead));
        let pool_ids = listed["pools"].as_array().unwrap();
        assert_eq!(pool_ids.len(), 2);
        assert!(pool_ids.iter().any(|v| v["id"] == twin_pool));
        assert!(pool_ids.iter().any(|v| v["id"] == pool));
        assert!(!listed.to_string().contains(foreign_pool));
        let other_completed = make("rendered-second-completed");
        let other_job = p.ok(p.post(
            &path(&other_completed),
            &lead,
            confirm(&other_completed, "rendered-other-completed"),
        ));
        let other_job_id = other_job["jobId"].as_str().unwrap();
        let other_run = claim();
        assert_eq!(other_run["job"]["id"], other_job_id);
        p.ok(p.post(
            &format!("/compute/runner/jobs/{other_job_id}/finish"),
            token,
            json!({"leaseToken":other_run["job"]["leaseToken"],"result":{"value":10}}),
        ));
        p.ok(p.post(
            &format!("/compute/runner/jobs/{other_job_id}/clean"),
            token,
            json!({}),
        ));
        let queued = p.ok(p.post(
            &path(&held_order),
            &lead,
            confirm(&held_order, "rendered-hold-admission"),
        ));
        let controls = format!("{}/controls/hold", path(&held_order));
        let hold = p.ok(p.get(&format!("{controls}/preview"), &lead));
        p.ok(p.post(&controls, &lead, json!({"requestId":"rendered-hold","dispatchId":hold["dispatchId"],"reviewBinding":hold["reviewBinding"]})));
        // The browser gets only workspace identities. These two markers synchronize
        // observations without giving the browser the independent runner credential.
        let requested = dir.path().join("p107-browser-admission-request");
        let observed = dir.path().join("p107-browser-observed-claim");
        let mut browser = std::process::Command::new("corepack");
        browser
            .args([
                "pnpm",
                "--filter",
                "@mini-app/portal",
                "exec",
                "vitest",
                "run",
                "src/work-order-history.test.ts",
                "-t",
                "renders the exact local test dispatch",
            ])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P107_PORTAL", &p.base)
            .env("MINI_P107_REQUESTER", &c.priya)
            .env("MINI_P107_PROVIDER", &lead)
            .env("MINI_P107_PROVIDER_ID", &lead_id)
            .env("MINI_P107_FROM", &c.w.eng)
            .env("MINI_P107_TO", &c.w.support)
            .env("MINI_P107_STALE", &first)
            .env("MINI_P107_DONE", &second)
            .env("MINI_P107_UNKNOWN", &third)
            .env("MINI_P107_ABSENT", &absent)
            .env("MINI_P107_HELD", &held_order)
            .env("MINI_P107_OTHER_COMPLETED", &other_completed)
            .env("MINI_P107_QUEUE_POOL", &pool)
            .env("MINI_P107_TWIN_POOL", twin_pool)
            .env("MINI_P107_RUN_REQUEST", &requested)
            .env("MINI_P107_CLAIM_SEEN", &observed)
            .env(
                "MINI_P107_PRIVATE",
                [
                    first_job,
                    second_job,
                    third_job,
                    queued["jobId"].as_str().unwrap(),
                    other_job_id,
                    &pool,
                ]
                .join(","),
            );
        let browser_done = std::sync::atomic::AtomicBool::new(false);
        let marker = |file: &std::path::Path| {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
            while std::time::Instant::now() < deadline {
                if let Ok(value) = std::fs::read_to_string(file) {
                    if !value.is_empty() {
                        return Some(value);
                    }
                }
                if browser_done.load(std::sync::atomic::Ordering::Acquire) {
                    return None;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            None
        };
        std::thread::scope(|scope| {
            let worker = scope.spawn(|| {
                let Some(request) = marker(&requested) else {
                    return false;
                };
                assert!(
                    request
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-')
                        && request.len() == 36
                );
                let receipt = p.ok(p.get(&format!("{}/receipts/{request}", path(&absent)), &lead));
                let admitted = receipt["jobId"].as_str().unwrap();
                assert_eq!(receipt["workOrderId"], absent);
                assert_eq!(status(&absent)["state"], "queued");
                let new_job = claim();
                assert_eq!(new_job["job"]["id"], admitted);
                assert_eq!(new_job["job"]["attempt"], 1);
                assert_eq!(status(&absent)["state"], "claimed");
                let Some(seen) = marker(&observed) else {
                    return false;
                };
                assert_eq!(seen, request);
                let checked = mini_portal::compute_pool::run_fixture(
                    "data.summarize",
                    &new_job["job"]["input"],
                )
                .unwrap();
                assert_eq!(checked, json!({"value":10.0}));
                p.ok(p.post(
                    &format!("/compute/runner/jobs/{admitted}/finish"),
                    token,
                    json!({"leaseToken":new_job["job"]["leaseToken"],"result":checked}),
                ));
                p.ok(p.post(
                    &format!("/compute/runner/jobs/{admitted}/clean"),
                    token,
                    json!({}),
                ));
                true
            });
            let child = browser.status();
            browser_done.store(true, std::sync::atomic::Ordering::Release);
            assert!(child.as_ref().is_ok_and(|s| s.success()), "{child:?}");
            assert!(
                worker.join().unwrap(),
                "the separate runner did not complete the exact journey"
            );
        });
        assert_eq!(status(&absent)["state"], "finished");
        assert_eq!(
            p.ok(p.get(&format!("{}/shared-result", path(&absent)), &c.priya))["result"]["sum"],
            10
        );
        assert_eq!(
            p.ok(p.get(
                &format!("{}/shared-result", path(&other_completed)),
                &c.priya
            ))["result"],
            Value::Null
        );
        assert_eq!(claim()["job"], Value::Null);
    }
    drop(p);
    let reopened = start_at(dir.path(), false, vec![]);
    assert_eq!(reopened.ok(reopened.get(&first_read, &lead)), left);
    let persisted = reopened.ok(reopened.get(&format!("/work-orders/{third}/timeline"), &c.priya));
    assert_eq!(persisted["fixtureDispatch"], unknown);
    assert_eq!(
        reopened.ok(reopened.post(&first_route, &lead, first_body)),
        left
    );
    assert_eq!(
        reopened.ok(reopened.post("/compute/runner/claim", token, json!({})))["job"],
        Value::Null
    );
}

#[test]
fn exact_pre_claim_holds_free_queue_room_and_cannot_interrupt_a_runner() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let o = &c.w.op;
    let (lead, lead_id) = p.join(
        o,
        &c.w.org,
        "hold-lead@acme.test",
        "member",
        &[&c.w.support],
    );
    p.ok(p.post(
        &format!("/workspaces/{}/members", c.w.support),
        o,
        json!({"userId":lead_id,"role":"admin"}),
    ));
    let make = |key| {
        let order = p.ok(p.post(&format!("/workspaces/{}/work-orders",c.w.eng), &c.priya,
            json!({"to":c.w.support,"objective":"Identical fixture title","acceptance":"Receive count","key":key})));
        let id = order["order"]["id"].as_str().unwrap().to_owned();
        p.ok(p.post(&format!("/work-orders/{id}/accept"), &lead, json!({})));
        id
    };
    let first = make("hold-first");
    let second = make("hold-second");
    let third = make("hold-race");
    let pool = p.ok(p.post(
        &format!("/orgs/{}/compute/pools", c.w.org),
        o,
        json!({"name":"One queue slot","maxQueue":1}),
    ))["pool"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let grant_url = format!("/compute/pools/{pool}/grants");
    let grant = |terms| {
        p.ok(p.put(
            &grant_url,
            o,
            json!({"team":c.w.org,"maxConcurrent":1,"maxQueued":1,"termsRef":terms}),
        ))
    };
    grant("original");
    let admit = |id: &str| {
        let base = format!("/work-orders/{id}/fixture-dispatch");
        let draft = json!({"poolId":pool,"fixtureId":"three-counts-v1"});
        let review = p.ok(p.post(&format!("{base}-preview"), &lead, draft.clone()));
        p.ok(p.post(
            &base,
            &lead,
            json!({"requestId":"enqueue","reviewBinding":review["reviewBinding"],"draft":draft}),
        ))["jobId"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let action =
        |id: &str, action: &str| format!("/work-orders/{id}/fixture-dispatch/controls/{action}");
    let preview = |id, which, request| {
        let route = action(id, which);
        let view = p.ok(p.get(&format!("{route}/preview"), &lead));
        json!({"requestId":request, "dispatchId":view["dispatchId"],"reviewBinding":view["reviewBinding"]})
    };
    let read =
        |id, request| format!("/work-orders/{id}/fixture-dispatch/control-receipts/{request}");
    let shared = |id| {
        let route = format!("/work-orders/{id}/timeline");
        let view = p.ok(p.get(&route, &c.priya))["fixtureDispatch"].clone();
        assert_eq!(view, p.ok(p.get(&route, &lead))["fixtureDispatch"]);
        view
    };
    let first_job = admit(&first);
    let first_hold = action(&first, "hold");
    let review = preview(&first, "hold", "hold-first");
    assert_eq!(p.get(&format!("{first_hold}/preview"), &c.priya).0, 404);
    assert_eq!(p.post(&first_hold, &c.outsider, review.clone()).0, 404);
    assert_eq!(
        shared(&first)["state"],
        "queued",
        "preview must not hold the job"
    );
    let held = p.ok(p.post(&first_hold, &lead, review.clone()));
    assert_eq!(held["transitionedTo"], "held");
    assert_eq!(held["runningWorkAffected"], false);
    assert_eq!(p.ok(p.get(&read(&first, "hold-first"), &lead)), held);
    assert_eq!(p.get(&read(&first, "hold-first"), &c.priya).0, 404);
    assert_eq!(p.get(&read(&first, "hold-first"), o).0, 404);
    assert_eq!(p.get(&read(&second, "hold-first"), &lead).0, 404);
    assert_eq!(shared(&first)["state"], "held");
    assert!(!held.to_string().contains(&first_job));
    let release = preview(&first, "release", "release-first");
    let second_job = admit(&second); // Holding the only queued job freed the slot.
    assert_eq!(
        p.post(&action(&second, "hold"), &lead, review.clone()).0,
        409
    );
    let second_hold = preview(&second, "hold", "late-hold");
    assert_eq!(
        p.post(&action(&first, "release"), &lead, release.clone()).0,
        429
    );
    assert_eq!(p.get(&read(&first, "release-first"), &lead).0, 404);
    assert_eq!(shared(&second)["state"], "queued");

    let runner = p.ok(p.post(
        &format!("/compute/pools/{pool}/runners"),
        o,
        json!({"name":"Claim runner","kinds":["data.summarize"]}),
    ));
    let token = runner["runner"]["token"].as_str().unwrap();
    let claim = || p.ok(p.post("/compute/runner/claim", token, json!({})));
    let run = claim();
    assert_eq!(run["job"]["id"], second_job);
    assert_eq!(p.post(&action(&second, "hold"), &lead, second_hold).0, 409);
    assert_eq!(shared(&second)["state"], "claimed");
    let finish = |job: &str, lease: &Value| {
        p.ok(p.post(
            &format!("/compute/runner/jobs/{job}/finish"),
            token,
            json!({"leaseToken":lease,"result":{"value":10}}),
        ));
        p.ok(p.post(
            &format!("/compute/runner/jobs/{job}/clean"),
            token,
            json!({}),
        ));
    };
    finish(&second_job, &run["job"]["leaseToken"]);

    let released = p.ok(p.post(&action(&first, "release"), &lead, release.clone()));
    assert_eq!(released["transitionedTo"], "queued");
    assert_eq!(p.ok(p.post(&first_hold, &lead, review.clone())), held); // Historical; does not re-hold.
    assert_eq!(shared(&first)["state"], "queued");
    let rereview = preview(&first, "hold", "hold-again");
    assert_eq!(
        p.ok(p.post(&first_hold, &lead, rereview))["transitionedTo"],
        "held"
    );
    assert_eq!(
        p.ok(p.post(&action(&first, "release"), &lead, release)),
        released
    );
    assert_eq!(shared(&first)["state"], "held"); // Replaying the old release did not requeue it.

    let third_job = admit(&third);
    let third_review = preview(&third, "hold", "race");
    let third_hold = action(&third, "hold");
    let (asked, result) = std::thread::scope(|s| {
        let a = s.spawn(|| p.post(&third_hold, &lead, third_review));
        let b = s.spawn(claim);
        (a.join().unwrap(), b.join().unwrap())
    });
    if asked.0 == 200 {
        assert_eq!(result["job"], Value::Null);
        assert_eq!(shared(&third)["state"], "held");
    } else {
        assert_eq!(asked.0, 409);
        assert_eq!(result["job"]["id"], third_job);
        assert_eq!(shared(&third)["state"], "claimed");
        finish(&third_job, &result["job"]["leaseToken"]);
    }
    let stale_release = preview(&first, "release", "stale-release");
    grant("changed");
    assert_eq!(
        p.post(&action(&first, "release"), &lead, stale_release).0,
        409
    );
    assert_eq!(shared(&first)["state"], "held_needs_review");
    assert_eq!(claim()["job"], Value::Null);

    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&read(&first, "hold-first"), &lead)), held);
    assert_eq!(p.ok(p.get(&read(&first, "release-first"), &lead)), released);
    assert_eq!(
        p.ok(p.get(&format!("/work-orders/{first}/timeline"), &c.priya))["fixtureDispatch"]
            ["state"],
        "held_needs_review"
    );
    p.ok(p.call("DELETE", &format!("{grant_url}/{}", c.w.org), Some(o), None));
    assert_eq!(
        p.ok(p.get(&format!("/work-orders/{first}/timeline"), &c.priya))["fixtureDispatch"]
            ["state"],
        "revoked"
    );
}

#[test]
fn stale_fixture_review_keeps_the_same_job_held_and_old_receipts_immutable() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let owner = &c.w.op;
    let make_lead = |email| {
        let (token, id) = p.join(owner, &c.w.org, email, "member", &[&c.w.support]);
        p.ok(p.post(
            &format!("/workspaces/{}/members", c.w.support),
            owner,
            json!({"userId":id,"role":"admin"}),
        ));
        token
    };
    let original = make_lead("initial-reviewer@acme.test");
    let replacement = make_lead("new-reviewer@acme.test");
    let make = |key| {
        let order = p.ok(p.post(&format!("/workspaces/{}/work-orders",c.w.eng), &c.priya,
            json!({"to":c.w.support,"objective":"Same title for re-review","acceptance":"Receive count","key":key})));
        let id = order["order"]["id"].as_str().unwrap().to_owned();
        p.ok(p.post(&format!("/work-orders/{id}/accept"), &original, json!({})));
        id
    };
    let first = make("renewal-first");
    let second = make("renewal-second");
    let pool = p.ok(p.post(
        &format!("/orgs/{}/compute/pools", c.w.org),
        owner,
        json!({"name":"Re-review pool","maxQueue":5}),
    ))["pool"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let set_terms = |n| {
        p.ok(p.put(
            &format!("/compute/pools/{pool}/grants"),
            owner,
            json!({"team":c.w.org,"maxConcurrent":1,"maxQueued":n}),
        ))
    };
    set_terms(4);
    let base = |id: &str| format!("/work-orders/{id}/fixture-dispatch");
    let enqueue = |id: &str| {
        let draft = json!({"poolId":pool,"fixtureId":"three-counts-v1"});
        let review = p.ok(p.post(&format!("{}-preview", base(id)), &original, draft.clone()));
        p.ok(p.post(
            &base(id),
            &original,
            json!({"requestId":"initial","reviewBinding":review["reviewBinding"],"draft":draft}),
        ))
    };
    let admission = enqueue(&first);
    let one_job = admission["jobId"].as_str().unwrap();
    let other_admission = enqueue(&second);
    let control = |which| format!("{}/controls/{which}", base(&first));
    let body = |preview: &Value, request| {
        json!({
            "dispatchId":preview["dispatchId"],"requestId":request,"reviewBinding":preview["reviewBinding"]
        })
    };
    let hold = p.ok(p.get(&format!("{}/preview", control("hold")), &original));
    let hold_receipt = p.ok(p.post(&control("hold"), &original, body(&hold, "initial-hold")));
    let old_release = p.ok(p.get(&format!("{}/preview", control("release")), &original));
    let renew = |id: &str| format!("{}/re-review", base(id));
    let preview = |id: &str| format!("{}/preview", renew(id));
    let receipt = |id: &str, request: &str| format!("{}/receipts/{request}", renew(id));
    assert_eq!(p.get(&preview(&first), &replacement).0, 409);
    set_terms(5);
    set_terms(4);
    assert_eq!(p.get(&preview(&first), &c.priya).0, 404);
    assert_eq!(p.get(&preview(&first), &c.outsider).0, 404);
    let first_view = p.ok(p.get(&preview(&first), &replacement));
    let second_view = p.ok(p.get(&preview(&second), &replacement));
    assert_eq!(first_view["dispatchState"], "held");
    assert_eq!(second_view["dispatchState"], "queued");
    assert_eq!(second_view["onConfirm"], "held");
    assert_eq!(first_view["poolPolicy"]["maxQueued"], 4);
    assert_eq!(first_view["poolPolicy"]["maxConcurrent"], 1);
    assert_ne!(first_view["dispatchId"], second_view["dispatchId"]);
    let first_body = body(&first_view, "renew-one");
    assert_eq!(
        p.post(&renew(&second), &replacement, first_body.clone()).0,
        409
    );
    assert_eq!(p.post(&renew(&first), &original, first_body.clone()).0, 409);
    let runner = p.ok(p.post(
        &format!("/compute/pools/{pool}/runners"),
        owner,
        json!({"name":"Synthetic only","kinds":["data.summarize"]}),
    ));
    let runner = runner["runner"]["token"].as_str().unwrap();
    let claim = || p.ok(p.post("/compute/runner/claim", runner, json!({})));
    let (fresh, duplicate, concurrent_claim) = std::thread::scope(|s| {
        let a = s.spawn(|| p.ok(p.post(&renew(&first), &replacement, first_body.clone())));
        let b = s.spawn(|| p.ok(p.post(&renew(&first), &replacement, first_body.clone())));
        let c = s.spawn(claim);
        (a.join().unwrap(), b.join().unwrap(), c.join().unwrap())
    });
    assert_eq!(concurrent_claim["job"], Value::Null);
    assert_eq!(fresh, duplicate);
    assert_eq!(fresh["revision"], 1);
    assert_eq!(fresh["transitionedTo"], "held");
    assert_eq!(fresh["grantsAccess"], false);
    assert!(!fresh.to_string().contains(one_job));
    assert_eq!(p.get(&receipt(&first, "renew-one"), &original).0, 404);
    assert_eq!(p.get(&receipt(&first, "renew-one"), &c.priya).0, 404);
    assert_eq!(p.get(&receipt(&second, "renew-one"), &replacement).0, 404);
    assert_eq!(
        p.ok(p.get(&receipt(&first, "renew-one"), &replacement)),
        fresh
    );
    let second_fresh = p.ok(p.post(
        &renew(&second),
        &replacement,
        body(&second_view, "renew-other"),
    ));
    assert_eq!(second_fresh["transitionedTo"], "held");
    assert_eq!(claim()["job"], Value::Null);
    let status = |id: &str| {
        p.ok(p.get(&format!("/work-orders/{id}/timeline"), &c.priya))["fixtureDispatch"]["state"]
            .clone()
    };
    assert_eq!(status(&first), "held");
    assert_eq!(status(&second), "held");
    assert_eq!(
        p.post(
            &control("release"),
            &original,
            body(&old_release, "old-release")
        )
        .0,
        409
    );
    assert_eq!(p.get(&preview(&first), &replacement).0, 409);
    let current_release = p.ok(p.get(&format!("{}/preview", control("release")), &replacement));

    set_terms(5);
    assert_eq!(
        p.post(
            &control("release"),
            &replacement,
            body(&current_release, "stale-again-release")
        )
        .0,
        409
    );
    let revision_two = p.ok(p.get(&preview(&first), &replacement));
    let newer = p.ok(p.post(
        &renew(&first),
        &replacement,
        body(&revision_two, "renew-two"),
    ));
    assert_eq!(newer["revision"], 2);
    assert_eq!(
        p.ok(p.get(&receipt(&first, "renew-one"), &replacement)),
        fresh
    );
    assert_eq!(
        p.ok(p.get(&format!("{}/receipts/initial", base(&first)), &original)),
        admission
    );
    assert_eq!(
        p.ok(p.get(
            &format!("{}/control-receipts/initial-hold", base(&first)),
            &original
        )),
        hold_receipt
    );
    let release = p.ok(p.get(&format!("{}/preview", control("release")), &replacement));
    p.ok(p.post(
        &control("release"),
        &replacement,
        body(&release, "release-current"),
    ));
    let taken = claim();
    assert_eq!(taken["job"]["id"], one_job);
    assert_ne!(taken["job"]["id"], other_admission["jobId"]);
    assert_eq!(p.get(&preview(&first), &replacement).0, 409);
    let result =
        mini_portal::compute_pool::run_fixture("data.summarize", &taken["job"]["input"]).unwrap();
    assert_eq!(result, json!({"value":10.0}));
    p.ok(p.post(
        &format!("/compute/runner/jobs/{one_job}/finish"),
        runner,
        json!({"leaseToken":taken["job"]["leaseToken"],"result":result}),
    ));
    p.ok(p.post(
        &format!("/compute/runner/jobs/{one_job}/clean"),
        runner,
        json!({}),
    ));
    assert_eq!(claim()["job"], Value::Null);
    assert_eq!(status(&first), "finished");
    assert_eq!(status(&second), "held_needs_review");
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(
        p.ok(p.get(&receipt(&first, "renew-one"), &replacement)),
        fresh
    );
    assert_eq!(
        p.ok(p.get(&receipt(&first, "renew-two"), &replacement)),
        newer
    );
    assert_eq!(
        p.ok(p.post(&renew(&first), &replacement, first_body)),
        fresh
    );
}

#[test]
fn only_exact_checked_fixture_results_are_shared_and_receipts_survive_restart() {
    verify_fixture_delivery(false);
}

#[test]
#[ignore = "requires Corepack and Portal JS dependencies"]
fn rendered_checked_fixture_evidence_follows_the_accepted_delivery_revision() {
    verify_fixture_delivery(true);
}

fn verify_fixture_delivery(rendered: bool) {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let o = &c.w.op;
    let (lead, person) = p.join(
        o,
        &c.w.org,
        "result-lead@acme.test",
        "member",
        &[&c.w.support],
    );
    p.ok(p.post(
        &format!("/workspaces/{}/members", c.w.support),
        o,
        json!({"userId":person,"role":"admin"}),
    ));
    let (unrelated, _) = p.join(o, &c.w.org, "unrelated-result@acme.test", "member", &[]);
    let make = |key| {
        let made = p.ok(p.post(&format!("/workspaces/{}/work-orders",c.w.eng),&c.priya,
            json!({"to":c.w.support,"objective":"Identical numerical fixture","acceptance":"Only share checked counts","key":key})));
        let id = made["order"]["id"].as_str().unwrap().to_owned();
        p.ok(p.post(&format!("/work-orders/{id}/accept"), &lead, json!({})));
        id
    };
    let matched = make("result-matched");
    let second = make("result-other-exact");
    let wrong = make("result-wrong-number");
    let extra = make("result-extra-fields");
    let expired = make("result-interrupted");
    let late = make("result-order-changed");
    let stale_finish = make("result-policy-changed-after-claim");
    let pool = p.ok(p.post(
        &format!("/orgs/{}/compute/pools", c.w.org),
        o,
        json!({"name":"Synthetic numeric checks"}),
    ))["pool"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    p.ok(p.put(&format!("/compute/pools/{pool}/grants"),o,json!({"team":c.w.org,"maxConcurrent":1,"maxQueued":8,"termsRef":"PRIVATE-CHECKED-RESULT-TERMS"})));
    let base = |id: &str| format!("/work-orders/{id}/fixture-dispatch");
    let share = |id: &str| format!("{}/shared-result", base(id));
    let preview = |id: &str| format!("{}/preview", share(id));
    let receipt = |id: &str| format!("{}/receipts/publish-result", share(id));
    let admit = |id: &str| {
        let draft = json!({"poolId":pool,"fixtureId":"three-counts-v1"});
        let review = p.ok(p.post(&format!("{}-preview", base(id)), &lead, draft.clone()));
        p.ok(p.post(
            &base(id),
            &lead,
            json!({"requestId":"admit","reviewBinding":review["reviewBinding"],"draft":draft}),
        ))["jobId"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let first_job = admit(&matched);
    assert_eq!(p.get(&preview(&matched), &lead).0, 409);
    assert_eq!(
        p.ok(p.get(&share(&matched), &c.priya))["result"],
        Value::Null
    );
    let runner = p.ok(p.post(
        &format!("/compute/pools/{pool}/runners"),
        o,
        json!({"name":"Independent numeric runner","kinds":["data.summarize"]}),
    ));
    let token = runner["runner"]["token"].as_str().unwrap();
    let claim = |id: &str| {
        let got = p.ok(p.post("/compute/runner/claim", token, json!({})));
        assert_eq!(got["job"]["id"], id);
        got["job"].clone()
    };
    let finish = |id: &str, job: &Value, result| {
        p.ok(p.post(
            &format!("/compute/runner/jobs/{id}/finish"),
            token,
            json!({"leaseToken":job["leaseToken"],"result":result}),
        ));
        p.ok(p.post(
            &format!("/compute/runner/jobs/{id}/clean"),
            token,
            json!({}),
        ));
    };
    let fixed_result = |job: &Value| {
        mini_portal::compute_pool::run_fixture("data.summarize", &job["input"]).unwrap()
    };
    let job = claim(&first_job);
    assert_eq!(p.get(&preview(&matched), &lead).0, 409);
    finish(&first_job, &job, fixed_result(&job));
    let alternate = admit(&second);
    let alt_job = claim(&alternate);
    finish(&alternate, &alt_job, json!({"value":10}));
    for (id, bad) in [
        (&wrong, json!({"value":9})),
        (
            &extra,
            json!({"value":10,"runnerNote":"PRIVATE-RUNNER-NOTE"}),
        ),
    ] {
        let key = admit(id);
        let job = claim(&key);
        finish(&key, &job, bad);
        let rejected = p.get(&preview(id), &lead);
        assert_eq!(rejected.0, 409);
        assert!(!rejected.1.to_string().contains("PRIVATE-RUNNER-NOTE"));
        assert_eq!(p.ok(p.get(&share(id), &c.priya))["result"], Value::Null);
    }
    let expiry_job = admit(&expired);
    let held = claim(&expiry_job);
    let when = held["leaseExpiresAt"].as_i64().unwrap();
    let st = p.portal.as_ref().unwrap().state();
    assert_eq!(
        p.rt.block_on(
            st.store
                .write(move |tx| mini_portal::compute_pool::service::expire_leases(tx, when + 1))
        )
        .unwrap(),
        1
    );
    assert_eq!(p.get(&preview(&expired), &lead).0, 409);
    p.ok(p.post(
        &format!("/compute/runner/jobs/{expiry_job}/clean"),
        token,
        json!({}),
    ));

    assert_eq!(p.get(&preview(&matched), &c.priya).0, 404);
    assert_eq!(p.get(&preview(&matched), &c.outsider).0, 404);
    assert_eq!(p.get(&share(&matched), &unrelated).0, 404);
    let checked = p.ok(p.get(&preview(&matched), &lead));
    let other = p.ok(p.get(&preview(&second), &lead));
    assert_eq!(checked["result"]["sum"], 10);
    assert_eq!(checked["requestingWorkspaceId"], c.w.eng);
    assert_eq!(checked["published"], false);
    assert_eq!(checked["grantsAccess"], false);
    assert_ne!(checked["reviewBinding"], other["reviewBinding"]);
    assert_eq!(
        p.ok(p.get(&share(&matched), &c.priya))["result"],
        Value::Null
    );
    let body = |review: &Value| json!({"dispatchId":review["dispatchId"],"reviewBinding":review["reviewBinding"],"requestId":"publish-result"});
    let send = body(&checked);
    assert_eq!(p.post(&share(&matched), &c.priya, send.clone()).0, 404);
    assert_eq!(p.post(&share(&second), &lead, send.clone()).0, 409);
    assert_eq!(p.post(&share(&matched), o, send.clone()).0, 409);
    let prior = p.ok(p.get(&format!("/work-orders/{matched}/timeline"), &c.priya));
    assert!(!prior["events"].as_array().unwrap().iter().any(|item| item["step"] == "fixture_result_shared"));
    let (published, duplicate) = std::thread::scope(|s| {
        let publish = || p.ok(p.post(&share(&matched), &lead, send.clone()));
        let a = s.spawn(publish);
        let b = s.spawn(publish);
        (a.join().unwrap(), b.join().unwrap())
    });
    assert_eq!(published, duplicate);
    let member = p.ok(p.get(&share(&matched), &c.priya));
    assert_eq!(member["result"], published["result"]);
    let milestone = |report: Value| {
        report["events"].as_array().unwrap().iter()
            .filter(|event| event["step"] == "fixture_result_shared").cloned().collect::<Vec<_>>()
    };
    let path = |id: &str| format!("/work-orders/{id}/timeline");
    let timeline = p.ok(p.get(&path(&matched), &c.priya));
    let event = milestone(timeline.clone());
    assert_eq!(event.len(), 1, "the explicitly shared result must have one timeline milestone");
    let public_id = member["result"]["publicationId"].as_str().unwrap();
    assert_eq!(event[0], json!({
        "id":format!("fixtureResult:{public_id}:0:fixture_result_shared"), "at":member["result"]["sharedAt"],
        "source":"fixtureResult", "recordId":public_id, "actor":null, "step":"fixture_result_shared",
        "revision":null, "certainty":"recorded", "state":null,
    }));
    assert_eq!(timeline["coverage"]["agentExecution"], "not_observed_by_portal");
    assert_eq!(milestone(p.ok(p.get(&path(&matched), &lead))), event);
    assert!(milestone(p.ok(p.get(&path(&second), &c.priya))).is_empty(), "finishing a neighboring fixture is not sharing");
    assert_eq!(p.get(&path(&matched), &unrelated).0, 404);
    assert_eq!(member, p.ok(p.get(&share(&matched), &c.outsider)));
    assert_eq!(member["result"]["verification"], "matches_fixed_fixture");
    assert_eq!(
        p.ok(p.get(&share(&second), &c.priya))["result"],
        Value::Null
    );
    assert_eq!(p.get(&receipt(&matched), &c.priya).0, 404);
    assert_eq!(p.get(&receipt(&matched), o).0, 404);
    assert_eq!(p.ok(p.get(&receipt(&matched), &lead)), published);
    let wire = member.to_string();
    for secret in [
        first_job.as_str(),
        alternate.as_str(),
        pool.as_str(),
        token,
        checked["reviewBinding"].as_str().unwrap(),
        "PRIVATE-CHECKED-RESULT-TERMS",
        "three-counts-v1",
        "publish-result",
    ] {
        assert!(!wire.contains(secret), "unexpected private fixture field");
    }
    let late_job = admit(&late);
    let claimed = claim(&late_job);
    finish(&late_job, &claimed, fixed_result(&claimed));
    let staged = p.ok(p.get(&preview(&late), &lead));
    p.ok(p.post(
        &format!("/work-orders/{late}/deliver"),
        &lead,
        json!({"summary":"Closed independently."}),
    ));
    assert_eq!(p.post(&share(&late), &lead, body(&staged)).0, 409);
    assert_eq!(p.ok(p.get(&share(&late), &c.priya))["result"], Value::Null);
    let contract = |id: &str| format!("/work-orders/{id}/deliverable");
    let requester_id = p.ok(p.get("/me", &c.priya))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    for id in [&matched, &second] {
        p.ok(p.post(&format!("{}/propose",contract(id)),&c.priya,json!({
            "outputType":"report", "checks":[{"name":"Checked findings","kind":"section","value":"Findings"}],
            "reviewer":requester_id
        })));
        p.ok(p.post(
            &format!("{}/agree", contract(id)),
            &lead,
            json!({"version":1}),
        ));
    }
    let report = json!({"title":"Same order test report","sections":[{"heading":"Findings","body":"Checked the fixed numerical fixture."}]});
    let mut linked = report.clone();
    linked["fixturePublicationId"] = member["result"]["publicationId"].clone();
    let report_path = contract(&matched);
    let report_preview = format!("{report_path}/submit-preview");
    let submit = format!("{report_path}/submit-reviewed");
    let exact_revision = format!("{report_path}/revisions/1");
    let context = p.ok(p.get(&format!("{report_path}/submission-context"), &lead));
    assert_eq!(context["availableFixtureEvidence"], member["result"]);
    assert_eq!(p.post(&report_preview, &c.priya, linked.clone()).0, 403);
    assert_eq!(
        p.post(
            &format!("{}/submit-preview", contract(&second)),
            &lead,
            linked.clone()
        )
        .0,
        409
    );
    assert_eq!(
        p.post(&format!("{report_path}/submit"), &lead, linked.clone())
            .0,
        400
    );
    let unlinked = p.ok(p.post(&report_preview, &lead, report.clone()));
    assert!(unlinked.get("fixtureEvidence").is_none());
    assert!(unlinked["artifact"].get("fixturePublicationId").is_none());
    let staged_delivery = p.ok(p.post(&report_preview, &lead, linked.clone()));
    assert_eq!(staged_delivery["fixtureEvidence"], member["result"]);
    assert_ne!(
        staged_delivery["artifactDigest"],
        unlinked["artifactDigest"]
    );
    assert_eq!(staged_delivery["run"], Value::Null);
    assert_eq!(p.get(&exact_revision, &c.priya).0, 404);
    let wrong_selection = json!({"reviewBinding":staged_delivery["reviewBinding"],"draft":report});
    assert_eq!(p.post(&submit, &lead, wrong_selection).0, 409);
    let delivery_send = json!({"reviewBinding":staged_delivery["reviewBinding"],"draft":linked});
    let delivery_key = staged_delivery["reviewBinding"].as_str().unwrap();
    let recovery = format!("{report_path}/submissions/{delivery_key}");
    if rendered {
        let child = std::process::Command::new("corepack")
            .args([
                "pnpm",
                "--filter",
                "@mini-app/portal",
                "exec",
                "vitest",
                "run",
                "src/work-order-history.test.ts",
                "-t",
                "delivers only the selected checked local test evidence",
            ])
            .current_dir(std::env::current_dir().unwrap().join("../.."))
            .env("MINI_P108_ORG", &c.w.org)
            .env("MINI_P108_PORTAL", &p.base)
            .env("MINI_P108_PROVIDER", &lead)
            .env("MINI_P108_REQUESTER", &c.priya)
            .env("MINI_P108_PROVIDER_PERSON", &person)
            .env("MINI_P108_FROM", &c.w.eng)
            .env("MINI_P108_TO", &c.w.support)
            .env("MINI_P108_MATCHED", &matched)
            .env("MINI_P108_NEIGHBOR", &second)
            .env(
                "MINI_P108_PUBLICATION",
                member["result"]["publicationId"].as_str().unwrap(),
            )
            .env(
                "MINI_P108_PRIVATE",
                [
                    first_job.as_str(),
                    alternate.as_str(),
                    pool.as_str(),
                    "PRIVATE-CHECKED-RESULT-TERMS",
                ]
                .join(","),
            )
            .status()
            .unwrap();
        assert!(child.success(), "{child}");
    } else {
        let saved = p.ok(p.post(&submit, &lead, delivery_send.clone()));
        assert_eq!(
            p.ok(p.get(&recovery, &lead))["artifactDigest"],
            saved["artifactDigest"]
        );
        assert_eq!(p.get(&recovery, &c.priya).0, 404);
        assert_eq!(p.ok(p.post(&submit, &lead, delivery_send))["revision"], 1);
        let requester_view = p.ok(p.get(&exact_revision, &c.priya));
        assert_eq!(requester_view["fixtureEvidence"], member["result"]);
        assert_eq!(requester_view["revision"]["run"], Value::Null);
        assert_eq!(requester_view["revision"]["verdict"], Value::Null);
        assert_eq!(p.get(&exact_revision, &unrelated).0, 404);
        assert_eq!(
            p.ok(p.get(&format!("/work-orders/{matched}"), &c.priya))["order"]["status"],
            "accepted"
        );
        for secret in [
            first_job.as_str(),
            pool.as_str(),
            token,
            "PRIVATE-CHECKED-RESULT-TERMS",
        ] {
            assert!(!requester_view.to_string().contains(secret));
        }
        let verdict =
            json!({"binding":requester_view["revision"]["binding"],"decision":"accepted"});
        assert!(
            p.post(
                &format!("{exact_revision}/decision"),
                &lead,
                verdict.clone()
            )
            .0 >= 400
        );
        let accepted = p.ok(p.post(&format!("{exact_revision}/decision"), &c.priya, verdict));
        assert_eq!(accepted["revision"]["verdict"]["decision"], "accepted");
    }
    let retained = p.ok(p.get(&exact_revision, &c.priya));
    assert_eq!(retained["revision"]["verdict"]["decision"], "accepted");
    assert_eq!(retained["fixtureEvidence"], member["result"]);
    assert_eq!(
        p.ok(p.get(&recovery, &lead))["artifactDigest"],
        staged_delivery["artifactDigest"]
    );
    assert_eq!(
        p.ok(p.get(&format!("/work-orders/{matched}"), &c.priya))["order"]["status"],
        "delivered"
    );
    assert_eq!(p.ok(p.get(&share(&matched), &c.priya)), member);
    let stale_job = admit(&stale_finish);
    let stale_claim = claim(&stale_job);
    p.ok(p.put(&format!("/compute/pools/{pool}/grants"),o,
        json!({"team":c.w.org,"maxConcurrent":1,"maxQueued":7,"termsRef":"PRIVATE-CHECKED-RESULT-TERMS"})));
    finish(&stale_job, &stale_claim, fixed_result(&stale_claim));
    assert_eq!(p.get(&preview(&stale_finish), &lead).0, 409);
    assert_eq!(
        p.ok(p.get(&share(&stale_finish), &c.priya))["result"],
        Value::Null
    );
    assert_eq!(p.ok(p.get(&share(&matched), &c.priya)), member);
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&receipt(&matched), &lead)), published);
    assert_eq!(p.ok(p.post(&share(&matched), &lead, send)), published);
    assert_eq!(p.ok(p.get(&share(&matched), &c.priya)), member);
    assert_eq!(
        p.ok(p.get(&exact_revision, &c.priya))["fixtureEvidence"],
        member["result"]
    );
    assert_eq!(p.ok(p.get(&recovery, &lead))["revision"], 1);
    assert_eq!(milestone(p.ok(p.get(&path(&matched), &c.priya))), event);
}
