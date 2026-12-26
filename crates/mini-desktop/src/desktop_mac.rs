//! The macOS side of `host.desktop` (`desktop.rs`): the accessibility interface every assistive program uses.
//!
//! Only documented system calls are used, and the list is short on purpose; a test in `desktop.rs` reads this file
//! and fails when a name outside that list appears. Nothing here moves the pointer, sends keys, takes a picture of
//! the screen or brings another program to the front: a control is pressed by asking its own program to press it.
//!
//! Every call to another program runs on one thread, `mini-desktop-ax`. The elements a snapshot can act on are kept
//! on that thread under a number, and only the number leaves it.

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use mini_contract::desktop::same_bundle;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use objc2::msg_send;
use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::AnyObject;
use objc2_foundation::{NSArray, NSBundle, NSDictionary, NSNumber, NSSize, NSString};
use serde_json::json;

use crate::desktop::{AppInfo, DesktopBackend, Limits, RawNode, RawWindow, Seen, WindowInfo, SECURE_SUBROLE, TEXT_ROLES, VALUE_MAX};

type Ref = *const c_void;
type Object = Retained<AnyObject>;

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    #[allow(non_upper_case_globals)]
    static kAXTrustedCheckOptionPrompt: Ref;
    fn AXIsProcessTrusted() -> u8;
    fn AXIsProcessTrustedWithOptions(options: Ref) -> u8;
    fn AXUIElementCreateApplication(pid: i32) -> Ref;
    fn AXUIElementCopyAttributeValue(element: Ref, attribute: Ref, value: *mut Ref) -> i32;
    fn AXUIElementCopyActionNames(element: Ref, names: *mut Ref) -> i32;
    fn AXUIElementIsAttributeSettable(element: Ref, attribute: Ref, settable: *mut u8) -> i32;
    fn AXUIElementSetAttributeValue(element: Ref, attribute: Ref, value: Ref) -> i32;
    fn AXUIElementPerformAction(element: Ref, action: Ref) -> i32;
    fn AXUIElementSetMessagingTimeout(element: Ref, seconds: f32) -> i32;
    fn AXUIElementGetTypeID() -> usize;
    fn AXValueGetTypeID() -> usize;
    fn AXValueGetValue(value: Ref, kind: u32, out: *mut c_void) -> u8;
    fn CGSessionCopyCurrentDictionary() -> Ref;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFGetTypeID(object: Ref) -> usize;
}

// Accessibility error codes (AXError.h).
const DONE: i32 = 0;
const ERR_INVALID_ELEMENT: i32 = -25202;
const ERR_CANNOT_COMPLETE: i32 = -25204;
const ERR_ACTION_UNSUPPORTED: i32 = -25206;
const ERR_API_DISABLED: i32 = -25211;
/// The kind of an accessibility value that holds a width and a height (AXValue.h).
const VALUE_KIND_SIZE: u32 = 2;

/// How long one message to another program may take.
const MESSAGE_TIMEOUT_SECONDS: f32 = 2.0;
/// How long reading one window may take in all. A window that is slower is returned cut.
const CAPTURE_BUDGET: Duration = Duration::from_secs(5);

fn raw(object: &AnyObject) -> Ref {
    (object as *const AnyObject).cast()
}

/// Takes over an object a system call handed to its caller.
///
/// # Safety
/// `pointer` is null or an object the caller owns one reference to. System objects of this kind answer to the
/// Objective-C runtime, so letting go of the `Retained` lets go of that reference.
unsafe fn owned(pointer: Ref) -> Option<Object> {
    Retained::from_raw(pointer.cast_mut().cast())
}

