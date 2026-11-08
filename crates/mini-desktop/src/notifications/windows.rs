//! Windows: WinRT toast notifications (`Windows.UI.Notifications`) from an unpackaged desktop app.
//!
//! **AppUserModelID.** Windows files a toast under an AppUserModelID (AUMID): it decides the name and icon on the toast, the entry
//! in Settings > System > Notifications, and whether Focus assist treats it as a known app. Mini's is [`AUMID`] (`dev.mini.Mini`,
//! also the macOS bundle id). The installer (`packaging/windows/mini.nsi`) writes
//! `HKCU\Software\Classes\AppUserModelId\dev.mini.Mini` (`DisplayName`, `IconUri`, `ShowInSettings`) and removes it on uninstall,
//! all per user and without administrator rights. A portable `mini.exe` that was never installed registers the same key itself
//! the first time notifications are used ([`register_aumid`]); the process also sets the ID with
//! `SetCurrentProcessExplicitAppUserModelID` so the taskbar and the toast agree. A Start menu shortcut that carries the ID
//! (`System.AppUserModel.ID`) is the stronger registration but needs a shell-link property store; the registry key is enough for
//! toasts on Windows 10 1607 and later.
//!
//! One thread owns the WinRT objects (`RoInitialize` multithreaded); calls from Mini's blocking threads go to it over a channel.
//! A click arrives on the toast's `Activated` event (only while Mini runs, which background Mini is for); the toast's tag is our id.

use super::{Backend, OnClick, Permission};
use mini_host::delivery::Notification;
use std::sync::mpsc;
use std::sync::Mutex;
use windows::core::{w, HSTRING, PCWSTR};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager, ToastNotificationPriority};
use windows::Win32::Foundation::ERROR_SUCCESS;
use windows::Win32::System::Registry::{RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ};
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
use windows::Win32::UI::Shell::{SHQueryUserNotificationState, SetCurrentProcessExplicitAppUserModelID, QUNS_ACCEPTS_NOTIFICATIONS, QUNS_APP, QUNS_NOT_PRESENT};

/// Must equal `AUMID` in `packaging/windows/mini.nsi`.
pub const AUMID: &str = "dev.mini.Mini";
const AUMID_KEY: &str = r"Software\Classes\AppUserModelId\dev.mini.Mini";

/// The toast XML: `ToastGeneric` with two lines. `xml_escape` keeps text from becoming markup.
pub fn toast_xml(n: &Notification) -> String {
    format!(
        r#"<toast launch="mini:open?id={id}"><visual><binding template="ToastGeneric"><text>{title}</text><text>{body}</text></binding></visual><audio silent="{silent}"/></toast>"#,
        id = xml_escape(&n.id),
        title = xml_escape(&n.title),
        body = xml_escape(&n.body),
        silent = if n.urgent { "false" } else { "true" },
    )
}

pub fn xml_escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&apos;"),
            c if (c as u32) < 0x20 => o.push(' '),
            c => o.push(c),
        }
    }
    o
}

fn set_reg_sz(key: HKEY, name: PCWSTR, value: &str) -> bool {
    let wide: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes: Vec<u8> = wide.iter().flat_map(|u| u.to_le_bytes()).collect();
    // SAFETY: `key` is open for writing and the buffer outlives the call.
    unsafe { RegSetValueExW(key, name, None, REG_SZ, Some(&bytes)) == ERROR_SUCCESS }
}

/// Write the per-user AUMID registration if it is missing (the installer normally did). Harmless when it already exists.
pub fn register_aumid(icon: Option<&str>) -> Result<(), String> {
    let mut key = HKEY::default();
    let name = HSTRING::from(AUMID_KEY);
    // SAFETY: a valid NUL-terminated name and a valid out pointer.
    let r = unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, PCWSTR(name.as_ptr()), None, PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_SET_VALUE, None, &mut key, None) };
    if r != ERROR_SUCCESS {
        return Err(format!("Could not register Mini for notifications (error {}).", r.0));
    }
    let ok = set_reg_sz(key, w!("DisplayName"), "Mini") && icon.is_none_or(|i| set_reg_sz(key, w!("IconUri"), i));
    // SAFETY: closing the key opened above.
    unsafe {
        let _ = RegCloseKey(key);
    }
    if ok { Ok(()) } else { Err("Could not write Mini's notification registration.".into()) }
}

enum Cmd {
    Show(Notification, mpsc::Sender<Result<(), String>>),
    Close(String),
    State(mpsc::Sender<Permission>),
}

pub struct WinBackend {
    tx: Mutex<mpsc::Sender<Cmd>>,
}

