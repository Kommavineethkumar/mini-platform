//! The `surfaces` block of the manifest (AK7, docs/design/app-kinds.md § 6.2) and the `system.read` field list (AK7b).
//!
//! A surface is a place where a person sees something of an app: a **status** line in the sidebar footer, a **settings page**
//! under Settings, and (declared here, drawn by later lanes) a widget, a view or an activity. The block says which exist, which
//! are on by default and what each may use. `needs` narrows the app's own capabilities for that surface: a surface can only
//! have less than the app, never more, and the narrowing is checked twice, at install ([`Manifest::validate_surfaces`]) and at
//! every call a surface token makes ([`surface_allows`], used by `mini-host/src/surfaces.rs`).
//!
//! Messages and rules are shared with `sdk/types/surfaces.ts` and the fixture `sdk/js/contract/surfaces.cases.json`, which both
//! languages run. Change the Rust side, the TypeScript file and the fixture together.
//!
//! No I/O here (docs/dev/CONVENTIONS.md).

use crate::{Handler, Manifest, MiniError, MiniResult, SideEffect};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The view slot of a page under Settings (an app contributes a page, the shell draws it in the Settings layout). It is not a
/// top-level slot: a package whose only views sit here is not an app (kinds.rs).
pub const SETTINGS_PAGE_SLOT: &str = "settings-page";
/// Surface types. Only `status` and `settings-page` are drawn by the shell today; the others are validated and recorded so the
/// widget, view and activity lanes can use them without a manifest change.
pub const SURFACE_TYPES: &[&str] = &["status", "settings-page", "widget", "view", "activity"];
/// Where a status surface may be drawn. The shell draws `sidebar-footer`; `topbar` is accepted for the top band.
pub const STATUS_PLACEMENTS: &[&str] = &["sidebar-footer", "topbar"];
pub const SURFACE_PRIVACY: &[&str] = &["public", "private", "secret"];
/// Core Settings sections an app's settings page may take the place of (the page then shows under that section's own content).
pub const SETTINGS_SECTIONS: &[&str] = &["diagnostics"];
pub const SURFACES_MAX: usize = 8;
pub const NEEDS_MAX: usize = 16;
/// One line of a status surface: the same cap as `compact.text` of an island activity.
pub const STATUS_TEXT_MAX: usize = 24;
pub const STATUS_MIN_REFRESH_SEC: u32 = 2;
pub const STATUS_MAX_REFRESH_SEC: u32 = 3600;
pub const STATUS_DEFAULT_REFRESH_SEC: u32 = 5;
/// `system.read` fields (AK7b, CONTRACT § 3.14).
pub const SYSTEM_READ_FIELDS: &[&str] = &["cpu", "mem", "disk", "net", "procs"];

/// The slots a view may list: the top-level slots and the settings page.
pub fn view_slots() -> Vec<&'static str> {
    let mut v: Vec<&'static str> = crate::SLOTS.to_vec();
    v.push(SETTINGS_PAGE_SLOT);
    v
}

/// One entry of `surfaces`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceDef {
    pub id: String,
    /// `status`, `settings-page`, `widget`, `view` or `activity`.
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// `settings-page`: the view drawn as the page (it must list the `settings-page` slot). `status`: the view a click opens.
    /// `view`: the view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// `status`: one of the app's own actions (side effect `none`, worker) that answers with `StatusData`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    /// `widget`: the app's widget id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub widget: Option<String>,
    /// `status`: where it may be drawn; the first is the default. Absent: `["sidebar-footer"]`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub placement: Vec<String>,
    /// Suggested to the person at install (they can change it at once). Absent: off.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub default_on: bool,
    /// `status`: seconds between looks while it is visible (2 to 3600, default 5).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refresh_sec: Option<u32>,
    /// The most this surface shows when Mini is locked or shared: `public`, `private` (default) or `secret`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub privacy: Option<String>,
    /// What the surface may use: `capability` or `capability:q1,q2` (see [`parse_need`]). Always a subset of the app's own.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub needs: Vec<String>,
    /// `settings-page`: take the place of a core Settings section instead of getting a nav entry of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    /// `widget`: sizes it offers (the widget's own list is authoritative; this is a hint).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sizes: Vec<String>,
    /// `activity`: when it is worth showing. Raw JSON until the activity lane validates it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relevance: Option<Value>,
}

