//! Presenter and human interaction operations, kept separate from the CDP event pump.
use super::*;

// Descend through open shadow roots and same-origin frames; retain the document for selection.
const HIT: &str = r#"(x,y) => {
  let d=document, e=d.elementFromPoint(x,y);
  for(let n=0;e && n<32;n++) {
    const child=e.shadowRoot?.elementFromPoint(x,y);
    if(child && child!==e){e=child;continue;}
    if(e.tagName==='IFRAME') { try {
      const r=e.getBoundingClientRect(), next=e.contentDocument;
      if(next){x-=r.left+e.clientLeft;y-=r.top+e.clientTop;d=next;e=d.elementFromPoint(x,y);continue;}
    }catch{}}
    break;
  }
  let a=null, media=null, editable=false;
  for(let p=e;p;p=p.parentElement||p.getRootNode()?.host){
    if(!a && p.matches?.('a[href]'))a=p;
    if(!media && p.matches?.('img,video,audio'))media=p;
    editable ||= !!p.isContentEditable || (p.matches?.('input,textarea') && !p.disabled && !p.readOnly);
  }
  const selection=e?.matches?.('input,textarea') && typeof e.selectionStart==='number'
    ? e.value.slice(e.selectionStart,e.selectionEnd) : d.getSelection()?.toString()||'';
  return {linkUrl:a?.href,linkText:a?.textContent||undefined,
    mediaType:media?({IMG:'image',VIDEO:'video',AUDIO:'audio'}[media.tagName]):null,
    srcUrl:media?.currentSrc||media?.src||undefined,selectionText:selection,isEditable:editable,
    tagName:e?.tagName?.toLowerCase(),cursor:e?d.defaultView.getComputedStyle(e).cursor:'default'};
}"#;

impl Chromium {
    pub(in crate::engines) fn inspector_title(&self, id: &str, app: &str) -> MiniResult<String> {
        let t = self.tab_of(id, app)?;
        Ok(format!("Developer Tools — {}", if t.title.is_empty() { &t.url } else { &t.title }))
    }

