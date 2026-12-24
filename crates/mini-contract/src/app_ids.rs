//! The ids of the apps that come with Mini, for the code here that has to name one. Written once: `node scripts/check-app-ids.mjs`
//! holds each to a manifest in `apps/` and counts ids spelled out anywhere else. Add a line when code needs one more.

pub const AGENT: &str = "dev.mini.agent";
pub const BROWSER: &str = "dev.mini.browser";
pub const NOTES: &str = "dev.mini.notes";
