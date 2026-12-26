//! Time away (docs/PORTAL_API.md § Time away): who may read it, what is refused, who covers, and what the stream and the
//! audit log never say.

use crate::common;
use common::*;
use mini_portal::service::gateway::month_and_day;
use serde_json::{json, Value};
use std::time::Duration;

const DAY: i64 = 86_400_000;

struct T {
    p: TestPortal,
    c: Crew,
    now: i64,
}

impl T {
    fn new() -> Self {
        let p = start();
        let c = crew(&p);
        Self { p, c, now: mini_portal::mini_contract::now_ms() }
    }
    fn at(&self, rest: &str) -> String {
        format!("/orgs/{}/time-away{rest}", self.c.w.org)
    }
    /// The day `n` days from now.
    fn day(&self, n: i64) -> String {
        month_and_day(self.now + n * DAY).1
    }
    fn span(&self, from: i64, until: i64) -> Value {
        json!({"from": self.day(from), "until": self.day(until)})
    }
    fn add(&self, who: &str, body: Value) -> Value {
        self.p.ok(self.p.post(&self.at(""), who, body))["entry"].clone()
    }
    fn read(&self, who: &str) -> Value {
        self.p.ok(self.p.get(&self.at(""), who))
    }
    fn one(&self, a: &Value) -> String {
        self.at(&format!("/{}", a["id"].as_str().unwrap()))
    }
    fn refused(&self, who: &str, body: Value) -> (u16, Value) {
        let (status, v) = self.p.post(&self.at(""), who, body);
        (status, v["error"]["detail"].clone())
    }
}

#[test]
fn members_read_it_and_guests_are_told_no() {
    let t = T::new();
    let c = &t.c;
    let mut body = t.span(0, 5);
    body["note"] = json!("The files are in the team folder.");
    body["coverId"] = json!(c.priya_id);
    let a = t.add(&c.rahul, body.clone());
    let seen = t.read(&c.outsider)["away"][0].clone();
    assert_eq!((seen["userId"].clone(), seen["until"].clone(), seen["note"].clone()), (json!(c.rahul_id), json!(t.day(5)), json!("The files are in the team folder.")));
    assert_eq!(seen["cover"]["userId"], json!(c.priya_id));
    // What passed between the two is for the two.
    assert!(seen.get("coverSeen").is_none() && seen.get("coverLeft").is_none() && seen.get("coverDeclined").is_none());
    // A guest reads names and nothing else in this organisation, and enters nothing.
    assert_eq!(t.p.get(&t.at(""), &c.lena).0, 403);
    assert_eq!(t.refused(&c.lena, t.span(0, 1)).0, 403);
    assert_eq!(t.p.post(&format!("{}/cover", t.one(&a)), &c.lena, json!({"answer": "seen"})).0, 403);
    // The same days sent twice are one entry.
    let again = t.p.ok(t.p.post(&t.at(""), &c.rahul, body));
    assert_eq!((again["created"].clone(), again["entry"]["id"].clone()), (json!(false), a["id"].clone()));
    // Nobody changes or cancels what somebody else entered, the owner included.
    for who in [&c.w.op, &c.priya] {
        assert_eq!(t.p.patch(&t.one(&a), who, json!({"note": "x"})).0, 404);
        assert_eq!(t.p.delete(&t.one(&a), who).0, 404);
    }
    t.p.ok(t.p.delete(&t.one(&a), &c.rahul));
    assert_eq!(t.read(&c.outsider)["away"], json!([]));
}

