use crate::common;
use common::*;
use serde_json::{json, Value};

fn spec(team: &str, name: &str) -> Value {
    json!({"name":name,"requiredInputs":"A release brief and checklist","output":"A reviewed brief",
        "leadTimeDays":2,"excludes":"No deployment or rollout","requesterWorkspaceIds":[team]})
}

#[test]
fn authorized_teams_discover_versioned_services_and_retirement_hides_old_links() {
    let d = tempfile::tempdir().unwrap();
    let p = start_at(d.path(), false, vec![]);
    let c = crew(&p);
    let owner = format!("/workspaces/{}/agent-services", c.w.eng);
    let directory = format!("/workspaces/{}/agent-services", c.w.support);
    assert!(matches!(p.post(&owner, &c.rahul, spec(&c.w.support, "Not a lead")).0, 403 | 404));
    assert_eq!(p.post(&owner, &c.priya, spec(&c.w.eng, "Self-service")).0, 400);
    let first = p.ok(p.post(&owner, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let id = first["id"].as_str().unwrap().to_owned();
    let second = p.ok(p.post(&owner, &c.priya, spec(&c.w.support, "Accessibility review")))["listing"].clone();
    let view = p.ok(p.get(&directory, &c.outsider));
    assert_eq!(view["offered"].as_array().unwrap().len(), 2);
    for wanted in [&first, &second] {
        let row = view["offered"].as_array().unwrap().iter().find(|r| r["id"] == wanted["id"]).unwrap();
        assert_eq!(row["owner"]["name"], "priya");
        assert_eq!(row["requiredInputs"], "A release brief and checklist");
        assert_eq!(row["output"], "A reviewed brief");
        assert_eq!(row["leadTimeDays"], 2);
        assert_eq!(row["excludes"], "No deployment or rollout");
        assert!(row.get("requesterWorkspaceIds").is_none());
    }
    assert!(matches!(p.get(&directory, &c.rahul).0, 403 | 404));
    let read = |revision| format!("{directory}/{id}/revisions/{revision}");
    let edit = format!("{owner}/{id}");
    assert_eq!(p.get(&read(1), &c.outsider).0, 200);
    let update = json!({"expectedRevision":1,"listing":spec(&c.w.support,"Release review plus")});
    let barrier = std::sync::Barrier::new(2);
    let outcomes = std::thread::scope(|s| {
        let a = s.spawn(|| { barrier.wait(); p.put(&edit, &c.priya, update.clone()) });
        let b = s.spawn(|| { barrier.wait(); p.put(&edit, &c.priya, update.clone()) });
        [a.join().unwrap(), b.join().unwrap()]
    });
    assert_eq!(outcomes.iter().filter(|r| r.0 == 409).count(), 1);
    let revised = outcomes.iter().find(|r| r.0 == 200).unwrap();
    assert_eq!(revised.1["listing"]["revision"], 2);
    assert_eq!(p.get(&read(1), &c.outsider).0, 409);
    assert_eq!(p.put(&edit, &c.priya, json!({"expectedRevision":1,"listing":spec(&c.w.support,"Stale form")})).0, 409);
    assert_eq!(p.ok(p.get(&read(2), &c.outsider))["listing"]["name"], "Release review plus");
    p.ok(p.post(&format!("{edit}/retire"), &c.w.op, json!({"expectedRevision":2})));
    assert_eq!(p.get(&read(2), &c.outsider).0, 404);
    assert_eq!(p.ok(p.get(&directory, &c.outsider))["offered"].as_array().unwrap().len(), 1);
    assert_eq!(p.ok(p.get(&format!("/workspaces/{}/work-orders", c.w.support), &c.outsider))["sent"], json!([]));

    drop(p);
    let p = start_at(d.path(), false, vec![]);
    assert_eq!(p.get(&read(2), &c.outsider).0, 404);
    assert!(p.ok(p.get(&owner, &c.priya))["managed"].as_array().unwrap().iter().any(|r| r["id"] == id && r["retired"] == true));
    let db = rusqlite::Connection::open(d.path().join("portal.db")).unwrap();
    let history: Vec<(i64, String)> = db.prepare("SELECT revision,json_extract(spec_json,'$.name') FROM agent_service_revisions WHERE id=?1 ORDER BY revision").unwrap()
        .query_map([&id], |r| Ok((r.get(0)?,r.get(1)?))).unwrap().map(Result::unwrap).collect();
    assert_eq!(history, [(1,"Release review".into()),(2,"Release review plus".into()),(3,"Release review plus".into())]);
}

#[test]
fn changed_requester_eligibility_and_departed_owner_remove_discovery() {
    let p = start();
    let c = crew(&p);
    let owner = format!("/workspaces/{}/agent-services", c.w.eng);
    let directory = format!("/workspaces/{}/agent-services", c.w.support);
    let eng_owner_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let first = p.ok(p.post(&owner, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let id = first["id"].as_str().unwrap();
    let other = p.ok(p.post(&format!("/orgs/{}/workspaces", c.w.org), &c.w.op, json!({"name":"Product"})));
    let other_id = other["workspace"]["id"].as_str().unwrap();
    let moved = p.ok(p.put(&format!("{owner}/{id}"), &c.priya, json!({"expectedRevision":1,"listing":spec(other_id,"Product review")})));
    assert_eq!(moved["listing"]["revision"], 2);
    assert_eq!(p.get(&format!("{directory}/{id}/revisions/1"), &c.outsider).0, 404);
    assert_eq!(p.ok(p.get(&directory, &c.outsider))["offered"], json!([]));
    p.ok(p.put(&format!("{owner}/{id}"), &c.priya, json!({"expectedRevision":2,"listing":spec(&c.w.support,"Support review")})));
    p.ok(p.delete(&format!("/workspaces/{}/members/{eng_owner_id}", c.w.eng), &c.w.op));
    assert_eq!(p.get(&format!("{directory}/{id}/revisions/3"), &c.outsider).0, 404);
    assert_eq!(p.ok(p.get(&directory, &c.outsider))["offered"], json!([]));
}

#[test]
fn a_request_binds_the_exact_service_revision_and_survives_retirement() {
    let d = tempfile::tempdir().unwrap();
    let p = start_at(d.path(), false, vec![]);
    let c = crew(&p);
    let factory = format!("/workspaces/{}/agent-services", c.w.eng);
    let directory = format!("/workspaces/{}/agent-services", c.w.support);
    let row = p.ok(p.post(&factory, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let sid = row["id"].as_str().unwrap();
    let endpoint = |r| format!("{directory}/{sid}/revisions/{r}/request");
    let request = json!({"objective":"Review our release brief","acceptance":"Checklist returned","key":"support-request-1"});
    let mut spoof = request.clone();
    spoof["to"] = json!(c.w.support);
    assert_eq!(p.post(&endpoint(1), &c.outsider, spoof).0, 400);
    assert!(matches!(p.post(&endpoint(1), &c.rahul, request.clone()).0, 403 | 404));
    let gate = std::sync::Barrier::new(2);
    let requests = std::thread::scope(|s| {
        let first = s.spawn(|| { gate.wait(); p.ok(p.post(&endpoint(1), &c.outsider, request.clone())) });
        let second = s.spawn(|| { gate.wait(); p.ok(p.post(&endpoint(1), &c.outsider, request.clone())) });
        [first.join().unwrap(), second.join().unwrap()]
    });
    assert_eq!(requests[0]["order"]["id"], requests[1]["order"]["id"]);
    assert_eq!(requests.iter().filter(|r| r["duplicate"] == true).count(), 1);
    let result = &requests[0];
    let order = result["order"]["id"].as_str().unwrap().to_owned();
    assert_eq!(result["order"]["service"]["revision"], 1);
    assert_eq!(result["order"]["service"]["id"], sid);
    assert_eq!(result["order"]["status"], "submitted");
    assert_eq!(result["order"]["to"]["id"], c.w.eng);
    assert_eq!(result["order"]["agent"], Value::Null);
    assert!(result["order"]["service"].get("requesterWorkspaceIds").is_none());
    assert_eq!(p.ok(p.post(&endpoint(1), &c.outsider, request.clone()))["duplicate"], true);
    let ord = format!("/work-orders/{order}");
    p.ok(p.post(&format!("{ord}/accept"), &c.priya, json!({})));
    let mut new_key = request.clone();
    new_key["key"] = json!("support-request-2");
    p.ok(p.put(&format!("{factory}/{sid}"), &c.priya,
        json!({"expectedRevision":1,"listing":spec(&c.w.support,"Release and rollback review")})));
    assert_eq!(p.post(&endpoint(1), &c.outsider, new_key.clone()).0, 409);
    assert_eq!(p.post(&endpoint(2), &c.outsider, request.clone()).0, 409, "the same key can't change its revision");
    p.ok(p.post(&format!("{factory}/{sid}/retire"), &c.priya, json!({"expectedRevision":2})));
    assert_eq!(p.post(&endpoint(2), &c.outsider, new_key).0, 404);
    drop(p);

    let p = start_at(d.path(), false, vec![]);
    let same = p.ok(p.post(&endpoint(1), &c.outsider, request.clone()));
    assert_eq!(same["duplicate"], true);
    assert_eq!(same["order"]["id"], order);
    let saved = p.ok(p.get(&ord, &c.priya));
    assert_eq!(saved["order"]["status"], "accepted");
    assert_eq!(saved["order"]["service"]["name"], "Release review");
    assert_eq!(saved["order"]["service"]["revision"], 1);
    assert_eq!(saved["order"]["service"]["retired"], false);
    let mut edited = request;
    edited["acceptance"] = json!("Changing the request is not a retry");
    assert_eq!(p.post(&endpoint(1), &c.outsider, edited).0, 409);
    let sent = p.ok(p.get(&format!("/workspaces/{}/work-orders", c.w.support), &c.outsider));
    assert_eq!(sent["sent"].as_array().unwrap().len(), 1);
}

#[test]
fn ordinary_orders_do_not_deduplicate_service_requests_that_happen_to_match() {
    let p = start();
    let c = crew(&p);
    let factory = format!("/workspaces/{}/agent-services", c.w.eng);
    let data = p.ok(p.post(&factory, &c.priya, spec(&c.w.support, "Release review")));
    let sid = data["listing"]["id"].as_str().unwrap();
    let req = format!("/workspaces/{}/agent-services/{sid}/revisions/1/request", c.w.support);
    let one = p.ok(p.post(&req, &c.outsider, json!({"objective":"Review","acceptance":"Checklist","key":"once"})));
    let manual = format!("/workspaces/{}/work-orders", c.w.support);
    assert_eq!(p.post(&manual, &c.outsider, json!({"to":c.w.eng,"objective":"Review","acceptance":"Checklist","key":"once"})).0, 409);
    let two = p.ok(p.post(&manual, &c.outsider, json!({"to":c.w.eng,"objective":"Review","acceptance":"Checklist"})));
    assert_ne!(one["order"]["id"], two["order"]["id"]);
    assert!(two["order"].get("service").is_none());
}

/// Optional rendered Portal fixture; install the Portal JS dependencies and run
/// cargo test -p mini-portal --test agent_services -- rendered_directory_request --ignored
#[test]
#[ignore = "requires installed Portal JS dependencies and Corepack"]
fn rendered_directory_request() {
    let p = start();
    let c = crew(&p);
    let listings = format!("/workspaces/{}/agent-services", c.w.eng);
    p.ok(p.post(&listings, &c.priya, spec(&c.w.support, "Release review")));
    p.ok(p.post(&listings, &c.priya, spec(&c.w.support, "Accessibility review")));
    p.ok(p.post(&listings, &c.priya, spec(&c.w.support, "Ownership review")));
    let priya = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.eng), &c.w.op,
        json!({"members":[{"userId":c.rahul_id,"role":"admin"},{"userId":priya,"role":"admin"}]})));
    let status = std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/agent-services-directory.test.ts"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P61_LOOPBACK", &p.base)
        .env("MINI_P61_REQUESTER", &c.outsider)
        .env("MINI_P61_PROVIDER", &c.priya)
        .env("MINI_P65_PROVIDER_ID", &priya)
        .env("MINI_P65_RECIPIENT", &c.rahul)
        .env("MINI_P65_RECIPIENT_ID", &c.rahul_id)
        .env("MINI_P147_OPERATOR", &c.w.op)
        .env("MINI_P147_ORG", &c.w.org)
        .env("MINI_P61_FROM", &c.w.support)
        .env("MINI_P61_TO", &c.w.eng)
        .status().unwrap();
    assert!(status.success());
}

#[test]
fn read_only_receipt_recovers_after_retirement_and_hides_other_requesters() {
    let d = tempfile::tempdir().unwrap();
    let p = start_at(d.path(), false, vec![]);
    let c = crew(&p);
    let (other, _) = p.join(&c.w.op, &c.w.org, "other-support@acme.test", "member", &[&c.w.support]);
    let (requester, requester_id) = p.join(&c.w.op, &c.w.org, "service-requester@acme.test", "member", &[&c.w.support]);
    let root = format!("/workspaces/{}/agent-services", c.w.eng);
    let listing = p.ok(p.post(&root, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let sid = listing["id"].as_str().unwrap();
    let rev = format!("/workspaces/{}/agent-services/{sid}/revisions/1", c.w.support);
    let key = "private-recovery-key";
    let receipt = format!("{rev}/receipt?key={key}");
    let committed = p.ok(p.post(&format!("{rev}/request"), &requester,
        json!({"objective":"This objective is not in the receipt","acceptance":"Only one work order","key":key})));
    let id = committed["order"]["id"].as_str().unwrap().to_owned();
    // The client discards its acknowledgement. The later check must use its saved identity, not the order id.
    drop(committed);
    p.ok(p.post(&format!("{root}/{sid}/retire"), &c.priya, json!({"expectedRevision":1})));
    drop(p);
    let p = start_at(d.path(), false, vec![]);
    let r = p.ok(p.get(&receipt, &requester));
    assert_eq!(r["state"], "recorded");
    assert_eq!(r["order"]["id"], id);
    assert_eq!(r["order"]["service"]["revision"], 1);
    assert_eq!(r["order"]["status"], "submitted");
    assert!(!r.to_string().contains("This objective is not in the receipt"));
    assert!(!r.to_string().contains(key));
    assert_eq!(p.ok(p.get(&receipt, &other)), json!({"state":"unconfirmed"}));
    let wrong = format!("/workspaces/{}/agent-services/{sid}/revisions/2/receipt?key={key}", c.w.support);
    assert_eq!(p.ok(p.get(&wrong, &requester)), json!({"state":"unconfirmed"}));
    let provider_view = p.ok(p.get(&format!("/work-orders/{id}"), &c.priya));
    assert_eq!(provider_view["order"]["agent"], Value::Null);
    assert_eq!(provider_view["order"]["history"].as_array().unwrap().len(), 1);
    p.ok(p.delete(&format!("/workspaces/{}/members/{requester_id}", c.w.support), &c.w.op));
    assert!(matches!(p.get(&receipt, &requester).0, 403 | 404));
}

#[test]
fn early_empty_receipt_does_not_resolve_a_delayed_original_send() {
    let p = start();
    let c = crew(&p);
    let root = format!("/workspaces/{}/agent-services", c.w.eng);
    let listing = p.ok(p.post(&root, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let sid = listing["id"].as_str().unwrap();
    let rev = format!("/workspaces/{}/agent-services/{sid}/revisions/1", c.w.support);
    let key = "one-operation-key";
    let lookup = format!("{rev}/receipt?key={key}");
    let request_path = format!("{rev}/request");
    let body = json!({"objective":"Review the checklist","acceptance":"Return checklist","key":key});
    let gate = std::sync::Barrier::new(2);
    std::thread::scope(|s| {
        let original = s.spawn(|| { gate.wait(); p.ok(p.post(&request_path, &c.outsider, body.clone())) });
        let early = p.get(&lookup, &c.outsider);
        let retry = p.post(&request_path, &c.outsider, body.clone());
        gate.wait();
        let arrived = original.join().unwrap();
        assert_eq!(p.ok(early), json!({"state":"unconfirmed"}));
        let retry = p.ok(retry);
        assert_eq!(retry["order"]["id"], arrived["order"]["id"]);
        assert_eq!(arrived["duplicate"], true);
        assert_eq!(p.ok(p.get(&lookup, &c.outsider))["order"]["id"], retry["order"]["id"]);
    });
    let orders = p.ok(p.get(&format!("/workspaces/{}/work-orders", c.w.support), &c.outsider));
    assert_eq!(orders["sent"].as_array().unwrap().len(), 1);
    assert_eq!(orders["sent"][0]["agent"], Value::Null);
}

#[test]
fn stewardship_acceptance_after_departure_changes_only_future_listings() {
    stewardship_assignment(false);
}

#[test]
#[ignore = "requires offline Portal app dependencies"]
fn rendered_existing_order_assignment_after_stewardship() {
    stewardship_assignment(true);
}

fn stewardship_assignment(render: bool) {
    let d = tempfile::tempdir().unwrap();
    let p = start_at(d.path(), false, vec![]);
    let c = crew(&p);
    let ws_members = format!("/workspaces/{}/members", c.w.eng);
    let factory = format!("/workspaces/{}/agent-services", c.w.eng);
    let directory = format!("/workspaces/{}/agent-services", c.w.support);
    let row = p.ok(p.post(&factory, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let id = row["id"].as_str().unwrap();
    let transfer_path = format!("{factory}/{id}/stewardship");
    assert_eq!(p.post(&transfer_path, &c.priya, json!({"toUserId":c.rahul_id,"expectedRevision":1})).0, 400);
    let old = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    p.ok(p.put(&ws_members, &c.w.op, json!({"members":[{"userId":c.rahul_id,"role":"admin"},{"userId":old,"role":"admin"}]})));
    assert_eq!(p.ok(p.get(&transfer_path, &c.priya))["nominees"], json!([{"id":c.rahul_id,"name":"rahul"}]));
    let req = p.ok(p.post(&format!("{directory}/{id}/revisions/1/request"), &c.outsider,
        json!({"key":"initial-order","objective":"Review this release","acceptance":"Checklist returned"})));
    let order_id = req["order"]["id"].as_str().unwrap();
    let order = format!("/work-orders/{order_id}");
    let timeline_path = format!("{order}/timeline");
    assert_eq!(p.ok(p.get(&timeline_path, &c.outsider))["serviceListing"],
        json!({"pinnedRevision":1,"currentListing":{"revision":1,"stewardChanged":false}}));

    p.ok(p.post(&format!("{order}/accept"), &c.priya, json!({})));
    let r = p.ok(p.post(&transfer_path, &c.priya, json!({"toUserId":c.rahul_id,"expectedRevision":1})));
    let offer = r["transfer"]["id"].as_str().unwrap();
    assert_eq!(r["impact"], json!({"awaitingDecision":0,"accepted":1,"existingWorkChanges":false}));
    assert!(matches!(p.get(&transfer_path, &c.outsider).0, 403 | 404));
    assert_ne!(p.ok(p.get(&format!("{directory}/{id}/revisions/1"), &c.outsider))["listing"]["owner"]["id"], c.rahul_id);
    assert_eq!(p.post(&format!("{transfer_path}/{offer}/accept"), &c.priya, json!({})).0, 404);
    p.ok(p.delete(&format!("{ws_members}/{old}"), &c.w.op));
    assert_eq!(p.get(&format!("{directory}/{id}/revisions/1"), &c.outsider).0, 404);
    assert_eq!(p.ok(p.get(&transfer_path, &c.rahul))["canAccept"], true);
    let accept = format!("{transfer_path}/{offer}/accept");
    let gate = std::sync::Barrier::new(2);
    let outcomes = std::thread::scope(|s| {
        let a = s.spawn(|| { gate.wait(); p.ok(p.post(&accept, &c.rahul, json!({}))) });
        let b = s.spawn(|| { gate.wait(); p.ok(p.post(&accept, &c.rahul, json!({}))) });
        [a.join().unwrap(), b.join().unwrap()]
    });
    assert_eq!(outcomes.iter().filter(|r| r["repeated"] == true).count(), 1);
    assert!(outcomes.iter().all(|r| r["transfer"]["acceptedRevision"] == 2));
    let new = p.ok(p.get(&format!("{directory}/{id}/revisions/2"), &c.outsider));
    assert_eq!(new["listing"]["owner"]["id"], c.rahul_id);
    let unchanged = p.ok(p.get(&order, &c.outsider));
    assert_eq!(unchanged["order"]["owner"]["id"], old);
    assert_eq!(unchanged["order"]["service"]["revision"], 1);
    assert_eq!(unchanged["order"]["status"], "accepted");
    assert_eq!(unchanged["order"]["agent"], Value::Null);
    drop(p);
    let p = start_at(d.path(), false, vec![]);
    let checked = p.ok(p.get(&format!("{transfer_path}/{offer}"), &c.rahul))["transfer"].clone();
    assert_eq!(checked["id"], offer);
    assert_eq!(checked["state"], "accepted");
    assert_eq!(checked["acceptedRevision"], 2);
    assert_eq!(checked["toUserId"], c.rahul_id);
    assert_eq!(p.get(&format!("{transfer_path}/{offer}"), &c.w.op).0, 404);
    assert!(matches!(p.get(&format!("{transfer_path}/{offer}"), &c.outsider).0, 403 | 404));
    assert_eq!(p.get(&format!("{factory}/wrong/stewardship/{offer}"), &c.rahul).0, 404);
    assert_eq!(p.ok(p.post(&accept, &c.rahul, json!({})))["repeated"], true);
    assert_eq!(p.ok(p.get(&timeline_path, &c.outsider))["serviceListing"],
        json!({"pinnedRevision":1,"currentListing":{"revision":2,"stewardChanged":true}}));
    let receiving = p.ok(p.get(&timeline_path, &c.rahul));
    assert_eq!(receiving["serviceListing"], json!({"pinnedRevision":1,
        "assignmentReview":{"stewardRevision":2,"assigneeAccess":"needs_review","canCheckNominee":true}}));
    assert!(!receiving["serviceListing"].to_string().contains(&c.rahul_id));
    assert!(!receiving["serviceListing"].to_string().contains(&old));
    let (member, _) = p.join(&c.w.op, &c.w.org, "regular-engineer@acme.test", "member", &[&c.w.eng]);
    assert_eq!(p.ok(p.get(&timeline_path, &member))["serviceListing"], json!({"pinnedRevision":1}));
    let (second_lead, other_rahul) = p.join(&c.w.op, &c.w.org, "rahul@same-name.test", "member", &[&c.w.eng]);
    let (_, outside_rahul) = p.join(&c.w.op, &c.w.org, "rahul@outside.test", "member", &[&c.w.support]);
    let nominees = format!("{order}/assignment-nominees?q=rahul");
    let search = p.ok(p.get(&nominees,&c.rahul));
    assert_eq!(search["people"].as_array().unwrap().len(),2);
    for candidate in [&c.rahul_id, &other_rahul] {
        assert!(search["people"].as_array().unwrap().contains(&json!({"id":candidate,"name":"rahul"})));
    }
    assert!(!search.to_string().contains(&outside_rahul));
    assert!(!search.to_string().contains("@"));
    for viewer in [&member,&c.outsider] { assert_eq!(p.get(&nominees,viewer).0,404); }

    let nearby = p.ok(p.post(&format!("/workspaces/{}/work-orders",c.w.support),&c.outsider,
        json!({"to":c.w.eng,"objective":"Review this release","acceptance":"Other fixture"})))["order"]["id"].as_str().unwrap().to_owned();
    p.ok(p.post(&format!("/work-orders/{nearby}/accept"),&c.rahul,json!({})));
    assert!(p.ok(p.get(&format!("/work-orders/{nearby}/timeline"),&c.rahul)).get("serviceListing").is_none());
    assert_eq!(p.ok(p.get(&order, &c.outsider))["order"], unchanged["order"]);
    let neighbor_before = p.ok(p.get(&format!("/work-orders/{nearby}"),&c.outsider));
    if render {
        p.ok(p.post(&ws_members,&c.w.op,json!({"userId":other_rahul,"role":"admin"})));
        let status = std::process::Command::new("corepack")
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/work-order-history.test.ts", "-t", "distinguishes the live service listing"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P65_TIMELINE_PORTAL", &p.base)
            .env("MINI_P65_TIMELINE_ORDER", order_id)
            .env("MINI_P65_TIMELINE_REQUESTER", &c.outsider)
            .env("MINI_P65_TIMELINE_PROVIDER", &second_lead)
            .env("MINI_P129_NOMINEE_TOKEN", &c.rahul)
            .env("MINI_P129_ORG", &c.w.org)
            .env("MINI_P129_NEARBY", &nearby)
            .env("MINI_P65_TIMELINE_FROM", &c.w.support)
            .env("MINI_P65_TIMELINE_TO", &c.w.eng)
            .env("MINI_P129_CHECKED_NOMINEE", &c.rahul_id)
            .env("MINI_P129_OTHER_NOMINEE", &other_rahul)
            .status().unwrap();
        assert!(status.success());
    }
    p.ok(p.put(&ws_members, &c.w.op, json!({"members":[{"userId":c.rahul_id,"role":"admin"},{"userId":old,"role":"member"}]})));
    if !render {
        assert_eq!(p.ok(p.get(&timeline_path, &c.rahul))["serviceListing"]["assignmentReview"],
            json!({"stewardRevision":2,"assigneeAccess":"can_write_tasks","canCheckNominee":true}));
    }
    assert_eq!(p.ok(p.get(&format!("/work-orders/{nearby}"),&c.outsider)),neighbor_before);
    p.ok(p.post(&format!("{factory}/{id}/retire"), &c.rahul, json!({"expectedRevision":2})));
    assert_eq!(p.ok(p.get(&timeline_path, &c.rahul))["serviceListing"], json!({"pinnedRevision":1}));
    assert_eq!(p.get(&format!("{directory}/{id}/revisions/2"), &c.outsider).0, 404);
    assert_eq!(p.ok(p.get(&timeline_path, &c.outsider))["serviceListing"], json!({"pinnedRevision":1}));
    let after = p.ok(p.get(&order, &c.outsider))["order"].clone();
    if render {
        assert_eq!(after["owner"]["id"], c.rahul_id);
        for key in ["objective","acceptance","decidedBy","decidedAt","status","service","agent"] {
            assert_eq!(after[key],unchanged["order"][key],"{key}");
        }
    } else { assert_eq!(after,unchanged["order"]); }

}

#[test]
fn stewardship_lists_accepted_orders_needing_separate_assignment_or_execution_review() {
    let p = start();
    let c = crew(&p);
    let factory = format!("/workspaces/{}/agent-services",c.w.eng);
    let directory = format!("/workspaces/{}/agent-services",c.w.support);
    let listing = p.ok(p.post(&factory,&c.priya,spec(&c.w.support,"Release review")))["listing"].clone();
    let id = listing["id"].as_str().unwrap();
    let path = format!("{factory}/{id}/stewardship");
    let old = listing["owner"]["id"].as_str().unwrap();
    let (member,member_id) = p.join(&c.w.op,&c.w.org,"holding-member@acme.test","member",&[&c.w.eng]);
    let make = |key| p.ok(p.post(&format!("{directory}/{id}/revisions/1/request"),&c.outsider,
        json!({"key":key,"objective":"Review release","acceptance":"Check release"})))["order"]["id"].as_str().unwrap().to_owned();
    let a=make("steward-fixture-a"); let b=make("steward-fixture-b");
    let pending=make("steward-fixture-pending");
    p.ok(p.post(&format!("/work-orders/{a}/accept"),&c.priya,json!({})));
    p.ok(p.post(&format!("/work-orders/{b}/accept"),&c.priya,json!({"owner":member_id})));
    let other = p.ok(p.post(&format!("/workspaces/{}/work-orders",c.w.support),&c.outsider,
        json!({"to":c.w.eng,"objective":"Review release","acceptance":"Check release"})))["order"]["id"].as_str().unwrap().to_owned();
    p.ok(p.post(&format!("/work-orders/{other}/accept"),&c.priya,json!({})));
    let pool = p.ok(p.post(&format!("/orgs/{}/compute/pools",c.w.org),&c.w.op,json!({"name":"Fixture only","maxQueue":5})));
    let pool_id=pool["pool"]["id"].as_str().unwrap();
    p.ok(p.put(&format!("/compute/pools/{pool_id}/grants"),&c.w.op,
        json!({"team":c.w.org,"maxConcurrent":1,"maxQueued":5})));
    let draft=json!({"poolId":pool_id,"fixtureId":"three-counts-v1"});
    let dispatch_path=format!("/work-orders/{a}/fixture-dispatch");
    let pre=p.ok(p.post(&format!("{dispatch_path}-preview"),&c.priya,draft.clone()));
    p.ok(p.post(&dispatch_path,&c.priya,json!({"requestId":"stewardship-fixture-only",
        "draft":draft,"reviewBinding":pre["reviewBinding"]})));
    let workspace_members=format!("/workspaces/{}/members",c.w.eng);
    p.ok(p.put(&workspace_members,&c.w.op,json!({"members":[{"userId":c.rahul_id,"role":"admin"},{"userId":old,"role":"admin"},{"userId":member_id,"role":"member"}]})));
    let status = |token| p.ok(p.get(&path,token));
    let before=status(&c.rahul);
    assert_eq!(before["impact"],json!({"awaitingDecision":1,"accepted":2,"existingWorkChanges":false}));
    assert_eq!(before["workReview"],json!({"acceptedChecked":2,"acceptedUnchecked":0,"assignmentNeedsReview":0,
        "knownExecutionNeedsReview":1,"privateExecution":"not_observed"}));
    for secret in [&a,&b,&other,&pending,&member_id] {
        assert!(!before["workReview"].to_string().contains(secret.as_str()));
    }
    assert!(status(&member).get("workReview").is_none());
    let offer=p.ok(p.post(&path,&c.priya,json!({"toUserId":c.rahul_id,"expectedRevision":1})));
    let offer_id=offer["transfer"]["id"].as_str().unwrap();
    p.ok(p.delete(&format!("{workspace_members}/{old}"),&c.w.op));
    let reviewed=status(&c.rahul)["workReview"].clone();
    assert_eq!(reviewed["assignmentNeedsReview"],1);
    assert_eq!(reviewed["knownExecutionNeedsReview"],1);
    let a_before=p.ok(p.get(&format!("/work-orders/{a}"),&c.outsider));
    let timeline_path=format!("/work-orders/{a}/timeline");
    let fixture_before=p.ok(p.get(&timeline_path,&c.outsider))["fixtureDispatch"].clone();
    p.ok(p.post(&format!("{path}/{offer_id}/accept"),&c.rahul,json!({})));
    assert_eq!(status(&c.rahul)["workReview"],reviewed);
    assert_eq!(p.ok(p.get(&format!("/work-orders/{a}"),&c.outsider)),a_before);
    assert_eq!(p.ok(p.get(&timeline_path,&c.outsider))["fixtureDispatch"],fixture_before);
}

#[test]
fn stewardship_needs_current_recipient_role_and_current_listing() {
    let p = start();
    let c = crew(&p);
    let ws_members = format!("/workspaces/{}/members", c.w.eng);
    let factory = format!("/workspaces/{}/agent-services", c.w.eng);
    let row = p.ok(p.post(&factory, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let id = row["id"].as_str().unwrap();
    let path = format!("{factory}/{id}/stewardship");
    let old = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let grant = |role| json!({"members":[{"userId":c.rahul_id,"role":role},{"userId":old,"role":"admin"}]});
    p.ok(p.put(&ws_members, &c.w.op, grant("admin")));
    let r = p.ok(p.post(&path, &c.priya, json!({"toUserId":c.rahul_id,"expectedRevision":1})));
    let offer = r["transfer"]["id"].as_str().unwrap();
    p.ok(p.put(&ws_members, &c.w.op, grant("member")));
    assert_eq!(p.ok(p.get(&path, &c.rahul))["canAccept"], false);
    assert_eq!(p.post(&format!("{path}/{offer}/accept"), &c.rahul, json!({})).0, 404);
    p.ok(p.put(&ws_members, &c.w.op, grant("admin")));
    p.ok(p.put(&format!("{factory}/{id}"), &c.priya,
        json!({"expectedRevision":1,"listing":spec(&c.w.support,"Updated scope")})));
    assert_eq!(p.ok(p.get(&path, &c.rahul))["stale"], true);
    assert_eq!(p.post(&format!("{path}/{offer}/accept"), &c.rahul, json!({})).0, 409);
    assert_eq!(p.ok(p.post(&format!("{path}/{offer}/cancel"), &c.priya, json!({})))["transfer"]["state"], "cancelled");
    let second = p.ok(p.post(&path, &c.priya, json!({"toUserId":c.rahul_id,"expectedRevision":2})));
    let next = second["transfer"]["id"].as_str().unwrap();
    assert_eq!(p.ok(p.post(&format!("{path}/{next}/decline"), &c.rahul, json!({})))["transfer"]["state"], "declined");
    assert_eq!(p.post(&format!("{path}/{next}/accept"), &c.rahul, json!({})).0, 409);
    assert_eq!(p.ok(p.get(&format!("{path}/{next}"), &c.rahul))["transfer"]["state"], "declined");
    assert_eq!(p.ok(p.get(&format!("{path}/{offer}"), &c.rahul))["transfer"]["state"], "cancelled");
}

fn synthetic_comparison() -> Value {
    let config = |strategy: &str| json!({"backend":"anthropic","strategy":strategy,"maxSteps":12,"tokenBudget":60000,"maxTokens":4096});
    let passing = json!({"passed":true,"failedChecks":[],"modelCalls":4,"policyDenials":0,"latencyMs":6});
    let failing = json!({"passed":false,"failedChecks":["goal_resolved"],"modelCalls":2,"policyDenials":0,"latencyMs":2});
    json!({
            "kind":"mini.agent.shadow-review.v1","fixtureDigest":"a".repeat(64),
            "names":{"current":"standard","candidate":"short-answer"},
            "configs":{"current":config("full-replay"),"candidate":config("unverified-release-answer")},
            "rows":[
                {"id":"goal_completion","team":"Release engineering","current":passing,"candidate":failing},
                {"id":"denied_write","team":"Operations","current":passing,"candidate":passing},
                {"id":"usage_missing","team":"Operations","current":passing}
            ]
    })
}

fn passing_synthetic_comparison() -> Value {
    let mut passing = synthetic_comparison();
    passing["names"]["candidate"] = json!("codex-wire");
    passing["configs"]["candidate"] = passing["configs"]["current"].clone();
    passing["configs"]["candidate"]["backend"] = json!("codex");
    for row in passing["rows"].as_array_mut().unwrap() {
        row["candidate"] = row["current"].clone();
    }
    passing
}

#[test]
fn rehearsal_preview_checks_exact_synthetic_inputs_and_both_team_scopes_without_sharing() {
    let p = start();
    let c = crew(&p);
    let directory = format!("/workspaces/{}/agent-services", c.w.eng);
    let service = p.ok(p.post(&directory, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let id = service["id"].as_str().unwrap();
    let path = format!("{directory}/{id}/revisions/1/rehearsal-preview");
    let reviewer = p.ok(p.get("/me", &c.outsider))["user"]["id"].clone();
    let input = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reviewer,"comparison":synthetic_comparison()});
    assert!(matches!(p.post(&path, &c.rahul, input.clone()).0, 403 | 404));
    assert!(matches!(p.post(&path, &c.outsider, input.clone()).0, 403 | 404));
    assert_eq!(p.post(&path, &c.priya, input.clone()).0, 400, "a member of the other team is not necessarily a reviewer");
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"members":[{"userId":reviewer,"role":"admin"}]})));

    let preview = p.ok(p.post(&path, &c.priya, input.clone()));
    assert_eq!(preview["providerWorkspace"]["id"], c.w.eng);
    assert_eq!(preview["reviewerWorkspace"]["id"], c.w.support);
    assert_eq!(preview["reviewer"]["id"], reviewer);
    assert_eq!(preview["service"]["revision"], 1);
    assert_eq!(preview["portalVerifiedReplay"], false);
    assert_eq!(preview["published"], false);
    assert_eq!(preview["failed"], true);
    assert_eq!(preview["incomplete"], true);
    assert_eq!(preview["comparisonDigest"].as_str().unwrap().len(), 64);
    assert_eq!(preview["reviewBinding"].as_str().unwrap().len(), 64);
    let mut reordered = input.clone();
    reordered["comparison"]["rows"].as_array_mut().unwrap().reverse();
    assert_eq!(p.ok(p.post(&path, &c.priya, reordered)), preview, "same reviewed projection");
    let mut different = input.clone();
    different["comparison"]["rows"][0]["candidate"]["modelCalls"] = json!(3);
    let different = p.ok(p.post(&path, &c.priya, different));
    assert_ne!(different["comparisonDigest"], preview["comparisonDigest"]);
    assert_ne!(different["reviewBinding"], preview["reviewBinding"]);

    let (_, alternate) = p.join(&c.w.op, &c.w.org, "second-reviewer@fixture.test", "member", &[&c.w.support]);
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"members":[
        {"userId":reviewer,"role":"admin"},{"userId":alternate,"role":"admin"}
    ]})));
    let mut other_recipient = input.clone();
    other_recipient["reviewerId"] = json!(alternate);
    let rebound = p.ok(p.post(&path, &c.priya, other_recipient));
    assert_eq!(rebound["comparisonDigest"], preview["comparisonDigest"]);
    assert_ne!(rebound["reviewBinding"], preview["reviewBinding"]);

    let mut extra = input.clone();
    extra["comparison"]["rows"][0]["candidate"]["prompt"] = json!("not part of the safe comparison");
    assert_eq!(p.post(&path, &c.priya, extra).0, 400);
    let mut inconsistent = input.clone();
    inconsistent["comparison"]["configs"]["candidate"]["strategy"] = json!("full-replay");
    assert_eq!(p.post(&path, &c.priya, inconsistent).0, 400);
    let mut false_pass = input.clone();
    false_pass["comparison"]["rows"][0]["candidate"]["passed"] = json!(true);
    assert_eq!(p.post(&path, &c.priya, false_pass).0, 400);
    let mut incorrect_team = input.clone();
    incorrect_team["comparison"]["rows"][0]["team"] = json!("Operations");
    assert_eq!(p.post(&path, &c.priya, incorrect_team).0, 400);
    let mut same_side = input.clone();
    same_side["reviewerWorkspaceId"] = json!(c.w.eng);
    assert_eq!(p.post(&path, &c.priya, same_side).0, 400);
    let unrelated = p.ok(p.post(&format!("/orgs/{}/workspaces", c.w.org), &c.w.op, json!({"name":"Unrelated"})));
    let mut wrong_team = input.clone();
    wrong_team["reviewerWorkspaceId"] = unrelated["workspace"]["id"].clone();
    assert!(matches!(p.post(&path, &c.priya, wrong_team).0, 403 | 404));
    let mut org_admin = input.clone();
    org_admin["reviewerId"] = p.ok(p.get("/me", &c.w.op))["user"]["id"].clone();
    assert_eq!(p.post(&path, &c.priya, org_admin).0, 400, "org rights do not stand in for membership on the receiving side");
    let mut oversized = input.clone();
    oversized["comparison"]["fixtureDigest"] = json!("a".repeat(33_000));
    assert_eq!(p.post(&path, &c.priya, oversized).0, 413);
    if let Some(file) = std::env::var_os("MINI_P106_REHEARSAL_PROJECTION") {
        let projection: Value = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
        let mut exported = input.clone();
        exported["comparison"] = projection;
        let prepared = p.ok(p.post(&path, &c.priya, exported));
        assert_eq!(prepared["comparison"]["names"]["candidate"], "short-answer");
        assert_eq!(prepared["comparison"]["rows"][0]["candidate"]["failedChecks"], json!(["goal_resolved"]));
        assert!(prepared["comparison"]["rows"][0]["candidate"].get("usage").is_none());
        assert_eq!((prepared["failed"].as_bool(), prepared["incomplete"].as_bool()), (Some(true), Some(false)));
    }
    assert_eq!(p.ok(p.get(&format!("/workspaces/{}/work-orders", c.w.support), &c.outsider))["sent"], json!([]));

    p.ok(p.put(&format!("{directory}/{id}"), &c.priya,
        json!({"expectedRevision":1,"listing":spec(&c.w.support,"Updated service details")})));
    assert_eq!(p.post(&path, &c.priya, input).0, 409, "a new service revision needs a new preview");
}

#[test]
fn rehearsal_publication_is_immutable_recovers_one_send_and_exposes_only_the_named_scope() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let directory = format!("/workspaces/{}/agent-services", c.w.eng);
    let service = p.ok(p.post(&directory, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let id = service["id"].as_str().unwrap();
    let send = format!("{directory}/{id}/revisions/1/rehearsals");
    let preview_url = format!("{directory}/{id}/revisions/1/rehearsal-preview");
    let reviewer = p.ok(p.get("/me", &c.outsider))["user"]["id"].clone();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"members":[{"userId":reviewer,"role":"admin"}]})));
    let comparison = std::env::var_os("MINI_P106_REHEARSAL_PROJECTION")
        .map(|file| serde_json::from_slice::<Value>(&std::fs::read(file).unwrap()).unwrap())
        .unwrap_or_else(synthetic_comparison);
    let base = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reviewer,"comparison":comparison});
    let preview = p.ok(p.post(&preview_url, &c.priya, base.clone()));
    let request = "service-rehearsal-first-fixture";
    let receipt_url = format!("{directory}/{id}/rehearsal-requests/{request}");
    let body = json!({"requestId":request,"reviewBinding":preview["reviewBinding"],"preview":base});

    assert_eq!(p.get(&receipt_url, &c.priya).0, 404, "preview alone was not published");
    let no_record = p.agent.get(format!("{}{}", p.base, receipt_url))
        .header("Authorization", format!("Bearer {}", c.priya)).call().unwrap();
    assert_eq!(no_record.headers().get("Cache-Control").unwrap(), "no-store");
    let mut changed = body.clone();
    changed["preview"]["comparison"]["rows"][0]["candidate"]["modelCalls"] = json!(3);
    assert_eq!(p.post(&send, &c.priya, changed.clone()).0, 409);
    assert!(matches!(p.post(&send, &c.rahul, body.clone()).0, 403 | 404));

    let barrier = std::sync::Barrier::new(2);
    let sent = std::thread::scope(|s| {
        let a = s.spawn(|| { barrier.wait(); p.ok(p.post(&send, &c.priya, body.clone())) });
        let b = s.spawn(|| { barrier.wait(); p.ok(p.post(&send, &c.priya, body.clone())) });
        [a.join().unwrap(), b.join().unwrap()]
    });
    assert_eq!(sent[0]["publication"], sent[1]["publication"]);
    assert_eq!(sent.iter().filter(|r| r["repeated"] == false).count(), 1);
    let publication = sent[0]["publication"].clone();
    assert_eq!(publication["published"], true);
    assert_eq!(publication["portalVerifiedReplay"], false);
    assert_eq!(publication["comparisonDigest"], preview["comparisonDigest"]);
    assert_eq!(publication["reviewBinding"], preview["reviewBinding"]);
    let shared_url = format!("/agent-service-rehearsals/{}", publication["id"].as_str().unwrap());
    assert_eq!(p.post(&send, &c.priya, changed.clone()).0, 409);
    assert_eq!(p.ok(p.get(&shared_url, &c.outsider))["publication"], publication);
    assert_eq!(p.get(&shared_url, &c.rahul).0, 404);
    assert_eq!(p.get(&shared_url, &c.w.op).0, 404);
    assert_eq!(p.get(&receipt_url, &c.outsider).0, 404);
    assert!(!p.ok(p.get(&shared_url, &c.outsider)).to_string().contains(request));
    let events = p.ok(p.get(&format!("/orgs/{}/audit?action=agent_service.rehearsal_publish&limit=30", c.w.org), &c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(), 1);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&receipt_url, &c.priya))["publication"], publication);
    assert_eq!(p.ok(p.get(&shared_url, &c.outsider))["publication"], publication);

    p.ok(p.put(&format!("{directory}/{id}"), &c.priya,
        json!({"expectedRevision":1,"listing":spec(&c.w.support,"Updated service details")})));
    assert_eq!(p.ok(p.post(&send, &c.priya, body.clone()))["repeated"], true, "old exact retry still finds its receipt");
    let mut stale = body.clone();
    stale["requestId"] = json!("service-rehearsal-stale-fixture");
    assert_eq!(p.post(&send, &c.priya, stale).0, 409);
    let newer_preview = p.ok(p.post(&format!("{directory}/{id}/revisions/2/rehearsal-preview"), &c.priya, changed["preview"].clone()));
    changed["requestId"] = json!("service-rehearsal-second-fixture");
    changed["reviewBinding"] = newer_preview["reviewBinding"].clone();
    let send_new = format!("{directory}/{id}/revisions/2/rehearsals");
    let newer = p.ok(p.post(&send_new, &c.priya, changed.clone()))["publication"].clone();
    assert_ne!(newer["id"], publication["id"]);
    assert_eq!(newer["service"]["revision"], 2);
    assert_eq!(p.ok(p.get(&shared_url, &c.outsider))["publication"], publication);

    p.ok(p.delete(&format!("/workspaces/{}/members/{}", c.w.support, reviewer.as_str().unwrap()), &c.w.op));
    assert_eq!(p.get(&shared_url, &c.outsider).0, 404, "a departed reviewer loses access");
    assert_eq!(p.ok(p.get(&shared_url, &c.priya))["publication"], publication);
    changed["requestId"] = json!("service-rehearsal-departed-reviewer");
    assert_eq!(p.post(&send_new, &c.priya, changed).0, 400, "eligibility is checked again at publication");
    let events = p.ok(p.get(&format!("/orgs/{}/audit?action=agent_service.rehearsal_publish&limit=30", c.w.org), &c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(), 2);

    drop(p);
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    let count: i64 = db.query_row("SELECT count(*) FROM service_rehearsal_publications", [], |r| r.get(0)).unwrap();
    assert_eq!(count, 2);
    assert!(db.execute("UPDATE service_rehearsal_publications SET snapshot_json='{}'", []).is_err());
}

