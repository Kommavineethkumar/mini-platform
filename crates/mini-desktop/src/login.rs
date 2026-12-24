//! Start at login (AK20, D27): register Mini with the OS so it starts when the person signs in, and take it out again.
//!
//! One trait ([`LoginBackend`]) and one rule ([`reconcile`]): the setting `background.startAtLogin` says what is wanted,
//! the OS is brought in line, and the status that comes back is what Settings shows.
//!
//! | OS | Backend | Where | Turned off by |
//! | --- | --- | --- | --- |
//! | macOS 13+ | `SMAppService.mainApp` ([`SmAppService`]) | System Settings > General > Login Items | `unregister`, or the person in System Settings |
//! | macOS, no `SMAppService` | LaunchAgent plist ([`LaunchAgent`]) | `~/Library/LaunchAgents/dev.mini.Mini.login.plist` | deleting the file |
//! | Windows | per-user Run key ([`RunKey`]) | `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value `Mini` | deleting the value |
//! | Linux | XDG autostart ([`XdgAutostart`]) | `$XDG_CONFIG_HOME/autostart/mini.desktop` | deleting the file |
//!
//! The file formats and the quoting are plain functions that run (and are tested) on every OS; only the calls into the
//! registry and `ServiceManagement` are platform code. Windows and Linux start Mini with `--background`, so it opens with
//! no window when background Mini is on; `SMAppService.mainApp` cannot pass an argument, see [`started_by_login_item`].

use std::path::{Path, PathBuf};

/// The `--background` flag the login entry passes (Windows, Linux and the macOS LaunchAgent fallback).
pub const BACKGROUND_FLAG: &str = "--background";
/// The flag a standalone app (Fledge's satellite, `satellite::background_command`) starts Mini's engine with when Mini is
/// not running: Mini starts with no window and no Dock icon of its own, whatever the background setting says, and ends
/// once the last standalone app has closed (`background::engine_done`). Not for people.
pub const FOR_OWN_APPS_FLAG: &str = "--for-own-apps";
/// Marks a file as ours, so turning the setting off never deletes someone else's.
const MARKER: &str = "X-Mini-Login=1";
/// The LaunchAgent label (macOS fallback).
pub const LAUNCH_AGENT_LABEL: &str = "dev.mini.Mini.login";
/// The registry value (Windows).
pub const RUN_VALUE: &str = "Mini";
const AUTOSTART_FILE: &str = "mini.desktop";

/// What the OS says about the login item.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoginStatus {
    /// Not registered.
    Off,
    /// Registered; Mini starts at the next login.
    On,
    /// macOS: registered, but the person has to allow it in System Settings > General > Login Items.
    NeedsApproval,
    /// Linux: the entry is there, but the person switched it off in their desktop's own list of startup apps.
    SwitchedOff,
    /// Cannot be registered here (the reason is shown in Settings).
    Unavailable(String),
}

impl LoginStatus {
    pub fn code(&self) -> &'static str {
        match self {
            LoginStatus::Off => "off",
            LoginStatus::On => "on",
            // The same to Settings: Mini asked, and the person's own system says no.
            LoginStatus::NeedsApproval | LoginStatus::SwitchedOff => "needs-approval",
            LoginStatus::Unavailable(_) => "unavailable",
        }
    }
    /// The sentence under the toggle, when there is something to say.
    pub fn note(&self) -> Option<String> {
        match self {
            LoginStatus::NeedsApproval => Some("Turned off in System Settings. Allow Mini under General > Login Items & Extensions.".into()),
            LoginStatus::SwitchedOff => Some("Turned off in your desktop's list of startup apps. Turn Mini on there, or turn this off and on again.".into()),
            LoginStatus::Unavailable(why) => Some(why.clone()),
            _ => None,
        }
    }
}

/// An OS's way to start Mini at login.
pub trait LoginBackend {
    /// Shown in Settings and the log ("SMAppService", "autostart file" …).
    fn name(&self) -> &'static str;
    fn status(&self) -> LoginStatus;
    /// Register (idempotent: registering twice leaves one entry, and refreshes the path of a moved Mini).
    fn register(&self) -> Result<LoginStatus, String>;
    /// Remove the entry. Removing what is not there is not an error.
    fn unregister(&self) -> Result<LoginStatus, String>;
}

