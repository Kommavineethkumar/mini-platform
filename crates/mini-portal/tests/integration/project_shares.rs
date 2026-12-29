//! One project shared by two workspaces (docs/PORTAL_API.md § Projects shared between workspaces): one side offers it, the
//! other chooses its own people, and neither side learns anything of the other's outside that project.

use crate::common;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use common::*;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

/// Engineering's project "Mini 1.4" and the two workspaces that will share it.
struct Two {
    p: TestPortal,
    w: World,
    /// Engineering's admin, and a member of it.
    priya: String,
    rahul: String,
    rahul_id: String,
    /// Support's admin, one person they choose, and one they do not.
    paz: String,
    paz_id: String,
    nia: String,
    nia_id: String,
    uma: String,
    uma_id: String,
    /// Support's guest.
    gus: String,
    gus_id: String,
}

fn two() -> Two {
    let p = start();
    let w = world(&p);
    let (org, eng, support) = (w.org.clone(), w.eng.clone(), w.support.clone());
    let (priya, priya_id) = p.join(&w.op, &org, "priya@acme.test", "member", &[&eng]);
    let (rahul, rahul_id) = p.join(&w.op, &org, "rahul@acme.test", "member", &[&eng]);
    p.join(&w.op, &org, "zqengperson@acme.test", "member", &[&eng]);
    let (paz, paz_id) = p.join(&w.op, &org, "paz@acme.test", "member", &[&support]);
    let (nia, nia_id) = p.join(&w.op, &org, "nia@acme.test", "member", &[&support]);
    let (uma, uma_id) = p.join(&w.op, &org, "zqsupperson@acme.test", "member", &[&support]);
    let (gus, gus_id) = p.join(&w.op, &org, "gus@acme.test", "guest", &[&support]);
    for (ws, who) in [(&eng, &priya_id), (&support, &paz_id)] {
        p.ok(p.post(&format!("/workspaces/{ws}/members"), &w.op, json!({"userId": who, "role": "admin"})));
    }
    Two { p, w, priya, rahul, rahul_id, paz, paz_id, nia, nia_id, uma, uma_id, gus, gus_id }
}

impl Two {
    fn shares(&self) -> String {
        format!("/projects/{}/shares", self.w.project)
    }
    fn project(&self) -> String {
        format!("/projects/{}", self.w.project)
    }
    fn mine(&self, who: &str) -> Value {
        self.p.ok(self.p.get(&format!("/orgs/{}/project-shares", self.w.org), who))
    }
    fn offer(&self, role: &str) -> String {
        let v = self.p.ok(self.p.post(&self.shares(), &self.priya, json!({"userId": self.paz_id, "role": role, "note": "We need your notes"})));
        v["share"]["id"].as_str().unwrap().to_string()
    }
    fn accept(&self, id: &str, people: &[&str]) -> Value {
        let people: Vec<Value> = people.iter().map(|u| json!({"userId": u})).collect();
        self.p.ok(self.p.post(&format!("/project-shares/{id}/accept"), &self.paz, json!({"workspaceId": self.w.support, "people": people})))
    }
    /// Shared so that both can edit, with Nia chosen by Support.
    fn shared(&self) -> String {
        let id = self.offer("member");
        self.accept(&id, &[&self.nia_id]);
        id
    }
    fn opens(&self, who: &str) -> bool {
        match self.p.get(&self.project(), who).0 {
            200 => true,
            404 => false,
            other => panic!("the project answered {other}"),
        }
    }
    fn code(r: &(u16, Value)) -> (u16, String) {
        (r.0, r.1["error"]["detail"]["code"].as_str().unwrap_or("").to_string())
    }
    /// The projects of `ws` as the person's own list of places shows them.
    fn tree(&self, who: &str, ws: &str) -> Vec<Value> {
        let me = self.p.ok(self.p.get("/me", who));
        me["orgs"][0]["workspaces"].as_array().unwrap().iter().filter(|w| w["id"] == ws).flat_map(|w| w["projects"].as_array().unwrap().clone()).collect()
    }
}

