//! Package manager: parse/verify `.minipkg`, install review, unpack, scopes, settings, local catalog.

use crate::state::{sha256_hex, HostState, PendingReview};
use mini_contract::{
    new_id, now_ms, Actor, Context, ErrorCode, Event, Grant, InstalledApp, Manifest, MiniError, MiniResult, RuleDecision,
    Scope, ScopeKind, AUTO_GRANTED,
};
use serde_json::{json, Value};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub mod additions;
pub mod dev_patch;
pub mod migrate;
#[cfg(feature = "first-party-release-review")]
pub mod release_review;
pub mod release_signature;
#[cfg(all(test, feature = "first-party-release-review"))]
mod release_activation_fixture;

pub const MAX_PACKAGE_BYTES: usize = 50 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 200 * 1024 * 1024;
const MAX_ENTRIES: usize = 10_000;
const REVIEW_TTL_MS: i64 = 60 * 60 * 1000;

pub struct ParsedPackage {
    pub manifest: Manifest,
    pub sha256: String,
    pub bytes: Vec<u8>,
}

fn bad(msg: impl Into<String>) -> MiniError {
    MiniError::invalid(msg)
}

/// Verify archive structure and the manifest. Does not touch disk.
pub fn parse_package(bytes: Vec<u8>) -> MiniResult<ParsedPackage> {
    parse_package_manifest(bytes).map(|(pkg, _)| pkg)
}

pub(crate) fn parse_package_manifest(bytes: Vec<u8>) -> MiniResult<(ParsedPackage, Vec<u8>)> {
    if bytes.len() > MAX_PACKAGE_BYTES {
        return Err(bad("Package is larger than 50 MB."));
    }
    let mut zip = zip::ZipArchive::new(Cursor::new(&bytes)).map_err(|e| bad(format!("Not a valid .minipkg archive: {e}")))?;
    if zip.len() > MAX_ENTRIES {
        return Err(bad("Package has too many files."));
    }
    let mut total: u64 = 0;
    let mut manifest_raw: Option<Vec<u8>> = None;
    let mut listing_files: Vec<crate::listing::File> = Vec::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|e| bad(format!("Corrupt archive entry: {e}")))?;
        let name = f.name().map_err(|e| bad(format!("Invalid file name in package: {e}")))?.to_string();
        check_entry_name(&name)?;
        if f.enclosed_name().is_none() {
            return Err(bad(format!("Unsafe path in package: {name}")));
        }
        if f.is_symlink() {
            return Err(bad(format!("Symlinks are not allowed in packages: {name}")));
        }
        total = total.saturating_add(f.size());
        if total > MAX_UNPACKED_BYTES {
            return Err(bad("Package unpacks to more than 200 MB."));
        }
        // Read every entry to the end (bounded): a size or checksum that lies is the package's
        // fault (400), found here before any review or unpack.
        let limit = MAX_UNPACKED_BYTES - (total - f.size());
        let mut buf = Vec::new();
        let read = if name == "manifest.json" {
            if f.size() > 1024 * 1024 {
                return Err(bad("manifest.json is too large."));
            }
            (&mut f).take(1024 * 1024 + 1).read_to_end(&mut buf).map(|n| n as u64)
        } else if name.starts_with("listing/") {
            // Listing material (docs/design/app-kinds.md § 5.2): keep what the rules need (the first bytes of an image, the
            // whole of listing.json) and let `listing::check` judge sizes; the rest is read to the end like any file.
            let keep = if name == "listing/listing.json" { crate::listing::MAX_LISTING_JSON_BYTES } else { crate::listing::HEAD_BYTES as u64 };
            let size = f.size();
            let first = (&mut f).take(keep.min(size)).read_to_end(&mut buf);
            let rest = first.and_then(|n| std::io::copy(&mut (&mut f).take(limit.saturating_sub(n as u64) + 1), &mut std::io::sink()).map(|m| m + n as u64));
            listing_files.push(crate::listing::File {
                path: name.clone(),
                size,
                head: buf.iter().take(crate::listing::HEAD_BYTES).copied().collect(),
                body: (name == "listing/listing.json" && size <= crate::listing::MAX_LISTING_JSON_BYTES).then(|| buf.clone()),
            });
            rest
        } else {
            std::io::copy(&mut (&mut f).take(limit + 1), &mut std::io::sink())
        };
        let n = read.map_err(|e| bad(format!("Package file {name} is corrupt: {e}")))?;
        if n != f.size() {
            return Err(bad(format!("Package file {name} is corrupt: its size does not match the archive.")));
        }
        if name == "manifest.json" {
            manifest_raw = Some(buf);
        }
    }
    crate::listing::check(&listing_files).map_err(|e| bad(format!("The listing in this package is not valid. {e}")))?;
    let raw = manifest_raw.ok_or_else(|| bad("Package has no manifest.json at its root."))?;
    let manifest: Manifest =
        serde_json::from_slice(&raw).map_err(|e| bad(format!("manifest.json is not valid: {e}")))?;
    manifest.validate()?;
    warn_dropped_previews(&raw, &manifest);
    if let Some(ui) = &manifest.entry.ui {
        check_entry_name(ui)?;
        if zip.by_name(ui).is_err() {
            return Err(bad(format!("entry.ui {ui} is missing from the package")));
        }
    }
    for (label, file) in [("entry.worker", &manifest.entry.worker), ("entry.widgetWorker", &manifest.entry.widget_worker)] {
        let Some(w) = file else { continue };
        check_entry_name(w)?;
        if zip.by_name(w).is_err() {
            return Err(bad(format!("{label} {w} is missing from the package")));
        }
    }
    // The syntax of `minHost` and `maxHost` only. Whether this Mini is inside the range is `check_host_range`, called by the install,
    // update and link entries: publishing and `mini app check` must work for an app aimed at another Mini.
    manifest.host_range()?;
    if let Some(range) = &manifest.host_api {
        parse_host_api(range)?;
    }
    let sha256 = sha256_hex(&bytes);
    Ok((ParsedPackage { manifest, sha256, bytes }, raw))
}

fn parse_host_api(range: &str) -> MiniResult<semver::VersionReq> {
    semver::VersionReq::parse(range)
        .map_err(|_| bad(format!("Invalid hostApi requirement '{range}'. Use a semver requirement.")))
}

fn check_host_api(range: &str, version: &semver::Version) -> MiniResult<()> {
    if !parse_host_api(range)?.matches(version) {
        return Err(bad(format!("This app supports Mini {range}; this is Mini {version}.")));
    }
    Ok(())
}

pub(crate) fn check_manifest_fields(raw: &[u8], source: &str) -> MiniResult<()> {
    if !is_first_party_source(source) {
        let fields: std::collections::BTreeMap<String, serde::de::IgnoredAny> =
            serde_json::from_slice(raw).map_err(|e| bad(format!("manifest.json is not valid: {e}")))?;
        if let Some(field) = fields.keys().find(|k| !mini_contract::schema::KNOWN_FIELDS.contains(&k.as_str())) {
            return Err(bad(format!("Unknown top-level manifest field '{field}'.")));
        }
    }
    Ok(())
}

/// The one check of the Mini versions an app declares (`minHost` and `maxHost`, both inclusive, by semver precedence: build
/// metadata is ignored and a prerelease sorts below its release). Every install, update, bundled-copy refresh and developer-mode link
/// calls it (not `parse_package`, so publishing and `mini app check` work for an app aimed at another Mini).
/// The message names the app, the range it declares and this Mini, and nothing has been written when it fires.
pub fn check_host_range(manifest: &Manifest, host: &str) -> MiniResult<()> {
    let (min, max) = manifest.host_range()?;
    if let Some(range) = &manifest.host_api {
        parse_host_api(range)?;
        if let Ok(version) = semver::Version::parse(host) {
            check_host_api(range, &version)?;
        }
    }
    if min.is_none() && max.is_none() {
        return Ok(());
    }
    let Ok(me) = semver::Version::parse(host) else { return Ok(()) };
    let me = mini_contract::host_precedence(&me);
    let declared = match (&manifest.min_host, &manifest.max_host) {
        (Some(lo), Some(hi)) => format!("Mini {lo} to {hi}"),
        (Some(lo), None) => format!("Mini {lo} or newer"),
        (None, Some(hi)) => format!("Mini {hi} or older"),
        (None, None) => return Ok(()),
    };
    let who = format!("{} ({})", manifest.name, manifest.id);
    if let Some(min) = min.filter(|m| mini_contract::host_precedence(m) > me) {
        return Err(bad(format!("{who} needs Mini {min} or newer (it declares {declared}), and this is Mini {host}. Update Mini first, then install or update this app."))
            .with_detail(json!({ "reason": "host_too_old", "appId": manifest.id, "minHost": manifest.min_host, "maxHost": manifest.max_host, "host": host })));
    }
    if let Some(max) = max.filter(|m| mini_contract::host_precedence(m) < me) {
        return Err(bad(format!("{who} works with Mini {max} or older (it declares {declared}), and this is Mini {host}. Install a version of the app made for this Mini, or use an older Mini."))
            .with_detail(json!({ "reason": "host_too_new", "appId": manifest.id, "minHost": manifest.min_host, "maxHost": manifest.max_host, "host": host })));
    }
    Ok(())
}

fn check_entry_name(name: &str) -> MiniResult<()> {
    let ok = !name.is_empty()
        && !name.starts_with('/')
        && !name.starts_with('\\')
        && !name.contains('\\')
        && !name.contains('\0')
        && !name.contains(':')
        && !name.split('/').any(|seg| seg == "..");
    if ok {
        Ok(())
    } else {
        Err(bad(format!("Unsafe path in package: {name}")))
    }
}

/// Unpack to `<profile>/packages/<id>/<sha256>/`. A published generation is never overwritten.
pub fn unpack(state: &HostState, pkg: &ParsedPackage) -> MiniResult<PathBuf> {
    let base = state.packages_dir().join(&pkg.manifest.id);
    unpack_into(&base, pkg)
}

fn unpack_into(base: &Path, pkg: &ParsedPackage) -> MiniResult<PathBuf> {
    let dest = base.join(&pkg.sha256);
    let marker = dest.join(".sha256");
    let matches = || std::fs::read_to_string(&marker).is_ok_and(|s| s.trim() == pkg.sha256);
    if matches() {
        return Ok(dest);
    }
    let io = |e: std::io::Error| MiniError::internal(format!("Could not unpack the package: {e}"));
    std::fs::create_dir_all(base).map_err(io)?;
    let tmp = base.join(format!(".tmp-{}", new_id("u")));
    std::fs::create_dir_all(&tmp).map_err(io)?;
    let result = (|| -> MiniResult<()> {
        let mut zip = zip::ZipArchive::new(Cursor::new(&pkg.bytes)).map_err(|e| bad(e.to_string()))?;
        let mut written: u64 = 0;
        for i in 0..zip.len() {
            let mut f = zip.by_index(i).map_err(|e| bad(e.to_string()))?;
            let rel = f.enclosed_name().ok_or_else(|| bad("Unsafe path in package"))?;
            let out = tmp.join(&rel);
            if !out.starts_with(&tmp) {
                return Err(bad("Unsafe path in package"));
            }
            if f.is_dir() {
                std::fs::create_dir_all(&out).map_err(io)?;
                continue;
            }
            if let Some(p) = out.parent() {
                std::fs::create_dir_all(p).map_err(io)?;
            }
            let mut w = std::fs::File::create(&out).map_err(io)?;
            // Read errors are the package's fault (400); write errors are ours.
            let mut buf = vec![0u8; 64 * 1024];
            let mut left = MAX_UNPACKED_BYTES.saturating_sub(written);
            loop {
                let n = f.read(&mut buf).map_err(|e| bad(format!("Package file {} is corrupt: {e}", rel.display())))?;
                if n == 0 {
                    break;
                }
                if n as u64 > left {
                    return Err(bad("Package unpacks to more than 200 MB."));
                }
                left -= n as u64;
                written += n as u64;
                std::io::Write::write_all(&mut w, &buf[..n]).map_err(io)?;
            }
        }
        std::fs::write(tmp.join(".sha256"), &pkg.sha256).map_err(io)?;
        Ok(())
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err(e);
    }
    // Files without their mark are what a power cut or an uninstall that was cut off left there. They make room for good ones.
    let damaged = base.join(format!(".tmp-{}", new_id("old")));
    if dest.exists() && std::fs::rename(&dest, &damaged).is_ok() {
        tracing::warn!(dir = %dest.display(), "an app's damaged files were replaced");
    }
    let placed = std::fs::rename(&tmp, &dest);
    let _ = std::fs::remove_dir_all(&damaged);
    if let Err(err) = placed {
        let _ = std::fs::remove_dir_all(&tmp);
        if !matches() {
            return Err(io(err));
        }
    }
    Ok(dest)
}

/// Unpacking that a power cut stopped leaves its half behind, up to 200 MB of it. Only at start: nothing unpacks then.
pub(crate) fn sweep_half_unpacked(packages: &Path) -> usize {
    let dirs = |at: &Path| std::fs::read_dir(at).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect::<Vec<_>>();
    let half = |p: &PathBuf| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(".tmp-"));
    dirs(packages).iter().flat_map(|app| dirs(app)).filter(half).filter(|p| std::fs::remove_dir_all(p).is_ok()).count()
}

/// Legacy installs used the version as the directory name and could share different bytes.
pub(crate) fn legacy_package_mismatch(state: &HostState, app: &InstalledApp) -> bool {
    app.source != "dev"
        && app.dir.starts_with(state.packages_dir())
        && app.dir.file_name().is_some_and(|name| name == app.version.as_str())
        && !std::fs::read_to_string(app.dir.join(".sha256")).is_ok_and(|s| s.trim() == app.sha256)
}

pub fn scope_label(s: &Scope) -> String {
    match &s.id {
        Some(id) => format!("{}:{id}", mini_store::scope_kind_str(s.kind)),
        None => mini_store::scope_kind_str(s.kind).to_string(),
    }
}

/// `user` | `workspace` | `workspace:<id>` | `project:<id>` (missing ids come from the active context).
pub fn parse_scope_param(state: &HostState, s: Option<&str>) -> MiniResult<Scope> {
    let s = s.unwrap_or("user");
    let (kind, id) = match s.split_once(':') {
        Some((k, rest)) => (k, Some(rest.to_string())),
        None => (s, None),
    };
    resolve_scope(state, mini_store::parse_scope_kind(kind)?, id)
}

pub fn resolve_scope(state: &HostState, kind: ScopeKind, id: Option<String>) -> MiniResult<Scope> {
    let ctx = state.current_context()?;
    let id = match kind {
        ScopeKind::User => None,
        ScopeKind::Workspace => Some(id.unwrap_or(ctx.workspace)),
        ScopeKind::Project => Some(id.or(ctx.project).ok_or_else(|| bad("No active project for a project install."))?),
        ScopeKind::Org => Some(id.or(ctx.org).ok_or_else(|| bad("No active organisation."))?),
        ScopeKind::Public => return Err(bad("Apps cannot be installed with public scope.")),
    };
    Ok(Scope { kind, id })
}

fn scope_rank(s: &Scope) -> u8 {
    match s.kind {
        ScopeKind::Project => 4,
        ScopeKind::Workspace => 3,
        ScopeKind::Org => 2,
        ScopeKind::User => 1,
        ScopeKind::Public => 0,
    }
}

pub fn in_context(app: &InstalledApp, ctx: &Context) -> bool {
    scope_in_context(&app.scope, ctx)
}

/// Whether `scope` applies in `ctx` (the rule [`in_context`] uses for an install, also used for policy rule scopes).
pub fn scope_in_context(scope: &Scope, ctx: &Context) -> bool {
    match scope.kind {
        ScopeKind::User => true,
        ScopeKind::Workspace => scope.id.as_deref() == Some(ctx.workspace.as_str()),
        ScopeKind::Project => ctx.project.is_some() && scope.id == ctx.project,
        ScopeKind::Org => ctx.org.is_some() && scope.id == ctx.org,
        ScopeKind::Public => false,
    }
}

/// The order of installs of one app id: enabled first, then (for an id in Mini's namespace) the copy that came from Mini over any
/// other copy, then the more specific scope. A portal or organisation copy of a `dev.mini.*` id can therefore never win over the
/// first-party install, whatever its scope; such a copy is refused at install and disabled at startup (see `check_namespace`).
fn run_rank(a: &InstalledApp) -> (bool, bool, u8) {
    run_rank_as(a, a.enabled)
}

/// [`run_rank`] of `a` with `enabled` in place of its stored flag (the flag [`guarded`] would give it).
fn run_rank_as(a: &InstalledApp, enabled: bool) -> (bool, bool, u8) {
    (enabled, !mini_contract::namespace::id_is_reserved(&a.id) || is_first_party(a), scope_rank(&a.scope))
}

/// The rule of [`visible_apps`] over borrowed installs: for each app id visible in `ctx` (first-seen order), the index in `all`
/// of the install that runs and its enabled flag after [`guarded`]. Nothing is cloned, so a per-call lookup that needs one
/// app (`dispatch::find_action`) copies only that one.
pub(crate) fn visible_indices(all: &[InstalledApp], ctx: &Context) -> Vec<(usize, bool)> {
    let mut out: Vec<(usize, bool)> = Vec::with_capacity(all.len());
    for (i, raw) in all.iter().enumerate() {
        if !in_context(raw, ctx) {
            continue;
        }
        let enabled = raw.enabled && !violates_namespace(raw);
        if let Some(slot) = out.iter_mut().find(|(j, _)| all[*j].id == raw.id) {
            if run_rank_as(raw, enabled) > run_rank_as(&all[slot.0], slot.1) {
                *slot = (i, enabled);
            }
        } else {
            out.push((i, enabled));
        }
    }
    // Compatibility limits execution, not selection. Never silently open another install's data in its place.
    for (i, enabled) in &mut out {
        *enabled &= host_compatible(&all[*i]);
    }
    out
}

/// The installs the scope-winner rule may look at: an install that breaks the namespace rule counts as switched off, whatever its
/// stored flag says (the startup pass has normally disabled it already).
fn guarded(mut a: InstalledApp) -> InstalledApp {
    if violates_namespace(&a) {
        a.enabled = false;
    }
    a
}

pub(crate) fn host_compatible(app: &InstalledApp) -> bool {
    check_host_range(&app.manifest, env!("CARGO_PKG_VERSION")).is_ok()
}

fn runtime_guard(mut app: InstalledApp) -> InstalledApp {
    app.enabled &= host_compatible(&app);
    app
}

/// Apps visible in a context = user ∪ workspace ∪ project ∪ org(required). One entry per app id: the enabled install of the
/// most specific scope wins. Includes disabled apps (callers filter).
pub fn visible_apps(state: &HostState, ctx: &Context) -> MiniResult<Vec<InstalledApp>> {
    let all = state.cached_apps()?;
    Ok(visible_indices(&all, ctx)
        .into_iter()
        .map(|(i, enabled)| {
            let mut app = all[i].clone();
            app.enabled = enabled;
            app
        })
        .collect())
}

/// Every install of the apps visible in `ctx`, grouped by app id (the order of `visible_apps`), most specific scope first.
/// The first install of each group is the one that runs here (see `visible_apps`).
pub fn visible_installs(state: &HostState, ctx: &Context) -> MiniResult<Vec<(String, Vec<InstalledApp>)>> {
    let all = state.cached_apps()?;
    let mut groups: Vec<(String, Vec<InstalledApp>)> = Vec::with_capacity(all.len());
    for raw in all.iter() {
        if !in_context(raw, ctx) {
            continue;
        }
        let app = guarded(raw.clone());
        match groups.iter_mut().find(|(id, _)| *id == app.id) {
            Some((_, v)) => v.push(app),
            None => groups.push((app.id.clone(), vec![app])),
        }
    }
    for (_, v) in groups.iter_mut() {
        v.sort_by_key(|a| std::cmp::Reverse(run_rank(a)));
    }
    Ok(groups)
}

/// `GET /api/v1/apps`: one row per app id (the install that runs in this context), plus `installs`, one entry per
/// install scope in this context (`scope`, `version`, `enabled`, `required`, `source`, `active`). Uninstalling or
/// disabling one scope never touches another.
pub fn list_json(state: &HostState, ctx: &Context) -> MiniResult<Vec<Value>> {
    list_json_view(state, ctx, ManifestView::Full)
}

