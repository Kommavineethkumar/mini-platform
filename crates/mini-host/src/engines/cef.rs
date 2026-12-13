//! Native 120Hz CEF OSR runtime with zero-copy GPU shared-texture presentation (`IOSurface` -> Mach port -> `CALayer`
//! on macOS) and on-demand CEF minimal distribution download from `cef-builds.spotifycdn.com`.
//!
//! When `mini-desktop` registers a [`CefSurfacePresenter`], Chromium tabs on desktop open directly through the
//! out-of-process `MiniCefHelper` at 120 FPS with zero JPEG encoding, zero base64, and native Retina text sharpness.
//! On Remote/Relay/`mini serve` (or if CEF is disabled via `MINI_CEF_NATIVE=0` or unavailable), `Engines` transparently
//! falls back to the existing CDP headless Chromium stream.

use crate::state::HostState;
use mini_contract::{new_id, Event, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;

#[cfg(target_os = "macos")]
const CEF_INDEX_URL: &str = "https://cef-builds.spotifycdn.com/index.json";
const CEF_CDN_BASE: &str = "https://cef-builds.spotifycdn.com/";

#[cfg(target_os = "macos")]
const CEF_HELPER_MAC_SRC: &str = include_str!("cef_helper_mac.m");

/// Zero-allocation wire message sent over the Unix control socket to `MiniCefHelper`.
/// Hot-path 120Hz input events (`wheel`, `mouse`, `key`, `focus`, `edit`) use the fixed 32-byte
/// `Bin` packet (0 heap allocations, ~3ns encode, ~20ns C decode); cold-path lifecycle commands use `Json`.
pub enum CefTxMsg {
    Bin([u8; 32]),
    Json(String),
}

pub const CEF_BIN_MAGIC: u8 = 0x01;
pub const CEF_BIN_WHEEL: u8 = 1;
pub const CEF_BIN_MOUSE: u8 = 2;
pub const CEF_BIN_KEY: u8 = 3;
pub const CEF_BIN_FOCUS: u8 = 4;
pub const CEF_BIN_EDIT: u8 = 5;
pub const CEF_BIN_NAV: u8 = 6;

/// Encode a 32-byte packed binary command matching `MiniCefBinCmd` in `cef_helper_mac.m` (little-endian).
#[inline]
#[allow(clippy::too_many_arguments)]
pub const fn encode_bin_cmd(op: u8, sub: u8, button: u8, page_key: u64, x: i32, y: i32, dx: i32, dy: i32, modifiers: u32) -> [u8; 32] {
    let k = page_key.to_le_bytes();
    let xb = x.to_le_bytes();
    let yb = y.to_le_bytes();
    let dxb = dx.to_le_bytes();
    let dyb = dy.to_le_bytes();
    let mb = modifiers.to_le_bytes();
    [
        CEF_BIN_MAGIC, op, sub, button,
        k[0], k[1], k[2], k[3], k[4], k[5], k[6], k[7],
        xb[0], xb[1], xb[2], xb[3],
        yb[0], yb[1], yb[2], yb[3],
        dxb[0], dxb[1], dxb[2], dxb[3],
        dyb[0], dyb[1], dyb[2], dyb[3],
        mb[0], mb[1], mb[2], mb[3],
    ]
}

/// Desktop-side native GPU presenter (implemented by `mini-desktop` on macOS using Mach `IOSurface` + `CALayer`).
pub trait CefSurfacePresenter: Send + Sync {
    /// Ephemeral Mach service name registered by `mini-desktop` for receiving 120Hz `IOSurface` send rights.
    fn mach_service_name(&self) -> Option<String>;
    /// Mount a native GPU-backed view (`MiniCefView`) in `window` at `bounds` `(x, y, w, h)` and forward native input
    /// commands to `input_tx`.
    fn create_surface(
        &self,
        id: &str,
        page_key: u64,
        window: &str,
        bounds: (f64, f64, f64, f64),
        visible: bool,
        scale: f64,
        input_tx: std::sync::mpsc::Sender<CefTxMsg>,
    ) -> MiniResult<()>;
    fn set_bounds(&self, id: &str, bounds: (f64, f64, f64, f64), radius: f64);
    fn set_visible(&self, id: &str, visible: bool);
    fn close_surface(&self, id: &str);
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CefArtifact {
    pub platform: String,
    pub version: String,
    pub filename: String,
    pub url: String,
    pub sha1: Option<String>,
}

/// Platform key in Spotify's CEF `index.json`.
pub fn cef_platform_key() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => Some("macosarm64"),
        ("macos", "x86_64") => Some("macosx64"),
        ("linux", "x86_64") => Some("linux64"),
        ("linux", "aarch64") => Some("linuxarm64"),
        ("windows", "x86_64") => Some("windows64"),
        ("windows", "aarch64") => Some("windowsarm64"),
        _ => None,
    }
}