impl SurfaceDef {
    pub fn refresh_secs(&self) -> u32 {
        self.refresh_sec.unwrap_or(STATUS_DEFAULT_REFRESH_SEC)
    }
    /// The placements a status surface offers (`sidebar-footer` when none are listed).
    pub fn placements(&self) -> Vec<String> {
        if self.placement.is_empty() { vec!["sidebar-footer".to_string()] } else { self.placement.clone() }
    }
    /// Types the shell draws in this version; the picker lists only these.
    pub fn is_placed_by_shell(&self) -> bool {
        matches!(self.kind.as_str(), "status" | "settings-page")
    }
}

/// One `needs` entry: a capability id and, for the two capabilities that can be narrowed, a qualifier.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Need {
    pub capability: String,
    /// `system.read`: the fields. `host.metrics`: `["manage"]`. Empty: the whole capability as the app has it.
    pub qualifier: Vec<String>,
}

/// `system.read:cpu,mem` → `Need { system.read, [cpu, mem] }`. Only `system.read` (fields) and `host.metrics` (`manage`) can be
/// narrowed this way; the other capabilities are listed whole.
pub fn parse_need(s: &str) -> Result<Need, String> {
    let (cap, q) = match s.split_once(':') {
        Some((c, q)) => (c, Some(q)),
        None => (s, None),
    };
    if !crate::CAPABILITIES.contains(&cap) {
        return Err(format!("{s:?} does not name a capability"));
    }
    let qualifier: Vec<String> = match q {
        None => vec![],
        Some(q) => q.split(',').map(|x| x.trim().to_string()).collect(),
    };
    if q.is_some() && (qualifier.is_empty() || qualifier.iter().any(|x| x.is_empty())) {
        return Err(format!("{s:?} has an empty list after the colon"));
    }
    if !qualifier.is_empty() && !matches!(cap, "system.read" | "host.metrics") {
        return Err(format!("{cap} cannot be narrowed with :{} yet (only system.read fields and host.metrics manage): list {cap} whole", qualifier.join(",")));
    }
    Ok(Need { capability: cap.to_string(), qualifier })
}

fn declared_fields(c: &crate::CapabilityRequest) -> Vec<String> {
    c.constraints.get("fields").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default()
}

impl Manifest {
    pub fn surface(&self, id: &str) -> Option<&SurfaceDef> {
        self.surfaces.iter().find(|s| s.id == id)
    }

