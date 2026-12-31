//! The Chromium provider: `host.webview` pages on a headless Chromium driven over CDP
//! (CONTRACT § 3.6, BROWSER_ENGINES § 4.2).
//!
//! * One browser process per engine pack × store (`personal`, `agent` with persistent user-data
//!   dirs under `<profile>/engines/<packId>/profiles/`; `private` in a temporary dir deleted when
//!   it stops). Started on the first `create`, stopped when it has had no pages for the idle time
//!   (5 min), when the pack is uninstalled or its artifact deleted, and when Mini quits.
//! * Pages are off-screen: `Page.startScreencast` frames go to the owning app as `webview.frame`
//!   (flow control: at most [`FRAME_WINDOW`] unacknowledged frames, `frameAck`), and the app sends
//!   input back (`input`). Apps never see CDP.

use super::autostate::PageAuto;
use super::cdp::{self, Cdp, CdpEvent};
use super::cookies;
use super::guarded_way::{self, GuardedWay};
use super::launchcheck;
use super::stay_out::{Refused, StayOut};
use super::Store;
use crate::state::HostState;
use mini_contract::{new_id, now_ms, Context, ErrorCode, Event, MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{oneshot, watch};

mod agentops;
mod automation;
mod cleardata;
mod interaction;
mod downloads;
pub mod frame_wire;
mod media;
mod popups;
mod print;
mod scroll;
#[cfg(test)]
mod lifecycle_tests;
pub(crate) use scroll::ScrollPhase;
use scroll::{Scroll, StreamSpec};
pub(super) use interaction::coordinate;

pub use automation::{FilePicker, PickRequest};

pub const MAX_PER_APP: usize = 24;
pub const MAX_TOTAL: usize = 64;
/// Unacknowledged frames per page before the engine is paused (legacy Value path).
pub const FRAME_WINDOW: u64 = 2;
/// Pipeline window for the live zero-copy raw screencast path so 120Hz streams never stall on transient decode/WS jitter.
pub const RAW_FRAME_WINDOW: u64 = 4;
pub const IDLE_DEFAULT: Duration = Duration::from_secs(300);
/// The same for the private store, which is a browser of its own: about 350 MiB with no page in it, measured on Linux
/// (docs/performance/background-pages.md). Nothing in it is meant to outlive its pages, and pages checked in the background use it.
pub const IDLE_PRIVATE: Duration = Duration::from_secs(30);
/// How long the caller of a navigation waits for Chrome's answer once the page is loading. An address that cannot be reached
/// answers within a few milliseconds; a slow site must not hold up the page that opens it.
const NAV_ANSWER_GRACE: Duration = Duration::from_millis(100);
/// How long an answer that came too late for the caller is still listened for (Chrome gives up on a silent server before that).
const NAV_ANSWER_LATEST: Duration = Duration::from_secs(300);
/// Most pixels per CSS pixel a page renders and streams at, whatever the display reports.
pub const MAX_STREAM_SCALE: f64 = 2.0;
const STOP_GRACE: Duration = Duration::from_secs(3);
const MAX_INPUT_EVENTS: usize = 512;
pub const ID_PREFIX: &str = "cr_";
const PASS_ENV: &[&str] = &[
    "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "XDG_RUNTIME_DIR", "DISPLAY",
    "WAYLAND_DISPLAY", "FONTCONFIG_PATH", "SHELL", "__CF_USER_TEXT_ENCODING",
];

/// What is needed to start an engine pack's browser.
#[derive(Debug, Clone)]
pub struct Launch {
    pub pack: String,
    /// The pack's engine version (names the DRM probe cache).
    pub version: String,
    pub exe: PathBuf,
    /// `<profile>/engines/<packId>`
    pub root: PathBuf,
}

struct Browser {
    pack: String,
    store: Store,
    pid: Option<u32>,
    cdp: Arc<Cdp>,
    product: String,
    user_data: PathBuf,
    started_at: i64,
    downloads_dir: PathBuf,
    cdp_port: u16,
    inspector: Mutex<Option<super::devmode::Broker>>,
    launch: Launch,
    last_used: Mutex<Instant>,
    /// Set once a stop has been asked for: the process may live on for its grace time, but no new page may use it.
    stopping: AtomicBool,
    /// One prewarmed `about:blank` `(target_id, session_id)` ready for immediate allocation on the next `create`.
    warm_target: Mutex<Option<(String, String)>>,
    kill: Mutex<Option<oneshot::Sender<bool>>>,
    done: watch::Receiver<bool>,
}

impl Browser {
    fn running(&self) -> bool {
        !*self.done.borrow() && !self.cdp.is_closed() && !self.stopping()
    }
    fn stopping(&self) -> bool {
        self.stopping.load(Ordering::SeqCst)
    }
    /// Wait (bounded) for the process to have exited, so a successor does not race it for the profile folder.
    async fn exited(&self) {
        let mut done = self.done.clone();
        let _ = tokio::time::timeout(STOP_GRACE * 3, async {
            while !*done.borrow() {
                if done.changed().await.is_err() {
                    break;
                }
            }
        })
        .await;
    }
    fn touch(&self) {
        *self.last_used.lock().unwrap() = Instant::now();
    }
}

#[derive(Default)]
struct HistorySteps {
    serial: tokio::sync::Mutex<()>,
    committed: tokio::sync::Notify,
}

#[derive(Clone)]
struct Tab {
    adopted: bool,
    /// The highest fencing token this page was adopted with (0: none yet). See [`Chromium::adopt`].
    adopt_fence: u64,
    /// Ownership generation: bumped by every adoption that goes through (fenced or tokenless, rebinding or not). A
    /// view-scoped op snapshots it with its instance check before it waits for the stream lock and is refused when it
    /// changed meanwhile ([`Tab::check_owner`]), so an op queued behind an adoption cannot act on the page after A→B→A
    /// handed it back (the instance alone matches again).
    owner_gen: u64,
    app_id: String,
    view_instance: String,
    context: Context,
    store: Store,
    pack: String,
    target: String,
    session: String,
    cdp: Arc<Cdp>,
    url: String,
    title: String,
    loading: bool,
    visible: bool,
    width: u32,
    height: u32,
    scale: f64,
    quality: u8,
    seq: u64,
    generation: u64,
    stream_started_at: Instant,
    stream_lock: Arc<tokio::sync::Mutex<()>>,
    history: Arc<HistorySteps>,
    resting: Option<tokio::task::AbortHandle>,
    /// Next deadline for the reusable resting-frame watcher task (avoids 60 spawns+aborts/sec).
    resting_deadline: Option<Instant>,
    /// Fingerprint of the last JPEG frame sent to the app in this stream generation (`None`: none yet).
    last_frame: Option<u64>,
    /// The resting capture in flight or just done, see [`Shot`].
    shot: Option<Shot>,
    /// The CSS size (`metadata.deviceWidth/Height`) of the frames the page itself produced in this stream generation, as the
    /// last one sent to the app said (`None`: none yet). A frame of another size is Chrome's own, see [`is_of_another_size`].
    frame_size: Option<(f64, f64)>,
    /// The task re-asking the browser for the page's title for a few seconds (see [`Chromium::later_title_at`]), and when
    /// its last ask is due: one per page, whatever number of loads and scripts asked for it.
    title_job: Option<(tokio::task::AbortHandle, Instant)>,
    /// A frame held back during a capture that must go to the app, waiting for room in the ack window.
    deferred: Option<Value>,
    /// The newest frame sent to the app in this stream generation, as sent: an event socket that lost it to lag is sent
    /// it again ([`Chromium::latest_frames`]). One per page, gone with the page or its stream.
    sent: Option<Arc<crate::state::Frame>>,
    /// The page's resting PNG was sent and nothing has changed since (no frame, no load): it is at rest, and stays so.
    rested: bool,
    /// This document's load has been reported to the app as "loaded". Chrome ends one load with both
    /// `Page.loadEventFired` and `Page.frameStoppedLoading` (and a back/forward-cache restore with the latter alone),
    /// and apps count "loaded" reports to tell one document from the next, so each document is reported once.
    settled: bool,
    /// The host asked for another address (which `url` already names) and Chrome has not brought its document yet: until it does,
    /// or answers that it will not, a load that ends is still the one of the document being left.
    leaving: bool,
    /// The document on the page is Chrome's own error page: the address did not open.
    not_opened: bool,
    /// The app has been told of the failure whose error page Chrome is about to put up ([`Chromium::navigation_answered`]).
    failure_told: bool,
    /// How many "navigated" reports are still waiting for their history read ([`Chromium::navigation_event`]).
    announcing: u32,
    /// The newest of those reports: an older one leaves the word to it.
    announced: u64,
    /// A "loaded" is held until those are out, so the app has the document's address before it hears the load ended.
    owed: bool,
    cursor: String,
    cursor_at: Option<Instant>,
    cursor_busy: bool,
    muted: bool,
    audio: HashMap<(String,i64),bool>,
    /// Per (session, execution context): whether that document has a live screen-share video track.
    sharing: HashMap<(String,i64),bool>,
    /// Per session: the mute script registered for new documents, with the [`Tab::mute_seq`] of the `setMuted` that
    /// registered it. Answers to registrations arrive after the stream lock is released, so the sequence (not the order
    /// the answers are processed in) decides which registration is current.
    media_scripts: HashMap<String,(u64,String)>,
    /// Per session: whether its media hook (the audibility probe and mute controls new documents get) is registered.
    /// A session without an entry is still being set up. See [`media::MediaHook`].
    media_hooks: HashMap<String,media::MediaHook>,
    /// Bumped (under the stream lock) by every `setMuted` that goes through.
    mute_seq: u64,
    can_go_back: bool,
    can_go_forward: bool,
    acked: u64,
    /// Engine frames not acked yet because the app is behind (oldest first). Chrome keeps up to two
    /// frames in flight, so more than one can be held; each is acked once the app catches up.
    held_ack: Vec<Value>,
    main_frame: Option<String>,
    /// `create {holdDownloads: true}` (CONTRACT § 3.1.1): this page's downloads wait for `answerDownload` before their file
    /// lands. CDP cannot pause a transfer, so this gates the file, not the bytes (see `downloads.rs`).
    hold_downloads: bool,
    /// `create {popups: true}`: a window that this page's script opens stays in touch with it (see `popups.rs`).
    popups: bool,
    /// A window that a page opened and that no tab has taken yet.
    unclaimed: bool,
    /// The size and quality the running screencast was started with (`None` when not streaming).
    streaming: Option<StreamSpec>,
    /// Whether the person is scrolling the page (it streams cheaper frames meanwhile), see [`scroll`].
    scroll: Scroll,
    /// The task that ends a scroll whose `end` never came, see [`Chromium::watch_scroll`]. One per page.
    scroll_watch: Option<tokio::task::AbortHandle>,
    /// True while a stream is being restarted: frames still in flight from the old stream are
    /// acked and dropped, so they neither reach the app nor use up the new stream's ack window.
    restarting: bool,
    /// True once this page has received frames via the live zero-copy `screencast_frame_raw` path (uses `RAW_FRAME_WINDOW`).
    raw_stream: bool,
    /// Automation state (CONTRACT § 3.1.1): logs, prompts, isolated worlds, out-of-process frames.
    auto: Arc<PageAuto>,
}

/// A resting capture ([`Chromium::resting_frame`]) in flight, and its settle time after the answer.
///
/// `Page.captureScreenshot` makes Chrome produce screencast frames of its own a moment later (a transient one while it
/// resizes for the capture, then the page again: measured ~25 ms and ~50 ms after the request on macOS). They carry no
/// page change, but a frame counted as one aborts the capture and arms the next, so a page at rest would never get its
/// picture (and one that did would be overdrawn by the blurry frame right after it). So while a capture is open, frames
/// are acked to Chrome but not sent: only the newest is kept, and when the window closes it is sent after all if it
/// differs from the last frame the app was sent ([`Shot::baseline`]), i.e. if the page really changed meanwhile.
#[derive(Clone)]
struct Shot {
    generation: u64,
    /// When the window closes: a capture's time budget while it is in flight, the settle time once it was answered.
    until: Instant,
    /// The last frame the app was sent when the capture began.
    baseline: Option<u64>,
    /// The newest frame that arrived meanwhile: its fingerprint and its `Page.screencastFrame` parameters.
    latest: Option<(u64, Value)>,
}

/// A frame's own page size (`metadata.deviceWidth/Height`, in CSS pixels), if it says it.
fn frame_css_size(params: &Value) -> Option<(f64, f64)> {
    let m = &params["metadata"];
    Some((m["deviceWidth"].as_f64()?, m["deviceHeight"].as_f64()?))
}

/// Whether a frame is of another page size than the page's: `known`, the size of the frames the page itself produced, or
/// the size it was given (`width` x `height`) while none did. Taking a picture makes Chrome resize the page for a moment
/// and stream a frame of it at that size: that is no picture of the page, whenever it arrives (it needs no memory of
/// earlier frames, so it can never hide a change of the page). A frame that does not say its size is taken for the page's.
fn is_of_another_size(params: &Value, known: Option<(f64, f64)>, width: u32, height: u32) -> bool {
    let Some((w, h)) = frame_css_size(params) else { return false };
    let (kw, kh) = known.unwrap_or((f64::from(width), f64::from(height)));
    (w - kw).abs() > 1.0 || (h - kh).abs() > 1.0
}

/// How long a resting capture may take before frames of the page are no longer held back for it.
const SHOT_BUDGET: Duration = Duration::from_millis(1500);
/// How long after a capture's answer Chrome's own frames of it are still expected (they trail the answer by ~50 ms).
const SHOT_SETTLE: Duration = Duration::from_millis(300);

/// Identity of a frame's picture: Chrome encodes the same pixels the same way, so equal pictures hash equal.
/// Samples 8 evenly spaced 64-byte windows plus byte length for large frames so fingerprinting is O(1) instead of
/// hashing ~300 KB of base64 on every 60fps screencast frame.
#[inline]
pub(super) fn frame_fingerprint_bytes(b: &[u8]) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    b.len().hash(&mut h);
    if b.len() <= 512 {
        b.hash(&mut h);
    } else {
        const CHUNK: usize = 64;
        const SAMPLES: usize = 8;
        let span = b.len() - CHUNK;
        for i in 0..SAMPLES {
            let off = (span * i) / (SAMPLES - 1);
            b[off..off + CHUNK].hash(&mut h);
        }
    }
    h.finish()
}

fn frame_fingerprint(params: &Value) -> u64 {
    frame_fingerprint_bytes(params["data"].as_str().unwrap_or("").as_bytes())
}

impl Shot {
    fn new(generation: u64, baseline: Option<u64>) -> Self {
        Shot { generation, until: Instant::now() + SHOT_BUDGET, baseline, latest: None }
    }

    /// The window closes `SHOT_SETTLE` after now (never later than it would have).
    fn settle(&mut self) {
        self.until = self.until.min(Instant::now() + SHOT_SETTLE);
    }

    /// A frame arrives while the window is open: it is held back, only the newest is kept.
    fn hold(&mut self, fp: u64, params: Value) {
        self.latest = Some((fp, params));
    }

    /// The window closes: the held frame to send after all, if the page changed since the baseline.
    fn finish(self) -> Option<Value> {
        self.latest.filter(|(f, _)| Some(*f) != self.baseline).map(|(_, p)| p)
    }
}

impl Tab {
    /// What the screencast should run at: the page's visible CSS box × its display scale, the scale capped at
    /// [`MAX_STREAM_SCALE`] (a 3x phone panel would otherwise encode 9 pixels per CSS pixel), at the page's quality; less
    /// of both while the page is scrolled ([`StreamSpec::of`]).
    fn stream_spec(&self) -> StreamSpec {
        StreamSpec::of(self.width, self.height, self.scale, self.quality, self.scroll.active())
    }

    /// A new frame stream starts (a restart, a hide, an adoption): a fresh ack window, and nothing that belonged to the
    /// old stream's frames carries over.
    fn new_stream(&mut self) {
        self.generation += 1;
        self.acked = self.seq;
        self.held_ack.clear();
        self.last_frame = None;
        self.shot = None;
        self.frame_size = None;
        self.deferred = None;
        self.sent = None;
        self.rested = false;
    }

    fn check_instance(&self, instance: Option<&str>) -> MiniResult<()> {
        if instance.is_some_and(|i| !self.view_instance.is_empty() && i != self.view_instance) || (instance.is_none() && self.adopted) {
            return Err(MiniError::forbidden("That page belongs to another view instance."));
        }
        Ok(())
    }

    /// [`Tab::check_instance`], returning the ownership generation the caller's later checks must still see.
    fn owner_snapshot(&self, instance: Option<&str>) -> MiniResult<u64> {
        self.check_instance(instance)?;
        Ok(self.owner_gen)
    }

    /// The page is still bound to `instance` under the ownership generation `gen` snapshotted when the op arrived: any
    /// adoption since (even one that bound the page back to `instance`) refuses it.
    fn check_owner(&self, instance: Option<&str>, gen: u64) -> MiniResult<()> {
        self.check_instance(instance)?;
        if self.owner_gen != gen {
            return Err(MiniError::forbidden("That page was handed to another view since this request was sent."));
        }
        Ok(())
    }
}

/// Who a page-acting op (`input`, `edit`) acts for. The router picks it explicitly; it is never inferred from a field
/// an app could leave out.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Acting<'a> {
    /// A view: the instance the caller's app token was minted for. It must be the view the page is bound to, under the
    /// ownership generation seen when the op arrived, and its commands are issued serialized with adoption.
    View(&'a str),
    /// Mini's own or an agent's automation: no view, so it acts on whichever view shows the page.
    Trusted,
}

/// What [`Chromium::act_ticket`] snapshotted when an op arrived.
#[derive(Clone, Copy, Debug)]
pub(crate) struct ActTicket<'a> {
    who: Acting<'a>,
    gen: u64,
}

/// A page's `stayOut`, and why its main frame was last kept from an address.
struct StaysOut {
    rule: Arc<StayOut>,
    refused: Option<Refused>,
    /// The host the main frame last set out for: when its connection is refused, so is the page.
    asked: Option<String>,
    /// The page's own way out, where its connections are looked at, and what it lives in.
    _way: Option<OwnWay>,
}

/// A page's way out and the browser context that uses it. Both end with the page.
struct OwnWay {
    _way: GuardedWay,
    cdp: Arc<Cdp>,
    context: String,
}

impl Drop for OwnWay {
    fn drop(&mut self) {
        self.cdp.post("Target.disposeBrowserContext", json!({ "browserContextId": self.context }), None);
    }
}

/// Everything a page needs to be opened (again) in a browser.
#[derive(Clone)]
struct TabSeed {
    app_id: String,
    view_instance: String,
    context: Context,
    store: Store,
    pack: String,
    size: (u32, u32),
    scale: f64,
    quality: u8,
    visible: bool,
    url: String,
    hold_downloads: bool,
    stay_out: Option<StayOut>,
    /// Windows that its scripts open stay in touch with it (`create {popups}`).
    popups: bool,
    /// The engine opened it already (target, session): a window that a page opened.
    made: Option<(String, String)>,
}

