//! What a backup carries beside the data of apps: the person's settings, the list of installed apps and the skills they
//! wrote (docs/design/data-protection.md § 9, "What of the settings").
//!
//! **Settings are taken by name.** Mini's own come from a list here; one that is not on it stays on its computer, so a new
//! setting is left out until someone has thought about it. Of an app's settings, those its manifest declares come along
//! except secrets and the few named in [`APP_STAYS`]. What stays is what belongs to one computer (folders, devices, the web
//! engine, start at login), what gives access (the agent's mode, developer mode, remote access, what others or a model may
//! read) and what switches a safeguard off. A value that names a place on a disk stays too, whatever its key.
//!
//! Every value is checked again before it is written: a file can hold anything its maker put in it.

use crate::apps;
use crate::state::{HostState, S};
use mini_contract::{app_ids, InstalledApp, MiniResult};
use mini_store::RestoreSetting;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

/// Mini's own settings that come along.
const CORE: &[&str] = &[
    "theme",
    "appearance",
    "general.startPage",
    "general.motion",
    "general.reopenWindowsAndTabs",
    "shell.startInStrip",
    "layout.mode",
    "layoutEdit.v1",
    "launcher",
    "shortcuts",
    "gestures",
    "lasso",
    "palette.quicklinks",
    "intents.defaults",
    "home.arrange",
    "home.widgets",
    "library.collections",
    "widgets.onScreen",
    "toolbar.addressPalette",
    "toolbar.multipane",
    "sidebar.layout",
    "sidebar.detachedScope",
    "sidebar.rowShow",
    "sidebar.tidyOfferMin",
    "sidebar.pinnedApps",
    "sidebar.spaces",
    "sidebar.widgets",
    "sidebar.widgetSets",
    "sidebar.widgetsOneAtATime",
    "topbar.widgets",
    "topbar.now",
    crate::proactive::SETTING_ALERTS,
    "notifications.enabled",
    "notifications.details",
    "notifications.dndMirror",
    "notifications.apps",
    "agents.finishedSound",
    "inbox.bellWaiting",
    "clipboardHistory",
    "cairn.keepStones",
    "receipt.dailyNote",
    crate::usage::SETTING,
    DEVICE_LOOK,
];
/// What the window keeps for itself on each device (the theme pack, named layouts), as the copy it leaves with the host
/// (ui/shell/src/state/deviceLook.ts). The window checks each part again when a restore brings it.
pub(crate) const DEVICE_LOOK: &str = "shell.deviceLook";
/// Whole families: the look, the Labs switches, and which buttons an app shows in a bar.
const CORE_FAMILIES: &[&str] = &["appearance.", "labs.", "toolbar.items.", "topbar.actions."];
/// Labs that open something to an app, an agent or another device, or keep a record of what is on the screen. Turning them on is a decision for each computer.
const LABS_STAY: &[&str] = &["labs.all", crate::desktop_gate::SETTING, crate::leash::SETTING, crate::wag::LAB_SETTING, "labs.remotehand", "labs.recall", "labs.tape", "labs.winpicture"];
/// Settings of apps that stay: `*` is all of an app's.
const APP_STAYS: &[(&str, &[&str])] = &[
    (app_ids::AGENT, &["hooks", "defaultMode", "backgroundAi"]),
    (app_ids::ARTICLES, &["recipesReadSaved"]),
    (app_ids::BROWSER, &["linkSafety", "askBeforeEngineSwitch"]),
    (app_ids::REMOTE, &["*"]),
    (app_ids::SCHEDULE, &["chatReadsPrivate", "recipesReadPrivate"]),
    (app_ids::TABLES, &["agentAnswers", "askModel"]),
    (app_ids::TERMINAL, &["pasteGuard"]),
    (app_ids::VOICE, &["inputDevice"]),
];
const VALUE_MAX: usize = 512 * 1024;

fn app_setting_stays(app: &str, key: &str) -> bool {
    APP_STAYS.iter().any(|(id, keys)| *id == app && (keys.contains(&"*") || keys.contains(&key)))
}

/// A whole path on a disk, of any of the three systems. It means nothing on another computer, and there it might name something else.
fn is_a_place(text: &str) -> bool {
    let b = text.as_bytes();
    text.starts_with("~/") || text.starts_with("\\\\") || text.starts_with("file:") || b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'/' | b'\\') || b.len() > 1 && b[0] == b'/' && b[1].is_ascii_alphabetic() && text[1..].contains('/')
}

