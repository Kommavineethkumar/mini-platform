//! The live entries that are up right now (CONTRACT § 3.11 "What is up now"), as the host keeps them for a shell that starts or
//! comes back: the shell owns the registry the person sees, but it lives in a page, so a reload would lose a running countdown.
//!
//! Fed with the payloads `notify::activity_event` (and the host's own alerts) made: they are validated and normalised already, and
//! nothing else gets in. The host keeps a copy in its store ([`LiveEntries::save`], [`LiveEntries::resume`]), so what still holds comes
//! back when Mini starts again, and with it the few that ended lately. It has the limits and the order of leaving that the shell's registry has
//! (`sdk/js/src/activities.ts`), so the two hold the same entries. Pure: the clock is a parameter.
use serde_json::{json, Map, Value};
use std::collections::{HashMap, VecDeque};

/// The shell's own limits (`MAX_PER_APP`, `MAX_TOTAL`, `MAX_AGE_MS` in `sdk/js/src/activities.ts`).
pub const LIVE_PER_APP: usize = 8;
pub const LIVE_TOTAL: usize = 32;
pub const LIVE_MAX_AGE_MS: i64 = 8 * 3_600_000;
/// An out-of-date entry nobody brings up to date is over after this long (`LOST_AFTER_MS` there).
pub const LIVE_LOST_AFTER_MS: i64 = 30 * 60_000;
/// The same for a countdown that ran out after Mini was started again (`TIME_UP_MS` there).
pub const LIVE_TIME_UP_MS: i64 = 2 * 60_000;
/// What ended lately: this many, for this long.
pub const ENDED_MAX: usize = 20;
pub const ENDED_FOR_MS: i64 = 24 * 3_600_000;
/// These end with the page that made them (a microphone, a voice that reads): nothing is behind them once Mini was closed.
const WITH_ITS_PAGE: &[&str] = &["recording", "call", "media"];

struct Entry {
    app: String,
    id: String,
    /// The activity as it stands: the start, with every update applied.
    activity: Map<String, Value>,
    seq: u64,
    /// When the start that made it was sent. It names this life of the id: the shell remembers a closed entry by it.
    at: i64,
    /// When the id first came up, for the longest an entry may live; a start that replaces a running one keeps it.
    first_at: i64,
    changed_at: i64,
    ended_at: Option<i64>,
    dismiss_at: Option<i64>,
    /// When Mini came back up, while nothing has been heard of an entry from before.
    resumed_at: Option<i64>,
}

/// One that ended: what it said last, and how that came about.
struct Ended {
    app: String,
    at: i64,
    json: Value,
}

impl Entry {
    fn time(&self, key: &str) -> Option<i64> {
        self.activity.get(key).and_then(Value::as_i64)
    }
    fn kind(&self) -> &str {
        self.activity.get("kind").and_then(Value::as_str).unwrap_or_default()
    }
    /// Somebody has to be at work for it to be true, unlike a countdown or a notice (`isWork` in the shell's half).
    fn work(&self) -> bool {
        matches!(self.kind(), "progress" | "agent" | "download") || (self.kind() != "timer" && (self.activity.contains_key("progress") || self.activity.contains_key("steps")))
    }
    /// When and how it is over without a word from its app, or `None` while it may still go on (`lostAt` in the shell's half).
    fn lost(&self) -> Option<(i64, &'static str)> {
        if self.ended_at.is_some() || self.activity.contains_key("expiresAt") {
            return None;
        }
        let stale = self.time("staleAt").map(|t| (t + LIVE_LOST_AFTER_MS, "lost"));
        let cut = self.resumed_at.filter(|_| self.work()).map(|t| (t + LIVE_LOST_AFTER_MS, "cut"));
        let up = self.resumed_at.filter(|_| !self.work()).and(self.time("endsAt")).map(|t| (t + LIVE_TIME_UP_MS, "timeUp"));
        [stale, cut, up].into_iter().flatten().min_by_key(|(t, _)| *t)
    }
    /// It is over: its last words have been shown, its own end has passed, or it is too old.
    fn over(&self, now: i64) -> bool {
        self.dismiss_at.is_some_and(|t| now >= t) || (self.ended_at.is_none() && self.time("expiresAt").is_some_and(|t| now >= t)) || now - self.first_at > LIVE_MAX_AGE_MS || self.lost().is_some_and(|(t, _)| now >= t)
    }
    /// Its line in what ended lately. `how`: `done` (its app said so), `timeUp`, `cut` (Mini closed before it finished) or `lost`.
    fn ended(&self, at: i64, how: &str) -> Ended {
        let mut json = json!({ "appId": self.app, "id": self.id, "startedAt": self.first_at, "endedAt": at, "how": how });
        for k in ["kind", "title", "subtitle", "icon", "tint"] {
            if let Some(v) = self.activity.get(k) {
                json[k] = v.clone();
            }
        }
        Ended { app: self.app.clone(), at, json }
    }
    /// What leaves first when there are too many: the lowest priority, ended before running, then the oldest.
    fn leaving(&self) -> (u8, bool, u64) {
        let rank = match self.activity.get("priority").and_then(Value::as_str) {
            Some("low") => 0,
            Some("high") => 2,
            Some("urgent") => 3,
            _ => 1,
        };
        (rank, self.ended_at.is_none(), self.seq)
    }
    fn json(&self) -> Value {
        let mut out = json!({ "appId": self.app, "id": self.id, "at": self.at, "firstAt": self.first_at, "changedAt": self.changed_at, "activity": self.activity });
        if let (Some(ended), Some(dismiss)) = (self.ended_at, self.dismiss_at) {
            out["endedAt"] = json!(ended);
            out["dismissAt"] = json!(dismiss);
        }
        if let Some(resumed) = self.resumed_at {
            out["resumedAt"] = json!(resumed);
        }
        out
    }
}

