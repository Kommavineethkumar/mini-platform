//! How an automation call is carried out (CONTRACT § 3.1.1): which part runs in the page's isolated world
//! (`assets/automation/page-agent.js`), which part is native input, and what happens when native input is
//! not possible (the script fallback, reported as `trusted: false`). It runs on the host side and talks to the
//! window only through [`NativeCmd`], so it is tested with a stand-in window.

use crate::automation::{
    chord_events, click_events, drag_events, err, hover_events, parse_chord, scroll_events, shape_agent, type_events, unwrap_agent, Action,
    AutoOp, Button, CaptureArea, ImageFormat, InputArgs, Mods, Point, RawEvent, Target,
};
use crate::cap::{Core, NativeCmd, PageOwner};
use crate::ops::Bounds;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

impl Core {
    /// Run `__miniAutomation.<func>(...args)` in page `id` and return its result without the `ok` flag.
    pub(crate) async fn agent(&self, id: &str, func: &str, args: Vec<Value>) -> MiniResult<Value> {
        self.agent_as(None, id, func, args).await
    }

    /// [`Core::agent`] for an op acting as `owner` (checked on the UI thread; `None` is the trusted path).
    async fn agent_as(&self, owner: Option<&PageOwner>, id: &str, func: &str, args: Vec<Value>) -> MiniResult<Value> {
        let cmd = NativeCmd::Agent { id: id.to_string(), func: func.to_string(), args };
        let raw = self.send_page(owner, id, cmd, self.timeouts.script).await?;
        match raw {
            Value::String(text) => unwrap_agent(&text),
            // an engine that hands back the parsed object
            other => shape_agent(other),
        }
    }

    pub(crate) async fn auto(&self, op: AutoOp) -> MiniResult<Value> {
        let native = self.timeouts.native;
        match op {
            AutoOp::Snapshot(a) => self.agent(&a.id, "snapshot", vec![a.to_agent()]).await,
            AutoOp::Frames { id } => self.send(NativeCmd::Frames { id }, self.timeouts.script).await,
            AutoOp::Input(a) => self.input(a).await,
            AutoOp::Console(a) => self
                .registry
                .with_logs(&a.id, |l| l.console_result(a.since, &a.levels, a.limit))
                .ok_or_else(|| MiniError::not_found("That page is not open.")),
            AutoOp::Network(a) => self.registry.with_logs(&a.id, |l| l.network_result(a.since, a.limit)).ok_or_else(|| MiniError::not_found("That page is not open.")),
            AutoOp::Anchor { id, args } => self.agent(&id, "anchor", vec![args]).await,
            AutoOp::Marks { id, mut args } => {
                // Gathered highlights: a press on a mark reaches the page hooks as a DOM event whose name is a per-launch
                // secret; which mark stays in the page agent's world until `take`.
                let setting = args.get("set").is_some() || args.get("clear").is_some();
                let presses = args.as_object_mut().and_then(|m| m.remove("presses")).is_some();
                if presses {
                    args["pressEvent"] = json!(crate::automation::hooks_mark_event());
                }
                let r = self.agent(&id, "marks", vec![args]).await;
                if setting {
                    self.registry.with_logs(&id, |l| l.set_mark_press(presses && r.is_ok()));
                }
                r
            }
            AutoOp::Origins { id } => self.registry.with_logs(&id, |l| l.sites_result()).ok_or_else(|| MiniError::not_found("That page is not open.")),
            AutoOp::Stored { id } => self.stored(&id).await,
            AutoOp::DocCache { id } => self.registry.with_logs(&id, |l| l.doc_cache_result()).ok_or_else(|| MiniError::not_found("That page is not open.")),
            AutoOp::Answer(a) => self.send(NativeCmd::Answer(a), native).await,
            AutoOp::Hold { id, request_id } => self.send(NativeCmd::Hold { id, request_id }, native).await,
            AutoOp::Inspect { id, developer_mode, mode, point } => {
                // The capability already checked; this is the last door before a window opens.
                crate::automation::inspect_gate(&mini_contract::Actor::User, developer_mode)?;
                self.send(NativeCmd::Inspect { id, mode, point }, native).await?;
                Ok(json!({}))
            }
            AutoOp::Overlay { id, mut args } => {
                // Visible hands: a press on the cursor reaches the page hooks as a DOM event whose name is a per-launch
                // secret; the host lets it through only while the overlay asks for presses.
                let grab = if args["clear"] == json!(true) { Some(false) } else { args.get("grab").and_then(Value::as_bool) };
                if grab == Some(true) {
                    args["grabEvent"] = json!(crate::automation::hooks_grab_event());
                }
                let r = self.agent(&id, "overlay", vec![args]).await;
                if let Some(on) = grab {
                    self.registry.with_logs(&id, |l| l.set_grab(on && r.is_ok()));
                }
                r?;
                Ok(json!({}))
            }
            AutoOp::Watch { id, ms } => {
                // The host's arm first, so the first notice is not dropped; undone when the page cannot watch.
                let lease = (ms > 0).then(|| Duration::from_millis(ms));
                self.registry.with_logs(&id, |l| l.watch(lease, Instant::now())).ok_or_else(|| MiniError::not_found("That page is not open."))?;
                let r = self.agent(&id, "watch", vec![json!(ms), json!(crate::automation::hooks_dom_event())]).await;
                if r.is_err() {
                    self.registry.with_logs(&id, |l| l.watch(None, Instant::now()));
                }
                r
            }
            AutoOp::SetStorePolicy { store, policy } => {
                self.send(NativeCmd::SetStorePolicy { store, policy }, native).await?;
                Ok(json!({}))
            }
        }
    }

