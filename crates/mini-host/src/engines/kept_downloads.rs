//! `host.webview` `keepDownload` (CONTRACT § 3.1.1): the person puts a copy of a finished download in the workspace's folder.
//!
//! The host remembers what its own engines reported as finished ([`KeptDownloads::note`], called with every event before
//! anyone hears of it) and stamps `keepId` on that `completed` event. An app can only hand such an id back, never a path to
//! read. Nothing is remembered of a private page, of an agent's page or of a download that did not finish, and nothing
//! survives this run of Mini.
use crate::state::S;
use mini_contract::webview_download::{valid_download_id, DownloadKeep, KEEP_ID};
use mini_contract::{Actor, CapCall, ErrorCode, Event, MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// Only the Browser keeps downloads: other apps that show pages were never given a way to write in the workspace's folder.
const BROWSER: &str = mini_contract::app_ids::BROWSER;
/// This many finished downloads, and as many running ones, are remembered; the oldest go first.
const MAX: usize = 200;
/// Copies remembered per download, newest last.
const MAX_COPIES: usize = 8;

/// A transfer that started and has not ended.
struct Running {
    page: String,
    download_id: Option<String>,
    url: String,
    path: String,
}

struct Finished {
    id: String,
    path: PathBuf,
    size: u64,
    /// The copies made: workspace id and path in its folder. Held while a copy runs, so a second press waits for the first
    /// and then finds its copy.
    copies: tokio::sync::Mutex<Vec<(String, String)>>,
}

#[derive(Default)]
struct Seen {
    running: VecDeque<Running>,
    finished: VecDeque<Arc<Finished>>,
}

#[derive(Default)]
pub struct KeptDownloads(Mutex<Seen>);

/// The person's own stores. An event that does not say its store counts as none of them.
fn persons_store(store: Option<Value>) -> bool {
    use super::Store;
    store.as_ref().and_then(Value::as_str).and_then(|s| Store::parse(s).ok()).is_some_and(|s| matches!(s, Store::Personal | Store::Project(_)))
}

fn push<T>(list: &mut VecDeque<T>, item: T) {
    while list.len() >= MAX {
        list.pop_front();
    }
    list.push_back(item);
}

impl Seen {
    /// The file of a transfer that ended, forgetting the transfer. The built-in engine on macOS does not say the path at the
    /// end, only the address: two transfers of one address on one page cannot be told apart then, so neither is kept.
    fn ended(&mut self, page: &str, p: &Map<String, Value>) -> Option<PathBuf> {
        let text = |key: &str| p.get(key).and_then(Value::as_str).filter(|s| !s.is_empty());
        // An engine that says an address there (older WebKitGTK) said no path.
        let (id, path, url) = (text("downloadId"), text("path").filter(|p| std::path::Path::new(p).is_absolute()), text("url"));
        let is_it = |r: &Running| match (id, path) {
            (Some(id), _) => r.download_id.as_deref() == Some(id),
            (None, Some(path)) => r.download_id.is_none() && r.path == path,
            (None, None) => r.download_id.is_none() && r.page == page && Some(r.url.as_str()) == url,
        };
        let mut found: Vec<Running> = Vec::new();
        for r in std::mem::take(&mut self.running) {
            if is_it(&r) { found.push(r) } else { self.running.push_back(r) }
        }
        match (path, found.as_slice()) {
            (Some(path), _) => Some(path.into()),
            (None, [one]) => Some(one.path.clone().into()),
            _ => None,
        }
    }
}

impl KeptDownloads {
    /// Look at a page's `download` event on its way out: remember what a finished one left, and say its `keepId`. `store` is
    /// the engine's word to the host and goes no further.
    pub fn note(&self, event: &mut Event) {
        if event.payload.get("event").and_then(Value::as_str) != Some("download") {
            return;
        }
        let store = event.payload.remove("store");
        event.payload.remove(KEEP_ID);
        if event.app_id.as_deref() != Some(BROWSER) || !persons_store(store) {
            return;
        }
        let p = &event.payload;
        let text = |key: &str| p.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
        let page = text("id");
        let mut seen = self.0.lock().unwrap_or_else(|e| e.into_inner());
        match text("state").as_str() {
            "started" => {
                let download_id = Some(text("downloadId")).filter(|d| valid_download_id(d));
                push(&mut seen.running, Running { page, download_id, url: text("url"), path: text("path") });
            }
            "failed" => {
                seen.ended(&page, p);
            }
            "completed" => {
                let Some(path) = seen.ended(&page, p).filter(|p| p.is_absolute()) else { return };
                // The size now is what a copy is held to later. A name that is not a plain file is nothing to keep.
                let Some(size) = std::fs::symlink_metadata(&path).ok().filter(|m| m.is_file()).map(|m| m.len()) else { return };
                let id = format!("kd_{}", hex::encode(rand::random::<[u8; 16]>()));
                push(&mut seen.finished, Arc::new(Finished { id: id.clone(), path, size, copies: Default::default() }));
                drop(seen);
                event.payload.insert(KEEP_ID.into(), json!(id));
            }
            _ => {}
        }
    }

    fn find(&self, id: &str) -> Option<Arc<Finished>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).finished.iter().find(|f| f.id == id).cloned()
    }
}

