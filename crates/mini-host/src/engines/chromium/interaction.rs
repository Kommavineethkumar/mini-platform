//! Presenter and human interaction operations, kept separate from the CDP event pump.
use super::*;

// Descend through open shadow roots and same-origin frames; retain the document for selection. `within`: the point inside a frame
// whose document this script may not see.
const DESCEND: &str = r#"
  let d=document, e=d.elementFromPoint(x,y), within;
  for(let n=0;e && n<32;n++) {
    const child=e.shadowRoot?.elementFromPoint(x,y);
    if(child && child!==e){e=child;continue;}
    if(e.tagName==='IFRAME') {
      const r=e.getBoundingClientRect(); let next=null;
      try { next=e.contentDocument; } catch {}
      x-=r.left+e.clientLeft;y-=r.top+e.clientTop;
      if(next){d=next;e=d.elementFromPoint(x,y);continue;}
      within=[x,y];
    }
    break;
  }
"#;

const HIT: &str = r#"
  let a=null, media=null, editable=false;
  for(let p=e;p;p=p.parentElement||p.getRootNode()?.host){
    if(!a && p.matches?.('a[href]'))a=p;
    if(!media && p.matches?.('img,video,audio'))media=p;
    editable ||= !!p.isContentEditable || (p.matches?.('input,textarea') && !p.disabled && !p.readOnly);
  }
  const selection=e?.matches?.('input[type=password]') ? '' : e?.matches?.('input,textarea') && typeof e.selectionStart==='number'
    ? e.value.slice(e.selectionStart,e.selectionEnd) : d.getSelection()?.toString()||'';
  return {within,linkUrl:a?.href,linkText:a?.textContent||undefined,
    mediaType:media?({IMG:'image',VIDEO:'video',AUDIO:'audio'}[media.tagName]):null,
    srcUrl:media?.currentSrc||media?.src||undefined,selectionText:selection,isEditable:editable,
    tagName:e?.tagName?.toLowerCase(),cursor:e?d.defaultView.getComputedStyle(e).cursor:'default'};
"#;

// Lightweight hit test for mousemove cursor updates: only descends shadow roots / same-origin frames and reads cursor.
const CURSOR_HIT: &str = "return {within,cursor:e?d.defaultView.getComputedStyle(e).cursor:'default'};";

impl Chromium {
    pub(in crate::engines) fn inspector_title(&self, id: &str, app: &str) -> MiniResult<String> {
        let t = self.tab_of(id, app)?;
        Ok(format!("Developer Tools — {}", if t.title.is_empty() { &t.url } else { &t.title }))
    }