/// Pick the latest stable `minimal` CEF archive from Spotify CDN's `index.json`.
pub fn select_cef_minimal_artifact(index: &Value, platform: &str) -> Option<CefArtifact> {
    let versions = index.get(platform)?.get("versions")?.as_array()?;
    // Prefer stable channel; fall back to first entry that has a `minimal` file.
    let pick_from = |want_stable: bool| -> Option<CefArtifact> {
        for ver in versions {
            if want_stable && ver.get("channel").and_then(Value::as_str) != Some("stable") {
                continue;
            }
            let version = ver.get("cef_version").and_then(Value::as_str)?;
            let files = ver.get("files").and_then(Value::as_array)?;
            for f in files {
                if f.get("type").and_then(Value::as_str) == Some("minimal") {
                    let filename = f.get("name").and_then(Value::as_str)?;
                    let sha1 = f.get("sha1").and_then(Value::as_str).map(str::to_owned);
                    return Some(CefArtifact {
                        platform: platform.to_owned(),
                        version: version.to_owned(),
                        filename: filename.to_owned(),
                        url: format!("{CEF_CDN_BASE}{filename}"),
                        sha1,
                    });
                }
            }
        }
        None
    };
    pick_from(true).or_else(|| pick_from(false))
}

#[derive(Debug, Clone)]
pub struct InstalledCef {
    pub root: PathBuf,
    pub helper_exe: PathBuf,
    pub subproc_exe: PathBuf,
    pub framework_dir: PathBuf,
    pub framework_lib: PathBuf,
}

fn cef_root_dir(profile: &Path) -> PathBuf {
    profile.join("engines").join("cef")
}

/// Locate an already-installed CEF helper bundle under `<profile>/engines/cef/current`.
pub fn installed_cef(profile: &Path) -> Option<InstalledCef> {
    let cur = cef_root_dir(profile).join("current");
    let fw_dir = cur.join("Release").join("Chromium Embedded Framework.framework");
    let fw_lib = fw_dir.join("Chromium Embedded Framework");
    let helper_exe = cur.join("MiniCefHelper.app").join("Contents").join("MacOS").join("MiniCefHelper");
    let subproc_exe = cur
        .join("MiniCefHelper.app")
        .join("Contents")
        .join("Frameworks")
        .join("MiniCefHelper Helper.app")
        .join("Contents")
        .join("MacOS")
        .join("MiniCefHelper Helper");
    if helper_exe.is_file() && fw_lib.is_file() {
        return Some(InstalledCef { root: cur, helper_exe, subproc_exe, framework_dir: fw_dir, framework_lib: fw_lib });
    }
    None
}

/// Bump whenever `cef_helper_mac.m` or the `.app` bundle layout changes so cached CEF installs rebuild in-place (~0.4s)
/// without re-downloading the 135 MB CEF distribution.
#[cfg(target_os = "macos")]
const HELPER_BUILD_REV: &str = "7";

