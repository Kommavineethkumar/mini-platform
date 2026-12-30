//! Automation on Linux (WebKitGTK), CONTRACT § 3.1.1: scripts in an isolated world, native input as synthesized
//! GDK events, dialogs / permissions / logins / file choosers as held prompts, a full network log from
//! `resource-load-started`, the third-party cookie policy, the inspector and cropped captures.
//! Main thread only.

use crate::automation::{err, normalize_origin, AnswerArgs, Button, CaptureArea, CookiePolicy, ImageFormat, Key, Mods, PromptKind, RawEvent, WORLD_NAME};
use crate::autoshared::{engine_error, Reply, Shared};
use crate::autostate::{clip, kind_of_mime, now_ms, NetEntry};
use gtk::gdk;
use gtk::glib::translate::ToGlibPtr;
use gtk::prelude::*;
use javascriptcore::ValueExt as _;
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::rc::Rc;
use std::time::Instant;
use webkit2gtk::{
    AuthenticationRequestExt as _, CookieManagerExt as _, FileChooserRequestExt as _, GeolocationPermissionRequest, NotificationPermissionRequest, PermissionRequestExt as _,
    SettingsExt as _, URIRequestExt as _, URIResponseExt as _, UserMediaPermissionRequest, UserMediaPermissionRequestExt as _, WebInspectorExt as _, WebResourceExt as _, WebViewExt as _,
};
use wry::WebViewExtUnix as _;

/// What the signal handlers of one page need.
#[derive(Clone)]
pub struct Attach {
    pub shared: Rc<Shared>,
    pub page: String,
}

// ---------------------------------------------------------------------------------------------- scripts

/// Run `script` (an expression giving the agent's JSON text) in the isolated world of the page's main frame.
pub fn eval_isolated(view: &wry::WebView, script: &str, done: Box<dyn FnOnce(MiniResult<String>)>) {
    let wk = view.webview();
    wk.evaluate_javascript(script, Some(WORLD_NAME), None, None::<&gtk::gio::Cancellable>, move |res| {
        done(match res {
            Ok(v) if v.is_string() => Ok(v.to_str().to_string()),
            Ok(_) => Err(MiniError::new(mini_contract::ErrorCode::Conflict, "The page could not run the script. It may still be loading, or it blocked scripts.")),
            Err(e) => Err(MiniError::new(mini_contract::ErrorCode::Conflict, format!("The page could not run the script: {}", e.message()))),
        })
    });
}

// ---------------------------------------------------------------------------------------------- signals

/// Connect the page's prompt, permission, login, file chooser and network signals. Handlers that do not
/// recognise a request return false, so WebKit's own behaviour (and wry's handlers) stay as they were.
pub fn attach(view: &wry::WebView, a: Attach) {
    let wk = view.webview();
    if let Some(ctx) = webkit2gtk::WebViewExt::context(&wk) {
        use webkit2gtk::WebContextExt as _;
        // Full memory + disk HTTP cache and BFCache, matching desktop browsers.
        ctx.set_cache_model(webkit2gtk::CacheModel::WebBrowser);
    }
    if let Some(settings) = webkit2gtk::WebViewExt::settings(&wk) {
        // getUserMedia exists only when this is on; every request still has to pass `permission`.
        settings.set_enable_media_stream(true);
        // WebKitGTK defaults DNS prefetching to off and hardware acceleration to OnDemand (CPU software
        // compositing until 3D/WebGL appears). Match desktop browsers: DNS prefetch, BFCache, always-on
        // GPU compositing, and no background `<a ping>` tracking requests.
        settings.set_enable_dns_prefetching(true);
        settings.set_enable_page_cache(true);
        settings.set_enable_smooth_scrolling(true);
        settings.set_hardware_acceleration_policy(webkit2gtk::HardwareAccelerationPolicy::Always);
        settings.set_enable_hyperlink_auditing(false);
        // Diagnostics and tests: MINI_WEBVIEW_MOCK_MEDIA=1 gives machines without a camera or microphone fake ones, so a
        // page's getUserMedia gets as far as asking for permission.
        if std::env::var("MINI_WEBVIEW_MOCK_MEDIA").is_ok_and(|v| v == "1") {
            settings.set_enable_mock_capture_devices(true);
        }
    }
    // The agent is a user script of the isolated world: that keeps the world (and the agent's refs) alive for the
    // page; a world made only for one evaluation is gone as soon as the evaluation ends. It starts in every new
    // document, so a navigation makes every earlier ref stale.
    if let Some(ucm) = wk.user_content_manager() {
        use webkit2gtk::UserContentManagerExt as _;
        let agent = webkit2gtk::UserScript::for_world(
            crate::automation::PAGE_AGENT_JS,
            webkit2gtk::UserContentInjectedFrames::TopFrame,
            webkit2gtk::UserScriptInjectionTime::Start,
            WORLD_NAME,
            &[],
            &[],
        );
        ucm.add_script(&agent);
    }
    on_close(&wk, {
        let a = a.clone();
        move || a.shared.closes_itself(&a.page)
    });
    wk.connect_script_dialog({
        let a = a.clone();
        move |_, dialog| on_dialog(&a, dialog)
    });
    wk.connect_permission_request({
        let a = a.clone();
        move |wk, req| on_permission(&a, wk, req)
    });
    wk.connect_authenticate({
        let a = a.clone();
        move |_, req| on_auth(&a, req)
    });
    wk.connect_run_file_chooser({
        let a = a.clone();
        move |wk, req| on_file_chooser(&a, wk, req)
    });
    wk.connect_resource_load_started({
        let a = a.clone();
        move |wk, res, req| on_resource(&a, wk, res, req)
    });
}

