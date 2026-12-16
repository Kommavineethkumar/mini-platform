//! `data.clear` on an engine pack (CONTRACT § 3.1.1, PAR10), over CDP on the store's own browser.
//!
//! What Chromium's protocol can do, and so what a pack does:
//! * cookies: every site with `Storage.clearCookies`, named sites with `Storage.clearDataForOrigin`;
//! * storage: named sites with `Storage.clearDataForOrigin`. There is no call for every site at once, so that is refused;
//! * cache: every site with `Network.clearBrowserCache` (a page-level call, sent on a blank page opened for it). The HTTP
//!   cache is not kept per site, so one site's part of it is refused.
//!
//! None of these calls takes a time, so a `since` is refused rather than clearing all time without saying so. Every
//! refusal comes before anything is cleared: a call is done whole or not at all.
use super::*;
use mini_contract::webview_data::{reason, DataClear, DataKind};

/// What `Storage.clearDataForOrigin` clears for `storage`: everything a site keeps itself, apart from cookies.
const STORAGE_TYPES: &str = "local_storage,indexeddb,websql,service_workers,cache_storage,file_systems";

fn refuse(message: &str, why: &str) -> MiniError {
    MiniError::new(ErrorCode::UnsupportedRole, message).with_detail(json!({ "code": "unsupported", "reason": why }))
}

/// Can a pack do what `plan` asks? Checked before anything is cleared.
pub(crate) fn check(plan: &DataClear) -> MiniResult<()> {
    if plan.since.is_some() {
        return Err(refuse("This engine can only clear all time, not from a time on. Choose all time to clear it.", reason::SINCE));
    }
    if plan.origins.is_some() && plan.has(DataKind::Cache) {
        return Err(refuse("This engine keeps one cache for every site, so it can clear cached files only for all sites.", reason::CACHE_BY_SITE));
    }
    if plan.origins.is_none() && plan.has(DataKind::Storage) {
        return Err(refuse("This engine can clear site data only for the sites you name.", reason::STORAGE_ALL_SITES));
    }
    Ok(())
}

/// The CDP calls for `plan`, in order: `(method, params, on a page)`. Cookies and storage go to the browser itself;
/// the cache goes to a page.
pub(crate) fn commands(plan: &DataClear) -> Vec<(&'static str, Value, bool)> {
    let mut out = Vec::new();
    match &plan.origins {
        Some(origins) => {
            let mut types: Vec<&str> = Vec::new();
            if plan.has(DataKind::Cookies) {
                types.push("cookies");
            }
            if plan.has(DataKind::Storage) {
                types.push(STORAGE_TYPES);
            }
            if !types.is_empty() {
                let types = types.join(",");
                for origin in origins {
                    out.push(("Storage.clearDataForOrigin", json!({ "origin": origin, "storageTypes": types }), false));
                }
            }
        }
        None => {
            if plan.has(DataKind::Cookies) {
                out.push(("Storage.clearCookies", json!({}), false));
            }
        }
    }
    if plan.origins.is_none() && plan.has(DataKind::Cache) {
        out.push(("Network.clearBrowserCache", json!({}), true));
    }
    out
}

impl Chromium {
    /// `data.clear` on one store of one pack. `Ok(false)` when the pack never held that store (no browser running and
    /// no profile folder, or a private store that is not running): there is nothing to clear and no browser is started
    /// to find that out. Otherwise the store's browser is used (started if need be) and `Ok(true)` once every call
    /// answered.
    pub async fn clear_data(self: &Arc<Self>, launch: &Launch, store: Store, plan: &DataClear) -> MiniResult<bool> {
        check(plan)?;
        let running = self.browsers.lock().unwrap().get(&(launch.pack.clone(), store)).cloned().filter(|b| b.running());
        if running.is_none() && (!store.persistent() || !launch.root.join("profiles").join(store.as_str()).exists()) {
            return Ok(false);
        }
        let b = self.browser(launch, store).await?;
        b.touch();
        let r = clear_on(&b, plan).await;
        b.touch();
        r.map(|()| true)
    }
}

