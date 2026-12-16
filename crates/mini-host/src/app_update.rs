//! Mini's own update check (not the catalogue apps' updates, which live in `updates.rs`).
//!
//! **What it does, and what it deliberately does not.** It asks the project's release repository (the one the release workflow
//! publishes to and `About` already links to, baked in at build time from `MINI_RELEASE_REPO`; a build without one never
//! makes a request) for its published releases, compares versions, and tells the person when a newer one exists: a toast, a
//! native notification and a row in Settings > About that links to the release page. Fetching the update is the next step and
//! lives in `app_update_stage.rs`: it downloads the file for this computer only after the release's `SHA256SUMS` passes its
//! minisign signature against the public key compiled into the build (`MINI_MINISIGN_PUBKEY`), keeps it only if its SHA-256
//! matches, and stops there. It never replaces the running app; the swap belongs to the desktop shell.
//!
//! * Off switch: the core setting [`SETTING`] (default on). It stops the scheduled check; "Check now" is the person's own request
//!   and always works.
//! * Schedule: a first check a few minutes after start, then at most one a day (one an hour while the last attempt failed).
//!   The last attempt is stored, so restarting Mini does not ask again within the day.
//! * Offline: a failed request is recorded and shown as "could not check"; it is never an error to the caller.
//! * Channel: a stable build hears only about stable releases; a pre-release build (`0.1.1-beta.2`) also hears about
//!   pre-releases, since that is how it was published.

use crate::app_update_stage::{self as stage, StageRecord};
use crate::state::{HostState, S};
use mini_contract::{now_ms, Event, MiniResult};
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

/// Core setting (boolean, default on): check for a new Mini in the background.
pub const SETTING: &str = "updates.app.check";
const NS: &str = "core:app-update";
const KEY: &str = "state";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const RETRY_MS: i64 = 60 * 60 * 1000;
/// First check after the start; the app has its own work to do first.
const FIRST_DELAY: Duration = Duration::from_secs(3 * 60);
const TICK: Duration = Duration::from_secs(60 * 60);
const PER_PAGE: u32 = 30;
const MAX_BODY: usize = 2 * 1024 * 1024;

pub fn current_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// The repository releases are published to: `owner/name`, from the build, or nothing (a source build, a private repository).
pub fn release_repo() -> Option<&'static str> {
    option_env!("VITE_MINI_RELEASE_REPO").and_then(valid_repo)
}

/// The same shape `release.yml` accepts for `MINI_RELEASE_REPO`.
pub fn valid_repo(s: &str) -> Option<&str> {
    let (owner, name) = s.split_once('/')?;
    let ok = |p: &str, dots: bool| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || (dots && matches!(c, '_' | '.')));
    (ok(owner, false) && ok(name, true) && !matches!(name, "." | "..") && !name.contains('/')).then_some(s)
}

// ---------------------------------------------------------------- the feed

#[derive(Debug, Deserialize)]
pub struct Release {
    pub tag_name: String,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub published_at: Option<String>,
}

/// A newer release than the one running.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Available {
    pub version: String,
    /// The release page (built here from the repository and the version, never taken from the feed).
    pub url: String,
    pub prerelease: bool,
    pub published: Option<String>,
}

/// `GET /repos/{repo}/releases` as GitHub answers it: a JSON array. Anything else is not a feed.
pub fn parse_feed(body: &str) -> Result<Vec<Release>, String> {
    serde_json::from_str::<Vec<Release>>(body).map_err(|e| format!("not a release list: {e}"))
}

/// `v0.2.0` and `0.2.0` are the same version. Anything that is not semver is not a Mini release.
pub fn parse_tag(tag: &str) -> Option<Version> {
    Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()
}

/// The newest release that is greater than `current` (never a downgrade, never a draft). Pre-releases count only when the
/// running build is one.
pub fn newest(releases: &[Release], current: &Version, repo: &str) -> Option<Available> {
    let allow_pre = !current.pre.is_empty();
    releases
        .iter()
        .filter(|r| !r.draft)
        .filter_map(|r| parse_tag(&r.tag_name).map(|v| (v, r)))
        .filter(|(v, r)| (allow_pre || (!r.prerelease && v.pre.is_empty())) && v > current)
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(v, r)| Available {
            url: format!("https://github.com/{repo}/releases/tag/{}", r.tag_name),
            version: v.to_string(),
            prerelease: r.prerelease || !v.pre.is_empty(),
            published: r.published_at.clone(),
        })
}

fn feed_url(repo: &str) -> String {
    format!("https://api.github.com/repos/{repo}/releases?per_page={PER_PAGE}")
}

