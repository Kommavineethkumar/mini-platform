//! The name and icon of an app made in Builder, before its new version is taken (docs/design/builder-app-icons.md, "For the
//! whole team").
//!
//! Whoever made an app can give it a new name or icon and share it again. Everyone else keeps the version they have until they
//! press Update, since an app is not changed under someone's hands. What it is *called* is another matter: with the old name here
//! and the new one there, two people talk about one app as if it were two. So the installed copy takes the name and the icon its
//! own Portal lists for the newer version at once, and nothing else of it: its code, what it asks for and its version stay.
//!
//! The name is written on the install itself, so every sentence, link and row that names the app follows; the icon is kept here and
//! `api::serve_icon` reads it. Both belong to one package: the app's next install or update brings its own, and they are dropped.
//!
//! Who shares the app is kept too, as its Portal names them (`sharedBy` on the app's row). In a workspace with many such apps two
//! can have one name, and the window then says whose each is (ui/shell/src/state/toldApart.ts), with no Portal in reach as well.
use crate::apps;
use crate::state::{sha256_hex, HostState};
use mini_contract::{Event, InstalledApp, Manifest};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

const NS: &str = "core:app-look";
/// Every look but its picture, by app id.
const ALL: &str = "all";
/// Who shares each app, by app id.
const BY: &str = "by";
/// As long as Builder lets a name be, and some.
const MAX_NAME: usize = 80;
/// What a Portal keeps of an icon (`mini-portal/src/scan.rs`).
const MAX_ICON: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Look {
    /// The package it was put on. Another one has its own name and icon.
    over: String,
    name: String,
    /// What the package calls itself, and its layered icon: what comes back when the newer version is taken from the list.
    was: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    layers: Option<Vec<String>>,
    /// Marks the picture, when there is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
}
type Looks = BTreeMap<String, Look>;

