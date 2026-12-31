//! Fledge's satellite: a thin Mini process that holds one Mini app's window with its own identity in the Dock, the
//! taskbar or the launcher, and borrows the Mini that is already running for everything else (docs/design/fledge.md).
//!
//! `mini --app-window <appId> [--profile DIR]`, or on macOS the program of a generated `<Name>.app` started with no
//! arguments, which finds its role in `Contents/Resources/mini-app.json`.
//!
//! The one rule: a satellite never opens the profile's store, lock or keychain (on macOS a process with another bundle
//! id that touches Mini's keychain items meets a blocking password prompt). It reads `<profile>/runtime.json`, the
//! window look Mini keeps as plain files (`ground.json`, `backdrop.json`) and plain files under
//! `<profile>/own-apps/<slug>/`, writes only `window.json` (and its own web view data) there, and talks to the host over
//! loopback HTTP with the shell token, like any other shell window. It registers none of what belongs to the main Mini:
//! no protocol handler, notification id, tray icon, global shortcut or single-instance channel.
//!
//! Its window is built like Mini's own pop-out windows (`titlebar.rs`): on macOS the transparent title bar over glass
//! with the traffic lights in the shell's slim bar, on Windows no native frame (the shell draws the caption buttons),
//! on Linux the window manager's frame. When Mini's engine goes away (a crash, an update's restart), the window stays,
//! starts the engine again and loads the shell from it ([`HOST_WAIT`]).

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;

use crate::window_state::WindowState;

#[cfg(windows)]
mod win_identity;

/// Default size of a satellite window that has none saved (logical pixels).
pub const DEFAULT_SIZE: (f64, f64) = (1100.0, 760.0);
/// The smallest a satellite window gets.
pub const MIN_SIZE: (f64, f64) = (480.0, 360.0);
/// How long a satellite waits for a Mini it started in the background.
pub const HOST_WAIT: Duration = Duration::from_secs(20);
/// Beats go out this often; the host counts a satellite as gone after three seconds without one.
pub const BEAT_EVERY: Duration = Duration::from_secs(1);
/// Beats in a row with no answer before the satellite decides Mini's engine is gone and starts it again.
pub const MISSED_BEATS: u32 = 3;
/// How often in a row (each within [`SAME_HOST_SPAN`] of the first) the same engine may stop answering beats and then
/// answer again before the window gives up on it and closes.
pub const SAME_HOST_TRIES: u32 = 3;
pub const SAME_HOST_SPAN: Duration = Duration::from_secs(60);

// ---------------------------------------------------------------- names and files

/// The folder name of an app's own-apps record, and the tail of its identity. The host's own function, so the two
/// sides can never disagree about where an app's files are (`mini_host::own_apps::slug`).
pub fn slug(app_id: &str) -> String {
    mini_host::own_apps::slug(app_id)
}

/// The identity on Linux (GTK program name, Wayland app id, X11 WM_CLASS, `.desktop` name) and the macOS bundle id.
pub fn linux_app_id(slug: &str) -> String {
    mini_host::own_apps::identity(slug)
}

/// The Windows AppUserModelID (taskbar group, Start menu shortcut property).
pub fn windows_aumid(slug: &str) -> String {
    mini_host::own_apps::windows_app_id(slug)
}

/// `<profile>/own-apps/<slug>`.
pub fn app_dir(profile: &Path, app_id: &str) -> PathBuf {
    mini_host::own_apps::record_dir(profile, &slug(app_id))
}

/// `Contents/Resources/mini-app.json` of a generated macOS bundle: which app the bundle is, on which profile, and where
/// the real Mini is (to start Mini without taking its identity).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sidecar {
    pub app_id: String,
    #[serde(default)]
    pub view_id: String,
    #[serde(default)]
    pub name: String,
    pub profile: PathBuf,
    /// The real `Mini.app` (none when Mini ran as a bare binary).
    #[serde(default)]
    pub mini_app: Option<PathBuf>,
    /// The real Mini's executable.
    #[serde(default)]
    pub mini_exe: Option<PathBuf>,
    #[serde(default)]
    pub mini_version: Option<String>,
}

impl Sidecar {
    pub fn parse(bytes: &[u8]) -> Option<Sidecar> {
        let s: Sidecar = serde_json::from_slice(bytes).ok()?;
        valid_app_id(&s.app_id).then_some(s)
    }

    /// The sidecar of the bundle this executable sits in (`<exe dir>/../Resources/mini-app.json`), if any. Only a
    /// macOS bundle has one; elsewhere this is always `None`.
    pub fn next_to_exe() -> Option<Sidecar> {
        if !cfg!(target_os = "macos") {
            return None;
        }
        let exe = std::env::current_exe().ok()?;
        let path = exe.parent()?.parent()?.join("Resources").join("mini-app.json");
        Sidecar::parse(&std::fs::read(path).ok()?)
    }
}

/// `<profile>/own-apps/<slug>/app.json`, as the host wrote it, when it is this app's.
pub fn load_record(profile: &Path, app_id: &str) -> Option<mini_host::own_apps::Record> {
    let r = mini_host::own_apps::Record::read(&app_dir(profile, app_id))?;
    // Two ids can share a slug: a record under the folder that is another app's is not this one's.
    (r.app_id == app_id && valid_view_id(&r.view_id)).then_some(r)
}

/// An app id as the host takes them (`dev.mini.notes`, `com.example.tool-2`): no path or URL syntax.
pub fn valid_app_id(id: &str) -> bool {
    (1..=128).contains(&id.len()) && id.starts_with(|c: char| c.is_ascii_alphanumeric()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// A view id as the host takes them: 1 to 128 bytes, no control characters (it travels percent-encoded).
pub fn valid_view_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && !id.chars().any(char::is_control)
}

/// The window title: the app's name, trimmed, with control characters dropped; the app id when there is no name.
pub fn display_name(name: &str, app_id: &str) -> String {
    let clean: String = name.chars().filter(|c| !c.is_control()).collect::<String>().trim().chars().take(64).collect();
    if clean.is_empty() {
        app_id.to_string()
    } else {
        clean
    }
}

/// The raw 128 x 128 RGBA icon the shell drew (`icon-128.rgba`), when it is exactly that size.
pub fn read_icon_rgba(profile: &Path, app_id: &str) -> Option<Vec<u8>> {
    let bytes = std::fs::read(app_dir(profile, app_id).join("icon-128.rgba")).ok()?;
    (bytes.len() == ICON_SIDE as usize * ICON_SIDE as usize * 4).then_some(bytes)
}

pub const ICON_SIDE: u32 = 128;

/// `window.json`: the satellite window's last size and place (the same shape as Mini's own window state).
pub fn load_window_state(profile: &Path, app_id: &str) -> Option<WindowState> {
    serde_json::from_slice(&std::fs::read(app_dir(profile, app_id).join("window.json")).ok()?).ok()
}

pub fn save_window_state(profile: &Path, app_id: &str, state: &WindowState) {
    let dir = app_dir(profile, app_id);
    // The host made the folder; a removed app has none, and is not brought back by a window closing.
    if dir.is_dir() {
        crate::window_state::Saver::inline().save(dir.join("window.json"), state, "the app window state");
    }
}

// ---------------------------------------------------------------- what the shell gets

/// The address the satellite's web view loads: Mini's own shell from the host, scoped to the one app.
pub fn shell_url(port: u16, app_id: &str, view_id: &str) -> String {
    format!("{}/?pop={}%2F{}&standalone=1", host_url(port), crate::ipc::percent_encode(app_id), crate::ipc::percent_encode(view_id))
}

pub fn host_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

/// The classes the satellite's shell gets on `<html>` before its first paint: the platform's (`mini-macos`, ...), a
/// pop-out's slim bar (`mini-pop`), `mini-standalone`, and `mini-vibrant` when the window is glass. The same classes
/// Mini's own pop-out windows get, so the shell's macOS, Windows and glass styles apply here too.
pub fn html_classes(platform: &str, vibrant: bool) -> Vec<String> {
    [format!("mini-{platform}"), "mini-pop".to_string(), "mini-standalone".to_string()].into_iter().chain(vibrant.then(|| "mini-vibrant".to_string())).collect()
}

/// What runs before the shell's own code, in the top-level document only: `window.__MINI__` (no desktop services; the
/// app it stands for; whether the window is glass), the classes of [`html_classes`], the nonce wrapper for the
/// satellite's IPC ([`parse_shell_message`]) and, in release builds, no engine context menu.
#[allow(clippy::too_many_arguments)]
pub fn init_script(token: &str, port: u16, platform: &str, app_id: &str, name: &str, ipc_nonce: &str, dev: bool, vibrant: bool) -> String {
    use crate::scripts::js_string;
    let mut s = format!(
        "window.__MINI__ = Object.freeze({{ token: {}, hostUrl: {}, desktop: false, platform: {}, vibrant: {}, standalone: Object.freeze({{ appId: {}, name: {} }}) }});",
        js_string(token),
        js_string(&host_url(port)),
        js_string(platform),
        vibrant,
        js_string(app_id),
        js_string(name),
    );
    s.push_str(&crate::scripts::html_classes_script(&html_classes(platform, vibrant)));
    s.push_str(&crate::scripts::ipc_nonce_script_for(platform, ipc_nonce));
    if !dev {
        s.push_str(&crate::scripts::context_menu_script(platform));
    }
    crate::scripts::top_frame_only(&s)
}

/// A message from the satellite's shell (after the nonce is checked).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShellMessage {
    /// Close the window and end the satellite (Back to Mini, the shell's own close, its close button).
    Close,
    /// Set the window's title.
    Title(String),
    /// The shell's title bar was pressed: move the window with the pointer.
    StartDrag,
    /// A double click on the title bar: what the system's setting asks for (macOS), else maximize or restore.
    TitleDoubleClick,
    Minimize,
    /// Maximize, or restore (the caption's Maximize button).
    Zoom,
    /// Follow the shell's theme (the window's light or dark look, the traffic lights, Mica).
    Appearance(crate::ipc::Appearance),
    /// The shell painted a new ground: Linux gives a client-side title bar that colour.
    Ground(crate::window_state::Ground),
    /// The app holds changes that are not saved, or none any more: the window's close button asks the shell first ([`crate::unsaved`]).
    Unsaved(bool),
}