// ---------------------------------------------------------------- stored state

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Stored {
    #[serde(default)]
    attempt_at: i64,
    #[serde(default)]
    checked_at: i64,
    #[serde(default)]
    ok: bool,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    available: Option<Available>,
    /// The version the person was last told about (once per version).
    #[serde(default)]
    notified: Option<String>,
    /// How far the download of `available` has got (see `app_update_stage.rs`).
    #[serde(default)]
    pub(crate) stage: Option<StageRecord>,
}

pub(crate) fn load(state: &HostState) -> Stored {
    state.store.kv_get(NS, KEY).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

pub(crate) fn save(state: &HostState, s: &Stored) {
    if let Ok(v) = serde_json::to_value(s) {
        let _ = state.store.kv_set(NS, KEY, &v);
    }
}

/// One writer at a time for `Stored`: the check (after its slow fetch), the stage steps and the start-up settle each load,
/// change and save it, and without this a check's save would put back a stale `stage`.
static STORED_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Load `Stored`, let `change` edit it, save it, all under [`STORED_LOCK`]. Nothing slow or re-entrant belongs in `change`.
pub(crate) fn update<R>(state: &HostState, change: impl FnOnce(&mut Stored) -> R) -> R {
    let _guard = STORED_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load(state);
    let out = change(&mut s);
    save(state, &s);
    out
}

pub fn enabled(state: &HostState) -> bool {
    state.store.setting_get(SETTING).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(true)
}

/// Does a check asked for over the API count as the person's own (which the off switch does not stop)? The shell's
/// Check now does. The command line's does only when it says so (`mini update --even-if-off`): its token is held by
/// every local script, so a bare check from it respects the switch like the scheduled one.
pub fn asked_by_person(shell: bool, even_if_off: bool) -> bool {
    shell || even_if_off
}

/// Is a scheduled check due? A good attempt is repeated after a day, a failed one after an hour.
pub fn due(attempt_at: i64, ok: bool, now: i64) -> bool {
    attempt_at <= 0 || now - attempt_at >= if ok { DAY_MS } else { RETRY_MS }
}

/// What the shell shows. An available version that the running build has since caught up with is dropped.
pub fn status(state: &HostState) -> Value {
    let s = load(state);
    let available = available_of(&s);
    let (available, stage) = match stage::preview() {
        Some((a, view)) => (Some(a), Some(view)),
        None => {
            let view = available.as_ref().map(|a| stage::view(s.stage.as_ref(), a));
            (available, view)
        }
    };
    json!({
        "current": current_version(),
        "configured": release_repo().is_some(),
        "enabled": enabled(state),
        "checkedAt": (s.checked_at > 0).then_some(s.checked_at),
        "available": available,
        "stage": stage,
        // Whether this build can fetch and check a download at all (a release page and a release key were compiled in).
        "canDownload": release_repo().is_some() && stage::release_key().is_some(),
        // Whether "Install and restart" can replace this copy of Mini, and what to do where it cannot (`app_update_install.rs`).
        "install": crate::app_update_install::status(state, available.as_ref()),
        "error": s.error,
    })
}

/// The newer version the last check found, unless the running build has since caught up with it.
pub(crate) fn available_of(s: &Stored) -> Option<Available> {
    let current = Version::parse(current_version()).ok()?;
    s.available.clone().filter(|a| Version::parse(&a.version).is_ok_and(|v| v > current))
}

// ---------------------------------------------------------------- checking

/// One check with `fetch` standing for the HTTP GET (so tests do not need a network). `manual` is the person asking: the off
/// switch does not stop it. Returns the status; a failure is part of it, not an error.
pub fn check_with(state: &HostState, repo: Option<&str>, manual: bool, now: i64, fetch: &dyn Fn(&str) -> Result<String, String>) -> Value {
    let Some(repo) = repo else { return status(state) };
    if !manual && !enabled(state) {
        return status(state);
    }
    let result = fetch(&feed_url(repo)).and_then(|body| parse_feed(&body));
    // Only now, after the slow fetch, read and write the stored state: the check writes its own fields and leaves `stage` as it is.
    let announce = update(state, |s| {
        s.attempt_at = now;
        match result {
            Err(_) => {
                // Offline, rate limited, a captive portal: say so quietly and try again within the hour.
                s.ok = false;
                s.error = Some("Mini could not reach the release page. It will try again later.".into());
                None
            }
            Ok(releases) => {
                s.ok = true;
                s.error = None;
                s.checked_at = now;
                s.available = Version::parse(current_version()).ok().and_then(|c| newest(&releases, &c, repo));
                let a = s.available.clone().filter(|a| s.notified.as_deref() != Some(a.version.as_str()))?;
                s.notified = Some(a.version.clone());
                Some(a)
            }
        }
    });
    if let Some(a) = announce {
        state.emit(Event::new("app.update.available", json!({ "version": a.version, "url": a.url, "prerelease": a.prerelease })));
    }
    status(state)
}

/// The real GET: HTTPS to the repository host the project defined, a small body, short timeouts.
fn http_get(url: &str) -> Result<String, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(15))).build().into();
    let mut resp = agent
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", concat!("Mini/", env!("CARGO_PKG_VERSION")))
        .call()
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("status {}", resp.status()));
    }
    resp.body_mut().with_config().limit(MAX_BODY as u64).read_to_string().map_err(|e| e.to_string())
}

