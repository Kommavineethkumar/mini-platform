//! The glance relay's native half. The main shell publishes one redacted summary of what Mini is doing (the "glance
//! model", ui/shell/src/state/glanceModel.ts); native keeps the latest one and hands it to the menu bar popover and
//! the notch island. Native never reads the content for meaning: it checks the envelope, keeps the bytes, and reads
//! three counts and whether something is at work, for the tray icon.

use serde_json::Value;

/// A model larger than this is refused: the shell caps every list, so anything bigger is not a glance model.
pub const GLANCE_MAX_BYTES: usize = 64 * 1024;
/// The model version this build relays.
pub const GLANCE_VERSION: u64 = 1;

/// What the tray needs from the model, and nothing else.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct GlanceCounts {
    pub requests: u32,
    pub urgent: u32,
    pub activities: u32,
}

/// What the tray icon carries besides the Mini mark.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TrayMark {
    /// Nothing is waiting, or the person asked not to be disturbed.
    #[default]
    None,
    /// At least one request is waiting.
    Waiting,
    /// At least one waiting request is high risk.
    Urgent,
}

/// What Mini's face on the tray icon says. It is the face of the menu bar window (ui/shell MiniFace.tsx). How the icon gets from
/// one to the next, and how it moves at work, is `crate::tray_motion`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TrayFace {
    /// Two open eyes.
    #[default]
    Idle,
    /// The same two eyes, and the petals turn behind them: something is at work. A still picture of it is the mark, on macOS with paler petals.
    Working,
    /// Eyes closed and the whole mark at half strength: the person paused background work.
    Paused,
}

/// Everything the tray icon says: what Mini is doing (the face) and whether it needs the person (the mark in the corner).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct TrayLook {
    pub face: TrayFace,
    pub mark: TrayMark,
}

/// The face: a pause is what the person chose, so it is said before anything at work. A locked Mini says neither that it is
/// paused (the icon's menu does not either) nor what is at work, only that something is.
pub fn tray_face(working: bool, paused: bool, locked: bool) -> TrayFace {
    if paused && !locked {
        TrayFace::Paused
    } else if working {
        TrayFace::Working
    } else {
        TrayFace::Idle
    }
}

/// The mark for these counts and audience. Do Not Disturb (`dnd`) shows none; a locked Mini still shows one, because
/// the mark says only that something waits, never what.
pub fn tray_mark(counts: GlanceCounts, audience: Option<&str>) -> TrayMark {
    if audience == Some("dnd") || counts.requests == 0 {
        TrayMark::None
    } else if counts.urgent > 0 {
        TrayMark::Urgent
    } else {
        TrayMark::Waiting
    }
}

/// The Dock tile's badge for these counts: the number of requests waiting, as the tray mark's source of truth, and
/// `None` (no badge) when nothing waits or the person asked not to be disturbed. Past 99 it reads `99+`.
pub fn dock_badge(counts: GlanceCounts, audience: Option<&str>) -> Option<String> {
    if audience == Some("dnd") || counts.requests == 0 {
        None
    } else if counts.requests > 99 {
        Some("99+".to_string())
    } else {
        Some(counts.requests.to_string())
    }
}

/// The latest accepted model.
#[derive(Debug, Default)]
pub struct GlanceCache {
    latest: Option<Value>,
}

impl GlanceCache {
    /// Keep `model` as the latest one. False (and the previous model stays) when it is not an object of this version
    /// or is over `GLANCE_MAX_BYTES`.
    pub fn accept(&mut self, model: Value) -> bool {
        if !model.is_object() || model.get("v").and_then(Value::as_u64) != Some(GLANCE_VERSION) {
            return false;
        }
        if model.to_string().len() > GLANCE_MAX_BYTES {
            return false;
        }
        self.latest = Some(model);
        true
    }

    pub fn latest(&self) -> Option<&Value> {
        self.latest.as_ref()
    }

    /// The counts in the latest model; all zero before the first one, or for a count that is missing or not a number.
    pub fn counts(&self) -> GlanceCounts {
        let read = |key: &str| {
            self.latest
                .as_ref()
                .and_then(|m| m.get("counts"))
                .and_then(|c| c.get(key))
                .and_then(Value::as_u64)
                .map_or(0, |n| u32::try_from(n).unwrap_or(u32::MAX))
        };
        GlanceCounts { requests: read("requests"), urgent: read("urgent"), activities: read("activities") }
    }

    /// Something is at work and has been for a moment (the shell steadies it). Not while Do Not Disturb: the icon stays quiet then.
    pub fn working(&self) -> bool {
        self.latest.as_ref().is_some_and(|m| m.get("busy") == Some(&Value::Bool(true)) && m.get("audience").and_then(Value::as_str) != Some("dnd"))
    }

    /// The Dock badge for the latest model.
    pub fn badge(&self) -> Option<String> {
        dock_badge(self.counts(), self.latest.as_ref().and_then(|m| m.get("audience")).and_then(Value::as_str))
    }

