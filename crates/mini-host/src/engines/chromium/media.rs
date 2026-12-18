//! Per-document media muting and audibility. The browser's launch flags never mute user stores.
//!
//! `setMuted` answers `confirmed` only when every session registered the state for new documents and the running
//! document of every frame in every attached session's frame tree applied it (including frames whose context was not
//! known when it was issued: it waits for the browser to report them); `pending` when that is not done within
//! [`MUTE_WAIT`] (a JavaScript dialog withholds answers, a renderer is busy, a frame's context is not reported yet),
//! followed by a `muteState` page event once it is; and an error when a document, a registration or a binding refused
//! it, or a listed frame's document was never reported. A frame or session that went away meanwhile (detached, closed)
//! does not count. A document that went away while its frame stayed (it navigated) is not a confirmation: its successor
//! may have committed before the registration took effect, so the frame's current document is looked for and must
//! apply the state itself (or the frame must go away) before the mute is confirmed. The caller's `requestId` is echoed
//! in the answer and the event.
//!
//! Not covered: an out-of-process iframe the page has not attached yet is in no frame tree the host can read; its
//! session's setup reconciles it to the latest state when it attaches, without a confirmation.
use super::*;
use futures_util::stream::{FuturesUnordered, StreamExt};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::mpsc;

const HOOK: &str = r#"(()=>{
 if(window.__miniAudio)return;
 (SHARE)(window,p=>{try{window[BIND](JSON.stringify(p))}catch{}});
 let muted=INITIAL, last=null, timer=0;
 const media=new Set(), saved=new WeakMap(), graphs=new Map();
 const prop=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'muted');
 const arm=()=>{if(!timer)timer=setInterval(report,200);};
 const disarm=()=>{if(timer){clearInterval(timer);timer=0;}};
 const track=e=>{if(!media.has(e)){media.add(e);saved.set(e,prop.get.call(e));}if(muted)prop.set.call(e,true);if(!e.paused&&!e.ended)arm();};
 Object.defineProperty(HTMLMediaElement.prototype,'muted',{...prop,
   get(){return prop.get.call(this)},set(v){saved.set(this,!!v);media.add(this);prop.set.call(this,muted||!!v)}});
 const play=HTMLMediaElement.prototype.play;
 HTMLMediaElement.prototype.play=function(...args){track(this);arm();return play.apply(this,args)};
 const connect=AudioNode.prototype.connect, disconnect=AudioNode.prototype.disconnect;
 const graph=ctx=>{
   if(graphs.has(ctx))return graphs.get(ctx);
   const gain=ctx.createGain(), meter=ctx.createAnalyser();meter.fftSize=256;gain.gain.value=muted?0:1;
   connect.call(gain,meter);connect.call(meter,ctx.destination);
   const g={gain,meter,samples:new Float32Array(256)};graphs.set(ctx,g);arm();return g;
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
 const scan=(root,deep)=>{if(root.querySelectorAll)root.querySelectorAll('audio,video').forEach(track);if(root.shadowRoot)scan(root.shadowRoot,true);if(deep&&root.querySelectorAll)root.querySelectorAll('*').forEach(e=>{if(e.shadowRoot)scan(e.shadowRoot,true)});};
 const report=()=>{
   let audible=false, active=false;
   for(const e of media){if(!e.isConnected && e.paused){media.delete(e);continue;}if(!e.paused&&!e.ended){active=true;if(!e.muted&&e.volume>0&&e.readyState>=2&&(e instanceof HTMLAudioElement||e.webkitAudioDecodedByteCount>0||e.audioTracks?.length>0))audible=true;}}
   for(const [ctx,g] of graphs){if(ctx.state==='closed'){graphs.delete(ctx);continue;}active=true;if(ctx.state==='running'){g.meter.getFloatTimeDomainData(g.samples);audible ||= g.samples.some(v=>Math.abs(v)>0.0001);}}
   if(!active)disarm();
   audible=audible&&!muted;
   if(audible!==last){last=audible;try{window[BIND](JSON.stringify({audible}))}catch{}}
 };
 window.__miniAudio={set(value){muted=!!value;scan(document,true);for(const e of media)prop.set.call(e,muted||saved.get(e)||false);for(const g of graphs.values())g.gain.gain.value=muted?0:1;report();}};
 document.addEventListener('play',e=>{if(e.target instanceof HTMLMediaElement){track(e.target);arm();report()}},true);
 for(const event of ['pause','ended','volumechange','playing'])document.addEventListener(event,e=>{if(event==='playing'&&e.target instanceof HTMLMediaElement){track(e.target);arm();}report();},true);
 new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n.nodeType===1){if(n instanceof HTMLMediaElement)track(n);else if(n.childElementCount>0)n.querySelectorAll('audio,video').forEach(track);if(n.shadowRoot)scan(n.shadowRoot,true);}}).observe(document,{childList:true,subtree:true});
 scan(document,true);report();
})()"#;