#[test]
fn rehearsal_decision_stays_with_one_exact_publication_across_teams() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let directory = format!("/workspaces/{}/agent-services", c.w.eng);
    let service = p.ok(p.post(&directory, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let id = service["id"].as_str().unwrap();
    let reviewer = p.ok(p.get("/me", &c.outsider))["user"]["id"].clone();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op,
        json!({"members":[{"userId":reviewer,"role":"admin"}]})));
    let comparison = std::env::var_os("MINI_P106_REHEARSAL_PROJECTION")
        .map(|file| serde_json::from_slice::<Value>(&std::fs::read(file).unwrap()).unwrap())
        .unwrap_or_else(synthetic_comparison);
    let publish = |revision, request| {
        let body = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reviewer,"comparison":comparison});
        let preview = p.ok(p.post(&format!("{directory}/{id}/revisions/{revision}/rehearsal-preview"),
            &c.priya, body.clone()));
        p.ok(p.post(&format!("{directory}/{id}/revisions/{revision}/rehearsals"), &c.priya,
            json!({"requestId":request,"reviewBinding":preview["reviewBinding"],"preview":body})))["publication"].clone()
    };
    let first = publish(1, "p106-review-one-fixture");
    p.ok(p.put(&format!("{directory}/{id}"), &c.priya,
        json!({"expectedRevision":1,"listing":spec(&c.w.support,"Changed service") })));
    let second = publish(2, "p106-review-two-fixture");
    let first_url = format!("/agent-service-rehearsals/{}", first["id"].as_str().unwrap());
    let second_url = format!("/agent-service-rehearsals/{}", second["id"].as_str().unwrap());
    let decide_url = format!("{first_url}/decision");
    let acknowledge = json!({"reviewBinding":first["reviewBinding"],"decision":"acknowledge"});
    let changes = json!({"reviewBinding":first["reviewBinding"],"decision":"request_changes"});
    let mut unsupported = acknowledge.clone();
    unsupported["reason"] = json!("unreviewed free text");
    assert_eq!(p.post(&decide_url, &c.outsider, unsupported).0, 400);
    assert_eq!(p.post(&format!("{second_url}/decision"), &c.outsider, acknowledge.clone()).0, 409);
    for other in [&c.priya, &c.rahul, &c.w.op] {
        assert_eq!(p.post(&decide_url, other, acknowledge.clone()).0, 404);
    }
    assert_eq!(p.ok(p.get(&first_url, &c.priya))["decision"], Value::Null);

    let barrier = std::sync::Barrier::new(2);
    let results = std::thread::scope(|s| {
        let a = s.spawn(|| { barrier.wait(); p.post(&decide_url, &c.outsider, acknowledge.clone()) });
        let b = s.spawn(|| { barrier.wait(); p.post(&decide_url, &c.outsider, changes.clone()) });
        [a.join().unwrap(), b.join().unwrap()]
    });
    let winner = if results[0].0 == 200 { 0 } else { 1 };
    assert_eq!(results[winner].0, 200);
    assert_eq!(results[1-winner].0, 409);
    let decision = results[winner].1["decision"].clone();
    let winning_action = if winner == 0 { acknowledge } else { changes };
    assert_eq!(decision["publicationId"], first["id"]);
    assert_eq!(decision["reviewBinding"], first["reviewBinding"]);
    assert_eq!(decision["decision"], winning_action["decision"]);
    assert_eq!(results[winner].1["repeated"], false);
    let events_url = format!("/orgs/{}/audit?action=agent_service.rehearsal_decision&limit=30", c.w.org);
    assert_eq!(p.ok(p.get(&events_url, &c.w.op))["audit"].as_array().unwrap().len(), 1);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    for actor in [&c.priya, &c.outsider] {
        let read = p.ok(p.get(&first_url, actor));
        assert_eq!(read["publication"], first);
        assert_eq!(read["decision"], decision);
        let newer = p.ok(p.get(&second_url, actor));
        assert_eq!(newer["publication"], second);
        assert_eq!(newer["decision"], Value::Null);
    }
    let repeated = p.ok(p.post(&decide_url, &c.outsider, winning_action.clone()));
    assert_eq!(repeated["decision"], decision);
    assert_eq!(repeated["repeated"], true);
    let orders = p.ok(p.get(&format!("/workspaces/{}/work-orders", c.w.support), &c.outsider));
    assert_eq!(orders["sent"], json!([]), "review does not launch work");
    assert_eq!(p.ok(p.get(&events_url, &c.w.op))["audit"].as_array().unwrap().len(), 1);

    p.ok(p.delete(&format!("/workspaces/{}/members/{}", c.w.support, reviewer.as_str().unwrap()), &c.w.op));
    assert_eq!(p.get(&first_url, &c.outsider).0, 404);
    assert_eq!(p.post(&decide_url, &c.outsider, winning_action).0, 404);
    assert_eq!(p.ok(p.get(&first_url, &c.priya))["decision"], decision);
    drop(p);
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    let count: i64 = db.query_row("SELECT count(*) FROM service_rehearsal_decisions", [], |r| r.get(0)).unwrap();
    assert_eq!(count, 1);
    assert!(db.execute("UPDATE service_rehearsal_decisions SET recorded_at=0", []).is_err());
}

