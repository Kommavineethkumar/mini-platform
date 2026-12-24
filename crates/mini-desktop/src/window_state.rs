//! Remembered window geometry: the main window in `<profile>/window.json`, every pop-out window per app and
//! view in `<profile>/windows.json`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Half of a 1440 pt laptop screen, so Mini can stand beside another window there. Under 1100 the shell folds its sidebar away.
pub const MIN_WIDTH: f64 = 720.0;
pub const MIN_HEIGHT: f64 = 600.0;
pub const DEFAULT_WIDTH: f64 = 1280.0;
pub const DEFAULT_HEIGHT: f64 = 820.0;
const MAX_SIZE: f64 = 16_000.0;

/// The launcher strip (stage mode "strip"): [`MIN_WIDTH`] applies to the full stage only; a window shrunk to the strip
/// may be this narrow, and is this wide when the shell names no width.
pub const STRIP_MIN_WIDTH: f64 = 200.0;
pub const STRIP_DEFAULT_WIDTH: f64 = 300.0;

/// Writes state files off the main thread. Each write is atomic (a temporary file, then a rename); writes queued for
/// the same file before the thread gets to them collapse into the newest. [`Saver::flush`] waits until everything
/// queued so far is on disk (at quit). Without a thread (it could not start, or [`Saver::inline`]) it writes at once.
#[derive(Clone)]
pub struct Saver {
    tx: Option<std::sync::mpsc::Sender<SaveJob>>,
}

enum SaveJob {
    Write { path: PathBuf, body: Vec<u8>, what: &'static str },
    Flush(std::sync::mpsc::Sender<()>),
}

impl Saver {
    /// A saver with its own thread, which ends when the last clone is dropped.
    pub fn spawn() -> Saver {
        let (tx, rx) = std::sync::mpsc::channel::<SaveJob>();
        let started = std::thread::Builder::new().name("mini-state-saver".into()).spawn(move || {
            while let Ok(first) = rx.recv() {
                // Everything already queued goes in one pass; the newest body for a file wins.
                let mut writes: Vec<(PathBuf, Vec<u8>, &'static str)> = Vec::new();
                let mut acks = Vec::new();
                for job in std::iter::once(first).chain(std::iter::from_fn(|| rx.try_recv().ok())) {
                    match job {
                        SaveJob::Write { path, body, what } => match writes.iter_mut().find(|w| w.0 == path) {
                            Some(w) => w.1 = body,
                            None => writes.push((path, body, what)),
                        },
                        SaveJob::Flush(ack) => acks.push(ack),
                    }
                }
                for (path, body, what) in writes {
                    write_atomic(&path, &body, what);
                }
                for ack in acks {
                    let _ = ack.send(());
                }
            }
        });
        match started {
            Ok(_) => Saver { tx: Some(tx) },
            Err(e) => {
                tracing::debug!("could not start the state saver, saving on the caller's thread: {e}");
                Saver::inline()
            }
        }
    }

    /// A saver that writes on the caller's thread.
    pub fn inline() -> Saver {
        Saver { tx: None }
    }

    pub fn save<T: Serialize>(&self, path: PathBuf, value: &T, what: &'static str) {
        let body = match serde_json::to_vec_pretty(value) {
            Ok(body) => body,
            Err(e) => return tracing::debug!("could not save {what}: {e}"),
        };
        let job = SaveJob::Write { path, body, what };
        let Some(tx) = &self.tx else { return run_inline(job) };
        if let Err(std::sync::mpsc::SendError(job)) = tx.send(job) {
            run_inline(job);
        }
    }

    /// Wait (at most `timeout`) until every write queued before this call is on disk.
    pub fn flush(&self, timeout: std::time::Duration) {
        let Some(tx) = &self.tx else { return };
        let (ack, done) = std::sync::mpsc::channel();
        if tx.send(SaveJob::Flush(ack)).is_ok() && done.recv_timeout(timeout).is_err() {
            tracing::debug!("the state saver did not finish in time");
        }
    }
}

fn run_inline(job: SaveJob) {
    if let SaveJob::Write { path, body, what } = job {
        write_atomic(&path, &body, what);
    }
}

fn write_atomic(path: &Path, body: &[u8], what: &str) {
    let tmp = path.with_extension("json.tmp");
    let result = std::fs::write(&tmp, body).and_then(|_| std::fs::rename(&tmp, path));
    if let Err(e) = result {
        tracing::debug!("could not save {what}: {e}");
    }
}

/// Pop-out windows (a single app view) may be much smaller than the main window.
pub const POP_MIN_WIDTH: f64 = 420.0;
pub const POP_MIN_HEIGHT: f64 = 280.0;
pub const POP_DEFAULT_WIDTH: f64 = 980.0;
pub const POP_DEFAULT_HEIGHT: f64 = 700.0;
/// A pop-out opens this far right of and below the last one (or the main window).
pub const CASCADE: f64 = 28.0;
/// At most this many pop-out windows at once.
pub const MAX_POP_WINDOWS: usize = 12;
/// At most this many remembered geometries in `windows.json`.
const MAX_REMEMBERED: usize = 200;

/// Logical (scale independent) geometry.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WindowState {
    pub width: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default)]
    pub maximized: bool,
    /// The window was in (macOS) full screen. `x`, `y`, `width` and `height` stay the frame from before it, so leaving full
    /// screen after a restart lands on a sensible size. Files written before this existed load as `false`.
    #[serde(default)]
    pub fullscreen: bool,
    /// The environment the window showed (`None`: the running host). Files written before environments existed
    /// have no such field and load as local; an id of the wrong shape loads as local too.
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "lenient_environment")]
    pub environment: Option<EnvironmentId>,
}

impl Default for WindowState {
    fn default() -> Self {
        WindowState { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, x: None, y: None, maximized: false, fullscreen: false, environment: None }
    }
}

/// A remembered environment id (see [`crate::ipc::is_environment_id`]). Stored inline, not on the heap, so a
/// [`WindowState`] stays `Copy`; on disk it is a plain string.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct EnvironmentId {
    len: u8,
    bytes: [u8; crate::ipc::MAX_ENVIRONMENT_ID],
}

impl EnvironmentId {
    /// `None` unless `s` has the shape of an environment id. [`crate::ipc::LOCAL_ENVIRONMENT`] is a valid id, but
    /// callers store local as `None`: see [`EnvironmentId::remote`].
    pub fn new(s: &str) -> Option<EnvironmentId> {
        if !crate::ipc::is_environment_id(s) {
            return None;
        }
        let mut bytes = [0u8; crate::ipc::MAX_ENVIRONMENT_ID];
        bytes[..s.len()].copy_from_slice(s.as_bytes());
        Some(EnvironmentId { len: s.len() as u8, bytes })
    }

    /// The id to remember for `s`: `None` for the running host (or an id of the wrong shape).
    pub fn remote(s: &str) -> Option<EnvironmentId> {
        if s == crate::ipc::LOCAL_ENVIRONMENT { None } else { Self::new(s) }
    }

    pub fn as_str(&self) -> &str {
        // Only built from a validated ASCII `&str` in `new`.
        std::str::from_utf8(&self.bytes[..self.len as usize]).unwrap_or_default()
    }
}

impl std::fmt::Debug for EnvironmentId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("EnvironmentId").field(&self.as_str()).finish()
    }
}

impl Serialize for EnvironmentId {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for EnvironmentId {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        EnvironmentId::new(&s).ok_or_else(|| serde::de::Error::custom("not an environment id"))
    }
}

/// A stored environment that is missing, not a string, local or malformed is the running host: never a reason to
/// lose the rest of the file.
fn lenient_environment<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<EnvironmentId>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(v.as_ref().and_then(|v| v.as_str()).and_then(EnvironmentId::remote))
}

/// A monitor's logical rectangle `(x, y, w, h)`.
pub type MonitorRect = (f64, f64, f64, f64);

/// What the shell last painted behind everything: the scheme and the stage's ground colour (a theme pack's, when one is
/// on). Kept in `<profile>/ground.json` so the next start can give the window and the web view that colour before the
/// page loads, and the first frame is not the system's default (white, or the vibrancy of the OS's own scheme).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ground {
    pub rgb: [u8; 3],
    pub dark: bool,
    /// The colour along the shell's top edge, where a Linux title bar meets it (the sidebar's, not the stage's).
    /// Only a shell on Linux says it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edge: Option<[u8; 3]>,
}

