//! Bundled apps that joined Mini after a person finished setup.
//!
//! First-run setup offers every bundled app, so a new profile gets a new one there. A profile that finished setup before the app
//! existed never sees that list again. For those profiles the host raises ONE install request per addition (kind `install`, in
//! Requests), in each scope where the app it belongs with is installed. Nothing is installed and nothing is granted until the
//! person allows it: a host start has nobody's consent, and a bundled copy that asks for more is never taken silently at start
//! either (`refresh_bundled_installs`). Allow once installs the bundled package exactly as the setup screen does (the express
//! first-party install); Don't allow, or no answer, installs nothing.
//!
//! It runs once per profile and addition. The marker is `core:additions/<package id>` in the host's own kv, written when the
//! question is settled for the profile: it was new (setup offers the app), the app was already there, or the request was raised.
//! So a person who says no, or who removes the app later, is not asked again; the Library still has it.

use super::*;
use crate::dispatch;
use mini_contract::{ApprovalRequest, RequestKind, RequestStatus, Risk};

/// One bundled app offered to profiles that have `with` installed from Mini but not `package`.
pub(crate) struct Addition {
    pub package: &'static str,
    pub with: &'static str,
}

/// The additions of this build. An entry stays for as long as profiles from before it may still start this build.
pub(crate) const BUNDLED_ADDITIONS: &[Addition] = &[Addition { package: "dev.mini.platform", with: "dev.mini.agent" }];

/// The host's own kv namespace of the markers (key: the package id).
pub(crate) const MARKER_NS: &str = "core:additions";
/// `detail.reason` of a request raised here. Only such a request, raised by the host itself, installs anything when allowed.
pub(crate) const REASON: &str = "bundled_addition";
/// Nothing waits on this request, and the person may not open Mini's Requests for days: it stays far longer than a call's card.
const OFFER_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;

/// Where a package's bytes come from: the bundled catalogue, except in this module's tests.
pub(crate) type Packages<'a> = &'a dyn Fn(&str) -> MiniResult<Vec<u8>>;

/// What one pass decided for one addition.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Offer {
    /// Settled earlier (the marker is there): nothing is done, whatever is installed now.
    Settled,
    /// A profile with no apps: setup offers the app. Marked, so the person's choice there is final.
    NewProfile,
    /// The app it belongs with is not installed from Mini, or this build has no such package: looked at again at the next start.
    NotYet,
    /// Already installed wherever it would be offered. Marked.
    Present,
    /// Requests raised (their ids). Marked.
    Raised(Vec<String>),
}

/// At startup, after the bundled copies were refreshed. Never fails and never panics: a failure is logged (ids and codes only)
/// and the next start tries again.
pub fn offer_bundled_additions(state: &HostState) {
    for a in BUNDLED_ADDITIONS {
        match offer(state, a, &local_package_bytes) {
            Ok(Offer::Raised(ids)) => tracing::info!(app = a.package, requests = ?ids, "asked to add a bundled app that is new since setup"),
            Ok(_) => {}
            Err(e) => tracing::warn!(app = a.package, code = ?e.code, "a bundled app that is new since setup was not offered"),
        }
    }
}

fn mark(state: &HostState, package: &str, outcome: &str, requests: &[String]) -> MiniResult<()> {
    state.store.kv_set(MARKER_NS, package, &json!({ "at": now_ms(), "outcome": outcome, "requests": requests }))
}

pub(crate) fn offer(state: &HostState, a: &Addition, packages: Packages<'_>) -> MiniResult<Offer> {
    if state.store.kv_get(MARKER_NS, a.package)?.is_some() {
        return Ok(Offer::Settled);
    }
    let installed = state.store.app_list()?;
    if installed.is_empty() {
        mark(state, a.package, "new_profile", &[])?;
        return Ok(Offer::NewProfile);
    }
    // Only next to the copy of `with` that came from Mini: a developer link or a turned-off impostor is not a reason to ask.
    let anchors: Vec<&InstalledApp> = installed.iter().filter(|x| x.id == a.with && is_first_party(x)).collect();
    if anchors.is_empty() {
        return Ok(Offer::NotYet);
    }
    let Ok(bytes) = packages(a.package) else { return Ok(Offer::NotYet) };
    let has = |scope: &Scope| installed.iter().any(|x| x.id == a.package && (&x.scope == scope || x.scope.kind == ScopeKind::User));
    let scopes: Vec<Scope> = anchors.iter().map(|x| x.scope.clone()).filter(|s| !has(s)).collect();
    if scopes.is_empty() {
        mark(state, a.package, "present", &[])?;
        return Ok(Offer::Present);
    }
    let (pkg, _) = parse_package_manifest(bytes)?;
    check_host_range(&pkg.manifest, env!("CARGO_PKG_VERSION"))?;
    check_namespace(&pkg.manifest, "local", false)?;
    let mut ids = Vec::new();
    for scope in scopes {
        ids.push(raise(state, &pkg, scope)?.id);
    }
    mark(state, a.package, "offered", &ids)?;
    Ok(Offer::Raised(ids))
}