/// Bring the OS in line with what the person wants and return the status to show. Registering is idempotent and refreshes the
/// entry's path, so calling this at startup keeps a moved or updated Mini registered correctly. Removing checks first, so a Mini
/// that never registered touches nothing.
pub fn reconcile(backend: &dyn LoginBackend, want: bool) -> LoginStatus {
    if want {
        return backend.register().unwrap_or_else(LoginStatus::Unavailable);
    }
    match backend.status() {
        LoginStatus::Off | LoginStatus::Unavailable(_) => LoginStatus::Off,
        _ => backend.unregister().unwrap_or_else(LoginStatus::Unavailable),
    }
}

/// The command a login entry runs: `mini [--profile DIR] --background`. The profile is passed only when it is not the
/// default one, so an entry made by the default profile stays valid if the default moves.
pub fn login_command(exe: &Path, profile: &Path, default_profile: &Path) -> Vec<String> {
    let mut v = vec![exe.to_string_lossy().into_owned()];
    if profile != default_profile {
        v.push("--profile".into());
        v.push(profile.to_string_lossy().into_owned());
    }
    v.push(BACKGROUND_FLAG.into());
    v
}

// ---------------------------------------------------------------- file formats (pure)

/// One argument of a `.desktop` `Exec=` line (Desktop Entry spec, "The Exec key"): quoted when it holds a reserved
/// character, with `" ` $ \` escaped by a backslash, and `%` doubled.
pub fn desktop_exec_arg(arg: &str) -> String {
    let reserved = |c: char| c.is_whitespace() || "\"'\\><~|&;$*?#()`".contains(c);
    let escaped: String = arg
        .chars()
        .flat_map(|c| match c {
            '"' | '`' | '$' | '\\' => vec!['\\', c],
            '%' => vec!['%', '%'],
            c => vec![c],
        })
        .collect();
    if arg.is_empty() || arg.chars().any(reserved) {
        format!("\"{escaped}\"")
    } else {
        escaped
    }
}

/// `~/.config/autostart/mini.desktop`. `StartupNotify=false`: it opens no window, so nothing should wait for one (KDE's
/// bouncing icon, GNOME's busy pointer).
pub fn autostart_entry(command: &[String]) -> String {
    let exec: Vec<String> = command.iter().map(|a| desktop_exec_arg(a)).collect();
    format!(
        "[Desktop Entry]\nType=Application\nName=Mini\nComment=Start Mini in the background when you sign in\nExec={}\nIcon=mini\nTerminal=false\nStartupNotify=false\nX-GNOME-Autostart-enabled=true\n{MARKER}\n",
        exec.join(" ")
    )
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// `~/Library/LaunchAgents/dev.mini.Mini.login.plist`: started at login, not kept alive (a crash restarts nothing by itself).
pub fn launch_agent_plist(command: &[String]) -> String {
    let args: String = command.iter().map(|a| format!("    <string>{}</string>\n", xml_escape(a))).collect();
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n  <key>Label</key>\n  <string>{LAUNCH_AGENT_LABEL}</string>\n  <key>ProgramArguments</key>\n  <array>\n{args}  </array>\n  <key>RunAtLoad</key>\n  <true/>\n  <key>ProcessType</key>\n  <string>Interactive</string>\n</dict>\n</plist>\n"
    )
}

/// The Run key's value: the program quoted, then the arguments (Windows command-line rules for a path with spaces).
pub fn run_key_value(command: &[String]) -> String {
    command
        .iter()
        .map(|a| if a.is_empty() || a.contains([' ', '\t', '"']) { format!("\"{}\"", a.replace('"', "\\\"")) } else { a.clone() })
        .collect::<Vec<_>>()
        .join(" ")
}

// ---------------------------------------------------------------- file backends

fn write_atomic(path: &Path, body: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, body).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("Could not write {}: {e}", path.display()))
}