#[derive(Default)]
pub struct Chromium {
    browsers: Mutex<HashMap<(String, Store), Arc<Browser>>>,
    starting: tokio::sync::Mutex<()>,
    tabs: Mutex<HashMap<String, Tab>>,
    /// O(1) sessionId -> tabId index so 60fps screencast frames never linearly scan `tabs`.
    sessions: Mutex<HashMap<String, String>>,
    /// Windows that pages opened and whose app has not been told yet, by target.
    popups: Mutex<HashMap<String, popups::Opened>>,
    /// Windows that pages asked for a moment ago with a pressed link.
    windows_asked: Mutex<VecDeque<popups::Asked>>,
    /// The latest windows that were closed because their app opens the address itself, by target.
    windows_told: Mutex<VecDeque<String>>,
    downloads: Mutex<HashMap<String, downloads::Download>>,
    /// How long a download waits for `answerDownload` before it is denied; `None`: the contract's 60 s (tests shorten it).
    download_wait: Mutex<Option<Duration>>,
    idle: Mutex<Option<Duration>>,
    state: OnceLock<Weak<HostState>>,
    /// Third-party cookie policy per store (`true` = block), set by `setStorePolicy`; without an entry the
    /// setting `browser.thirdPartyCookies` decides (default block).
    policy: Mutex<HashMap<Store, bool>>,
    /// Permission decisions kept with `remember: true`, for the life of the browser process:
    /// (pack, store, origin, permission) → allow.
    remembered: Mutex<HashMap<(String, Store, String, String), bool>>,
    /// The host's open-file dialog, if the host has one (`answerFileChooser` with `pick`).
    picker: OnceLock<Arc<dyn FilePicker>>,
    /// DRM key systems each pack's browser reported when probed (ER1), by pack id.
    drm: Mutex<HashMap<String, Vec<String>>>,
    /// Why the last start of each pack's browser failed (cleared by the next start that works): `{message, cause, at}`.
    /// Settings shows it on the engine's row, so an engine that cannot start is never just a page that does not open.
    start_errors: Mutex<HashMap<String, Value>>,
    /// The desktop app is in the foreground ([`Chromium::set_foreground`]): personal browsers with no pages are kept.
    foreground: AtomicBool,
    /// `setBlocked` (BRW-20): per page id, the third-party hosts its requests may not go to.
    blocked: Mutex<HashMap<String, Arc<Vec<String>>>>,
    /// Fast-path mirror of `!blocked.is_empty()` shared with each `Cdp` reader task so `Fetch.requestPaused`
    /// is continued in sub-microsecond time without JSON parsing or locking when nothing is blocked.
    has_blocked: Arc<AtomicBool>,
    /// Pages that may not go to some addresses (`create {stayOut}`), and what one was last kept from. Counts for `has_blocked` too.
    stay_out: Mutex<HashMap<String, StaysOut>>,
    /// `setAppearance`: Mini's theme ("light" or "dark"), reported to every page as `prefers-color-scheme`. A headless
    /// browser has no window appearance to follow, so without it every site renders light. `None` until Mini says.
    color_scheme: Mutex<Option<&'static str>>,
}

/// How long a page may take to swap one document for another before a refusal is told ([`while_swapping`]).
const SWAP_LIMIT: Duration = Duration::from_secs(1);

/// Ask again while Chrome refuses because the page is just swapping documents. It reports a step back or forward a moment before
/// the page it goes to is the active one (since Chrome 159 the next step can come in between), and until then does nothing of
/// what it is asked, so asking again is safe.
async fn while_swapping<F, T>(ask: impl Fn() -> F) -> MiniResult<T>
where
    F: std::future::Future<Output = MiniResult<T>>,
{
    let until = Instant::now() + SWAP_LIMIT;
    loop {
        match ask().await {
            Err(e) if e.message.contains("Not attached to an active page") && Instant::now() < until => tokio::time::sleep(Duration::from_millis(5)).await,
            r => return r,
        }
    }
}

/// Whether `Page.navigate` answered that the page stayed where it was on purpose. The engine aborts a navigation
/// whose response is a file to save (and one with nothing to show, a 204), and reports that abort in `errorText`
/// just as it reports a refused connection; newer builds also say `isDownload`. Neither is a page that failed.
pub(super) fn navigation_stayed(reply: &Value) -> bool {
    reply["isDownload"].as_bool() == Some(true) || reply["errorText"].as_str() == Some("net::ERR_ABORTED")
}

/// An address that did not open, with Chrome's word for why when there is one.
fn could_not_open(url: &str, why: Option<&str>) -> MiniError {
    upstream(why.map_or_else(|| format!("Could not open {url}"), |why| format!("Could not open {url}: {why}")))
}

fn upstream(msg: impl Into<String>) -> MiniError {
    MiniError::new(ErrorCode::UpstreamError, msg)
}

impl Chromium {
    pub fn new(idle: Duration) -> Arc<Self> {
        let me = Self::default();
        *me.idle.lock().unwrap() = Some(idle);
        Arc::new(me)
    }

    pub fn bind(&self, state: &Arc<HostState>) {
        let _ = self.state.set(Arc::downgrade(state));
    }

    fn emit(&self, ev: Event) {
        if let Some(s) = self.state.get().and_then(|w| w.upgrade()) {
            s.emit(ev);
        }
    }

    /// Encode a `webview.frame` outside the page table lock so base64 decoding never stalls other tabs.
    fn encode_frame(&self, app_id: &str, frame: Value) -> Option<Arc<crate::state::Frame>> {
        let ev = Event::new(crate::state::FRAME_EVENT, frame).for_app(app_id);
        self.state.get().and_then(|w| w.upgrade()).and_then(|s| s.encode_frame(ev))
    }

    /// Publish a pre-encoded frame under the page table's lock, keeping it as `t.sent` (see [`Chromium::latest_frames`]).
    fn publish_frame(&self, t: &mut Tab, frame: Arc<crate::state::Frame>) {
        t.sent = self.state.get().and_then(|w| w.upgrade()).and_then(|s| s.publish_frame(frame));
    }

    fn page_event(&self, app: &str, id: &str, kind: &str, fields: Value) {
        let mut p = Map::new();
        p.insert("id".into(), json!(id));
        p.insert("event".into(), json!(kind));
        if let Value::Object(m) = fields {
            for (k, v) in m {
                if !matches!(k.as_str(), "id" | "event" | "appId" | "type") {
                    p.insert(k, v);
                }
            }
        }
        self.emit(Event::new("webview.event", Value::Object(p)).for_app(app));
    }

    pub fn idle(&self) -> Duration {
        self.idle.lock().unwrap().unwrap_or(IDLE_DEFAULT)
    }

    // ------------------------------------------------------------ browsers

    async fn browser(self: &Arc<Self>, launch: &Launch, store: Store) -> MiniResult<Arc<Browser>> {
        let key = (launch.pack.clone(), store);
        if let Some(b) = self.browsers.lock().unwrap().get(&key).cloned().filter(|b| b.running()) {
            b.touch();
            return Ok(b);
        }
        let _guard = self.starting.lock().await;
        let current = self.browsers.lock().unwrap().get(&key).cloned();
        if let Some(b) = current.as_ref().filter(|b| b.running()) {
            b.touch();
            return Ok(b.clone());
        }
        // One that is being stopped still holds the profile: let it go first.
        if let Some(old) = current.filter(|b| b.stopping()) {
            old.exited().await;
        }
        let b = match self.launch(launch, store).await {
            Ok(b) => b,
            Err(e) => {
                self.note_start_error(&launch.pack, &e);
                return Err(e);
            }
        };
        self.clear_start_error(&launch.pack);
        self.browsers.lock().unwrap().insert(key, b.clone());
        if self.drm_of(&launch.pack).is_none() {
            let (me, b2) = (self.clone(), b.clone());
            tokio::spawn(async move { me.probe_drm(&b2).await });
        }
        Ok(b)
    }

    /// The key systems the pack's browser reported, if it has been probed in this run.
    pub fn drm_of(&self, pack: &str) -> Option<Vec<String>> {
        self.drm.lock().unwrap().get(pack).cloned()
    }