fn error_for(code: i32) -> MiniError {
    let reason = |code, message: &str, reason: &str| MiniError::new(code, message).with_detail(json!({ "reason": reason }));
    match code {
        ERR_API_DISABLED => reason(ErrorCode::Forbidden, "Mini is not allowed to use accessibility on this computer. Allow it in System Settings.", "permission_denied"),
        ERR_CANNOT_COMPLETE => reason(ErrorCode::Timeout, "The other program did not answer in time. What was asked may still have happened.", "action_timeout"),
        ERR_INVALID_ELEMENT => reason(ErrorCode::Conflict, "That snapshot can no longer be used. Take a new one.", "snapshot_stale"),
        ERR_ACTION_UNSUPPORTED => reason(ErrorCode::InvalidInput, "That element cannot be pressed.", "action_not_supported"),
        other => MiniError::new(ErrorCode::UpstreamError, format!("The other program refused (accessibility error {other}).")),
    }
}

/// A failure that says the program or the element cannot be talked to at all, as opposed to "it has no such attribute".
fn hard(code: i32) -> bool {
    matches!(code, ERR_API_DISABLED | ERR_CANNOT_COMPLETE | ERR_INVALID_ELEMENT)
}

/// One attribute of an element. An element that does not have it answers `None`.
fn attribute(element: &AnyObject, name: &str) -> Result<Option<Object>, i32> {
    let key = NSString::from_str(name);
    let mut out: Ref = std::ptr::null();
    // SAFETY: `element` is an accessibility element, `key` a string, and `out` receives a reference this caller owns.
    let code = unsafe { AXUIElementCopyAttributeValue(raw(element), raw(&key), &mut out) };
    match code {
        // SAFETY: on success `out` is null or an owned object.
        DONE => Ok(unsafe { owned(out) }),
        code if hard(code) => Err(code),
        _ => Ok(None),
    }
}

fn text(element: &AnyObject, name: &str) -> Option<String> {
    let value = attribute(element, name).ok()??;
    value.downcast_ref::<NSString>().map(|s| s.to_string())
}

fn flag(element: &AnyObject, name: &str) -> Option<bool> {
    let value = attribute(element, name).ok()??;
    value.downcast_ref::<NSNumber>().map(|n| n.boolValue())
}

fn is_element(object: &AnyObject) -> bool {
    // SAFETY: both calls only read the kind of a live object.
    unsafe { CFGetTypeID(raw(object)) == AXUIElementGetTypeID() }
}

/// The elements in a list attribute (`AXChildren`, `AXWindows`), each given the message timeout.
fn elements(element: &AnyObject, name: &str) -> Result<Vec<Object>, i32> {
    let Some(value) = attribute(element, name)? else { return Ok(Vec::new()) };
    let Some(list) = value.downcast_ref::<NSArray>() else { return Ok(Vec::new()) };
    let found: Vec<Object> = list.to_vec().into_iter().filter(|o| is_element(o)).collect();
    for e in &found {
        patient(e);
    }
    Ok(found)
}

/// Sets how long this element may take to answer one message.
fn patient(element: &AnyObject) {
    // SAFETY: `element` is an accessibility element. A refusal leaves the system's own timeout, which is harmless.
    unsafe { AXUIElementSetMessagingTimeout(raw(element), MESSAGE_TIMEOUT_SECONDS) };
}

fn role(element: &AnyObject) -> Result<String, i32> {
    let value = attribute(element, "AXRole")?;
    Ok(value.and_then(|v| v.downcast_ref::<NSString>().map(|s| s.to_string())).unwrap_or_default())
}

/// What a person would call the element: its title, or else its description, or else its help text.
fn label(element: &AnyObject) -> String {
    ["AXTitle", "AXDescription", "AXHelp"].iter().find_map(|name| text(element, name).filter(|t| !t.trim().is_empty())).unwrap_or_default()
}

fn secure(element: &AnyObject) -> bool {
    text(element, "AXSubrole").as_deref() == Some(SECURE_SUBROLE)
}