/// [`list_json`] with each row's manifest in `view` (the rest of every row is the same).
pub fn list_json_view(state: &HostState, ctx: &Context, view: ManifestView) -> MiniResult<Vec<Value>> {
    let mut rows: Vec<Value> = visible_installs(state, ctx)?
        .into_iter()
        .map(|(_, installs)| {
            let mut v = app_json_view(&runtime_guard(installs[0].clone()), view);
            v["installs"] = Value::Array(
                installs
                    .iter()
                    .enumerate()
                    .map(|(i, a)| json!({ "scope": a.scope, "version": a.version, "enabled": a.enabled && host_compatible(a), "required": a.required, "source": a.source, "firstParty": is_first_party(a), "active": i == 0 }))
                    .collect(),
            );
            // A Library notice for every install of this id that was turned off for breaking the namespace rule (even when another
            // install of the id runs): `[{scope, version, source, kind, message}]`.
            let notices: Vec<Value> = installs
                .iter()
                .enumerate()
                .flat_map(|(i, a)| {
                    let host = check_host_range(&a.manifest, env!("CARGO_PKG_VERSION")).err().map(|e| json!({
                        "kind": "host_range", "source": a.source, "keepSlot": i == 0 && a.enabled,
                        "message": format!("{} Your app and its data are kept.", e.message)
                    }));
                    [namespace_notice(a), host].into_iter().flatten().map(move |mut n| {
                        n["scope"] = json!(a.scope);
                        n["version"] = json!(a.version);
                        n
                    })
                })
                .collect();
            if !notices.is_empty() {
                v["notices"] = Value::Array(notices);
            }
            v
        })
        .collect();
    crate::app_look::tell(state, &mut rows);
    Ok(rows)
}

/// `GET /api/v1/apps` for an app, which may only see which apps are here: each row of [`list_json`] without its
/// manifest and where it came from.
pub fn overview_rows(state: &HostState, ctx: &Context) -> MiniResult<Vec<Value>> {
    let mark = crate::app_look::marks(state);
    Ok(visible_installs(state, ctx)?
        .into_iter()
        .map(|(_, installs)| runtime_guard(installs[0].clone()))
        .map(|a| json!({ "id": a.id, "name": a.manifest.name, "version": a.version, "icon": format!("{}{}", icon_url(&a.id), mark(&a)), "kind": a.manifest.effective_kind(), "enabled": a.enabled, "required": a.required }))
        .collect())
}

pub fn visible_app_arc(state: &HostState, ctx: &Context, id: &str) -> MiniResult<Option<Arc<InstalledApp>>> {
    let rev = state.store.app_revision();
    if let Ok(g) = state.caches.visible_apps.read() {
        if g.0 == rev {
            let lookup = crate::state::VisibleAppLookup(id, &ctx.workspace, ctx.project.as_deref(), ctx.org.as_deref());
            if let Some(hit) = g.1.get(&lookup as &dyn crate::state::VisibleAppKeyRef) {
                return Ok(hit.clone());
            }
        }
    }
    let computed = visible_app_uncached(state, ctx, id)?.map(Arc::new);
    if let Ok(mut g) = state.caches.visible_apps.write() {
        if g.0 != rev || g.1.len() > 2048 {
            g.0 = rev;
            g.1.clear();
        }
        let key = crate::state::VisibleAppKey {
            id: id.into(),
            workspace: ctx.workspace.as_str().into(),
            project: ctx.project.as_deref().map(Into::into),
            org: ctx.org.as_deref().map(Into::into),
        };
        g.1.insert(key, computed.clone());
    }
    Ok(computed)
}

fn visible_app_uncached(state: &HostState, ctx: &Context, id: &str) -> MiniResult<Option<InstalledApp>> {
    let all = state.cached_apps()?;
    let mut best: Option<(&InstalledApp, bool)> = None;
    for raw in all.iter() {
        if raw.id != id || !in_context(raw, ctx) {
            continue;
        }
        let enabled = raw.enabled && !violates_namespace(raw);
        match best {
            Some((existing, existing_enabled)) if run_rank_as(raw, enabled) > run_rank_as(existing, existing_enabled) => {
                best = Some((raw, enabled));
            }
            None => best = Some((raw, enabled)),
            _ => {}
        }
    }
    Ok(best.map(|(raw, enabled)| {
        let mut app = raw.clone();
        app.enabled = enabled;
        runtime_guard(app)
    }))
}

pub fn visible_app(state: &HostState, ctx: &Context, id: &str) -> MiniResult<Option<InstalledApp>> {
    Ok(visible_app_arc(state, ctx, id)?.map(|a| (*a).clone()))
}

/// The install of `id` most relevant now: visible in the current context, else any install (zero-clone `Arc` when cached).
pub fn find_app_arc(state: &HostState, id: &str) -> MiniResult<Option<Arc<InstalledApp>>> {
    let ctx = state.current_context()?;
    if let Some(app) = visible_app_arc(state, &ctx, id)? {
        return Ok(Some(app));
    }
    let all = state.cached_apps()?;
    let fallback = all.iter().find(|raw| raw.id == id);
    Ok(fallback.cloned().map(guarded).map(runtime_guard).map(Arc::new))
}

/// The install of `id` most relevant now: visible in the current context, else any install.
pub fn find_app(state: &HostState, id: &str) -> MiniResult<Option<InstalledApp>> {
    Ok(find_app_arc(state, id)?.map(|a| (*a).clone()))
}

/// Log each action `preview` that reading the manifest dropped (CONTRACT § 3 "Action previews"): a bad hint never fails an
/// install, but the developer can see why ⌘K shows no preview for that action.
fn warn_dropped_previews(raw: &[u8], manifest: &Manifest) {
    let Ok(v) = serde_json::from_slice::<Value>(raw) else { return };
    for a in v.get("actions").and_then(Value::as_array).into_iter().flatten() {
        let Some(preview) = a.get("preview") else { continue };
        let id = a.get("id").and_then(Value::as_str).unwrap_or_default();
        if manifest.actions.iter().any(|d| d.id == id && d.preview.is_some()) {
            continue;
        }
        if let Err(why) = mini_contract::action_preview::check_action_preview(preview, a.get("input")) {
            tracing::warn!(app = %manifest.id, action = %id, error = %why, "the action's preview is ignored");
        }
    }
}

pub fn app_json(app: &InstalledApp) -> Value {
    app_json_view(app, ManifestView::Full)
}

/// How much of the manifest an app row carries. `Slim` (opt-in: `GET /apps?view=slim`, `GET /bootstrap?apps=slim`) is
/// the allowlist in [`slim::SlimManifest`], and the row says `"manifestView": "slim"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ManifestView {
    Full,
    Slim,
}

/// A manifest as an app row carries it in `view`.
pub fn manifest_json(m: &mini_contract::Manifest, view: ManifestView) -> Value {
    match view {
        ManifestView::Full => json!(m),
        ManifestView::Slim => json!(slim::SlimManifest::new(m)),
    }
}

/// The slim manifest: only what the shell reads from its `apps` list, borrowed from the full one. Each kept field
/// serialises as in `Manifest` (same name, same skip rule). Dropped:
/// - manifest: `schema settings orgSettings roles minHost maxHost dataVersion engine skills retention extends contributes webExtension background`
/// - each action: `description output card`, and `input` keeps only `required` (the whole of `input` is left out when it has none);
///   `preview` stays, already checked against the full `input`
/// - each capability: `reason` (its id, `privacy` and other constraints stay)
///
/// The shell reads the rest lazily: `GET /apps/{id}` (settings, the full manifest) and `GET /actions` (input schemas).
mod slim {
    use mini_contract::{
        ActionDef, ActionPreview, CapabilityRequest, Consume, Entry, Handler, IntentDef, IntroBlock, LauncherBlock, Manifest, PackBlock, Provide, Publisher, SideEffect, SurfaceDef, TopbarBlock, ViewDef, WidgetDef,
    };
    use serde::Serialize;
    use serde_json::{Map, Value};

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub(super) struct SlimManifest<'a> {
        id: &'a str,
        name: &'a str,
        version: &'a str,
        publisher: &'a Publisher,
        description: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        icon: Option<&'a String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        icon_layers: Option<&'a Vec<String>>,
        category: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        audience: Option<&'a String>,
        entry: &'a Entry,
        views: &'a [ViewDef],
        actions: Vec<SlimAction<'a>>,
        capabilities: Vec<SlimCapability<'a>>,
        #[serde(skip_serializing_if = "<[_]>::is_empty")]
        widgets: &'a [WidgetDef],
        #[serde(skip_serializing_if = "<[_]>::is_empty")]
        intents: &'a [IntentDef],
        #[serde(skip_serializing_if = "<[_]>::is_empty")]
        provides: &'a [Provide],
        #[serde(skip_serializing_if = "<[_]>::is_empty")]
        consumes: &'a [Consume],
        #[serde(skip_serializing_if = "Option::is_none")]
        kind: Option<&'a String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        pack: Option<&'a PackBlock>,
        #[serde(skip_serializing_if = "<[_]>::is_empty")]
        surfaces: &'a [SurfaceDef],
        #[serde(skip_serializing_if = "Option::is_none")]
        topbar: Option<&'a TopbarBlock>,
        #[serde(skip_serializing_if = "Option::is_none")]
        launcher: Option<&'a LauncherBlock>,
        #[serde(skip_serializing_if = "Option::is_none")]
        intro: Option<&'a IntroBlock>,
        #[serde(skip_serializing_if = "Option::is_none")]
        extension_points: Option<&'a Value>,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        needs_computer: bool,
        #[serde(skip_serializing_if = "<[_]>::is_empty")]
        requires: &'a [String],
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct SlimAction<'a> {
        id: &'a str,
        title: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        input: Option<SlimInput<'a>>,
        side_effect: &'a SideEffect,
        handler: &'a Handler,
        #[serde(skip_serializing_if = "Option::is_none")]
        timeout_ms: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        view: Option<&'a String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        reads: Option<&'a String>,
        /// Already checked against the full `input` when the manifest was read (CONTRACT § 3 "Action previews").
        #[serde(skip_serializing_if = "Option::is_none")]
        preview: Option<&'a ActionPreview>,
    }

    #[derive(Serialize)]
    struct SlimInput<'a> {
        required: &'a Value,
    }

    #[derive(Serialize)]
    struct SlimCapability<'a> {
        id: &'a str,
        #[serde(flatten)]
        constraints: &'a Map<String, Value>,
    }

    impl<'a> SlimManifest<'a> {
        pub(super) fn new(m: &'a Manifest) -> Self {
            let action = |a: &'a ActionDef| SlimAction {
                id: &a.id,
                title: &a.title,
                input: a.input.get("required").map(|required| SlimInput { required }),
                side_effect: &a.side_effect,
                handler: &a.handler,
                timeout_ms: a.timeout_ms,
                view: a.view.as_ref(),
                reads: a.reads.as_ref(),
                preview: a.preview.as_ref(),
            };
            let capability = |c: &'a CapabilityRequest| SlimCapability { id: &c.id, constraints: &c.constraints };
            SlimManifest {
                id: &m.id,
                name: &m.name,
                version: &m.version,
                publisher: &m.publisher,
                description: &m.description,
                icon: m.icon.as_ref(),
                icon_layers: m.icon_layers.as_ref(),
                category: &m.category,
                audience: m.audience.as_ref(),
                entry: &m.entry,
                views: &m.views,
                actions: m.actions.iter().map(action).collect(),
                capabilities: m.capabilities.iter().map(capability).collect(),
                widgets: &m.widgets,
                intents: &m.intents,
                provides: &m.provides,
                consumes: &m.consumes,
                kind: m.kind.as_ref(),
                pack: m.pack.as_ref(),
                surfaces: &m.surfaces,
                topbar: m.topbar.as_ref(),
                launcher: m.launcher.as_ref(),
                intro: m.intro.as_ref(),
                extension_points: m.extension_points.as_ref(),
                needs_computer: m.needs_computer,
                requires: &m.requires,
            }
        }
    }
}

fn icon_url(id: &str) -> String {
    format!("/api/v1/apps/{id}/icon")
}

/// Editable Builder source bundled inside a shared `.minipkg` (`apps/builder/src/core/sourceParcel.ts`).
pub const BUILDER_SOURCE_FILE: &str = "builder-source.json";
pub const BUILDER_SOURCE_FORMAT: &str = "mini.builder.source";
pub const MAX_BUILDER_SOURCE_BYTES: u64 = 256 * 1024;

/// True when the unpacked app package carries a valid-sized regular `builder-source.json` file (never a symlink).
pub fn has_builder_source(app: &InstalledApp) -> bool {
    let path = app.dir.join(BUILDER_SOURCE_FILE);
    std::fs::symlink_metadata(&path)
        .map(|m| m.file_type().is_file() && m.len() > 0 && m.len() <= MAX_BUILDER_SOURCE_BYTES)
        .unwrap_or(false)
}

/// The tour an app made in Builder has for someone new to it, a file beside its page (`apps/builder/src/core/app/tour.ts`).
const TOUR_FILE: &str = "ui/tour.js";

/// True when Mini can offer "Show me around" for this app.
pub fn has_tour(app: &InstalledApp) -> bool {
    has_builder_source(app) && std::fs::symlink_metadata(app.dir.join(TOUR_FILE)).is_ok_and(|m| m.file_type().is_file())
}

/// Read and validate `builder-source.json` from an installed app's unpacked folder.
/// Refuses symlinks, path escapes, oversized payloads, and malformed envelopes.
pub fn read_builder_source(app: &InstalledApp) -> MiniResult<Value> {
    let path = app.dir.join(BUILDER_SOURCE_FILE);
    let meta = std::fs::symlink_metadata(&path)
        .map_err(|_| MiniError::not_found("This app does not include editable Builder source."))?;
    if !meta.file_type().is_file() {
        return Err(MiniError::forbidden("Refusing to read non-regular source file."));
    }
    if meta.len() > MAX_BUILDER_SOURCE_BYTES {
        return Err(MiniError::invalid("App source exceeds the 256 KiB limit."));
    }
    let root = std::fs::canonicalize(&app.dir)
        .map_err(|e| MiniError::internal(format!("Could not inspect app folder: {e}")))?;
    let canon = std::fs::canonicalize(&path)
        .map_err(|e| MiniError::internal(format!("Could not inspect app source: {e}")))?;
    if !canon.starts_with(&root) {
        return Err(MiniError::forbidden("Refusing to read source file outside the app folder."));
    }
    let bytes = std::fs::read(&canon)
        .map_err(|e| MiniError::internal(format!("Could not read app source: {e}")))?;
    checked_builder_source(&bytes)
}

/// The same page out of a package that is not installed: looked at in the archive in memory, so nothing is unpacked, kept or run.
/// The package goes through every check that an install does first.
pub fn builder_source_in(bytes: Vec<u8>) -> MiniResult<Value> {
    let pkg = parse_package(bytes)?;
    let mut zip = zip::ZipArchive::new(Cursor::new(&pkg.bytes)).map_err(|e| MiniError::invalid(format!("Not a valid .minipkg archive: {e}")))?;
    let file = zip.by_name(BUILDER_SOURCE_FILE).map_err(|_| MiniError::not_found("This app has no page to try before it is added."))?;
    let mut raw = Vec::new();
    file.take(MAX_BUILDER_SOURCE_BYTES + 1).read_to_end(&mut raw).map_err(|e| MiniError::invalid(format!("This app's page can't be read: {e}")))?;
    checked_builder_source(&raw)
}

fn checked_builder_source(bytes: &[u8]) -> MiniResult<Value> {
    if bytes.len() as u64 > MAX_BUILDER_SOURCE_BYTES {
        return Err(MiniError::invalid("App source exceeds the 256 KiB limit."));
    }
    let v: Value = serde_json::from_slice(bytes)
        .map_err(|_| MiniError::invalid("App source is not valid JSON."))?;
    let format_ok = v.get("format").and_then(Value::as_str) == Some(BUILDER_SOURCE_FORMAT);
    let version_ok = v.get("version").and_then(Value::as_u64) == Some(1);
    let html_ok = v.get("html").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty());
    if !format_ok || !version_ok || !html_ok {
        return Err(MiniError::invalid("App source has an unsupported format."));
    }
    Ok(v)
}

/// The largest page read for [`builder_team_key`]: Builder keeps an app's own page under 96 KiB, and puts Mini's kit in front of it.
const MAX_BUILDER_PAGE_BYTES: u64 = 8 * 1024 * 1024;

/// What the shared records of an app made in Builder are kept under. The package has it in the options its boot script starts with
/// (`apps/builder/src/core/package.ts`), before anything of the app's own. Whoever goes on making the app needs the same one: under
/// another, people would find their shared records gone. `None` for an app without shared records.
pub fn builder_team_key(app: &InstalledApp) -> Option<String> {
    let page = app.dir.join("ui/index.html");
    let meta = std::fs::symlink_metadata(&page).ok()?;
    if !meta.file_type().is_file() || meta.len() > MAX_BUILDER_PAGE_BYTES {
        return None;
    }
    let root = std::fs::canonicalize(&app.dir).ok()?;
    let page = std::fs::canonicalize(&page).ok()?;
    if !page.starts_with(&root) {
        return None;
    }
    team_key_in(&std::fs::read_to_string(page).ok()?)
}
fn team_key_in(page: &str) -> Option<String> {
    let at = [",{\"kv\":true,\"notify\":", ",{\"kv\":false,\"notify\":"].iter().filter_map(|start| page.find(start)).min()?;
    let options = serde_json::Deserializer::from_str(&page[at + 1..]).into_iter::<Value>().next()?.ok()?;
    let key = options.get("team")?.as_str()?;
    let plain = (2..=16).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    plain.then(|| key.to_string())
}

/// [`app_json`] with the manifest in `view`.
pub fn app_json_view(app: &InstalledApp, view: ManifestView) -> Value {
    let mut v = json!({
        "id": app.id,
        "version": app.version,
        "name": app.manifest.name,
        "icon": icon_url(&app.id),
        "iconLayers": icon_layer_count(&app.manifest),
        "kind": app.manifest.effective_kind(),
        "manifest": manifest_json(&app.manifest, view),
        "scope": app.scope,
        "enabled": app.enabled,
        "required": app.required,
        "source": app.source,
        // Where it came from decides this, never what the manifest says about its publisher.
        "firstParty": is_first_party(app),
        "sha256": app.sha256,
        "installedAt": app.installed_at,
    });
    if has_builder_source(app) {
        v["customisable"] = json!(true);
    }
    if has_tour(app) {
        v["tour"] = json!(true);
    }
    if view == ManifestView::Slim {
        v["manifestView"] = json!("slim");
    }
    v
}

/// What an action of one of Mini's own apps is called, installed or not: the bundled catalogue's titles, read once.
pub(crate) fn bundled_action_name(id: &str) -> Option<mini_contract::invoke_scope::ActionName> {
    type Names = std::collections::HashMap<String, (std::sync::Arc<str>, String)>;
    static NAMES: std::sync::OnceLock<Names> = std::sync::OnceLock::new();
    let names = NAMES.get_or_init(|| {
        parse_local_catalog()
            .into_iter()
            .flat_map(|p| {
                let app: std::sync::Arc<str> = p.manifest.name.as_str().into();
                p.manifest.actions.into_iter().map(move |a| (a.id, (app.clone(), a.title)))
            })
            .collect()
    });
    names.get(id).map(|(app, title)| mini_contract::invoke_scope::ActionName { app: app.to_string(), title: title.clone() })
}

/// The names of the actions `c` lists, for the shell's own sentence (`actionNames`: id to `{app, title}`). `None` for every
/// other capability. An action of an app that is not in the bundled catalogue is left out; the shell knows the installed ones.
pub(crate) fn action_names(c: &mini_contract::CapabilityRequest) -> Option<Value> {
    if c.id != "actions.invoke" {
        return None;
    }
    let list = c.constraints.get(mini_contract::invoke_scope::KEY)?.as_array()?;
    let named: serde_json::Map<String, Value> = list
        .iter()
        .filter_map(Value::as_str)
        .filter_map(|id| bundled_action_name(id).map(|n| (id.to_string(), json!({ "app": n.app, "title": n.title }))))
        .collect();
    (!named.is_empty()).then_some(Value::Object(named))
}