    /// ER1: ask the browser which DRM key systems it supports, in a blank page that is closed straight away. The
    /// answer is kept in memory and next to the engine (per version). A browser that cannot answer leaves it unknown.
    async fn probe_drm(self: &Arc<Self>, b: &Arc<Browser>) {
        let cache = super::er1::drm_cache_path(&b.launch.root, &b.launch.version);
        if let Some(known) = super::er1::read_drm_cache(&cache) {
            self.drm.lock().unwrap().insert(b.pack.clone(), known);
            return;
        }
        let Ok(r) = b.cdp.send("Target.createTarget", json!({ "url": "about:blank" }), None).await else { return };
        let Some(target) = r["targetId"].as_str().map(String::from) else { return };
        let answer = async {
            let a = b.cdp.send("Target.attachToTarget", json!({ "targetId": target, "flatten": true }), None).await.ok()?;
            let sid = a["sessionId"].as_str()?.to_string();
            // `about:blank` is not a secure context, where the key-system API does not exist: use the browser's own page.
            b.cdp.send("Page.navigate", json!({ "url": "chrome://version/" }), Some(&sid)).await.ok()?;
            for _ in 0..40 {
                let r = b.cdp.send("Runtime.evaluate", json!({ "expression": "location.protocol === 'chrome:' && isSecureContext", "returnByValue": true }), Some(&sid)).await.ok()?;
                if r["result"]["value"] == json!(true) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
            let r = tokio::time::timeout(
                Duration::from_secs(10),
                b.cdp.send("Runtime.evaluate", json!({ "expression": super::er1::DRM_PROBE_JS, "awaitPromise": true, "returnByValue": true }), Some(&sid)),
            )
            .await
            .ok()?
            .ok()?;
            r["result"].get("value").filter(|_| r.get("exceptionDetails").is_none()).map(super::er1::clean_drm)
        }
        .await;
        b.cdp.post("Target.closeTarget", json!({ "targetId": target }), None);
        if let Some(list) = answer {
            super::er1::write_drm_cache(&cache, &list);
            self.drm.lock().unwrap().insert(b.pack.clone(), list);
        }
    }

    fn note_start_error(&self, pack: &str, e: &MiniError) {
        let cause = e.detail.as_ref().and_then(|d| d["cause"].as_str().or(d["reason"].as_str())).unwrap_or("start");
        tracing::warn!(pack, cause, error = %e.message, "the engine could not start");
        self.start_errors.lock().unwrap().insert(pack.to_string(), json!({ "message": e.message, "cause": cause, "at": now_ms() }));
    }

    fn clear_start_error(&self, pack: &str) {
        self.start_errors.lock().unwrap().remove(pack);
    }

    /// Why the pack's browser last failed to start, if it did and nothing has started since.
    pub fn start_error(&self, pack: &str) -> Option<Value> {
        self.start_errors.lock().unwrap().get(pack).cloned()
    }

    /// Make sure a browser of this pack is running for `store` (starting it if needed). Returns the product string.
    /// Used by "Try again" and by a switch, so an engine that cannot start is found out before anything depends on it.
    pub async fn ensure_started(self: &Arc<Self>, launch: &Launch, store: Store) -> MiniResult<String> {
        let b = self.browser(launch, store).await?;
        b.touch();
        Ok(b.product.clone())
    }

    /// Start a browser with a private, origin-rejecting CDP listener; retry an orphaned profile lock once.
    async fn launch(self: &Arc<Self>, launch: &Launch, store: Store) -> MiniResult<Arc<Browser>> {
        let mut attempts = 1;
        let mut retried_lock = false;
        let mut last = None;
        while attempts > 0 {
            match self.launch_once(launch, store).await {
                Ok(b) => return Ok(b),
                Err(e) => {
                    // A profile still held by a browser of an earlier run is cleared before each start; if one showed up
                    // in between, one more try finds it.
                    let in_use = e.detail.as_ref().is_some_and(|d| d["cause"] == "profile_in_use");
                    last = Some(e);
                    if in_use && !retried_lock {
                        retried_lock = true;
                        continue;
                    }
                    attempts -= 1;
                }
            }
        }
        Err(last.unwrap_or_else(|| MiniError::internal("the engine did not start")))
    }

    async fn launch_once(self: &Arc<Self>, launch: &Launch, store: Store) -> MiniResult<Arc<Browser>> {
        let user_data = match store {
            Store::Personal | Store::Agent | Store::Project(_) => launch.root.join("profiles").join(store.as_str()),
            Store::Private => launch.root.join("private").join(new_id("p")),
        };
        // The supervisor owns cleanup only after startup succeeds. Earlier errors (including
        // preflight, spawn and CDP connection failures) must retire this attempt's private data.
        let result = self.start_profile(launch, store, user_data.clone()).await;
        if result.is_err() && store == Store::Private {
            if let Err(error) = super::remove_tree(user_data).await {
                tracing::warn!(%error, "could not remove a failed private engine profile");
            }
        }
        result
    }

    async fn start_profile(self: &Arc<Self>, launch: &Launch, store: Store, user_data: PathBuf) -> MiniResult<Arc<Browser>> {
        std::fs::create_dir_all(&user_data).map_err(|e| MiniError::internal(format!("could not create the engine profile: {e}")))?;
        super::restrict(&launch.root);
        super::restrict(&user_data);
        let os = launchcheck::this_os();
        // The program is a program for this computer (a Mac's must be a Mac program for its processor), and any quarantine mark on
        // it is removed. A browser of an earlier run that is still holding this profile is stopped: on macOS nothing ends a child
        // whose parent died, and a second Chrome on the same profile hands over to it and exits.
        launchcheck::preflight(&launch.exe)?;
        if store != Store::Private {
            let dir = user_data.clone();
            if let Ok(Some(pid)) = tokio::task::spawn_blocking(move || launchcheck::reap_orphan(&dir)).await {
                tracing::warn!(pack = %launch.pack, pid, "stopped a browser from an earlier run that still held the engine's profile");
            }
        }
        let args = launch_args(&user_data, store, needs_no_sandbox());
        let mut cmd = tokio::process::Command::new(&launch.exe);
        cmd.args(&args).current_dir(&launch.root).env_clear().stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        for k in PASS_ENV {
            if let Some(v) = std::env::var_os(k) {
                cmd.env(k, v);
            }
        }
        cmd.kill_on_drop(true);
        #[cfg(unix)]
        cmd.process_group(0);
        #[cfg(target_os = "linux")]
        unsafe {
            cmd.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                Ok(())
            });
        }
        let mut child = cmd.spawn().map_err(|e| launchcheck::spawn_error(&e, os))?;
        let pid = child.id();
        let stderr = child.stderr.take().ok_or_else(|| MiniError::internal("no engine output"))?;
        let mut lines = BufReader::new(stderr).lines();
        let mut tail: VecDeque<String> = VecDeque::new();
        // The browser says where its DevTools socket is on stderr; the `DevToolsActivePort` file in the profile says the same,
        // so a browser that logs elsewhere (or whose line was lost) is found that way.
        enum Seen {
            Address(String),
            Ended,
        }
        let seen = tokio::time::timeout(launchcheck::start_timeout(os), async {
            loop {
                tokio::select! {
                    l = lines.next_line() => match l {
                        Ok(Some(l)) => {
                            if let Some(rest) = l.split("DevTools listening on ").nth(1) {
                                return Seen::Address(rest.trim().to_string());
                            }
                            tail.push_back(l);
                            if tail.len() > 20 {
                                tail.pop_front();
                            }
                        }
                        _ => return Seen::Ended,
                    },
                    _ = tokio::time::sleep(Duration::from_millis(15)) => {
                        if let Some(u) = launchcheck::read_active_port(&user_data) {
                            return Seen::Address(u);
                        }
                    }
                }
            }
        })
        .await;
        let ws = match seen {
            Ok(Seen::Address(u)) => u,
            other => {
                let log = tail.iter().cloned().collect::<Vec<_>>().join("\n");
                // How it ended, when it did: the exit status says more than the log ("killed by signal 9" is macOS refusing it).
                let mut code = None;
                #[allow(unused_mut)]
                let mut signal = None;
                let issue = if other.is_err() {
                    launchcheck::timeout_issue(os)
                } else {
                    if let Ok(Ok(status)) = tokio::time::timeout(Duration::from_secs(2), child.wait()).await {
                        code = status.code();
                        #[cfg(unix)]
                        {
                            use std::os::unix::process::ExitStatusExt;
                            signal = status.signal();
                        }
                    }
                    launchcheck::exit_issue(code, signal, &log, os)
                };
                super::kill_group(pid, true);
                let _ = child.kill().await;
                return Err(launchcheck::start_error(&issue, code, signal, &log, os));
            }
        };
        let Some(cdp_port) = ws.strip_prefix("ws://127.0.0.1:").and_then(|s| s.split('/').next()).and_then(|p| p.parse::<u16>().ok()) else {
            super::kill_group(pid, true);
            let _ = child.kill().await;
            return Err(upstream("The engine returned an invalid loopback address."));
        };
        // Keep draining the engine's output so it never blocks on a full pipe.
        tokio::spawn(async move { while let Ok(Some(_)) = lines.next_line().await {} });
        let (cdp, events) = match Cdp::connect_with_blocked(&ws, self.has_blocked.clone()).await {
            Ok(x) => x,
            Err(e) => {
                super::kill_group(pid, true);
                let _ = child.kill().await;
                let issue = launchcheck::StartIssue {
                    reason: "connect",
                    message: format!("Mini started the engine but could not connect to it ({}). You can try again, or use Built-in in Settings › Advanced › Browser engine.", e.message),
                };
                return Err(launchcheck::start_error(&issue, None, None, &e.message, os));
            }
        };
        let downloads_dir = downloads::directory(&launch.root);
        let dir_ok = match std::fs::create_dir_all(&downloads_dir) {
            Ok(()) => true,
            Err(e) => {
                tracing::warn!(error = %e, "could not create Downloads directory");
                false
            }
        };
        let (ver, _, dl) = tokio::join!(
            cdp.send("Browser.getVersion", json!({}), None),
            cdp.send("Target.setDiscoverTargets", json!({ "discover": true }), None),
            async {
                if dir_ok {
                    cdp.send("Browser.setDownloadBehavior", json!({ "behavior": "allowAndName", "downloadPath": downloads_dir, "eventsEnabled": true }), None).await
                } else {
                    Ok(Value::Null)
                }
            }
        );
        let product = ver.ok().and_then(|v| v["product"].as_str().map(String::from)).unwrap_or_default();
        if let Err(e) = dl {
            tracing::warn!(error = %e.message, "could not configure browser downloads");
        }
        let (kill_tx, kill_rx) = oneshot::channel::<bool>();
        let (done_tx, done_rx) = watch::channel(false);
        let b = Arc::new(Browser {
            pack: launch.pack.clone(),
            store,
            pid,
            cdp: cdp.clone(),
            product,
            user_data: user_data.clone(),
            started_at: now_ms(),
            downloads_dir,
            cdp_port,
            inspector: Mutex::new(None),
            launch: launch.clone(),
            last_used: Mutex::new(Instant::now()),
            stopping: AtomicBool::new(false),
            warm_target: Mutex::new(None),
            kill: Mutex::new(Some(kill_tx)),
            done: done_rx,
        });
        // Supervisor: owns the child; on stop asks the browser to close (it flushes its profile), then the group.
        {
            let me = Arc::downgrade(self);
            let b2 = b.clone();
            tokio::spawn(async move {
                tokio::select! {
                    _ = child.wait() => {}
                    hard = kill_rx => {
                        if !hard.unwrap_or(true) {
                            b2.cdp.post("Browser.close", json!({}), None);
                            if tokio::time::timeout(STOP_GRACE, child.wait()).await.is_err() {
                                super::kill_group(b2.pid, false);
                                if tokio::time::timeout(STOP_GRACE, child.wait()).await.is_err() {
                                    super::kill_group(b2.pid, true);
                                    let _ = child.kill().await;
                                }
                            }
                        } else {
                            super::kill_group(b2.pid, true);
                            let _ = child.kill().await;
                        }
                    }
                }
                super::kill_group(b2.pid, true);
                let _ = child.wait().await;
                let _ = done_tx.send(true);
                if b2.store == Store::Private {
                    let _ = super::remove_tree(b2.user_data.clone()).await;
                }
                if let Some(me) = me.upgrade() {
                    me.forget_browser(&b2);
                }
            });
        }
        // Event pump.
        {
            let me = Arc::downgrade(self);
            let pack = launch.pack.clone();
            tokio::spawn(async move {
                let mut events = events;
                while let Some(ev) = events.recv().await {
                    let Some(me) = me.upgrade() else { break };
                    me.on_event(&pack, store, ev);
                }
            });
        }
        if self.state.get().and_then(|w| w.upgrade()).is_some_and(|s| super::devmode::effective(&s)) {
            match super::devmode::Broker::start(cdp_port).await {
                Ok(broker) => *b.inspector.lock().unwrap() = Some(broker),
                Err(error) => tracing::warn!(error=%error.message,"could not start inspector gateway"),
            }
        }
        tracing::info!(pack = %launch.pack, store = store.as_str(), pid = ?pid, "engine started");
        Ok(b)
    }

    /// A browser ended: drop it and every page it had.
    fn forget_browser(&self, b: &Arc<Browser>) {
        b.inspector.lock().unwrap().take();
        {
            let mut map = self.browsers.lock().unwrap();
            let key = (b.pack.clone(), b.store);
            if map.get(&key).is_some_and(|x| Arc::ptr_eq(x, b)) {
                map.remove(&key);
            }
        }
        let gone: Vec<(String, Tab)> = {
            let mut tabs = self.tabs.lock().unwrap();
            let ids: Vec<String> = tabs.iter().filter(|(_, t)| t.pack == b.pack && t.store == b.store).map(|(k, _)| k.clone()).collect();
            let out: Vec<(String, Tab)> = ids.into_iter().filter_map(|id| tabs.remove(&id).map(|t| (id, t))).collect();
            let mut sessions = self.sessions.lock().unwrap();
            for (_, t) in &out {
                sessions.remove(&t.session);
            }
            out
        };
        for (id, t) in gone {
            self.page_event(&t.app_id, &id, "closed", json!({ "reason": "engine_stopped" }));
        }
        tracing::info!(pack = %b.pack, store = b.store.as_str(), "engine stopped");
    }

    async fn stop_browser(&self, b: &Arc<Browser>, hard: bool) {
        b.stopping.store(true, Ordering::SeqCst);
        if let Some(tx) = b.kill.lock().unwrap().take() {
            let _ = tx.send(hard);
        }
        b.exited().await;
    }

    /// Stop the browsers of one pack (uninstall, artifact deleted). Returns how many ran.
    pub async fn stop_pack(&self, pack: &str) -> usize {
        let list: Vec<Arc<Browser>> = self.browsers.lock().unwrap().values().filter(|b| b.pack == pack).cloned().collect();
        for b in &list {
            self.stop_browser(b, false).await;
        }
        list.len()
    }

    /// Clear one project profile of one pack: stop its browser (its pages close with `engine_stopped`) and delete its
    /// profile folder, nothing else. Returns whether a folder was there.
    pub async fn clear_store(&self, pack_root: &std::path::Path, pack: &str, store: Store) -> MiniResult<bool> {
        if !matches!(store, Store::Project(_)) {
            return Err(MiniError::invalid("Only a project profile can be cleared on its own."));
        }
        let running = self.browsers.lock().unwrap().get(&(pack.to_string(), store)).cloned();
        if let Some(b) = running {
            self.stop_browser(&b, false).await;
        }
        let dir = pack_root.join("profiles").join(store.as_str());
        // A browser profile is thousands of files: delete it off the async workers.
        tokio::task::spawn_blocking(move || {
            if !dir.exists() {
                return Ok(false);
            }
            std::fs::remove_dir_all(&dir).map_err(|e| MiniError::internal(format!("could not delete the project profile: {e}")))?;
            Ok(true)
        })
        .await
        .map_err(|e| MiniError::internal(format!("could not delete the project profile: {e}")))?
    }

    pub async fn stop_all(&self) {
        let list: Vec<Arc<Browser>> = self.browsers.lock().unwrap().values().cloned().collect();
        for b in &list {
            self.stop_browser(b, false).await;
        }
    }

    pub fn kill_all_now(&self) {
        let list: Vec<Arc<Browser>> = self.browsers.lock().unwrap().drain().map(|(_, b)| b).collect();
        for b in list {
            super::kill_group(b.pid, true);
            if let Some(tx) = b.kill.lock().unwrap().take() {
                let _ = tx.send(true);
            }
        }
    }

    /// Start `launch`'s personal browser before its first page, so that page opens without a cold start. Opens no page;
    /// a browser already running is only touched (its idle clock starts over). Meant to run once the shell is idle, never
    /// on the startup path.
    pub async fn prewarm(self: &Arc<Self>, launch: &Launch) -> MiniResult<()> {
        self.browser(launch, Store::Personal).await?.touch();
        Ok(())
    }

    /// The desktop app came to the foreground (`true`) or went to the background. In the foreground a personal browser
    /// with no pages is kept running; in the background [`Chromium::reap_idle`] stops it after the idle time, counted
    /// from the moment the app left the foreground.
    pub fn set_foreground(&self, foreground: bool) {
        if self.foreground.swap(foreground, Ordering::SeqCst) && !foreground {
            for b in self.browsers.lock().unwrap().values() {
                b.touch();
            }
        }
    }

    /// Mini's theme changed (`setAppearance`): keep it for pages opened later and tell every open page now.
    pub fn set_color_scheme(&self, scheme: Option<&'static str>) {
        *self.color_scheme.lock().unwrap() = scheme;
        let params = self.color_scheme_media();
        let pages: Vec<_> = self.tabs.lock().unwrap().values().map(|t| ((t.pack.clone(), t.store), t.session.clone())).collect();
        let browsers = self.browsers.lock().unwrap();
        for (key, session) in pages {
            if let Some(b) = browsers.get(&key) {
                b.cdp.post("Emulation.setEmulatedMedia", params.clone(), Some(&session));
            }
        }
    }

    /// The `Emulation.setEmulatedMedia` parameters for the stored theme. With no theme the list is empty, which clears
    /// the override so the page follows the engine again.
    fn color_scheme_media(&self) -> Value {
        let features = match *self.color_scheme.lock().unwrap() {
            Some(scheme) => json!([{ "name": "prefers-color-scheme", "value": scheme }]),
            None => json!([]),
        };
        json!({ "features": features })
    }

    /// Stop browsers that have had no pages for the idle time (personal ones only while the app is in the background, private ones
    /// after [`IDLE_PRIVATE`] at most).
    pub async fn reap_idle(&self) -> usize {
        let idle = self.idle();
        let keep_personal = self.foreground.load(Ordering::SeqCst);
        // Choose and mark under the tabs lock: `open_tab` registers a page under it and refuses a stopping browser.
        let list: Vec<Arc<Browser>> = {
            let tabs = self.tabs.lock().unwrap();
            let busy: Vec<(String, Store)> = tabs.values().map(|t| (t.pack.clone(), t.store)).collect();
            let list: Vec<Arc<Browser>> = self
                .browsers
                .lock()
                .unwrap()
                .iter()
                .filter(|(k, _)| !(keep_personal && k.1 == Store::Personal))
                .filter(|(k, b)| !busy.contains(k) && !b.stopping() && b.last_used.lock().unwrap().elapsed() >= if k.1 == Store::Private { idle.min(IDLE_PRIVATE) } else { idle })
                .map(|(_, b)| b.clone())
                .collect();
            for b in &list {
                b.stopping.store(true, Ordering::SeqCst);
            }
            list
        };
        for b in &list {
            tracing::info!(pack = %b.pack, store = b.store.as_str(), "stopping an idle engine");
            self.stop_browser(b, false).await;
        }
        list.len()
    }

    /// Pids of a pack's running browsers, without the per-call process scan `running` does for its stats (host.metrics, metrics.rs).
    pub fn running_pids(&self, pack: &str) -> Vec<u32> {
        self.browsers.lock().unwrap().values().filter(|b| b.pack == pack && b.running()).filter_map(|b| b.pid).collect()
    }

    /// Running browsers of a pack, for the registry.
    pub fn running(&self, pack: &str) -> Vec<Value> {
        let snapshot: Vec<(String, Option<u32>, String, i64, usize)> = {
            let tabs = self.tabs.lock().unwrap();
            let browsers = self.browsers.lock().unwrap();
            browsers
                .values()
                .filter(|b| b.pack == pack && b.running())
                .map(|b| {
                    let pages = tabs.values().filter(|t| t.pack == pack && t.store == b.store).count();
                    (b.store.as_str().to_string(), b.pid, b.product.clone(), b.started_at, pages)
                })
                .collect()
        };
        // Both mutexes are dropped before spawning `ps` / reading `/proc` in `group_stats`,
        // so 5s engine polling never stalls 60fps screencasts or input dispatch.
        let mut v: Vec<Value> = snapshot
            .into_iter()
            .map(|(store, pid, product, started_at, pages)| {
                json!({
                    "store": store,
                    "pid": pid,
                    "product": product,
                    "startedAt": started_at,
                    "pages": pages,
                    "stats": pid.and_then(crate::service::group_stats),
                })
            })
            .collect();
        v.sort_by(|a, b| a["store"].as_str().cmp(&b["store"].as_str()));
        v
    }

    // ------------------------------------------------------------ cookies

    pub async fn export_cookies(self: &Arc<Self>, launch: &Launch, store: Store) -> MiniResult<Vec<Value>> {
        loop {
            let b = self.browser(launch, store).await?;
            b.touch();
            let r = cookies::export(&b.cdp).await;
            b.touch();
            // The idle stop can pick this very moment: the next one has the same cookies, and with one just started there is no such stop.
            if r.is_err() && b.stopping() {
                continue;
            }
            return r;
        }
    }

    pub async fn import_cookies(self: &Arc<Self>, launch: &Launch, store: Store, list: &[Value]) -> MiniResult<(usize, usize)> {
        loop {
            let b = self.browser(launch, store).await?;
            b.touch();
            let r = cookies::import(&b.cdp, list).await;
            b.touch();
            if r.is_err() && b.stopping() {
                continue; // As above; setting a cookie twice is setting it once.
            }
            return r;
        }
    }

    // ------------------------------------------------------------ pages

    pub fn is_ours(id: &str) -> bool {
        id.starts_with(ID_PREFIX)
    }

    fn tab_of(&self, id: &str, app: &str) -> MiniResult<Tab> {
        match self.tabs.lock().unwrap().get(id) {
            None => Err(MiniError::not_found("That page is not open.")),
            Some(t) if t.app_id == app => Ok(t.clone()),
            Some(_) => Err(MiniError::forbidden("That page belongs to another app.")),
        }
    }

    fn browser_of(&self, t: &Tab) -> MiniResult<Arc<Browser>> {
        let b = self.browsers.lock().unwrap().get(&(t.pack.clone(), t.store)).cloned().filter(|b| b.running());
        let b = b.ok_or_else(|| upstream("The engine is not running."))?;
        b.touch();
        Ok(b)
    }

    /// Owned page → (page, its browser).
    fn owned(&self, id: &str, app: &str) -> MiniResult<(Tab, Arc<Browser>)> {
        let t = self.tab_of(id, app)?;
        let b = self.browser_of(&t)?;
        Ok((t, b))
    }

    /// [`Chromium::owned`] for a view-scoped page command (navigation, history, reload, stop): the caller's view is
    /// checked and its ownership generation snapshotted, then the op waits for the stream lock (so an adoption already
    /// in flight, which holds it, finishes first) and is checked again against the snapshot.
    ///
    /// The lock comes back with the page: the caller issues its commands ([`super::cdp::Cdp::issue`]) while holding it
    /// and drops it before awaiting their answers. The check, the issue and an adoption are thereby serialized (an
    /// adoption cannot rebind the page between the check and the command reaching the engine, so an op that arrived
    /// before an adoption never runs after it, even when the page went A→B→A), while an answer a dialog or a login
    /// prompt holds open never holds the lock (the adoption, and whoever answers the prompt, are not kept waiting).
    async fn owned_by_view(&self, id: &str, app: &str, instance: Option<&str>) -> MiniResult<(Tab, Arc<Browser>, tokio::sync::OwnedMutexGuard<()>)> {
        let t = self.tab_of(id, app)?;
        let gen = t.owner_snapshot(instance)?;
        let guard = t.stream_lock.clone().lock_owned().await;
        let t = self.tab_of(id, app)?;
        t.check_owner(instance, gen)?;
        let b = self.browser_of(&t)?;
        Ok((t, b, guard))
    }

    /// Snapshot who may act on the page now (when an `input`/`edit` op arrives): a view must be the one the page is
    /// bound to, and its ownership generation is remembered so [`Chromium::act_lock`] refuses the op if any adoption
    /// came in between (even A→B→A).
    pub(super) fn act_ticket<'a>(&self, id: &str, app: &str, who: Acting<'a>) -> MiniResult<ActTicket<'a>> {
        let t = self.tab_of(id, app)?;
        let gen = match who {
            Acting::View(instance) => t.owner_snapshot(Some(instance))?,
            Acting::Trusted => t.owner_gen,
        };
        Ok(ActTicket { who, gen })
    }

    /// Right before an `input`/`edit` op issues its page commands: for a view, waits for the stream lock (an adoption
    /// in flight finishes first) and checks the ticket again under it, returning the lock, which the caller holds while
    /// it issues ([`super::cdp::Cdp::issue`]/`post`) and drops before awaiting answers (see [`Chromium::owned_by_view`]).
    /// Trusted automation acts on whichever view shows the page and takes no lock.
    async fn act_lock(&self, id: &str, app: &str, ticket: ActTicket<'_>) -> MiniResult<(Tab, Arc<Browser>, Option<tokio::sync::OwnedMutexGuard<()>>)> {
        match ticket.who {
            Acting::Trusted => {
                let (t, b) = self.owned(id, app)?;
                Ok((t, b, None))
            }
            Acting::View(instance) => {
                let t = self.tab_of(id, app)?;
                let guard = t.stream_lock.clone().lock_owned().await;
                let t = self.tab_of(id, app)?;
                t.check_owner(Some(instance), ticket.gen)?;
                let b = self.browser_of(&t)?;
                Ok((t, b, Some(guard)))
            }
        }
    }

    pub fn ids_for(&self, app: &str, view_instance: Option<&str>) -> Vec<String> {
        let mut v: Vec<String> = self
            .tabs
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, t)| t.app_id == app && view_instance.is_none_or(|vi| t.view_instance == vi))
            .map(|(k, _)| k.clone())
            .collect();
        v.sort();
        v
    }

    /// Every page a shell view owns, whichever app opened it, as `(id, app)`: the pages that must close when that view
    /// closes. A page another view adopted is bound to that view now, so it is not listed; and the caller closes through
    /// [`Chromium::close`] with this instance, so an adoption that lands after this listing still keeps its page.
    pub fn ids_for_instance(&self, view_instance: &str) -> Vec<(String, String)> {
        if view_instance.is_empty() {
            return Vec::new();
        }
        let mut v: Vec<(String, String)> = self
            .tabs
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, t)| t.view_instance == view_instance)
            .map(|(k, t)| (k.clone(), t.app_id.clone()))
            .collect();
        v.sort();
        v
    }

    pub fn owners(&self) -> Vec<String> {
        let mut v: Vec<String> = self.tabs.lock().unwrap().values().map(|t| t.app_id.clone()).collect();
        v.sort();
        v.dedup();
        v
    }

    pub fn list(&self, app: &str) -> Vec<Value> {
        let tabs = self.tabs.lock().unwrap();
        let mut rows: Vec<(&String, &Tab)> = tabs.iter().filter(|(_, t)| t.app_id == app && !t.unclaimed).collect();
        rows.sort_by(|a, b| a.0.cmp(b.0));
        rows.into_iter()
            .map(|(id, t)| {
                let mut row = json!({ "id": id, "url": t.url, "title": t.title, "loading": t.loading, "engine": t.pack, "context": t.context.workspace });
                if let Some(why) = self.stayed_out(id) {
                    row["stayedOut"] = json!(why.as_str());
                }
                row
            })
            .collect()
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn create(
        self: &Arc<Self>,
        launch: &Launch,
        app: &str,
        ctx: &Context,
        store: Store,
        view_instance: &str,
        url: &str,
        size: (u32, u32),
        scale: f64,
        visible: bool,
        quality: u8,
        hold_downloads: bool,
    ) -> MiniResult<(String, Option<String>)> {
        self.create_staying_out(launch, app, ctx, store, view_instance, url, size, scale, visible, quality, hold_downloads, None, false).await
    }

    /// The same, for a page that may not go to some addresses (`create {stayOut}`).
    #[allow(clippy::too_many_arguments)]
    pub async fn create_staying_out(
        self: &Arc<Self>,
        launch: &Launch,
        app: &str,
        ctx: &Context,
        store: Store,
        view_instance: &str,
        url: &str,
        size: (u32, u32),
        scale: f64,
        visible: bool,
        quality: u8,
        hold_downloads: bool,
        stay_out: Option<StayOut>,
        popups: bool,
    ) -> MiniResult<(String, Option<String>)> {
        {
            let tabs = self.tabs.lock().unwrap();
            if tabs.len() >= MAX_TOTAL {
                return Err(MiniError::new(ErrorCode::Conflict, format!("Mini already has {MAX_TOTAL} pages open in this engine. Close some and try again.")));
            }
            if tabs.values().filter(|t| t.app_id == app).count() >= MAX_PER_APP {
                return Err(MiniError::new(ErrorCode::Conflict, format!("This app already has {MAX_PER_APP} pages open. Close some and try again.")));
            }
        }
        let b = self.browser(launch, store).await?;
        let id = format!("{ID_PREFIX}{}", new_id("wv"));
        let seed = TabSeed { app_id: app.to_string(), view_instance: view_instance.to_string(), context: ctx.clone(), store, pack: launch.pack.clone(), size, scale, quality, visible, url: url.to_string(), hold_downloads, stay_out, popups, made: None };
        match self.open_tab(&b, id.clone(), seed.clone()).await {
            Ok(result) => Ok(result),
            Err(e) => {
                // Retry only if an idle stop or process exit replaced the browser.
                drop(self.starting.lock().await);
                let fresh = self.browser(launch, store).await?;
                if Arc::ptr_eq(&fresh, &b) { return Err(e); }
                self.open_tab(&fresh, id, seed).await
            }
        }
    }

    /// Open a target in `b` and register it as page `id` (a new page, or an existing page after its browser restarted).
    async fn open_tab(self: &Arc<Self>, b: &Arc<Browser>, id: String, seed: TabSeed) -> MiniResult<(String, Option<String>)> {
        let TabSeed { app_id: app, view_instance, context: ctx, store, pack, size, scale, quality, visible, url, hold_downloads, stay_out, popups, made } = seed;
        let unclaimed = made.is_some();
        let app = app.as_str();
        let way = match &stay_out {
            // Only a private page: any other needs the sign-ins of the store it shares with the person's pages.
            Some(rule) if store == Store::Private && rule.guards_connections() && guarded_way::leads_out_directly().await => Some(self.own_way(b, &id, rule).await?),
            _ => None,
        };
        let prewarmed = if made.is_some() { made } else if way.is_some() { None } else { b.warm_target.lock().unwrap().take() };
        let (target, session) = if let Some(pair) = prewarmed {
            pair
        } else {
            let mut blank = json!({ "url": "about:blank" });
            if let Some(way) = &way {
                blank["browserContextId"] = json!(way.context);
            }
            let r = b.cdp.send("Target.createTarget", blank, None).await?;
            let target = r["targetId"].as_str().ok_or_else(|| upstream("The engine did not open a page."))?.to_string();
            let r = b.cdp.send("Target.attachToTarget", json!({ "targetId": target, "flatten": true }), None).await?;
            let session = r["sessionId"].as_str().ok_or_else(|| upstream("The engine did not attach to the page."))?.to_string();
            (target, session)
        };
        // Refill one prewarmed blank target asynchronously after navigation settles (deferred so it never competes with first paint).
        if b.pid.is_some() && b.warm_target.lock().unwrap().is_none() && b.running() {
            let b_warm = b.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(120)).await;
                if !b_warm.running() || b_warm.warm_target.lock().unwrap().is_some() {
                    return;
                }
                let Ok(r) = b_warm.cdp.send("Target.createTarget", json!({ "url": "about:blank" }), None).await else { return };
                let Some(tid) = r["targetId"].as_str().map(String::from) else { return };
                let Ok(r) = b_warm.cdp.send("Target.attachToTarget", json!({ "targetId": tid, "flatten": true }), None).await else {
                    b_warm.cdp.post("Target.closeTarget", json!({ "targetId": tid }), None);
                    return;
                };
                let Some(sid) = r["sessionId"].as_str().map(String::from) else {
                    b_warm.cdp.post("Target.closeTarget", json!({ "targetId": tid }), None);
                    return;
                };
                let discard = {
                    let mut slot = b_warm.warm_target.lock().unwrap();
                    if b_warm.running() && slot.is_none() {
                        *slot = Some((tid.clone(), sid));
                        false
                    } else {
                        true
                    }
                };
                if discard {
                    b_warm.cdp.post("Target.closeTarget", json!({ "targetId": tid }), None);
                }
            });
        }
        let nonce: String = new_id("n").chars().filter(|c| c.is_ascii_alphanumeric()).rev().take(14).collect();
        // `reap_idle` marks a browser stopping under this same lock, so a page lands either before (and keeps the
        // browser busy) or after (and is refused here, and `create` retries on a fresh browser), never inside a stop.
        let registered = {
            let mut tabs = self.tabs.lock().unwrap();
            let open = !b.stopping();
            if open {
                tabs.insert(
                    id.clone(),
                    Tab {
                        adopted: false,
                        adopt_fence: 0,
                        owner_gen: 0,
                        app_id: app.to_string(),
                        view_instance,
                        context: ctx,
                        store,
                        pack,
                        target: target.clone(),
                        session: session.clone(),
                        cdp: b.cdp.clone(),
                        url: "about:blank".into(),
                        title: String::new(),
                        loading: false,
                        visible: false,
                        width: size.0,
                        height: size.1,
                        scale,
                        quality,
                        seq: 0,
                        generation: 0,
                        stream_started_at: Instant::now(),
                        stream_lock: Arc::new(tokio::sync::Mutex::new(())),
                        history: Arc::default(),
                        resting: None,
                        resting_deadline: None,
                        last_frame: None,
                        shot: None,
                        frame_size: None,
                        title_job: None,
                        deferred: None,
                        sent: None,
                        rested: false,
                        settled: false,
                        announcing: 0,
                        announced: 0,
                        leaving: false,
                        not_opened: false,
                        failure_told: false,
                        owed: false,
                        cursor: String::new(),
                        cursor_at: None,
                        cursor_busy: false,
                        muted: false,
                        audio: HashMap::new(),
                        sharing: HashMap::new(),
                        media_scripts: HashMap::new(),
                        media_hooks: HashMap::new(),
                        mute_seq: 0,
                        can_go_back: false,
                        can_go_forward: false,
                        acked: 0,
                        held_ack: Vec::new(),
                        main_frame: None,
                        hold_downloads,
                        popups,
                        unclaimed,
                        streaming: None,
                        scroll: Scroll::default(),
                        scroll_watch: None,
                        restarting: false,
                        raw_stream: false,
                        auto: Arc::new(PageAuto::new(&nonce)),
                    },
                );
            }
            if open {
                self.sessions.lock().unwrap().insert(session.clone(), id.clone());
            }
            open
        };
        if !registered {
            b.cdp.post("Target.closeTarget", json!({ "targetId": target }), None);
            return Err(upstream("The engine was stopping."));
        }
        if let Some(rule) = stay_out {
            self.keep_out(&id, rule, way);
        }
        let setup = async {
            let s = Some(session.as_str());
            // The theme goes in the same batch as the first paint's metrics, so a dark site never shows its light
            // version first. A refusal only costs the theme, so it does not fail the page.
            let (page_en, _, _, dev_metrics, tree_res, _) = tokio::join!(
                b.cdp.send("Page.enable", json!({}), s),
                b.cdp.send("Emulation.setFocusEmulationEnabled", json!({ "enabled": true }), s),
                b.cdp.send("Emulation.setEmulatedMedia", self.color_scheme_media(), s),
                b.cdp.send("Emulation.setDeviceMetricsOverride", metrics(size, scale), s),
                b.cdp.send("Page.getFrameTree", json!({}), s),
                self.auto_setup(b, &id, &session),
            );
            page_en?;
            dev_metrics?;
            if let Ok(tree) = tree_res {
                if let Some(f) = tree["frameTree"]["frame"]["id"].as_str() {
                    if let Some(t) = self.tabs.lock().unwrap().get_mut(&id) {
                        t.main_frame = Some(f.to_string());
                    }
                }
            }
            MiniResult::Ok(())
        };
        if let Err(e) = setup.await {
            self.tabs.lock().unwrap().remove(&id);
            self.sessions.lock().unwrap().remove(&session);
            self.clear_blocked(&id);
            b.cdp.post("Target.closeTarget", json!({ "targetId": target }), None);
            return Err(e);
        }
        if visible {
            self.set_visible(&id, app, None, true).await?;
        }
        if url != "about:blank" {
            if let Err(e) = self.navigate(&id, app, None, &url).await {
                self.update(&id, |t| t.loading = false);
                self.page_event(app, &id, "loadError", json!({ "url": url, "error": e.message }));
                return Ok((id, Some(e.message)));
            }
        }
        Ok((id, None))
    }

    // ------------------------------------------------------------ developer mode

    /// Revoke or expose inspector gateways without touching browser processes or targets.
    pub async fn reconcile_developer_mode(self: &Arc<Self>, want: bool) -> usize {
        let _guard = self.starting.lock().await;
        let browsers: Vec<_> = self.browsers.lock().unwrap().values().filter(|b| b.running()).cloned().collect();
        let mut n = 0;
        for b in browsers {
            if want && b.inspector.lock().unwrap().is_none() {
                match super::devmode::Broker::start(b.cdp_port).await {
                    Ok(proxy) => { *b.inspector.lock().unwrap() = Some(proxy); n += 1; }
                    Err(e) => tracing::warn!(error = %e.message, "could not start inspector gateway"),
                }
            } else if !want && b.inspector.lock().unwrap().take().is_some() {
                n += 1;
                let sessions:Vec<_>=self.tabs.lock().unwrap().values().filter(|t|t.pack==b.pack&&t.store==b.store).map(|t|t.session.clone()).collect();
                for session in sessions {
                    b.cdp.post("Overlay.setInspectMode",json!({"mode":"none"}),Some(&session));
                    b.cdp.post("Overlay.hideHighlight",json!({}),Some(&session));
                }
            }
        }
        n
    }

    pub(super) fn inspector_target(&self, id: &str, app: &str) -> MiniResult<(u16, String)> {
        let t = self.tab_of(id, app)?;
        let b = self.browser_of(&t)?;
        let port = b.inspector.lock().unwrap().as_ref().map(|p| p.port);
        port.map(|p| (p, t.target)).ok_or_else(|| MiniError::forbidden("Developer mode is off."))
    }

    pub(super) fn origin_window(&self, id: &str, app: &str) -> Option<String> {
        self.tab_of(id, app).ok().map(|t| t.view_instance.strip_prefix("pop_").unwrap_or("main").to_string())
    }

    /// Number of pages currently held by the host.
    pub fn pages_open(&self) -> usize {
        self.tabs.lock().unwrap().len()
    }

    /// Send the page to `url`. `Ok(false)` is a navigation that left the page where it was without failing: the
    /// address turned out to be a download (or answered with nothing to show), so the page it was asked from
    /// stays, and says so, rather than reading as a page that could not load.
    ///
    /// Chrome answers `Page.navigate` when the site does, so a slow site is not waited for: once the page is loading, the
    /// caller gets only an answer that comes within [`NAV_ANSWER_GRACE`] (an address that cannot be reached at all). A
    /// later one is told as an event of the page, `loadError` for a failure.
    pub async fn navigate(self: &Arc<Self>, id: &str, app: &str, instance: Option<&str>, url: &str) -> MiniResult<bool> {
        let (t, b, guard) = self.owned_by_view(id, app, instance).await?;
        let from = t.url.clone();
        if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
            t.loading = true;
            t.leaving = true;
            t.url = url.to_string();
        }
        self.page_event(app, id, "loading", json!({ "url": url }));
        let (ask, started) = (t.auto.ask_nav(), t.auto.nav_started());
        let mut issued = b.cdp.issue("Page.navigate", json!({ "url": url }), Some(&t.session))?;
        drop(guard);
        let mut deadline = tokio::time::Instant::now() + cdp::CALL_TIMEOUT;
        let mut loading = false;
        let r = loop {
            let notified = t.auto.signal.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            // A login prompt or a dialog can hold `Page.navigate` open until someone answers: return then, the page is loading.
            if t.auto.prompt_open() {
                self.answer_navigation_later(&t, id, app, url, from, ask, issued.detach());
                return Ok(true);
            }
            if !loading && t.auto.nav_started() != started {
                loading = true;
                deadline = tokio::time::Instant::now() + NAV_ANSWER_GRACE;
            }
            tokio::select! {
                r = issued.answer_until(deadline) => match r {
                    Err(e) if loading && e.code == ErrorCode::Timeout => {
                        self.answer_navigation_later(&t, id, app, url, from, ask, issued.detach());
                        return Ok(true);
                    }
                    Err(e) => {
                        self.update(id, |t| t.leaving = false);
                        return Err(e);
                    }
                    Ok(r) => break r,
                },
                _ = &mut notified => {}
            }
        };
        self.navigation_answered(&t, id, app, url, &from, ask, &r)
    }

    /// Wait for the answer of a navigation nobody waits for any more, and tell the page's app what came of it.
    #[allow(clippy::too_many_arguments)]
    fn answer_navigation_later(self: &Arc<Self>, t: &Tab, id: &str, app: &str, url: &str, from: String, ask: u64, mut issued: cdp::Issued<'static>) {
        let (me, t, id, app, url) = (Arc::downgrade(self), t.clone(), id.to_string(), app.to_string(), url.to_string());
        tokio::spawn(async move {
            // No answer (the page or the browser is gone, or the site never spoke) says nothing about the address.
            let Ok(r) = issued.answer_until(tokio::time::Instant::now() + NAV_ANSWER_LATEST).await else { return };
            let Some(me) = me.upgrade() else { return };
            if !t.auto.nav_in_charge(ask) || !me.tabs.lock().unwrap().contains_key(&id) {
                return;
            }
            if let Err(e) = me.navigation_answered(&t, &id, &app, &url, &from, ask, &r) {
                me.page_event(&app, &id, "loadError", json!({ "url": url, "error": e.message }));
            }
        });
    }

    /// What Chrome's answer to `Page.navigate` means for the page.
    #[allow(clippy::too_many_arguments)]
    fn navigation_answered(&self, t: &Tab, id: &str, app: &str, url: &str, from: &str, ask: u64, r: &Value) -> MiniResult<bool> {
        if t.auto.nav_in_charge(ask) {
            self.update(id, |t| t.leaving = false);
        }
        if navigation_stayed(r) {
            // Only the navigation still in charge of the page puts its address back: one that was aborted because
            // a later one replaced it leaves the page to that later one.
            let stayed = {
                let mut tabs = self.tabs.lock().unwrap();
                tabs.get_mut(id).filter(|now| now.url == url && t.auto.nav_in_charge(ask)).map(|t| {
                    t.loading = false;
                    t.url = from.to_string();
                    t.clone()
                })
            };
            if let Some(t) = stayed {
                self.page_event(app, id, "navigated", json!({"url":t.url,"title":t.title,"loading":false,"canGoBack":t.can_go_back,"canGoForward":t.can_go_forward}));
            }
            return Ok(false);
        }
        if let Some(e) = r["errorText"].as_str().filter(|e| !e.is_empty()) {
            if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
                t.loading = false;
                if t.auto.nav_in_charge(ask) {
                    t.not_opened = true;
                    t.failure_told = true;
                }
            }
            return Err(could_not_open(url, Some(e)));
        }
        Ok(true)
    }

    pub async fn set_bounds(self: &Arc<Self>, id: &str, app: &str, instance: Option<&str>, size: (u32, u32), scale: Option<f64>) -> MiniResult<()> {
        let t = self.tab_of(id, app)?;
        let gen = t.owner_snapshot(instance)?;
        let _guard = t.stream_lock.lock().await;
        let t = self.tab_of(id, app)?;
        t.check_owner(instance, gen)?;
        let b = self.browser_of(&t)?;
        let scale = scale.unwrap_or(t.scale);
        b.cdp.send("Emulation.setDeviceMetricsOverride", metrics(size, scale), Some(&t.session)).await?;
        let visible = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else { return Ok(()) };
            t.check_owner(instance, gen)?;
            t.width = size.0;
            t.height = size.1;
            t.scale = scale;
            t.visible
        };
        if visible {
            // Update screencast parameters in-place without Page.stopScreencast or `restarting = true`,
            // eliminating frame blackouts and stream teardown hitches during live window resize.
            self.update_screencast_smooth(id).await?;
        }
        Ok(())
    }

    /// Zero-HTTP, zero-blackout live resize path invoked from the open frame WebSocket (`frame.bounds`).
    /// Pipelines `Emulation.setDeviceMetricsOverride` via `cdp.post_raw` with ZERO `Page.startScreencast`
    /// calls so Chromium never tears down or recreates its Viz `FrameSinkVideoCapturer` during drag-resize.
    pub(crate) fn set_bounds_fast(self: &Arc<Self>, id: &str, app: &str, instance: Option<&str>, size: (u32, u32), scale: Option<f64>) -> MiniResult<()> {
        use std::fmt::Write as _;
        let (cdp, session, eff_scale) = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else {
                return Err(MiniError::not_found("That page is not open."));
            };
            if t.app_id != app {
                return Err(MiniError::forbidden("That page belongs to another app."));
            }
            t.check_instance(instance)?;
            let new_scale = scale.unwrap_or(t.scale);
            if t.width == size.0 && t.height == size.1 && (t.scale - new_scale).abs() < 1e-6 {
                return Ok(());
            }
            t.width = size.0;
            t.height = size.1;
            t.scale = new_scale;
            t.rested = false;
            // Push resting-frame capture deadline forward so PNG screenshot never stalls active drag-resize.
            if t.resting_deadline.is_some() {
                t.resting_deadline = Some(Instant::now() + Duration::from_millis(180));
            }
            (t.cdp.clone(), t.session.clone(), stream_scale(new_scale))
        };
        let mut m = String::with_capacity(96);
        let _ = write!(m, r#"{{"width":{},"height":{},"deviceScaleFactor":{},"mobile":false}}"#, size.0, size.1, eff_scale);
        cdp.post_raw("Emulation.setDeviceMetricsOverride", &m, Some(&session));
        // Chrome may send no frame for a page at rest that only got a new size, and the last one would stay up, stretched.
        self.resting_frame(id);
        Ok(())
    }

    /// Update an already-running screencast's parameters in-place (HTTP resize, HTTP scroll) without
    /// `Page.stopScreencast`, without setting `restarting = true`, and without bumping `generation`.
    /// Falls back to full `start_screencast` if the page is not currently streaming.
    async fn update_screencast_smooth(self: &Arc<Self>, id: &str) -> MiniResult<()> {
        let prepared = self.tabs.lock().unwrap().get(id).and_then(|t| {
            let spec = t.stream_spec();
            if t.streaming == Some(spec) {
                return Some(None);
            }
            t.streaming?;
            Some(Some((
                t.cdp.clone(),
                t.session.clone(),
                spec,
                t.scroll.active(),
                t.scale,
            )))
        });
        let Some(maybe) = prepared else {
            return self.start_screencast(id, false).await;
        };
        let Some((cdp, session, spec, scrolling, scale)) = maybe else {
            return Ok(());
        };
        // Only send Page.startScreencast when quality or downscaling actually changed (e.g. scroll quality or macOS 1x).
        // When not downscaling, Chrome automatically emits native resized frames on Emulation.setDeviceMetricsOverride!
        let needs_cap = scrolling || (cfg!(target_os = "macos") && stream_scale(scale) < 2.0);
        let params = if needs_cap {
            spec.screencast_params()
        } else {
            json!({ "format": "jpeg", "quality": spec.quality, "everyNthFrame": 1 })
        };
        if scrolling || self.tabs.lock().unwrap().get(id).and_then(|t| t.streaming).is_none_or(|prev| prev.quality != spec.quality || needs_cap) {
            while_swapping(|| cdp.send("Page.startScreencast", params.clone(), Some(&session))).await?;
        }
        if let Some(tab) = self.tabs.lock().unwrap().get_mut(id) {
            tab.streaming = Some(spec);
            tab.rested = false;
        }
        self.resting_frame(id);
        Ok(())
    }

    /// Start the frame stream, or restart it when its size or quality changed (a resize, a scroll's start or end).
    /// `force` restarts it anyway (an explicit `show`: a fresh stream with a fresh ack window). Called under the stream lock.
    async fn start_screencast(self: &Arc<Self>, id: &str, force: bool) -> MiniResult<()> {
        let prepared = self.tabs.lock().unwrap().get_mut(id).and_then(|t| {
            // Already streaming as it should: nothing to do (and the ack window stays as it is).
            if !force && t.streaming == Some(t.stream_spec()) {
                return None;
            }
            let was_streaming = t.streaming.is_some();
            t.streaming = None;
            t.new_stream();
            t.restarting = true;
            // Brand-new page (`generation == 1` and never started): Chrome has no active screencast to stop.
            let need_stop = was_streaming || t.generation > 1;
            Some((t.clone(), need_stop))
        });
        let Some((t, need_stop)) = prepared else { return Ok(()) };
        let b = self.browser_of(&t)?;
        let spec = t.stream_spec();
        // When not downscaling (Linux/Windows or Retina macOS), omit maxWidth/maxHeight so Chromium
        // emits native resized frames automatically on Emulation.setDeviceMetricsOverride with zero restarts!
        let needs_cap = t.scroll.active() || (cfg!(target_os = "macos") && stream_scale(t.scale) < 2.0);
        let sc_params = if needs_cap {
            spec.screencast_params()
        } else {
            json!({ "format": "jpeg", "quality": spec.quality, "everyNthFrame": 1 })
        };
        // Pipeline stopScreencast + startScreencast in FIFO order on the same CDP socket (saves 1 full round-trip on tab switch).
        if need_stop {
            b.cdp.post("Page.stopScreencast", json!({}), Some(&t.session));
        }
        // Switching to a tab whose page is just swapping documents: Chrome refuses for a moment, and the tab would stay blank.
        let started = while_swapping(|| b.cdp.send("Page.startScreencast", sc_params.clone(), Some(&t.session))).await;
        // Messages on the CDP socket are ordered: every frame of the old stream came before this reply.
        if let Some(tab) = self.tabs.lock().unwrap().get_mut(id) {
            tab.stream_started_at = Instant::now();
            tab.restarting = false;
            tab.acked = tab.seq;
            tab.streaming = started.as_ref().ok().map(|_| spec);
        }
        started?;
        self.resting_frame(id);
        Ok(())
    }

    /// `show` streams frames, `hide` stops them (a hidden page costs no frames).
    pub async fn set_visible(self: &Arc<Self>, id: &str, app: &str, instance: Option<&str>, visible: bool) -> MiniResult<()> {
        let t = self.tab_of(id, app)?;
        let gen = t.owner_snapshot(instance)?;
        let _guard = t.stream_lock.lock().await;
        let t = self.tab_of(id, app)?;
        t.check_owner(instance, gen)?;
        let b = self.browser_of(&t)?;
        let mut resume_metrics: Option<(u32, u32, f64)> = None;
        if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
            t.check_owner(instance, gen)?;
            t.visible = visible;
            if visible {
                resume_metrics = Some((t.width, t.height, stream_scale(t.scale)));
            } else {
                t.new_stream();
                if let Some(job) = t.resting.take() { job.abort(); }
                t.streaming = None;
                // A hidden page is not being scrolled: it comes back at full quality.
                t.scroll.reset();
                if let Some(job) = t.scroll_watch.take() { job.abort(); }
            }
        }
        if visible {
            // CDP messages on the same socket are processed in FIFO order: pipeline activateTarget +
            // setDeviceMetricsOverride so Chrome's compositor surface always matches the current bounds
            // even if a resize raced with show or happened while hidden.
            b.cdp.post("Target.activateTarget", json!({ "targetId": t.target }), None);
            if let Some((w, h, eff_scale)) = resume_metrics {
                use std::fmt::Write as _;
                let mut m = String::with_capacity(96);
                let _ = write!(m, r#"{{"width":{w},"height":{h},"deviceScaleFactor":{eff_scale},"mobile":false}}"#);
                b.cdp.post_raw("Emulation.setDeviceMetricsOverride", &m, Some(&t.session));
            }
            self.start_screencast(id, true).await
        } else {
            // Fire-and-forget stopScreencast so hiding the old tab never blocks tab-switch latency.
            b.cdp.post("Page.stopScreencast", json!({}), Some(&t.session));
            Ok(())
        }
    }

    pub async fn history(&self, id: &str, app: &str, instance: Option<&str>, delta: i64) -> MiniResult<Value> {
        // Serialize only history steps. An adoption may still rebind the page while this caller queues.
        let original = self.tab_of(id, app)?;
        let generation = original.owner_snapshot(instance)?;
        let _step = original.history.serial.lock().await;
        let (t, b, guard) = self.owned_by_view(id, app, instance).await?;
        t.check_owner(instance, generation)?;
        // The history list is the browser's (a dialog does not hold it), so it is read under the lock; the step itself is
        // issued under it and awaited after it (a `beforeunload` prompt can hold it open).
        let h = while_swapping(|| b.cdp.send("Page.getNavigationHistory", json!({}), Some(&t.session))).await?;
        let cur = h["currentIndex"].as_i64().unwrap_or(0);
        let entry = h["entries"].as_array().and_then(|a| a.get(usize::try_from(cur + delta).ok()?));
        // Chrome accepts the step before the new page is active and can refuse even a history read
        // during the swap. Arm before issuing so an immediate cache restore also wakes us.
        let committed = t.history.committed.notified();
        if let Some(e) = entry {
            let issued = b.cdp.issue("Page.navigateToHistoryEntry", json!({ "entryId": e["id"] }), Some(&t.session))?;
            drop(guard);
            issued.wait().await?;
        }
        let navigated = entry.is_some();
        let index = cur + if navigated { delta } else { 0 };
        let len = h["entries"].as_array().map_or(0, Vec::len) as i64;
        self.update(id, |t| { t.can_go_back = index > 0; t.can_go_forward = index + 1 < len; });
        if navigated {
            // A cancelled or stalled navigation may never commit. The result still reports acceptance.
            let _ = tokio::time::timeout(Duration::from_secs(1), committed).await;
        }
        Ok(json!({ "navigated": navigated, "canGoBack": index > 0, "canGoForward": index + 1 < len }))
    }

    pub async fn simple(&self, id: &str, app: &str, method: &str, params: Value) -> MiniResult<Value> {
        let (t, b) = self.owned(id, app)?;
        b.cdp.send(method, params, Some(&t.session)).await
    }

    /// [`Chromium::simple`] for a view-scoped page command (`reload`, `stop`): checked against the caller's view and its
    /// ownership generation ([`Chromium::owned_by_view`]).
    pub async fn view_command(&self, id: &str, app: &str, instance: Option<&str>, method: &str, params: Value) -> MiniResult<Value> {
        let (t, b, guard) = self.owned_by_view(id, app, instance).await?;
        let issued = b.cdp.issue(method, params, Some(&t.session))?;
        drop(guard);
        issued.wait().await
    }

    /// Reload the page. Pressed just as Chrome puts another document up (its error page for a link that led nowhere, say), it is
    /// asked again; each ask checks the caller's view afresh.
    pub async fn reload(&self, id: &str, app: &str, instance: Option<&str>) -> MiniResult<()> {
        while_swapping(|| self.view_command(id, app, instance, "Page.reload", json!({}))).await.map(drop)
    }

    pub async fn close(&self, id: &str, app: &str, instance: Option<&str>) -> MiniResult<()> {
        self.close_page(id, app, instance, false, json!({})).await
    }

    /// The view that showed the page has closed, or its window: another view of the app may have the page's tab now.
    pub(super) async fn close_with_view(&self, id: &str, app: &str, instance: &str) -> MiniResult<()> {
        self.close_page(id, app, Some(instance), false, json!({ "reason": "view_closed" })).await
    }

    async fn close_page(&self, id: &str, app: &str, instance: Option<&str>, revoke: bool, said: Value) -> MiniResult<()> {
        let t = self.tab_of(id, app)?;
        let gen = if revoke { t.owner_gen } else { t.owner_snapshot(instance)? };
        let _guard = t.stream_lock.lock().await;
        let t = {
            let mut tabs = self.tabs.lock().unwrap();
            let t = tabs.get(id).ok_or_else(|| MiniError::not_found("That page is not open."))?;
            if !revoke { t.check_owner(instance, gen)?; }
            let removed = tabs.remove(id).unwrap();
            self.sessions.lock().unwrap().remove(&removed.session);
            removed
        };
        self.clear_blocked(id);
        if let Ok(b) = self.browser_of(&t) {
            if let Some(broker)=b.inspector.lock().unwrap().as_ref() {broker.close_target(&t.target);}
            let _ = b.cdp.send("Target.closeTarget", json!({ "targetId": t.target }), None).await;
            b.touch();
        }
        self.page_event(app, id, "closed", said);
        Ok(())
    }

    /// Close every page of an app (stopped, disabled, uninstalled).
    pub async fn close_owner(&self, app: &str) -> usize {
        let ids = self.ids_for(app, None);
        for id in &ids {
            let _ = self.close_page(id, app, None, true, json!({})).await;
        }
        ids.len()
    }

    pub async fn eval(&self, id: &str, app: &str, script: &str) -> MiniResult<Value> {
        let (t, b) = self.owned(id, app)?;
        // A dialog stops the page's scripts: `Runtime.evaluate` would wait for it (up to the 20 s CDP limit).
        if t.auto.dialog_open() {
            return Err(super::autoplan::err::dialog_open());
        }
        let r = b
            .cdp
            .send("Runtime.evaluate", json!({ "expression": script, "returnByValue": true, "awaitPromise": true, "userGesture": true }), Some(&t.session))
            .await?;
        if let Some(ex) = r.get("exceptionDetails") {
            let msg = ex["exception"]["description"].as_str().or(ex["text"].as_str()).unwrap_or("The script failed.");
            return Err(MiniError::invalid(format!("The script failed: {}", msg.lines().next().unwrap_or(msg))));
        }
        Ok(r["result"].get("value").cloned().unwrap_or(Value::Null))
    }

    pub async fn page_url(&self, id: &str, app: &str) -> MiniResult<String> {
        Ok(self.tab_of(id, app)?.url)
    }

    /// The app has drawn frame `seq`: let the engine send more.
    pub fn frame_ack(self: &Arc<Self>, id: &str, app: &str, seq: u64, generation: Option<u64>) -> MiniResult<()> {
        let (cdp, session, release, deferred, room_again) = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(tab) = tabs.get_mut(id) else {
                return Err(MiniError::not_found("That page is not open."));
            };
            if tab.app_id != app {
                return Err(MiniError::forbidden("That page belongs to another app."));
            }
            if generation.is_some_and(|g| g != tab.generation) {
                return Ok(());
            }
            let win = if tab.raw_stream { RAW_FRAME_WINDOW } else { FRAME_WINDOW };
            let had_room = tab.seq - tab.acked < win;
            if seq > tab.acked && seq <= tab.seq {
                tab.acked = seq;
            }
            let (rel, def, room) = if tab.seq - tab.acked < win {
                (std::mem::take(&mut tab.held_ack), tab.deferred.take(), !had_room)
            } else {
                (Vec::new(), None, false)
            };
            (tab.cdp.clone(), tab.session.clone(), rel, def, room)
        };
        let resumed = !release.is_empty();
        for sid in release {
            if let Some(n) = sid.as_i64() {
                cdp.post_screencast_ack(n, Some(&session));
            } else {
                cdp.post("Page.screencastFrameAck", json!({ "sessionId": sid }), Some(&session));
            }
        }
        if let Some(frame) = deferred {
            // A change of the page that a resting capture held back and the window had no room for: it goes out now.
            self.screencast_frame(id, frame, None);
        } else if resumed || room_again {
            // While the app was behind, no resting frame was due (see [`Chromium::resting_frame`]): the page was stalled by
            // flow control, not at rest. Now that it caught up, a page that stays still gets its resting frame after all.
            // That holds whether or not Chrome was held back meanwhile (`resumed`): the window also fills with frames
            // that were never held (the resting PNG, a frame held back during a capture), and one ack frees it again.
            self.resting_frame(id);
        }
        Ok(())
    }

    /// Forwards the person's `events` to the page, in order. `scroll` marks the start or end of a scroll gesture: the page
    /// streams cheaper frames in between (see [`scroll`]).
    pub(crate) async fn input(self: &Arc<Self>, id: &str, app: &str, who: Acting<'_>, events: &[Value], scroll: Option<ScrollPhase>) -> MiniResult<usize> {
        if events.len() > MAX_INPUT_EVENTS {
            return Err(MiniError::invalid(format!("At most {MAX_INPUT_EVENTS} input events at a time.")));
        }
        let ticket = self.act_ticket(id, app, who)?;
        let mut cmds = Vec::with_capacity(events.len());
        for e in events {
            cmds.push(input_command(e)?);
        }
        let n = cmds.len();
        let acts = cmds.iter().any(|(m, p)| *m != "Input.dispatchMouseEvent" || p["type"] == "mouseReleased");
        // Every event goes out under the ownership check (an adoption cannot slip in between); the last one is awaited
        // after the lock is dropped, so a following `eval` sees its effect (but not past a dialog the click opened: the
        // page does not answer until the dialog is closed).
        let (t, b, guard) = self.act_lock(id, app, ticket).await?;
        let last = issue_cmds(&t, &b, cmds)?;
        drop(guard);
        // After the events went out: a scroll's first step is not held up by the stream restart its start asks for.
        self.note_scroll(id, scroll, events.iter().any(|e| e["type"] == "wheel"));
        if let Some(last) = last {
            wait_guarded(&t, last).await?;
        }
        if let Some(e) = events.iter().rev().find(|e| e["type"] == "mouse" && e["action"] == "move") {
            let should_probe = {
                let mut tabs = self.tabs.lock().unwrap();
                match tabs.get_mut(id) {
                    Some(t) if !t.cursor_busy && t.cursor_at.is_none_or(|at| at.elapsed() >= Duration::from_millis(33)) => {
                        t.cursor_busy = true;
                        true
                    }
                    _ => false,
                }
            };
            if should_probe {
                let (me, id, app, x, y) = (self.clone(), id.to_owned(), app.to_owned(), num(e, "x"), num(e, "y"));
                tokio::spawn(async move {
                    me.update_cursor(&id, &app, x, y).await;
                });
            }
        }
        if acts {
            // Headless Chromium reports some `document.title` changes late or not at all: look again
            // after input that may have changed it.
            self.later_title(id);
        }
        Ok(n)
    }

    /// Zero-HTTP, fire-and-forget interactive input path invoked from the open frame WebSocket (`frame.input`).
    /// Dispatches all events via `cdp.post_raw` / `cdp.post` in strict FIFO order without waiting for CDP replies,
    /// HTTP overhead, `serde_json::Value` AST construction on wheel/mouse hot paths, or screencast capturer teardowns.
    pub(crate) fn input_fast(self: &Arc<Self>, id: &str, app: &str, instance: Option<&str>, events: &[Value], _scroll: Option<ScrollPhase>) -> MiniResult<usize> {
        if events.len() > MAX_INPUT_EVENTS {
            return Err(MiniError::invalid(format!("At most {MAX_INPUT_EVENTS} input events at a time.")));
        }
        enum FastCmd {
            Raw(&'static str, String),
            Val(&'static str, Value),
        }
        let mut cmds = Vec::with_capacity(events.len());
        let mut acts = false;
        let mut has_wheel = false;
        for e in events {
            if let Some(raw) = format_hot_input_raw(e) {
                if raw.1 {
                    has_wheel = true;
                }
                if raw.2 {
                    acts = true;
                }
                cmds.push(FastCmd::Raw("Input.dispatchMouseEvent", raw.0));
            } else {
                let (m, p) = input_command(e)?;
                if m != "Input.dispatchMouseEvent" || p["type"] == "mouseReleased" {
                    acts = true;
                }
                if e["type"] == "wheel" {
                    has_wheel = true;
                }
                cmds.push(FastCmd::Val(m, p));
            }
        }
        let n = cmds.len();
        let (cdp, session) = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else {
                return Err(MiniError::not_found("That page is not open."));
            };
            if t.app_id != app {
                return Err(MiniError::forbidden("That page belongs to another app."));
            }
            t.check_instance(instance)?;
            if has_wheel && t.resting_deadline.is_some() {
                // Keep resting PNG capture from firing mid-scroll and withholding frames.
                t.resting_deadline = Some(Instant::now() + Duration::from_millis(180));
            }
            (t.cdp.clone(), t.session.clone())
        };
        for cmd in cmds {
            match cmd {
                FastCmd::Raw(method, raw_params) => cdp.post_raw(method, &raw_params, Some(&session)),
                FastCmd::Val(method, params) => cdp.post(method, params, Some(&session)),
            }
        }
        if let Some(e) = events.iter().rev().find(|e| e["type"] == "mouse" && e["action"] == "move") {
            let should_probe = {
                let mut tabs = self.tabs.lock().unwrap();
                match tabs.get_mut(id) {
                    Some(t) if !t.cursor_busy && t.cursor_at.is_none_or(|at| at.elapsed() >= Duration::from_millis(33)) => {
                        t.cursor_busy = true;
                        true
                    }
                    _ => false,
                }
            };
            if should_probe {
                let (me, id, app, x, y) = (self.clone(), id.to_owned(), app.to_owned(), num(e, "x"), num(e, "y"));
                tokio::spawn(async move {
                    me.update_cursor(&id, &app, x, y).await;
                });
            }
        }
        if acts {
            self.later_title(id);
        }
        Ok(n)
    }

    /// Zero-`serde_json::Value`, sub-microsecond wheel dispatch for single-wheel `frame.input` WS messages.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn input_wheel_fast(
        self: &Arc<Self>,
        id: &str,
        app: &str,
        instance: Option<&str>,
        x: f64,
        y: f64,
        dx: f64,
        dy: f64,
        modifiers: u64,
    ) -> MiniResult<()> {
        use std::fmt::Write as _;
        let (cdp, session) = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else {
                return Err(MiniError::not_found("That page is not open."));
            };
            if t.app_id != app {
                return Err(MiniError::forbidden("That page belongs to another app."));
            }
            t.check_instance(instance)?;
            if t.resting_deadline.is_some() {
                t.resting_deadline = Some(Instant::now() + Duration::from_millis(180));
            }
            (t.cdp.clone(), t.session.clone())
        };
        let x = if x.is_finite() { x.clamp(-1e6, 1e6) } else { 0.0 };
        let y = if y.is_finite() { y.clamp(-1e6, 1e6) } else { 0.0 };
        let dx = if dx.is_finite() { dx.clamp(-1e6, 1e6) } else { 0.0 };
        let dy = if dy.is_finite() { dy.clamp(-1e6, 1e6) } else { 0.0 };
        let m = modifiers & 0xF;
        let mut raw = String::with_capacity(112);
        let _ = write!(raw, r#"{{"type":"mouseWheel","x":{x},"y":{y},"deltaX":{dx},"deltaY":{dy},"modifiers":{m}}}"#);
        cdp.post_raw("Input.dispatchMouseEvent", &raw, Some(&session));
        Ok(())
    }

    /// Zero-`serde_json::Value`, sub-microsecond mouse dispatch for single-mouse `frame.input` WS messages.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn input_mouse_fast(
        self: &Arc<Self>,
        id: &str,
        app: &str,
        instance: Option<&str>,
        action: &str,
        x: f64,
        y: f64,
        btn_raw: &str,
        buttons: u64,
        click_count: u64,
        modifiers: u64,
    ) -> MiniResult<()> {
        use std::fmt::Write as _;
        let t = match action {
            "down" | "pressed" | "mousePressed" => "mousePressed",
            "up" | "released" | "mouseReleased" => "mouseReleased",
            "move" | "moved" | "mouseMoved" => "mouseMoved",
            _ => return Err(MiniError::invalid("mouse action must be down, up or move.")),
        };
        let moved = t == "mouseMoved";
        let btn = match btn_raw {
            "left" => "left",
            "middle" => "middle",
            "right" => "right",
            "back" => "back",
            "forward" => "forward",
            _ => "none",
        };
        let (cdp, session, should_probe) = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(tab) = tabs.get_mut(id) else {
                return Err(MiniError::not_found("That page is not open."));
            };
            if tab.app_id != app {
                return Err(MiniError::forbidden("That page belongs to another app."));
            }
            tab.check_instance(instance)?;
            let probe = if moved && !tab.cursor_busy && tab.cursor_at.is_none_or(|at| at.elapsed() >= Duration::from_millis(33)) {
                tab.cursor_busy = true;
                true
            } else {
                false
            };
            (tab.cdp.clone(), tab.session.clone(), probe)
        };
        let x = if x.is_finite() { x.clamp(-1e6, 1e6) } else { 0.0 };
        let y = if y.is_finite() { y.clamp(-1e6, 1e6) } else { 0.0 };
        let m = modifiers & 0xF;
        let btns = buttons & 0x1F;
        let cc = click_count.min(3);
        let mut raw = String::with_capacity(128);
        let _ = write!(
            raw,
            r#"{{"type":"{t}","x":{x},"y":{y},"modifiers":{m},"button":"{btn}","buttons":{btns},"clickCount":{cc}}}"#
        );
        cdp.post_raw("Input.dispatchMouseEvent", &raw, Some(&session));
        if should_probe {
            let (me, id, app) = (self.clone(), id.to_owned(), app.to_owned());
            tokio::spawn(async move {
                me.update_cursor(&id, &app, x, y).await;
            });
        }
        if t == "mouseReleased" {
            self.later_title(id);
        }
        Ok(())
    }

    pub(super) fn later_title(self: &Arc<Self>, id: &str) {
        self.later_title_at(id, &[120, 500]);
    }

    /// Records one `input` call's part in a scroll gesture ([`Scroll::note`]); when scrolling began or ended, the stream
    /// is brought in line ([`Chromium::sync_stream`]). A gesture in progress is watched for an `end` that never comes.
    fn note_scroll(self: &Arc<Self>, id: &str, phase: Option<ScrollPhase>, wheel: bool) {
        if phase.is_none() && !wheel {
            return;
        }
        let (changed, watch) = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else { return };
            // A hidden page streams nothing, so there is nothing to make cheaper (and `show` starts it at full quality).
            if !t.visible {
                return;
            }
            let changed = t.scroll.note(phase, wheel, Instant::now());
            (changed, t.scroll.active() && !t.scroll_watch.as_ref().is_some_and(|job| !job.is_finished()))
        };
        if watch {
            self.watch_scroll(id);
        }
        if changed {
            self.sync_stream(id);
        }
    }

    /// Ends the page's scroll gesture when its lease runs out ([`scroll::SCROLL_LEASE`]): the Browser that started it
    /// closed the pane or went away before saying it ended. The task follows renewals, ends with the gesture or the page,
    /// and holds the browser weakly.
    fn watch_scroll(self: &Arc<Self>, id: &str) {
        let (me, owned) = (Arc::downgrade(self), id.to_string());
        let job = tokio::spawn(async move {
            loop {
                let until = {
                    let Some(me) = me.upgrade() else { return };
                    let Some(until) = me.tabs.lock().unwrap().get(&owned).and_then(|t| t.scroll.lease_end()) else { return };
                    until
                };
                tokio::time::sleep_until(tokio::time::Instant::from_std(until)).await;
                let Some(me) = me.upgrade() else { return };
                let expired = me.tabs.lock().unwrap().get_mut(&owned).is_some_and(|t| t.scroll.expire(Instant::now()));
                if expired {
                    tracing::debug!(page = %owned, "a scroll gesture ended without its end");
                    me.sync_stream(&owned);
                    return;
                }
            }
        });
        if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
            if let Some(old) = t.scroll_watch.replace(job.abort_handle()) {
                old.abort();
            }
        }
    }

    /// Updates a shown page's stream in-place when its scroll state changes ([`Tab::stream_spec`]), under the stream lock.
    /// Uses [`Chromium::update_screencast_smooth`] so scroll start/end never tears down the stream or drops frames.
    fn sync_stream(self: &Arc<Self>, id: &str) {
        let (me, owned) = (Arc::downgrade(self), id.to_string());
        tokio::spawn(async move {
            let Some(me) = me.upgrade() else { return };
            let Some(lock) = me.tabs.lock().unwrap().get(&owned).map(|t| t.stream_lock.clone()) else { return };
            let _guard = lock.lock().await;
            if !me.tabs.lock().unwrap().get(&owned).is_some_and(|t| t.visible) {
                return;
            }
            if let Err(e) = me.update_screencast_smooth(&owned).await {
                tracing::debug!(page = %owned, "the frame stream did not follow the scroll: {}", e.message);
            }
        });
    }

    /// A script of the app's own ran in the page (`eval`) and may have set its title. Headless Chromium does not always announce
    /// that (the browser learns of it from the renderer a moment later, or not by itself), so ask for it, and keep asking for a
    /// few seconds: the answer of a loaded machine can be slow.
    pub(super) fn script_may_have_retitled(self: &Arc<Self>, id: &str) {
        self.later_title_at(id, &[60, 250, 1000, 2500]);
    }

    /// Ask for the title after each of `delays_ms` (a pause before each ask). One task per page: a later request does not add
    /// to the one running when that one asks for as long (a page that loads or runs scripts all the time does not pile up
    /// tasks), and replaces it when it would stop sooner. The task holds the browser weakly and ends with the page.
    fn later_title_at(self: &Arc<Self>, id: &str, delays_ms: &'static [u64]) {
        let due = Instant::now() + Duration::from_millis(delays_ms.iter().sum());
        let (me, owned) = (Arc::downgrade(self), id.to_string());
        let mut tabs = self.tabs.lock().unwrap();
        let Some(t) = tabs.get_mut(id) else { return };
        if t.title_job.as_ref().is_some_and(|(job, until)| !job.is_finished() && *until >= due) {
            return;
        }
        if let Some((job, _)) = t.title_job.take() {
            job.abort();
        }
        let job = tokio::spawn(async move {
            for ms in delays_ms {
                tokio::time::sleep(Duration::from_millis(*ms)).await;
                let Some(me) = me.upgrade() else { return };
                if !me.tabs.lock().unwrap().contains_key(&owned) {
                    return;
                }
                me.refresh_title(&owned).await;
            }
        });
        t.title_job = Some((job.abort_handle(), due));
    }

    // ------------------------------------------------------------ CDP events

    fn tab_id_by_session(&self, pack: &str, store: Store, session: Option<&str>) -> Option<String> {
        let s = session?;
        if let Some(id) = self.sessions.lock().unwrap().get(s).cloned() {
            if self.tabs.lock().unwrap().get(&id).is_some_and(|t| t.session == s && t.pack == pack && t.store == store) {
                return Some(id);
            }
        }
        self.tabs
            .lock()
            .unwrap()
            .iter()
            .find(|(_, t)| t.session == s && t.pack == pack && t.store == store)
            .map(|(k, _)| k.clone())
    }

    fn tab_by_session(&self, pack: &str, store: Store, session: Option<&str>) -> Option<(String, Tab)> {
        let s = session?;
        self.tabs.lock().unwrap().iter().find(|(_, t)| t.session == s && t.pack == pack && t.store == store).map(|(k, t)| (k.clone(), t.clone()))
    }

    fn tab_by_target(&self, pack: &str, store: Store, target: &str) -> Option<(String, Tab)> {
        self.tabs.lock().unwrap().iter().find(|(_, t)| t.target == target && t.pack == pack && t.store == store).map(|(k, t)| (k.clone(), t.clone()))
    }

    fn update<F: FnOnce(&mut Tab)>(&self, id: &str, f: F) {
        if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
            f(t);
        }
    }

    /// Zero-parse, single-pass binary fast path for 60fps `Page.screencastFrame` events.
    /// Avoids JSON AST parsing, avoids double base64 decoding (`jpeg_size` + `encode_fields`),
    /// avoids `browsers` mutex lookup, and avoids retaining 300 KB base64 JSON in `Frame`.
    fn screencast_frame_raw(self: &Arc<Self>, id: &str, raw: cdp::RawScreencastFrame, session: Option<&str>, received_at: Instant) {
        let fp = frame_fingerprint_bytes(raw.data().as_bytes());
        let raw_css = raw.device_width.zip(raw.device_height);
        enum RawFate {
            Drop(Arc<Cdp>),
            FallbackToValue,
            Send { cdp: Arc<Cdp>, app_id: String, seq: u64, generation: u64, ack_now: bool, scale: f64 },
        }
        let fate = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else { return };
            if !t.visible || t.restarting || t.streaming.is_none() || received_at <= t.stream_started_at {
                RawFate::Drop(t.cdp.clone())
            } else if t.shot.is_some() {
                // Rare idle resting-capture window: fall back to the shared Shot handler.
                RawFate::FallbackToValue
            } else if t.rested
                && (raw_css.is_some_and(|(w, h)| {
                    let (kw, kh) = t
                        .frame_size
                        .unwrap_or((f64::from(t.width), f64::from(t.height)));
                    (w - kw).abs() > 1.0 || (h - kh).abs() > 1.0
                }) || t.last_frame == Some(fp))
            {
                // Resting and either the page resized under us or nothing changed: drop the frame.
                RawFate::Drop(t.cdp.clone())
            } else {
                t.seq += 1;
                t.raw_stream = true;
                t.last_frame = Some(fp);
                t.frame_size = raw_css.or(t.frame_size);
                t.deferred = None;
                t.rested = false;
                let ack_now = t.seq - t.acked < RAW_FRAME_WINDOW;
                if !ack_now {
                    t.held_ack.push(Value::from(raw.frame_session_id));
                }
                RawFate::Send {
                    cdp: t.cdp.clone(),
                    app_id: t.app_id.clone(),
                    seq: t.seq,
                    generation: t.generation,
                    ack_now,
                    scale: stream_scale(t.scale),
                }
            }
        };
        match fate {
            RawFate::Drop(cdp) => {
                cdp.post_screencast_ack(raw.frame_session_id, session);
            }
            RawFate::FallbackToValue => {
                let params = json!({
                    "data": raw.data(),
                    "sessionId": raw.frame_session_id,
                    "metadata": {
                        "deviceWidth": raw.device_width,
                        "deviceHeight": raw.device_height,
                        "offsetTop": raw.offset_top,
                        "pageScaleFactor": raw.page_scale_factor,
                    }
                });
                let (pack, store) = {
                    let tabs = self.tabs.lock().unwrap();
                    let Some(t) = tabs.get(id) else { return };
                    (t.pack.clone(), t.store)
                };
                self.screencast_frame(id, params, Some((&pack, store, session, received_at)));
            }
            RawFate::Send { cdp, app_id, seq, generation, ack_now, scale } => {
                if ack_now {
                    cdp.post_screencast_ack(raw.frame_session_id, session);
                }
                let encoded = self.state.get().and_then(|w| w.upgrade()).and_then(|state| {
                    if !state.has_frame_receivers() {
                        return None;
                    }
                    let bin = frame_wire::encode_raw_frame(
                        id,
                        seq,
                        generation,
                        1, // image/jpeg
                        raw.data(),
                        raw.device_width,
                        raw.device_height,
                        scale,
                        raw.offset_top,
                        raw.page_scale_factor,
                    )?;
                    state.encode_binary_frame(&app_id, bytes::Bytes::from(bin))
                });
                let mut tabs = self.tabs.lock().unwrap();
                let Some(t) = tabs.get_mut(id).filter(|t| t.visible && t.generation == generation && t.seq == seq) else {
                    return;
                };
                if let Some(encoded) = encoded {
                    self.publish_frame(t, encoded);
                } else {
                    t.sent = None;
                }
                // Inline resting-frame deadline bump when watcher is already active (saves 1 mutex lock/frame at 120fps).
                let need_spawn_resting = if !t.loading && !t.rested && t.streaming.is_some() && !t.restarting && t.seq - t.acked < RAW_FRAME_WINDOW {
                    t.resting_deadline = Some(Instant::now() + Duration::from_millis(180));
                    !(t.shot.is_none() && t.resting.as_ref().is_some_and(|job| !job.is_finished()))
                } else {
                    false
                };
                drop(tabs);
                if need_spawn_resting {
                    self.resting_frame(id);
                }
            }
        }
    }

    /// A frame of the page's screencast. `chrome`: where it came from (its engine and when it arrived), to be acked to
    /// Chrome now or once the app catches up; `None` for a frame held back during a resting capture and sent later, which
    /// was acked to Chrome when it arrived.
    fn screencast_frame(self: &Arc<Self>, id: &str, p: Value, chrome: Option<(&str, Store, Option<&str>, Instant)>) {
        let frame_sid = p["sessionId"].clone();
        // O(1) sampled fingerprint computed once outside the page table lock.
        let fp = frame_fingerprint(&p);
        enum Fate {
            /// Not for the app: acked to Chrome and gone.
            Drop,
            /// Held back for the resting capture in flight.
            Held,
            Send { app_id: String, seq: u64, generation: u64, ack_now: bool, scale: f64, p: Value },
        }
        let fate = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else { return };
            if !t.visible || t.restarting || t.streaming.is_none() || chrome.is_some_and(|(.., at)| at <= t.stream_started_at) {
                Fate::Drop
            } else if chrome.is_some() && (t.shot.is_some() || t.rested) && is_of_another_size(&p, t.frame_size, t.width, t.height) {
                // Chrome's own resized frame of a capture: no picture of the page, whenever it arrives (the window, or long
                // after it on a slow machine). Told by its size alone, so no real change can ever be taken for it.
                Fate::Drop
            } else if chrome.is_some() && t.shot.is_some() {
                if let Some(shot) = t.shot.as_mut() {
                    shot.hold(fp, p);
                }
                Fate::Held
            } else if chrome.is_some() && t.rested && t.last_frame == Some(fp) {
                // A page at rest already shows its PNG, of the picture the app was last sent: Chrome's trailing frame of the
                // capture (it can come any time after the window closed) is that very picture, not a change. Only the
                // picture the app has right now counts: a page that goes back to an earlier one is a change like any other.
                Fate::Drop
            } else {
                t.seq += 1;
                t.last_frame = Some(fp);
                t.frame_size = frame_css_size(&p).or(t.frame_size);
                // Newer than a frame still waiting for room in the window.
                t.deferred = None;
                t.rested = false;
                // A frame already acked to Chrome (it was held back) does not wait for the app again.
                let ack_now = chrome.is_none() || t.seq - t.acked < FRAME_WINDOW;
                if !ack_now {
                    t.held_ack.push(frame_sid.clone());
                }
                Fate::Send { app_id: t.app_id.clone(), seq: t.seq, generation: t.generation, ack_now, scale: stream_scale(t.scale), p }
            }
        };
        let ack_now = match &fate {
            Fate::Drop | Fate::Held => true,
            Fate::Send { ack_now, .. } => *ack_now,
        };
        if let (true, Some((pack, store, session, _))) = (ack_now, chrome) {
            if let Some(b) = self.browsers.lock().unwrap().get(&(pack.to_string(), store)) {
                b.cdp.post("Page.screencastFrameAck", json!({ "sessionId": frame_sid }), session);
            }
        }
        let Fate::Send { app_id, seq, generation, scale, p: mut p_send, .. } = fate else { return };
        let (width, height, scale) = {
            let m = &p_send["metadata"];
            // `width`/`height` are the picture's own pixels and `scale` is pixels per CSS pixel, as the picture really is: a
            // Retina Mac's browser can hand over a picture twice the size the emulated scale asked for (and Linux's, the
            // same size), and the Browser sizes its canvas and maps the pointer from these numbers.
            frame_geometry(p_send["data"].as_str().unwrap_or(""), m["deviceWidth"].as_f64(), m["deviceHeight"].as_f64(), scale)
        };
        // Move the base64 picture string out of `p_send` to avoid cloning ~300 KB per frame.
        let data = p_send.as_object_mut().and_then(|o| o.remove("data")).unwrap_or(Value::Null);
        let (offset_top, page_scale) = match p_send.as_object_mut().and_then(|o| o.get_mut("metadata")).and_then(Value::as_object_mut) {
            Some(m) => (m.remove("offsetTop").unwrap_or(Value::Null), m.remove("pageScaleFactor").unwrap_or(Value::Null)),
            None => (Value::Null, Value::Null),
        };
        let encoded = self.encode_frame(
            &app_id,
            json!({
                "id": id, "seq": seq, "generation": generation, "mime": "image/jpeg", "data": data,
                "width": width, "height": height, "scale": scale,
                "offsetTop": offset_top, "pageScale": page_scale,
            }),
        );
        let mut tabs = self.tabs.lock().unwrap();
        let Some(t) = tabs.get_mut(id).filter(|t| t.visible && t.generation == generation && t.seq == seq) else { return };
        if let Some(encoded) = encoded {
            self.publish_frame(t, encoded);
        } else {
            t.sent = None;
        }
        drop(tabs);
        self.resting_frame(id);
    }

    fn on_event(self: &Arc<Self>, pack: &str, store: Store, ev: CdpEvent) {
        if ev.method == "Page.screencastFrame" {
            let Some(id) = self.tab_id_by_session(pack, store, ev.session_id.as_deref()) else { return };
            if let Some(raw) = ev.raw_frame {
                self.screencast_frame_raw(&id, raw, ev.session_id.as_deref(), ev.received_at);
            } else {
                self.screencast_frame(&id, ev.params, Some((pack, store, ev.session_id.as_deref(), ev.received_at)));
            }
            return;
        }
        if self.download_event(pack, store, &ev) { return; }
        if self.auto_event(pack, store, &ev) {
            return;
        }
        let p = &ev.params;
        match ev.method.as_str() {
            "Overlay.inspectNodeRequested" => {
                if let (Some((_,t)),Some(node))=(self.tab_by_session(pack,store,ev.session_id.as_deref()),p["backendNodeId"].as_i64()) {
                    if let Ok(b)=self.browser_of(&t) { if let Some(broker)=b.inspector.lock().unwrap().as_ref() {broker.select(&t.target,node);} }
                }
            }
            "Page.frameNavigated" => {
                let Some(id) = self.tab_id_by_session(pack, store, ev.session_id.as_deref()) else { return };
                let f = &p["frame"];
                if f.get("parentId").is_some_and(|v| !v.is_null()) {
                    return;
                }
                // Chrome's own error page: the page is still at the address that did not open, never at the error page's own.
                let not_opened = f["unreachableUrl"].as_str().filter(|u| !u.is_empty());
                let url = format!("{}{}", not_opened.or(f["url"].as_str()).unwrap_or(""), f["urlFragment"].as_str().unwrap_or(""));
                let bfcache = p["type"].as_str() == Some("BackForwardCacheRestore");
                let mut untold = None;
                self.update(&id, |t| {
                    // The answer to `Page.navigate` tells of the address the host asked for. A followed link, a form, Back, Reload
                    // and a page that sends itself elsewhere have no such answer: their error page is the only word of it.
                    let told = std::mem::take(&mut t.failure_told) || t.leaving;
                    t.not_opened = not_opened.is_some();
                    if t.not_opened && !told {
                        untold = Some((t.app_id.clone(), t.auto.clone()));
                    }
                    t.url = url.clone();
                    t.main_frame = f["id"].as_str().map(String::from);
                    t.history.committed.notify_waiters();
                    // A new document either way; one restored from the back/forward cache is already complete.
                    t.settled = bfcache;
                    t.leaving = false;
                    t.owed = false;
                    if bfcache {
                        t.loading = false;
                        t.rested = false;
                    }
                });
                if let Some((app, auto)) = untold {
                    let e = could_not_open(&url, auto.doc_failure(f["loaderId"].as_str()).as_deref());
                    self.page_event(&app, &id, "loadError", json!({ "url": url, "error": e.message }));
                }
                self.navigation_event(&id);
                if bfcache {
                    self.loaded_event(&id);
                    self.resting_frame(&id);
                }
                let me = self.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    me.refresh_title(&id).await;
                });
            }
            "Page.navigatedWithinDocument" => {
                let Some((id, t)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                if t.main_frame.as_deref().is_some_and(|f| Some(f) != p["frameId"].as_str()) {
                    return;
                }
                let url = p["url"].as_str().unwrap_or("").to_string();
                self.update(&id, |t| {
                    t.url = url.clone();
                    t.leaving = false;
                });
                t.history.committed.notify_waiters();
                self.navigation_event(&id);
            }
            "Page.frameStartedLoading" => {
                let Some((id, t)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                if t.main_frame.as_deref().is_some_and(|f| Some(f) != p["frameId"].as_str()) {
                    return;
                }
                self.update(&id, |t| {
                    t.loading = true;
                    t.rested = false;
                    t.settled = false;
                    t.owed = false;
                    t.failure_told = false;
                });
                self.page_event(&t.app_id, &id, "loading", json!({ "url": t.url }));
            }
            "Page.loadEventFired" | "Page.frameStoppedLoading" => {
                let Some((id, t)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                if ev.method == "Page.frameStoppedLoading" && t.main_frame.as_deref() != p["frameId"].as_str() { return; }
                let mut first = false;
                self.update(&id, |t| {
                    // The page being left has finished, not the one asked for: "loaded" now would name an address that is not there
                    // yet, and a click or a script sent on the strength of it would go to the page that is about to vanish.
                    if t.leaving {
                        return;
                    }
                    t.loading = false;
                    first = !std::mem::replace(&mut t.settled, true);
                });
                // Whichever of the two ends the load first reports it; the other must not count as another document.
                if first {
                    self.loaded_event(&id);
                }
                self.resting_frame(&id);
                self.later_title(&id);
            }
            "Inspector.targetCrashed" => {
                let Some((id, t)) = self.tab_by_session(pack, store, ev.session_id.as_deref()) else { return };
                self.tabs.lock().unwrap().remove(&id);
                self.clear_blocked(&id);
                self.page_event(&t.app_id, &id, "closed", json!({ "reason": "crashed" }));
            }
            "Target.targetInfoChanged" => {
                let info = &p["targetInfo"];
                let target = info["targetId"].as_str().unwrap_or("");
                if self.window_moved(pack, store, target, info["url"].as_str().unwrap_or("")) {
                    return;
                }
                let Some((id, t)) = self.tab_by_target(pack, store, target) else { return };
                if let Some(title) = info["title"].as_str().filter(|s| *s != t.title) {
                    let title = title.to_string();
                    self.update(&id, |t| t.title = title.clone());
                    self.page_event(&t.app_id, &id, "title", json!({ "title": title }));
                }
                if let Some(url) = info["url"].as_str().filter(|s| !s.is_empty() && *s != t.url) {
                    let url = url.to_string();
                    self.update(&id, |t| t.url = url.clone());
                    self.navigation_event(&id);
                }
            }
            "Target.targetCreated" => {
                let info = &p["targetInfo"];
                if info["type"].as_str() != Some("page") {
                    return;
                }
                self.window_made(pack, store, info);
            }
            "Page.frameRequestedNavigation" => self.window_asked(pack, store, ev.session_id.as_deref(), p),
            "Target.targetDestroyed" | "Target.detachedFromTarget" => {
                let Some(target) = p["targetId"].as_str() else { return };
                self.popups.lock().unwrap().remove(target);
                if let Some((id, t)) = self.tab_by_target(pack, store, target) {
                    self.tabs.lock().unwrap().remove(&id);
                    self.clear_blocked(&id);
                    self.page_event(&t.app_id, &id, "closed", json!({"reason":"target_closed"}));
                }
            }
            _ => {}
        }
    }

    /// Headless Chromium does not always report late `<title>` changes: ask for the target's info.
    async fn refresh_title(&self, id: &str) {
        let Some(t) = self.tabs.lock().unwrap().get(id).cloned() else { return };
        let Ok(b) = self.browser_of(&t) else { return };
        let Ok(r) = b.cdp.send("Target.getTargetInfo", json!({ "targetId": t.target }), None).await else { return };
        let Some(title) = r["targetInfo"]["title"].as_str() else { return };
        // Compared and set in one step against the title as it is now: two asks answered together report a change once.
        let changed = {
            let mut tabs = self.tabs.lock().unwrap();
            match tabs.get_mut(id) {
                Some(t) if t.title != title => {
                    t.title = title.to_string();
                    true
                }
                _ => false,
            }
        };
        if changed {
            self.page_event(&t.app_id, id, "title", json!({ "title": title }));
        }
    }
}