/// Tell when the page's own load failed before anything of it came, with its address and the engine's words. WebKit's own error
/// page still comes, under the Browser's card: it keeps the failed address and the page before it in the history, so Try again and
/// Back go where they say. A load that was stopped, replaced by another, or became a download is no failure.
pub fn on_not_opened(view: &wry::WebView, tell: impl Fn(&str, &str) + 'static) {
    view.webview().connect_load_failed(move |_, at, url, error| {
        if not_opened(at, error) {
            tell(url, error.message());
        }
        false
    });
}

/// Tell when the process that draws `view` ended by itself: it crashed, or took more memory than the system gives it. What was drawn
/// stays on screen, so without a word nobody can tell why nothing in it answers.
pub fn on_process_ended(view: &wry::WebView, tell: impl Fn() + 'static) {
    view.webview().connect_web_process_terminated(move |_, why| {
        if why != webkit2gtk::WebProcessTerminationReason::TerminatedByApi {
            tell();
        }
    });
}

/// How long a page that closes may take to show that it still answers.
const LAST_WORD: std::time::Duration = std::time::Duration::from_secs(5);

/// Let go of a page that closes. WebKit asks the process of a closed page to end, and one caught in its own script never hears it: it
/// went on at full speed until the computer was restarted. So the view goes once its page answers, and else its process is ended.
pub fn let_go(view: wry::WebView) {
    use gtk::prelude::WidgetExt;
    use std::cell::Cell;
    let wk = view.webview();
    wk.hide();
    let leaving = Rc::new(Cell::new(Some(view)));
    let answered = leaving.clone();
    // Out of the answer itself first: the view must not go while WebKit is still at work in it.
    wk.evaluate_javascript("1", Some(WORLD_NAME), None, None::<&gtk::gio::Cancellable>, move |_| {
        gtk::glib::idle_add_local_once(move || drop(answered.take()));
    });
    gtk::glib::timeout_add_local_once(LAST_WORD, move || {
        if let Some(view) = leaving.take() {
            view.webview().terminate_web_process();
        }
    });
}

/// Tell when the page closes itself, in place of wry's own answer: that one destroys the widget while Mini still has the page, which
/// left a blank tab that no address could bring back.
fn on_close(wk: &webkit2gtk::WebView, tell: impl Fn() + 'static) {
    use gtk::glib::{self, translate::IntoGlib as _};
    let object: *mut glib::gobject_ffi::GObject = wk.upcast_ref::<glib::Object>().as_ptr();
    // SAFETY: `wk` is alive for the whole block, its class knows the signal, and this runs on the GTK main thread.
    unsafe {
        let signal = glib::gobject_ffi::g_signal_lookup(c"close".as_ptr(), wk.type_().into_glib());
        glib::gobject_ffi::g_signal_handlers_disconnect_matched(object, glib::gobject_ffi::G_SIGNAL_MATCH_ID, signal, 0, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
    }
    wk.connect_close(move |_| tell());
}

fn not_opened(at: webkit2gtk::LoadEvent, error: &gtk::glib::Error) -> bool {
    use webkit2gtk::{LoadEvent, NetworkError, PolicyError};
    matches!(at, LoadEvent::Started | LoadEvent::Redirected)
        && !error.matches(NetworkError::Cancelled)
        && !error.matches(gtk::gio::IOErrorEnum::Cancelled)
        && error.kind::<PolicyError>().is_none()
}

fn on_dialog(a: &Attach, dialog: &webkit2gtk::ScriptDialog) -> bool {
    use webkit2gtk::ScriptDialogType as T;
    let ty = dialog.dialog_type();
    let kind = match ty {
        T::Alert => "alert",
        T::Confirm => "confirm",
        T::Prompt => "prompt",
        T::BeforeUnloadConfirm => "beforeunload",
        _ => return false,
    };
    let mut fields = json!({ "kind": kind, "message": clip(dialog.message().as_deref().unwrap_or(""), 10_000) });
    let default_text = if ty == T::Prompt { dialog.prompt_get_default_text().map(|t| t.to_string()) } else { None };
    if let Some(t) = &default_text {
        fields["defaultText"] = json!(clip(t, 10_000));
    }
    let d = dialog.clone();
    a.shared.raise(
        &a.page,
        PromptKind::Dialog,
        fields,
        Box::new(move |ans, reply| {
            let (accept, text) = match ans {
                AnswerArgs::Dialog { accept, text } => (accept, text),
                _ => (false, None),
            };
            match ty {
                T::Confirm | T::BeforeUnloadConfirm => d.confirm_set_confirmed(accept),
                // A cancelled prompt returns null to the page: no text is set.
                T::Prompt if accept => d.prompt_set_text(&text.or(default_text).unwrap_or_default()),
                _ => {}
            }
            d.close();
            let _ = reply.send(Ok(json!({})));
        }),
    );
    true
}

fn on_permission(a: &Attach, wk: &webkit2gtk::WebView, req: &webkit2gtk::PermissionRequest) -> bool {
    let perms: Vec<&'static str> = if let Some(m) = req.downcast_ref::<UserMediaPermissionRequest>() {
        let mut v = Vec::new();
        if m.is_for_video_device() {
            v.push("camera");
        }
        if m.is_for_audio_device() {
            v.push("microphone");
        }
        v
    } else if req.is::<GeolocationPermissionRequest>() {
        vec!["geolocation"]
    } else if req.is::<NotificationPermissionRequest>() {
        vec!["notifications"]
    } else {
        vec![]
    };
    // Anything else (screen sharing, DRM key systems, device info…) keeps the engine's own handling.
    if perms.is_empty() {
        return false;
    }
    let url = wk.uri().map(|u| u.to_string()).or_else(|| a.shared.url_of(&a.page)).unwrap_or_default();
    let Some(origin) = normalize_origin(&url) else { return false };
    let known: Vec<Option<bool>> = perms.iter().map(|p| a.shared.remembered(&a.page, &origin, p)).collect();
    if known.contains(&Some(false)) {
        req.deny();
        return true;
    }
    if known.iter().all(|k| *k == Some(true)) {
        req.allow();
        return true;
    }
    let mut fields = json!({ "origin": origin, "permission": perms[0] });
    if perms.len() > 1 {
        fields["includes"] = json!(perms);
    }
    let (req, shared, page) = (req.clone(), a.shared.clone(), a.page.clone());
    a.shared.raise(
        &a.page,
        PromptKind::Permission,
        fields,
        Box::new(move |ans, reply| {
            let (allow, remember) = match ans {
                AnswerArgs::Permission { allow, remember } => (allow, remember),
                _ => (false, false),
            };
            if remember {
                shared.remember(&page, &origin, &perms, allow);
            }
            if allow {
                req.allow();
            } else {
                req.deny();
            }
            let _ = reply.send(Ok(json!({})));
        }),
    );
    true
}