    /// AK7 and AK7b install checks: `system.read` fields, then every surface. Messages are shared with `sdk/types/surfaces.ts`.
    pub(crate) fn validate_surfaces(&self) -> MiniResult<()> {
        if let Some(c) = self.declares("system.read") {
            let f = c.constraints.get("fields").and_then(Value::as_array);
            let listed: Vec<&str> = f.map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            if f.is_none() || listed.is_empty() || listed.len() != f.map_or(0, |a| a.len()) {
                return Err(MiniError::invalid("system.read needs fields: a list from cpu, mem, disk, net, procs"));
            }
            if let Some(bad) = listed.iter().find(|x| !SYSTEM_READ_FIELDS.contains(x)) {
                return Err(MiniError::invalid(format!("system.read has no field {bad} (cpu, mem, disk, net, procs)")));
            }
        }
        if self.surfaces.len() > SURFACES_MAX {
            return Err(MiniError::invalid(format!("A package may declare at most {SURFACES_MAX} surfaces.")));
        }
        let mut seen = std::collections::HashSet::new();
        for s in &self.surfaces {
            let id = &s.id;
            if id.is_empty() || id.len() > 40 || !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
                return Err(MiniError::invalid(format!("surface id {id:?} must be 1-40 characters of a-z, 0-9 and -")));
            }
            if !seen.insert(id.as_str()) {
                return Err(MiniError::invalid(format!("duplicate surface {id}")));
            }
            if !SURFACE_TYPES.contains(&s.kind.as_str()) {
                return Err(MiniError::invalid(format!("surface {id}: unknown type {} (status, settings-page, widget, view, activity)", s.kind)));
            }
            if s.title.trim().is_empty() || s.title.chars().count() > 40 {
                return Err(MiniError::invalid(format!("surface {id} needs a title of at most 40 characters")));
            }
            if let Some(p) = &s.privacy {
                if !SURFACE_PRIVACY.contains(&p.as_str()) {
                    return Err(MiniError::invalid(format!("surface {id}: privacy must be public, private or secret")));
                }
            }
            if !s.placement.is_empty() {
                if s.kind != "status" {
                    return Err(MiniError::invalid(format!("surface {id}: placement only applies to a status surface")));
                }
                if let Some(p) = s.placement.iter().find(|p| !STATUS_PLACEMENTS.contains(&p.as_str())) {
                    return Err(MiniError::invalid(format!("surface {id}: unknown placement {p} (sidebar-footer, topbar)")));
                }
            }
            if let Some(sec) = &s.section {
                if s.kind != "settings-page" || !SETTINGS_SECTIONS.contains(&sec.as_str()) {
                    return Err(MiniError::invalid(format!("surface {id}: section applies to a settings-page and must be one of: {}", SETTINGS_SECTIONS.join(", "))));
                }
            }
            if let Some(r) = s.refresh_sec {
                if s.kind != "status" || !(STATUS_MIN_REFRESH_SEC..=STATUS_MAX_REFRESH_SEC).contains(&r) {
                    return Err(MiniError::invalid(format!("surface {id}: refreshSec belongs to a status surface and must be between {STATUS_MIN_REFRESH_SEC} and {STATUS_MAX_REFRESH_SEC}")));
                }
            }
            let view_known = |v: &str| self.views.iter().any(|x| x.id == v);
            if let Some(v) = &s.view {
                if !view_known(v) {
                    return Err(MiniError::invalid(format!("surface {id} names the unknown view {v}")));
                }
            }
            match s.kind.as_str() {
                "status" => {
                    let Some(a) = &s.action else {
                        return Err(MiniError::invalid(format!("surface {id}: a status surface needs an action (one of this app's own actions)")));
                    };
                    let Some(def) = self.action(a) else {
                        return Err(MiniError::invalid(format!("surface {id} names {a}, which is not one of this app's actions")));
                    };
                    if def.side_effect != SideEffect::None || def.handler != Handler::Worker {
                        return Err(MiniError::invalid(format!("surface {id}: action {a} must have side effect none and run in the worker")));
                    }
                }
                "settings-page" | "view" => {
                    let Some(v) = &s.view else {
                        return Err(MiniError::invalid(format!("surface {id} needs a view")));
                    };
                    if s.kind == "settings-page" && !self.views.iter().any(|x| &x.id == v && x.slots.iter().any(|sl| sl == SETTINGS_PAGE_SLOT)) {
                        return Err(MiniError::invalid(format!("surface {id}: view {v} must list the settings-page slot")));
                    }
                }
                "widget" => {
                    let Some(w) = &s.widget else {
                        return Err(MiniError::invalid(format!("surface {id} needs a widget")));
                    };
                    if !self.widgets.iter().any(|x| &x.id == w) {
                        return Err(MiniError::invalid(format!("surface {id} names the unknown widget {w}")));
                    }
                }
                _ => {}
            }
            if s.needs.len() > NEEDS_MAX {
                return Err(MiniError::invalid(format!("surface {id}: at most {NEEDS_MAX} needs")));
            }
            for n in &s.needs {
                let need = parse_need(n).map_err(|e| MiniError::invalid(format!("surface {id}: need {e}")))?;
                let Some(cap) = self.declares(&need.capability) else {
                    return Err(MiniError::invalid(format!("surface {id} needs {}, but the app does not declare it", need.capability)));
                };
                match need.capability.as_str() {
                    "system.read" => {
                        let have = declared_fields(cap);
                        if let Some(bad) = need.qualifier.iter().find(|f| !SYSTEM_READ_FIELDS.contains(&f.as_str())) {
                            return Err(MiniError::invalid(format!("surface {id}: system.read has no field {bad} (cpu, mem, disk, net, procs)")));
                        }
                        if let Some(extra) = need.qualifier.iter().find(|f| !have.contains(f)) {
                            return Err(MiniError::invalid(format!("surface {id} needs system.read field {extra}, but the app does not declare it")));
                        }
                    }
                    "host.metrics" => {
                        if need.qualifier.iter().any(|q| q != "manage") {
                            return Err(MiniError::invalid(format!("surface {id}: host.metrics can only be narrowed with :manage")));
                        }
                        if !need.qualifier.is_empty() && cap.constraints.get("manage").and_then(Value::as_bool) != Some(true) {
                            return Err(MiniError::invalid(format!("surface {id} needs host.metrics manage, but the app does not declare it")));
                        }
                    }
                    _ => {}
                }
            }
        }
        Ok(())
    }
}