/// Remove `path` when it is ours (it holds `needle`); a missing file is fine, someone else's file is left alone.
fn remove_ours(path: &Path, needle: &str) -> Result<(), String> {
    match std::fs::read_to_string(path) {
        Ok(body) if body.contains(needle) => std::fs::remove_file(path).map_err(|e| format!("Could not remove {}: {e}", path.display())),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

/// Linux (and any XDG desktop): `autostart/mini.desktop` in the config folder.
pub struct XdgAutostart {
    pub dir: PathBuf,
    pub command: Vec<String>,
}

impl XdgAutostart {
    /// `$XDG_CONFIG_HOME/autostart`, else `~/.config/autostart`.
    pub fn default_dir(get: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
        let config = get("XDG_CONFIG_HOME").filter(|v| Path::new(v).is_absolute()).map(PathBuf::from).or_else(|| get("HOME").filter(|h| !h.is_empty()).map(|h| PathBuf::from(h).join(".config")))?;
        Some(config.join("autostart"))
    }
    pub fn path(&self) -> PathBuf {
        self.dir.join(AUTOSTART_FILE)
    }
}

impl LoginBackend for XdgAutostart {
    fn name(&self) -> &'static str {
        "autostart file"
    }
    fn status(&self) -> LoginStatus {
        match std::fs::read_to_string(self.path()) {
            // GNOME Tweaks and KDE's Autostart page switch an entry off by writing one of these into it.
            Ok(b) if b.contains(MARKER) && b.lines().any(|l| matches!(l.trim(), "Hidden=true" | "X-GNOME-Autostart-enabled=false")) => LoginStatus::SwitchedOff,
            Ok(b) if b.contains(MARKER) => LoginStatus::On,
            _ => LoginStatus::Off,
        }
    }
    fn register(&self) -> Result<LoginStatus, String> {
        // This also runs at every start, which must not undo what the person chose in their desktop's settings. Turning the
        // setting off in Mini removes the entry, so turning it on again starts from a fresh one.
        if self.status() == LoginStatus::SwitchedOff {
            return Ok(LoginStatus::SwitchedOff);
        }
        write_atomic(&self.path(), &autostart_entry(&self.command))?;
        Ok(LoginStatus::On)
    }
    fn unregister(&self) -> Result<LoginStatus, String> {
        remove_ours(&self.path(), MARKER)?;
        Ok(LoginStatus::Off)
    }
}

/// macOS fallback when `SMAppService` is not available: a LaunchAgent in the person's own `~/Library/LaunchAgents`.
pub struct LaunchAgent {
    pub dir: PathBuf,
    pub command: Vec<String>,
}

impl LaunchAgent {
    pub fn default_dir(home: &Path) -> PathBuf {
        home.join("Library/LaunchAgents")
    }
    pub fn path(&self) -> PathBuf {
        self.dir.join(format!("{LAUNCH_AGENT_LABEL}.plist"))
    }
}

impl LoginBackend for LaunchAgent {
    fn name(&self) -> &'static str {
        "LaunchAgent"
    }
    fn status(&self) -> LoginStatus {
        match std::fs::read_to_string(self.path()) {
            Ok(b) if b.contains(LAUNCH_AGENT_LABEL) => LoginStatus::On,
            _ => LoginStatus::Off,
        }
    }
    fn register(&self) -> Result<LoginStatus, String> {
        write_atomic(&self.path(), &launch_agent_plist(&self.command))?;
        Ok(LoginStatus::On)
    }
    fn unregister(&self) -> Result<LoginStatus, String> {
        remove_ours(&self.path(), LAUNCH_AGENT_LABEL)?;
        Ok(LoginStatus::Off)
    }
}

// ---------------------------------------------------------------- Windows: the Run key

#[cfg(windows)]
pub use run_key::RunKey;

#[cfg(windows)]
mod run_key {
    use super::{run_key_value, LoginBackend, LoginStatus, RUN_VALUE};
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows::Win32::System::Registry::{RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ};

    /// `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value `Mini`. Windows Settings > Apps > Startup lists it and the person
    /// can switch it off there (Windows then keeps the entry and ignores it, which `status` cannot see: it reports `On`).
    pub struct RunKey {
        pub command: Vec<String>,
    }

