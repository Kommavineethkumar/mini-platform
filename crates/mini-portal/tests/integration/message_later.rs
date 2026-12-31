//! Messages that wait for their time and messages people saved (docs/PORTAL_API.md, "Send later", "Save a message"): whose they
//! are, that one goes once, and what is told when one cannot.

use crate::common;
use common::*;
use mini_portal::message_due::{run_once, Done};
use mini_portal::store::sqlite::message_later::LaterRow;
use serde_json::{json, Value};

const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

struct Room {
    p: TestPortal,
    c: Crew,
    /// The org's conversations.
    all: String,
    id: String,
    vik: String,
    vik_id: String,
}

fn room() -> Room {
    let p = start();
    let c = crew(&p);
    let (vik, vik_id) = p.join(&c.w.op, &c.w.org, "vik@acme.test", "member", &[&c.w.eng]);
    let all = format!("/orgs/{}/conversations", c.w.org);
    let v = p.ok(p.post(&all, &c.rahul, json!({"kind": "channel", "title": "eng", "scope": {"kind": "workspace", "id": c.w.eng}, "members": [format!("user:{vik_id}")]})));
    let id = v["conversation"]["id"].as_str().unwrap().to_string();
    Room { p, c, all, id, vik, vik_id }
}

fn now() -> i64 {
    mini_portal::mini_contract::now_ms()
}

impl Room {
    fn later(&self, t: &str, more: Value) -> Resp {
        let mut body = json!({"body": "Good morning", "sendAt": now() + HOUR});
        for (k, v) in more.as_object().unwrap() {
            body[k] = v.clone();
        }
        self.p.post(&format!("{}/{}/later", self.all, self.id), t, body)
    }
    fn waits(&self, t: &str, more: Value) -> String {
        self.p.ok(self.later(t, more))["later"]["id"].as_str().unwrap().to_string()
    }
    fn waiting(&self, t: &str) -> Vec<Value> {
        self.p.ok(self.p.get(&format!("{}/later", self.all), t))["later"].as_array().unwrap().clone()
    }
    fn said(&self, t: &str) -> Vec<String> {
        let v = self.p.ok(self.p.get(&format!("{}/{}/messages", self.all, self.id), t));
        v["messages"].as_array().unwrap().iter().map(|m| m["body"].as_str().unwrap().to_string()).collect()
    }
    fn say(&self, t: &str, body: &str) -> String {
        self.p.ok(self.p.post(&format!("{}/{}/messages", self.all, self.id), t, json!({"body": body})))["message"]["id"].as_str().unwrap().to_string()
    }
    /// A round of the portal's clock, `ahead` from now.
    fn round(&self, ahead: i64) -> Done {
        self.p.rt.block_on(run_once(self.p.portal.as_ref().unwrap().state(), now() + ahead))
    }
    fn save(&self, t: &str, m: &str, body: Value) -> Resp {
        self.p.post(&format!("{}/{}/messages/{m}/saved", self.all, self.id), t, body)
    }
    fn saved(&self, t: &str) -> Vec<Value> {
        self.p.ok(self.p.get(&format!("{}/saved", self.all), t))["saved"].as_array().unwrap().clone()
    }
    fn inbox(&self, t: &str, why: &str) -> Vec<Value> {
        let v = self.p.ok(self.p.get(&format!("/orgs/{}/notifications", self.c.w.org), t));
        v["notifications"].as_array().unwrap().iter().filter(|n| n["why"] == why).cloned().collect()
    }
    fn events(&self, t: &str, kind: &str) -> usize {
        self.p.ok(self.p.get(&format!("/orgs/{}/events?since=0", self.c.w.org), t))["events"].as_array().unwrap().iter().filter(|e| e["type"] == kind).count()
    }
}

