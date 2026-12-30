//! Downloads of WebKitGTK pages: which page started one, how much of it has come, and stopping it.
//!
//! wry's own hook knows only an address and a path, once per store, so a file was put down to whichever page was in front,
//! nobody heard how far it was, and nothing could stop it. WebKit's `Download` knows all three.
use super::*;
use std::cell::{Cell, RefCell};
use webkit2gtk::{DownloadExt, URIRequestExt, URIResponseExt, WebContextExt};

/// The least time between two `progress` events of one download.
const TELL_EVERY: std::time::Duration = std::time::Duration::from_millis(250);

struct Running {
    app: String,
    page: String,
    download: webkit2gtk::Download,
}

/// The downloads that have started and not ended, by the id their events carry.
#[derive(Clone, Default)]
pub(super) struct Downloads {
    running: Rc<RefCell<HashMap<String, Running>>>,
    /// Where files go whose suggested name had hidden characters, until their row has said so.
    cleaned: Rc<RefCell<HashSet<PathBuf>>>,
}

impl Downloads {
    /// Stop one, also after its page was closed. Its `failed` event follows.
    pub fn cancel(&self, app: &str, page: &str, id: &str) -> MiniResult<()> {
        let found = self.running.borrow().get(id).filter(|r| r.app == app && r.page == page).map(|r| r.download.clone());
        found.ok_or_else(|| MiniError::not_found("This page has no such active download."))?.cancel();
        Ok(())
    }

    /// Where a file goes. wry answers WebKit's question about that with a handler of its own when it is given none, so it is
    /// given this one, and [`Downloads::watch`] does the rest.
    pub fn placed<'a>(&self, builder: WebViewBuilder<'a>, dir: PathBuf) -> WebViewBuilder<'a> {
        let cleaned = self.cleaned.clone();
        builder.with_download_started_handler(move |_, path| {
            let hidden = hides_characters(path);
            *path = download_path(&dir, path);
            if hidden {
                cleaned.borrow_mut().insert(path.clone());
            }
            true
        })
    }

    /// Tell the app of every download in `context`. Once per context: a second hook would double every event.
    pub fn watch(&self, context: &webkit2gtk::WebContext, store: Store, registry: Registry, sink: Arc<dyn EventSink>, active: ActiveMap) {
        let (running, cleaned) = (self.running.clone(), self.cleaned.clone());
        context.connect_download_started(move |_, download| {
            let id = new_id();
            let told: Rc<RefCell<Option<Emitter>>> = Rc::default();
            // Said once its place is known. The page that asked is the one whose view it is (the widget carries the page's id);
            // one already gone leaves it to the page used last.
            let begin = {
                let (id, told, running, cleaned) = (id.clone(), told.clone(), running.clone(), cleaned.clone());
                let (registry, sink, active) = (registry.clone(), sink.clone(), active.clone());
                Rc::new(move |download: &webkit2gtk::Download| {
                    let Some(path) = download.destination().filter(|_| told.borrow().is_none()).map(|p| PathBuf::from(p.as_str())) else { return };
                    let last = || active.lock().unwrap_or_else(|e| e.into_inner()).get(&store).cloned();
                    let known = |page: String| registry.get(&page).map(|entry| (entry.app_id, page));
                    let Some((app, page)) = download.web_view().and_then(|w| known(w.widget_name().to_string())).or_else(|| known(last()?)) else { return };
                    let em = Emitter { sink: sink.clone(), app_id: app.clone(), id: page.clone() };
                    let mut event = json!({
                        "state": "started", "downloadId": id, "url": address(download), "path": path.to_string_lossy(),
                        "filename": path.file_name().map(|n| n.to_string_lossy()), "store": store.as_str(),
                    });
                    if let Some(total) = size(download) {
                        event["totalBytes"] = json!(total);
                    }
                    // The name saved has no hidden characters; the row says the page's suggestion had some.
                    if cleaned.borrow_mut().remove(&path) {
                        event["nameCleaned"] = json!(true);
                    }
                    running.borrow_mut().insert(id.clone(), Running { app, page, download: download.clone() });
                    em.emit("download", event);
                    *told.borrow_mut() = Some(em);
                })
            };
            download.connect_created_destination({
                let begin = begin.clone();
                move |download, _| begin(download)
            });
            let last = Cell::new(Instant::now());
            download.connect_received_data({
                let (id, told) = (id.clone(), told.clone());
                move |download, _| {
                    if last.get().elapsed() < TELL_EVERY {
                        return;
                    }
                    if let Some(em) = &*told.borrow() {
                        last.set(Instant::now());
                        let mut event = json!({ "state": "progress", "downloadId": id, "url": address(download), "receivedBytes": download.received_data_length() });
                        if let Some(total) = size(download) {
                            event["totalBytes"] = json!(total);
                        }
                        em.emit("download", event);
                    }
                }
            });
            // `finished` follows `failed`, so the end is said once, there.
            let failed = Rc::new(Cell::new(false));
            download.connect_failed({
                let failed = failed.clone();
                move |_, _| failed.set(true)
            });
            let running = running.clone();
            download.connect_finished(move |download| {
                // One that failed before its file was made has a row too.
                begin(download);
                let was = running.borrow_mut().remove(&id);
                drop(was);
                let Some(em) = told.borrow_mut().take() else { return };
                let path = download.destination().filter(|_| !failed.get());
                em.emit(
                    "download",
                    json!({
                        "state": if failed.get() { "failed" } else { "completed" }, "downloadId": id, "url": address(download),
                        "path": path.map(|p| p.to_string()), "receivedBytes": download.received_data_length(), "store": store.as_str(),
                    }),
                );
            });
        });
    }
}

fn address(download: &webkit2gtk::Download) -> String {
    download.request().and_then(|r| r.uri()).map(|u| u.to_string()).unwrap_or_default()
}

/// The whole size, where the site said one.
fn size(download: &webkit2gtk::Download) -> Option<u64> {
    download.response().map(|r| r.content_length()).filter(|n| *n > 0)
}

/// Never one of an earlier run of Mini: the app keeps ended downloads by their id.
fn new_id() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
    format!("dl_{now:x}_{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_differ_and_are_ones_the_contract_takes() {
        let (a, b) = (new_id(), new_id());
        assert_ne!(a, b);
        assert!(mini_contract::webview_download::valid_download_id(&a));
    }
}