/// How long `setMuted` waits for the documents' answers before it answers `pending` (it stops early when a dialog opens:
/// the page answers nothing until the dialog closes).
const MUTE_WAIT: Duration = if cfg!(test) { Duration::from_millis(1500) } else { Duration::from_secs(3) };
/// How long the answers to a `setMuted` are still collected after it answered `pending`: a dialog can be held for up to
/// [`crate::engines::autostate::MAX_HOLD`].
const LATE_ANSWER: Duration = Duration::from_secs(31 * 60);
/// How long `setMuted` waits for the browser to report the running document of a frame its frame tree lists but whose
/// context was not known, before it says that frame's mute is unconfirmed (a failure, never a confirmation).
const DISCOVERY_WAIT: Duration = if cfg!(test) { Duration::from_millis(400) } else { Duration::from_secs(10) };
const DISCOVERY_POLL: Duration = Duration::from_millis(if cfg!(test) { 5 } else { 50 });
/// The longest `requestId` a caller may attach to a `setMuted` (echoed in its answer and its `muteState` event).
pub(super) const MAX_REQUEST_ID: usize = 128;
/// Attempts at registering a session's media hook before it is left to the next `setMuted` (whose own registration
/// carries the hook).
const SETUP_ATTEMPTS: u32 = 3;
/// How long one registration attempt waits for its answers (one withheld past this is retried: a duplicate hook
/// registration is harmless, the hook installs itself once per document).
const SETUP_WAIT: Duration = if cfg!(test) { Duration::from_millis(300) } else { Duration::from_secs(20) };

fn setup_backoff(attempt: u32) -> Duration {
    Duration::from_millis(if cfg!(test) { 5 } else { 250 } << attempt)
}

/// Whether a session's media hook is registered for new documents.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum MediaHook {
    /// Both the hook's binding (its audibility reports) and its script registration were accepted.
    Ready,
    /// The last registration attempt failed (the message says how); new documents of the session have no hook (or a
    /// hook that cannot report) until a retry or a `setMuted` registers one.
    Failed(String),
}

/// The page-side screen-share tracker, one function expression (`assets/automation/page-share.js`), without its header
/// comment: the hook calls it with the window and a `send` that reports over the hook's binding.
const SHARE: &str = include_str!("../../../../../assets/automation/page-share.js");

fn hook_source(muted: bool, bind: &str) -> String {
    let share = SHARE.split_once("*/").map_or(SHARE, |(_, code)| code).trim().trim_end_matches(';');
    // `SHARE` goes in last so the tracker's own text is never taken for a placeholder.
    HOOK.replace("INITIAL", if muted { "true" } else { "false" }).replace("BIND", &json!(bind).to_string()).replace("SHARE", share)
}

/// The script that applies a mute state to a document: it installs the hook first when the document has none (its
/// registration failed, or the document predates it), so it never silently does nothing, and evaluates to `true` once
/// the state is applied. `setMuted` registers it for new documents and evaluates it in the running ones.
pub(super) fn mute_script(muted: bool, bind: &str) -> String {
    format!("(()=>{{{};window.__miniAudio.set({muted});return true}})()", hook_source(muted, bind))
}

/// What a `setMuted` command was for.
#[derive(Debug, Clone)]
enum Target {
    Binding(String),
    Register(String),
    /// A running document: its session, its context (`None`: the session's default one, its main frame's), and its
    /// frame when known (`None`: the session's main frame).
    Apply { session: String, ctx: Option<i64>, frame: Option<String> },
    /// The session's frame tree: the frames whose running document must apply the state.
    Frames(String),
}

impl Target {
    fn session(&self) -> &str {
        match self {
            Target::Binding(s) | Target::Register(s) | Target::Frames(s) | Target::Apply { session: s, .. } => s,
        }
    }
}

/// How one target answered.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Answer {
    Confirmed { document: bool },
    /// The session (and every frame it ran) went away: nothing left to mute there.
    Gone,
    /// The document went away but its frame may run a successor (a navigation): not a confirmation of that frame. The
    /// context (on the target's session) that answered so, when it was named.
    Replaced(Option<i64>),
    Failed(String),
}

enum Progress {
    /// The commands could not be issued (the engine stopped).
    Refused(MiniError),
    /// More commands were issued (the first batch, then each batch for frames found later).
    Issued(usize),
    Answer(Answer),
    Done(Tally),
}

#[derive(Debug, Clone, Default)]
struct Tally {
    answered: usize,
    documents: usize,
    failed: Vec<String>,
    /// A later `setMuted` took over before every frame was reached: this one's outcome is not known (and not needed).
    superseded: bool,
}

impl Tally {
    fn add(&mut self, a: Answer) {
        self.answered += 1;
        match a {
            Answer::Confirmed { document } => self.documents += usize::from(document),
            Answer::Gone | Answer::Replaced(_) => {}
            Answer::Failed(e) => self.failed.push(e),
        }
    }
}

