//! Chromium provider: the page ops of CONTRACT § 3.1.1 (`snapshot`, `frames`, `input`, `console`, `network`,
//! `capture` with areas, `overlay`). The page script `assets/automation/page-agent.js` runs in an isolated world of
//! every frame that is asked (`Page.createIsolatedWorld`), so output is the same as on the built-in engines.
//! Input is native (`Input.dispatch*`), which also works on pages that are hidden.

use super::*;
use crate::engines::autokeys::{self, Action, InputArgs};
use crate::engines::autolog::{console_row, flatten_tree, frames_json, match_local, net_row, FrameRec};
use crate::engines::sites;
use crate::engines::autoplan::{self, err, CaptureArea, LogArgs, Point, SnapshotArgs, Target, PAGE_AGENT_JS, WORLD_NAME};
use futures_util::future::BoxFuture;

/// An input op's page, app and ownership ticket: what a page-changing agent call is checked against.
type Act<'a> = (&'a str, &'a str, ActTicket<'a>);

/// How long after an input to look for a navigation it started.
const NAV_SETTLE: Duration = Duration::from_millis(150);
const MAX_FULL_PAGE: f64 = 16_384.0;
const MAX_FRAME_DEPTH: u8 = 4;

struct SnapOut {
    url: String,
    title: String,
    document_id: String,
    nodes: Vec<Value>,
    truncated: bool,
}

/// Is this ref well formed (`<5 chars>-<number>`), and which document's is it?
pub(super) fn ref_tag(r: &str) -> Result<&str, MiniError> {
    let (tag, n) = r.split_once('-').ok_or_else(|| err::not_found(format!("No such ref: {}.", r.chars().take(40).collect::<String>())))?;
    if tag.len() == 5 && tag.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) && !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()) {
        Ok(tag)
    } else {
        Err(err::not_found(format!("No such ref: {}.", r.chars().take(40).collect::<String>())))
    }
}

/// `__miniAutomation.<func>(args…)` as an expression.
fn agent_expr(func: &str, args: &[Value]) -> String {
    let list: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    format!("globalThis.__miniAutomation.{func}({})", list.join(","))
}

/// The `Runtime.evaluate` parameters running `expr` in the page agent's world `ctx`.
fn agent_eval(expr: &str, ctx: i64) -> Value {
    json!({ "expression": expr, "contextId": ctx, "returnByValue": true })
}

/// What one evaluation of the page agent in world `ctx` came to: `Ok` with the call's outcome (a failure the script
/// reports becomes the matching error), or `Err` with a failure worth one more try in a fresh world (the world threw or
/// is gone; it is forgotten).
fn agent_answer(t: &Tab, session: &str, ctx: i64, r: MiniResult<Value>) -> Result<MiniResult<Value>, MiniError> {
    match r {
        Ok(r) if r.get("exceptionDetails").is_some() => {
            t.auto.forget_ctx(session, ctx);
            Err(upstream("The page script failed in this frame."))
        }
        Ok(r) => {
            let v = r["result"]["value"].clone();
            if v["ok"].as_bool() == Some(true) {
                return Ok(Ok(v));
            }
            Ok(Err(err::from_agent(v["code"].as_str().unwrap_or(""), v["message"].as_str().unwrap_or("The page script failed."))))
        }
        Err(e) if is_gone(&e) => {
            t.auto.forget_ctx(session, ctx);
            Err(e)
        }
        Err(e) => Ok(Err(e)),
    }
}

/// Top-level nodes of a sub-snapshot: those no other node lists as a child.
fn roots_of(nodes: &[Value]) -> Vec<Value> {
    let kids: std::collections::HashSet<&str> = nodes.iter().flat_map(|n| n["children"].as_array().into_iter().flatten()).filter_map(Value::as_str).collect();
    nodes.iter().filter_map(|n| n["ref"].as_str()).filter(|r| !kids.contains(r)).map(|r| json!(r)).collect()
}

fn shift_bounds(nodes: &mut [Value], dx: f64, dy: f64) {
    for n in nodes {
        if let Some(b) = n.get_mut("bounds").and_then(Value::as_object_mut) {
            for (k, d) in [("x", dx), ("y", dy)] {
                if let Some(v) = b.get(k).and_then(Value::as_f64) {
                    b.insert(k.into(), json!(((v + d) * 10.0).round() / 10.0));
                }
            }
        }
    }
}

fn is_gone(e: &MiniError) -> bool {
    let m = e.message.to_ascii_lowercase();
    m.contains("context") || m.contains("no frame") || m.contains("not found")
}

/// Origins `stored` asks Chromium for other site data, the page's own first.
const MAX_DATA_ORIGINS: usize = 20;

/// While it lives, a page that is not shown draws, for pictures of it ([`Chromium::frames_for_capture`]).
struct FramesForCapture {
    cr: Arc<Chromium>,
    id: String,
    tab: Tab,
    browser: Arc<Browser>,
}

impl Drop for FramesForCapture {
    /// The last picture done (or given up) ends the stream, unless the page was shown meanwhile: the stream is the view's then.
    fn drop(&mut self) {
        let Ok(rt) = tokio::runtime::Handle::try_current() else { return };
        let (cr, id, tab, browser) = (self.cr.clone(), std::mem::take(&mut self.id), self.tab.clone(), self.browser.clone());
        rt.spawn(async move {
            let _guard = tab.stream_lock.lock().await;
            let last = tab.auto.captures.fetch_sub(1, Ordering::SeqCst) == 1;
            let hidden = cr.tabs.lock().unwrap().get(&id).is_some_and(|t| !t.visible && t.streaming.is_none());
            if last && hidden {
                browser.cdp.post("Page.stopScreencast", json!({}), Some(&tab.session));
            }
        });
    }
}

