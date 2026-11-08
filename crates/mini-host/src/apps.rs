//! Package manager: parse/verify `.minipkg`, install review, unpack, scopes, settings, local catalog.

use crate::state::{sha256_hex, HostState, PendingReview};
use include_dir::{include_dir, Dir};
use mini_contract::{
    new_id, now_ms, Actor, Context, ErrorCode, Event, Grant, InstalledApp, Manifest, MiniError, MiniResult, RuleDecision,
    Scope, ScopeKind, AUTO_GRANTED,
};
use serde_json::{json, Value};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};

pub const MAX_PACKAGE_BYTES: usize = 50 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 200 * 1024 * 1024;
const MAX_ENTRIES: usize = 10_000;
const REVIEW_TTL_MS: i64 = 60 * 60 * 1000;

pub static LOCAL_PACKAGES: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/../../packages");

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
    if let Some(ui) = &manifest.entry.ui {
        check_entry_name(ui)?;
        if zip.by_name(ui).is_err() {
            return Err(bad(format!("entry.ui {ui} is missing from the package")));
        }
    }
    if let Some(w) = &manifest.entry.worker {
        check_entry_name(w)?;
        if zip.by_name(w).is_err() {
            return Err(bad(format!("entry.worker {w} is missing from the package")));
        }
    }
    if let Some(min) = &manifest.min_host {
        if let (Ok(min), Ok(me)) = (semver::Version::parse(min), semver::Version::parse(env!("CARGO_PKG_VERSION"))) {
            if min > me {
                return Err(bad(format!("This app needs Mini {min} or newer.")));
            }
        }
    }
    let sha256 = sha256_hex(&bytes);
    Ok(ParsedPackage { manifest, sha256, bytes })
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

/// Unpack to `<profile>/packages/<id>/<version>/` (atomic rename). Reuses an identical existing unpack.
pub fn unpack(state: &HostState, pkg: &ParsedPackage) -> MiniResult<PathBuf> {
    let base = state.packages_dir().join(&pkg.manifest.id);
    let dest = base.join(&pkg.manifest.version);
    let marker = dest.join(".sha256");
    if dest.is_dir() && std::fs::read_to_string(&marker).map(|s| s.trim() == pkg.sha256).unwrap_or(false) {
        return Ok(dest);
    }
    let io = |e: std::io::Error| MiniError::internal(format!("Could not unpack the package: {e}"));
    std::fs::create_dir_all(&base).map_err(io)?;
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
    if dest.exists() {
        let _ = std::fs::remove_dir_all(&dest);
    }
    std::fs::rename(&tmp, &dest).map_err(io)?;
    Ok(dest)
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
        ScopeKind::Org => Some(id.or(ctx.org).ok_or_else(|| bad("No active organization."))?),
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
    match app.scope.kind {
        ScopeKind::User => true,
        ScopeKind::Workspace => app.scope.id.as_deref() == Some(ctx.workspace.as_str()),
        ScopeKind::Project => ctx.project.is_some() && app.scope.id == ctx.project,
        ScopeKind::Org => ctx.org.is_some() && app.scope.id == ctx.org,
        ScopeKind::Public => false,
    }
}

/// Which of two installs of one app runs: an enabled install beats a disabled one (a switched-off copy must not hide a working
/// one), then the more specific scope (project > workspace > organisation > personal).
fn runs_before(a: &InstalledApp, b: &InstalledApp) -> bool {
    (a.enabled, scope_rank(&a.scope)) > (b.enabled, scope_rank(&b.scope))
}

/// Apps visible in a context = user ∪ workspace ∪ project ∪ org(required). One entry per app id: the enabled install of the
/// most specific scope wins. Includes disabled apps (callers filter).
pub fn visible_apps(state: &HostState, ctx: &Context) -> MiniResult<Vec<InstalledApp>> {
    let mut out: Vec<InstalledApp> = Vec::new();
    for app in state.store.app_list()? {
        if !in_context(&app, ctx) {
            continue;
        }
        if let Some(existing) = out.iter_mut().find(|a| a.id == app.id) {
            if runs_before(&app, existing) {
                *existing = app;
            }
        } else {
            out.push(app);
        }
    }
    Ok(out)
}