fn names_a_place(v: &Value) -> bool {
    match v {
        Value::String(s) => is_a_place(s),
        Value::Array(a) => a.iter().any(names_a_place),
        Value::Object(o) => o.values().any(names_a_place),
        _ => false,
    }
}

fn small(v: &Value) -> bool {
    serde_json::to_vec(v).is_ok_and(|b| b.len() <= VALUE_MAX)
}

/// The value of one of Mini's own settings as it may travel, or none when it stays or is not one.
fn core_setting(key: &str, value: &Value) -> Option<Value> {
    let listed = CORE.contains(&key) || CORE_FAMILIES.iter().any(|f| key.len() > f.len() && key.starts_with(f)) && !LABS_STAY.contains(&key);
    if !listed || value.is_null() || key.len() > 100 || !small(value) {
        return None;
    }
    let ok = match key {
        DEVICE_LOOK => {
            // A layout that opens a file or a folder of the other computer would open nothing here.
            let mut look = value.clone();
            if let Some(layouts) = look["layouts"].as_array_mut() {
                layouts.retain(|l| !names_a_place(l));
            }
            return (look.is_object() && !names_a_place(&look)).then_some(look);
        }
        crate::launcher::SETTING => {
            let mut kept = json!(crate::launcher::read(value));
            if let Some(commands) = kept["commands"].as_array_mut() {
                commands.retain(|c| !names_a_place(c));
            }
            return (!names_a_place(&kept)).then_some(kept);
        }
        "theme" => matches!(value.as_str(), Some("system" | "light" | "dark")),
        "general.startPage" => value.is_string(),
        crate::REOPEN_SETTING | "notifications.enabled" | "notifications.details" | "notifications.dndMirror" => value.is_boolean(),
        crate::quicklinks::SETTING => crate::quicklinks::validate(value).is_ok(),
        crate::proactive::SETTING_ALERTS => crate::proactive::validate_setting(key, value).is_ok(),
        _ if key.starts_with("labs.") => value.is_boolean(),
        _ => true,
    };
    (ok && !names_a_place(value)).then(|| value.clone())
}

/// The settings section: `{key, value}` for Mini's own, `{app, key, value}` for an app's.
pub(crate) fn settings(s: &S) -> MiniResult<Vec<Value>> {
    let mut out: Vec<Value> = s.store.settings_readable()?.iter().filter_map(|(k, v)| core_setting(k, v).map(|v| json!({ "key": k, "value": v }))).collect();
    for app in one_each(s.store.app_list()?) {
        // Damaged settings of one app are left out and never stop the backup.
        let Some(stored) = s.store.passed_over(s.store.kv_get("core:app-settings", &app.id))?.flatten() else { continue };
        for (key, value) in stored.as_object().into_iter().flatten() {
            if app_setting(&app.id, Some(&app), key, value) {
                out.push(json!({ "app": app.id, "key": key, "value": value }));
            }
        }
    }
    Ok(out)
}

/// Whether an app's setting comes along. `installed`: the app as it is here; without it there is no manifest to check against.
fn app_setting(id: &str, installed: Option<&InstalledApp>, key: &str, value: &Value) -> bool {
    let declared = installed.is_none_or(|a| a.manifest.settings.iter().any(|d| d.key == key && d.kind != "secret" && d.check_value(value).is_ok()));
    declared && !value.is_null() && !app_setting_stays(id, key) && !names_a_place(value) && small(value)
}

/// The settings of a file that can be written here. `values` holds what had to be cleaned, so that the rows can borrow it.
pub(crate) fn settings_of<'a>(s: &S, section: &'a [Value], values: &'a mut Vec<Value>) -> MiniResult<Vec<RestoreSetting<'a>>> {
    let here: BTreeMap<String, InstalledApp> = one_each(s.store.app_list()?).map(|a| (a.id.clone(), a)).collect();
    let mut seen = BTreeSet::new();
    let mut rows: Vec<(Option<&str>, &str)> = Vec::new();
    for e in section {
        let (app, Some(key)) = (e["app"].as_str(), e["key"].as_str()) else { continue };
        let value = match app {
            None => core_setting(key, &e["value"]),
            Some(id) => (valid_id(id) && key.len() <= 100 && app_setting(id, here.get(id), key, &e["value"])).then(|| e["value"].clone()),
        };
        if let Some(value) = value.filter(|_| seen.insert((app, key))) {
            rows.push((app, key));
            values.push(value);
        }
    }
    Ok(rows.into_iter().zip(values.iter()).map(|((app, key), value)| RestoreSetting { app, key, value }).collect())
}