impl Ground {
    pub fn path(profile: &Path) -> PathBuf {
        profile.join("ground.json")
    }
    pub fn load(profile: &Path) -> Option<Ground> {
        std::fs::read(Self::path(profile)).ok().and_then(|b| serde_json::from_slice::<Ground>(&b).ok())
    }
    pub fn save_with(&self, profile: &Path, saver: &Saver) {
        saver.save(Self::path(profile), self, "the first-paint ground");
    }
    /// `#rrggbb`, as the shell sends it.
    pub fn parse_hex(v: &str) -> Option<[u8; 3]> {
        let h = v.strip_prefix('#')?;
        if h.len() != 6 || !h.chars().all(|c| c.is_ascii_hexdigit()) {
            return None;
        }
        let n = u32::from_str_radix(h, 16).ok()?;
        Some([(n >> 16) as u8, (n >> 8) as u8, n as u8])
    }
}

/// What sits behind a Windows window's content: the person's choice in Settings › Appearance (`appearance.backdrop`),
/// kept in `<profile>/backdrop.json` because the main window must be created transparent for Mica or Acrylic and cannot
/// be made so afterwards: a change takes effect at the next start. `MINI_WINDOWS_BACKDROP` overrides it for one launch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Backdrop {
    /// Opaque window (the default): the shell paints its own background.
    #[default]
    None,
    /// Windows 11 Mica: the sidebar shows the desktop's colour, like the macOS glass.
    Mica,
    /// Acrylic blur (Windows 10 1809 and later; it lags while the window is dragged or resized).
    Acrylic,
}

impl Backdrop {
    /// `none`, `mica` or `acrylic`, any case and spacing; anything else is not a backdrop.
    pub fn parse(value: &str) -> Option<Backdrop> {
        match value.trim().to_ascii_lowercase().as_str() {
            "none" => Some(Backdrop::None),
            "mica" => Some(Backdrop::Mica),
            "acrylic" => Some(Backdrop::Acrylic),
            _ => None,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Backdrop::None => "none",
            Backdrop::Mica => "mica",
            Backdrop::Acrylic => "acrylic",
        }
    }
    /// `MINI_WINDOWS_BACKDROP`, when it is set to a backdrop: it wins over the saved choice for this launch.
    pub fn env_override() -> Option<Backdrop> {
        std::env::var("MINI_WINDOWS_BACKDROP").ok().as_deref().and_then(Backdrop::parse)
    }
    pub fn path(profile: &Path) -> PathBuf {
        profile.join("backdrop.json")
    }
    /// The saved choice; nothing saved (or unreadable) is [`Backdrop::None`].
    pub fn load(profile: &Path) -> Backdrop {
        std::fs::read(Self::path(profile)).ok().and_then(|b| serde_json::from_slice::<Backdrop>(&b).ok()).unwrap_or_default()
    }
    pub fn save_with(self, profile: &Path, saver: &Saver) {
        saver.save(Self::path(profile), &self, "the window backdrop");
    }
    /// The backdrop state, to the shell that asked: `window.__MINI_SHELL__.backdrop({saved, wanted, active, override})`.
    /// `saved` is the Settings choice (for the next start), `wanted` what this start asked for, `active` what the window
    /// really shows (`none` when the system could not draw `wanted`), `override` the `MINI_WINDOWS_BACKDROP` value or null.
    pub fn state_script(saved: Backdrop, wanted: Backdrop, active: Backdrop, env: Option<Backdrop>) -> String {
        let env = env.map_or_else(|| "null".to_string(), |b| format!("\"{}\"", b.name()));
        format!(
            "window.__MINI_SHELL__ && window.__MINI_SHELL__.backdrop && window.__MINI_SHELL__.backdrop({{\"saved\":\"{}\",\"wanted\":\"{}\",\"active\":\"{}\",\"override\":{env}}})",
            saved.name(),
            wanted.name(),
            active.name()
        )
    }
}

impl WindowState {
    pub fn path(profile: &Path) -> PathBuf {
        profile.join("window.json")
    }

    /// Read the saved state; anything unreadable gives the default.
    pub fn load(profile: &Path) -> WindowState {
        std::fs::read(Self::path(profile)).ok().and_then(|b| serde_json::from_slice::<WindowState>(&b).ok()).unwrap_or_default()
    }

    /// Write atomically; failures are only logged (losing the window size is not worth an error).
    pub fn save(&self, profile: &Path) {
        Saver::inline().save(Self::path(profile), self, "the window state");
    }

    /// [`Self::save`] on the saver's thread: serialized now, written (atomically) off the caller's thread.
    pub fn save_with(&self, profile: &Path, saver: &Saver) {
        saver.save(Self::path(profile), self, "the window state");
    }

    /// Clamp the size and bring saved positions back onto the current displays.
    pub fn sanitized(self, monitors: &[MonitorRect]) -> WindowState {
        self.sanitized_with(monitors, (MIN_WIDTH, MIN_HEIGHT), (DEFAULT_WIDTH, DEFAULT_HEIGHT))
    }

    /// [`WindowState::sanitized`] with other minimum and default sizes (pop-out windows).
    pub fn sanitized_with(mut self, monitors: &[MonitorRect], min: (f64, f64), default: (f64, f64)) -> WindowState {
        let fix = |v: f64, min: f64, default: f64| if v.is_finite() { v.clamp(min, MAX_SIZE) } else { default };
        self.width = fix(self.width, min.0, default.0);
        self.height = fix(self.height, min.1, default.1);
        let valid: Vec<_> = monitors.iter().copied().filter(|&(x, y, w, h)| x.is_finite() && y.is_finite() && w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0).collect();
        if let (Some(x), Some(y)) = (self.x.filter(|v| v.is_finite()), self.y.filter(|v| v.is_finite())) {
            let center = (x + self.width / 2.0, y + self.height / 2.0);
            let monitor = valid.iter().find(|&&(mx, my, mw, mh)| center.0 >= mx && center.0 < mx + mw && center.1 >= my && center.1 < my + mh).or_else(|| valid.first());
            if let Some(&(mx, my, mw, mh)) = monitor {
                self.width = self.width.min(mw).max(min.0.min(mw));
                self.height = self.height.min(mh).max(min.1.min(mh));
                self.x = Some(x.clamp(mx, (mx + mw - self.width).max(mx)));
                self.y = Some(y.clamp(my, (my + mh - self.height).max(my)));
            } else {
                self.x = None;
                self.y = None;
            }
        } else {
            self.x = None;
            self.y = None;
        }
        self
    }
}

/// How long the main window, built hidden, waits for the page to say its first frame is on screen before it appears anyway
/// (a page that failed to load or a script that threw never says it).
pub const FIRST_PAINT_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(1500);

/// What made the main window appear, so the startup trace can tell a measured first paint from a safety timeout.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RevealCause {
    FirstPaint,
    Timeout,
}

impl RevealCause {
    /// The startup milestone this cause is logged as.
    pub fn milestone(self) -> &'static str {
        match self {
            RevealCause::FirstPaint => "window shown (first paint)",
            RevealCause::Timeout => "window shown (first-paint timeout)",
        }
    }
}

/// The first appearance of the main window: it shows when the page's first frame is painted (the shell's `firstPaint`
/// message) or, failing that, when [`FIRST_PAINT_TIMEOUT`] has run out; and if the last session ended in full screen it then
/// enters full screen (macOS: a hidden window does not take native full screen well, so only after it is shown).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reveal {
    deadline: std::time::Instant,
    fullscreen: bool,
}

impl Reveal {
    pub fn new(now: std::time::Instant, saved: &WindowState) -> Reveal {
        Reveal { deadline: now + FIRST_PAINT_TIMEOUT, fullscreen: restores_fullscreen(saved) }
    }

    /// When the safety timeout is due (a wake-up for the event loop).
    pub fn deadline(&self) -> std::time::Instant {
        self.deadline
    }