/// Every install of the apps visible in `ctx`, grouped by app id (the order of `visible_apps`), most specific scope first.
/// The first install of each group is the one that runs here (see `visible_apps`).
pub fn visible_installs(state: &HostState, ctx: &Context) -> MiniResult<Vec<(String, Vec<InstalledApp>)>> {
    let mut groups: Vec<(String, Vec<InstalledApp>)> = Vec::new();
    for app in state.store.app_list()? {
        if !in_context(&app, ctx) {
            continue;
        }
        match groups.iter_mut().find(|(id, _)| *id == app.id) {
            Some((_, v)) => v.push(app),
            None => groups.push((app.id.clone(), vec![app])),
        }
    }
    for (_, v) in groups.iter_mut() {
        v.sort_by(|a, b| (b.enabled, scope_rank(&b.scope)).cmp(&(a.enabled, scope_rank(&a.scope))));
    }
    Ok(groups)
}

/// `GET /api/v1/apps`: one row per app id (the install that runs in this context), plus `installs`, one entry per
/// install scope in this context (`scope`, `version`, `enabled`, `required`, `source`, `active`). Uninstalling or
/// disabling one scope never touches another.
pub fn list_json(state: &HostState, ctx: &Context) -> MiniResult<Vec<Value>> {
    Ok(visible_installs(state, ctx)?
        .into_iter()
        .map(|(_, installs)| {
            let mut v = app_json(&installs[0]);
            v["installs"] = Value::Array(
                installs
                    .iter()
                    .enumerate()
                    .map(|(i, a)| json!({ "scope": a.scope, "version": a.version, "enabled": a.enabled, "required": a.required, "source": a.source, "active": i == 0 }))
                    .collect(),
            );
            v
        })
        .collect())
}

pub fn visible_app(state: &HostState, ctx: &Context, id: &str) -> MiniResult<Option<InstalledApp>> {
    Ok(visible_apps(state, ctx)?.into_iter().find(|a| a.id == id))
}

/// The install of `id` most relevant now: visible in the current context, else any install.
pub fn find_app(state: &HostState, id: &str) -> MiniResult<Option<InstalledApp>> {
    let ctx = state.current_context()?;
    if let Some(a) = visible_app(state, &ctx, id)? {
        return Ok(Some(a));
    }
    Ok(state.store.apps_by_id(id)?.into_iter().next())
}

pub fn app_json(app: &InstalledApp) -> Value {
    json!({
        "id": app.id,
        "version": app.version,
        "name": app.manifest.name,
        "icon": format!("/api/v1/apps/{}/icon", app.id),
        "kind": app.manifest.effective_kind(),
        "manifest": app.manifest,
        "scope": app.scope,
        "enabled": app.enabled,
        "required": app.required,
        "source": app.source,
        "sha256": app.sha256,
        "installedAt": app.installed_at,
    })
}

pub(crate) fn capability_label(c: &mini_contract::CapabilityRequest) -> String {
    let as_agent = c.constraints.get("as").and_then(|v| v.as_str()) == Some("agent");
    match c.id.as_str() {
        "actions.invoke" if as_agent => "Can act as your agent".into(),
        "actions.invoke" => "Can use actions of other apps".into(),
        "storage.kv" => "Keep its own data".into(),
        "storage.person" => "Keep notes that follow you into every workspace (never shared with an organization)".into(),
        "host.fs" => {
            let mode = c.constraints.get("mode").and_then(|v| v.as_str()).unwrap_or("r");
            let roots = c.constraints.get("roots").map(|v| v.to_string()).unwrap_or_else(|| "[]".into());
            format!("{} files in {roots}", if mode == "rw" { "Read and change" } else { "Read" })
        }
        "host.pty" => "Open terminals on this computer".into(),
        "host.process" => "Run programs on this computer".into(),
        "host.service" => {
            let cmds = c.constraints.get("commands").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", ")).filter(|s| !s.is_empty());
            match cmds {
                Some(cmds) => format!("Run helper programs in the background: {cmds}"),
                None => "Run helper programs in the background".into(),
            }
        }
        "net.fetch" => format!(
            "Connect to {}",
            c.constraints.get("hosts").map(|v| v.to_string()).unwrap_or_else(|| "the internet".into())
        ),
        "host.webview" => "Show web pages".into(),
        "host.metrics" if c.constraints.get("manage").and_then(|v| v.as_bool()) == Some(true) => {
            "See how much memory, processor and disk space Mini itself uses (never other programs), open the folder of its caches and clear the ones it can rebuild".into()
        }
        "host.metrics" => "See how much memory, processor and disk space Mini itself uses (never other programs)".into(),
        "system.read" => crate::sysread::review_label(&c.constraints),
        "vault" => "Ask you each time before it fills or lists your saved passwords and keys".into(),
        "model" => "Use your AI models".into(),
        "notify" => "Show notifications".into(),
        "portal.api" => "Act on your organization's portal".into(),
        "shell.views" => "Open other apps and hand them what to do (for example, ask the Agent)".into(),
        "schedule" => "Run its own actions on a schedule while Mini is open".into(),
        "device.microphone" => "Use your microphone while you talk to it".into(),
        "activity.read" => "Read the activity log".into(),
        "browser.data" => "Read browser history and bookmarks".into(),
        other => other.into(),
    }
}