fn on_auth(a: &Attach, req: &webkit2gtk::AuthenticationRequest) -> bool {
    use webkit2gtk::AuthenticationScheme as S;
    let scheme = match req.scheme() {
        S::HttpBasic => "basic",
        S::HttpDigest => "digest",
        S::Ntlm => "ntlm",
        S::Negotiate => "negotiate",
        S::Default => "other",
        // login forms, client certificates and server trust are not password logins
        _ => return false,
    };
    let host = req.host().map(|h| h.to_string()).unwrap_or_default();
    let mut fields = json!({ "host": host, "scheme": scheme, "isProxy": req.is_for_proxy() });
    if let Some(r) = req.realm().filter(|r| !r.is_empty()) {
        fields["realm"] = json!(clip(&r, 200));
    }
    let req = req.clone();
    a.shared.raise(
        &a.page,
        PromptKind::Auth,
        fields,
        Box::new(move |ans, reply| {
            match ans {
                AnswerArgs::Auth { creds: Some((user, pass)) } => {
                    // The credential goes straight to WebKit and is not kept or logged anywhere here.
                    let cred = webkit2gtk::Credential::new(&user, &pass.0, webkit2gtk::CredentialPersistence::None);
                    // SAFETY: both are live GObjects; the binding for this call is missing in webkit2gtk 2.0.2.
                    unsafe { webkit2gtk::ffi::webkit_authentication_request_authenticate(req.to_glib_none().0, cred.to_glib_none().0) };
                }
                _ => req.cancel(),
            }
            let _ = reply.send(Ok(json!({})));
        }),
    );
    true
}

fn on_file_chooser(a: &Attach, wk: &webkit2gtk::WebView, req: &webkit2gtk::FileChooserRequest) -> bool {
    let multiple = req.selects_multiple();
    let accept: Vec<String> = req.mime_types().iter().map(|m| m.to_string()).collect();
    let (req, wk) = (req.clone(), wk.clone());
    a.shared.raise(
        &a.page,
        PromptKind::FileChooser,
        json!({ "multiple": multiple, "accept": &accept }),
        Box::new(move |ans, reply| match ans {
            AnswerArgs::FileChooser { pick: true } => pick_files(&wk, req, multiple, &accept, reply),
            _ => {
                req.cancel();
                let _ = reply.send(Ok(json!({ "picked": 0 })));
            }
        }),
    );
    true
}

/// Show the system's open dialog to the person, in the page's window, and give the page what they pick.
/// The app never sees the paths.
fn pick_files(wk: &webkit2gtk::WebView, req: webkit2gtk::FileChooserRequest, multiple: bool, accept: &[String], reply: Reply) {
    let parent = wk.toplevel().and_then(|t| t.downcast::<gtk::Window>().ok());
    let filter = crate::picker::page_filter(accept, req.mime_types_filter());
    let done = move |paths: Vec<std::path::PathBuf>| {
        let paths: Vec<String> = paths.iter().map(|p| p.to_string_lossy().to_string()).collect();
        if paths.is_empty() {
            req.cancel();
        } else {
            req.select_files(&paths.iter().map(String::as_str).collect::<Vec<_>>());
        }
        let _ = reply.send(Ok(json!({ "picked": paths.len() })));
    };
    crate::picker::pick_gtk(parent.as_ref(), multiple, filter, Box::new(done));
}