    /// Why the window should show now, if it should: the page said so (`painted`) or time has passed.
    pub fn cause(&self, painted: bool, now: std::time::Instant) -> Option<RevealCause> {
        if painted {
            Some(RevealCause::FirstPaint)
        } else if now >= self.deadline {
            Some(RevealCause::Timeout)
        } else {
            None
        }
    }

    /// Whether to enter full screen once the window is shown.
    pub fn fullscreen(&self) -> bool {
        self.fullscreen
    }
}

/// Whether a start with `saved` brings the window back in full screen: only on macOS, whose full screen is a Space of its own.
pub fn restores_fullscreen(saved: &WindowState) -> bool {
    cfg!(target_os = "macos") && saved.fullscreen
}

/// The width of a window shrunk to the strip: what the shell asked for (else the default), at least
/// [`STRIP_MIN_WIDTH`] and never wider than the window's full-stage minimum `full_min` (then it would not be a strip).
pub fn strip_width(requested: Option<f64>, full_min: f64) -> f64 {
    let w = requested.filter(|w| w.is_finite()).unwrap_or(STRIP_DEFAULT_WIDTH);
    w.clamp(STRIP_MIN_WIDTH, full_min.max(STRIP_MIN_WIDTH))
}

/// The width a window returns to from the strip: the full-stage width `saved` when it went into the strip (else the
/// current width), at least the full-stage minimum, and no wider than its screen (`monitor_width`, when known).
pub fn full_stage_width(saved: Option<f64>, current: f64, full_min: f64, monitor_width: Option<f64>) -> f64 {
    let w = saved.filter(|w| w.is_finite()).unwrap_or(current);
    let w = if w.is_finite() { w.clamp(full_min, MAX_SIZE) } else { full_min };
    match monitor_width.filter(|m| m.is_finite() && *m > 0.0) {
        Some(m) => w.min(m).max(full_min.min(m)),
        None => w,
    }
}

/// The width of a window at `x`, `width` wide, grown to the right by `by`: never past the right edge of its screen
/// (`monitor`), and never narrower than it is.
pub fn grown_width(x: f64, width: f64, by: f64, monitor: Option<MonitorRect>) -> f64 {
    if !(x.is_finite() && width.is_finite() && by.is_finite()) || by <= 0.0 {
        return width;
    }
    let wanted = (width + by).min(MAX_SIZE);
    match monitor.filter(|&(mx, _, mw, _)| mx.is_finite() && mw.is_finite() && mw > 0.0) {
        Some((mx, _, mw, _)) => wanted.min(mx + mw - x).max(width),
        None => wanted,
    }
}

/// The key a pop-out's geometry is remembered under.
pub fn pop_key(app_id: &str, view_id: &str) -> String {
    format!("{app_id}/{view_id}")
}

/// Remembered geometry of pop-out windows, per app and view (`<profile>/windows.json`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PopStates(BTreeMap<String, WindowState>);

impl PopStates {
    pub fn path(profile: &Path) -> PathBuf {
        profile.join("windows.json")
    }

    /// Anything unreadable gives an empty set.
    pub fn load(profile: &Path) -> PopStates {
        std::fs::read(Self::path(profile)).ok().and_then(|b| serde_json::from_slice::<PopStates>(&b).ok()).unwrap_or_default()
    }

    /// Atomic like [`WindowState::save`]; failures are only logged.
    pub fn save(&self, profile: &Path) {
        Saver::inline().save(Self::path(profile), self, "the pop-out window state");
    }

    /// [`Self::save`] on the saver's thread: serialized now, written (atomically) off the caller's thread.
    pub fn save_with(&self, profile: &Path, saver: &Saver) {
        saver.save(Self::path(profile), self, "the pop-out window state");
    }

    pub fn get(&self, key: &str) -> Option<WindowState> {
        self.0.get(key).copied()
    }

    /// Remember a geometry. The file stays small: a new key is dropped when there are already too many.
    pub fn set(&mut self, key: &str, state: WindowState) {
        if self.0.contains_key(key) || self.0.len() < MAX_REMEMBERED {
            self.0.insert(key.to_string(), state);
        }
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

/// The key pop-outs are saved under before the active workspace is known (and the key older builds of this file used).
/// [`OpenPops::adopt_unkeyed`] hands such a set to the first real workspace.
pub const POP_WORKSPACE: &str = "";

/// The workspace a `context.changed` host event moved to (`{"context": {"workspace": ...}}`), if it says.
pub fn changed_workspace(payload: &serde_json::Map<String, serde_json::Value>) -> Option<String> {
    let ws = payload.get("context")?.get("workspace")?.as_str()?.trim();
    (!ws.is_empty()).then(|| ws.to_string())
}

/// One pop-out that was open: what it showed and where it sat. The environment it showed is its geometry's
/// (`geometry.environment`, `None`: the running host), as for the main window.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(from = "OpenPopFile")]
pub struct OpenPop {
    pub app_id: String,
    pub view_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<serde_json::Value>,
    #[serde(default)]
    pub title: String,
    pub geometry: WindowState,
}

/// [`OpenPop`] as read. The first build that remembered environments (commit 0c8b3224) wrote a pop-out's
/// environment beside its geometry rather than in it; such a file still loads, read as leniently as the geometry's.
#[derive(Deserialize)]
struct OpenPopFile {
    app_id: String,
    view_id: String,
    #[serde(default)]
    params: Option<serde_json::Value>,
    #[serde(default)]
    title: String,
    geometry: WindowState,
    #[serde(default, deserialize_with = "lenient_environment")]
    environment: Option<EnvironmentId>,
}

impl From<OpenPopFile> for OpenPop {
    fn from(f: OpenPopFile) -> OpenPop {
        let geometry = WindowState { environment: f.geometry.environment.or(f.environment), ..f.geometry };
        OpenPop { app_id: f.app_id, view_id: f.view_id, params: f.params, title: f.title, geometry }
    }
}

/// The pop-outs that are open, per workspace (`<profile>/windows-open.json`). Written whenever one opens, closes
/// or moves, and left alone while the app quits, so it holds exactly the windows still open at quit.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct OpenPops {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub by_workspace: BTreeMap<String, Vec<OpenPop>>,
}

impl OpenPops {
    const VERSION: u32 = 1;

    pub fn path(profile: &Path) -> PathBuf {
        profile.join("windows-open.json")
    }

    /// Anything unreadable (missing, garbage, a future shape) gives an empty set.
    pub fn load(profile: &Path) -> OpenPops {
        std::fs::read(Self::path(profile)).ok().and_then(|b| serde_json::from_slice::<OpenPops>(&b).ok()).unwrap_or_default()
    }

    /// Atomic like [`WindowState::save`]; failures are only logged.
    pub fn save(&self, profile: &Path) {
        Saver::inline().save(Self::path(profile), self, "the open pop-out windows");
    }

    /// [`Self::save`] on the saver's thread: serialized now, written (atomically) off the caller's thread.
    pub fn save_with(&self, profile: &Path, saver: &Saver) {
        saver.save(Self::path(profile), self, "the open pop-out windows");
    }

    pub fn get(&self, workspace: &str) -> &[OpenPop] {
        self.by_workspace.get(workspace).map(Vec::as_slice).unwrap_or(&[])
    }

    pub fn for_restore(&self, workspace: &str, reopen: bool) -> &[OpenPop] {
        if reopen { self.get(workspace) } else { &[] }
    }

    /// Replace a workspace's open set (at most [`MAX_POP_WINDOWS`]; an empty set drops the key). False when nothing changed.
    pub fn set(&mut self, workspace: &str, mut pops: Vec<OpenPop>) -> bool {
        pops.truncate(MAX_POP_WINDOWS);
        if self.get(workspace) == pops.as_slice() {
            return false;
        }
        if pops.is_empty() {
            self.by_workspace.remove(workspace);
        } else {
            self.by_workspace.insert(workspace.to_string(), pops);
        }
        self.version = Self::VERSION;
        true
    }