/// What one `setMuted` has established so far, beyond the counts.
#[derive(Default)]
struct Coverage {
    /// Frames whose current document applied the state (or whose session went away).
    frames: HashSet<String>,
    /// Sessions whose default context (their main frame's document) applied it, or that went away.
    roots: HashSet<String>,
    /// Contexts (session, id) whose document went away: never the successor a frame waits for. A frame's next document
    /// is a newer context, which the browser reports.
    replaced: HashSet<(String, i64)>,
    /// Whether the last batch of answers had a replaced document (the next look waits a poll for its successor).
    churn: bool,
    /// Per session, its frames, main frame first (`Page.getFrameTree`).
    trees: Vec<(String, Vec<String>)>,
    /// Per session: how its hook's binding answered (`Ok` too when the hook was ready, so none was issued), and whether
    /// its registration was accepted. The hook is ready only with both.
    hooks: HashMap<String, (Option<Result<(), String>>, bool)>,
}

impl Coverage {
    fn note(&mut self, target: &Target, answer: &Answer, raw: &MiniResult<Value>) {
        let reached = matches!(answer, Answer::Confirmed { .. } | Answer::Gone);
        if let (Answer::Replaced(ctx), Target::Apply { session, .. }) = (answer, target) {
            self.churn = true;
            if let Some(c) = ctx {
                self.replaced.insert((session.clone(), *c));
            }
        }
        match target {
            Target::Binding(s) => {
                let r = match (answer, raw) {
                    (Answer::Failed(_), Err(e)) => Some(Err(e.message.clone())),
                    (Answer::Confirmed { .. }, _) => Some(Ok(())),
                    _ => None,
                };
                if let (Some(r), Some(h)) = (r, self.hooks.get_mut(s)) {
                    h.0 = Some(r);
                }
            }
            Target::Register(s) => {
                if let (Answer::Confirmed { .. }, Some(h)) = (answer, self.hooks.get_mut(s)) {
                    h.1 = true;
                }
            }
            Target::Apply { session, frame, .. } if reached => match frame {
                Some(f) => {
                    self.frames.insert(f.clone());
                }
                None => {
                    self.roots.insert(session.clone());
                }
            },
            Target::Apply { .. } => {}
            Target::Frames(s) => {
                if let (Answer::Confirmed { .. }, Ok(v)) = (answer, raw) {
                    if let Some(frames) = tree_frames(v) {
                        self.trees.push((s.clone(), frames));
                    }
                }
            }
        }
    }

    /// The frames whose running document has not applied the state yet: (session, frame, is the session's main frame).
    fn left(&self) -> Vec<(String, String, bool)> {
        let mut left = Vec::new();
        for (session, frames) in &self.trees {
            for (i, f) in frames.iter().enumerate() {
                if !self.frames.contains(f) && !(i == 0 && self.roots.contains(session)) {
                    left.push((session.clone(), f.clone(), i == 0));
                }
            }
        }
        left
    }
}

/// One `setMuted`'s task: what it reports to, and for which request.
struct MuteWorker {
    b: Arc<Browser>,
    id: String,
    t: Tab,
    seq: u64,
    muted: bool,
    request: Option<String>,
    tx: mpsc::UnboundedSender<Progress>,
    late: Arc<AtomicBool>,
}

/// A `Page.getFrameTree` answer's frame ids, the root first. `None` when the answer has no tree.
fn tree_frames(v: &Value) -> Option<Vec<String>> {
    fn walk(n: &Value, out: &mut Vec<String>) -> Option<()> {
        out.push(n["frame"]["id"].as_str()?.to_owned());
        for c in n["childFrames"].as_array().into_iter().flatten() {
            walk(c, out)?;
        }
        Some(())
    }
    let mut out = Vec::new();
    walk(&v["frameTree"], &mut out)?;
    Some(out)
}

/// An evaluation error that means the document is gone rather than that it refused.
fn document_gone(message: &str) -> bool {
    ["Cannot find context", "Cannot find default execution context", "Execution context was destroyed", "Inspected target navigated or closed", "Session with given id not found"]
        .iter()
        .any(|m| message.contains(m))
}

/// A `setMuted` answer or `muteState` event, with the caller's `requestId` when it gave one.
fn with_request(mut v: Value, request: Option<&str>) -> Value {
    if let Some(r) = request {
        v["requestId"] = json!(r);
    }
    v
}