fn refuse(code: ErrorCode, reason: &str, message: &str) -> MiniError {
    MiniError::new(code, message).with_detail(json!({ "reason": reason }))
}

/// The op itself. `{path, size, copied}`: `copied` is false when an earlier copy in that folder is still there, or when the
/// download already lies inside the workspace's folder.
pub(super) async fn keep(state: &S, call: CapCall) -> MiniResult<Value> {
    // The same refusal as `answerDownload`'s: what goes in the person's folder is the person's press.
    if call.actor.is_agentic() {
        return Err(MiniError::forbidden("Only the person can keep a download in their folder; an agent cannot.")
            .with_detail(json!({ "reason": "agent", "code": "forbidden" })));
    }
    if !matches!(&call.actor, Actor::App { app_id } if app_id == BROWSER) || call.app_id.as_deref() != Some(BROWSER) {
        return Err(MiniError::forbidden("Only the Browser can keep a download."));
    }
    let args = DownloadKeep::parse(&call.args)?;
    let ctx = call.context;
    if args.workspace.as_ref().is_some_and(|w| *w != ctx.workspace) {
        return Err(refuse(ErrorCode::Conflict, "workspace_changed", "You switched to another workspace meanwhile, so nothing was kept."));
    }
    if crate::policy::effective_arc(state, &ctx).area("browser").and_then(|b| b.get("downloads")).and_then(Value::as_str) == Some("block") {
        return Err(refuse(ErrorCode::Forbidden, "policy", "Your organisation doesn't allow downloads in the Browser."));
    }
    let file = state.kept_downloads.find(&args.keep_id).ok_or_else(|| {
        refuse(ErrorCode::NotFound, "not_known", "Mini does not know this download any more: it is from before Mini was started again, or many others came after it.")
    })?;
    // A task of its own: the answer may no longer be wanted (a closed pane), and the copy still ends cleanly and is remembered.
    let env = call.env;
    let work = tokio::spawn(async move {
        let mut copies = file.copies.lock().await;
        let (had, src) = (copies.clone(), file.clone());
        let workspace = ctx.workspace.clone();
        let kept = tokio::task::spawn_blocking(move || {
            use mini_caps::keep;
            let here = had.iter().rev().find(|(w, path)| *w == ctx.workspace && keep::same_folder(path, &args.folder) && keep::still_there(env.as_ref(), &ctx, path));
            if let Some((_, path)) = here {
                return Ok(keep::Kept { path: path.clone(), size: src.size, copied: false });
            }
            keep::keep(env.as_ref(), &ctx, &keep::Keep { source: &src.path, size: src.size, folder: &args.folder, name: args.name.as_deref() })
        })
        .await
        .map_err(|e| MiniError::internal(format!("the copy stopped: {e}")))??;
        if kept.copied {
            if copies.len() >= MAX_COPIES {
                copies.remove(0);
            }
            copies.push((workspace, kept.path.clone()));
        }
        Ok(json!({ "path": kept.path, "size": kept.size, "copied": kept.copied }))
    });
    work.await.map_err(|e| MiniError::internal(format!("the copy stopped: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::super::WebviewRouter;
    use super::*;
    use mini_contract::{CapOutput, Capability, Context, SideEffect};
    use std::path::Path;

    fn download(app: &str, page: &str, fields: Value) -> Event {
        let mut p = json!({ "id": page, "event": "download" });
        p.as_object_mut().unwrap().extend(fields.as_object().unwrap().clone());
        Event::new("webview.event", p).for_app(app)
    }
    /// Note one event and give back what the app hears.
    fn hear(k: &KeptDownloads, page: &str, fields: Value) -> Map<String, Value> {
        let mut e = download(BROWSER, page, fields);
        k.note(&mut e);
        e.payload
    }
    fn file(dir: &Path, name: &str, text: &str) -> String {
        let p = dir.join(name);
        std::fs::write(&p, text).unwrap();
        p.to_str().unwrap().into()
    }

    #[test]
    fn only_what_a_persons_page_finished_gets_an_id() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(dir.path(), "a.csv", "x");
        let k = KeptDownloads::default();
        let done = |store: &str| json!({ "state": "completed", "path": path, "url": "https://a.test/a.csv", "store": store });
        for store in ["personal", "project-acme"] {
            let heard = hear(&k, "p1", done(store));
            assert!(heard["keepId"].as_str().unwrap().starts_with("kd_"));
            assert!(!heard.contains_key("store"), "the engine's word to the host goes no further");
        }
        for store in ["private", "agent", "made-up"] {
            let heard = hear(&k, "p1", done(store));
            assert!(!heard.contains_key("keepId") && !heard.contains_key("store"), "{store}");
        }
        let mut no_store = done("personal");
        no_store.as_object_mut().unwrap().remove("store");
        assert!(!hear(&k, "p1", no_store).contains_key("keepId"));
        for state in ["started", "progress", "failed"] {
            assert!(!hear(&k, "p1", json!({ "state": state, "path": path, "store": "personal", "keepId": "kd_mine" })).contains_key("keepId"), "{state}");
        }
        // Another app's page, a folder, a file that is not there, a relative path.
        let mut other = download("dev.other", "p1", done("personal"));
        k.note(&mut other);
        assert!(!other.payload.contains_key("keepId"));
        for bad in [dir.path().to_str().unwrap(), "/nowhere/a.csv", "a.csv", ""] {
            assert!(!hear(&k, "p1", json!({ "state": "completed", "path": bad, "store": "personal" })).contains_key("keepId"), "{bad}");
        }
    }

    #[test]
    fn an_end_that_names_no_file_is_matched_by_page_and_address_or_not_at_all() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (file(dir.path(), "a.csv", "a"), file(dir.path(), "a 2.csv", "bb"));
        let k = KeptDownloads::default();
        let url = "https://a.test/a.csv";
        let start = |page: &str, path: &str| hear(&k, page, json!({ "state": "started", "url": url, "path": path, "store": "personal" }));
        let end = |page: &str| hear(&k, page, json!({ "state": "completed", "url": url, "path": null, "store": "personal" }));
        start("p1", &a);
        start("p2", &b);
        let id = end("p1")["keepId"].as_str().unwrap().to_string();
        assert_eq!(k.find(&id).unwrap().path, Path::new(&a));
        assert!(!end("p1").contains_key("keepId"), "an end without a start");
        start("p4", &a);
        assert!(hear(&k, "p4", json!({ "state": "completed", "url": url, "path": format!("file://{a}"), "store": "personal" })).contains_key("keepId"));
        // The same address twice on one page: which one ended cannot be told.
        start("p3", &a);
        start("p3", &b);
        assert!(!end("p3").contains_key("keepId"));
        assert!(!end("p3").contains_key("keepId"));
    }

    #[test]
    fn it_remembers_the_last_ones_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(dir.path(), "a.csv", "a");
        let k = KeptDownloads::default();
        let ids: Vec<String> = (0..MAX + 3).map(|_| hear(&k, "p", json!({ "state": "completed", "path": path, "store": "personal" }))["keepId"].as_str().unwrap().into()).collect();
        assert!(k.find(&ids[2]).is_none() && k.find(&ids[3]).is_some());
        for i in 0..MAX * 2 {
            hear(&k, "p", json!({ "state": "started", "downloadId": format!("d{i}"), "path": path, "store": "personal" }));
        }
        assert_eq!(k.0.lock().unwrap().running.len(), MAX);
    }

    struct Rig {
        dir: tempfile::TempDir,
        host: crate::Host,
        ctx: Context,
    }
    impl Rig {
        fn new() -> Rig {
            let dir = tempfile::tempdir().unwrap();
            for d in ["work", "Downloads"] {
                std::fs::create_dir_all(dir.path().join(d)).unwrap();
            }
            let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().ui_dir(None).build().unwrap();
            let ctx = host.state.current_context().unwrap();
            assert!(host.state.store.workspace_update(&ctx.workspace, None, Some(dir.path().join("work").to_str())).unwrap());
            Rig { dir, host, ctx }
        }
        /// A finished download, heard as an app hears it.
        fn finished(&self, name: &str, text: &str) -> String {
            let path = file(&self.dir.path().join("Downloads"), name, text);
            let mut events = self.host.state.events.subscribe();
            self.host.state.emit(download(BROWSER, "wv_1", json!({ "state": "completed", "path": path, "store": "personal" })));
            events.try_recv().unwrap().payload["keepId"].as_str().unwrap().into()
        }
        async fn call(&self, actor: Actor, app: &str, args: Value) -> MiniResult<Value> {
            let call = CapCall { actor, app_id: Some(app.into()), context: self.ctx.clone(), op: "keepDownload".into(), args, constraints: json!({}), env: self.host.env() };
            match WebviewRouter(self.host.engines.clone()).call(call).await? {
                CapOutput::Json(v) => Ok(v),
                CapOutput::Stream(_) => panic!("expected JSON"),
            }
        }
        async fn press(&self, args: Value) -> MiniResult<Value> {
            self.call(Actor::App { app_id: BROWSER.into() }, BROWSER, args).await
        }
        fn read(&self, rel: &str) -> String {
            std::fs::read_to_string(self.dir.path().join("work").join(rel)).unwrap()
        }
    }
    fn why(e: MiniError) -> String {
        e.detail.and_then(|d| d["reason"].as_str().map(String::from)).unwrap_or_else(|| format!("{:?}", e.code))
    }

    #[tokio::test]
    async fn a_press_keeps_a_copy_and_a_second_press_finds_it() {
        let rig = Rig::new();
        assert!(rig.host.engines.ops.contains(&"keepDownload"));
        assert_eq!(WebviewRouter(rig.host.engines.clone()).op_side_effect("keepDownload"), SideEffect::Local);
        let id = rig.finished("q3.csv", "a,b");
        let args = json!({ "keepId": id, "folder": "marketing/downloads", "workspace": rig.ctx.workspace });
        // Two at once: one copy.
        let (one, two) = tokio::join!(rig.press(args.clone()), rig.press(args.clone()));
        let (one, two) = (one.unwrap(), two.unwrap());
        assert_eq!((&one["path"], &two["path"]), (&json!("marketing/downloads/q3.csv"), &json!("marketing/downloads/q3.csv")));
        assert_eq!([&one["copied"], &two["copied"]].iter().filter(|c| ***c == json!(true)).count(), 1);
        assert_eq!(one["size"], 3);
        assert_eq!(rig.read("marketing/downloads/q3.csv"), "a,b");
        // Changed by the person since: it is still the copy, and is not written over.
        std::fs::write(rig.dir.path().join("work/marketing/downloads/q3.csv"), "a,b,c").unwrap();
        assert_eq!(rig.press(args.clone()).await.unwrap()["copied"], false);
        assert_eq!(rig.read("marketing/downloads/q3.csv"), "a,b,c");
        // Another folder is another copy; a copy that went is made again.
        assert_eq!(rig.press(json!({ "keepId": id, "folder": "", "name": "sales.csv" })).await.unwrap(), json!({ "path": "sales.csv", "size": 3, "copied": true }));
        std::fs::remove_file(rig.dir.path().join("work/marketing/downloads/q3.csv")).unwrap();
        assert_eq!(rig.press(args).await.unwrap()["copied"], true);
        assert_eq!(rig.read("marketing/downloads/q3.csv"), "a,b");
        assert!(rig.dir.path().join("Downloads/q3.csv").exists());
    }

    #[tokio::test]
    async fn only_the_person_in_the_browser_keeps_a_download() {
        let rig = Rig::new();
        let args = json!({ "keepId": rig.finished("a.txt", "x"), "folder": "d" });
        for actor in [Actor::Agent { run_id: "run_1".into(), app_id: BROWSER.into() }, Actor::External { agent_id: "x".into(), name: "x".into() }] {
            let e = rig.call(actor, BROWSER, args.clone()).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden);
            assert_eq!(e.detail.unwrap(), json!({ "reason": "agent", "code": "forbidden" }));
        }
        let other = Actor::App { app_id: "dev.other".into() };
        assert_eq!(rig.call(other.clone(), "dev.other", args.clone()).await.unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(rig.call(other, BROWSER, args.clone()).await.unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(rig.call(Actor::System, BROWSER, args).await.unwrap_err().code, ErrorCode::Forbidden);
        assert!(!rig.dir.path().join("work/d").exists());
    }

    #[tokio::test]
    async fn an_organization_that_blocks_downloads_blocks_this_too() {
        let mut rig = Rig::new();
        let id = rig.finished("a.txt", "x");
        rig.ctx = Context { org: Some("org_1".into()), account: Some("acc_1".into()), ..rig.ctx.clone() };
        let args = json!({ "keepId": id, "folder": "d" });
        for (rule, reason) in [("block", Some("policy")), ("ask", None)] {
            let policies = json!({ "browser": { "version": 1, "json": { "downloads": rule } } }).as_object().unwrap().clone();
            crate::orgdata::put(&rig.host.state, "acc_1", "org_1", crate::orgdata::OrgEntry { policies, ..Default::default() });
            let out = rig.press(args.clone()).await;
            assert_eq!(out.err().map(why), reason.map(String::from), "{rule}");
        }
    }

    #[tokio::test]
    async fn what_it_cannot_keep_is_refused_with_a_reason() {
        let mut rig = Rig::new();
        let id = rig.finished("a.txt", "x");
        for bad in [json!({ "folder": "d" }), json!({ "keepId": id }), json!({ "keepId": id, "folder": 3 })] {
            assert_eq!(rig.press(bad.clone()).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
        }
        for path in ["/etc/passwd", "a.txt"] {
            assert!(rig.press(json!({ "keepId": path, "folder": "d", "path": "/etc/passwd" })).await.is_err(), "{path}");
        }
        assert_eq!(why(rig.press(json!({ "keepId": "kd_other", "folder": "d" })).await.unwrap_err()), "not_known");
        assert_eq!(why(rig.press(json!({ "keepId": id, "folder": "../d" })).await.unwrap_err()), "bad_folder");
        assert_eq!(why(rig.press(json!({ "keepId": id, "folder": ".git/hooks" })).await.unwrap_err()), "hidden_folder");
        assert_eq!(why(rig.press(json!({ "keepId": id, "folder": "d", "workspace": "ws_before" })).await.unwrap_err()), "workspace_changed");
        std::fs::write(rig.dir.path().join("Downloads/a.txt"), "longer").unwrap();
        assert_eq!(why(rig.press(json!({ "keepId": id, "folder": "d" })).await.unwrap_err()), "source_changed");
        std::fs::remove_file(rig.dir.path().join("Downloads/a.txt")).unwrap();
        assert_eq!(why(rig.press(json!({ "keepId": id, "folder": "d" })).await.unwrap_err()), "source_gone");
        // A workspace the host does not know has no folder.
        rig.ctx.workspace = "local_none".into();
        let id = rig.finished("b.txt", "x");
        assert_eq!(why(rig.press(json!({ "keepId": id, "folder": "d" })).await.unwrap_err()), "no_workspace_folder");
        assert!(!rig.dir.path().join("work/d").exists());
    }
}