    /// `stored` (X-ray, "Stored about you"): the cookies the page's store keeps for the hosts the current document reached,
    /// counted per domain (names and values are read here and dropped at once), which other kinds of site data it keeps
    /// for them (`data`), and the top document's storage sizes from the page agent. A part the engine cannot give is `null`.
    async fn stored(&self, id: &str) -> MiniResult<Value> {
        let store = self.registry.get(id).map(|e| e.store).ok_or_else(|| MiniError::not_found("That page is not open."))?;
        let (top, hosts) = self.registry.with_logs(id, |l| l.site_hosts()).ok_or_else(|| MiniError::not_found("That page is not open."))?;
        let cookies = if hosts.is_empty() {
            Value::Null
        } else {
            match self.send(NativeCmd::CookiesExport { store }, self.timeouts.script).await {
                Ok(v) => {
                    let list = v["cookies"].as_array().cloned().unwrap_or_default();
                    let seen = list.iter().filter_map(|c| Some((c["domain"].as_str()?.to_string(), c["expires"].as_i64())));
                    mini_host::engines::sites::cookie_summary(seen, &hosts, crate::cookies::now_ms())
                }
                Err(_) => Value::Null,
            }
        };
        let data = if hosts.is_empty() {
            Value::Null
        } else {
            match self.send(NativeCmd::SiteData { store }, self.timeouts.script).await {
                Ok(v) => {
                    let list = v["entries"].as_array().cloned().unwrap_or_default();
                    let seen = list.iter().filter_map(|e| {
                        let kinds = e["kinds"].as_array()?.iter().filter_map(|k| k.as_str().map(str::to_string)).collect();
                        Some((e["domain"].as_str()?.to_string(), kinds, e["bytes"].as_u64()))
                    });
                    mini_host::engines::sites::data_summary(seen, &hosts)
                }
                Err(_) => Value::Null,
            }
        };
        let page = self.agent(id, "stored", vec![]).await.unwrap_or(Value::Null);
        Ok(json!({ "top": top, "cookies": cookies, "data": data, "local": page.get("local").cloned().unwrap_or(Value::Null), "session": page.get("session").cloned().unwrap_or(Value::Null) }))
    }

    /// `capture`: a `{ref}` area is scrolled to and measured first; the engine does the pixels.
    pub(crate) async fn capture(&self, id: &str, area: CaptureArea, format: ImageFormat, quality: u8) -> MiniResult<Value> {
        let area = match area {
            CaptureArea::Ref(r) => {
                let rect = self.agent(id, "scrollIntoView", vec![json!(r)]).await?;
                let n = |k: &str| rect.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
                if n("w") <= 0.0 || n("h") <= 0.0 {
                    return Err(err::bad_args("That element has no size on the page, so there is nothing to capture."));
                }
                CaptureArea::Rect(Bounds { x: n("x"), y: n("y"), w: n("w"), h: n("h") })
            }
            other => other,
        };
        let mut v = self.send(NativeCmd::Capture { id: id.to_string(), area, format, quality }, self.timeouts.script).await?;
        // The older shape `{png}` stays for PNG, so callers written before `area` keep working.
        if v.get("mime").and_then(|m| m.as_str()) == Some("image/png") && v.get("png").is_none() {
            let data = v.get("data").cloned().unwrap_or(Value::Null);
            v["png"] = data;
        }
        Ok(v)
    }