fn on_resource(a: &Attach, wk: &webkit2gtk::WebView, res: &webkit2gtk::WebResource, req: &webkit2gtk::URIRequest) {
    let url = res.uri().map(|u| u.to_string()).unwrap_or_default();
    if url.is_empty() || url.starts_with("data:") || url.starts_with("blob:") {
        return;
    }
    let method = req.http_method().map(|m| m.to_string()).unwrap_or_else(|| "GET".into());
    let main = wk.main_resource().is_some_and(|m| &m == res);
    let started = Instant::now();
    // Avoid deprecated `received-data` which fires cross-process IPC on every network chunk and stalls the UI thread.
    res.connect_finished({
        let (a, url, method) = (a.clone(), url.clone(), method.clone());
        move |r| {
            let resp = r.response();
            if main {
                // Look again (`docCache`): only the header's value is kept, joined when it came more than once.
                let cc = resp.as_ref().and_then(|x| x.http_headers()).and_then(|h| h.list("Cache-Control")).map(|v| v.to_string());
                a.shared.doc_response(&a.page, cc);
            }
            let status = resp.as_ref().map(|x| x.status_code()).filter(|s| *s > 0).map(|s| s.min(u16::MAX as u32) as u16);
            let mime = resp.as_ref().and_then(|x| x.mime_type()).map(|m| m.to_string()).unwrap_or_default();
            let size = resp.as_ref().map(|x| x.content_length()).filter(|l| *l > 0);
            a.shared.net(
                &a.page,
                NetEntry {
                    method: method.clone(),
                    url: clip(&url, 2000),
                    status,
                    kind: kind_of_mime(&mime, main).to_string(),
                    ms: Some(started.elapsed().as_millis() as u64),
                    bytes: size,
                    ts: now_ms(),
                    failed: false,
                },
            );
        }
    });
    res.connect_failed({
        let (a, url, method) = (a.clone(), url, method);
        move |_, _| {
            a.shared.net(
                &a.page,
                NetEntry { method: method.clone(), url: clip(&url, 2000), status: None, kind: if main { "document" } else { "other" }.into(), ms: Some(started.elapsed().as_millis() as u64), bytes: None, ts: now_ms(), failed: true },
            );
        }
    });
}

// ---------------------------------------------------------------------------------------------- cookies

/// Third-party cookie policy of the web context a page belongs to (shared by the pages of a store).
pub fn apply_policy(view: &wry::WebView, policy: CookiePolicy) {
    use webkit2gtk::{CookieAcceptPolicy, WebsiteDataManagerExt as _};
    let Some(cm) = view.webview().website_data_manager().and_then(|m| m.cookie_manager()) else { return };
    cm.set_accept_policy(match policy {
        CookiePolicy::Allow => CookieAcceptPolicy::Always,
        CookiePolicy::Block => CookieAcceptPolicy::NoThirdParty,
    });
}

/// `clearStore`: delete everything the view's store keeps, cookies and caches included.
pub fn clear_store(view: &wry::WebView, done: Box<dyn FnOnce(Result<(), String>)>) {
    use webkit2gtk::{WebsiteDataManagerExtManual as _, WebsiteDataTypes};
    let Some(m) = view.webview().website_data_manager() else { return done(Err("This profile has no data manager to clear.".into())) };
    // The binding asks for `Send`; WebKit answers on this thread, and the guard panics if that ever changes.
    let done = gtk::glib::thread_guard::ThreadGuard::new(done);
    // A time span of 0 means all of it, whatever its age.
    m.clear(WebsiteDataTypes::ALL, gtk::glib::TimeSpan(0), None::<&gtk::gio::Cancellable>, move |r| {
        (done.into_inner())(r.map_err(|e| format!("The engine could not clear this profile: {}", e.message())))
    });
}

/// `siteData` (X-ray): which other kinds of site data the page's store keeps per domain, from its website data manager.
/// WebKitGTK knows only the HTTP cache's size, so the other kinds come with no size. Names are never read.
pub fn site_data(view: &wry::WebView, done: Box<dyn FnOnce(MiniResult<Value>)>) {
    use webkit2gtk::{WebsiteDataManagerExt as _, WebsiteDataTypes as T};
    let Some(m) = view.webview().website_data_manager() else { return done(Err(err::unsupported("This page has no data manager to read."))) };
    let kinds = [
        (T::INDEXEDDB_DATABASES | T::WEBSQL_DATABASES, "databases"),
        (T::SERVICE_WORKER_REGISTRATIONS, "workers"),
        (T::DOM_CACHE | T::OFFLINE_APPLICATION_CACHE, "caches"),
        (T::DISK_CACHE, "httpCache"),
    ];
    let all = kinds.iter().fold(T::empty(), |a, (t, _)| a | *t);
    m.fetch(all, None::<&gtk::gio::Cancellable>, move |r| match r {
        Ok(list) => {
            let entries: Vec<Value> = list
                .iter()
                .filter_map(|d| {
                    let domain = d.name()?.to_string();
                    let has = d.types();
                    let ks: Vec<&str> = kinds.iter().filter(|(t, _)| has.intersects(*t)).map(|(_, k)| *k).collect();
                    let bytes = has.contains(T::DISK_CACHE).then(|| d.size(T::DISK_CACHE)).filter(|b| *b > 0);
                    (!ks.is_empty()).then(|| json!({ "domain": domain, "kinds": ks, "bytes": bytes }))
                })
                .collect();
            done(Ok(json!({ "entries": entries })))
        }
        Err(e) => done(Err(MiniError::internal(format!("The engine could not list its site data: {}", e.message())))),
    });
}