fn can_press(element: &AnyObject) -> bool {
    let mut out: Ref = std::ptr::null();
    // SAFETY: `element` is an accessibility element and `out` receives a list this caller owns.
    let names = unsafe {
        if AXUIElementCopyActionNames(raw(element), &mut out) != DONE {
            return false;
        }
        owned(out)
    };
    let Some(names) = names else { return false };
    let Some(list) = names.downcast_ref::<NSArray>() else { return false };
    list.to_vec().iter().any(|n| n.downcast_ref::<NSString>().is_some_and(|s| s.to_string() == "AXPress"))
}

fn can_set_value(element: &AnyObject) -> bool {
    let key = NSString::from_str("AXValue");
    let mut settable: u8 = 0;
    // SAFETY: `element` is an accessibility element, `key` a string, and `settable` a byte the call fills.
    let code = unsafe { AXUIElementIsAttributeSettable(raw(element), raw(&key), &mut settable) };
    code == DONE && settable != 0
}

fn size(window: &AnyObject) -> (f64, f64) {
    let Some(value) = attribute(window, "AXSize").ok().flatten() else { return (0.0, 0.0) };
    let mut out = NSSize { width: 0.0, height: 0.0 };
    // SAFETY: the value is checked to be an accessibility value, and `out` is the struct its size kind is read into.
    let read = unsafe { CFGetTypeID(raw(&value)) == AXValueGetTypeID() && AXValueGetValue(raw(&value), VALUE_KIND_SIZE, (&mut out as *mut NSSize).cast()) != 0 };
    if read {
        (out.width, out.height)
    } else {
        (0.0, 0.0)
    }
}

/// The programs that are running and have a bundle id, without this process.
fn running() -> Vec<AppInfo> {
    let own = std::process::id() as i32;
    let apps = objc2_app_kit::NSWorkspace::sharedWorkspace().runningApplications();
    apps.to_vec()
        .into_iter()
        .filter_map(|a| {
            // SAFETY: `processIdentifier` is a plain property that returns a process id.
            let pid: i32 = unsafe { msg_send![&*a, processIdentifier] };
            let bundle_id = a.bundleIdentifier()?.to_string();
            if pid <= 0 || pid == own || bundle_id.is_empty() {
                return None;
            }
            let name = a.localizedName().map(|n| n.to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| bundle_id.clone());
            Some(AppInfo { name, bundle_id, pid })
        })
        .collect()
}

fn app_element(pid: i32) -> Option<Object> {
    // SAFETY: the call returns an element this caller owns; it does not talk to the program yet.
    let element = unsafe { owned(AXUIElementCreateApplication(pid)) }?;
    patient(&element);
    Some(element)
}

/// A program's windows in the order it lists them, with its main window first.
fn windows_of(app: &AnyObject) -> Result<Vec<Object>, i32> {
    let mut windows = elements(app, "AXWindows")?;
    if let Some(main) = attribute(app, "AXMainWindow")? {
        // SAFETY: `isEqual:` compares two live objects.
        let at = windows.iter().position(|w| unsafe { msg_send![&**w, isEqual: &*main] });
        if let Some(at) = at.filter(|at| *at > 0) {
            let main = windows.remove(at);
            windows.insert(0, main);
        }
    }
    Ok(windows)
}

/// The elements snapshots can still act on. Lives on the accessibility thread and never leaves it.
#[derive(Default)]
struct Ax {
    kept: HashMap<u64, Object>,
    next: u64,
}

impl Ax {
    fn element(&self, handle: u64) -> MiniResult<&AnyObject> {
        self.kept.get(&handle).map(|e| &**e).ok_or_else(|| error_for(ERR_INVALID_ELEMENT))
    }