pub(crate) fn capability_label(c: &mini_contract::CapabilityRequest) -> String {
    let as_agent = c.constraints.get("as").and_then(|v| v.as_str()) == Some("agent");
    match c.id.as_str() {
        "actions.invoke" if as_agent => "Can act as your agent".into(),
        "actions.invoke" if c.constraints.contains_key(mini_contract::invoke_scope::KEY) => {
            mini_contract::invoke_scope::review_label(&c.constraints, bundled_action_name).unwrap_or_else(|| "Can use actions of other apps".into())
        }
        "actions.invoke" => "Can use actions of other apps".into(),
        id if id == mini_contract::topbar_activities::CONSENT_ID => mini_contract::topbar_activities::CONSENT_LABEL.into(),
        "storage.kv" => "Keep its own data".into(),
        "storage.person" => "Keep notes that follow you into every workspace (never shared with an organisation)".into(),
        "host.fs" => {
            let mode = c.constraints.get("mode").and_then(|v| v.as_str()).unwrap_or("r");
            let roots = c.constraints.get("roots").map(|v| v.to_string()).unwrap_or_else(|| "[]".into());
            format!("{} files in {roots}", if mode == "rw" { "Read and change" } else { "Read" })
        }
        "host.git" => {
            let mode = c.constraints.get("mode").and_then(|v| v.as_str()).unwrap_or("r");
            let roots = c.constraints.get("roots").map(|v| v.to_string()).unwrap_or_else(|| "[]".into());
            // The same words as the shell's install review (ui/shell/src/pages/common/capabilities.ts).
            if mode == "rw" {
                format!("See and change (stage, commit, worktrees, fetch and push) git repositories in {roots}")
            } else {
                format!("See (status, diffs, history) git repositories in {roots}")
            }
        }
        "host.pty" => "Open terminals on this computer".into(),
        "host.process" => "Run programs on this computer".into(),
        "host.service" => {
            let cmds = c.constraints.get("commands").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", ")).filter(|s| !s.is_empty());
            if c.constraints.get("confined").and_then(|v| v.as_bool()) == Some(true) {
                return format!("Run its own program in the background with {}. It can use only this app's own files and data, and cannot reach the internet", cmds.unwrap_or_default());
            }
            match cmds {
                Some(cmds) => format!("Run helper programs in the background: {cmds}"),
                None => "Run helper programs in the background".into(),
            }
        }
        "net.fetch" => {
            let hosts = c.constraints.get("hosts").map(|v| v.to_string()).unwrap_or_else(|| "the internet".into());
            // `*.com` reads like one site and is every site under .com, so it is said in words too.
            let wide = mini_contract::host_range::wide_words(&c.constraints);
            let hosts = if wide.is_empty() { hosts } else { format!("{hosts} ({})", wide.join(" and ")) };
            if c.constraints.get("askLocal").and_then(|v| v.as_bool()) == Some(true) {
                format!("Connect to {hosts} and, if you say yes each time, addresses on your own network")
            } else {
                format!("Connect to {hosts}")
            }
        }
        "host.webview" => "Show web pages".into(),
        "host.metrics" if c.constraints.get("manage").and_then(|v| v.as_bool()) == Some(true) => {
            "See how much memory, processor and disk space Mini itself uses (never other programs), open the folder of its caches and clear the ones it can rebuild".into()
        }
        "host.metrics" => "See how much memory, processor and disk space Mini itself uses (never other programs)".into(),
        "system.read" => crate::sysread::review_label(&c.constraints),
        "host.desktop" => crate::desktop_gate::review_label(&c.constraints),
        "vault" => "Ask you each time before it fills or lists your saved passwords and keys, or generates verification codes".into(),
        "model" => "Use your AI models".into(),
        "condense" => "Shorten or translate text it shows you with your AI model, for display only (it cannot ask the model anything else)".into(),
        "notify" => "Show notifications".into(),
        "web.pdf" => "Save a PDF you choose, from a public web address or your Downloads, into the PDFs folder of your workspace".into(),
        "speech" => "Download speech models to this computer when you ask, and remove them".into(),
        "portal.api" => "Act on your organisation's portal".into(),
        "collab.messages" => "Read and send your team chats, mentions and mail as you".into(),
        "channels.read" => "See which chat channels are connected".into(),
        "channels.send" => "Send you messages through your connected chat channels".into(),
        "skills.write" => "Save and change skills in your skills folder after you approve it".into(),
        "shell.launcher" => "Arrange your command bar and add commands to it. You are asked before one first runs".into(),
        "shell.settings" => "Change how Mini looks, where it opens and Do Not Disturb. Mini's own apps only".into(),
        "shell.views" => "Open other apps and hand them what to do (for example, ask the Agent)".into(),
        "schedule" => "Run its own actions on a schedule while Mini is open".into(),
        "device.microphone" => "Use your microphone while you talk to it".into(),
        "activity.read" => "Read the activity log".into(),
        "browser.data" => "Read browser history and bookmarks".into(),
        "web.api" => "Call the website APIs you made in the Browser, with your sign-in there: you are asked about each one, and each time before anything is changed".into(),
        "shared.data" => {
            let kinds = mini_contract::shared_data::kinds(&c.constraints).unwrap_or_default();
            if kinds.is_empty() {
                "Read data your other apps offer, set by set: you are asked about each one".into()
            } else {
                // A kind is one word for a machine: "stock-item".
                let kinds: Vec<String> = kinds.iter().map(|k| k.replace('-', " ")).collect();
                format!("See which of your other apps keep records of these kinds, and read them: {}. You are asked about each app", kinds.join(", "))
            }
        }
        "collab.room" => "Read its own team collab rooms in this workspace or project".into(),
        "web.data" => "Read data from websites, source by source: you are asked about each one, and Mini fetches it signed in nowhere".into(),
        "net.listen" => "Answer other programs on this computer, at an address only this computer can reach, while its window is open".into(),
        other => other.into(),
    }
}

/// The install-review line for proactive top-bar alerts (`topbar.alerts`, AK18), when the manifest declares any trigger.
pub(crate) fn alerts_line(m: &Manifest, source: &str) -> Option<Value> {
    use mini_contract::topbar_activities as ta;
    // Mini's own apps need no consent line: what came with Mini is trusted to speak in the top bar.
    (ta::has_triggers(m) && !is_first_party_source(source)).then(|| json!({ "id": ta::CONSENT_ID, "reason": ta::consent_reason(m), "constraints": {}, "label": ta::CONSENT_LABEL, "autoGranted": false, "perUse": false }))
}

/// AK18: does the package declare top-bar alerts that the installed copy (if any) did not declare in the same form?
pub(crate) fn alerts_new_or_changed(prev: Option<&Manifest>, next: &Manifest) -> bool {
    mini_contract::topbar_activities::has_triggers(next) && prev.is_none_or(|p| p.proactive_activities() != next.proactive_activities())
}

/// AK11: does the package declare a background block that the installed copy (if any) did not declare in the same form?
pub(crate) fn background_new_or_changed(prev: Option<&Manifest>, next: &Manifest) -> bool {
    next.background.is_some() && prev.is_none_or(|p| p.background != next.background)
}

/// The permission lines of a manifest as the review and `POST /packages/inspect` show them.
pub fn capability_lines(m: &Manifest, source: &str) -> Vec<Value> {
    let mut caps: Vec<Value> = m
        .capabilities
        .iter()
        .map(|c| {
            let mut line = json!({
                "id": c.id,
                "reason": c.reason,
                "constraints": c.constraints,
                "label": capability_label(c),
                "autoGranted": AUTO_GRANTED.contains(&c.id.as_str()),
                // Accepting it does not allow silent use: each use raises a request (CONTRACT § 3).
                "perUse": c.id == "vault",
            });
            if let Some(names) = action_names(c) {
                line["actionNames"] = names;
            }
            line
        })
        .collect();
    // AK18: proactive alerts are consent-gated; the line is derived from `topbar.activities`, not declared as a capability.
    if let Some(line) = alerts_line(m, source) {
        caps.push(line);
    }
    caps
}

pub fn review_json(r: &PendingReview) -> Value {
    let m = &r.manifest;
    let caps = capability_lines(m, &r.source);
    let mut out = json!({
        "id": r.id,
        "appId": m.id,
        "name": m.name,
        "version": m.version,
        "publisher": m.publisher.name,
        "description": m.description,
        "category": m.category,
        "sha256": r.sha256,
        "scope": r.scope,
        "source": r.source,
        "capabilities": caps,
        "expiresAt": r.created_at + REVIEW_TTL_MS,
    });
    // The icon the package brings, so the person sees the app they are adding: it is not installed, so nothing serves it yet.
    if let Some(icon) = package_icon(r) {
        out["icon"] = json!(icon);
    }
    let downloads: Vec<String> = crate::service_data::downloads(m).iter().filter_map(|r| r.offer()).collect();
    if !downloads.is_empty() {
        out["downloads"] = json!(downloads);
    }
    if m.background.is_some() {
        // AK11: what working in the background means, in plain words (derived from `background`, not a capability).
        let fp = crate::bgwork::first_party_source(m, &r.source);
        out["background"] = json!({ "lines": m.background_review_lines(fp), "needsEnable": !fp, "firstParty": fp });
    }
    if !r.asks_less.is_empty() {
        // Actions an agent would be asked about less than in the installed copy. To read, not to switch: they come with the version.
        out["asksLess"] = json!(r.asks_less);
    }
    if let Some(u) = &r.update {
        // An update: `added` are the permissions the new version asks for that the installed one did not (the shell marks them).
        out["update"] = json!({ "from": u.from, "to": m.version, "added": u.added, "via": u.via });
    }
    if let Some(said) = crate::service_data::cannot_run(m, mini_caps::confine::possible().is_ok()) {
        out["warning"] = json!(said);
    }
    if let Some(prev) = &r.replaces {
        out["replaces"] = prev.clone();
        out["warning"] = json!(format!(
            "This package uses the id {} of an app you already have from {} ({}). Installing it removes that app and all of its data; the new one starts empty.",
            m.id,
            prev["publisher"].as_str().unwrap_or("another publisher"),
            prev["source"].as_str().unwrap_or("another source"),
        ));
    }
    out
}

/// The icon file inside a package under review, as the app's icon address will serve it once it is installed. The page draws it as an
/// image, never as markup. `None` when it is missing, over the size of a layer or not an SVG.
fn package_icon(r: &PendingReview) -> Option<String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(&r.bytes)).ok()?;
    let file = zip.by_name(r.manifest.icon.as_deref().unwrap_or("icon.svg")).ok()?;
    let mut bytes = Vec::new();
    file.take(MAX_ICON_LAYER_BYTES as u64 + 1).read_to_end(&mut bytes).ok()?;
    let svg = icon_layer_text(bytes)?;
    Some(if is_first_party_source(&r.source) { svg } else { crate::icon_tile::tiled(&r.manifest.id, &svg).unwrap_or(svg) })
}

/// Where a package came from, for takeover checks. Sources are identities, not display names: the bundled catalogue and any
/// first-party source are one class (`first-party`); every other source is its own class, so `portal:a` and `portal:b` are
/// different, and a portal is never the same as the bundled catalogue because both list "the same publisher".
fn source_class(source: &str) -> &str {
    if is_first_party_source(source) {
        "first-party"
    } else {
        source
    }
}

/// An install of `manifest.id` from another source (or, as a second guard, another publisher) would take over an existing app
/// (its grants, data and identity). The decision is made on the recorded source of the existing install; the publisher id in the
/// manifest is self-declared, so matching it never makes a package the same app. Returns a description of the install it would replace.
fn takeover_of(state: &HostState, manifest: &Manifest, source: &str) -> MiniResult<Option<Value>> {
    for prev in state.store.apps_by_id(&manifest.id)? {
        let other_source = prev.source != source && source_class(&prev.source) != source_class(source);
        let other_publisher = prev.manifest.publisher.id != manifest.publisher.id;
        if other_source || other_publisher {
            return Ok(Some(json!({
                "appId": prev.id,
                "name": prev.manifest.name,
                "version": prev.version,
                "publisher": prev.manifest.publisher.name,
                "publisherId": prev.manifest.publisher.id,
                "source": prev.source,
                "scope": prev.scope,
                "firstParty": is_first_party(&prev),
            })));
        }
    }
    Ok(None)
}

// ---------------------------------------------------------------- the first-party namespace

/// The single place that says which sources are first party. Today that is the bundled catalogue (`local`) and nothing else.
/// The signed first-party CDN catalogue (docs/design/app-distribution.md, DIST1-DIST3) joins here once its packages verify under
/// Mini's root key; every namespace, scope-winner, takeover, update and notification-default decision asks this function and
/// never looks at `publisher.id`.
pub fn is_first_party_source(source: &str) -> bool {
    source == "local"
}

/// Did this install come from Mini?
pub fn is_first_party(app: &InstalledApp) -> bool {
    #[cfg(all(test, feature = "first-party-release-review"))]
    if app.source == release_activation_fixture::SOURCE {
        // Only the private, cryptographically verified fixture adapter can create this installed record.
        return true;
    }
    is_first_party_source(&app.source)
}

/// The source of a folder linked in developer mode (`mini app` dev flows). It may carry a `dev.mini.*` id but is never first party.
pub const DEV_SOURCE: &str = "dev";

/// Does the manifest claim Mini's namespace (an app id or publisher id under `dev.mini`)?
pub fn claims_first_party_namespace(manifest: &Manifest) -> bool {
    mini_contract::namespace::manifest_claims(manifest)
}

/// An install that has no right to its id: it claims Mini's namespace but did not come from Mini (and is not a developer-mode link).
pub fn violates_namespace(app: &InstalledApp) -> bool {
    claims_first_party_namespace(&app.manifest) && !is_first_party(app) && app.source != DEV_SOURCE
}

fn source_text(source: &str) -> String {
    match source {
        "file" => "a file".into(),
        "dev" => "a development folder".into(),
        s if s.starts_with("portal:") => "a portal".into(),
        s => format!("the source \"{s}\""),
    }
}

/// Refuse a package that claims Mini's namespace (`dev.mini.*` as app id or publisher id) unless it comes from a first-party source.
/// `what` finishes the sentence: "it was not installed" or "it was not used as an update".
fn namespace_refusal(manifest: &Manifest, source: &str, what: &str) -> MiniError {
    let claim = if mini_contract::namespace::id_is_reserved(&manifest.id) { format!("the app id {}", manifest.id) } else { format!("the publisher {}", manifest.publisher.id) };
    MiniError::forbidden(format!(
        "{} claims {claim}, which is reserved for apps that come with Mini. It came from {}, so {what}.",
        manifest.name,
        source_text(source)
    ))
    .with_detail(json!({ "reason": "reserved_namespace", "appId": manifest.id, "publisherId": manifest.publisher.id, "source": source }))
}

/// SHA-256 of every package in the bundled catalogue.
fn bundled_hashes() -> &'static std::collections::HashSet<String> {
    static HASHES: std::sync::OnceLock<std::collections::HashSet<String>> = std::sync::OnceLock::new();
    HASHES.get_or_init(|| {
        let bundled = crate::bundled::bundled();
        (bundled.local_package_ids)().into_iter().filter_map(bundled.local_package).map(|bytes| sha256_hex(&bytes)).collect()
    })
}

/// Is this package byte-for-byte one that is in the bundled catalogue?
pub fn is_bundled_package(sha256: &str) -> bool {
    bundled_hashes().contains(&sha256.to_ascii_lowercase())
}

/// The source a package really has. A file that is identical to a package in the bundled catalogue *is* that package (it is
/// what `mini app install packages/.local/dev.mini.notes.minipkg` and the scripts install), so it counts as `local`. Any other
/// file that claims Mini's namespace is only accepted when the host is in developer mode, and then recorded as `dev`
/// (never first party). Every other source is kept as it is.
fn resolve_source(state: &HostState, pkg: &ParsedPackage, source: &str) -> String {
    if source != "file" {
        return source.into();
    }
    if is_bundled_package(&pkg.sha256) {
        return "local".into();
    }
    if state.dev && claims_first_party_namespace(&pkg.manifest) {
        return DEV_SOURCE.into();
    }
    source.into()
}

/// [`check_namespace`], plus the one developer-mode exception: a `dev` source on a host started with `--dev`.
fn check_namespace_in(state: &HostState, manifest: &Manifest, source: &str, update: bool) -> MiniResult<()> {
    if source == DEV_SOURCE && state.dev {
        return Ok(());
    }
    check_namespace(manifest, source, update)
}

/// The namespace rule at install and update: a package that claims `dev.mini.*` (app id or publisher id) must come from a
/// first-party source ([`is_first_party_source`]). Developer-mode links go through [`dev_link`], which has its own rule.
pub fn check_namespace(manifest: &Manifest, source: &str, update: bool) -> MiniResult<()> {
    if claims_first_party_namespace(manifest) && !is_first_party_source(source) {
        return Err(namespace_refusal(manifest, source, if update { "it was not used as an update" } else { "it was not installed" }));
    }
    Ok(())
}

/// The Library notice for an install that was turned off by the namespace rule (`None` for any other install).
pub fn namespace_notice(app: &InstalledApp) -> Option<Value> {
    violates_namespace(app).then(|| {
        json!({
            "kind": "reserved_namespace",
            "source": app.source,
            "message": format!(
                "{} was turned off. It uses the name {}, which is reserved for apps that come with Mini, but it came from {}. Nothing was deleted: its data is kept, and you can remove it.",
                app.manifest.name,
                if mini_contract::namespace::id_is_reserved(&app.id) { app.id.as_str() } else { app.manifest.publisher.id.as_str() },
                source_text(&app.source)
            ),
        })
    })
}

/// At startup: turn off every install that breaks the namespace rule (installed by an older version, or put in the database by
/// hand). Nothing is deleted. Returns the ids turned off by this pass; the Library shows [`namespace_notice`] for them.
pub fn quarantine_namespace_violations(state: &HostState) -> MiniResult<Vec<String>> {
    let mut off = Vec::new();
    for app in state.store.app_list()? {
        if !violates_namespace(&app) || !app.enabled {
            continue;
        }
        set_enabled(state, &app.id, Some(&app.scope), false)?;
        state.log(
            &Actor::System,
            Some(&app.id),
            "app.namespace.disabled",
            None,
            format!("Turned off {} ({}): it uses a Mini-reserved name but came from {}", app.manifest.name, scope_label(&app.scope), source_text(&app.source)),
            "error",
            json!({ "scope": app.scope, "source": app.source, "publisherId": app.manifest.publisher.id }),
            None,
            None,
        );
        off.push(app.id.clone());
    }
    Ok(off)
}

/// The bundled packages' checksums by id. Every start reads them before the window opens, so the manifests around them, nearly
/// all of the catalogue, are passed over and not built.
#[cfg(not(feature = "bundled-catalog-from-disk"))]
fn bundled_checksums() -> std::collections::HashMap<String, String> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Row {
        package_id: String,
        sha256: String,
    }
    let rows: Vec<Row> = serde_json::from_slice(&crate::bundled::bundled().local_catalog()).unwrap_or_default();
    rows.into_iter().map(|r| (r.package_id, r.sha256)).collect()
}
#[cfg(feature = "bundled-catalog-from-disk")]
fn bundled_checksums() -> std::collections::HashMap<String, String> {
    local_catalog().into_iter().filter_map(|l| Some((l.package_id, l.sha256?))).collect()
}

/// At startup: refresh any installed first-party (`local`) app whose bundled `.minipkg` changed at the same
/// version without adding permissions (for example when Mini ships refreshed icons or UI bundles under the same
/// semver). Preserves scope, enabled/required flags, grants, settings, and KV data.
pub fn refresh_bundled_installs(state: &HostState) -> Vec<String> {
    let Ok(installed) = state.store.app_list() else { return Vec::new() };
    if installed.is_empty() {
        return Vec::new();
    }
    let catalog_sha = bundled_checksums();
    let mut refreshed = Vec::new();
    for prev in installed {
        if !is_first_party(&prev) {
            continue;
        }
        // Fast path: compare against the build-time precomputed catalog SHA-256 without copying or hashing the .minipkg bytes.
        if let Some(expected_sha) = catalog_sha.get(prev.id.as_str()) {
            if prev.sha256.eq_ignore_ascii_case(expected_sha) {
                let marker_ok = std::fs::read_to_string(prev.dir.join(".sha256"))
                    .map(|s| s.trim().eq_ignore_ascii_case(expected_sha))
                    .unwrap_or(false);
                if marker_ok {
                    continue;
                }
            }
        }
        let Ok(bytes) = local_package_bytes(&prev.id) else { continue };
        let bundled_sha = sha256_hex(&bytes);
        let marker_ok = std::fs::read_to_string(prev.dir.join(".sha256"))
            .map(|s| s.trim().eq_ignore_ascii_case(&bundled_sha))
            .unwrap_or(false);
        if prev.sha256.eq_ignore_ascii_case(&bundled_sha) && marker_ok {
            continue;
        }
        if let Some(id) = refresh_one_with_sha(state, prev, bytes, Some(bundled_sha)) {
            refreshed.push(id);
        }
    }
    refreshed
}

/// Refresh one installed first-party app from the bundled `bytes`; `Some(id)` when it was refreshed. Never fails: a copy that
/// cannot be used is left out and the installed one stays.
#[cfg_attr(not(test), allow(dead_code))]
fn refresh_one(state: &HostState, prev: InstalledApp, bytes: Vec<u8>) -> Option<String> {
    refresh_one_with_sha(state, prev, bytes, None)
}