// ---------------------------------------------------------------------------------------------- blocking

thread_local! {
    /// Per page, the latest `setBlocked`: a compiled filter that arrives after a newer request is dropped.
    static BLOCK_GEN: RefCell<std::collections::HashMap<String, u64>> = RefCell::new(std::collections::HashMap::new());
}

/// `setBlocked` (BRW-20): third-party loads from `hosts` (and hosts under them) fail on this page, by a content filter
/// on the page's own user content manager, so it holds across navigations until the next `setBlocked`. An empty list
/// takes the filter away. `done` runs once the filter is in place (or was dropped for a newer request).
pub fn set_blocked(view: &wry::WebView, page: &str, hosts: &[String], done: Box<dyn FnOnce(MiniResult<()>)>) {
    use gtk::glib::ffi as glib_ffi;
    use gtk::glib::translate::from_glib_full;
    use webkit2gtk::UserContentManagerExt as _;
    let Some(ucm) = view.webview().user_content_manager() else { return done(Err(err::unsupported("This page has no content manager to block with."))) };
    let ident: String = format!("mini-blocked-{}", page.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect::<String>());
    let gen = BLOCK_GEN.with(|g| {
        let mut g = g.borrow_mut();
        let n = g.get(page).copied().unwrap_or(0) + 1;
        g.insert(page.to_string(), n);
        n
    });
    ucm.remove_filter_by_id(&ident);
    if hosts.is_empty() {
        return done(Ok(()));
    }
    let dir = gtk::glib::user_cache_dir().join("mini").join("content-filters");
    if std::fs::create_dir_all(&dir).is_err() {
        return done(Err(MiniError::internal("Could not prepare the content filter store.")));
    }
    struct Pending {
        ucm: webkit2gtk::UserContentManager,
        page: String,
        ident: String,
        gen: u64,
        done: Box<dyn FnOnce(MiniResult<()>)>,
    }
    unsafe extern "C" fn saved(store: *mut gtk::glib::gobject_ffi::GObject, res: *mut gtk::gio::ffi::GAsyncResult, data: glib_ffi::gpointer) {
        // SAFETY: `data` is the box handed to `save` below, given back exactly once.
        let p = unsafe { Box::from_raw(data as *mut Pending) };
        let mut error: *mut glib_ffi::GError = std::ptr::null_mut();
        // SAFETY: `store` and `res` are the live objects of this callback.
        let filter = unsafe { webkit2gtk::ffi::webkit_user_content_filter_store_save_finish(store as *mut _, res, &mut error) };
        // SAFETY: the store was created with a full reference that this callback now drops.
        unsafe { gtk::glib::gobject_ffi::g_object_unref(store) };
        if filter.is_null() {
            let why = if error.is_null() {
                String::new()
            } else {
                // SAFETY: a GError WebKit gave us; taken over and freed by the wrapper.
                let e: gtk::glib::Error = unsafe { from_glib_full(error) };
                e.message().to_string()
            };
            return (p.done)(Err(MiniError::internal(format!("The engine did not take the block list: {why}"))));
        }
        let current = BLOCK_GEN.with(|g| g.borrow().get(&p.page).copied() == Some(p.gen));
        if current {
            p.ucm.remove_filter_by_id(&p.ident);
            // SAFETY: a live manager and the filter WebKit just compiled.
            unsafe { webkit2gtk::ffi::webkit_user_content_manager_add_filter(p.ucm.to_glib_none().0, filter) };
        }
        // SAFETY: `save_finish` gave a full reference; the manager keeps its own.
        unsafe { webkit2gtk::ffi::webkit_user_content_filter_unref(filter) };
        (p.done)(Ok(()))
    }
    let rules = mini_host::engines::sites::webkit_block_rules(hosts);
    let Ok(path) = std::ffi::CString::new(dir.to_string_lossy().into_owned()) else { return done(Err(MiniError::internal("Bad content filter path."))) };
    let Ok(cident) = std::ffi::CString::new(ident.clone()) else { return done(Err(MiniError::internal("Bad content filter name."))) };
    let bytes = gtk::glib::Bytes::from_owned(rules.into_bytes());
    let pending = Box::new(Pending { ucm, page: page.to_string(), ident, gen, done });
    // SAFETY: plain C calls with live arguments; the store reference and the box are released in `saved`.
    unsafe {
        let store = webkit2gtk::ffi::webkit_user_content_filter_store_new(path.as_ptr());
        webkit2gtk::ffi::webkit_user_content_filter_store_save(
            store,
            cident.as_ptr(),
            ToGlibPtr::<*const gtk::glib::ffi::GBytes>::to_glib_none(&bytes).0 as *mut _,
            std::ptr::null_mut(),
            Some(saved),
            Box::into_raw(pending) as glib_ffi::gpointer,
        );
    }
}