/// Every browser uses an ephemeral loopback CDP listener that rejects web origins. Developer mode exposes a separate broker.
pub fn launch_args(user_data: &std::path::Path, store: Store, no_sandbox: bool) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "--headless=new".into(),
        "--remote-debugging-port=0".into(),
        "--remote-debugging-address=127.0.0.1".into(),
    ];
    // ponytail: one shared 2x backing surface supports both displays; streams are capped per page.
    // Headless macOS otherwise produces 1x frames even when page emulation requests 2x.
    if cfg!(target_os = "macos") {
        args.push("--force-device-scale-factor=2".into());
    }
    args.extend([
        format!("--user-data-dir={}", user_data.display()),
        "--no-first-run".into(),
        "--autoplay-policy=no-user-gesture-required".into(),
        "--no-default-browser-check".into(),
        "--disable-component-update".into(),
        "--disable-sync".into(),
        "--disable-features=Translate,MediaRouter,OptimizationHints".into(),
        "--metrics-recording-only".into(),
        "--password-store=basic".into(),
        "--use-mock-keychain".into(),
        "--window-size=1280,800".into(),
        // A page nobody is looking at in the browser's own window (all of them, here) must still render and be streamed:
        // on a Mac, Chrome throttles and pauses the pictures of windows it thinks are covered or in the background.
        "--disable-background-timer-throttling".into(),
        "--disable-backgrounding-occluded-windows".into(),
        "--disable-renderer-backgrounding".into(),
        // Prevent Chromium from throttling high-frequency 120Hz scroll, pointer, and live-resize CDP IPCs.
        "--disable-ipc-flooding-protection".into(),
        // Rasterize scrolling tiles on GPU (Metal/Vulkan/GL) instead of CPU software raster.
        "--enable-gpu-rasterization".into(),
    ]);
    if std::env::var_os("MINI_TEST_MUTE_AUDIO").is_some() { args.push("--mute-audio".into()); }
    if store == Store::Private {
        args.push("--incognito".into());
    }
    // Chromium will not start its sandbox as root (containers). Only then is it turned off.
    if no_sandbox {
        args.insert(1, "--no-sandbox".into());
    }
    args.push("about:blank".into());
    args
}