#[test]
fn one_side_offers_and_the_other_chooses_its_own_people() {
    let t = two();
    let id = t.offer("member");
    // The one it was offered to sees what it is, and only the workspaces they look after.
    let offer = t.mine(&t.paz)["offers"][0].clone();
    assert_eq!((offer["projectName"].as_str(), offer["ownerWorkspaceName"].as_str(), offer["note"].as_str()), (Some("Mini 1.4"), Some("Engineering"), Some("We need your notes")));
    assert_eq!(offer["workspaces"], json!([{"id": t.w.support, "name": "Support"}]));
    assert_eq!(t.mine(&t.nia)["offers"], json!([]));
    assert!(!t.opens(&t.paz), "an offer alone opens nothing");
    // It waits in their inbox, nobody else's, and only for a Mini that knows what it is. Reading it is not answering it.
    let inbox = |who: &str, ask: &str| t.p.ok(t.p.get(&format!("/orgs/{}/notifications{ask}", t.w.org), who))["notifications"].as_array().unwrap().iter().filter(|n| n["kind"] == "project_share").cloned().collect::<Vec<_>>();
    t.p.ok(t.p.post(&format!("/orgs/{}/notifications/{id}/read", t.w.org), &t.paz, json!({})));
    let row = inbox(&t.paz, "?shares=1");
    assert_eq!((row.len(), row[0]["title"].as_str(), row[0]["body"].as_str(), row[0]["workspaceId"].is_null()), (1, Some("Mini 1.4"), Some("We need your notes"), true));
    assert!(inbox(&t.paz, "").is_empty() && inbox(&t.nia, "?shares=1").is_empty() && inbox(&t.priya, "?shares=1").is_empty());
    // Offering says nothing of whom they look after, so the owning side sees a person and no workspace.
    let waiting = t.p.ok(t.p.get(&t.shares(), &t.priya))["shares"][0].clone();
    assert_eq!((waiting["status"].as_str(), waiting["workspaceName"].is_null()), (Some("offered"), true));

    let done = t.accept(&id, &[&t.nia_id]);
    assert_eq!(done["share"]["people"][0]["id"], t.nia_id.as_str());
    assert!(inbox(&t.paz, "?shares=1").is_empty(), "answered, so it waits no more");
    assert!(t.opens(&t.nia));
    assert!(!t.opens(&t.uma), "only the people that were chosen");
    assert!(!t.opens(&t.paz), "the admin chose Nia and not themselves");
    // Nia finds it under her own workspace, with where it comes from; Priya sees with whom it is shared.
    let here = t.tree(&t.nia, &t.w.support);
    assert_eq!((here.len(), here[0]["name"].as_str(), here[0]["sharedFrom"].as_str()), (1, Some("Mini 1.4"), Some("Engineering")));
    assert!(t.p.ok(t.p.get("/me", &t.nia)).to_string().matches(&t.w.eng).count() == 0, "Engineering itself stays out of her list");
    assert_eq!(t.tree(&t.priya, &t.w.eng)[0]["sharedWith"], json!(["Support"]));
    for list in [format!("/workspaces/{}/projects", t.w.support), format!("/workspaces/{}/projects/summary", t.w.support)] {
        assert!(t.p.ok(t.p.get(&list, &t.nia)).to_string().contains("\"sharedFrom\":\"Engineering\""), "{list}");
        assert!(!t.p.ok(t.p.get(&list, &t.uma)).to_string().contains("Mini 1.4"), "{list} names it to someone who was not chosen");
    }
    // Both work in it.
    let task = t.p.ok(t.p.post(&format!("{}/tasks", t.project()), &t.nia, json!({"title": "Write the notes"})));
    assert_eq!(t.p.get(&format!("/tasks/{}", task["task"]["id"].as_str().unwrap()), &t.rahul).0, 200);
    // The member list says through which workspace she is there.
    let rows = t.p.ok(t.p.get(&format!("{}/members", t.project()), &t.priya));
    let nia = rows["members"].as_array().unwrap().iter().find(|m| m["userId"] == t.nia_id.as_str()).unwrap().clone();
    assert_eq!(nia["fromWorkspace"], "Support");
    // Accepting twice says so.
    assert_eq!(t.p.post(&format!("/project-shares/{id}/accept"), &t.paz, json!({"workspaceId": t.w.support, "people": [{"userId": t.nia_id}]})).0, 409);
}

