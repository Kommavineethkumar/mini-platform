//! Built-in browser operations for a child page. Window routing and ownership checks stay in Native.
#[cfg(target_os = "linux")]
use super::restrict;
#[cfg(target_os = "macos")]
use super::{project_store_id, AGENT_STORE_ID, PERSONAL_STORE_ID};
use super::{Child, Contexts};
#[cfg(windows)]
use super::{AGENT_PROFILE, PERSONAL_PROFILE};
#[cfg(not(target_os = "linux"))]
use crate::automation;
use crate::automation::{CaptureArea, CookiePolicy, ImageFormat, RawEvent};
use crate::autoshared::Shared;
use crate::cap::OwnerTicket;
use crate::ops::Store;
use mini_contract::{MiniError, MiniResult};
use serde_json::Value;
use std::rc::Rc;
#[cfg(target_os = "linux")]
use wry::WebViewExtUnix;
use wry::{WebView, WebViewBuilder};
#[cfg(target_os = "macos")]
use wry::{WebViewBuilderExtDarwin, WebViewExtMacOS};
#[cfg(windows)]
use wry::{WebViewBuilderExtWindows, WebViewExtWindows};

/// What a page keeps for automation: nothing on Linux (its signals hold what they need), the DevTools
/// handle on Windows.
#[cfg(target_os = "linux")]
pub(super) type AutoPage = ();
#[cfg(windows)]
pub(super) type AutoPage = crate::auto_win::Page;
#[cfg(target_os = "macos")]
pub(super) type AutoPage = crate::auto_mac::Page;

impl Child {
    pub(super) fn apply_muted(&self, muted: bool) -> MiniResult<()> {
        #[cfg(target_os = "macos")]
        {
            if crate::auto_mac::set_audio_muted(&self.view, muted) {
                return Ok(());
            }
            Err(automation::err::unsupported(
                "This webview cannot mute all page audio.",
            ))
        }
        #[cfg(target_os = "linux")]
        {
            webkit2gtk::WebViewExt::set_is_muted(&self.view.webview(), muted);
            Ok(())
        }
        #[cfg(windows)]
        {
            use windows::core::Interface;
            let view = self
                .view
                .webview()
                .cast::<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8>()
                .map_err(|_| {
                    automation::err::unsupported("This webview cannot mute all page audio.")
                })?;
            unsafe { view.SetIsMuted(muted) }
                .map_err(|e| MiniError::internal(format!("Could not mute the page: {e}")))
        }
    }
}

/// Run an agent expression in the page's isolated world; the callback gets the agent's JSON text.
///
/// `ticket` was validated by [`super::Native::exec`] in this turn. GTK and macOS issue the script in this same turn, so only
/// WebView2 (whose world lookup answers from a later callback) re-validates it before issuing.
pub(super) fn eval_agent(
    c: &Child,
    script: &str,
    ticket: OwnerTicket,
    done: Box<dyn FnOnce(MiniResult<String>)>,
) {
    #[cfg(target_os = "linux")]
    {
        drop(ticket);
        crate::auto_gtk::eval_isolated(&c.view, script, done);
    }
    #[cfg(windows)]
    c.auto.eval_isolated(script, ticket, done);
    #[cfg(target_os = "macos")]
    {
        drop(ticket);
        c.auto.eval_isolated(script, done);
    }
}

/// Connect the engine's prompt, permission, login, file chooser and network feeds for a page.
pub(super) fn attach_automation(view: &WebView, shared: &Rc<Shared>, id: &str) -> AutoPage {
    #[cfg(target_os = "linux")]
    crate::auto_gtk::attach(
        view,
        crate::auto_gtk::Attach {
            shared: shared.clone(),
            page: id.to_string(),
        },
    );
    #[cfg(windows)]
    return crate::auto_win::attach(view, shared, id);
    #[cfg(target_os = "macos")]
    return crate::auto_mac::attach(view, shared, id);
}

/// Third-party cookie policy for a page; `done(false)` when the engine cannot apply it.
pub(super) fn apply_policy(c: &Child, policy: CookiePolicy, done: Box<dyn FnOnce(bool)>) {
    #[cfg(target_os = "linux")]
    {
        crate::auto_gtk::apply_policy(&c.view, policy);
        done(true);
    }
    #[cfg(windows)]
    c.auto.set_policy(policy, done);
    #[cfg(target_os = "macos")]
    c.auto.set_policy(policy, done);
}

/// `setBlocked` (BRW-20): WebKitGTK compiles the hosts into a content filter on the page. WKWebView and WebView2 do not
/// block yet (`unsupported`): their rule lists need a build and a check on those systems first.
pub(super) fn set_blocked(
    c: &Child,
    id: &str,
    hosts: &[String],
    done: Box<dyn FnOnce(MiniResult<()>)>,
) {
    #[cfg(target_os = "linux")]
    crate::auto_gtk::set_blocked(&c.view, id, hosts, done);
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (c, id, hosts);
        done(Err(automation::err::unsupported(
            "This engine cannot block sites on a page yet.",
        )));
    }
}