#[test]
fn days_that_make_no_sense_are_refused_with_the_field_that_is_wrong() {
    let t = T::new();
    let c = &t.c;
    let with = |mut v: Value, key: &str, x: Value| { v[key] = x; v };
    for (body, field) in [
        (json!({"from": "2027-02-30", "until": t.day(3)}), "from"),
        (json!({"from": t.day(1), "until": "soon"}), "until"),
        (t.span(5, 3), "until"),
        (t.span(1, 380), "until"),
        (t.span(-9, -3), "until"),
        (t.span(-50, 3), "from"),
        (with(with(t.span(2, 2), "fromNoon", json!(true)), "untilNoon", json!(true)), "until"),
        (with(t.span(1, 2), "note", json!("x".repeat(281))), "note"),
        (with(t.span(1, 2), "coverId", json!(c.rahul_id)), "coverId"),
        (with(t.span(1, 2), "coverId", json!("user_nobody")), "coverId"),
    ] {
        let (status, detail) = t.refused(&c.rahul, body.clone());
        assert_eq!((status, detail["field"].clone()), (400, json!(field)), "{body}");
    }
    // A guest covers for nobody.
    let lena = t.p.ok(t.p.get("/me", &c.lena))["user"]["id"].clone();
    assert_eq!(t.refused(&c.rahul, with(t.span(1, 2), "coverId", lena)).1["field"], "coverId");
    let a = t.add(&c.rahul, with(t.span(3, 6), "untilNoon", json!(true)));
    let (status, detail) = t.refused(&c.rahul, t.span(6, 8));
    assert_eq!((status, detail["code"].clone(), detail["id"].clone()), (409, json!("time_away_overlap"), a["id"].clone()));
    // Its last day is a morning, so another can begin at midday; and the same days of somebody else are no matter.
    let b = t.add(&c.rahul, with(t.span(6, 8), "fromNoon", json!(true)));
    t.add(&c.priya, t.span(3, 6));
    assert_eq!(t.p.patch(&t.one(&b), &c.rahul, json!({"from": t.day(5)})).0, 409);
    assert_eq!(t.p.ok(t.p.patch(&t.one(&b), &c.rahul, json!({"until": t.day(9)})))["entry"]["until"], json!(t.day(9)));
}

#[test]
fn whoever_covers_is_told_sees_it_and_can_say_no() {
    let t = T::new();
    let c = &t.c;
    let mut body = t.span(2, 6);
    body["coverId"] = json!(c.priya_id);
    let a = t.add(&c.rahul, body);
    let row = |who: &str| t.read(who)["away"][0].clone();
    let answer = |who: &str, what: &str| t.p.post(&format!("{}/cover", t.one(&a)), who, json!({"answer": what}));
    assert_eq!(row(&c.priya)["coverSeen"], json!(false));
    assert_eq!(answer(&c.outsider, "seen").0, 404);
    t.p.ok(answer(&c.priya, "seen"));
    assert_eq!(row(&c.priya)["coverSeen"], json!(true));
    // A new note is no news to them; new days are.
    t.p.ok(t.p.patch(&t.one(&a), &c.rahul, json!({"note": "Keys are at the desk"})));
    assert_eq!(row(&c.priya)["coverSeen"], json!(true));
    t.p.ok(t.p.patch(&t.one(&a), &c.rahul, json!({"until": t.day(7)})));
    assert_eq!(row(&c.priya)["coverSeen"], json!(false));
    t.p.ok(answer(&c.priya, "cannot"));
    assert_eq!((row(&c.rahul)["cover"].clone(), row(&c.rahul)["coverDeclined"]["userId"].clone()), (Value::Null, json!(c.priya_id)));
    assert!(row(&c.outsider).get("coverDeclined").is_none());
    assert_eq!(answer(&c.priya, "seen").0, 404);
    // Choosing again settles it, and somebody who left covers no more.
    let olga = t.p.ok(t.p.get("/me", &c.outsider))["user"]["id"].as_str().unwrap().to_string();
    let b = t.p.ok(t.p.patch(&t.one(&a), &c.rahul, json!({"coverId": olga})))["entry"].clone();
    assert_eq!((b["cover"]["userId"].clone(), b.get("coverDeclined").is_none()), (json!(olga), true));
    t.p.ok(t.p.patch(&format!("/orgs/{}/members/{olga}", c.w.org), &c.w.op, json!({"role": "guest"})));
    let mine = row(&c.rahul);
    assert_eq!((mine["cover"].clone(), mine["coverLeft"].clone()), (Value::Null, json!(true)));
    // The other words of it can still be changed, and so can who covers.
    t.p.ok(t.p.patch(&t.one(&a), &c.rahul, json!({"note": ""})));
    assert_eq!(t.p.ok(t.p.patch(&t.one(&a), &c.rahul, json!({"coverId": null})))["entry"]["coverLeft"], json!(false));
}

