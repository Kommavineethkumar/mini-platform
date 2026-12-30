//! Announcements (docs/PORTAL_API.md § Announcements): who may post where, who reads what, confirming, planning, and what
//! the stream says to somebody who may not read one.

use crate::common;
use common::*;
use serde_json::{json, Value};
use std::time::Duration;

struct T {
    p: TestPortal,
    c: Crew,
}

impl T {
    fn new() -> Self {
        let p = start();
        let c = crew(&p);
        Self { p, c }
    }
    fn at(&self, rest: &str) -> String {
        format!("/orgs/{}/announcements{rest}", self.c.w.org)
    }
    fn write(&self, who: &str, body: Value) -> Value {
        self.p.ok(self.p.post(&self.at(""), who, body))["announcement"].clone()
    }
    fn post(&self, who: &str, a: &Value, what: &str, body: Value) -> Resp {
        self.p.post(&self.at(&format!("/{}/{what}", id(a))), who, body)
    }
    fn confirm(&self, who: &str, a: &Value) -> Resp {
        self.post(who, a, "confirm", json!({"revision": a["revision"]}))
    }
    fn titles(&self, who: &str, query: &str) -> Vec<String> {
        titles(&self.p.ok(self.p.get(&self.at(query), who)))
    }
    fn home(&self, who: &str) -> Value {
        self.p.ok(self.p.get(&self.at("/home"), who))
    }
    fn inbox(&self, who: &str) -> Vec<Value> {
        let v = self.p.ok(self.p.get(&format!("/orgs/{}/notifications?apps=1&news=1", self.c.w.org), who));
        v["notifications"].as_array().unwrap().iter().filter(|n| n["kind"] == "announcement").cloned().collect()
    }
}

type Resp = (u16, Value);
fn id(a: &Value) -> &str {
    a["id"].as_str().unwrap()
}
fn titles(v: &Value) -> Vec<String> {
    v["announcements"].as_array().unwrap().iter().map(|a| a["title"].as_str().unwrap().to_string()).collect()
}

#[test]
fn admins_post_to_everyone_and_workspace_admins_to_their_workspace() {
    let t = T::new();
    let c = &t.c;
    // A member posts nowhere; whoever manages a workspace posts there and not to the organisation.
    assert_eq!(t.p.post(&t.at(""), &c.rahul, json!({"title": "Hello"})).0, 403);
    assert_eq!(t.p.post(&t.at(""), &c.rahul, json!({"title": "Hello", "workspaceId": c.w.eng})).0, 403);
    assert_eq!(t.p.post(&t.at(""), &c.priya, json!({"title": "Hello"})).0, 403);
    // A workspace they cannot see is not there for them.
    assert_eq!(t.p.post(&t.at(""), &c.priya, json!({"title": "Hello", "workspaceId": c.w.support})).0, 404);
    t.write(&c.w.op, json!({"title": "Office closed on Friday", "body": "Back on **Monday**."}));
    t.write(&c.priya, json!({"title": "Standup moves to ten", "workspaceId": c.w.eng}));
    assert_eq!(t.titles(&c.rahul, ""), ["Standup moves to ten", "Office closed on Friday"]);
    // Olga is not in Engineering; Lena is a guest there and was let into neither.
    assert_eq!(t.titles(&c.outsider, ""), ["Office closed on Friday"]);
    assert!(t.titles(&c.lena, "").is_empty());
    // The admin can open the workspace's one, but it was not written for them, so their Home leaves it alone.
    assert_eq!(t.titles(&c.w.op, "").len(), 2);
    assert!(titles(&t.home(&c.w.op)).is_empty());
    let may = |who: &str| t.home(who)["mayPost"].clone();
    assert_eq!(may(&c.rahul), json!({"org": false, "workspaces": []}));
    assert_eq!(may(&c.priya)["workspaces"][0]["name"], "Engineering");
    assert_eq!((may(&c.priya)["org"].clone(), may(&c.w.op)["org"].clone()), (json!(false), json!(true)));
    // Words are found in the title and the text, and a wildcard is only a letter.
    assert_eq!(t.titles(&c.rahul, "?q=monday"), ["Office closed on Friday"]);
    assert!(t.titles(&c.rahul, "?q=%25").is_empty());
}