    /// After a frame (or a load) with nothing new for a moment, send one sharp PNG of the page at rest.
    ///
    /// It is a frame like any other: it takes a sequence number and the app acks it. It must therefore respect the ack
    /// window ([`FRAME_WINDOW`]): a page whose stream is stalled because the app is behind on acks (Chrome is held back by
    /// the withheld acks) is not at rest, and an unsolicited frame would be one more the app has not asked for. It is
    /// skipped then, and [`Chromium::frame_ack`] schedules it again once the app has caught up (whether or not Chrome was
    /// held back: the ack window also fills with frames that were never held).
    ///
    /// One PNG per rest: once sent, the page is `rested` until a frame or a load says it changed. Taking the picture makes
    /// Chrome produce frames of its own, which are held back during the capture ([`Shot`]) rather than taken for page
    /// changes that would abort it, overdraw the PNG, and start the next capture.
    pub(super) fn resting_frame(self: &Arc<Self>, id: &str) {
        let mut tabs = self.tabs.lock().unwrap();
        let Some(t) = tabs.get_mut(id).filter(|t| {
            let win = if t.raw_stream { RAW_FRAME_WINDOW } else { FRAME_WINDOW };
            t.visible && !t.loading && !t.rested && t.streaming.is_some() && !t.restarting && t.seq - t.acked < win
        }) else { return };
        let deadline = Instant::now() + Duration::from_millis(180);
        t.resting_deadline = Some(deadline);
        // Fast path: if a watcher task is already sleeping (and no capture is in flight),
        // just bump its deadline in-place — zero task aborts and zero tokio::spawn calls at 120fps!
        if t.shot.is_none() && t.resting.as_ref().is_some_and(|job| !job.is_finished()) {
            return;
        }
        if let Some(job) = t.resting.take() {
            job.abort();
            // A capture cut short will not be answered: its window closes after the settle time, not the full budget.
            if let Some(shot) = t.shot.as_mut() {
                shot.settle();
            }
        }
        let (me, id) = (Arc::downgrade(self), id.to_owned());
        let job = tokio::spawn(async move {
            loop {
                let target = {
                    let Some(me) = me.upgrade() else { return };
                    let tabs = me.tabs.lock().unwrap();
                    let Some(t) = tabs.get(&id).filter(|t| {
                        let win = if t.raw_stream { RAW_FRAME_WINDOW } else { FRAME_WINDOW };
                        t.visible && !t.loading && !t.rested && t.streaming.is_some() && !t.restarting && t.seq - t.acked < win
                    }) else {
                        return;
                    };
                    match t.resting_deadline {
                        Some(d) => d,
                        None => return,
                    }
                };
                tokio::time::sleep_until(tokio::time::Instant::from_std(target)).await;
                let Some(me) = me.upgrade() else { return };
                let ready = {
                    let mut tabs = me.tabs.lock().unwrap();
                    let Some(t) = tabs.get_mut(&id).filter(|t| t.visible && !t.loading && !t.rested && t.streaming.is_some() && !t.restarting && t.seq - t.acked < FRAME_WINDOW) else {
                        return;
                    };
                    if let Some(d) = t.resting_deadline {
                        if d > Instant::now() {
                            // A newer frame pushed the deadline forward; keep sleeping in the same task.
                            None
                        } else {
                            t.resting_deadline = None;
                            Some((t.clone(), t.generation, t.seq, t.auto.nav_started()))
                        }
                    } else {
                        return;
                    }
                };
                let Some((t, generation, seq, navigation)) = ready else { continue };
                let Ok(b) = me.browser_of(&t) else { return };
                if !me.open_shot(&id, generation) {
                    return;
                }
                let r = b.cdp.send("Page.captureScreenshot", json!({"format":"png", "optimizeForSpeed":true}), Some(&t.session)).await;
                // Chrome's own frames of the capture trail its answer: the window stays open a little longer.
                if let Some(shot) = me.tabs.lock().unwrap().get_mut(&id).and_then(|t| t.shot.as_mut()).filter(|s| s.generation == generation) {
                    shot.settle();
                }
                let Ok(r) = r else { return };
                let Some(data) = r["data"].as_str() else { return };
                let (width, height, scale) = frame_geometry(data, Some(t.width as f64), Some(t.height as f64), stream_scale(t.scale));
                let next_seq = seq + 1;
                let frame = json!({"id":id,"generation":generation,"seq":next_seq,"mime":"image/png","data":data,"width":width,"height":height,"scale":scale});
                let encoded = me.encode_frame(&t.app_id, frame);
                let mut tabs = me.tabs.lock().unwrap();
                let Some(t) = tabs.get_mut(&id).filter(|t| {
                    t.visible
                        && !t.loading
                        && t.auto.nav_started() == navigation
                        && t.streaming.is_some()
                        && !t.restarting
                        && t.generation == generation
                        && t.seq == seq
                        && t.seq - t.acked < FRAME_WINDOW
                }) else {
                    return;
                };
                t.seq = next_seq;
                t.rested = true;
                if let Some(encoded) = encoded {
                    me.publish_frame(t, encoded);
                } else {
                    t.sent = None;
                }
                return;
            }
        });
        t.resting = Some(job.abort_handle());
    }

    /// An event socket of `app` lost frames to lag (it fell behind the host's frame ring, ws.rs). A page whose ack window
    /// the lost frames filled waits for its viewer to ack them, which it never will: Chrome is held back and no resting
    /// frame is due. So the socket is sent the newest frame of each of the app's pages again, in its current stream, and
    /// the viewer acks it as any other. Nothing is acked or captured for the app here: the socket that lagged may be no
    /// viewer at all (an agent run), and the app's other sockets may have drawn every frame.
    ///
    /// `rx` is moved past every frame sent so far, in the same critical section as the newest are taken (every frame is
    /// sent under the page table's lock, [`Chromium::send_frame`]): each later frame reaches the socket through `rx`, and
    /// nothing older than these comes after them.
    pub(crate) fn latest_frames(&self, app: &str, rx: &mut tokio::sync::broadcast::Receiver<Arc<crate::state::Frame>>) -> Vec<Arc<crate::state::Frame>> {
        let tabs = self.tabs.lock().unwrap();
        *rx = rx.resubscribe();
        tabs.values().filter(|t| t.app_id == app).filter_map(|t| t.sent.clone()).collect()
    }

