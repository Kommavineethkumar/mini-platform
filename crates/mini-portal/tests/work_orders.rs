//! Cross-team work orders (Prompt 51): one team asks another for a piece of work without either joining the
//! other's workspace. Covers the request, clarification, acceptance with an accountable person and Agent,
//! decline, the result linked back to the order, duplicate submission, two leads deciding at once,
//! withdrawal before acceptance, loss of requester access, and what each side can and cannot see.

mod common;
use common::*;
use serde_json::{json, Value};

/// Engineering (requesting) comes from `crew`: priya is its workspace admin, rahul a member, lena a guest.
/// Support (receiving) gets two leads and a member here; olga (`crew.outsider`) is already a member of it.
struct Teams {
    c: Crew,
    /// Workspace admin of Support.
    sam: String,
    /// Support's named lead (an ordinary member otherwise).
    tara: String,
    /// Member of Support.
    omar: String,
    omar_id: String,
    /// In the organization, in neither team.
    nadia: String,
}

fn teams(p: &TestPortal) -> Teams {
    let c = crew(p);
    let (op, org, sup) = (c.w.op.clone(), c.w.org.clone(), c.w.support.clone());
    let (sam, sam_id) = p.join(&op, &org, "sam@acme.test", "member", &[&sup]);
    p.ok(p.post(&format!("/workspaces/{sup}/members"), &op, json!({"userId": sam_id, "role": "admin"})));
    let (tara, tara_id) = p.join(&op, &org, "tara@acme.test", "member", &[&sup]);
    p.ok(p.patch(&format!("/workspaces/{sup}"), &op, json!({"leadUserId": tara_id})));
    let (omar, omar_id) = p.join(&op, &org, "omar@acme.test", "member", &[&sup]);
    let (nadia, _) = p.join(&op, &org, "nadia@acme.test", "member", &[]);
    Teams { c, sam, tara, omar, omar_id, nadia }
}

fn orders(ws: &str) -> String {
    format!("/workspaces/{ws}/work-orders")
}

fn order(id: &str) -> String {
    format!("/work-orders/{id}")
}

fn step(id: &str, step: &str) -> String {
    format!("/work-orders/{id}/{step}")
}

fn request(to: &str) -> Value {
    json!({
        "to": to,
        "objective": "Confirm the refund wording for the 1.4 release notes",
        "acceptance": "Support signs off the final paragraph",
        "links": [{"label": "Draft notes", "url": "https://docs.acme.test/release-1.4"}],
    })
}

/// Rahul (Engineering) sends the standard request to Support; returns the order's id.
fn submit(p: &TestPortal, t: &Teams) -> String {
    let v = p.ok(p.post(&orders(&t.c.w.eng), &t.c.rahul, request(&t.c.w.support)));
    assert_eq!(v["duplicate"], json!(false));
    v["order"]["id"].as_str().unwrap().to_string()
}

fn status(p: &TestPortal, id: &str, token: &str) -> String {
    p.ok(p.get(&order(id), token))["order"]["status"].as_str().unwrap().to_string()
}

fn actions(v: &Value) -> Vec<&str> {
    v["history"].as_array().unwrap().iter().map(|e| e["action"].as_str().unwrap()).collect()
}