fn refresh_one_with_sha(state: &HostState, prev: InstalledApp, bytes: Vec<u8>, precomputed_sha: Option<String>) -> Option<String> {
    let bundled_sha = precomputed_sha.unwrap_or_else(|| sha256_hex(&bytes));
    let marker_ok = std::fs::read_to_string(prev.dir.join(".sha256"))
        .map(|s| s.trim().eq_ignore_ascii_case(&bundled_sha))
        .unwrap_or(false);
    if prev.sha256.eq_ignore_ascii_case(&bundled_sha) && marker_ok {
        return None;
    }
    let pkg = match parse_package(bytes).and_then(|p| check_host_range(&p.manifest, env!("CARGO_PKG_VERSION")).map(|()| p)) {
        Ok(pkg) => pkg,
        Err(e) => {
            tracing::warn!(app = %prev.id, error = %e.message, "the bundled copy was not refreshed");
            return None;
        }
    };
    if pkg.manifest.version != prev.version || pkg.manifest.publisher.id != prev.manifest.publisher.id {
        return None;
    }
    // The same checks as an update (Task 13): a copy that reads an older shape of data than the data is in cannot open it, and data
    // too large to keep a copy of cannot be moved. The installed copy and its data stay as they are, and startup goes on.
    if let Err(e) = migrate::check_before(state, Some(&prev), &pkg.manifest) {
        tracing::warn!(app = %prev.id, error = %e.message, "the bundled copy was not refreshed");
        if e.detail.as_ref().and_then(|d| d["reason"].as_str()) == Some("data_too_large") {
            crate::updates::record_failure(state, &prev.id, &pkg.manifest.version, &e.message, &prev.version);
        }
        return None;
    }
    if !crate::updates::added_for(&prev, &serde_json::to_value(&pkg.manifest).unwrap_or(Value::Null)).is_empty() {
        return None;
    }
    if check_action_ids(state, &pkg.manifest).is_err() {
        return None;
    }
    let Ok(dir) = unpack(state, &pkg) else { return None };
    let app = InstalledApp {
        id: prev.id.clone(),
        version: pkg.manifest.version.clone(),
        manifest: pkg.manifest.into(),
        scope: prev.scope.clone(),
        enabled: prev.enabled,
        required: prev.required,
        source: prev.source.clone(),
        sha256: pkg.sha256,
        installed_at: prev.installed_at,
        dir,
    };
    if crate::updates::start_check(&app).is_err() {
        return None;
    }
    // The same path as an update (Task 13): other writes are held off, the data is copied to the journal, `migrateData` runs,
    // and on any failure the data is put back, the installed copy stays and the update history says why. Startup goes on. The
    // data version is recorded per app id, so when the app is installed in several scopes only the first refresh moves the data;
    // the others find it already in the new shape. Like an update and a rollback, the move starts under the app's lock, so an
    // uninstall that removes the data is never between its check and its removal while the data moves.
    let lock = app_lock(&app.id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let hold = migrate::raises(state, &app.manifest).unwrap_or(false).then(|| migrate::Hold::new(state, &app.id));
    let migration = match &hold {
        Some(hold) => match migrate::run(state, hold, Some(&prev), &app) {
            Ok(m) => m,
            Err(why) => {
                if prev.dir != app.dir {
                    remove_dir_if_unused(state, &app.dir);
                }
                let msg = format!("The bundled copy of {} {} could not move its data to the new version ({why}), so the installed copy stays.", app.manifest.name, app.version);
                crate::updates::record_failure(state, &app.id, &app.version, &msg, &prev.version);
                return None;
            }
        },
        None => None,
    };
    if let Err(e) = state.store.app_upsert(&app) {
        if let Some(m) = &migration {
            if let Err(why) = migrate::restore(state, &app.id, &m.before, m.from) {
                tracing::warn!(app = %app.id, error = %why, "the data of a failed refresh could not be put back");
            }
        }
        tracing::warn!(app = %app.id, error = %e.message, "the bundled copy was not refreshed");
        return None;
    }
    if let Some(m) = &migration {
        migrate::finish(state, &app.id, m.to);
        crate::updates::note_migrated(state, &app, &prev.version, m);
    }
    drop(hold);
    if prev.dir != app.dir {
        remove_dir_if_unused(state, &prev.dir);
    }
    Some(app.id)
}

/// A catalogue entry of a portal (or any other non-first-party source) may not claim Mini's namespace: it is left out of the
/// merged catalogue, so it is never offered as an install or as an update to a first-party app.
pub fn catalog_entry_allowed(entry: &Value) -> bool {
    if is_first_party_source(entry["source"].as_str().unwrap_or_default()) {
        return true;
    }
    let m = &entry["manifest"];
    ![entry["packageId"].as_str(), m["id"].as_str()].into_iter().flatten().any(mini_contract::namespace::id_is_reserved)
        && !m["publisher"]["id"].as_str().is_some_and(mini_contract::namespace::publisher_is_reserved)
}

/// Action ids are global: refuse a package that declares one another installed app declares.
pub(crate) fn check_action_ids(state: &HostState, manifest: &Manifest) -> MiniResult<()> {
    for other in state.cached_apps()?.iter() {
        if other.id == manifest.id {
            continue;
        }
        if let Some(a) = manifest.actions.iter().find(|a| other.manifest.action(&a.id).is_some()) {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                format!("{} declares the action {}, which {} already provides.", manifest.name, a.id, other.manifest.name),
            )
            .with_detail(json!({ "reason": "action_id_taken", "action": a.id, "appId": other.id })));
        }
    }
    Ok(())
}

pub enum InstallOutcome {
    Installed(Box<InstalledApp>),
    Review(Value),
}

/// Start an install: installs directly if no capability needs confirmation, else stores a review.
pub fn begin_install(
    state: &HostState,
    bytes: Vec<u8>,
    scope: Scope,
    source: &str,
    required: bool,
    auto_accept: bool,
) -> MiniResult<InstallOutcome> {
    begin_install_with(state, bytes, scope, source, required, auto_accept, false)
}

/// `replace`: the person asked to replace an existing app with the same id from another publisher
/// or source. Without it such an install is refused; with it the install always goes through a
/// review that says so, and confirming it removes the old app and its data first.
pub fn begin_install_with(
    state: &HostState,
    bytes: Vec<u8>,
    scope: Scope,
    source: &str,
    required: bool,
    auto_accept: bool,
    replace: bool,
) -> MiniResult<InstallOutcome> {
    begin_install_with_options(state, bytes, scope, source, required, auto_accept, InstallOptions { replace, ..Default::default() })
}

#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallOptions {
    #[serde(default)]
    pub replace: bool,
    #[serde(default)]
    pub trust_first_party: bool,
}

/// Start an install with an explicit opt-in for bundled catalogue packages.
pub fn begin_install_with_options(
    state: &HostState,
    bytes: Vec<u8>,
    scope: Scope,
    source: &str,
    required: bool,
    auto_accept: bool,
    options: InstallOptions,
) -> MiniResult<InstallOutcome> {
    let (pkg, raw) = parse_package_manifest(bytes)?;
    check_host_range(&pkg.manifest, env!("CARGO_PKG_VERSION"))?;
    let trusted_bundle = options.trust_first_party && source == "local" && is_bundled_package(&pkg.sha256);
    let source = &resolve_source(state, &pkg, source);
    check_manifest_fields(&raw, source)?;
    check_namespace_in(state, &pkg.manifest, source, false)?;
    check_action_ids(state, &pkg.manifest)?;
    let replaces = takeover_of(state, &pkg.manifest, source)?;
    if let (Some(prev), false) = (&replaces, options.replace) {
        return Err(MiniError::new(
            ErrorCode::Conflict,
            format!(
                "You already have an app with the id {} from {} ({}). This package comes from someone else, so it was not installed.",
                pkg.manifest.id,
                prev["publisher"].as_str().unwrap_or("another publisher"),
                prev["source"].as_str().unwrap_or("another source"),
            ),
        )
        .with_detail(json!({ "reason": "app_id_taken", "existing": prev })));
    }
    // AK11 / AK18: a third-party package whose background work or top-bar alerts are NEW or CHANGED compared with the copy in this scope
    // is shown to the person first (a background block still does nothing until turned on). An unchanged reinstall keeps the answer
    // already given, so it is not asked again. Mini's own apps (a first-party source) are trusted and never asked (D23.1).
    let same_scope = state.store.app_get(&pkg.manifest.id, &scope)?;
    let prev_manifest = same_scope.as_ref().map(|a| &*a.manifest);
    let third_party = !is_first_party_source(source);
    // So is one whose actions an agent could run with fewer questions than the copy in this scope.
    let asks_less = prev_manifest.filter(|_| third_party && replaces.is_none()).map(|p| crate::updates::asks_less(p, &pkg.manifest)).unwrap_or_default();
    let force_review = third_party && (background_new_or_changed(prev_manifest, &pkg.manifest) || alerts_new_or_changed(prev_manifest, &pkg.manifest) || !asks_less.is_empty());
    let needs_review = replaces.is_some() || pkg.manifest.capabilities.iter().any(|c| !AUTO_GRANTED.contains(&c.id.as_str())) || force_review;
    if !needs_review || ((auto_accept || (trusted_bundle && crate::bgwork::first_party_source(&pkg.manifest, source))) && replaces.is_none()) {
        let has_alerts = mini_contract::topbar_activities::has_triggers(&pkg.manifest);
        if has_alerts && third_party && !auto_accept {
            // An unchanged reinstall of a third-party app: whatever the person said about its alerts stays said.
            return Ok(InstallOutcome::Installed(Box::new(finish_install_with(state, pkg, scope, source, required, Accepted::Keep, None)?)));
        }
        let mut accepted: Vec<String> = pkg.manifest.capabilities.iter().map(|c| c.id.clone()).collect();
        if has_alerts {
            accepted.push(mini_contract::topbar_activities::CONSENT_ID.into());
        }
        return Ok(InstallOutcome::Installed(Box::new(finish_install(state, pkg, scope, source, required, &accepted)?)));
    }
    let review = PendingReview {
        asks_less,
        replaces,
        id: new_id("rev"),
        bytes: pkg.bytes,
        manifest: pkg.manifest,
        sha256: pkg.sha256,
        scope,
        source: source.into(),
        required,
        created_at: now_ms(),
        update: None,
        portal_update: None,
    };
    Ok(InstallOutcome::Review(store_review(state, review)))
}

/// Keep a review for the person to answer (for an hour) and return its JSON.
pub(crate) fn store_review(state: &HostState, review: PendingReview) -> Value {
    let json = review_json(&review);
    let mut reviews = state.reviews.lock().unwrap();
    let now = now_ms();
    reviews.retain(|_, r| now - r.created_at < REVIEW_TTL_MS);
    reviews.insert(review.id.clone(), review);
    json
}

#[cfg(test)]
pub fn confirm_install(state: &HostState, review_id: &str, accepted: &[String]) -> MiniResult<InstalledApp> {
    let review = take_install_review(state, review_id)?;
    confirm_review(state, review, accepted)
}

pub(crate) fn take_install_review(state: &HostState, review_id: &str) -> MiniResult<PendingReview> {
    let review = state
        .reviews
        .lock()
        .unwrap()
        .remove(review_id)
        .ok_or_else(|| MiniError::not_found("This install review expired. Start the install again."))?;
    if now_ms() - review.created_at > REVIEW_TTL_MS {
        return Err(MiniError::new(ErrorCode::RequestExpired, "This install review expired. Start the install again."));
    }
    Ok(review)
}

pub(crate) fn confirm_review(state: &HostState, review: PendingReview, accepted: &[String]) -> MiniResult<InstalledApp> {
    if now_ms() - review.created_at > REVIEW_TTL_MS {
        return Err(MiniError::new(ErrorCode::RequestExpired, "This install review expired. Start the install again."));
    }
    let pkg = ParsedPackage { manifest: review.manifest, sha256: review.sha256, bytes: review.bytes };
    check_action_ids(state, &pkg.manifest)?;
    match (takeover_of(state, &pkg.manifest, &review.source)?, review.replaces.is_some()) {
        (Some(_), true) => {
            // Replacing another publisher's app: nothing of the old one is inherited.
            for prev in state.store.apps_by_id(&pkg.manifest.id)? {
                uninstall(state, &prev.id, &prev.scope, true)?;
            }
            state.store.grants_delete_for_app(&pkg.manifest.id, None)?;
            state.store.tokens_delete_for_app(&pkg.manifest.id)?;
        }
        (Some(_), false) => {
            return Err(MiniError::new(ErrorCode::Conflict, "Another app with this id was installed meanwhile. Start the install again."));
        }
        _ => {}
    }
    if let Some(tracking) = review.portal_update {
        check_namespace_in(state, &pkg.manifest, &review.source, true)?;
        return finish_authorized_install(state, pkg, InstallTarget { scope: review.scope, source: &review.source, required: review.required, accepted: Accepted::Ids(accepted), update: review.update }, |previous| {
            if state.current_context()? != tracking.context
                || !previous.is_some_and(|app| tracking.matches_install(app) && app.source == review.source)
            {
                return Err(crate::updates::stale_portal_review());
            }
            Ok(())
        });
    }
    finish_install_with(state, pkg, review.scope, &review.source, review.required, Accepted::Ids(accepted), review.update)
}

fn finish_install(
    state: &HostState,
    pkg: ParsedPackage,
    scope: Scope,
    source: &str,
    required: bool,
    accepted: &[String],
) -> MiniResult<InstalledApp> {
    finish_install_with(state, pkg, scope, source, required, Accepted::Ids(accepted), None)
}

/// Install an update that adds no permission: what the person decided before stays decided (allowed, denied, asks).
pub(crate) fn finish_update(state: &HostState, pkg: ParsedPackage, scope: Scope, source: &str, required: bool, info: crate::updates::UpdateInfo) -> MiniResult<InstalledApp> {
    finish_install_with(state, pkg, scope, source, required, Accepted::Keep, Some(info))
}

pub(crate) enum Accepted<'a> {
    /// The capability ids the person allowed in the review.
    Ids(&'a [String]),
    /// Carry over the installed version's decisions.
    Keep,
    #[cfg(all(test, feature = "first-party-release-review"))]
    KeepAndAllowReviewed(&'a [String]),
}

fn finish_install_with(
    state: &HostState,
    pkg: ParsedPackage,
    scope: Scope,
    source: &str,
    required: bool,
    accepted: Accepted<'_>,
    update: Option<crate::updates::UpdateInfo>,
) -> MiniResult<InstalledApp> {
    // The one door every install, confirmed review and update goes through: the namespace rule holds here whatever the caller did.
    check_namespace_in(state, &pkg.manifest, source, update.is_some())?;
    finish_authorized_install(state, pkg, InstallTarget { scope, source, required, accepted, update }, |_| Ok(()))
}

/// What an authorized install puts on disk and records: where it lands, where it came from and what the person allowed.
struct InstallTarget<'a> {
    scope: Scope,
    source: &'a str,
    required: bool,
    accepted: Accepted<'a>,
    update: Option<crate::updates::UpdateInfo>,
}

/// One decision about what `app` asks for, as a review writes it. `constraints` are always the manifest's own.
fn decision_grant(app: &InstalledApp, capability: &str, constraints: Value, decision: RuleDecision, granted_by: String, expires_at: Option<i64>) -> Grant {
    Grant {
        id: new_id("gr"),
        app_id: app.id.clone(),
        capability: capability.into(),
        constraints,
        scope: app.scope.clone(),
        decision,
        granted_by,
        created_at: now_ms(),
        expires_at,
    }
}

/// The person allows one capability of an installed app from its page in the Library, after they had declined or revoked it
/// (`POST /apps/{id}/grants`, shell only). It writes what the review would have written had they said yes there: the installed
/// version must declare the capability, and the limits are read from that manifest, never from the caller. What the
/// organisation switched off stays off. A capability the app can already use is left as it is, and the answer's `false` says
/// nothing changed. Blocking (SQLite).
pub fn allow_capability(state: &HostState, id: &str, capability: &str) -> MiniResult<(Grant, bool)> {
    allow_capability_in(state, id, None, capability, None)
}

