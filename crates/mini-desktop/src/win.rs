//! Windows (WebView2) support: everything that is not the same as on the other platforms. The window, the shell
//! and the pages are wry + Tao as elsewhere (`native.rs`); this file holds the pieces wry does not give us:
//!
//! * the window backdrop (Mica or Acrylic through `window-vibrancy`) and the dark title bar,
//! * `CapturePreview` snapshots (occlusion and `capture`),
//! * the cookie manager (`cookies.export` / `cookies.import`),
//! * the downloads folder, opening a link in the default browser, a random nonce, the console, and the
//!   check that the WebView2 runtime is installed.
//!
//! All of it runs on the main (UI) thread, which is a single-threaded COM apartment: WebView2's completion
//! handlers are called later from that thread's message loop (Tao's), so nothing here blocks or pumps.

use crate::cookies::{self, Cookie, Report};
use crate::ipc::Appearance;
use std::path::PathBuf;
use tao::window::{Theme, Window};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2, ICoreWebView2CookieManager, ICoreWebView2_2, COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG, COREWEBVIEW2_COOKIE_SAME_SITE_KIND,
};
use webview2_com::{take_pwstr, CapturePreviewCompletedHandler, GetCookiesCompletedHandler};
use windows::core::{Interface, BOOL, HSTRING, PCWSTR, PWSTR};
use windows::Win32::System::Com::{CoTaskMemFree, IStream, STREAM_SEEK_SET};
use windows::Win32::UI::Shell::{SHCreateMemStream, SHGetKnownFolderPath, ShellExecuteW, FOLDERID_Downloads, KF_FLAG_DEFAULT};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

/// "Animation effects" in Windows' accessibility settings.
pub fn animation_effects() -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPI_GETCLIENTAREAANIMATION, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS};
    let mut on = windows::core::BOOL(1);
    // SAFETY: this setting writes one BOOL, and `on` is one. Refused, it keeps the default.
    let _ = unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some((&raw mut on).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) };
    on.as_bool()
}

/// Battery saver is on.
pub fn battery_saver() -> bool {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut now = SYSTEM_POWER_STATUS::default();
    // SAFETY: the call fills the struct it is given.
    unsafe { GetSystemPowerStatus(&mut now) }.is_ok() && now.SystemStatusFlag == 1
}

/// The part of the screen at this physical point that windows may use (without the taskbar), physical `(x, y, w, h)`.
pub fn work_area_at(x: f64, y: f64) -> Option<(f64, f64, f64, f64)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    // SAFETY: a plain query; `info` is a live struct of the size it says it is.
    let ok = unsafe { GetMonitorInfoW(MonitorFromPoint(POINT { x: x as i32, y: y as i32 }, MONITOR_DEFAULTTONEAREST), &mut info) };
    let r = info.rcWork;
    (ok.as_bool() && r.right > r.left && r.bottom > r.top).then(|| (f64::from(r.left), f64::from(r.top), f64::from(r.right - r.left), f64::from(r.bottom - r.top)))
}

/// What sits behind the window's content (the saved choice and its override live in `window_state`, which every
/// platform builds and tests).
pub use crate::window_state::Backdrop;

/// The backdrop this launch asks for: `MINI_WINDOWS_BACKDROP` when it names one, else the choice saved from Settings.
/// It is opt-in because a transparent window cannot be tried out on every machine in advance.
pub fn wanted_backdrop(profile: &std::path::Path) -> Backdrop {
    Backdrop::env_override().unwrap_or_else(|| Backdrop::load(profile))
}

fn theme_of(a: Appearance) -> Option<Theme> {
    match a {
        Appearance::Light => Some(Theme::Light),
        Appearance::Dark => Some(Theme::Dark),
        Appearance::System => None,
    }
}

/// Apply the backdrop; returns the one that really is in effect (`None` when the system cannot do it).
pub fn apply_backdrop(window: &Window, want: Backdrop) -> Backdrop {
    let r = match want {
        Backdrop::None => return Backdrop::None,
        Backdrop::Mica => window_vibrancy::apply_mica(window, None),
        Backdrop::Acrylic => window_vibrancy::apply_acrylic(window, Some((24, 24, 28, 160))),
    };
    match r {
        Ok(()) => want,
        Err(e) => {
            tracing::warn!("the window backdrop {want:?} is not available here ({e}); using an opaque window");
            Backdrop::None
        }
    }
}