impl Chromium {
    /// Install the media hook on `session` (the page's, or an out-of-process iframe's). Its initial mute state is read
    /// and its commands are issued under the stream lock, like `setMuted`'s, so the two are totally ordered on the
    /// session: a `setMuted` issued before is baked into the hook (its own registration runs first in new documents and
    /// installs the hook itself), and one issued after reaches the session after the hook (the session is already
    /// listed: a child is added before its setup starts). A running document whose context `setMuted` did not know yet
    /// is reconciled once the hook is installed. The answers are awaited without the lock; a refused or unanswered
    /// binding or registration is recorded ([`MediaHook::Failed`]) and retried with back-off, and a `setMuted`
    /// re-registers it. The hook is [`MediaHook::Ready`] only once both were accepted.
    pub(super) async fn media_setup(&self, b: &Arc<Browser>, session: &str) {
        for attempt in 0..SETUP_ATTEMPTS {
            if attempt > 0 {
                tokio::time::sleep(setup_backoff(attempt)).await;
            }
            let Some((id, t)) = self.tab_any_session(&b.pack, b.store, Some(session)) else { return };
            let bind = format!("{}_media", t.auto.bind);
            let (seq, issued) = {
                let _guard = t.stream_lock.lock().await;
                let Some(t) = self.tabs.lock().unwrap().get(&id).cloned() else { return };
                if attempt > 0 && t.media_hooks.get(session) == Some(&MediaHook::Ready) {
                    return; // a `setMuted` registered it meanwhile
                }
                let binding = b.cdp.issue("Runtime.addBinding", json!({"name":bind}), Some(session));
                let hook = b.cdp.issue("Page.addScriptToEvaluateOnNewDocument", json!({"source":hook_source(t.muted, &bind),"runImmediately":true}), Some(session));
                (t.mute_seq, [binding, hook])
            };
            let mut failure = None;
            for issued in issued {
                let answer = match issued {
                    Ok(issued) => issued.wait_timeout(SETUP_WAIT).await,
                    Err(e) => Err(e),
                };
                if let Err(e) = answer {
                    failure.get_or_insert(e.message);
                }
            }
            let _guard = t.stream_lock.lock().await;
            let Some(t) = self.tabs.lock().unwrap().get(&id).cloned() else { return };
            if let Some(failure) = failure {
                tracing::warn!(page = %id, session, attempt, error = %failure, "media hook registration failed");
                self.update(&id, |t| {
                    if t.media_hooks.get(session) != Some(&MediaHook::Ready) {
                        t.media_hooks.insert(session.to_owned(), MediaHook::Failed(failure));
                    }
                });
                continue;
            }
            self.update(&id, |t| {
                t.media_hooks.insert(session.to_owned(), MediaHook::Ready);
            });
            if t.mute_seq != seq {
                // A `setMuted` came after the hook: new documents get its registration; the running ones (whose contexts it
                // may not have known) get the latest state now, still under the lock so no later `setMuted` is overtaken.
                // The default context is the main frame's; same-process iframes are reached through their known contexts,
                // and any not yet known are reconciled by [`Self::media_context_created`] when their context is reported.
                let script = mute_script(t.muted, &bind);
                b.cdp.post("Runtime.evaluate", json!({"expression":script}), Some(session));
                for (s, ctx) in t.auto.page_contexts() {
                    if s == session {
                        b.cdp.post("Runtime.evaluate", json!({"expression":script,"contextId":ctx}), Some(session));
                    }
                }
            }
            return;
        }
    }

    /// A page context appeared on `session` (a new document, or a same-process iframe the page already had when the
    /// hook was installed with `runImmediately`, whose context `setMuted` may not have known). It is already tracked, so
    /// a `setMuted` that takes the lock after this reaches it; one that held the lock before did not, so the context is
    /// set to the latest state under the lock (which also installs the hook where its registration failed). Nothing is
    /// awaited: the event loop never waits on the lock (it is spawned), and the lock is never held on an answer a
    /// renderer showing a JavaScript dialog would withhold. (A `setMuted` still looking for this frame's document
    /// evaluates it itself and awaits the answer, so it never confirms on this unanswered command.)
    pub(super) fn media_context_created(self: &Arc<Self>, b: Arc<Browser>, id: String, session: String, ctx: i64) {
        let me = self.clone();
        tokio::spawn(async move {
            let Some(lock) = me.tabs.lock().unwrap().get(&id).map(|t| t.stream_lock.clone()) else { return };
            let _guard = lock.lock().await;
            let Some(t) = me.tabs.lock().unwrap().get(&id).cloned() else { return };
            // Before any `setMuted` the hook's baked-in state is current, unless the session has no hook. A context
            // forgotten meanwhile (destroyed, or superseded by its frame's next document) has nothing left to mute.
            if (t.mute_seq == 0 && !matches!(t.media_hooks.get(&session), Some(MediaHook::Failed(_)))) || t.auto.ctx(&session, ctx).is_none() {
                return;
            }
            let script = mute_script(t.muted, &format!("{}_media", t.auto.bind));
            b.cdp.post("Runtime.evaluate", json!({"expression":script,"contextId":ctx}), Some(&session));
        });
    }