/// Why a surface token's capability call is refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SurfaceDenied {
    /// The surface does not list the capability.
    NotListed,
    /// `system.read`: a field the surface does not list.
    Field(String),
    /// `host.metrics`: `reveal` or `clearCache` without `host.metrics:manage`.
    Manage,
}

impl SurfaceDenied {
    pub fn reason(&self) -> &'static str {
        match self {
            SurfaceDenied::NotListed => "surface_not_declared",
            SurfaceDenied::Field(_) => "surface_field_not_declared",
            SurfaceDenied::Manage => "surface_manage_not_declared",
        }
    }
}

/// May a call made with the token of `surface` use `capability`/`op` with `args`? The app's own declaration and the person's
/// grant are checked by the host after this; this only narrows.
pub fn surface_allows(surface: &SurfaceDef, capability: &str, op: &str, args: &Value) -> Result<(), SurfaceDenied> {
    let needs: Vec<Need> = surface.needs.iter().filter_map(|n| parse_need(n).ok()).filter(|n| n.capability == capability).collect();
    if needs.is_empty() {
        return Err(SurfaceDenied::NotListed);
    }
    match capability {
        "system.read" => {
            // One entry for the whole capability lifts the narrowing; otherwise every requested field must be in some entry.
            if needs.iter().any(|n| n.qualifier.is_empty()) {
                return Ok(());
            }
            let asked: Vec<&str> = args.get("fields").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            for f in asked {
                if !needs.iter().any(|n| n.qualifier.iter().any(|q| q == f)) {
                    return Err(SurfaceDenied::Field(f.to_string()));
                }
            }
            Ok(())
        }
        "host.metrics" if matches!(op, "reveal" | "clearCache") => {
            if needs.iter().any(|n| n.qualifier.iter().any(|q| q == "manage")) { Ok(()) } else { Err(SurfaceDenied::Manage) }
        }
        _ => Ok(()),
    }
}

/// The sentence for a refusal (the same words the host puts in its error).
pub fn denied_message(app_name: &str, surface: &SurfaceDef, capability: &str, d: &SurfaceDenied) -> String {
    match d {
        SurfaceDenied::NotListed => format!("The {} surface of {app_name} does not list {capability}, so it cannot use it.", surface.id),
        SurfaceDenied::Field(f) => format!("The {} surface of {app_name} does not list the {capability} field {f}.", surface.id),
        SurfaceDenied::Manage => format!("The {} surface of {app_name} may look at {capability} but not change anything.", surface.id),
    }
}