#[test]
fn a_request_is_clarified_accepted_and_delivered_back_to_the_original_order() {
    let p = start();
    let t = teams(&p);
    let (eng, sup) = (t.c.w.eng.clone(), t.c.w.support.clone());

    // The requesting team can address another team by name and nothing more.
    let listed = p.ok(p.get(&orders(&eng), &t.c.rahul));
    assert_eq!(listed["teams"], json!([{"id": sup, "name": "Support"}]));

    let sent = p.ok(p.post(&orders(&eng), &t.c.rahul, request(&sup)));
    let o = &sent["order"];
    let id = o["id"].as_str().unwrap().to_string();
    assert_eq!((o["status"].as_str(), o["side"].as_str()), (Some("submitted"), Some("requesting")));
    assert_eq!((o["from"]["name"].as_str(), o["to"]["name"].as_str()), (Some("Engineering"), Some("Support")));
    assert_eq!(o["links"][0]["url"], json!("https://docs.acme.test/release-1.4"));
    assert_eq!(o["can"], json!({"withdraw": true, "answer": false, "decide": false, "deliver": false}));

    // It lands in the receiving team's list, and only a lead of that team may decide it.
    let inbox = p.ok(p.get(&orders(&sup), &t.omar));
    assert_eq!(inbox["received"][0]["id"], json!(id));
    assert_eq!(inbox["received"][0]["side"], json!("receiving"));
    assert_eq!(inbox["sent"], json!([]));
    assert_eq!(inbox["received"][0]["can"]["decide"], json!(false));
    assert_eq!(p.post(&step(&id, "accept"), &t.omar, json!({})).0, 403, "a member is not a lead");
    assert_eq!(p.post(&step(&id, "accept"), &t.c.rahul, json!({})).0, 403, "the requester cannot accept their own order");

    // A lead asks a question; the requesting team answers and the order is open again.
    assert_eq!(p.post(&step(&id, "clarify"), &t.tara, json!({})).0, 400, "a question needs its text");
    let asked = p.ok(p.post(&step(&id, "clarify"), &t.tara, json!({"note": "Which plans does the wording cover?"})));
    assert_eq!(asked["order"]["status"], json!("clarifying"));
    assert_eq!(p.post(&step(&id, "answer"), &t.omar, json!({"note": "All of them"})).0, 403, "the receiving team does not answer itself");
    let seen = p.ok(p.get(&order(&id), &t.c.priya));
    assert_eq!(seen["order"]["can"]["answer"], json!(true));
    let answered = p.ok(p.post(&step(&id, "answer"), &t.c.priya, json!({"note": "Monthly and annual"})));
    assert_eq!(answered["order"]["status"], json!("submitted"));
    assert_eq!(p.post(&step(&id, "answer"), &t.c.priya, json!({"note": "again"})).0, 409, "nothing is being asked now");

    // Accepting names an accountable person; someone outside the receiving team cannot be it.
    let r = p.post(&step(&id, "accept"), &t.sam, json!({"owner": t.c.rahul_id}));
    assert_eq!(r.0, 400, "{}", r.1);
    let accepted = p.ok(p.post(&step(&id, "accept"), &t.sam, json!({"owner": t.omar_id, "note": "Omar has the context"})));
    let o = &accepted["order"];
    assert_eq!((o["status"].as_str(), o["owner"]["name"].as_str(), o["decidedBy"]["name"].as_str()), (Some("accepted"), Some("omar"), Some("sam")));
    assert_eq!(o["agent"], Value::Null);

    // Only the accountable person or a lead delivers, with a summary and the links they choose to show.
    assert_eq!(p.post(&step(&id, "deliver"), &t.c.outsider, json!({"summary": "done"})).0, 403);
    assert_eq!(p.post(&step(&id, "deliver"), &t.c.rahul, json!({"summary": "done"})).0, 403);
    assert_eq!(p.post(&step(&id, "deliver"), &t.omar, json!({})).0, 400, "a delivery says what was done");
    let done = p.ok(p.post(
        &step(&id, "deliver"),
        &t.omar,
        json!({"summary": "Wording approved with one edit", "links": [{"label": "Approved paragraph", "url": "https://docs.acme.test/refunds#final"}]}),
    ));
    assert_eq!(done["order"]["status"], json!("delivered"));
    let again = p.ok(p.post(&step(&id, "deliver"), &t.omar, json!({"summary": "Wording approved with one edit"})));
    assert_eq!(again["repeated"], json!(true), "a retried delivery is the same delivery");

    // The requester reads the result on the order they sent, with the whole trail.
    let back = p.ok(p.get(&order(&id), &t.c.rahul));
    let o = &back["order"];
    assert_eq!(o["result"]["summary"], json!("Wording approved with one edit"));
    assert_eq!(o["result"]["links"][0]["label"], json!("Approved paragraph"));
    assert_eq!(actions(o), ["submit", "clarify", "answer", "accept", "deliver"]);
    assert_eq!(o["history"][1]["note"], json!("Which plans does the wording cover?"));
    assert_eq!(o["can"], json!({"withdraw": false, "answer": false, "decide": false, "deliver": false}));
    assert_eq!(p.ok(p.get(&orders(&eng), &t.c.priya))["sent"][0]["status"], json!("delivered"));
    assert_eq!(p.post(&step(&id, "withdraw"), &t.c.rahul, json!({})).0, 409, "delivered work cannot be withdrawn");
}

