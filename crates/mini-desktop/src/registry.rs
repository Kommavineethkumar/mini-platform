//! Who owns which native webview, which window each one lives in, plus the state the capability can answer
//! without a window (`list`). Shared between the tokio side (capability calls) and the main thread (webview
//! events).

use crate::autostate::PageLogs;
use crate::ops::Store;
use mini_contract::{Context, MiniError, MiniResult};
use mini_host::engines::guarded_way::GuardedWay;
use mini_host::engines::stay_out::{Refused, StayOut};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

/// At most this many pages per app, and this many in total.
pub const MAX_PER_APP: usize = 24;
pub const MAX_TOTAL: usize = 64;

/// The id of the main window.
pub const MAIN_WINDOW: &str = "main";
/// A pop-out window's frames carry its window id behind this prefix: `pop_win_3` (the one frame of an old, single-view
/// pop-out) or `pop_win_3.v_lx2k9a1` (one frame among several; the item id follows the first `.`). So a page's
/// `viewInstance` says which window the page belongs in.
pub const POP_INSTANCE_PREFIX: &str = "pop_";

/// The view instance of the one frame in pop-out window `window_id`.
pub fn pop_instance(window_id: &str) -> String {
    format!("{POP_INSTANCE_PREFIX}{window_id}")
}

/// The view instance of frame `item_id` in pop-out window `window_id` (a window that holds several views).
pub fn pop_item_instance(window_id: &str, item_id: &str) -> String {
    format!("{POP_INSTANCE_PREFIX}{window_id}.{item_id}")
}

/// The pop-out window a view instance names: the text between `pop_` and the first `.` (or the end). `None` for the
/// main window's frames. Window ids are `win_N` and never hold a `.`, so the split is unambiguous.
pub fn window_of_instance(view_instance: &str) -> Option<&str> {
    let rest = view_instance.strip_prefix(POP_INSTANCE_PREFIX)?;
    Some(rest.split_once('.').map_or(rest, |(window, _)| window))
}

/// One view a pop-out window shows (the main window is not listed).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowInfo {
    pub app_id: String,
    pub view_id: String,
}

#[derive(Debug, Clone)]
pub struct Entry {
    pub app_id: String,
    pub view_instance: String,
    /// After adoption, unscoped legacy lifecycle calls must not affect the new owner.
    pub adopted: bool,
    /// The highest fencing token this page was adopted with (0: none yet). See [`Registry::adopt`].
    pub adopt_fence: u64,
    /// Ownership generation: bumped by every adoption that goes through (fenced or tokenless, rebinding or not). A
    /// queued command snapshots it with the instance ([`Registry::owned_instance`]) and is refused when it changed, so
    /// a command a view queued during an earlier ownership cannot act on the page after A→B→A hands it back.
    pub owner_gen: u64,
    /// The window the page lives in (`main` or a pop-out's id); fixed when the page is created.
    pub window: String,
    /// The context the creating call ran in (used to probe whether the app is still allowed).
    pub context: Context,
    pub store: Store,
    pub url: String,
    pub title: String,
    pub loading: bool,
    /// How many times the page has said that a document began to arrive, was in, or did not come (`page_watch.rs`).
    pub load_events: u32,
    pub visible: bool,
}

#[derive(Clone, Default)]
pub struct Registry {
    inner: Arc<Mutex<HashMap<String, Entry>>>,
    /// The open pop-out windows (written on the main thread, read when a page is created).
    windows: Arc<Mutex<HashMap<String, Vec<WindowInfo>>>>,
    /// Console and network logs of the open pages (written by engine callbacks, read by `console` and `network`).
    logs: Arc<Mutex<HashMap<String, PageLogs>>>,
    /// Why a page was last kept from an address (`create {stayOut}`), said by `list`.
    stayed_out: Arc<Mutex<HashMap<String, StaysOut>>>,
}

/// What `create {stayOut}` keeps for a page while it is open.
#[derive(Default)]
struct StaysOut {
    refused: Option<Refused>,
    /// The host the page last set out for: when its connection is refused, so is the page.
    asked: Option<String>,
    /// Ends with the page.
    way: Option<GuardedWay>,
}

impl Registry {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, Entry>> {
        // A panic on another thread must not take the registry down with it.
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn lock_windows(&self) -> MutexGuard<'_, HashMap<String, Vec<WindowInfo>>> {
        self.windows.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A pop-out window opened, showing `info`.
    pub fn add_window(&self, id: &str, info: WindowInfo) {
        self.lock_windows().insert(id.to_string(), vec![info]);
    }

