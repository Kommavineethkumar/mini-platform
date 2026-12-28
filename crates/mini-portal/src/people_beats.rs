//! The last heartbeat of each window in Mini's own room `core/people` ("Who is here", docs/design/collaboration-framework.md), kept so
//! that somebody who has just come in is told at once who is there. Without it they hear of each teammate at that person's next
//! heartbeat, up to 20 s later, and in a team of 50 the list fills in one by one.
//!
//! Only in memory, only that one room, and only while the heartbeat still counts ([`KEPT_MS`]). Whoever opens an org's stream is sent
//! what they would have been sent had they been there; a portal started again, or another node, knows nobody and they hear as before.

use crate::events::Event;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

/// Mini's own room; an app's token cannot reach it.
pub(crate) const TARGET: &str = "core/people";
/// A window sends every 20 s: one not heard for longer than two of them has most likely gone.
const KEPT_MS: i64 = 45_000;
/// Windows kept for one person, and for one org. Past it the one unheard longest goes, so nobody can fill the memory.
const PER_PERSON: usize = 8;
const PER_ORG: usize = 500;

#[derive(Default)]
pub(crate) struct PeopleBeats(HashMap<(String, String), Arc<Event>>);

impl PeopleBeats {
    /// Take in an event of [`TARGET`]. `ev.at` is this portal's clock.
    pub(crate) fn hear(&mut self, ev: &Arc<Event>) {
        let (Some(user), Some(session)) = (ev.actor_id.as_deref(), ev.data["session"].as_str()) else { return };
        let key = (user.to_string(), session.to_string());
        if ev.data["bye"] == true {
            // A late goodbye to the place the window has since left says nothing about where it is now.
            if self.0.get(&key).is_some_and(|was| was.workspace_id == ev.workspace_id && was.project_id == ev.project_id) {
                self.0.remove(&key);
            }
            return;
        }
        if self.0.insert(key.clone(), ev.clone()).is_some() {
            return;
        }
        self.0.retain(|_, e| ev.at - e.at <= KEPT_MS);
        if self.0.keys().filter(|(u, _)| *u == key.0).count() > PER_PERSON {
            self.drop_oldest(&key, |u| *u == key.0);
        }
        if self.0.len() > PER_ORG {
            self.drop_oldest(&key, |_| true);
        }
    }

    fn drop_oldest(&mut self, but: &(String, String), among: impl Fn(&String) -> bool) {
        let oldest = self.0.iter().filter(|(k, _)| *k != but && among(&k.0)).min_by_key(|(_, e)| e.at).map(|(k, _)| k.clone());
        if let Some(k) = oldest {
            self.0.remove(&k);
        }
    }

    /// Everyone else's windows still counted at `now`, longest unheard first, each saying how long `ago` (ms) it was heard.
    pub(crate) fn others(&self, me: &str, now: i64) -> Vec<Event> {
        let mut out: Vec<&Arc<Event>> = self.0.values().filter(|e| e.actor_id.as_deref() != Some(me) && now - e.at <= KEPT_MS).collect();
        out.sort_by_key(|e| e.at);
        out.into_iter().map(|e| {
            let mut ev = e.anew();
            if let Value::Object(data) = &mut ev.data {
                data.insert("ago".into(), json!((now - e.at).max(0)));
            }
            ev
        }).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::Audience;

    fn beat(user: &str, session: &str, project: &str, at: i64, bye: bool) -> Arc<Event> {
        let mut data = json!({"session": session, "peer": {"id": user}});
        if bye {
            data["bye"] = json!(true);
        }
        Arc::new(Event {
            seq: 0,
            org_id: "org".into(),
            kind: "collab.presence".into(),
            at,
            actor_id: Some(user.into()),
            target_kind: "collab".into(),
            target_id: TARGET.into(),
            workspace_id: Some("ws".into()),
            project_id: Some(project.into()),
            data,
            audience: Audience::Project(project.into()),
            ephemeral: true,
            sse_frame: Default::default(),
        })
    }

    fn told(b: &PeopleBeats, me: &str, now: i64) -> Vec<(String, i64)> {
        b.others(me, now).iter().map(|e| (format!("{}/{}", e.actor_id.as_deref().unwrap(), e.data["session"].as_str().unwrap()), e.data["ago"].as_i64().unwrap())).collect()
    }

    #[test]
    fn tells_the_last_of_each_window_and_how_long_ago() {
        let mut b = PeopleBeats::default();
        b.hear(&beat("ben", "s1", "p1", 1_000, false));
        b.hear(&beat("ben", "s1", "p2", 3_000, false));
        b.hear(&beat("vic", "s1", "p1", 2_000, false));
        assert_eq!(told(&b, "ash", 4_000), [("vic/s1".into(), 2_000), ("ben/s1".into(), 1_000)]);
        assert_eq!(told(&b, "vic", 4_000), [("ben/s1".into(), 1_000)], "not oneself");
        assert_eq!(told(&b, "ash", 2_000 + KEPT_MS + 1), [("ben/s1".into(), KEPT_MS - 999)]);
        b.hear(&beat("ben", "s1", "p1", 5_000, true));
        assert_eq!(told(&b, "vic", 5_000).len(), 1, "a late goodbye to where it was before");
        b.hear(&beat("ben", "s1", "p2", 5_000, true));
        assert_eq!(told(&b, "vic", 5_000), []);
    }

    #[test]
    fn keeps_only_so_many() {
        let mut b = PeopleBeats::default();
        for i in 0..20 {
            b.hear(&beat("ben", &format!("s{i}"), "p", i, false));
        }
        assert_eq!(told(&b, "ash", 20).len(), PER_PERSON);
        assert_eq!(told(&b, "ash", 20)[0].0, "ben/s12", "the ones heard last");
        for i in 0..600 {
            b.hear(&beat(&format!("u{i}"), "s", "p", 100 + i, false));
        }
        assert_eq!(b.0.len(), PER_ORG);
        b.hear(&beat("new", "s", "p", 10 * KEPT_MS, false));
        assert_eq!(b.0.len(), 1, "those who went are not kept");
    }
}