    fn open(access: windows::Win32::System::Registry::REG_SAM_FLAGS) -> Result<HKEY, String> {
        let mut key = HKEY::default();
        // SAFETY: a valid NUL-terminated key name and a valid out pointer.
        let r = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, w!(r"Software\Microsoft\Windows\CurrentVersion\Run"), None, access, &mut key) };
        if r == ERROR_SUCCESS {
            Ok(key)
        } else {
            Err(format!("Could not open the Run key (error {})", r.0))
        }
    }

    impl LoginBackend for RunKey {
        fn name(&self) -> &'static str {
            "Run key"
        }
        fn status(&self) -> LoginStatus {
            let Ok(key) = open(KEY_QUERY_VALUE) else { return LoginStatus::Off };
            let name = HSTRING::from(RUN_VALUE);
            // SAFETY: `key` is open; a null data pointer asks only whether the value exists.
            let r = unsafe { RegQueryValueExW(key, PCWSTR(name.as_ptr()), None, None, None, None) };
            // SAFETY: closing the key opened above.
            unsafe {
                let _ = RegCloseKey(key);
            }
            if r == ERROR_SUCCESS {
                LoginStatus::On
            } else {
                LoginStatus::Off
            }
        }
        fn register(&self) -> Result<LoginStatus, String> {
            let key = open(KEY_SET_VALUE)?;
            let name = HSTRING::from(RUN_VALUE);
            let wide: Vec<u16> = run_key_value(&self.command).encode_utf16().collect();
            // REG_SZ data is the UTF-16 string including its terminating NUL, as bytes.
            let mut bytes: Vec<u8> = wide.iter().flat_map(|u| u.to_le_bytes()).collect();
            bytes.extend_from_slice(&[0, 0]);
            // SAFETY: `key` is open for writing; the buffer outlives the call.
            let r = unsafe { RegSetValueExW(key, PCWSTR(name.as_ptr()), None, REG_SZ, Some(&bytes)) };
            // SAFETY: closing the key opened above.
            unsafe {
                let _ = RegCloseKey(key);
            }
            if r == ERROR_SUCCESS {
                Ok(LoginStatus::On)
            } else {
                Err(format!("Could not write the startup entry (error {})", r.0))
            }
        }
        fn unregister(&self) -> Result<LoginStatus, String> {
            let key = open(KEY_SET_VALUE)?;
            let name = HSTRING::from(RUN_VALUE);
            // SAFETY: `key` is open for writing.
            let r = unsafe { RegDeleteValueW(key, PCWSTR(name.as_ptr())) };
            // SAFETY: closing the key opened above.
            unsafe {
                let _ = RegCloseKey(key);
            }
            if r == ERROR_SUCCESS || r == ERROR_FILE_NOT_FOUND {
                Ok(LoginStatus::Off)
            } else {
                Err(format!("Could not remove the startup entry (error {})", r.0))
            }
        }
    }
}

// ---------------------------------------------------------------- macOS: SMAppService

#[cfg(target_os = "macos")]
pub use sm::{started_by_login_item, SmAppService};

#[cfg(target_os = "macos")]
mod sm {
    //! `SMAppService.mainApp` through the Objective-C runtime (macOS 13+). No binding crate: it is four calls.
    //!
    //! What Apple's documentation says (read 2026-11-08, developer.apple.com/documentation/servicemanagement/smappservice):
    //! `mainApp` is "an app service object that corresponds to the main application as a login item"; `register()` makes "the
    //! application launch on subsequent logins", "subject to user approval"; it throws `kSMErrorAlreadyRegistered` when it is
    //! registered and `kSMErrorLaunchDeniedByUser` when the person has not approved it; the statuses are `notRegistered`,
    //! `enabled`, `requiresApproval` ("the user needs to take action in System Settings") and `notFound` ("the framework
    //! couldn't find this service"). Apple's pages say **nothing** about code signing for `mainApp`, so what happens for an
    //! ad-hoc or self-signed Mini is not documented; third-party notes say it needs a `.app` bundle. Mini therefore:
    //! * calls `SMAppService` only when the executable is inside a `.app` bundle (a bare `target/release/mini` cannot be a login item);
    //! * treats `enabled` and `requiresApproval` as registered (the second is shown as "needs approval", with a link);
    //! * falls back to the LaunchAgent plist when the class does not exist (macOS 12 and older), the app is not in a bundle,
    //!   or the service comes back `notFound`.
    //!
    //! This was not run on a Mac here: it is compile-checked only (README "Manual checks").
    use super::{LoginBackend, LoginStatus};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::msg_send;
    use objc2_foundation::NSError;

    #[link(name = "ServiceManagement", kind = "framework")]
    unsafe extern "C" {}

    // SMAppServiceStatus
    const NOT_REGISTERED: isize = 0;
    const ENABLED: isize = 1;
    const REQUIRES_APPROVAL: isize = 2;
    const NOT_FOUND: isize = 3;

    pub struct SmAppService;