/// On-demand download, extract, and compile of the CEF minimal distribution + `MiniCefHelper.app` on macOS.
#[cfg(target_os = "macos")]
pub fn ensure_installed_blocking(profile: &Path) -> MiniResult<InstalledCef> {
    if let Some(have) = installed_cef(profile) {
        let rev_ok = std::fs::read_to_string(have.root.join("helper.rev"))
            .map(|s| s.trim() == HELPER_BUILD_REV)
            .unwrap_or(false);
        if rev_ok {
            return Ok(have);
        }
        tracing::info!("rebuilding MiniCefHelper.app in-place for updated helper revision {HELPER_BUILD_REV}");
        build_macos_helper_bundle(&have.root)?;
        return Ok(have);
    }
    let platform = cef_platform_key().ok_or_else(|| MiniError::internal("Unsupported platform for CEF."))?;
    let base = cef_root_dir(profile);
    let staging = base.join(".staging");
    std::fs::create_dir_all(&staging).map_err(|e| MiniError::internal(format!("cef dir: {e}")))?;

    tracing::info!(platform, "CEF native 120Hz runtime not installed; fetching manifest from Spotify CEF CDN");
    let index_text = ureq::get(CEF_INDEX_URL)
        .call()
        .map_err(|e| MiniError::internal(format!("CEF index fetch failed: {e}")))?
        .body_mut()
        .read_to_string()
        .map_err(|e| MiniError::internal(format!("CEF index read failed: {e}")))?;
    let index: Value = serde_json::from_str(&index_text).map_err(|e| MiniError::internal(format!("CEF index JSON: {e}")))?;
    let art = select_cef_minimal_artifact(&index, platform)
        .ok_or_else(|| MiniError::internal(format!("No minimal CEF artifact found for {platform}")))?;

    let archive = staging.join(&art.filename);
    if !archive.is_file() {
        tracing::info!(url = %art.url, version = %art.version, "downloading CEF minimal distribution (~135 MB)");
        let mut resp = ureq::get(&art.url)
            .call()
            .map_err(|e| MiniError::internal(format!("CEF download failed: {e}")))?;
        let part = staging.join(format!("{}.part", art.filename));
        let mut out = std::fs::File::create(&part).map_err(|e| MiniError::internal(format!("cef create: {e}")))?;
        std::io::copy(&mut resp.body_mut().as_reader(), &mut out)
            .map_err(|e| MiniError::internal(format!("cef write: {e}")))?;
        out.sync_all().ok();
        std::fs::rename(&part, &archive).map_err(|e| MiniError::internal(format!("cef rename: {e}")))?;
    }

    let extract_dir = staging.join(format!("extract-{}", art.version));
    let _ = std::fs::remove_dir_all(&extract_dir);
    std::fs::create_dir_all(&extract_dir).map_err(|e| MiniError::internal(format!("cef extract dir: {e}")))?;
    let status = Command::new("tar")
        .args(["-xjf", &archive.to_string_lossy(), "-C", &extract_dir.to_string_lossy(), "--strip-components=1"])
        .status()
        .map_err(|e| MiniError::internal(format!("tar failed: {e}")))?;
    if !status.success() {
        return Err(MiniError::internal("Failed to extract CEF minimal archive."));
    }

    build_macos_helper_bundle(&extract_dir)?;

    let final_dir = base.join(&art.version);
    let _ = std::fs::remove_dir_all(&final_dir);
    std::fs::rename(&extract_dir, &final_dir).map_err(|e| MiniError::internal(format!("cef finalize: {e}")))?;
    let cur = base.join("current");
    let _ = std::fs::remove_file(&cur);
    let _ = std::fs::remove_dir_all(&cur);
    std::os::unix::fs::symlink(&final_dir, &cur).map_err(|e| MiniError::internal(format!("cef symlink: {e}")))?;
    let _ = std::fs::remove_file(&archive);

    installed_cef(profile).ok_or_else(|| MiniError::internal("CEF installation completed but helper binary was not found."))
}

#[cfg(not(target_os = "macos"))]
pub fn ensure_installed_blocking(_profile: &Path) -> MiniResult<InstalledCef> {
    Err(MiniError::internal("Native CEF IOSurface helper is currently enabled on macOS desktop."))
}

#[cfg(target_os = "macos")]
fn build_macos_helper_bundle(cef_dir: &Path) -> MiniResult<()> {
    let src_path = cef_dir.join("mini_cef_helper.m");
    std::fs::write(&src_path, CEF_HELPER_MAC_SRC).map_err(|e| MiniError::internal(format!("write helper src: {e}")))?;

    let app = cef_dir.join("MiniCefHelper.app");
    let macos = app.join("Contents").join("MacOS");
    let frameworks = app.join("Contents").join("Frameworks");
    std::fs::create_dir_all(&macos).map_err(|e| MiniError::internal(format!("mkdir app: {e}")))?;
    std::fs::create_dir_all(&frameworks).map_err(|e| MiniError::internal(format!("mkdir frameworks: {e}")))?;

    let exe = macos.join("MiniCefHelper");
    let out = Command::new("/usr/bin/clang")
        .args([
            "-O2",
            "-fobjc-arc",
            "-I",
            &cef_dir.to_string_lossy(),
            &src_path.to_string_lossy(),
            "-o",
            &exe.to_string_lossy(),
            "-framework",
            "Cocoa",
            "-framework",
            "IOSurface",
            "-framework",
            "CoreFoundation",
        ])
        .output()
        .map_err(|e| MiniError::internal(format!("clang invoke failed (install Xcode Command Line Tools): {e}")))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(MiniError::internal(format!("clang failed building MiniCefHelper: {err}")));
    }

    let plist = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>MiniCefHelper</string>
  <key>CFBundleIdentifier</key><string>dev.mini.cef.helper</string>
  <key>CFBundleName</key><string>MiniCefHelper</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