/// The largest message the satellite reads.
pub const MAX_SHELL_MESSAGE: usize = 4096;

/// A message from the satellite's shell: its own `{"t":"close"}` and `{"t":"title","title":..}`, and the shell's standard
/// window messages `{"type":"window","op":"startDrag"|"titleDoubleClick"|"minimize"|"zoom"|"close"}` and
/// `{"type":"window","op":"appearance","value":"system"|"light"|"dark"}`, read by Mini's own parser
/// ([`crate::ipc::parse`]). Everything else is refused: the satellite has no pages, panes or other windows to steer.
pub fn parse_shell_message(raw: &str) -> Option<ShellMessage> {
    use crate::ipc::{ShellIpc, WindowOp};
    if raw.len() > MAX_SHELL_MESSAGE {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(raw).ok()?;
    if let Some(t) = v.get("t") {
        return match t.as_str()? {
            "close" => Some(ShellMessage::Close),
            "title" => {
                let t: String = v.get("title")?.as_str()?.chars().filter(|c| !c.is_control()).take(200).collect();
                let t = t.trim();
                (!t.is_empty()).then(|| ShellMessage::Title(t.to_string()))
            }
            _ => None,
        };
    }
    match crate::ipc::parse(raw).ok()? {
        ShellIpc::Window(WindowOp::StartDrag) => Some(ShellMessage::StartDrag),
        ShellIpc::Window(WindowOp::TitleDoubleClick) => Some(ShellMessage::TitleDoubleClick),
        ShellIpc::Window(WindowOp::Minimize) => Some(ShellMessage::Minimize),
        ShellIpc::Window(WindowOp::Zoom) => Some(ShellMessage::Zoom),
        ShellIpc::Window(WindowOp::Close) => Some(ShellMessage::Close),
        ShellIpc::Window(WindowOp::Appearance(a)) => Some(ShellMessage::Appearance(a)),
        ShellIpc::Window(WindowOp::Ground(g)) => Some(ShellMessage::Ground(g)),
        ShellIpc::Window(WindowOp::Unsaved(on)) => Some(ShellMessage::Unsaved(on)),
        _ => None,
    }
}

// ---------------------------------------------------------------- the beat

/// The host's answer to a beat.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
pub struct BeatAnswer {
    #[serde(default)]
    pub focus: bool,
    #[serde(default)]
    pub quit: bool,
}

/// How one beat went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BeatResult {
    Answer(BeatAnswer),
    /// The host answered and refused (the app was removed, the lab is off, the token is not valid any more).
    Refused(u16),
    /// No usable answer: Mini may be gone.
    Failed,
}

impl BeatResult {
    /// A beat's HTTP answer, read.
    pub fn from_answer(status: u16, body: &[u8]) -> BeatResult {
        match status {
            200..=299 => serde_json::from_slice::<BeatAnswer>(body).map_or(BeatResult::Failed, BeatResult::Answer),
            // 401: another Mini answers on this port (it restarted, and has another token): the one this window used is
            // gone, which a run of missed beats turns into starting over with the new one.
            401 | 408 | 429 => BeatResult::Failed,
            400..=499 => BeatResult::Refused(status),
            _ => BeatResult::Failed,
        }
    }
}

/// What the window does after a beat.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BeatAction {
    Nothing,
    Focus,
    Quit,
    /// [`MISSED_BEATS`] beats in a row had no answer: Mini's engine is gone; the window starts it again.
    HostGone,
}

#[derive(Debug, Default)]
pub struct Beats {
    missed: u32,
}

impl Beats {
    pub fn next(&mut self, result: BeatResult) -> BeatAction {
        match result {
            BeatResult::Answer(a) => {
                self.missed = 0;
                if a.quit {
                    BeatAction::Quit
                } else if a.focus {
                    BeatAction::Focus
                } else {
                    BeatAction::Nothing
                }
            }
            BeatResult::Refused(_) => BeatAction::Quit,
            BeatResult::Failed => {
                self.missed += 1;
                if self.missed >= MISSED_BEATS {
                    BeatAction::HostGone
                } else {
                    BeatAction::Nothing
                }
            }
        }
    }
}

/// `/api/v1/own-apps/<appId>/beat`.
pub fn beat_path(app_id: &str) -> String {
    format!("/api/v1/own-apps/{}/beat", crate::ipc::percent_encode(app_id))
}

// ---------------------------------------------------------------- loopback HTTP

const CONNECT_WAIT: Duration = Duration::from_millis(500);
const ANSWER_WAIT: Duration = Duration::from_millis(1500);
const MAX_ANSWER: usize = 64 * 1024;

/// An HTTP/1.1 request to the host on loopback `port`, with `token`; `body` is JSON.
pub fn request(method: &str, path: &str, port: u16, token: &str, body: &str) -> String {
    format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

/// Send one request and read the whole answer (status and body). `Connection: close` ends it.
fn send(port: u16, request: &str) -> std::io::Result<(u16, Vec<u8>)> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, CONNECT_WAIT)?;
    stream.set_read_timeout(Some(ANSWER_WAIT))?;
    stream.set_write_timeout(Some(ANSWER_WAIT))?;
    stream.write_all(request.as_bytes())?;
    let mut raw = Vec::new();
    stream.take(MAX_ANSWER as u64).read_to_end(&mut raw)?;
    parse_response(&raw).ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidData, "not an HTTP answer"))
}

/// Status and body of a complete HTTP/1.1 answer (a `Content-Length` body, a chunked one, or one ended by the close).
pub fn parse_response(raw: &[u8]) -> Option<(u16, Vec<u8>)> {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&raw[..split]).ok()?;
    let rest = &raw[split + 4..];
    let mut lines = head.split("\r\n");
    let mut status_line = lines.next()?.split(' ');
    if !status_line.next()?.starts_with("HTTP/1.") {
        return None;
    }
    let status: u16 = status_line.next()?.parse().ok()?;
    let mut length = None;
    let mut chunked = false;
    for line in lines {
        let Some((k, v)) = line.split_once(':') else { continue };
        let (k, v) = (k.trim(), v.trim());
        if k.eq_ignore_ascii_case("content-length") {
            length = v.parse::<usize>().ok();
        } else if k.eq_ignore_ascii_case("transfer-encoding") && v.to_ascii_lowercase().contains("chunked") {
            chunked = true;
        }
    }
    let body = if chunked {
        dechunk(rest)?
    } else if let Some(n) = length {
        rest.get(..n)?.to_vec()
    } else {
        rest.to_vec()
    };
    Some((status, body))
}

