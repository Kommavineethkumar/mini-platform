//! The space each app takes on this computer (`GET /api/v1/apps/storage`, Settings › Privacy and security › Apps).
//!
//! Only what Mini can measure and what belongs to one app: what it saved in its own storage, its program files, and, for an app with a
//! server of its own, that server's data and the copies kept before its updates. Not counted, because no app owns it: web pages' data,
//! the person's own files, and what a portal keeps.

use crate::metrics::dir_size;
use crate::state::HostState;
use mini_contract::MiniResult;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;

/// The app a storage namespace belongs to: `app:<id>:<where>`.
fn app_of(namespace: &str) -> Option<&str> {
    namespace.strip_prefix("app:")?.split(':').next().filter(|id| !id.is_empty())
}

/// Every installed app's space, in every workspace, and what removed apps left. Blocking: it reads folders.
pub fn usage(state: &HostState) -> MiniResult<Value> {
    let mut saved: BTreeMap<String, (i64, i64)> = BTreeMap::new();
    for (namespace, items, bytes) in state.store.kv_usage_each("app:")? {
        if let Some(id) = app_of(&namespace) {
            let kept = saved.entry(id.to_string()).or_default();
            kept.0 += items;
            kept.1 += bytes;
        }
    }
    let packages = state.packages_dir();
    let mut dirs: BTreeMap<String, HashSet<PathBuf>> = BTreeMap::new();
    for app in state.cached_apps()?.iter() {
        // A linked folder is the person's own: Mini neither made it nor removes it.
        let own = app.source != "dev" && app.dir.starts_with(&packages);
        let of = dirs.entry(app.id.clone()).or_default();
        if own {
            of.insert(app.dir.clone());
        }
    }
    let apps: Vec<Value> = dirs
        .iter()
        .map(|(id, dirs)| {
            let (items, bytes) = saved.remove(id).unwrap_or_default();
            json!({
                "id": id, "savedItems": items, "savedBytes": bytes,
                "filesBytes": dirs.iter().map(|d| dir_size(d)).sum::<u64>(),
                "serverBytes": dir_size(&state.services.data_dir(id)),
                "copiesBytes": crate::service_data::copies(&state.profile, id).iter().map(|c| dir_size(&c.2)).sum::<u64>(),
            })
        })
        .collect();
    let left = saved.values().filter(|(items, _)| *items > 0).fold((0, 0), |(n, sum), (_, bytes)| (n + 1, sum + bytes));
    Ok(json!({ "apps": apps, "removed": { "apps": left.0, "bytes": left.1 } }))
}

#[cfg(test)]
mod tests {
    use super::app_of;

    #[test]
    fn a_namespace_names_its_app() {
        assert_eq!(app_of("app:dev.t.notes:local:home"), Some("dev.t.notes"));
        assert_eq!(app_of("app:dev.t.notes"), Some("dev.t.notes"));
        assert_eq!(app_of("app:"), None);
        assert_eq!(app_of("core:app-settings"), None);
    }
}