/// Follow the shell's theme: the title bar (and the Mica material, which follows the window's theme).
pub fn set_appearance(window: &Window, appearance: Appearance, backdrop: Backdrop) {
    window.set_theme(theme_of(appearance));
    if backdrop == Backdrop::Mica {
        let dark = match appearance {
            Appearance::Dark => Some(true),
            Appearance::Light => Some(false),
            Appearance::System => None,
        };
        let _ = window_vibrancy::apply_mica(window, dark);
    }
}

/// Is the page's window shown (the controller's `IsVisible`)?
pub fn is_visible(controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller) -> bool {
    let mut v = BOOL(0);
    // SAFETY: a getter on a live interface.
    unsafe { controller.IsVisible(&mut v) }.is_ok() && v.as_bool()
}

/// Put a page above the window's other pages. Each page is a child window of its own; none takes the keyboard by it.
pub fn to_front(controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};
    let mut holder = HWND::default();
    // SAFETY: a getter on a live interface, then a call on the window it named; a window already gone answers with an error.
    unsafe {
        if controller.ParentWindow(&mut holder).is_ok() {
            let _ = SetWindowPos(holder, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE);
        }
    }
}

/// Mini shows a window and nothing else: when it was started by double click (it is the only process on its
/// console) the console window is not wanted. A shell session keeps its console, so logs still print there.
pub fn detach_console_if_alone() {
    use windows::Win32::System::Console::{FreeConsole, GetConsoleProcessList};
    let mut pids = [0u32; 4];
    // SAFETY: plain Win32 calls with a valid buffer.
    unsafe {
        if GetConsoleProcessList(&mut pids) == 1 {
            let _ = FreeConsole();
        }
    }
}

/// WebView2 is what shows every page. Windows 11 has it; Windows 10 usually does (it ships with Edge).
pub fn require_webview2() -> anyhow::Result<()> {
    match wry::webview_version() {
        Ok(v) => {
            tracing::debug!(version = %v, "WebView2 runtime found");
            Ok(())
        }
        Err(_) => anyhow::bail!(
            "Mini needs the Microsoft Edge WebView2 Runtime, which is not installed on this PC. \
             Install it from https://developer.microsoft.com/microsoft-edge/webview2/ (the Evergreen Runtime) and start Mini again. \
             Or run `mini serve` and open the address it prints in a browser."
        ),
    }
}

/// The person's Downloads folder (follows a redirected folder, such as OneDrive's), created on demand.
pub fn downloads_dir() -> Option<PathBuf> {
    // SAFETY: the returned string is owned by COM and freed right after it is copied.
    let known = unsafe {
        SHGetKnownFolderPath(&FOLDERID_Downloads, KF_FLAG_DEFAULT, None).ok().and_then(|p| {
            let s = p.to_string().ok();
            CoTaskMemFree(Some(p.0 as *const _));
            s
        })
    };
    let dir = known.map(PathBuf::from).or_else(|| std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join("Downloads")))?;
    let _ = std::fs::create_dir_all(&dir);
    Some(dir)
}

/// Open a link in the default browser. `url` must already be validated (http or https, no spaces). No shell
/// and no command line are involved, so characters such as `&` and `"` stay part of the address.
pub fn open_external(url: &str) -> Result<(), String> {
    shell_open(&HSTRING::from(url))
}