/// Whether the window has to take over (or give back) its own copy.
pub(crate) fn device_look(changed: &[(Option<String>, String)]) -> bool {
    changed.iter().any(|(app, key)| app.is_none() && key == DEVICE_LOOK)
}

/// Tell everyone who shows or follows a setting that it changed, as their own writes do.
pub(crate) fn announce(s: &S, changed: &[(Option<String>, String)]) -> MiniResult<()> {
    let core: Vec<&str> = changed.iter().filter(|(app, _)| app.is_none()).map(|(_, key)| key.as_str()).collect();
    if !core.is_empty() {
        crate::usage::on_settings_saved(s, &s.store.settings_all()?);
        s.emit(mini_contract::Event::new("settings.changed", json!({ "keys": core })));
    }
    let apps_changed: BTreeSet<&str> = changed.iter().filter_map(|(app, _)| app.as_deref()).collect();
    for app in one_each(s.store.app_list()?).filter(|a| apps_changed.contains(a.id.as_str())) {
        crate::stain_origins::settings_changed(s, &app.id);
        s.emit(mini_contract::Event::new("app.settings", json!({ "appId": app.id, "settings": apps::app_settings(s, &app)? })).for_app(&app.id));
    }
    Ok(())
}

/// Shaped like an app id: words of small letters, digits, `-` and `_`, joined by dots.
fn valid_id(id: &str) -> bool {
    id.len() <= 128 && id.contains('.') && id.split('.').all(|w| !w.is_empty() && w.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')))
}

fn one_each(mut list: Vec<InstalledApp>) -> impl Iterator<Item = InstalledApp> {
    let mut seen = BTreeSet::new();
    list.retain(|a| seen.insert(a.id.clone()));
    list.into_iter()
}

// ---------------------------------------------------------------- installed apps

/// The apps installed now, by name and where each came from. No folder, no grant, no version to go back to.
pub(crate) fn installed(s: &S) -> MiniResult<Vec<Value>> {
    Ok(one_each(s.store.app_list()?)
        .map(|a| {
            let from = match a.source.as_str() {
                "local" => "mini",
                source if source.starts_with("portal:") => "organisation",
                "dev" => "folder",
                _ => "file",
            };
            json!({ "id": a.id, "name": a.manifest.name, "version": a.version, "from": from, "publisher": a.manifest.publisher.name })
        })
        .collect())
}

/// The apps of the file that are not here. `add`: it is one of Mini's own, so the Library here has it; the person installs it from there,
/// with the same review as any other.
pub(crate) fn missing_apps(s: &HostState, section: &[Value]) -> MiniResult<Vec<Value>> {
    let here: BTreeSet<String> = s.store.app_list()?.into_iter().map(|a| a.id).collect();
    let mut seen = BTreeSet::new();
    let line = |v: &Value| v.as_str().map(|t| t.chars().filter(|c| !c.is_control()).take(60).collect::<String>()).filter(|t| !t.trim().is_empty());
    let mut out: Vec<Value> = section
        .iter()
        .filter_map(|a| {
            let id = a["id"].as_str().filter(|id| valid_id(id) && !here.contains(*id) && seen.insert(id.to_string()))?;
            let bundled = crate::updates::bundled_name(id);
            let from = ["mini", "organisation", "folder", "file"].into_iter().find(|f| a["from"] == *f).unwrap_or("file");
            // Mini's own that this version no longer has: nothing to add and nobody to ask.
            if bundled.is_none() && from == "mini" {
                return None;
            }
            Some(json!({ "id": id, "name": bundled.map(String::from).or_else(|| line(&a["name"])).unwrap_or_else(|| id.to_string()), "from": from, "publisher": line(&a["publisher"]), "add": bundled.is_some() }))
        })
        .take(200)
        .collect();
    out.sort_by_key(|a| (a["add"] != true, a["name"].as_str().unwrap_or_default().to_lowercase()));
    Ok(out)
}

// ---------------------------------------------------------------- the person's own skills

/// `{name, text}` of each skill in the person's own folder: the one file Mini reads. Links are not followed (`skills::scan_root`).
pub(crate) fn skills(s: &HostState) -> Vec<Value> {
    crate::skills::own_files(s).into_iter().map(|(name, _, text)| json!({ "name": name, "text": text })).collect()
}

/// The skills of a file that can be written here, by whether one of that name is here.
#[derive(Default)]
pub(crate) struct Skills {
    pub add: Vec<(String, String)>,
    pub same: usize,
    /// Another one of the same name is here, and stays.
    pub kept: usize,
}

pub(crate) fn skills_of(s: &HostState, section: &[Value]) -> Skills {
    let mut here: BTreeMap<String, String> = crate::skills::own_files(s).into_iter().map(|(name, _, text)| (name, text)).collect();
    let mut out = Skills::default();
    for e in section {
        let (Some(name), Some(text)) = (e["name"].as_str(), e["text"].as_str()) else { continue };
        if !crate::skills::valid_name(name) || text.trim().is_empty() || text.len() as u64 > crate::skills::MAX_FILE_BYTES {
            continue;
        }
        match here.get(name) {
            Some(t) if t == text => out.same += 1,
            Some(_) => out.kept += 1,
            None => {
                here.insert(name.to_string(), text.to_string());
                out.add.push((name.to_string(), text.to_string()));
            }
        }
    }
    out
}

/// Where a skill's one file is.
pub(crate) fn skill_file(s: &HostState, name: &str) -> PathBuf {
    s.profile.join("skills").join(name).join("SKILL.md")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_gives_access_or_belongs_to_a_computer_is_not_a_setting_that_travels() {
        let on = json!(true);
        for key in ["agent.mode", "developer.mode", "background.startAtLogin", "browser.engine", "privacy.release.mcp", "privacy.showOpenToTeam", "privacy.touchId", "relay.config", "channels.telegram.credential", "labs.desktop", "labs.leash", "labs.agentids", "labs.remotehand", "labs.all", "onboarding", "backup.lastAt", "island.notch", "dnd.enabled", "retention.audit.days", "anything.new", "labs.", "appearance."] {
            assert_eq!(core_setting(key, &on), None, "{key}");
        }
        assert_eq!(core_setting("labs.kin", &on), Some(on.clone()));
        assert_eq!(core_setting("labs.kin", &json!({ "x": 1 })), None);
        assert_eq!(core_setting("appearance.accent", &json!("violet")), Some(json!("violet")));
        assert_eq!(core_setting("theme", &json!("neon")), None);
        assert_eq!(core_setting("palette.quicklinks", &json!([{ "title": "Mail", "url": "javascript:alert(1)" }])), None);
        assert_eq!(core_setting("shortcuts", &Value::Null), None);
        for (app, key) in [("dev.mini.agent", "hooks"), ("dev.mini.agent", "defaultMode"), ("dev.mini.remote", "followActiveByDefault"), ("dev.mini.browser", "linkSafety")] {
            assert!(!app_setting(app, None, key, &on), "{app} {key}");
        }
        assert!(app_setting("dev.mini.notes", None, "sort", &json!("name")));
        let look = json!({ "pack": "sea", "packs": [], "layouts": [{ "id": "a", "params": { "cwd": "/home/me/x" } }, { "id": "b" }] });
        assert_eq!(core_setting(DEVICE_LOOK, &look), Some(json!({ "pack": "sea", "packs": [], "layouts": [{ "id": "b" }] })));
    }

    #[test]
    fn a_value_that_names_a_place_on_a_disk_stays() {
        for place in ["/Users/me/photo.jpg", "/home/me/x", "C:\\Users\\me", "D:/files", "~/Desktop", "\\\\server\\share", "file:///etc/hosts"] {
            assert!(names_a_place(&json!({ "a": [place] })), "{place}");
        }
        for fine in ["/", "/ask", "a/b", "https://example.com/a", "Mod+/", "c:", "10:30"] {
            assert!(!names_a_place(&json!([fine])), "{fine}");
        }
    }
}