    /// Give the set saved under no workspace ([`POP_WORKSPACE`]) to `workspace`, unless that workspace already has
    /// its own set (then the unkeyed one is dropped). True when the file changed.
    pub fn adopt_unkeyed(&mut self, workspace: &str) -> bool {
        if workspace == POP_WORKSPACE {
            return false;
        }
        let Some(unkeyed) = self.by_workspace.remove(POP_WORKSPACE) else { return false };
        self.by_workspace.entry(workspace.to_string()).or_insert(unkeyed);
        self.version = Self::VERSION;
        true
    }
}

/// Where each saved pop-out reopens: its own saved geometry, put back on a visible screen by [`place_pop`] (one
/// that has no position cascades from `anchor`). Entries without an app or view are skipped, and no more than
/// [`MAX_POP_WINDOWS`] come back.
pub fn plan_restore(saved: &[OpenPop], anchor: Option<(f64, f64)>, monitors: &[MonitorRect]) -> Vec<(OpenPop, WindowState)> {
    let mut out: Vec<(OpenPop, WindowState)> = Vec::new();
    for pop in saved.iter().filter(|p| !p.app_id.trim().is_empty() && !p.view_id.trim().is_empty()).take(MAX_POP_WINDOWS) {
        let placed = place_pop(Some(pop.geometry), anchor, out.len(), monitors);
        out.push((pop.clone(), placed));
    }
    out
}

/// Where a new pop-out window goes: its remembered size and position when they still fit on a screen, else
/// the default size cascaded from `anchor` (the main window's position) by the number of pop-outs `open`
/// already. The result is always fully on one screen when it can be (a window larger than the screen is
/// shrunk to it). With no monitor information the position is left to the system.
pub fn place_pop(saved: Option<WindowState>, anchor: Option<(f64, f64)>, open: usize, monitors: &[MonitorRect]) -> WindowState {
    let min = (POP_MIN_WIDTH, POP_MIN_HEIGHT);
    let default = (POP_DEFAULT_WIDTH, POP_DEFAULT_HEIGHT);
    let remembered_pos = saved.is_some_and(|s| s.x.is_some() && s.y.is_some());
    let base = saved.unwrap_or(WindowState { width: default.0, height: default.1, x: None, y: None, maximized: false, fullscreen: false, environment: None });
    let mut s = base.sanitized_with(monitors, min, default);
    if monitors.is_empty() {
        return s;
    }
    if !remembered_pos || s.x.is_none() {
        let step = CASCADE * (open as f64 + 1.0);
        let (ax, ay) = anchor.unwrap_or((monitors[0].0 + 80.0, monitors[0].1 + 60.0));
        s.x = Some(ax + step);
        s.y = Some(ay + step);
    }
    let (x, y) = (s.x.unwrap_or(0.0), s.y.unwrap_or(0.0));
    // The monitor holding the window's centre (else the first one).
    let (cx, cy) = (x + s.width / 2.0, y + s.height / 2.0);
    let &(mx, my, mw, mh) = monitors.iter().find(|&&(mx, my, mw, mh)| cx >= mx && cx < mx + mw && cy >= my && cy < my + mh).unwrap_or(&monitors[0]);
    s.width = s.width.min(mw).max(min.0.min(mw));
    s.height = s.height.min(mh).max(min.1.min(mh));
    s.x = Some(x.clamp(mx, (mx + mw - s.width).max(mx)));
    s.y = Some(y.clamp(my, (my + mh - s.height).max(my)));
    s
}

/// Window tiling presets triggered from the Global Palette or Window menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TileOp {
    Left,
    Right,
    Top,
    Bottom,
    Maximize,
    Center,
    NextScreen,
}

/// Compute a target logical `(x, y, w, h)` for tiling a window inside `work_area` `(wx, wy, ww, wh)`.
pub fn tile_rect(op: TileOp, current: (f64, f64, f64, f64), work_area: MonitorRect) -> (f64, f64, f64, f64) {
    let (wx, wy, ww, wh) = work_area;
    let (_, _, cw, ch) = current;
    match op {
        TileOp::Left => (wx, wy, (ww / 2.0).floor(), wh),
        TileOp::Right => {
            let half = (ww / 2.0).floor();
            (wx + ww - half, wy, half, wh)
        }
        TileOp::Top => (wx, wy, ww, (wh / 2.0).floor()),
        TileOp::Bottom => {
            let half = (wh / 2.0).floor();
            (wx, wy + wh - half, ww, half)
        }
        TileOp::Maximize => (wx, wy, ww, wh),
        TileOp::Center | TileOp::NextScreen => {
            let w = cw.clamp(420.0_f64.min(ww), ww);
            let h = ch.clamp(320.0_f64.min(wh), wh);
            (wx + ((ww - w) / 2.0).round(), wy + ((wh - h) / 2.0).round(), w, h)
        }
    }
}

/// Position a floating command palette horizontally centered in the upper third of `monitor`.
pub fn palette_rect(monitor: MonitorRect, width: f64, height: f64) -> (f64, f64, f64, f64) {
    let (mx, my, mw, mh) = monitor;
    let w = width.min((mw - 24.0).max(0.0)).max(320.0_f64.min(mw));
    let h = height.min((mh - 32.0).max(0.0)).max(260.0_f64.min(mh));
    let x = mx + ((mw - w) / 2.0).round();
    let y = (my + (mh * 0.16).round()).clamp(my + 16.0, (my + mh - h - 16.0).max(my + 16.0));
    (x, y, w, h)
}

/// Position a menu bar popover below `anchor` `(ax, ay, aw, ah)`, clamped within `work_area`.
pub fn popover_rect(anchor: (f64, f64, f64, f64), work_area: MonitorRect, width: f64, height: f64) -> (f64, f64, f64, f64) {
    let (ax, ay, aw, ah) = anchor;
    let (wx, wy, ww, wh) = work_area;
    let w = width.min((ww - 16.0).max(0.0)).max(240.0_f64.min(ww));
    let h = height.min((wh - 16.0).max(0.0)).max(200.0_f64.min(wh));
    let cx = ax + aw / 2.0 - w / 2.0;
    let x = cx.clamp(wx + 8.0, (wx + ww - w - 8.0).max(wx + 8.0));
    let below = ay + ah + 6.0;
    let y = below.clamp(wy + 4.0, (wy + wh - h - 8.0).max(wy + 4.0));
    (x.round(), y.round(), w, h)
}

/// The point the menu bar window comes out of: how far along its edge, in points from its left, and whether that is its lower edge (an
/// icon under the window, in a taskbar at the bottom of the screen). `anchor` as for [`popover_rect`], which gave `rect`.
pub fn popover_origin(anchor: (f64, f64, f64, f64), rect: (f64, f64, f64, f64)) -> (f64, bool) {
    let ((ax, ay, aw, ah), (x, y, w, h)) = (anchor, rect);
    // Not in the round corner.
    let along = (ax + aw / 2.0 - x).clamp(24.0_f64.min(w / 2.0), (w - 24.0).max(w / 2.0));
    (along.round(), ay + ah / 2.0 > y + h / 2.0)
}

/// Where a menu bar popover hangs when there is no icon to hang from (opened by its key with the icon hidden or absent): the
/// corner of `work_area` where `os` keeps its icons. A point, for [`popover_rect`] to clamp inside the screen.
pub fn corner_anchor(work_area: MonitorRect, os: mini_host::os::Os) -> (f64, f64, f64, f64) {
    let (x, y, w, h) = work_area;
    (x + w, if os.is_windows() { y + h } else { y }, 0.0, 0.0)
}