#[test]
fn each_side_keeps_its_own_say() {
    let t = two();
    let id = t.shared();
    let person = |u: &str| format!("/project-shares/{id}/people/{u}");
    // The owning side neither adds, changes nor removes the other's people, by any door.
    assert_eq!(t.p.put(&person(&t.uma_id), &t.priya, json!({})).0, 403);
    assert_eq!(t.p.delete(&person(&t.nia_id), &t.priya).0, 403);
    let shared_person = (409, "shared_person".to_string());
    assert_eq!(Two::code(&t.p.delete(&format!("{}/members/{}", t.project(), t.nia_id), &t.priya)), shared_person);
    assert_eq!(Two::code(&t.p.post(&format!("{}/members", t.project()), &t.priya, json!({"userId": t.nia_id, "role": "manager"}))), shared_person);
    assert_eq!(Two::code(&t.p.put(&format!("{}/members", t.project()), &t.priya, json!({"members": []}))), shared_person);
    assert!(t.opens(&t.nia));
    // The other side does not choose the level, and brings neither guests, strangers nor someone who is already in.
    assert_eq!(t.p.patch(&format!("/project-shares/{id}"), &t.paz, json!({"role": "viewer"})).0, 403);
    assert_eq!(t.p.put(&person(&t.gus_id), &t.paz, json!({})).0, 400);
    assert_eq!(t.p.put(&person(&t.rahul_id), &t.paz, json!({})).0, 400);
    // A member of the workspace who does not look after it has no say, and is told nothing.
    assert_eq!(t.p.put(&person(&t.uma_id), &t.uma, json!({})).0, 404);
    assert_eq!(t.p.patch(&format!("/project-shares/{id}"), &t.uma, json!({"role": "viewer"})).0, 404);
    assert_eq!(t.p.get(&format!("/workspaces/{}/project-share-people", t.w.support), &t.priya).0, 404);
    let own = t.p.ok(t.p.get(&format!("/workspaces/{}/project-share-people", t.w.support), &t.paz));
    assert!(!own.to_string().contains("gus"), "a guest cannot be brought along: {own}");

    // The other side adds and removes its own.
    t.p.ok(t.p.put(&person(&t.uma_id), &t.paz, json!({"role": "viewer"})));
    assert!(t.opens(&t.uma));
    assert_eq!(t.p.post(&format!("{}/tasks", t.project()), &t.uma, json!({"title": "No"})).0, 403);
    t.p.ok(t.p.delete(&person(&t.uma_id), &t.paz));
    assert!(!t.opens(&t.uma));

    // To view only: at once for everyone they brought, and for whoever comes later.
    t.p.ok(t.p.patch(&format!("/project-shares/{id}"), &t.priya, json!({"role": "viewer"})));
    assert_eq!(t.p.post(&format!("{}/tasks", t.project()), &t.nia, json!({"title": "No"})).0, 403);
    assert_eq!(t.p.put(&person(&t.uma_id), &t.paz, json!({"role": "member"})).0, 400);
    // Someone who only edits the project cannot share it.
    assert_eq!(t.p.post(&t.shares(), &t.rahul, json!({"userId": t.paz_id, "role": "member"})).0, 403);
    assert_eq!(t.p.post(&t.shares(), &t.uma, json!({"userId": t.paz_id, "role": "member"})).0, 404);
    // Nor can a guest be offered one.
    assert_eq!(t.p.post(&t.shares(), &t.priya, json!({"userId": t.gus_id, "role": "member"})).0, 400);
    assert_eq!(t.mine(&t.gus)["offers"], json!([]));
}

