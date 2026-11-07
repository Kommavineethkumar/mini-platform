//! Cookie export and import through the WebKitGTK cookie manager (Linux). See `cookies.rs`.
//!
//! The pinned `webkit2gtk` 2.0.2 bindings have `get_cookies(uri)` but not `webkit_cookie_manager_get_all_cookies`
//! (WebKitGTK 2.42+). wry declares that function itself (raw FFI) for its own `cookies()`, so the symbol is
//! already required at link time by every Mini binary; this file declares it the same way and walks the
//! store in one call instead of asking per known domain (which could not find a domain nobody listed).
//! Both calls are asynchronous and must run on the GTK main thread, which is where `Native` runs.

use crate::cookies::{self, Cookie, Report, SameSite};
use gtk::gio;
use gtk::glib::{self, translate::FromGlibPtrContainer};
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use webkit2gtk::{CookieManager, CookieManagerExt};

pub type ExportDone = Box<dyn FnOnce(Result<Vec<Cookie>, String>) + 'static>;
pub type ImportDone = Box<dyn FnOnce(Result<Report, String>) + 'static>;

unsafe extern "C" {
    fn webkit_cookie_manager_get_all_cookies(
        cookie_manager: *mut webkit2gtk::ffi::WebKitCookieManager,
        cancellable: *mut gio::ffi::GCancellable,
        callback: gio::ffi::GAsyncReadyCallback,
        user_data: glib::ffi::gpointer,
    );
    fn webkit_cookie_manager_get_all_cookies_finish(
        cookie_manager: *mut webkit2gtk::ffi::WebKitCookieManager,
        result: *mut gio::ffi::GAsyncResult,
        error: *mut *mut glib::ffi::GError,
    ) -> *mut glib::ffi::GList;
}

type RawDone = Box<dyn FnOnce(Result<Vec<soup::Cookie>, glib::Error>) + 'static>;

unsafe extern "C" fn all_cookies_trampoline(source: *mut glib::gobject_ffi::GObject, res: *mut gio::ffi::GAsyncResult, user_data: glib::ffi::gpointer) {
    // SAFETY: `user_data` is the `Box<RawDone>` leaked by `all_cookies`; GIO calls this exactly once.
    let done: Box<RawDone> = unsafe { Box::from_raw(user_data as *mut RawDone) };
    let mut error = std::ptr::null_mut();
    let list = unsafe { webkit_cookie_manager_get_all_cookies_finish(source as *mut _, res, &mut error) };
    let result = if error.is_null() {
        let cookies: Vec<soup::Cookie> = unsafe { FromGlibPtrContainer::from_glib_full(list) };
        Ok(cookies)
    } else {
        Err(unsafe { glib::translate::from_glib_full(error) })
    };
    done(result);
}

fn all_cookies(cm: &CookieManager, done: RawDone) {
    let user_data = Box::into_raw(Box::new(done)) as glib::ffi::gpointer;
    // SAFETY: the manager is alive for the call; the callback runs on this thread's main context.
    unsafe {
        webkit_cookie_manager_get_all_cookies(glib::translate::ToGlibPtr::to_glib_none(cm).0, std::ptr::null_mut(), Some(all_cookies_trampoline), user_data);
    }
}

/// Every cookie in the manager's store.
pub fn export(cm: &CookieManager, done: ExportDone) {
    all_cookies(
        cm,
        Box::new(move |r| {
            done(r.map(|list| list.into_iter().map(|mut c| from_soup(&mut c)).collect()).map_err(|e| format!("The cookie store did not answer: {}", e.message())));
        }),
    );
}

