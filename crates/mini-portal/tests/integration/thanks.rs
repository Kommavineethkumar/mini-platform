//! Thanks between people (docs/PORTAL_API.md, "Thanks"): who sees one, who is told, and what taking it back or off a profile does.

use crate::common;
use common::*;
use serde_json::{json, Value};

struct Room {
    p: TestPortal,
    c: Crew,
    at: String,
    rahul: String,
    priya: String,
    vik: String,
    vik_id: String,
    gus: String,
    gus_id: String,
}

fn me(p: &TestPortal, t: &str) -> String {
    p.ok(p.get("/me", t))["user"]["id"].as_str().unwrap().to_string()
}

/// rahul, priya and vik are in the workspace, gus is a guest of the organisation in none.
fn room() -> Room {
    let p = start();
    let c = crew(&p);
    let (vik, vik_id) = p.join(&c.w.op, &c.w.org, "vik@acme.test", "member", &[&c.w.eng]);
    let (gus, gus_id) = p.join(&c.w.op, &c.w.org, "gus@else.test", "guest", &[]);
    let (rahul, priya, at) = (me(&p, &c.rahul), me(&p, &c.priya), format!("/orgs/{}/thanks", c.w.org));
    Room { p, c, at, rahul, priya, vik, vik_id, gus, gus_id }
}

impl Room {
    fn give(&self, t: &str, more: Value) -> Resp {
        let mut body = json!({"to": [self.vik_id], "words": "You stayed late to help", "seenBy": {"kind": "org"}});
        for (k, v) in more.as_object().unwrap() {
            body[k] = v.clone();
        }
        self.p.post(&self.at, t, body)
    }
    fn given(&self, t: &str, more: Value) -> String {
        self.p.ok(self.give(t, more))["thanks"]["id"].as_str().unwrap().to_string()
    }
    fn list(&self, t: &str, q: &str) -> Value {
        self.p.ok(self.p.get(&format!("{}{q}", self.at), t))
    }
    fn seen(&self, t: &str, q: &str) -> Vec<String> {
        self.list(t, q)["thanks"].as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap().to_string()).collect()
    }
    fn inbox(&self, t: &str) -> Vec<Value> {
        let v = self.p.ok(self.p.get(&format!("/orgs/{}/notifications", self.c.w.org), t));
        v["notifications"].as_array().unwrap().iter().filter(|n| n["why"] == "thanks").cloned().collect()
    }
    fn events(&self, t: &str) -> Vec<Value> {
        self.p.ok(self.p.get(&format!("/orgs/{}/events?since=0", self.c.w.org), t))["events"].as_array().unwrap().iter().filter(|e| e["type"] == "thanks.changed").cloned().collect()
    }
}

#[test]
fn a_person_thanks_others_who_are_told_and_everybody_here_can_read_it() {
    let r = room();
    let made = r.p.ok(r.give(&r.c.rahul, json!({"to": [r.vik_id, r.priya, r.vik_id], "look": "help", "words": "  You stayed late\r\nto help ", "clientId": "one"})));
    let id = made["thanks"]["id"].as_str().unwrap().to_string();
    assert_eq!((made["thanks"]["words"].as_str(), made["thanks"]["look"].as_str(), made["thanks"]["canRemove"].as_bool()), (Some("You stayed late\nto help"), Some("help"), Some(true)));
    // Sent twice, it is one, and each is thanked once, in the order chosen.
    assert_eq!(r.given(&r.c.rahul, json!({"clientId": "one"})), id);
    let seen = r.list(&r.c.w.op, "");
    assert_eq!(seen["thanks"].as_array().unwrap().len(), 1);
    assert_eq!(seen["thanks"][0]["to"].as_array().unwrap().iter().map(|p| p["id"].clone()).collect::<Vec<_>>(), [json!(r.vik_id), json!(r.priya)]);
    assert_eq!(seen["thanks"][0]["from"]["id"], json!(r.rahul));

    let told = r.inbox(&r.vik);
    assert_eq!((told.len(), told[0]["body"].as_str(), told[0]["readAt"].clone()), (1, Some("You stayed late\nto help"), Value::Null));
    assert!(r.inbox(&r.c.rahul).is_empty() && r.inbox(&r.c.w.op).is_empty());
    r.p.ok(r.p.post(&format!("/orgs/{}/notifications/{id}/read", r.c.w.org), &r.vik, json!({})));
    assert!(!r.inbox(&r.vik)[0]["readAt"].is_null() && r.inbox(&r.c.priya)[0]["readAt"].is_null());
    // An event says that something changed, and nothing of it.
    let events = r.events(&r.vik);
    assert!(!events.is_empty() && events.iter().all(|e| e["data"] == json!({}) && e["actorId"].is_null()), "{events:?}");
}

