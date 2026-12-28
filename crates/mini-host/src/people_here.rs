//! Who a team's people are heard from right now, kept for `portal.api` `peopleHere`: the last heartbeat of each teammate's window in
//! Mini's own room `core/people` (docs/design/collaboration-framework.md, "For agents"). The shell keeps the same from the same
//! events (ui/shell/src/state/peopleHereLogic.ts); an app's worker has no window and hears nothing, so the host remembers for it. A
//! window that opens later than the host is told what it missed ([`PeopleHere::heard`]).
//!
//! Only in memory, only what the Portal sent this person's account, and only for [`TTL_MS`]. The Portal says who
//! sent a heartbeat; `live` is what their computer wrote, handed on as it came for the reader to check.
use serde_json::{json, Value};
use std::collections::HashMap;

/// A window not heard from for this long is gone. The same as the shell's `PRESENCE_TTL_MS`.
pub const TTL_MS: i64 = 50_000;
/// Windows kept for one teammate, and in all: past it the one unheard longest goes, so nobody can fill the memory.
const PER_PERSON: usize = 8;
const IN_ALL: usize = 1000;
/// The portal takes no more than this in one heartbeat; anything longer is not one of Mini's.
const LIVE_MAX: usize = 4096;
const TARGET: &str = "core/people";

#[derive(Clone, PartialEq, Eq, Hash)]
struct Window { account: String, org: String, user: String, session: String }

struct Beat { name: String, workspace: Option<String>, project: Option<String>, live: Value, at: i64 }

#[derive(Default)]
pub struct PeopleHere {
    windows: HashMap<Window, Beat>,
    /// Since when this host hears an org's events as they happen. Heartbeats come no other way, so without it nobody is known to be
    /// away, and just after it began someone may not have been heard yet.
    listening: HashMap<(String, String), i64>,
}

fn text(v: &Value, max: usize) -> Option<String> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(max).collect())
}

impl PeopleHere {
    /// The org's event stream opened at `since`, or ended.
    pub fn listen(&mut self, account: &str, org: &str, since: Option<i64>) {
        let key = (account.to_string(), org.to_string());
        match since {
            Some(at) => { self.listening.insert(key, at); }
            None => { self.listening.remove(&key); }
        }
    }

    pub fn listening_since(&self, account: &str, org: &str) -> Option<i64> {
        self.listening.get(&(account.to_string(), org.to_string())).copied()
    }

    /// Take in one `portal.collab.presence` payload. Another room, or the person's own heartbeat from any computer, changes nothing.
    pub fn hear(&mut self, p: &Value, now: i64) {
        if p["target"]["id"] != TARGET || p["mine"] == true {
            return;
        }
        let (data, scope) = (&p["data"], &p["scope"]);
        let (Some(account), Some(org), Some(user), Some(session)) =
            (text(&p["account"], 200), text(&p["orgId"], 200), text(&data["peer"]["id"], 200), text(&data["session"], 200))
        else { return };
        let (workspace, project) = (text(&scope["workspaceId"], 200), text(&scope["projectId"], 200));
        let key = Window { account, org, user, session };
        self.windows.retain(|_, b| now - b.at <= TTL_MS);
        if data["bye"] == true {
            // A late goodbye to the place the window has since left says nothing about where it is now.
            if self.windows.get(&key).is_some_and(|b| b.workspace == workspace && b.project == project) {
                self.windows.remove(&key);
            }
            return;
        }
        // The Portal says who was there already when this host began to listen, and how long ago each was heard.
        let at = now - data["ago"].as_i64().unwrap_or(0).clamp(0, TTL_MS);
        if self.windows.get(&key).is_some_and(|b| b.at > at) {
            return;
        }
        let live = &data["peer"]["live"];
        let live = if live.is_object() && live.to_string().len() <= LIVE_MAX { live.clone() } else { Value::Null };
        let name = text(&data["peer"]["name"], 80).unwrap_or_else(|| "A teammate".into());
        let (who, new) = (key.clone(), !self.windows.contains_key(&key));
        self.windows.insert(key, Beat { name, workspace, project, live, at });
        if new {
            let theirs = |w: &Window| w.account == who.account && w.org == who.org && w.user == who.user;
            if self.windows.keys().filter(|w| theirs(w)).count() > PER_PERSON {
                self.drop_oldest(&who, theirs);
            }
            if self.windows.len() > IN_ALL {
                self.drop_oldest(&who, |_| true);
            }
        }
    }