/// Who shares an app, as the Portal it came from says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Sharer {
    source: String,
    name: String,
}
type Sharers = BTreeMap<String, Sharer>;
fn sharers(state: &HostState) -> Sharers {
    state.store.kv_get(NS, BY).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn looks(state: &HostState) -> Looks {
    state.store.kv_get(NS, ALL).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}
fn picture(id: &str) -> String {
    format!("icon:{id}")
}

/// Builder made it, and it came from a Portal: the shell's own test (`sharedFromBuilder`, ui/shell/src/state/builderHook.ts).
fn made_and_shared(app: &InstalledApp) -> bool {
    let mark = app.id.rsplit_once('-').map_or("", |(_, mark)| mark);
    app.source.starts_with("portal:") && app.manifest.publisher.id == "acme" && mark.len() == 6 && mark.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The words as one short line, or nothing when they are too long or turn the text around them.
fn one_line(raw: &str) -> Option<String> {
    let line = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let turns = |c: char| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}');
    (!line.is_empty() && line.chars().count() <= MAX_NAME && !line.chars().any(turns)).then_some(line)
}
/// An app's name as one short line, or nothing when it could pass for one of Mini's own apps.
fn plain_name(raw: &str) -> Option<String> {
    one_line(raw).filter(|name| !crate::updates::is_bundled_name(name))
}

/// Keep who shares these apps. A Portal that names nobody gives the name in the package instead, which is no person's. Answers those that changed.
fn keep_sharers(state: &HostState, made: &[&InstalledApp], entries: &[Value]) -> Vec<String> {
    let mut all = sharers(state);
    let mut moved = Vec::new();
    for app in made {
        let Some(entry) = entries.iter().find(|e| e["packageId"].as_str() == Some(&app.id) && e["source"].as_str() == Some(&app.source)) else { continue };
        let Some(name) = entry["publisher"].as_str().and_then(one_line).filter(|n| *n != app.manifest.publisher.name) else { continue };
        let now = Sharer { source: app.source.clone(), name };
        if all.get(&app.id) != Some(&now) {
            all.insert(app.id.clone(), now);
            moved.push(app.id.clone());
        }
    }
    if !moved.is_empty() && state.store.kv_set(NS, BY, &json!(all)).is_err() {
        moved.clear();
    }
    moved
}

/// What the app should be called and look like, going by its Portal's entry: `None` to leave it as it is, `Some(None)` for what its
/// own package says.
fn wanted(app: &InstalledApp, entry: &Value) -> Option<Option<(String, Option<String>)>> {
    let (version, manifest) = (entry["version"].as_str()?, &entry["manifest"]);
    // An entry moved to the organisation's pinned version still tells of the newest one.
    if manifest["version"].as_str() != Some(version) || manifest["publisher"]["id"].as_str() != Some(app.manifest.publisher.id.as_str()) {
        return None;
    }
    if version == app.version {
        return Some(None);
    }
    if !apps::semver_gt(version, &app.version) || entry["updateAvailable"] != json!(true) {
        return None;
    }
    let name = plain_name(manifest["name"].as_str()?)?;
    // The Portal keeps one picture for an app, the newest it was sent. While that is of a version nobody is offered yet, it is not used.
    let icon = entry["icon"].as_str().filter(|svg| entry["name"] == manifest["name"] && svg.contains("<svg") && svg.len() <= MAX_ICON);
    Some(Some((name, icon.map(str::to_string))))
}

/// Give the installed apps the name and icon `entries` (what the Portals list now) have for them. Blocking (SQLite).
pub(crate) fn follow(state: &HostState, visible: &[InstalledApp], entries: &[Value]) {
    let made: Vec<&InstalledApp> = visible.iter().filter(|a| made_and_shared(a)).collect();
    if made.is_empty() {
        return;
    }
    let before = looks(state);
    let mut now = before.clone();
    let mut moved = keep_sharers(state, &made, entries);
    for app in made {
        let Some(entry) = entries.iter().find(|e| e["packageId"].as_str() == Some(&app.id) && e["source"].as_str() == Some(&app.source)) else { continue };
        let Some(want) = wanted(app, entry) else { continue };
        let old = before.get(&app.id).filter(|l| l.over == app.sha256);
        let (was, layers) = old.map_or_else(|| (app.manifest.name.clone(), app.manifest.icon_layers.clone()), |l| (l.was.clone(), l.layers.clone()));
        let own = own_icon(app);
        let next = want.and_then(|(name, icon)| {
            let icon = icon.filter(|svg| own.as_deref() != Some(svg.as_str()));
            (name != was || icon.is_some()).then(|| (Look { over: app.sha256.clone(), name, was: was.clone(), layers: layers.clone(), icon: icon.as_ref().map(|svg| sha256_hex(svg.as_bytes())[..12].to_string()) }, icon))
        });
        if next.as_ref().map(|(l, _)| l) == old {
            // One that was put on an earlier package.
            if old.is_none() && now.remove(&app.id).is_some() {
                let _ = state.store.kv_delete(NS, &picture(&app.id));
            }
            continue;
        }
        let name = next.as_ref().map_or(&was, |(l, _)| &l.name);
        let mut manifest = called(&app.manifest, name);
        // The layers are the old picture's. Without them the one picture is drawn.
        manifest.icon_layers = if next.as_ref().is_some_and(|(l, _)| l.icon.is_some()) { None } else { layers };
        let kept = match &next {
            Some((_, Some(svg))) => state.store.kv_set(NS, &picture(&app.id), &json!(svg)).map(|_| ()),
            _ => state.store.kv_delete(NS, &picture(&app.id)).map(|_| ()),
        };
        // The install may have been replaced since it was read: then this look is not its own.
        if kept.is_err() || !state.store.app_relabel(&app.id, &app.sha256, &app.source, &manifest).unwrap_or(false) {
            continue;
        }
        match next {
            Some((look, _)) => now.insert(app.id.clone(), look),
            None => now.remove(&app.id),
        };
        if !moved.contains(&app.id) {
            moved.push(app.id.clone());
        }
    }
    if now != before {
        let _ = state.store.kv_set(NS, ALL, &json!(now));
        // The icon may have been read, and kept, in between.
        state.store.invalidate_app_cache();
    }
    for id in moved {
        state.emit(Event::new("apps.changed", json!({ "appId": id, "change": "look" })));
    }
}

/// The manifest under another name. Builder titles an app's one view, its widget and its search with the app's name, so a title that
/// says exactly that follows; any other words are the version's own.
fn called(manifest: &Manifest, name: &str) -> Manifest {
    let mut all = serde_json::to_value(manifest).unwrap_or_default();
    for path in ["/views", "/widgets"] {
        for part in all.pointer_mut(path).and_then(Value::as_array_mut).into_iter().flatten() {
            retitle(part, &manifest.name, name);
            if let Some(preview) = part.get_mut("preview") {
                retitle(preview, &manifest.name, name);
            }
        }
    }
    if let Some(search) = all.pointer_mut("/launcher/search") {
        retitle(search, &manifest.name, name);
    }
    let mut out = serde_json::from_value(all).unwrap_or_else(|_| manifest.clone());
    out.name = name.to_string();
    out
}
fn retitle(part: &mut Value, from: &str, to: &str) {
    if part.get("title").and_then(Value::as_str) == Some(from) {
        part["title"] = json!(to);
    }
}

/// The icon in the app's own package.
fn own_icon(app: &InstalledApp) -> Option<String> {
    let name = app.manifest.icon.as_deref().unwrap_or("icon.svg");
    (!name.contains("..") && !name.starts_with('/')).then(|| std::fs::read_to_string(app.dir.join(name)).ok()).flatten()
}

/// The picture an app has from here in place of its package's.
pub(crate) fn icon(state: &HostState, app: &InstalledApp) -> Option<String> {
    if !made_and_shared(app) {
        return None;
    }
    looks(state).get(&app.id).filter(|l| l.over == app.sha256 && l.icon.is_some())?;
    state.store.kv_get(NS, &picture(&app.id)).ok()??.as_str().map(str::to_string)
}

/// What the address of an app's icon ends in for the other apps (sdk/types/appNames.ts `appIconMark`): the same for as long as the
/// picture is, so a page that is open draws the new one. Nothing for Mini's own apps, whose icon follows more than their package.
pub(crate) fn marks(state: &HostState) -> impl Fn(&InstalledApp) -> String {
    let all = looks(state);
    move |app| {
        if apps::is_first_party(app) || app.source == apps::DEV_SOURCE || app.sha256.len() < 12 {
            return String::new();
        }
        let new = all.get(&app.id).filter(|l| l.over == app.sha256).and_then(|l| l.icon.as_deref());
        format!("?v={}", new.unwrap_or(&app.sha256[..12]))
    }
}

/// Say on the app rows (`GET /api/v1/apps`) who shares an app made in Builder, what it was called until now, so it is still found by
/// it, and mark its new picture.
pub(crate) fn tell(state: &HostState, rows: &mut [Value]) {
    let by = sharers(state);
    for row in rows.iter_mut().filter(|_| !by.is_empty()) {
        if let Some(s) = row["id"].as_str().and_then(|id| by.get(id)).filter(|s| row["source"].as_str() == Some(&s.source)) {
            row["sharedBy"] = json!(s.name);
        }
    }
    let all = looks(state);
    if all.is_empty() {
        return;
    }
    for row in rows {
        let Some(look) = row["id"].as_str().and_then(|id| all.get(id)).filter(|l| row["sha256"].as_str() == Some(&l.over)) else { continue };
        if look.was != look.name {
            row["nameBefore"] = json!(look.was);
        }
        if let Some(mark) = &look.icon {
            row["iconMark"] = json!(mark);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::HostState;
    use mini_contract::Scope;
    use std::io::Write;
    use std::sync::Arc;

    const ID: &str = "me.asha.leads-0a1b2c";
    const OLD: &str = "<svg><path d=\"M0 0\"/></svg>";
    const NEW: &str = "<svg><path d=\"M1 1\"/></svg>";

    fn manifest(name: &str, version: &str) -> Value {
        json!({ "schema": "mini.app/v1", "id": ID, "name": name, "version": version, "publisher": { "id": "acme", "name": "Acme" },
            "description": "x", "entry": { "ui": "ui/index.html" }, "views": [{ "id": "main", "title": name, "slots": ["pane"] }, { "id": "all", "title": "All of them", "slots": ["pane"] }],
            "icon": "icon.svg", "iconLayers": ["icon/0.svg", "icon/1.svg"] })
    }
    fn package(name: &str, version: &str, icon: &str) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (path, text) in [("manifest.json", manifest(name, version).to_string().as_str()), ("ui/index.html", "<p>Leads</p>"), ("icon.svg", icon), ("icon/0.svg", icon), ("icon/1.svg", icon)] {
            zip.start_file(path, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }
    fn host() -> (tempfile::TempDir, Arc<HostState>) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        (dir, state)
    }
    /// Ben has version 1.0.0 of the app Asha made, from the Portal both use.
    fn installed(state: &HostState, name: &str, version: &str, icon: &str) {
        let user = Scope { kind: mini_contract::ScopeKind::User, id: None };
        let r = apps::begin_install(state, package(name, version, icon), user, "portal:acct", false, true).unwrap();
        if let apps::InstallOutcome::Review(r) = r {
            apps::confirm_install(state, r["reviewId"].as_str().or(r["id"].as_str()).unwrap(), &[]).unwrap();
        }
    }
    fn listed(name: &str, version: &str, icon: &str) -> Value {
        json!({ "packageId": ID, "source": "portal:acct", "name": name, "version": version, "icon": icon, "updateAvailable": version != "1.0.0", "manifest": manifest(name, version) })
    }
    fn app(state: &HostState) -> InstalledApp {
        apps::find_app(state, ID).unwrap().unwrap()
    }
    fn go(state: &HostState, entry: Value) {
        let ctx = state.current_context().unwrap();
        follow(state, &apps::visible_apps(state, &ctx).unwrap(), &[entry]);
    }
    fn row(state: &HostState) -> Value {
        let ctx = state.current_context().unwrap();
        apps::list_json(state, &ctx).unwrap().into_iter().find(|r| r["id"] == ID).unwrap()
    }

    #[test]
    fn a_new_name_and_icon_show_before_the_new_version_is_taken_and_change_nothing_else() {
        let (_dir, state) = host();
        installed(&state, "Leads", "1.0.0", OLD);
        let before = app(&state);
        let mut heard = state.events.subscribe();
        go(&state, listed("Customers", "1.1.0", NEW));
        let after = app(&state);
        assert_eq!(after.manifest.name, "Customers");
        assert_eq!(after.manifest.views.iter().map(|v| v.title.as_str()).collect::<Vec<_>>(), ["Customers", "All of them"]);
        assert_eq!(icon(&state, &after).as_deref(), Some(NEW));
        assert_eq!(after.manifest.icon_layers, None, "the layers are the old picture's");
        assert_eq!((&after.version, &after.sha256, after.installed_at, &after.dir), (&before.version, &before.sha256, before.installed_at, &before.dir));
        let row = row(&state);
        assert_eq!((row["name"].as_str(), row["nameBefore"].as_str()), (Some("Customers"), Some("Leads")));
        assert!(row["iconMark"].is_string());
        let said = heard.try_recv().unwrap();
        assert_eq!((said.kind.as_str(), &said.payload["change"]), ("apps.changed", &json!("look")));
        // The same list again says nothing new.
        go(&state, listed("Customers", "1.1.0", NEW));
        assert!(heard.try_recv().is_err());
    }

    #[test]
    fn the_app_brings_its_own_name_and_icon_once_the_new_version_is_here() {
        let (_dir, state) = host();
        installed(&state, "Leads", "1.0.0", OLD);
        go(&state, listed("Customers", "1.1.0", NEW));
        installed(&state, "Customers", "1.1.0", NEW);
        let mut same = listed("Customers", "1.1.0", NEW);
        same["updateAvailable"] = json!(false);
        assert_eq!(icon(&state, &app(&state)), None);
        assert_eq!(row(&state)["nameBefore"], Value::Null);
        go(&state, same);
        assert!(looks(&state).is_empty());
        assert_eq!(app(&state).manifest.icon_layers.as_ref().map(Vec::len), Some(2));
    }

    #[test]
    fn a_version_taken_from_the_list_takes_its_name_and_icon_with_it() {
        let (_dir, state) = host();
        installed(&state, "Leads", "1.0.0", OLD);
        go(&state, listed("Customers", "1.1.0", NEW));
        go(&state, listed("Clients", "1.2.0", OLD));
        assert_eq!((app(&state).manifest.name.as_str(), icon(&state, &app(&state))), ("Clients", None));
        assert_eq!(row(&state)["nameBefore"], json!("Leads"));
        go(&state, listed("Leads", "1.0.0", OLD));
        assert_eq!((app(&state).manifest.name.as_str(), app(&state).manifest.views[0].title.as_str()), ("Leads", "Leads"));
        assert_eq!(app(&state).manifest.icon_layers.as_ref().map(Vec::len), Some(2));
        assert!(looks(&state).is_empty());
    }

    #[test]
    fn it_follows_only_what_the_person_could_take_from_where_the_app_came() {
        let (_dir, state) = host();
        installed(&state, "Leads", "1.0.0", OLD);
        let with = |key: &str, v: Value| { let mut e = listed("Customers", "1.1.0", NEW); e[key] = v; e };
        // Another Portal, a version that is not on offer, the organisation's pinned one, and an older one.
        go(&state, with("source", json!("portal:other")));
        go(&state, with("updateAvailable", json!(false)));
        go(&state, with("version", json!("1.0.5")));
        go(&state, listed("Customers", "0.9.0", NEW));
        let mut other = listed("Customers", "1.1.0", NEW);
        other["manifest"]["publisher"]["id"] = json!("someone");
        go(&state, other);
        // One of Mini's own apps, a name that turns the text around it, and none.
        for name in ["Notes", "notes", "Lea\u{202e}ds", "  "] {
            go(&state, listed(name, "1.1.0", OLD));
        }
        assert_eq!((app(&state).manifest.name.as_str(), icon(&state, &app(&state))), ("Leads", None));
        // The Portal's one picture is of a version that nobody is offered yet: the name is used and the picture is not.
        go(&state, with("name", json!("Clients")));
        assert_eq!((app(&state).manifest.name.as_str(), icon(&state, &app(&state))), ("Customers", None));
    }

    #[test]
    fn who_shares_an_app_is_kept_and_said_on_its_row() {
        let (_dir, state) = host();
        installed(&state, "Leads", "1.0.0", OLD);
        let by = |name: &str| { let mut e = listed("Leads", "1.0.0", OLD); e["publisher"] = json!(name); e };
        assert_eq!(row(&state)["sharedBy"], Value::Null);
        let mut heard = state.events.subscribe();
        go(&state, by("  Asha\n Rao "));
        assert_eq!(row(&state)["sharedBy"], json!("Asha Rao"));
        assert_eq!(heard.try_recv().unwrap().kind.as_str(), "apps.changed");
        // The same again says nothing new; a Portal that names nobody, or a name that turns the text, leaves who it was.
        for name in ["Asha Rao", "Acme", "As\u{202e}ha", ""] {
            go(&state, by(name));
        }
        assert!(heard.try_recv().is_err());
        assert_eq!(row(&state)["sharedBy"], json!("Asha Rao"));
        // Someone else looks after it now, and another Portal's word is not taken.
        go(&state, by("Ben"));
        let mut other = by("Mallory");
        other["source"] = json!("portal:other");
        go(&state, other);
        assert_eq!(row(&state)["sharedBy"], json!("Ben"));
    }

    #[test]
    fn only_an_app_builder_made_follows() {
        let (_dir, state) = host();
        installed(&state, "Leads", "1.0.0", OLD);
        let mut a = app(&state);
        assert!(made_and_shared(&a));
        a.source = "file".into();
        assert!(!made_and_shared(&a), "the maker's own copy is renamed by Builder");
        a.source = "portal:acct".into();
        a.id = "com.acme.leads".into();
        assert!(!made_and_shared(&a));
    }
}
