//! Counts over the activity log for one stretch of time, in the person's own time zone: what `GET /activity/stats` answers
//! with `tz` and `windows` (docs/HOST_API.md). Everything is grouped in SQLite over the plain columns, along `activity_at_id`, so a
//! log of tens of thousands of events never leaves the host. What an action does (`detail.sideEffect`) is in the sealed part of a
//! row; it is declared by the action, the same for every call, so one row of each action is opened and no more.

use super::*;
use std::collections::{BTreeMap, HashMap};

const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 86_400_000;
/// More changes of the clock than two years hold in any zone.
const MAX_CLOCK_CHANGES: usize = 16;

/// How far the person's clock is from UTC, and when that changes (summer time): never a zone's name, which the host has no table for.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LocalClock {
    /// Milliseconds east of UTC until the first change.
    first: i64,
    /// `(from, milliseconds east of UTC)`, oldest first.
    changes: Vec<(i64, i64)>,
}

impl LocalClock {
    /// `"60"`, or `"60,1774746000000:120"`: minutes east of UTC, then each change as `<unix ms>:<minutes>`, oldest first.
    pub fn parse(text: &str) -> Option<Self> {
        let minutes = |s: &str| s.parse::<i64>().ok().filter(|m| m.abs() <= 18 * 60).map(|m| m * 60_000);
        let mut parts = text.split(',');
        let first = minutes(parts.next()?)?;
        let mut changes: Vec<(i64, i64)> = Vec::new();
        for part in parts {
            let (at, m) = part.split_once(':')?;
            let at: i64 = at.parse().ok()?;
            if changes.len() == MAX_CLOCK_CHANGES || changes.last().is_some_and(|(was, _)| *was >= at) {
                return None;
            }
            changes.push((at, minutes(m)?));
        }
        Some(Self { first, changes })
    }

    fn offset(&self, at: i64) -> i64 {
        self.changes.iter().rev().find(|(from, _)| at >= *from).map_or(self.first, |(_, o)| *o)
    }

    /// The person's calendar day a moment is in, as days since 1 January 1970.
    pub fn day(&self, at: i64) -> i64 {
        at.saturating_add(self.offset(at)).div_euclid(DAY_MS)
    }

    /// The moment a calendar day begins.
    pub fn day_start(&self, day: i64) -> i64 {
        let midnight = day * DAY_MS;
        midnight - self.offset(midnight - self.offset(midnight))
    }

    /// `at` on the person's clock, as SQL; the values go to `p`.
    fn sql(&self, p: &mut Vec<i64>) -> String {
        let mut arg = |v: i64| {
            p.push(v);
            format!("?{}", p.len())
        };
        if self.changes.is_empty() {
            return format!("(at + {})", arg(self.first));
        }
        let (mut out, mut offset) = (String::from("(at + CASE"), self.first);
        for (from, next) in &self.changes {
            out.push_str(&format!(" WHEN at < {} THEN {}", arg(*from), arg(offset)));
            offset = *next;
        }
        out.push_str(&format!(" ELSE {} END)", arg(offset)));
        out
    }
}

/// What one kind of actor did in one app (and in one hour, when asked by the hour).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ActivityTally {
    /// 0 to 23 on the person's clock.
    pub hour: Option<i64>,
    pub actor_kind: String,
    pub app_id: Option<String>,
    /// Every event, the ones below included.
    pub count: i64,
    /// Reads made in the person's own name that went through: the Activity page folds these away.
    pub look_ups: i64,
    /// Actions that went through and are declared to change something.
    pub changes: i64,
    /// `result` is `denied`.
    pub denied: i64,
    /// `result` is `error`.
    pub failed: i64,
    /// Requests somebody answered (`request.decided`), and how many of those were a no.
    pub decided: i64,
    pub refused: i64,
    /// When the first and the last of them were, look-ups left out unless there is nothing else.
    pub first: i64,
    pub last: i64,
}

struct Group {
    hour: Option<i64>,
    actor_kind: String,
    app_id: Option<String>,
    kind: String,
    action: Option<String>,
    result: String,
    count: i64,
    first: i64,
    last: i64,
    sample: String,
}