    fn windows(&self, bundle_ids: &[String]) -> MiniResult<Vec<WindowInfo>> {
        let mut out = Vec::new();
        for app in running().into_iter().filter(|a| bundle_ids.iter().any(|b| same_bundle(b, &a.bundle_id))) {
            let Some(element) = app_element(app.pid) else { continue };
            let windows = match windows_of(&element) {
                Ok(w) => w,
                Err(ERR_API_DISABLED) => return Err(error_for(ERR_API_DISABLED)),
                // A program that is busy or closing has no windows to offer right now.
                Err(_) => continue,
            };
            for (index, window) in windows.iter().enumerate() {
                out.push(WindowInfo {
                    app: app.clone(),
                    index: index as u32,
                    title: text(window, "AXTitle").unwrap_or_default(),
                    minimized: flag(window, "AXMinimized").unwrap_or(false),
                });
            }
        }
        Ok(out)
    }

    fn capture(&mut self, bundle_id: &str, window: u32, limits: Limits) -> MiniResult<RawWindow> {
        let missing = |message: &str, reason: &str| MiniError::new(ErrorCode::NotFound, message).with_detail(json!({ "reason": reason }));
        let app = running().into_iter().find(|a| same_bundle(&a.bundle_id, bundle_id)).ok_or_else(|| missing("That program is not running.", "app_not_found"))?;
        let element = app_element(app.pid).ok_or_else(|| missing("That program is not running.", "app_not_found"))?;
        let mut windows = windows_of(&element).map_err(error_for)?;
        if window as usize >= windows.len() {
            return Err(missing("That program has no such window.", "window_not_found"));
        }
        let top = windows.swap_remove(window as usize);
        // The window itself must answer; anything below it that does not is left out.
        role(&top).map_err(error_for)?;
        let info = WindowInfo { app, index: window, title: text(&top, "AXTitle").unwrap_or_default(), minimized: flag(&top, "AXMinimized").unwrap_or(false) };
        let (width, height) = size(&top);

        let deadline = Instant::now() + CAPTURE_BUDGET;
        let mut nodes = Vec::new();
        let mut cut = false;
        let mut waiting = vec![(top, 0u16)];
        while let Some((element, depth)) = waiting.pop() {
            if nodes.len() >= limits.max_nodes || Instant::now() >= deadline {
                cut = true;
                break;
            }
            let role = match role(&element) {
                Ok(r) => r,
                // The program stopped answering: return what was read instead of waiting on every element.
                Err(ERR_CANNOT_COMPLETE) => {
                    cut = true;
                    break;
                }
                Err(_) => continue,
            };
            let children = elements(&element, "AXChildren").unwrap_or_default();
            if depth < limits.max_depth {
                waiting.extend(children.into_iter().rev().map(|c| (c, depth + 1)));
            } else if !children.is_empty() {
                cut = true;
            }
            let secure = secure(&element);
            let texty = TEXT_ROLES.contains(&role.as_str());
            // What is in a password field is never read, not even to throw it away.
            let value = if texty && !secure { text(&element, "AXValue").map(|v| v.chars().take(VALUE_MAX).collect()) } else { None };
            self.next += 1;
            nodes.push(RawNode {
                handle: self.next,
                depth,
                subrole: secure.then(|| SECURE_SUBROLE.to_string()),
                label: label(&element),
                value,
                enabled: flag(&element, "AXEnabled").unwrap_or(true),
                focused: flag(&element, "AXFocused").unwrap_or(false),
                can_press: can_press(&element),
                can_set_value: texty && can_set_value(&element),
                role,
            });
            self.kept.insert(self.next, element);
        }
        Ok(RawWindow { info, width, height, nodes, cut })
    }

    fn current(&self, handle: u64) -> MiniResult<Seen> {
        let element = self.element(handle)?;
        let role = role(element).map_err(error_for)?;
        Ok(Seen { role, label: label(element), enabled: flag(element, "AXEnabled").unwrap_or(true) })
    }

    fn press(&self, handle: u64) -> MiniResult<()> {
        let element = self.element(handle)?;
        let action = NSString::from_str("AXPress");
        // SAFETY: `element` is an accessibility element and `action` a string.
        match unsafe { AXUIElementPerformAction(raw(element), raw(&action)) } {
            DONE => Ok(()),
            code => Err(error_for(code)),
        }
    }