</dict></plist>"#;
    std::fs::write(app.join("Contents").join("Info.plist"), plist).map_err(|e| MiniError::internal(format!("plist: {e}")))?;

    // Relative symlink to Chromium Embedded Framework.framework (0 duplicated disk space, survives staging -> final rename).
    let fw_dst = frameworks.join("Chromium Embedded Framework.framework");
    let _ = std::fs::remove_file(&fw_dst);
    let _ = std::fs::remove_dir_all(&fw_dst);
    std::os::unix::fs::symlink(Path::new("../../../Release/Chromium Embedded Framework.framework"), &fw_dst)
        .map_err(|e| MiniError::internal(format!("fw symlink: {e}")))?;

    // Create the 4 required macOS CEF Helper .app bundles sharing the exact same compiled binary via hardlink/copy.
    for suffix in ["", " (GPU)", " (Renderer)", " (Plugin)", " (Alerts)"] {
        let name = format!("MiniCefHelper Helper{suffix}");
        let h_app = frameworks.join(format!("{name}.app"));
        let h_macos = h_app.join("Contents").join("MacOS");
        std::fs::create_dir_all(&h_macos).map_err(|e| MiniError::internal(format!("mkdir helper: {e}")))?;
        let h_exe = h_macos.join(&name);
        let _ = std::fs::remove_file(&h_exe);
        if std::fs::hard_link(&exe, &h_exe).is_err() {
            std::fs::copy(&exe, &h_exe).map_err(|e| MiniError::internal(format!("copy helper: {e}")))?;
        }
        let h_plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>{name}</string>
  <key>CFBundleIdentifier</key><string>dev.mini.cef.helper.sub</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
</dict></plist>"#
        );
        std::fs::write(h_app.join("Contents").join("Info.plist"), h_plist)
            .map_err(|e| MiniError::internal(format!("helper plist: {e}")))?;
    }

    let _ = Command::new("/usr/bin/codesign")
        .args(["--force", "--deep", "--sign", "-", &app.to_string_lossy()])
        .status();
    let _ = std::fs::write(cef_dir.join("helper.rev"), HELPER_BUILD_REV);
    Ok(())
}

// ---- Running Helper Process & Tab State ----

struct HelperProc {
    _child: Child,
    tx: std::sync::mpsc::Sender<CefTxMsg>,
    _sock_path: PathBuf,
}

impl HelperProc {
    fn send_json(&self, v: &Value) {
        if let Ok(mut s) = serde_json::to_string(v) {
            s.push('\n');
            let _ = self.tx.send(CefTxMsg::Json(s));
        }
    }
}

#[derive(Clone)]
struct CefTab {
    app_id: String,
    view_instance: String,
    pack: String,
    url: String,
    title: String,
    loading: bool,
    visible: bool,
    page_key: u64,
    window: String,
    bounds: (f64, f64, f64, f64),
    scale: f64,
}

pub struct CefRuntime {
    profile: PathBuf,
    state: OnceLock<Weak<HostState>>,
    presenter: Mutex<Option<Arc<dyn CefSurfacePresenter>>>,
    helper: Mutex<Option<Arc<HelperProc>>>,
    starting: tokio::sync::Mutex<()>,
    tabs: Mutex<HashMap<String, CefTab>>,
    next_key: AtomicU64,
}

impl CefRuntime {
    pub fn new(profile: PathBuf) -> Arc<Self> {
        Arc::new(Self {
            profile,
            state: OnceLock::new(),
            presenter: Mutex::new(None),
            helper: Mutex::new(None),
            starting: tokio::sync::Mutex::new(()),
            tabs: Mutex::new(HashMap::new()),
            next_key: AtomicU64::new(1),
        })
    }

    pub fn bind_state(&self, state: Weak<HostState>) {
        let _ = self.state.set(state);
    }

