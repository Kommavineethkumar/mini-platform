//! How many people open a shared app, for its publisher (docs/PORTAL_API.md, "Whether an app is used"): a number for a week, never who,
//! and who may ask for it.
use crate::common::*;
use mini_portal::service::app_use;
use serde_json::{json, Value};

const DAY: i64 = 86_400_000;
const WEEK: i64 = 7 * DAY;
/// Monday 28 December 2026, 10:00 UTC.
const MONDAY: i64 = 1_798_416_000_000 + 10 * 3_600_000;

fn app(id: &str) -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Equipment", "version": "1.0.0",
        "publisher": {"id": "maker", "name": "Maker"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
    });
    mini_portal::scan::build_package(&[("manifest.json", &serde_json::to_vec(&manifest).unwrap()), ("ui/index.html", b"<html></html>")]).unwrap()
}

struct Team {
    w: World,
    maker: String,
    others: Vec<(String, String)>, // token, id
    outside: String,
}
const APP: &str = "maker.equipment";

fn team(p: &TestPortal) -> Team {
    let w = world(p);
    let maker = p.join(&w.op, &w.org, "maker@acme.test", "member", &[&w.eng]);
    let others = ["ravi", "priya", "tom"].iter().map(|n| p.join(&w.op, &w.org, &format!("{n}@acme.test"), "member", &[&w.eng])).collect();
    let outside = p.join(&w.op, &w.org, "olga@acme.test", "member", &[&w.support]).0;
    p.ok(p.upload(&maker.0, &app(APP), &[("scopeKind", "workspace"), ("scopeId", &w.eng)]));
    Team { w, maker: maker.0, others, outside }
}
/// `user` opened the app at `at`, as `POST /packages/{id}/use` does now.
fn opens(p: &TestPortal, user: &str, at: i64) {
    let user = user.to_string();
    let r = p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        let u = tx.user_by_id(&user)?.unwrap();
        app_use::opened(tx, &u, APP, at)
    }));
    assert_eq!(r.unwrap()["counted"], true);
}
fn read(p: &TestPortal, maker: &str, at: i64) -> Value {
    let id = p.ok(p.get("/me", maker))["user"]["id"].as_str().unwrap().to_string();
    p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        let u = tx.user_by_id(&id)?.unwrap();
        app_use::read(tx, &u, APP, at)
    })).unwrap()
}
fn count(p: &TestPortal, sql: &str) -> i64 {
    rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap().query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn only_people_it_is_shared_with_count_and_only_its_publisher_reads() {
    let p = start();
    let t = team(&p);
    let path = format!("/packages/{APP}/use");
    assert!(p.ok(p.get("/health", &t.maker))["features"].as_array().unwrap().contains(&json!("app.use")));

    assert_eq!(p.ok(p.post(&path, &t.others[0].0, json!({}))), json!({"counted": true}));
    assert_eq!(p.ok(p.post(&path, &t.maker, json!({}))), json!({"counted": false}), "the maker's own opens are not use");
    // Somebody in another workspace cannot see the app, and neither can somebody asking about one that is not there.
    assert_eq!(p.post(&path, &t.outside, json!({})).0, 404);
    assert_eq!(p.post("/packages/maker.nothing/use", &t.others[0].0, json!({})).0, 404);
    assert_eq!(p.call("POST", &path, None, Some(json!({}))).0, 401);
    assert_eq!(count(&p, "SELECT COUNT(*) FROM app_use_marks"), 1);

    // Reading is the publisher's: not a member's, not the workspace admin's, not the operator's.
    let read = p.ok(p.get(&path, &t.maker));
    assert_eq!(read["weeks"], json!([]));
    for who in [&t.others[0].0, &t.outside, &t.w.op] {
        assert_eq!(p.get(&path, who).0, 404);
    }
    // Once it is no longer shared, opening it counts for nothing.
    p.ok(p.post(&format!("/packages/{APP}/unshare"), &t.maker, json!({"scopeKind": "workspace", "scopeId": t.w.eng})));
    assert_eq!(p.post(&path, &t.others[1].0, json!({})).0, 404);
}

#[test]
fn a_week_is_a_number_without_names_and_today_waits() {
    let p = start();
    let t = team(&p);
    let ids: Vec<&str> = t.others.iter().map(|(_, id)| id.as_str()).collect();
    for at in [MONDAY, MONDAY + 60_000, MONDAY + DAY] {
        opens(&p, ids[0], at);
    }
    assert_eq!(read(&p, &t.maker, MONDAY + 60_000)["now"], Value::Null, "nothing is said on the first day");
    assert_eq!(read(&p, &t.maker, MONDAY + DAY)["now"]["few"], true, "one person is no number");
    opens(&p, ids[1], MONDAY + DAY);
    opens(&p, ids[2], MONDAY + 2 * DAY);
    let wednesday = read(&p, &t.maker, MONDAY + 2 * DAY);
    assert_eq!(wednesday["now"]["few"], true, "who opened it today is not in the number yet");
    assert_eq!(read(&p, &t.maker, MONDAY + 3 * DAY)["now"]["people"], 3, "each person once");
    assert!(!wednesday.to_string().contains(ids[0]));

    // The marks name nobody, and they and the week's secret go when the week is over. The number stays.
    let names = format!("SELECT COUNT(*) FROM app_use_marks WHERE instr(mark, '{}') > 0", ids[0]);
    assert_eq!(count(&p, &names), 0);
    assert_eq!(read(&p, &t.maker, MONDAY + WEEK)["weeks"][0]["people"], 3, "also before the week was closed");
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let sweep = |at: i64| p.rt.block_on(mini_portal::sweep::run_once(&store, at)).app_use;
    assert_eq!(sweep(MONDAY + 6 * DAY), None);
    assert_eq!(sweep(MONDAY + WEEK), Some(1));
    assert_eq!(sweep(MONDAY + WEEK), None);
    assert_eq!(count(&p, "SELECT (SELECT COUNT(*) FROM app_use_marks) + (SELECT COUNT(*) FROM app_use_secrets)"), 0);
    let next = read(&p, &t.maker, MONDAY + WEEK + DAY);
    assert_eq!((next["now"]["people"].as_i64(), next["weeks"][0]["people"].as_i64()), (Some(0), Some(3)));

    // The next week counts from nothing, and closes on the first open after it.
    opens(&p, ids[0], MONDAY + WEEK);
    opens(&p, ids[0], MONDAY + 2 * WEEK);
    let two = read(&p, &t.maker, MONDAY + 2 * WEEK);
    assert_eq!((two["weeks"][0]["few"].as_bool(), two["weeks"][1]["people"].as_i64()), (Some(true), Some(3)));
    assert_eq!(count(&p, "SELECT COUNT(*) FROM app_use_marks"), 1);

    // Numbers go after twelve weeks.
    assert_eq!(sweep(MONDAY + 20 * WEEK), Some(1));
    assert_eq!(count(&p, "SELECT COUNT(*) FROM app_use_weeks WHERE people = 3"), 0);
}