    /// A point from a target: a ref is scrolled into view and measured, a point is used as given.
    async fn point_of(&self, owner: Option<&PageOwner>, id: &str, t: &Target) -> MiniResult<Point> {
        match t {
            Target::Point(p) => Ok(*p),
            Target::Ref(r) => {
                let rect = self.agent_as(owner, id, "scrollIntoView", vec![json!(r)]).await?;
                let (cx, cy) = (rect.get("cx").and_then(|v| v.as_f64()), rect.get("cy").and_then(|v| v.as_f64()));
                match (cx, cy) {
                    (Some(x), Some(y)) => Ok(Point { x, y }),
                    _ => Err(MiniError::internal("The page did not say where that element is.")),
                }
            }
        }
    }

    /// Deliver `events` as native input; on an engine or page that cannot, run the page script instead.
    async fn native_or_script(&self, a: &InputArgs, events: Vec<RawEvent>) -> MiniResult<bool> {
        match self.send_page(a.owner.as_ref(), &a.id, NativeCmd::NativeInput { id: a.id.clone(), events }, self.timeouts.script).await {
            Ok(v) if v.get("trusted").and_then(|t| t.as_bool()) == Some(true) => Ok(true),
            Ok(v) if v.get("delivered").and_then(|t| t.as_bool()) == Some(true) => Ok(false),
            Ok(_) => self.script_input(a).await.map(|_| false),
            Err(e) if e.code == ErrorCode::UnsupportedRole => self.script_input(a).await.map(|_| false),
            Err(e) => Err(e),
        }
    }

    async fn script_input(&self, a: &InputArgs) -> MiniResult<Value> {
        self.agent_as(a.owner.as_ref(), &a.id, "scriptInput", vec![json!(a.action.as_str()), a.to_script_args()]).await
    }

    pub(crate) async fn input(&self, a: InputArgs) -> MiniResult<Value> {
        let id = a.id.clone();
        let before = self.registry.get(&id).map(|e| e.url);
        let mods = Mods::from_list(&a.modifiers);
        let o = a.owner.as_ref();
        let trusted: bool = match a.action {
            Action::Fill => {
                let Some(Target::Ref(r)) = &a.target else { return Err(err::bad_args("fill needs a ref.")) };
                self.agent_as(o, &id, "fill", vec![json!(r), json!(a.text.clone().unwrap_or_default()), json!(a.clear != Some(false))]).await?;
                false
            }
            Action::Select => {
                let Some(Target::Ref(r)) = &a.target else { return Err(err::bad_args("select needs a ref.")) };
                self.agent_as(o, &id, "select", vec![json!(r), json!(a.values)]).await?;
                false
            }
            Action::Check | Action::Uncheck => {
                let Some(Target::Ref(r)) = &a.target else { return Err(err::bad_args("check needs a ref.")) };
                self.agent_as(o, &id, "setChecked", vec![json!(r), json!(a.action == Action::Check)]).await?;
                false
            }
            Action::Focus => {
                let Some(Target::Ref(r)) = &a.target else { return Err(err::bad_args("focus needs a ref.")) };
                self.agent_as(o, &id, "focus", vec![json!(r)]).await?;
                false
            }
            Action::Click | Action::DblClick | Action::RightClick | Action::Hover => {
                let Some(t) = &a.target else { return Err(err::bad_args("This needs a ref or a point.")) };
                let p = self.point_of(o, &id, t).await?;
                let events = match a.action {
                    Action::Hover => hover_events(p, mods),
                    Action::DblClick => click_events(p, Button::Left, true, mods),
                    Action::RightClick => click_events(p, Button::Right, false, mods),
                    _ => click_events(p, Button::Left, false, mods),
                };
                self.native_or_script(&a, events).await?
            }
            Action::Type => {
                let text = a.text.clone().unwrap_or_default();
                match &a.target {
                    Some(Target::Ref(r)) => {
                        self.agent_as(o, &id, "focus", vec![json!(r)]).await?;
                        if a.clear == Some(true) {
                            // A field is emptied through its value; something else (a rich editor) is left as it is.
                            let _ = self.agent_as(o, &id, "fill", vec![json!(r), json!(""), json!(true)]).await;
                        }
                    }
                    Some(Target::Point(p)) => {
                        // click there to focus; a failed native click falls through to the script path below
                        let click = click_events(*p, Button::Left, false, mods);
                        let _ = self.send_page(o, &id, NativeCmd::NativeInput { id: id.clone(), events: click }, self.timeouts.script).await;
                    }
                    None => {}
                }
                self.native_or_script(&a, type_events(&text, mods)).await?
            }
            Action::Press => {
                if let Some(Target::Ref(r)) = &a.target {
                    self.agent_as(o, &id, "focus", vec![json!(r)]).await?;
                }
                let (m, key) = parse_chord(a.key.as_deref().unwrap_or_default())?;
                // Modifiers given separately add to those in the chord.
                let mut all = m;
                for x in &a.modifiers {
                    if !all.contains(x) {
                        all.push(*x);
                    }
                }
                self.native_or_script(&a, chord_events(&all, key)).await?
            }
            Action::Scroll => {
                let at = match &a.target {
                    Some(t) => self.point_of(o, &id, t).await?,
                    None => {
                        let m = self.agent_as(o, &id, "metrics", vec![]).await?;
                        Point { x: m.get("innerW").and_then(|v| v.as_f64()).unwrap_or(800.0) / 2.0, y: m.get("innerH").and_then(|v| v.as_f64()).unwrap_or(600.0) / 2.0 }
                    }
                };
                let delta = a.delta.unwrap_or(Point { x: 0.0, y: 0.0 });
                self.native_or_script(&a, scroll_events(at, delta, mods)).await?
            }
            Action::Drag => {
                let (Some(from), Some(to)) = (&a.target, &a.to) else { return Err(err::bad_args("drag needs a start and a `to`.")) };
                let (p, q) = (self.point_of(o, &id, from).await?, self.point_of(o, &id, to).await?);
                self.native_or_script(&a, drag_events(p, q, mods)).await?
            }
        };
        let mut out = json!({ "trusted": trusted });
        if matches!(a.action, Action::Click | Action::DblClick | Action::Press | Action::Type) {
            out["navigated"] = json!(self.navigation_started(&id, before.as_deref()).await);
        }
        Ok(out)
    }