#[test]
fn neither_team_gains_a_way_into_the_other_workspace() {
    let p = start();
    let t = teams(&p);
    let (eng, sup) = (t.c.w.eng.clone(), t.c.w.support.clone());
    let id = submit(&p, &t);
    p.ok(p.post(&step(&id, "accept"), &t.sam, json!({})));

    // Someone on neither team is told the order does not exist, and either team's list is hidden from them the
    // way the workspace itself is.
    assert_eq!(p.get(&order(&id), &t.nadia).0, 404);
    assert_eq!(p.post(&step(&id, "withdraw"), &t.nadia, json!({})).0, 404);
    assert_eq!(p.get(&orders(&eng), &t.nadia).0, 404);
    assert_eq!(p.get(&orders(&sup), &t.nadia).0, 404);
    assert_eq!(p.get(&order(&id), "").0, 401);

    // The order is not membership: each side still cannot see the other's workspace, nor its other orders.
    assert_eq!(p.get(&format!("/workspaces/{sup}/projects"), &t.c.rahul).0, 404);
    assert_eq!(p.get(&format!("/workspaces/{eng}/projects"), &t.sam).0, 404);
    assert_eq!(p.get(&orders(&sup), &t.c.rahul).0, 404);
    assert_eq!(p.get(&orders(&eng), &t.sam).0, 404);

    // A guest can read their team's orders but not send one, and is offered no teams to address.
    let guest = p.ok(p.get(&orders(&eng), &t.c.lena));
    assert_eq!((guest["sent"].as_array().unwrap().len(), &guest["teams"]), (1, &json!([])));
    assert_eq!(p.post(&orders(&eng), &t.c.lena, request(&sup)).0, 403);
    // Nobody sends on behalf of a team they are not on, and no order was created by trying.
    assert_eq!(p.post(&orders(&eng), &t.sam, request(&sup)).0, 404);
    assert_eq!(p.ok(p.get(&orders(&sup), &t.sam))["received"].as_array().unwrap().len(), 1);
}

#[test]
fn an_order_is_checked_before_it_crosses_teams() {
    let p = start();
    let t = teams(&p);
    let (eng, sup) = (t.c.w.eng.clone(), t.c.w.support.clone());
    let send = |patch: Value| {
        let mut body = request(&sup);
        body.as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
        p.post(&orders(&eng), &t.c.rahul, body)
    };

    assert_eq!(send(json!({"to": eng})).0, 400, "a team does not order from itself");
    assert_eq!(send(json!({"to": "ws_nope"})).0, 404);
    assert_eq!(send(json!({"objective": "   "})).0, 400);
    assert_eq!(send(json!({"acceptance": ""})).0, 400);
    assert_eq!(send(json!({"links": [{"label": "Notes", "url": "file:///etc/passwd"}]})).0, 400, "links are web addresses");
    assert_eq!(send(json!({"key": "k".repeat(121)})).0, 400);

    // Credentials are refused rather than carried to another team.
    let secret = "sk-proj-AbCd1234EfGh5678IjKl9012";
    for patch in [
        json!({"objective": format!("Use {secret} to check")}),
        json!({"acceptance": format!("Works with {secret}")}),
        json!({"links": [{"label": "Run", "url": format!("https://ci.acme.test/run?token={secret}")}]}),
    ] {
        let r = send(patch);
        assert_eq!(r.0, 400, "{}", r.1);
        assert!(!r.1.to_string().contains(secret), "the refusal does not echo the secret");
    }
    assert_eq!(p.ok(p.get(&orders(&eng), &t.c.rahul))["sent"], json!([]), "nothing was stored");

    let id = submit(&p, &t);
    p.ok(p.post(&step(&id, "accept"), &t.sam, json!({})));
    let r = p.post(&step(&id, "deliver"), &t.sam, json!({"summary": format!("Done, token {secret}")}));
    assert_eq!(r.0, 400, "{}", r.1);
    assert_eq!(status(&p, &id, &t.sam), "accepted", "a refused delivery leaves the order as it was");
    assert_eq!(p.post(&step(&id, "approve"), &t.sam, json!({})).0, 404, "unknown steps do not exist");
}