#[test]
fn an_offer_can_be_declined_or_taken_back_and_is_nobody_elses() {
    let t = two();
    let id = t.offer("viewer");
    for who in [&t.nia, &t.uma, &t.rahul] {
        assert_eq!(t.p.post(&format!("/project-shares/{id}/accept"), who, json!({"workspaceId": t.w.support, "people": [{"userId": t.nia_id}]})).0, 404);
        assert_eq!(t.p.post(&format!("/project-shares/{id}/decline"), who, json!({})).0, 404);
        assert_eq!(t.p.delete(&format!("/project-shares/{id}"), who).0, 404);
    }
    // Only with a workspace they look after, never the one that owns it, and with at least one person.
    let accept = |ws: &str, people: Value| t.p.post(&format!("/project-shares/{id}/accept"), &t.paz, json!({"workspaceId": ws, "people": people})).0;
    assert_eq!(accept(&t.w.eng, json!([{"userId": t.nia_id}])), 404);
    assert_eq!(accept(&t.w.support, json!([])), 400);
    assert_eq!(accept(&t.w.support, json!([{"userId": t.rahul_id}])), 400);
    assert_eq!(accept(&t.w.support, json!([{"userId": t.nia_id, "role": "member"}])), 400, "offered to view only");
    assert!(!t.opens(&t.nia), "nothing half done");

    t.p.ok(t.p.post(&format!("/project-shares/{id}/decline"), &t.paz, json!({})));
    assert_eq!(t.mine(&t.paz)["offers"], json!([]));
    assert_eq!(t.p.ok(t.p.get(&t.shares(), &t.priya))["shares"][0]["status"], "declined");
    let again = t.offer("viewer");
    assert_eq!(t.p.post(&t.shares(), &t.priya, json!({"userId": t.paz_id, "role": "viewer"})).0, 409, "one open offer to a person");
    t.p.ok(t.p.delete(&format!("/project-shares/{again}"), &t.priya));
    assert_eq!(t.p.post(&format!("/project-shares/{again}/accept"), &t.paz, json!({"workspaceId": t.w.support, "people": [{"userId": t.nia_id}]})).0, 409);
    assert!(!t.opens(&t.nia));
}

#[test]
fn an_offer_stands_while_whoever_made_it_can_still_make_it() {
    let t = two();
    let (org, eng) = (t.w.org.clone(), t.w.eng.clone());
    let priya_id = t.p.ok(t.p.get("/me", &t.priya))["user"]["id"].as_str().unwrap().to_string();
    let inbox = || t.p.ok(t.p.get(&format!("/orgs/{org}/notifications?shares=1"), &t.paz))["notifications"].as_array().unwrap().iter().filter(|n| n["kind"] == "project_share").count();
    let accept = |id: &str| t.p.post(&format!("/project-shares/{id}/accept"), &t.paz, json!({"workspaceId": t.w.support, "people": [{"userId": t.nia_id}]})).0;
    let offers = || t.mine(&t.paz)["offers"].as_array().unwrap().len();
    let as_a = |role: &str| t.p.ok(t.p.post(&format!("/workspaces/{eng}/members"), &t.w.op, json!({"userId": priya_id, "role": role})));

    let id = t.offer("member");
    assert_eq!((offers(), inbox()), (1, 1));
    // Priya no longer manages the project, so the offer waits for nobody. It is there again when she does.
    as_a("member");
    assert_eq!((offers(), inbox(), accept(&id)), (0, 0, 409));
    as_a("admin");
    assert_eq!((offers(), inbox()), (1, 1));
    // Somebody else who manages it can offer it again meanwhile.
    as_a("member");
    let again = t.p.ok(t.p.post(&t.shares(), &t.w.op, json!({"userId": t.paz_id, "role": "viewer"})))["share"]["id"].as_str().unwrap().to_string();
    assert_ne!(again, id);
    assert_eq!((offers(), inbox()), (1, 1));
    t.p.ok(t.p.delete(&format!("/project-shares/{again}"), &t.w.op));

    // Leaving the organisation takes it back for good.
    as_a("admin");
    let last = t.offer("member");
    t.p.ok(t.p.delete(&format!("/orgs/{org}/members/{priya_id}"), &t.w.op));
    assert_eq!((offers(), inbox(), accept(&last)), (0, 0, 409));
    assert_eq!(t.p.ok(t.p.get(&t.shares(), &t.w.op))["shares"], json!([]));
    t.p.ok(t.p.post(&format!("/orgs/{org}/members/{priya_id}/restore"), &t.w.op, json!({})));
    as_a("admin");
    assert_eq!((offers(), inbox()), (0, 0));
}