#[test]
fn pilot_readiness_checks_exact_evidence_and_current_review_scope_without_writes() {
    let p = start();
    let c = crew(&p);
    let root = format!("/workspaces/{}/agent-services", c.w.eng);
    let service = p.ok(p.post(&root,&c.priya,spec(&c.w.support,"Pilot review")))["listing"].clone();
    let id = service["id"].as_str().unwrap();
    let reviewer = p.ok(p.get("/me",&c.outsider))["user"]["id"].as_str().unwrap().to_owned();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support),&c.w.op,
        json!({"members":[{"userId":reviewer,"role":"admin"}]})));
    let publish = |request, comparison| {
        let body = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reviewer,"comparison":comparison});
        let preview = p.ok(p.post(&format!("{root}/{id}/revisions/1/rehearsal-preview"),&c.priya,body.clone()));
        p.ok(p.post(&format!("{root}/{id}/revisions/1/rehearsals"),&c.priya,
            json!({"requestId":request,"reviewBinding":preview["reviewBinding"],"preview":body})))["publication"].clone()
    };
    let failed = publish("p145-failed-comparison",synthetic_comparison());
    let passing = passing_synthetic_comparison();
    let changes_requested = publish("p145-changes-comparison",passing.clone());
    let mut unchanged = passing.clone();
    unchanged["names"]["candidate"] = unchanged["names"]["current"].clone();
    unchanged["configs"]["candidate"] = unchanged["configs"]["current"].clone();
    let unchanged = publish("p145-unchanged-comparison",unchanged);
    let still_pending = publish("p149-same-fixture-pending",passing.clone());
    let passing = publish("p145-passed-comparison",passing);
    let path = |v:&Value| format!("/agent-service-rehearsals/{}",v["id"].as_str().unwrap());
    let acknowledge = |v:&Value| {
        p.ok(p.post(&format!("{}/decision",path(v)),&c.outsider,
            json!({"decision":"acknowledge","reviewBinding":v["reviewBinding"]})))
    };
    p.ok(p.post(&format!("{}/decision",path(&changes_requested)),&c.outsider,
        json!({"decision":"request_changes","reviewBinding":changes_requested["reviewBinding"]})));
    assert_eq!(p.ok(p.get(&format!("{}/pilot-readiness",path(&changes_requested)),&c.priya))["blockers"],
        json!(["review_changes_requested"]));
    acknowledge(&unchanged);
    assert_eq!(p.ok(p.get(&format!("{}/pilot-readiness",path(&unchanged)),&c.priya))["blockers"],
        json!(["candidate_unchanged"]));
    acknowledge(&failed);
    let failed_url = format!("{}/pilot-readiness",path(&failed));
    let failed_state = p.ok(p.get(&failed_url,&c.priya));
    assert_eq!(failed_state["state"],"blocked");
    assert_eq!(failed_state["blockers"],json!(["required_check_failed","case_not_run"]));
    assert_eq!(failed_state["evidenceIssues"],json!([
        {"case":"goal_completion","team":"Release engineering","lane":"candidate","reason":"required_check_failed"},
        {"case":"usage_missing","team":"Operations","lane":"candidate","reason":"case_not_run"}
    ]));
    let ready_url = format!("{}/pilot-readiness",path(&passing));
    let plan_url = |v: &Value| format!("{}/pilot-plan-preview", path(v));
    assert_eq!(p.get(&plan_url(&passing), &c.priya).0, 409);
    assert_eq!(p.get(&plan_url(&failed), &c.priya).0, 409);
    assert_eq!(p.get(&plan_url(&changes_requested), &c.priya).0, 409);
    assert_eq!(p.ok(p.get(&ready_url,&c.priya))["blockers"],json!(["review_pending"]));
    for other in [&c.outsider,&c.rahul,&c.w.op] {
        assert_eq!(p.get(&ready_url,other).0,404);
    }
    let acknowledgment = acknowledge(&passing);
    let audit = format!("/orgs/{}/audit?action=agent_service&limit=100", c.w.org);
    let before = p.ok(p.get(&audit,&c.w.op));
    let readiness = p.ok(p.get(&ready_url,&c.priya));
    assert_eq!(readiness["state"],"ready_for_pilot_review");
    assert_eq!(readiness["blockers"],json!([]));
    assert_eq!(readiness["publicationId"],passing["id"]);
    assert_eq!(readiness["comparisonDigest"],passing["comparisonDigest"]);
    assert_eq!(readiness["serviceRevision"],1);
    assert_eq!(readiness["candidateConfig"],passing["comparison"]["configs"]["candidate"]);
    assert_eq!(readiness["portalVerifiedReplay"],false);
    assert_eq!(p.ok(p.get(&ready_url,&c.priya)),readiness);
    let proposal = p.ok(p.get(&plan_url(&passing), &c.priya));
    assert_eq!(proposal["state"], "draft_only");
    assert_eq!(proposal["publicationId"], passing["id"]);
    assert_eq!(proposal["reviewBinding"], passing["reviewBinding"]);
    assert_eq!(proposal["comparisonDigest"], passing["comparisonDigest"]);
    assert_eq!(proposal["fixtureDigest"], passing["comparison"]["fixtureDigest"]);
    assert_eq!(proposal["serviceRevision"], 1);
    assert_eq!(proposal["acknowledgmentRecordedAt"], acknowledgment["decision"]["recordedAt"]);
    assert_eq!(proposal["people"]["owner"]["workspaceId"], c.w.eng);
    assert_eq!(proposal["people"]["independentReviewer"], json!({"workspaceId":c.w.support,"userId":reviewer}));
    assert_eq!(proposal["lanes"], passing["comparison"]["configs"]);
    assert_eq!(proposal["cases"].as_array().unwrap().len(), 3);
    assert_eq!(proposal["limits"], json!({"mode":"offline_fixtures_only","attemptsPerCasePerLane":1,"maxFixtureAttempts":6,
        "liveProviderCalls":0,"productionTraffic":0,"workspaceWrites":0}));
    assert_eq!(proposal["requiresSeparateDecisions"], json!(["owner","independentReviewer"]));
    assert_eq!(proposal["onStop"], "leave_current_configuration_unchanged");
    assert_eq!(proposal["portalVerifiedReplay"], false);
    let (mut canonical, digest) = (proposal.clone(), proposal["planDigest"].as_str().unwrap());
    assert_eq!(canonical.as_object_mut().unwrap().remove("planDigest").as_ref(), Some(&proposal["planDigest"]));
    assert_eq!(mini_portal::service::hash_token(&canonical.to_string()), digest);
    assert_eq!(p.ok(p.get(&plan_url(&passing), &c.priya)), proposal);
    assert_eq!(p.get(&plan_url(&still_pending), &c.priya).0, 409);
    for other in [&c.outsider, &c.rahul, &c.w.op] {
        assert_eq!(p.get(&plan_url(&passing), other).0, 404);
    }
    assert_eq!(p.post(&plan_url(&passing), &c.priya, json!({})).0, 405);
    assert_eq!(p.ok(p.get(&audit,&c.w.op)),before);
    let orders = p.ok(p.get(&format!("/workspaces/{}/work-orders",c.w.support),&c.outsider));
    assert_eq!(orders["sent"],json!([]));
    p.ok(p.delete(&format!("/workspaces/{}/members/{reviewer}",c.w.support),&c.w.op));
    assert_eq!(p.ok(p.get(&ready_url,&c.priya))["blockers"],json!(["reviewer_unavailable"]));
    assert_eq!(p.get(&plan_url(&passing), &c.priya).0, 409);
    p.ok(p.put(&format!("{root}/{id}"),&c.priya,
        json!({"expectedRevision":1,"listing":spec(&c.w.support,"Changed service")})));
    assert_eq!(p.get(&ready_url,&c.priya).0,409);
    assert_eq!(p.get(&plan_url(&passing), &c.priya).0,409);
    assert_eq!(p.ok(p.get(&path(&passing),&c.priya))["publication"],passing);
}