pub fn review_json(r: &PendingReview) -> Value {
    let m = &r.manifest;
    let caps: Vec<Value> = m
        .capabilities
        .iter()
        .map(|c| {
            json!({
                "id": c.id,
                "reason": c.reason,
                "constraints": c.constraints,
                "label": capability_label(c),
                "autoGranted": AUTO_GRANTED.contains(&c.id.as_str()),
                // Accepting it does not allow silent use: each use raises a request (CONTRACT § 3).
                "perUse": c.id == "vault",
            })
        })
        .collect();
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
    if let Some(u) = &r.update {
        // An update: `added` are the permissions the new version asks for that the installed one did not (the shell marks them).
        out["update"] = json!({ "from": u.from, "to": m.version, "added": u.added, "via": u.via });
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

/// Where a package came from, for takeover checks: the bundled and portal catalogs count as one
/// class when the publisher is the same (an org template may install the app you already have).
fn source_class(source: &str) -> &str {
    if source == "local" || source.starts_with("portal:") {
        "catalog"
    } else {
        source
    }
}

/// An install of `manifest.id` from another publisher or source would take over an existing app
/// (its grants, data and identity). Returns a description of the existing install it would replace.
fn takeover_of(state: &HostState, manifest: &Manifest, source: &str) -> MiniResult<Option<Value>> {
    for prev in state.store.apps_by_id(&manifest.id)? {
        let other_publisher = prev.manifest.publisher.id != manifest.publisher.id;
        let other_source = prev.source != source && source_class(&prev.source) != source_class(source);
        if other_publisher || other_source {
            return Ok(Some(json!({
                "appId": prev.id,
                "name": prev.manifest.name,
                "version": prev.version,
                "publisher": prev.manifest.publisher.name,
                "publisherId": prev.manifest.publisher.id,
                "source": prev.source,
                "scope": prev.scope,
            })));
        }
    }
    Ok(None)
}

/// Action ids are global: refuse a package that declares one another installed app declares.
fn check_action_ids(state: &HostState, manifest: &Manifest) -> MiniResult<()> {
    for other in state.store.app_list()? {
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
    let pkg = parse_package(bytes)?;
    check_action_ids(state, &pkg.manifest)?;
    let replaces = takeover_of(state, &pkg.manifest, source)?;
    if let (Some(prev), false) = (&replaces, replace) {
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
    let needs_review = replaces.is_some() || pkg.manifest.capabilities.iter().any(|c| !AUTO_GRANTED.contains(&c.id.as_str()));
    if !needs_review || (auto_accept && replaces.is_none()) {
        let accepted: Vec<String> = pkg.manifest.capabilities.iter().map(|c| c.id.clone()).collect();
        return Ok(InstallOutcome::Installed(Box::new(finish_install(state, pkg, scope, source, required, &accepted)?)));
    }
    let review = PendingReview {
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

pub fn confirm_install(state: &HostState, review_id: &str, accepted: &[String]) -> MiniResult<InstalledApp> {
    let review = state
        .reviews
        .lock()
        .unwrap()
        .remove(review_id)
        .ok_or_else(|| MiniError::not_found("This install review expired. Start the install again."))?;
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
    let dir = unpack(state, &pkg)?;
    let previous = state.store.app_get(&pkg.manifest.id, &scope)?;
    let old_grants: Vec<Grant> = state.store.grant_list(Some(&pkg.manifest.id))?.into_iter().filter(|g| g.scope == scope).collect();
    let app = InstalledApp {
        id: pkg.manifest.id.clone(),
        version: pkg.manifest.version.clone(),
        manifest: pkg.manifest,
        scope: scope.clone(),
        enabled: previous.as_ref().map(|p| p.enabled).unwrap_or(true),
        required: required || previous.as_ref().map(|p| p.required).unwrap_or(false),
        source: source.into(),
        sha256: pkg.sha256,
        installed_at: now_ms(),
        dir,
    };
    // Grants for this scope are replaced by this install's decisions.
    state.store.grants_delete_for_app(&app.id, Some(&scope))?;
    for c in &app.manifest.capabilities {
        if AUTO_GRANTED.contains(&c.id.as_str()) {
            continue;
        }
        let (decision, granted_by, expires_at) = match &accepted {
            Accepted::Ids(ids) => (if ids.iter().any(|a| a == &c.id) { RuleDecision::Allow } else { RuleDecision::Deny }, "user".to_string(), None),
            Accepted::Keep => match old_grants.iter().find(|g| g.capability == c.id) {
                Some(g) => (g.decision, g.granted_by.clone(), g.expires_at),
                None => (RuleDecision::Deny, "user".to_string(), None),
            },
        };
        state.store.grant_insert(&Grant {
            id: new_id("gr"),
            app_id: app.id.clone(),
            capability: c.id.clone(),
            constraints: Value::Object(c.constraints.clone()),
            scope: scope.clone(),
            decision,
            granted_by,
            created_at: now_ms(),
            expires_at,
        })?;
    }
    // A start check before the new version goes live: if it cannot start, the old one stays exactly as it was.
    if let (Some(prev), Some(_)) = (&previous, &update) {
        if let Err(why) = crate::updates::start_check(&app) {
            // Grants were replaced above; put them back and drop the unpacked files of the new version.
            state.store.grants_delete_for_app(&app.id, Some(&scope))?;
            for g in &old_grants {
                state.store.grant_insert(g)?;
            }
            if prev.dir != app.dir {
                remove_dir_if_unused(state, &app.dir);
            }
            let msg = format!("{} {} could not start ({why}), so {} stays.", app.manifest.name, app.version, prev.version);
            crate::updates::record_failure(state, &app.id, &app.version, &msg, &prev.version);
            return Err(MiniError::new(ErrorCode::Conflict, msg).with_detail(json!({ "reason": "update_failed", "version": app.version, "kept": prev.version })));
        }
    }
    state.store.app_upsert(&app)?;
    match (previous, &update) {
        // An update keeps the old files and grants for the rollback (updates.rs).
        (Some(prev), Some(info)) => crate::updates::on_updated(state, &prev, &app, old_grants, info),
        (Some(prev), None) if prev.dir != app.dir => remove_dir_if_unused(state, &prev.dir),
        _ => {}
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
    state.emit(Event::new("apps.changed", json!({ "appId": app.id, "change": "installed" })));
    Ok(app)
}

pub(crate) fn remove_unused_dir(state: &HostState, dir: &Path) {
    remove_dir_if_unused(state, dir)
}

fn remove_dir_if_unused(state: &HostState, dir: &Path) {
    let in_use = state.store.app_list().map(|l| l.iter().any(|a| a.dir == dir)).unwrap_or(true);
    if !in_use && dir.starts_with(state.packages_dir()) {
        let _ = std::fs::remove_dir_all(dir);
        if let Some(parent) = dir.parent() {
            let _ = std::fs::remove_dir(parent); // only if empty
        }
    }
}

pub fn uninstall(state: &HostState, id: &str, scope: &Scope, purge: bool) -> MiniResult<()> {
    let app = state.store.app_get(id, scope)?.ok_or_else(|| MiniError::not_found("That app is not installed there."))?;
    state.store.app_delete(id, scope)?;
    state.store.grants_delete_for_app(id, Some(scope))?;
    let remaining = state.store.apps_by_id(id)?;
    if remaining.is_empty() {
        forget_sessions(state, id);
        state.store.tokens_delete_for_app(id)?;
        state.store.grants_delete_for_app(id, None)?;
    }
    if purge {
        state.store.kv_delete_namespace_prefix(&format!("app:{id}:"))?;
        state.store.kv_delete("core:app-settings", id)?;
        crate::sidebar::purge_app(state, id)?;
    }
    if app.source != "dev" {
        remove_dir_if_unused(state, &app.dir);
    }
    state.log(
        &Actor::User,
        Some(id),
        "app.uninstalled",
        None,
        format!("Removed {} ({})", app.manifest.name, scope_label(scope)),
        "ok",
        json!({ "purge": purge }),
        None,
        None,
    );
    state.emit(Event::new("apps.changed", json!({ "appId": id, "change": "uninstalled" })));
    Ok(())
}

pub fn set_enabled(state: &HostState, id: &str, scope: Option<&Scope>, enabled: bool) -> MiniResult<()> {
    let targets: Vec<InstalledApp> = match scope {
        Some(s) => state.store.app_get(id, s)?.into_iter().collect(),
        None => find_app(state, id)?.into_iter().collect(),
    };
    let app = targets.into_iter().next().ok_or_else(|| MiniError::not_found("That app is not installed."))?;
    state.store.app_set_enabled(id, &app.scope, enabled)?;
    if !enabled {
        state.store.tokens_delete_for_app(id)?;
        forget_sessions(state, id);
    }
    state.emit(Event::new("apps.changed", json!({ "appId": id, "change": if enabled { "enabled" } else { "disabled" } })));
    Ok(())
}

/// End everything an app is doing now without disabling it (`POST /api/v1/apps/{id}/stop`, CR F5):
/// running worker calls, the terminals it owns, UI-handled invocations waiting on its views, its app
/// and agent-run tokens (open views must fetch new ones), and its island.
pub fn stop_app(state: &HostState, id: &str) -> MiniResult<Value> {
    let app = find_app(state, id)?.ok_or_else(|| MiniError::not_found("That app is not installed."))?;
    let worker_calls = state.worker.as_ref().map(|w| w.stop(id)).unwrap_or(0);
    let terminals = state.pty.as_ref().map(|p| p.kill_owned(id)).unwrap_or(0);
    let mut ui_invocations = 0;
    {
        let mut pending = state.ui_pending.lock().unwrap();
        let ids: Vec<String> = pending.iter().filter(|(_, p)| p.app_id == id).map(|(k, _)| k.clone()).collect();
        for k in ids {
            if let Some(p) = pending.remove(&k) {
                let _ = p.tx.send(Err(MiniError::new(ErrorCode::Conflict, format!("{} was stopped.", app.manifest.name))));
                ui_invocations += 1;
            }
        }
    }
    let tokens = state.store.tokens_delete_for_app(id)?;
    forget_sessions(state, id);
    // Questions its runs asked can no longer be answered into a run that is gone.
    crate::dispatch::expire_questions(state, None, Some(id));
    state.emit(Event::new("island", json!({ "appId": id, "state": "rest", "text": "", "progress": null })).for_app(id));
    state.emit(Event::new("apps.changed", json!({ "appId": id, "change": "stopped" })));
    state.log(
        &Actor::User,
        Some(id),
        "app.stopped",
        None,
        format!("Stopped {}", app.manifest.name),
        "ok",
        json!({ "workerCalls": worker_calls, "terminals": terminals, "uiInvocations": ui_invocations, "tokens": tokens }),
        None,
        None,
    );
    Ok(json!({ "id": id, "stopped": { "workerCalls": worker_calls, "terminals": terminals, "uiInvocations": ui_invocations, "tokens": tokens } }))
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
    check_action_ids(state, &manifest)?;
    let scope = Scope { kind: ScopeKind::User, id: None };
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
    let app = InstalledApp {
        id: manifest.id.clone(),
        version: manifest.version.clone(),
        manifest,
        scope,
        enabled: true,
        required: false,
        source: "dev".into(),
        sha256: sha256_hex(&raw),
        installed_at: now_ms(),
        dir: folder.canonicalize().map_err(|e| bad(e.to_string()))?,
    };
    state.store.app_upsert(&app)?;
    state.emit(Event::new("apps.changed", json!({ "appId": app.id, "change": "installed" })));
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
    let stored = state.store.kv_get("core:app-settings", &app.id)?.unwrap_or_else(|| json!({}));
    let mut out = serde_json::Map::new();
    for def in &app.manifest.settings {
        let v = stored.get(&def.key).cloned().or_else(|| def.default.clone()).unwrap_or(Value::Null);
        // Secret settings are never echoed to UIs; only whether they are set.
        if def.kind == "secret" && mask_secrets {
            out.insert(def.key.clone(), json!({ "set": !v.is_null() }));
        } else {
            out.insert(def.key.clone(), v);
        }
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
        let ok = v.is_null()
            || match def.kind.as_str() {
                "string" | "secret" => v.is_string(),
                "number" => v.is_number(),
                "boolean" => v.is_boolean(),
                "enum" => v.as_str().map(|s| def.options.iter().any(|o| o == s)).unwrap_or(false),
                _ => true,
            };
        if !ok {
            return Err(bad(format!("{} has the wrong type (expected {}).", def.title, def.kind)));
        }
        if v.is_null() {
            stored.as_object_mut().map(|m| m.remove(k));
        } else {
            stored[k] = v.clone();
        }
    }
    state.store.kv_set("core:app-settings", &app.id, &stored)?;
    let current = app_settings(state, app)?;
    state.emit(Event::new("app.settings", json!({ "appId": app.id, "settings": current })).for_app(&app.id));
    Ok(current)
}

// ---------------------------------------------------------------- local catalog

#[derive(Debug, Clone)]
pub struct LocalListing {
    pub package_id: String,
    pub version: String,
    pub sha256: Option<String>,
    pub manifest: Manifest,
    /// What the packer wrote for the Library (`listing` of the entry in catalog.json): summary, keywords, screenshots.
    pub listing: Option<Value>,
}

pub fn local_catalog() -> Vec<LocalListing> {
    let Some(file) = LOCAL_PACKAGES.get_file("catalog.json") else { return Vec::new() };
    let Ok(items) = serde_json::from_slice::<Vec<Value>>(file.contents()) else {
        tracing::warn!("packages/catalog.json is not valid; local catalog is empty");
        return Vec::new();
    };
    items
        .into_iter()
        .filter_map(|it| {
            let manifest: Manifest = serde_json::from_value(it.get("manifest")?.clone()).ok()?;
            Some(LocalListing {
                package_id: it.get("packageId").and_then(|v| v.as_str()).unwrap_or(&manifest.id).to_string(),
                version: it.get("version").and_then(|v| v.as_str()).unwrap_or(&manifest.version).to_string(),
                sha256: it.get("sha256").and_then(|v| v.as_str()).map(Into::into),
                manifest,
                listing: it.get("listing").filter(|v| v.is_object()).cloned(),
            })
        })
        .collect()
}

pub fn local_package_bytes(package_id: &str) -> MiniResult<Vec<u8>> {
    if !package_id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-') {
        return Err(bad("Invalid package id."));
    }
    let f = LOCAL_PACKAGES
        .get_file(format!("{package_id}.minipkg"))
        .ok_or_else(|| MiniError::not_found(format!("{package_id} is not in the local catalog.")))?;
    Ok(f.contents().to_vec())
}

/// One file under `listing/` of a package in the bundled catalogue (a screenshot), for the Library's cards and pages.
pub fn local_listing_file(package_id: &str, file: &str) -> Option<Vec<u8>> {
    let bytes = local_package_bytes(package_id).ok()?;
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
    let mut f = zip.by_name(&format!("listing/{file}")).ok()?;
    if f.size() > crate::listing::MAX_SCREENSHOT_BYTES {
        return None;
    }
    let mut out = Vec::with_capacity(f.size() as usize);
    f.read_to_end(&mut out).ok()?;
    Some(out)
}

pub fn local_icon(package_id: &str) -> Option<String> {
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
}

pub fn semver_gt(a: &str, b: &str) -> bool {
    match (semver::Version::parse(a), semver::Version::parse(b)) {
        (Ok(a), Ok(b)) => a > b,
        _ => false,
    }
}