#[test]
fn who_came_through_a_share_gives_work_to_the_people_of_the_project() {
    let t = two();
    let (rae, rae_id) = t.p.join(&t.w.op, &t.w.org, "rae@acme.test", "member", &[&t.w.eng]);
    let fields = json!([{"id": "tester", "name": "Tester", "type": "person"}, {"id": "size", "name": "Size", "type": "number"}]);
    t.p.ok(t.p.put(&format!("/workspaces/{}/apps/dev.mini.teamboard/config", t.w.eng), &t.priya, json!({"values": {"fields": fields}})));
    t.shared();
    let tasks = format!("{}/tasks", t.project());
    let give = |who: &str, to: &str| t.p.post(&tasks, who, json!({"title": "Try it", "assignee": format!("user:{to}")}));
    let test = |who: &str, to: &str| t.p.post(&tasks, who, json!({"title": "Try it", "fields": {"Tester": to}}));
    let said = |r: Resp| (r.0, r.1["error"]["message"].as_str().unwrap_or("").to_string());

    // Nobody in the project has worked with Rae, so for Nia it is as with somebody of another workspace.
    let (status, words) = said(give(&t.nia, &rae_id));
    assert_eq!((status, words.contains("is not a member of it")), (400, true), "{words}");
    assert_eq!(said(give(&t.nia, &t.uma_id)).0, 400);
    for written in [rae_id.as_str(), "rae@acme.test"] {
        assert_eq!(said(test(&t.nia, written)), (400, format!("Tester: '{written}' is not a member of this board.")));
    }
    assert_eq!((give(&t.nia, &t.nia_id).0, test(&t.nia, &t.nia_id).0), (200, 200));

    // Rahul can, and what he chose stays when Nia changes something else.
    let one = t.p.ok(test(&t.rahul, &rae_id))["task"]["id"].as_str().unwrap().to_string();
    let kept = t.p.ok(t.p.patch(&format!("/tasks/{one}"), &t.nia, json!({"fields": {"Tester": rae_id, "Size": 3}})));
    assert_eq!(kept["task"]["fields"].as_object().unwrap().len(), 2, "{kept}");
    let two = t.p.ok(give(&t.rahul, &rae_id))["task"]["id"].as_str().unwrap().to_string();
    t.p.ok(t.p.patch(&format!("/tasks/{two}"), &t.nia, json!({"title": "Try it again", "assignee": format!("user:{rae_id}")})));
    // Rae has work here now, so Nia knows her.
    assert_eq!((give(&t.nia, &rae_id).0, give(&rae, &rae_id).0), (200, 200));
}

#[test]
fn it_ends_from_either_side_and_with_the_workspace() {
    // Either side stops it.
    for owner in [true, false] {
        let t = two();
        let id = t.shared();
        t.p.ok(t.p.delete(&format!("/project-shares/{id}"), if owner { &t.priya } else { &t.paz }));
        assert!(!t.opens(&t.nia));
        assert!(t.opens(&t.rahul), "the project stays with the workspace it belongs to");
        assert_eq!(t.tree(&t.nia, &t.w.support), Vec::<Value>::new());
        assert_eq!(t.mine(&t.paz)["takingPart"], json!([]));
        // And it can start again.
        t.shared();
        assert!(t.opens(&t.nia));
    }
    let t = two();
    let id = t.shared();
    // Somebody leaves by themselves.
    assert_eq!(t.p.ok(t.p.delete(&format!("/project-shares/{id}/people/{}", t.nia_id), &t.nia))["left"], true);
    assert!(!t.opens(&t.nia));
    // Taken out of the workspace they came through: out of the project too.
    t.p.ok(t.p.put(&format!("/project-shares/{id}/people/{}", t.nia_id), &t.paz, json!({})));
    assert!(t.opens(&t.nia));
    t.p.ok(t.p.delete(&format!("/workspaces/{}/members/{}", t.w.support, t.nia_id), &t.paz));
    assert!(!t.opens(&t.nia));
    // The workspace goes: its people leave the project with it, and the owning side keeps nothing half open.
    t.p.ok(t.p.put(&format!("/project-shares/{id}/people/{}", t.uma_id), &t.paz, json!({})));
    assert!(t.opens(&t.uma));
    t.p.ok(t.p.delete(&format!("/workspaces/{}", t.w.support), &t.w.op));
    assert!(!t.opens(&t.uma));
    assert_eq!(t.p.ok(t.p.get(&t.shares(), &t.priya))["shares"], json!([]));
}