/// Open a file (such as an app shortcut) with its default handler. `path` must already be validated.
pub fn open_path(path: &std::path::Path) -> Result<(), String> {
    // Canonical paths carry the `\\?\` prefix, which the shell does not reliably accept for drive paths.
    let text = path.to_string_lossy();
    let plain = text.strip_prefix(r"\\?\").filter(|rest| !rest.starts_with("UNC\\")).unwrap_or(&text);
    shell_open(&HSTRING::from(plain))
}

fn shell_open(target: &HSTRING) -> Result<(), String> {
    // SAFETY: strings outlive the call; a result above 32 is success (the documented ShellExecute convention).
    let r = unsafe { ShellExecuteW(None, windows::core::w!("open"), target, PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    if r.0 as isize > 32 {
        Ok(())
    } else {
        Err(format!("ShellExecute returned {}", r.0 as isize))
    }
}

/// Fill `buf` from the system's random number generator.
pub fn fill_random(buf: &mut [u8]) -> bool {
    use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
    // SAFETY: the buffer is valid for its length; the system RNG needs no algorithm handle.
    unsafe { BCryptGenRandom(None, buf, BCRYPT_USE_SYSTEM_PREFERRED_RNG).is_ok() }
}

// ------------------------------------------------------------------------------------------ snapshots

type SnapDone = Box<dyn FnOnce(Result<String, String>) + 'static>;

/// `CoreWebView2.CapturePreview` → JPEG (WebView2 picks the quality) → base64: what is drawn in the page right
/// now, at device pixels.
/// The completion handler runs on this thread later; nothing waits.
pub fn capture_jpeg(webview: &ICoreWebView2, done: SnapDone) {
    let Some(stream) = (unsafe { SHCreateMemStream(None) }) else {
        done(Err("no memory for the snapshot".into()));
        return;
    };
    let slot = std::rc::Rc::new(std::cell::RefCell::new(Some(done)));
    let handler = {
        let (slot, stream) = (slot.clone(), stream.clone());
        CapturePreviewCompletedHandler::create(Box::new(move |result| {
            if let Some(done) = slot.borrow_mut().take() {
                done(result.map_err(|e| e.to_string()).and_then(|()| read_base64(&stream)));
            }
            Ok(())
        }))
    };
    // SAFETY: the stream and the handler are COM objects kept alive by the call.
    if let Err(e) = unsafe { webview.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG, &stream, &handler) } {
        if let Some(done) = slot.borrow_mut().take() {
            done(Err(e.to_string()));
        }
    }
}

fn read_base64(stream: &IStream) -> Result<String, String> {
    use base64::Engine as _;
    let mut bytes = Vec::new();
    // SAFETY: reads from a memory stream into a buffer we own.
    unsafe {
        stream.Seek(0, STREAM_SEEK_SET, None).map_err(|e| e.to_string())?;
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            let mut read = 0u32;
            let hr = stream.Read(chunk.as_mut_ptr() as *mut _, chunk.len() as u32, Some(&mut read));
            if hr.is_err() {
                return Err(format!("could not read the snapshot ({hr:?})"));
            }
            if read == 0 {
                break;
            }
            bytes.extend_from_slice(&chunk[..read as usize]);
        }
    }
    if bytes.is_empty() {
        return Err("the snapshot is empty".into());
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

// ---------------------------------------------------------------------------------------------- cookies

type ExportDone = Box<dyn FnOnce(Result<Vec<Cookie>, String>) + 'static>;

fn cookie_manager(webview: &ICoreWebView2) -> Result<ICoreWebView2CookieManager, String> {
    let w2: ICoreWebView2_2 = webview.cast().map_err(|_| "This WebView2 runtime has no cookie manager. Update the Microsoft Edge WebView2 Runtime.".to_string())?;
    // SAFETY: a getter on a live interface.
    unsafe { w2.CookieManager() }.map_err(|e| e.to_string())
}

fn pwstr_text(f: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> windows::core::Result<String> {
    let mut p = PWSTR::null();
    f(&mut p)?;
    Ok(take_pwstr(p))
}

/// Every cookie of the webview's profile. `GetCookies` with an empty address returns them all.
pub fn export_cookies(webview: &ICoreWebView2, done: ExportDone) {
    let manager = match cookie_manager(webview) {
        Ok(m) => m,
        Err(e) => return done(Err(e)),
    };
    let slot = std::rc::Rc::new(std::cell::RefCell::new(Some(done)));
    let handler = {
        let slot = slot.clone();
        GetCookiesCompletedHandler::create(Box::new(move |result, list| {
            if let Some(done) = slot.borrow_mut().take() {
                done(match (result, list) {
                    (Ok(()), Some(list)) => read_cookie_list(&list).map_err(|e| e.to_string()),
                    (Ok(()), None) => Ok(Vec::new()),
                    (Err(e), _) => Err(format!("The cookie store did not answer: {e}")),
                });
            }
            Ok(())
        }))
    };
    // SAFETY: the handler is kept alive by the call; a null address asks for all cookies.
    if let Err(e) = unsafe { manager.GetCookies(PCWSTR::null(), &handler) } {
        if let Some(done) = slot.borrow_mut().take() {
            done(Err(e.to_string()));
        }
    }
}

fn read_cookie_list(list: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2CookieList) -> windows::core::Result<Vec<Cookie>> {
    let mut count = 0u32;
    // SAFETY: getters on live interfaces.
    unsafe { list.Count(&mut count)? };
    let mut out = Vec::with_capacity(count as usize);
    for i in 0..count {
        let c = unsafe { list.GetValueAtIndex(i)? };
        let (mut http_only, mut secure, mut session) = (BOOL(0), BOOL(0), BOOL(0));
        let mut expires = 0f64;
        let mut same_site = COREWEBVIEW2_COOKIE_SAME_SITE_KIND(0);
        unsafe {
            c.IsHttpOnly(&mut http_only)?;
            c.IsSecure(&mut secure)?;
            c.IsSession(&mut session)?;
            c.Expires(&mut expires)?;
            c.SameSite(&mut same_site)?;
        }
        out.push(Cookie {
            name: pwstr_text(|p| unsafe { c.Name(p) })?,
            value: pwstr_text(|p| unsafe { c.Value(p) })?,
            domain: pwstr_text(|p| unsafe { c.Domain(p) })?,
            path: pwstr_text(|p| unsafe { c.Path(p) })?,
            expires: if session.as_bool() { None } else { cookies::secs_f64_to_expires(expires) },
            http_only: http_only.as_bool(),
            secure: secure.as_bool(),
            same_site: Some(cookies::same_site_from_webview2(same_site.0)),
            partition_key: None,
        });
    }
    Ok(out)
}

/// Add the cookies to the webview's profile (`AddOrUpdateCookie` is synchronous). Cookies the profile
/// refuses are counted as skipped.
pub fn import_cookies(webview: &ICoreWebView2, list: Vec<Cookie>) -> Result<Report, String> {
    let manager = cookie_manager(webview)?;
    let mut report = Report::default();
    for c in &list {
        match add_cookie(&manager, c) {
            Ok(()) => report.imported += 1,
            Err(_) => report.skipped += 1,
        }
    }
    Ok(report)
}

fn add_cookie(manager: &ICoreWebView2CookieManager, c: &Cookie) -> windows::core::Result<()> {
    // SAFETY: the strings are copied by the call; the cookie object is ours until it is handed over.
    unsafe {
        let cookie = manager.CreateCookie(&HSTRING::from(c.name.as_str()), &HSTRING::from(c.value.as_str()), &HSTRING::from(c.domain.as_str()), &HSTRING::from(c.path.as_str()))?;
        if let Some(ms) = c.expires {
            cookie.SetExpires(cookies::expires_to_secs_f64(ms))?;
        }
        cookie.SetIsHttpOnly(c.http_only)?;
        cookie.SetIsSecure(c.secure)?;
        cookie.SetSameSite(COREWEBVIEW2_COOKIE_SAME_SITE_KIND(cookies::webview2_same_site(c.same_site)))?;
        manager.AddOrUpdateCookie(&cookie)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appearance_maps_to_the_window_theme() {
        assert_eq!(theme_of(Appearance::Dark), Some(Theme::Dark));
        assert_eq!(theme_of(Appearance::Light), Some(Theme::Light));
        assert_eq!(theme_of(Appearance::System), None);
    }

    #[test]
    fn random_bytes_are_random() {
        let (mut a, mut b) = ([0u8; 32], [0u8; 32]);
        assert!(fill_random(&mut a) && fill_random(&mut b));
        assert_ne!(a, b);
        assert_ne!(a, [0u8; 32]);
    }

    #[test]
    fn the_downloads_folder_exists() {
        let d = downloads_dir().expect("a downloads folder");
        assert!(d.is_dir(), "{d:?}");
    }
}