/// The page closed: forget its block generation.
pub fn forget_blocked(page: &str) {
    BLOCK_GEN.with(|g| g.borrow_mut().remove(page));
}

// ---------------------------------------------------------------------------------------------- inspector

/// Developer mode: allow (or stop allowing) WebKitGTK's own Inspect Element on a view.
pub fn set_devtools(view: &wry::WebView, enabled: bool) {
    if let Some(settings) = webkit2gtk::WebViewExt::settings(&view.webview()) {
        settings.set_enable_developer_extras(enabled);
    }
}

pub fn inspect(view: &wry::WebView, _mode: Option<&str>) -> MiniResult<()> {
    let wk = view.webview();
    if let Some(settings) = webkit2gtk::WebViewExt::settings(&wk) {
        settings.set_enable_developer_extras(true);
    }
    let inspector = wk.inspector().ok_or_else(|| err::unsupported("This page has no web inspector."))?;
    inspector.show();
    Ok(())
}

// ---------------------------------------------------------------------------------------------- input

/// Page pixels one unit of GDK smooth-scroll delta moves WebKitGTK (measured with `tools/automation-check.sh`:
/// a delta of 7.5 scrolled 555 px). Wheel events are planned in CSS pixels, so deltas are divided by this.
const WHEEL_PX_PER_TICK: f64 = 74.0;

fn gdk_state(m: Mods) -> gdk::ModifierType {
    let mut s = gdk::ModifierType::empty();
    if m.shift {
        s |= gdk::ModifierType::SHIFT_MASK;
    }
    if m.ctrl {
        s |= gdk::ModifierType::CONTROL_MASK;
    }
    if m.alt {
        s |= gdk::ModifierType::MOD1_MASK;
    }
    if m.meta {
        s |= gdk::ModifierType::SUPER_MASK;
    }
    s
}

fn button_number(b: Button) -> u32 {
    match b {
        Button::Left => 1,
        Button::Middle => 2,
        Button::Right => 3,
    }
}

fn button_mask(b: Button) -> gdk::ModifierType {
    match b {
        Button::Left => gdk::ModifierType::BUTTON1_MASK,
        Button::Middle => gdk::ModifierType::BUTTON2_MASK,
        Button::Right => gdk::ModifierType::BUTTON3_MASK,
    }
}

/// The GDK key symbol of a DOM key.
fn keyval(key: &Key) -> u32 {
    use gdk::keys::constants as k;
    let named = match key.key.as_str() {
        "Enter" => Some(k::Return),
        "Tab" => Some(k::Tab),
        "Escape" => Some(k::Escape),
        "Backspace" => Some(k::BackSpace),
        "Delete" => Some(k::Delete),
        "Insert" => Some(k::Insert),
        "ArrowUp" => Some(k::Up),
        "ArrowDown" => Some(k::Down),
        "ArrowLeft" => Some(k::Left),
        "ArrowRight" => Some(k::Right),
        "Home" => Some(k::Home),
        "End" => Some(k::End),
        "PageUp" => Some(k::Page_Up),
        "PageDown" => Some(k::Page_Down),
        "Shift" => Some(k::Shift_L),
        "Control" => Some(k::Control_L),
        "Alt" => Some(k::Alt_L),
        "Meta" => Some(k::Super_L),
        "F1" => Some(k::F1),
        "F2" => Some(k::F2),
        "F3" => Some(k::F3),
        "F4" => Some(k::F4),
        "F5" => Some(k::F5),
        "F6" => Some(k::F6),
        "F7" => Some(k::F7),
        "F8" => Some(k::F8),
        "F9" => Some(k::F9),
        "F10" => Some(k::F10),
        "F11" => Some(k::F11),
        "F12" => Some(k::F12),
        _ => None,
    };
    match named {
        Some(v) => *v,
        None => key.key.chars().next().map(|c| *gdk::keys::Key::from_unicode(c)).unwrap_or(0),
    }
}

struct Target {
    window: gdk::Window,
    pointer: Option<gdk::Device>,
    keyboard: Option<gdk::Device>,
    origin: (i32, i32),
    zoom: f64,
    keymap: Option<gdk::Keymap>,
}

fn monotonic_ms() -> u32 {
    (gtk::glib::monotonic_time() / 1000) as u32
}

impl Target {
    unsafe fn base(&self, ty: gdk::EventType) -> gdk::Event {
        let ev = gdk::Event::new(ty);
        let raw: *mut gdk::ffi::GdkEvent = ToGlibPtr::<*const gdk::ffi::GdkEvent>::to_glib_none(&ev).0 as *mut _;
        // every variant starts with: type, window, send_event
        (*raw).any.window = gtk::glib::translate::ToGlibPtr::to_glib_full(&self.window);
        (*raw).any.send_event = 1;
        ev
    }

    fn set_devices(&self, ev: &mut gdk::Event, keyboard: bool) {
        let dev = if keyboard { self.keyboard.as_ref() } else { self.pointer.as_ref() };
        ev.set_device(dev);
        ev.set_source_device(dev);
    }