/// The size of a PNG or JPEG in pixels, read from its image header. Only the first few KB of the base64 text are decoded.
pub fn jpeg_size(b64: &str) -> Option<(u32, u32)> {
    use base64::Engine;
    let head = &b64.as_bytes()[..b64.len().min(8192)];
    let head = &head[..head.len() - head.len() % 4];
    let b = base64::engine::general_purpose::STANDARD.decode(head).ok()?;
    super::autoplan::image_size(&b)
}

/// The numbers of a `webview.frame`: the picture's pixel size and its scale (pixels per CSS pixel). `device_*` are the page
/// size in CSS pixels from the frame's metadata, `asked` the scale the page was emulated at. When the picture cannot be read
/// (or the metadata is missing) the old numbers stand.
pub fn frame_geometry(b64: &str, device_w: Option<f64>, device_h: Option<f64>, asked: f64) -> (Value, Value, f64) {
    let css = |v: Option<f64>| v.filter(|v| v.is_finite() && *v >= 1.0);
    match (jpeg_size(b64), css(device_w), css(device_h)) {
        (Some((w, h)), Some(dw), _) => {
            let scale = ((w as f64 / dw) * 100.0).round() / 100.0;
            (json!(w), json!(h), if scale.is_finite() && (0.25..=8.0).contains(&scale) { scale } else { asked })
        }
        (Some((w, h)), None, _) => (json!(w), json!(h), asked),
        (None, dw, dh) => (dw.map(|v| json!(v)).unwrap_or(Value::Null), dh.map(|v| json!(v)).unwrap_or(Value::Null), asked),
    }
}