/// [`check_with`] on the network, off the async workers.
pub async fn check(state: &S, manual: bool) -> MiniResult<Value> {
    let st = state.clone();
    tokio::task::spawn_blocking(move || check_with(&st, release_repo(), manual, now_ms(), &http_get))
        .await
        .map_err(|e| mini_contract::MiniError::new(mini_contract::ErrorCode::Internal, e.to_string()))
}

/// The background schedule: a first look after a few minutes, then hourly ticks that check only when [`due`] and enabled.
pub fn spawn(state: S, mut stop: tokio::sync::watch::Receiver<bool>) {
    stage::settle_interrupted(&state);
    if release_repo().is_none() {
        return;
    }
    tokio::spawn(async move {
        let mut delay = FIRST_DELAY;
        loop {
            tokio::select! {
                _ = tokio::time::sleep(delay) => {}
                _ = stop.changed() => break,
            }
            delay = TICK;
            let s = load(&state);
            if enabled(&state) && due(s.attempt_at, s.ok, now_ms()) {
                let _ = check(&state, false).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rel(tag: &str, pre: bool, draft: bool) -> Release {
        Release { tag_name: tag.into(), draft, prerelease: pre, published_at: Some("2026-12-01T10:00:00Z".into()) }
    }
    fn v(s: &str) -> Version {
        Version::parse(s).unwrap()
    }

    #[test]
    fn repository_names_follow_the_workflow_rule() {
        assert_eq!(valid_repo("acme/mini-releases"), Some("acme/mini-releases"));
        assert_eq!(valid_repo("acme/mini.v2_x"), Some("acme/mini.v2_x"));
        for bad in ["", "acme", "acme/", "/x", "a/b/c", "a b/c", "acme/..", "acme/.", "ac_me/x", "acme/x?y=1", "https://evil/x"] {
            assert_eq!(valid_repo(bad), None, "{bad}");
        }
    }

    #[test]
    fn tags_with_or_without_v_are_versions_and_the_rest_is_not() {
        assert_eq!(parse_tag("v0.2.0"), Some(v("0.2.0")));
        assert_eq!(parse_tag("0.2.0-rc.1"), Some(v("0.2.0-rc.1")));
        assert_eq!(parse_tag("nightly"), None);
        assert_eq!(parse_tag("v1.2"), None);
    }

    #[test]
    fn prereleases_order_the_way_semver_says() {
        assert!(v("0.1.1-beta.10") > v("0.1.1-beta.2"));
        assert!(v("0.1.1") > v("0.1.1-beta.2"));
        assert!(v("0.1.1-beta.2") > v("0.1.0"));
    }

    #[test]
    fn a_beta_build_hears_about_a_newer_beta_and_the_stable_after_it() {
        let releases = vec![rel("v0.1.1-beta.3", true, false), rel("v0.1.1-beta.2", true, false), rel("v0.1.1", false, false)];
        let a = newest(&releases, &v("0.1.1-beta.2"), "acme/mini").unwrap();
        assert_eq!(a.version, "0.1.1");
        assert_eq!(a.url, "https://github.com/acme/mini/releases/tag/v0.1.1");
        assert!(!a.prerelease);
        let only_beta = vec![rel("v0.1.1-beta.3", true, false), rel("v0.1.1-beta.2", true, false)];
        let a = newest(&only_beta, &v("0.1.1-beta.2"), "acme/mini").unwrap();
        assert_eq!((a.version.as_str(), a.prerelease), ("0.1.1-beta.3", true));
    }

    #[test]
    fn a_stable_build_ignores_prereleases_drafts_older_and_equal_versions() {
        let releases = vec![rel("v0.3.0-rc.1", true, false), rel("v0.3.0", false, true), rel("v0.2.0", false, false), rel("v0.1.0", false, false), rel("junk", false, false)];
        assert_eq!(newest(&releases, &v("0.2.0"), "a/b"), None, "equal is not newer; downgrades are never offered");
        assert_eq!(newest(&releases, &v("0.1.0"), "a/b").unwrap().version, "0.2.0");
        assert_eq!(newest(&[], &v("0.1.0"), "a/b"), None);
    }

    #[test]
    fn the_release_page_comes_from_the_tag_not_from_the_feed() {
        let body = r#"[{"tag_name":"v0.9.0","html_url":"https://evil.example/x","prerelease":false,"draft":false,"published_at":null,"extra":1}]"#;
        let a = newest(&parse_feed(body).unwrap(), &v("0.1.0"), "acme/mini").unwrap();
        assert_eq!(a.url, "https://github.com/acme/mini/releases/tag/v0.9.0");
        assert_eq!(a.published, None);
    }

    #[test]
    fn feed_parsing_rejects_what_is_not_a_release_list() {
        assert!(parse_feed("[]").unwrap().is_empty());
        assert!(parse_feed(r#"{"message":"API rate limit exceeded"}"#).is_err());
        assert!(parse_feed("<html>captive portal</html>").is_err());
        assert!(parse_feed(r#"[{"name":"no tag"}]"#).is_err());
    }

    #[test]
    fn the_schedule_is_a_day_after_a_good_attempt_and_an_hour_after_a_failed_one() {
        let t = 10 * DAY_MS;
        assert!(due(0, true, t), "never tried");
        assert!(!due(t - 1000, true, t));
        assert!(due(t - DAY_MS, true, t));
        assert!(!due(t - 1000, false, t));
        assert!(due(t - RETRY_MS, false, t));
    }

    fn host() -> (tempfile::TempDir, S) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        (dir, state)
    }
    fn feed_with_newer() -> String {
        // Far above the running version, so the test does not age.
        r#"[{"tag_name":"v99.0.0-beta.1","prerelease":true},{"tag_name":"v99.0.0","prerelease":false}]"#.to_string()
    }
    #[test]
    fn a_newer_release_is_reported_once_and_remembered() {
        let (_d, state) = host();
        let mut rx = state.events.subscribe();
        let out = check_with(&state, Some("acme/mini"), false, 1_000, &|url| {
            assert!(url.starts_with("https://api.github.com/repos/acme/mini/releases"));
            Ok(feed_with_newer())
        });
        assert_eq!(out["available"]["version"], "99.0.0");
        assert_eq!(out["checkedAt"], 1_000);
        assert!(out["error"].is_null());
        let _ = check_with(&state, Some("acme/mini"), true, 2_000, &|_| Ok(feed_with_newer()));
        let mut events = 0;
        while let Ok(e) = rx.try_recv() {
            events += (e.kind == "app.update.available") as usize;
        }
        assert_eq!(events, 1, "the person hears about a version once");
        assert_eq!(status(&state)["available"]["version"], "99.0.0");
    }

    #[test]
    fn the_command_line_respects_the_off_switch_unless_it_says_otherwise() {
        // The shell's Check now is the person's own press. The command line's token is held by any local script, so
        // its check is the person's own only with the flag the command documents (`--even-if-off`).
        assert!(asked_by_person(true, false));
        assert!(asked_by_person(true, true));
        assert!(!asked_by_person(false, false));
        assert!(asked_by_person(false, true));
    }

    #[test]
    fn the_off_switch_stops_the_scheduled_check_but_not_the_persons_own() {
        let (_d, state) = host();
        state.store.setting_set(SETTING, &json!(false)).unwrap();
        let never = |_: &str| -> Result<String, String> { panic!("must not touch the network") };
        let out = check_with(&state, Some("acme/mini"), false, 1_000, &never);
        assert_eq!(out["enabled"], false);
        let out = check_with(&state, Some("acme/mini"), true, 2_000, &|_| Ok(feed_with_newer()));
        assert_eq!(out["available"]["version"], "99.0.0");
    }

    #[test]
    fn a_build_without_a_release_repository_never_asks() {
        let (_d, state) = host();
        let never = |_: &str| -> Result<String, String> { panic!("must not touch the network") };
        let out = check_with(&state, None, true, 1_000, &never);
        assert_eq!(out["configured"], release_repo().is_some());
        assert!(out["available"].is_null());
    }

    #[test]
    fn offline_is_a_quiet_status_not_an_error_and_keeps_what_was_known() {
        let (_d, state) = host();
        let _ = check_with(&state, Some("acme/mini"), true, 1_000, &|_| Ok(feed_with_newer()));
        let out = check_with(&state, Some("acme/mini"), true, 2_000, &|_| Err("dns error".into()));
        assert!(out["error"].as_str().unwrap().contains("could not reach"));
        assert_eq!(out["checkedAt"], 1_000, "the last good check stays the last good check");
        assert_eq!(out["available"]["version"], "99.0.0");
        let out = check_with(&state, Some("acme/mini"), true, 3_000, &|_| Ok("<html>portal</html>".into()));
        assert!(out["error"].is_string(), "a reply that is not a release list is a failed check");
        let out = check_with(&state, Some("acme/mini"), true, 4_000, &|_| Ok("[]".into()));
        assert!(out["available"].is_null() && out["error"].is_null());
    }
}