    fn pointer_xy(&self, x: f64, y: f64) -> (f64, f64, f64, f64) {
        let (lx, ly) = (x * self.zoom, y * self.zoom);
        (lx, ly, lx + self.origin.0 as f64, ly + self.origin.1 as f64)
    }

    fn motion(&self, x: f64, y: f64, state: gdk::ModifierType) -> gdk::Event {
        let (lx, ly, rx, ry) = self.pointer_xy(x, y);
        let mut ev = unsafe {
            let ev = self.base(gdk::EventType::MotionNotify);
            let raw: *mut gdk::ffi::GdkEvent = ToGlibPtr::<*const gdk::ffi::GdkEvent>::to_glib_none(&ev).0 as *mut _;
            let m = &mut (*raw).motion;
            m.time = monotonic_ms();
            m.x = lx;
            m.y = ly;
            m.x_root = rx;
            m.y_root = ry;
            m.state = state.bits();
            m.is_hint = 0;
            ev
        };
        self.set_devices(&mut ev, false);
        ev
    }

    fn button(&self, ty: gdk::EventType, x: f64, y: f64, button: Button, state: gdk::ModifierType) -> gdk::Event {
        let (lx, ly, rx, ry) = self.pointer_xy(x, y);
        let mut ev = unsafe {
            let ev = self.base(ty);
            let raw: *mut gdk::ffi::GdkEvent = ToGlibPtr::<*const gdk::ffi::GdkEvent>::to_glib_none(&ev).0 as *mut _;
            let b = &mut (*raw).button;
            b.time = monotonic_ms();
            b.x = lx;
            b.y = ly;
            b.x_root = rx;
            b.y_root = ry;
            b.state = state.bits();
            b.button = button_number(button);
            ev
        };
        self.set_devices(&mut ev, false);
        ev
    }

    fn scroll(&self, x: f64, y: f64, dx: f64, dy: f64, state: gdk::ModifierType) -> gdk::Event {
        let (lx, ly, rx, ry) = self.pointer_xy(x, y);
        let mut ev = unsafe {
            let ev = self.base(gdk::EventType::Scroll);
            let raw: *mut gdk::ffi::GdkEvent = ToGlibPtr::<*const gdk::ffi::GdkEvent>::to_glib_none(&ev).0 as *mut _;
            let s = &mut (*raw).scroll;
            s.time = monotonic_ms();
            s.x = lx;
            s.y = ly;
            s.x_root = rx;
            s.y_root = ry;
            s.state = state.bits();
            s.direction = gdk::ffi::GDK_SCROLL_SMOOTH;
            s.delta_x = dx / WHEEL_PX_PER_TICK;
            s.delta_y = dy / WHEEL_PX_PER_TICK;
            s.is_stop = 0;
            ev
        };
        self.set_devices(&mut ev, false);
        ev
    }

    fn key(&self, down: bool, key: &Key, mods: Mods) -> gdk::Event {
        let kv = keyval(key);
        let (code, group) = self
            .keymap
            .as_ref()
            .and_then(|m| m.entries_for_keyval(kv).into_iter().next())
            .map(|e| (e.keycode() as u16, e.group().clamp(0, 3) as u8))
            .unwrap_or((0, 0));
        let text = key.text.clone().unwrap_or_default();
        let mut ev = unsafe {
            let ev = self.base(if down { gdk::EventType::KeyPress } else { gdk::EventType::KeyRelease });
            let raw: *mut gdk::ffi::GdkEvent = ToGlibPtr::<*const gdk::ffi::GdkEvent>::to_glib_none(&ev).0 as *mut _;
            let k = &mut (*raw).key;
            k.time = monotonic_ms();
            k.state = gdk_state(mods).bits();
            k.keyval = kv;
            k.hardware_keycode = code;
            k.group = group;
            k.is_modifier = key.is_modifier() as u32;
            // gdk_event_free releases the string with g_free
            let cstr = std::ffi::CString::new(text.replace('\0', "")).unwrap_or_default();
            k.length = cstr.as_bytes().len() as i32;
            k.string = gtk::glib::ffi::g_strdup(cstr.as_ptr());
            ev
        };
        self.set_devices(&mut ev, true);
        ev
    }
}

