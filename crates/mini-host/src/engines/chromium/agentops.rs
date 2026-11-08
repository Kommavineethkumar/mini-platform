//! Chromium provider: the page ops of CONTRACT § 3.1.1 (`snapshot`, `frames`, `input`, `console`, `network`,
//! `capture` with areas, `overlay`). The page script `assets/automation/page-agent.js` runs in an isolated world of
//! every frame that is asked (`Page.createIsolatedWorld`), so output is the same as on the built-in engines.
//! Input is native (`Input.dispatch*`), which also works on pages that are hidden.

use super::*;
use crate::engines::autokeys::{self, Action, InputArgs};
use crate::engines::autolog::{console_row, flatten_tree, frames_json, match_local, net_row, FrameRec};
use crate::engines::autoplan::{self, err, CaptureArea, LogArgs, Point, SnapshotArgs, Target, PAGE_AGENT_JS, WORLD_NAME};
use futures_util::future::BoxFuture;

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

impl Chromium {
    // ------------------------------------------------------------------------------------- frames

    pub(super) async fn collect_frames(&self, t: &Tab, b: &Arc<Browser>) -> MiniResult<Vec<FrameRec>> {
        let tree = b.cdp.send("Page.getFrameTree", json!({}), Some(&t.session)).await?;
        let mut out = flatten_tree(&tree, &t.session, None);
        for (sess, child) in t.auto.children() {
            if let Ok(tr) = b.cdp.send("Page.getFrameTree", json!({}), Some(&sess)).await {
                for f in flatten_tree(&tr, &sess, child.parent.as_deref()) {
                    if !out.iter().any(|x| x.id == f.id) {
                        out.push(f);
                    }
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
        let has = b.cdp.send("Runtime.evaluate", json!({ "expression": "typeof globalThis.__miniAutomation", "contextId": ctx, "returnByValue": true }), s).await?;
        if has["result"]["value"].as_str() != Some("object") {
            let r = b.cdp.send("Runtime.evaluate", json!({ "expression": PAGE_AGENT_JS, "contextId": ctx }), s).await?;
            if r.get("exceptionDetails").is_some() {
                return Err(upstream("The page script could not start in this frame."));
            }
        }
        t.auto.set_world(session, frame, ctx);
        Ok(ctx)
    }

    /// Call `__miniAutomation.<func>(args…)` in a frame; a failure the script reports becomes the matching error.
    pub(super) async fn agent_call(&self, t: &Tab, b: &Arc<Browser>, session: &str, frame: &str, func: &str, args: &[Value]) -> MiniResult<Value> {
        if t.auto.dialog_open() {
            return Err(err::dialog_open());
        }
        let list: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        let expr = format!("globalThis.__miniAutomation.{func}({})", list.join(","));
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
            match b.cdp.send("Runtime.evaluate", json!({ "expression": expr, "contextId": ctx, "returnByValue": true }), Some(session)).await {
                Ok(r) if r.get("exceptionDetails").is_some() => {
                    t.auto.forget_ctx(session, ctx);
                    last = Some(upstream("The page script failed in this frame."));
                }
                Ok(r) => {
                    let v = r["result"]["value"].clone();
                    if v["ok"].as_bool() == Some(true) {
                        return Ok(v);
                    }
                    return Err(err::from_agent(v["code"].as_str().unwrap_or(""), v["message"].as_str().unwrap_or("The page script failed.")));
                }
                Err(e) if is_gone(&e) => {
                    t.auto.forget_ctx(session, ctx);
                    last = Some(e);
                }
                Err(e) => return Err(e),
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

    fn snap_frame<'a>(&'a self, t: &'a Tab, b: &'a Arc<Browser>, frames: &'a [FrameRec], frame: &'a str, a: &'a SnapshotArgs, budget: usize, depth: u8) -> BoxFuture<'a, MiniResult<SnapOut>> {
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

    pub async fn overlay(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let o = autoplan::parse_overlay(args)?;
        let (t, b) = self.owned(id, app)?;
        // The overlay is drawn by page script, which a dialog suspends: say so at once instead of waiting.
        if t.auto.dialog_open() {
            return Err(err::dialog_open());
        }
        if o["clear"] == json!(true) {
            for (s, f, _) in t.auto.cached_worlds() {
                let _ = self.agent_call(&t, &b, &s, &f, "overlay", &[json!({ "clear": true })]).await;
            }
            return Ok(json!({}));
        }
        let (session, frame) = match o["highlight"].as_str() {
            Some(r) => self.route_of(&t, &b, r).await?,
            None => {
                let frames = self.collect_frames(&t, &b).await?;
                let m = self.main_of(&t, &frames)?;
                (m.session.clone(), m.id.clone())
            }
        };
        self.agent_call(&t, &b, &session, &frame, "overlay", &[o]).await?;
        Ok(json!({}))
    }

    /// The address of the page's inspector, served by the browser's own debugging port. The caller (the router) has
    /// already checked developer mode and the actor; this only exists for a browser started in developer mode, which
    /// allows DevTools sockets from that port's exact origin and no other.
    pub fn inspect(&self, id: &str, app: &str) -> MiniResult<String> {
        let (port, target) = self.inspector_target(id, app)?;
        super::super::devmode::inspector_url(port, &target)
    }

    // ------------------------------------------------------------------------------------ capture

    pub async fn capture_area(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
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
                let (rect, _) = self.ref_rect(&t, &b, r, false).await?;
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

    /// A ref's rectangle in top-viewport CSS pixels (after scrolling it into view when asked) and its center.
    async fn ref_rect(&self, t: &Tab, b: &Arc<Browser>, r: &str, scroll: bool) -> MiniResult<((f64, f64, f64, f64), Point)> {
        let (session, frame) = self.route_of(t, b, r).await?;
        let v = self.agent_call(t, b, &session, &frame, if scroll { "scrollIntoView" } else { "rect" }, &[json!(r)]).await?;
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

    async fn point_of(&self, t: &Tab, b: &Arc<Browser>, target: &Target) -> MiniResult<Point> {
        match target {
            Target::Point(p) => Ok(*p),
            Target::Ref(r) => {
                let (rect, c) = self.ref_rect(t, b, r, true).await?;
                if rect.2 <= 0.0 && rect.3 <= 0.0 {
                    return Err(err::bad_args("That element has no size on the page (is it hidden?)."));
                }
                Ok(c)
            }
        }
    }

    /// Send commands in order. The last one is awaited, but not past a dialog: a click that opens `alert()` is not
    /// answered by the page until the dialog is closed. Returns false when a dialog cut the gesture short.
    pub(super) async fn run_cmds(&self, t: &Tab, b: &Arc<Browser>, cmds: Vec<autokeys::Cmd>) -> MiniResult<bool> {
        let n = cmds.len();
        for (i, (method, params)) in cmds.into_iter().enumerate() {
            if i + 1 < n {
                b.cdp.post(method, params, Some(&t.session));
            } else {
                return self.send_guarded(t, b, method, params).await;
            }
        }
        Ok(true)
    }

    pub(super) async fn send_guarded(&self, t: &Tab, b: &Arc<Browser>, method: &str, params: Value) -> MiniResult<bool> {
        let notified = t.auto.signal.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        if t.auto.dialog_open() {
            b.cdp.post(method, params, Some(&t.session));
            return Ok(false);
        }
        tokio::select! {
            r = b.cdp.send(method, params, Some(&t.session)) => r.map(|_| true),
            _ = &mut notified => Ok(false),
        }
    }

    pub async fn input_action(self: &Arc<Self>, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let a = InputArgs::parse(args)?;
        let (t, b) = self.owned(id, app)?;
        if !a.action.is_native() {
            return self.script_input(&t, &b, &a).await;
        }
        let mac = cfg!(target_os = "macos");
        let nav0 = t.auto.nav_started();
        let m = a.modifiers;
        let cmds = match a.action {
            Action::Click | Action::DblClick | Action::RightClick => {
                let p = self.point_of(&t, &b, a.target.as_ref().expect("validated")).await?;
                autokeys::click_cmds(p, if a.action == Action::RightClick { "right" } else { "left" }, a.action == Action::DblClick, m)
            }
            Action::Hover => autokeys::hover_cmds(self.point_of(&t, &b, a.target.as_ref().expect("validated")).await?, m),
            Action::Type => {
                let mut c = Vec::new();
                if let Some(tg) = &a.target {
                    c.extend(autokeys::click_cmds(self.point_of(&t, &b, tg).await?, "left", false, m));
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
                        self.agent_call(&t, &b, &s, &f, "focus", &[json!(r)]).await?;
                    }
                    Some(Target::Point(p)) => c.extend(autokeys::click_cmds(*p, "left", false, m)),
                    None => {}
                }
                c.extend(autokeys::chord_cmds(a.key.as_deref().unwrap_or(""), m, mac)?);
                c
            }
            Action::Scroll => {
                let at = match &a.target {
                    Some(tg) => self.point_of(&t, &b, tg).await?,
                    None => Point { x: t.width as f64 / 2.0, y: t.height as f64 / 2.0 },
                };
                autokeys::scroll_cmds(at, a.delta.expect("validated"), m)
            }
            Action::Drag => {
                let from = self.point_of(&t, &b, a.target.as_ref().expect("validated")).await?;
                let to = self.point_of(&t, &b, a.to.as_ref().expect("validated")).await?;
                autokeys::drag_cmds(from, to, m)
            }
            _ => unreachable!("script actions returned above"),
        };
        if t.auto.dialog_open() {
            return Err(err::dialog_open());
        }
        self.run_cmds(&t, &b, cmds).await?;
        let may_navigate = matches!(a.action, Action::Click | Action::DblClick | Action::Press | Action::Type);
        let mut navigated = false;
        if may_navigate {
            let until = Instant::now() + NAV_SETTLE;
            while Instant::now() < until && !t.auto.dialog_open() {
                if t.auto.nav_started() > nav0 {
                    navigated = true;
                    break;
                }
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
            self.later_title(id);
        }
        Ok(if navigated { json!({ "trusted": true, "navigated": true }) } else { json!({ "trusted": true }) })
    }

    /// `fill`, `select`, `check`, `uncheck`, `focus`: value changes made by the page script.
    async fn script_input(&self, t: &Tab, b: &Arc<Browser>, a: &InputArgs) -> MiniResult<Value> {
        let Some(Target::Ref(r)) = &a.target else { return Err(err::bad_args(format!("{} needs a ref.", a.action.name()))) };
        let (session, frame) = self.route_of(t, b, r).await?;
        let nav0 = t.auto.nav_started();
        self.agent_call(t, b, &session, &frame, "scriptInput", &[json!(a.action.name()), a.script_args()]).await?;
        Ok(if t.auto.nav_started() > nav0 { json!({ "trusted": false, "navigated": true }) } else { json!({ "trusted": false }) })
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