impl Chromium {
    // ------------------------------------------------------------------------------------- frames

    pub(super) async fn collect_frames(&self, t: &Tab, b: &Arc<Browser>) -> MiniResult<Vec<FrameRec>> {
        let children = t.auto.children();
        let main_fut = b.cdp.send("Page.getFrameTree", json!({}), Some(&t.session));
        let child_futs = children.iter().map(|(sess, child)| {
            let b = b.clone();
            let sess = sess.clone();
            let parent = child.parent.clone();
            async move {
                b.cdp.send("Page.getFrameTree", json!({}), Some(&sess)).await.ok().map(|tr| (sess, parent, tr))
            }
        });
        let (tree, child_trees) = tokio::join!(main_fut, futures_util::future::join_all(child_futs));
        let tree = tree?;
        let mut out = flatten_tree(&tree, &t.session, None);
        let mut seen: std::collections::HashSet<String> = out.iter().map(|f| f.id.clone()).collect();
        for (sess, parent, tr) in child_trees.into_iter().flatten() {
            for f in flatten_tree(&tr, &sess, parent.as_deref()) {
                if seen.insert(f.id.clone()) {
                    out.push(f);
                }
            }
        }
        Ok(out)
    }

    fn main_of<'a>(&self, t: &Tab, frames: &'a [FrameRec]) -> MiniResult<&'a FrameRec> {
        frames.iter().find(|f| f.parent.is_none() && f.session == t.session).ok_or_else(|| MiniError::new(ErrorCode::UpstreamError, "The page has no document yet."))
    }

    /// The top-viewport position of a frame's content origin (0,0 for the main frame). `None` when it cannot be
    /// worked out.
    async fn frame_offset(&self, t: &Tab, b: &Arc<Browser>, frames: &[FrameRec], frame: &str) -> Option<(f64, f64)> {
        let (mut x, mut y) = (0.0, 0.0);
        let mut cur = frames.iter().find(|f| f.id == frame)?.clone();
        for _ in 0..8 {
            let Some(pid) = cur.parent.clone() else { break };
            let parent = frames.iter().find(|f| f.id == pid)?;
            let owner = b.cdp.send("DOM.getFrameOwner", json!({ "frameId": cur.id }), Some(&parent.session)).await.ok()?;
            let bm = b.cdp.send("DOM.getBoxModel", json!({ "backendNodeId": owner["backendNodeId"] }), Some(&parent.session)).await.ok()?;
            let c = bm["model"]["content"].as_array()?;
            x += c.first()?.as_f64()?;
            y += c.get(1)?.as_f64()?;
            // Coordinates are relative to the parent's local root; go up to that root.
            let root = frames.iter().find(|f| f.session == parent.session && f.parent.as_ref().is_none_or(|pp| frames.iter().find(|g| &g.id == pp).is_none_or(|g| g.session != parent.session)))?;
            if root.session == t.session {
                break;
            }
            cur = root.clone();
        }
        Some((x, y))
    }

    pub async fn frames_op(&self, id: &str, app: &str) -> MiniResult<Value> {
        let (t, b) = self.owned(id, app)?;
        if t.auto.dialog_open() {
            return Err(err::dialog_open());
        }
        let frames = self.collect_frames(&t, &b).await?;
        Ok(json!({ "frames": frames_json(&frames) }))
    }

    // ------------------------------------------------------------------------------ page agent

    async fn ensure_world(&self, t: &Tab, b: &Arc<Browser>, session: &str, frame: &str) -> MiniResult<i64> {
        if let Some(w) = t.auto.world(session, frame) {
            return Ok(w.ctx);
        }
        let s = Some(session);
        let r = b.cdp.send("Page.createIsolatedWorld", json!({ "frameId": frame, "worldName": WORLD_NAME, "grantUniveralAccess": false }), s).await?;
        let ctx = r["executionContextId"].as_i64().ok_or_else(|| upstream("The engine did not create a script world."))?;
        // Install the watch forwarder and page agent in a single round-trip when the world does not yet have it.
        let init = format!(
            "{};if(typeof globalThis.__miniAutomation!=='object'){{{}}}",
            autoplan::watch_forwarder_js(&t.auto.watch_bind, &t.auto.watch_event),
            PAGE_AGENT_JS
        );
        let r = b.cdp.send("Runtime.evaluate", json!({ "expression": init, "contextId": ctx }), s).await?;
        if r.get("exceptionDetails").is_some() {
            return Err(upstream("The page script could not start in this frame."));
        }
        t.auto.set_world(session, frame, ctx);
        Ok(ctx)
    }

    /// Call `__miniAutomation.<func>(args…)` in a frame; a failure the script reports becomes the matching error.
    pub(super) async fn agent_call(&self, t: &Tab, b: &Arc<Browser>, session: &str, frame: &str, func: &str, args: &[Value]) -> MiniResult<Value> {
        if t.auto.dialog_open() {
            return Err(err::dialog_open());
        }
        let expr = agent_expr(func, args);
        let mut last: Option<MiniError> = None;
        for _ in 0..2 {
            let ctx = match self.ensure_world(t, b, session, frame).await {
                Ok(c) => c,
                Err(e) if is_gone(&e) => {
                    last = Some(e);
                    continue;
                }
                Err(e) => return Err(e),
            };
            let r = b.cdp.send("Runtime.evaluate", agent_eval(&expr, ctx), Some(session)).await;
            match agent_answer(t, session, ctx, r) {
                Ok(done) => return done,
                Err(retry) => last = Some(retry),
            }
        }
        Err(last.unwrap_or_else(|| upstream("The page script could not run.")))
    }

    /// [`Chromium::agent_call`] for a call that changes the page (`scrollIntoView`, `scriptInput`, `focus`). The world
    /// is prepared first; the call is then issued under the ticket's ownership check ([`Chromium::act_lock`]), so it is
    /// refused when an adoption came in since the op arrived and is ordered before any adoption queued behind it, and
    /// awaited after the lock is dropped, but not past a dialog (a `change` or `focus` handler that calls `alert()` is
    /// not answered until the dialog closes).
    ///
    /// The call counts as an in-flight change ([`PageAuto::begin_mutation`]) from its issue, under the lock, until its
    /// answer comes back, even when this wait ends first (a dialog, or the caller went away): a change paused inside a
    /// page handler resumes once the dialog is answered, so [`Chromium::adopt`] waits for it, or refuses while a dialog
    /// holds it, instead of handing the page over to a change still being made. `Ok(None)`: a dialog cut the wait
    /// short; the call was issued, and its outcome is unknown until the page answers.
    #[allow(clippy::too_many_arguments)]
    async fn agent_act(&self, id: &str, app: &str, ticket: ActTicket<'_>, session: &str, frame: &str, func: &str, args: &[Value]) -> MiniResult<Option<Value>> {
        let expr = agent_expr(func, args);
        let mut last: Option<MiniError> = None;
        for _ in 0..2 {
            let (t, b) = self.owned(id, app)?;
            if t.auto.dialog_open() {
                return Err(err::dialog_open());
            }
            let ctx = match self.ensure_world(&t, &b, session, frame).await {
                Ok(c) => c,
                Err(e) if is_gone(&e) => {
                    last = Some(e);
                    continue;
                }
                Err(e) => return Err(e),
            };
            let (t, b, guard) = self.act_lock(id, app, ticket).await?;
            if t.auto.dialog_open() {
                return Err(err::dialog_open());
            }
            let issued = b.cdp.issue("Runtime.evaluate", agent_eval(&expr, ctx), Some(session))?.detach();
            // A view's change is counted before its lock is dropped: an adoption that takes the lock next sees it.
            // Trusted automation acts for whichever view shows the page, so an adoption does not wait for it.
            let mut change = InFlight { mark: guard.is_some().then(|| t.auto.begin_mutation()), issued: Some(issued) };
            drop(guard);
            let r = match wait_guarded_answer(&t, change.issued.as_mut().expect("just set")).await {
                // Dropping `change` (here, or with this future when the caller goes away) hands the command to a
                // watcher that keeps it counted until it is answered.
                Ok(None) => return Ok(None),
                // Not answered in time: the change may still be running, so it stays counted (the watcher).
                Err(e) if e.code == ErrorCode::Timeout => return Err(e),
                Ok(Some(v)) => Ok(v),
                Err(e) => Err(e),
            };
            change.settled();
            match agent_answer(&t, session, ctx, r) {
                Ok(done) => return done.map(Some),
                Err(retry) => last = Some(retry),
            }
        }
        Err(last.unwrap_or_else(|| upstream("The page script could not run.")))
    }

    /// Which frame (and CDP session) runs the document a ref belongs to.
    async fn route_of(&self, t: &Tab, b: &Arc<Browser>, r: &str) -> MiniResult<(String, String)> {
        let tag = ref_tag(r)?;
        let frame = t.auto.route(tag).ok_or_else(|| err::stale_ref("The page changed since this ref was issued. Take a new snapshot."))?;
        if t.main_frame.as_deref() == Some(frame.as_str()) {
            return Ok((t.session.clone(), frame));
        }
        let frames = self.collect_frames(t, b).await?;
        let f = frames.iter().find(|f| f.id == frame).ok_or_else(|| err::stale_ref("That frame is gone. Take a new snapshot."))?;
        Ok((f.session.clone(), frame))
    }

    // ------------------------------------------------------------------------------------ snapshot

    #[allow(clippy::too_many_arguments)]
    fn snap_frame<'a>(
        &'a self,
        t: &'a Tab,
        b: &'a Arc<Browser>,
        frames: &'a [FrameRec],
        frame: &'a str,
        a: &'a SnapshotArgs,
        budget: usize,
        depth: u8,
    ) -> BoxFuture<'a, MiniResult<SnapOut>> {
        Box::pin(async move {
            let rec = frames.iter().find(|f| f.id == frame).ok_or_else(|| err::not_found(format!("No such frame: {}.", frame.chars().take(40).collect::<String>())))?;
            let opts = json!({ "maxNodes": budget.max(1), "includeHidden": a.include_hidden, "bounds": a.bounds });
            let v = self.agent_call(t, b, &rec.session, frame, "snapshot", &[opts]).await?;
            let doc = v["documentId"].as_str().unwrap_or("").to_string();
            t.auto.set_route(&doc, frame);
            let local: Vec<Value> = v["frames"].as_array().cloned().unwrap_or_default();
            let map = match_local(frames, frame, &local);
            let mut remaining = budget.saturating_sub(v["nodes"].as_array().map_or(0, Vec::len));
            let mut truncated = v["truncated"].as_bool().unwrap_or(false);
            let mut out: Vec<Value> = Vec::new();
            for mut n in v["nodes"].as_array().cloned().unwrap_or_default() {
                let mut sub: Option<(SnapOut, String)> = None;
                if let Some(lf) = n["frame"].as_str().map(String::from) {
                    let cdp = map.get(&lf).cloned();
                    match &cdp {
                        Some(c) => n["frame"] = json!(c),
                        None => {
                            n.as_object_mut().map(|o| o.remove("frame"));
                        }
                    }
                    let cross = local.iter().any(|f| f["frameId"].as_str() == Some(lf.as_str()) && f["crossOrigin"].as_bool() == Some(true));
                    if let (true, Some(c)) = (cross && n.get("children").is_none() && depth < MAX_FRAME_DEPTH && remaining > 0, cdp) {
                        if let Ok(s) = self.snap_frame(t, b, frames, &c, a, remaining, depth + 1).await {
                            sub = Some((s, c));
                        }
                    }
                }
                out.push(n);
                if let Some((mut s, c)) = sub {
                    if a.bounds {
                        if let Some((dx, dy)) = self.frame_offset(t, b, frames, &c).await {
                            shift_bounds(&mut s.nodes, dx, dy);
                        }
                    }
                    if let Some(last) = out.last_mut() {
                        last["children"] = json!(roots_of(&s.nodes));
                    }
                    remaining = remaining.saturating_sub(s.nodes.len());
                    truncated |= s.truncated;
                    out.extend(s.nodes);
                }
            }
            Ok(SnapOut { url: v["url"].as_str().unwrap_or("").into(), title: v["title"].as_str().unwrap_or("").into(), document_id: doc, nodes: out, truncated })
        })
    }

    pub async fn snapshot(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let a = SnapshotArgs::parse(args)?;
        let (t, b) = self.owned(id, app)?;
        if t.auto.dialog_open() {
            return Err(err::dialog_open());
        }
        let frames = self.collect_frames(&t, &b).await?;
        let target = match &a.frame_id {
            Some(f) => frames.iter().find(|x| &x.id == f).ok_or_else(|| err::not_found("No such frame."))?,
            None => self.main_of(&t, &frames)?,
        };
        let s = self.snap_frame(&t, &b, &frames, &target.id, &a, a.max_nodes as usize, 0).await?;
        let mut nodes = s.nodes;
        let truncated = s.truncated || nodes.len() > a.max_nodes as usize;
        nodes.truncate(a.max_nodes as usize);
        Ok(json!({ "url": s.url, "title": s.title, "documentId": s.document_id, "frames": frames_json(&frames), "nodes": nodes, "truncated": truncated }))
    }

    // ------------------------------------------------------------------------------- logs, overlay

    pub async fn console_op(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let a = LogArgs::parse(args, true)?;
        let t = self.tab_of(id, app)?;
        let (rows, next) = t.auto.console_read(a.since, a.limit, &a.levels);
        Ok(json!({ "entries": rows.iter().map(|(s, e)| console_row(*s, e)).collect::<Vec<_>>(), "next": next }))
    }

    pub async fn network_op(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let a = LogArgs::parse(args, false)?;
        let t = self.tab_of(id, app)?;
        let (rows, next) = t.auto.network_read(a.since, a.limit, now_ms());
        Ok(json!({ "entries": rows.iter().map(|(s, e)| net_row(*s, e)).collect::<Vec<_>>(), "next": next, "complete": true }))
    }

    /// `docCache` (Look again): what the top document's own response said about keeping a copy, from the
    /// `Network.responseReceived` the main frame committed.
    pub fn doc_cache_op(&self, id: &str, app: &str) -> MiniResult<Value> {
        Ok(self.tab_of(id, app)?.auto.doc_cache_read())
    }

    /// `origins` (X-ray): the other origins the page's current document sent requests to, as counts.
    pub async fn origins_op(&self, id: &str, app: &str) -> MiniResult<Value> {
        let t = self.tab_of(id, app)?;
        Ok(t.auto.sites_read(now_ms()))
    }

    /// `stored` (X-ray, "Stored about you"): the cookies the tab's context keeps for the hosts its current document reached
    /// (`Network.getCookies` on the tab, counted per domain here, names and values dropped at once) and the top
    /// document's storage sizes from the page agent. A part the browser cannot give is `null`.
    pub async fn stored_op(&self, id: &str, app: &str) -> MiniResult<Value> {
        let (t, b) = self.owned(id, app)?;
        let (top, hosts) = t.auto.sites_hosts();
        let cookies_fut = async {
            if hosts.is_empty() {
                return Value::Null;
            }
            let urls: Vec<String> = hosts.iter().flat_map(|h| [format!("https://{h}/"), format!("http://{h}/")]).collect();
            match b.cdp.send("Network.getCookies", json!({ "urls": urls }), Some(&t.session)).await {
                Ok(r) => {
                    let list = r["cookies"].as_array().cloned().unwrap_or_default();
                    let seen = list.iter().filter_map(|c| Some((c["domain"].as_str()?.to_string(), sites::cdp_expires_ms(c))));
                    sites::cookie_summary(seen, &hosts, now_ms())
                }
                Err(_) => Value::Null,
            }
        };
        // Other site data: what Chromium counts for each host's own origin (`Storage.getUsageAndQuota`), the page's own
        // host first, at most `MAX_DATA_ORIGINS` of them. Queried concurrently to turn 20 serial round-trips into 1.
        let data_fut = async {
            if hosts.is_empty() {
                return Value::Null;
            }
            let futs = hosts.iter().take(MAX_DATA_ORIGINS).map(|h| {
                let b = b.clone();
                let sess = t.session.clone();
                let h = h.clone();
                async move {
                    let r = b.cdp.send("Storage.getUsageAndQuota", json!({ "origin": format!("https://{h}") }), Some(&sess)).await.ok()?;
                    Some((h, r))
                }
            });
            let results = futures_util::future::join_all(futs).await;
            let mut seen: Vec<(String, Vec<String>, Option<u64>)> = Vec::new();
            let mut read_any = false;
            for (h, r) in results.into_iter().flatten() {
                read_any = true;
                let (kinds, bytes) = sites::cdp_usage_kinds(&r);
                if !kinds.is_empty() {
                    seen.push((h, kinds, bytes));
                }
            }
            if read_any { sites::data_summary(seen, &hosts) } else { Value::Null }
        };
        let page_fut = async {
            match self.main_session_frame(&t, &b).await {
                Ok((session, frame)) => self.agent_call(&t, &b, &session, &frame, "stored", &[]).await.unwrap_or(Value::Null),
                Err(_) => Value::Null,
            }
        };
        let (cookies, data, page) = tokio::join!(cookies_fut, data_fut, page_fut);
        Ok(json!({ "top": top, "cookies": cookies, "data": data, "local": page.get("local").cloned().unwrap_or(Value::Null), "session": page.get("session").cloned().unwrap_or(Value::Null) }))
    }

    async fn main_session_frame(&self, t: &Tab, b: &Arc<Browser>) -> MiniResult<(String, String)> {
        if let Some(f) = t.main_frame.clone() {
            return Ok((t.session.clone(), f));
        }
        let frames = self.collect_frames(t, b).await?;
        let m = self.main_of(t, &frames)?;
        Ok((m.session.clone(), m.id.clone()))
    }

    /// `anchor` (Ask from where it asked): arm the top document to remember the person's last press, find what raised a
    /// permission request (`origin`), or clear its outline; run by the page agent in the top document's isolated world.
    pub async fn anchor_op(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let o = autoplan::parse_anchor(args)?;
        let (t, b) = self.owned(id, app)?;
        let (session, frame) = self.main_session_frame(&t, &b).await?;
        self.agent_call(&t, &b, &session, &frame, "anchor", &[o]).await
    }

    /// `marks` (Gathered highlights on the live page): find and draw the person's marks, focus one, take the pressed one,
    /// or clear them; run by the page agent in the top document's isolated world, which also looks in same-origin frames.
    pub async fn marks_op(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let mut o = autoplan::parse_marks(args)?;
        let (t, b) = self.owned(id, app)?;
        let (session, frame) = self.main_session_frame(&t, &b).await?;
        // A press on a mark comes back over the page agent's own binding, as a fixed notice; the key stays in the page
        // agent's world until `take`.
        let setting = o.get("set").is_some() || o.get("clear").is_some();
        let presses = o.as_object_mut().and_then(|m| m.remove("presses")).is_some();
        if presses {
            o["pressEvent"] = json!(autoplan::mark_event(&t.auto.watch_event));
        }
        let r = self.agent_call(&t, &b, &session, &frame, "marks", &[o]).await;
        if setting {
            t.auto.set_mark_press((presses && r.is_ok()).then_some((session.as_str(), frame.as_str())));
        }
        r
    }

    pub async fn overlay(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let mut o = autoplan::parse_overlay(args)?;
        let (t, b) = self.owned(id, app)?;
        // The overlay is drawn by page script, which a dialog suspends: say so at once instead of waiting.
        if t.auto.dialog_open() {
            return Err(err::dialog_open());
        }
        if o["clear"] == json!(true) {
            t.auto.set_grab(None);
            let worlds = t.auto.cached_worlds();
            let clear_args = [json!({ "clear": true })];
            let futs = worlds.iter().map(|(s, f, _)| {
                self.agent_call(&t, &b, s, f, "overlay", &clear_args)
            });
            let _ = futures_util::future::join_all(futs).await;
            return Ok(json!({}));
        }
        let (session, frame) = match o["highlight"].as_str() {
            Some(r) => self.route_of(&t, &b, r).await?,
            None => self.main_session_frame(&t, &b).await?,
        };
        // Visible hands: a press on the cursor comes back over the page agent's own binding, as a fixed notice.
        let grab = o.get("grab").and_then(Value::as_bool);
        if grab == Some(true) {
            o["grabEvent"] = json!(autoplan::grab_event(&t.auto.watch_event));
        }
        let r = self.agent_call(&t, &b, &session, &frame, "overlay", &[o]).await;
        match grab {
            Some(true) if r.is_ok() => t.auto.set_grab(Some((&session, &frame))),
            Some(_) => t.auto.set_grab(None),
            None => {}
        }
        r?;
        Ok(json!({}))
    }

    /// `watch {id, ms}`: arm (or extend) the top document's DOM-change notices for a pending wait, or stop them
    /// (`ms: 0`). Each notice becomes a `domChanged` page event, at most one per [`crate::engines::autostate::DOM_EVENT_GAP`]; the
    /// host arms first so the first notice is not dropped, and disarms when the page cannot watch.
    pub async fn watch_op(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let ms = autoplan::parse_watch(args)?;
        let (t, b) = self.owned(id, app)?;
        let event = json!(t.auto.watch_event);
        if ms == 0 {
            let armed = t.auto.watched(Instant::now());
            t.auto.watch(None, Instant::now());
            if let Some((s, f)) = armed {
                // Best effort: the page agent's own lease ends the observer when this does not reach it.
                let _ = self.agent_call(&t, &b, &s, &f, "watch", &[json!(0), event]).await;
            }
            return Ok(json!({ "ok": true, "armed": false }));
        }
        let (session, frame) = self.main_session_frame(&t, &b).await?;
        t.auto.watch(Some((&session, &frame, Duration::from_millis(ms))), Instant::now());
        let r = self.agent_call(&t, &b, &session, &frame, "watch", &[json!(ms), event]).await;
        if !r.as_ref().is_ok_and(|v| v["armed"].as_bool() == Some(true)) {
            t.auto.watch(None, Instant::now());
        }
        r
    }

    /// The address of the page's inspector, served by the browser's own debugging port. The caller (the router) has
    /// already checked developer mode and the actor; this only exists for a browser started in developer mode, which
    /// allows DevTools sockets from that port's exact origin and no other.
    pub fn inspect(&self, id: &str, app: &str) -> MiniResult<String> {
        let (port, target) = self.inspector_target(id, app)?;
        super::super::devmode::inspector_url(port, &target)
    }

    // ------------------------------------------------------------------------------------ capture

    /// Make a page nobody looks at draw while its picture is taken. All pages are tabs of one window, so Chrome draws only the
    /// one in front, and that is often not even a page of the person's: the blank one kept ready comes to the front when it is
    /// made. `Page.captureScreenshot` then waits for a frame that does not come: for seconds, or until the call times out.
    /// A stream makes Chrome draw the page where it is. Bringing it to the front would do too, but it stops the page the
    /// person is looking at. The stream is as small as can be; its frames are dropped like any of a page that is not shown.
    async fn frames_for_capture(self: &Arc<Self>, id: &str, t: &Tab, b: &Arc<Browser>) -> Option<FramesForCapture> {
        // `show` and `hide` take this lock as well, so a stream of theirs is never mixed up with this one.
        let _guard = t.stream_lock.lock().await;
        if self.tabs.lock().unwrap().get(id).is_none_or(|t| t.visible || t.streaming.is_some()) {
            return None;
        }
        let frames = FramesForCapture { cr: self.clone(), id: id.to_owned(), tab: t.clone(), browser: b.clone() };
        if t.auto.captures.fetch_add(1, Ordering::SeqCst) == 0 {
            b.cdp.post("Page.startScreencast", json!({ "format": "jpeg", "quality": 1, "maxWidth": 16, "maxHeight": 16 }), Some(&t.session));
        }
        Some(frames)
    }

    pub async fn capture_area(self: &Arc<Self>, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let (area, fmt, quality) = autoplan::parse_capture(args)?;
        let (t, b) = self.owned(id, app)?;
        if t.auto.dialog_open() {
            return Err(err::dialog_open());
        }
        let s = Some(t.session.as_str());
        let mut params = json!({ "format": fmt.cdp(), "fromSurface": true });
        if fmt == autoplan::ImageFormat::Jpeg {
            params["quality"] = json!(quality);
        }
        let mut css_w: Option<f64> = None;
        let rect = match &area {
            CaptureArea::Viewport => None,
            CaptureArea::FullPage => {
                let lm = b.cdp.send("Page.getLayoutMetrics", json!({}), s).await?;
                let (w, h) = (lm["cssContentSize"]["width"].as_f64().unwrap_or(0.0), lm["cssContentSize"]["height"].as_f64().unwrap_or(0.0));
                let (w, h) = (w.clamp(1.0, MAX_FULL_PAGE), h.clamp(1.0, MAX_FULL_PAGE));
                params["captureBeyondViewport"] = json!(true);
                css_w = Some(w);
                Some((0.0, 0.0, w, h))
            }
            CaptureArea::Rect { x, y, w, h } => {
                let lm = b.cdp.send("Page.getLayoutMetrics", json!({}), s).await?;
                css_w = Some(*w);
                Some((lm["cssVisualViewport"]["pageX"].as_f64().unwrap_or(0.0) + x, lm["cssVisualViewport"]["pageY"].as_f64().unwrap_or(0.0) + y, *w, *h))
            }
            CaptureArea::Ref(r) => {
                let (rect, _) = self.ref_rect(&t, &b, r, None).await?;
                if rect.2 <= 0.0 || rect.3 <= 0.0 {
                    return Err(err::bad_args("That element has no size on the page."));
                }
                let lm = b.cdp.send("Page.getLayoutMetrics", json!({}), s).await?;
                css_w = Some(rect.2);
                Some((lm["cssVisualViewport"]["pageX"].as_f64().unwrap_or(0.0) + rect.0, lm["cssVisualViewport"]["pageY"].as_f64().unwrap_or(0.0) + rect.1, rect.2, rect.3))
            }
        };
        if let Some((x, y, w, h)) = rect {
            params["clip"] = json!({ "x": x, "y": y, "width": w, "height": h, "scale": 1 });
        }
        let _frames = self.frames_for_capture(id, &t, &b).await;
        let r = b.cdp.send("Page.captureScreenshot", params, s).await?;
        let data = r["data"].as_str().unwrap_or("").to_string();
        use base64::Engine as _;
        let head = base64::engine::general_purpose::STANDARD.decode(&data.as_bytes()[..data.len().min(4096) / 4 * 4]).unwrap_or_default();
        let (w, h) = autoplan::image_size(&head).unwrap_or((0, 0));
        let scale = match css_w {
            Some(c) if c > 0.0 && w > 0 => (w as f64 / c * 100.0).round() / 100.0,
            _ => t.scale,
        };
        Ok(autoplan::capture_result(fmt.mime(), data, w, h, scale))
    }

    // -------------------------------------------------------------------------------------- input

    /// A ref's rectangle in top-viewport CSS pixels and its center. With `scroll` (the op's page and ticket), it is
    /// scrolled into view first: that changes the page, so it goes through [`Chromium::agent_act`] (refused after an
    /// adoption, and a dialog the scroll opens fails it: the element's place is then unknown).
    async fn ref_rect(&self, t: &Tab, b: &Arc<Browser>, r: &str, scroll: Option<Act<'_>>) -> MiniResult<((f64, f64, f64, f64), Point)> {
        let (session, frame) = self.route_of(t, b, r).await?;
        let v = match scroll {
            None => self.agent_call(t, b, &session, &frame, "rect", &[json!(r)]).await?,
            Some((id, app, ticket)) => self.agent_act(id, app, ticket, &session, &frame, "scrollIntoView", &[json!(r)]).await?.ok_or_else(err::dialog_open)?,
        };
        let n = |k: &str| v[k].as_f64().unwrap_or(0.0);
        let (mut dx, mut dy) = (0.0, 0.0);
        if t.main_frame.as_deref() != Some(frame.as_str()) {
            let frames = self.collect_frames(t, b).await?;
            match self.frame_offset(t, b, &frames, &frame).await {
                Some((x, y)) => (dx, dy) = (x, y),
                None => return Err(err::unsupported("Could not place that element on the page (it is inside another frame).")),
            }
        }
        Ok(((n("x") + dx, n("y") + dy, n("w"), n("h")), Point { x: n("cx") + dx, y: n("cy") + dy }))
    }

    /// Where an input lands on the page; a ref is scrolled into view first (under `act`'s ownership check).
    async fn point_of(&self, t: &Tab, b: &Arc<Browser>, act: Act<'_>, target: &Target) -> MiniResult<Point> {
        match target {
            Target::Point(p) => Ok(*p),
            Target::Ref(r) => {
                let (rect, c) = self.ref_rect(t, b, r, Some(act)).await?;
                if rect.2 <= 0.0 && rect.3 <= 0.0 {
                    return Err(err::bad_args("That element has no size on the page (is it hidden?)."));
                }
                Ok(c)
            }
        }
    }

    /// Send commands in order, issued under the ticket's ownership check ([`Chromium::act_lock`]). The last one is
    /// awaited after the lock is dropped, but not past a dialog: a click that opens `alert()` is not answered by the
    /// page until the dialog is closed. Returns false when a dialog cut the gesture short.
    async fn run_cmds(&self, id: &str, app: &str, ticket: ActTicket<'_>, cmds: Vec<autokeys::Cmd>) -> MiniResult<bool> {
        let (t, b, guard) = self.act_lock(id, app, ticket).await?;
        let last = issue_cmds(&t, &b, cmds)?;
        drop(guard);
        match last {
            Some(last) => wait_guarded(&t, last).await,
            None => Ok(true),
        }
    }

    pub async fn input_action(self: &Arc<Self>, id: &str, app: &str, who: Acting<'_>, args: &Value) -> MiniResult<Value> {
        let a = InputArgs::parse(args)?;
        let ticket = self.act_ticket(id, app, who)?;
        if !a.action.is_native() {
            // A page-script change is one agent call, issued under the ownership check and awaited after it.
            return self.script_input(id, app, ticket, &a).await;
        }
        let (t, b) = self.owned(id, app)?;
        let act = (id, app, ticket);
        let mac = cfg!(target_os = "macos");
        let nav0 = t.auto.nav_started();
        let m = a.modifiers;
        let cmds = match a.action {
            Action::Click | Action::DblClick | Action::RightClick => {
                let p = self.point_of(&t, &b, act, a.target.as_ref().expect("validated")).await?;
                autokeys::click_cmds(p, if a.action == Action::RightClick { "right" } else { "left" }, a.action == Action::DblClick, m)
            }
            Action::Hover => autokeys::hover_cmds(self.point_of(&t, &b, act, a.target.as_ref().expect("validated")).await?, m),
            Action::Type => {
                let mut c = Vec::new();
                if let Some(tg) = &a.target {
                    c.extend(autokeys::click_cmds(self.point_of(&t, &b, act, tg).await?, "left", false, m));
                }
                if a.clear == Some(true) {
                    c.extend(autokeys::select_all_cmds(mac));
                    c.extend(autokeys::chord_cmds("Backspace", 0, mac)?);
                }
                c.extend(autokeys::type_cmds(a.text.as_deref().unwrap_or(""), m, mac));
                c
            }
            Action::Press => {
                let mut c = Vec::new();
                match &a.target {
                    Some(Target::Ref(r)) => {
                        let (s, f) = self.route_of(&t, &b, r).await?;
                        // Moving focus changes the page: under the ownership check too. A dialog it opens (an
                        // `onfocus` alert) would swallow the keys.
                        if self.agent_act(id, app, ticket, &s, &f, "focus", &[json!(r)]).await?.is_none() {
                            return Err(err::dialog_open());
                        }
                    }
                    Some(Target::Point(p)) => c.extend(autokeys::click_cmds(*p, "left", false, m)),
                    None => {}
                }
                c.extend(autokeys::chord_cmds(a.key.as_deref().unwrap_or(""), m, mac)?);
                c
            }
            Action::Scroll => {
                let at = match &a.target {
                    Some(tg) => self.point_of(&t, &b, act, tg).await?,
                    None => Point { x: t.width as f64 / 2.0, y: t.height as f64 / 2.0 },
                };
                autokeys::scroll_cmds(at, a.delta.expect("validated"), m)
            }
            Action::Drag => {
                let from = self.point_of(&t, &b, act, a.target.as_ref().expect("validated")).await?;
                let to = self.point_of(&t, &b, act, a.to.as_ref().expect("validated")).await?;
                autokeys::drag_cmds(from, to, m)
            }
            _ => unreachable!("script actions returned above"),
        };
        if t.auto.dialog_open() {
            return Err(err::dialog_open());
        }
        self.run_cmds(id, app, ticket, cmds).await?;
        let may_navigate = match a.action {
            Action::Click | Action::DblClick | Action::Press => true,
            Action::Type => a.text.as_deref().is_some_and(|s| s.contains('\n') || s.contains('\r')),
            _ => false,
        };
        let mut navigated = false;
        if may_navigate {
            let until = tokio::time::Instant::now() + NAV_SETTLE;
            loop {
                let notified = t.auto.signal.notified();
                tokio::pin!(notified);
                notified.as_mut().enable();
                if t.auto.nav_started() > nav0 {
                    navigated = true;
                    break;
                }
                if t.auto.dialog_open() || tokio::time::Instant::now() >= until {
                    break;
                }
                tokio::select! {
                    _ = &mut notified => {}
                    _ = tokio::time::sleep_until(until) => break,
                }
            }
            self.later_title(id);
        }
        Ok(if navigated { json!({ "trusted": true, "navigated": true }) } else { json!({ "trusted": true }) })
    }

    /// `fill`, `select`, `check`, `uncheck`, `focus`: value changes made by the page script.
    /// Issued under the ticket's ownership check; a dialog the change opens (an `onchange` alert) ends the wait without
    /// failing it: the change was issued, and the dialog is reported as the page's prompt. Such an answer says
    /// `settled: false`: the page script is paused inside the dialog and resumes when it is answered, so the change
    /// is not done, and it stays counted in flight (an adoption is refused until it settles).
    async fn script_input(&self, id: &str, app: &str, ticket: ActTicket<'_>, a: &InputArgs) -> MiniResult<Value> {
        let Some(Target::Ref(r)) = &a.target else { return Err(err::bad_args(format!("{} needs a ref.", a.action.name()))) };
        let (t, b) = self.owned(id, app)?;
        let (session, frame) = self.route_of(&t, &b, r).await?;
        let nav0 = t.auto.nav_started();
        let done = self.agent_act(id, app, ticket, &session, &frame, "scriptInput", &[json!(a.action.name()), a.script_args()]).await?;
        let mut out = json!({ "trusted": false });
        if t.auto.nav_started() > nav0 {
            out["navigated"] = json!(true);
        }
        if done.is_none() {
            out["settled"] = json!(false);
        }
        Ok(out)
    }
}