/// The `surfaces` property of the manifest JSON Schema (built from the constants above so the lists cannot drift).
pub fn json_schema() -> Value {
    serde_json::json!({
        "type": "array", "maxItems": SURFACES_MAX,
        "description": "Where the app shows up (a status line in the sidebar footer, a page under Settings, ...) and what each place may use. The person switches each one on or off. See developer/surfaces.md.",
        "items": {
            "type": "object", "required": ["id", "type", "title"],
            "properties": {
                "id": { "type": "string", "pattern": "^[a-z0-9-]{1,40}$" },
                "type": { "enum": SURFACE_TYPES },
                "title": { "type": "string", "minLength": 1, "maxLength": 40 },
                "description": { "type": "string" },
                "view": { "type": "string", "description": "settings-page: the view drawn as the page (it must list the settings-page slot). status: the view a click opens." },
                "action": { "type": "string", "description": "status: one of the app's own actions (side effect none, worker) that returns StatusData." },
                "widget": { "type": "string", "description": "widget: the id of one of the app's widgets." },
                "placement": { "type": "array", "items": { "enum": STATUS_PLACEMENTS }, "description": "status: where it may be drawn; the first is the default." },
                "defaultOn": { "type": "boolean", "description": "Suggested at install; the person can change it at once." },
                "refreshSec": { "type": "integer", "minimum": STATUS_MIN_REFRESH_SEC, "maximum": STATUS_MAX_REFRESH_SEC },
                "privacy": { "enum": SURFACE_PRIVACY },
                "needs": { "type": "array", "maxItems": NEEDS_MAX, "items": { "type": "string" },
                           "description": "Capabilities this surface may use, each one the app also declares: id, or system.read:cpu,mem, or host.metrics:manage. A surface token gets nothing else." },
                "section": { "enum": SETTINGS_SECTIONS, "description": "settings-page: take the place of a core Settings section." },
                "sizes": { "type": "array", "items": { "type": "string" } },
                "relevance": { "type": "object" }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn repo(p: &str) -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(p)
    }

    fn fixture() -> Value {
        serde_json::from_str(&std::fs::read_to_string(repo("sdk/js/contract/surfaces.cases.json")).unwrap()).unwrap()
    }

    /// A small valid app that the fixture's partial manifests are laid over.
    fn manifest_of(part: &Value) -> Manifest {
        let mut v = json!({
            "schema": "mini.app/v1", "id": "dev.t.surf", "name": "Surf", "version": "1.0.0", "publisher": {"id": "t", "name": "T"},
            "entry": {"ui": "ui/index.html", "worker": "worker.js"},
            "views": [{"id": "main", "title": "Main", "slots": ["full-page"]}],
            "actions": [{"id": "surf.status.v1", "title": "Status", "sideEffect": "none", "handler": "worker"},
                        {"id": "surf.write.v1", "title": "Write", "sideEffect": "local", "handler": "worker"}]
        });
        v.as_object_mut().unwrap().extend(part.as_object().unwrap().clone());
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn the_shared_install_cases() {
        for c in fixture()["validate"].as_array().unwrap() {
            let m = manifest_of(&c["manifest"]);
            let got = m.validate().err().map(|e| e.message);
            let want = c["error"].as_str().map(String::from);
            assert_eq!(got, want, "{}", c["name"]);
        }
    }

    #[test]
    fn the_shared_narrowing_cases() {
        for c in fixture()["narrow"].as_array().unwrap() {
            let m = manifest_of(&c["manifest"]);
            m.validate().unwrap_or_else(|e| panic!("{}: {}", c["name"], e.message));
            let s = m.surface(c["surface"].as_str().unwrap()).unwrap();
            let call = &c["call"];
            let got = surface_allows(s, call["capability"].as_str().unwrap(), call["op"].as_str().unwrap_or("read"), &call["args"]);
            match c["allow"].as_bool().unwrap() {
                true => assert_eq!(got, Ok(()), "{}", c["name"]),
                false => assert_eq!(got.err().map(|d| d.reason()), c["reason"].as_str(), "{}", c["name"]),
            }
        }
    }

    #[test]
    fn needs_parse() {
        assert_eq!(parse_need("system.read:cpu, mem").unwrap(), Need { capability: "system.read".into(), qualifier: vec!["cpu".into(), "mem".into()] });
        assert_eq!(parse_need("host.metrics").unwrap().qualifier, Vec::<String>::new());
        assert!(parse_need("host.fs:r").is_err());
        assert!(parse_need("nope").is_err());
        assert!(parse_need("system.read:").is_err());
    }

    #[test]
    fn a_view_with_only_the_settings_page_slot_is_not_a_screen() {
        let m = manifest_of(&json!({ "views": [{"id": "p", "title": "P", "slots": ["settings-page"]}] }));
        m.validate().unwrap();
        assert_eq!(m.derive_kind().unwrap().0, crate::AppKind::Service, "a worker and a settings page only: a service, not an app");
    }

    #[test]
    fn surfaces_round_trip_and_stay_out_of_the_way() {
        let m = manifest_of(&json!({ "surfaces": [{"id": "s", "type": "status", "title": "S", "action": "surf.status.v1", "defaultOn": true}] }));
        m.validate().unwrap();
        let v = serde_json::to_value(&m).unwrap();
        assert_eq!(v["surfaces"][0]["defaultOn"], true);
        assert!(serde_json::to_value(manifest_of(&json!({}))).unwrap().get("surfaces").is_none(), "absent stays absent");
        assert_eq!(m.surfaces[0].refresh_secs(), STATUS_DEFAULT_REFRESH_SEC);
        assert_eq!(m.surfaces[0].placements(), vec!["sidebar-footer".to_string()]);
    }
}
