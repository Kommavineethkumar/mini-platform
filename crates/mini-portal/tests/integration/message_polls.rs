//! Polls in a conversation (docs/PORTAL_API.md, "Ask a poll"): asked, voted, changed, closed, and what a private one keeps.

use crate::common;
use common::*;
use serde_json::{json, Value};

struct Room {
    p: TestPortal,
    c: Crew,
    at: String,
    priya: String,
    vik: String,
    vik_id: String,
}

fn me(p: &TestPortal, t: &str) -> String {
    p.ok(p.get("/me", t))["user"]["id"].as_str().unwrap().to_string()
}

/// A channel of the workspace with rahul, who starts it, priya and vik.
fn room() -> Room {
    let p = start();
    let c = crew(&p);
    let priya = me(&p, &c.priya);
    let (vik, vik_id) = p.join(&c.w.op, &c.w.org, "vik@acme.test", "member", &[&c.w.eng]);
    let v = p.ok(p.post(
        &format!("/orgs/{}/conversations", c.w.org),
        &c.rahul,
        json!({"kind": "channel", "title": "eng", "scope": {"kind": "workspace", "id": c.w.eng}, "members": [format!("user:{priya}"), format!("user:{vik_id}")]}),
    ));
    let at = format!("/orgs/{}/conversations/{}", c.w.org, v["conversation"]["id"].as_str().unwrap());
    Room { p, c, at, priya, vik, vik_id }
}

impl Room {
    fn ask(&self, t: &str, more: Value) -> Resp {
        let mut body = json!({"question": "Where shall we eat?", "options": ["Pizza", "Thai", "Tacos"]});
        for (k, v) in more.as_object().unwrap() {
            body[k] = v.clone();
        }
        self.p.post(&format!("{}/polls", self.at), t, body)
    }
    fn asked(&self, more: Value) -> String {
        self.p.ok(self.ask(&self.c.rahul, more))["message"]["id"].as_str().unwrap().to_string()
    }
    fn vote(&self, t: &str, m: &str, choices: Value) -> Resp {
        self.p.post(&format!("{}/polls/{m}/votes", self.at), t, json!({"choices": choices}))
    }
    fn close(&self, t: &str, m: &str) -> Resp {
        self.p.post(&format!("{}/polls/{m}/close", self.at), t, json!({}))
    }
    fn polls(&self, t: &str) -> Value {
        self.p.ok(self.p.get(&format!("{}/polls", self.at), t))
    }
    fn events(&self, t: &str) -> Vec<Value> {
        self.p.ok(self.p.get(&format!("/orgs/{}/events?since=0", self.c.w.org), t))["events"].as_array().unwrap().iter().filter(|e| e["type"] == "message.polled").cloned().collect()
    }
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}
fn totals(poll: &Value) -> Vec<i64> {
    poll["options"].as_array().unwrap().iter().map(|o| o["votes"].as_i64().unwrap()).collect()
}