    /// Mute or unmute the page's documents. The view check and every page command happen under the stream lock, so they
    /// are ordered against adoptions like the navigation ops; the answers are awaited after it is released (by a task
    /// that outlives this call), because a renderer showing a JavaScript dialog answers neither `Runtime.evaluate` nor a
    /// script registration until the dialog closes, and the lock must not wait on that (it would hold up navigation and
    /// adoption of this page). `request` (the caller's `requestId`) is echoed in the answer and the `muteState` event, so
    /// a caller can tell this request's outcome from an earlier one's for the same state. See the module docs for what
    /// the answer means.
    pub async fn set_muted(self: &Arc<Self>, id: &str, app: &str, instance: Option<&str>, muted: bool, request: Option<&str>) -> MiniResult<Value> {
        if request.is_some_and(|r| r.is_empty() || r.len() > MAX_REQUEST_ID || r.chars().any(char::is_control)) {
            return Err(MiniError::invalid(format!("requestId must be 1 to {MAX_REQUEST_ID} printable characters.")));
        }
        let (t, b) = self.owned(id, app)?;
        let gen = t.owner_snapshot(instance)?;
        let guard = t.stream_lock.clone().lock_owned().await;
        let t = self.tab_of(id, app)?;
        t.check_owner(instance, gen)?;
        let mut seq = 0;
        self.update(id, |t| {
            t.muted = muted;
            t.mute_seq += 1;
            seq = t.mute_seq;
        });
        let (tx, mut rx) = mpsc::unbounded_channel();
        let late = Arc::new(AtomicBool::new(false));
        let worker = MuteWorker { b, id: id.to_owned(), t: t.clone(), seq, muted, request: request.map(str::to_owned), tx, late: late.clone() };
        tokio::spawn(self.clone().mute_worker(worker, guard));
        let deadline = tokio::time::Instant::now() + MUTE_WAIT;
        let (mut expected, mut tally, mut done) = (None::<usize>, Tally::default(), None);
        let note = |m: Progress, expected: &mut Option<usize>, tally: &mut Tally, done: &mut Option<Tally>| -> MiniResult<()> {
            match m {
                Progress::Refused(e) => return Err(e),
                Progress::Issued(n) => *expected = Some(expected.unwrap_or(0) + n),
                Progress::Answer(a) => tally.add(a),
                Progress::Done(t) => *done = Some(t),
            }
            Ok(())
        };
        loop {
            let dialog = t.auto.signal.notified();
            tokio::pin!(dialog);
            dialog.as_mut().enable();
            // A dialog withholds every answer of its renderer: say `pending` now rather than after the wait.
            if expected.is_some() && t.auto.dialog_open() {
                break;
            }
            tokio::select! {
                m = rx.recv() => match m {
                    Some(m) => {
                        note(m, &mut expected, &mut tally, &mut done)?;
                        if done.is_some() { break; }
                    }
                    None => break,
                },
                _ = tokio::time::sleep_until(deadline) => break,
                _ = &mut dialog => {}
            }
        }
        if done.is_none() {
            // From here the task reports the outcome with a `muteState` event; whatever it finished meanwhile is final.
            late.store(true, Ordering::SeqCst);
            while let Ok(m) = rx.try_recv() {
                note(m, &mut expected, &mut tally, &mut done)?;
            }
        }
        let finished = done.is_some();
        let tally = done.unwrap_or(tally);
        if !tally.failed.is_empty() {
            return Err(upstream(format!("The page was not muted everywhere: {}", tally.failed.join("; "))));
        }
        // Confirmed only once the task finished: every issued command answered *and* every frame of every frame tree
        // was reached. Answers alone are not enough while it still looks for a frame's document.
        Ok(with_request(
            if finished && tally.superseded {
                json!({"ok":false,"muted":muted,"state":"superseded","documents":tally.documents})
            } else if finished {
                json!({"ok":true,"muted":muted,"state":"confirmed","documents":tally.documents})
            } else {
                let pending = expected.map_or(1, |n| n.saturating_sub(tally.answered)).max(1);
                json!({"ok":false,"muted":muted,"state":"pending","documents":tally.documents,"pending":pending})
            },
            request,
        ))
    }