#[test]
fn guests_read_one_only_when_its_author_lets_them() {
    let t = T::new();
    let c = &t.c;
    let closed = t.write(&c.w.op, json!({"title": "Plans for next year"}));
    let open = t.write(&c.w.op, json!({"title": "New door code day", "guests": true, "askConfirm": true}));
    assert_eq!(t.titles(&c.lena, ""), ["New door code day"]);
    assert_eq!(t.p.get(&t.at(&format!("/{}", id(&closed))), &c.lena).0, 404);
    assert_eq!(t.post(&c.lena, &closed, "seen", json!({})).0, 404);
    assert_eq!(t.confirm(&c.lena, &open).0, 200);
    let reach = |q: &str| t.p.ok(t.p.get(&t.at(&format!("/audience{q}")), &c.w.op));
    // Priya, Rahul and Olga; Lena is the guest. The author is not counted.
    assert_eq!(reach(""), json!({"people": 3, "guests": 1}));
    assert_eq!(reach("?guests=1"), json!({"people": 4, "guests": 1}));
    assert_eq!(t.p.get(&t.at("/audience"), &c.priya).0, 403);
}

#[test]
fn confirming_is_counted_by_name_for_those_who_post_and_for_nobody_else() {
    let t = T::new();
    let c = &t.c;
    let a = t.write(&c.w.op, json!({"title": "New travel rules", "body": "Book two weeks ahead.", "askConfirm": true, "confirmBy": "2027-01-15"}));
    assert_eq!((t.home(&c.rahul)["waiting"].clone(), t.inbox(&c.rahul).len()), (json!(1), 1));
    assert_eq!((t.inbox(&c.rahul)[0]["confirm"].clone(), t.inbox(&c.rahul)[0]["readAt"].clone()), (json!(true), Value::Null));
    // Opening it is not confirming it: it stays on Home and unread in the inbox.
    t.p.ok(t.p.post(&format!("/orgs/{}/notifications/{}/read", c.w.org, id(&t.inbox(&c.rahul)[0])), &c.rahul, json!({})));
    assert_eq!(t.home(&c.rahul)["announcements"][0]["toConfirm"], json!(true));
    assert!(t.inbox(&c.rahul)[0]["readAt"].is_null());
    let mine = t.p.ok(t.confirm(&c.rahul, &a))["announcement"].clone();
    assert_eq!((mine["toConfirm"].clone(), mine["confirmedAt"].is_i64()), (json!(false), true));
    // Twice says the same, and the first time stands.
    assert_eq!(t.p.ok(t.confirm(&c.rahul, &a))["announcement"]["confirmedAt"], mine["confirmedAt"]);
    assert!(titles(&t.home(&c.rahul)).is_empty());
    assert!(t.inbox(&c.rahul)[0]["readAt"].is_i64());
    // Nobody but those who may post there is told who did, or how many.
    assert!(mine["counts"].is_null());
    assert_eq!(t.p.get(&t.at(&format!("/{}/readers", id(&a))), &c.rahul).0, 403);
    let r = t.p.ok(t.p.get(&t.at(&format!("/{}/readers", id(&a))), &c.w.op));
    let names = |k: &str| r[k].as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!((names("confirmed"), names("waiting")), (vec!["rahul".to_string()], vec!["olga".to_string(), "priya".to_string()]));
    assert_eq!((r["audience"].clone(), r["seen"].clone()), (json!(3), json!(1)));
    // The author is not asked.
    assert_eq!(t.confirm(&c.w.op, &a).0, 403);
}

#[test]
fn a_correction_can_ask_again_and_nobody_confirms_words_they_did_not_see() {
    let t = T::new();
    let c = &t.c;
    let a = t.write(&c.w.op, json!({"title": "Rules", "body": "One.", "askConfirm": true}));
    t.p.ok(t.confirm(&c.rahul, &a));
    let path = t.at(&format!("/{}", id(&a)));
    // A small correction leaves the confirmations; the words Priya has open are old now, so hers is refused until she reads the new ones.
    let b = t.p.ok(t.p.patch(&path, &c.w.op, json!({"revision": 1, "body": "One!"})))["announcement"].clone();
    assert_eq!((b["counts"]["confirmed"].clone(), b["editedAt"].is_i64(), b["editedBy"].clone()), (json!(1), true, json!("Admin")));
    let (status, refused) = t.confirm(&c.priya, &a);
    assert_eq!((status, refused["error"]["detail"]["code"].clone()), (409, json!("announcement_changed")), "{refused}");
    assert_eq!(t.confirm(&c.priya, &b).0, 200);
    // Two people editing at once: the second is told, and nothing is written over.
    assert_eq!(t.p.patch(&path, &c.w.op, json!({"revision": 1, "body": "Mine"})).0, 409);
    let again = t.p.ok(t.p.patch(&path, &c.w.op, json!({"revision": 2, "body": "One and two.", "askAgain": true})))["announcement"].clone();
    assert_eq!(again["counts"]["confirmed"], json!(0));
    let on_home = t.home(&c.rahul)["announcements"][0].clone();
    assert_eq!((on_home["toConfirm"].clone(), on_home["askedAgain"].clone()), (json!(true), json!(true)));
    assert_eq!(t.home(&c.outsider)["announcements"][0]["askedAgain"], json!(false));
    // They were asked just now, so a reminder waits.
    assert_eq!(t.post(&c.w.op, &a, "remind", json!({})).0, 409);
    // A member changes nothing.
    assert_eq!(t.p.patch(&path, &c.rahul, json!({"revision": 3, "title": "Ha"})).0, 403);
}

