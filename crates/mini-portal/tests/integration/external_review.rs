//! Prompt 39: one external pull request brought into a Mini project as a linked review, against the in-process provider
//! simulator. Duplicate delivery, a delayed older update, permission loss, a provider outage and disconnecting the source.

use crate::common;
use common::*;
use mini_portal::service::external_review::{ReviewSimulator, SimMode};
use serde_json::{json, Value};
use std::sync::Arc;

const SCOPE: &str = "acme/widgets";

struct Fx {
    p: TestPortal,
    c: Crew,
    sim: Arc<ReviewSimulator>,
    source: String,
    secret: String,
}

fn item(updated_at: i64, title: &str, state: &str) -> Value {
    json!({
        "kind": "pull_request", "number": 42, "title": title, "url": "https://sim.local/acme/widgets/pull/42",
        "state": state, "author": "dee", "updatedAt": updated_at,
        // Outside the selected scope: never stored, never shown.
        "body": "PRIVATE-BODY", "comments": [{"body": "PRIVATE-COMMENT"}], "attachments": [{"name": "PRIVATE-ATTACHMENT"}],
        "reviewers": ["PRIVATE-REVIEWER"]
    })
}

fn fx() -> Fx {
    let p = start();
    let c = crew(&p);
    let sim = Arc::new(ReviewSimulator::new());
    p.portal.as_ref().unwrap().state().set_review_provider(Some(sim.clone()));
    sim.put(SCOPE, item(1_000, "Add widget export", "open"));
    let r = p.ok(p.post(&format!("/projects/{}/review-sources", c.w.project), &c.w.op, json!({"provider": "simulator", "scope": SCOPE})));
    assert_eq!(r["created"], true);
    let source = r["source"]["id"].as_str().unwrap().to_string();
    let secret = r["secret"].as_str().unwrap().to_string();
    Fx { p, c, sim, source, secret }
}

impl Fx {
    fn link(&self) -> Value {
        self.p.ok(self.p.post(
            &format!("/projects/{}/review-links", self.c.w.project),
            &self.c.priya,
            json!({"sourceId": self.source, "kind": "pull_request", "number": 42, "reviewer": self.c.rahul_id}),
        ))
    }
    fn deliver_with(&self, secret: &str, delivery: &str, body: &Value) -> (u16, Value) {
        let raw = serde_json::to_vec(body).unwrap();
        let sig = format!("sha256={}", mini_portal::crypto::hmac_sha256(secret.as_bytes(), &raw));
        let res = self
            .p
            .agent
            .post(&format!("{}/review-hooks/{}", self.p.base, self.source))
            .header("Content-Type", "application/json")
            .header("X-Mini-Signature", &sig)
            .header("X-Mini-Delivery", delivery)
            .send(&raw[..])
            .expect("request");
        let status = res.status().as_u16();
        let bytes = res.into_body().read_to_vec().unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }
    fn deliver(&self, delivery: &str, body: &Value) -> (u16, Value) {
        self.deliver_with(&self.secret, delivery, body)
    }
    fn links(&self) -> Value {
        self.p.ok(self.p.get(&format!("/projects/{}/review-links", self.c.w.project), &self.c.rahul))
    }
    fn view(&self) -> Value {
        self.links()["links"][0].clone()
    }
    fn refresh(&self, link: &str) -> Value {
        self.p.ok(self.p.post(&format!("/review-links/{link}/refresh"), &self.c.rahul, json!({})))["link"].clone()
    }
    fn inbox_row(&self, task: &str) -> Value {
        let n = self.p.ok(self.p.get(&format!("/orgs/{}/notifications", self.c.w.org), &self.c.rahul));
        n["notifications"].as_array().unwrap().iter().find(|r| r["taskId"] == task).cloned().unwrap_or(Value::Null)
    }
    fn board(&self) -> Value {
        self.p.ok(self.p.get(&format!("/projects/{}/board", self.c.w.project), &self.c.rahul))
    }
}

fn updated(at: i64, title: &str, state: &str) -> Value {
    json!({"event": "item.updated", "item": item(at, title, state)})
}