#[test]
fn sending_the_same_request_twice_creates_one_order() {
    let p = start();
    let t = teams(&p);
    let (eng, sup) = (t.c.w.eng.clone(), t.c.w.support.clone());
    let keyed = |key: &str, objective: &str| {
        let mut body = request(&sup);
        body["key"] = json!(key);
        body["objective"] = json!(objective);
        p.post(&orders(&eng), &t.c.rahul, body)
    };

    // With the requester's own key: a retry returns the first order, even after it was decided.
    let first = p.ok(keyed("refund-wording", "Confirm the refund wording"));
    let id = first["order"]["id"].as_str().unwrap().to_string();
    assert_eq!(first["duplicate"], json!(false));
    let retry = p.ok(keyed("refund-wording", "Confirm the refund wording"));
    assert_eq!((retry["duplicate"].as_bool(), retry["order"]["id"].as_str()), (Some(true), Some(id.as_str())));
    p.ok(p.post(&step(&id, "decline"), &t.sam, json!({"note": "Legal owns this wording"})));
    let late = p.ok(keyed("refund-wording", "Confirm the refund wording"));
    assert_eq!((late["duplicate"].as_bool(), late["order"]["status"].as_str()), (Some(true), Some("declined")));
    // The same key on a different request is a mistake, not a retry.
    assert_eq!(keyed("refund-wording", "Something else entirely").0, 409);

    // Without a key: the same open request from the same person is the same order.
    let a = submit(&p, &t);
    let b = p.ok(p.post(&orders(&eng), &t.c.rahul, request(&sup)));
    assert_eq!((b["duplicate"].as_bool(), b["order"]["id"].as_str()), (Some(true), Some(a.as_str())));
    // A colleague asking for the same thing is their own request.
    let c = p.ok(p.post(&orders(&eng), &t.c.priya, request(&sup)));
    assert_eq!(c["duplicate"], json!(false));
    // Once the first is settled, asking again is a new order.
    p.ok(p.post(&step(&a, "withdraw"), &t.c.rahul, json!({})));
    let d = p.ok(p.post(&orders(&eng), &t.c.rahul, request(&sup)));
    assert_eq!(d["duplicate"], json!(false));
    assert_ne!(d["order"]["id"].as_str(), Some(a.as_str()));

    assert_eq!(p.ok(p.get(&orders(&eng), &t.c.rahul))["sent"].as_array().unwrap().len(), 4);
    assert_eq!(p.ok(p.get(&orders(&sup), &t.sam))["received"].as_array().unwrap().len(), 4);
}