fn patch(activity: &mut Map<String, Value>, fields: Option<&Map<String, Value>>) {
    for (k, v) in fields.into_iter().flatten() {
        if v.is_null() {
            activity.remove(k);
        } else {
            activity.insert(k.clone(), v.clone());
        }
    }
}

/// The entries that are up, by app and id, and what ended lately, the last one first.
#[derive(Default)]
pub struct LiveEntries {
    items: HashMap<(String, String), Entry>,
    ended: VecDeque<Ended>,
    seq: u64,
}

impl LiveEntries {
    /// Take in one `island.activity` payload sent at `at`. An update or an end for an id that is not up does nothing.
    pub fn hear(&mut self, payload: &Map<String, Value>, at: i64) {
        let text = |k: &str| payload.get(k).and_then(Value::as_str).unwrap_or_default();
        let fields = |k: &str| payload.get(k).and_then(Value::as_object);
        let (app, id) = (text("appId"), text("id"));
        if app.is_empty() || id.is_empty() {
            return;
        }
        let key = (app.to_string(), id.to_string());
        match text("op") {
            "start" => {
                let Some(activity) = fields("activity") else { return };
                self.settle(at);
                let running = self.items.get(&key).filter(|e| e.ended_at.is_none()).map(|e| (e.seq, e.first_at));
                let (seq, first_at) = running.unwrap_or_else(|| {
                    self.seq += 1;
                    (self.seq, at)
                });
                let entry = Entry { app: key.0.clone(), id: key.1.clone(), activity: activity.clone(), seq, at, first_at, changed_at: at, ended_at: None, dismiss_at: None, resumed_at: None };
                self.items.insert(key.clone(), entry);
                while self.items.values().filter(|e| e.app == key.0).count() > LIVE_PER_APP && self.evict(&key, true) {}
                while self.items.len() > LIVE_TOTAL && self.evict(&key, false) {}
            }
            "update" => {
                if let Some(e) = self.items.get_mut(&key).filter(|e| e.ended_at.is_none()) {
                    patch(&mut e.activity, fields("patch"));
                    (e.changed_at, e.resumed_at) = (at, None);
                }
            }
            "end" => {
                let dismiss = payload.get("dismissAfterMs").and_then(Value::as_i64).unwrap_or(0);
                if dismiss <= 0 {
                    self.items.remove(&key);
                } else if let Some(e) = self.items.get_mut(&key).filter(|e| e.ended_at.is_none()) {
                    let last = fields("final");
                    patch(&mut e.activity, last);
                    e.activity.remove("actions");
                    // A bar that stood at some share says nothing about how it ended; a timer keeps its ring, as in the shell.
                    if last.and_then(|f| f.get("progress")).is_none() && e.activity.get("kind").and_then(Value::as_str) != Some("timer") {
                        e.activity.remove("progress");
                    }
                    e.activity.remove("steps");
                    (e.ended_at, e.dismiss_at, e.changed_at, e.resumed_at) = (Some(at), Some(at + dismiss), at, None);
                    // One that goes without last words had nothing to say, and is not listed either.
                    let line = e.ended(at, "done");
                    self.note(line);
                }
            }
            _ => {}
        }
    }