async fn clear_on(b: &Browser, plan: &DataClear) -> MiniResult<()> {
    for (method, params, on_page) in commands(plan) {
        if !on_page {
            b.cdp.send(method, params, None).await.map_err(|e| failed(method, e))?;
            continue;
        }
        // A blank page of its own, closed again whatever the answer: never one of the person's pages.
        let r = b.cdp.send("Target.createTarget", json!({ "url": "about:blank" }), None).await.map_err(|e| failed(method, e))?;
        let target = r["targetId"].as_str().ok_or_else(|| upstream("The engine did not open a page to clear its cache from."))?.to_string();
        let sent = async {
            let r = b.cdp.send("Target.attachToTarget", json!({ "targetId": target, "flatten": true }), None).await?;
            let session = r["sessionId"].as_str().ok_or_else(|| upstream("The engine did not attach to the page."))?.to_string();
            b.cdp.send(method, params, Some(&session)).await
        }
        .await;
        let _ = b.cdp.send("Target.closeTarget", json!({ "targetId": target }), None).await;
        sent.map_err(|e| failed(method, e))?;
    }
    Ok(())
}

fn failed(method: &str, e: MiniError) -> MiniError {
    tracing::warn!(method, error = %e.message, "clearing browsing data failed");
    let mut e = e;
    e.message = format!("The engine could not clear this data: {}", e.message);
    e
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(v: Value) -> DataClear {
        DataClear::parse(&v).unwrap()
    }

    #[test]
    fn refuses_what_cdp_cannot_do_before_anything() {
        let reason_of = |v: Value| check(&plan(v)).unwrap_err().detail.unwrap()["reason"].as_str().unwrap().to_string();
        assert_eq!(reason_of(json!({ "store": "personal", "kinds": ["cookies"], "since": 5 })), "since");
        assert_eq!(reason_of(json!({ "store": "personal", "kinds": ["cache"], "origins": ["https://a.test"] })), "cache_by_site");
        assert_eq!(reason_of(json!({ "store": "personal", "kinds": ["cookies", "storage"] })), "storage_all_sites");
        let e = check(&plan(json!({ "store": "personal", "kinds": ["cookies"], "since": 5 }))).unwrap_err();
        assert_eq!(e.code, ErrorCode::UnsupportedRole);
        assert_eq!(e.detail.unwrap()["code"], "unsupported");
        assert!(check(&plan(json!({ "store": "personal", "kinds": ["cookies", "cache"] }))).is_ok());
        assert!(check(&plan(json!({ "store": "personal", "kinds": ["cookies", "storage"], "origins": ["https://a.test"] }))).is_ok());
    }

    #[test]
    fn maps_kinds_to_cdp_calls() {
        let all = commands(&plan(json!({ "store": "personal", "kinds": ["cache", "cookies"] })));
        assert_eq!(all, vec![("Storage.clearCookies", json!({}), false), ("Network.clearBrowserCache", json!({}), true)]);
        let sites = commands(&plan(json!({ "store": "personal", "kinds": ["storage", "cookies"], "origins": ["https://a.test", "http://b.test:8080"] })));
        let types = format!("cookies,{STORAGE_TYPES}");
        assert_eq!(
            sites,
            vec![
                ("Storage.clearDataForOrigin", json!({ "origin": "https://a.test", "storageTypes": types }), false),
                ("Storage.clearDataForOrigin", json!({ "origin": "http://b.test:8080", "storageTypes": types }), false),
            ]
        );
        let only_storage = commands(&plan(json!({ "store": "personal", "kinds": ["storage"], "origins": ["https://a.test"] })));
        assert_eq!(only_storage[0].1["storageTypes"], STORAGE_TYPES);
    }
}