#[test]
fn two_leads_deciding_at_once_leaves_one_decision() {
    let p = start();
    let t = teams(&p);

    // Both leads accept at the same moment: one decision stands, the other lead is told who got there.
    let id = submit(&p, &t);
    let url = step(&id, "accept");
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| p.post(&url, &t.sam, json!({})));
        let b = s.spawn(|| p.post(&url, &t.tara, json!({})));
        (a.join().unwrap(), b.join().unwrap())
    });
    let mut codes = [a.0, b.0];
    codes.sort_unstable();
    assert_eq!(codes, [200, 409], "{} / {}", a.1, b.1);
    let (winner, loser, winner_name) = if a.0 == 200 { (&t.sam, &t.tara, "sam") } else { (&t.tara, &t.sam, "tara") };
    let o = p.ok(p.get(&order(&id), &t.c.rahul))["order"].clone();
    assert_eq!((o["status"].as_str(), o["decidedBy"]["name"].as_str(), o["owner"]["name"].as_str()), (Some("accepted"), Some(winner_name), Some(winner_name)));
    assert_eq!(actions(&o), ["submit", "accept"], "one acceptance in the trail");

    // The winner's retry is the same acceptance; the other lead cannot overturn it either way.
    let retry = p.ok(p.post(&url, winner, json!({})));
    assert_eq!(retry["repeated"], json!(true));
    assert_eq!(p.post(&url, loser, json!({})).0, 409);
    assert_eq!(p.post(&step(&id, "decline"), loser, json!({"note": "No capacity"})).0, 409);
    assert_eq!(p.post(&step(&id, "clarify"), loser, json!({"note": "Which plans?"})).0, 409);
    assert_eq!(actions(&p.ok(p.get(&order(&id), &t.sam))["order"]), ["submit", "accept"]);

    // One lead accepting while the other declines: still exactly one outcome.
    let id = submit(&p, &t);
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| p.post(&step(&id, "accept"), &t.sam, json!({})));
        let b = s.spawn(|| p.post(&step(&id, "decline"), &t.tara, json!({"note": "No capacity this sprint"})));
        (a.join().unwrap(), b.join().unwrap())
    });
    let mut codes = [a.0, b.0];
    codes.sort_unstable();
    assert_eq!(codes, [200, 409], "{} / {}", a.1, b.1);
    let expected = if a.0 == 200 { "accepted" } else { "declined" };
    let o = p.ok(p.get(&order(&id), &t.c.rahul))["order"].clone();
    assert_eq!(o["status"], json!(expected));
    assert_eq!(o["history"].as_array().unwrap().len(), 2);
}

#[test]
fn a_decline_carries_its_reason_and_closes_the_order() {
    let p = start();
    let t = teams(&p);
    let id = submit(&p, &t);

    assert_eq!(p.post(&step(&id, "decline"), &t.tara, json!({"note": "  "})).0, 400, "a decline says why");
    assert_eq!(status(&p, &id, &t.tara), "submitted");
    let v = p.ok(p.post(&step(&id, "decline"), &t.tara, json!({"note": "Legal owns this wording"})));
    assert_eq!((v["order"]["status"].as_str(), v["order"]["decidedBy"]["name"].as_str()), (Some("declined"), Some("tara")));
    assert_eq!(p.ok(p.post(&step(&id, "decline"), &t.tara, json!({"note": "Legal owns this wording"})))["repeated"], json!(true));

    let o = p.ok(p.get(&order(&id), &t.c.rahul))["order"].clone();
    assert_eq!(o["history"][1]["note"], json!("Legal owns this wording"));
    assert_eq!(o["owner"], Value::Null);
    for (who, s) in [(&t.sam, "accept"), (&t.sam, "deliver"), (&t.c.rahul, "withdraw")] {
        assert_eq!(p.post(&step(&id, s), who, json!({"summary": "x"})).0, 409, "{s} after a decline");
    }
}

#[test]
fn a_request_can_be_withdrawn_until_it_is_accepted() {
    let p = start();
    let t = teams(&p);

    // Before acceptance: the requester takes it back, and the receiving team can no longer act on it.
    let id = submit(&p, &t);
    assert_eq!(p.post(&step(&id, "withdraw"), &t.sam, json!({})).0, 403, "the receiving team declines instead");
    let v = p.ok(p.post(&step(&id, "withdraw"), &t.c.rahul, json!({"note": "Handled in-house"})));
    assert_eq!(v["order"]["status"], json!("withdrawn"));
    assert_eq!(p.ok(p.post(&step(&id, "withdraw"), &t.c.rahul, json!({})))["repeated"], json!(true));
    let r = p.post(&step(&id, "accept"), &t.sam, json!({}));
    assert_eq!(r.0, 409, "{}", r.1);
    assert_eq!(p.post(&step(&id, "clarify"), &t.sam, json!({"note": "Still needed?"})).0, 409);
    assert_eq!(p.ok(p.get(&orders(&t.c.w.support), &t.sam))["received"][0]["status"], json!("withdrawn"));

    // While a question is open it can still be withdrawn; a colleague who is neither requester nor lead cannot.
    let id = submit(&p, &t);
    p.ok(p.post(&step(&id, "clarify"), &t.sam, json!({"note": "Which plans?"})));
    let (maya, _) = p.join(&t.c.w.op, &t.c.w.org, "maya@acme.test", "member", &[&t.c.w.eng]);
    assert_eq!(p.post(&step(&id, "withdraw"), &maya, json!({})).0, 403, "not the requester, not a lead");
    p.ok(p.post(&step(&id, "withdraw"), &t.c.rahul, json!({})));
    assert_eq!(p.post(&step(&id, "answer"), &t.c.rahul, json!({"note": "All"})).0, 409);

    // Once accepted the work is in the receiving team's hands: nobody on the requesting side can take it back,
    // and it is still delivered.
    let id = submit(&p, &t);
    p.ok(p.post(&step(&id, "accept"), &t.sam, json!({})));
    assert_eq!(p.ok(p.get(&order(&id), &t.c.priya))["order"]["can"]["withdraw"], json!(false));
    assert_eq!(p.post(&step(&id, "withdraw"), &t.c.rahul, json!({"note": "Release slipped"})).0, 409);
    assert_eq!(p.post(&step(&id, "withdraw"), &t.c.priya, json!({"note": "Release slipped"})).0, 409);
    p.ok(p.post(&step(&id, "deliver"), &t.sam, json!({"summary": "Wording approved"})));
    assert_eq!(status(&p, &id, &t.c.rahul), "delivered");
}