/// Add the cookies one by one; those the store refuses are counted as skipped.
pub fn import(cm: &CookieManager, list: Vec<Cookie>, done: ImportDone) {
    if list.is_empty() {
        done(Ok(Report::default()));
        return;
    }
    struct Progress {
        left: Cell<usize>,
        imported: Cell<usize>,
        skipped: Cell<usize>,
        done: RefCell<Option<ImportDone>>,
    }
    let progress = Rc::new(Progress { left: Cell::new(list.len()), imported: Cell::new(0), skipped: Cell::new(0), done: RefCell::new(Some(done)) });
    for c in list {
        let mut soup_cookie = to_soup(&c);
        let progress = progress.clone();
        cm.add_cookie(&mut soup_cookie, None::<&gio::Cancellable>, move |r| {
            match r {
                Ok(()) => progress.imported.set(progress.imported.get() + 1),
                Err(_) => progress.skipped.set(progress.skipped.get() + 1),
            }
            progress.left.set(progress.left.get() - 1);
            if progress.left.get() == 0 {
                if let Some(done) = progress.done.borrow_mut().take() {
                    done(Ok(Report { imported: progress.imported.get(), skipped: progress.skipped.get() }));
                }
            }
        });
    }
}

/// libsoup cookie → Mini cookie. libsoup cannot tell "no SameSite" from `None`, so that is `none`.
pub fn from_soup(c: &mut soup::Cookie) -> Cookie {
    Cookie {
        name: c.name().map(|s| s.to_string()).unwrap_or_default(),
        value: c.value().map(|s| s.to_string()).unwrap_or_default(),
        domain: c.domain().map(|s| s.to_string()).unwrap_or_default(),
        path: c.path().map(|s| s.to_string()).unwrap_or_else(|| "/".into()),
        expires: c.expires().map(|d| d.to_unix().saturating_mul(1000)),
        http_only: c.is_http_only(),
        secure: c.is_secure(),
        same_site: Some(match c.same_site_policy() {
            soup::SameSitePolicy::Lax => SameSite::Lax,
            soup::SameSitePolicy::Strict => SameSite::Strict,
            _ => SameSite::None,
        }),
        partition_key: None,
    }
}

/// Mini cookie → libsoup cookie (session cookies get no expiry; the others the expiry rounded up to a second).
pub fn to_soup(c: &Cookie) -> soup::Cookie {
    let mut s = soup::Cookie::new(&c.name, &c.value, &c.domain, &c.path, -1);
    if let Some(ms) = c.expires {
        if let Ok(when) = glib::DateTime::from_unix_utc(cookies::expires_to_secs_ceil(ms)) {
            s.set_expires(&when);
        }
    }
    s.set_secure(c.secure);
    s.set_http_only(c.http_only);
    s.set_same_site_policy(match c.same_site {
        Some(SameSite::Lax) => soup::SameSitePolicy::Lax,
        Some(SameSite::Strict) => soup::SameSitePolicy::Strict,
        Some(SameSite::None) | None => soup::SameSitePolicy::None,
    });
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Cookie {
        Cookie {
            name: "sid".into(),
            value: "v-1".into(),
            domain: ".example.com".into(),
            path: "/app".into(),
            expires: Some(4_102_444_800_000),
            http_only: true,
            secure: true,
            same_site: Some(SameSite::Strict),
            partition_key: None,
        }
    }

    #[test]
    fn libsoup_round_trip_keeps_every_attribute() {
        let c = sample();
        let mut s = to_soup(&c);
        assert_eq!(from_soup(&mut s), c);
        for same_site in [SameSite::Lax, SameSite::None] {
            let c = Cookie { same_site: Some(same_site), http_only: false, secure: false, ..sample() };
            assert_eq!(from_soup(&mut to_soup(&c)), c);
        }
    }

    #[test]
    fn session_cookies_stay_session_cookies() {
        let c = Cookie { expires: None, ..sample() };
        assert_eq!(from_soup(&mut to_soup(&c)).expires, None);
    }

    #[test]
    fn expiry_is_rounded_up_to_the_second() {
        let c = Cookie { expires: Some(4_102_444_800_001), ..sample() };
        assert_eq!(from_soup(&mut to_soup(&c)).expires, Some(4_102_444_801_000));
    }

    #[test]
    fn an_unspecified_same_site_comes_back_as_none() {
        let c = Cookie { same_site: None, ..sample() };
        assert_eq!(from_soup(&mut to_soup(&c)).same_site, Some(SameSite::None));
    }
}