/// [`allow_capability`] for one install (`scope`), and only until a time (`until`). A yes with an end is written on top of a no that has
/// none, so when it ends the app is not allowed, whatever it was given before; an update keeps the no and not the yes.
pub fn allow_capability_in(state: &HostState, id: &str, scope: Option<&Scope>, capability: &str, until: Option<i64>) -> MiniResult<(Grant, bool)> {
    // The same lock as an install, update, rollback and uninstall: the manifest read here is the one the decision is for.
    let lock = app_lock(id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let app = match scope {
        Some(scope) => state.store.app_get(id, scope)?,
        None => find_app(state, id)?,
    }
    .ok_or_else(|| MiniError::not_found("That app is not installed."))?;
    let name = &app.manifest.name;
    let alerts = mini_contract::topbar_activities::CONSENT_ID;
    let constraints = if capability == alerts && mini_contract::topbar_activities::has_triggers(&app.manifest) && !is_first_party(&app) {
        json!({})
    } else {
        let declared = app.manifest.declares(capability).ok_or_else(|| {
            MiniError::new(ErrorCode::CapabilityNotDeclared, format!("{name} does not ask for this, so there is nothing to allow."))
        })?;
        if AUTO_GRANTED.contains(&capability) {
            return Err(MiniError::invalid(format!("{name} already has this. Mini gives it to every app that asks.")));
        }
        Value::Object(declared.constraints.clone())
    };
    if crate::policy::capability_blocked(state, capability)? {
        let what = mini_contract::capability_use(capability).unwrap_or("do this");
        return Err(MiniError::new(ErrorCode::DeniedByRule, format!("Your organisation does not let apps {what}, so it can't be allowed here."))
            .with_detail(json!({ "reason": "org_policy", "capability": capability })));
    }
    let own = |g: &&Grant| g.capability == capability && g.scope == app.scope && g.granted_by != crate::dispatch::GRANTED_BY_REQUEST;
    let live = state.store.grants_for(&app.id, capability)?;
    if let Some(g) = live.iter().find(own).filter(|g| g.decision == RuleDecision::Allow && until.is_none() && g.expires_at.is_none()) {
        return Ok((g.clone(), false));
    }
    if let Some(until) = until {
        // Alerts are one answer, read without an end (`proactive.rs`).
        if capability == alerts {
            return Err(MiniError::invalid("This can't be allowed for a while, only until you take it back."));
        }
        let now = now_ms();
        if !(crate::access::SHORTEST_MS / 2..=crate::access::LONGEST_MS + 1000).contains(&(until - now)) {
            return Err(MiniError::invalid("Choose between a minute and 30 days."));
        }
        let mut floor = decision_grant(&app, capability, constraints.clone(), RuleDecision::Deny, "user".into(), None);
        floor.created_at = now - 1;
        state.store.grant_replace(&floor, crate::dispatch::GRANTED_BY_REQUEST)?;
        let grant = decision_grant(&app, capability, constraints, RuleDecision::Allow, "user".into(), Some(until));
        state.store.grant_insert(&grant)?;
        return Ok((grant, true));
    }
    let grant = decision_grant(&app, capability, constraints, RuleDecision::Allow, "user".into(), None);
    state.store.grant_replace(&grant, crate::dispatch::GRANTED_BY_REQUEST)?;
    Ok((grant, true))
}

fn finish_authorized_install(
    state: &HostState,
    pkg: ParsedPackage,
    target: InstallTarget<'_>,
    check_previous: impl FnOnce(Option<&InstalledApp>) -> MiniResult<()>,
) -> MiniResult<InstalledApp> {
    let InstallTarget { scope, source, required, accepted, update } = target;
    let lock = app_lock(&pkg.manifest.id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let previous = state.store.app_get(&pkg.manifest.id, &scope)?;
    check_previous(previous.as_ref())?;
    // An app with its own server is mostly updated from a file, by the person or the agent who builds it. Another version of it
    // is an update like any other: it is checked first and the version before stays for a day. So is any version that changes the
    // shape of the stored data: without this the data from before it would be gone for good.
    let update = update.or_else(|| {
        let keeps = |p: &InstalledApp| crate::service_data::has_own_data(&p.manifest) || pkg.manifest.data_version > p.manifest.data_version;
        let prev = previous.as_ref().filter(|p| keeps(p) && p.version != pkg.manifest.version)?;
        Some(crate::updates::UpdateInfo { from: prev.version.clone(), added: vec![], via: "review".into() })
    });
    // A version that reads an older shape of data than the installed one wrote cannot open it, and data too large to keep a copy
    // of cannot be moved: both are refused before anything changes.
    migrate::check_before(state, previous.as_ref(), &pkg.manifest)?;
    let dir = unpack(state, &pkg)?;
    if previous.is_none() && state.store.apps_by_id(&pkg.manifest.id)?.is_empty() {
        crate::shareddata::provider_gone(state, &pkg.manifest.id)?;
    }
    let id = pkg.manifest.id.clone();
    let grants_now = || -> MiniResult<Vec<Grant>> { Ok(state.store.grant_list(Some(&id))?.into_iter().filter(|g| g.scope == scope).collect()) };
    let mut old_grants = grants_now()?;
    let app = InstalledApp {
        id: pkg.manifest.id.clone(),
        version: pkg.manifest.version.clone(),
        manifest: pkg.manifest.into(),
        scope: scope.clone(),
        enabled: previous.as_ref().map(|p| p.enabled).unwrap_or(true),
        required: required || previous.as_ref().map(|p| p.required).unwrap_or(false),
        source: source.into(),
        sha256: pkg.sha256,
        installed_at: now_ms(),
        dir,
    };
    // This install's grant decisions, made in memory; they are written with the record in one transaction below.
    let decide = |old_grants: &[Grant]| -> Vec<Grant> {
        let mut candidate_grants = Vec::new();
        for c in &app.manifest.capabilities {
            if AUTO_GRANTED.contains(&c.id.as_str()) {
                continue;
            }
            let (decision, granted_by, expires_at) = match &accepted {
                Accepted::Ids(ids) => (if ids.iter().any(|a| a == &c.id) { RuleDecision::Allow } else { RuleDecision::Deny }, "user".to_string(), None),
                #[cfg(all(test, feature = "first-party-release-review"))]
                Accepted::KeepAndAllowReviewed(ids) if ids.contains(&c.id) => (RuleDecision::Allow, "user".to_string(), None),
                #[cfg(all(test, feature = "first-party-release-review"))]
                Accepted::KeepAndAllowReviewed(_) => match old_grants.iter().find(|g| g.capability == c.id) {
                    Some(g) => (g.decision, g.granted_by.clone(), g.expires_at),
                    None => (RuleDecision::Deny, "user".to_string(), None),
                },
                // An "always allow" to one kind of vault use is not the install's answer: it is kept beside it, below. An app that has nothing
                // else (an update before this kept only one of the two) may still ask.
                Accepted::Keep if c.id == "vault" => match old_grants.iter().find(|g| g.capability == c.id && g.granted_by != crate::dispatch::GRANTED_BY_REQUEST) {
                    Some(g) => (g.decision, g.granted_by.clone(), g.expires_at),
                    None if old_grants.iter().any(|g| g.capability == c.id && g.decision == RuleDecision::Allow) => (RuleDecision::Allow, "user".to_string(), None),
                    None => (RuleDecision::Deny, "user".to_string(), None),
                },
                Accepted::Keep => match old_grants.iter().find(|g| g.capability == c.id) {
                    Some(g) => (g.decision, g.granted_by.clone(), g.expires_at),
                    None => (RuleDecision::Deny, "user".to_string(), None),
                },
            };
            candidate_grants.push(decision_grant(&app, &c.id, Value::Object(c.constraints.clone()), decision, granted_by, expires_at));
        }
        // Own-network addresses and saved keys the person said always to: an update of the same app from the same place keeps them.
        if previous.as_ref().is_some_and(|p| p.source == app.source) {
            let vault = candidate_grants.iter().any(|g| g.capability == "vault" && g.decision == RuleDecision::Allow);
            for g in old_grants.iter().filter(|g| crate::net_ask::kept_by_update(g, &app.manifest) && (g.capability != "vault" || vault)) {
                // The new id no longer leads to the card, so what it was a yes to is written down.
                let constraints = if g.capability == "vault" { json!({ "op": crate::caps::vault_yes_op(state, g) }) } else { g.constraints.clone() };
                candidate_grants.push(Grant { id: new_id("gr"), constraints, ..g.clone() });
            }
        }
        // AK18: the person's answer to the "alerts in the top bar" line, kept like a capability grant (`proactive.rs` reads it).
        if mini_contract::topbar_activities::has_triggers(&app.manifest) && !is_first_party(&app) {
            let id = mini_contract::topbar_activities::CONSENT_ID;
            let decision = match &accepted {
                Accepted::Ids(ids) => Some(if ids.iter().any(|a| a == id) { RuleDecision::Allow } else { RuleDecision::Deny }),
                Accepted::Keep => old_grants.iter().find(|g| g.capability == id).map(|g| g.decision),
                #[cfg(all(test, feature = "first-party-release-review"))]
                Accepted::KeepAndAllowReviewed(_) => old_grants.iter().find(|g| g.capability == id).map(|g| g.decision),
            };
            if let Some(decision) = decision {
                candidate_grants.push(decision_grant(&app, id, json!({}), decision, "user".into(), None));
            }
        }
        candidate_grants
    };
    let mut candidate_grants = decide(&old_grants);
    // On a refusal below, drop the unpacked files of the new version (unless the installed copy uses the same folder).
    let drop_files = |prev: Option<&InstalledApp>| {
        if prev.is_none_or(|p| p.dir != app.dir) {
            remove_dir_if_unused(state, &app.dir);
        }
    };
    // A start check before the new version goes live: if it cannot start, the old one stays exactly as it was.
    if let (Some(prev), Some(_)) = (&previous, &update) {
        if let Err(why) = crate::updates::start_check(&app) {
            drop_files(Some(prev));
            let msg = format!("{} {} could not start ({why}), so {} stays.", app.manifest.name, app.version, prev.version);
            crate::updates::record_failure(state, &app.id, &app.version, &msg, &prev.version);
            return Err(MiniError::new(ErrorCode::Conflict, msg).with_detail(json!({ "reason": "update_failed", "version": app.version, "kept": prev.version })));
        }
    }
    // The installed code is about to be replaced: end the work the old code started (its terminals, worker
    // calls and waiting UI calls) so none of it keeps running under the new version. If a terminal will not
    // close, the old version stays installed (its record, its grants put back, the new files dropped), but
    // its worker calls have already been stopped and its terminals asked to close; that work is not restarted.
    if let Some(prev) = &previous {
        if let Err(e) = stop_owned_work(state, &app.id, &prev.manifest.name, Sweep::Fail) {
            drop_files(Some(prev));
            return Err(e);
        }
    }
    // An app with its own server: no server of it runs from here until the new version is recorded, and what it saved is copied
    // first, so there is always a way back (service_data.rs). Without a copy there is no update.
    let mut data_copy = None;
    let _servers = match &previous {
        Some(prev) if crate::service_data::has_own_data(&prev.manifest) => {
            let held = state.services.hold(&app.id);
            match crate::service_data::keep_copy(&state.services, &app.id, &prev.version) {
                Ok(copy) => data_copy = copy,
                Err(e) => {
                    drop_files(Some(prev));
                    let msg = format!("{} {} was not installed, so {} stays. {}", app.manifest.name, app.version, prev.version, e.message);
                    if update.is_some() {
                        crate::updates::record_failure(state, &app.id, &app.version, &msg, &prev.version);
                    }
                    return Err(MiniError { message: msg, ..e });
                }
            }
            Some(held)
        }
        _ => None,
    };
    // The old version's work has stopped and the new one is not yet recorded: move the stored data to the shape the new version
    // reads. From here until the new record is written, other writes to the app's data are refused (the hold). If the migration
    // fails the data is put back, and the old version stays with it exactly as it was.
    let hold = migrate::raises(state, &app.manifest)?.then(|| migrate::Hold::new(state, &app.id));
    let migration = match &hold {
        Some(hold) => match migrate::run(state, hold, previous.as_ref(), &app) {
            Ok(m) => m,
            Err(why) => {
                drop_files(previous.as_ref());
                let kept = previous.as_ref().map(|p| p.version.clone());
                let msg = match &kept {
                    Some(kept) => format!("{} {} could not move its data to the new version ({why}), so {kept} stays.", app.manifest.name, app.version),
                    None => format!("{} {} could not move its data to the new version ({why}), so it was not installed.", app.manifest.name, app.version),
                };
                if let (Some(kept), Some(_)) = (&kept, &update) {
                    crate::updates::record_failure(state, &app.id, &app.version, &msg, kept);
                }
                return Err(MiniError::new(ErrorCode::Conflict, msg).with_detail(json!({ "reason": "migration_failed", "version": app.version, "kept": kept })));
            }
        },
        None => None,
    };
    // On a refusal from here on the data must be what the installed copy reads again.
    let put_data_back = |migration: &Option<migrate::Migration>| {
        if let Some(m) = migration {
            if let Err(why) = migrate::restore(state, &app.id, &m.before, m.from) {
                tracing::warn!(app = %app.id, error = %why, "the data of a failed update could not be put back");
            }
        }
    };
    // Stopping servers, copying and moving data can take a minute. A permission the person took back meanwhile does not come back with
    // the new version, nor with the earlier one when it is rolled back to.
    match grants_now() {
        Ok(now) if now.iter().map(|g| &g.id).eq(old_grants.iter().map(|g| &g.id)) => {}
        Ok(now) => {
            candidate_grants = decide(&now);
            old_grants = now;
        }
        Err(e) => {
            put_data_back(&migration);
            drop_files(previous.as_ref());
            return Err(e);
        }
    }
    // Ruling 28: the migration ran before, and under none of, the new version's grants. Only now are this scope's grants replaced
    // by this install's decisions, in the same transaction as the new record (an update also writes its probation record there);
    // until it commits, the old copy's work has been stopped and every write to the app's data is still refused by the hold. If it
    // fails nothing of it was written: the old record and grants stay, and so must the data and files they read.
    let installed = match (&previous, &update) {
        // An update keeps the old files, grants and (if it moved them) the data from before, for the rollback (updates.rs).
        (Some(prev), Some(info)) => crate::updates::on_updated(state, prev, &app, &old_grants, &candidate_grants, info, migration.as_ref(), data_copy.as_deref()),
        _ => state.store.app_install(&app, &candidate_grants, None),
    };
    if let Err(e) = installed {
        put_data_back(&migration);
        drop_files(previous.as_ref());
        return Err(e);
    }
    if let Some(m) = &migration {
        migrate::finish(state, &app.id, m.to);
    }
    drop(hold);
    if let (Some(prev), None) = (&previous, &update) {
        crate::updates::forget_rollback(state, &app.id, &app.scope)?;
        if prev.dir != app.dir {
            remove_dir_if_unused(state, &prev.dir);
        }
    }
    state.log(
        &Actor::User,
        Some(&app.id),
        "app.installed",
        None,
        format!("Installed {} {} ({})", app.manifest.name, app.version, scope_label(&scope)),
        "ok",
        json!({ "scope": scope, "source": app.source, "sha256": app.sha256 }),
        None,
        None,
    );
    state.widgets.touched(&app.id);
    state.emit(Event::new("apps.changed", json!({ "appId": app.id, "change": "installed" })));
    // The language its server needs, which the review named: on its way before the app is first opened.
    if state.store.grants_for(&app.id, crate::service::CAPABILITY).is_ok_and(|g| g.iter().any(|g| g.decision == RuleDecision::Allow)) {
        if let Ok(rt) = tokio::runtime::Handle::try_current() {
            for r in crate::service_data::downloads(&app.manifest) {
                rt.spawn(async move {
                    if let Err(e) = mini_caps::runtimes::ensure(r).await {
                        tracing::warn!(runtime = %r.id, error = %e.message, "a language could not be downloaded; the app tries again when it opens");
                    }
                });
            }
        }
    }
    Ok(app)
}

pub(crate) fn remove_unused_dir(state: &HostState, dir: &Path) {
    remove_dir_if_unused(state, dir)
}

fn remove_dir_if_unused(state: &HostState, dir: &Path) {
    let in_use = state.store.app_dir_referenced(dir, crate::updates::PROBATION_NS).unwrap_or(true);
    if !in_use && !crate::updates::retains_dir(state, dir) && dir.starts_with(state.packages_dir()) {
        // The mark goes first: files that are left when this is cut off are then never taken for a whole package.
        let _ = std::fs::remove_file(dir.join(".sha256"));
        let _ = std::fs::remove_dir_all(dir);
        if let Some(parent) = dir.parent() {
            let _ = std::fs::remove_dir(parent); // only if empty
        }
    }
}

fn uninstall_review_key(state: &HostState, app: &InstalledApp, revision: u64, context_revision: u64, purge: bool) -> String {
    sha256_hex(json!([
        "uninstall-review-v1", state.shell_token, revision, context_revision, app.id, app.scope,
        app.version, app.source, app.sha256, app.installed_at, purge
    ]).to_string().as_bytes())
}

/// The review is local to this Host session. Inventory or workspace changes require a fresh review,
/// including an identical reinstall with the same file hash and timestamp.
pub(crate) fn uninstall_review(state: &HostState, shown: &InstalledApp) -> MiniResult<Option<Value>> {
    let lock = app_lock(&shown.id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let revision = state.store.app_revision();
    let context_revision = state.store.active_revision();
    let Some(app) = state.store.app_get(&shown.id, &shown.scope)? else { return Ok(None) };
    let keep = uninstall_review_key(state, &app, revision, context_revision, false);
    if shown.required || app.required || keep != uninstall_review_key(state, shown, revision, context_revision, false) {
        return Ok(None);
    }
    Ok(Some(json!({
        "keep": keep,
        "purge": uninstall_review_key(state, &app, revision, context_revision, true)
    })))
}

/// Returns how many of the app's terminals were still running after the final sweep (0 normally).
/// Blocks while it waits for the app's terminals to exit: call it off the async runtime.
pub fn uninstall(state: &HostState, id: &str, scope: &Scope, purge: bool) -> MiniResult<usize> {
    uninstall_inner(state, id, scope, purge, None)
}

pub(crate) fn uninstall_reviewed(state: &HostState, id: &str, scope: &Scope, purge: bool, review: &str) -> MiniResult<usize> {
    uninstall_inner(state, id, scope, purge, Some(review))
}

fn uninstall_inner(state: &HostState, id: &str, scope: &Scope, purge: bool, review: Option<&str>) -> MiniResult<usize> {
    // A second uninstall of the same app waits here, then finds it gone.
    let lock = app_lock(id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let app = state.store.app_get(id, scope)?.ok_or_else(|| MiniError::not_found("That app is not installed there."))?;
    if let Some(review) = review {
        if app.required {
            return Err(MiniError::forbidden("Your organisation requires this app."));
        }
        let expected = uninstall_review_key(state, &app, state.store.app_revision(), state.store.active_revision(), purge);
        if review != expected {
            return Err(MiniError::new(ErrorCode::Conflict, "The reviewed install changed. Open its settings and review removal again."));
        }
    }
    // Removing the data while a migration moves it is refused before anything is stopped or removed (fix round 2,
    // item 5). Every migration starts under this app's lock, which is held here, so none can begin after this check.
    if purge {
        migrate::app_write(state, id, || Ok(()))?;
    }
    // Runtime resources (worker calls, terminals, UI invocations, tokens, sessions) are keyed by app id, not scope.
    // They are ended when the removed install is the active effective install in the current context, or when no
    // other enabled install of this app stays; they are left running when a distinct enabled install remains.
    // Stop first. If stopping fails nothing has been removed: the app stays installed and listed (its worker
    // calls are stopped all the same), and the person can try again.
    let others: Vec<InstalledApp> = state.store.apps_by_id(id)?.into_iter().filter(|a| &a.scope != scope).collect();
    let last_install = others.is_empty();
    let has_other_enabled = others.iter().any(|a| a.enabled && !violates_namespace(a));
    let ctx = state.current_context()?;
    let removed_was_effective = visible_app(state, &ctx, id)?.is_some_and(|a| a.enabled && a.scope == *scope);
    let mut stopped = None;
    // From here until this returns, a request that is already under way starts nothing new for the app.
    let mut _nothing_new = None;
    if removed_was_effective || !has_other_enabled {
        _nothing_new = Some(Removing::start(state, id));
        stopped = Some(stop_owned_work(state, id, &app.manifest.name, Sweep::Fail)?);
    }
    let mut still_running = 0;
    state.store.app_delete(id, scope)?;
    crate::updates::forget_rollback(state, id, scope)?;
    state.store.grants_delete_for_app(id, Some(scope))?;
    if last_install {
        state.store.grants_delete_for_app(id, None)?;
        crate::made_access::removed(state, id)?;
        crate::shareddata::provider_gone(state, id)?;
        // What was starting just as the removal began is swept once more now the rows are gone, before any file is
        // removed. Nothing new starts meanwhile (`refuse_removed`).
        // The rows are already gone, so this sweep must not abort: a survivor is reported, not an error.
        let swept = stop_owned_work(state, id, &app.manifest.name, Sweep::Report)?;
        still_running = swept["stillRunning"].as_u64().unwrap_or(0) as usize;
        if still_running > 0 {
            tracing::warn!(app = id, still_running, "uninstall finished with terminals or background commands still running after the final sweep");
        }
    }
    if purge {
        delete_app_data(state, id, last_install)?;
    } else if last_install {
        // Only its name in a list: the uninstall goes on without it.
        if let Err(e) = crate::removed_apps::note(state, id, &app.manifest.name) {
            tracing::warn!(app = id, error = %e.message, "could not write down that the data of a removed app stays");
        }
    }
    if app.source != "dev" {
        remove_dir_if_unused(state, &app.dir);
    }
    let mut detail = json!({ "purge": purge, "scope": scope });
    if let Some(s) = stopped {
        detail["stopped"] = s["stopped"].clone();
    }
    state.log(
        &Actor::User,
        Some(id),
        "app.uninstalled",
        None,
        format!("Removed {} ({})", app.manifest.name, scope_label(scope)),
        "ok",
        detail,
        None,
        None,
    );
    state.emit(Event::new("apps.changed", json!({ "appId": id, "change": "uninstalled" })));
    Ok(still_running)
}

/// Delete everything `id` saved. The caller holds the app's lock. `last`: no install of it is left, so what its servers saved goes too.
pub(crate) fn delete_app_data(state: &HostState, id: &str, last: bool) -> MiniResult<()> {
    migrate::app_write(state, id, || {
        state.store.kv_delete_namespace_prefix(&format!("app:{id}:"))?;
        // The copy an update that was cut off left would bring it all back.
        state.store.kv_delete(migrate::JOURNAL_NS, id)?;
        // The data is gone, so it is in no shape but the one the remaining copies (if any) would write (ruling 29).
        let left = state.store.apps_by_id(id)?.iter().map(|a| a.manifest.data_version).max().unwrap_or(0);
        migrate::set_recorded(state, id, left)
    })?;
    state.store.kv_delete("core:app-settings", id)?;
    crate::stain_origins::settings_changed(state, id);
    crate::sidebar::purge_app(state, id)?;
    crate::schedule::forget_app(state, id)?;
    if last {
        // While no server of it can start, and under the app's lock, so that a new install never loses what it just wrote.
        let _no_servers = state.services.hold(id);
        state.services.delete_data(id);
        crate::removed_apps::forget(state, id)?;
    }
    Ok(())
}

/// Turning an app off ends its work first, which can wait for its terminals to exit: call it off the async runtime.
pub fn set_enabled(state: &HostState, id: &str, scope: Option<&Scope>, enabled: bool) -> MiniResult<()> {
    let lock = app_lock(id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let targets: Vec<InstalledApp> = match scope {
        Some(s) => state.store.app_get(id, s)?.into_iter().collect(),
        None => find_app(state, id)?.into_iter().collect(),
    };
    let app = targets.into_iter().next().ok_or_else(|| MiniError::not_found("That app is not installed."))?;
    if enabled && violates_namespace(&app) {
        return Err(MiniError::forbidden(format!("{} cannot be turned on: it uses a name reserved for apps that come with Mini. Remove it instead.", app.manifest.name))
            .with_detail(json!({ "reason": "reserved_namespace", "appId": app.id, "source": app.source })));
    }
    if enabled && legacy_package_mismatch(state, &app) {
        return Err(MiniError::new(ErrorCode::Conflict, "This installation's package no longer matches. Reinstall the app to turn it on."));
    }
    // Off: its terminals, worker calls, waiting UI calls, tokens and sessions end before the switch. If a
    // terminal will not close, the app stays on (its worker calls are stopped all the same). Work belongs to the app id, not to one scope, so it is only
    // ended when no other install of the app stays on (as uninstall does for the last install).
    if !enabled {
        if state.store.apps_by_id(id)?.iter().all(|a| a.scope == app.scope || !a.enabled) {
            stop_owned_work(state, id, &app.manifest.name, Sweep::Fail)?;
        } else {
            // As before: open views fetch new tokens, and the app's sessions are forgotten.
            state.store.tokens_delete_for_app(id)?;
            forget_sessions(state, id);
        }
    }
    state.store.app_set_enabled(id, &app.scope, enabled)?;
    // A widget that came due while the app was off keeps "not available" until its next turn: with the app back, that is now.
    if enabled {
        state.widgets.touched(id);
    }
    state.emit(Event::new("apps.changed", json!({ "appId": id, "change": if enabled { "enabled" } else { "disabled" } })));
    Ok(())
}

/// End everything an app is doing now without disabling it (`POST /api/v1/apps/{id}/stop`, CR F5):
/// running worker calls, the terminals it owns, UI-handled invocations waiting on its views, its app
/// and agent-run tokens (open views must fetch new ones), and its island.
pub fn stop_app(state: &HostState, id: &str) -> MiniResult<Value> {
    let app = find_app(state, id)?.ok_or_else(|| MiniError::not_found("That app is not installed."))?;
    stop_owned_work(state, id, &app.manifest.name, Sweep::Fail)
}

/// What to do when a terminal outlives the wait: the first stop fails (nothing has been removed yet);
/// the sweep after the rows are deleted reports it and lets the removal finish.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Sweep {
    Fail,
    Report,
}

/// A hang-up is only a request: a shell that ignores SIGHUP is killed about 1.5 s later, and a killed background
/// command counts until its output is drained. Poll `alive` until it reaches 0 or `bound` passes; then fail or
/// report the survivors, as `mode` says. Returns the survivors.
fn settle_terminals(mut alive: impl FnMut() -> usize, bound: std::time::Duration, mode: Sweep, name: &str) -> MiniResult<usize> {
    let deadline = std::time::Instant::now() + bound;
    loop {
        let n = alive();
        if n == 0 {
            return Ok(0);
        }
        if std::time::Instant::now() >= deadline {
            return match mode {
                Sweep::Fail => Err(MiniError::new(
                    ErrorCode::Conflict,
                    format!("A terminal or background command of {name} did not close, so the change was not made. Its worker calls were stopped and its terminals and background commands were asked to close; try again."),
                )),
                Sweep::Report => Ok(n),
            };
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
}

/// A store step of a sweep. The first stop returns its error (nothing has been removed yet, though the worker calls
/// were stopped and the terminals asked to close); the sweep after
/// the rows are deleted logs it and counts 0, so the removal still finishes.
fn sweep_step(result: MiniResult<usize>, mode: Sweep, id: &str, what: &str) -> MiniResult<usize> {
    match (result, mode) {
        (Ok(n), _) => Ok(n),
        (Err(e), Sweep::Fail) => Err(e),
        (Err(e), Sweep::Report) => {
            tracing::warn!(app = id, error = %e.message, "the final sweep could not {what}");
            Ok(0)
        }
    }
}

fn owned_terminals_alive(id: &str) -> usize {
    let pty = mini_caps::pty::PtyManager::global();
    pty.list_with_owner()
        .iter()
        .filter(|(owner, _)| owner.as_deref() == Some(id))
        .filter_map(|(_, info)| info["id"].as_str().map(str::to_string))
        .filter(|sid| pty.exit_status(sid).is_none())
        .count()
}

/// The work an app started, ended: worker calls, terminals, `host.process` background tasks, waiting UI calls,
/// tokens, sessions, questions, island. Shared by Stop, Uninstall (the last install), Disable, and Upgrade and
/// Rollback (before the code is replaced), so an app whose code is removed, replaced or switched off cannot leave a
/// shell, a background command or a call running. With [`Sweep::Fail`], a terminal or background command that will
/// not end refuses the caller's change after the worker calls have been stopped and the rest asked to end; waiting
/// UI calls, tokens and sessions are left as they were.
pub(crate) fn stop_owned_work(state: &HostState, id: &str, name: &str, mode: Sweep) -> MiniResult<Value> {
    let worker_calls = state.worker.as_ref().map(|w| w.stop(id)).unwrap_or(0);
    let terminals = state.pty.as_ref().map(|p| p.kill_owned(id)).unwrap_or(0);
    // Process tasks are reached directly, not through `state.pty`: host.process is registered without a terminal backend.
    let processes = mini_caps::kill_owned_processes(id);
    // What it answers other programs with (`net.listen`) ends too; the port is free a moment later.
    mini_caps::stop_owned_listeners(id);
    // Its folder watches too: its pages are going, and their tokens go below, before a page could end its own.
    mini_caps::fs::stop_owned_watches(id);
    let still_running = if terminals + processes > 0 {
        settle_terminals(
            || owned_terminals_alive(id) + mini_caps::running_owned_processes(id),
            std::time::Duration::from_millis(2500),
            mode,
            name,
        )?
    } else {
        0
    };
    let mut ui_invocations = 0;
    {
        let mut pending = state.ui_pending.lock().unwrap();
        let ids: Vec<String> = pending.iter().filter(|(_, p)| p.app_id == id).map(|(k, _)| k.clone()).collect();
        for k in ids {
            if let Some(p) = pending.remove(&k) {
                let _ = p.tx.send(Err(MiniError::new(ErrorCode::Conflict, format!("{} was stopped.", name))));
                ui_invocations += 1;
            }
        }
    }
    let tokens = sweep_step(state.store.tokens_delete_for_app(id), mode, id, "delete the app's tokens")?;
    forget_sessions(state, id);
    // Questions its runs asked can no longer be answered into a run that is gone.
    crate::dispatch::expire_questions(state, None, Some(id));
    // Its own capability and credential asks belonged to calls that were just cancelled: nobody waits for them now.
    crate::dispatch::expire_app_requests(state, id);
    state.emit(Event::new("island", json!({ "appId": id, "state": "rest", "text": "", "progress": null })).for_app(id));
    state.emit(Event::new("apps.changed", json!({ "appId": id, "change": "stopped" })));
    state.log(
        &Actor::User,
        Some(id),
        "app.stopped",
        None,
        format!("Stopped {}", name),
        "ok",
        json!({ "workerCalls": worker_calls, "terminals": terminals, "processes": processes, "uiInvocations": ui_invocations, "tokens": tokens }),
        None,
        None,
    );
    Ok(json!({ "id": id, "stillRunning": still_running, "stopped": { "workerCalls": worker_calls, "terminals": terminals, "processes": processes, "uiInvocations": ui_invocations, "tokens": tokens } }))
}

/// The person took an access of an app back (its grant is gone from the store): what that access is keeping running ends too, as it does
/// when the app is turned off. Terminals are hung up (and killed a moment later if they ignore it), programs and what the app answers
/// others with are stopped. Helper programs (`host.service`) and folder watches follow the same change elsewhere (service.rs,
/// schedule/watching.rs). Nothing ends while another install of the app still has the access: work belongs to the app, not to one
/// install. Returns how many terminals or programs were running. It does not wait for them, so it can be called anywhere.
pub(crate) fn access_taken(state: &HostState, id: &str, capability: &str) -> MiniResult<usize> {
    // A yes for one call that waits goes with it.
    state.access.forget_once(id, capability);
    // Even when the app keeps it: whoever is waiting looks again for itself.
    state.taken.send_modify(|n| *n = n.wrapping_add(1));
    crate::shareddata::taken(state, id);
    let still = state.store.apps_by_id(id)?.iter().any(|app| app.enabled && crate::dispatch::grant_constraints(state, app, capability).is_ok());
    if still {
        return Ok(0);
    }
    let ended = end_work_of(state, id, capability);
    // The app hears of it, so it can stop calmly instead of running into a refusal.
    crate::access::tell(state, id, capability, false);
    Ok(ended)
}

/// End what `capability` keeps running for an app. How many terminals, programs or listeners that was.
pub(crate) fn end_work_of(state: &HostState, id: &str, capability: &str) -> usize {
    match capability {
        "host.pty" => state.pty.as_ref().map(|p| p.kill_owned(id)).unwrap_or(0),
        "host.process" => mini_caps::kill_owned_processes(id),
        mini_caps::listen::CAPABILITY => mini_caps::stop_owned_listeners(id),
        // Its watches on files go too; the person is told of terminals and programs only, so they are not counted.
        "host.fs" => {
            mini_caps::fs::stop_owned_watches(id);
            0
        }
        _ => 0,
    }
}

/// One lock per app id: uninstall, upgrade, rollback and disable of one app run one after the other, so two
/// uninstalls cannot both remove it. Held while the app's work is being stopped, so take it off the async runtime.
pub(crate) fn app_lock(id: &str) -> std::sync::Arc<std::sync::Mutex<()>> {
    static LOCKS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<std::sync::Mutex<()>>>>> = std::sync::OnceLock::new();
    let mut locks = LOCKS.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
    locks.entry(id.to_string()).or_default().clone()
}

/// While it lives, [`refuse_removed`] refuses whatever would start work for the app.
struct Removing<'a> {
    state: &'a HostState,
    id: String,
}

impl<'a> Removing<'a> {
    fn start(state: &'a HostState, id: &str) -> Self {
        state.removing.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string());
        // A command that is waited for looks again now.
        state.taken.send_modify(|n| *n = n.wrapping_add(1));
        Self { state, id: id.to_string() }
    }
}

impl Drop for Removing<'_> {
    fn drop(&mut self) {
        self.state.removing.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.id);
    }
}

/// The refusal of work that would start for an app while it is being removed, or after: a request already under way was
/// checked before the app went. Asked once the work is where a sweep finds it (or just before), so whatever this lets
/// through is ended by [`stop_owned_work`].
pub(crate) fn refuse_removed(state: &HostState, app: &InstalledApp) -> MiniResult<()> {
    refuse_removed_id(state, &app.id, Some(&app.scope), &app.manifest.name)
}

/// [`refuse_removed`] for a caller that has the app's id only.
pub(crate) fn refuse_removed_id(state: &HostState, id: &str, scope: Option<&Scope>, name: &str) -> MiniResult<()> {
    refuse_removing(state, id, name)?;
    if !state.store.app_installed(id, scope)? {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{name} was removed.")).with_detail(json!({ "reason": "removed" })));
    }
    Ok(())
}

/// The part of [`refuse_removed`] that costs nothing: the removal is going on now.
pub(crate) fn refuse_removing(state: &HostState, id: &str, name: &str) -> MiniResult<()> {
    if state.removing.lock().unwrap_or_else(|e| e.into_inner()).contains(id) {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{name} is being removed, so it cannot start anything new.")).with_detail(json!({ "reason": "removing" })));
    }
    Ok(())
}

/// An app that stopped or is gone has no sessions any more.
fn forget_sessions(state: &HostState, id: &str) {
    if state.app_sessions.lock().unwrap().remove(id).is_some() {
        state.emit(Event::new("sessions.changed", json!({ "appId": id })));
    }
}

/// Running sessions of the apps visible in `ctx` (CR F4): terminal PTYs for now.
/// `[{appId, id, title, status, startedAt, kind, cwd}]`, oldest first.
pub fn list_sessions(state: &HostState, ctx: &Context) -> MiniResult<Value> {
    let visible: std::collections::HashSet<String> = visible_apps(state, ctx)?.into_iter().filter(|a| a.enabled).map(|a| a.id).collect();
    let base = |p: &str| p.trim_end_matches('/').rsplit('/').next().unwrap_or(p).to_string();
    let mut out = Vec::new();
    for (owner, info) in state.pty.as_ref().map(|p| p.sessions()).unwrap_or_default() {
        let Some(owner) = owner.filter(|o| visible.contains(o)) else { continue };
        if info["status"] != "running" {
            continue;
        }
        let shell = base(info["shell"].as_str().unwrap_or("shell"));
        let cwd = info["cwd"].as_str().unwrap_or("");
        let title = if cwd.is_empty() || base(cwd).is_empty() { shell } else { format!("{shell} · {}", base(cwd)) };
        out.push(json!({
            "appId": owner,
            "id": info["id"],
            "title": title,
            "status": "running",
            "startedAt": info["startedAt"],
            "kind": "terminal",
            "cwd": cwd,
        }));
    }
    // Chats, runs and anything else an app published with `notify/sessions` (CR HF3).
    let published = state.app_sessions.lock().unwrap();
    let mut apps: Vec<&String> = published.keys().filter(|id| visible.contains(*id)).collect();
    apps.sort();
    for id in apps {
        out.extend(published[id].iter().cloned());
    }
    Ok(Value::Array(out))
}

/// Dev mode: link an unpacked app folder (served from disk, hot reload).
pub fn dev_link(state: &HostState, folder: &Path) -> MiniResult<InstalledApp> {
    let raw = std::fs::read(folder.join("manifest.json")).map_err(|_| bad("The folder has no manifest.json."))?;
    let manifest: Manifest = serde_json::from_slice(&raw).map_err(|e| bad(format!("manifest.json is not valid: {e}")))?;
    manifest.validate()?;
    warn_dropped_previews(&raw, &manifest);
    // A development folder may use a `dev.mini.*` id (to work on a first-party app), but only with the host in developer mode, and
    // the install is marked `dev`: it is never first party and never wins over a first-party copy in another scope.
    if claims_first_party_namespace(&manifest) && !state.dev {
        return Err(MiniError::forbidden(format!(
            "{} uses a name reserved for apps that come with Mini ({}). A folder with such a name can only be linked in developer mode.",
            manifest.name, manifest.id
        ))
        .with_detail(json!({ "reason": "reserved_namespace", "appId": manifest.id, "source": DEV_SOURCE })));
    }
    check_host_range(&manifest, env!("CARGO_PKG_VERSION"))?;
    check_action_ids(state, &manifest)?;
    let lock = app_lock(&manifest.id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let scope = Scope { kind: ScopeKind::User, id: None };
    // Linking over an app that is already there (`mini app dev` after each build) is told apart from a first link: the shell
    // reloads the open views of a relinked app, and has nothing to reload for one that was just added.
    let installs = state.store.apps_by_id(&manifest.id)?;
    if installs.iter().any(|app| app.source != DEV_SOURCE || app.required || app.scope != scope || app.dir.starts_with(state.packages_dir())) {
        return Err(MiniError::forbidden("This app is installed. Use mini app dev --patch with the original package or choose a new app id."));
    }
    let relinked = !installs.is_empty();
    state.store.grants_delete_for_app(&manifest.id, Some(&scope))?;
    for c in &manifest.capabilities {
        if AUTO_GRANTED.contains(&c.id.as_str()) {
            continue;
        }
        state.store.grant_insert(&Grant {
            id: new_id("gr"),
            app_id: manifest.id.clone(),
            capability: c.id.clone(),
            constraints: Value::Object(c.constraints.clone()),
            scope: scope.clone(),
            decision: RuleDecision::Allow,
            granted_by: "dev".into(),
            created_at: now_ms(),
            expires_at: None,
        })?;
    }
    // A development folder may show alerts without a review (AK18), like it gets every other capability it declares.
    if mini_contract::topbar_activities::has_triggers(&manifest) {
        state.store.grant_insert(&Grant {
            id: new_id("gr"),
            app_id: manifest.id.clone(),
            capability: mini_contract::topbar_activities::CONSENT_ID.into(),
            constraints: json!({}),
            scope: scope.clone(),
            decision: RuleDecision::Allow,
            granted_by: "dev".into(),
            created_at: now_ms(),
            expires_at: None,
        })?;
    }
    let app = InstalledApp {
        id: manifest.id.clone(),
        version: manifest.version.clone(),
        manifest: manifest.into(),
        scope,
        enabled: true,
        required: false,
        source: DEV_SOURCE.into(),
        sha256: sha256_hex(&raw),
        installed_at: now_ms(),
        dir: folder.canonicalize().map_err(|e| bad(e.to_string()))?,
    };
    state.store.app_upsert(&app)?;
    state.emit(Event::new("apps.changed", json!({ "appId": app.id, "change": if relinked { "relinked" } else { "installed" } })));
    Ok(app)
}

// ---------------------------------------------------------------- settings

pub fn app_settings(state: &HostState, app: &InstalledApp) -> MiniResult<Value> {
    app_settings_inner(state, app, true)
}

/// Stored values merged over manifest defaults, secrets included (for workers: CR R2/H5).
pub fn app_settings_unmasked(state: &HostState, app: &InstalledApp) -> MiniResult<Value> {
    app_settings_inner(state, app, false)
}

fn app_settings_inner(state: &HostState, app: &InstalledApp, mask_secrets: bool) -> MiniResult<Value> {
    if app.manifest.settings.is_empty() {
        return Ok(Value::Object(serde_json::Map::new()));
    }
    let stored = state.cached_app_settings_raw(&app.id)?;
    let mut out = serde_json::Map::with_capacity(app.manifest.settings.len());
    for def in &app.manifest.settings {
        let v = stored.get(&def.key).cloned().or_else(|| def.default.clone()).unwrap_or(Value::Null);
        // Secret settings are never echoed to UIs; only whether they are set.
        if def.kind == "secret" && mask_secrets {
            out.insert(def.key.clone(), json!({ "set": !v.is_null() }));
        } else {
            out.insert(def.key.clone(), v);
        }
    }
    if app.id == "dev.mini.editor" {
        out.insert(crate::REOPEN_SETTING.into(), json!(crate::reopen_windows_and_tabs(state)?));
    }
    Ok(Value::Object(out))
}

pub fn put_app_settings(state: &HostState, app: &InstalledApp, patch: &Value) -> MiniResult<Value> {
    let obj = patch.as_object().ok_or_else(|| bad("Settings must be an object."))?;
    let mut stored = state.store.kv_get("core:app-settings", &app.id)?.unwrap_or_else(|| json!({}));
    for (k, v) in obj {
        let def = app
            .manifest
            .settings
            .iter()
            .find(|d| &d.key == k)
            .ok_or_else(|| bad(format!("Unknown setting {k}.")))?;
        if v.is_null() {
            stored.as_object_mut().map(|m| m.remove(k));
        } else {
            def.check_value(v)?;
            stored[k] = v.clone();
        }
    }
    let before_rev = state.store.kv_app_settings_revision();
    state.store.kv_set("core:app-settings", &app.id, &stored)?;
    let after_rev = state.store.kv_app_settings_revision();
    state.update_cached_app_settings(&app.id, std::sync::Arc::new(stored), before_rev, after_rev);
    crate::stain_origins::settings_changed(state, &app.id);
    let current = app_settings(state, app)?;
    state.emit(Event::new("app.settings", json!({ "appId": app.id, "settings": current })).for_app(&app.id));
    Ok(current)
}

// ---------------------------------------------------------------- local catalog

/// One row of the bundled catalogue as the install and refresh paths need it: what to install and the checksum to expect.
/// The manifest and Library listing live in the catalogue's own cache (`updates::local_prepared`), not here.
#[derive(Debug, Clone)]
pub struct LocalListing {
    pub package_id: String,
    pub version: String,
    pub sha256: Option<String>,
}

/// A bundled catalogue row with its typed manifest and the Library `listing` the packer wrote (summary, keywords,
/// screenshots). Built by [`parse_local_catalog`] and dropped once the caches built from it exist.
pub(crate) struct LocalParsed {
    pub listing: LocalListing,
    pub manifest: Manifest,
    pub library: Option<Value>,
}

/// The rows of the embedded catalog (in this crate's tests, with the checksums of the packages embedded).
/// A row whose manifest does not parse is skipped; `packageId` and `version` default to the manifest's.
pub(crate) fn parse_local_catalog() -> Vec<LocalParsed> {
    #[cfg(feature = "bundled-catalog-from-disk")]
    {
        let mut rows = parse_catalog_rows(&crate::bundled::bundled().local_catalog());
        for row in &mut rows {
            if let Ok(bytes) = local_package_bytes(&row.listing.package_id) {
                row.listing.sha256 = Some(sha256_hex(&bytes));
            }
        }
        rows
    }
    #[cfg(not(feature = "bundled-catalog-from-disk"))]
    {
        parse_catalog_rows(&crate::bundled::bundled().local_catalog())
    }
}

/// The rows of one catalogue document. Each row stands alone: a row that is not an object with a manifest this version of
/// Mini understands is left out and logged, and every other row still loads.
fn parse_catalog_rows(catalog: &[u8]) -> Vec<LocalParsed> {
    if catalog.is_empty() {
        return Vec::new();
    }
    let Ok(items) = serde_json::from_slice::<Vec<Value>>(&catalog) else {
        tracing::warn!("embedded local catalog is not valid; local catalog is empty");
        return Vec::new();
    };
    items
        .into_iter()
        .filter_map(|it| {
            let manifest = it
                .get("manifest")
                .ok_or_else(|| "it has no manifest".to_string())
                .and_then(|m| serde_json::from_value::<Manifest>(m.clone()).map_err(|e| e.to_string()));
            let manifest = match manifest {
                Ok(m) => m,
                Err(why) => {
                    tracing::warn!(package = it.get("packageId").and_then(|v| v.as_str()).unwrap_or("?"), "a catalogue row was skipped: {why}");
                    return None;
                }
            };
            let listing = LocalListing {
                package_id: it.get("packageId").and_then(|v| v.as_str()).unwrap_or(&manifest.id).to_string(),
                version: it.get("version").and_then(|v| v.as_str()).unwrap_or(&manifest.version).to_string(),
                sha256: it.get("sha256").and_then(|v| v.as_str()).map(Into::into),
            };
            Some(LocalParsed { listing, manifest, library: it.get("listing").filter(|v| v.is_object()).cloned() })
        })
        .collect()
}

#[cfg(test)]
mod catalog_row_tests {
    use super::*;

    #[test]
    fn one_bad_row_is_dropped_and_the_others_load() {
        let good = parse_local_catalog().into_iter().next().expect("the bundled catalogue has rows");
        let row = |m: Value| json!({ "packageId": "x", "version": "1.0.0", "manifest": m });
        let doc = json!([
            row(serde_json::to_value(&good.manifest).unwrap()),
            row(json!({ "id": 7 })),
            json!("not an object"),
            json!({ "packageId": "no-manifest" }),
            row(serde_json::to_value(&good.manifest).unwrap()),
        ]);
        let rows = parse_catalog_rows(&serde_json::to_vec(&doc).unwrap());
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|r| r.manifest.id == good.manifest.id));
    }

    #[test]
    fn a_catalogue_that_is_not_a_list_is_empty_and_an_empty_one_has_no_rows() {
        assert!(parse_catalog_rows(b"{}").is_empty());
        assert!(parse_catalog_rows(b"").is_empty());
    }

    #[test]
    fn every_bundled_row_parses() {
        let catalog = crate::bundled::bundled().local_catalog();
        let rows = serde_json::from_slice::<Vec<Value>>(&catalog).map(|r| r.len()).unwrap_or(0);
        assert_eq!(parse_local_catalog().len(), rows, "a bundled catalogue row does not parse");
    }
}

/// The bundled catalogue's rows, parsed once per process. A copy is three short strings per row.
pub fn local_catalog() -> Vec<LocalListing> {
    static CACHED: std::sync::OnceLock<Vec<LocalListing>> = std::sync::OnceLock::new();
    CACHED.get_or_init(|| parse_local_catalog().into_iter().map(|p| p.listing).collect()).clone()
}

/// A bundled package's bytes, exactly as it was packed.
pub fn local_package_bytes(package_id: &str) -> MiniResult<Vec<u8>> {
    if !package_id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-') {
        return Err(bad("Invalid package id."));
    }
    (crate::bundled::bundled().local_package)(package_id)
        .ok_or_else(|| MiniError::not_found(format!("{package_id} is not in the local catalog.")))
}