    /// The commands of `setMuted` number `seq`, issued while `guard` (the page's stream lock) is held, and their answers,
    /// awaited after it is released; then the frames its frame trees list that no answered command reached (see
    /// [`Self::mute_discover`]). Progress goes to the caller while it listens; once it has answered `pending` (`late`),
    /// the outcome is reported with a `muteState` page event, unless a later `setMuted` superseded this one.
    async fn mute_worker(self: Arc<Self>, w: MuteWorker, guard: tokio::sync::OwnedMutexGuard<()>) {
        let (b, t) = (&w.b, &w.t);
        let script = mute_script(w.muted, &format!("{}_media", t.auto.bind));
        let mut sessions = vec![t.session.clone()];
        sessions.extend(t.auto.children().into_iter().map(|(s, _)| s));
        let contexts = t.auto.page_contexts();
        let mut cov = Coverage::default();
        let mut targets = Vec::new();
        for session in &sessions {
            let ready = t.media_hooks.get(session) == Some(&MediaHook::Ready);
            cov.hooks.insert(session.clone(), (ready.then_some(Ok(())), false));
            if !ready {
                targets.push((Target::Binding(session.clone()), "Runtime.addBinding", json!({"name":format!("{}_media", t.auto.bind)})));
            }
            targets.push((Target::Register(session.clone()), "Page.addScriptToEvaluateOnNewDocument", json!({"source":script})));
            targets.push((Target::Frames(session.clone()), "Page.getFrameTree", json!({})));
            // Running documents: each known main-world context, or the session's default one when none is known yet.
            let known: Vec<i64> = contexts.iter().filter(|(s, _)| s == session).map(|(_, c)| *c).collect();
            if known.is_empty() {
                targets.push((Target::Apply { session: session.clone(), ctx: None, frame: None }, "Runtime.evaluate", json!({"expression":script,"returnByValue":true})));
            }
            for ctx in known {
                let frame = t.auto.ctx(session, ctx).map(|c| c.frame_id).filter(|f| !f.is_empty());
                targets.push((Target::Apply { session: session.clone(), ctx: Some(ctx), frame }, "Runtime.evaluate", json!({"expression":script,"contextId":ctx,"returnByValue":true})));
            }
        }
        let mut issued = Vec::with_capacity(targets.len());
        for (target, method, params) in targets {
            match b.cdp.issue(method, params, Some(target.session())) {
                Ok(i) => issued.push((target, i)),
                Err(e) => {
                    drop(guard);
                    let _ = w.tx.send(Progress::Refused(e));
                    return;
                }
            }
        }
        drop(guard);
        let _ = w.tx.send(Progress::Issued(issued.len()));
        let mut tally = Tally::default();
        self.mute_collect(&w, issued, &mut cov, &mut tally).await;
        self.mute_hooks(&w.id, &cov);
        if tally.failed.is_empty() {
            self.mute_discover(&w, &script, &mut cov, &mut tally).await;
        }
        let _ = w.tx.send(Progress::Done(tally.clone()));
        if w.late.load(Ordering::SeqCst) && !tally.superseded {
            let Some(now) = self.tabs.lock().unwrap().get(&w.id).cloned() else { return };
            if now.mute_seq == w.seq {
                let fields = if tally.failed.is_empty() { json!({"muted":w.muted,"state":"confirmed"}) } else { json!({"muted":w.muted,"state":"failed","error":tally.failed.join("; ")}) };
                self.page_event(&now.app_id, &w.id, "muteState", with_request(fields, w.request.as_deref()));
            }
        }
    }