    /// Open the capture window (see [`Shot`]) for a resting capture of stream `generation`; `false` when the stream is
    /// gone. A task closes it once its time is up, and sends the frame held back meanwhile if the page changed.
    fn open_shot(self: &Arc<Self>, id: &str, generation: u64) -> bool {
        {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id).filter(|t| t.generation == generation && t.streaming.is_some() && !t.restarting) else { return false };
            match t.shot.as_mut() {
                // A capture right after another one's window: the window stays open for it too.
                Some(shot) => shot.until = Instant::now() + SHOT_BUDGET,
                None => t.shot = Some(Shot::new(generation, t.last_frame)),
            }
        }
        let (me, id) = (Arc::downgrade(self), id.to_owned());
        tokio::spawn(async move {
            loop {
                let Some(this) = me.upgrade() else { return };
                let left = {
                    let tabs = this.tabs.lock().unwrap();
                    match tabs.get(&id).and_then(|t| t.shot.as_ref()).filter(|s| s.generation == generation) {
                        None => return,
                        Some(shot) => shot.until.checked_duration_since(Instant::now()),
                    }
                };
                match left {
                    // The deadline moves (a capture's answer brings it forward): look again every so often.
                    Some(left) => {
                        drop(this);
                        tokio::time::sleep(left.min(Duration::from_millis(40))).await;
                    }
                    None => return this.close_shot(&id, generation),
                }
            }
        });
        true
    }

    /// The capture window is over: the frame held back during it goes to the app if the page changed meanwhile, as soon as
    /// the app's ack window has room for it.
    pub(super) fn close_shot(self: &Arc<Self>, id: &str, generation: u64) {
        let held = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id).filter(|t| t.shot.as_ref().is_some_and(|s| s.generation == generation) && t.generation == generation) else { return };
            match t.shot.take().and_then(Shot::finish) {
                Some(frame) if t.seq - t.acked >= FRAME_WINDOW => {
                    t.deferred = Some(frame);
                    None
                }
                held => held,
            }
        };
        if let Some(frame) = held {
            self.screencast_frame(id, frame, None);
        }
    }

    /// Bind the page to view `instance`. `fence`: the caller's fencing token (the Browser passes its take's owner-record
    /// epoch). A fenced adoption goes through only with a token above every token this page was adopted with; the check
    /// and the rebinding happen under the page's stream lock, which every adoption holds, so a mover whose adoption
    /// arrives late cannot take the page back from a later winner (`{adopted: false, reason: "fenced", fence}`). The token
    /// is echoed on success. Tokenless adoptions (older callers) are accepted only while no fenced adoption went
    /// through for this page, or by the view the page is already bound to: after fencing took part, a tokenless caller
    /// cannot rebind the page away from the fenced winner (`fenced`; it makes a replacement page instead).
    ///
    /// Every adoption that goes through (tokenless re-adoption by the bound view too) starts a new ownership
    /// generation, which refuses view-scoped ops that arrived before it ([`Tab::check_owner`]).
    ///
    /// Once the page is rebound the answer is `adopted: true`, whatever happens after: the rebinding is the commit
    /// point, and an error after it would tell the caller nothing was bound while the host binds the page to it (the
    /// Browser would then drop its recovery marker for a page it does hold). A frame stream that could not be restarted
    /// is reported as `streamError` instead; the caller's next `show` (or `setBounds`) restarts it.
    ///
    /// A page change the previous owner issued and that has not settled ([`PageAuto::begin_mutation`]: a `focus`
    /// paused in an `onfocus` alert) would keep changing the page after the handover, so the adoption waits for it
    /// under the stream lock (no new view change can be issued meanwhile), and is refused (`conflict`, reason
    /// `change_in_flight`) while a dialog holds it or when it does not settle in time. The app answers the dialog
    /// (`answerDialog` is not view-scoped; a dialog also closes by itself after its backstop) and adopts again.
    ///
    /// The stream restart and history refresh are issued under the lock, so they are ordered before any command the
    /// new owner issues after it, and awaited after it is dropped: a stalled engine does not hold the page's lock.
    pub async fn adopt(self: &Arc<Self>, id: &str, app: &str, instance: &str, fence: Option<u64>) -> MiniResult<Value> {
        let t = self.tab_of(id, app)?;
        let guard = t.stream_lock.clone().lock_owned().await;
        let is_refused = |t: &Tab| match fence {
            Some(fence) => fence <= t.adopt_fence,
            None => t.adopt_fence > 0 && t.view_instance != instance,
        };
        let t = self.tab_of(id, app)?;
        if is_refused(&t) {
            return Ok(json!({"id":id,"adopted":false,"reason":"fenced","fence":t.adopt_fence}));
        }
        settle_changes(&t.auto).await?;
        let (session, spec) = {
            let mut tabs = self.tabs.lock().unwrap();
            let t = match tabs.get_mut(id) {
                None => return Err(MiniError::not_found("That page is not open.")),
                Some(t) if t.app_id != app => return Err(MiniError::forbidden("That page belongs to another app.")),
                Some(t) => t,
            };
            // Under the stream lock since the check above: nothing that could change the answer ran in between.
            if is_refused(t) {
                return Ok(json!({"id":id,"adopted":false,"reason":"fenced","fence":t.adopt_fence}));
            }
            // Checked and rebound in one critical section (and under the stream lock every adoption holds).
            t.view_instance = instance.to_owned();
            t.adopted = true;
            t.owner_gen += 1;
            if let Some(fence) = fence { t.adopt_fence = fence; }
            // A fresh stream with a fresh ack window (as `start_screencast(force)`), or none for a hidden page.
            t.new_stream();
            // The previous view's scroll gesture is over for this one: it never sends that gesture's end.
            t.scroll.reset();
            if let Some(job) = t.scroll_watch.take() { job.abort(); }
            let spec = t.visible.then(|| {
                t.streaming = None;
                t.restarting = true;
                t.stream_spec()
            });
            (t.session.clone(), spec)
        };
        let restart_gen = self.tabs.lock().unwrap().get(id).map(|t| t.generation);
        let b = self.browser_of(&t);
        let issued = b.as_ref().map_err(Clone::clone).and_then(|b| {
            let stream = match spec {
                None => None,
                Some(spec) => Some((
                    b.cdp.issue("Page.stopScreencast", json!({}), Some(&session))?,
                    b.cdp.issue("Page.startScreencast", spec.screencast_params(), Some(&session))?,
                    spec,
                )),
            };
            Ok((stream, b.cdp.issue("Page.getNavigationHistory", json!({}), Some(&session)).ok()))
        });
        drop(guard);

        let mut stream_error = None;
        let history = match issued {
            Ok((stream, history)) => {
                if let Some((stop, start, spec)) = stream {
                    // A stop with no stream to stop is refused; the start decides.
                    let _ = stop.wait().await;
                    let started = start.wait().await;
                    self.finish_restart(id, restart_gen, started.as_ref().ok().map(|_| spec));
                    if let Err(e) = started { stream_error = Some(e.message); }
                }
                history
            }
            Err(e) => {
                if spec.is_some() {
                    self.finish_restart(id, restart_gen, None);
                    stream_error = Some(e.message);
                }
                None
            }
        };
        if let Some(e) = &stream_error {
            tracing::warn!(page = %id, "adopted, but the frame stream did not restart: {e}");
        }
        if let Some(h) = history {
            if let Ok(h) = h.wait().await {
                self.apply_history(id, &h);
            }
        }
        // The page can only have gone (closed by the host, the app stopped) since the rebinding; then there is nothing
        // left to describe, but the adoption itself still happened.
        let mut out = match self.tab_of(id, app) {
            Ok(t) => json!({"id":id,"adopted":true,"engine":t.pack,"kind":"offscreen","url":t.url,"title":t.title,"loading":t.loading,"canGoBack":t.can_go_back,"canGoForward":t.can_go_forward,"generation":t.generation,"muted":t.muted}),
            Err(_) => json!({"id":id,"adopted":true,"kind":"offscreen"}),
        };
        if let Some(fence) = fence { out["fence"] = json!(fence); }
        if let Some(e) = stream_error { out["streamError"] = json!(e); }
        Ok(out)
    }

    /// Bookkeeping once an adoption's stream restart was answered, unless a later restart (a `show`, `setBounds`, or
    /// another adoption: a newer frame generation) took over since: its own answer decides then.
    fn finish_restart(self: &Arc<Self>, id: &str, gen: Option<u64>, streaming: Option<StreamSpec>) {
        let current = {
            let mut tabs = self.tabs.lock().unwrap();
            match tabs.get_mut(id) {
                Some(tab) if Some(tab.generation) == gen => {
                    // Messages on the CDP socket are ordered: every frame of the old stream came before this reply.
                    tab.stream_started_at = Instant::now();
                    tab.restarting = false;
                    tab.acked = tab.seq;
                    tab.streaming = streaming;
                    true
                }
                _ => false,
            }
        };
        if current && streaming.is_some() {
            self.resting_frame(id);
        }
    }

    fn apply_history(&self, id: &str, h: &Value) {
        let cur = h["currentIndex"].as_i64().unwrap_or(0);
        let len = h["entries"].as_array().map_or(0, Vec::len) as i64;
        self.update(id, |t| {
            t.can_go_back = cur > 0;
            t.can_go_forward = cur + 1 < len;
        });
    }

    /// What `look` says of the element at that point, also inside a frame of another site: the page's own script cannot see into such a
    /// frame, so its document is asked in turn.
    async fn look_at(&self, id: &str, app: &str, look: &str, mut x: f64, mut y: f64) -> MiniResult<Value> {
        let mut found = self.eval(id, app, &format!("((x,y)=>{{{DESCEND}{look}}})({x},{y})")).await?;
        let (t, b) = self.owned(id, app)?;
        let mut at = (t.session.clone(), None);
        for _ in 0..8 {
            let Some(within) = found.as_object_mut().and_then(|f| f.remove("within")) else { break };
            let (Some(inner_x), Some(inner_y)) = (within[0].as_f64(), within[1].as_f64()) else { break };
            let ask = |script: &str, x: f64, y: f64, by_value: bool, (session, context): &(String, Option<i64>)| {
                let mut p = json!({ "expression": format!("((x,y)=>{{{DESCEND}{script}}})({x},{y})"), "returnByValue": by_value, "objectGroup": "mini-look" });
                if let Some(c) = context {
                    p["contextId"] = json!(c);
                }
                let (cdp, session) = (b.cdp.clone(), session.clone());
                async move { cdp.send("Runtime.evaluate", p, Some(&session)).await }
            };
            // A frame that goes away meanwhile: what the page around it says stands.
            let Ok(element) = ask("return e;", x, y, false, &at).await else { break };
            let Some(object) = element["result"]["objectId"].as_str() else { break };
            let node = b.cdp.send("DOM.describeNode", json!({ "objectId": object }), Some(&at.0)).await;
            b.cdp.post("Runtime.releaseObjectGroup", json!({ "objectGroup": "mini-look" }), Some(&at.0));
            let Some((session, context)) = node.ok().and_then(|n| t.auto.frame_main_ctx(n["node"]["frameId"].as_str()?)) else { break };
            at = (session, Some(context));
            (x, y) = (inner_x, inner_y);
            match ask(look, x, y, true, &at).await {
                Ok(r) if r["result"]["value"].is_object() => found = r["result"]["value"].clone(),
                _ => break,
            }
        }
        if let Some(f) = found.as_object_mut() {
            f.remove("within");
        }
        Ok(found)
    }

    /// `menu`: the question is for a right-click just made there, so the answer also says `menuTaken` when the page has a menu of its own.
    pub async fn hit_test(&self, id: &str, app: &str, x: f64, y: f64, menu: bool) -> MiniResult<Value> {
        if !menu {
            return self.look_at(id, app, HIT, x, y).await;
        }
        let (t, asked) = (self.owned(id, app)?.0, Instant::now());
        let (hit, taken) = tokio::join!(self.look_at(id, app, HIT, x, y), t.auto.menu_taken(asked));
        let mut hit = hit?;
        if taken && hit.is_object() {
            hit["menuTaken"] = json!(true);
        }
        Ok(hit)
    }

    pub(super) async fn update_cursor(&self, id: &str, app: &str, x: f64, y: f64) {
        let res = self.look_at(id, app, CURSOR_HIT, x, y).await;
        let changed = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else { return };
            t.cursor_busy = false;
            t.cursor_at = Some(Instant::now());
            if let Ok(v) = res {
                let cursor = v["cursor"].as_str().filter(|s| *s != "auto").unwrap_or("default");
                if cursor != t.cursor {
                    t.cursor = cursor.to_owned();
                    Some(t.cursor.clone())
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let Some(cursor) = changed {
            self.page_event(app, id, "cursor", json!({"cursor": cursor}));
        }
    }

    pub async fn edit(&self, id: &str, app: &str, who: Acting<'_>, args: &Value) -> MiniResult<Value> {
        let command = args["command"].as_str().or_else(|| args["action"].as_str()).unwrap_or("");
        if !matches!(command, "copy" | "cut" | "paste" | "selectAll" | "undo" | "redo") {
            return Err(MiniError::invalid("Unknown editing command."));
        }
        let paste = if command == "paste" && args.get("text").is_some() {
            Some(text_of(args, "text", 1024 * 1024)?.ok_or_else(|| MiniError::invalid("text must be a string."))?)
        } else {
            None
        };
        // Checked before the selection is read, so a former view cannot read what the page's new view selected.
        let ticket = self.act_ticket(id, app, who)?;
        let text = if matches!(command, "copy" | "cut") {
            let (t, b) = self.owned(id, app)?;
            let expression = r#"(()=>{if(!document.hasFocus())return null;let d=document,e=d.activeElement;for(let n=0;e&&n<32;n++){if(e.shadowRoot?.activeElement){e=e.shadowRoot.activeElement;continue;}if(e.tagName==='IFRAME'){try{if(e.contentDocument){d=e.contentDocument;e=d.activeElement;continue;}}catch{}return null;}break;}return e&&typeof e.selectionStart==='number'?e.value.slice(e.selectionStart,e.selectionEnd):d.getSelection()?.toString()||'';})()"#;
            let mut selected = json!("");
            for (session, context) in t.auto.page_contexts() {
                if let Ok(r) = b.cdp.send("Runtime.evaluate", json!({"expression":expression,"contextId":context,"returnByValue":true}), Some(&session)).await {
                    if let Some(text) = r["result"]["value"].as_str() {
                        selected = json!(text);
                        break;
                    }
                }
            }
            selected
        } else {
            Value::Null
        };
        let (method, params) = match paste {
            Some(text) => ("Input.insertText", json!({"text":text})),
            None => ("Input.dispatchKeyEvent", json!({"type":"rawKeyDown","commands":[command]})),
        };
        // Issued under the ownership check (an adoption since the op arrived refuses it, even A→B→A), awaited after.
        let (t, b, guard) = self.act_lock(id, app, ticket).await?;
        let issued = b.cdp.issue(method, params, Some(&t.session))?;
        drop(guard);
        wait_guarded(&t, issued).await?;
        Ok(if text.is_null() { json!({"ok":true}) } else { json!({"ok":true,"text":text}) })
    }

    pub(super) async fn refresh_history(&self, id: &str) {
        let t = { self.tabs.lock().unwrap().get(id).cloned() };
        let Some(t) = t else { return };
        let Ok(b) = self.browser_of(&t) else { return };
        if let Ok(h) = b.cdp.send("Page.getNavigationHistory", json!({}), Some(&t.session)).await {
            self.apply_history(id, &h);
        }
    }

    /// Reports "navigated" for the page's address once its history has been read (the report carries back/forward).
    pub(super) fn navigation_event(self: &Arc<Self>, id: &str) {
        let mut previous = None;
        self.update(id, |t| {
            t.announcing += 1;
            t.announced += 1;
            previous = Some(t.clone());
        });
        let Some(previous) = previous else { return };
        let (me, id) = (self.clone(), id.to_owned());
        tokio::spawn(async move {
            me.refresh_history(&id).await;
            let mut owed = false;
            me.update(&id, |t| {
                t.announcing = t.announcing.saturating_sub(1);
                owed = t.announcing == 0 && std::mem::take(&mut t.owed);
            });
            let t = { me.tabs.lock().unwrap().get(&id).cloned() };
            let Some(t) = t else { return };
            let state = json!({"url":t.url,"title":t.title,"canGoBack":t.can_go_back,"canGoForward":t.can_go_forward,"opened":!t.not_opened});
            // Only a newer report takes this one's place, never a load that merely starts: Chrome can say once more that the
            // page is loading after its document has arrived, and the app would then never hear where the page went.
            if t.url == previous.url && t.announced == previous.announced {
                me.page_event(&t.app_id, &id, "navigated", state.clone());
            }
            if owed && !t.loading {
                me.page_event(&t.app_id, &id, "loaded", state);
            }
        });
    }

    /// Reports the document's one "loaded". It follows the document's "navigated": a load can end while that report is
    /// still waiting for the history, and an app that heard "loaded" first would act on the address the tab had before
    /// (a redirect's source, say). So it is held until every pending "navigated" is out.
    pub(super) fn loaded_event(self: &Arc<Self>, id: &str) {
        let mut now = None;
        self.update(id, |t| {
            if t.announcing == 0 {
                now = Some(t.clone());
            } else {
                t.owed = true;
            }
        });
        if let Some(t) = now {
            self.page_event(&t.app_id, id, "loaded", json!({"url":t.url,"title":t.title,"canGoBack":t.can_go_back,"canGoForward":t.can_go_forward}));
        }
    }

    pub async fn inspect_mode(&self, id: &str, app: &str, args: &Value) -> MiniResult<String> {
        let t = self.tab_of(id, app)?;
        let mode = args["mode"].as_str().unwrap_or("open");
        if !matches!(mode, "open" | "pick" | "point") {
            return Err(MiniError::invalid("inspect mode must be open, pick or point."));
        }
        if mode != "open" || args.get("x").is_some() || args.get("y").is_some() {
            self.simple(id, app, "DOM.enable", json!({})).await?;
            self.simple(id, app, "Overlay.enable", json!({})).await?;
            if mode == "pick" {
                self.simple(
                    id,
                    app,
                    "Overlay.setInspectMode",
                    json!({"mode":"searchForNode","highlightConfig":{"showInfo":true,"contentColor":{"r":65,"g":140,"b":245,"a":0.3}}}),
                )
                .await?;
            } else {
                let (x, y) = (coordinate(args, "x")?, coordinate(args, "y")?);
                let node =
                    self.simple(id, app, "DOM.getNodeForLocation", json!({"x":x.round() as i64,"y":y.round() as i64,"includeUserAgentShadowDOM":true})).await?;
                self.simple(
                    id,
                    app,
                    "Overlay.highlightNode",
                    json!({"backendNodeId":node["backendNodeId"],"highlightConfig":{"showInfo":true,"contentColor":{"r":65,"g":140,"b":245,"a":0.3}}}),
                )
                .await?;
                let b = self.browser_of(&t)?;
                if let (Some(broker), Some(node)) = (b.inspector.lock().unwrap().as_ref(), node["backendNodeId"].as_i64()) {
                    broker.select(&t.target, node);
                }
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    b.cdp.post("Overlay.hideHighlight", json!({}), Some(&t.session));
                });
            }
        }
        self.inspector_title(id, app)
    }
}