/// A window of `size` the person left with its top left at `at`: there, moved up only as far as its height needs. `None` when none of
/// the screens' `work_areas` holds the middle of its head any more, so it cannot be reached there.
pub fn kept_rect(at: (f64, f64), (w, h): (f64, f64), work_areas: &[MonitorRect]) -> Option<(f64, f64, f64, f64)> {
    let (cx, cy) = (at.0 + w / 2.0, at.1 + 20.0);
    let &(_, wy, _, wh) = work_areas.iter().find(|(wx, wy, ww, wh)| cx >= *wx && cx < wx + ww && cy >= *wy && cy < wy + wh)?;
    Some((at.0.round(), at.1.min(wy + wh - h - 8.0).max(wy).round(), w, h))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Windows: the icon is in the taskbar at the bottom of a 1920 x 1080 screen, and what is left above it is 1032 high.
    #[test]
    fn the_popover_stays_above_a_taskbar_at_the_bottom() {
        let icon = (1700.0, 1040.0, 24.0, 40.0);
        let (x, y, w, h) = popover_rect(icon, (0.0, 0.0, 1920.0, 1032.0), 360.0, 480.0);
        assert!(y + h <= 1032.0, "it would cover the icon that was pressed: {y} + {h}");
        assert!(x + w <= 1920.0 && x > 1400.0, "near the icon: {x}");
    }

    #[test]
    fn a_kept_window_comes_back_where_it_was_left_while_that_screen_is_there() {
        let screens: [MonitorRect; 2] = [(0.0, 25.0, 1440.0, 875.0), (1440.0, 0.0, 1920.0, 1080.0)];
        assert_eq!(kept_rect((200.0, 100.0), (360.0, 380.0), &screens), Some((200.0, 100.0, 360.0, 380.0)));
        assert_eq!(kept_rect((200.0, 700.0), (360.0, 380.0), &screens), Some((200.0, 512.0, 360.0, 380.0)), "a taller view moves up to fit");
        assert_eq!(kept_rect((2000.0, 700.0), (360.0, 380.0), &screens), Some((2000.0, 692.0, 360.0, 380.0)), "on the second screen");
        assert_eq!(kept_rect((2000.0, 700.0), (360.0, 380.0), &screens[..1]), None, "that screen was unplugged");
        assert_eq!(kept_rect((-300.0, 100.0), (360.0, 380.0), &screens), None);
    }

    #[test]
    fn the_popover_comes_out_of_its_icon_whichever_edge_that_is_on() {
        let mac: MonitorRect = (0.0, 25.0, 1440.0, 875.0);
        let icon = (900.0, 0.0, 24.0, 24.0);
        assert_eq!(popover_origin(icon, popover_rect(icon, mac, 360.0, 380.0)), (180.0, false), "in the middle of the upper edge");
        let last = (1410.0, 0.0, 24.0, 24.0);
        assert_eq!(popover_origin(last, popover_rect(last, mac, 360.0, 380.0)), (336.0, false), "at the edge of the screen, clear of the corner");
        let taskbar = (1300.0, 1045.0, 24.0, 24.0);
        assert_eq!(popover_origin(taskbar, popover_rect(taskbar, (0.0, 0.0, 1920.0, 1040.0), 360.0, 380.0)), (180.0, true), "out of the taskbar");
    }

    #[test]
    fn with_no_icon_the_popover_opens_in_the_corner_the_icons_live_in() {
        use mini_host::os::Os;
        let wa: MonitorRect = (100.0, 25.0, 1440.0, 875.0);
        for os in [Os::Mac, Os::Linux] {
            assert_eq!(popover_rect(corner_anchor(wa, os), wa, 360.0, 380.0), (1172.0, 31.0, 360.0, 380.0), "{os:?}: top right");
        }
        assert_eq!(popover_rect(corner_anchor(wa, Os::Windows), wa, 360.0, 380.0), (1172.0, 512.0, 360.0, 380.0), "bottom right");
    }

    #[test]
    fn the_ground_round_trips_and_only_plain_hex_is_taken() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Ground::load(dir.path()), None);
        Ground { rgb: [235, 235, 234], dark: false, edge: None }.save_with(dir.path(), &Saver::inline());
        assert_eq!(Ground::load(dir.path()), Some(Ground { rgb: [235, 235, 234], dark: false, edge: None }));
        assert_eq!(Ground::parse_hex("#131314"), Some([19, 19, 20]));
        for bad in ["131314", "#13131", "#13131g", "rgb(1,2,3)", "#1313141"] {
            assert_eq!(Ground::parse_hex(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_backdrop_is_opt_in_and_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Backdrop::load(dir.path()), Backdrop::None);
        Backdrop::Mica.save_with(dir.path(), &Saver::inline());
        assert_eq!(Backdrop::load(dir.path()), Backdrop::Mica);
        assert_eq!(std::fs::read_to_string(Backdrop::path(dir.path())).unwrap(), "\"mica\"");
        std::fs::write(Backdrop::path(dir.path()), "\"sparkles\"").unwrap();
        assert_eq!(Backdrop::load(dir.path()), Backdrop::None);
        assert_eq!(Backdrop::parse("none"), Some(Backdrop::None));
        assert_eq!(Backdrop::parse(" Mica "), Some(Backdrop::Mica));
        assert_eq!(Backdrop::parse("ACRYLIC"), Some(Backdrop::Acrylic));
        for bad in ["", "sparkles", "tabbed"] {
            assert_eq!(Backdrop::parse(bad), None, "{bad}");
        }
        for b in [Backdrop::None, Backdrop::Mica, Backdrop::Acrylic] {
            assert_eq!(Backdrop::parse(b.name()), Some(b));
        }
    }

    #[test]
    fn the_backdrop_state_script_names_every_part() {
        assert_eq!(
            Backdrop::state_script(Backdrop::Mica, Backdrop::Mica, Backdrop::None, None),
            r#"window.__MINI_SHELL__ && window.__MINI_SHELL__.backdrop && window.__MINI_SHELL__.backdrop({"saved":"mica","wanted":"mica","active":"none","override":null})"#
        );
        assert!(Backdrop::state_script(Backdrop::None, Backdrop::Acrylic, Backdrop::Acrylic, Some(Backdrop::Acrylic)).ends_with(r#"{"saved":"none","wanted":"acrylic","active":"acrylic","override":"acrylic"})"#));
    }

    const SCREEN: MonitorRect = (0.0, 0.0, 1920.0, 1080.0);

    #[test]
    fn saver_writes_off_thread_keeps_the_newest_and_flushes() {
        let dir = tempfile::tempdir().unwrap();
        let saver = Saver::spawn();
        for x in 0..20 {
            WindowState { x: Some(f64::from(x)), ..WindowState::default() }.save_with(dir.path(), &saver);
        }
        saver.flush(std::time::Duration::from_secs(5));
        assert_eq!(WindowState::load(dir.path()).x, Some(19.0));
        assert!(!WindowState::path(dir.path()).with_extension("json.tmp").exists());
        // A saver without a thread writes before it returns.
        WindowState { x: Some(7.0), ..WindowState::default() }.save_with(dir.path(), &Saver::inline());
        assert_eq!(WindowState::load(dir.path()).x, Some(7.0));
    }

    fn open_pop(app: &str, x: Option<f64>, y: Option<f64>) -> OpenPop {
        OpenPop {
            app_id: app.into(),
            view_id: "main".into(),
            params: Some(serde_json::json!({ "note": "n_1" })),
            title: "Notes".into(),
            geometry: WindowState { width: 700.0, height: 500.0, x, y, maximized: false, fullscreen: false, environment: None },
        }
    }

    #[test]
    fn the_environment_round_trips_and_old_files_load_as_local() {
        let dir = tempfile::tempdir().unwrap();
        let env = EnvironmentId::new("env_0123456789ab");
        let mut o = OpenPops::default();
        let pop = open_pop("notes", Some(10.0), Some(20.0));
        o.set(POP_WORKSPACE, vec![OpenPop { geometry: WindowState { environment: env, ..pop.geometry }, ..pop }]);
        o.save(dir.path());
        assert_eq!(OpenPops::load(dir.path()).get(POP_WORKSPACE)[0].geometry.environment.map(|e| e.as_str().to_string()).as_deref(), Some("env_0123456789ab"));
        let written = std::fs::read_to_string(OpenPops::path(dir.path())).unwrap();
        assert_eq!(written.matches("env_0123456789ab").count(), 1, "{written}");

        // a windows-open.json written by commit 0c8b3224 (the environment beside the geometry) still loads
        let first = r#"{"version":1,"by_workspace":{"":[{"app_id":"notes","view_id":"main","title":"Notes","geometry":{"width":700.0,"height":500.0},"environment":"env_0123456789ab"},{"app_id":"notes","view_id":"main","title":"Notes","geometry":{"width":700.0,"height":500.0},"environment":"a/b"}]}}"#;
        std::fs::write(OpenPops::path(dir.path()), first).unwrap();
        let pops = OpenPops::load(dir.path());
        assert_eq!(pops.get(POP_WORKSPACE).iter().map(|p| p.geometry.environment).collect::<Vec<_>>(), vec![env, None]);

        let main = WindowState { environment: env, ..WindowState::default() };
        main.save(dir.path());
        assert_eq!(WindowState::load(dir.path()).environment, env);
        assert_eq!(WindowState::load(dir.path()).sanitized(&[SCREEN]).environment, env);

        // a windows-open.json written before environments existed: every pop-out is local
        let old = r#"{"version":1,"by_workspace":{"":[{"app_id":"notes","view_id":"main","title":"Notes","geometry":{"width":700.0,"height":500.0}}]}}"#;
        std::fs::write(OpenPops::path(dir.path()), old).unwrap();
        let pops = OpenPops::load(dir.path());
        assert_eq!(pops.get(POP_WORKSPACE).len(), 1);
        assert_eq!(pops.get(POP_WORKSPACE)[0].geometry.environment, None);
        // and a window.json without the field, or with a local or malformed id, is local
        for body in [r#"{"width":1200.0,"height":800.0}"#, r#"{"width":1200.0,"height":800.0,"environment":"local"}"#, r#"{"width":1200.0,"height":800.0,"environment":"a/b"}"#, r#"{"width":1200.0,"height":800.0,"environment":7}"#] {
            std::fs::write(WindowState::path(dir.path()), body).unwrap();
            let s = WindowState::load(dir.path());
            assert_eq!((s.width, s.environment), (1200.0, None), "{body}");
        }
        assert_eq!(serde_json::to_value(WindowState::default()).unwrap().get("environment"), None);
        assert_eq!(EnvironmentId::remote("local"), None);
        assert_eq!(EnvironmentId::new(&"a".repeat(crate::ipc::MAX_ENVIRONMENT_ID + 1)), None);
    }

    #[test]
    fn open_pops_round_trip_with_params_and_geometry() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(OpenPops::load(dir.path()), OpenPops::default());
        let mut o = OpenPops::default();
        let set = vec![open_pop("dev.mini.notes", Some(10.0), Some(20.0)), open_pop("dev.mini.browser", None, None)];
        assert!(o.set(POP_WORKSPACE, set.clone()));
        assert!(!o.set(POP_WORKSPACE, set.clone()), "an identical set is not a change");
        o.save(dir.path());
        let back = OpenPops::load(dir.path());
        assert_eq!(back, o);
        assert_eq!(back.version, 1);
        assert_eq!(back.get(POP_WORKSPACE), set.as_slice());
        assert!(back.get("other").is_empty());
        assert!(!dir.path().join("windows-open.json.tmp").exists());
        // closing the last one drops the workspace key
        let mut o = back;
        assert!(o.set(POP_WORKSPACE, vec![]));
        assert!(o.by_workspace.is_empty());
    }

    #[test]
    fn open_pops_cap_the_count() {
        let mut o = OpenPops::default();
        let many: Vec<OpenPop> = (0..MAX_POP_WINDOWS + 5).map(|i| open_pop(&format!("a{i}"), None, None)).collect();
        o.set("ws", many);
        assert_eq!(o.get("ws").len(), MAX_POP_WINDOWS);
    }

    #[test]
    fn open_pops_keep_each_workspaces_set_apart() {
        let mut o = OpenPops::default();
        o.set("local:a", vec![open_pop("dev.mini.editor", None, None)]);
        o.set("local:b", vec![open_pop("dev.mini.terminal", None, None), open_pop("dev.mini.browser", None, None)]);
        // B's windows closing (on a switch away the set is frozen, but an explicit close empties it) leaves A's alone.
        o.set("local:b", vec![]);
        assert_eq!(o.get("local:a").len(), 1);
        assert_eq!(o.get("local:a")[0].app_id, "dev.mini.editor");
        assert!(o.get("local:b").is_empty());
        assert!(!o.by_workspace.contains_key("local:b"), "an empty set drops the key");
    }

    #[test]
    fn unkeyed_set_goes_to_the_first_real_workspace_once() {
        let mut o = OpenPops::default();
        o.set(POP_WORKSPACE, vec![open_pop("dev.mini.editor", None, None)]);
        assert!(!o.adopt_unkeyed(POP_WORKSPACE), "the unkeyed set is not adopted by itself");
        assert!(o.adopt_unkeyed("local:a"));
        assert_eq!(o.get("local:a").len(), 1);
        assert!(o.get(POP_WORKSPACE).is_empty());
        assert!(!o.adopt_unkeyed("local:b"), "nothing left to adopt");
        assert!(o.get("local:b").is_empty());

        // A workspace with its own set keeps it; the stale unkeyed one is dropped.
        o.set(POP_WORKSPACE, vec![open_pop("dev.mini.terminal", None, None)]);
        assert!(o.adopt_unkeyed("local:a"));
        assert_eq!(o.get("local:a")[0].app_id, "dev.mini.editor");
        assert!(o.get(POP_WORKSPACE).is_empty());
    }

    #[test]
    fn context_changed_payload_names_the_workspace() {
        let map = |v: serde_json::Value| v.as_object().cloned().unwrap();
        assert_eq!(changed_workspace(&map(serde_json::json!({"context": {"workspace": "local:ws_1", "org": null}}))).as_deref(), Some("local:ws_1"));
        assert_eq!(changed_workspace(&map(serde_json::json!({"context": {"workspace": "  "}}))), None);
        assert_eq!(changed_workspace(&map(serde_json::json!({"context": {"workspace": 5}}))), None);
        assert_eq!(changed_workspace(&map(serde_json::json!({"workspace": "local:x"}))), None);
    }

    #[test]
    fn open_pops_tolerate_old_and_garbage_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = OpenPops::path(dir.path());
        for body in [&b""[..], b"[1,2", b"null", b"[]", b"{\"by_workspace\":5}", b"{\"by_workspace\":{\"\":[{\"app_id\":1}]}}", b"\xff\xfe"] {
            std::fs::write(&path, body).unwrap();
            assert_eq!(OpenPops::load(dir.path()), OpenPops::default(), "{body:?}");
        }
        // an old file without a version, with unknown fields and optional entry fields missing
        std::fs::write(&path, br#"{"by_workspace":{"":[{"app_id":"a","view_id":"v","geometry":{"width":640,"height":480},"future":1}]},"extra":true}"#).unwrap();
        let o = OpenPops::load(dir.path());
        let p = &o.get("")[0];
        assert_eq!((p.app_id.as_str(), p.view_id.as_str(), p.params.as_ref(), p.title.as_str()), ("a", "v", None, ""));
        assert_eq!((p.geometry.width, p.geometry.x, p.geometry.maximized), (640.0, None, false));
        assert_eq!(o.version, 0);
    }

    #[test]
    fn disabled_restore_skips_saved_popouts() {
        let mut pops = OpenPops::default();
        pops.set("work", vec![open_pop("editor", None, None)]);
        assert!(pops.for_restore("work", false).is_empty());
        assert_eq!(pops.for_restore("work", true).len(), 1);
    }

    #[test]
    fn restore_keeps_each_windows_own_geometry() {
        let saved = vec![open_pop("a", Some(100.0), Some(120.0)), open_pop("b", Some(900.0), Some(300.0))];
        let plan = plan_restore(&saved, None, &[SCREEN]);
        assert_eq!(plan.len(), 2);
        assert_eq!((plan[0].1.x, plan[0].1.y, plan[0].1.width), (Some(100.0), Some(120.0), 700.0));
        assert_eq!((plan[1].1.x, plan[1].1.y), (Some(900.0), Some(300.0)));
        assert_eq!(plan[1].0.params, saved[1].params);
    }

    #[test]
    fn restore_clamps_an_unplugged_monitor_onto_a_visible_one() {
        // saved on a second screen to the right that is gone now
        let saved = vec![open_pop("a", Some(2500.0), Some(200.0)), open_pop("b", Some(-1500.0), Some(-400.0)), open_pop("c", Some(1800.0), Some(1000.0))];
        for (_, g) in plan_restore(&saved, None, &[SCREEN]) {
            let (x, y) = (g.x.unwrap(), g.y.unwrap());
            assert!(x >= 0.0 && x + g.width <= 1920.0, "x {x} w {}", g.width);
            assert!(y >= 0.0 && y + g.height <= 1080.0, "y {y} h {}", g.height);
        }
        // the second screen is still there: the window stays on it
        let two = [SCREEN, (1920.0, 0.0, 1920.0, 1080.0)];
        let plan = plan_restore(&saved[..1], None, &two);
        assert_eq!(plan[0].1.x, Some(2500.0));
    }

    #[test]
    fn restore_skips_invalid_entries_and_caps() {
        let mut bad = open_pop("", None, None);
        bad.app_id = "  ".into();
        let mut saved = vec![bad, open_pop("ok", None, None)];
        saved.extend((0..MAX_POP_WINDOWS + 3).map(|i| open_pop(&format!("a{i}"), None, None)));
        let plan = plan_restore(&saved, Some((50.0, 50.0)), &[SCREEN]);
        assert_eq!(plan.len(), MAX_POP_WINDOWS);
        assert_eq!(plan[0].0.app_id, "ok");
        // windows with no position cascade instead of stacking exactly
        assert_ne!(plan[0].1.x, plan[1].1.x);
    }

    #[test]
    fn round_trips_through_the_profile_dir() {
        let dir = tempfile::tempdir().unwrap();
        let s = WindowState { width: 1400.0, height: 900.0, x: Some(40.0), y: Some(30.0), maximized: true, fullscreen: false, environment: None };
        s.save(dir.path());
        assert_eq!(WindowState::load(dir.path()), s);
        assert!(dir.path().join("window.json").exists());
        assert!(!dir.path().join("window.json.tmp").exists());
    }

    #[test]
    fn missing_or_broken_files_give_defaults() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(WindowState::load(dir.path()), WindowState::default());
        std::fs::write(dir.path().join("window.json"), b"{ not json").unwrap();
        assert_eq!(WindowState::load(dir.path()), WindowState::default());
        std::fs::write(dir.path().join("window.json"), br#"{"width": 1000, "height": 700}"#).unwrap();
        let s = WindowState::load(dir.path());
        assert_eq!((s.width, s.height, s.x, s.maximized), (1000.0, 700.0, None, false));
    }

    #[test]
    fn sizes_respect_the_minimum() {
        let s = WindowState { width: 300.0, height: 100.0, x: None, y: None, maximized: false, fullscreen: false, environment: None }.sanitized(&[SCREEN]);
        assert_eq!((s.width, s.height), (MIN_WIDTH, MIN_HEIGHT));
        let s = WindowState { width: f64::NAN, height: 1e9, x: None, y: None, maximized: false, fullscreen: false, environment: None }.sanitized(&[SCREEN]);
        assert_eq!((s.width, s.height), (DEFAULT_WIDTH, 16_000.0));
    }

    #[test]
    fn saved_positions_clamp_to_current_monitors() {
        let on = WindowState { width: 1200.0, height: 800.0, x: Some(100.0), y: Some(50.0), maximized: false, fullscreen: false, environment: None };
        assert_eq!(on.sanitized(&[SCREEN]).x, Some(100.0));
        // the monitor it was on is gone
        let off = WindowState { x: Some(4000.0), ..on };
        assert_eq!(off.sanitized(&[SCREEN]).x, Some(720.0));
        // title bar above the screen is pulled back to the display
        let above = WindowState { y: Some(-500.0), ..on };
        assert_eq!(above.sanitized(&[SCREEN]).y, Some(0.0));
        // second monitor to the left is fine when it exists
        let left = WindowState { x: Some(-1800.0), ..on };
        assert_eq!(left.sanitized(&[SCREEN, (-1920.0, 0.0, 1920.0, 1080.0)]).x, Some(-1800.0));
        assert_eq!(left.sanitized(&[SCREEN]).x, Some(0.0));
        // half a position is no position
        let half = WindowState { y: None, ..on };
        assert_eq!(half.sanitized(&[SCREEN]).x, None);
    }

    #[test]
    fn degenerate_monitors_and_oversized_windows_are_sanitized() {
        let saved = WindowState { width: 8_000.0, height: 5_000.0, x: Some(900.0), y: Some(700.0), maximized: false, fullscreen: false, environment: None };
        let s = saved.sanitized(&[(f64::NAN, 0.0, 100.0, 100.0), (0.0, 0.0, 800.0, 600.0)]);
        assert_eq!((s.width, s.height, s.x, s.y), (800.0, 600.0, Some(0.0), Some(0.0)));
        let no_screens = saved.sanitized(&[(0.0, 0.0, 0.0, 100.0)]);
        assert_eq!((no_screens.x, no_screens.y), (None, None));
    }

    #[test]
    fn the_strip_has_its_own_minimum_and_the_full_stage_comes_back() {
        assert_eq!(strip_width(Some(300.0), MIN_WIDTH), 300.0);
        assert_eq!(strip_width(None, MIN_WIDTH), STRIP_DEFAULT_WIDTH);
        assert_eq!(strip_width(Some(50.0), MIN_WIDTH), STRIP_MIN_WIDTH, "the strip minimum is 200, not the full stage's");
        assert_eq!(strip_width(Some(5000.0), MIN_WIDTH), MIN_WIDTH, "wider than the full-stage minimum is no strip");
        assert_eq!(strip_width(Some(f64::NAN), MIN_WIDTH), STRIP_DEFAULT_WIDTH);
        assert_eq!(strip_width(Some(600.0), POP_MIN_WIDTH), POP_MIN_WIDTH);
        // back to the full stage: the width saved on the way in, never under the full-stage minimum
        assert_eq!(full_stage_width(Some(1400.0), 300.0, MIN_WIDTH, Some(1920.0)), 1400.0);
        assert_eq!(full_stage_width(None, 300.0, MIN_WIDTH, Some(1920.0)), MIN_WIDTH, "nothing saved: at least usable");
        assert_eq!(full_stage_width(None, 1200.0, MIN_WIDTH, None), 1200.0, "already full: unchanged");
        assert_eq!(full_stage_width(Some(700.0), 300.0, MIN_WIDTH, None), MIN_WIDTH);
        assert_eq!(full_stage_width(Some(3000.0), 300.0, MIN_WIDTH, Some(1920.0)), 1920.0, "the screen got smaller");
        assert_eq!(full_stage_width(Some(1400.0), 300.0, MIN_WIDTH, Some(700.0)), 700.0, "a screen narrower than the minimum");
        assert_eq!(full_stage_width(Some(f64::NAN), f64::NAN, MIN_WIDTH, None), MIN_WIDTH);
    }

    #[test]
    fn growing_stops_at_the_edge_of_the_screen() {
        assert_eq!(grown_width(100.0, 500.0, 420.0, Some(SCREEN)), 920.0);
        assert_eq!(grown_width(1200.0, 500.0, 420.0, Some(SCREEN)), 720.0, "clamped to the screen's right edge");
        assert_eq!(grown_width(1500.0, 500.0, 420.0, Some(SCREEN)), 500.0, "already past the edge: never shrinks");
        assert_eq!(grown_width(-1800.0, 500.0, 420.0, Some((-1920.0, 0.0, 1920.0, 1080.0))), 920.0, "a screen to the left");
        assert_eq!(grown_width(100.0, 500.0, 420.0, None), 920.0, "no monitor information");
        assert_eq!(grown_width(100.0, 500.0, 0.0, Some(SCREEN)), 500.0);
        assert_eq!(grown_width(100.0, 500.0, f64::NAN, Some(SCREEN)), 500.0);
        assert_eq!(grown_width(100.0, 500.0, -50.0, Some(SCREEN)), 500.0);
    }

    #[test]
    fn pop_states_round_trip_and_stay_small() {
        let dir = tempfile::tempdir().unwrap();
        assert!(PopStates::load(dir.path()).is_empty());
        let mut p = PopStates::default();
        let s = WindowState { width: 700.0, height: 500.0, x: Some(10.0), y: Some(20.0), maximized: false, fullscreen: false, environment: None };
        p.set(&pop_key("dev.mini.notes", "main"), s);
        p.save(dir.path());
        assert_eq!(PopStates::load(dir.path()).get("dev.mini.notes/main"), Some(s));
        assert!(!dir.path().join("windows.json.tmp").exists());
        assert!(PopStates::load(dir.path()).get("dev.mini.browser/main").is_none());
        std::fs::write(dir.path().join("windows.json"), b"[1,2").unwrap();
        assert!(PopStates::load(dir.path()).is_empty());
        for i in 0..(MAX_REMEMBERED + 20) {
            p.set(&format!("a{i}/v"), s);
        }
        assert_eq!(p.len(), MAX_REMEMBERED);
        // a known key can still be updated when the file is full
        let t = WindowState { width: 800.0, ..s };
        p.set("dev.mini.notes/main", t);
        assert_eq!(p.get("dev.mini.notes/main"), Some(t));
    }

    #[test]
    fn a_new_pop_out_cascades_from_the_main_window_and_stays_on_screen() {
        let w = place_pop(None, Some((100.0, 80.0)), 0, &[SCREEN]);
        assert_eq!((w.width, w.height), (POP_DEFAULT_WIDTH, POP_DEFAULT_HEIGHT));
        assert_eq!((w.x, w.y), (Some(128.0), Some(108.0)));
        let second = place_pop(None, Some((100.0, 80.0)), 1, &[SCREEN]);
        assert_eq!((second.x, second.y), (Some(156.0), Some(136.0)));
        // near the bottom right: pushed back so the whole window is visible
        let low = place_pop(None, Some((1800.0, 1000.0)), 0, &[SCREEN]);
        assert_eq!((low.x, low.y), (Some(1920.0 - POP_DEFAULT_WIDTH), Some(1080.0 - POP_DEFAULT_HEIGHT)));
        // a small screen shrinks the window to it
        let small = place_pop(None, None, 0, &[(0.0, 0.0, 800.0, 600.0)]);
        assert_eq!((small.width, small.height, small.x, small.y), (800.0, 600.0, Some(0.0), Some(0.0)));
        // no monitor information: size only
        let blind = place_pop(None, Some((5.0, 5.0)), 0, &[]);
        assert_eq!((blind.x, blind.y), (None, None));
    }

    #[test]
    fn a_remembered_pop_out_comes_back_where_it_was_unless_that_is_gone() {
        let saved = WindowState { width: 640.0, height: 480.0, x: Some(300.0), y: Some(200.0), maximized: false, fullscreen: false, environment: None };
        let w = place_pop(Some(saved), Some((0.0, 0.0)), 3, &[SCREEN]);
        assert_eq!((w.width, w.height, w.x, w.y), (640.0, 480.0, Some(300.0), Some(200.0)));
        // its monitor was unplugged: keep the window on the remaining display
        let far = WindowState { x: Some(5000.0), ..saved };
        let w = place_pop(Some(far), Some((100.0, 100.0)), 0, &[SCREEN]);
        assert_eq!((w.width, w.height, w.x, w.y), (640.0, 480.0, Some(1280.0), Some(200.0)));
        // partly off the screen: pulled in
        let edge = WindowState { x: Some(1700.0), y: Some(900.0), ..saved };
        let w = place_pop(Some(edge), None, 0, &[SCREEN]);
        assert_eq!((w.x, w.y), (Some(1920.0 - 640.0), Some(1080.0 - 480.0)));
        // tiny or absurd sizes are clamped
        let tiny = WindowState { width: 10.0, height: 10.0, ..saved };
        let w = place_pop(Some(tiny), None, 0, &[SCREEN]);
        assert_eq!((w.width, w.height), (POP_MIN_WIDTH, POP_MIN_HEIGHT));
        // second monitor to the left is respected
        let left = WindowState { x: Some(-1500.0), y: Some(100.0), ..saved };
        let w = place_pop(Some(left), None, 0, &[SCREEN, (-1920.0, 0.0, 1920.0, 1080.0)]);
        assert_eq!(w.x, Some(-1500.0));
    }

    #[test]
    fn tile_palette_and_popover_rects_fit_within_work_area() {
        let wa: MonitorRect = (0.0, 25.0, 1440.0, 875.0);
        assert_eq!(tile_rect(TileOp::Left, (100.0, 100.0, 900.0, 700.0), wa), (0.0, 25.0, 720.0, 875.0));
        assert_eq!(tile_rect(TileOp::Right, (100.0, 100.0, 900.0, 700.0), wa), (720.0, 25.0, 720.0, 875.0));
        assert_eq!(tile_rect(TileOp::Top, (100.0, 100.0, 900.0, 700.0), wa), (0.0, 25.0, 1440.0, 437.0));
        assert_eq!(tile_rect(TileOp::Bottom, (100.0, 100.0, 900.0, 700.0), wa), (0.0, 463.0, 1440.0, 437.0));
        assert_eq!(tile_rect(TileOp::Maximize, (100.0, 100.0, 900.0, 700.0), wa), wa);
        assert_eq!(tile_rect(TileOp::Center, (0.0, 0.0, 800.0, 600.0), wa), (320.0, 163.0, 800.0, 600.0));

        let (px, py, pw, ph) = palette_rect(wa, 680.0, 460.0);
        assert_eq!((pw, ph), (680.0, 460.0));
        assert_eq!(px, 380.0);
        assert!(py >= 25.0 + 16.0 && py + ph <= 25.0 + 875.0);

        let (mx, my, mw, mh) = popover_rect((1380.0, 0.0, 24.0, 24.0), wa, 320.0, 380.0);
        assert_eq!((mw, mh), (320.0, 380.0));
        assert_eq!(mx, 1440.0 - 320.0 - 8.0, "clamped to right edge of work area");
        assert_eq!(my, 30.0, "positioned just below tray click rect");
    }

    #[test]
    fn fullscreen_loads_false_from_an_old_file_and_round_trips() {
        let old: WindowState = serde_json::from_str(r#"{"width":1000.0,"height":700.0,"x":10.0,"y":20.0,"maximized":true}"#).unwrap();
        assert!(!old.fullscreen && old.maximized);
        let s = WindowState { width: 1000.0, height: 700.0, x: Some(10.0), y: Some(20.0), maximized: false, fullscreen: true, environment: None };
        let back: WindowState = serde_json::from_str(&serde_json::to_string(&s).unwrap()).unwrap();
        assert_eq!(back, s);
    }

    #[test]
    fn fullscreen_keeps_the_frame_from_before_it_through_sanitizing() {
        let s = WindowState { width: 1100.0, height: 750.0, x: Some(50.0), y: Some(40.0), maximized: false, fullscreen: true, environment: None }.sanitized(&[SCREEN]);
        assert!(s.fullscreen);
        assert_eq!((s.width, s.height, s.x, s.y), (1100.0, 750.0, Some(50.0), Some(40.0)));
    }

    #[test]
    fn reveal_waits_for_the_page_or_the_timeout() {
        use std::time::{Duration, Instant};
        let t0 = Instant::now();
        let r = Reveal::new(t0, &WindowState::default());
        assert_eq!(r.cause(false, t0), None);
        assert_eq!(r.cause(false, t0 + FIRST_PAINT_TIMEOUT - Duration::from_millis(1)), None);
        assert_eq!(r.cause(true, t0), Some(RevealCause::FirstPaint));
        assert_eq!(r.cause(false, t0 + FIRST_PAINT_TIMEOUT), Some(RevealCause::Timeout));
        assert_eq!(r.cause(true, t0 + FIRST_PAINT_TIMEOUT), Some(RevealCause::FirstPaint));
        assert_ne!(RevealCause::FirstPaint.milestone(), RevealCause::Timeout.milestone());
        assert_eq!(r.deadline(), t0 + FIRST_PAINT_TIMEOUT);
        assert!(!r.fullscreen());
    }

    #[test]
    fn reveal_enters_fullscreen_only_where_it_is_restored() {
        let saved = WindowState { fullscreen: true, ..WindowState::default() };
        let r = Reveal::new(std::time::Instant::now(), &saved);
        assert_eq!(r.fullscreen(), cfg!(target_os = "macos"));
        assert_eq!(restores_fullscreen(&saved), cfg!(target_os = "macos"));
        assert!(!restores_fullscreen(&WindowState::default()));
    }
}