    fn note(&mut self, line: Ended) {
        self.ended.push_front(line);
        self.ended.make_contiguous().sort_by_key(|e| std::cmp::Reverse(e.at));
        self.ended.truncate(ENDED_MAX);
    }

    /// Take out what is over. What nobody ended goes to what ended lately, with the reason.
    fn settle(&mut self, now: i64) {
        let gone: Vec<Ended> = self.items.values().filter(|e| e.ended_at.is_none() && !e.activity.contains_key("expiresAt") && e.over(now)).map(|e| match e.lost() {
            // The time it was over is the last thing known of it, not the moment Mini gave up on it.
            Some((t, "timeUp")) if now >= t => e.ended(t - LIVE_TIME_UP_MS, "timeUp"),
            Some((t, how)) if now >= t => e.ended(e.changed_at, how),
            _ => e.ended(e.changed_at, "lost"),
        }).collect();
        self.items.retain(|_, e| !e.over(now));
        for line in gone {
            self.note(line);
        }
        self.ended.retain(|e| now - e.at <= ENDED_FOR_MS);
    }

    /// Take out the one that leaves first, never the one just started. False when there is none to take.
    fn evict(&mut self, keep: &(String, String), same_app: bool) -> bool {
        let victim = self.items.iter().filter(|(k, _)| *k != keep && (!same_app || k.0 == keep.0)).min_by_key(|(_, e)| e.leaving()).map(|(k, _)| k.clone());
        victim.is_some_and(|k| self.items.remove(&k).is_some())
    }

    /// Whether this entry is up and running. An app that updates one from a worker learns by it that Mini was started anew meanwhile.
    pub fn is_up(&self, app: &str, id: &str, now: i64) -> bool {
        self.items.get(&(app.to_string(), id.to_string())).is_some_and(|e| e.ended_at.is_none() && !e.over(now))
    }

    /// The app was stopped, switched off or removed: nothing of it stays.
    pub fn drop_app(&mut self, app: &str) {
        self.items.retain(|k, _| k.0 != app);
    }

    /// The app is gone for good, and so is what it ended with.
    pub fn forget_app(&mut self, app: &str) {
        self.drop_app(app);
        self.ended.retain(|e| e.app != app);
    }

    pub fn clear_ended(&mut self) {
        self.ended.clear();
    }

    /// What ended lately, the last one first: `{appId, id, kind, title, subtitle?, icon?, tint?, startedAt, endedAt, how}`.
    pub fn ended(&mut self, now: i64) -> Vec<Value> {
        self.settle(now);
        self.ended.iter().map(|e| e.json.clone()).collect()
    }

    /// All of it, for the store.
    pub fn save(&mut self, now: i64) -> Value {
        json!({ "v": 1, "up": self.list(now), "ended": self.ended(now) })
    }

    /// Take in what an earlier Mini kept (`save`), when this one starts at `now`. What has been heard since is newer and stays. A
    /// microphone, a call or music does not come back; work comes back as not heard of since, and is over in a while if it stays so.
    pub fn resume(&mut self, saved: &Value, now: i64) {
        let list = |k: &str| saved.get(k).and_then(Value::as_array).cloned().unwrap_or_default();
        if saved.get("v") != Some(&json!(1)) {
            return;
        }
        let mut next = LiveEntries { ended: std::mem::take(&mut self.ended), ..Default::default() };
        for line in list("ended") {
            if let (Some(app), Some(at)) = (line["appId"].as_str(), line["endedAt"].as_i64()) {
                next.note(Ended { app: app.into(), at, json: line.clone() });
            }
        }
        for e in list("up") {
            let (Some(app), Some(id), Some(at), Some(activity)) = (e["appId"].as_str(), e["id"].as_str(), e["at"].as_i64(), e["activity"].as_object()) else { continue };
            next.seq += 1;
            let time = |k: &str| e.get(k).and_then(Value::as_i64);
            let entry = Entry {
                app: app.into(), id: id.into(), activity: activity.clone(), seq: next.seq, at, first_at: time("firstAt").unwrap_or(at),
                changed_at: time("changedAt").unwrap_or(at), ended_at: time("endedAt"), dismiss_at: time("dismissAt"), resumed_at: Some(now),
            };
            if entry.ended_at.is_some() || WITH_ITS_PAGE.contains(&entry.kind()) {
                continue; // its last words are in what ended lately already
            }
            next.items.insert((entry.app.clone(), entry.id.clone()), entry);
        }
        for (key, mut e) in self.items.drain() {
            e.seq += next.seq;
            next.items.insert(key, e);
        }
        next.seq += self.seq;
        next.settle(now);
        *self = next;
    }