#[test]
fn a_poll_is_a_message_that_people_vote_on_and_change_their_mind_about() {
    let r = room();
    let (p, c) = (&r.p, &r.c);
    let asked = p.ok(r.ask(&c.rahul, json!({"question": "  Where shall\nwe eat? ", "clientId": "one"})));
    let m = asked["message"]["id"].as_str().unwrap().to_string();
    // Its words are a message anybody reads, unread like any other.
    assert_eq!(asked["message"]["body"], "Poll: Where shall we eat?\n1. Pizza\n2. Thai\n3. Tacos");
    assert_eq!(p.ok(p.get(&format!("/orgs/{}/conversations", c.w.org), &c.priya))["conversations"][0]["unread"], 1);
    // Sent twice, it is one poll.
    let again = p.ok(r.ask(&c.rahul, json!({"clientId": "one"})));
    assert_eq!((again["message"]["id"].as_str(), again["poll"]["message"].as_str()), (Some(m.as_str()), Some(m.as_str())));

    let first = p.ok(r.vote(&c.priya, &m, json!([1])));
    assert_eq!(first["poll"]["options"][1], json!({"text": "Thai", "votes": 1, "by": [r.priya]}));
    assert_eq!((first["poll"]["mine"].clone(), first["poll"]["voters"].as_i64()), (json!([1]), Some(1)));
    p.ok(r.vote(&c.priya, &m, json!([1])));
    p.ok(r.vote(&r.vik, &m, json!([1])));
    // Another choice takes the place of the first; none takes the vote back.
    assert_eq!(totals(&p.ok(r.vote(&c.priya, &m, json!([0])))["poll"]), [1, 1, 0]);
    assert_eq!(totals(&p.ok(r.vote(&r.vik, &m, json!([])))["poll"]), [1, 0, 0]);
    let seen = r.polls(&r.vik);
    assert_eq!((seen["canPoll"].as_bool(), seen["canBePrivate"].as_bool(), seen["people"].as_i64()), (Some(true), Some(true), Some(3)));
    assert_eq!((seen["polls"][0]["mine"].clone(), seen["polls"][0]["canVote"].as_bool(), seen["polls"][0]["canClose"].as_bool()), (json!([]), Some(true), Some(false)));
    // The same vote again tells nobody a second time, and an event says neither who nor what.
    let events = r.events(&c.rahul);
    assert_eq!(events.len(), 4, "{events:?}");
    assert!(events.iter().all(|e| e["actorId"].is_null() && e["data"] == json!({"conversation": asked["message"]["conversation"], "message": m, "seq": 1})));

    // One choice, among those there are; two where the poll says so.
    assert_eq!((r.vote(&c.priya, &m, json!([0, 1])).0, r.vote(&c.priya, &m, json!([3])).0), (400, 400));
    let many = r.asked(json!({"multiple": true}));
    let both = p.ok(r.vote(&c.priya, &many, json!([2, 0, 2])))["poll"].clone();
    assert_eq!((totals(&both), both["voters"].as_i64(), both["mine"].clone()), (vec![1, 0, 1], Some(1), json!([0, 2])));

    // It keeps the words people voted on, and goes with its votes when it is taken back.
    let at = format!("{}/messages/{m}", r.at);
    assert_eq!(p.patch(&at, &c.rahul, json!({"body": "Poll: something else"})).0, 400);
    p.ok(p.delete(&at, &c.rahul));
    assert_eq!(r.polls(&c.priya)["polls"].as_array().unwrap().len(), 1);
    assert_eq!(r.vote(&c.priya, &m, json!([0])).0, 404);
}

#[test]
fn a_private_poll_never_says_who_chose_what() {
    let r = room();
    let (p, c) = (&r.p, &r.c);
    let m = r.asked(json!({"private": true}));
    let mut answers = vec![p.ok(r.vote(&c.priya, &m, json!([1]))), p.ok(r.vote(&r.vik, &m, json!([2])))];
    // The author, an org admin, the voter, and everything the portal tells about it.
    answers.extend([r.polls(&c.rahul), r.polls(&c.priya)]);
    answers.extend([p.ok(p.get(&format!("{}/messages", r.at), &c.rahul)), json!(r.events(&c.rahul)), json!(r.events(&c.priya))]);
    answers.push(p.ok(p.get(&format!("/orgs/{}/audit", c.w.org), &c.w.op)));
    answers.push(p.ok(r.close(&c.rahul, &m)));
    answers.push(r.polls(&c.rahul));
    for a in &answers[..7] {
        assert!(!a.to_string().contains(&r.priya) && !a.to_string().contains(&r.vik_id), "{a}");
    }
    for a in &answers {
        assert!(!a.to_string().contains("\"by\"") && !a.to_string().contains("polled\",\"actorId\":\"usr"), "{a}");
    }
    assert!(!answers[7].to_string().contains(&m), "a vote or a poll is in the audit log");
    let last = &answers[9]["polls"][0];
    assert_eq!((totals(last), last["voters"].as_i64(), last["mine"].clone()), (vec![0, 1, 1], Some(2), json!([])));
    assert_eq!(answers[3]["polls"][0]["mine"], json!([1]));

    // Between two people the total would say it.
    let dm = p.ok(p.post(&format!("/orgs/{}/conversations", c.w.org), &c.rahul, json!({"kind": "dm", "members": [format!("user:{}", r.priya)]})))["conversation"]["id"].as_str().unwrap().to_string();
    let at = format!("/orgs/{}/conversations/{dm}/polls", c.w.org);
    let ask = json!({"question": "Lunch?", "options": ["Yes", "No"], "private": true});
    assert_eq!(p.post(&at, &c.rahul, ask).0, 400);
    assert_eq!(p.ok(p.get(&at, &c.rahul))["canBePrivate"], false);
    p.ok(p.post(&at, &c.rahul, json!({"question": "Lunch?", "options": ["Yes", "No"]})));
}