fn dechunk(mut raw: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let end = raw.windows(2).position(|w| w == b"\r\n")?;
        let size_text = std::str::from_utf8(&raw[..end]).ok()?;
        let size = usize::from_str_radix(size_text.split(';').next()?.trim(), 16).ok()?;
        raw = &raw[end + 2..];
        if size == 0 {
            return Some(out);
        }
        out.extend_from_slice(raw.get(..size)?);
        raw = raw.get(size + 2..)?;
    }
}

/// One beat to the host.
pub fn beat(port: u16, token: &str, app_id: &str) -> BeatResult {
    match send(port, &request("POST", &beat_path(app_id), port, token, "{}")) {
        Ok((status, body)) => BeatResult::from_answer(status, &body),
        Err(e) => {
            tracing::debug!("a beat had no answer: {e}");
            BeatResult::Failed
        }
    }
}

// ---------------------------------------------------------------- starting Mini

/// The program and arguments that start Mini's engine for a satellite: Mini with no window and no Dock icon of its own
/// (`--for-own-apps`, [`crate::login::FOR_OWN_APPS_FLAG`]), whatever its background setting, until the last standalone
/// app closes. On macOS that is the real Mini.app through `open`, or the real Mini's own executable when it is a bare
/// binary, never this executable (it carries the satellite's bundle id, and Mini must keep its own identity and
/// keychain). Elsewhere it is this same executable.
pub fn background_command(os: mini_host::os::Os, exe: &Path, mini: &MiniPlace, profile: &Path) -> Option<(PathBuf, Vec<String>)> {
    let profile = profile.to_string_lossy().into_owned();
    let args = vec!["--profile".to_string(), profile, crate::login::FOR_OWN_APPS_FLAG.to_string()];
    if !os.is_mac() {
        return Some((exe.to_path_buf(), args));
    }
    if let Some(app) = &mini.app {
        let mut open = vec!["-g".to_string(), "-j".to_string(), app.to_string_lossy().into_owned(), "--args".to_string()];
        open.extend(args);
        return Some((PathBuf::from("/usr/bin/open"), open));
    }
    match &mini.exe {
        Some(real) if real != exe => Some((real.clone(), args)),
        _ => None,
    }
}

/// Where the real Mini is (from a macOS bundle's sidecar).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MiniPlace {
    pub app: Option<PathBuf>,
    pub exe: Option<PathBuf>,
}

/// The same engine stopping and starting to answer beats again: how often in a row before the window gives up.
#[derive(Debug, Default)]
pub struct SameHost {
    tries: u32,
    since: Option<std::time::Instant>,
}

impl SameHost {
    /// The engine this window uses answered again after missed beats. `false`: it has done so [`SAME_HOST_TRIES`] times
    /// within [`SAME_HOST_SPAN`], so the window stops waiting on it.
    pub fn answered_again(&mut self, now: std::time::Instant) -> bool {
        match self.since {
            Some(at) if now.saturating_duration_since(at) < SAME_HOST_SPAN => self.tries += 1,
            _ => {
                self.since = Some(now);
                self.tries = 1;
            }
        }
        self.tries < SAME_HOST_TRIES
    }

    /// Another engine took over: count from nothing again.
    pub fn reset(&mut self) {
        *self = SameHost::default();
    }
}

// ---------------------------------------------------------------- run

/// Open `app_id` as its own app (`mini --app-window <appId> [--profile DIR]`).
pub fn run(app_id: &str, profile: Option<PathBuf>) -> anyhow::Result<()> {
    let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
    launch(Launch { app_id: app_id.to_string(), profile, mini: MiniPlace::default(), name: None, view_id: None })
}

/// The program of a generated macOS bundle, started with no arguments (Finder, the Dock): the sidecar says which app.
pub fn run_sidecar(sidecar: Sidecar) -> anyhow::Result<()> {
    let name = (!sidecar.name.is_empty()).then_some(sidecar.name);
    let view_id = (!sidecar.view_id.is_empty()).then_some(sidecar.view_id);
    launch(Launch { app_id: sidecar.app_id, profile: sidecar.profile, mini: MiniPlace { app: sidecar.mini_app, exe: sidecar.mini_exe }, name, view_id })
}

struct Launch {
    app_id: String,
    profile: PathBuf,
    mini: MiniPlace,
    /// From the sidecar, used when `app.json` is missing or has no name.
    name: Option<String>,
    view_id: Option<String>,
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
fn launch(_launch: Launch) -> anyhow::Result<()> {
    anyhow::bail!("Opening a Mini app as an app of its own works on macOS, Windows and Linux.")
}

#[cfg(any(target_os = "macos", target_os = "linux", windows))]
fn launch(l: Launch) -> anyhow::Result<()> {
    imp::launch(l)
}
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
pub(crate) use imp::message_box;

#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod imp {
    use super::*;
    use crate::platform::{Backend as _, Current};
    use std::rc::Rc;
    use std::time::Instant;
    use tao::dpi::{LogicalPosition, LogicalSize};
    use tao::event::{Event, StartCause, WindowEvent};
    use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
    use tao::window::{Window, WindowBuilder};
    use wry::{NewWindowResponse, WebView, WebViewBuilder};
    #[cfg(target_os = "linux")]
    use wry::WebViewBuilderExtUnix as _;
    #[cfg(windows)]
    use wry::WebViewBuilderExtWindows as _;

    enum SatEvent {
        Beat(BeatAction),
        Shell(ShellMessage),
        /// The engine this window waited for after the one it used went away, or none within [`HOST_WAIT`].
        Reconnected(Option<Host>),
    }

    /// The Mini engine a shell web view talks to: its loopback port and its shell token.
    #[derive(Clone, PartialEq, Eq)]
    struct Host {
        port: u16,
        token: String,
    }

    impl Host {
        fn of(rt: mini_host::RuntimeInfo) -> Host {
            Host { port: rt.port, token: rt.shell_token }
        }
    }

    /// How long after the last move or resize the window's place is written.
    const SAVE_AFTER: Duration = Duration::from_millis(600);