#[test]
fn a_linked_review_reaches_the_reviewers_inbox_once_with_its_source_and_mirror() {
    let f = fx();
    let first = f.link();
    assert_eq!(first["created"], true);
    let link = first["link"].clone();
    let task = link["taskId"].as_str().unwrap().to_string();
    assert_eq!(link["state"], "current");
    assert_eq!(link["item"]["url"], "https://sim.local/acme/widgets/pull/42");
    assert_eq!(link["source"]["scope"], SCOPE);
    assert_eq!(link["mirrored"], json!(["kind", "number", "title", "url", "state", "author", "updatedAt"]));
    assert!(link["miniOwned"].as_array().unwrap().contains(&json!("assignee")));
    assert_eq!(first["task"]["column"], "review");
    assert_eq!(first["task"]["assignee"], format!("user:{}", f.c.rahul_id));

    // Linking the same item again (anyone, any time) is the same review.
    let again = f.link();
    assert_eq!((again["created"].clone(), again["link"]["id"].clone()), (json!(false), link["id"].clone()));
    assert_eq!(f.board()["tasks"].as_array().unwrap().len(), 1);

    // The reviewer's inbox row is the existing task_assigned one, carrying the external review.
    let row = f.inbox_row(&task);
    assert_eq!(row["kind"], "task_assigned");
    assert_eq!(row["externalReview"]["item"]["url"], "https://sim.local/acme/widgets/pull/42");
    assert_eq!(row["externalReview"]["state"], "current");
    assert!(row["externalReview"]["lastSyncedAt"].as_i64().unwrap() > 0);

    // Nothing outside the mirrored fields was kept: not in the link, the inbox, the board or the audit.
    let audit = f.p.ok(f.p.get(&format!("/orgs/{}/audit?limit=500", f.c.w.org), &f.c.w.op));
    for blob in [f.links(), row, f.board(), audit] {
        let s = blob.to_string();
        assert!(!s.contains("PRIVATE-"), "private provider data leaked: {s}");
    }
    // The secret is shown once, at connect, and never listed.
    assert!(!f.links().to_string().contains(&f.secret));
}

#[test]
fn deliveries_are_applied_once_in_order_and_never_touch_the_task() {
    let f = fx();
    let link = f.link()["link"].clone();
    let task = link["taskId"].as_str().unwrap().to_string();
    let task_title = f.p.ok(f.p.get(&format!("/tasks/{task}"), &f.c.rahul))["task"]["title"].clone();

    assert_eq!(f.deliver("d-1", &updated(2_000, "Add widget export (v2)", "open")), (200, json!({"outcome": "applied"})));
    assert_eq!(f.view()["item"]["title"], "Add widget export (v2)");

    // The same delivery again, even with other content, is recorded once and applied once.
    assert_eq!(f.deliver("d-1", &updated(9_000, "replayed", "closed")).1["outcome"], "duplicate");
    assert_eq!(f.view()["item"]["title"], "Add widget export (v2)");

    // A delayed older update arrives after a newer one: the mirror stays.
    assert_eq!(f.deliver("d-0", &updated(1_500, "stale title", "open")).1["outcome"], "older");
    let v = f.view();
    assert_eq!((v["item"]["title"].clone(), v["item"]["updatedAt"].clone()), (json!("Add widget export (v2)"), json!(2_000)));

    // Merged upstream: Mini shows it; the reviewer still moves the card.
    assert_eq!(f.deliver("d-2", &updated(3_000, "Add widget export (v2)", "merged")).1["outcome"], "applied");
    assert_eq!(f.view()["item"]["state"], "merged");
    let t = f.p.ok(f.p.get(&format!("/tasks/{task}"), &f.c.rahul))["task"].clone();
    assert_eq!((t["title"].clone(), t["column"].clone()), (task_title, json!("review")));

    // Deliveries never create reviews.
    let mut other = updated(4_000, "Unlinked", "open");
    other["item"]["number"] = json!(77);
    assert_eq!(f.deliver("d-3", &other).1["outcome"], "ignored");
    assert_eq!(f.board()["tasks"].as_array().unwrap().len(), 1);

    // A wrong signature or an unknown source is refused before anything is recorded.
    assert_eq!(f.deliver_with("not-the-secret", "d-4", &updated(5_000, "forged", "closed")).0, 401);
    assert_eq!(f.deliver("d-4", &updated(5_000, "Genuine", "open")).1["outcome"], "applied");
    let (st, _) = f.p.call("POST", "/review-hooks/rsrc_nope", None, Some(json!({})));
    assert_eq!(st, 401);
}