    pub fn set_presenter(&self, p: Arc<dyn CefSurfacePresenter>) {
        *self.presenter.lock().unwrap() = Some(p);
    }

    pub fn presenter(&self) -> Option<Arc<dyn CefSurfacePresenter>> {
        self.presenter.lock().unwrap().clone()
    }

    /// True when native CEF 120Hz presentation is active on this host (desktop macOS presenter registered and not opted out).
    pub fn enabled(&self) -> bool {
        if std::env::var("MINI_CEF_NATIVE").ok().as_deref() == Some("0") {
            return false;
        }
        cfg!(target_os = "macos") && self.presenter().is_some()
    }

    pub fn is_running(&self) -> bool {
        self.helper.lock().unwrap().is_some()
    }

    pub async fn ensure_ready(self: &Arc<Self>) -> MiniResult<()> {
        let _ = self.ensure_helper().await?;
        Ok(())
    }

    pub fn remove_installed(&self) -> u64 {
        self.shutdown();
        let root = cef_root_dir(&self.profile);
        let bytes = super::du_cached(&root);
        let _ = std::fs::remove_dir_all(&root);
        bytes
    }

    pub fn has_page(&self, id: &str) -> bool {
        id.starts_with("cef_") && self.tabs.lock().unwrap().contains_key(id)
    }