    pub(super) fn launch(l: Launch) -> anyhow::Result<()> {
        let Launch { app_id, profile, mini, name, view_id } = l;
        if !valid_app_id(&app_id) {
            anyhow::bail!("{app_id:?} is not a Mini app id");
        }
        let slug = slug(&app_id);
        let record = load_record(&profile, &app_id);
        let name = display_name(record.as_ref().map(|r| r.name.as_str()).filter(|n| !n.trim().is_empty()).or(name.as_deref()).unwrap_or(""), &app_id);
        let Some(view_id) = record.as_ref().map(|r| r.view_id.clone()).or(view_id).filter(|v| valid_view_id(v)) else {
            message_box(&name, &format!("{name} is not set up to open on its own any more. Open it from Mini, then choose Open as an app again."));
            anyhow::bail!("no own-apps record for {app_id} in {}", profile.display());
        };

        set_identity(&slug, &name, &app_id, &profile);
        #[cfg(windows)]
        {
            crate::win::require_webview2()?;
            if std::env::var_os("MINI_KEEP_CONSOLE").is_none() {
                crate::win::detach_console_if_alone();
            }
        }

        let Some(rt) = connect(&profile, &mini) else {
            message_box(&name, &format!("Mini did not start, so {name} cannot open. Open Mini, then try again."));
            anyhow::bail!("Mini is not running on {} and did not start", profile.display());
        };
        let mut host = Host::of(rt);

        let event_loop = EventLoopBuilder::<SatEvent>::with_user_event().build();
        let proxy = event_loop.create_proxy();
        // X11's WM_CLASS class is GDK's program class, which needs GDK up (the event loop started it): set it to the
        // app's id too, so a `.desktop` file's StartupWMClass matches either half.
        #[cfg(target_os = "linux")]
        gtk::gdk::set_program_class(&linux_app_id(&slug));
        #[cfg(target_os = "linux")]
        crate::icon::set_default_window_icons();

        let saved = load_window_state(&profile, &app_id);
        let monitors: Vec<crate::window_state::MonitorRect> = event_loop
            .available_monitors()
            .map(|m| {
                let sf = m.scale_factor();
                let p = m.position().to_logical::<f64>(sf);
                let s = m.size().to_logical::<f64>(sf);
                (p.x, p.y, s.width, s.height)
            })
            .collect();
        let mut geometry = saved.unwrap_or(WindowState { width: DEFAULT_SIZE.0, height: DEFAULT_SIZE.1, ..WindowState::default() }).sanitized_with(&monitors, MIN_SIZE, DEFAULT_SIZE);
        if geometry.x.is_none() || geometry.y.is_none() {
            // Centred on the primary display.
            if let Some(m) = event_loop.primary_monitor() {
                let sf = m.scale_factor();
                let p = m.position().to_logical::<f64>(sf);
                let s = m.size().to_logical::<f64>(sf);
                geometry.x = Some(p.x + ((s.width - geometry.width) / 2.0).max(0.0));
                geometry.y = Some(p.y + ((s.height - geometry.height) / 2.0).max(0.0));
            }
        }

        let mut wb = WindowBuilder::new()
            .with_title(name.clone())
            .with_inner_size(LogicalSize::new(geometry.width, geometry.height))
            .with_min_inner_size(LogicalSize::new(MIN_SIZE.0, MIN_SIZE.1))
            .with_maximized(geometry.maximized);
        if let (Some(x), Some(y)) = (geometry.x, geometry.y) {
            wb = wb.with_position(LogicalPosition::new(x, y));
        }
        let own_icon = read_icon_rgba(&profile, &app_id);
        if let Some(icon) = own_icon.clone().and_then(|rgba| tao::window::Icon::from_rgba(rgba, ICON_SIDE, ICON_SIDE).ok()) {
            wb = wb.with_window_icon(Some(icon));
        } else {
            wb = wb.with_window_icon(Current::builder_icon());
        }
        // Mini's own title bar (titlebar.rs), as its pop-out windows have it: on macOS transparent over glass with the
        // traffic lights in the shell's slim bar, on Windows no native frame (the shell draws the caption buttons), on
        // Linux the window manager's. The glass is Mini's too: macOS always, Windows when a backdrop is chosen.
        wb = crate::titlebar::TitleBar::current().apply(wb);
        let (wb, effects) = crate::platform::WindowEffects::prepare(wb, &profile);
        let window = Rc::new(wb.build(&event_loop)?);
        let effects = effects.apply(&window);
        let vibrant = effects.vibrant();
        if let Some(ground) = crate::window_state::Ground::load(&profile) {
            Current::ground(ground);
        }
        Current::dress(&window);
        #[cfg(target_os = "linux")]
        if let Some(rgba) = &own_icon {
            crate::gtk_window::set_icons(&window, rgba, ICON_SIDE);
        }
        window_chrome(&window, vibrant);
        #[cfg(target_os = "macos")]
        let lights = crate::macos::watch_traffic_lights(&window, true);
        let ground = crate::window_state::Ground::load(&profile);

        #[cfg(any(target_os = "linux", windows))]
        let mut context = {
            let dir = app_dir(&profile, &app_id).join("webdata");
            let _ = std::fs::create_dir_all(&dir);
            wry::WebContext::new(Some(dir))
        };
        #[cfg(target_os = "macos")]
        let mut context = ();
        let look = Look { app_id: app_id.clone(), view_id, name: name.clone(), vibrant, ground };
        let mut webview = Some(build_view(&window, &mut context, &proxy, &host, &look)?);
        let backdrop = effects.active;

        start_beats(proxy.clone(), host.clone(), app_id.clone());
        tracing::info!(app = %app_id, vibrant, "standalone app window open");

        // Where the window was when it was last not maximized: what `window.json` keeps.
        let mut normal = geometry;
        let mut save_at: Option<Instant> = None;
        #[cfg(target_os = "macos")]
        let mut menu = None;
        let mut reconnecting = false;
        // Whether the shell was last told the window is in full screen (macOS hides the traffic lights there, and the shell
        // gives their corner back), as Mini's own windows tell theirs (native/appearance.rs `push_full_screen`).
        let mut full_screen = false;
        let mut same_host = SameHost::default();
        let mut unsaved = crate::unsaved::Unsaved::default();
        let save_profile = profile.clone();
        let save_app = app_id.clone();
        let save = move |state: &WindowState| save_window_state(&save_profile, &save_app, state);

        event_loop.run(move |event, _target, control_flow| {
            *control_flow = match save_at {
                Some(at) => ControlFlow::WaitUntil(at),
                None => ControlFlow::Wait,
            };
            // The web view, the traffic lights' watcher (macOS) and the web views' data context live as long as the loop.
            let _ = (&webview, &context);
            #[cfg(target_os = "macos")]
            let _ = &lights;
            let mut close = false;
            match event {
                Event::NewEvents(StartCause::Init) => {
                    #[cfg(target_os = "macos")]
                    if let Some(mtm) = objc2_foundation::MainThreadMarker::new() {
                        menu = Some(crate::macos::install_standalone_menu(mtm, &name));
                    }
                }
                Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                    if save_at.is_some_and(|at| Instant::now() >= at) {
                        save_at = None;
                        save(&normal);
                        *control_flow = ControlFlow::Wait;
                    }
                }
                Event::WindowEvent { event: WindowEvent::Moved(_) | WindowEvent::Resized(_), .. } => {
                    let on = Current::full_screen(&window);
                    if on != full_screen {
                        full_screen = on;
                        if let Some(view) = webview.as_ref() {
                            let _ = view.evaluate_script(&crate::scripts::full_screen_script(on));
                        }
                    }
                    let maximized = window.is_maximized();
                    if !maximized && !window.is_minimized() {
                        let sf = window.scale_factor();
                        let size = Current::content_size(&window);
                        normal.width = size.width;
                        normal.height = size.height;
                        if let Some(p) = Current::places_windows().then(|| window.outer_position().ok()).flatten() {
                            let p = p.to_logical::<f64>(sf);
                            normal.x = Some(p.x);
                            normal.y = Some(p.y);
                        }
                    }
                    normal.maximized = maximized;
                    let at = Instant::now() + SAVE_AFTER;
                    save_at = Some(at);
                    *control_flow = ControlFlow::WaitUntil(at);
                }
                Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => match unsaved.close("main", Instant::now()) {
                    crate::unsaved::Close::Now => close = true,
                    crate::unsaved::Close::Ask => {
                        if let Some(view) = webview.as_ref() {
                            let _ = view.evaluate_script(&crate::scripts::shell_command_script("closeWindow"));
                        }
                    }
                    crate::unsaved::Close::Wait => {}
                },
                Event::UserEvent(SatEvent::Shell(msg)) => match msg {
                    ShellMessage::Close => close = true,
                    // On macOS also puts the traffic lights back where the title change moved them.
                    ShellMessage::Title(t) => Current::set_pop_title(&window, &t),
                    ShellMessage::Appearance(a) => set_appearance(&window, a, backdrop),
                    ShellMessage::Ground(g) => Current::ground(g),
                    ShellMessage::Unsaved(on) => unsaved.set("main", on),
                    // Moving and sizing ran in the IPC handler already ([`window_now`]).
                    other => {
                        window_now(&window, &other);
                    }
                },
                Event::UserEvent(SatEvent::Beat(action)) => match action {
                    BeatAction::Nothing => {}
                    BeatAction::Focus => {
                        window.set_visible(true);
                        window.set_minimized(false);
                        window.set_focus();
                    }
                    BeatAction::Quit => {
                        tracing::info!("Mini asked this standalone app to close");
                        close = true;
                    }
                    // Mini's engine went away (a crash, an update's restart, a signal): the window stays, and waits for the
                    // engine or starts it again, off this thread.
                    BeatAction::HostGone if !reconnecting => {
                        tracing::info!("Mini stopped answering; waiting for its engine to start again");
                        reconnecting = true;
                        wait_for_host(proxy.clone(), profile.clone(), mini.clone());
                    }
                    BeatAction::HostGone => {}
                },
                Event::UserEvent(SatEvent::Reconnected(found)) => {
                    reconnecting = false;
                    match found {
                        // The same engine answers again: it was only busy. Beat on, unless it keeps doing this.
                        Some(again) if again == host => {
                            if same_host.answered_again(Instant::now()) {
                                start_beats(proxy.clone(), host.clone(), app_id.clone());
                            } else {
                                tracing::warn!("Mini keeps not answering this standalone app; closing it");
                                message_box(&name, &format!("Mini stopped answering, so {name} has closed. Open it again from Mini."));
                                close = true;
                            }
                        }
                        // Another engine: its token is in the shell's init script, so the shell is loaded again in a new web
                        // view (the old one goes first), in this same window.
                        Some(new) => {
                            same_host.reset();
                            drop(webview.take());
                            match build_view(&window, &mut context, &proxy, &new, &look) {
                                Ok(view) => {
                                    webview = Some(view);
                                    host = new;
                                    start_beats(proxy.clone(), host.clone(), app_id.clone());
                                    tracing::info!("Mini's engine is back; the standalone app reloaded from it");
                                }
                                Err(e) => {
                                    tracing::warn!("could not load the app again from Mini: {e}");
                                    message_box(&name, &format!("{name} could not load again after Mini restarted. Open it again from Mini."));
                                    close = true;
                                }
                            }
                        }
                        None => {
                            tracing::warn!("Mini's engine did not start again; closing this standalone app");
                            message_box(&name, &format!("Mini stopped and did not start again, so {name} has closed. Open Mini, then open {name} again."));
                            close = true;
                        }
                    }
                }
                _ => {}
            }
            if close {
                save(&normal);
                #[cfg(target_os = "macos")]
                drop(menu.take());
                *control_flow = ControlFlow::Exit;
            }
        })
    }

    /// Where a shell web view keeps its data: its own folder under the app's record on Linux and Windows; WebKit's
    /// default store on macOS.
    #[cfg(any(target_os = "linux", windows))]
    type Context = wry::WebContext;
    #[cfg(target_os = "macos")]
    type Context = ();

    /// What the satellite's shell shows and how it looks, the same for every web view the window gets.
    struct Look {
        app_id: String,
        view_id: String,
        name: String,
        /// The window is glass: the web view is transparent and the shell paints only its cards.
        vibrant: bool,
        /// What Mini's shell last painted behind everything, for the first frame before the page paints.
        ground: Option<crate::window_state::Ground>,
    }

    /// The window's chrome, once after it is built: on macOS the glass under the transparent shell, and the traffic
    /// lights on the shell's slim bar, as Mini's pop-out windows have them (`native/shell.rs`, `window_chrome`).
    fn window_chrome(window: &Window, vibrant: bool) {
        #[cfg(target_os = "macos")]
        {
            if vibrant {
                crate::macos::install_vibrancy(window);
            }
            crate::macos::place_traffic_lights(window, true);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (window, vibrant);
    }

    /// The shell's web view in `window`, loaded from `host`: the token and the IPC nonce in its init script, navigation
    /// limited to the host's origin, links out to the system browser. The window operations that must run while the
    /// press that asked for them is down run right in the IPC handler ([`window_now`]); the rest go to the event loop.
    fn build_view(window: &Rc<Window>, context: &mut Context, proxy: &EventLoopProxy<SatEvent>, host: &Host, look: &Look) -> anyhow::Result<WebView> {
        let dev = cfg!(debug_assertions);
        let platform = mini_host::os::Os::current().id();
        let origin = host_url(host.port);
        let nonce = crate::ipc::new_nonce();
        let script = init_script(&host.token, host.port, platform, &look.app_id, &look.name, &nonce, dev, look.vibrant);

        #[cfg(any(target_os = "linux", windows))]
        let builder = WebViewBuilder::new_with_web_context(context);
        #[cfg(target_os = "macos")]
        let builder = {
            let () = *context;
            WebViewBuilder::new()
        };
        #[cfg(windows)]
        let builder = builder.with_browser_accelerator_keys(false);
        // Linux: as in the main window, or Voice in a window of its own cannot hear.
        #[cfg(target_os = "linux")]
        let builder = builder.with_permission_handler(crate::gtk_window::shell_may);

        let nav_origin = origin.clone();
        let ext_origin = origin.clone();
        let ipc_origin = origin;
        let ipc_proxy = proxy.clone();
        let ipc_window = Rc::downgrade(window);
        let mut builder = builder
            .with_initialization_script_for_main_only(script, true)
            .with_devtools(dev)
            // A glass window: the shell paints only its cards over it.
            .with_transparent(look.vibrant)
            .with_clipboard(true)
            .with_accept_first_mouse(true)
            .with_url(shell_url(host.port, &look.app_id, &look.view_id))
            .with_ipc_handler(move |req| {
                // Only the shell's own page, and only with the nonce (app frames can reach the handler too).
                if !crate::ops::same_origin(&ipc_origin, &req.uri().to_string()) {
                    return;
                }
                let Some(msg) = crate::ipc::open_envelope(req.body(), &nonce).as_deref().and_then(parse_shell_message) else { return };
                if ipc_window.upgrade().is_some_and(|w| window_now(&w, &msg)) {
                    return;
                }
                let _ = ipc_proxy.send_event(SatEvent::Shell(msg));
            })
            .with_navigation_handler(move |url| {
                let ok = crate::ops::allow_shell_navigation(&nav_origin, &url);
                if !ok {
                    tracing::debug!("blocked a navigation of the standalone shell");
                }
                ok
            })
            .with_new_window_req_handler(move |url, _features| {
                // `target="_blank"` links open outside; nothing opens a window here.
                if !url.starts_with(&ext_origin) {
                    if let Err(e) = crate::ipc::open_pressed_link(&url) {
                        tracing::debug!("not opening a link from the standalone shell: {}", e.message);
                    }
                }
                NewWindowResponse::Deny
            });
        // Until the page paints, the web view shows the ground Mini's shell last painted, not the engine's white; a glass
        // window shows the glass in the window's appearance, set here.
        if let Some(g) = look.ground {
            #[cfg(target_os = "macos")]
            {
                crate::macos::set_appearance(window, if g.dark { crate::ipc::Appearance::Dark } else { crate::ipc::Appearance::Light });
                crate::macos::place_traffic_lights(window, true);
            }
            if !look.vibrant {
                builder = builder.with_background_color((g.rgb[0], g.rgb[1], g.rgb[2], 255));
            }
        }

        #[cfg(target_os = "linux")]
        let view = {
            use tao::platform::unix::WindowExtUnix;
            use wry::WebViewExtUnix as _;
            let vbox = window.default_vbox().ok_or_else(|| anyhow::anyhow!("the window has no GTK container"))?;
            let view = builder.build_gtk(vbox)?;
            crate::gtk_compositing::guard(&view);
            crate::gtk_window::free_when_closed(&view);
            crate::gtk_window::enable_spell_checking(&view);
            crate::print_gtk::let_pages_turn_the_paper(&view.webview());
            view
        };
        #[cfg(windows)]
        let view = builder.build(&**window)?;
        // macOS: a child of the window's content view (as Mini's own shells are), above the glass, so a new one can take
        // the old one's place without taking the glass with it.
        #[cfg(target_os = "macos")]
        let view = {
            use objc2_app_kit::NSAutoresizingMaskOptions;
            use wry::WebViewExtMacOS as _;
            let size = window.inner_size().to_logical::<f64>(window.scale_factor());
            let full = crate::ops::Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height };
            let view = builder.with_bounds(full.to_rect()).build_as_child(&**window)?;
            let wk = view.webview();
            // Resize with the window, and CSS y = 0 at the window's top edge, under the transparent title bar.
            wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
            crate::macos::no_content_insets(&wk);
            crate::macos::give_pages_the_edit_chords(&wk);
            view
        };
        let _ = view.focus();
        Ok(view)
    }

    /// The window operations that must run while the press that asked for them is still down (a drag starts only then),
    /// as Mini's own windows run them right in the IPC handler. `false`: not one of them; the event loop takes it.
    fn window_now(window: &Window, msg: &ShellMessage) -> bool {
        match msg {
            ShellMessage::StartDrag => {
                let _ = window.drag_window();
            }
            ShellMessage::Minimize => window.set_minimized(true),
            ShellMessage::Zoom => window.set_maximized(!window.is_maximized()),
            ShellMessage::TitleDoubleClick => Current::title_double_click(window),
            ShellMessage::Close | ShellMessage::Title(_) | ShellMessage::Appearance(_) | ShellMessage::Ground(_) | ShellMessage::Unsaved(_) => return false,
        }
        true
    }

    /// Follow the shell's theme as Mini's windows do (`native/appearance.rs`): the macOS window appearance (then the
    /// traffic lights again, which `setAppearance:` moves), the Windows title bar theme and Mica, GTK's dark preference.
    #[cfg_attr(not(windows), allow(unused_variables))]
    fn set_appearance(window: &Window, appearance: crate::ipc::Appearance, backdrop: crate::window_state::Backdrop) {
        #[cfg(target_os = "macos")]
        {
            crate::macos::set_appearance(window, appearance);
            crate::macos::place_traffic_lights(window, true);
        }
        #[cfg(windows)]
        crate::win::set_appearance(window, appearance, backdrop);
        #[cfg(target_os = "linux")]
        crate::gtk_appearance::set_appearance(appearance);
    }

    /// Wait for Mini's engine (starting it when nothing answers, [`connect`]) on a thread of its own, and tell the window.
    fn wait_for_host(proxy: EventLoopProxy<SatEvent>, profile: PathBuf, mini: MiniPlace) {
        let spawned = std::thread::Builder::new().name("mini-app-reconnect".into()).spawn(move || {
            let _ = proxy.send_event(SatEvent::Reconnected(connect(&profile, &mini).map(Host::of)));
        });
        if let Err(e) = spawned {
            tracing::warn!("could not wait for Mini: {e}");
        }
    }

    fn start_beats(proxy: EventLoopProxy<SatEvent>, host: Host, app_id: String) {
        let spawned = std::thread::Builder::new().name("mini-app-beat".into()).spawn(move || {
            let mut beats = Beats::default();
            loop {
                let started = Instant::now();
                let action = beats.next(beat(host.port, &host.token, &app_id));
                if action != BeatAction::Nothing && proxy.send_event(SatEvent::Beat(action)).is_err() {
                    return;
                }
                if matches!(action, BeatAction::Quit | BeatAction::HostGone) {
                    return;
                }
                std::thread::sleep(BEAT_EVERY.saturating_sub(started.elapsed()));
            }
        });
        if let Err(e) = spawned {
            tracing::warn!("could not start the beat to Mini: {e}");
        }
    }

    /// The running host's runtime, starting Mini in the background first when nothing answers. `None` when Mini is
    /// still not up after [`HOST_WAIT`].
    fn connect(profile: &Path, mini: &MiniPlace) -> Option<mini_host::RuntimeInfo> {
        let up = || crate::second_launch::running(profile).then(|| mini_host::read_runtime(profile).ok()).flatten().filter(|rt| rt.port != 0 && !rt.shell_token.is_empty());
        if let Some(rt) = up() {
            return Some(rt);
        }
        let exe = std::env::current_exe().ok()?;
        let Some((program, args)) = background_command(mini_host::os::Os::current(), &exe, mini, profile) else {
            tracing::warn!("Mini is not running and this app does not know where Mini is");
            return None;
        };
        tracing::info!("Mini is not running; starting it in the background");
        let mut cmd = std::process::Command::new(program);
        cmd.args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt as _;
            // Its own process group: closing this app's terminal does not take Mini with it.
            cmd.process_group(0);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt as _;
            const DETACHED_PROCESS: u32 = 0x0000_0008;
            const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
            cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
        }
        match cmd.spawn() {
            // Reaped on its own thread, so a Mini that exits while this app runs leaves no zombie.
            Ok(mut child) => {
                let _ = std::thread::Builder::new().name("mini-app-child".into()).spawn(move || {
                    let _ = child.wait();
                });
            }
            Err(e) => {
                tracing::warn!("could not start Mini: {e}");
                return None;
            }
        }
        let deadline = Instant::now() + HOST_WAIT;
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(250));
            if let Some(rt) = up() {
                return Some(rt);
            }
        }
        None
    }

    /// The app's own identity, before the first window: GTK's program name (Wayland app id, WM_CLASS) on Linux, the
    /// explicit AppUserModelID and its Start menu shortcut on Windows. macOS takes it from the generated bundle.
    #[allow(unused_variables)]
    fn set_identity(slug: &str, name: &str, app_id: &str, profile: &Path) {
        #[cfg(target_os = "linux")]
        {
            // Only reads Mini's display choice (an X11 fall back after failed Wayland starts); never writes the mark.
            let plan = crate::linux_display::decide(&|k| std::env::var(k).ok(), crate::linux_display::read_mark(profile));
            if let Some(value) = plan.gdk_backend {
                std::env::set_var("GDK_BACKEND", value);
            }
            let id = linux_app_id(slug);
            gtk::glib::set_prgname(Some(id.as_str()));
            gtk::glib::set_application_name(name);
        }
        #[cfg(windows)]
        super::win_identity::set_identity(slug, name, app_id, profile);
    }

    /// A plain native message, for when there is no window to show one in. Always printed too.
    pub(crate) fn message_box(title: &str, text: &str) {
        eprintln!("mini: {text}");
        #[cfg(windows)]
        super::win_identity::message_box(title, text);
        #[cfg(target_os = "linux")]
        {
            use gtk::prelude::*;
            if gtk::init().is_ok() {
                let dialog = gtk::MessageDialog::new(None::<&gtk::Window>, gtk::DialogFlags::MODAL, gtk::MessageType::Error, gtk::ButtonsType::Close, text);
                dialog.set_title(title);
                dialog.run();
                dialog.close();
                while gtk::events_pending() {
                    gtk::main_iteration();
                }
            }
        }
        #[cfg(target_os = "macos")]
        crate::macos::alert(title, text);
    }
}