    impl SmAppService {
        /// Is `SMAppService` there (macOS 13+) and is Mini inside an app bundle?
        pub fn usable() -> Result<(), String> {
            if AnyClass::get(c"SMAppService").is_none() {
                return Err("This version of macOS has no SMAppService (it needs macOS 13).".into());
            }
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            if !exe.to_string_lossy().contains(".app/Contents/MacOS/") {
                return Err("Mini is not running from an app bundle (Mini.app), which macOS needs to register a login item.".into());
            }
            Ok(())
        }

        fn service() -> Option<Retained<AnyObject>> {
            let cls = AnyClass::get(c"SMAppService")?;
            // SAFETY: `+mainAppService` takes no arguments and returns an SMAppService (or nil).
            unsafe { msg_send![cls, mainAppService] }
        }

        fn raw_status() -> isize {
            let Some(svc) = Self::service() else { return NOT_FOUND };
            // SAFETY: `-status` returns an NSInteger.
            unsafe { msg_send![&*svc, status] }
        }

        fn map(raw: isize) -> LoginStatus {
            match raw {
                ENABLED => LoginStatus::On,
                REQUIRES_APPROVAL => LoginStatus::NeedsApproval,
                NOT_REGISTERED => LoginStatus::Off,
                _ => LoginStatus::Unavailable("macOS cannot find Mini as a login item.".into()),
            }
        }

        fn call(&self, register: bool) -> Result<(), String> {
            let svc = Self::service().ok_or("SMAppService.mainApp is not available.")?;
            let mut err: *mut NSError = std::ptr::null_mut();
            // SAFETY: both selectors take an NSError** and return BOOL.
            let ok: bool = unsafe {
                if register {
                    msg_send![&*svc, registerAndReturnError: &mut err]
                } else {
                    msg_send![&*svc, unregisterAndReturnError: &mut err]
                }
            };
            if ok {
                return Ok(());
            }
            // SAFETY: on failure `err` is nil or an autoreleased NSError.
            let text = unsafe { err.as_ref() }.map(|e| e.localizedDescription().to_string()).unwrap_or_else(|| "unknown error".into());
            Err(text)
        }

        /// Is this process the login item that `SMAppService` started? A main-app login item cannot pass `--background`, so Mini
        /// is "started by the login item" when the item is enabled and the process began within [`LOGIN_WINDOW_SECS`] of the
        /// person's console login (utmpx). Wrong guesses are safe: a window that should have been hidden shows, and the reverse
        /// is only a Mini that waits in the menu bar.
        pub fn console_login_unix() -> Option<i64> {
            // SAFETY: the utmpx database functions are not thread-safe; this runs once, on the main thread, at startup.
            unsafe {
                libc::setutxent();
                let mut best: Option<i64> = None;
                loop {
                    let e = libc::getutxent();
                    if e.is_null() {
                        break;
                    }
                    let e = &*e;
                    let line = std::ffi::CStr::from_ptr(e.ut_line.as_ptr()).to_string_lossy();
                    if e.ut_type == libc::USER_PROCESS && line == "console" {
                        let t = e.ut_tv.tv_sec as i64;
                        best = Some(best.map_or(t, |b| b.max(t)));
                    }
                }
                libc::endutxent();
                best
            }
        }
    }

    /// See [`SmAppService::console_login_unix`].
    pub fn started_by_login_item(item_enabled: bool) -> bool {
        item_enabled && super::launched_within_login_window(SmAppService::console_login_unix(), unix_now())
    }

    fn unix_now() -> i64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
    }

    impl LoginBackend for SmAppService {
        fn name(&self) -> &'static str {
            "SMAppService"
        }
        fn status(&self) -> LoginStatus {
            if let Err(why) = Self::usable() {
                return LoginStatus::Unavailable(why);
            }
            Self::map(Self::raw_status())
        }
        fn register(&self) -> Result<LoginStatus, String> {
            Self::usable()?;
            if let Err(e) = self.call(true) {
                // "Already registered" and "needs approval" come back as errors on some releases but leave the item registered.
                let st = Self::raw_status();
                if st != ENABLED && st != REQUIRES_APPROVAL {
                    return Err(e);
                }
            }
            Ok(Self::map(Self::raw_status()))
        }
        fn unregister(&self) -> Result<LoginStatus, String> {
            Self::usable()?;
            if let Err(e) = self.call(false) {
                let st = Self::raw_status();
                if st != NOT_REGISTERED && st != NOT_FOUND {
                    return Err(e);
                }
            }
            Ok(LoginStatus::Off)
        }
    }

    /// The backend for this Mac: `SMAppService` when it can work, else the LaunchAgent. `command` is the fallback's command line.
    pub fn choose(command: Vec<String>) -> Box<dyn LoginBackend> {
        if SmAppService::usable().is_ok() && SmAppService::raw_status() != NOT_FOUND {
            return Box::new(SmAppService);
        }
        let home = std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default();
        Box::new(super::LaunchAgent { dir: super::LaunchAgent::default_dir(&home), command })
    }
}