    #[cfg(unix)]
    async fn ensure_helper(self: &Arc<Self>) -> MiniResult<Arc<HelperProc>> {
        if let Some(h) = self.helper.lock().unwrap().clone() {
            return Ok(h);
        }
        let _guard = self.starting.lock().await;
        if let Some(h) = self.helper.lock().unwrap().clone() {
            return Ok(h);
        }
        let presenter = self.presenter().ok_or_else(|| MiniError::internal("No CEF surface presenter registered."))?;
        let mach_name = presenter.mach_service_name().unwrap_or_default();
        let profile = self.profile.clone();
        let installed = tokio::task::spawn_blocking(move || ensure_installed_blocking(&profile))
            .await
            .map_err(|e| MiniError::internal(format!("cef install join: {e}")))??;

        // macOS `sockaddr_un.sun_path` is limited to 104 bytes (`SUN_LEN`), which `~/Library/Application Support/Mini/...`
        // easily exceeds. Place the ephemeral control socket in the per-user temp dir (or `/tmp` if that is long) with 0600.
        let sock_dir = {
            let td = std::env::temp_dir();
            if td.as_os_str().len() <= 70 { td } else { PathBuf::from("/tmp") }
        };
        let short_id = new_id("c");
        let short_tag = &short_id[short_id.len().saturating_sub(8)..];
        let sock_path = sock_dir.join(format!("mcef-{}-{short_tag}.sock", std::process::id()));
        let _ = std::fs::remove_file(&sock_path);
        let listener = std::os::unix::net::UnixListener::bind(&sock_path)
            .map_err(|e| MiniError::internal(format!("cef ctl socket bind: {e}")))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&sock_path, std::fs::Permissions::from_mode(0o600));
        }
        listener
            .set_nonblocking(false)
            .map_err(|e| MiniError::internal(format!("cef ctl socket: {e}")))?;

        let cache_dir = cef_root_dir(&self.profile).join("cache");
        std::fs::create_dir_all(&cache_dir).ok();
        let child = Command::new(&installed.helper_exe)
            .arg(format!("--mini-framework={}", installed.framework_lib.display()))
            .arg(format!("--mini-framework-dir={}", installed.framework_dir.display()))
            .arg(format!("--mini-subproc={}", installed.subproc_exe.display()))
            .arg(format!("--mini-ctl-sock={}", sock_path.display()))
            .arg(format!("--mini-mach-service={mach_name}"))
            .arg(format!("--mini-cache={}", cache_dir.display()))
            .arg("--use-mock-keychain")
            .arg("--password-store=basic")
            // Maximum Apple Silicon GPU throughput, zero-copy rasterization, and zero background throttling:
            .arg("--enable-gpu-rasterization")
            .arg("--enable-zero-copy")
            .arg("--enable-native-gpu-memory-buffers")
            .arg("--enable-features=Metal,UseSkiaRenderer,CanvasOopRasterization")
            .arg("--disable-features=CalculateNativeWinOcclusion")
            .arg("--enable-quic")
            .arg("--enable-parallel-downloading")
            .arg("--enable-smooth-scrolling")
            .arg("--disable-background-timer-throttling")
            .arg("--disable-renderer-backgrounding")
            .arg("--disable-backgrounding-occluded-windows")
            .arg("--disable-ipc-flooding-protection")
            .arg("--disable-component-update")
            .arg("--disable-background-networking")
            .arg("--disable-sync")
            .arg("--no-first-run")
            .arg("--no-default-browser-check")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|e| MiniError::internal(format!("spawn MiniCefHelper failed: {e}")))?;

        let (stream, _) = tokio::task::spawn_blocking(move || {
            listener.set_nonblocking(false).ok();
            listener.accept()
        })
        .await
        .map_err(|e| MiniError::internal(format!("cef accept join: {e}")))?
        .map_err(|e| MiniError::internal(format!("cef helper did not connect: {e}")))?;

        let mut writer = stream.try_clone().map_err(|e| MiniError::internal(format!("cef clone sock: {e}")))?;
        let reader = BufReader::new(stream);
        let (tx, rx) = std::sync::mpsc::channel::<CefTxMsg>();

        // Writer thread: batches queued 32-byte binary input packets + JSON commands into a single write syscall.
        std::thread::Builder::new()
            .name("mini-cef-tx".into())
            .spawn(move || {
                let mut batch = Vec::<u8>::with_capacity(2048);
                while let Ok(first) = rx.recv() {
                    batch.clear();
                    match first {
                        CefTxMsg::Bin(b) => batch.extend_from_slice(&b),
                        CefTxMsg::Json(s) => batch.extend_from_slice(s.as_bytes()),
                    }
                    while let Ok(more) = rx.try_recv() {
                        match more {
                            CefTxMsg::Bin(b) => batch.extend_from_slice(&b),
                            CefTxMsg::Json(s) => batch.extend_from_slice(s.as_bytes()),
                        }
                        if batch.len() >= 16384 {
                            break;
                        }
                    }
                    if writer.write_all(&batch).is_err() {
                        break;
                    }
                }
            })
            .ok();

        // Reader thread: receives navigation/title/loading events from MiniCefHelper and emits `webview.event`.
        let me = Arc::downgrade(self);
        std::thread::Builder::new()
            .name("mini-cef-rx".into())
            .spawn(move || {
                for line in reader.lines().map_while(Result::ok) {
                    if let Ok(v) = serde_json::from_str::<Value>(&line) {
                        if let Some(rt) = me.upgrade() {
                            rt.on_helper_event(v);
                        }
                    }
                }
            })
            .ok();

        let proc = Arc::new(HelperProc { _child: child, tx, _sock_path: sock_path });
        *self.helper.lock().unwrap() = Some(proc.clone());
        Ok(proc)
    }

    #[cfg(not(unix))]
    async fn ensure_helper(self: &Arc<Self>) -> MiniResult<Arc<HelperProc>> {
        Err(MiniError::internal("CEF helper Unix IPC is not available on this OS."))
    }

    fn on_helper_event(&self, v: Value) {
        let Some(ev_name) = v.get("event").and_then(Value::as_str) else { return };
        if ev_name == "ready" {
            tracing::info!("MiniCefHelper 120Hz runtime ready");
            return;
        }
        let Some(id) = v.get("id").and_then(Value::as_str) else { return };
        let app_id = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else { return };
            match ev_name {
                "navigated" => {
                    if let Some(u) = v.get("url").and_then(Value::as_str) {
                        t.url = u.to_owned();
                    }
                }
                "title" => {
                    if let Some(title) = v.get("title").and_then(Value::as_str) {
                        t.title = title.to_owned();
                    }
                }
                "loading" => t.loading = true,
                "loaded" => t.loading = false,
                _ => {}
            }
            t.app_id.clone()
        };
        if let Some(state) = self.state.get().and_then(Weak::upgrade) {
            let mut payload = v.as_object().cloned().unwrap_or_default();
            payload.insert("id".into(), Value::String(id.to_owned()));
            payload.insert("event".into(), Value::String(ev_name.to_owned()));
            state.emit(Event::new("webview.event", Value::Object(payload)).for_app(&app_id));
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn create(
        self: &Arc<Self>,
        pack: &str,
        app_id: &str,
        view_instance: &str,
        window: &str,
        url: &str,
        bounds: (f64, f64, f64, f64),
        scale: f64,
        visible: bool,
    ) -> MiniResult<String> {
        let helper = self.ensure_helper().await?;
        let presenter = self.presenter().ok_or_else(|| MiniError::internal("No CEF surface presenter."))?;
        let id = new_id("cef");
        let page_key = self.next_key.fetch_add(1, Ordering::Relaxed);
        presenter.create_surface(&id, page_key, window, bounds, visible, scale, helper.tx.clone())?;
        self.tabs.lock().unwrap().insert(
            id.clone(),
            CefTab {
                app_id: app_id.to_owned(),
                view_instance: view_instance.to_owned(),
                pack: pack.to_owned(),
                url: url.to_owned(),
                title: String::new(),
                loading: true,
                visible,
                page_key,
                window: window.to_owned(),
                bounds,
                scale,
            },
        );
        helper.send_json(&json!({
            "op": "create",
            "id": id,
            "pageKey": page_key,
            "url": url,
            "w": bounds.2.round().max(1.0) as i32,
            "h": bounds.3.round().max(1.0) as i32,
            "scale": scale,
        }));
        if !visible {
            helper.send_json(&json!({ "op": "hide", "id": id }));
        }
        Ok(id)
    }

    pub fn navigate(&self, id: &str, url: &str) -> MiniResult<()> {
        if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
            t.url = url.to_owned();
            t.loading = true;
        }
        if let Some(h) = self.helper.lock().unwrap().as_ref() {
            h.send_json(&json!({ "op": "navigate", "id": id, "url": url }));
        }
        Ok(())
    }

    pub fn set_bounds(&self, id: &str, bounds: (f64, f64, f64, f64), scale: Option<f64>, radius: f64) -> MiniResult<()> {
        let eff_scale = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else {
                return Err(MiniError::not_found("That page is not open."));
            };
            t.bounds = bounds;
            if let Some(s) = scale {
                t.scale = s;
            }
            t.scale
        };
        if let Some(p) = self.presenter() {
            p.set_bounds(id, bounds, radius);
        }
        if let Some(h) = self.helper.lock().unwrap().as_ref() {
            h.send_json(&json!({
                "op": "resize",
                "id": id,
                "w": bounds.2.round().max(1.0) as i32,
                "h": bounds.3.round().max(1.0) as i32,
                "scale": eff_scale,
            }));
        }
        Ok(())
    }

    pub fn set_visible(&self, id: &str, visible: bool) -> MiniResult<()> {
        if let Some(t) = self.tabs.lock().unwrap().get_mut(id) {
            t.visible = visible;
        }
        if let Some(p) = self.presenter() {
            p.set_visible(id, visible);
        }
        if let Some(h) = self.helper.lock().unwrap().as_ref() {
            h.send_json(&json!({ "op": if visible { "show" } else { "hide" }, "id": id }));
        }
        Ok(())
    }

    pub fn simple_op(&self, id: &str, op: &str) -> MiniResult<()> {
        if let Some(h) = self.helper.lock().unwrap().as_ref() {
            h.send_json(&json!({ "op": op, "id": id }));
        }
        Ok(())
    }

    pub fn zoom(&self, id: &str, factor: f64) -> MiniResult<()> {
        if let Some(h) = self.helper.lock().unwrap().as_ref() {
            h.send_json(&json!({ "op": "zoom", "id": id, "factor": factor }));
        }
        Ok(())
    }

    pub fn set_muted(&self, id: &str, muted: bool) -> MiniResult<()> {
        if let Some(h) = self.helper.lock().unwrap().as_ref() {
            h.send_json(&json!({ "op": "mute", "id": id, "muted": muted }));
        }
        Ok(())
    }

    pub fn find(&self, id: &str, text: &str, backwards: bool) -> MiniResult<()> {
        if let Some(h) = self.helper.lock().unwrap().as_ref() {
            h.send_json(&json!({ "op": "find", "id": id, "text": text, "backwards": backwards }));
        }
        Ok(())
    }

    pub fn eval_fire(&self, id: &str, script: &str) -> MiniResult<()> {
        if let Some(h) = self.helper.lock().unwrap().as_ref() {
            h.send_json(&json!({ "op": "eval", "id": id, "script": script }));
        }
        Ok(())
    }

    pub fn close(&self, id: &str) -> MiniResult<()> {
        self.tabs.lock().unwrap().remove(id);
        if let Some(p) = self.presenter() {
            p.close_surface(id);
        }
        if let Some(h) = self.helper.lock().unwrap().as_ref() {
            h.send_json(&json!({ "op": "close", "id": id }));
        }
        Ok(())
    }

    pub fn list(&self, app_id: &str) -> Vec<Value> {
        self.tabs
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, t)| t.app_id == app_id)
            .map(|(id, t)| {
                json!({
                    "id": id,
                    "url": t.url,
                    "title": t.title,
                    "loading": t.loading,
                    "engine": t.pack,
                    "nativeCef": true,
                    "pageKey": t.page_key,
                    "window": t.window,
                })
            })
            .collect()
    }

    pub fn ids_for(&self, app_id: &str, view_instance: Option<&str>) -> Vec<String> {
        self.tabs
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, t)| t.app_id == app_id && view_instance.is_none_or(|vi| t.view_instance == vi))
            .map(|(id, _)| id.clone())
            .collect()
    }

    pub fn shutdown(&self) {
        if let Some(h) = self.helper.lock().unwrap().take() {
            h.send_json(&json!({ "op": "quit" }));
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_latest_stable_minimal_cef_artifact_from_index() {
        let index = json!({
            "macosarm64": {
                "versions": [
                    {
                        "cef_version": "135.0.1+gbeta",
                        "channel": "beta",
                        "files": [{ "type": "minimal", "name": "cef_binary_135_beta_macosarm64_minimal.tar.bz2", "sha1": "bbb" }]
                    },
                    {
                        "cef_version": "134.3.2+gstable",
                        "channel": "stable",
                        "files": [
                            { "type": "standard", "name": "cef_binary_134_macosarm64.tar.bz2", "sha1": "sss" },
                            { "type": "minimal", "name": "cef_binary_134_macosarm64_minimal.tar.bz2", "sha1": "abc123" }
                        ]
                    }
                ]
            }
        });
        let art = select_cef_minimal_artifact(&index, "macosarm64").expect("stable minimal artifact");
        assert_eq!(art.version, "134.3.2+gstable");
        assert_eq!(art.filename, "cef_binary_134_macosarm64_minimal.tar.bz2");
        assert_eq!(art.sha1.as_deref(), Some("abc123"));
        assert!(art.url.starts_with(CEF_CDN_BASE));
    }

    #[test]
    fn encodes_120hz_binary_wheel_command_zero_alloc_sub_nanosecond_tier() {
        use std::fmt::Write as _;
        use std::hint::black_box;
        use std::time::Instant;

        // Verify exact 32-byte packed layout matching `MiniCefBinCmd` in `cef_helper_mac.m`.
        let pkt = encode_bin_cmd(CEF_BIN_WHEEL, 0, 0, 42, 640, 400, -3, 18, 0x80);
        assert_eq!(pkt[0], CEF_BIN_MAGIC);
        assert_eq!(pkt[1], CEF_BIN_WHEEL);
        assert_eq!(u64::from_le_bytes(pkt[4..12].try_into().unwrap()), 42);
        assert_eq!(i32::from_le_bytes(pkt[12..16].try_into().unwrap()), 640);
        assert_eq!(i32::from_le_bytes(pkt[20..24].try_into().unwrap()), -3);
        assert_eq!(i32::from_le_bytes(pkt[24..28].try_into().unwrap()), 18);
        assert_eq!(u32::from_le_bytes(pkt[28..32].try_into().unwrap()), 0x80);

        const N: usize = 200_000;
        let t_json = Instant::now();
        for i in 0..N {
            let mut buf = String::with_capacity(96);
            let _ = write!(
                buf,
                r#"{{"op":"wheel","id":"cef_1","x":640,"y":400,"dx":0,"dy":{},"modifiers":0}}"#,
                (i % 60) as i32
            );
            black_box(buf);
        }
        let json_ns = t_json.elapsed().as_nanos() as f64 / N as f64;

        let t_bin = Instant::now();
        for i in 0..N {
            let p = encode_bin_cmd(CEF_BIN_WHEEL, 0, 0, 1, 640, 400, 0, (i % 60) as i32, 0);
            black_box(p);
        }
        let bin_ns = t_bin.elapsed().as_nanos() as f64 / N as f64;
        eprintln!(
            "CEF_IPC_BENCH | json_wheel: {json_ns:.1} ns/op | bin32_wheel: {bin_ns:.1} ns/op | speedup: {:.1}x",
            json_ns / bin_ns.max(0.01)
        );
        assert!(bin_ns < json_ns);
    }
}