impl Store {
    /// `(calendar day, actor_kind, count)` since `since`, on the person's clock (`activity_day_counts` counts UTC days).
    pub fn activity_local_day_counts(&self, since: i64, clock: &LocalClock) -> MiniResult<Vec<(i64, String, i64)>> {
        let mut p = vec![since];
        let local = clock.sql(&mut p);
        let conn = self.reader();
        let mut st = conn
            .prepare_cached(&format!(
                "SELECT {local} / {DAY_MS} AS day, actor_kind, COUNT(*) FROM activity WHERE at >= ?1 GROUP BY day, actor_kind ORDER BY day"
            ))
            .map_err(db_err)?;
        let rows = st.query_map(rusqlite::params_from_iter(p), |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// When the oldest event was, or nothing for an empty log.
    pub fn activity_oldest(&self) -> MiniResult<Option<i64>> {
        self.reader().query_row("SELECT MIN(at) FROM activity", [], |r| r.get(0)).map_err(db_err)
    }

    fn activity_groups(&self, since: i64, until: i64, by_hour: Option<&LocalClock>) -> MiniResult<Vec<Group>> {
        let mut p = vec![since, until];
        let hour = by_hour.map_or_else(|| "NULL".to_string(), |c| format!("({} / {HOUR_MS}) % 24", c.sql(&mut p)));
        let conn = self.reader();
        let mut st = conn.prepare_cached(&groups_sql(&hour)).map_err(db_err)?;
        let rows = st
            .query_map(rusqlite::params_from_iter(p), |r| {
                Ok(Group {
                    hour: r.get(0)?,
                    actor_kind: r.get(1)?,
                    app_id: r.get(2)?,
                    kind: r.get(3)?,
                    action: r.get(4)?,
                    result: r.get(5)?,
                    count: r.get(6)?,
                    first: r.get(7)?,
                    last: r.get(8)?,
                    sample: r.get(9)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Whether each of these rows is a read (`sideEffect: none`), by id. A row that says nothing, or cannot be opened, is left out.
    fn activity_reads(&self, ids: &[&str]) -> MiniResult<HashMap<String, bool>> {
        let ids = serde_json::to_string(ids).map_err(json_err)?;
        let raw: Vec<(String, String)> = {
            let conn = self.reader();
            let mut st = conn.prepare_cached("SELECT a.id, a.json FROM json_each(?1) j CROSS JOIN activity a ON a.id = j.value").map_err(db_err)?;
            let rows = st.query_map([&ids], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let opener = self.protection.batch_opener("activity");
        Ok(raw
            .into_iter()
            .filter_map(|(id, js)| {
                let keys = [id.as_str()];
                let aad = mini_seal::AadRef::new("activity", "activity", "json", &keys);
                let e: ActivityEvent = opener.open_with_ref(aad, &js, from_json).ok()?;
                let effect = e.detail.get("sideEffect")?.as_str()? == "none";
                Some((id, effect))
            })
            .collect())
    }

    /// What happened from `since` until just before `until`, by actor and app, and by the hour of the person's day with `by_hour`.
    pub fn activity_tallies(&self, since: i64, until: i64, by_hour: Option<&LocalClock>) -> MiniResult<Vec<ActivityTally>> {
        let groups = self.activity_groups(since, until, by_hour)?;
        // One row for each action, whoever called it and whenever.
        let mut samples: HashMap<(Option<&str>, Option<&str>), &str> = HashMap::new();
        for g in groups.iter().filter(|g| g.kind == "action.invoke" && g.result == "ok") {
            samples.entry((g.app_id.as_deref(), g.action.as_deref())).or_insert(&g.sample);
        }
        let ids: Vec<&str> = samples.values().copied().collect();
        let reads = if ids.is_empty() { HashMap::new() } else { self.activity_reads(&ids)? };

        type Key = (Option<i64>, String, Option<String>);
        // Beside each tally, when its look-ups were: they set its times only when it has nothing else.
        let mut out: BTreeMap<Key, (ActivityTally, Option<(i64, i64)>)> = BTreeMap::new();
        for g in &groups {
            let read = (g.kind == "action.invoke" && g.result == "ok")
                .then(|| samples.get(&(g.app_id.as_deref(), g.action.as_deref())).and_then(|id| reads.get(*id)).copied())
                .flatten();
            let (t, told) = out.entry((g.hour, g.actor_kind.clone(), g.app_id.clone())).or_insert_with(|| {
                (ActivityTally { hour: g.hour, actor_kind: g.actor_kind.clone(), app_id: g.app_id.clone(), ..Default::default() }, None)
            });
            t.count += g.count;
            let look_up = read == Some(true) && g.actor_kind == "user";
            if look_up {
                t.look_ups += g.count;
                *told = Some(told.map_or((g.first, g.last), |(a, b)| (a.min(g.first), b.max(g.last))));
            } else {
                t.first = if t.first == 0 { g.first } else { t.first.min(g.first) };
                t.last = t.last.max(g.last);
            }
            if read == Some(false) {
                t.changes += g.count;
            }
            match g.result.as_str() {
                "denied" => t.denied += g.count,
                "error" => t.failed += g.count,
                _ => {}
            }
            if g.kind == "request.decided" {
                t.decided += g.count;
                if g.result == "denied" {
                    t.refused += g.count;
                }
            }
        }
        Ok(out
            .into_values()
            .map(|(mut t, told)| {
                if let (true, Some((a, b))) = (t.count == t.look_ups, told) {
                    (t.first, t.last) = (a, b);
                }
                t
            })
            .collect())
    }
}

/// `INDEXED BY`: the stretch is always bounded, so its index is the right one however the table's statistics look; without it SQLite
/// may walk a whole other index to save the sort.
fn groups_sql(hour: &str) -> String {
    format!(
        "SELECT {hour} AS hour, actor_kind, app_id, kind, action, result, COUNT(*), MIN(at), MAX(at), id
         FROM activity INDEXED BY activity_at_id WHERE at >= ?1 AND at < ?2 GROUP BY hour, actor_kind, app_id, kind, action, result"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOON: i64 = 20_000 * DAY_MS + 12 * HOUR_MS;

    fn store() -> (tempfile::TempDir, Store) {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(&d.path().join("mini.db")).unwrap();
        (d, s)
    }

    fn put(s: &Store, id: &str, at: i64, actor: Actor, app: &str, kind: &str, action: Option<&str>, result: &str, effect: Option<&str>) {
        s.activity_insert(&ActivityEvent {
            id: id.into(),
            at,
            actor,
            app_id: Some(app.into()),
            kind: kind.into(),
            action: action.map(Into::into),
            summary: "x".into(),
            result: result.into(),
            detail: effect.map_or(Value::Null, |e| json!({ "sideEffect": e })),
            task: None,
            context: None,
        })
        .unwrap();
    }
    fn agent() -> Actor {
        serde_json::from_value(json!({ "kind": "agent", "runId": "r", "appId": "dev.mini.agent" })).unwrap()
    }

    #[test]
    fn the_clock_reads_an_offset_and_its_changes() {
        let c = LocalClock::parse("60,1774746000000:120").unwrap();
        // The night the clocks go forward in Berlin, 29 March 2026: 02:00 becomes 03:00.
        assert_eq!(c.offset(1_774_745_999_999), HOUR_MS);
        assert_eq!(c.offset(1_774_746_000_000), 2 * HOUR_MS);
        let day = c.day(1_774_746_000_000);
        assert_eq!(c.day_start(day), 1_774_738_800_000, "23:00 UTC the day before");
        assert_eq!(c.day_start(day + 1) - c.day_start(day), 23 * HOUR_MS);
        assert_eq!(c.day(c.day_start(day)), day);
        assert_eq!(c.day(c.day_start(day) - 1), day - 1);
        for bad in ["", "x", "60,", "60,5", "60,5:x", "99999", "60,10:0,10:60", "60,10:0,9:60"] {
            assert_eq!(LocalClock::parse(bad), None, "{bad}");
        }
        assert_eq!(LocalClock::parse("0"), Some(LocalClock::default()));
    }

    #[test]
    fn days_are_the_persons_own() {
        let (_d, s) = store();
        // 23:30 UTC on day 20000 is already the next day an hour east of it.
        put(&s, "a", 20_000 * DAY_MS + 23 * HOUR_MS + HOUR_MS / 2, Actor::User, "n", "app.installed", None, "ok", None);
        put(&s, "b", 20_000 * DAY_MS + HOUR_MS, Actor::User, "n", "app.installed", None, "ok", None);
        let days = |tz: &str| s.activity_local_day_counts(0, &LocalClock::parse(tz).unwrap()).unwrap();
        assert_eq!(days("0"), vec![(20_000, "user".into(), 2)]);
        assert_eq!(days("60"), vec![(20_000, "user".into(), 1), (20_001, "user".into(), 1)]);
        assert_eq!(days("-120"), vec![(19_999, "user".into(), 1), (20_000, "user".into(), 1)]);
        // An hour later in the day only from the moment the clocks changed.
        assert_eq!(days(&format!("0,{}:60", 20_000 * DAY_MS + 12 * HOUR_MS)), vec![(20_000, "user".into(), 1), (20_001, "user".into(), 1)]);
        assert_eq!(s.activity_oldest().unwrap(), Some(20_000 * DAY_MS + HOUR_MS));
    }

    #[test]
    fn a_stretch_is_told_by_actor_app_and_hour() {
        let (_d, s) = store();
        assert_eq!(s.activity_oldest().unwrap(), None);
        assert!(s.activity_tallies(0, i64::MAX, None).unwrap().is_empty());
        put(&s, "1", NOON, Actor::User, "notes", "action.invoke", Some("search"), "ok", Some("none"));
        put(&s, "2", NOON + 1, Actor::User, "notes", "action.invoke", Some("save"), "ok", Some("local"));
        put(&s, "3", NOON + 2, Actor::User, "notes", "action.invoke", Some("search"), "error", Some("none"));
        put(&s, "4", NOON + HOUR_MS, agent(), "board", "action.invoke", Some("add"), "ok", Some("local"));
        put(&s, "5", NOON + HOUR_MS + 5, agent(), "board", "action.invoke", Some("add"), "denied", Some("local"));
        put(&s, "6", NOON + HOUR_MS + 6, agent(), "board", "action.invoke", Some("list"), "ok", Some("none"));
        put(&s, "7", NOON + HOUR_MS + 7, Actor::User, "board", "request.decided", Some("add"), "denied", None);
        // One before and one at the end: neither is in the stretch.
        put(&s, "0", NOON - 1, Actor::User, "notes", "app.installed", None, "ok", None);
        put(&s, "9", NOON + 3 * HOUR_MS, Actor::User, "notes", "app.installed", None, "ok", None);
        let clock = LocalClock::parse("-180").unwrap();
        let got = s.activity_tallies(NOON, NOON + 3 * HOUR_MS, Some(&clock)).unwrap();
        let row = |hour, actor: &str, app: &str| ActivityTally { hour: Some(hour), actor_kind: actor.into(), app_id: Some(app.into()), ..Default::default() };
        assert_eq!(
            got,
            vec![
                ActivityTally { count: 3, look_ups: 1, changes: 1, failed: 1, first: NOON + 1, last: NOON + 2, ..row(9, "user", "notes") },
                ActivityTally { count: 3, changes: 1, denied: 1, first: NOON + HOUR_MS, last: NOON + HOUR_MS + 6, ..row(10, "agent", "board") },
                ActivityTally { count: 1, denied: 1, decided: 1, refused: 1, first: NOON + HOUR_MS + 7, last: NOON + HOUR_MS + 7, ..row(10, "user", "board") },
            ]
        );
        let whole = s.activity_tallies(NOON, NOON + 3 * HOUR_MS, None).unwrap();
        assert_eq!(whole.iter().map(|t| (t.hour, t.count)).collect::<Vec<_>>(), vec![(None, 3), (None, 1), (None, 3)]);
        // Only look-ups: they say when they were.
        let only = s.activity_tallies(NOON, NOON + 1, None).unwrap();
        assert_eq!((only[0].count, only[0].look_ups, only[0].first, only[0].last), (1, 1, NOON, NOON));
    }

    #[test]
    fn a_stretch_is_read_along_the_time_index() {
        let (_d, s) = store();
        let conn = s.conn();
        let mut p = vec![0, 1];
        let hour = LocalClock::parse("60,5:120").unwrap().sql(&mut p);
        let mut st = conn.prepare(&format!("EXPLAIN QUERY PLAN {}", groups_sql(&hour))).unwrap();
        let plan: Vec<String> = st.query_map(rusqlite::params_from_iter(p), |r| r.get::<_, String>(3)).unwrap().collect::<Result<_, _>>().unwrap();
        assert!(plan.join(" / ").contains("SEARCH activity USING INDEX activity_at_id (at>? AND at<?)"), "{plan:?}");
    }
}