#[test]
fn an_outage_leaves_the_review_workable_and_shows_the_last_successful_update() {
    let f = fx();
    let link = f.link()["link"].clone();
    let (id, task) = (link["id"].as_str().unwrap().to_string(), link["taskId"].as_str().unwrap().to_string());
    let synced = link["lastSyncedAt"].clone();

    f.sim.set_mode(SimMode::Down);
    let stale = f.refresh(&id);
    assert_eq!(stale["state"], "stale");
    assert_eq!(stale["lastSyncedAt"], synced);
    assert!(stale["lastError"].as_str().unwrap().contains("did not answer"));
    assert_eq!(stale["item"]["title"], "Add widget export");
    assert_eq!(f.inbox_row(&task)["externalReview"]["state"], "stale");

    // Work goes on: comment and move the card while the provider is down.
    f.p.ok(f.p.post(&format!("/tasks/{task}/comments"), &f.c.rahul, json!({"body": "Looks good so far"})));
    f.p.ok(f.p.post(&format!("/tasks/{task}/move"), &f.c.rahul, json!({"column": "done"})));
    // Linking again during the outage is still the one review (no fetch is needed to know it).
    assert_eq!(f.link()["created"], false);

    f.sim.set_mode(SimMode::Up);
    f.sim.put(SCOPE, item(2_500, "Add widget export", "closed"));
    let back = f.refresh(&id);
    assert_eq!((back["state"].clone(), back["item"]["state"].clone(), back["lastError"].clone()), (json!("current"), json!("closed"), Value::Null));
    assert_eq!(f.board()["tasks"].as_array().unwrap().len(), 1);
    assert_eq!(f.p.ok(f.p.get(&format!("/tasks/{task}"), &f.c.rahul))["task"]["column"], "done");
}

#[test]
fn a_link_is_made_only_after_a_successful_read() {
    let f = fx();
    f.sim.set_mode(SimMode::Down);
    let body = json!({"sourceId": f.source, "number": 42, "reviewer": f.c.rahul_id});
    let (st, e) = f.p.post(&format!("/projects/{}/review-links", f.c.w.project), &f.c.priya, body.clone());
    assert_eq!((st, e["error"]["detail"]["code"].clone()), (502, json!("provider_unavailable")));
    assert!(f.board()["tasks"].as_array().unwrap().is_empty());

    f.sim.set_mode(SimMode::Up);
    let mut missing = body.clone();
    missing["number"] = json!(9);
    assert_eq!(f.p.post(&format!("/projects/{}/review-links", f.c.w.project), &f.c.priya, missing).0, 404);
    // A guest cannot create reviews; a teammate outside the project cannot see them.
    assert_eq!(f.p.post(&format!("/projects/{}/review-links", f.c.w.project), &f.c.lena, body).0, 403);
    assert_ne!(f.p.get(&format!("/projects/{}/review-links", f.c.w.project), &f.c.outsider).0, 200);
    // Only a project manager connects or disconnects.
    assert_eq!(f.p.post(&format!("/projects/{}/review-sources", f.c.w.project), &f.c.rahul, json!({"scope": "x/y"})).0, 403);
    assert_eq!(f.p.post(&format!("/projects/{}/review-sources", f.c.w.project), &f.c.w.op, json!({"provider": "github", "scope": "x/y"})).0, 400);
    assert_eq!(f.p.delete(&format!("/review-sources/{}", f.source), &f.c.rahul).0, 403);
}