    /// Await the answers of `issued`, classify them, and report each to the caller.
    async fn mute_collect(&self, w: &MuteWorker, issued: Vec<(Target, crate::engines::cdp::Issued<'_>)>, cov: &mut Coverage, tally: &mut Tally) {
        let mut answers: FuturesUnordered<_> = issued.into_iter().map(|(target, i)| async move { (target, i.wait_timeout(LATE_ANSWER).await) }).collect();
        while let Some((target, raw)) = answers.next().await {
            let answer = self.mute_answer(&w.b, &w.id, w.seq, &target, &raw);
            cov.note(&target, &answer, &raw);
            Self::mute_report(w, tally, answer);
        }
    }

    fn mute_report(w: &MuteWorker, tally: &mut Tally, answer: Answer) {
        tally.add(answer.clone());
        let _ = w.tx.send(Progress::Answer(answer));
    }

    /// A session's hook is ready once its binding and its registration were both accepted; a refused binding marks it
    /// failed (an accepted registration alone leaves documents that cannot report audio). A ready hook stays ready: its
    /// binding and registration persist on the session.
    fn mute_hooks(&self, id: &str, cov: &Coverage) {
        self.update(id, |t| {
            for (session, (binding, registered)) in &cov.hooks {
                match binding {
                    Some(Ok(())) if *registered => {
                        t.media_hooks.insert(session.clone(), MediaHook::Ready);
                    }
                    Some(Err(e)) if t.media_hooks.get(session) != Some(&MediaHook::Ready) => {
                        t.media_hooks.insert(session.clone(), MediaHook::Failed(format!("the media hook's binding was refused: {e}")));
                    }
                    _ => {}
                }
            }
        });
    }

    /// Reach every frame the frame trees list that no answered command reached: a frame whose context `setMuted` did
    /// not know (a same-process iframe the browser had not reported yet, or a document that replaced a known one). A
    /// session's main frame is reached through its default context; another frame once the browser reports its
    /// main-world context, evaluated under the stream lock (so no later `setMuted` is overtaken) and awaited without it.
    /// A frame still unreported after [`DISCOVERY_WAIT`] that is still in its tree is a failure: its mute is not
    /// confirmed. A later `setMuted` ends the search (it reaches these frames itself). Out-of-process iframes the page
    /// has not attached yet are in no frame tree here: their session's setup reconciles them, unconfirmed.
    async fn mute_discover(&self, w: &MuteWorker, script: &str, cov: &mut Coverage, tally: &mut Tally) {
        let t = &w.t;
        let superseded = || self.tabs.lock().unwrap().get(&w.id).map(|n| n.mute_seq) != Some(w.seq);
        let deadline = tokio::time::Instant::now() + DISCOVERY_WAIT;
        loop {
            let left = cov.left();
            if left.is_empty() {
                return;
            }
            if std::mem::take(&mut cov.churn) {
                // A document went away under the mute: give the browser a poll to report its successor.
                tokio::time::sleep(DISCOVERY_POLL).await;
            }
            if tokio::time::Instant::now() >= deadline {
                break;
            }
            // A frame's current document: its newest reported main-world context, never one that went away; a main frame
            // without one is asked through its session's default context (its current document, whichever it is).
            let reach: Vec<(String, String, Option<i64>)> = left
                .iter()
                .filter_map(|(s, f, main)| match t.auto.frame_main_ctx(f) {
                    Some((cs, ctx)) if cov.replaced.contains(&(cs.clone(), ctx)) => None,
                    Some((cs, ctx)) => Some((cs, f.clone(), Some(ctx))),
                    None => main.then(|| (s.clone(), f.clone(), None)),
                })
                .collect();
            if reach.is_empty() {
                if superseded() {
                    tally.superseded = true;
                    return;
                }
                if tokio::time::Instant::now() >= deadline {
                    break;
                }
                tokio::time::sleep(DISCOVERY_POLL).await;
                continue;
            }
            let mut issued = Vec::with_capacity(reach.len());
            {
                let _guard = t.stream_lock.lock().await;
                if superseded() {
                    tally.superseded = true;
                    return;
                }
                for (session, frame, ctx) in reach {
                    let mut params = json!({"expression":script,"returnByValue":true});
                    if let Some(c) = ctx {
                        params["contextId"] = json!(c);
                    }
                    match w.b.cdp.issue("Runtime.evaluate", params, Some(&session)) {
                        Ok(i) => issued.push((Target::Apply { session, ctx, frame: Some(frame) }, i)),
                        Err(e) => {
                            let _ = w.tx.send(Progress::Issued(1));
                            Self::mute_report(w, tally, Answer::Failed(format!("a frame's document could not be reached: {}", e.message)));
                            return;
                        }
                    }
                }
            }
            let _ = w.tx.send(Progress::Issued(issued.len()));
            self.mute_collect(w, issued, cov, tally).await;
            if !tally.failed.is_empty() {
                return;
            }
        }
        // Still unreported: a frame that is still there has not applied the state, and saying so is the only honest answer.
        let left = cov.left();
        let mut trees: HashMap<String, Option<Vec<String>>> = HashMap::new();
        for (session, frame, _) in left {
            if !trees.contains_key(&session) {
                let tree = match w.b.cdp.issue("Page.getFrameTree", json!({}), Some(&session)) {
                    Ok(i) => i.wait_timeout(SETUP_WAIT).await.ok().and_then(|v| tree_frames(&v)),
                    Err(_) => None,
                };
                trees.insert(session.clone(), tree);
            }
            let live_session = self.tabs.lock().unwrap().get(&w.id).is_some_and(|n| n.session == session || n.auto.has_child(&session));
            let still_there = live_session && trees[&session].as_ref().is_none_or(|frames| frames.contains(&frame));
            let _ = w.tx.send(Progress::Issued(1));
            Self::mute_report(w, tally, if still_there {
                Answer::Failed("a frame's document was not reported in time, so its mute is not confirmed".into())
            } else {
                Answer::Gone
            });
        }
    }

    /// Classify one answer to a `setMuted` command, keeping the script bookkeeping. (Hook readiness is settled once
    /// every registration answered: see [`Self::mute_hooks`].)
    fn mute_answer(&self, b: &Arc<Browser>, id: &str, seq: u64, target: &Target, answer: &MiniResult<Value>) -> Answer {
        let tab = self.tabs.lock().unwrap().get(id).cloned();
        let Some(tab) = tab else { return Answer::Gone };
        let session = target.session().to_owned();
        let live_session = tab.session == session || tab.auto.has_child(&session);
        match (target, answer) {
            (Target::Register(_), Ok(r)) => {
                if let Some(key) = r["identifier"].as_str() {
                    if let Some(stale) = self.record_media_script(id, &session, seq, key) {
                        b.cdp.post("Page.removeScriptToEvaluateOnNewDocument", json!({"identifier":stale}), Some(&session));
                    }
                }
                Answer::Confirmed { document: false }
            }
            (Target::Binding(_), Ok(_)) => Answer::Confirmed { document: false },
            (Target::Frames(_), Ok(r)) if tree_frames(r).is_some() => Answer::Confirmed { document: false },
            (Target::Frames(_), Ok(_)) => Answer::Failed("the page's frames could not be listed".into()),
            (Target::Apply { .. }, Ok(r)) => {
                if let Some(e) = r.get("exceptionDetails") {
                    let text = e["exception"]["description"].as_str().or(e["text"].as_str()).unwrap_or("script error");
                    Answer::Failed(format!("a document refused the mute: {text}"))
                } else if r["result"]["value"] == true {
                    Answer::Confirmed { document: true }
                } else {
                    Answer::Failed("a document did not apply the mute".into())
                }
            }
            (_, Err(_)) if !live_session => Answer::Gone,
            (Target::Apply { ctx, .. }, Err(e)) if document_gone(&e.message) || ctx.is_some_and(|c| tab.auto.ctx(&session, c).is_none()) => {
                if let Some(c) = ctx {
                    tab.auto.forget_ctx(&session, *c);
                }
                Answer::Replaced(*ctx)
            }
            (Target::Binding(_), Err(e)) => Answer::Failed(format!("the media hook's binding was refused: {}", e.message)),
            (Target::Register(_), Err(e)) => Answer::Failed(format!("new documents were not registered: {}", e.message)),
            (Target::Frames(_), Err(e)) => Answer::Failed(format!("the page's frames could not be listed: {}", e.message)),
            (Target::Apply { .. }, Err(e)) => Answer::Failed(format!("a document did not answer: {}", e.message)),
        }
    }


    /// Record the mute script `key` that `setMuted` number `seq` registered on `session`. Returns the registration that is
    /// no longer current and should be removed: the one it replaced, or `key` itself when a later `setMuted` already
    /// recorded its own (or the page is gone).
    pub(super) fn record_media_script(&self, id: &str, session: &str, seq: u64, key: &str) -> Option<String> {
        let mut stale = Some(key.to_owned());
        self.update(id, |t| match t.media_scripts.get(session) {
            Some((current, _)) if *current > seq => {}
            _ => stale = t.media_scripts.insert(session.to_owned(), (seq, key.to_owned())).map(|(_, old)| old),
        });
        stale
    }

    /// Whether any document reports audio. The hook reports what it hears with its mute applied (`audible && !muted`),
    /// so a page is not shown silent before its documents confirm the mute.
    fn audible(t: &Tab) -> bool {
        t.audio.values().any(|v| *v)
    }

    /// Whether any document of the page shares the screen (the `getDisplayMedia` video track of one is live).
    fn sharing(t: &Tab) -> bool {
        t.sharing.values().any(|v| *v)
    }

    /// Forgets what the documents of a session (or one of its contexts) reported, and tells the app what changed:
    /// a document that went away no longer plays sound and no longer shares the screen.
    pub(super) fn clear_audio(&self, id: &str, session: &str, ctx: Option<i64>) {
        let t = { self.tabs.lock().unwrap().get(id).cloned() };
        let Some(t) = t else { return };
        let (heard, shared) = (Self::audible(&t), Self::sharing(&t));
        let (mut after, mut sharing) = (false, false);
        self.update(id, |t| {
            let gone = |(s, c): &(String, i64)| s == session && ctx.is_none_or(|ctx| ctx == *c);
            t.audio.retain(|k, _| !gone(k));
            t.sharing.retain(|k, _| !gone(k));
            after = Self::audible(t);
            sharing = Self::sharing(t);
        });
        if heard != after {
            self.page_event(&t.app_id, id, "audible", json!({"audible":after,"muted":t.muted}));
        }
        if shared != sharing {
            self.page_event(&t.app_id, id, "sharing", json!({"sharing":sharing}));
        }
    }

    pub(super) fn media_binding(&self, pack: &str, store: Store, session: Option<&str>, p: &Value) -> bool {
        let Some((id, t)) = self.tab_any_session(pack, store, session) else { return false };
        if p["name"].as_str() != Some(format!("{}_media", t.auto.bind).as_str()) {
            return false;
        }
        let value = serde_json::from_str::<Value>(p["payload"].as_str().unwrap_or("")).ok();
        let (Some(ctx), Some(session)) = (p["executionContextId"].as_i64(), session) else { return true };
        let key = || (session.to_owned(), ctx);
        if let Some(audible) = value.as_ref().and_then(|v| v["audible"].as_bool()) {
            let before = Self::audible(&t);
            let mut after = false;
            self.update(&id, |t| {
                t.audio.insert(key(), audible);
                after = Self::audible(t);
            });
            if before != after {
                self.page_event(&t.app_id, &id, "audible", json!({"audible":after,"muted":t.muted}));
            }
        }
        if let Some(sharing) = value.as_ref().and_then(|v| v["sharing"].as_bool()) {
            let before = Self::sharing(&t);
            let mut after = false;
            self.update(&id, |t| {
                t.sharing.insert(key(), sharing);
                after = Self::sharing(t);
            });
            if before != after {
                self.page_event(&t.app_id, &id, "sharing", json!({"sharing":after}));
            }
        }
        true
    }
}