#[test]
fn rehearsal_discovery_pages_only_the_selected_actors_receipts() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let directory = format!("/workspaces/{}/agent-services", c.w.eng);
    let service = p.ok(p.post(&directory, &c.priya, spec(&c.w.support, "Release rehearsal")))["listing"].clone();
    let id = service["id"].as_str().unwrap();
    let reviewer = p.ok(p.get("/me", &c.outsider))["user"]["id"].clone();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"members":[
        {"userId":reviewer,"role":"admin"},{"userId":c.rahul_id,"role":"admin"}
    ]})));
    let comparison = std::env::var_os("MINI_P106_REHEARSAL_PROJECTION")
        .map(|file| serde_json::from_slice::<Value>(&std::fs::read(file).unwrap()).unwrap())
        .unwrap_or_else(synthetic_comparison);
    let base = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reviewer,"comparison":comparison});
    let preview = p.ok(p.post(&format!("{directory}/{id}/revisions/1/rehearsal-preview"), &c.priya, base.clone()));
    let publish = |index| {
        p.ok(p.post(&format!("{directory}/{id}/revisions/1/rehearsals"), &c.priya,
            json!({"requestId":format!("p106-discovery-fixture-{index}"),"reviewBinding":preview["reviewBinding"],"preview":base})))["publication"].clone()
    };
    let saved: Vec<_> = (0..22).map(publish).collect();
    let pending = &saved[7];
    let pending_url = format!("/agent-service-rehearsals/{}", pending["id"].as_str().unwrap());
    p.ok(p.post(&format!("{pending_url}/decision"), &c.outsider,
        json!({"reviewBinding":pending["reviewBinding"],"decision":"request_changes"})));
    let sent = format!("/workspaces/{}/agent-service-rehearsals?direction=sent", c.w.eng);
    let received = format!("/workspaces/{}/agent-service-rehearsals?direction=received", c.w.support);
    let one = p.ok(p.get(&received, &c.outsider));
    let first = one["rehearsals"].as_array().unwrap();
    let cursor = one["nextBefore"].as_str().unwrap();
    assert_eq!(first.len(), 20);
    assert_eq!(first.last().unwrap()["id"], one["nextBefore"]);
    let response = p.agent.get(format!("{}{}", p.base, received))
        .header("Authorization", format!("Bearer {}", c.outsider)).call().unwrap();
    assert_eq!(response.headers().get("Cache-Control").unwrap(), "no-store");
    assert_eq!(p.ok(p.get(&sent, &c.priya))["nextBefore"], one["nextBefore"]);
    assert_eq!(p.ok(p.get(&sent, &c.w.op))["rehearsals"], json!([]));
    assert_eq!(p.ok(p.get(&received, &c.rahul))["rehearsals"], json!([]), "another lead cannot discover a named review");
    assert_eq!(p.get(&format!("{received}&before={cursor}"), &c.rahul).0, 404);
    assert_eq!(p.get(&received, &c.w.op).0, 404);
    assert_eq!(p.get(&format!("{sent}&before=not-valid"), &c.priya).0, 400);
    assert!(!one.to_string().contains("reviewBinding"));
    assert!(!one.to_string().contains("comparison"));
    assert!(!one.to_string().contains("p106-discovery-fixture"));

    let newer = publish(22);
    let page_two = format!("{received}&before={cursor}");
    let two = p.ok(p.get(&page_two, &c.outsider));
    let second = two["rehearsals"].as_array().unwrap();
    assert_eq!(second.len(), 2);
    assert!(two["nextBefore"].is_null());
    let ids = |rows: &[Value]| rows.iter().map(|r| r["id"].as_str().unwrap().to_owned()).collect::<std::collections::BTreeSet<_>>();
    let seen = ids(first).union(&ids(second)).cloned().collect::<std::collections::BTreeSet<_>>();
    assert_eq!(seen, ids(&saved), "only the original 22 receipts, with no gaps or repeats");
    let visible = p.ok(p.get(&received, &c.outsider));
    assert!(visible["rehearsals"].as_array().unwrap().iter().any(|r| r["id"] == newer["id"] && r["decision"].is_null()));
    let summary = first.iter().chain(second).find(|r| r["id"] == pending["id"]).unwrap();
    assert_eq!(summary["service"], pending["service"]);
    assert_eq!(summary["otherWorkspaceName"], pending["providerWorkspace"]["name"]);
    assert_eq!(summary["decision"], "request_changes");
    assert_eq!(summary["digestHint"], &pending["comparisonDigest"].as_str().unwrap()[..12]);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&page_two, &c.outsider)), two);
    assert_eq!(p.ok(p.get(&pending_url, &c.outsider))["publication"], *pending);
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", c.w.support, reviewer.as_str().unwrap()), &c.w.op));
    assert_eq!(p.get(&received, &c.outsider).0, 404);
    assert_eq!(p.get(&page_two, &c.outsider).0, 404);
    assert_eq!(p.get(&pending_url, &c.outsider).0, 404);
    assert_eq!(p.ok(p.get(&pending_url, &c.priya))["decision"]["decision"], "request_changes");
}