    fn drop_oldest(&mut self, but: &Window, among: impl Fn(&Window) -> bool) {
        if let Some(w) = self.windows.iter().filter(|(w, _)| *w != but && among(w)).min_by_key(|(_, b)| b.at).map(|(w, _)| w.clone()) {
            self.windows.remove(&w);
        }
    }

    /// Everyone still counted, as the `portal.collab.presence` payloads they came in, each with how long `ago` (ms) that was.
    pub fn heard(&self, now: i64) -> Vec<Value> {
        self.windows.iter().filter(|(_, b)| now - b.at <= TTL_MS).map(|(w, b)| {
            let kind = if b.project.is_some() { "project" } else { "workspace" };
            let mut peer = json!({"id": w.user, "name": b.name, "session": w.session});
            if !b.live.is_null() { peer["live"] = b.live.clone(); }
            json!({
                "account": w.account, "orgId": w.org, "actorId": w.user, "mine": false,
                "scope": {"kind": kind, "workspaceId": b.workspace, "projectId": b.project}, "target": {"kind": "collab", "id": TARGET},
                "data": {"session": w.session, "peer": peer, "ago": now - b.at},
            })
        }).collect()
    }

    /// Every window heard from in a workspace and its projects, or in one project: `[{id, name, session, projectId, live, seenAt}]`.
    pub fn windows(&self, account: &str, org: &str, workspace: &str, project: Option<&str>, now: i64) -> Value {
        let mut out: Vec<(&Window, &Beat)> = self.windows.iter()
            .filter(|(w, b)| w.account == account && w.org == org && now - b.at <= TTL_MS && b.workspace.as_deref() == Some(workspace)
                && project.is_none_or(|p| b.project.as_deref() == Some(p)))
            .collect();
        out.sort_by(|(a, _), (b, _)| (&a.user, &a.session).cmp(&(&b.user, &b.session)));
        json!(out.into_iter().map(|(w, b)| json!({
            "id": w.user, "name": b.name, "session": w.session, "projectId": b.project, "live": b.live, "seenAt": b.at,
        })).collect::<Vec<_>>())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn beat(user: &str, session: &str, project: Option<&str>, live: Value) -> Value {
        json!({"account": "acc", "orgId": "org", "mine": false, "scope": {"kind": "project", "workspaceId": "ws", "projectId": project},
            "target": {"kind": "collab", "id": TARGET}, "data": {"session": session, "peer": {"id": user, "name": format!(" {user} "), "live": live}}})
    }
    fn ids(h: &PeopleHere, project: Option<&str>, now: i64) -> Vec<String> {
        h.windows("acc", "org", "ws", project, now).as_array().unwrap().iter().map(|w| format!("{}/{}", w["id"].as_str().unwrap(), w["session"].as_str().unwrap())).collect()
    }

    #[test]
    fn keeps_the_last_heartbeat_of_each_window_where_it_was_and_only_for_a_while() {
        let mut h = PeopleHere::default();
        h.hear(&beat("ben", "s1", Some("p1"), json!({"v": 1, "app": "dev.mini.notes"})), 1_000);
        h.hear(&beat("ben", "s1", Some("p1"), json!({"v": 1, "app": "dev.mini.canvas"})), 2_000);
        h.hear(&beat("vic", "s2", None, Value::Null), 3_000);
        assert_eq!(ids(&h, None, 3_000), ["ben/s1", "vic/s2"]);
        assert_eq!(ids(&h, Some("p1"), 3_000), ["ben/s1"]);
        assert_eq!(ids(&h, Some("p2"), 3_000), Vec::<String>::new());
        let all = h.windows("acc", "org", "ws", Some("p1"), 3_000);
        assert_eq!(all[0], json!({"id": "ben", "name": "ben", "session": "s1", "projectId": "p1", "live": {"v": 1, "app": "dev.mini.canvas"}, "seenAt": 2_000}));
        for (account, org, ws) in [("other", "org", "ws"), ("acc", "other", "ws"), ("acc", "org", "other")] {
            assert_eq!(h.windows(account, org, ws, None, 3_000), json!([]));
        }
        assert_eq!(ids(&h, None, 2_000 + TTL_MS + 1), ["vic/s2"]);
    }

    #[test]
    fn a_window_that_opens_later_is_told_who_was_heard_and_how_long_ago() {
        let mut h = PeopleHere::default();
        let mut early = beat("ben", "s1", Some("p1"), json!({"v": 1, "app": "dev.mini.notes"}));
        early["data"]["ago"] = json!(12_000);
        h.hear(&early, 100_000);
        h.hear(&beat("vic", "s2", None, Value::Null), 90_000);
        let mut told = h.heard(101_000);
        told.sort_by_key(|p| p["actorId"].to_string());
        assert_eq!(told.iter().map(|p| (p["actorId"].as_str().unwrap(), p["data"]["ago"].as_i64().unwrap())).collect::<Vec<_>>(), [("ben", 13_000), ("vic", 11_000)]);
        // It reads as the heartbeat it was.
        let mut again = PeopleHere::default();
        for p in &told { again.hear(p, 101_000); }
        assert_eq!(again.windows("acc", "org", "ws", None, 101_000), h.windows("acc", "org", "ws", None, 101_000));
        // What was heard since is not put back.
        h.hear(&beat("ben", "s1", Some("p2"), Value::Null), 102_000);
        h.hear(&early, 103_000);
        assert_eq!(ids(&h, Some("p2"), 103_000), ["ben/s1"]);
        assert_eq!(h.heard(102_001 + TTL_MS), Vec::<Value>::new());
    }

    #[test]
    fn says_since_when_it_hears_an_org() {
        let mut h = PeopleHere::default();
        h.listen("acc", "org", Some(5));
        assert_eq!((h.listening_since("acc", "org"), h.listening_since("acc", "other"), h.listening_since("other", "org")), (Some(5), None, None));
        h.listen("acc", "org", None);
        assert_eq!(h.listening_since("acc", "org"), None);
    }

    #[test]
    fn a_goodbye_takes_one_window_away_where_it_still_is() {
        let mut h = PeopleHere::default();
        let bye = |project| { let mut b = beat("ben", "s1", project, Value::Null); b["data"]["bye"] = json!(true); b };
        h.hear(&beat("ben", "s1", Some("p1"), Value::Null), 1);
        h.hear(&beat("ben", "s2", Some("p1"), Value::Null), 1);
        h.hear(&bye(Some("p2")), 2);
        assert_eq!(ids(&h, None, 2).len(), 2, "a late goodbye to a place it has left");
        h.hear(&bye(Some("p1")), 3);
        assert_eq!(ids(&h, None, 3), ["ben/s2"]);
    }

    #[test]
    fn other_rooms_the_persons_own_windows_and_what_is_no_heartbeat_are_not_kept() {
        let mut h = PeopleHere::default();
        let with = |at: &str, v: Value| { let mut b = beat("ben", "s1", None, Value::Null); *b.pointer_mut(at).unwrap() = v; b };
        for b in [with("/target/id", json!("dev.mini.canvas/people")), with("/mine", json!(true)), with("/data/peer/id", json!("")), with("/data/session", json!(7)), json!({}), json!(null)] {
            h.hear(&b, 1);
        }
        assert_eq!(ids(&h, None, 1), Vec::<String>::new());
        h.hear(&beat("ben", "s1", None, json!({"title": "x".repeat(LIVE_MAX)})), 1);
        assert_eq!(h.windows("acc", "org", "ws", None, 1)[0]["live"], Value::Null, "too long to be one of Mini's");
    }

    #[test]
    fn nobody_can_fill_the_memory() {
        let mut h = PeopleHere::default();
        for i in 0..20 { h.hear(&beat("ben", &format!("s{i:02}"), None, Value::Null), i); }
        assert_eq!(ids(&h, None, 20), (12..20).map(|i| format!("ben/s{i}")).collect::<Vec<_>>());
        for i in 0..(IN_ALL as i64 + 50) { h.hear(&beat(&format!("u{i}"), "s", None, Value::Null), 100 + i); }
        assert_eq!(h.windows.len(), IN_ALL);
    }
}