/// One file under `listing/` of a package in the bundled catalogue (a screenshot), for the Library's cards and pages.
pub fn local_listing_file(package_id: &str, file: &str) -> Option<Vec<u8>> {
    type ListingFiles = std::collections::HashMap<(String, String), Option<Vec<u8>>>;
    static CACHE: std::sync::OnceLock<std::sync::Mutex<ListingFiles>> = std::sync::OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    let key = (package_id.to_string(), file.to_string());
    if let Ok(g) = cache.lock() {
        if let Some(hit) = g.get(&key) {
            return hit.clone();
        }
    }
    let res = (|| {
        let bytes = local_package_bytes(package_id).ok()?;
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
        let mut f = zip.by_name(&format!("listing/{file}")).ok()?;
        if f.size() > crate::listing::MAX_SCREENSHOT_BYTES {
            return None;
        }
        let mut out = Vec::with_capacity(f.size() as usize);
        f.read_to_end(&mut out).ok()?;
        Some(out)
    })();
    if let Ok(mut g) = cache.lock() {
        if g.len() < 64 {
            g.insert(key, res.clone());
        }
    }
    res
}

/// How many icon layers the manifest lists (0 when it has none). Listings carry this beside the icon URL.
pub fn icon_layer_count(m: &Manifest) -> usize {
    m.icon_layers.as_ref().map_or(0, Vec::len)
}