#[test]
fn a_requester_who_leaves_the_team_loses_the_order_and_the_team_keeps_it() {
    let p = start();
    let t = teams(&p);
    let (eng, sup) = (t.c.w.eng.clone(), t.c.w.support.clone());
    let id = submit(&p, &t);
    let waiting = submit_as(&p, &t, &t.c.rahul, "Second request");

    p.ok(p.delete(&format!("/workspaces/{eng}/members/{}", t.c.rahul_id), &t.c.w.op));

    // The order was the team's, not the person's: rahul can no longer read, answer or withdraw it.
    assert_eq!(p.get(&order(&id), &t.c.rahul).0, 404);
    assert_eq!(p.post(&step(&id, "withdraw"), &t.c.rahul, json!({})).0, 404);
    assert_eq!(p.get(&orders(&eng), &t.c.rahul).0, 404);

    // Both teams still see who asked, and the work carries on between them.
    let o = p.ok(p.get(&order(&id), &t.sam))["order"].clone();
    assert_eq!((o["status"].as_str(), o["requestedBy"]["name"].as_str()), (Some("submitted"), Some("rahul")));
    p.ok(p.post(&step(&id, "clarify"), &t.sam, json!({"note": "Which plans?"})));
    p.ok(p.post(&step(&id, "answer"), &t.c.priya, json!({"note": "Monthly and annual"})));
    p.ok(p.post(&step(&id, "accept"), &t.sam, json!({"owner": t.omar_id})));
    p.ok(p.post(&step(&id, "deliver"), &t.omar, json!({"summary": "Signed off"})));
    assert_eq!(p.ok(p.get(&order(&id), &t.c.priya))["order"]["result"]["summary"], json!("Signed off"));

    // The requesting team's lead can take the other one back on the departed requester's behalf.
    assert_eq!(p.ok(p.get(&order(&waiting), &t.c.priya))["order"]["can"]["withdraw"], json!(true));
    p.ok(p.post(&step(&waiting, "withdraw"), &t.c.priya, json!({"note": "Requester moved teams"})));

    // The accountable person leaving the receiving team stops being able to deliver; a lead still can.
    let id = submit_as(&p, &t, &t.c.priya, "Third request");
    p.ok(p.post(&step(&id, "accept"), &t.sam, json!({"owner": t.omar_id})));
    p.ok(p.delete(&format!("/workspaces/{sup}/members/{}", t.omar_id), &t.c.w.op));
    assert_eq!(p.post(&step(&id, "deliver"), &t.omar, json!({"summary": "Done"})).0, 404);
    p.ok(p.post(&step(&id, "deliver"), &t.tara, json!({"summary": "Finished by the lead"})));
}