#[test]
#[ignore = "requires offline Portal JS dependencies and both authentic rehearsal projections"]
fn rendered_rehearsal_review_shows_exact_offline_evidence_and_decision() {
    let p = start();
    let c = crew(&p);
    let directory = format!("/workspaces/{}/agent-services", c.w.eng);
    let published = p.ok(p.post(&directory, &c.priya, spec(&c.w.support, "Release review")))["listing"].clone();
    let id = published["id"].as_str().unwrap();
    let author = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let reviewer = p.ok(p.get("/me", &c.outsider))["user"]["id"].as_str().unwrap().to_owned();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op,
        json!({"members":[{"userId":reviewer,"role":"admin"}]})));
    let publish = |file: &str, rev: i64, key: &str| {
        let path = std::env::var_os(file).unwrap_or_else(|| panic!("Supply authentic synthetic fixture via {file}"));
        let comparison = serde_json::from_slice::<Value>(&std::fs::read(path).unwrap()).unwrap();
        let base = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reviewer,"comparison":comparison});
        let preview = p.ok(p.post(&format!("{directory}/{id}/revisions/{rev}/rehearsal-preview"), &c.priya, base.clone()));
        p.ok(p.post(&format!("{directory}/{id}/revisions/{rev}/rehearsals"), &c.priya,
            json!({"requestId":key,"reviewBinding":preview["reviewBinding"],"preview":base})))["publication"].clone()
    };
    let failed = publish("MINI_P106_REHEARSAL_PROJECTION", 1, "p106-render-review-failed");
    let passing = publish("MINI_P106_PASS_PROJECTION", 1, "p106-render-review-passed");
    assert_eq!(failed["service"], passing["service"]);
    assert_ne!(failed["comparisonDigest"], passing["comparisonDigest"]);
    let pilot = std::env::var("MINI_P145_RENDER").as_deref() == Ok("1");
    if !pilot {
        p.ok(p.put(&format!("{directory}/{id}"), &c.priya,
            json!({"expectedRevision":1,"listing":spec(&c.w.support,"Release review follow-up")})));
    }
    assert_eq!(failed["comparison"]["fixtureDigest"], passing["comparison"]["fixtureDigest"]);
    assert_eq!(failed["failed"], true);
    assert_eq!(passing["failed"], false);
    let mut command = std::process::Command::new("corepack");
    command.args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/agent-rehearsal-review.test.ts"]);
    if pilot {
        command.args(["-t","checks exact pilot readiness from Sent with real two-team evidence"]);
    }
    let status = command
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P106_REVIEW_PORTAL", &p.base)
        .env("MINI_P106_REVIEW_AUTHOR", &c.priya)
        .env("MINI_P106_REVIEW_RECIPIENT", &c.outsider)
        .env("MINI_P106_REVIEW_PROVIDER_WS", &c.w.eng)
        .env("MINI_P106_REVIEW_RECEIVER_WS", &c.w.support)
        .env("MINI_P106_HOST_TEST_PASSWORD", "correct horse")
        .env("MINI_P106_REVIEW_SERVICE", id)
        .env("MINI_P106_SOURCE_REHEARSAL", std::env::var_os("MINI_P106_SOURCE_REHEARSAL").expect("Supply the original offline rehearsal"))
        .env("MINI_P106_REVIEW_AUTHOR_ID", author)
        .env("MINI_P106_REVIEW_RECIPIENT_ID", reviewer)
        .env("MINI_P106_REVIEW_ORG", &c.w.org)
        .env("MINI_P106_REVIEW_OPERATOR", &c.w.op)
        .env("MINI_P106_REVIEW_FAIL_ID", failed["id"].as_str().unwrap())
        .env("MINI_P106_REVIEW_PASS_ID", passing["id"].as_str().unwrap())
        .status().unwrap();
    assert!(status.success());
    if pilot {
        println!("P145: rendered exact pilot readiness, no Gateway changes");
        return;
    }
    let events = p.ok(p.get(&format!("/orgs/{}/audit?action=agent_service.rehearsal_decision&limit=30", c.w.org), &c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(), 1);
    let sends = p.ok(p.get(&format!("/orgs/{}/audit?action=agent_service.rehearsal_publish&limit=30", c.w.org), &c.w.op));
    assert_eq!(sends["audit"].as_array().unwrap().len(), 3, "two seed shares and one actor-confirmed share");
}