#[test]
fn a_reminder_brings_it_back_to_those_who_have_not_confirmed() {
    let t = T::new();
    let c = &t.c;
    let a = t.write(&c.w.op, json!({"title": "Rules", "askConfirm": true}));
    t.p.ok(t.confirm(&c.rahul, &a));
    let before = id(&t.inbox(&c.priya)[0]).to_string();
    assert_eq!(t.p.ok(t.post(&c.w.op, &a, "remind", json!({})))["reminded"], json!(2));
    // A row of its own, so that it arrives as news; the one who confirmed hears nothing.
    assert_ne!(id(&t.inbox(&c.priya)[0]), before);
    assert!(t.inbox(&c.rahul)[0]["readAt"].is_i64());
    // The words did not change, so whoever has it open can still confirm.
    assert_eq!(t.confirm(&c.priya, &a).0, 200);
    assert_eq!(t.post(&c.w.op, &a, "remind", json!({})).0, 409);
    assert_eq!(t.post(&c.rahul, &a, "remind", json!({})).0, 403);
}

#[test]
fn taken_down_is_gone_for_readers_and_can_be_put_back_or_deleted() {
    let t = T::new();
    let c = &t.c;
    let a = t.write(&c.w.op, json!({"title": "Wrong day", "pinnedUntil": mini_portal::mini_contract::now_ms() + 86_400_000}));
    assert_eq!(titles(&t.home(&c.rahul)), ["Wrong day"]);
    let path = t.at(&format!("/{}", id(&a)));
    assert_eq!(t.p.delete(&path, &c.w.op).0, 409);
    t.p.ok(t.post(&c.w.op, &a, "take-down", json!({})));
    assert!(titles(&t.home(&c.rahul)).is_empty() && t.inbox(&c.rahul).is_empty());
    assert_eq!(t.p.get(&path, &c.rahul).0, 404);
    assert!(t.titles(&c.rahul, "?state=down").is_empty());
    assert_eq!(t.titles(&c.w.op, "?state=down"), ["Wrong day"]);
    assert_eq!(t.p.patch(&path, &c.w.op, json!({"revision": 2, "title": "Right day"})).0, 409);
    t.p.ok(t.post(&c.w.op, &a, "put-back", json!({})));
    assert_eq!(t.titles(&c.rahul, ""), ["Wrong day"]);
    t.p.ok(t.post(&c.w.op, &a, "take-down", json!({})));
    t.p.ok(t.p.delete(&path, &c.w.op));
    assert!(t.titles(&c.w.op, "?state=down").is_empty());
}

#[test]
fn a_planned_one_goes_out_at_its_time_and_never_in_the_name_of_somebody_who_may_not_post() {
    let t = T::new();
    let c = &t.c;
    let now = mini_portal::mini_contract::now_ms();
    let store = t.p.portal.as_ref().unwrap().state().store.clone();
    let sweep = |at: i64| t.p.rt.block_on(mini_portal::sweep::run_once(&store, at)).announcements;
    let a = t.write(&c.priya, json!({"title": "Tomorrow", "workspaceId": c.w.eng, "publishAt": now + 3_600_000}));
    assert_eq!(a["state"], "planned");
    assert!(t.titles(&c.rahul, "").is_empty() && t.titles(&c.rahul, "?state=planned").is_empty());
    assert_eq!(t.titles(&c.priya, "?state=planned"), ["Tomorrow"]);
    assert_eq!((sweep(now + 60_000), sweep(now + 3_600_001)), (None, Some(1)));
    assert_eq!(t.titles(&c.rahul, ""), ["Tomorrow"]);
    assert_eq!(sweep(now + 3_600_001), None);
    // Priya plans another and stops managing the workspace before its time: it waits for somebody who may post it.
    let b = t.write(&c.priya, json!({"title": "Later", "workspaceId": c.w.eng, "publishAt": now + 3_600_000}));
    t.p.ok(t.p.put(&format!("/workspaces/{}/members", c.w.eng), &c.w.op, json!({"members": [{"userId": c.priya_id, "role": "member"}, {"userId": c.rahul_id, "role": "member"}]})));
    assert_eq!(sweep(now + 3_600_001), Some(1));
    assert_eq!(t.titles(&c.rahul, ""), ["Tomorrow"]);
    let held = t.p.ok(t.p.get(&t.at(&format!("/{}", id(&b))), &c.w.op))["announcement"].clone();
    assert_eq!(held["state"], "held");
    t.p.ok(t.p.patch(&t.at(&format!("/{}", id(&b))), &c.w.op, json!({"revision": held["revision"], "publishNow": true})));
    // The sweep's clock stood an hour ahead, so the first one still leads the list.
    assert_eq!(t.titles(&c.rahul, ""), ["Tomorrow", "Later"]);
}