#[test]
fn losing_permission_shows_no_access_until_a_read_succeeds_again() {
    let f = fx();
    let link = f.link()["link"].clone();
    let (id, task) = (link["id"].as_str().unwrap().to_string(), link["taskId"].as_str().unwrap().to_string());

    assert_eq!(f.deliver("r-1", &json!({"event": "access.revoked"})).1["outcome"], "no_access");
    assert_eq!(f.inbox_row(&task)["externalReview"]["state"], "no_access");
    // While access is withdrawn, item updates are not applied and new links are refused.
    assert_eq!(f.deliver("r-2", &updated(5_000, "after revoke", "open")).1["outcome"], "no_access");
    assert_eq!(f.view()["item"]["title"], "Add widget export");
    let mut other = json!({"sourceId": f.source, "number": 43, "reviewer": f.c.rahul_id});
    assert_eq!(f.p.post(&format!("/projects/{}/review-links", f.c.w.project), &f.c.priya, other.clone()).0, 403);

    // The provider still refuses: still no access, the review stays.
    f.sim.set_mode(SimMode::Forbidden);
    assert_eq!(f.refresh(&id)["state"], "no_access");
    // Access is back: one successful read restores the source.
    f.sim.set_mode(SimMode::Up);
    assert_eq!(f.refresh(&id)["state"], "current");
    assert_eq!(f.links()["sources"][0]["status"], "active");

    // A refusal while linking also records the loss.
    f.sim.set_mode(SimMode::Forbidden);
    other["number"] = json!(42);
    other["sourceId"] = json!(f.source);
    let mut fresh = other.clone();
    fresh["number"] = json!(44);
    assert_eq!(f.p.post(&format!("/projects/{}/review-links", f.c.w.project), &f.c.priya, fresh).0, 403);
    assert_eq!(f.links()["sources"][0]["status"], "no_access");
}

#[test]
fn disconnecting_keeps_the_review_refuses_deliveries_and_reconnecting_reuses_it() {
    let f = fx();
    let link = f.link()["link"].clone();
    let (id, task) = (link["id"].as_str().unwrap().to_string(), link["taskId"].as_str().unwrap().to_string());

    let d = f.p.ok(f.p.delete(&format!("/review-sources/{}", f.source), &f.c.w.op));
    assert_eq!(d["source"]["status"], "disconnected");
    assert_eq!(f.deliver("x-1", &updated(9_000, "after disconnect", "closed")).0, 410);
    let reads = f.sim.reads();
    let v = f.refresh(&id);
    assert_eq!((v["state"].clone(), v["item"]["title"].clone()), (json!("disconnected"), json!("Add widget export")));
    assert_eq!(f.sim.reads(), reads, "a disconnected source is never read");
    assert_eq!(f.inbox_row(&task)["externalReview"]["state"], "disconnected");
    f.p.ok(f.p.get(&format!("/tasks/{task}"), &f.c.rahul));

    // Reconnect: the same source, a new secret; the old secret no longer signs; the item is still the one review.
    let r = f.p.ok(f.p.post(&format!("/projects/{}/review-sources", f.c.w.project), &f.c.w.op, json!({"scope": SCOPE})));
    assert_eq!((r["source"]["id"].as_str().unwrap(), r["created"].clone()), (f.source.as_str(), json!(false)));
    let new_secret = r["secret"].as_str().unwrap().to_string();
    assert_ne!(new_secret, f.secret);
    assert_eq!(f.deliver("x-2", &updated(9_000, "old secret", "closed")).0, 401);
    assert_eq!(f.deliver_with(&new_secret, "x-2", &updated(9_000, "Reconnected", "open")).1["outcome"], "applied");
    assert_eq!(f.link()["created"], false);
    assert_eq!(f.board()["tasks"].as_array().unwrap().len(), 1);
}