#[test]
fn rehearsal_reviewer_choices_are_current_owner_only_and_match_preview_eligibility() {
    let p = start();
    let c = crew(&p);
    let directory = format!("/workspaces/{}/agent-services", c.w.eng);
    let listing = p.ok(p.post(&directory, &c.priya, spec(&c.w.support, "Release rehearsal")))["listing"].clone();
    let id = listing["id"].as_str().unwrap();
    let path = format!("{directory}/{id}/revisions/1/rehearsal-reviewers");
    let query = format!("{path}?reviewerWorkspaceId={}", c.w.support);
    let personal = |t: &str| p.ok(p.get("/me", t))["user"]["id"].as_str().unwrap().to_owned();
    let lead = personal(&c.outsider);
    let author = personal(&c.priya);
    let (_, same_name_admin) = p.join(&c.w.op, &c.w.org, "olga@other.test", "member", &[&c.w.support]);
    let operator = personal(&c.w.op);
    assert_eq!(p.ok(p.get(&query, &c.priya))["reviewers"], json!([{"id":operator,"name":"Admin"}]));
    p.ok(p.delete(&format!("/workspaces/{}/members/{operator}", c.w.support), &c.w.op));
    assert_eq!(p.ok(p.get(&query, &c.priya))["reviewers"], json!([]));
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"members":[
      {"userId":author,"role":"admin"},{"userId":same_name_admin,"role":"admin"},{"userId":c.rahul_id,"role":"member"},{"userId":lead,"role":"member"}
    ]})));
    p.ok(p.patch(&format!("/workspaces/{}", c.w.support), &c.w.op, json!({"leadUserId":lead})));
    for other in [&c.w.op, &c.rahul, &c.outsider] {
        assert_eq!(p.get(&query, other).0, 404);
    }
    assert_eq!(p.get(&format!("{path}?reviewerWorkspaceId={}", c.w.eng), &c.priya).0, 404);
    let unrelated = p.ok(p.post(&format!("/orgs/{}/workspaces", c.w.org), &c.w.op, json!({"name":"Other team"})));
    let unrelated_id = unrelated["workspace"]["id"].as_str().unwrap();
    assert_eq!(p.get(&format!("{path}?reviewerWorkspaceId={unrelated_id}"), &c.priya).0, 404);
    let result = p.ok(p.get(&query, &c.priya));
    assert_eq!(result["service"], json!({"id":id,"revision":1,"name":"Release rehearsal"}));
    let people = result["reviewers"].as_array().unwrap();
    assert_eq!(people.len(), 2);
    assert!(result["nextAfter"].is_null());
    assert!(people.contains(&json!({"id":lead,"name":"olga"})));
    assert!(people.contains(&json!({"id":same_name_admin,"name":"olga"})));
    let cursor = people[0]["id"].as_str().unwrap();
    assert_eq!(p.ok(p.get(&format!("{query}&after={cursor}"), &c.priya))["reviewers"], json!([people[1]]));
    assert_eq!(p.get(&format!("{query}&after=bad"), &c.priya).0, 400);
    let response = p.agent.get(format!("{}{}", p.base, query))
        .header("Authorization", format!("Bearer {}", c.priya)).call().unwrap();
    assert_eq!(response.headers().get("Cache-Control").unwrap(), "no-store");

    let preview = format!("{directory}/{id}/revisions/1/rehearsal-preview");
    let try_preview = |person: &str| p.post(&preview, &c.priya, json!({
        "reviewerWorkspaceId":c.w.support,"reviewerId":person,"comparison":synthetic_comparison()
    }));
    for person in [&lead, &same_name_admin] { assert_eq!(try_preview(person).0, 200); }
    assert_eq!(try_preview(&c.rahul_id).0, 400);
    p.ok(p.delete(&format!("/workspaces/{}/members/{same_name_admin}", c.w.support), &c.w.op));
    assert_eq!(p.ok(p.get(&query, &c.priya))["reviewers"], json!([{"id":lead,"name":"olga"}]));
    assert_eq!(try_preview(&same_name_admin).0, 400);

    p.ok(p.put(&format!("{directory}/{id}"), &c.priya,
        json!({"expectedRevision":1,"listing":spec(unrelated_id,"Updated audience")})));
    assert_eq!(p.get(&query, &c.priya).0, 409, "the owner must reopen the current revision");
    let new = format!("{directory}/{id}/revisions/2/rehearsal-reviewers");
    assert_eq!(p.get(&format!("{new}?reviewerWorkspaceId={}",c.w.support), &c.priya).0, 404);
    let sent = p.ok(p.get(&format!("/workspaces/{}/agent-service-rehearsals?direction=sent", c.w.eng), &c.priya));
    assert_eq!(sent["rehearsals"], json!([]), "reviewer discovery and preview do not publish");
}