    /// A pop-out's shell reported the views it shows now. `false` when the window is not open (nothing is recorded).
    pub fn set_window_views(&self, id: &str, views: Vec<WindowInfo>) -> bool {
        match self.lock_windows().get_mut(id) {
            Some(slot) => {
                *slot = views;
                true
            }
            None => false,
        }
    }

    /// A pop-out window closed.
    pub fn remove_window(&self, id: &str) -> Option<Vec<WindowInfo>> {
        self.lock_windows().remove(id)
    }

    /// The views pop-out `id` shows; `None` when it is not open.
    pub fn window_views(&self, id: &str) -> Option<Vec<WindowInfo>> {
        self.lock_windows().get(id).cloned()
    }

    /// The window a page created by `app_id` from the frame `view_instance` goes into. A pop-out's frame (its
    /// instance is `pop_<window id>` or `pop_<window id>.<item id>`) puts pages in that window, but only for an app the
    /// window shows; a pop-out that is gone (or never was) is `not_found`, never the main window, so a late page cannot
    /// land over the wrong view. Every other instance (the main window's frames) is the main window.
    pub fn route(&self, app_id: &str, view_instance: &str) -> MiniResult<String> {
        let Some(window_id) = window_of_instance(view_instance) else {
            return Ok(MAIN_WINDOW.to_string());
        };
        match self.window_views(window_id) {
            None => Err(MiniError::not_found("That window was closed.")),
            Some(views) if views.iter().any(|v| v.app_id == app_id) => Ok(window_id.to_string()),
            Some(_) => Err(MiniError::forbidden("That window belongs to another app.")),
        }
    }

    /// Ids of the pages living in `window`, oldest id first.
    pub fn ids_in_window(&self, window: &str) -> Vec<String> {
        let mut ids: Vec<String> = self.lock().iter().filter(|(_, e)| e.window == window).map(|(id, _)| id.clone()).collect();
        ids.sort();
        ids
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
        self.logs.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        self.stayed_out.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        self.lock().remove(id)
    }

    fn stays_out<R>(&self, id: &str, f: impl FnOnce(&mut StaysOut) -> R) -> Option<R> {
        // Nothing is kept for a page that is gone.
        self.contains(id).then(|| f(self.stayed_out.lock().unwrap_or_else(|e| e.into_inner()).entry(id.to_string()).or_default()))
    }

    /// A page with `stayOut` sets out for `host`, or was refused the address it asked for.
    pub fn note_set_out(&self, id: &str, host: Option<String>, refused: Option<Refused>) {
        self.stays_out(id, |s| (s.asked, s.refused) = (host, refused));
    }

    /// A way out for page `id` that looks at each of its connections, and tells of one that the page itself needed.
    pub async fn way_out(&self, id: &str, rule: &StayOut) -> MiniResult<GuardedWay> {
        let (reg, page) = (self.clone(), id.to_string());
        GuardedWay::open(rule.clone(), Arc::new(move |host, why| {
            reg.stays_out(&page, |s| if s.asked.as_deref() == Some(host) { s.refused = Some(why) });
        }))
        .await
        .map_err(|e| MiniError::internal(format!("the page's way out could not be opened: {e}")))
    }

    pub fn keep_way_out(&self, id: &str, way: GuardedWay) {
        self.stays_out(id, |s| s.way = Some(way));
    }

    /// Run `f` on a page's logs (created on first use). `None` when the page is not open (nothing is
    /// recorded for a page that is gone).
    pub fn with_logs<R>(&self, id: &str, f: impl FnOnce(&mut PageLogs) -> R) -> Option<R> {
        if !self.contains(id) {
            return None;
        }
        let mut logs = self.logs.lock().unwrap_or_else(|e| e.into_inner());
        Some(f(logs.entry(id.to_string()).or_insert_with(|| PageLogs::new(crate::autostate::NETWORK_COMPLETE))))
    }

    pub fn contains(&self, id: &str) -> bool {
        self.lock().contains_key(id)
    }

    pub fn get(&self, id: &str) -> Option<Entry> {
        self.lock().get(id).cloned()
    }