fn submit_as(p: &TestPortal, t: &Teams, token: &str, objective: &str) -> String {
    let mut body = request(&t.c.w.support);
    body["objective"] = json!(objective);
    p.ok(p.post(&orders(&t.c.w.eng), token, body))["order"]["id"].as_str().unwrap().to_string()
}

#[test]
fn the_accepting_lead_can_name_a_registered_agent_for_the_work() {
    let p = start();
    let t = teams(&p);
    let (org, eng, sup) = (t.c.w.org.clone(), t.c.w.eng.clone(), t.c.w.support.clone());
    let bot = |name: &str, ws: Option<&str>| {
        let body = json!({"name": name, "role": "Reviews wording", "instructions": "Check the text against policy.", "workspaceId": ws});
        p.ok(p.post(&format!("/orgs/{org}/bots"), &t.c.w.op, body))["bot"]["id"].as_str().unwrap().to_string()
    };
    let shared = bot("Policy Checker", None);
    let support_only = bot("Support Desk", Some(&sup));
    let engineering_only = bot("Build Helper", Some(&eng));
    let id = submit(&p, &t);

    // An Agent that is not registered for the receiving team cannot be put on its work.
    for bad in [engineering_only.as_str(), "bot_nope"] {
        let r = p.post(&step(&id, "accept"), &t.sam, json!({"owner": t.omar_id, "bot": bad}));
        assert_eq!(r.0, 400, "{}", r.1);
    }
    assert_eq!(status(&p, &id, &t.sam), "submitted");

    // The receiving team's own Agent is named to that team, and only marked as present to the requester.
    let v = p.ok(p.post(&step(&id, "accept"), &t.sam, json!({"owner": t.omar_id, "bot": support_only})));
    assert_eq!(v["order"]["agent"], json!({"id": support_only, "name": "Support Desk"}));
    let theirs = p.ok(p.get(&order(&id), &t.c.rahul))["order"].clone();
    assert_eq!(theirs["agent"], json!({"private": true}));
    assert_eq!(theirs["owner"]["name"], json!("omar"), "a person stays accountable either way");
    assert!(!theirs.to_string().contains("Support Desk"));

    // An organization-wide Agent is one both teams already know by name.
    let id = submit_as(&p, &t, &t.c.rahul, "Check the pricing page");
    p.ok(p.post(&step(&id, "accept"), &t.tara, json!({"bot": shared})));
    let theirs = p.ok(p.get(&order(&id), &t.c.rahul))["order"].clone();
    assert_eq!(theirs["agent"], json!({"id": shared, "name": "Policy Checker"}));
    assert_eq!(theirs["owner"]["name"], json!("tara"), "the accepting lead is accountable when nobody is named");
}

#[test]
fn every_step_is_recorded_for_the_organization() {
    let p = start();
    let t = teams(&p);
    let id = submit(&p, &t);
    p.ok(p.post(&orders(&t.c.w.eng), &t.c.rahul, request(&t.c.w.support)));
    p.ok(p.post(&step(&id, "clarify"), &t.sam, json!({"note": "Which plans?"})));
    p.ok(p.post(&step(&id, "answer"), &t.c.rahul, json!({"note": "All"})));
    p.ok(p.post(&step(&id, "accept"), &t.sam, json!({})));
    p.ok(p.post(&step(&id, "accept"), &t.sam, json!({})));
    p.ok(p.post(&step(&id, "deliver"), &t.sam, json!({"summary": "Done"})));

    let a = p.ok(p.get(&format!("/orgs/{}/audit?action=work_order&limit=100", t.c.w.org), &t.c.w.op));
    let mut seen: Vec<&str> = a["audit"].as_array().unwrap().iter().map(|r| r["action"].as_str().unwrap()).collect();
    seen.sort_unstable();
    assert_eq!(
        seen,
        ["work_order.accept", "work_order.answer", "work_order.clarify", "work_order.deliver", "work_order.submit"],
        "retries and duplicates leave no second record"
    );
    let row = a["audit"].as_array().unwrap().iter().find(|r| r["action"] == "work_order.submit").unwrap();
    assert_eq!((row["targetKind"].as_str(), row["targetId"].as_str()), (Some("work_order"), Some(id.as_str())));
}