/// Deliver `events` to the page as GDK events on its widget. Replies success only when every event was handed
/// to the widget; a view that has no GDK window yet (never shown) cannot take input: `unsupported`.
pub fn send_input(view: &wry::WebView, events: &[RawEvent]) -> MiniResult<()> {
    let wk = view.webview();
    // A page that is not on screen (a background tab, or hidden behind an overlay) gets the events but never
    // acts on them; the caller then runs the page script instead and reports trusted: false.
    if !wk.is_mapped() || !wk.is_drawable() {
        return Err(err::unsupported("This page is not on screen, so it cannot take native input."));
    }
    let window = wk.window().ok_or_else(|| err::unsupported("This page has no window to take native input yet."))?;
    let display = wk.display();
    let seat = display.default_seat();
    let t = Target {
        pointer: seat.as_ref().and_then(|s| s.pointer()),
        keyboard: seat.as_ref().and_then(|s| s.keyboard()),
        origin: {
            let (_, x, y) = window.origin();
            (x, y)
        },
        keymap: gdk::Keymap::for_display(&display),
        zoom: wk.zoom_level().max(0.1),
        window,
    };
    if events.iter().any(|e| matches!(e, RawEvent::KeyDown { .. } | RawEvent::KeyUp { .. })) && wk.is_visible() && wk.can_focus() && !wk.has_focus() {
        wk.grab_focus();
    }
    let mut held = gdk::ModifierType::empty();
    for e in events {
        let ev = match e {
            RawEvent::MouseMove { x, y, mods } => t.motion(*x, *y, gdk_state(*mods) | held),
            RawEvent::MouseDown { x, y, button, mods, .. } => {
                let ev = t.button(gdk::EventType::ButtonPress, *x, *y, *button, gdk_state(*mods) | held);
                held |= button_mask(*button);
                ev
            }
            RawEvent::MouseUp { x, y, button, mods, .. } => {
                let ev = t.button(gdk::EventType::ButtonRelease, *x, *y, *button, gdk_state(*mods) | held);
                held.remove(button_mask(*button));
                ev
            }
            RawEvent::Wheel { x, y, dx, dy, mods } => t.scroll(*x, *y, *dx, *dy, gdk_state(*mods)),
            RawEvent::KeyDown { key, mods } => t.key(true, key, *mods),
            RawEvent::KeyUp { key, mods } => t.key(false, key, *mods),
        };
        wk.event(&ev);
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------- capture

/// `capture` with an area. The reply is `{mime, data, width, height, scale}`; the viewport is what is on
/// screen, `fullPage` the whole document, a rectangle is in viewport CSS pixels (cropped to the viewport).
pub fn capture(view: &wry::WebView, area: CaptureArea, format: ImageFormat, quality: u8, done: Box<dyn FnOnce(MiniResult<Value>)>) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion};
    let wk = view.webview();
    let zoom = wk.zoom_level().max(0.1);
    let region = if area == CaptureArea::FullPage { SnapshotRegion::FullDocument } else { SnapshotRegion::Visible };
    wk.snapshot(region, SnapshotOptions::NONE, None::<&gtk::gio::Cancellable>, move |res| {
        done(res.map_err(|e| engine_error("Could not capture the page", e)).and_then(|surface| encode(&surface, &area, zoom, format, quality)));
    });
}

fn encode(surface: &gtk::cairo::Surface, area: &CaptureArea, zoom: f64, format: ImageFormat, quality: u8) -> MiniResult<Value> {
    use base64::Engine as _;
    let image = gtk::cairo::ImageSurface::try_from(surface.clone()).map_err(|_| MiniError::internal("The capture is not an image."))?;
    let (w, h) = (image.width(), image.height());
    if w <= 0 || h <= 0 {
        return Err(MiniError::internal("The capture is empty. The page may be hidden."));
    }
    let (sx, _) = surface.device_scale();
    let scale = if sx > 0.0 { sx } else { 1.0 };
    let pixbuf = gdk::pixbuf_get_from_surface(surface, 0, 0, w, h).ok_or_else(|| MiniError::internal("Could not read the capture."))?;
    let per_css = zoom * scale;
    let pixbuf = match area {
        CaptureArea::Rect(b) => {
            let x = ((b.x * per_css).floor() as i64).clamp(0, w as i64);
            let y = ((b.y * per_css).floor() as i64).clamp(0, h as i64);
            let right = (((b.x + b.w) * per_css).ceil() as i64).clamp(0, w as i64);
            let bottom = (((b.y + b.h) * per_css).ceil() as i64).clamp(0, h as i64);
            if right <= x || bottom <= y {
                return Err(err::bad_args("That area is outside the visible page."));
            }
            pixbuf.new_subpixbuf(x as i32, y as i32, (right - x) as i32, (bottom - y) as i32)
        }
        _ => pixbuf,
    };
    let (out_w, out_h) = (pixbuf.width() as u32, pixbuf.height() as u32);
    let bytes = match format {
        ImageFormat::Png => pixbuf.save_to_bufferv("png", &[]),
        ImageFormat::Jpeg => pixbuf.save_to_bufferv("jpeg", &[("quality", &quality.clamp(1, 100).to_string())]),
    }
    .map_err(|e| engine_error("Could not encode the capture", e))?;
    Ok(crate::automation::capture_result(format.mime(), base64::engine::general_purpose::STANDARD.encode(bytes), out_w, out_h, per_css))
}

#[cfg(test)]
mod tests {
    use super::not_opened;
    use gtk::glib::Error;
    use webkit2gtk::{LoadEvent, NetworkError, PolicyError};

    #[test]
    fn only_a_page_that_never_came_is_told_as_not_opened() {
        let no_address = Error::new(gtk::gio::ResolverError::NotFound, "Error resolving “site.example”: Name or service not known");
        assert!(not_opened(LoadEvent::Started, &no_address));
        assert!(!not_opened(LoadEvent::Committed, &no_address), "part of the page is there: it stays");
        for stopped in [
            Error::new(NetworkError::Cancelled, "Load request cancelled"),
            Error::new(gtk::gio::IOErrorEnum::Cancelled, "Operation was cancelled"),
            Error::new(PolicyError::FrameLoadInterruptedByPolicyChange, "Frame load was interrupted"),
        ] {
            assert!(!not_opened(LoadEvent::Started, &stopped), "stopped, replaced or a download: {stopped}");
        }
    }
}