    /// Zero-allocation ownership check for high-frequency IPC bounds updates (`webview.bounds`).
    pub fn owns_in_window(&self, id: &str, view_instance: &str, window: &str) -> bool {
        self.lock().get(id).is_some_and(|e| e.view_instance == view_instance && e.window == window)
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

    /// Check a lifecycle caller. Legacy calls without an instance work only until the first adoption.
    pub fn owned_instance(&self, id: &str, app_id: &str, instance: Option<&str>) -> MiniResult<Entry> {
        let entry = self.owned_by(id, app_id)?;
        if instance.is_some_and(|i| i != entry.view_instance) || (instance.is_none() && entry.adopted) {
            return Err(MiniError::forbidden("That page belongs to another view instance."));
        }
        Ok(entry)
    }

    /// [`Registry::owned_instance`] for a command queued earlier: the page must still be bound to `instance` under the
    /// same ownership generation `gen` that was snapshotted when the command was queued (any adoption since, even one
    /// that bound the page back to `instance`, refuses it).
    pub fn owned_generation(&self, id: &str, app_id: &str, instance: &str, gen: u64) -> MiniResult<Entry> {
        let entry = self.owned_instance(id, app_id, Some(instance))?;
        if entry.owner_gen != gen {
            return Err(MiniError::forbidden("That page was handed to another view since this command was sent."));
        }
        Ok(entry)
    }

    /// Called on the UI thread with the live child's window. No native view is moved or rebuilt.
    ///
    /// `fence`: the caller's fencing token (the Browser passes its take's owner-record epoch). A fenced adoption goes
    /// through only with a token above every token this page was adopted with, checked and recorded under the same lock
    /// as the rebinding, so a mover whose adoption arrives late (paused, slow) cannot take the page back from a later
    /// winner; it gets `{adopted: false, reason: "fenced", fence: <highest>}`. The token is echoed on success, which is
    /// how a caller tells a fencing host from an older one.
    ///
    /// Tokenless adoptions (older callers) are accepted only while fencing has not taken part for this page: once a
    /// fenced adoption went through, a tokenless one may not rebind the page to another view (it would let a stale or
    /// old caller take it from the fenced winner); it gets the same `fenced` refusal, and the caller falls back to a
    /// replacement page. Re-adopting by the view the page is already bound to rebinds nothing and is still accepted.
    pub fn adopt(&self, id: &str, app_id: &str, instance: &str, child_window: &str, fence: Option<u64>) -> MiniResult<serde_json::Value> {
        let window = self.route(app_id, instance)?;
        let mut entries = self.lock();
        let entry = entries.get_mut(id).ok_or_else(|| MiniError::not_found("That page is not open."))?;
        if entry.app_id != app_id {
            return Err(MiniError::forbidden("That page belongs to another app."));
        }
        if window != child_window || window != entry.window {
            return Ok(serde_json::json!({ "id": id, "adopted": false, "reason": "cross_window" }));
        }
        match fence {
            Some(fence) if fence <= entry.adopt_fence => {
                return Ok(serde_json::json!({ "id": id, "adopted": false, "reason": "fenced", "fence": entry.adopt_fence }));
            }
            Some(fence) => entry.adopt_fence = fence,
            None if entry.adopt_fence > 0 && entry.view_instance != instance => {
                return Ok(serde_json::json!({ "id": id, "adopted": false, "reason": "fenced", "fence": entry.adopt_fence }));
            }
            None => {}
        }
        entry.view_instance = instance.to_string();
        entry.adopted = true;
        entry.owner_gen += 1;
        let mut out = serde_json::json!({ "id": id, "adopted": true, "kind": "native", "url": entry.url, "title": entry.title, "loading": entry.loading });
        if let Some(fence) = fence { out["fence"] = serde_json::json!(fence); }
        Ok(out)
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

    /// Every page currently owned by shell view instance `view_instance` (regardless of app id).
    pub fn ids_for_instance(&self, view_instance: &str) -> Vec<String> {
        let mut ids: Vec<String> = self
            .lock()
            .iter()
            .filter(|(_, e)| e.view_instance == view_instance)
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
            e.load_events = e.load_events.wrapping_add(1);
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
        let stayed_out = self.stayed_out.lock().unwrap_or_else(|e| e.into_inner());
        serde_json::Value::Array(
            rows.into_iter()
                .map(|(id, e)| {
                    let mut row = serde_json::json!({ "id": id, "url": e.url, "title": e.title, "loading": e.loading });
                    if let Some(why) = stayed_out.get(id).and_then(|s| s.refused) {
                        row["stayedOut"] = serde_json::json!(why.as_str());
                    }
                    row
                })
                .collect(),
        )
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use mini_contract::ErrorCode;

    pub fn entry(app: &str, inst: &str) -> Entry {
        Entry {
            app_id: app.into(),
            view_instance: inst.into(),
            adopted: false,
            adopt_fence: 0,
            owner_gen: 0,
            window: MAIN_WINDOW.into(),
            context: Context { workspace: "local:ws_1".into(), ..Default::default() },
            store: Store::Personal,
            url: "about:blank".into(),
            title: String::new(),
            loading: false,
            load_events: 0,
            visible: true,
        }
    }

    #[test]
    fn list_says_why_a_page_stayed_out_and_forgets_it_with_the_page() {
        let r = Registry::new();
        r.insert("wv_1", entry("a", "i1")).unwrap();
        assert!(r.list_json("a")[0].get("stayedOut").is_none());
        r.note_set_out("wv_1", None, Some(Refused::OwnNetwork));
        r.note_set_out("wv_9", None, Some(Refused::Site));
        assert_eq!(r.list_json("a")[0]["stayedOut"], "ownNetwork");
        r.remove("wv_1");
        r.insert("wv_1", entry("a", "i1")).unwrap();
        assert!(r.list_json("a")[0].get("stayedOut").is_none());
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

    #[test]
    fn pages_are_routed_to_the_window_of_their_frame() {
        let r = Registry::new();
        // the main window's frames use their layout ids
        assert_eq!(r.route("a", "v_1abc").unwrap(), "main");
        assert_eq!(r.route("a", "main").unwrap(), "main");
        r.add_window("win_1", WindowInfo { app_id: "a".into(), view_id: "main".into() });
        assert_eq!(r.route("a", &pop_instance("win_1")).unwrap(), "win_1");
        // another app cannot put a page into somebody else's pop-out
        assert_eq!(r.route("b", &pop_instance("win_1")).unwrap_err().code, ErrorCode::Forbidden);
        // a window that was closed (or never opened) is not the main window
        assert_eq!(r.route("a", &pop_instance("win_9")).unwrap_err().code, ErrorCode::NotFound);
        r.remove_window("win_1");
        assert_eq!(r.route("a", &pop_instance("win_1")).unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn instances_name_their_window() {
        assert_eq!(window_of_instance("pop_win_3"), Some("win_3"));
        assert_eq!(window_of_instance("pop_win_3.v_ab1"), Some("win_3"));
        assert_eq!(window_of_instance("pop_win_3.v_ab1.x"), Some("win_3"));
        assert_eq!(window_of_instance(&pop_instance("win_12")), Some("win_12"));
        assert_eq!(window_of_instance(&pop_item_instance("win_12", "v_lx2k9a1")), Some("win_12"));
        for main in ["v_1abc", "main", "", "popwin_3", "win_3.v_ab1"] {
            assert_eq!(window_of_instance(main), None, "{main}");
        }
    }

    #[test]
    fn a_window_with_several_views_takes_pages_of_each_app_it_shows() {
        let r = Registry::new();
        r.add_window("win_3", WindowInfo { app_id: "a".into(), view_id: "main".into() });
        let frame = pop_item_instance("win_3", "v_ab1");
        assert_eq!(r.route("a", &frame).unwrap(), "win_3");
        assert_eq!(r.route("b", &frame).unwrap_err().code, ErrorCode::Forbidden);
        // the shell reports a second view: both apps may put pages there, from either kind of frame id
        assert!(r.set_window_views("win_3", vec![WindowInfo { app_id: "a".into(), view_id: "main".into() }, WindowInfo { app_id: "b".into(), view_id: "list".into() }]));
        assert_eq!(r.route("b", &frame).unwrap(), "win_3");
        assert_eq!(r.route("b", &pop_instance("win_3")).unwrap(), "win_3");
        assert_eq!(r.route("c", &frame).unwrap_err().code, ErrorCode::Forbidden);
        // a view that moved away takes its app's right with it
        assert!(r.set_window_views("win_3", vec![WindowInfo { app_id: "b".into(), view_id: "list".into() }]));
        assert_eq!(r.route("a", &frame).unwrap_err().code, ErrorCode::Forbidden);
        // a report for a window that is not open records nothing
        assert!(!r.set_window_views("win_9", vec![WindowInfo { app_id: "a".into(), view_id: "main".into() }]));
        assert_eq!(r.route("a", &pop_item_instance("win_9", "v_1")).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(r.remove_window("win_3").map(|v| v.len()), Some(1));
        assert_eq!(r.route("b", &frame).unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn pages_can_be_listed_per_window() {
        let r = Registry::new();
        let mut in_pop = entry("a", "pop_win_1");
        in_pop.window = "win_1".into();
        r.insert("wv_1", entry("a", "i")).unwrap();
        r.insert("wv_2", in_pop.clone()).unwrap();
        r.insert("wv_3", in_pop).unwrap();
        assert_eq!(r.ids_in_window("win_1"), vec!["wv_2", "wv_3"]);
        assert_eq!(r.ids_in_window("main"), vec!["wv_1"]);
        assert!(r.ids_in_window("win_2").is_empty());
    }
}