#[test]
fn rehearsal_feedback_is_private_immutable_and_bound_to_the_requested_changes() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let directory = format!("/workspaces/{}/agent-services", c.w.eng);
    let listing = p.ok(p.post(&directory, &c.priya, spec(&c.w.support, "Compare release workflows")));
    let id = listing["listing"]["id"].as_str().unwrap();
    let reviewer = p.ok(p.get("/me", &c.outsider))["user"]["id"].clone();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op,
        json!({"members":[{"userId":reviewer,"role":"admin"},{"userId":c.rahul_id,"role":"admin"}]})));
    let body = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reviewer,"comparison":synthetic_comparison()});
    let preview = p.ok(p.post(&format!("{directory}/{id}/revisions/1/rehearsal-preview"), &c.priya, body.clone()));
    let publish = |key| p.ok(p.post(&format!("{directory}/{id}/revisions/1/rehearsals"), &c.priya,
        json!({"requestId":key,"reviewBinding":preview["reviewBinding"],"preview":body})))["publication"].clone();
    let original = publish("original-rehearsal-feedback");
    let separate = publish("separate-rehearsal-feedback");
    let path = format!("/agent-service-rehearsals/{}", original["id"].as_str().unwrap());
    let sibling_path = format!("/agent-service-rehearsals/{}", separate["id"].as_str().unwrap());
    let decision_url = format!("{path}/decision");
    assert_eq!(p.ok(p.get(&path, &c.outsider))["feedbackVersion"], 1);
    let rationale = "Show the exact synthetic release criterion that the faster strategy missed.";
    let make_decision = |action, feedback: &str| json!({"reviewBinding":original["reviewBinding"],"decision":action,"feedback":feedback});
    assert_eq!(p.post(&decision_url, &c.outsider, make_decision("acknowledge", rationale)).0, 400);
    assert_eq!(p.post(&decision_url, &c.outsider, make_decision("request_changes", &"x".repeat(501))).0, 400);
    assert_eq!(p.post(&decision_url, &c.outsider, make_decision("request_changes", "unexpected\u{0000}control")).0, 400);
    assert_eq!(p.post(&decision_url, &c.rahul, make_decision("request_changes", rationale)).0, 404);
    assert_eq!(p.ok(p.get(&path, &c.priya))["decision"], Value::Null);
    let submitted = p.ok(p.post(&decision_url, &c.outsider,
        make_decision("request_changes", &format!("  {rationale}  "))));
    assert_eq!(submitted["decision"]["feedback"], rationale);
    assert_eq!(submitted["repeated"], false);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    for actor in [&c.priya, &c.outsider] {
        let view = p.ok(p.get(&path, actor));
        assert_eq!(view["publication"], original);
        assert_eq!(view["decision"], submitted["decision"]);
        assert_eq!(p.ok(p.get(&sibling_path, actor))["decision"], Value::Null);
    }
    for other in [&c.rahul, &c.w.op] { assert_eq!(p.get(&path, other).0, 404); }
    assert_eq!(p.ok(p.post(&decision_url, &c.outsider, make_decision("request_changes", rationale)))["repeated"], true);
    assert_eq!(p.post(&decision_url, &c.outsider, make_decision("request_changes", "Don't keep the original rationale")).0, 409);
    assert_eq!(p.post(&decision_url, &c.outsider, make_decision("request_changes", "")).0, 409);
    let list = p.ok(p.get(&format!("/workspaces/{}/agent-service-rehearsals?direction=received", c.w.support), &c.outsider));
    assert!(!list.to_string().contains(rationale));
    assert!(!list.to_string().contains("feedback"));
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=agent_service.rehearsal_decision&limit=30", c.w.org), &c.w.op));
    assert_eq!(audit["audit"].as_array().unwrap().len(), 1);
    assert!(!audit.to_string().contains(rationale));
    drop(p);
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    assert!(db.execute("UPDATE service_rehearsal_decisions SET feedback='replaced'", []).is_err());
}

#[test]
fn a_follow_up_rehearsal_keeps_its_exact_predecessor_and_needs_a_new_decision() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let directory = format!("/workspaces/{}/agent-services", c.w.eng);
    let listing = p.ok(p.post(&directory, &c.priya, spec(&c.w.support, "Compare release workflows")));
    let id = listing["listing"]["id"].as_str().unwrap();
    let reviewer = p.ok(p.get("/me", &c.outsider))["user"]["id"].clone();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op,
        json!({"members":[{"userId":reviewer,"role":"admin"},{"userId":c.rahul_id,"role":"admin"}]})));
    let settings = format!("/orgs/{}/gateway", c.w.org);
    let before = p.ok(p.get(&settings, &c.w.op))["gateway"].clone();
    let preview_url = format!("{directory}/{id}/revisions/1/rehearsal-preview");
    let share_url = format!("{directory}/{id}/revisions/1/rehearsals");
    let original_comparison = std::env::var_os("MINI_P122_BASE_PROJECTION")
        .map(|path| serde_json::from_slice::<Value>(&std::fs::read(path).unwrap()).unwrap())
        .unwrap_or_else(synthetic_comparison);
    let input = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reviewer,"comparison":original_comparison});
    let preview = p.ok(p.post(&preview_url, &c.priya, input.clone()));
    let share = |key, preview: &Value, input: &Value| json!({
        "requestId":key, "reviewBinding":preview["reviewBinding"], "preview":input,
    });
    let first = p.ok(p.post(&share_url, &c.priya, share("followup-previous-rehearsal", &preview, &input)))["publication"].clone();
    let first_id = first["id"].as_str().unwrap();
    let original_url = format!("/agent-service-rehearsals/{first_id}");
    let mut next = input.clone();
    next["comparison"]["rows"][0]["candidate"] = input["comparison"]["rows"][0]["current"].clone();
    next["respondingTo"] = json!(first_id);
    assert_eq!(p.post(&preview_url, &c.priya, next.clone()).0, 409, "an undecided rehearsal cannot be a predecessor");
    let feedback = "Check the release evidence before accepting the faster replay.";
    let original_decision = p.ok(p.post(&format!("{original_url}/decision"), &c.outsider,
        json!({"reviewBinding":first["reviewBinding"],"decision":"request_changes","feedback":feedback})))["decision"].clone();
    assert_eq!(p.ok(p.get(&original_url, &c.priya))["followUpVersion"], 1);
    let mut mismatched = next.clone();
    mismatched["reviewerId"] = json!(c.rahul_id);
    assert_eq!(p.post(&preview_url, &c.priya, mismatched).0, 404);
    let mut identical = input.clone();
    identical["respondingTo"] = json!(first_id);
    assert_eq!(p.post(&preview_url, &c.priya, identical).0, 409);
    let linked = p.ok(p.post(&preview_url, &c.priya, next.clone()));
    let mut independent = next.clone();
    independent.as_object_mut().unwrap().remove("respondingTo");
    let standalone = p.ok(p.post(&preview_url, &c.priya, independent.clone()));
    assert_eq!(linked["comparisonDigest"], standalone["comparisonDigest"]);
    assert_ne!(linked["reviewBinding"], standalone["reviewBinding"]);
    let previous = &linked["previousReview"];
    assert_eq!(previous["publicationId"], first_id);
    assert_eq!(previous["comparisonDigest"], first["comparisonDigest"]);
    assert_eq!(previous["decisionRecordedAt"], original_decision["recordedAt"]);
    assert!(!previous.to_string().contains(feedback));
    assert_eq!(p.post(&share_url, &c.priya, share("followup-first-try", &linked, &independent)).0, 409);

    // Portal commits once. Drop this recorded response from the simulated sender before restart.
    let sent = p.ok(p.post(&share_url, &c.priya, share("followup-reviewed-reply", &linked, &next)))["publication"].clone();
    assert_eq!(sent["previousReview"], linked["previousReview"]);
    let sent_id = sent["id"].as_str().unwrap();
    let fresh_url = format!("/agent-service-rehearsals/{sent_id}");
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    let receipt = p.ok(p.get(&format!("{directory}/{id}/rehearsal-requests/followup-reviewed-reply"), &c.priya));
    assert_eq!(receipt["publication"], sent);
    assert_eq!(p.ok(p.post(&share_url, &c.priya, share("followup-reviewed-reply", &linked, &next)))["repeated"], true);
    assert_eq!(p.post(&share_url, &c.priya, share("followup-reviewed-reply", &linked, &independent)).0, 409);
    assert_eq!(p.get(&fresh_url, &c.rahul).0, 404);
    for actor in [&c.priya, &c.outsider] {
        let fresh = p.ok(p.get(&fresh_url, actor));
        assert_eq!(fresh["publication"], sent);
        assert_eq!(fresh["decision"], Value::Null);
        assert_eq!(p.ok(p.get(&original_url, actor))["decision"], original_decision);
    }
    if std::env::var_os("MINI_P122_RENDER_LINK").is_some() {
        let author_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
        let status = std::process::Command::new("corepack")
            .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/agent-rehearsal-review.test.ts",
                "-t","reads the exact earlier review without changing the follow-up|prepares exactly one later rehearsal from the earlier sent review|drops earlier feedback when reviewer access ends|keeps a linked rehearsal draft when its reviewer is removed before sharing"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P122_PORTAL", &p.base)
            .env("MINI_P122_AUTHOR", &c.priya)
            .env("MINI_P122_REVIEWER", &c.outsider)
            .env("MINI_P122_OPERATOR", &c.w.op)
            .env("MINI_P122_AUTHOR_ID", author_id)
            .env("MINI_P122_REVIEWER_ID", reviewer.as_str().unwrap())
            .env("MINI_P122_PROVIDER_WS", &c.w.eng)
            .env("MINI_P122_RECEIVER_WS", &c.w.support)
            .env("MINI_P122_ORIGINAL_ID", first_id)
            .env("MINI_P122_FOLLOW_UP_ID", sent_id)
            .status().unwrap();
        assert!(status.success());
    }
    let membership = format!("/workspaces/{}/members", c.w.support);
    p.ok(p.delete(&format!("{membership}/{}", reviewer.as_str().unwrap()), &c.w.op));
    let denied_share = p.post(&share_url, &c.priya, share("removed-reviewer-fresh-share", &linked, &next));
    assert_eq!(denied_share.0, 400);
    assert_eq!(denied_share.1["error"]["detail"]["code"], "agent_rehearsal_reviewer_unavailable");
    assert_eq!(p.get(&format!("{directory}/{id}/rehearsal-requests/removed-reviewer-fresh-share"), &c.priya).0, 404);
    assert_eq!(p.ok(p.get(&format!("{directory}/{id}/rehearsal-requests/followup-reviewed-reply"), &c.priya))["publication"], sent);
    for url in [&original_url, &fresh_url] {
        let denied = p.get(url, &c.outsider);
        assert_eq!(denied.0, 404);
        assert!(!denied.1.to_string().contains(feedback));
    }
    let acknowledge = json!({"reviewBinding":sent["reviewBinding"],"decision":"acknowledge"});
    assert_eq!(p.post(&format!("{fresh_url}/decision"), &c.outsider, acknowledge.clone()).0, 404);
    assert_eq!(p.ok(p.get(&fresh_url, &c.priya))["decision"], Value::Null);
    assert_eq!(p.ok(p.get(&original_url, &c.priya))["decision"], original_decision);
    assert_eq!(p.ok(p.get(&settings, &c.w.op))["gateway"], before);
    // Restore the synthetic reviewer to prove only a newly eligible decision can be recorded.
    p.ok(p.put(&membership, &c.w.op, json!({"members":[{"userId":reviewer,"role":"admin"}]})));
    let approved = p.ok(p.post(&format!("{fresh_url}/decision"), &c.outsider, acknowledge));
    assert_eq!(approved["decision"]["publicationId"], sent_id);
    let mut after_approval = input;
    after_approval["respondingTo"] = json!(sent_id);
    assert_eq!(p.post(&preview_url, &c.priya, after_approval).0, 409);
    assert_eq!(p.ok(p.get(&original_url, &c.priya))["decision"], original_decision);
    assert_eq!(p.ok(p.get(&settings, &c.w.op))["gateway"], before);
    let sent_list = p.ok(p.get(&format!("/workspaces/{}/agent-service-rehearsals?direction=sent", c.w.eng), &c.priya));
    let rendered_send = std::env::var_os("MINI_P122_RENDER_LINK").is_some()
        && std::env::var_os("MINI_P122_FOLLOW_UP_FILE").is_some();
    assert_eq!(sent_list["rehearsals"].as_array().unwrap().len(), if rendered_send { 3 } else { 2 });
}