/// A page change the agent issued ([`Chromium::agent_act`]), counted as in flight. Dropped before it settled (a dialog
/// cut the wait short, or the waiting caller was cancelled), it leaves a watcher that keeps it counted until the page
/// answers: no longer than a dialog can be held open ([`MAX_HOLD`](crate::engines::autostate::MAX_HOLD)) plus the
/// answer's own allowance. An answer, or the engine refusing or closing, settles it; a timeout does not (the page may
/// still be running the change).
struct InFlight {
    mark: Option<crate::engines::autostate::MutationMark>,
    /// The command whose answer settles it ([`cdp::Issued::detach`]ed so a watcher can own it).
    issued: Option<cdp::Issued<'static>>,
}

impl InFlight {
    fn settled(&mut self) {
        self.issued = None;
        self.mark = None;
    }
}

impl Drop for InFlight {
    fn drop(&mut self) {
        let (Some(mark), Some(mut issued)) = (self.mark.take(), self.issued.take()) else { return };
        let Ok(rt) = tokio::runtime::Handle::try_current() else { return };
        rt.spawn(async move {
            let limit = crate::engines::autostate::MAX_HOLD + cdp::CALL_TIMEOUT;
            let _ = issued.answer_until(tokio::time::Instant::now() + limit).await;
            drop(issued);
            drop(mark);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refs_have_a_tag() {
        assert_eq!(ref_tag("4bxxj-12").unwrap(), "4bxxj");
        for bad in ["nope", "4BXXJ-1", "4bxx-1", "4bxxj-", "4bxxj-x", "4bxxj-1-2"] {
            assert_eq!(err::contract_code(&ref_tag(bad).unwrap_err()), "not_found", "{bad}");
        }
    }

    #[test]
    fn sub_snapshots_hang_under_their_frame() {
        let nodes = vec![
            json!({ "ref": "a-1", "children": ["a-2"] }),
            json!({ "ref": "a-2" }),
            json!({ "ref": "a-3" }),
        ];
        assert_eq!(roots_of(&nodes), vec![json!("a-1"), json!("a-3")]);
        let mut n = vec![json!({ "ref": "a-1", "bounds": { "x": 8.0, "y": 8.0, "w": 87.1, "h": 21.0 } }), json!({ "ref": "a-2" })];
        shift_bounds(&mut n, 412.1, 81.9);
        assert_eq!(n[0]["bounds"]["x"], 420.1);
        assert_eq!(n[0]["bounds"]["y"], 89.9);
        assert_eq!(n[0]["bounds"]["w"], 87.1);
    }
}