// ---------------------------------------------------------------- Windows shortcut

/// The arguments of the Windows shortcut that starts this app (`--app-window <appId> --profile <profile>`, the host's
/// own list), quoted for `CommandLineToArgvW`.
pub fn windows_shortcut_arguments(app_id: &str, profile: &Path) -> String {
    mini_host::own_apps::satellite_args(app_id, &profile.to_string_lossy()).iter().map(|a| windows_quote(a)).collect::<Vec<_>>().join(" ")
}

/// One argument as `CommandLineToArgvW` reads it back: bare when it has no space, tab or quote; otherwise in quotes,
/// with backslashes doubled before a quote and at the end.
pub fn windows_quote(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut backslashes = 0usize;
    for c in arg.chars() {
        match c {
            '\\' => backslashes += 1,
            '"' => {
                out.push_str(&"\\".repeat(backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            }
            _ => {
                out.push_str(&"\\".repeat(backslashes));
                out.push(c);
                backslashes = 0;
            }
        }
    }
    out.push_str(&"\\".repeat(backslashes * 2));
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_places_are_the_hosts() {
        assert_eq!(slug("dev.mini.notes"), "dev-mini-notes");
        assert_eq!(slug("Com.Example.Tool_2"), "com-example-tool-2");
        assert_eq!(linux_app_id(&slug("dev.mini.canvas")), "dev.mini.app.dev-mini-canvas");
        assert_eq!(windows_aumid(&slug("dev.mini.canvas")), "dev.mini.App.dev-mini-canvas");
        assert_eq!(app_dir(Path::new("/p"), "dev.mini.notes"), Path::new("/p/own-apps/dev-mini-notes"));
        assert!(valid_app_id("dev.mini.notes") && valid_app_id("a-b_c.1"));
        assert!(!valid_app_id("") && !valid_app_id(".x") && !valid_app_id("a/b") && !valid_app_id("a b") && !valid_app_id(&"a".repeat(129)));
        assert!(valid_view_id("main") && valid_view_id("a b/c") && !valid_view_id("") && !valid_view_id("a\nb"));
    }

    #[test]
    fn sidecar_and_record_are_read_and_checked() {
        let s = Sidecar::parse(br#"{"appId":"dev.mini.canvas","viewId":"main","name":"Canvas","slug":"dev-mini-canvas","profile":"/Users/v/Mini","miniApp":"/Applications/Mini.app","miniExe":"/Applications/Mini.app/Contents/MacOS/mini","miniVersion":"0.1.1"}"#).unwrap();
        assert_eq!(s.app_id, "dev.mini.canvas");
        assert_eq!(s.view_id, "main");
        assert_eq!(s.profile, Path::new("/Users/v/Mini"));
        assert_eq!(s.mini_app.as_deref(), Some(Path::new("/Applications/Mini.app")));
        assert_eq!(s.mini_exe.as_deref(), Some(Path::new("/Applications/Mini.app/Contents/MacOS/mini")));
        assert_eq!(s.mini_version.as_deref(), Some("0.1.1"));
        let bare = Sidecar::parse(br#"{"appId":"dev.mini.canvas","profile":"/p","miniApp":null}"#).unwrap();
        assert_eq!(bare.mini_app, None);
        assert!(Sidecar::parse(br#"{"appId":"../x","profile":"/p"}"#).is_none());
        assert!(Sidecar::parse(br#"{"appId":"a"}"#).is_none());
        assert!(Sidecar::parse(b"nope").is_none());

        let dir = tempfile::tempdir().unwrap();
        let folder = app_dir(dir.path(), "dev.mini.notes");
        std::fs::create_dir_all(&folder).unwrap();
        assert!(load_record(dir.path(), "dev.mini.notes").is_none());
        std::fs::write(folder.join("app.json"), br#"{"appId":"dev.mini.notes","viewId":"main","name":"Notes","slug":"dev-mini-notes","createdAt":1,"miniVersion":"0.1.1"}"#).unwrap();
        let r = load_record(dir.path(), "dev.mini.notes").unwrap();
        assert_eq!((r.app_id.as_str(), r.view_id.as_str(), r.name.as_str()), ("dev.mini.notes", "main", "Notes"));
        // Another id with the same slug is not this record.
        assert!(load_record(dir.path(), "dev-mini.notes").is_none());
        assert!(read_icon_rgba(dir.path(), "dev.mini.notes").is_none());
        std::fs::write(folder.join("icon-128.rgba"), vec![0u8; 10]).unwrap();
        assert!(read_icon_rgba(dir.path(), "dev.mini.notes").is_none());
        std::fs::write(folder.join("icon-128.rgba"), vec![7u8; 128 * 128 * 4]).unwrap();
        assert_eq!(read_icon_rgba(dir.path(), "dev.mini.notes").unwrap().len(), 65536);
    }

    #[test]
    fn names_are_plain() {
        assert_eq!(display_name("  Canvas\n ", "x"), "Canvas");
        assert_eq!(display_name("", "dev.mini.x"), "dev.mini.x");
        assert_eq!(display_name(&"n".repeat(100), "x").len(), 64);
    }

    #[test]
    fn the_shell_url_encodes_the_app_and_view() {
        assert_eq!(shell_url(7410, "dev.mini.notes", "main"), "http://127.0.0.1:7410/?pop=dev.mini.notes%2Fmain&standalone=1");
        assert_eq!(shell_url(1, "a b", "v&w=1#x"), "http://127.0.0.1:1/?pop=a%20b%2Fv%26w%3D1%23x&standalone=1");
        assert!(!shell_url(1, "a", "b").contains("token"));
        assert_eq!(beat_path("dev.mini.notes"), "/api/v1/own-apps/dev.mini.notes/beat");
        assert_eq!(beat_path("a/b"), "/api/v1/own-apps/a%2Fb/beat");
    }

    #[test]
    fn the_init_script_escapes_and_stays_in_the_top_frame() {
        let s = init_script("msh_\"});alert(1);({\"", 7410, "linux", "dev.mini.notes", "Na\"me</script>", "nonce-1", false, false);
        assert!(s.starts_with("(function(){if(window.top!==window.self)return;"));
        assert!(s.contains("window.__MINI__ = Object.freeze({ token: \"msh_\\\"});alert(1);({\\\"\", hostUrl: \"http://127.0.0.1:7410\", desktop: false, platform: \"linux\", vibrant: false, standalone: Object.freeze({ appId: \"dev.mini.notes\", name: "));
        assert!(!s.contains("Na\"me"));
        assert!(!s.contains("</script>"));
        assert!(s.contains("\"nonce-1\""));
        assert!(s.contains("contextmenu"));
        let dev = init_script("t", 1, "windows", "a", "b", "n", true, false);
        assert!(!dev.contains("contextmenu"));
        assert!(dev.contains("chrome.webview"));
    }

    #[test]
    fn the_shell_gets_minis_window_classes_before_its_first_paint() {
        assert_eq!(html_classes("macos", true), ["mini-macos", "mini-pop", "mini-standalone", "mini-vibrant"]);
        assert_eq!(html_classes("windows", false), ["mini-windows", "mini-pop", "mini-standalone"]);
        let mac = init_script("t", 1, "macos", "a", "b", "n", false, true);
        assert!(mac.contains("vibrant: true"));
        assert!(mac.contains(r#"(["mini-macos","mini-pop","mini-standalone","mini-vibrant"])"#), "{mac}");
        // The same snippet Mini's own windows use, inside the top-frame guard, ahead of the shell's code.
        assert!(mac.contains(&crate::scripts::html_classes_script(&html_classes("macos", true))));
        assert!(mac.starts_with("(function(){if(window.top!==window.self)return;"));
        let linux = init_script("t", 1, "linux", "a", "b", "n", false, false);
        assert!(linux.contains(r#"(["mini-linux","mini-pop","mini-standalone"])"#) && !linux.contains("mini-vibrant") && !linux.contains("mini-desktop"));
    }

    #[test]
    fn shell_messages_are_tiny_and_checked() {
        assert_eq!(parse_shell_message(r#"{"t":"close"}"#), Some(ShellMessage::Close));
        assert_eq!(parse_shell_message(r#"{"t":"title","title":" Notes\u0007 "}"#), Some(ShellMessage::Title("Notes".into())));
        assert_eq!(parse_shell_message(r#"{"t":"title","title":"  "}"#), None);
        assert_eq!(parse_shell_message(r#"{"t":"open"}"#), None);
        assert_eq!(parse_shell_message("close"), None);
        assert_eq!(parse_shell_message(&format!(r#"{{"t":"title","title":"{}"}}"#, "x".repeat(5000))), None);
    }

    #[test]
    fn the_shells_window_messages_move_and_size_the_window() {
        use crate::ipc::Appearance;
        let op = |op: &str| parse_shell_message(&format!(r#"{{"type":"window","op":"{op}"}}"#));
        assert_eq!(op("startDrag"), Some(ShellMessage::StartDrag));
        assert_eq!(op("titleDoubleClick"), Some(ShellMessage::TitleDoubleClick));
        assert_eq!(op("minimize"), Some(ShellMessage::Minimize));
        assert_eq!(op("zoom"), Some(ShellMessage::Zoom));
        assert_eq!(op("close"), Some(ShellMessage::Close));
        for (value, a) in [("system", Appearance::System), ("light", Appearance::Light), ("dark", Appearance::Dark)] {
            assert_eq!(parse_shell_message(&format!(r#"{{"type":"window","op":"appearance","value":"{value}"}}"#)), Some(ShellMessage::Appearance(a)));
        }
        assert_eq!(parse_shell_message(r#"{"type":"window","op":"appearance","value":"sepia"}"#), None);
        assert_eq!(parse_shell_message(r#"{"type":"window","op":"appearance"}"#), None);
        // What a main window or a pop-out may ask, but a standalone app has nothing to do with: refused.
        assert_eq!(parse_shell_message(r#"{"type":"window","op":"unsaved","value":true}"#), Some(ShellMessage::Unsaved(true)));
        for refused in ["moveBack", "showMain", "firstPaint", "forceGlass", "float", "nonsense"] {
            assert_eq!(op(refused), None, "{refused}");
        }
        assert_eq!(parse_shell_message(r#"{"type":"window","op":"title","value":"Notes"}"#), None);
        assert_eq!(parse_shell_message(r#"{"type":"windows"}"#), None);
        assert_eq!(parse_shell_message(r#"{"type":"openExternal","url":"https://example.com"}"#), None);
        assert_eq!(parse_shell_message(r#"{"type":"window.open","appId":"a","viewId":"b","nonce":"n"}"#), None);
        assert_eq!(parse_shell_message(r#"{"op":"zoom"}"#), None);
        // The 4 KiB limit holds for these too.
        let padded = format!(r#"{{"type":"window","op":"zoom","pad":"{}"}}"#, "x".repeat(MAX_SHELL_MESSAGE));
        assert_eq!(parse_shell_message(&padded), None);
        let fits = format!(r#"{{"type":"window","op":"zoom","pad":"{}"}}"#, "x".repeat(100));
        assert_eq!(parse_shell_message(&fits), Some(ShellMessage::Zoom));
    }

    #[test]
    fn the_same_engine_failing_again_and_again_is_given_up_on() {
        use std::time::Instant;
        let now = Instant::now();
        let mut same = SameHost::default();
        assert!(same.answered_again(now));
        assert!(same.answered_again(now + Duration::from_secs(10)));
        assert!(!same.answered_again(now + Duration::from_secs(20)), "the third time within the span");
        // Spread out: each counts from the start again.
        let mut same = SameHost::default();
        for n in 0..10u64 {
            assert!(same.answered_again(now + SAME_HOST_SPAN * (n as u32 + 1)));
        }
        let mut same = SameHost::default();
        assert!(same.answered_again(now));
        assert!(same.answered_again(now));
        same.reset();
        assert!(same.answered_again(now));
    }

    #[test]
    fn window_state_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        // No folder (the app was removed): nothing is written, nothing comes back.
        let state = WindowState { width: 900.0, height: 600.0, x: Some(10.0), y: Some(20.0), ..WindowState::default() };
        save_window_state(dir.path(), "dev.mini.notes", &state);
        assert!(load_window_state(dir.path(), "dev.mini.notes").is_none());
        std::fs::create_dir_all(app_dir(dir.path(), "dev.mini.notes")).unwrap();
        save_window_state(dir.path(), "dev.mini.notes", &state);
        assert_eq!(load_window_state(dir.path(), "dev.mini.notes"), Some(state));
        let sane = WindowState { width: 100.0, height: f64::NAN, x: Some(-5000.0), y: Some(0.0), ..WindowState::default() }
            .sanitized_with(&[(0.0, 0.0, 1920.0, 1080.0)], MIN_SIZE, DEFAULT_SIZE);
        assert_eq!((sane.width, sane.height), (MIN_SIZE.0, DEFAULT_SIZE.1));
        assert_eq!(sane.x, Some(0.0));
    }

    #[test]
    fn beats_focus_quit_and_notice_a_gone_host() {
        assert_eq!(BeatResult::from_answer(200, br#"{"focus":true,"quit":false}"#), BeatResult::Answer(BeatAnswer { focus: true, quit: false }));
        assert_eq!(BeatResult::from_answer(200, b"{}"), BeatResult::Answer(BeatAnswer::default()));
        assert_eq!(BeatResult::from_answer(200, b"<html>"), BeatResult::Failed);
        assert_eq!(BeatResult::from_answer(404, b""), BeatResult::Refused(404));
        assert_eq!(BeatResult::from_answer(403, b""), BeatResult::Refused(403));
        assert_eq!(BeatResult::from_answer(429, b""), BeatResult::Failed);
        // Another Mini on the same port (it restarted with another token): not a refusal, a host that went away.
        assert_eq!(BeatResult::from_answer(401, b""), BeatResult::Failed);
        assert_eq!(BeatResult::from_answer(502, b""), BeatResult::Failed);

        let mut b = Beats::default();
        let ok = BeatResult::Answer(BeatAnswer::default());
        assert_eq!(b.next(BeatResult::Failed), BeatAction::Nothing);
        assert_eq!(b.next(BeatResult::Failed), BeatAction::Nothing);
        assert_eq!(b.next(ok), BeatAction::Nothing);
        assert_eq!(b.next(BeatResult::Failed), BeatAction::Nothing);
        assert_eq!(b.next(BeatResult::Failed), BeatAction::Nothing);
        assert_eq!(b.next(BeatResult::Failed), BeatAction::HostGone);
        let mut b = Beats::default();
        assert_eq!(b.next(BeatResult::Answer(BeatAnswer { focus: true, quit: false })), BeatAction::Focus);
        assert_eq!(b.next(BeatResult::Answer(BeatAnswer { focus: true, quit: true })), BeatAction::Quit);
        assert_eq!(b.next(BeatResult::Refused(404)), BeatAction::Quit);
    }

    #[test]
    fn answers_are_read_whole() {
        let plain = b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 13\r\n\r\n{\"quit\":true}";
        assert_eq!(parse_response(plain), Some((200, b"{\"quit\":true}".to_vec())));
        let chunked = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"fo\r\na\r\ncus\":true}\r\n0\r\n\r\n";
        assert_eq!(parse_response(chunked), Some((200, b"{\"focus\":true}".to_vec())));
        let closed = b"HTTP/1.0 404 Not Found\r\n\r\nnope";
        assert_eq!(parse_response(closed), Some((404, b"nope".to_vec())));
        assert_eq!(parse_response(b"garbage"), None);
        assert_eq!(parse_response(b"SSH-2.0\r\n\r\n"), None);
        let req = request("POST", "/api/v1/own-apps/a/beat", 7410, "msh_t", "{}");
        assert!(req.starts_with("POST /api/v1/own-apps/a/beat HTTP/1.1\r\nHost: 127.0.0.1:7410\r\nAuthorization: Bearer msh_t\r\n"));
        assert!(req.ends_with("Content-Length: 2\r\nConnection: close\r\n\r\n{}"));
    }

    #[test]
    fn a_beat_reaches_a_listening_host() {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let n = s.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 27\r\nConnection: close\r\n\r\n{\"focus\":true,\"quit\":false}").unwrap();
            req
        });
        assert_eq!(beat(port, "msh_x", "dev.mini.notes"), BeatResult::Answer(BeatAnswer { focus: true, quit: false }));
        let req = server.join().unwrap();
        assert!(req.starts_with("POST /api/v1/own-apps/dev.mini.notes/beat HTTP/1.1\r\n"));
        assert!(req.contains("Authorization: Bearer msh_x\r\n"));
        // Nobody listening.
        let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert_eq!(beat(free, "t", "a"), BeatResult::Failed);
    }

    #[test]
    fn mini_is_started_with_its_own_identity() {
        use mini_host::os::Os;
        let exe = Path::new("/Users/v/Applications/Mini Apps/Canvas.app/Contents/MacOS/mini");
        let bundled = MiniPlace { app: Some("/Applications/Mini.app".into()), exe: Some("/Applications/Mini.app/Contents/MacOS/mini".into()) };
        let (program, args) = background_command(Os::Mac, exe, &bundled, Path::new("/p")).unwrap();
        assert_eq!(program, Path::new("/usr/bin/open"));
        assert_eq!(args, ["-g", "-j", "/Applications/Mini.app", "--args", "--profile", "/p", "--for-own-apps"]);
        // A bare Mini binary is started directly; this executable never is on macOS.
        let bare = MiniPlace { app: None, exe: Some("/src/mini/target/debug/mini".into()) };
        assert_eq!(background_command(Os::Mac, exe, &bare, Path::new("/p")).unwrap().0, Path::new("/src/mini/target/debug/mini"));
        assert!(background_command(Os::Mac, exe, &MiniPlace::default(), Path::new("/p")).is_none());
        assert!(background_command(Os::Mac, exe, &MiniPlace { app: None, exe: Some(exe.to_path_buf()) }, Path::new("/p")).is_none());
        let (program, args) = background_command(Os::Linux, Path::new("/usr/bin/mini"), &MiniPlace::default(), Path::new("/home/v/.local/share/mini")).unwrap();
        assert_eq!(program, Path::new("/usr/bin/mini"));
        assert_eq!(args, ["--profile", "/home/v/.local/share/mini", "--for-own-apps"]);
        // Mini reads its own flag back from that command line (a start with no window and no Dock icon of its own).
        assert!(crate::background::for_own_apps_flag(std::iter::once(program.to_string_lossy().into_owned()).chain(args)));
        let (_, windows) = background_command(Os::Windows, Path::new("C:\\Mini\\mini.exe"), &MiniPlace::default(), Path::new("C:\\p")).unwrap();
        assert!(!windows.iter().any(|a| a == crate::login::BACKGROUND_FLAG), "the background setting has no say in it");
    }

    #[test]
    fn windows_shortcut_arguments_survive_quoting() {
        assert_eq!(windows_shortcut_arguments("dev.mini.notes", Path::new("C:\\Users\\v\\Mini")), "--app-window dev.mini.notes --profile C:\\Users\\v\\Mini");
        assert_eq!(windows_quote("C:\\Users\\Ann Lee\\Mini"), "\"C:\\Users\\Ann Lee\\Mini\"");
        // A trailing backslash must not swallow the closing quote.
        assert_eq!(windows_quote("C:\\My Mini\\"), "\"C:\\My Mini\\\\\"");
        assert_eq!(windows_quote("say \"hi\""), "\"say \\\"hi\\\"\"");
        assert_eq!(windows_quote(""), "\"\"");
    }
}