#[test]
fn a_poll_closes_at_its_time_or_when_its_author_says() {
    let r = room();
    let (p, c) = (&r.p, &r.c);
    let m = r.asked(json!({}));
    p.ok(r.vote(&c.priya, &m, json!([0])));
    assert_eq!(r.close(&c.priya, &m).0, 403);
    let done = p.ok(r.close(&c.rahul, &m))["poll"].clone();
    assert_eq!((done["closedAt"].is_number(), done["canVote"].as_bool(), done["canClose"].as_bool()), (true, Some(false), Some(false)));
    let late = r.vote(&r.vik, &m, json!([1]));
    assert_eq!((late.0, late.1["error"]["detail"]["code"].as_str()), (409, Some("poll_closed")));
    // Closed again, it stays closed since then, and says so once.
    assert_eq!(p.ok(r.close(&c.rahul, &m))["poll"]["closedAt"], done["closedAt"]);
    assert_eq!(r.events(&c.priya).len(), 2);

    let at = now() + 900;
    let timed = r.asked(json!({"closesAt": at}));
    p.ok(r.vote(&c.priya, &timed, json!([2])));
    std::thread::sleep(std::time::Duration::from_millis(1_000));
    assert_eq!(r.vote(&c.priya, &timed, json!([1])).0, 409);
    let seen = r.polls(&c.priya)["polls"][1].clone();
    assert_eq!((totals(&seen), seen["closedAt"].as_i64(), seen["canVote"].as_bool()), (vec![0, 0, 1], Some(at), Some(false)));
}

#[test]
fn only_those_who_may_write_there_ask_and_vote() {
    let r = room();
    let (p, c) = (&r.p, &r.c);
    let refused = [
        json!({"question": " "}), json!({"question": "q".repeat(201)}), json!({"options": ["One"]}), json!({"options": ["One", " "]}),
        json!({"options": ["One", "one"]}), json!({"options": (0..11).map(|n| n.to_string()).collect::<Vec<_>>()}),
        json!({"options": ["One", "x".repeat(101)]}), json!({"closesAt": now() - 1_000}), json!({"closesAt": now() + 400 * 86_400_000}),
    ];
    for bad in refused {
        assert_eq!(r.ask(&c.rahul, bad.clone()).0, 400, "{bad}");
    }
    // Nothing of a refused poll is left behind.
    assert_eq!(p.ok(p.get(&format!("{}/messages", r.at), &c.rahul))["messages"], json!([]));

    let m = r.asked(json!({}));
    let plain = p.ok(p.post(&format!("{}/messages", r.at), &c.rahul, json!({"body": "hi"})))["message"]["id"].as_str().unwrap().to_string();
    assert_eq!((r.vote(&c.priya, &plain, json!([0])).0, r.vote(&c.priya, "msg_nowhere", json!([0])).0), (404, 404));
    // Not in the conversation, not in its place, and a guest, who reads but does not write.
    assert_eq!((r.vote(&c.outsider, &m, json!([0])).0, p.get(&format!("{}/polls", r.at), &c.outsider).0), (404, 404));
    assert_eq!(r.vote(&c.lena, &m, json!([0])).0, 403);
    p.ok(p.post(&format!("{}/members", r.at), &c.rahul, json!({"add": [format!("user:{}", me(p, &c.lena))]})));
    let guest = r.polls(&c.lena);
    assert_eq!((guest["canPoll"].as_bool(), guest["polls"][0]["canVote"].as_bool(), guest["polls"].as_array().unwrap().len()), (Some(false), Some(false), 1));
    assert_eq!((r.vote(&c.lena, &m, json!([0])).0, r.ask(&c.lena, json!({})).0), (403, 403));
    // Mail stays as it was sent.
    let mail = p.ok(p.post(&format!("/orgs/{}/conversations", c.w.org), &c.rahul, json!({"kind": "mail", "title": "Plan", "members": [format!("user:{}", r.priya)]})))["conversation"]["id"].as_str().unwrap().to_string();
    let at = format!("/orgs/{}/conversations/{mail}/polls", c.w.org);
    assert_eq!((p.post(&at, &c.rahul, json!({"question": "Q", "options": ["A", "B"]})).0, p.ok(p.get(&at, &c.rahul))["canPoll"].as_bool()), (400, Some(false)));
}
