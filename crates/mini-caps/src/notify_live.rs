//! The live entries that are up right now (CONTRACT § 3.11 "What is up now"), as the host keeps them for a shell that starts or
//! comes back: the shell owns the registry the person sees, but it lives in a page, so a reload would lose a running countdown.
//!
//! Fed with the payloads `notify::activity_event` (and the host's own alerts) made: they are validated and normalised already, and
//! nothing else gets in. In memory only, with the limits and the order of leaving that the shell's registry has
//! (`sdk/js/src/activities.ts`), so the two hold the same entries. Pure: the clock is a parameter.
use serde_json::{json, Map, Value};
use std::collections::HashMap;

/// The shell's own limits (`MAX_PER_APP`, `MAX_TOTAL`, `MAX_AGE_MS` in `sdk/js/src/activities.ts`).
pub const LIVE_PER_APP: usize = 8;
pub const LIVE_TOTAL: usize = 32;
pub const LIVE_MAX_AGE_MS: i64 = 8 * 3_600_000;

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
}

impl Entry {
    fn time(&self, key: &str) -> Option<i64> {
        self.activity.get(key).and_then(Value::as_i64)
    }
    /// Nothing can bring it back: its last words have been shown, its own end has passed, or it is too old.
    fn over(&self, now: i64) -> bool {
        self.dismiss_at.is_some_and(|t| now >= t) || (self.ended_at.is_none() && self.time("expiresAt").is_some_and(|t| now >= t)) || now - self.first_at > LIVE_MAX_AGE_MS
    }
    /// Out of date: not given to a shell that starts, but kept, since the app's next update may move `staleAt`. An alert the host
    /// ends by itself (`expiresAt`) stays true until then and is only drawn dimmed.
    fn stale(&self, now: i64) -> bool {
        self.ended_at.is_none() && self.time("expiresAt").is_none() && self.time("staleAt").is_some_and(|t| now >= t)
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

/// The entries that are up, by app and id.
#[derive(Default)]
pub struct LiveEntries {
    items: HashMap<(String, String), Entry>,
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
                self.items.retain(|_, e| !e.over(at));
                let running = self.items.get(&key).filter(|e| e.ended_at.is_none()).map(|e| (e.seq, e.first_at));
                let (seq, first_at) = running.unwrap_or_else(|| {
                    self.seq += 1;
                    (self.seq, at)
                });
                let entry = Entry { app: key.0.clone(), id: key.1.clone(), activity: activity.clone(), seq, at, first_at, changed_at: at, ended_at: None, dismiss_at: None };
                self.items.insert(key.clone(), entry);
                while self.items.values().filter(|e| e.app == key.0).count() > LIVE_PER_APP && self.evict(&key, true) {}
                while self.items.len() > LIVE_TOTAL && self.evict(&key, false) {}
            }
            "update" => {
                if let Some(e) = self.items.get_mut(&key).filter(|e| e.ended_at.is_none()) {
                    patch(&mut e.activity, fields("patch"));
                    e.changed_at = at;
                }
            }
            "end" => {
                let dismiss = payload.get("dismissAfterMs").and_then(Value::as_i64).unwrap_or(0);
                if dismiss <= 0 {
                    self.items.remove(&key);
                } else if let Some(e) = self.items.get_mut(&key) {
                    let last = fields("final");
                    patch(&mut e.activity, last);
                    e.activity.remove("actions");
                    // A bar that stood at some share says nothing about how it ended; a timer keeps its ring, as in the shell.
                    if last.and_then(|f| f.get("progress")).is_none() && e.activity.get("kind").and_then(Value::as_str) != Some("timer") {
                        e.activity.remove("progress");
                    }
                    (e.ended_at, e.dismiss_at, e.changed_at) = (Some(at), Some(at + dismiss), at);
                }
            }
            _ => {}
        }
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

    /// What is up at `now`, the first started first: `{appId, id, at, firstAt, changedAt, activity, endedAt?, dismissAt?}`.
    pub fn list(&mut self, now: i64) -> Vec<Value> {
        self.items.retain(|_, e| !e.over(now));
        let mut up: Vec<&Entry> = self.items.values().filter(|e| !e.stale(now)).collect();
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
    fn an_out_of_date_entry_is_not_given_until_its_app_says_more() {
        let mut live = LiveEntries::default();
        call(&mut live, "dev.t", json!({"op": "start", "id": "d", "kind": "download", "title": "Downloading", "staleAt": T0 + 90}), T0);
        assert_eq!(live.list(T0 + 89).len(), 1);
        assert!(live.list(T0 + 90).is_empty());
        call(&mut live, "dev.t", json!({"op": "update", "id": "d", "staleAt": T0 + 200}), T0 + 100);
        assert_eq!(live.list(T0 + 150).len(), 1);
        // An alert of the host's own dims halfway and goes at its end.
        let alert = json!({"v": 1, "appId": "dev.t", "op": "start", "id": "p.a", "activity": {"id": "p.a", "kind": "generic", "title": "Ended", "priority": "high", "staleAt": T0 + 10, "expiresAt": T0 + 20}});
        live.hear(alert.as_object().unwrap(), T0);
        assert_eq!(ids(&mut live, T0 + 15), ["dev.t/d", "dev.t/p.a"]);
        assert_eq!(ids(&mut live, T0 + 20), ["dev.t/d"]);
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
}