/// The scale a page renders and streams at: the display's, capped at [`MAX_STREAM_SCALE`].
fn stream_scale(scale: f64) -> f64 {
    scale.min(MAX_STREAM_SCALE)
}

fn metrics(size: (u32, u32), scale: f64) -> Value {
    json!({ "width": size.0, "height": size.1, "deviceScaleFactor": stream_scale(scale), "mobile": false })
}

fn needs_no_sandbox() -> bool {
    if std::env::var("MINI_ENGINE_NO_SANDBOX").is_ok_and(|v| v == "1") {
        return true;
    }
    #[cfg(unix)]
    {
        unsafe { libc::geteuid() == 0 }
    }
    #[cfg(not(unix))]
    false
}

fn num(e: &Value, k: &str) -> f64 {
    e.get(k).and_then(Value::as_f64).filter(|n| n.is_finite()).unwrap_or(0.0).clamp(-1e6, 1e6)
}

fn mods(e: &Value) -> u64 {
    e.get("modifiers").and_then(Value::as_u64).unwrap_or(0) & 0xF
}

fn button(e: &Value) -> &'static str {
    match e.get("button") {
        Some(Value::String(s)) => match s.as_str() {
            "left" => "left",
            "middle" => "middle",
            "right" => "right",
            "back" => "back",
            "forward" => "forward",
            _ => "none",
        },
        Some(Value::Number(n)) => match n.as_i64() {
            Some(0) => "left",
            Some(1) => "middle",
            Some(2) => "right",
            Some(3) => "back",
            Some(4) => "forward",
            _ => "none",
        },
        _ => "left",
    }
}

