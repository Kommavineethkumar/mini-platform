//! Who owns which native webview, plus the state the capability can answer without a window
//! (`list`). Shared between the tokio side (capability calls) and the main thread (webview events).

use crate::ops::Store;
use mini_contract::{Context, MiniError, MiniResult};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

/// At most this many pages per app, and this many in total.
pub const MAX_PER_APP: usize = 24;
pub const MAX_TOTAL: usize = 64;

#[derive(Debug, Clone)]
pub struct Entry {
    pub app_id: String,
    pub view_instance: String,
    /// The context the creating call ran in (used to probe whether the app is still allowed).
    pub context: Context,
    pub store: Store,
    pub url: String,
    pub title: String,
    pub loading: bool,
    pub visible: bool,
}

#[derive(Clone, Default)]
pub struct Registry {
    inner: Arc<Mutex<HashMap<String, Entry>>>,
}

impl Registry {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, Entry>> {
        // A panic on another thread must not take the registry down with it.
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Reserve an id for a new page. Enforces the per-app and total limits.
    pub fn insert(&self, id: &str, entry: Entry) -> MiniResult<()> {
        let mut map = self.lock();
        if map.len() >= MAX_TOTAL {
            return Err(MiniError::new(mini_contract::ErrorCode::Conflict, "Too many pages are open. Close some and try again."));
        }
        if map.values().filter(|e| e.app_id == entry.app_id).count() >= MAX_PER_APP {
            return Err(MiniError::new(
                mini_contract::ErrorCode::Conflict,
                format!("This app already has {MAX_PER_APP} pages open. Close some and try again."),
            ));
        }
        map.insert(id.to_string(), entry);
        Ok(())
    }

    pub fn remove(&self, id: &str) -> Option<Entry> {
        self.lock().remove(id)
    }

    pub fn contains(&self, id: &str) -> bool {
        self.lock().contains_key(id)
    }

    pub fn get(&self, id: &str) -> Option<Entry> {
        self.lock().get(id).cloned()
    }

    pub fn is_empty(&self) -> bool {
        self.lock().is_empty()
    }

    pub fn len(&self) -> usize {
        self.lock().len()
    }

    /// The entry for `id`, but only if `app_id` owns it. A page that belongs to somebody else is
    /// reported as forbidden; one that does not exist as not found.
    pub fn owned_by(&self, id: &str, app_id: &str) -> MiniResult<Entry> {
        match self.get(id) {
            None => Err(MiniError::not_found("That page is not open.")),
            Some(e) if e.app_id == app_id => Ok(e),
            Some(_) => Err(MiniError::forbidden("That page belongs to another app.")),
        }
    }

    /// Ids of pages owned by `app_id`, optionally only those of one view instance.
    pub fn ids_for(&self, app_id: &str, view_instance: Option<&str>) -> Vec<String> {
        let mut ids: Vec<String> = self
            .lock()
            .iter()
            .filter(|(_, e)| e.app_id == app_id && view_instance.is_none_or(|v| e.view_instance == v))
            .map(|(id, _)| id.clone())
            .collect();
        ids.sort();
        ids
    }

    /// `(app id, context of one of its pages)` for every app that has pages open.
    pub fn owners(&self) -> Vec<(String, Context)> {
        let mut seen: HashMap<String, Context> = HashMap::new();
        for e in self.lock().values() {
            seen.entry(e.app_id.clone()).or_insert_with(|| e.context.clone());
        }
        let mut v: Vec<_> = seen.into_iter().collect();
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v
    }

    /// Update the main-frame URL. Returns true when it changed.
    pub fn set_url(&self, id: &str, url: &str) -> bool {
        match self.lock().get_mut(id) {
            Some(e) if e.url != url => {
                e.url = url.to_string();
                true
            }
            _ => false,
        }
    }

    pub fn set_title(&self, id: &str, title: &str) -> bool {
        match self.lock().get_mut(id) {
            Some(e) if e.title != title => {
                e.title = title.to_string();
                true
            }
            _ => false,
        }
    }