    /// What is up at `now`, the first started first: `{appId, id, at, firstAt, changedAt, activity, endedAt?, dismissAt?, resumedAt?}`. One
    /// past its `staleAt` is in it: the shell draws it dimmed, with when it was last heard of.
    pub fn list(&mut self, now: i64) -> Vec<Value> {
        self.settle(now);
        let mut up: Vec<&Entry> = self.items.values().collect();
        up.sort_by_key(|e| e.seq);
        up.into_iter().map(Entry::json).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notify::activity_event;

    const T0: i64 = 1_800_000_000_000;

    /// One call as an app makes it: through the validation, then in.
    fn call(live: &mut LiveEntries, app: &str, args: Value, at: i64) {
        let (mut payload, _) = activity_event(&args).unwrap();
        payload["appId"] = json!(app);
        live.hear(payload.as_object().unwrap(), at);
    }
    fn start(live: &mut LiveEntries, app: &str, id: &str, at: i64) {
        call(live, app, json!({"op": "start", "id": id, "kind": "progress", "title": id}), at);
    }
    fn ids(live: &mut LiveEntries, now: i64) -> Vec<String> {
        live.list(now).iter().map(|e| format!("{}/{}", e["appId"].as_str().unwrap(), e["id"].as_str().unwrap())).collect()
    }

    #[test]
    fn an_entry_is_kept_as_it_stands_until_its_last_words_are_over() {
        let mut live = LiveEntries::default();
        call(&mut live, "dev.t", json!({"op": "start", "id": "block", "kind": "timer", "title": "Focus", "subtitle": "Counting", "endsAt": T0 + 60_000}), T0);
        call(&mut live, "dev.t", json!({"op": "update", "id": "block", "title": "Focus is paused", "endsAt": null}), T0 + 10);
        let up = live.list(T0 + 20);
        assert_eq!(up, vec![json!({"appId": "dev.t", "id": "block", "at": T0, "firstAt": T0, "changedAt": T0 + 10,
            "activity": {"id": "block", "kind": "timer", "title": "Focus is paused", "subtitle": "Counting", "priority": "normal"}})]);
        call(&mut live, "dev.t", json!({"op": "end", "id": "block", "final": {"title": "Done"}, "dismissAfterMs": 1000}), T0 + 30);
        let up = live.list(T0 + 1029);
        assert_eq!((&up[0]["activity"]["title"], &up[0]["endedAt"], &up[0]["dismissAt"]), (&json!("Done"), &json!(T0 + 30), &json!(T0 + 1030)));
        assert!(live.list(T0 + 1030).is_empty());
        // What is not up is not brought up by an update, and an end without last words takes it away at once.
        call(&mut live, "dev.t", json!({"op": "update", "id": "block", "title": "Again"}), T0 + 2000);
        assert!(live.list(T0 + 2000).is_empty());
        start(&mut live, "dev.t", "x", T0 + 2000);
        call(&mut live, "dev.t", json!({"op": "end", "id": "x", "dismissAfterMs": 0}), T0 + 2001);
        assert!(live.items.is_empty());
    }

    #[test]
    fn an_out_of_date_entry_stays_a_while_and_is_then_listed_as_ended() {
        let mut live = LiveEntries::default();
        call(&mut live, "dev.t", json!({"op": "start", "id": "d", "kind": "download", "title": "Downloading", "staleAt": T0 + 90}), T0);
        assert_eq!(live.list(T0 + 90).len(), 1, "the shell dims it");
        call(&mut live, "dev.t", json!({"op": "start", "id": "gone", "kind": "progress", "title": "Copying", "staleAt": T0 + 90}), T0 + 1);
        call(&mut live, "dev.t", json!({"op": "update", "id": "d", "staleAt": T0 + 2 * LIVE_LOST_AFTER_MS}), T0 + 100);
        assert_eq!(ids(&mut live, T0 + 90 + LIVE_LOST_AFTER_MS), ["dev.t/d"]);
        let ended = live.ended(T0 + 90 + LIVE_LOST_AFTER_MS);
        assert_eq!(ended, vec![json!({"appId": "dev.t", "id": "gone", "kind": "progress", "title": "Copying", "startedAt": T0 + 1, "endedAt": T0 + 1, "how": "lost"})]);
        // An alert of the host's own dims halfway and goes at its end.
        let alert = json!({"v": 1, "appId": "dev.t", "op": "start", "id": "p.a", "activity": {"id": "p.a", "kind": "generic", "title": "Ended", "priority": "high", "staleAt": T0 + 10, "expiresAt": T0 + 20}});
        let mut live = LiveEntries::default();
        live.hear(alert.as_object().unwrap(), T0);
        assert_eq!(ids(&mut live, T0 + 15), ["dev.t/p.a"]);
        assert!(live.list(T0 + 20).is_empty() && live.ended(T0 + 20).is_empty());
        // Never ended and never out of date: it goes after eight hours, however often it was started again.
        start(&mut live, "dev.t", "old", T0);
        start(&mut live, "dev.t", "old", T0 + LIVE_MAX_AGE_MS);
        assert!(ids(&mut live, T0 + LIVE_MAX_AGE_MS).contains(&"dev.t/old".to_string()));
        assert!(live.list(T0 + LIVE_MAX_AGE_MS + 1).is_empty());
    }

    #[test]
    fn it_is_bounded_and_an_app_that_goes_takes_its_own() {
        let mut live = LiveEntries::default();
        call(&mut live, "dev.a", json!({"op": "start", "id": "keep", "kind": "timer", "title": "T", "priority": "high"}), T0);
        for i in 0..20 {
            start(&mut live, "dev.a", &format!("n{i}"), T0 + i);
        }
        let up = ids(&mut live, T0 + 30);
        assert_eq!(up.len(), LIVE_PER_APP);
        assert_eq!((up[0].as_str(), up[7].as_str()), ("dev.a/keep", "dev.a/n19"), "the lowest priority, then the oldest, goes first");
        for app in 0..10 {
            for i in 0..5 {
                start(&mut live, &format!("dev.b{app}"), &format!("n{i}"), T0 + 100);
            }
        }
        assert_eq!(live.items.len(), LIVE_TOTAL);
        assert!(ids(&mut live, T0 + 100).contains(&"dev.a/keep".to_string()));
        live.drop_app("dev.b9");
        assert_eq!(live.items.len(), LIVE_TOTAL - 5);
        assert!(!ids(&mut live, T0 + 100).iter().any(|k| k.starts_with("dev.b9/")));
    }

    #[test]
    fn a_start_again_is_a_new_life_in_the_same_place() {
        let mut live = LiveEntries::default();
        start(&mut live, "dev.a", "one", T0);
        start(&mut live, "dev.a", "two", T0 + 1);
        start(&mut live, "dev.a", "one", T0 + 2);
        let up = live.list(T0 + 3);
        assert_eq!((&up[0]["id"], &up[0]["at"], &up[0]["firstAt"]), (&json!("one"), &json!(T0 + 2), &json!(T0)));
        // Once it has ended, the next one of that name is a new entry, after the others.
        call(&mut live, "dev.a", json!({"op": "end", "id": "one"}), T0 + 4);
        start(&mut live, "dev.a", "one", T0 + 5);
        let up = live.list(T0 + 6);
        assert_eq!((&up[1]["id"], &up[1]["firstAt"]), (&json!("one"), &json!(T0 + 5)));
        assert!(up[1].get("endedAt").is_none());
    }

    #[test]
    fn what_ended_lately_keeps_its_last_words_and_is_bounded() {
        let mut live = LiveEntries::default();
        start(&mut live, "dev.a", "quiet", T0);
        call(&mut live, "dev.a", json!({"op": "end", "id": "quiet", "dismissAfterMs": 0}), T0 + 1);
        assert!(live.ended(T0 + 1).is_empty(), "one that goes without a word is not listed");
        for i in 0..30 {
            start(&mut live, "dev.a", "run", T0 + i * 10);
            call(&mut live, "dev.a", json!({"op": "end", "id": "run", "final": {"title": format!("Done {i}"), "tint": "ok"}}), T0 + i * 10 + 5);
            call(&mut live, "dev.a", json!({"op": "end", "id": "run", "final": {"title": "Again"}}), T0 + i * 10 + 6);
        }
        let ended = live.ended(T0 + 400);
        assert_eq!((ended.len(), &ended[0]["title"], &ended[0]["how"], &ended[0]["tint"]), (ENDED_MAX, &json!("Done 29"), &json!("done"), &json!("ok")));
        assert!(live.ended(T0 + 400 + ENDED_FOR_MS).is_empty());
        start(&mut live, "dev.a", "run", T0);
        call(&mut live, "dev.a", json!({"op": "end", "id": "run"}), T0 + 5);
        live.drop_app("dev.a");
        assert_eq!(live.ended(T0 + 6).len(), 1);
        live.forget_app("dev.a");
        assert!(live.ended(T0 + 6).is_empty());
    }

    #[test]
    fn it_comes_back_after_a_restart_as_far_as_it_still_holds() {
        let mut was = LiveEntries::default();
        call(&mut was, "dev.a", json!({"op": "start", "id": "block", "kind": "timer", "title": "Focus", "startedAt": T0, "endsAt": T0 + 1_000_000, "actions": [{"id": "pause", "label": "Pause", "action": "a.pause.v1", "input": {"n": 1}}]}), T0);
        call(&mut was, "dev.a", json!({"op": "start", "id": "short", "kind": "timer", "title": "Tea", "endsAt": T0 + 1000}), T0);
        start(&mut was, "dev.a", "copy", T0 + 1);
        call(&mut was, "dev.a", json!({"op": "start", "id": "mic", "kind": "recording", "title": "Listening"}), T0 + 2);
        call(&mut was, "dev.a", json!({"op": "start", "id": "over", "kind": "progress", "title": "Saving"}), T0 + 3);
        call(&mut was, "dev.a", json!({"op": "end", "id": "over", "final": {"title": "Saved"}}), T0 + 4);
        let saved = was.save(T0 + 5);

        let back = T0 + 400_000;
        let mut live = LiveEntries::default();
        start(&mut live, "dev.a", "new", back - 1); // heard before the store was read
        live.resume(&serde_json::from_str(&saved.to_string()).unwrap(), back);
        assert_eq!(ids(&mut live, back), ["dev.a/block", "dev.a/copy", "dev.a/new"]);
        let up = live.list(back);
        assert_eq!((&up[0]["at"], &up[0]["resumedAt"], &up[0]["activity"]["actions"][0]["input"]), (&json!(T0), &json!(back), &json!({"n": 1})));
        assert!(up[2].get("resumedAt").is_none());
        let ended: Vec<Value> = live.ended(back).iter().map(|e| json!([e["title"], e["how"], e["endedAt"]])).collect();
        assert_eq!(ended, [json!(["Tea", "timeUp", T0 + 1000]), json!(["Saved", "done", T0 + 4])]);

        // Its app's next word makes it as good as new; the one nobody speaks of is over in a while.
        call(&mut live, "dev.a", json!({"op": "update", "id": "copy", "progress": 0.5}), back + 10);
        assert!(live.list(back + 10)[1].get("resumedAt").is_none());
        let mut live = LiveEntries::default();
        live.resume(&saved, back);
        assert!(live.is_up("dev.a", "copy", back + 1));
        assert!(!live.is_up("dev.a", "copy", back + LIVE_LOST_AFTER_MS));
        live.list(back + LIVE_LOST_AFTER_MS);
        assert_eq!(live.ended(back + LIVE_LOST_AFTER_MS).iter().map(|e| e["how"].as_str().unwrap().to_string()).collect::<Vec<_>>(), ["timeUp", "timeUp", "done", "cut"].map(String::from));
        live.resume(&json!({"v": 2}), back);
        live.resume(&json!("nonsense"), back);
    }
}