/// The largest icon layer the host serves.
const MAX_ICON_LAYER_BYTES: usize = 64 * 1024;

/// A layer file's text when it is an SVG within the size limit; `None` otherwise.
fn icon_layer_text(bytes: Vec<u8>) -> Option<String> {
    let svg = String::from_utf8(bytes).ok()?;
    (svg.len() <= MAX_ICON_LAYER_BYTES && svg.contains("<svg")).then_some(svg)
}

/// Layer `n` (0-based, back to front) of an installed app's icon: bundled for a first-party app, else read from its folder.
/// `None` when the app has no such layer, or the file is missing, over 64 KB or not an SVG.
pub fn app_icon_layer(app: &InstalledApp, n: usize) -> Option<String> {
    if is_first_party(app) {
        if let Some(bundled) = local_icon_layer(&app.id, n) {
            return Some(bundled);
        }
    }
    let path = app.manifest.icon_layers.as_ref()?.get(n)?;
    if !mini_contract::icon_layer_path_ok(path) {
        return None;
    }
    let file = std::fs::File::open(app.dir.join(path)).ok()?;
    let mut bytes = Vec::new();
    file.take(MAX_ICON_LAYER_BYTES as u64 + 1).read_to_end(&mut bytes).ok()?;
    icon_layer_text(bytes)
}

/// Layer `n` of a bundled package's icon, read from the package zip and remembered like [`local_icon`].
pub fn local_icon_layer(package_id: &str, n: usize) -> Option<String> {
    type Layers = std::sync::Mutex<std::collections::HashMap<(String, usize), Option<String>>>;
    static LAYERS: std::sync::OnceLock<Layers> = std::sync::OnceLock::new();
    let map = LAYERS.get_or_init(Default::default);
    let key = (package_id.to_string(), n);
    if let Ok(g) = map.lock() {
        if let Some(hit) = g.get(&key) {
            return hit.clone();
        }
    }
    let svg = (|| {
        let bytes = local_package_bytes(package_id).ok()?;
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
        let name = {
            let m = zip.by_name("manifest.json").ok()?;
            let manifest: Manifest = serde_json::from_reader(m).ok()?;
            manifest.icon_layers?.get(n)?.clone()
        };
        if !mini_contract::icon_layer_path_ok(&name) {
            return None;
        }
        let f = zip.by_name(&name).ok()?;
        let mut bytes = Vec::new();
        f.take(MAX_ICON_LAYER_BYTES as u64 + 1).read_to_end(&mut bytes).ok()?;
        icon_layer_text(bytes)
    })();
    if let Ok(mut g) = map.lock() {
        if g.len() < 512 {
            g.insert(key, svg.clone());
        }
    }
    svg
}

pub fn local_icon(package_id: &str) -> Option<String> {
    static ICONS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, Option<String>>>> = std::sync::OnceLock::new();
    let map = ICONS.get_or_init(Default::default);
    if let Ok(g) = map.lock() {
        if let Some(hit) = g.get(package_id) {
            return hit.clone();
        }
    }
    let svg = (|| {
        let bytes = local_package_bytes(package_id).ok()?;
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
        let name = {
            let m = zip.by_name("manifest.json").ok()?;
            let manifest: Manifest = serde_json::from_reader(m).ok()?;
            manifest.icon.unwrap_or_else(|| "icon.svg".into())
        };
        let mut f = zip.by_name(&name).ok()?;
        let mut s = String::new();
        f.read_to_string(&mut s).ok()?;
        Some(s)
    })();
    if let Ok(mut g) = map.lock() {
        if g.len() < 128 {
            g.insert(package_id.to_string(), svg.clone());
        }
    }
    svg
}

pub fn semver_gt(a: &str, b: &str) -> bool {
    match (semver::Version::parse(a), semver::Version::parse(b)) {
        (Ok(a), Ok(b)) => a > b,
        _ => false,
    }
}

#[cfg(test)]
mod sweep_tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn first_stop_fails_on_a_survivor_and_the_second_sweep_reports_it() {
        let first = settle_terminals(|| 1, Duration::from_millis(60), Sweep::Fail, "T");
        assert_eq!(first.unwrap_err().code, ErrorCode::Conflict);
        // The second sweep must not abort the uninstall: it returns the count instead.
        assert_eq!(settle_terminals(|| 2, Duration::from_millis(60), Sweep::Report, "T").unwrap(), 2);
        assert_eq!(settle_terminals(|| 0, Duration::from_millis(60), Sweep::Report, "T").unwrap(), 0);
    }

    #[test]
    fn a_store_error_fails_the_first_stop_and_is_only_logged_by_the_second_sweep() {
        let broken = || Err(MiniError::new(ErrorCode::Internal, "disk I/O error"));
        assert_eq!(sweep_step(broken(), Sweep::Fail, "a", "x").unwrap_err().code, ErrorCode::Internal);
        assert_eq!(sweep_step(broken(), Sweep::Report, "a", "x").unwrap(), 0);
        assert_eq!(sweep_step(Ok(3), Sweep::Report, "a", "x").unwrap(), 3);
    }
}
#[cfg(test)]
mod host_api_merge_tests {
    use super::*;
    use std::io::Write;

    fn manifest(version: &str, range: &str) -> Value {
        json!({"schema":"mini.app/v1", "id":"dev.test.hostapi", "name":"Host API", "version":version,
            "publisher":{"id":"test", "name":"Test"}, "entry":{"ui":"index.html"},
            "views":[{"id":"main", "title":"Main", "slots":["pane"]}], "hostApi":range})
    }

    fn package(version: &str, range: &str) -> Vec<u8> {
        let mut bytes = Vec::new();
        {
            let mut zip = zip::ZipWriter::new(Cursor::new(&mut bytes));
            let opts = zip::write::SimpleFileOptions::default();
            zip.start_file("manifest.json", opts).unwrap();
            zip.write_all(manifest(version, range).to_string().as_bytes()).unwrap();
            zip.start_file("index.html", opts).unwrap();
            zip.write_all(b"screen").unwrap();
            zip.finish().unwrap();
        }
        bytes
    }

    #[test]
    fn parser_checks_syntax_without_enforcing_host() {
        assert!(parse_package(package("1.0.0", ">=99.0.0")).is_ok());
        assert!(parse_package(package("1.0.0", "banana")).is_err());
    }

    #[test]
    fn install_update_refresh_and_dev_link_enforce_host_api() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: ScopeKind::User, id: None };
        let incompatible = package("1.0.0", ">=99.0.0");
        let expected = format!("This app supports Mini >=99.0.0; this is Mini {}.", env!("CARGO_PKG_VERSION"));
        assert_eq!(begin_install(state, incompatible.clone(), scope.clone(), "local", false, true).err().unwrap().message, expected);
        let InstallOutcome::Installed(app) = begin_install(state, package("1.0.0", ">=0.1.1-beta.1"), scope.clone(), "local", false, true).unwrap() else { panic!("install") };
        assert_eq!(crate::updates::begin_update(state, package("2.0.0", ">=99.0.0"), scope.clone(), "local", false).err().unwrap().message, expected);
        assert!(refresh_one(state, *app, incompatible).is_none());
        let folder = dir.path().join("dev");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("manifest.json"), manifest("2.0.0", ">=99.0.0").to_string()).unwrap();
        assert_eq!(dev_link(state, &folder).unwrap_err().message, expected);
        std::fs::write(folder.join("manifest.json"), manifest("2.0.0", "banana").to_string()).unwrap();
        assert_eq!(dev_link(state, &folder).unwrap_err().message, "Invalid hostApi requirement 'banana'. Use a semver requirement.");
        assert_eq!(state.store.app_get("dev.test.hostapi", &scope).unwrap().unwrap().version, "1.0.0");
    }
}

#[cfg(test)]
mod host_range_tests;
#[cfg(test)]
mod dev_link_tests;
#[cfg(test)]
mod namespace_tests;
#[cfg(test)]
mod review_tests;

