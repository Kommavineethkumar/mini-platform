//! The glance relay's native half. The main shell publishes one redacted summary of what Mini is doing (the "glance
//! model", ui/shell/src/state/glanceModel.ts); native keeps the latest one and hands it to the menu bar popover and
//! the notch island. Native never reads the content for meaning: it checks the envelope, keeps the bytes, and reads
//! three counts for the tray badge.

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
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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