/// Native input; the callback runs when the page has taken the events. `unsupported` means the caller
/// should run the page script instead.
///
/// `ticket` as for [`eval_agent`]: WebView2 sends each event from the previous one's callback and re-validates it
/// before every send; GTK and macOS deliver the whole batch in this turn.
pub(super) fn native_input(
    c: &Child,
    events: &[RawEvent],
    ticket: OwnerTicket,
    done: Box<dyn FnOnce(MiniResult<()>)>,
) {
    #[cfg(target_os = "linux")]
    {
        drop(ticket);
        done(crate::auto_gtk::send_input(&c.view, events));
    }
    #[cfg(windows)]
    c.auto.native_input(events, ticket, done);
    #[cfg(target_os = "macos")]
    {
        drop(ticket);
        c.auto.native_input(events, done);
    }
}

/// Allow (or stop allowing) the engine's own Inspect Element on a view: WebKitGTK `enable-developer-extras`, WebView2
/// `AreDevToolsEnabled`, WKWebView `isInspectable` (macOS 13.3+) and the developer-extras preference.
pub(super) fn set_view_devtools(view: &WebView, enabled: bool) {
    #[cfg(target_os = "linux")]
    crate::auto_gtk::set_devtools(view, enabled);
    #[cfg(windows)]
    crate::auto_win::set_devtools(view, enabled);
    #[cfg(target_os = "macos")]
    crate::auto_mac::set_devtools(view, enabled);
}

pub(super) fn inspect_view(
    c: &Child,
    mode: Option<&str>,
    point: Option<(f64, f64)>,
) -> MiniResult<()> {
    if mode == Some("point") || point.is_some() {
        return Err(crate::automation::err::unsupported(
            "Point inspection on built-in pages uses the native context menu.",
        ));
    }
    #[cfg(target_os = "linux")]
    return crate::auto_gtk::inspect(&c.view, mode);
    #[cfg(windows)]
    {
        let _ = mode;
        c.auto.inspect()
    }
    #[cfg(target_os = "macos")]
    return crate::auto_mac::inspect(&c.view, mode);
}

/// `capture` with an area and format.
pub(super) fn capture_view(
    c: &Child,
    area: CaptureArea,
    format: ImageFormat,
    quality: u8,
    done: Box<dyn FnOnce(MiniResult<Value>)>,
) {
    #[cfg(target_os = "linux")]
    crate::auto_gtk::capture(&c.view, area, format, quality, done);
    #[cfg(windows)]
    c.auto.capture(area, format, quality, done);
    #[cfg(target_os = "macos")]
    {
        // WKWebView's snapshot is the viewport as PNG; other areas and formats are not done yet.
        let _ = quality;
        use crate::macos::SnapFormat;
        let kind = match (area, format) {
            (CaptureArea::Viewport, ImageFormat::Png) => SnapFormat::Png,
            (CaptureArea::Thumbnail, ImageFormat::Png) => SnapFormat::Thumbnail,
            _ => {
                done(Err(automation::err::unsupported(
                    "This engine can capture the viewport as PNG only.",
                )));
                return;
            }
        };
        let width = c.bounds.w;
        crate::macos::snapshot(
            &c.view.webview(),
            kind,
            Box::new(move |png| {
                done(
                    png.map_err(|e| {
                        MiniError::internal(format!("Could not capture the page: {e}"))
                    })
                    .and_then(|p| {
                        let (w, h) = automation::png_dimensions_b64(&p)
                            .ok_or_else(|| MiniError::internal("The capture is not a PNG."))?;
                        let scale = if kind == SnapFormat::Thumbnail && width > 0.0 {
                            f64::from(w) / width
                        } else {
                            1.0
                        };
                        Ok(automation::capture_result("image/png", p, w, h, scale))
                    }),
                )
            }),
        );
    }
}

/// `print`: the system print dialog for the page. Windows has no dialog here yet.
pub(super) fn print_view(c: &Child) -> MiniResult<Value> {
    #[cfg(windows)]
    {
        let _ = c;
        Err(automation::err::unsupported("Printing is not available in this view yet."))
    }
    #[cfg(not(windows))]
    {
        c.view.print().map_err(|e| MiniError::internal(format!("Could not open the print dialog: {e}")))?;
        Ok(serde_json::json!({}))
    }
}

/// How big the page is (CSS pixels): the width and height its content needs, which a PDF is cut to.
#[cfg(target_os = "macos")]
const PAGE_SIZE_SCRIPT: &str = "(function(){var e=document.documentElement,b=document.body;\
return [Math.max(e.scrollWidth,b?b.scrollWidth:0),Math.max(e.scrollHeight,b?b.scrollHeight:0)]})()";

