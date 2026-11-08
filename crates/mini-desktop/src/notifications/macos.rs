//! macOS: `UNUserNotificationCenter` (UserNotifications.framework).
//!
//! **What works where.** The framework needs the process to be a real application bundle: from a bare binary
//! (`target/release/mini`, `cargo run`) `+currentNotificationCenter` raises an Objective-C exception ("bundleProxyForCurrentProcess
//! is nil"). So [`MacBackend::new`] first checks `NSBundle.mainBundle` has a bundle identifier and a `.app` path; if not it uses the
//! **fallback**: `osascript -e 'display notification ...'`, which needs no bundle, shows glance text only, cannot be clicked and
//! cannot be updated in place (each banner is new), and is attributed to Script Editor by the system.
//!
//! From a `.app` that is ad-hoc or self-signed (the D12 identity, no Apple Developer account) the framework works: the bundle
//! identifier `dev.mini.Mini` is what the system keys the permission on, and it stays stable because the self-signed designated
//! requirement is stable. If `requestAuthorization` fails with an *error* (as opposed to the person saying no), the state becomes
//! `unavailable` with that reason and Settings shows it. This is **not verifiable on Linux**; the manual check list in the desktop README covers it.
//!
//! **Permission.** Asked the first time the person turns notifications on (`Outgoing::Authorize`): `.alert` and `.sound`. The answer is
//! asynchronous and reported through `OnPermission`. A "no" is kept by the system; Mini then says "System Settings > Notifications > Mini".
//!
//! **Clicks and foreground.** The delegate (`MiniNotificationDelegate`) is set when the backend is built, on the main thread before the
//! event loop runs, as the framework requires. `didReceiveNotificationResponse` reports the request identifier (our id) to the host.
//! `willPresentNotification` shows the banner even while Mini is frontmost, so the Settings "Send a test notification" is visible.
//!
//! Focus / Do Not Disturb is not readable without a private entitlement; the system itself holds banners back during a Focus, so
//! `dnd()` is `None`.

use super::{Backend, OnClick, OnPermission, Permission};
use block2::RcBlock;
use mini_host::delivery::Notification;
use objc2::rc::Retained;
use objc2::runtime::{Bool, ProtocolObject};
use objc2::{define_class, msg_send, AllocAnyThread, DefinedClass};
use objc2_foundation::{NSArray, NSBundle, NSError, NSObject, NSObjectProtocol, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification, UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNNotificationSettings, UNNotificationSound,
    UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use std::ptr::NonNull;
use std::sync::{Arc, Mutex};

pub struct DelegateIvars {
    on_click: OnClick,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "MiniNotificationDelegate"]
    #[ivars = DelegateIvars]
    pub struct MiniNotificationDelegate;

    unsafe impl NSObjectProtocol for MiniNotificationDelegate {}

    unsafe impl UNUserNotificationCenterDelegate for MiniNotificationDelegate {
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(&self, _center: &UNUserNotificationCenter, _n: &UNNotification, done: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>) {
            done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(&self, _center: &UNUserNotificationCenter, response: &UNNotificationResponse, done: &block2::DynBlock<dyn Fn()>) {
            let id = response.notification().request().identifier().to_string();
            (self.ivars().on_click)(&id);
            done.call(());
        }
    }
);

impl MiniNotificationDelegate {
    fn new(on_click: OnClick) -> Retained<Self> {
        let this = Self::alloc().set_ivars(DelegateIvars { on_click });
        unsafe { msg_send![super(this), init] }
    }
}

/// Is this process a real `.app` bundle with an identifier? Without one the framework would raise an exception.
fn in_app_bundle() -> bool {
    let bundle = NSBundle::mainBundle();
    bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")
}

pub struct MacBackend {
    /// `None`: a bare binary, or the framework refused; the `osascript` fallback is used.
    center: Option<Retained<UNUserNotificationCenter>>,
    _delegate: Option<Retained<MiniNotificationDelegate>>,
    state: Arc<Mutex<Permission>>,
    on_permission: OnPermission,
    fallback: Mutex<bool>,
}

// SAFETY: UNUserNotificationCenter is documented as thread-safe; the delegate is only retained here and its ivar is Send + Sync.
unsafe impl Send for MacBackend {}
unsafe impl Sync for MacBackend {}

impl MacBackend {
    /// Build on the main thread, before the event loop runs.
    pub fn new(on_click: OnClick, on_permission: OnPermission) -> MacBackend {
        let state = Arc::new(Mutex::new(Permission::Unknown));
        if !in_app_bundle() {
            *state.lock().unwrap() = Permission::Authorized;
            tracing::info!("notifications: not running from a .app bundle, using the osascript fallback (no click, glance text only)");
            return MacBackend { center: None, _delegate: None, state, on_permission, fallback: Mutex::new(true) };
        }
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let delegate = MiniNotificationDelegate::new(on_click);
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        let b = MacBackend { center: Some(center), _delegate: Some(delegate), state, on_permission, fallback: Mutex::new(false) };
        b.refresh_state();
        b
    }

    /// Read the current authorisation without asking; the answer arrives on a framework queue.
    fn refresh_state(&self) {
        let Some(center) = &self.center else { return };
        let state = self.state.clone();
        let report = self.on_permission.clone();
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: the framework passes a valid settings object for the duration of the block.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            let p = if status == UNAuthorizationStatus::NotDetermined {
                Permission::Unknown
            } else if status == UNAuthorizationStatus::Denied {
                Permission::Denied
            } else {
                Permission::Authorized
            };
            let changed = {
                let mut s = state.lock().unwrap();
                let c = *s != p;
                *s = p.clone();
                c
            };
            if changed {
                report(p);
            }
        });
        center.getNotificationSettingsWithCompletionHandler(&block);
    }
}