#[test]
fn changes_reach_both_sides_as_they_happen_and_say_nothing_to_the_rest() {
    let t = two();
    let events = format!("/orgs/{}/events", t.w.org);
    let (nia, uma) = (t.p.sse(&events, &t.nia, None), t.p.sse(&events, &t.uma, None));
    t.shared();
    nia.collect_until("org.tree_changed", Duration::from_secs(5)).expect("her list of places is told to look again");
    t.p.ok(t.p.post(&format!("{}/tasks", t.project()), &t.rahul, json!({"title": "zqtask"})));
    let seen = nia.collect_until("task.created", Duration::from_secs(5)).expect("and she hears of new work");
    assert!(seen.iter().any(|f| f.data.contains(&t.w.project)));
    let outside = uma.collect_for(Duration::from_millis(600));
    let said: String = outside.iter().map(|f| f.data.clone()).collect();
    assert!(!said.contains(&t.w.project) && !said.contains("zqtask") && !said.contains(&t.nia_id), "someone who was not chosen heard: {said}");
}

// ---------------------------------------------------------------- nothing outside the project

/// Every address the Portal answers a GET on, read from its source so that a new one is covered from the day it is added.
fn get_routes() -> BTreeSet<String> {
    fn files(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        for e in std::fs::read_dir(dir).unwrap() {
            let path = e.unwrap().path();
            if path.is_dir() {
                files(&path, out);
            } else if path.extension().is_some_and(|x| x == "rs") {
                out.push(path);
            }
        }
    }
    let mut all = Vec::new();
    files(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut all);
    let mut routes = BTreeSet::new();
    for file in all {
        let text = std::fs::read_to_string(file).unwrap();
        for part in text.split(".route(").skip(1) {
            let Some(rest) = part.trim_start().strip_prefix('"') else { continue };
            let Some((path, handlers)) = rest.split_once('"') else { continue };
            let handlers = handlers.split("Router::new").next().unwrap().split("\n}").next().unwrap();
            if handlers.contains("get(") {
                routes.insert(path.to_string());
            }
        }
    }
    routes
}

/// What each marked word is, by address, for one person: the words the answer held that the person's own request did not.
type Seen = BTreeMap<String, BTreeSet<String>>;

struct Marked {
    t: Two,
    /// Ids to try in an address, by the word before them ("tasks", "milestones", …).
    ids: BTreeMap<String, Vec<String>>,
}

impl Marked {
    fn make(&mut self, kind: &str, path: &str, who: &str, body: Value, key: &str) -> String {
        let r = self.t.p.post(path, who, body);
        assert!(matches!(r.0, 200 | 201), "{path}: {}", r.1);
        let id = r.1[key]["id"].as_str().unwrap_or_else(|| panic!("{path} answered {}", r.1)).to_string();
        self.ids.entry(kind.into()).or_default().push(id.clone());
        id
    }