#[test]
fn what_is_over_is_only_its_persons_and_not_for_ever() {
    let t = T::new();
    let c = &t.c;
    let a = t.add(&c.rahul, t.span(-10, 3));
    // Back sooner: an earlier last day, up to the day before today wherever they are.
    let ended = month_and_day(t.now - DAY / 2 - DAY).1;
    t.p.ok(t.p.patch(&t.one(&a), &c.rahul, json!({"until": ended})));
    assert_eq!((t.read(&c.priya)["away"].clone(), t.read(&c.priya)["earlier"].clone()), (json!([]), json!([])));
    assert_eq!(t.read(&c.rahul)["earlier"][0]["id"], a["id"]);
    let store = t.p.portal.as_ref().unwrap().state().store.clone();
    let sweep = |at: i64| t.p.rt.block_on(mini_portal::sweep::run_once(&store, at)).time_away;
    assert_eq!((sweep(t.now), sweep(t.now + 88 * DAY), sweep(t.now + 93 * DAY)), (None, None, Some(1)));
}

#[test]
fn the_stream_and_the_audit_log_say_neither_who_nor_when_nor_what() {
    let t = T::new();
    let c = &t.c;
    let guest = t.p.sse(&format!("/orgs/{}/events", c.w.org), &c.lena, None);
    let mut body = t.span(4, 9);
    body["note"] = json!("Ask at the front desk");
    let a = t.add(&c.rahul, body);
    let heard = guest.collect_until("time_away.changed", Duration::from_secs(5)).expect("time_away.changed");
    let e = heard.last().unwrap().json();
    assert_eq!((e["data"].clone(), e["actorId"].clone(), e["target"]["id"].clone()), (json!({}), Value::Null, json!(c.w.org)));
    for hidden in [a["id"].as_str().unwrap(), &c.rahul_id, &t.day(4)] {
        assert!(!e.to_string().contains(hidden), "{e}");
    }
    let log = t.p.ok(t.p.get(&format!("/orgs/{}/audit?limit=20", c.w.org), &c.w.op)).to_string();
    assert!(log.contains("time_away.add") && !log.contains("front desk"));
}

#[test]
fn the_inbox_asks_who_covers_until_they_answer_and_says_when_they_cannot() {
    let t = T::new();
    let c = &t.c;
    let mut body = t.span(3, 6);
    body["coverId"] = json!(c.priya_id);
    let a = t.add(&c.rahul, body);
    let inbox = |who: &str, q: &str| t.p.ok(t.p.get(&format!("/orgs/{}/notifications{q}", c.w.org), who))["notifications"].clone();
    let ours = |who: &str| inbox(who, "?away=1").as_array().unwrap().iter().filter(|n| n["kind"] == "time_away").cloned().collect::<Vec<_>>();
    assert_eq!(inbox(&c.priya, "").as_array().unwrap().iter().filter(|n| n["kind"] == "time_away").count(), 0);
    let asked = ours(&c.priya);
    assert_eq!((asked.len(), asked[0]["asks"].clone(), asked[0]["from"].clone()), (1, json!(true), json!(t.day(3))));
    assert!(ours(&c.rahul).is_empty() && ours(&c.outsider).is_empty());
    // Opening it is not an answer.
    t.p.ok(t.p.post(&format!("/orgs/{}/notifications/{}/read", c.w.org, a["id"].as_str().unwrap()), &c.priya, json!({})));
    assert_eq!(ours(&c.priya).len(), 1);
    t.p.ok(t.p.post(&format!("{}/cover", t.one(&a)), &c.priya, json!({"answer": "cannot"})));
    assert!(ours(&c.priya).is_empty());
    let told = ours(&c.rahul);
    assert_eq!((told.len(), told[0]["asks"].clone()), (1, json!(false)));
    t.p.ok(t.p.patch(&t.one(&a), &c.rahul, json!({"coverId": null})));
    assert!(ours(&c.rahul).is_empty());
}