#[test]
fn a_message_waits_unseen_and_goes_once_at_its_time() {
    let r = room();
    let first = r.say(&r.vik, "Anyone in early tomorrow?");
    let id = r.waits(&r.c.rahul, json!({"clientId": "one", "replyTo": first}));
    // Sent twice, it waits once.
    assert_eq!(r.waits(&r.c.rahul, json!({"clientId": "one", "replyTo": first})), id);
    let mine = r.waiting(&r.c.rahul);
    assert_eq!((mine.len(), mine[0]["body"].as_str(), mine[0]["conversation"].as_str(), mine[0]["replyTo"].as_str()), (1, Some("Good morning"), Some(r.id.as_str()), Some(first.as_str())));

    // Nobody else learns of it: not in a list, an event or the audit log, and it is no message yet.
    assert!(r.waiting(&r.vik).is_empty() && r.waiting(&r.c.w.op).is_empty());
    assert_eq!((r.events(&r.c.rahul, "message.later") > 0, r.events(&r.vik, "message.later"), r.events(&r.c.w.op, "message.later")), (true, 0, 0));
    assert_eq!(r.said(&r.vik), ["Anyone in early tomorrow?"]);
    let audit = r.p.ok(r.p.get(&format!("/orgs/{}/audit", r.c.w.org), &r.c.w.op)).to_string();
    assert!(!audit.contains("Good morning") && !audit.contains(&id));

    assert_eq!(r.round(0), Done::default());
    assert_eq!(r.round(HOUR + 1_000), Done { sent: 1, ..Done::default() });
    assert_eq!(r.round(HOUR + 2_000), Done::default());
    assert_eq!(r.said(&r.vik), ["Anyone in early tomorrow?", "Good morning"]);
    assert!(r.waiting(&r.c.rahul).is_empty());
    // It is a message like any other: it answers the one it was written to, and that one's writer is told.
    assert_eq!(r.inbox(&r.vik, "reply").len(), 1);
    assert_eq!(r.events(&r.vik, "message.created"), 2);
}

#[test]
fn its_writer_changes_sends_or_cancels_it_and_nobody_else_can() {
    let r = room();
    let t = &r.c.rahul;
    let id = r.waits(t, json!({}));
    let at = format!("{}/later/{id}", r.all);
    for other in [&r.vik, &r.c.w.op] {
        assert_eq!((r.p.patch(&at, other, json!({"body": "x"})).0, r.p.delete(&at, other).0, r.p.post(&format!("{at}/send"), other, json!({})).0), (404, 404, 404));
    }
    let when = now() + DAY;
    let changed = r.p.ok(r.p.patch(&at, t, json!({"body": "Good evening", "sendAt": when})));
    assert_eq!((changed["later"]["body"].as_str(), changed["later"]["sendAt"].as_i64()), (Some("Good evening"), Some(when)));
    assert_eq!(r.round(HOUR + 1_000), Done::default());

    let sent = r.p.ok(r.p.post(&format!("{at}/send"), t, json!({})));
    assert_eq!(sent["message"]["body"], "Good evening");
    assert_eq!((r.p.post(&format!("{at}/send"), t, json!({})).0, r.said(&r.vik).len()), (404, 1));

    let gone = r.waits(t, json!({"body": "Never mind"}));
    r.p.ok(r.p.delete(&format!("{}/later/{gone}", r.all), t));
    assert_eq!((r.round(2 * HOUR), r.said(&r.vik).len()), (Done::default(), 1));

    // Words and a time that is to come, within a year; somebody in the conversation; a message of it to answer.
    let bad = [json!({"body": "  "}), json!({"sendAt": now() - HOUR}), json!({"sendAt": now() + 400 * DAY}), json!({"clientId": ""})];
    assert!(bad.into_iter().all(|b| r.later(t, b).0 == 400));
    assert_eq!((r.later(&r.c.priya, json!({})).0, r.later(t, json!({"replyTo": "msg_none"})).0), (403, 404));
}

#[test]
fn whether_it_may_go_is_decided_at_its_time_and_its_writer_is_told_why_not() {
    let r = room();
    let id = r.waits(&r.vik, json!({"body": "See you at the office"}));
    r.waits(&r.c.rahul, json!({"body": "Still here"}));
    r.p.ok(r.p.delete(&format!("/workspaces/{}/members/{}", r.c.w.eng, r.vik_id), &r.c.w.op));
    // One that cannot go does not hold up the next.
    assert_eq!(r.round(HOUR + 1_000), Done { sent: 1, failed: 1, reminded: 0 });
    assert_eq!(r.said(&r.c.rahul), ["Still here"]);

    let left = r.waiting(&r.vik);
    assert!(left[0]["failed"].as_str().unwrap().contains("access"), "{left:?}");
    let told = r.inbox(&r.vik, "unsent");
    assert_eq!((told.len(), told[0]["title"].clone(), told[0]["readAt"].clone()), (1, Value::Null, Value::Null));
    assert!(r.inbox(&r.c.rahul, "unsent").is_empty());
    r.p.ok(r.p.post(&format!("/orgs/{}/notifications/{id}/read", r.c.w.org), &r.vik, json!({})));
    assert!(!r.inbox(&r.vik, "unsent")[0]["readAt"].is_null());
    // It is not tried again by itself; with its place back and a new time it goes.
    assert_eq!(r.round(2 * HOUR), Done::default());
    r.p.ok(r.p.post(&format!("/workspaces/{}/members", r.c.w.eng), &r.c.w.op, json!({"userId": r.vik_id, "role": "member"})));
    r.p.ok(r.p.post(&format!("{}/{}/members", r.all, r.id), &r.c.rahul, json!({"add": [format!("user:{}", r.vik_id)]})));
    r.p.ok(r.p.patch(&format!("{}/later/{id}", r.all), &r.vik, json!({"sendAt": now() + HOUR})));
    assert!(r.inbox(&r.vik, "unsent").is_empty());
    assert_eq!(r.round(HOUR + 1_000).sent, 1);
    assert_eq!(r.said(&r.c.rahul), ["Still here", "See you at the office"]);
}