    /// Fills workspace `ws` with things of its own, every one of them named with `mark`; its own project comes back.
    fn fill(&mut self, ws: &str, who: &str, mark: &str) -> String {
        let (org, op) = (self.t.w.org.clone(), self.t.w.op.clone());
        let at = format!("/workspaces/{ws}");
        let project = self.make("projects", &format!("{at}/projects"), who, json!({"name": format!("{mark}project"), "description": format!("{mark}projectabout")}), "project");
        let own = format!("/projects/{project}");
        for (place, word) in [(&at, "place"), (&own, "own")] {
            let goal = self.make("milestones", &format!("{place}/milestones"), who, json!({"title": format!("{mark}{word}goal")}), "milestone");
            let task = self.make("tasks", &format!("{place}/tasks"), who, json!({"title": format!("{mark}{word}task"), "description": format!("{mark}{word}taskabout"), "milestoneId": goal}), "task");
            self.make("comments", &format!("/tasks/{task}/comments"), who, json!({"body": format!("{mark}{word}comment")}), "comment");
            self.t.p.ok(self.t.p.post(&format!("{place}/skills"), &op, json!({"name": format!("{mark}{word}skill"), "body": format!("{mark}{word}skillbody")})));
            self.ids.entry("skills".into()).or_default().push(format!("{mark}{word}skill"));
            self.t.p.ok(self.t.p.put(&format!("{place}/apps/dev.mini.teamboard/config"), &op, json!({"values": {"template": format!("{mark}{word}setting")}})));
        }
        self.make("project-updates", &format!("{own}/updates"), who, json!({"health": "on_track", "title": format!("{mark}update"), "body": format!("{mark}updatebody")}), "update");
        self.make("document-reviews", &format!("{own}/document-reviews"), who, json!({"title": format!("{mark}review"), "fileName": format!("{mark}reviewfile.pdf"), "pdf": B64.encode(b"%PDF-1.4 plan"), "pages": [{"text": format!("{mark}reviewbody")}]}), "review");
        self.make("announcements", &format!("/orgs/{org}/announcements"), &op, json!({"title": format!("{mark}news"), "body": format!("{mark}newsbody"), "workspaceId": ws}), "announcement");
        let member = if mark == ENG { self.t.rahul_id.clone() } else { self.t.uma_id.clone() };
        let room = self.make("conversations", &format!("/orgs/{org}/conversations"), who, json!({"kind": "channel", "title": format!("{mark}room"), "scope": {"kind": "workspace", "id": ws}, "members": [format!("user:{member}")]}), "conversation");
        self.make("messages", &format!("/orgs/{org}/conversations/{room}/messages"), who, json!({"body": format!("{mark}message")}), "message");
        project
    }

    /// Each address with every known id in each of its places.
    fn addresses(&self, route: &str) -> Vec<String> {
        let mut out = vec![String::new()];
        let mut before = "";
        for part in route.split('/').skip(1) {
            let tries: Vec<String> = match part {
                "{org}" => vec![self.t.w.org.clone()],
                "{ws}" => vec![self.t.w.eng.clone(), self.t.w.support.clone()],
                "{p}" | "{pid}" | "{project}" => self.ids["projects"].clone(),
                "{scope_kind}" => vec!["project".into(), "workspace".into()],
                "{scope_id}" => self.ids["projects"].iter().cloned().chain([self.t.w.eng.clone(), self.t.w.support.clone()]).collect(),
                "{app}" | "{app_id}" => vec!["dev.mini.teamboard".into()],
                "{user}" => vec![self.t.rahul_id.clone(), self.t.uma_id.clone()],
                _ if part.starts_with('{') => match self.ids.get(before) {
                    Some(ids) => ids.clone(),
                    None if before == "messages" || part == "{message}" => self.ids["messages"].clone(),
                    None => vec!["1".into()],
                },
                _ => vec![part.to_string()],
            };
            out = out.iter().flat_map(|base| tries.iter().map(move |t| format!("{base}/{t}"))).collect();
            before = part;
        }
        out
    }