#[test]
fn bad_input_names_its_field_and_a_retry_posts_once() {
    let t = T::new();
    let c = &t.c;
    let now = mini_portal::mini_contract::now_ms();
    for (body, field) in [
        (json!({"title": "  "}), "title"),
        (json!({"title": "x".repeat(121)}), "title"),
        (json!({"title": "a", "body": "x".repeat(10_001)}), "body"),
        (json!({"title": "a", "askConfirm": true, "confirmBy": "2027-02-30"}), "confirmBy"),
        (json!({"title": "a", "pinnedUntil": now - 1}), "pinnedUntil"),
        (json!({"title": "a", "publishAt": now + 400 * 86_400_000i64}), "publishAt"),
    ] {
        let (status, v) = t.p.post(&t.at(""), &c.w.op, body);
        assert_eq!((status, v["error"]["detail"]["field"].clone()), (400, json!(field)), "{v}");
    }
    let first = t.write(&c.w.op, json!({"title": "Once", "clientKey": "k-1"}));
    let again = t.p.ok(t.p.post(&t.at(""), &c.w.op, json!({"title": "Once", "clientKey": "k-1"})));
    assert_eq!((id(&first), again["created"].clone()), (id(&again["announcement"]), json!(false)));
    // The archive comes in pages.
    for n in 0..4 {
        t.write(&c.w.op, json!({"title": format!("News {n}")}));
    }
    let page = t.p.ok(t.p.get(&t.at("?limit=3"), &c.rahul));
    assert_eq!(titles(&page), ["News 3", "News 2", "News 1"]);
    let rest = t.p.ok(t.p.get(&t.at(&format!("?limit=3&before={}", page["next"].as_str().unwrap())), &c.rahul));
    assert_eq!((titles(&rest), rest["next"].clone()), (vec!["News 0".to_string(), "Once".to_string()], Value::Null));
}

#[test]
fn the_stream_says_only_that_something_changed_and_a_confirmation_only_reaches_the_author() {
    let t = T::new();
    let c = &t.c;
    let path = format!("/orgs/{}/events", c.w.org);
    let guest = t.p.sse(&path, &c.lena, None);
    let member = t.p.sse(&path, &c.rahul, None);
    let author = t.p.sse(&path, &c.w.op, None);
    let a = t.write(&c.w.op, json!({"title": "Secret plan", "askConfirm": true}));
    for s in [&guest, &member] {
        let heard = s.collect_until("announcement.changed", Duration::from_secs(5)).expect("announcement.changed");
        let e = heard.last().unwrap().json();
        assert_eq!((e["data"].clone(), e["actorId"].clone(), e["target"]["id"].clone()), (json!({}), Value::Null, json!(c.w.org)));
        assert!(!e.to_string().contains(id(&a)));
    }
    t.p.ok(t.confirm(&c.rahul, &a));
    assert!(author.collect_until("announcement.confirmed", Duration::from_secs(5)).is_some());
    assert!(member.collect_for(Duration::from_millis(300)).iter().all(|f| !format!("{:?}", f.json()).contains("announcement.confirmed")));
}

#[test]
fn a_time_that_passed_however_long_ago_means_now() {
    let t = T::new();
    for at in [i64::MIN, -1, 0] {
        t.write(&t.c.w.op, json!({"title": format!("At {at}"), "publishAt": at}));
    }
    assert_eq!(t.titles(&t.c.rahul, "").len(), 3);
}