pub(in crate::engines) fn coordinate(args: &Value, key: &str) -> MiniResult<f64> {
    args[key]
        .as_f64()
        .filter(|n| n.is_finite() && *n >= 0.0 && *n <= 1_000_000.0)
        .ok_or_else(|| MiniError::invalid(format!("{key} must be a viewport coordinate.")))
}

/// Wait (holding the page's stream lock) until no view change is in flight on the page; refused while a dialog holds
/// one, or when one does not settle within [`cdp::CALL_TIMEOUT`]. Every wake-up is rechecked: the signal also fires
/// for login prompts, which do not hold page scripts.
async fn settle_changes(auto: &PageAuto) -> MiniResult<()> {
    let deadline = tokio::time::Instant::now() + cdp::CALL_TIMEOUT;
    loop {
        let notified = auto.signal.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        if auto.mutations_in_flight() == 0 {
            return Ok(());
        }
        let dialog = auto.dialog_open();
        if dialog || tokio::time::timeout_at(deadline, &mut notified).await.is_err() {
            let message = if dialog {
                "A change on this page is waiting on a dialog. Answer it (answerDialog), then adopt the page again."
            } else {
                "A change on this page has not finished. Adopt the page again shortly."
            };
            return Err(MiniError::new(ErrorCode::Conflict, message).with_detail(json!({ "code": "conflict", "reason": "change_in_flight", "dialogOpen": dialog })));
        }
    }
}