#[test]
fn it_is_seen_only_where_it_was_given() {
    let r = room();
    let (outsider, _) = r.p.join(&r.c.w.op, &r.c.w.org, "ola@acme.test", "member", &[]);
    let ws = r.given(&r.c.rahul, json!({"seenBy": {"kind": "workspace", "id": r.c.w.eng}}));
    assert_eq!((r.seen(&r.c.priya, ""), r.seen(&outsider, ""), r.seen(&r.gus, "")), (vec![ws.clone()], vec![], vec![]));
    assert!(r.events(&outsider).is_empty() && r.events(&r.gus).is_empty());
    assert!(r.seen(&outsider, &format!("?user={}", r.vik_id)).is_empty());
    assert_eq!(r.p.delete(&format!("{}/{ws}", r.at), &outsider).0, 404);

    // A guest reads one for the organisation only when it thanks them, and gives none.
    let all = r.given(&r.c.rahul, json!({}));
    let guest = r.given(&r.c.rahul, json!({"to": [r.gus_id]}));
    assert_eq!((r.seen(&r.gus, ""), r.inbox(&r.gus).len(), r.list(&r.gus, "")["canGive"].as_bool()), (vec![guest.clone()], 1, Some(false)));
    assert_eq!(r.give(&r.gus, json!({})).0, 403);
    assert_eq!(r.seen(&outsider, ""), [guest.clone(), all.clone()]);
    assert_eq!(r.seen(&r.c.priya, &format!("?workspace={}", r.c.w.eng)), [ws.clone()]);

    // Somebody who leaves the workspace leaves what was said there, also when it was said of them, and the inbox forgets it.
    assert_eq!(r.inbox(&r.vik).len(), 2);
    r.p.ok(r.p.delete(&format!("/workspaces/{}/members/{}", r.c.w.eng, r.vik_id), &r.c.w.op));
    assert_eq!((r.seen(&r.vik, ""), r.inbox(&r.vik).len()), (vec![guest, all], 1));
    // Nobody is thanked in a place they cannot open, and nobody thanks where they cannot be.
    let blind = r.give(&r.c.rahul, json!({"seenBy": {"kind": "workspace", "id": r.c.w.eng}}));
    assert_eq!((blind.0, blind.1["error"]["detail"]["code"].as_str()), (400, Some("not_seen")));
    assert_eq!(r.give(&outsider, json!({"seenBy": {"kind": "workspace", "id": r.c.w.eng}})).0, 404);
}

#[test]
fn one_from_a_message_stays_with_that_conversation_and_never_shows_the_message_to_others() {
    let r = room();
    let all = format!("/orgs/{}/conversations", r.c.w.org);
    let conv = r.p.ok(r.p.post(&all, &r.c.rahul, json!({"kind": "channel", "title": "eng", "scope": {"kind": "org", "id": r.c.w.org}, "members": [format!("user:{}", r.vik_id)]})))["conversation"]["id"].as_str().unwrap().to_string();
    let m = r.p.ok(r.p.post(&format!("{all}/{conv}/messages"), &r.vik, json!({"body": "The build is green again"})))["message"]["id"].as_str().unwrap().to_string();
    let here = r.given(&r.c.rahul, json!({"message": m, "seenBy": {"kind": "conversation", "id": conv}}));
    assert_eq!((r.seen(&r.vik, ""), r.seen(&r.c.priya, ""), r.seen(&r.c.w.op, "")), (vec![here.clone()], vec![], vec![]));
    let mine = &r.list(&r.vik, "")["thanks"][0];
    assert_eq!((mine["about"].clone(), mine["seenBy"]["name"].as_str()), (json!({"conversation": conv, "message": m}), Some("eng")));

    // Given to everybody it is read by everybody, and which message it was about is not.
    let wide = r.given(&r.c.rahul, json!({"message": m}));
    let row = &r.list(&r.c.priya, "")["thanks"][0];
    assert!(row["id"] == wide.as_str() && row["about"].is_null() && !row.to_string().contains(&m), "{row}");
    assert_eq!(r.give(&r.c.priya, json!({"message": m})).0, 404);
    // With the message taken back, the words stay and the way to it goes.
    r.p.ok(r.p.delete(&format!("{all}/{conv}/messages/{m}"), &r.vik));
    assert!(r.list(&r.vik, "")["thanks"][0]["about"].is_null());
}