    fn set_value(&self, handle: u64, value: &str) -> MiniResult<Option<String>> {
        let element = self.element(handle)?;
        // A field can turn into a password field after its snapshot. It is still never typed into.
        if secure(element) {
            return Err(MiniError::new(ErrorCode::Forbidden, "Mini does not let apps type into password fields.").with_detail(json!({ "reason": "secure_field" })));
        }
        let key = NSString::from_str("AXValue");
        let typed = NSString::from_str(value);
        // SAFETY: `element` is an accessibility element; `key` and `typed` are strings that outlive the call.
        match unsafe { AXUIElementSetAttributeValue(raw(element), raw(&key), raw(&typed)) } {
            DONE => Ok(text(element, "AXValue")),
            code => Err(error_for(code)),
        }
    }
}

type Job = Box<dyn FnOnce(&mut Ax) + Send>;

/// `host.desktop` on macOS.
pub struct MacBackend {
    jobs: mpsc::Sender<Job>,
}

impl MacBackend {
    pub fn new() -> Self {
        let (jobs, inbox) = mpsc::channel::<Job>();
        let spawned = std::thread::Builder::new().name("mini-desktop-ax".into()).spawn(move || {
            let mut ax = Ax::default();
            for job in inbox {
                autoreleasepool(|_| job(&mut ax));
            }
        });
        if let Err(e) = spawned {
            // Every call then answers that the thread is gone, which is the truth.
            tracing::warn!("host.desktop: the accessibility thread did not start: {e}");
        }
        Self { jobs }
    }

    fn on_thread<T: Send + 'static>(&self, job: impl FnOnce(&mut Ax) -> MiniResult<T> + Send + 'static) -> MiniResult<T> {
        let gone = || MiniError::internal("Mini's accessibility thread is not running.");
        let (answer, wait) = mpsc::channel();
        let job: Job = Box::new(move |ax| {
            let _ = answer.send(job(ax));
        });
        self.jobs.send(job).map_err(|_| gone())?;
        wait.recv().map_err(|_| gone())?
    }
}

impl Default for MacBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl DesktopBackend for MacBackend {
    fn trusted(&self, prompt: bool) -> bool {
        if !prompt {
            // SAFETY: takes nothing and reads a setting.
            return unsafe { AXIsProcessTrusted() } != 0;
        }
        autoreleasepool(|_| {
            // SAFETY: the system's constant is a string that lives as long as the process.
            let key: &NSString = unsafe { &*kAXTrustedCheckOptionPrompt.cast::<NSString>() };
            let options = NSDictionary::from_slices(&[key], &[&*NSNumber::new_bool(true)]);
            // SAFETY: `options` is a dictionary that outlives the call.
            unsafe { AXIsProcessTrustedWithOptions(Retained::as_ptr(&options).cast()) != 0 }
        })
    }

    fn locked(&self) -> bool {
        autoreleasepool(|_| {
            // SAFETY: the call returns a dictionary this caller owns, or null when there is no desktop session.
            let Some(session) = (unsafe { owned(CGSessionCopyCurrentDictionary()) }) else {
                // No desktop session (a remote shell): there is no screen to act on.
                return true;
            };
            let key = NSString::from_str("CGSSessionScreenIsLocked");
            // SAFETY: `session` is a dictionary and `key` a string.
            let value: Option<Object> = unsafe { msg_send![&*session, objectForKey: &*key] };
            value.and_then(|v| v.downcast_ref::<NSNumber>().map(|n| n.boolValue())).unwrap_or(false)
        })
    }

    fn own_bundle_id(&self) -> Option<String> {
        autoreleasepool(|_| NSBundle::mainBundle().bundleIdentifier().map(|id| id.to_string()))
    }

    fn windows(&self, bundle_ids: &[String]) -> MiniResult<Vec<WindowInfo>> {
        let bundle_ids = bundle_ids.to_vec();
        self.on_thread(move |ax| ax.windows(&bundle_ids))
    }