    /// Did the page start navigating just now? Looks at the page's URL and loading flag for a short while.
    async fn navigation_started(&self, id: &str, url_before: Option<&str>) -> bool {
        let limit = self.timeouts.settle;
        let start = Instant::now();
        loop {
            match self.registry.get(id) {
                Some(e) if e.loading || Some(e.url.as_str()) != url_before => return true,
                None => return false,
                _ => {}
            }
            if start.elapsed() >= limit {
                return false;
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cap::{MainThread, NativeCmd, Timeouts};
    use crate::registry::{Entry, Registry, MAIN_WINDOW};
    use mini_contract::{BoxFuture, Context};
    use std::sync::{Arc, Mutex};

    /// A window that records what it was asked and answers from a script.
    #[derive(Default)]
    struct Window {
        log: Mutex<Vec<String>>,
        native: Mutex<Vec<Vec<RawEvent>>>,
        /// Agent results by function; `{"ok":true,...}` JSON text.
        agent: Mutex<std::collections::HashMap<String, Value>>,
        /// `Some(false)`: native input unsupported; `Some(true)`: delivered.
        native_ok: Mutex<bool>,
        native_unverified: Mutex<bool>,
        capture: Mutex<Vec<CaptureArea>>,
    }

    impl Window {
        fn new(native_ok: bool) -> Arc<Window> {
            let w = Arc::new(Window::default());
            *w.native_ok.lock().unwrap() = native_ok;
            w.reply("scrollIntoView", json!({"ok": true, "x": 100.0, "y": 50.0, "w": 40.0, "h": 20.0, "cx": 120.0, "cy": 60.0, "inViewport": true, "hit": true}));
            w.reply("scriptInput", json!({"ok": true, "trusted": false}));
            w.reply("metrics", json!({"ok": true, "innerW": 1000.0, "innerH": 600.0}));
            w
        }
        fn reply(&self, func: &str, v: Value) {
            self.agent.lock().unwrap().insert(func.to_string(), v);
        }
        fn log(&self) -> Vec<String> {
            self.log.lock().unwrap().clone()
        }
    }

    impl MainThread for Arc<Window> {
        fn run(&self, cmd: NativeCmd) -> BoxFuture<'static, MiniResult<Value>> {
            let this = self.clone();
            Box::pin(async move {
                match cmd {
                    NativeCmd::Agent { func, args, .. } => {
                        this.log.lock().unwrap().push(format!("agent {func} {}", serde_json::to_string(&args).unwrap()));
                        match this.agent.lock().unwrap().get(&func) {
                            Some(v) => Ok(Value::String(v.to_string())),
                            None => Ok(Value::String(json!({"ok": true}).to_string())),
                        }
                    }
                    NativeCmd::NativeInput { events, .. } => {
                        this.log.lock().unwrap().push(format!("native {}", events.len()));
                        this.native.lock().unwrap().push(events);
                        if *this.native_unverified.lock().unwrap() {
                            Ok(json!({"delivered": true, "trusted": false}))
                        } else if *this.native_ok.lock().unwrap() {
                            Ok(json!({"trusted": true}))
                        } else {
                            Err(err::unsupported("no native input"))
                        }
                    }
                    NativeCmd::Capture { area, format, .. } => {
                        this.capture.lock().unwrap().push(area);
                        Ok(json!({"mime": format.mime(), "data": "AAAA", "width": 10, "height": 10, "scale": 1.0}))
                    }
                    NativeCmd::Frames { .. } => Ok(json!({"frames": []})),
                    NativeCmd::SiteData { store } => {
                        this.log.lock().unwrap().push(format!("siteData {store:?}"));
                        Ok(json!({"entries": [
                            {"domain": "a.test", "kinds": ["databases", "httpCache"], "bytes": 2048},
                            {"domain": "elsewhere.test", "kinds": ["workers"], "bytes": null},
                        ]}))
                    }
                    NativeCmd::CookiesExport { store } => {
                        this.log.lock().unwrap().push(format!("cookies.export {store:?}"));
                        let far = crate::cookies::now_ms() + 30 * 86_400_000;
                        Ok(json!({"cookies": [
                            {"name": "sid", "value": "s3cret", "domain": ".a.test", "path": "/", "expires": far},
                            {"name": "uid", "value": "u1", "domain": "ads.test", "path": "/", "expires": null},
                            {"name": "x", "value": "y", "domain": "elsewhere.test", "path": "/", "expires": far},
                        ]}))
                    }
                    other => {
                        this.log.lock().unwrap().push(format!("{other:?}").chars().take(60).collect());
                        Ok(json!({}))
                    }
                }
            })
        }
    }

    fn make(w: &Arc<Window>) -> (Arc<Core>, Registry) {
        let reg = Registry::new();
        reg.insert(
            "wv_1",
            Entry {
                app_id: "a".into(),
                view_instance: "v".into(),
                adopted: false,
                adopt_fence: 0,
                owner_gen: 0,
                window: MAIN_WINDOW.into(),
                context: Context::default(),
                store: crate::ops::Store::Personal,
                url: "https://a.test/".into(),
                title: String::new(),
                loading: false,
                load_events: 0,
                visible: true,
            },
        )
        .unwrap();
        (Core::new(reg.clone(), Arc::new(w.clone()), Timeouts { native: Duration::from_secs(2), script: Duration::from_secs(2), settle: Duration::ZERO }), reg)
    }

    fn input(v: Value) -> InputArgs {
        match AutoOp::parse("input", &v).unwrap().unwrap() {
            AutoOp::Input(a) => a,
            o => panic!("{o:?}"),
        }
    }

    #[tokio::test]
    async fn a_click_on_a_ref_scrolls_to_it_and_clicks_its_centre_natively() {
        let w = Window::new(true);
        let (core, _) = make(&w);
        let out = core.input(input(json!({"id": "wv_1", "action": "click", "ref": "k-1"}))).await.unwrap();
        assert_eq!(out, json!({"trusted": true, "navigated": false}));
        assert_eq!(w.log(), ["agent scrollIntoView [\"k-1\"]", "native 3"]);
        let ev = &w.native.lock().unwrap()[0];
        assert!(matches!(ev[0], RawEvent::MouseMove { x, y, .. } if x == 120.0 && y == 60.0));
        assert!(matches!(ev[1], RawEvent::MouseDown { button: Button::Left, count: 1, .. }));
    }

    #[tokio::test]
    async fn where_native_input_is_not_possible_the_script_runs_and_is_reported_untrusted() {
        let w = Window::new(false);
        let (core, _) = make(&w);
        let out = core.input(input(json!({"id": "wv_1", "action": "click", "ref": "k-1", "modifiers": ["Shift"]}))).await.unwrap();
        assert_eq!(out["trusted"], false);
        assert_eq!(w.log(), ["agent scrollIntoView [\"k-1\"]", "native 3", "agent scriptInput [\"click\",{\"modifiers\":[\"Shift\"],\"ref\":\"k-1\"}]"]);
    }

    #[tokio::test]
    async fn unverified_native_delivery_does_not_repeat_as_script() {
        let w = Window::new(true);
        *w.native_unverified.lock().unwrap() = true;
        let (core, _) = make(&w);
        let out = core.input(input(json!({"id": "wv_1", "action": "click", "point": {"x": 7, "y": 9}}))).await.unwrap();
        assert_eq!(out["trusted"], false);
        assert_eq!(w.log(), ["native 3"]);
    }

    #[tokio::test]
    async fn a_point_needs_no_measuring() {
        let w = Window::new(true);
        let (core, _) = make(&w);
        core.input(input(json!({"id": "wv_1", "action": "dblclick", "point": {"x": 7, "y": 9}}))).await.unwrap();
        assert_eq!(w.log(), ["native 5"]);
    }

    #[tokio::test]
    async fn fill_select_and_check_are_value_changes_in_the_page_and_never_trusted() {
        let w = Window::new(true);
        let (core, _) = make(&w);
        let r = core.input(input(json!({"id": "wv_1", "action": "fill", "ref": "k-2", "text": "Ada"}))).await.unwrap();
        assert_eq!(r, json!({"trusted": false}));
        core.input(input(json!({"id": "wv_1", "action": "fill", "ref": "k-2", "text": "!", "clear": false}))).await.unwrap();
        core.input(input(json!({"id": "wv_1", "action": "select", "ref": "k-3", "values": ["fr"]}))).await.unwrap();
        core.input(input(json!({"id": "wv_1", "action": "check", "ref": "k-4"}))).await.unwrap();
        core.input(input(json!({"id": "wv_1", "action": "uncheck", "ref": "k-4"}))).await.unwrap();
        core.input(input(json!({"id": "wv_1", "action": "focus", "ref": "k-5"}))).await.unwrap();
        assert_eq!(
            w.log(),
            [
                "agent fill [\"k-2\",\"Ada\",true]",
                "agent fill [\"k-2\",\"!\",false]",
                "agent select [\"k-3\",[\"fr\"]]",
                "agent setChecked [\"k-4\",true]",
                "agent setChecked [\"k-4\",false]",
                "agent focus [\"k-5\"]"
            ]
        );
    }

    #[tokio::test]
    async fn typing_focuses_clears_and_sends_a_key_per_character() {
        let w = Window::new(true);
        let (core, _) = make(&w);
        let r = core.input(input(json!({"id": "wv_1", "action": "type", "ref": "k-2", "text": "hi", "clear": true}))).await.unwrap();
        assert_eq!(r["trusted"], true);
        assert_eq!(w.log(), ["agent focus [\"k-2\"]", "agent fill [\"k-2\",\"\",true]", "native 4"]);
        // without a ref the keys go to whatever has focus
        let w = Window::new(true);
        let (core, _) = make(&w);
        core.input(input(json!({"id": "wv_1", "action": "type", "text": "x"}))).await.unwrap();
        assert_eq!(w.log(), ["native 2"]);
    }

    /// Press Enter with the page changing `change` after 60 ms; returns the `input` result.
    async fn enter_while(change: impl FnOnce(&Registry) + Send + 'static) -> (Value, Arc<Window>) {
        let w = Window::new(true);
        let (core, reg) = make(&w);
        let settle = Core::new(reg.clone(), core.main.clone(), Timeouts { native: Duration::from_secs(2), script: Duration::from_secs(2), settle: Duration::from_millis(500) });
        let t = tokio::spawn(async move { settle.input(input(json!({"id": "wv_1", "action": "press", "key": "Enter"}))).await.unwrap() });
        tokio::time::sleep(Duration::from_millis(60)).await;
        change(&reg);
        (t.await.unwrap(), w)
    }

    #[tokio::test]
    async fn press_enter_reports_a_navigation_that_started() {
        // the page starts loading while the call settles
        let (out, w) = enter_while(|r| r.set_loading("wv_1", true)).await;
        assert_eq!(out, json!({"trusted": true, "navigated": true}));
        assert_eq!(w.native.lock().unwrap()[0].len(), 2, "Enter is a key down and up");
        // a new URL counts too
        let (out, _) = enter_while(|r| {
            r.set_url("wv_1", "https://a.test/next");
        })
        .await;
        assert_eq!(out["navigated"], true);
        // nothing happening is reported as such
        let (out, _) = enter_while(|_| {}).await;
        assert_eq!(out["navigated"], false);
    }

    #[tokio::test]
    async fn chords_modifiers_and_scrolling() {
        let w = Window::new(true);
        let (core, _) = make(&w);
        core.input(input(json!({"id": "wv_1", "action": "press", "key": "ctrl+a", "modifiers": ["Shift"]}))).await.unwrap();
        assert_eq!(w.native.lock().unwrap()[0].len(), 6, "Control and Shift around the key");
        // scroll with no target uses the middle of the viewport
        core.input(input(json!({"id": "wv_1", "action": "scroll", "delta": {"x": 0, "y": 300}}))).await.unwrap();
        let ev = w.native.lock().unwrap()[1].clone();
        assert!(matches!(ev[1], RawEvent::Wheel { x, y, dy, .. } if x == 500.0 && y == 300.0 && dy == 300.0), "{ev:?}");
        // drag measures both ends
        core.input(input(json!({"id": "wv_1", "action": "drag", "ref": "a-1", "to": {"ref": "a-2"}}))).await.unwrap();
        let log = w.log();
        assert_eq!(log.iter().filter(|l| l.starts_with("agent scrollIntoView")).count(), 2);
    }

    #[tokio::test]
    async fn page_script_errors_reach_the_caller_as_contract_errors() {
        let w = Window::new(true);
        w.reply("scrollIntoView", json!({"ok": false, "code": "stale_ref", "message": "The page changed since this ref was issued."}));
        w.reply("fill", json!({"ok": false, "code": "bad_args", "message": "That element cannot be filled."}));
        let (core, _) = make(&w);
        let e = core.input(input(json!({"id": "wv_1", "action": "click", "ref": "old-1"}))).await.unwrap_err();
        assert_eq!(err::contract_code(&e), "stale_ref");
        assert_eq!(e.code, ErrorCode::Conflict);
        assert_eq!(w.log(), ["agent scrollIntoView [\"old-1\"]"], "nothing was sent to the page after the stale ref");
        let e = core.input(input(json!({"id": "wv_1", "action": "fill", "ref": "k-1", "text": "x"}))).await.unwrap_err();
        assert_eq!(err::contract_code(&e), "bad_args");
    }

    #[tokio::test]
    async fn snapshot_overlay_console_network_use_the_right_paths() {
        let w = Window::new(true);
        w.reply("snapshot", json!({"ok": true, "url": "https://a.test/", "title": "T", "documentId": "abcde", "frames": [], "nodes": [], "truncated": false}));
        let (core, reg) = make(&w);
        let s = core.auto(AutoOp::parse("snapshot", &json!({"id": "wv_1", "maxNodes": 50})).unwrap().unwrap()).await.unwrap();
        assert_eq!(s["documentId"], "abcde");
        assert!(s.get("ok").is_none(), "the ok flag is not part of the result");
        assert_eq!(w.log(), ["agent snapshot [{\"bounds\":false,\"includeHidden\":false,\"maxNodes\":50}]"]);
        assert_eq!(core.auto(AutoOp::parse("overlay", &json!({"id": "wv_1", "clear": true})).unwrap().unwrap()).await.unwrap(), json!({}));
        // console and network come from the registry, not from the page
        reg.with_logs("wv_1", |l| {
            l.push_console(crate::autostate::ConsoleEntry::new("error", "boom", None, None, 1), Instant::now());
        });
        let c = core.auto(AutoOp::parse("console", &json!({"id": "wv_1"})).unwrap().unwrap()).await.unwrap();
        assert_eq!(c["entries"][0]["text"], "boom");
        assert_eq!(c["next"], 1);
        let n = core.auto(AutoOp::parse("network", &json!({"id": "wv_1"})).unwrap().unwrap()).await.unwrap();
        assert_eq!(n["entries"], json!([]));
        assert!(n["complete"].is_boolean());
        // X-ray: other origins of the current document, counted from the same requests, never touching the page
        reg.with_logs("wv_1", |l| {
            l.page_started("https://a.test/story");
            for url in ["https://a.test/app.js", "https://ads.test/px?u=1", "https://ads.test/tag.js"] {
                l.push_network(crate::autostate::NetEntry { method: "GET".into(), url: url.into(), status: Some(200), kind: "script".into(), ms: None, bytes: None, ts: 1, failed: false });
            }
        });
        let before = w.log().len();
        let o = core.auto(AutoOp::parse("origins", &json!({"id": "wv_1"})).unwrap().unwrap()).await.unwrap();
        assert_eq!(o["top"], "https://a.test");
        assert_eq!(o["origins"], json!([{"origin": "https://ads.test", "count": 2, "failed": 0, "kinds": ["script"]}]));
        assert_eq!(w.log().len(), before, "origins is answered by the host");
        // a page that is gone has no logs
        reg.remove("wv_1");
        let e = core.auto(AutoOp::parse("console", &json!({"id": "wv_1"})).unwrap().unwrap()).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound);
        let e = core.auto(AutoOp::parse("origins", &json!({"id": "wv_1"})).unwrap().unwrap()).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn stored_counts_the_page_s_cookies_from_the_engine_and_its_storage_from_the_page_without_values() {
        let w = Window::new(true);
        w.reply("stored", json!({"ok": true, "local": {"keys": 2, "bytes": 40}, "session": null}));
        let (core, reg) = make(&w);
        reg.with_logs("wv_1", |l| {
            l.page_started("https://www.a.test/story");
            l.push_network(crate::autostate::NetEntry { method: "GET".into(), url: "https://px.ads.test/p".into(), status: Some(200), kind: "image".into(), ms: None, bytes: None, ts: 1, failed: false });
        });
        let v = core.auto(AutoOp::parse("stored", &json!({"id": "wv_1"})).unwrap().unwrap()).await.unwrap();
        assert_eq!(v["top"], "https://www.a.test");
        assert_eq!(v["cookies"]["count"], 2, "only cookies the page's hosts get");
        assert_eq!(v["cookies"]["session"], 1);
        assert_eq!(v["cookies"]["longestDays"], 30);
        assert_eq!(v["cookies"]["domains"][0]["domain"], "a.test");
        assert_eq!(v["cookies"]["domains"][0]["own"], true);
        assert_eq!(v["local"], json!({"keys": 2, "bytes": 40}));
        assert_eq!(v["session"], Value::Null);
        let text = v.to_string();
        assert!(!text.contains("s3cret") && !text.contains("sid"), "no cookie names or values leave the host");
        assert_eq!(v["data"]["sites"], json!([{"domain": "a.test", "own": true, "kinds": ["databases", "httpCache"], "bytes": 2048}]), "other site data, for the page's hosts only");
        assert_eq!(w.log(), ["cookies.export Personal", "siteData Personal", "agent stored []"]);
        // before any document there is nothing to look up
        reg.with_logs("wv_1", |l| *l = crate::autostate::PageLogs::new(crate::autostate::NETWORK_COMPLETE));
        let v = core.auto(AutoOp::parse("stored", &json!({"id": "wv_1"})).unwrap().unwrap()).await.unwrap();
        assert_eq!(v["cookies"], Value::Null);
        assert_eq!(v["data"], Value::Null);
        reg.remove("wv_1");
        assert_eq!(core.auto(AutoOp::parse("stored", &json!({"id": "wv_1"})).unwrap().unwrap()).await.unwrap_err().code, ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn watch_arms_the_host_and_the_page_and_zero_disarms_both() {
        let w = Window::new(true);
        let (core, reg) = make(&w);
        let notice = || reg.with_logs("wv_1", |l| l.dom_notice(Instant::now())).unwrap();
        core.auto(AutoOp::parse("watch", &json!({"id": "wv_1", "ms": 5000})).unwrap().unwrap()).await.unwrap();
        let dom = crate::automation::hooks_dom_event();
        assert_eq!(w.log().last().unwrap(), &format!("agent watch [5000,\"{dom}\"]"));
        assert!(notice(), "armed on the host");
        core.auto(AutoOp::parse("watch", &json!({"id": "wv_1", "ms": 0})).unwrap().unwrap()).await.unwrap();
        assert_eq!(w.log().last().unwrap(), &format!("agent watch [0,\"{dom}\"]"));
        assert!(!reg.with_logs("wv_1", |l| l.dom_notice(Instant::now() + Duration::from_secs(1))).unwrap(), "disarmed");
        w.reply("watch", json!({"ok": false, "code": "unsupported", "message": "This page cannot be watched."}));
        assert!(core.auto(AutoOp::parse("watch", &json!({"id": "wv_1", "ms": 5000})).unwrap().unwrap()).await.is_err());
        assert!(!reg.with_logs("wv_1", |l| l.dom_notice(Instant::now() + Duration::from_secs(1))).unwrap(), "a failed arm is undone");
        reg.remove("wv_1");
        assert!(core.auto(AutoOp::parse("watch", &json!({"id": "wv_1", "ms": 5000})).unwrap().unwrap()).await.is_err());
    }

    #[tokio::test]
    async fn capture_resolves_a_ref_to_a_rectangle_and_keeps_the_old_png_field() {
        let w = Window::new(true);
        let (core, _) = make(&w);
        let v = core.capture("wv_1", CaptureArea::Ref("k-1".into()), ImageFormat::Png, 80).await.unwrap();
        assert_eq!(v["png"], "AAAA");
        assert_eq!(v["mime"], "image/png");
        assert_eq!(w.capture.lock().unwrap()[0], CaptureArea::Rect(Bounds { x: 100.0, y: 50.0, w: 40.0, h: 20.0 }));
        let v = core.capture("wv_1", CaptureArea::FullPage, ImageFormat::Jpeg, 60).await.unwrap();
        assert_eq!(v["mime"], "image/jpeg");
        assert!(v.get("png").is_none());
        // an element without size cannot be captured
        w.reply("scrollIntoView", json!({"ok": true, "x": 0.0, "y": 0.0, "w": 0.0, "h": 0.0, "cx": 0.0, "cy": 0.0}));
        assert_eq!(err::contract_code(&core.capture("wv_1", CaptureArea::Ref("k-9".into()), ImageFormat::Png, 80).await.unwrap_err()), "bad_args");
    }
}