/// The AppleScript for the fallback: arguments go in `argv`, never into the script text, so no text can become script.
pub const FALLBACK_SCRIPT: &str = "on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run";

impl Backend for MacBackend {
    fn name(&self) -> &'static str {
        if *self.fallback.lock().unwrap() {
            "osascript"
        } else {
            "usernotifications"
        }
    }

    fn authorize(&self) -> Permission {
        let Some(center) = &self.center else { return self.permission() };
        let state = self.state.clone();
        let report = self.on_permission.clone();
        let block = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            let p = if granted.as_bool() {
                Permission::Authorized
            } else if error.is_null() {
                Permission::Denied
            } else {
                // An error (not a refusal): typically UNErrorCodeNotificationsNotAllowed for a bundle the system will not serve.
                Permission::Unavailable("macOS would not allow notifications for this copy of Mini (is it signed and in Applications?).".into())
            };
            *state.lock().unwrap() = p.clone();
            report(p);
        });
        center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &block);
        self.permission()
    }

    fn permission(&self) -> Permission {
        self.state.lock().unwrap().clone()
    }

    fn show(&self, n: &Notification) -> Result<(), String> {
        if *self.fallback.lock().unwrap() {
            let out = std::process::Command::new("osascript").arg("-e").arg(FALLBACK_SCRIPT).arg(&n.title).arg(&n.body).output().map_err(|e| e.to_string())?;
            return if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) };
        }
        let Some(center) = &self.center else { return Err("no notification center".into()) };
        if let Permission::Denied = self.permission() {
            return Err("Notifications are turned off for Mini in System Settings > Notifications.".into());
        }
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&n.title));
        content.setBody(&NSString::from_str(&n.body));
        content.setThreadIdentifier(&NSString::from_str(&n.group));
        if n.urgent {
            content.setSound(Some(&UNNotificationSound::defaultSound()));
        }
        // The same identifier replaces the delivered banner (coalescing).
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&n.id), &content, None);
        let id = n.id.clone();
        let block = RcBlock::new(move |error: *mut NSError| {
            if !error.is_null() {
                // SAFETY: a non-null NSError from the framework.
                let e = unsafe { &*error };
                tracing::warn!(id, "notification not delivered: {}", e.localizedDescription());
            }
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&block));
        Ok(())
    }

    fn close(&self, id: &str) {
        if let Some(center) = &self.center {
            center.removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(&[NSString::from_str(id)]));
        }
    }

    fn dnd(&self) -> Option<bool> {
        None
    }

    fn settings_hint(&self) -> &'static str {
        "System Settings > Notifications > Mini."
    }
}