    /// Everything `who` can read anywhere, kept as the marked words in it.
    fn read_all(&self, who: &str, routes: &BTreeSet<String>, mark: &str) -> Seen {
        let mut seen = Seen::new();
        let org = &self.t.w.org;
        let searches = [
            format!("/orgs/{org}/conversations/search?q={mark}"),
            format!("/orgs/{org}/knowledge/search?q={mark}"),
            format!("/orgs/{org}/people?q={mark}"),
            format!("/orgs/{org}/members?q={mark}"),
        ];
        let project_searches = self.ids["projects"].iter().flat_map(|p| [format!("/projects/{p}/search?q={mark}"), format!("/projects/{p}/playbooks?q={mark}")]);
        let all = routes.iter().flat_map(|r| self.addresses(r).into_iter().map(move |a| (r.clone(), a)));
        for (route, address) in all.chain(searches.into_iter().chain(project_searches).map(|a| (a.clone(), a))) {
            let res = self.t.p.agent.get(&format!("{}{address}", self.t.p.base)).header("Authorization", &format!("Bearer {who}")).call().unwrap_or_else(|e| panic!("{address}: {e}"));
            if !res.status().is_success() {
                continue;
            }
            let text = String::from_utf8_lossy(&res.into_body().read_to_vec().unwrap()).to_string();
            let words: BTreeSet<String> =
                text.match_indices(mark).map(|(at, _)| text[at..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect()).filter(|w: &String| w != mark).collect();
            if !words.is_empty() {
                seen.entry(route).or_default().extend(words);
            }
        }
        seen
    }
}

const ENG: &str = "zqeng";
const SUP: &str = "zqsup";

/// What `all` holds and `anyone` in the organisation does not see at the same address.
fn beyond(all: Seen, anyone: &Seen) -> Seen {
    all.into_iter()
        .filter_map(|(route, words)| {
            let more: BTreeSet<String> = words.into_iter().filter(|w| !anyone.get(&route).is_some_and(|x| x.contains(w))).collect();
            (!more.is_empty()).then_some((route, more))
        })
        .collect()
}

/// Both workspaces are full of things of their own. Whatever address someone from the other side opens, with whatever id,
/// they read nothing that an unrelated member of the organisation would not read there too.
#[test]
fn neither_side_reads_anything_of_the_others_outside_the_project() {
    let mut m = Marked { t: two(), ids: BTreeMap::new() };
    let (eng, support, project) = (m.t.w.eng.clone(), m.t.w.support.clone(), m.t.w.project.clone());
    m.ids.insert("projects".into(), vec![project.clone()]);
    let (priya, paz, nia, rahul, op) = (m.t.priya.clone(), m.t.paz.clone(), m.t.nia.clone(), m.t.rahul.clone(), m.t.w.op.clone());
    let other = m.fill(&eng, &priya, ENG);
    m.fill(&support, &paz, SUP);
    // One portfolio holds the shared project beside one that is not, and a task in it waits for one outside it.
    let org = m.t.w.org.clone();
    m.make("portfolios", &format!("/orgs/{org}/portfolios"), &op, json!({"name": "zqengportfolio", "projectIds": [project, other]}), "portfolio");
    let task = m.make("tasks", &format!("/projects/{project}/tasks"), &rahul, json!({"title": "Shared work"}), "task");
    let goal = m.ids["milestones"][0].clone();
    m.t.p.ok(m.t.p.patch(&format!("/tasks/{task}"), &rahul, json!({"milestoneId": goal})));

    let cole = m.t.p.join(&op, &org, "cole@acme.test", "member", &[]).0;
    let share = m.t.offer("member");
    m.t.accept(&share, &[&m.t.nia_id.clone(), &m.t.paz_id.clone()]);
    m.ids.insert("project-shares".into(), vec![share]);
    assert!(m.t.opens(&nia) && m.t.opens(&paz));

    // A stream stays open, so it is read in the test above; the rest answer and end.
    let routes: BTreeSet<String> = get_routes().into_iter().filter(|r| !r.ends_with("/events") && !r.starts_with("/remote") && !r.starts_with("/hooks")).collect();
    assert!(routes.len() > 200, "the addresses were not found in the source: {}", routes.len());
    // The check itself works: each owner reads their own words in many places.
    assert!(m.read_all(&priya, &routes, ENG).len() > 15 && m.read_all(&paz, &routes, SUP).len() > 15);

    let anyone = (m.read_all(&cole, &routes, ENG), m.read_all(&cole, &routes, SUP));
    let mut told = Vec::new();
    for (name, who, mark, plain) in [("Nia", &nia, ENG, &anyone.0), ("Paz", &paz, ENG, &anyone.0), ("Priya", &priya, SUP, &anyone.1), ("Rahul", &rahul, SUP, &anyone.1)] {
        for (route, words) in beyond(m.read_all(who, &routes, mark), plain) {
            told.push(format!("{name} at {route}: {words:?}"));
        }
    }
    // The project follows its workspace's board setup unless it has one of its own: the one thing of the workspace's that
    // is part of the project.
    told.retain(|line| !line.ends_with("at /projects/{p}/board: {\"zqengplacesetting\"}"));
    assert!(told.is_empty(), "read from the other workspace:\n{}", told.join("\n"));
}