#[test]
fn a_board_without_a_review_column_gets_the_review_in_its_first_column_and_a_reviewer_is_required() {
    let f = fx();
    f.p.ok(f.p.put(
        &format!("/projects/{}/board", f.c.w.project),
        &f.c.w.op,
        json!({"columns": [{"id": "todo", "name": "To do"}, {"id": "done", "name": "Done"}]}),
    ));
    let (st, _) = f.p.post(&format!("/projects/{}/review-links", f.c.w.project), &f.c.priya, json!({"sourceId": f.source, "number": 42}));
    assert_eq!(st, 400, "a link names who reviews it");
    let reads = f.sim.reads();
    assert_eq!(reads, 0, "a refused link reads nothing");
    let r = f.link();
    assert_eq!((r["created"].clone(), r["task"]["column"].clone()), (json!(true), json!("todo")));
}

#[test]
fn sync_access_and_disconnect_changes_are_published_live_to_the_project() {
    let f = fx();
    f.link();
    assert_eq!(f.deliver("e-1", &updated(2_000, "Live title", "open")).1["outcome"], "applied");
    assert_eq!(f.deliver("e-1", &updated(2_000, "Live title", "open")).1["outcome"], "duplicate");
    f.p.ok(f.p.delete(&format!("/review-sources/{}", f.source), &f.c.w.op));
    let ev = f.p.ok(f.p.get(&format!("/orgs/{}/events?since=0", f.c.w.org), &f.c.rahul));
    let changes: Vec<Value> = ev["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["type"] == "task.review_link")
        .map(|e| e["data"]["change"].clone())
        .collect();
    assert_eq!(changes, vec![json!("linked"), json!("updated"), json!("disconnected")]);
    // The event carries no provider payload; an outsider of the project does not see it.
    assert!(!ev.to_string().contains("PRIVATE-"));
    let out = f.p.ok(f.p.get(&format!("/orgs/{}/events?since=0", f.c.w.org), &f.c.outsider));
    assert!(!out.to_string().contains("task.review_link"));
}

#[test]
fn exact_completion_binds_the_visible_linked_review_without_fetching_the_provider() {
    let f = fx();
    let linked = f.link();
    let id = linked["task"]["id"].as_str().unwrap();
    let path = format!("/tasks/{id}");
    let config = format!("/projects/{}/apps/dev.mini.teamboard/config", f.c.w.project);
    let columns = f.board()["board"]["columns"].clone();
    f.p.ok(f.p.put(&config, &f.c.w.op, json!({"values":{"columns":columns,"reviewWorkflow":{
        "reviewColumn":"review", "doneColumn":"done", "reviewerId":f.c.rahul_id, "requireExactReview":true
    }}})));
    let workflow = f.board()["board"]["reviewWorkflow"]["revision"].clone();
    let initial = f.p.ok(f.p.get(&path, &f.c.rahul));
    let reference = &initial["completionReference"];
    assert_eq!(reference["item"]["title"], "Add widget export");
    assert_eq!(reference["availability"], "current");
    assert!(reference["revision"].as_str().is_some_and(|s| s.len() == 64));
    for field in ["url", "author", "body", "scope"] {
        assert!(reference["item"].get(field).is_none(), "{field}");
    }
    let writes = |task_revision: &Value| f.p.patch(&path, &f.c.rahul,
        json!({"column":"done","workflowRevision":workflow,"reviewedRevision":task_revision}));
    // Keep both the old-client proof and the rank-independent proof exercised.
    let dedicated = |view: &Value| {
        let proof = &view["completionReviewedRevision"];
        assert!(proof.as_str().is_some_and(|s| s.len() == 64));
        assert_ne!(proof, &view["reviewedRevision"]);
        proof.clone()
    };
    let reads = f.sim.reads();
    assert_eq!(f.deliver("completion-ref-v2", &updated(2000, "New provider title", "closed")).0, 200);
    let next = f.p.ok(f.p.get(&path, &f.c.rahul));
    assert_ne!(next["reviewedRevision"], initial["reviewedRevision"]);
    assert_eq!(next["completionReference"]["item"]["title"], "New provider title");
    assert_ne!(next["completionReference"]["revision"], reference["revision"]);
    assert_eq!(writes(&initial["reviewedRevision"]).0, 409);
    assert_ne!(dedicated(&initial), dedicated(&next));
    let stale_reference = writes(&dedicated(&initial));
    assert_eq!(stale_reference.0, 409);
    assert_eq!(stale_reference.1["error"]["detail"]["reason"], "reviewed_task_changed");
    assert_eq!(f.p.ok(f.p.get(&path, &f.c.rahul))["task"]["column"], "review");

    f.p.ok(f.p.delete(&format!("/review-sources/{}", f.source), &f.c.w.op));
    let unavailable = f.p.ok(f.p.get(&path, &f.c.rahul));
    assert_eq!(unavailable["completionReference"]["availability"], "disconnected");
    assert!(unavailable["completionReference"].get("item").is_none());
    assert_eq!(writes(&next["reviewedRevision"]).0, 409);
    let disconnected = writes(&dedicated(&next));
    assert_eq!(disconnected.0, 409);
    assert_eq!(disconnected.1["error"]["detail"]["reason"], "reviewed_task_changed");
    let fresh = writes(&dedicated(&unavailable));
    assert_eq!(f.p.ok(fresh)["task"]["column"], "done");
    let receipt = |revision: &Value| f.p.ok(f.p.get(&format!(
        "{path}/completion-receipt?taskRevision={}&workflowRevision={}",
        revision.as_str().unwrap(), workflow.as_str().unwrap()), &f.c.rahul));
    assert!(receipt(&initial["reviewedRevision"])["receipt"].is_null());
    assert!(receipt(&dedicated(&initial))["receipt"].is_null());
    assert!(receipt(&dedicated(&next))["receipt"].is_null());
    assert!(receipt(&unavailable["reviewedRevision"])["receipt"].is_null());
    assert!(receipt(&dedicated(&unavailable))["receipt"]["recordedAt"].is_number());
    assert_eq!(f.sim.reads(), reads);
    assert!(matches!(f.p.get(&path, &f.c.outsider).0, 403 | 404));
}

#[test]
fn a_project_move_reports_review_sources_and_links_as_left_behind() {
    let f = fx();
    let link = f.link()["link"].clone();
    let export = format!("/projects/{}/export", f.c.w.project);
    let preview = f.p.ok(f.p.get(&export, &f.c.w.op));
    let row = |what: &str| {
        preview["excluded"].as_array().unwrap().iter().find(|e| e["what"] == what).cloned().unwrap_or_else(|| panic!("'{what}' is listed as left behind: {preview}"))
    };
    assert_eq!(row("External review sources")["count"], 1);
    assert_eq!(row("Linked external reviews (links and their mirrored pull requests or issues)")["count"], 1);

    // The bundle carries the review task as an ordinary task, and nothing of the source or the link.
    let bundle = f.p.ok(f.p.post(&export, &f.c.w.op, json!({"artifactIds": []})));
    assert_eq!(bundle["manifest"]["excluded"], preview["excluded"]);
    let text = bundle.to_string();
    for kept in [f.secret.as_str(), f.source.as_str(), link["id"].as_str().unwrap(), "PRIVATE-"] {
        assert!(!text.contains(kept), "the bundle carries {kept}");
    }
    assert!(bundle["payload"]["tasks"].as_array().unwrap().iter().any(|t| t["id"] == link["taskId"]));
}

#[test]
fn unlinking_keeps_the_review_task_as_an_ordinary_task_and_only_managers_or_the_linker_may() {
    let f = fx();
    // Priya (a workspace admin, so a project manager) links #42 for Rahul; Rahul links #43 himself.
    let theirs = f.link()["link"].clone();
    let (id, task) = (theirs["id"].as_str().unwrap().to_string(), theirs["taskId"].as_str().unwrap().to_string());
    let mut second = item(1_000, "Tidy widget docs", "open");
    second["number"] = json!(43);
    second["url"] = json!("https://sim.local/acme/widgets/pull/43");
    f.sim.put(SCOPE, second);
    let links = format!("/projects/{}/review-links", f.c.w.project);
    let mine = f.p.ok(f.p.post(&links, &f.c.rahul, json!({"sourceId": f.source, "number": 43, "reviewer": f.c.rahul_id})))["link"].clone();
    let mine_id = mine["id"].as_str().unwrap().to_string();

    // The list tells each caller which links they may unlink.
    let may = |who: &str| -> Vec<Value> {
        f.p.ok(f.p.get(&links, who))["links"].as_array().unwrap().iter().map(|l| l["canUnlink"].clone()).collect()
    };
    assert_eq!(may(&f.c.w.op), vec![json!(true), json!(true)]);
    assert_eq!(may(&f.c.priya), vec![json!(true), json!(true)]);
    assert_eq!(may(&f.c.rahul), vec![json!(false), json!(true)]);
    assert_eq!(may(&f.c.lena), vec![json!(false), json!(false)]);

    // Work happens on the review task before it is unlinked.
    f.p.ok(f.p.post(&format!("/tasks/{task}/comments"), &f.c.rahul, json!({"body": "Halfway through"})));
    f.p.ok(f.p.post(&format!("/tasks/{task}/move"), &f.c.rahul, json!({"column": "done"})));
    let before = f.p.ok(f.p.get(&format!("/tasks/{task}"), &f.c.rahul))["task"].clone();

    // Not the linker and not a manager: refused. Outside the project or unknown: not found.
    assert_eq!(f.p.delete(&format!("/review-links/{id}"), &f.c.rahul).0, 403);
    assert_eq!(f.p.delete(&format!("/review-links/{mine_id}"), &f.c.lena).0, 403);
    assert_eq!(f.p.delete(&format!("/review-links/{id}"), &f.c.outsider).0, 404);
    assert_eq!(f.p.delete("/review-links/rlnk_nope", &f.c.w.op).0, 404);

    // The linker unlinks their own; a manager unlinks anyone's. The provider is never read.
    let reads = f.sim.reads();
    let gone = f.p.ok(f.p.delete(&format!("/review-links/{mine_id}"), &f.c.rahul));
    assert_eq!(gone["unlinked"]["id"], json!(mine_id));
    let gone = f.p.ok(f.p.delete(&format!("/review-links/{id}"), &f.c.priya));
    assert_eq!(gone["unlinked"]["taskId"], json!(task));
    assert_eq!(f.sim.reads(), reads);
    assert_eq!(f.p.delete(&format!("/review-links/{id}"), &f.c.priya).0, 404, "already unlinked");

    // The links and their mirrors are gone; both tasks stay, unchanged, with their comments.
    let listed = f.links();
    assert_eq!(listed["links"], json!([]));
    assert_eq!(listed["sources"][0]["status"], "active");
    assert_eq!(f.board()["tasks"].as_array().unwrap().len(), 2);
    let after = f.p.ok(f.p.get(&format!("/tasks/{task}"), &f.c.rahul));
    for field in ["title", "column", "assignee", "notes"] {
        assert_eq!(after["task"][field], before[field], "{field}");
    }
    assert!(after["completionReference"].is_null());
    let comments = f.p.ok(f.p.get(&format!("/tasks/{task}/comments"), &f.c.rahul));
    assert!(comments.to_string().contains("Halfway through"));
    assert!(f.inbox_row(&task)["externalReview"].is_null());

    // Later deliveries for the item change nothing; linking it again is a new review.
    assert_eq!(f.deliver("u-1", &updated(2_000, "After unlink", "open")).1["outcome"], "ignored");
    let again = f.link();
    assert_eq!(again["created"], true);
    assert_ne!(again["link"]["taskId"], json!(task));
    assert_eq!(f.board()["tasks"].as_array().unwrap().len(), 3);

    // Hosts hear of it on the project's audience; an outsider does not.
    let ev = f.p.ok(f.p.get(&format!("/orgs/{}/events?since=0", f.c.w.org), &f.c.rahul));
    let unlinked: Vec<Value> = ev["events"].as_array().unwrap().iter().filter(|e| e["type"] == "task.review_unlink").map(|e| e["data"]["linkId"].clone()).collect();
    assert_eq!(unlinked, vec![json!(mine_id), json!(id)]);
    let out = f.p.ok(f.p.get(&format!("/orgs/{}/events?since=0", f.c.w.org), &f.c.outsider));
    assert!(!out.to_string().contains("task.review_unlink"));
}