    pub(super) fn resting_frame(self: &Arc<Self>, id: &str) {
        let mut tabs = self.tabs.lock().unwrap();
        let Some(t) = tabs.get_mut(id).filter(|t| t.visible && !t.loading && t.streaming.is_some() && !t.restarting) else { return };
        if let Some(job) = t.resting.take() {
            job.abort();
        }
        let (generation, seq, navigation) = (t.generation, t.seq, t.auto.nav_started());
        let (me, id) = (Arc::downgrade(self), id.to_owned());
        let job = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(220)).await;
            let Some(me) = me.upgrade() else { return };
            let t = { me.tabs.lock().unwrap().get(&id).cloned() };
            let Some(t) =
                t.filter(|t| t.visible && !t.loading && t.auto.nav_started() == navigation && t.generation == generation && t.seq == seq && !t.restarting)
            else {
                return;
            };
            let Ok(b) = me.browser_of(&t) else { return };
            let Ok(r) = b.cdp.send("Page.captureScreenshot", json!({"format":"png", "optimizeForSpeed":true}), Some(&t.session)).await else { return };
            let Some(data) = r["data"].as_str() else { return };
            let (width, height, scale) = frame_geometry(data, Some(t.width as f64), Some(t.height as f64), t.scale);
            let mut tabs = me.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(&id).filter(|t| {
                t.visible
                    && !t.loading
                    && t.auto.nav_started() == navigation
                    && t.streaming.is_some()
                    && !t.restarting
                    && t.generation == generation
                    && t.seq == seq
            }) else {
                return;
            };
            t.seq += 1;
            me.emit(
                Event::new(
                    "webview.frame",
                    json!({"id":id,"generation":generation,"seq":t.seq,"mime":"image/png","data":data,"width":width,"height":height,"scale":scale}),
                )
                .for_app(&t.app_id),
            );
        });
        t.resting = Some(job.abort_handle());
    }

    pub async fn adopt(self: &Arc<Self>, id: &str, app: &str, instance: &str) -> MiniResult<Value> {
        let t = self.tab_of(id, app)?;
        let _guard = t.stream_lock.lock().await;
        let t = self.tab_of(id, app)?;
        self.update(id, |t| {
            t.view_instance = instance.to_owned();
            t.adopted = true;
        });
        if t.visible {
            self.start_screencast(id, true).await?;
        } else {
            self.update(id, |t| {
                t.generation += 1;
                t.acked = t.seq;
                t.held_ack.clear();
            });
        }
        self.refresh_history(id).await;
        let t = self.tab_of(id, app)?;
        Ok(
            json!({"id":id,"adopted":true,"engine":t.pack,"kind":"offscreen","url":t.url,"title":t.title,"loading":t.loading,"canGoBack":t.can_go_back,"canGoForward":t.can_go_forward,"generation":t.generation,"muted":t.muted}),
        )
    }

    pub async fn hit_test(&self, id: &str, app: &str, x: f64, y: f64) -> MiniResult<Value> {
        self.eval(id, app, &format!("({HIT})({x},{y})")).await
    }

    pub(super) async fn update_cursor(&self, id: &str, app: &str, x: f64, y: f64) {
        let Ok(t) = self.tab_of(id, app) else { return };
        if let Ok(v) = self.hit_test(id, app, x, y).await {
            let cursor = v["cursor"].as_str().filter(|s| *s != "auto").unwrap_or("default");
            if cursor != t.cursor {
                self.update(id, |t| t.cursor = cursor.to_owned());
                self.page_event(app, id, "cursor", json!({"cursor":cursor}));
            }
        }
    }

    pub async fn edit(&self, id: &str, app: &str, args: &Value) -> MiniResult<Value> {
        let command = args["command"].as_str().or_else(|| args["action"].as_str()).unwrap_or("");
        if !matches!(command, "copy" | "cut" | "paste" | "selectAll" | "undo" | "redo") {
            return Err(MiniError::invalid("Unknown editing command."));
        }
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
        if command == "paste" && args.get("text").is_some() {
            let text = text_of(args, "text", 1024 * 1024)?.ok_or_else(|| MiniError::invalid("text must be a string."))?;
            self.simple(id, app, "Input.insertText", json!({"text":text})).await?;
        } else {
            self.simple(id, app, "Input.dispatchKeyEvent", json!({"type":"rawKeyDown","commands":[command]})).await?;
        }
        Ok(if text.is_null() { json!({"ok":true}) } else { json!({"ok":true,"text":text}) })
    }

    pub(super) async fn refresh_history(&self, id: &str) {
        let t = { self.tabs.lock().unwrap().get(id).cloned() };
        let Some(t) = t else { return };
        let Ok(b) = self.browser_of(&t) else { return };
        if let Ok(h) = b.cdp.send("Page.getNavigationHistory", json!({}), Some(&t.session)).await {
            let cur = h["currentIndex"].as_i64().unwrap_or(0);
            let len = h["entries"].as_array().map_or(0, Vec::len) as i64;
            self.update(id, |t| {
                t.can_go_back = cur > 0;
                t.can_go_forward = cur + 1 < len;
            });
        }
    }

    pub(super) fn navigation_event(self: &Arc<Self>, id: &str, loaded: bool) {
        let previous = { self.tabs.lock().unwrap().get(id).cloned() };
        let Some(previous) = previous else { return };
        let navigation = previous.auto.nav_started();
        let (me, id) = (self.clone(), id.to_owned());
        tokio::spawn(async move {
            me.refresh_history(&id).await;
            let t = { me.tabs.lock().unwrap().get(&id).cloned() };
            if let Some(t) = t.filter(|t| t.url == previous.url && t.auto.nav_started() == navigation && (!loaded || !t.loading)) {
                me.page_event(
                    &t.app_id,
                    &id,
                    if loaded { "loaded" } else { "navigated" },
                    json!({"url":t.url,"title":t.title,"canGoBack":t.can_go_back,"canGoForward":t.can_go_forward}),
                );
            }
        });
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