#[test]
fn the_words_outlive_a_conversation_that_is_gone() {
    let r = room();
    r.waits(&r.vik, json!({"body": "Thanks all"}));
    r.p.ok(r.p.delete(&format!("/workspaces/{}", r.c.w.eng), &r.c.w.op));
    assert_eq!(r.waiting(&r.vik).len(), 1);
    assert_eq!(r.round(HOUR + 1_000).failed, 1);
    let left = &r.waiting(&r.vik)[0];
    assert_eq!((left["body"].as_str(), left["failed"].as_str().map(|w| w.contains("gone")), r.inbox(&r.vik, "unsent").len()), (Some("Thanks all"), Some(true), 1));
}

#[test]
fn one_that_did_not_go_to_a_person_says_to_whom() {
    let r = room();
    let v = r.p.ok(r.p.post(&r.all, &r.c.rahul, json!({"kind": "dm", "members": [format!("user:{}", r.vik_id)]})));
    let dm = v["conversation"]["id"].as_str().unwrap();
    r.p.ok(r.p.post(&format!("{}/{dm}/later", r.all), &r.c.rahul, json!({"body": "Happy birthday", "sendAt": now() + HOUR})));
    assert_eq!(r.round(3 * DAY).failed, 1);
    let told = r.inbox(&r.c.rahul, "unsent");
    let name = r.p.ok(r.p.get("/me", &r.vik))["user"]["name"].clone();
    assert_eq!((told[0]["title"].clone(), told[0]["conversationId"].as_str()), (name, Some(dm)));
}

#[test]
fn a_portal_that_was_off_sends_what_is_a_little_late_and_asks_about_the_rest() {
    let r = room();
    r.waits(&r.c.rahul, json!({"body": "Two hours late"}));
    assert_eq!(r.round(3 * HOUR).sent, 1);
    let old = r.waits(&r.c.rahul, json!({"body": "Days late"}));
    assert_eq!(r.round(3 * DAY), Done { failed: 1, ..Done::default() });
    assert!(r.waiting(&r.c.rahul)[0]["failed"].as_str().unwrap().contains("was off"));
    r.p.ok(r.p.post(&format!("{}/later/{old}/send", r.all), &r.c.rahul, json!({})));
    assert_eq!(r.said(&r.vik), ["Two hours late", "Days late"]);
}

#[test]
fn a_person_keeps_a_hundred_waiting_at_most() {
    let r = room();
    let user = r.p.ok(r.p.get("/me", &r.c.rahul))["user"]["id"].as_str().unwrap().to_string();
    let (org, conv) = (r.p.ok(r.p.get("/me", &r.c.rahul))["orgs"][0]["id"].as_str().unwrap().to_string(), r.id.clone());
    r.p.rt
        .block_on(r.p.portal.as_ref().unwrap().state().store.write(move |tx| {
            for i in 0..100 {
                tx.later_put(&LaterRow {
                    id: format!("ltr_{i}"), org_id: org.clone(), conversation_id: conv.clone(), user_id: user.clone(), body: "x".into(), subject: None, reply_to: None,
                    client_id: None, send_at: now() + DAY, created_at: 0, failed: None, failed_at: None, read_at: None,
                })?;
            }
            Ok(())
        }))
        .unwrap();
    let full = r.later(&r.c.rahul, json!({}));
    assert_eq!((full.0, full.1["error"]["detail"]["code"].as_str()), (409, Some("too_many")), "{:?}", full.1);
}