fn text_of(e: &Value, k: &str, max: usize) -> MiniResult<Option<String>> {
    match e.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.len() <= max => Ok(Some(s.clone())),
        Some(Value::String(_)) => Err(MiniError::invalid(format!("{k} is too long."))),
        Some(_) => Err(MiniError::invalid(format!("{k} must be a string."))),
    }
}

/// Queue page commands in order, all of them now (while the caller still holds its ownership lock); the last one comes
/// back to be awaited ([`wait_guarded`]) after the lock is dropped.
fn issue_cmds<'b>(t: &Tab, b: &'b Browser, cmds: Vec<(&'static str, Value)>) -> MiniResult<Option<cdp::Issued<'b>>> {
    let n = cmds.len();
    let mut last = None;
    for (i, (method, params)) in cmds.into_iter().enumerate() {
        if i + 1 < n {
            b.cdp.post(method, params, Some(&t.session));
        } else {
            last = Some(b.cdp.issue(method, params, Some(&t.session))?);
        }
    }
    Ok(last)
}

/// Await an issued page command, but not past a dialog: a click that opens `alert()` is not answered by the page until
/// the dialog is closed. Returns false when a dialog cut the wait short (the command still runs; its answer is dropped
/// and its pending entry forgotten).
async fn wait_guarded(t: &Tab, mut issued: cdp::Issued<'_>) -> MiniResult<bool> {
    match wait_guarded_answer(t, &mut issued).await {
        // The page got it, and closed for it: a click on "Close window" did what it was for.
        Err(e) if e.code == ErrorCode::NotFound => Ok(true),
        answer => Ok(answer?.is_some()),
    }
}

/// [`wait_guarded`], keeping the answer: `None` when a JavaScript dialog cut the wait short (the command still runs,
/// and the caller still holds it). The signal also wakes on a login prompt (which does not block page scripts) and
/// on settled changes, so every wake-up is rechecked: only a dialog cuts the wait. Cancel-safe.
async fn wait_guarded_answer(t: &Tab, issued: &mut cdp::Issued<'_>) -> MiniResult<Option<Value>> {
    let deadline = tokio::time::Instant::now() + cdp::CALL_TIMEOUT;
    loop {
        let notified = t.auto.signal.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        if t.auto.dialog_open() {
            return Ok(None);
        }
        tokio::select! {
            r = issued.answer_until(deadline) => return r.map(Some),
            _ = &mut notified => {}
        }
    }
}

/// Zero-`serde_json::Value` formatter for the highest-frequency interactive input events (`wheel` and `mouse`).
/// Returns `(raw_json_params, is_wheel, is_acting)` or `None` to fall back to `input_command`.
fn format_hot_input_raw(e: &Value) -> Option<(String, bool, bool)> {
    use std::fmt::Write as _;
    match e.get("type").and_then(Value::as_str)? {
        "wheel" => {
            let (x, y, dx, dy, m) = (num(e, "x"), num(e, "y"), num(e, "deltaX"), num(e, "deltaY"), mods(e));
            let mut out = String::with_capacity(112);
            let _ = write!(out, r#"{{"type":"mouseWheel","x":{x},"y":{y},"deltaX":{dx},"deltaY":{dy},"modifiers":{m}}}"#);
            Some((out, true, false))
        }
        "mouse" => {
            let t = match e.get("action").and_then(Value::as_str).unwrap_or("") {
                "down" | "pressed" | "mousePressed" => "mousePressed",
                "up" | "released" | "mouseReleased" => "mouseReleased",
                "move" | "moved" | "mouseMoved" => "mouseMoved",
                _ => return None,
            };
            let moved = t == "mouseMoved";
            let click = e.get("clickCount").and_then(Value::as_u64).unwrap_or(if moved { 0 } else { 1 }).min(3);
            let btn = if moved && e.get("button").is_none() { "none" } else { button(e) };
            let (x, y, m) = (num(e, "x"), num(e, "y"), mods(e));
            let buttons = e.get("buttons").and_then(Value::as_u64).unwrap_or(0) & 0x1F;
            let mut out = String::with_capacity(128);
            let _ = write!(
                out,
                r#"{{"type":"{t}","x":{x},"y":{y},"modifiers":{m},"button":"{btn}","buttons":{buttons},"clickCount":{click}}}"#
            );
            Some((out, false, t == "mouseReleased"))
        }
        _ => None,
    }
}

/// One `input` event → a CDP `Input.*` command (CONTRACT § 3.6):
/// * `{type:"mouse", action:"down"|"up"|"move", x, y, button?, buttons?, clickCount?, modifiers?}`
/// * `{type:"wheel", x, y, deltaX, deltaY, modifiers?}` (pixels)
/// * `{type:"key", action:"down"|"up"|"rawDown"|"char", key, code?, keyCode?, text?, modifiers?, repeat?}`
/// * `{type:"text", text}` (paste, committed IME text)
/// * `{type:"ime", text, selectionStart?, selectionEnd?, commit?}`
pub fn input_command(e: &Value) -> MiniResult<(&'static str, Value)> {
    let kind = e.get("type").and_then(Value::as_str).ok_or_else(|| MiniError::invalid("Each input event needs a type."))?;
    let action = e.get("action").and_then(Value::as_str).unwrap_or("");
    match kind {
        "mouse" => {
            let t = match action {
                "down" | "pressed" | "mousePressed" => "mousePressed",
                "up" | "released" | "mouseReleased" => "mouseReleased",
                "move" | "moved" | "mouseMoved" => "mouseMoved",
                _ => return Err(MiniError::invalid("mouse action must be down, up or move.")),
            };
            let moved = t == "mouseMoved";
            let click = e.get("clickCount").and_then(Value::as_u64).unwrap_or(if moved { 0 } else { 1 }).min(3);
            let btn = if moved && e.get("button").is_none() { "none" } else { button(e) };
            Ok((
                "Input.dispatchMouseEvent",
                json!({
                    "type": t, "x": num(e, "x"), "y": num(e, "y"), "modifiers": mods(e), "button": btn,
                    "buttons": e.get("buttons").and_then(Value::as_u64).unwrap_or(0) & 0x1F, "clickCount": click,
                }),
            ))
        }
        "wheel" => Ok((
            "Input.dispatchMouseEvent",
            json!({ "type": "mouseWheel", "x": num(e, "x"), "y": num(e, "y"), "deltaX": num(e, "deltaX"), "deltaY": num(e, "deltaY"), "modifiers": mods(e) }),
        )),
        "key" => {
            let key = text_of(e, "key", 64)?.unwrap_or_default();
            let code = text_of(e, "code", 64)?.unwrap_or_default();
            let vk = e.get("keyCode").and_then(Value::as_u64).unwrap_or(0).min(255);
            let m = mods(e);
            let mut text = text_of(e, "text", 64)?;
            let t = match action {
                "up" => "keyUp",
                "rawDown" => "rawKeyDown",
                "char" => "char",
                "down" | "" => {
                    // A printable key without Ctrl/Meta types its text; Enter types "\r".
                    if text.is_none() && key.chars().count() == 1 && m & (2 | 4) == 0 {
                        text = Some(key.clone());
                    }
                    if text.is_none() && key == "Enter" {
                        text = Some("\r".into());
                    }
                    if text.is_some() {
                        "keyDown"
                    } else {
                        "rawKeyDown"
                    }
                }
                _ => return Err(MiniError::invalid("key action must be down, up, rawDown or char.")),
            };
            let mut p = json!({
                "type": t, "modifiers": m, "key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk,
                "autoRepeat": e.get("repeat").and_then(Value::as_bool).unwrap_or(false),
            });
            if let Some(commands) = e.get("commands") {
                let commands: Vec<String> = serde_json::from_value(commands.clone()).map_err(|_| MiniError::invalid("commands must be a list of strings."))?;
                if commands.len() > 32 || commands.iter().any(|c| c.len() > 64) { return Err(MiniError::invalid("Too many or oversized editing commands.")); }
                p["commands"] = json!(commands);
            }
            if t != "keyUp" {
                if let Some(tx) = text {
                    p["text"] = json!(tx);
                    p["unmodifiedText"] = json!(tx);
                }
            }
            Ok(("Input.dispatchKeyEvent", p))
        }
        "text" => {
            let text = text_of(e, "text", 64 * 1024)?.ok_or_else(|| MiniError::invalid("text is required."))?;
            Ok(("Input.insertText", json!({ "text": text })))
        }
        "ime" => {
            let text = text_of(e, "text", 4096)?.unwrap_or_default();
            if e.get("commit").and_then(Value::as_bool).unwrap_or(false) {
                return Ok(("Input.insertText", json!({ "text": text })));
            }
            let len = text.encode_utf16().count() as u64;
            let start = e.get("selectionStart").and_then(Value::as_u64).unwrap_or(len).min(len);
            let end = e.get("selectionEnd").and_then(Value::as_u64).unwrap_or(start).clamp(start, len);
            Ok(("Input.imeSetComposition", json!({ "text": text, "selectionStart": start, "selectionEnd": end })))
        }
        other => Err(MiniError::invalid(format!("Unknown input type {other}."))),
    }
}

/// Fill a login into the page (port of the desktop's fill script). Secrets are embedded as
/// string literals and never echoed back.
pub fn fill_script(username: &str, password: &str) -> String {
    let js = |s: &str| serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into());
    format!(
        r#"(function(u,p){{
  function vis(el){{ return !!(el && (el.offsetWidth||el.offsetHeight||el.getClientRects().length)) && !el.disabled && !el.readOnly; }}
  function setv(el,v){{ var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'); if(d&&d.set){{d.set.call(el,v);}}else{{el.value=v;}}
    el.dispatchEvent(new Event('input',{{bubbles:true}})); el.dispatchEvent(new Event('change',{{bubbles:true}})); }}
  function kind(el){{ return (el.getAttribute('type')||'text').toLowerCase(); }}
  var a=document.activeElement, pw=null, user=null, inputs=Array.prototype.slice.call(document.querySelectorAll('input'));
  if(a&&a.tagName==='INPUT'&&kind(a)==='password'&&vis(a)) pw=a;
  if(!pw) pw=inputs.filter(function(i){{return kind(i)==='password'&&vis(i);}})[0]||null;
  var isUser=function(i){{ var k=kind(i); return (k==='text'||k==='email'||k==='tel'||k==='search')&&vis(i); }};
  if(a&&a.tagName==='INPUT'&&isUser(a)) user=a;
  if(!user){{ var pool=pw?inputs.filter(function(i){{return (!pw.form||i.form===pw.form)&&isUser(i)&&(i.compareDocumentPosition(pw)&Node.DOCUMENT_POSITION_FOLLOWING);}}):inputs.filter(function(i){{return isUser(i)&&/user|login|e-?mail|account|ident/i.test((i.name||'')+' '+(i.id||'')+' '+(i.getAttribute('autocomplete')||''));}});
    user=pw?(pool[pool.length-1]||null):(pool[0]||null); }}
  var r={{user:false,pass:false}}; if(user){{ setv(user,u); r.user=true; }} if(pw){{ setv(pw,p); r.pass=true; }}
  return r.user||r.pass;
}})({},{})"#,
        js(username),
        js(password)
    )
}