impl WinBackend {
    pub fn new(on_click: OnClick) -> Result<WinBackend, String> {
        let icon = std::env::current_exe().ok().map(|p| p.display().to_string());
        let _ = register_aumid(icon.as_deref());
        // SAFETY: a valid NUL-terminated string.
        unsafe {
            let _ = SetCurrentProcessExplicitAppUserModelID(w!("dev.mini.Mini"));
        }
        let (tx, rx) = mpsc::channel::<Cmd>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
        std::thread::Builder::new()
            .name("mini-toast".into())
            .spawn(move || {
                // SAFETY: first use of WinRT on this thread.
                let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
                let notifier = match ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(AUMID)) {
                    Ok(n) => n,
                    Err(e) => {
                        let _ = ready_tx.send(Err(format!("Windows would not create a notifier ({e}).")));
                        return;
                    }
                };
                let _ = ready_tx.send(Ok(()));
                for cmd in rx {
                    match cmd {
                        Cmd::Show(n, reply) => {
                            let r = (|| -> windows::core::Result<()> {
                                let doc = XmlDocument::new()?;
                                doc.LoadXml(&HSTRING::from(toast_xml(&n)))?;
                                let toast = ToastNotification::CreateToastNotification(&doc)?;
                                toast.SetTag(&HSTRING::from(n.id.as_str()))?;
                                toast.SetGroup(&HSTRING::from(n.group.as_str()))?;
                                if n.urgent {
                                    toast.SetPriority(ToastNotificationPriority::High)?;
                                }
                                let click = on_click.clone();
                                toast.Activated(&TypedEventHandler::new(move |sender: windows::core::Ref<'_, ToastNotification>, _args: windows::core::Ref<'_, windows::core::IInspectable>| {
                                    if let Some(t) = sender.as_ref() {
                                        if let Ok(tag) = t.Tag() {
                                            click(&tag.to_string());
                                        }
                                    }
                                    Ok(())
                                }))?;
                                // The same tag and group replace the earlier toast in the action center (coalescing).
                                notifier.Show(&toast)
                            })();
                            let _ = reply.send(r.map_err(|e| format!("Windows would not show the toast ({e}).")));
                        }
                        Cmd::Close(id) => {
                            if let Ok(h) = ToastNotificationManager::History() {
                                let _ = h.Remove(&HSTRING::from(id));
                            }
                        }
                        Cmd::State(reply) => {
                            let p = match notifier.Setting() {
                                Ok(s) if s == NotificationSetting::Enabled => Permission::Authorized,
                                Ok(NotificationSetting::DisabledForApplication) => Permission::Denied,
                                Ok(NotificationSetting::DisabledForUser) => Permission::Denied,
                                Ok(NotificationSetting::DisabledByGroupPolicy) => Permission::Unavailable("Notifications are turned off by your organization's group policy.".into()),
                                Ok(NotificationSetting::DisabledByManifest) => Permission::Denied,
                                Ok(_) => Permission::Unknown,
                                Err(_) => Permission::Unknown,
                            };
                            let _ = reply.send(p);
                        }
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        ready_rx.recv().map_err(|_| "The notification thread did not start.".to_string())??;
        Ok(WinBackend { tx: Mutex::new(tx) })
    }

    fn send(&self, c: Cmd) {
        let _ = self.tx.lock().unwrap_or_else(|e| e.into_inner()).send(c);
    }
}

impl Backend for WinBackend {
    fn name(&self) -> &'static str {
        "toast"
    }
    fn authorize(&self) -> Permission {
        // Windows has no prompt: toasts are on until the person turns Mini off in Settings.
        self.permission()
    }
    fn permission(&self) -> Permission {
        let (r, rx) = mpsc::channel();
        self.send(Cmd::State(r));
        rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap_or(Permission::Unknown)
    }
    fn show(&self, n: &Notification) -> Result<(), String> {
        let (r, rx) = mpsc::channel();
        self.send(Cmd::Show(n.clone(), r));
        rx.recv_timeout(std::time::Duration::from_secs(10)).map_err(|_| "Windows did not answer in time.".to_string())?
    }
    fn close(&self, id: &str) {
        self.send(Cmd::Close(id.to_string()));
    }
    fn dnd(&self) -> Option<bool> {
        // SAFETY: no arguments; returns the state.
        let st = unsafe { SHQueryUserNotificationState() }.ok()?;
        // Busy, full-screen Direct3D, presentation mode and quiet time (Focus assist) all mean "do not disturb".
        Some(!(st == QUNS_ACCEPTS_NOTIFICATIONS || st == QUNS_APP || st == QUNS_NOT_PRESENT))
    }
    fn settings_hint(&self) -> &'static str {
        "Windows Settings > System > Notifications > Mini."
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::redaction::Level;

    fn n(title: &str, body: &str, urgent: bool) -> Notification {
        Notification { id: "n1".into(), title: title.into(), body: body.into(), replaces: false, urgent, level: Level::Glance, count: 1, group: "approval:".into() }
    }

    #[test]
    fn text_cannot_become_markup() {
        let x = toast_xml(&n("A <b>&\"'", "1 approval waiting", false));
        assert!(x.contains("<text>A &lt;b&gt;&amp;&quot;&apos;</text>"));
        assert!(x.contains(r#"launch="mini:open?id=n1""#));
        assert!(x.contains(r#"<audio silent="true"/>"#));
        assert!(toast_xml(&n("t", "b", true)).contains(r#"silent="false""#));
    }
}