#[test]
fn a_message_is_saved_for_oneself_and_comes_back_when_asked() {
    let r = room();
    let m = r.say(&r.vik, "The door code changes on Monday");
    let other = r.say(&r.vik, "And the wifi too");
    let kept = r.p.ok(r.save(&r.c.rahul, &m, json!({"on": true, "remindAt": now() + HOUR})));
    assert_eq!(kept["saved"]["message"]["body"], "The door code changes on Monday");
    r.p.ok(r.save(&r.c.rahul, &other, json!({"on": true})));
    r.p.ok(r.save(&r.c.rahul, &other, json!({"on": true})));
    assert_eq!(r.saved(&r.c.rahul).len(), 2);
    // Its writer does not learn of it, nor anybody else.
    assert!(r.saved(&r.vik).is_empty() && r.saved(&r.c.w.op).is_empty());
    assert_eq!((r.events(&r.vik, "message.saved"), r.events(&r.c.w.op, "message.saved")), (0, 0));

    assert_eq!(r.round(0), Done::default());
    assert_eq!(r.round(HOUR + 1_000), Done { reminded: 1, ..Done::default() });
    assert_eq!(r.round(HOUR + 2_000), Done::default());
    let told = r.inbox(&r.c.rahul, "saved");
    assert_eq!((told.len(), told[0]["messageId"].as_str(), told[0]["title"].as_str()), (1, Some(m.as_str()), Some("eng")));
    r.p.ok(r.p.post(&format!("/orgs/{}/notifications/{}/read", r.c.w.org, told[0]["id"].as_str().unwrap()), &r.c.rahul, json!({})));
    assert!(!r.inbox(&r.c.rahul, "saved")[0]["readAt"].is_null());
    let row = r.saved(&r.c.rahul).into_iter().find(|x| x["id"] == m.as_str()).unwrap();
    assert!(row["remindAt"].is_null() && row["remindedAt"].is_i64(), "{row}");

    r.p.ok(r.save(&r.c.rahul, &m, json!({"on": false})));
    assert!(r.inbox(&r.c.rahul, "saved").is_empty());
    assert_eq!(r.saved(&r.c.rahul).iter().map(|x| x["id"].clone()).collect::<Vec<_>>(), [json!(other)]);
}

#[test]
fn what_is_saved_is_read_as_it_is_now_by_who_may_read_it() {
    let r = room();
    let m = r.say(&r.c.rahul, "Meet at six");
    assert_eq!((r.save(&r.c.priya, &m, json!({"on": true})).0, r.save(&r.vik, "msg_none", json!({"on": true})).0), (403, 404));
    assert_eq!(r.save(&r.vik, &m, json!({"on": true, "remindAt": now() - HOUR})).0, 400);
    r.p.ok(r.save(&r.vik, &m, json!({"on": true, "remindAt": now() + HOUR})));
    let at = format!("{}/{}/messages/{m}", r.all, r.id);
    r.p.ok(r.p.patch(&at, &r.c.rahul, json!({"body": "Meet at seven"})));
    assert_eq!(r.saved(&r.vik)[0]["message"]["body"], "Meet at seven");

    // Somebody who may not read it any more keeps the place, not the words, and can still take it out.
    r.p.ok(r.p.delete(&format!("/workspaces/{}/members/{}", r.c.w.eng, r.vik_id), &r.c.w.op));
    r.round(HOUR + 1_000);
    assert!(r.saved(&r.vik)[0]["message"].is_null() && r.inbox(&r.vik, "saved").is_empty());
    r.p.ok(r.save(&r.vik, &m, json!({"on": false})));
    assert!(r.saved(&r.vik).is_empty());

    r.p.ok(r.save(&r.c.rahul, &m, json!({"on": true})));
    r.p.ok(r.p.delete(&at, &r.c.rahul));
    let row = &r.saved(&r.c.rahul)[0];
    assert!(row["message"].is_null() && row["id"] == m.as_str());
    assert_eq!(r.save(&r.c.rahul, &m, json!({"on": true})).0, 400);
}

#[test]
fn a_retried_message_is_the_one_from_before_only_in_its_own_conversation() {
    let r = room();
    let key = json!({"clientId": "tap-1"});
    let first = r.waits(&r.c.rahul, key.clone());
    assert_eq!(r.waits(&r.c.rahul, key), first, "asked again, it waits once");
    let other = r.p.ok(r.p.post(&r.all, &r.c.rahul, json!({"kind": "dm", "members": [format!("user:{}", r.vik_id)]})))["conversation"]["id"].as_str().unwrap().to_string();
    let refused = r.p.post(&format!("{}/{other}/later", r.all), &r.c.rahul, json!({"body": "Only for Vik", "sendAt": now() + HOUR, "clientId": "tap-1"}));
    assert_eq!((refused.0, refused.1["error"]["detail"]["code"].as_str()), (409, Some("client_id_reused")));
    assert_eq!(r.waiting(&r.c.rahul).len(), 1);
}