/// Bounds `{w, h}` (or `width`/`height`) → a viewport size in CSS px.
pub fn size_of(bounds: &Value) -> MiniResult<(u32, u32)> {
    let o = bounds.as_object().ok_or_else(|| MiniError::invalid("bounds must be an object {x, y, w, h}."))?;
    let get = |a: &str, b: &str| -> MiniResult<u32> {
        let v = o.get(a).or_else(|| o.get(b)).ok_or_else(|| MiniError::invalid(format!("bounds.{a} is required.")))?;
        let n = v.as_f64().filter(|n| n.is_finite()).ok_or_else(|| MiniError::invalid(format!("bounds.{a} must be a number.")))?;
        Ok(n.round().clamp(1.0, 8192.0) as u32)
    };
    Ok((get("w", "width")?, get("h", "height")?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn failed_start_removes_only_its_own_private_profile() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("engine");
        let launch = Launch { pack: "test".into(), version: "1".into(), exe: tmp.path().join("missing"), root: root.clone() };
        let engine = Chromium::new(IDLE_DEFAULT);
        let private = root.join("private");
        let personal = root.join("profiles/personal");
        std::fs::create_dir_all(private.join("other")).unwrap();
        std::fs::create_dir_all(&personal).unwrap();
        std::fs::write(personal.join("keep"), b"data").unwrap();
        for store in [Store::Private, Store::Private, Store::Personal] {
            assert!(engine.launch_once(&launch, store).await.is_err());
        }
        assert!(private.join("other").is_dir());
        assert_eq!(std::fs::read_dir(private).unwrap().count(), 1);
        assert_eq!(std::fs::read(personal.join("keep")).unwrap(), b"data");
    }

    #[test]
    fn maps_input_events() {
        let (m, p) = input_command(&json!({ "type": "mouse", "action": "down", "x": 10.4, "y": 20, "button": 0, "buttons": 1 })).unwrap();
        assert_eq!(m, "Input.dispatchMouseEvent");
        assert_eq!(p["type"], "mousePressed");
        assert_eq!(p["button"], "left");
        assert_eq!(p["clickCount"], 1);
        let (_, p) = input_command(&json!({ "type": "mouse", "action": "move", "x": 1, "y": 2 })).unwrap();
        assert_eq!(p["button"], "none");
        assert_eq!(p["clickCount"], 0);
        let (_, p) = input_command(&json!({ "type": "wheel", "x": 1, "y": 2, "deltaY": 120 })).unwrap();
        assert_eq!(p["type"], "mouseWheel");
        let (_, p) = input_command(&json!({ "type": "key", "action": "down", "key": "a", "code": "KeyA", "keyCode": 65 })).unwrap();
        assert_eq!(p["type"], "keyDown");
        assert_eq!(p["text"], "a");
        let (_, p) = input_command(&json!({ "type": "key", "action": "down", "key": "a", "modifiers": 2 })).unwrap();
        assert_eq!(p["type"], "rawKeyDown");
        let (_, p) = input_command(&json!({ "type": "key", "action": "down", "key": "Enter", "keyCode": 13 })).unwrap();
        assert_eq!(p["text"], "\r");
        let (m, _) = input_command(&json!({ "type": "text", "text": "hi" })).unwrap();
        assert_eq!(m, "Input.insertText");
        let (m, p) = input_command(&json!({ "type": "ime", "text": "日本", "selectionStart": 9 })).unwrap();
        assert_eq!(m, "Input.imeSetComposition");
        assert_eq!(p["selectionStart"], 2);
        let (m, _) = input_command(&json!({ "type": "ime", "text": "日本", "commit": true })).unwrap();
        assert_eq!(m, "Input.insertText");
        assert!(input_command(&json!({ "type": "mouse", "action": "fly" })).is_err());
        assert!(input_command(&json!({ "type": "raw", "method": "Browser.close" })).is_err());
    }

    #[test]
    fn bench_hot_input_raw_formatting() {
        use std::hint::black_box;
        use std::time::Instant;

        let wheel = json!({ "type": "wheel", "x": 320, "y": 240, "deltaX": 0, "deltaY": 60, "modifiers": 0 });
        let mv = json!({ "type": "mouse", "action": "move", "x": 320, "y": 240, "buttons": 0, "modifiers": 0 });
        // Verify semantic equivalence with input_command (integer vs float JSON formatting are identical numbers)
        let (raw_w, is_w, is_act) = format_hot_input_raw(&wheel).unwrap();
        assert!(is_w && !is_act);
        let parsed_w: Value = serde_json::from_str(&raw_w).unwrap();
        let ref_w = input_command(&wheel).unwrap().1;
        assert_eq!(parsed_w["type"], ref_w["type"]);
        assert_eq!(parsed_w["x"].as_f64(), ref_w["x"].as_f64());
        assert_eq!(parsed_w["y"].as_f64(), ref_w["y"].as_f64());
        assert_eq!(parsed_w["deltaX"].as_f64(), ref_w["deltaX"].as_f64());
        assert_eq!(parsed_w["deltaY"].as_f64(), ref_w["deltaY"].as_f64());
        assert_eq!(parsed_w["modifiers"].as_u64(), ref_w["modifiers"].as_u64());
        let (raw_m, is_w, is_act) = format_hot_input_raw(&mv).unwrap();
        assert!(!is_w && !is_act);
        let parsed_m: Value = serde_json::from_str(&raw_m).unwrap();
        let ref_m = input_command(&mv).unwrap().1;
        assert_eq!(parsed_m["type"], ref_m["type"]);
        assert_eq!(parsed_m["x"].as_f64(), ref_m["x"].as_f64());
        assert_eq!(parsed_m["y"].as_f64(), ref_m["y"].as_f64());
        assert_eq!(parsed_m["button"], ref_m["button"]);
        assert_eq!(parsed_m["clickCount"], ref_m["clickCount"]);

        const N: u64 = 30_000;
        let t0 = Instant::now();
        for _ in 0..N {
            let (_, p) = input_command(black_box(&wheel)).unwrap();
            black_box(p.to_string());
        }
        let old_ns = t0.elapsed().as_nanos() as f64 / N as f64;

        let t0 = Instant::now();
        for _ in 0..N {
            black_box(format_hot_input_raw(black_box(&wheel)).unwrap().0);
        }
        let new_ns = t0.elapsed().as_nanos() as f64 / N as f64;
        eprintln!("HOT_INPUT_BENCH | wheel_cdp_format: {old_ns:.1} ns -> {new_ns:.1} ns ({:.1}x)", old_ns / new_ns.max(0.1));
        assert!(new_ns < old_ns);
    }

    #[test]
    fn mac_headless_uses_a_retina_backing_surface_for_every_store() {
        for store in [Store::Personal, Store::Private, Store::Agent] {
            let args = launch_args(std::path::Path::new("/p"), store, false);
            assert_eq!(args.iter().filter(|a| a.as_str() == "--force-device-scale-factor=2").count(), usize::from(cfg!(target_os = "macos")));
        }
    }

    #[test]
    fn launch_args_without_developer_mode_open_nothing() {
        let a = launch_args(std::path::Path::new("/p/personal"), Store::Personal, false);
        assert!(a.iter().any(|arg| arg == "--autoplay-policy=no-user-gesture-required"));
        assert!(a.contains(&"--remote-debugging-port=0".to_string()));
        assert!(a.contains(&"--remote-debugging-address=127.0.0.1".to_string()));
        assert!(!a.iter().any(|x| x.contains("remote-allow-origins")), "{a:?}");
        assert!(a.contains(&"--user-data-dir=/p/personal".to_string()) && a.last().unwrap() == "about:blank");
        assert!(!a.contains(&"--no-sandbox".to_string()) && !a.contains(&"--incognito".to_string()));
        let p = launch_args(std::path::Path::new("/p/x"), Store::Private, true);
        assert!(p.contains(&"--incognito".to_string()));
        assert_eq!(p[1], "--no-sandbox");
    }

    #[test]
    fn mac_launch_arguments_keep_a_profile_path_with_spaces_whole_and_use_the_mac_safe_flags() {
        // Where a Mac keeps it: under "Application Support", with spaces, and the engine's own name has spaces too.
        let dir = std::path::Path::new("/Users/v/Library/Application Support/Mini/engines/dev.mini.engine.chromium/profiles/personal");
        let a = launch_args(dir, Store::Personal, false);
        let ud: Vec<&String> = a.iter().filter(|x| x.starts_with("--user-data-dir=")).collect();
        assert_eq!(ud.len(), 1, "one argument, not split at the spaces: {a:?}");
        assert_eq!(ud[0], "--user-data-dir=/Users/v/Library/Application Support/Mini/engines/dev.mini.engine.chromium/profiles/personal", "and not quoted either: Command passes it as it is");
        assert!(!a.iter().any(|x| x.contains('"') || x.contains('\'')), "no shell quoting in any argument: {a:?}");
        for flag in [
            "--headless=new", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
            // no Keychain prompt, no Keychain entry for the profile's passwords
            "--use-mock-keychain", "--password-store=basic",
            "--no-first-run", "--no-default-browser-check",
            // pictures keep coming for a window nobody sees
            "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
        ] {
            assert!(a.contains(&flag.to_string()), "{flag} missing from {a:?}");
        }
        // The sandbox stays on for a person (only root or MINI_ENGINE_NO_SANDBOX turn it off), and nothing is exposed beyond loopback.
        assert!(!a.contains(&"--no-sandbox".to_string()));
        assert!(!a.iter().any(|x| x.contains("remote-allow-origins")));
        assert_eq!(a.last().unwrap(), "about:blank");
    }

    /// A JPEG with only the markers that matter: SOI, APP0, SOF0 (height, width), EOI.
    fn tiny_jpeg(w: u16, h: u16) -> String {
        use base64::Engine;
        let mut b = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
        b.extend([0xFF, 0xC0, 0x00, 0x11, 8]);
        b.extend(h.to_be_bytes());
        b.extend(w.to_be_bytes());
        b.extend([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xFF, 0xD9]);
        base64::engine::general_purpose::STANDARD.encode(b)
    }

    #[test]
    fn frames_report_the_pictures_real_size_and_scale() {
        assert_eq!(jpeg_size(&tiny_jpeg(1600, 1000)), Some((1600, 1000)));
        assert_eq!(jpeg_size("not base64 at all!"), None);
        assert_eq!(jpeg_size("AAAA"), None);
        // A Retina Mac: the picture is twice the page's CSS size (metadata says 800x500) while the page was emulated at 2.
        let (w, h, s) = frame_geometry(&tiny_jpeg(1600, 1000), Some(800.0), Some(500.0), 2.0);
        assert_eq!((w, h, s), (json!(1600), json!(1000), 2.0));
        // Linux headless ignores the emulated scale for the picture: 800x500 at "scale 2" would have drawn a quarter of the
        // page and mapped every click wrong. Now the scale is what the picture is.
        let (w, h, s) = frame_geometry(&tiny_jpeg(800, 500), Some(800.0), Some(500.0), 2.0);
        assert_eq!((w, h, s), (json!(800), json!(500), 1.0));
        // Odd sizes round to two decimals; nonsense falls back to what was asked for.
        assert_eq!(frame_geometry(&tiny_jpeg(1203, 700), Some(802.0), Some(466.0), 1.0).2, 1.5);
        assert_eq!(frame_geometry(&tiny_jpeg(9000, 10), Some(1.0), Some(1.0), 1.0).2, 1.0);
        // No readable picture: the metadata's numbers, as before.
        assert_eq!(frame_geometry("", Some(800.0), Some(500.0), 2.0), (json!(800.0), json!(500.0), 2.0));
        assert_eq!(frame_geometry(&tiny_jpeg(640, 480), None, None, 2.0), (json!(640), json!(480), 2.0));
    }

    fn frame(data: &str) -> Value {
        json!({ "data": data, "sessionId": 1, "metadata": {} })
    }

    #[test]
    fn frames_of_a_resting_capture_are_dropped_unless_the_page_changed() {
        let (before, after) = (frame_fingerprint(&frame("page")), frame_fingerprint(&frame("page, changed")));
        assert_ne!(before, after);
        assert_eq!(frame_fingerprint(&frame("page")), before, "the same picture is the same frame");
        // Nothing arrived during the capture.
        assert!(Shot::new(1, Some(before)).finish().is_none());
        let hold = |shot: &mut Shot, data: &str| {
            let f = frame(data);
            let fp = frame_fingerprint(&f);
            shot.hold(fp, f);
        };
        // Chrome's own frames of the capture: a transient picture, then the page again as it was.
        let mut shot = Shot::new(1, Some(before));
        hold(&mut shot, "transient");
        hold(&mut shot, "page");
        assert!(shot.finish().is_none(), "the page is as the app last saw it");
        // The page changed while it was captured: only the newest picture is kept, and it goes after the PNG.
        let mut shot = Shot::new(1, Some(before));
        hold(&mut shot, "transient");
        hold(&mut shot, "page, changed");
        assert_eq!(shot.finish().unwrap()["data"], "page, changed");
        // Chrome left the page in its transient state (no frame restored it): that is what the page looks like now.
        let mut shot = Shot::new(1, Some(before));
        hold(&mut shot, "transient");
        assert_eq!(shot.finish().unwrap()["data"], "transient");
        // The app has seen no picture of the page yet: whatever arrives is news to it.
        let mut shot = Shot::new(1, None);
        hold(&mut shot, "page");
        assert_eq!(shot.finish().unwrap()["data"], "page");
    }

    #[test]
    fn a_capture_window_closes_early_once_the_capture_was_answered_never_later() {
        let mut shot = Shot::new(1, None);
        let budget = shot.until;
        shot.settle();
        assert!(shot.until < budget && shot.until <= Instant::now() + SHOT_SETTLE);
        let settled = shot.until;
        shot.settle();
        assert!(shot.until <= settled, "settling again does not push the deadline back");
    }

    #[test]
    fn human_key_commands_are_validated_and_forwarded() {
        let (method,p)=input_command(&json!({"type":"key","commands":["selectAll","copy"]})).unwrap();
        assert_eq!(method,"Input.dispatchKeyEvent");
        assert_eq!(p["commands"],json!(["selectAll","copy"]));
        assert!(input_command(&json!({"type":"key","commands":[42]})).is_err());
        assert_eq!(MAX_INPUT_EVENTS,512);
    }

    #[test]
    fn sizes_are_clamped() {
        assert_eq!(size_of(&json!({ "x": 0, "y": 0, "w": 800.4, "h": 0 })).unwrap(), (800, 1));
        assert_eq!(size_of(&json!({ "width": 1e9, "height": 10 })).unwrap(), (8192, 10));
        assert!(size_of(&json!({ "w": "x", "h": 1 })).is_err());
    }

    #[test]
    fn fill_script_embeds_values_as_literals() {
        let s = fill_script("a\"b", "</script>");
        assert!(s.contains(r#""a\"b""#));
        assert!(s.ends_with(r#"})("a\"b","</script>")"#));
    }

    #[test]
    fn page_setup_reports_the_stored_theme() {
        let c = Chromium::default();
        assert_eq!(c.color_scheme_media(), json!({ "features": [] }));
        c.set_color_scheme(Some("dark"));
        assert_eq!(c.color_scheme_media(), json!({ "features": [{ "name": "prefers-color-scheme", "value": "dark" }] }));
        c.set_color_scheme(None);
        assert_eq!(c.color_scheme_media(), json!({ "features": [] }));
    }
}