/// The request the person answers in Requests. It carries the same permission lines as an install review, and the checksum of
/// the package it is about: the yes covers that package and no other.
fn raise(state: &HostState, pkg: &ParsedPackage, scope: Scope) -> MiniResult<ApprovalRequest> {
    let m = &pkg.manifest;
    let detail = json!({
        "reason": REASON,
        "packageId": m.id,
        // What the Requests page reads for an install: the app's name and version, never its id.
        "app": { "id": m.id, "name": m.name, "version": m.version },
        "name": m.name,
        "version": m.version,
        "publisher": m.publisher.name,
        "description": m.description,
        "source": "local",
        "scope": scope,
        "sha256": pkg.sha256,
        "capabilities": capability_lines(m, "local"),
    });
    let summary = format!("Add {} to Mini", m.name);
    let mut req = dispatch::new_request(RequestKind::Install, &Actor::System, Some(&m.id), None, None, summary, detail, Risk::Medium, None);
    req.expires_at = req.created_at + OFFER_TTL_MS;
    dispatch::create_request(state, req)
}

/// Is this a request raised by [`offer`]? The host raises it as itself; no app, agent or caller can make one that passes.
fn is_offer(r: &ApprovalRequest) -> bool {
    r.kind == RequestKind::Install && r.actor == Actor::System && r.detail["reason"].as_str() == Some(REASON)
}

/// After the person allowed an install request (`dispatch::decide_from_seen`). The install unpacks files, so on the async runtime
/// it runs on the blocking pool; the shell hears `apps.changed` when it is there. A failure is in the activity log.
pub(crate) fn on_allowed(state: &HostState, r: &ApprovalRequest) {
    if !is_offer(r) {
        return;
    }
    match (state.arc(), tokio::runtime::Handle::try_current()) {
        (Some(s), Ok(rt)) => {
            let r = r.clone();
            rt.spawn_blocking(move || install_logged(&s, &r, BUNDLED_ADDITIONS, &local_package_bytes));
        }
        _ => install_logged(state, r, BUNDLED_ADDITIONS, &local_package_bytes),
    }
}

fn install_logged(state: &HostState, r: &ApprovalRequest, known: &[Addition], packages: Packages<'_>) {
    if let Err(e) = install_allowed(state, r, known, packages) {
        let id = r.app_id.as_deref();
        tracing::warn!(app = id.unwrap_or_default(), request = %r.id, code = ?e.code, "an allowed bundled app was not installed");
        state.log(&Actor::System, id, "app.install.failed", None, e.message.clone(), "error", json!({ "request": r.id, "error": e }), None, None);
    }
}