    pub fn set_loading(&self, id: &str, loading: bool) {
        if let Some(e) = self.lock().get_mut(id) {
            e.loading = loading;
        }
    }

    pub fn set_visible(&self, id: &str, visible: bool) {
        if let Some(e) = self.lock().get_mut(id) {
            e.visible = visible;
        }
    }

    /// `[{id, url, title, loading}]` for the pages `app_id` owns, oldest id first.
    pub fn list_json(&self, app_id: &str) -> serde_json::Value {
        let map = self.lock();
        let mut rows: Vec<(&String, &Entry)> = map.iter().filter(|(_, e)| e.app_id == app_id).collect();
        rows.sort_by(|a, b| a.0.cmp(b.0));
        serde_json::Value::Array(
            rows.into_iter().map(|(id, e)| serde_json::json!({ "id": id, "url": e.url, "title": e.title, "loading": e.loading })).collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::ErrorCode;

    pub fn entry(app: &str, inst: &str) -> Entry {
        Entry {
            app_id: app.into(),
            view_instance: inst.into(),
            context: Context { workspace: "local:ws_1".into(), ..Default::default() },
            store: Store::Personal,
            url: "about:blank".into(),
            title: String::new(),
            loading: false,
            visible: true,
        }
    }

    #[test]
    fn ownership_is_enforced() {
        let r = Registry::new();
        r.insert("wv_1", entry("a", "i1")).unwrap();
        assert!(r.owned_by("wv_1", "a").is_ok());
        assert_eq!(r.owned_by("wv_1", "b").unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(r.owned_by("wv_9", "a").unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn limits_apply_per_app_and_in_total() {
        let r = Registry::new();
        for i in 0..MAX_PER_APP {
            r.insert(&format!("wv_{i}"), entry("a", "i")).unwrap();
        }
        assert_eq!(r.insert("wv_x", entry("a", "i")).unwrap_err().code, ErrorCode::Conflict);
        // another app is still fine until the global cap
        let mut n = 0;
        while r.len() < MAX_TOTAL {
            r.insert(&format!("o_{n}"), entry(&format!("app{}", n / 10), "i")).unwrap();
            n += 1;
        }
        assert_eq!(r.insert("late", entry("zzz", "i")).unwrap_err().code, ErrorCode::Conflict);
    }

    #[test]
    fn ids_filter_by_instance_and_owners_are_unique() {
        let r = Registry::new();
        r.insert("wv_1", entry("a", "i1")).unwrap();
        r.insert("wv_2", entry("a", "i2")).unwrap();
        r.insert("wv_3", entry("b", "i1")).unwrap();
        assert_eq!(r.ids_for("a", None), vec!["wv_1", "wv_2"]);
        assert_eq!(r.ids_for("a", Some("i2")), vec!["wv_2"]);
        assert_eq!(r.ids_for("b", Some("i2")), Vec::<String>::new());
        let owners: Vec<_> = r.owners().into_iter().map(|(a, _)| a).collect();
        assert_eq!(owners, vec!["a", "b"]);
    }

    #[test]
    fn state_updates_and_list_only_show_own_pages() {
        let r = Registry::new();
        r.insert("wv_1", entry("a", "i")).unwrap();
        r.insert("wv_2", entry("b", "i")).unwrap();
        assert!(r.set_url("wv_1", "https://x.example/"));
        assert!(!r.set_url("wv_1", "https://x.example/"));
        assert!(r.set_title("wv_1", "X"));
        r.set_loading("wv_1", true);
        let v = r.list_json("a");
        assert_eq!(v.as_array().unwrap().len(), 1);
        assert_eq!(v[0]["id"], "wv_1");
        assert_eq!(v[0]["url"], "https://x.example/");
        assert_eq!(v[0]["title"], "X");
        assert_eq!(v[0]["loading"], true);
        r.remove("wv_1");
        assert!(r.list_json("a").as_array().unwrap().is_empty());
    }
}