#[cfg(test)]
mod express_install_tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn express_requires_an_authentic_catalogue_source() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: ScopeKind::User, id: None };
        let bytes = local_package_bytes("dev.mini.terminal").unwrap();
        let options = || InstallOptions { trust_first_party: true, ..Default::default() };
        let install = |source, options| begin_install_with_options(state, bytes.clone(), scope.clone(), source, false, false, options).unwrap();
        assert!(matches!(install("local", InstallOptions::default()), InstallOutcome::Review(_)));
        assert!(matches!(install("file", options()), InstallOutcome::Review(_)));
        assert!(begin_install_with_options(state, bytes.clone(), scope.clone(), "portal:other", false, false, options()).is_err());
        let mut custom = Vec::new();
        {
            let mut zip = zip::ZipWriter::new(Cursor::new(&mut custom));
            let opts = zip::write::SimpleFileOptions::default();
            for (name, body) in [
                ("manifest.json", json!({"schema":"mini.app/v1", "id":"com.example.app", "name":"Example", "version":"1.0.0", "publisher":{"id":"example", "name":"Example"}, "description":"Example", "entry":{"ui":"ui/index.html"}, "views":[{"id":"main", "title":"Main", "slots":["pane"]}], "capabilities":[{"id":"vault", "reason":"Sign in"}]}).to_string()),
                ("ui/index.html", "<!doctype html>".into()),
            ] {
                zip.start_file(name, opts).unwrap();
                zip.write_all(body.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        }
        for source in ["file", "portal:other", "local"] {
            assert!(matches!(begin_install_with_options(state, custom.clone(), scope.clone(), source, false, false, options()).unwrap(), InstallOutcome::Review(_)));
        }
        state.reviews.lock().unwrap().clear();
        let InstallOutcome::Installed(app) = install("local", options()) else { panic!("bundled app should install") };
        assert!(state.reviews.lock().unwrap().is_empty());
        let grants = state.store.grant_list(Some(&app.id)).unwrap();
        for cap in &app.manifest.capabilities {
            if !AUTO_GRANTED.contains(&cap.id.as_str()) {
                assert!(grants.iter().any(|g| g.capability == cap.id && g.decision == RuleDecision::Allow), "{}", cap.id);
            }
        }
        let mut previous = *app;
        previous.source = "portal:other".into();
        state.store.app_upsert(&previous).unwrap();
        let replace = InstallOptions { replace: true, trust_first_party: true };
        assert!(matches!(install("local", replace), InstallOutcome::Review(_)));
    }

    #[tokio::test]
    async fn totp_use_by_an_app_creates_a_credential_request_once_it_may_ask() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: ScopeKind::User, id: None };
        let InstallOutcome::Installed(mut app) = begin_install(state, local_package_bytes("dev.mini.notes").unwrap(), scope, "local", false, true).unwrap() else { panic!("install") };
        Arc::make_mut(&mut app.manifest).capabilities.push(serde_json::from_value(json!({"id": "vault", "reason": "Verification codes"})).unwrap());
        state.store.app_upsert(&app).unwrap();
        // Declared but never accepted: refused, with nothing for the person to answer.
        let refused = crate::caps::call(state, Actor::App { app_id: app.id.clone() }, app.id.clone(), None, "vault", "totpCode", json!({})).await;
        assert!(matches!(refused, Err(e) if e.code == ErrorCode::CapabilityNotGranted));
        assert!(state.store.request_list(None, 10).unwrap().is_empty());
        state.store.grant_insert(&Grant {
            id: "grant_vault".into(), app_id: app.id.clone(), capability: "vault".into(), constraints: json!({}),
            scope: Scope { kind: ScopeKind::User, id: None }, decision: RuleDecision::Allow, granted_by: "user".into(), created_at: 1, expires_at: None,
        }).unwrap();
        let mut events = state.events.subscribe();
        let state = state.clone();
        let app_id = app.id.clone();
        let task = tokio::spawn(async move {
            crate::caps::call(&state, Actor::App { app_id: app_id.clone() }, app_id, None, "vault", "totpCode", json!({})).await
        });
        let event = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                let event = events.recv().await.unwrap();
                if event.kind == "request.created" { break event; }
            }
        }).await.unwrap();
        assert_eq!(event.payload["request"]["kind"], "credential");
        assert_eq!(event.payload["request"]["action"], "cap:vault.totpCode");
        task.abort();
    }

    #[tokio::test]
    async fn vault_status_by_an_app_is_never_asked() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: ScopeKind::User, id: None };
        let InstallOutcome::Installed(mut app) = begin_install(state, local_package_bytes("dev.mini.notes").unwrap(), scope.clone(), "local", false, true).unwrap() else { panic!("install") };
        Arc::make_mut(&mut app.manifest).capabilities.push(serde_json::from_value(json!({"id": "vault", "reason": "A glance"})).unwrap());
        state.store.app_upsert(&app).unwrap();
        let call = |state: std::sync::Arc<crate::state::HostState>| { let app_id = app.id.clone(); async move {
            crate::caps::call(&state, Actor::App { app_id: app_id.clone() }, app_id, None, "vault", "status", json!({})).await
        } };
        // Declared but not granted: refused, as every vault op is.
        assert!(matches!(call(state.clone()).await, Err(e) if e.code == ErrorCode::CapabilityNotGranted));
        state.store.grant_insert(&Grant {
            id: "grant_vault".into(), app_id: app.id.clone(), capability: "vault".into(), constraints: json!({}),
            scope, decision: RuleDecision::Allow, granted_by: "install".into(), created_at: 1, expires_at: None,
        }).unwrap();
        let mut events = state.events.subscribe();
        // Granted: the call goes straight past every gate to the provider (this test host registers none, so it
        // answers that the provider is missing; the answer's shape is tested in mini-caps), with no question on the way.
        let out = tokio::time::timeout(std::time::Duration::from_secs(5), call(state.clone())).await.expect("status must not wait for a question");
        assert!(matches!(out, Err(e) if e.code == ErrorCode::UnsupportedRole));
        while let Ok(event) = events.try_recv() {
            assert_ne!(event.kind, "request.created", "status raised a request");
        }
    }

    #[test]
    fn refresh_bundled_installs_updates_stale_same_version_local_app() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: ScopeKind::User, id: None };
        let InstallOutcome::Installed(mut app) =
            begin_install(state, local_package_bytes("dev.mini.notes").unwrap(), scope.clone(), "local", false, true).unwrap()
        else {
            panic!("install")
        };
        let real_sha = app.sha256.clone();
        let real_icon = std::fs::read_to_string(app.dir.join("icon.svg")).unwrap();

        // Simulate an older same-semver unpack living in a version-named directory.
        let legacy_dir = app.dir.with_file_name(&app.version);
        std::fs::rename(&app.dir, &legacy_dir).unwrap();
        app.dir = legacy_dir;
        std::fs::write(app.dir.join("icon.svg"), "<svg stroke=\"currentColor\"/>").unwrap();
        std::fs::write(app.dir.join(".sha256"), "0".repeat(64)).unwrap();
        state.store.app_upsert(&app).unwrap();
        assert!(!find_app(state, &app.id).unwrap().unwrap().enabled);
        assert!(set_enabled(state, &app.id, Some(&scope), true).is_err());
        app.sha256 = "0".repeat(64);
        state.store.app_upsert(&app).unwrap();

        let refreshed = refresh_bundled_installs(state);
        assert_eq!(refreshed, vec!["dev.mini.notes".to_string()]);
        let after = state.store.app_get("dev.mini.notes", &scope).unwrap().unwrap();
        assert_eq!(after.sha256, real_sha);
        assert_eq!(after.installed_at, app.installed_at);
        assert_eq!(std::fs::read_to_string(after.dir.join("icon.svg")).unwrap(), real_icon);
        assert!(refresh_bundled_installs(state).is_empty());
    }

    #[test]
    fn a_package_that_a_power_cut_damaged_is_unpacked_again_and_its_leftovers_go() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: ScopeKind::User, id: None };
        let install = || match begin_install(state, local_package_bytes("dev.mini.notes").unwrap(), scope.clone(), "local", false, true).unwrap() {
            InstallOutcome::Installed(app) => app,
            _ => panic!("install"),
        };
        let app = install();
        let icon = std::fs::read(app.dir.join("icon.svg")).unwrap();
        // As a power cut leaves it: the names are there, and what was in them is not.
        for name in [".sha256", "icon.svg"] {
            std::fs::write(app.dir.join(name), "").unwrap();
        }
        assert_eq!(std::fs::read(install().dir.join("icon.svg")).unwrap(), icon);

        let half = app.dir.with_file_name(".tmp-u_1");
        std::fs::create_dir_all(half.join("ui")).unwrap();
        assert_eq!(sweep_half_unpacked(&state.packages_dir()), 1);
        assert!(!half.exists() && app.dir.exists());
    }

    /// A refresh never runs a data migration (Task 13): a same-version copy that reads another data version is left alone.
    #[test]
    fn refresh_bundled_installs_skips_a_copy_with_another_data_version() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: ScopeKind::User, id: None };
        let InstallOutcome::Installed(mut app) =
            begin_install(state, local_package_bytes("dev.mini.notes").unwrap(), scope.clone(), "local", false, true).unwrap()
        else {
            panic!("install")
        };
        std::fs::write(app.dir.join(".sha256"), "0".repeat(64)).unwrap();
        app.sha256 = "0".repeat(64);
        Arc::make_mut(&mut app.manifest).data_version += 1;
        state.store.app_upsert(&app).unwrap();
        migrate::set_recorded(state, &app.id, app.manifest.data_version).unwrap();

        assert!(refresh_bundled_installs(state).is_empty());
        let after = state.store.app_get("dev.mini.notes", &scope).unwrap().unwrap();
        assert_eq!((after.sha256, after.manifest.data_version), (app.sha256, app.manifest.data_version));
    }

    /// The bundled notes package with `dataVersion` raised to `data_version` (same app version, so a refresh picks it up).
    fn notes_with_data_version(data_version: u32) -> Vec<u8> {
        notes_with(|m| m["dataVersion"] = json!(data_version))
    }

    /// The bundled notes package with its manifest changed by `edit`.
    fn notes_with(edit: impl Fn(&mut Value)) -> Vec<u8> {
        let bytes = local_package_bytes("dev.mini.notes").unwrap();
        let mut zip = zip::ZipArchive::new(Cursor::new(&bytes)).unwrap();
        let mut out = Vec::new();
        {
            let mut w = zip::ZipWriter::new(Cursor::new(&mut out));
            for i in 0..zip.len() {
                let mut f = zip.by_index(i).unwrap();
                let name = f.name().unwrap().to_string();
                let mut body = Vec::new();
                std::io::Read::read_to_end(&mut f, &mut body).unwrap();
                if name == "manifest.json" {
                    let mut m: Value = serde_json::from_slice(&body).unwrap();
                    edit(&mut m);
                    body = m.to_string().into_bytes();
                }
                w.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
                w.write_all(&body).unwrap();
            }
            w.finish().unwrap();
        }
        out
    }

    /// The host the migration call looks into, and the capabilities it found granted while it ran.
    type Probe = std::sync::Arc<std::sync::Mutex<(Option<std::sync::Weak<HostState>>, Vec<String>)>>;

    /// Wraps every stored value as `{ "v2": old }` through the `storage.kv` capability it is given, unless the worker is told to fail.
    struct Wrap {
        fail: bool,
        /// When set, the migration call notes here which capabilities the app had grants for while it ran (ruling 28).
        probe: Option<Probe>,
    }
    impl mini_contract::WorkerExecutor for Wrap {
        fn run(
            &self,
            app: InstalledApp,
            action: String,
            _input: Value,
            actor: mini_contract::Actor,
            ctx: mini_contract::Context,
            _task: Option<String>,
            env: std::sync::Arc<dyn mini_contract::HostEnv>,
        ) -> mini_contract::BoxFuture<'static, MiniResult<Value>> {
            let fail = self.fail;
            let probe = self.probe.clone();
            Box::pin(async move {
                if action != "migrateData" {
                    return Ok(Value::Null);
                }
                if let Some(probe) = probe {
                    let mut p = probe.lock().unwrap();
                    let state = p.0.as_ref().and_then(std::sync::Weak::upgrade).expect("probe state");
                    p.1 = state.store.grant_list(Some(&app.id)).unwrap().into_iter().map(|g| g.capability).collect();
                }
                if fail {
                    return Err(MiniError::internal("cannot convert"));
                }
                let kv = |op: &str, args: Value| env.cap(actor.clone(), app.id.clone(), ctx.clone(), "storage.kv".into(), op.into(), args);
                let mini_contract::CapOutput::Json(list) = kv("list", json!({})).await? else { return Ok(Value::Null) };
                for k in list["keys"].as_array().cloned().unwrap_or_default() {
                    let mini_contract::CapOutput::Json(old) = kv("get", json!({ "key": k })).await? else { continue };
                    kv("set", json!({ "key": k, "value": { "v2": old["value"] } })).await?;
                }
                Ok(json!({ "ok": true }))
            })
        }
    }

    fn refresh_host(fail: bool) -> (tempfile::TempDir, crate::Host, InstalledApp, String) {
        refresh_host_with(Wrap { fail, probe: None })
    }

    fn refresh_host_with(worker: Wrap) -> (tempfile::TempDir, crate::Host, InstalledApp, String) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path())
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .capability(std::sync::Arc::new(mini_caps::kv::KvCap))
            .worker(std::sync::Arc::new(worker))
            .build()
            .unwrap();
        let scope = Scope { kind: ScopeKind::User, id: None };
        let InstallOutcome::Installed(app) = begin_install(&host.state, local_package_bytes("dev.mini.notes").unwrap(), scope, "local", false, true).unwrap() else {
            panic!("install")
        };
        let ns = format!("{}ws_a", migrate::prefix(&app.id));
        host.state.store.kv_set(&ns, "note:1", &json!("milk")).unwrap();
        (dir, host, *app, ns)
    }

    /// Q1: a bundled copy that raises `dataVersion` takes the update's path: the data is migrated before the copy is recorded.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn refresh_bundled_installs_migrates_the_data_of_a_copy_that_raises_the_data_version() {
        let (_dir, host, app, ns) = refresh_host(false);
        let state = &host.state;
        let to = app.manifest.data_version + 1;
        assert_eq!(refresh_one(state, app.clone(), notes_with_data_version(to)), Some(app.id.clone()));
        let after = state.store.app_get(&app.id, &app.scope).unwrap().unwrap();
        assert_eq!(after.manifest.data_version, to);
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!({ "v2": "milk" })));
        let history = crate::updates::history(state, &app.id);
        assert_eq!(history[0]["migrated"], json!({ "from": app.manifest.data_version, "to": to, "workspaces": 1 }), "{history:?}");
        assert!(state.store.kv_get(migrate::JOURNAL_NS, &app.id).unwrap().is_none());
    }

    /// Q1: when that migration fails the installed copy and its data stay exactly as they were, the history says why, and startup
    /// goes on (no panic, no error).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn refresh_bundled_installs_keeps_the_installed_copy_when_the_migration_fails() {
        let (_dir, host, app, ns) = refresh_host(true);
        let state = &host.state;
        let before = state.store.kv_export_namespace_prefix(&migrate::prefix(&app.id)).unwrap();
        assert_eq!(refresh_one(state, app.clone(), notes_with_data_version(app.manifest.data_version + 1)), None);
        let after = state.store.app_get(&app.id, &app.scope).unwrap().unwrap();
        assert_eq!((after.sha256, after.manifest.data_version), (app.sha256.clone(), app.manifest.data_version));
        assert_eq!(state.store.kv_export_namespace_prefix(&migrate::prefix(&app.id)).unwrap(), before);
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!("milk")));
        let history = crate::updates::history(state, &app.id);
        assert_eq!(history[0]["result"], "failed", "{history:?}");
        assert!(history[0]["error"].as_str().unwrap().contains("could not move its data"), "{history:?}");
        assert!(!state.moving.is_held(&app.id));
    }

    /// Fix round 2, item 2: a bundled copy that raises `dataVersion` is held to the same size limit as an update. Data too large to
    /// keep a copy of is not moved: the installed copy and its data stay, nothing runs, and the history says why.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn refresh_bundled_installs_refuses_to_move_data_over_the_copy_limit() {
        let (_dir, host, app, ns) = refresh_host(false);
        let state = &host.state;
        let mb = "x".repeat(1 << 20);
        for i in 0..=(migrate::COPY_MAX_BYTES >> 20) {
            state.store.kv_set(&ns, &format!("big:{i}"), &json!(mb)).unwrap();
        }
        let before = state.store.kv_export_namespace_prefix(&migrate::prefix(&app.id)).unwrap();
        assert_eq!(refresh_one(state, app.clone(), notes_with_data_version(app.manifest.data_version + 1)), None);
        let after = state.store.app_get(&app.id, &app.scope).unwrap().unwrap();
        assert_eq!((after.sha256, after.manifest.data_version), (app.sha256.clone(), app.manifest.data_version));
        assert_eq!(state.store.kv_export_namespace_prefix(&migrate::prefix(&app.id)).unwrap(), before, "no migration ran");
        assert_eq!(migrate::recorded(state, &app.id).unwrap(), app.manifest.data_version);
        let history = crate::updates::history(state, &app.id);
        assert_eq!(history[0]["result"], "failed", "{history:?}");
        assert!(history[0]["error"].as_str().unwrap().contains("exceeds the 16 MiB limit"), "{history:?}");
        assert!(state.store.kv_get(migrate::JOURNAL_NS, &app.id).unwrap().is_none());
    }

    /// Reach a precise stored size without assuming how much the profile's sealing adds to JSON.
    /// Reserve one small value and extend its ASCII key for the last few bytes. All values, even
    /// after Wrap adds its object, stay below the individual storage.kv limit.
    fn fill_migration_namespace(state: &HostState, ns: &str, target: i64) {
        let usage = || state.store.kv_usage(ns).unwrap().1;
        state.store.kv_set(ns, "pad", &Value::Null).unwrap();
        for i in 0..100 {
            let remaining = target - usage();
            assert!(remaining >= 0, "fixture exceeded its stored-size target");
            if remaining <= 500 {
                let key = format!("pad{}", "x".repeat(remaining as usize));
                state.store.kv_delete(ns, "pad").unwrap();
                state.store.kv_set(ns, &key, &Value::Null).unwrap();
                assert_eq!(usage(), target);
                return;
            }
            let n = (remaining / 2).min(512 * 1024) as usize;
            state.store.kv_set(ns, &format!("chunk:{i}"), &Value::String("x".repeat(n))).unwrap();
        }
        panic!("could not reach the stored-size target");
    }

    /// A single migration budget covers every install. Run the cases serially to bound peak
    /// memory while the journal and probation record contain full sealed copies.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn cross_scope_migration_at_15_16_and_17_mib_of_stored_data() {
        const MIB: i64 = 1024 * 1024;
        assert_eq!(migrate::COPY_MAX_BYTES, 16 * MIB);
        for size in [15 * MIB, 16 * MIB, 17 * MIB] {
            let (_dir, host, app, workspace) = refresh_host(false);
            let state = &host.state;
            let ws = Scope { kind: ScopeKind::Workspace, id: Some("ws_a".into()) };
            let InstallOutcome::Installed(other) = begin_install(state, local_package_bytes(&app.id).unwrap(), ws.clone(), "local", false, true).unwrap() else {
                panic!("install in a workspace")
            };
            let pre = migrate::prefix(&app.id);
            let personal = format!("{pre}local:ws_personal");
            state.store.kv_set(&personal, "note:1", &json!("tea")).unwrap();
            for ns in [&personal, &workspace] {
                fill_migration_namespace(state, ns, size / 2);
            }
            let (keys, stored) = state.store.kv_usage(&pre).unwrap();
            assert_eq!(stored, size);
            let before = migrate::data_digest(state, &app.id).unwrap();
            let from = app.manifest.data_version;
            let to = from + 1;
            let package = parse_package(notes_with(|m| {
                m["version"] = json!("9.9.9");
                m["dataVersion"] = json!(to);
            })).unwrap();
            let info = crate::updates::UpdateInfo { from: app.version.clone(), added: vec![], via: "click".into() };
            let result = finish_update(state, package, app.scope.clone(), "local", false, info);
            assert!(state.store.kv_get(migrate::JOURNAL_NS, &app.id).unwrap().is_none());
            if size > migrate::COPY_MAX_BYTES {
                let err = result.unwrap_err();
                let detail = err.detail.unwrap();
                assert_eq!(detail["reason"], "data_too_large");
                assert_eq!(detail["bytes"], size);
                assert_eq!(detail["limit"], migrate::COPY_MAX_BYTES);
                assert_eq!(detail["storedKeys"], keys);
                assert_eq!(detail["overByBytes"], MIB);
                assert_eq!(detail["fromDataVersion"], from);
                assert_eq!(detail["toDataVersion"], to);
                assert_eq!(detail["affectedScopes"], json!(["user", "workspace:ws_a"]));
                assert_eq!(migrate::data_digest(state, &app.id).unwrap(), before);
                assert_eq!(migrate::recorded(state, &app.id).unwrap(), from);
                for copy in [&app, other.as_ref()] {
                    let current = state.store.app_get(&app.id, &copy.scope).unwrap().unwrap();
                    assert_eq!(current.sha256, copy.sha256);
                    migrate::check_open(state, &current).unwrap();
                }
                // A newer app version that reads the current format still passes preflight.
                let compatible = parse_package(notes_with(|m| m["version"] = json!("9.9.9"))).unwrap();
                migrate::check_before(state, Some(&app), &compatible.manifest).unwrap();
                continue;
            }
            result.unwrap();
            assert_eq!(migrate::recorded(state, &app.id).unwrap(), to);
            assert_eq!(state.store.kv_get(&workspace, "note:1").unwrap(), Some(json!({"v2": "milk"})));
            assert_eq!(state.store.kv_get(&personal, "note:1").unwrap(), Some(json!({"v2": "tea"})));
            assert_eq!(migrate::check_open(state, &other).unwrap_err().detail.unwrap()["reason"], "data_moved_on");
            if size == 16 * MIB {
                // The exact boundary admits the update. Restore both namespaces byte-for-byte.
                crate::updates::rollback(state, &app.id, &app.scope, "test rollback").unwrap();
                assert_eq!(migrate::data_digest(state, &app.id).unwrap(), before);
                assert_eq!(migrate::recorded(state, &app.id).unwrap(), from);
                migrate::check_open(state, &other).unwrap();
                // A final workspace edit lands between the next preflight and the write hold.
                let mut candidate = app.clone();
                Arc::make_mut(&mut candidate.manifest).data_version = to;
                migrate::check_before(state, Some(&app), &candidate.manifest).unwrap();
                state.store.kv_set(&workspace, "late", &json!("keep this")).unwrap();
                let hold = migrate::Hold::new(state, &app.id);
                let Err(why) = migrate::run(state, &hold, Some(&app), &candidate) else {
                    panic!("a late edit crossed the copy limit")
                };
                assert!(why.contains("exceeds the 16 MiB limit"), "{why}");
                assert_eq!(state.store.kv_get(&workspace, "late").unwrap(), Some(json!("keep this")));
                assert_eq!(migrate::recorded(state, &app.id).unwrap(), from);
            } else {
                let moved = migrate::data_digest(state, &app.id).unwrap();
                assert_eq!(refresh_one(state, *other, notes_with_data_version(to)), Some(app.id.clone()));
                let err = crate::updates::rollback(state, &app.id, &app.scope, "test rollback").unwrap_err();
                assert_eq!(err.detail.unwrap()["reason"], "data_in_use");
                assert_eq!(migrate::data_digest(state, &app.id).unwrap(), moved);
                assert_eq!(migrate::recorded(state, &app.id).unwrap(), to);
            }
            assert!(state.store.kv_get(migrate::JOURNAL_NS, &app.id).unwrap().is_none());
        }
    }

    /// Fix round 2, item 5: an uninstall that removes the data while that data is being moved is refused in plain words before
    /// anything is removed: the app stays installed with its grants and its data, and the same uninstall works once it is done.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_uninstall_that_removes_the_data_waits_for_a_migration_in_progress() {
        let (_dir, host, app, ns) = refresh_host(false);
        let state = &host.state;
        let grants = state.store.grant_list(Some(&app.id)).unwrap().len();
        {
            let _hold = migrate::Hold::new(state, &app.id);
            let err = uninstall(state, &app.id, &app.scope, true).unwrap_err();
            assert_eq!(err.message, format!("{} is updating; try again in a moment.", app.manifest.name));
            assert!(state.store.app_get(&app.id, &app.scope).unwrap().is_some(), "still installed");
            assert_eq!(state.store.grant_list(Some(&app.id)).unwrap().len(), grants, "grants kept");
            assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!("milk")), "data kept");
        }
        uninstall(state, &app.id, &app.scope, true).unwrap();
        assert!(state.store.app_get(&app.id, &app.scope).unwrap().is_none());
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), None);
    }

    /// Important (fix round 2): the data is shared by every scope's copy, so it is migrated once. The first copy to raise
    /// `dataVersion` moves it; the second finds it already in the new shape and does not move it again. Until it is updated,
    /// the other scope's older copy does not open (ruling 29).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_data_shared_by_two_scopes_is_migrated_once() {
        let (_dir, host, app, ns) = refresh_host(false);
        let state = &host.state;
        let ws = Scope { kind: ScopeKind::Workspace, id: Some("ws_a".into()) };
        let InstallOutcome::Installed(other) = begin_install(state, local_package_bytes("dev.mini.notes").unwrap(), ws.clone(), "local", false, true).unwrap() else {
            panic!("install in a workspace")
        };
        let to = app.manifest.data_version + 1;
        assert_eq!(refresh_one(state, app.clone(), notes_with_data_version(to)), Some(app.id.clone()));
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!({ "v2": "milk" })));
        assert_eq!(migrate::recorded(state, &app.id).unwrap(), to);
        let e = migrate::check_open(state, &other).unwrap_err();
        assert!(e.message.contains("in workspace ws_a cannot open its data"), "{}", e.message);

        assert_eq!(refresh_one(state, *other, notes_with_data_version(to)), Some(app.id.clone()));
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!({ "v2": "milk" })), "not wrapped a second time");
        let after = state.store.app_get(&app.id, &ws).unwrap().unwrap();
        assert_eq!(after.manifest.data_version, to);
        migrate::check_open(state, &after).unwrap();
        let migrated = crate::updates::history(state, &app.id).iter().filter(|h| !h["migrated"].is_null()).count();
        assert_eq!(migrated, 1, "the history records one migration");
    }

    /// Ruling 28: the migration runs before the new version's grants are written, so it runs under none of them; they exist once
    /// the new version is recorded.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_new_versions_grants_are_written_after_the_migration() {
        let probe = std::sync::Arc::new(std::sync::Mutex::new((None, Vec::new())));
        let (_dir, host, app, _ns) = refresh_host_with(Wrap { fail: false, probe: Some(probe.clone()) });
        let state = &host.state;
        probe.lock().unwrap().0 = Some(std::sync::Arc::downgrade(&host.state));
        let to = app.manifest.data_version + 1;
        let bytes = notes_with(|m| {
            m["dataVersion"] = json!(to);
            m["capabilities"].as_array_mut().unwrap().push(json!({ "id": "net.fetch", "reason": "Sync", "constraints": { "hosts": ["example.test"] } }));
        });
        let pkg = parse_package(bytes).unwrap();
        let accepted = ["net.fetch".to_string()];
        finish_install_with(state, pkg, app.scope.clone(), "local", false, Accepted::Ids(&accepted), None).unwrap();
        let during = probe.lock().unwrap().1.clone();
        assert!(!during.iter().any(|c| c == "net.fetch"), "no new grant during the migration: {during:?}");
        let after: Vec<String> = state.store.grant_list(Some(&app.id)).unwrap().into_iter().map(|g| g.capability).collect();
        assert!(after.iter().any(|c| c == "net.fetch"), "the grant exists once the version is recorded: {after:?}");
    }

    /// Removing the data on uninstall leaves it in no shape but the remaining copies' (none: version 0), so a fresh install of an
    /// older version is not refused afterwards.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_uninstall_that_removes_the_data_resets_its_data_version() {
        let (_dir, host, app, _ns) = refresh_host(false);
        let state = &host.state;
        assert_eq!(refresh_one(state, app.clone(), notes_with_data_version(app.manifest.data_version + 2)), Some(app.id.clone()));
        uninstall(state, &app.id, &app.scope, true).unwrap();
        assert_eq!(migrate::recorded(state, &app.id).unwrap(), 0);
        let InstallOutcome::Installed(_) = begin_install(state, local_package_bytes("dev.mini.notes").unwrap(), app.scope.clone(), "local", false, true).unwrap() else {
            panic!("reinstall")
        };
    }
    /// Ruling 29: a rollback that would put the data back to an older shape is refused while another scope's copy already reads
    /// the moved shape; the new version and the data stay. With no such copy the rollback records the earlier data version.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_rollback_is_refused_while_another_scope_reads_the_moved_data() {
        let (_dir, host, app, ns) = refresh_host(false);
        let state = &host.state;
        let ws = Scope { kind: ScopeKind::Workspace, id: Some("ws_a".into()) };
        let InstallOutcome::Installed(other) = begin_install(state, local_package_bytes("dev.mini.notes").unwrap(), ws.clone(), "local", false, true).unwrap() else {
            panic!("install in a workspace")
        };
        let to = app.manifest.data_version + 1;
        let newer = notes_with(|m| {
            m["version"] = json!("9.9.9");
            m["dataVersion"] = json!(to);
        });
        let info = crate::updates::UpdateInfo { from: app.version.clone(), added: vec![], via: "click".into() };
        finish_install_with(state, parse_package(newer).unwrap(), app.scope.clone(), "local", false, Accepted::Keep, Some(info)).unwrap();
        assert_eq!(refresh_one(state, *other, notes_with_data_version(to)), Some(app.id.clone()), "the workspace copy now reads the moved data");

        let e = crate::updates::rollback(state, &app.id, &app.scope, "screen blank").unwrap_err();
        assert_eq!(e.detail.as_ref().unwrap()["reason"], "data_in_use", "{}", e.message);
        assert!(e.message.contains("in workspace:ws_a already reads the data 9.9.9 moved"), "{}", e.message);
        assert_eq!(state.store.app_get(&app.id, &app.scope).unwrap().unwrap().version, "9.9.9");
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!({ "v2": "milk" })));
        assert_eq!(migrate::recorded(state, &app.id).unwrap(), to);
    }

    /// A version from a file that changes the shape of the data is an update too: the version before and its data stay for a day.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_file_that_moves_the_data_can_be_taken_back() {
        let (_dir, host, app, ns) = refresh_host(false);
        let state = &host.state;
        let newer = notes_with(|m| {
            m["version"] = json!("9.9.9");
            m["dataVersion"] = json!(app.manifest.data_version + 1);
        });
        let now = finish_install_with(state, parse_package(newer).unwrap(), app.scope.clone(), "local", false, Accepted::Keep, None).unwrap();
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!({ "v2": "milk" })));
        crate::updates::rollback_by_person(state, &app.id, &app.scope, &now.sha256, now.installed_at).unwrap();
        assert_eq!(state.store.app_get(&app.id, &app.scope).unwrap().unwrap().version, app.version);
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!("milk")));
    }

    /// With no other copy reading the moved data, the rollback puts it back and records the earlier data version.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_rollback_records_the_earlier_data_version() {
        let (_dir, host, app, ns) = refresh_host(false);
        let state = &host.state;
        let to = app.manifest.data_version + 1;
        let newer = notes_with(|m| {
            m["version"] = json!("9.9.9");
            m["dataVersion"] = json!(to);
        });
        let info = crate::updates::UpdateInfo { from: app.version.clone(), added: vec![], via: "click".into() };
        finish_install_with(state, parse_package(newer).unwrap(), app.scope.clone(), "local", false, Accepted::Keep, Some(info)).unwrap();
        assert_eq!(migrate::recorded(state, &app.id).unwrap(), to);
        crate::updates::rollback(state, &app.id, &app.scope, "screen blank").unwrap();
        assert_eq!(state.store.kv_get(&ns, "note:1").unwrap(), Some(json!("milk")));
        assert_eq!(migrate::recorded(state, &app.id).unwrap(), app.manifest.data_version);
        assert!(state.store.kv_get(migrate::JOURNAL_NS, &app.id).unwrap().is_none(), "the rollback's journal is cleared");
    }
}