/// A login item started in the first minutes after sign-in is the login item; Mini started later was opened by the person.
pub const LOGIN_WINDOW_SECS: i64 = 120;

/// Pure: did the process start within [`LOGIN_WINDOW_SECS`] of the console login?
pub fn launched_within_login_window(login_unix: Option<i64>, now_unix: i64) -> bool {
    login_unix.is_some_and(|l| now_unix >= l && now_unix - l <= LOGIN_WINDOW_SECS)
}

/// The backend for this computer, or why there is none.
pub fn platform_backend(profile: &Path, default_profile: &Path) -> Result<Box<dyn LoginBackend>, String> {
    let exe = mini_host::linux_desktop::lasting_exe().map_err(|e| format!("Could not find Mini's own path: {e}"))?;
    let command = login_command(&exe, profile, default_profile);
    #[cfg(windows)]
    {
        Ok(Box::new(RunKey { command }))
    }
    #[cfg(target_os = "macos")]
    {
        Ok(sm::choose(command))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let dir = XdgAutostart::default_dir(|k| std::env::var(k).ok()).ok_or("Could not find your config folder (HOME is not set).")?;
        Ok(Box::new(XdgAutostart { dir, command }))
    }
}

/// Remove the login entry of this computer without starting anything else: `mini --remove-login-item` and uninstallers call it. Covers
/// both macOS entries, so a Mini that fell back to the LaunchAgent and one that used `SMAppService` are both gone.
pub fn remove_everywhere(profile: &Path, default_profile: &Path) -> Result<(), String> {
    let backend = platform_backend(profile, default_profile)?;
    backend.unregister()?;
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
        LaunchAgent { dir: LaunchAgent::default_dir(&home), command: Vec::new() }.unregister()?;
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod fake {
    use super::*;
    use std::cell::RefCell;

    /// A backend that keeps its state in memory and records the calls, for the rule tests of every OS.
    pub struct Fake {
        pub registered: RefCell<bool>,
        pub calls: RefCell<Vec<&'static str>>,
        pub fail: bool,
        pub approval: bool,
    }

    impl Fake {
        pub fn new() -> Self {
            Fake { registered: RefCell::new(false), calls: RefCell::new(vec![]), fail: false, approval: false }
        }
    }

    impl LoginBackend for Fake {
        fn name(&self) -> &'static str {
            "fake"
        }
        fn status(&self) -> LoginStatus {
            match (*self.registered.borrow(), self.approval) {
                (false, _) => LoginStatus::Off,
                (true, true) => LoginStatus::NeedsApproval,
                (true, false) => LoginStatus::On,
            }
        }
        fn register(&self) -> Result<LoginStatus, String> {
            self.calls.borrow_mut().push("register");
            if self.fail {
                return Err("denied".into());
            }
            *self.registered.borrow_mut() = true;
            Ok(self.status())
        }
        fn unregister(&self) -> Result<LoginStatus, String> {
            self.calls.borrow_mut().push("unregister");
            if self.fail {
                return Err("denied".into());
            }
            *self.registered.borrow_mut() = false;
            Ok(LoginStatus::Off)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fake::Fake;
    use super::*;

    #[test]
    fn turning_it_on_registers_and_off_unregisters() {
        let f = Fake::new();
        assert_eq!(reconcile(&f, true), LoginStatus::On);
        assert!(*f.registered.borrow());
        assert_eq!(reconcile(&f, false), LoginStatus::Off);
        assert!(!*f.registered.borrow());
        assert_eq!(*f.calls.borrow(), ["register", "unregister"]);
    }

    #[test]
    fn off_when_never_registered_touches_nothing() {
        let f = Fake::new();
        assert_eq!(reconcile(&f, false), LoginStatus::Off);
        assert!(f.calls.borrow().is_empty(), "a Mini that never registered must not call the OS");
    }

    #[test]
    fn on_is_idempotent_and_refreshes() {
        let f = Fake::new();
        reconcile(&f, true);
        reconcile(&f, true);
        assert_eq!(*f.calls.borrow(), ["register", "register"], "registering again refreshes the path; the OS keeps one entry");
        assert!(*f.registered.borrow());
    }

    #[test]
    fn needs_approval_is_shown_not_hidden() {
        let mut f = Fake::new();
        f.approval = true;
        let st = reconcile(&f, true);
        assert_eq!(st, LoginStatus::NeedsApproval);
        assert_eq!(st.code(), "needs-approval");
        assert!(st.note().unwrap().contains("System Settings"));
        // and turning it off still removes it
        assert_eq!(reconcile(&f, false), LoginStatus::Off);
    }

    #[test]
    fn a_failure_is_reported_with_its_reason() {
        let mut f = Fake::new();
        f.fail = true;
        assert_eq!(reconcile(&f, true), LoginStatus::Unavailable("denied".into()));
        *f.registered.borrow_mut() = true;
        assert_eq!(reconcile(&f, false), LoginStatus::Unavailable("denied".into()));
    }

    #[test]
    fn the_login_command_names_the_profile_only_when_it_is_not_the_default() {
        let exe = Path::new("/opt/Mini/mini");
        let d = Path::new("/home/a/.local/share/mini");
        assert_eq!(login_command(exe, d, d), ["/opt/Mini/mini", "--background"]);
        assert_eq!(login_command(exe, Path::new("/tmp/p"), d), ["/opt/Mini/mini", "--profile", "/tmp/p", "--background"]);
    }

    #[test]
    fn desktop_exec_quoting_follows_the_spec() {
        assert_eq!(desktop_exec_arg("/usr/bin/mini"), "/usr/bin/mini");
        assert_eq!(desktop_exec_arg("--background"), "--background");
        assert_eq!(desktop_exec_arg("/home/a b/mini"), "\"/home/a b/mini\"");
        assert_eq!(desktop_exec_arg("/p/\"q\""), "\"/p/\\\"q\\\"\"");
        assert_eq!(desktop_exec_arg("/p/$HOME"), "\"/p/\\$HOME\"");
        assert_eq!(desktop_exec_arg("100%"), "100%%");
        assert_eq!(desktop_exec_arg(""), "\"\"");
    }

    #[test]
    fn the_autostart_entry_is_ours_and_starts_in_the_background() {
        let e = autostart_entry(&["/opt/My Mini/mini".into(), "--background".into()]);
        assert!(e.starts_with("[Desktop Entry]\n"));
        assert!(e.contains("\nExec=\"/opt/My Mini/mini\" --background\n"));
        assert!(e.contains("\nIcon=mini\n") && e.contains("\nComment=Start Mini") && e.contains("\nStartupNotify=false\n"));
        assert!(e.contains("\nX-GNOME-Autostart-enabled=true\n"));
        assert!(e.contains(MARKER));
    }

    #[test]
    fn the_plist_escapes_and_runs_at_load() {
        let p = launch_agent_plist(&["/Applications/Mini & Co/Mini.app/Contents/MacOS/mini".into(), "--background".into()]);
        assert!(p.contains("<string>/Applications/Mini &amp; Co/Mini.app/Contents/MacOS/mini</string>"));
        assert!(p.contains("<string>--background</string>"));
        assert!(p.contains("<key>RunAtLoad</key>\n  <true/>"));
        assert!(p.contains(&format!("<string>{LAUNCH_AGENT_LABEL}</string>")));
        assert!(!p.contains("KeepAlive"), "a crash of background Mini restarts nothing by itself");
    }

    #[test]
    fn the_run_key_value_quotes_the_path() {
        assert_eq!(run_key_value(&[r"C:\Program Files\Mini\mini.exe".into(), "--background".into()]), r#""C:\Program Files\Mini\mini.exe" --background"#);
        assert_eq!(run_key_value(&[r"C:\Mini\mini.exe".into(), "--background".into()]), r"C:\Mini\mini.exe --background");
    }

    #[test]
    fn autostart_files_are_written_and_removed_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let b = XdgAutostart { dir: dir.path().join("autostart"), command: vec!["/opt/mini".into(), "--background".into()] };
        assert_eq!(b.status(), LoginStatus::Off);
        assert_eq!(reconcile(&b, true), LoginStatus::On);
        let body = std::fs::read_to_string(b.path()).unwrap();
        assert!(body.contains("Exec=/opt/mini --background"));
        assert_eq!(b.status(), LoginStatus::On);
        // a moved Mini rewrites the same file
        let moved = XdgAutostart { dir: b.dir.clone(), command: vec!["/new/mini".into(), "--background".into()] };
        reconcile(&moved, true);
        assert!(std::fs::read_to_string(b.path()).unwrap().contains("Exec=/new/mini"));
        assert_eq!(reconcile(&b, false), LoginStatus::Off);
        assert!(!b.path().exists());
        // turning off again is harmless
        assert_eq!(reconcile(&b, false), LoginStatus::Off);
    }

    #[test]
    fn an_entry_switched_off_in_the_desktops_own_settings_stays_off() {
        let dir = tempfile::tempdir().unwrap();
        let b = XdgAutostart { dir: dir.path().to_path_buf(), command: vec!["/opt/mini".into()] };
        for off in ["X-GNOME-Autostart-enabled=false", "Hidden=true"] {
            let entry = autostart_entry(&b.command).replace("X-GNOME-Autostart-enabled=true", off);
            std::fs::write(b.path(), &entry).unwrap();
            let st = reconcile(&b, true);
            assert_eq!(st, LoginStatus::SwitchedOff, "{off}");
            assert!(st.note().unwrap().contains("startup apps"));
            assert_eq!(std::fs::read_to_string(b.path()).unwrap(), entry, "a start of Mini does not turn it on again");
            assert_eq!(reconcile(&b, false), LoginStatus::Off);
            assert_eq!(reconcile(&b, true), LoginStatus::On, "off and on in Mini does");
        }
    }

    #[test]
    fn a_foreign_autostart_file_is_never_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let b = XdgAutostart { dir: dir.path().to_path_buf(), command: vec!["/opt/mini".into()] };
        std::fs::write(b.path(), "[Desktop Entry]\nName=Mine\nExec=other\n").unwrap();
        assert_eq!(b.status(), LoginStatus::Off, "not ours: not reported as registered");
        b.unregister().unwrap();
        assert!(b.path().exists(), "someone else's file stays");
    }

    #[test]
    fn launch_agents_are_written_and_removed_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let b = LaunchAgent { dir: LaunchAgent::default_dir(dir.path()), command: vec!["/Applications/Mini.app/Contents/MacOS/mini".into(), "--background".into()] };
        assert_eq!(reconcile(&b, true), LoginStatus::On);
        assert!(dir.path().join("Library/LaunchAgents/dev.mini.Mini.login.plist").exists());
        assert_eq!(reconcile(&b, false), LoginStatus::Off);
        assert!(!dir.path().join("Library/LaunchAgents/dev.mini.Mini.login.plist").exists());
    }

    #[test]
    #[cfg(not(windows))]
    fn the_autostart_folder_follows_xdg() {
        let get = |m: Vec<(&'static str, &'static str)>| move |k: &str| m.iter().find(|(a, _)| *a == k).map(|(_, v)| v.to_string());
        assert_eq!(XdgAutostart::default_dir(get(vec![("XDG_CONFIG_HOME", "/cfg"), ("HOME", "/h")])), Some(PathBuf::from("/cfg/autostart")));
        assert_eq!(XdgAutostart::default_dir(get(vec![("HOME", "/h")])), Some(PathBuf::from("/h/.config/autostart")));
        assert_eq!(XdgAutostart::default_dir(get(vec![("XDG_CONFIG_HOME", "relative"), ("HOME", "/h")])), Some(PathBuf::from("/h/.config/autostart")), "a relative XDG path is ignored (spec)");
        assert_eq!(XdgAutostart::default_dir(get(vec![])), None);
    }

    #[test]
    fn a_login_item_is_recognised_by_when_the_process_started() {
        assert!(launched_within_login_window(Some(1_000), 1_060));
        assert!(launched_within_login_window(Some(1_000), 1_000 + LOGIN_WINDOW_SECS));
        assert!(!launched_within_login_window(Some(1_000), 1_000 + LOGIN_WINDOW_SECS + 1), "opened by hand later");
        assert!(!launched_within_login_window(Some(1_000), 999), "a login in the future is nonsense");
        assert!(!launched_within_login_window(None, 1_000), "no console login on record");
    }
}
