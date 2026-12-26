//! Whether a page of the built-in engine goes to the web without a proxy, so that a page with `stayOut` can be given a way out of its
//! own that looks at each connection (`mini_host::engines::guarded_way`). Linux only: WebKitGTK takes a proxy for one private page.
//! WebView2 takes one for a whole environment, which all pages share, and WKWebView's needs macOS 14 and was never tried here, so on
//! both a page is held by what its addresses say.

/// Asks the desktop's own settings, as WebKitGTK does, for this many addresses. A page's parts come from anywhere, so a network where
/// only some of the web needs a proxy counts as one with a proxy.
#[cfg(target_os = "linux")]
const ASKED: [&str; 2] = ["https://www.example.com/", "http://www.example.com/"];

#[cfg(target_os = "linux")]
pub async fn direct() -> bool {
    use gtk::{gio, prelude::*};
    if mini_host::engines::guarded_way::proxy_in_env() {
        return false;
    }
    // A proxy script may have to be fetched and run first.
    let asked = tokio::task::spawn_blocking(|| {
        let resolver = gio::ProxyResolver::default();
        ASKED.iter().all(|url| resolver.lookup(url, gio::Cancellable::NONE).is_ok_and(|ways| ways.iter().all(|w| w == "direct://")))
    });
    matches!(tokio::time::timeout(std::time::Duration::from_secs(5), asked).await, Ok(Ok(true)))
}

#[cfg(not(target_os = "linux"))]
pub async fn direct() -> bool {
    false
}