#[test]
fn its_writer_takes_it_back_and_a_person_thanked_takes_it_off_their_profile() {
    let r = room();
    let id = r.given(&r.c.rahul, json!({"to": [r.vik_id, r.priya]}));
    let at = format!("{}/{id}", r.at);
    let (vik, priya) = (format!("?user={}", r.vik_id), format!("?user={}", r.priya));
    assert_eq!((r.p.delete(&at, &r.vik).0, r.p.post(&format!("{at}/profile"), &r.c.rahul, json!({"on": false})).0), (403, 404));
    let off = r.p.ok(r.p.post(&format!("{at}/profile"), &r.vik, json!({"on": false})));
    assert_eq!(off["thanks"]["onProfile"], json!(false));
    // Off theirs alone. They still find it there themselves and can put it back; others read it in the feed.
    assert_eq!((r.seen(&r.c.rahul, &vik), r.seen(&r.c.rahul, &priya), r.seen(&r.vik, &vik), r.seen(&r.c.rahul, "")), (vec![], vec![id.clone()], vec![id.clone()], vec![id.clone()]));
    r.p.ok(r.p.post(&format!("{at}/profile"), &r.vik, json!({"on": true})));
    assert_eq!(r.seen(&r.c.rahul, &vik), [id.clone()]);

    r.p.ok(r.p.delete(&at, &r.c.rahul));
    assert!(r.seen(&r.vik, "").is_empty() && r.inbox(&r.vik).is_empty());
    assert_eq!(r.p.delete(&at, &r.c.rahul).0, 404);
    // An admin can take away words that should not stand there, and that is written down without them.
    let bad = r.given(&r.c.rahul, json!({"words": "Something unkind"}));
    r.p.ok(r.p.delete(&format!("{}/{bad}", r.at), &r.c.w.op));
    let audit = r.p.ok(r.p.get(&format!("/orgs/{}/audit", r.c.w.org), &r.c.w.op)).to_string();
    assert!(audit.contains("thanks.remove") && !audit.contains("unkind"));
}

#[test]
fn it_needs_words_and_people_and_reads_in_pages() {
    let r = room();
    let bad = [json!({"words": " "}), json!({"words": "x".repeat(401)}), json!({"to": []}), json!({"to": [r.rahul]}), json!({"look": "crown"}), json!({"seenBy": {"kind": "everybody"}}), json!({"clientId": ""})];
    for b in bad {
        assert_eq!(r.give(&r.c.rahul, b.clone()).0, 400, "{b}");
    }
    assert_eq!(r.give(&r.c.rahul, json!({"to": ["usr_none"]})).0, 404);
    let mut ids: Vec<String> = Vec::new();
    for i in 0..5 {
        std::thread::sleep(std::time::Duration::from_millis(2));
        ids.insert(0, r.given(&r.c.rahul, json!({"words": format!("Thanks {i}")})));
    }
    let first = r.list(&r.vik, "?limit=2");
    assert_eq!((r.seen(&r.vik, "?limit=2"), first["more"].as_bool()), (ids[..2].to_vec(), Some(true)));
    assert_eq!(r.seen(&r.vik, &format!("?limit=2&before={}", ids[1])), ids[2..4]);
    let last = r.list(&r.vik, &format!("?limit=2&before={}", ids[3]));
    assert_eq!((last["thanks"].as_array().unwrap().len(), last["more"].as_bool()), (1, Some(false)));
    // No answer says how many anybody has.
    assert!(first.as_object().unwrap().keys().all(|k| ["thanks", "more", "canGive"].contains(&k.as_str())));
    for _ in 5..50 {
        r.given(&r.c.rahul, json!({}));
    }
    assert_eq!(r.give(&r.c.rahul, json!({})).0, 429);
}