/// `printToPdf`: the page as a PDF in the Downloads folder, named after `name`, never over an existing file. Replies
/// `{path, name, bytes, truncated}`.
pub(super) fn pdf_view(c: &Child, name: Option<String>, done: Box<dyn FnOnce(MiniResult<Value>)>) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (c, name);
        done(Err(automation::err::unsupported("Saving a page as a PDF is not available in this view yet.")));
    }
    #[cfg(target_os = "macos")]
    {
        use mini_host::engines::pdf;
        let held = MainOnly((c.view.webview(), name, Rc::new(std::cell::RefCell::new(Some(done)))));
        let finish_now = Rc::clone(&held.get().2);
        let asked = c.view.evaluate_script_with_callback(PAGE_SIZE_SCRIPT, move |raw| {
            let (wk, name, slot) = held.get();
            let finish = |r: MiniResult<Value>| {
                if let Some(done) = slot.borrow_mut().take() {
                    done(r);
                }
            };
            let size = serde_json::from_str::<Vec<f64>>(&raw).ok().filter(|v| v.len() == 2);
            let Some((width, height, truncated)) = size.and_then(|v| pdf::page_extent(v[0], v[1])) else {
                finish(Err(MiniError::invalid("This page has nothing to save yet.")));
                return;
            };
            let name = name.clone();
            let slot = Rc::clone(slot);
            crate::macos::page_pdf(
                wk,
                width,
                height,
                Box::new(move |r| {
                    let r = r.map_err(|e| MiniError::internal(format!("Could not make the PDF: {e}"))).and_then(|bytes| {
                        let dir = super::downloads_dir().ok_or_else(|| MiniError::internal("Couldn't save the file: Mini could not find your Downloads folder."))?;
                        pdf::save_pdf_result(&dir, name.as_deref(), &bytes, truncated)
                    });
                    if let Some(done) = slot.borrow_mut().take() {
                        done(r);
                    }
                }),
            );
        });
        if let Err(e) = asked {
            if let Some(done) = finish_now.borrow_mut().take() {
                done(Err(MiniError::internal(format!("Could not read the page: {e}"))));
            }
        }
    }
}

/// A value that only ever lives on the main thread, handed to a callback wry types as `Send`. WKWebView runs its
/// completion handlers on the main thread, the thread that made the value and the only one that touches it.
#[cfg(target_os = "macos")]
struct MainOnly<T>(T);
#[cfg(target_os = "macos")]
// SAFETY: see the type's note; the value is created and used on the main thread only.
unsafe impl<T> Send for MainOnly<T> {}
#[cfg(target_os = "macos")]
// SAFETY: as above.
unsafe impl<T> Sync for MainOnly<T> {}
#[cfg(target_os = "macos")]
impl<T> MainOnly<T> {
    fn get(&self) -> &T {
        &self.0
    }
}

#[cfg(target_os = "macos")]
pub(super) fn builder_for(_contexts: &mut Contexts, store: Store) -> WebViewBuilder<'_> {
    let b = WebViewBuilder::new();
    match store {
        Store::Personal => b.with_data_store_identifier(PERSONAL_STORE_ID),
        Store::Agent => b.with_data_store_identifier(AGENT_STORE_ID),
        Store::Private => b.with_incognito(true),
        Store::Project(k) => b.with_data_store_identifier(project_store_id(k.key())),
    }
}

/// Refuse a project page if it would silently share the personal profile.
pub(super) fn store_supported(store: Store) -> MiniResult<()> {
    if matches!(store, Store::Project(_)) && !crate::capabilities::current_browser().project_stores
    {
        return Err(MiniError::new(
            mini_contract::ErrorCode::UnsupportedRole,
            "Project profiles need macOS 14 or later: this Mac keeps every page in one store.",
        )
        .with_detail(
            serde_json::json!({ "reason": "store_unavailable", "store": store.as_str() }),
        ));
    }
    Ok(())
}

/// Every page lives in the shell's WebView2 environment; the store picks the profile (own cookies, storage and
/// cache), and `private` is WebView2's InPrivate mode (nothing is kept).
#[cfg(windows)]
pub(super) fn builder_for(contexts: &mut Contexts, store: Store) -> WebViewBuilder<'_> {
    let b = match contexts.env.clone() {
        Some(env) => WebViewBuilder::new().with_environment(env),
        None => WebViewBuilder::new(),
    };
    match store {
        Store::Personal => b.with_profile_name(PERSONAL_PROFILE),
        Store::Agent => b.with_profile_name(AGENT_PROFILE),
        Store::Private => b.with_incognito(true),
        // Not built or run on Windows yet (docs/design/browser-project-identities.md).
        Store::Project(k) => b.with_profile_name(format!("mini-{}", k.name())),
    }
}

#[cfg(target_os = "linux")]
pub(super) fn builder_for(contexts: &mut Contexts, store: Store) -> WebViewBuilder<'_> {
    match store {
        Store::Personal => WebViewBuilder::new_with_web_context(&mut contexts.personal),
        Store::Agent => WebViewBuilder::new_with_web_context(&mut contexts.agent),
        Store::Private => WebViewBuilder::new().with_incognito(true),
        // Not built or run on Linux yet (docs/design/browser-project-identities.md).
        Store::Project(k) => {
            let root = contexts.root.clone();
            let ctx = contexts
                .projects
                .entry(k.name().to_string())
                .or_insert_with(|| {
                    let dir = root.join("webdata").join(k.name());
                    let _ = std::fs::create_dir_all(&dir);
                    restrict(&dir);
                    wry::WebContext::new(Some(dir))
                });
            WebViewBuilder::new_with_web_context(ctx)
        }
    }
}
