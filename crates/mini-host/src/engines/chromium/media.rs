//! Per-document media muting and audibility. The browser's launch flags never mute user stores.
use super::*;

const HOOK: &str = r#"(()=>{
 if(window.__miniAudio)return;
 let muted=INITIAL, last=null;
 const media=new Set(), saved=new WeakMap(), graphs=new Map();
 const prop=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'muted');
 const track=e=>{if(!media.has(e)){media.add(e);saved.set(e,prop.get.call(e));}if(muted)prop.set.call(e,true);};
 Object.defineProperty(HTMLMediaElement.prototype,'muted',{...prop,
   get(){return prop.get.call(this)},set(v){saved.set(this,!!v);media.add(this);prop.set.call(this,muted||!!v)}});
 const play=HTMLMediaElement.prototype.play;
 HTMLMediaElement.prototype.play=function(...args){track(this);return play.apply(this,args)};
 const connect=AudioNode.prototype.connect, disconnect=AudioNode.prototype.disconnect;
 const graph=ctx=>{
   if(graphs.has(ctx))return graphs.get(ctx);
   const gain=ctx.createGain(), meter=ctx.createAnalyser();meter.fftSize=256;gain.gain.value=muted?0:1;
   connect.call(gain,meter);connect.call(meter,ctx.destination);
   const g={gain,meter,samples:new Float32Array(256)};graphs.set(ctx,g);return g;
 };
 AudioNode.prototype.connect=function(dest,...args){
   const original=dest;
   if(dest===this.context.destination && !(this.context instanceof OfflineAudioContext))dest=graph(this.context).gain;
   const result=connect.call(this,dest,...args);return result===dest?original:result;
 };
 AudioNode.prototype.disconnect=function(...args){
   if(args[0]===this.context.destination && graphs.has(this.context))args[0]=graphs.get(this.context).gain;
   return disconnect.apply(this,args);
 };
 const scan=root=>{root.querySelectorAll('audio,video').forEach(track);root.querySelectorAll('*').forEach(e=>{if(e.shadowRoot)scan(e.shadowRoot)});};
 const report=()=>{
   let audible=false;
   for(const e of media){if(!e.isConnected && e.paused){media.delete(e);continue;}if(!e.paused&&!e.ended&&!e.muted&&e.volume>0&&e.readyState>=2&&(e instanceof HTMLAudioElement||e.webkitAudioDecodedByteCount>0||e.audioTracks?.length>0))audible=true;}
   for(const [ctx,g] of graphs){if(ctx.state==='closed'){graphs.delete(ctx);continue;}if(ctx.state==='running'){g.meter.getFloatTimeDomainData(g.samples);audible ||= g.samples.some(v=>Math.abs(v)>0.0001);}}
   audible=audible&&!muted;
   if(audible!==last){last=audible;try{window[BIND](JSON.stringify({audible}))}catch{}}
 };
 window.__miniAudio={set(value){muted=!!value;scan(document);for(const e of media)prop.set.call(e,muted||saved.get(e)||false);for(const g of graphs.values())g.gain.gain.value=muted?0:1;report();}};
 document.addEventListener('play',e=>{if(e.target instanceof HTMLMediaElement){track(e.target);report()}},true);
 for(const event of ['pause','ended','volumechange','playing'])document.addEventListener(event,report,true);
 new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n.nodeType===1){if(n.matches('audio,video'))track(n);scan(n);}}).observe(document,{childList:true,subtree:true});
 scan(document);setInterval(report,200);report();
})()"#;

impl Chromium {
    pub(super) async fn media_setup(&self, b: &Arc<Browser>, session: &str) {
        let Some((id, t)) = self.tab_any_session(&b.pack, b.store, Some(session)) else { return };
        let bind = format!("{}_media", t.auto.bind);
        let source = HOOK.replace("INITIAL", if t.muted { "true" } else { "false" }).replace("BIND", &json!(bind).to_string());
        let _ = b.cdp.send("Runtime.addBinding", json!({"name":bind}), Some(session)).await;
        let _ = b.cdp.send("Page.addScriptToEvaluateOnNewDocument", json!({"source":source,"runImmediately":true}), Some(session)).await;
        self.update(&id, |t| {
            t.media_scripts.remove(session);
        });
    }

    pub async fn set_muted(&self, id: &str, app: &str, muted: bool) -> MiniResult<Value> {
        let (t, b) = self.owned(id, app)?;
        let _guard = t.stream_lock.lock().await;
        let t = self.tab_of(id, app)?;
        self.update(id, |t| t.muted = muted);
        let mut sessions = vec![t.session.clone()];
        sessions.extend(t.auto.children().into_iter().map(|(s, _)| s));
        let script = format!("window.__miniAudio?.set({muted})");
        for session in sessions {
            let r = b.cdp.send("Page.addScriptToEvaluateOnNewDocument", json!({"source":script}), Some(&session)).await?;
            if let Some(old) = t.media_scripts.get(&session) {
                let _ = b.cdp.send("Page.removeScriptToEvaluateOnNewDocument", json!({"identifier":old}), Some(&session)).await;
            }
            if let Some(key) = r["identifier"].as_str() {
                self.update(id, |t| {
                    t.media_scripts.insert(session.clone(), key.into());
                });
            }
        }
        for (session, ctx) in t.auto.page_contexts() {
            let _ = b.cdp.send("Runtime.evaluate", json!({"expression":script,"contextId":ctx}), Some(&session)).await;
        }
        if muted {
            self.page_event(app, id, "audible", json!({"audible":false,"muted":true}));
        }
        Ok(json!({"ok":true,"muted":muted}))
    }

    pub(super) fn clear_audio(&self, id: &str, session: &str, ctx: Option<i64>) {
        let t = { self.tabs.lock().unwrap().get(id).cloned() };
        let Some(t) = t else { return };
        let before = !t.muted && t.audio.values().any(|v| *v);
        let mut after = false;
        self.update(id, |t| {
            t.audio.retain(|(s, c), _| s != session || ctx.is_some_and(|ctx| ctx != *c));
            after = !t.muted && t.audio.values().any(|v| *v);
        });
        if before != after {
            self.page_event(&t.app_id, id, "audible", json!({"audible":after,"muted":t.muted}));
        }
    }

    pub(super) fn media_binding(&self, pack: &str, store: Store, session: Option<&str>, p: &Value) -> bool {
        let Some((id, t)) = self.tab_any_session(pack, store, session) else { return false };
        if p["name"].as_str() != Some(format!("{}_media", t.auto.bind).as_str()) {
            return false;
        }
        let value = serde_json::from_str::<Value>(p["payload"].as_str().unwrap_or("")).ok();
        if let (Some(audible), Some(ctx), Some(session)) = (value.and_then(|v| v["audible"].as_bool()), p["executionContextId"].as_i64(), session) {
            let before = !t.muted && t.audio.values().any(|v| *v);
            let mut after = false;
            self.update(&id, |t| {
                t.audio.insert((session.into(), ctx), audible);
                after = !t.muted && t.audio.values().any(|v| *v);
            });
            if before != after {
                self.page_event(&t.app_id, &id, "audible", json!({"audible":after,"muted":t.muted}));
            }
        }
        true
    }
}