    fn capture(&self, bundle_id: &str, window: u32, limits: Limits) -> MiniResult<RawWindow> {
        let bundle_id = bundle_id.to_string();
        self.on_thread(move |ax| ax.capture(&bundle_id, window, limits))
    }

    fn current(&self, handle: u64) -> MiniResult<Seen> {
        self.on_thread(move |ax| ax.current(handle))
    }

    fn press(&self, handle: u64) -> MiniResult<()> {
        self.on_thread(move |ax| ax.press(handle))
    }

    fn set_value(&self, handle: u64, value: &str) -> MiniResult<Option<String>> {
        let value = value.to_string();
        self.on_thread(move |ax| ax.set_value(handle, &value))
    }

    fn release(&self, handles: &[u64]) {
        if handles.is_empty() {
            return;
        }
        let handles = handles.to_vec();
        let _ = self.on_thread(move |ax| {
            for handle in handles {
                ax.kept.remove(&handle);
            }
            Ok(())
        });
    }
}

/// The kind of an accessibility value that holds a point (AXValue.h).
const VALUE_KIND_POINT: u32 = 1;
/// How long the Dock may take to answer while Mini is opening: a slow answer means the opening guesses instead.
const DOCK_TIMEOUT_SECONDS: f32 = 0.15;

/// Mini's own tile in the Dock, in screen points from the top left (for Unfold's flight from the Dock), read through
/// accessibility. Only when Mini is already allowed to use it: this never asks. None when it is not allowed, the Dock
/// does not answer quickly, or Mini has no tile.
pub(crate) fn own_dock_tile() -> Option<(f64, f64, f64, f64)> {
    // SAFETY: a plain query of this process's permission; it shows nothing.
    if unsafe { AXIsProcessTrusted() } == 0 {
        return None;
    }
    autoreleasepool(|_| {
        let apps = objc2_app_kit::NSWorkspace::sharedWorkspace().runningApplications();
        let dock = apps.to_vec().into_iter().find(|a| a.bundleIdentifier().is_some_and(|b| b.to_string() == "com.apple.dock"))?;
        // SAFETY: `processIdentifier` is a plain property that returns a process id.
        let pid: i32 = unsafe { msg_send![&*dock, processIdentifier] };
        // SAFETY: the call returns an element this caller owns; it does not talk to the program yet.
        let element = unsafe { owned(AXUIElementCreateApplication(pid)) }?;
        let quick = |e: &AnyObject| {
            // SAFETY: `e` is an accessibility element; a refusal leaves the system's own timeout.
            unsafe { AXUIElementSetMessagingTimeout(raw(e), DOCK_TIMEOUT_SECONDS) };
        };
        quick(&element);
        let own = objc2_app_kit::NSRunningApplication::currentApplication().localizedName()?.to_string();
        let lists = elements(&element, "AXChildren").ok()?;
        for list in lists.iter().filter(|l| role(l).ok().as_deref() == Some("AXList")) {
            quick(list);
            for item in elements(list, "AXChildren").ok()? {
                quick(&item);
                if text(&item, "AXSubrole").as_deref() != Some("AXApplicationDockItem") || text(&item, "AXTitle").as_deref() != Some(own.as_str()) {
                    continue;
                }
                let value = attribute(&item, "AXPosition").ok()??;
                let mut at = objc2_foundation::NSPoint { x: 0.0, y: 0.0 };
                // SAFETY: the value is checked to be an accessibility value, and `at` is the struct its point kind is read into.
                let read = unsafe { CFGetTypeID(raw(&value)) == AXValueGetTypeID() && AXValueGetValue(raw(&value), VALUE_KIND_POINT, (&mut at as *mut objc2_foundation::NSPoint).cast()) != 0 };
                let (w, h) = size(&item);
                return (read && w > 0.0 && h > 0.0).then_some((at.x, at.y, w, h));
            }
        }
        None
    })
}