#[test]
#[ignore = "requires the pinned earlier P106 Portal and a synthetic replay file"]
fn p122_older_portal_preserves_note_free_review_then_enables_exact_follow_up() {
    use sha2::{Digest, Sha256};
    let binary = std::path::PathBuf::from(std::env::var_os("MINI_P122_EARLIER_PORTAL").expect("earlier fixture path"));
    let sha = std::env::var("MINI_P122_EARLIER_SHA256").expect("earlier fixture digest");
    assert_eq!(format!("{:x}", Sha256::digest(std::fs::read(&binary).unwrap())), sha);
    let file = std::env::var_os("MINI_P122_FOLLOW_UP_FILE").expect("synthetic replay file");
    let (mut p, earlier, listen) = start_earlier_portal(&binary);
    let c = crew(&p);
    let directory = format!("/workspaces/{}/agent-services", c.w.eng);
    let listing = p.ok(p.post(&directory, &c.priya, spec(&c.w.support, "Legacy rehearsal continuity")));
    let id = listing["listing"]["id"].as_str().unwrap();
    let reader = p.ok(p.get("/me", &c.outsider))["user"]["id"].clone();
    let writer = p.ok(p.get("/me", &c.priya))["user"]["id"].clone();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op,
        json!({"members":[{"userId":reader,"role":"admin"}]})));
    let gateway = format!("/orgs/{}/gateway", c.w.org);
    let before = p.ok(p.get(&gateway, &c.w.op))["gateway"].clone();
    let preview = format!("{directory}/{id}/revisions/1/rehearsal-preview");
    let share = format!("{directory}/{id}/revisions/1/rehearsals");
    let original = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reader,"comparison":synthetic_comparison()});
    let reviewed = p.ok(p.post(&preview, &c.priya, original.clone()));
    let publication = p.ok(p.post(&share, &c.priya, json!({"requestId":"p122-pre-upgrade-share",
        "reviewBinding":reviewed["reviewBinding"],"preview":original})))["publication"].clone();
    let original_id = publication["id"].as_str().unwrap();
    let view = format!("/agent-service-rehearsals/{original_id}");
    let initial = p.ok(p.get(&view, &c.outsider));
    assert!(initial.get("feedbackVersion").is_none());
    assert!(initial.get("followUpVersion").is_none());
    assert!(initial["decision"].is_null());
    let render = |p: &TestPortal, phase: &str| {
        let result = std::process::Command::new("corepack")
            .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/agent-rehearsal-review.test.ts",
                "-t","P122 keeps linked rehearsal drafts intact across an older Portal upgrade"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P122_LEGACY_PHASE", phase)
            .env("MINI_P122_LEGACY_BASE", &p.base)
            .env("MINI_P122_AUTHOR", &c.priya)
            .env("MINI_P122_REVIEWER", &c.outsider)
            .env("MINI_P122_AUTHOR_ID", writer.as_str().unwrap())
            .env("MINI_P122_REVIEWER_ID", reader.as_str().unwrap())
            .env("MINI_P122_PROVIDER_WS", &c.w.eng)
            .env("MINI_P122_RECEIVER_WS", &c.w.support)
            .env("MINI_P122_ORIGINAL_ID", original_id)
            .env("MINI_P122_FOLLOW_UP_FILE", &file)
            .output().expect("run rendered legacy rehearsal");
        let stdout = String::from_utf8_lossy(&result.stdout);
        let stderr = String::from_utf8_lossy(&result.stderr);
        assert!(result.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "{phase} rendered rehearsal did not pass: {stdout}
{stderr}");
    };
    render(&p, "older");
    let legacy = p.ok(p.get(&view, &c.priya));
    assert_eq!(legacy["decision"]["decision"], "request_changes");
    assert!(legacy["decision"].get("feedback").is_none());
    let mut linked = original;
    linked["respondingTo"] = json!(original_id);
    assert_eq!(p.post(&preview, &c.priya, linked).0, 400);
    let sent = format!("/workspaces/{}/agent-service-rehearsals?direction=sent", c.w.eng);
    assert_eq!(p.ok(p.get(&sent, &c.priya))["rehearsals"].as_array().unwrap().len(), 1);
    bring_earlier_portal_current(&mut p, earlier, listen);
    let upgraded = p.ok(p.get(&view, &c.priya));
    assert_eq!(upgraded["feedbackVersion"], 1);
    assert_eq!(upgraded["followUpVersion"], 1);
    assert_eq!(upgraded["decision"], legacy["decision"]);
    render(&p, "upgraded");
    let saved = p.ok(p.get(&sent, &c.priya));
    let rows = saved["rehearsals"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    let new = rows.iter().find(|r| r["id"] != original_id).unwrap()["id"].as_str().unwrap();
    let follow_up = p.ok(p.get(&format!("/agent-service-rehearsals/{new}"), &c.outsider));
    assert_eq!(follow_up["publication"]["previousReview"]["publicationId"], original_id);
    assert_eq!(follow_up["publication"]["reviewer"]["id"], reader);
    assert_eq!(follow_up["decision"], Value::Null);
    assert_eq!(p.ok(p.get(&view, &c.priya))["decision"], legacy["decision"]);
    assert_eq!(p.ok(p.get(&gateway, &c.w.op))["gateway"], before);
}

#[test]
fn pilot_plan_share_and_two_human_decisions_preserve_the_exact_draft_without_execution() {
    let dir = tempfile::TempDir::new().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let root = format!("/workspaces/{}/agent-services", c.w.eng);
    let service = p.ok(p.post(&root, &c.priya, spec(&c.w.support, "Pilot plan")))["listing"].clone();
    let id = service["id"].as_str().unwrap();
    let reviewer = p.ok(p.get("/me", &c.outsider))["user"]["id"].as_str().unwrap().to_owned();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op,
        json!({"members":[{"userId":reviewer,"role":"admin"}]})));
    let ready = |request: &str| {
        let body = json!({"reviewerWorkspaceId":c.w.support,"reviewerId":reviewer,"comparison":passing_synthetic_comparison()});
        let preview = p.ok(p.post(&format!("{root}/{id}/revisions/1/rehearsal-preview"), &c.priya, body.clone()));
        let publication = p.ok(p.post(&format!("{root}/{id}/revisions/1/rehearsals"), &c.priya,
            json!({"requestId":request,"reviewBinding":preview["reviewBinding"],"preview":body})))["publication"].clone();
        let base = format!("/agent-service-rehearsals/{}", publication["id"].as_str().unwrap());
        p.ok(p.post(&format!("{base}/decision"), &c.outsider,
            json!({"decision":"acknowledge","reviewBinding":publication["reviewBinding"]})));
        let plan = p.ok(p.get(&format!("{base}/pilot-plan-preview"), &c.priya));
        (base, plan)
    };
    let (first, draft) = ready("p149-draft-reviewed-hold");
    let (second, second_draft) = ready("p149-draft-reviewed-both");
    let (stale, stale_draft) = ready("p149-draft-reviewed-stale");
    let (not_shared, not_shared_draft) = ready("p149-draft-not-shared");
    let plan_path = format!("{first}/pilot-plan");
    let decide_path = format!("{first}/pilot-plan-decision");
    let input = json!({"planDigest":draft["planDigest"]});
    let recommendation = json!({"planDigest":draft["planDigest"],"choice":"recommend"});
    let hold = json!({"planDigest":draft["planDigest"],"choice":"hold"});
    let gateway = format!("/orgs/{}/gateway", c.w.org);
    let config = p.ok(p.get(&gateway, &c.w.op))["gateway"].clone();

    assert_eq!(p.get(&plan_path, &c.priya).0, 404, "preview itself does not share");
    assert_eq!(p.get(&plan_path, &c.outsider).0, 404);
    assert_eq!(p.post(&decide_path, &c.priya, recommendation.clone()).0, 404);
    assert_eq!(p.post(&plan_path, &c.outsider, input.clone()).0, 404);
    assert_eq!(p.post(&plan_path, &c.priya, json!({"planDigest":second_draft["planDigest"]})).0, 409);
    let sends = std::thread::scope(|s| {
        let a = s.spawn(|| p.ok(p.post(&plan_path, &c.priya, input.clone())));
        let b = s.spawn(|| p.ok(p.post(&plan_path, &c.priya, input.clone())));
        [a.join().unwrap(), b.join().unwrap()]
    });
    assert_eq!(sends.iter().filter(|r| r["repeated"] == false).count(), 1);
    assert_eq!(sends[0]["sharedAt"], sends[1]["sharedAt"]);
    assert_eq!(sends[0]["plan"], draft);
    assert_eq!(sends[0]["state"], "awaiting_decisions");
    assert_eq!(sends[0]["decisions"], json!([]), "rehearsal acknowledgment is not a pilot decision");
    let open = p.ok(p.get(&plan_path,&c.outsider));
    assert_eq!(open["plan"],draft);
    assert_eq!(open["yourRole"],"independentReviewer");
    assert_eq!(open["canDecide"],true);
    for other in [&c.rahul, &c.w.op] {
        assert_eq!(p.get(&plan_path, other).0, 404);
        assert_eq!(p.post(&decide_path, other, recommendation.clone()).0, 404);
    }
    assert_eq!(p.ok(p.post(&decide_path, &c.priya, recommendation.clone()))["state"], "awaiting_decisions");
    assert_eq!(p.post(&decide_path, &c.priya, hold.clone()).0, 409, "one exact choice per actor");
    let held = p.ok(p.post(&decide_path, &c.outsider, hold.clone()));
    assert_eq!(held["state"], "hold");
    assert_eq!(held["decisions"].as_array().unwrap().len(), 2);
    assert_eq!(held["executionAuthorized"], false);
    assert_eq!(p.ok(p.post(&decide_path, &c.outsider, hold))["repeated"], true);
    assert_eq!(p.post(&decide_path, &c.outsider, recommendation).0, 409);

    let second_plan = format!("{second}/pilot-plan");
    p.ok(p.post(&second_plan, &c.priya, json!({"planDigest":second_draft["planDigest"]})));
    let second_choice = json!({"planDigest":second_draft["planDigest"],"choice":"recommend"});
    let second_decide = format!("{second}/pilot-plan-decision");
    p.ok(p.post(&second_decide, &c.priya, second_choice.clone()));
    let both = p.ok(p.post(&second_decide, &c.outsider, second_choice));
    assert_eq!(both["state"], "both_recommend");
    assert_eq!(both["executionAuthorized"], false);
    assert_eq!(p.ok(p.get(&plan_path, &c.priya))["state"], "hold");

    let stale_plan = format!("{stale}/pilot-plan");
    p.ok(p.post(&stale_plan, &c.priya, json!({"planDigest":stale_draft["planDigest"]})));
    assert_eq!(p.ok(p.get(&gateway, &c.w.op))["gateway"], config);
    assert_eq!(p.ok(p.get(&format!("/workspaces/{}/work-orders", c.w.support), &c.outsider))["sent"], json!([]));

    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&plan_path, &c.priya))["decisions"], held["decisions"]);
    assert_eq!(p.ok(p.get(&second_plan, &c.outsider))["decisions"], both["decisions"]);
    p.ok(p.put(&format!("{root}/{id}"), &c.priya,
        json!({"expectedRevision":1,"listing":spec(&c.w.support,"Changed service")})));
    let historical = p.ok(p.get(&stale_plan, &c.outsider));
    assert_eq!(historical["current"], false);
    assert_eq!(historical["canDecide"], false);
    assert_eq!(p.post(&format!("{stale}/pilot-plan-decision"), &c.outsider,
        json!({"planDigest":stale_draft["planDigest"],"choice":"recommend"})).0, 409);
    assert_eq!(p.post(&format!("{not_shared}/pilot-plan"), &c.priya,
        json!({"planDigest":not_shared_draft["planDigest"]})).0, 409);
    p.ok(p.delete(&format!("/workspaces/{}/members/{reviewer}", c.w.support), &c.w.op));
    assert_eq!(p.get(&plan_path, &c.outsider).0, 404);
    assert_eq!(p.ok(p.get(&plan_path, &c.priya))["state"], "hold");
    drop(p);
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM service_pilot_plans", [], |r| r.get::<_, i64>(0)).unwrap(), 3);
    assert_eq!(db.query_row("SELECT count(*) FROM service_pilot_plan_decisions", [], |r| r.get::<_, i64>(0)).unwrap(), 4);
    assert!(db.execute("UPDATE service_pilot_plans SET shared_at=0", []).is_err());
    assert!(db.execute("UPDATE service_pilot_plan_decisions SET recorded_at=0", []).is_err());
}