    /// The tray mark for the latest model.
    pub fn mark(&self) -> TrayMark {
        tray_mark(self.counts(), self.latest.as_ref().and_then(|m| m.get("audience")).and_then(Value::as_str))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cache(audience: &str, requests: u32, urgent: u32) -> GlanceCache {
        let mut c = GlanceCache::default();
        assert!(c.accept(json!({ "v": 1, "audience": audience, "counts": { "requests": requests, "urgent": urgent, "activities": 3 } })));
        c
    }

    #[test]
    fn tray_shows_a_dot_when_something_needs_the_person() {
        assert_eq!(GlanceCache::default().mark(), TrayMark::None, "before the first model");
        assert_eq!(cache("open", 0, 0).mark(), TrayMark::None, "activities alone are not a reason");
        assert_eq!(cache("open", 2, 0).mark(), TrayMark::Waiting);
        assert_eq!(cache("locked", 1, 0).mark(), TrayMark::Waiting, "a count is not content");
        assert_eq!(cache("presenting", 1, 0).mark(), TrayMark::Waiting);
    }

    #[test]
    fn tray_shows_the_urgent_mark_for_a_high_risk_request() {
        assert_eq!(cache("open", 2, 1).mark(), TrayMark::Urgent);
        assert_eq!(cache("open", 0, 1).mark(), TrayMark::None, "an urgent count with nothing waiting is not believed");
    }

    #[test]
    fn no_mark_while_do_not_disturb() {
        assert_eq!(cache("dnd", 3, 2).mark(), TrayMark::None);
        assert_eq!(tray_mark(GlanceCounts { requests: 1, urgent: 0, activities: 0 }, None), TrayMark::Waiting);
    }

    #[test]
    fn the_face_works_when_the_model_says_something_is_at_work() {
        let busy = |audience: &str, busy: Value| {
            let mut c = GlanceCache::default();
            assert!(c.accept(json!({ "v": 1, "audience": audience, "busy": busy })));
            c.working()
        };
        assert!(!GlanceCache::default().working(), "before the first model");
        assert!(!cache("open", 2, 0).working(), "a request waiting is not work");
        assert!(busy("open", json!(true)) && busy("locked", json!(true)) && busy("presenting", json!(true)));
        assert!(!busy("dnd", json!(true)), "quiet while Do Not Disturb");
        assert!(!busy("open", json!(false)) && !busy("open", json!("yes")) && !busy("open", json!(1)));
    }

    #[test]
    fn a_pause_is_said_before_work_and_never_while_locked() {
        assert_eq!(tray_face(false, false, false), TrayFace::Idle);
        assert_eq!(tray_face(true, false, false), TrayFace::Working);
        assert_eq!(tray_face(true, true, false), TrayFace::Paused);
        assert_eq!(tray_face(false, true, true), TrayFace::Idle, "the menu of a locked Mini does not say it is paused either");
        assert_eq!(tray_face(true, true, true), TrayFace::Working);
    }

    #[test]
    fn dock_badge_counts_waiting_requests() {
        assert_eq!(GlanceCache::default().badge(), None, "before the first model");
        assert_eq!(cache("open", 0, 0).badge(), None, "activities alone are not a reason");
        assert_eq!(cache("open", 3, 1).badge().as_deref(), Some("3"));
        assert_eq!(cache("locked", 1, 0).badge().as_deref(), Some("1"), "a count is not content");
        assert_eq!(cache("open", 100, 0).badge().as_deref(), Some("99+"));
        assert_eq!(cache("dnd", 3, 2).badge(), None, "no badge while Do Not Disturb");
    }

    #[test]
    fn glance_keeps_the_latest_model() {
        let mut c = GlanceCache::default();
        assert!(c.latest().is_none());
        assert!(c.accept(json!({ "v": 1, "audience": "open" })));
        assert!(c.accept(json!({ "v": 1, "audience": "locked" })));
        assert_eq!(c.latest().unwrap()["audience"], "locked");
    }

    #[test]
    fn glance_over_64_kib_is_refused() {
        let mut c = GlanceCache::default();
        assert!(c.accept(json!({ "v": 1, "audience": "open" })));
        assert!(!c.accept(json!({ "v": 1, "pad": "x".repeat(GLANCE_MAX_BYTES) })));
        assert_eq!(c.latest().unwrap()["audience"], "open", "the previous model stays");
        let fits = "x".repeat(GLANCE_MAX_BYTES - json!({ "v": 1, "pad": "" }).to_string().len());
        assert!(c.accept(json!({ "v": 1, "pad": fits })), "exactly at the limit is accepted");
    }

    #[test]
    fn glance_wrong_version_is_refused() {
        let mut c = GlanceCache::default();
        for bad in [json!({ "v": 2 }), json!({ "v": "1" }), json!({}), json!([1]), json!(null), json!("v")] {
            assert!(!c.accept(bad.clone()), "{bad}");
        }
        assert!(c.latest().is_none());
    }

    #[test]
    fn glance_counts_read_from_the_model() {
        let mut c = GlanceCache::default();
        assert!(c.accept(json!({ "v": 1, "counts": { "requests": 3, "urgent": 1, "activities": 2 } })));
        assert_eq!(c.counts(), GlanceCounts { requests: 3, urgent: 1, activities: 2 });
        assert!(c.accept(json!({ "v": 1, "counts": { "requests": u64::MAX } })));
        assert_eq!(c.counts().requests, u32::MAX);
    }

    #[test]
    fn glance_counts_default_to_zero() {
        let mut c = GlanceCache::default();
        assert_eq!(c.counts(), GlanceCounts::default());
        assert!(c.accept(json!({ "v": 1, "counts": { "requests": "many", "urgent": -1 } })));
        assert_eq!(c.counts(), GlanceCounts::default());
        assert!(c.accept(json!({ "v": 1 })));
        assert_eq!(c.counts(), GlanceCounts::default());
    }
}