/// Install the package of an allowed request raised by [`offer`], the way the setup screen installs a bundled app. Everything the
/// request says is checked again here: who raised it, who decided it, that the package is still one of this build's additions and
/// still byte for byte the one the person was shown. `Ok(None)`: it is already installed there.
pub(crate) fn install_allowed(state: &HostState, r: &ApprovalRequest, known: &[Addition], packages: Packages<'_>) -> MiniResult<Option<InstalledApp>> {
    let refused = || MiniError::forbidden("This request does not install an app.");
    if !is_offer(r) || r.status != RequestStatus::Allowed || r.decided_by.as_deref() != Some("user") {
        return Err(refused());
    }
    let id = r.detail["packageId"].as_str().filter(|id| r.app_id.as_deref() == Some(id) && known.iter().any(|a| a.package == *id)).ok_or_else(refused)?;
    let scope: Scope = serde_json::from_value(r.detail["scope"].clone()).map_err(|_| refused())?;
    if scope.kind == ScopeKind::Public {
        return Err(refused());
    }
    if state.store.app_get(id, &scope)?.is_some() {
        return Ok(None);
    }
    let bytes = packages(id)?;
    if !r.detail["sha256"].as_str().is_some_and(|sha| sha.eq_ignore_ascii_case(&sha256_hex(&bytes))) {
        // Mini was updated between the question and the answer: the yes was for another package. Ask again at the next start.
        state.store.kv_delete(MARKER_NS, id)?;
        return Err(MiniError::new(ErrorCode::Conflict, "This app changed since you were asked, so it was not installed. Mini asks again the next time it starts.")
            .with_detail(json!({ "reason": "package_changed" })));
    }
    let options = InstallOptions { replace: false, trust_first_party: true };
    match begin_install_with_options(state, bytes, scope, "local", false, false, options)? {
        InstallOutcome::Installed(app) => Ok(Some(*app)),
        InstallOutcome::Review(review) => {
            // Not a package of the bundled catalogue after all: nothing is installed and no review is left waiting.
            if let Some(id) = review["id"].as_str() {
                state.reviews.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
            }
            Err(MiniError::new(ErrorCode::Conflict, "This app needs its own review. Install it from the Library.").with_detail(json!({ "reason": "needs_review" })))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::HostBuilder;
    use mini_contract::Decision;
    use std::io::Write;

    const PKG: &str = "dev.mini.addition";
    const WITH: &str = "dev.mini.anchor";
    const ADDITION: Addition = Addition { package: PKG, with: WITH };

    fn host(dir: &std::path::Path) -> crate::Host {
        HostBuilder::new(dir.join("profile")).os_keystore(mini_seal::osstore::KeyFileStore::new(dir.join("kf"))).port(0).ui_dir(None).build().unwrap()
    }

    fn user() -> Scope {
        Scope { kind: ScopeKind::User, id: None }
    }

    /// A package in Mini's namespace with a worker and only permissions every app gets, so it installs from `local` with no
    /// review in a build that has no bundled packages (the express path needs a package of the bundled catalogue).
    fn pkg(id: &str, version: &str) -> Vec<u8> {
        let m = json!({
            "schema": "mini.app/v1", "id": id, "name": "Addition", "version": version, "publisher": {"id": "mini", "name": "Mini"},
            "description": "x", "icon": "icon.svg", "entry": {"worker": "worker.js"},
            "capabilities": [{"id": "storage.kv", "reason": "Keep small values"}],
        });
        let mut buf = Vec::new();
        {
            let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
            let opts = zip::write::SimpleFileOptions::default();
            for (name, body) in [("manifest.json", m.to_string().into_bytes()), ("worker.js", b"export default {}".to_vec()), ("icon.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec())] {
                zip.start_file(name, opts).unwrap();
                zip.write_all(&body).unwrap();
            }
            zip.finish().unwrap();
        }
        buf
    }

    fn packages(id: &str) -> MiniResult<Vec<u8>> {
        if id == PKG { Ok(pkg(PKG, "1.0.0")) } else { Err(MiniError::not_found("not bundled")) }
    }

    fn install(state: &HostState, id: &str, scope: Scope) -> InstalledApp {
        match begin_install(state, pkg(id, "1.0.0"), scope, "local", false, true).unwrap() {
            InstallOutcome::Installed(app) => *app,
            InstallOutcome::Review(_) => panic!("review"),
        }
    }

    /// A profile from before the addition: it has apps, and no marker (the marker of a new profile is written at its first start).
    fn old_profile(dir: &std::path::Path) -> crate::Host {
        let host = host(dir);
        for a in BUNDLED_ADDITIONS.iter().map(|a| a.package).chain([PKG]) {
            host.state.store.kv_delete(MARKER_NS, a).unwrap();
        }
        install(&host.state, WITH, user());
        host
    }

    fn pending(state: &HostState) -> Vec<ApprovalRequest> {
        state.store.request_list(Some(RequestStatus::Pending), 100).unwrap().into_iter().filter(|r| r.kind == RequestKind::Install).collect()
    }

    fn kinds(state: &HostState, app: &str) -> Vec<String> {
        state.store.activity_query(&mini_store::ActivityQuery { app_id: Some(app.into()), limit: 100, ..Default::default() }).unwrap().into_iter().map(|a| a.kind).collect()
    }

    #[test]
    fn an_older_profile_is_asked_once_and_allowing_installs_the_app() {
        let dir = tempfile::tempdir().unwrap();
        let host = old_profile(dir.path());
        let st = &host.state;
        let Offer::Raised(ids) = offer(st, &ADDITION, &packages).unwrap() else { panic!("not raised") };
        assert_eq!(ids.len(), 1);
        // Asked, not installed: nothing is there and nothing is granted until the person answers.
        assert!(st.store.apps_by_id(PKG).unwrap().is_empty());
        assert!(st.store.grant_list(Some(PKG)).unwrap().is_empty());
        let asked = pending(st);
        assert_eq!(asked.iter().map(|r| r.id.clone()).collect::<Vec<_>>(), ids);
        let r = &asked[0];
        assert_eq!((r.actor.clone(), r.app_id.as_deref(), r.routed_to.as_str()), (Actor::System, Some(PKG), "user"));
        assert_eq!(r.detail["capabilities"][0]["id"], "storage.kv", "the card carries the review's permission lines: {}", r.detail);
        assert_eq!(r.detail["scope"], json!(user()));
        assert_eq!((r.summary.as_str(), &r.detail["app"]), ("Add Addition to Mini", &json!({ "id": PKG, "name": "Addition", "version": "1.0.0" })));
        assert!(r.detail.get("card").is_some(), "the host states the card's cells");
        assert!(r.expires_at - r.created_at > dispatch::REQUEST_TTL_MS, "it outlives a call's card");
        assert_eq!(offer(st, &ADDITION, &packages).unwrap(), Offer::Settled, "asked once");
        assert_eq!(pending(st).len(), 1);

        // A yes for a task or a lasting one is not offered for an install; Allow once is.
        assert!(dispatch::decide(st, &r.id, Decision::AllowAlways, None, None).is_err());
        let decided = dispatch::decide(st, &r.id, Decision::AllowOnce, None, None).unwrap();
        // `decide` installs through `on_allowed`, which only knows this build's additions; the fixture goes in directly.
        assert!(st.store.apps_by_id(PKG).unwrap().is_empty(), "a package that is not one of this build's additions is not installed by a yes");
        assert!(kinds(st, PKG).contains(&"app.install.failed".to_string()));
        let app = install_allowed(st, &decided, &[ADDITION], &packages).unwrap().expect("installed");
        assert_eq!((app.id.as_str(), app.source.as_str(), app.scope.clone(), app.enabled), (PKG, "local", user(), true));
        let log = kinds(st, PKG);
        assert!(log.contains(&"request.created".to_string()) && log.contains(&"request.decided".to_string()) && log.contains(&"app.installed".to_string()), "{log:?}");
        assert_eq!(install_allowed(st, &decided, &[ADDITION], &packages).unwrap().map(|a| a.id), None, "already there");
    }

    #[test]
    fn a_new_profile_is_not_asked_then_or_after_setup() {
        let dir = tempfile::tempdir().unwrap();
        let host = host(dir.path());
        let st = &host.state;
        // `build()` already ran the pass for this build's additions on the empty profile.
        for a in BUNDLED_ADDITIONS {
            assert_eq!(st.store.kv_get(MARKER_NS, a.package).unwrap().unwrap()["outcome"], "new_profile");
        }
        assert_eq!(offer(st, &ADDITION, &packages).unwrap(), Offer::NewProfile);
        assert!(pending(st).is_empty());
        // Setup then installs the anchor and the person leaves the addition out: that choice stands.
        install(st, WITH, user());
        assert_eq!(offer(st, &ADDITION, &packages).unwrap(), Offer::Settled);
        assert!(pending(st).is_empty() && st.store.apps_by_id(PKG).unwrap().is_empty());
    }

    #[test]
    fn nothing_is_done_again_after_an_uninstall_or_a_no() {
        let dir = tempfile::tempdir().unwrap();
        {
            let host = old_profile(dir.path());
            let st = &host.state;
            let Offer::Raised(ids) = offer(st, &ADDITION, &packages).unwrap() else { panic!("not raised") };
            let decided = dispatch::decide(st, &ids[0], Decision::AllowOnce, None, None).unwrap();
            install_allowed(st, &decided, &[ADDITION], &packages).unwrap().expect("installed");
            uninstall(st, PKG, &user(), true).unwrap();
            assert!(st.store.apps_by_id(PKG).unwrap().is_empty());
        }
        // The next start of the same profile: the anchor is there, the addition is not, and the person is left alone.
        let host = host(dir.path());
        let st = &host.state;
        assert_eq!(offer(st, &ADDITION, &packages).unwrap(), Offer::Settled);
        assert!(pending(st).is_empty() && st.store.apps_by_id(PKG).unwrap().is_empty());

        let dir = tempfile::tempdir().unwrap();
        let host = old_profile(dir.path());
        let st = &host.state;
        let Offer::Raised(ids) = offer(st, &ADDITION, &packages).unwrap() else { panic!("not raised") };
        let denied = dispatch::decide(st, &ids[0], Decision::Deny, None, None).unwrap();
        assert_eq!(install_allowed(st, &denied, &[ADDITION], &packages).unwrap_err().code, ErrorCode::Forbidden, "a no installs nothing");
        assert_eq!(offer(st, &ADDITION, &packages).unwrap(), Offer::Settled);
        assert!(pending(st).is_empty() && st.store.apps_by_id(PKG).unwrap().is_empty());
    }

    #[test]
    fn nothing_is_done_when_it_is_already_installed_or_its_companion_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let host = old_profile(dir.path());
        let st = &host.state;
        install(st, PKG, user());
        assert_eq!(offer(st, &ADDITION, &packages).unwrap(), Offer::Present);
        assert!(pending(st).is_empty());
        assert_eq!(offer(st, &ADDITION, &packages).unwrap(), Offer::Settled);

        // Apps, but not the one it belongs with (or a build without the package): no question and no marker, so a later start asks.
        let dir = tempfile::tempdir().unwrap();
        let host = old_profile(dir.path());
        let st = &host.state;
        let other = Addition { package: PKG, with: "dev.mini.absent" };
        assert_eq!(offer(st, &other, &packages).unwrap(), Offer::NotYet);
        assert_eq!(offer(st, &Addition { package: "dev.mini.unbundled", with: WITH }, &packages).unwrap(), Offer::NotYet);
        assert!(pending(st).is_empty() && st.store.kv_get(MARKER_NS, PKG).unwrap().is_none());
    }

    #[test]
    fn it_is_offered_in_each_scope_the_companion_is_installed_in() {
        let dir = tempfile::tempdir().unwrap();
        let host = host(dir.path());
        let st = &host.state;
        st.store.kv_delete(MARKER_NS, PKG).unwrap();
        let ws = |id: &str| Scope { kind: ScopeKind::Workspace, id: Some(id.into()) };
        install(st, WITH, ws("ws_a"));
        install(st, WITH, ws("ws_b"));
        install(st, PKG, ws("ws_b"));
        let Offer::Raised(ids) = offer(st, &ADDITION, &packages).unwrap() else { panic!("not raised") };
        assert_eq!(ids.len(), 1, "only where it is missing");
        let decided = dispatch::decide(st, &ids[0], Decision::AllowOnce, None, None).unwrap();
        let app = install_allowed(st, &decided, &[ADDITION], &packages).unwrap().expect("installed");
        assert_eq!(app.scope, ws("ws_a"));
    }

    /// The cases that must be refused: only the host's own, allowed, unchanged request installs anything.
    #[test]
    fn only_the_hosts_own_allowed_and_unchanged_request_installs() {
        let dir = tempfile::tempdir().unwrap();
        let host = old_profile(dir.path());
        let st = &host.state;
        let Offer::Raised(ids) = offer(st, &ADDITION, &packages).unwrap() else { panic!("not raised") };
        let open = dispatch::get_request(st, &ids[0]).unwrap();
        let refused = |r: &ApprovalRequest| install_allowed(st, r, &[ADDITION], &packages).unwrap_err().code;
        assert_eq!(refused(&open), ErrorCode::Forbidden, "not decided yet");

        let allowed = dispatch::decide(st, &ids[0], Decision::AllowOnce, None, None).unwrap();
        // A request shaped like the host's, from anyone else: an agent, an app, or decided by someone other than the person.
        for actor in [Actor::External { agent_id: "ag_1".into(), name: "x".into() }, Actor::App { app_id: WITH.into() }, Actor::User] {
            let mut forged = allowed.clone();
            forged.actor = actor;
            assert_eq!(refused(&forged), ErrorCode::Forbidden);
            on_allowed(st, &forged);
        }
        let mut by_org = allowed.clone();
        by_org.decided_by = Some("org:acme".into());
        assert_eq!(refused(&by_org), ErrorCode::Forbidden);
        // Another package than the one raised, or one that is not an addition of this build.
        let mut other = allowed.clone();
        other.detail["packageId"] = json!(WITH);
        assert_eq!(refused(&other), ErrorCode::Forbidden);
        assert_eq!(install_allowed(st, &allowed, &[], &packages).unwrap_err().code, ErrorCode::Forbidden);
        assert!(st.store.apps_by_id(PKG).unwrap().is_empty());

        // The bundled package changed after the person was asked: the yes was for the other one. Nothing is installed, and the
        // next start asks again with the new package.
        let newer: Packages<'_> = &|_| Ok(pkg(PKG, "2.0.0"));
        let e = install_allowed(st, &allowed, &[ADDITION], newer).unwrap_err();
        assert_eq!((e.code, e.detail.as_ref().map(|d| d["reason"].clone())), (ErrorCode::Conflict, Some(json!("package_changed"))));
        assert!(st.store.apps_by_id(PKG).unwrap().is_empty());
        let Offer::Raised(again) = offer(st, &ADDITION, newer).unwrap() else { panic!("not raised again") };
        assert_eq!(dispatch::get_request(st, &again[0]).unwrap().detail["version"], "2.0.0");
    }

    /// With the bundled packages in the build: the real Platform tools package is asked for next to the Agent with every one of
    /// its permission lines, and Allow once installs it with the grants the setup screen's express install gives, no more.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_bundled_platform_tools_are_asked_for_and_installed_on_allow() {
        let Some(a) = BUNDLED_ADDITIONS.iter().find(|a| local_package_bytes(a.package).is_ok() && local_package_bytes(a.with).is_ok()) else {
            eprintln!("skipped: this build has no bundled packages");
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let options = || InstallOptions { replace: false, trust_first_party: true };
        {
            let host = host(dir.path());
            host.state.store.kv_delete(MARKER_NS, a.package).unwrap();
            let InstallOutcome::Installed(_) = begin_install_with_options(&host.state, local_package_bytes(a.with).unwrap(), user(), "local", false, false, options()).unwrap() else { panic!("review") };
        }
        let host = host(dir.path());
        let st = &host.state;
        let asked = pending(st);
        assert_eq!(asked.len(), 1, "raised by build()");
        assert!(st.store.apps_by_id(a.package).unwrap().is_empty());
        let manifest = parse_package(local_package_bytes(a.package).unwrap()).unwrap().manifest;
        assert_eq!(asked[0].detail["capabilities"].as_array().unwrap().len(), manifest.capabilities.len());
        dispatch::decide(st, &asked[0].id, Decision::AllowOnce, None, None).unwrap();
        let mut app = None;
        for _ in 0..200 {
            app = st.store.app_get(a.package, &user()).unwrap();
            if app.is_some() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        let app = app.expect("installed on the blocking pool after the yes");
        assert_eq!(app.source, "local");
        // The same grants as the setup screen's install of the same package in another profile.
        let other = tempfile::tempdir().unwrap();
        let fresh = self::host(other.path());
        let InstallOutcome::Installed(_) = begin_install_with_options(&fresh.state, local_package_bytes(a.package).unwrap(), user(), "local", false, false, options()).unwrap() else { panic!("review") };
        let grants = |s: &HostState| {
            let mut g: Vec<_> = s.store.grant_list(Some(a.package)).unwrap().into_iter().map(|g| (g.capability, g.decision, g.constraints.to_string(), g.scope)).collect();
            g.sort_by(|x, y| x.0.cmp(&y.0));
            g
        };
        assert_eq!(grants(st), grants(&fresh.state));
    }
}
