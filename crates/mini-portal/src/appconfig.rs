//! Per-app organisation configuration (docs/PORTAL_API.md § App configuration).
//!
//! An app declares `orgSettings` in its manifest: a JSON-schema-like list of settings its org admins
//! choose. The portal stores the chosen values per app at three levels, org, workspace and project, and
//! answers with the *effective* configuration: defaults, then org, then workspace, then project, key by
//! key, with the level each key came from. Nothing in here knows what a setting means; apps that need
//! more than a type check plug a normaliser into [`normalize_setting`] (the Team board, the Dashboard and Builder do).

use crate::boardcfg;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::service::{audit, find_org, orgs, packages, still_as_shown, vibe};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

pub const MAX_SETTINGS: usize = 64;
pub const MAX_VALUE_BYTES: usize = 64 * 1024;
const KINDS: &[&str] = &["string", "text", "number", "integer", "boolean", "enum", "json"];
const LEVELS: &[&str] = &["org", "workspace", "project"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Org,
    Workspace,
    Project,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Level::Org => "org",
            Level::Workspace => "workspace",
            Level::Project => "project",
        }
    }
    pub fn parse(s: &str) -> MiniResult<Level> {
        match s {
            "org" => Ok(Level::Org),
            "workspace" => Ok(Level::Workspace),
            "project" => Ok(Level::Project),
            _ => Err(MiniError::invalid("level must be org, workspace or project.")),
        }
    }
}

/// One declared setting. `type` is one of string, text, number, integer, boolean, enum or json.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OrgSettingDef {
    pub key: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Allowed values of an `enum`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    /// Longest `string` or `text`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_length: Option<usize>,
    /// Levels that may set this key (default: all three).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub levels: Vec<String>,
}

impl OrgSettingDef {
    pub fn allows(&self, level: Level) -> bool {
        self.levels.is_empty() || self.levels.iter().any(|l| l == level.as_str())
    }
}

fn valid_key(k: &str) -> bool {
    let mut cs = k.chars();
    k.len() <= 64 && cs.next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false) && cs.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-')
}

/// Reads and checks the `orgSettings` of a raw manifest (`Ok(vec![])` when absent). Used by the package scan.
pub fn parse_org_settings(manifest: &Value) -> Result<Vec<OrgSettingDef>, String> {
    let Some(raw) = manifest.get("orgSettings") else { return Ok(vec![]) };
    let arr = raw.as_array().ok_or("orgSettings must be a list.")?;
    if arr.len() > MAX_SETTINGS {
        return Err(format!("orgSettings can list at most {MAX_SETTINGS} settings."));
    }
    let mut out: Vec<OrgSettingDef> = Vec::new();
    for (i, item) in arr.iter().enumerate() {
        let d: OrgSettingDef = serde_json::from_value(item.clone()).map_err(|e| format!("orgSettings[{i}]: {e}"))?;
        if !valid_key(&d.key) {
            return Err(format!("orgSettings[{i}]: key '{}' must start with a letter and use letters, digits, '_', '.' or '-' (up to 64).", d.key));
        }
        if out.iter().any(|x| x.key == d.key) {
            return Err(format!("orgSettings: key '{}' appears twice.", d.key));
        }
        if !KINDS.contains(&d.kind.as_str()) {
            return Err(format!("orgSettings '{}': type '{}' is not one of {}.", d.key, d.kind, KINDS.join(", ")));
        }
        if d.title.trim().is_empty() || d.title.chars().count() > 80 {
            return Err(format!("orgSettings '{}': title must be 1–80 characters.", d.key));
        }
        if d.kind == "enum" && (d.options.is_empty() || d.options.len() > 100 || d.options.iter().any(|o| o.is_empty() || o.len() > 100)) {
            return Err(format!("orgSettings '{}': an enum needs 1–100 options.", d.key));
        }
        if let Some(l) = d.levels.iter().find(|l| !LEVELS.contains(&l.as_str())) {
            return Err(format!("orgSettings '{}': level '{l}' is not org, workspace or project.", d.key));
        }
        if let Some(def) = &d.default {
            validate_value(&d, def).map_err(|e| format!("orgSettings '{}': default: {}", d.key, e.message))?;
        }
        out.push(d);
    }
    Ok(out)
}

/// Checks a value against its declaration and returns it in normal form.
pub fn validate_value(def: &OrgSettingDef, v: &Value) -> MiniResult<Value> {
    let bad = |what: &str| MiniError::invalid(format!("{}: {what}", def.title));
    match def.kind.as_str() {
        "string" | "text" => {
            let s = v.as_str().ok_or_else(|| bad("expected text."))?;
            let max = def.max_length.unwrap_or(if def.kind == "string" { 500 } else { 10_000 });
            if s.chars().count() > max {
                return Err(bad(&format!("at most {max} characters.")));
            }
            if s.chars().any(|c| c.is_control() && !(def.kind == "text" && (c == '\n' || c == '\t' || c == '\r'))) {
                return Err(bad("contains control characters."));
            }
            Ok(json!(s))
        }
        "number" | "integer" => {
            let n = v.as_f64().filter(|n| n.is_finite()).ok_or_else(|| bad("expected a number."))?;
            if def.kind == "integer" && n.fract() != 0.0 {
                return Err(bad("expected a whole number."));
            }
            if def.min.map(|m| n < m).unwrap_or(false) || def.max.map(|m| n > m).unwrap_or(false) {
                return Err(bad(&format!(
                    "must be between {} and {}.",
                    def.min.map(|m| m.to_string()).unwrap_or("-∞".into()),
                    def.max.map(|m| m.to_string()).unwrap_or("∞".into())
                )));
            }
            Ok(if def.kind == "integer" { json!(n as i64) } else { json!(n) })
        }
        "boolean" => v.as_bool().map(|b| json!(b)).ok_or_else(|| bad("expected true or false.")),
        "enum" => {
            let s = v.as_str().ok_or_else(|| bad("expected one of the options."))?;
            if def.options.iter().any(|o| o == s) {
                Ok(json!(s))
            } else {
                Err(bad(&format!("choose one of: {}.", def.options.join(", "))))
            }
        }
        "json" => {
            if v.is_null() {
                return Err(bad("null is not a value."));
            }
            if serde_json::to_vec(v).map(|b| b.len()).unwrap_or(usize::MAX) > MAX_VALUE_BYTES {
                return Err(bad("too large (64 KB at most)."));
            }
            Ok(v.clone())
        }
        _ => Err(bad("unknown setting type.")),
    }
}

// ---------------------------------------------------------------- schema lookup

pub struct AppSchema {
    pub app_id: String,
    pub name: String,
    pub version: String,
    pub defs: Vec<OrgSettingDef>,
}

pub const DASHBOARD_ID: &str = "dev.mini.dashboard";
pub const DASHBOARD_NAME: &str = "Dashboard";
const DASHBOARD_LAYOUT_KEY: &str = "layout";
const MAX_LAYOUT_ITEMS: usize = 40;
const SHELL_LAYOUT_KEY: &str = "shellLayout";
/// The built-in widgets a team layout may name (apps/dashboard/src/core/builtins.ts).
const DASHBOARD_BUILTINS: [&str; 8] = ["greeting", "capture", "needs-you", "activity", "links", "clock", "summary", "today"];

/// The Dashboard's `orgSettings`, as the portal itself knows them, so an organization can set a team layout before anyone
/// uploads a newer package. `apps/dashboard/manifest.json` declares the same list (a test keeps the two equal).
pub fn dashboard_schema() -> Vec<OrgSettingDef> {
    let def = |key: &str, kind: &str, title: &str, description: &str, default: Value| OrgSettingDef {
        key: key.into(),
        kind: kind.into(),
        title: title.into(),
        description: Some(description.into()),
        options: vec![],
        default: Some(default),
        min: None,
        max: None,
        max_length: None,
        levels: vec![],
    };
    let layout = def(
        DASHBOARD_LAYOUT_KEY,
        "json",
        "Team layout",
        "The widgets members see: {\"items\": [{\"widget\": \"builtin:needs-you\", \"size\": \"l\"}, {\"widget\": \"app:dev.mini.notes:pinned\"}]}. Built-in widgets are builtin:greeting, capture (Write it down), needs-you, activity, links, clock, summary and today; an app's widget is app:<appId>:<widgetId>; action:<appId>:<actionId> pins an action that each member runs as themselves. An empty list means no team layout.",
        json!({"items": []}),
    );
    let mut mode = def(
        "layoutMode",
        "enum",
        "Team layout is",
        "Suggested: members start from it and their own changes win. Fixed: every member sees it and cannot change it.",
        json!("suggested"),
    );
    mode.options = vec!["suggested".into(), "fixed".into()];
    // Shareable layouts (docs/superpowers/specs/2026-11-21-shareable-layouts-design.md): the team's sidebar, top bar and panes, a
    // `mini.layout` bundle Mini writes and reads. Stored opaque: the portal never reads inside it, so a portal upgrade cannot break it.
    let shell = def(
        SHELL_LAYOUT_KEY,
        "json",
        "Team sidebar, top bar and panes",
        "A Mini layout (format mini.layout) that Mini publishes from its layout picker. Mini reads it; the portal stores it as it is. An empty object means none.",
        json!({}),
    );
    let mut shell_mode = def(
        "shellLayoutMode",
        "enum",
        "Team sidebar, top bar and panes are",
        "Suggested: members with no layout of their own follow it, and anyone can switch. Fixed: every member sees it and cannot change the regions it covers.",
        json!("suggested"),
    );
    shell_mode.options = vec!["suggested".into(), "fixed".into()];
    vec![layout, mode, shell, shell_mode]
}

/// Apps whose settings the portal knows itself: `(display name, declared settings)`.
pub fn builtin_schema(app_id: &str) -> Option<(&'static str, Vec<OrgSettingDef>)> {
    if let Some(defs) = boardcfg::builtin_schema(app_id) {
        return Some((boardcfg::TEAMBOARD_NAME, defs));
    }
    match app_id {
        DASHBOARD_ID => Some((DASHBOARD_NAME, dashboard_schema())),
        vibe::BUILDER_ID => Some((vibe::BUILDER_NAME, vibe::schema())),
        _ => None,
    }
}

/// The Dashboard's team layout is checked when it is written, so a typo is refused with its place instead of silently showing nothing:
/// `{items: [{widget: "builtin:<id>" | "app:<appId>:<widgetId>" | "action:<appId>:<actionId>" | "custom:<id>", size?: s|m|l|xl}], customs?: {...}}`, at most 40.
fn dashboard_layout(v: Value) -> MiniResult<Value> {
    let bad = |what: String| MiniError::invalid(format!("Team layout: {what}"));
    let items = v.get("items").and_then(Value::as_array).ok_or_else(|| bad("expected {\"items\": [...]}.".into()))?;
    if items.len() > MAX_LAYOUT_ITEMS {
        return Err(bad(format!("at most {MAX_LAYOUT_ITEMS} widgets.")));
    }
    const CUSTOM_TEMPLATES: [&str; 8] = ["metric", "list", "chart", "table", "markdown", "progress", "timeline", "empty"];
    let raw_customs = v.get("customs").and_then(Value::as_object);
    let mut valid_customs = serde_json::Map::new();
    if let Some(map) = raw_customs {
        if map.len() > 20 {
            return Err(bad("at most 20 custom widgets.".into()));
        }
        for (cid, def) in map {
            if cid.is_empty() || cid.len() > 100 || !cid.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')) {
                return Err(bad(format!("custom widget id \"{cid}\" is not valid.")));
            }
            let Some(obj) = def.as_object() else {
                return Err(bad(format!("custom widget \"{cid}\" must be an object.")));
            };
            let action = obj.get("source").and_then(|s| s.get("action")).and_then(Value::as_str).unwrap_or_default();
            let template = obj.get("template").and_then(Value::as_str).unwrap_or_default();
            if action.is_empty() || action.len() > 200 || action.contains(char::is_whitespace) || !CUSTOM_TEMPLATES.contains(&template) {
                return Err(bad(format!("custom widget \"{cid}\" needs a valid source.action and template.")));
            }
            valid_customs.insert(cid.clone(), def.clone());
        }
    }
    let mut out = Vec::new();
    let mut used_customs = serde_json::Map::new();
    for (i, it) in items.iter().enumerate() {
        // A bare string is accepted as shorthand for {widget: "..."}.
        let (widget, size) = match it {
            Value::String(w) => (w.as_str(), None),
            Value::Object(o) => (o.get("widget").and_then(Value::as_str).unwrap_or_default(), o.get("size")),
            _ => return Err(bad(format!("item {} must be an object with a \"widget\".", i + 1))),
        };
        let builtin = widget.strip_prefix("builtin:").is_some_and(|id| DASHBOARD_BUILTINS.contains(&id));
        // `app:` is an app's widget; `action:` pins one of its actions (AK8), which each member runs as themselves.
        let app = ["app:", "action:"].iter().any(|p| widget.strip_prefix(p).is_some_and(|r| r.split_once(':').is_some_and(|(a, w)| !a.is_empty() && !w.is_empty() && !r.contains(char::is_whitespace))));
        let custom = widget.strip_prefix("custom:").and_then(|cid| valid_customs.get(cid).map(|def| (cid, def)));
        if let Some((cid, def)) = custom {
            used_customs.insert(cid.to_string(), def.clone());
        } else if !builtin && !app {
            return Err(bad(format!("item {} (\"{}\") must be builtin:<greeting|capture|needs-you|activity|links|clock|summary|today>, app:<appId>:<widgetId>, action:<appId>:<actionId> or custom:<id>.", i + 1, widget.chars().take(60).collect::<String>())));
        }
        let mut row = json!({"widget": widget});
        if let Some(sz) = size {
            match sz.as_str() {
                Some(z) if ["s", "m", "l", "xl"].contains(&z) => row["size"] = json!(z),
                _ => return Err(bad(format!("item {} has a size that is not s, m, l or xl.", i + 1))),
            }
        }
        out.push(row);
    }
    if used_customs.is_empty() {
        Ok(json!({"items": out}))
    } else {
        Ok(json!({"items": out, "customs": used_customs}))
    }
}

fn defs_of_manifest(manifest: &Value) -> Vec<OrgSettingDef> {
    parse_org_settings(manifest).unwrap_or_default()
}

/// The declared settings of `app_id` as the caller's org sees it: the portal's own definition for apps it
/// validates itself (Team board), else the `orgSettings` of the latest approved listing visible to the org.
pub fn app_schema(tx: &mut Tx<'_>, user: &User, org_id: &str, app_id: &str) -> MiniResult<AppSchema> {
    if let Some((name, defs)) = builtin_schema(app_id) {
        return Ok(AppSchema { app_id: app_id.into(), name: name.into(), version: String::new(), defs });
    }
    let items = packages::catalog_items(tx, user, Some(org_id), None, None, None)?;
    for it in items {
        if it["packageId"].as_str() != Some(app_id) {
            continue;
        }
        let defs = defs_of_manifest(&it["manifest"]);
        if defs.is_empty() {
            break;
        }
        return Ok(AppSchema {
            app_id: app_id.into(),
            name: it["name"].as_str().unwrap_or(app_id).into(),
            version: it["version"].as_str().unwrap_or_default().into(),
            defs,
        });
    }
    Err(MiniError::not_found("That app is not available to this organisation or declares no organisation settings."))
}

// ---------------------------------------------------------------- layers and the effective view

#[derive(Debug, Clone, Default)]
pub struct Layers {
    pub org: Map<String, Value>,
    pub workspace: Option<Map<String, Value>>,
    pub project: Option<Map<String, Value>>,
}

#[derive(Debug, Clone, Default)]
pub struct Effective {
    pub values: Map<String, Value>,
    /// `default`, `org`, `workspace` or `project` for each key that has a value.
    pub sources: Map<String, Value>,
}

/// defaults ← org ← workspace ← project, per key; a level may only set the keys that allow it.
pub fn merge(defs: &[OrgSettingDef], layers: &Layers) -> Effective {
    let mut e = Effective::default();
    for d in defs {
        if let Some(v) = &d.default {
            e.values.insert(d.key.clone(), v.clone());
            e.sources.insert(d.key.clone(), json!("default"));
        }
        let steps: [(Level, Option<&Map<String, Value>>); 3] =
            [(Level::Org, Some(&layers.org)), (Level::Workspace, layers.workspace.as_ref()), (Level::Project, layers.project.as_ref())];
        for (level, layer) in steps {
            if let Some(v) = layer.and_then(|m| m.get(&d.key)) {
                if d.allows(level) {
                    e.values.insert(d.key.clone(), v.clone());
                    e.sources.insert(d.key.clone(), json!(level.as_str()));
                }
            }
        }
    }
    e
}

pub fn load_layer(tx: &mut Tx<'_>, org_id: &str, app_id: &str, level: Level, scope_id: &str) -> MiniResult<Option<Map<String, Value>>> {
    Ok(tx.app_config(org_id, app_id, level.as_str(), scope_id)?.map(|r| r.values))
}

pub fn load_layers(tx: &mut Tx<'_>, org_id: &str, app_id: &str, workspace_id: Option<&str>, project_id: Option<&str>) -> MiniResult<Layers> {
    Ok(Layers {
        org: load_layer(tx, org_id, app_id, Level::Org, org_id)?.unwrap_or_default(),
        workspace: match workspace_id {
            Some(w) => Some(load_layer(tx, org_id, app_id, Level::Workspace, w)?.unwrap_or_default()),
            None => None,
        },
        project: match project_id {
            Some(p) => Some(load_layer(tx, org_id, app_id, Level::Project, p)?.unwrap_or_default()),
            None => None,
        },
    })
}

// ---------------------------------------------------------------- read

/// The effective configuration of a scope, in the shape `GET …/config` returns.
pub fn config_for_scope(tx: &mut Tx<'_>, user: &User, schema: &AppSchema, scope: &ScopeIds) -> MiniResult<Value> {
    config_json(tx, user, schema, &scope.org_id, scope.workspace_id.as_deref(), scope.project_id.as_deref())
}

fn config_json(
    tx: &mut Tx<'_>,
    user: &User,
    schema: &AppSchema,
    org_id: &str,
    workspace_id: Option<&str>,
    project_id: Option<&str>,
) -> MiniResult<Value> {
    let layers = load_layers(tx, org_id, &schema.app_id, workspace_id, project_id)?;
    let mut eff = merge(&schema.defs, &layers);
    if schema.app_id == vibe::BUILDER_ID {
        vibe::effective(&mut eff, &layers);
    }
    let can_org = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org_id.into()))?;
    let can_ws = match workspace_id {
        Some(w) => Some(perm::can(tx, user, Perm::ManageWorkspace, &Target::Workspace(w.into()))?),
        None => None,
    };
    let can_project = match project_id {
        Some(p) => Some(perm::can(tx, user, Perm::ManageProject, &Target::Project(p.into()))?),
        None => None,
    };
    let level = if project_id.is_some() { Level::Project } else if workspace_id.is_some() { Level::Workspace } else { Level::Org };
    Ok(json!({
        "appId": schema.app_id, "name": schema.name, "version": schema.version,
        "orgId": org_id, "workspaceId": workspace_id, "projectId": project_id, "level": level.as_str(),
        "schema": schema.defs,
        "values": eff.values, "sources": eff.sources,
        "layers": {"org": layers.org, "workspace": layers.workspace, "project": layers.project},
        "can": {"org": can_org, "workspace": can_ws, "project": can_project},
    }))
}

/// `GET /orgs/{org}/apps/{appId}/config?workspace=&project=`: anyone who can see the org, workspace or project.
pub fn get_config(tx: &mut Tx<'_>, user: &User, org_key: &str, app_id: &str, workspace: Option<&str>, project: Option<&str>) -> MiniResult<Value> {
    let (org, ws, pr) = packages::resolve_context(tx, user, Some(org_key), workspace, project)?;
    let org_id = org.ok_or_else(|| MiniError::not_found("Organisation not found."))?;
    let schema = app_schema(tx, user, &org_id, app_id)?;
    config_json(tx, user, &schema, &org_id, ws.as_deref(), pr.as_deref())
}

/// `GET /orgs/{org}/apps`: apps visible to the org that declare `orgSettings`, with how much is configured.
pub fn list_apps(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let items = packages::catalog_items(tx, user, Some(&org.id), None, None, None)?;
    let rows = tx.app_configs_for_org(&org.id)?;
    let mut apps = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut add = |id: &str, name: &str, version: &str, icon: Value, defs: Vec<OrgSettingDef>| {
        if defs.is_empty() || !seen.insert(id.to_string()) {
            return;
        }
        let mine: Vec<&AppConfigRow> = rows.iter().filter(|r| r.app_id == id && !r.values.is_empty()).collect();
        let count = |lvl: &str| mine.iter().filter(|r| r.level == lvl).count();
        apps.push(json!({
            "appId": id, "name": name, "version": version, "icon": icon, "schema": defs,
            "configured": {"org": count("org"), "workspaces": count("workspace"), "projects": count("project")},
        }));
    };
    for it in &items {
        let id = it["packageId"].as_str().unwrap_or_default();
        let defs = builtin_schema(id).map(|(_, d)| d).unwrap_or_else(|| defs_of_manifest(&it["manifest"]));
        add(id, it["name"].as_str().unwrap_or(id), it["version"].as_str().unwrap_or_default(), it["icon"].clone(), defs);
    }
    apps.sort_by(|a, b| a["name"].as_str().map(str::to_lowercase).cmp(&b["name"].as_str().map(str::to_lowercase)));
    Ok(json!({"apps": apps}))
}

// ---------------------------------------------------------------- write

#[derive(Debug, Clone, Deserialize, Default)]
pub struct PutIn {
    /// `key: value` sets the key at this level; `key: null` clears it (the key is inherited again).
    pub values: Map<String, Value>,
    /// `key: value` as the sender saw it at this level, inherited ones included ([`still_as_shown`]).
    #[serde(default)]
    pub base: Option<Value>,
}

/// Where a write lands.
#[derive(Debug, Clone)]
pub struct ScopeIds {
    pub org_id: String,
    pub workspace_id: Option<String>,
    pub project_id: Option<String>,
}

impl ScopeIds {
    pub fn level_id(&self, level: Level) -> String {
        match level {
            Level::Org => self.org_id.clone(),
            Level::Workspace => self.workspace_id.clone().unwrap_or_default(),
            Level::Project => self.project_id.clone().unwrap_or_default(),
        }
    }
}

/// Resolves the scope of a write at `level` (`id` is the org key, workspace id or project id) and checks the
/// permission: org admin, workspace admin or project manager.
pub fn resolve_level(tx: &mut Tx<'_>, user: &User, level: Level, id: &str) -> MiniResult<ScopeIds> {
    match level {
        Level::Org => {
            let org = find_org(tx, id)?;
            perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
            Ok(ScopeIds { org_id: org.id, workspace_id: None, project_id: None })
        }
        Level::Workspace => {
            let w = orgs::find_ws(tx, id)?;
            perm::require(tx, user, Perm::ManageWorkspace, &Target::Workspace(w.id.clone()))?;
            Ok(ScopeIds { org_id: w.org_id, workspace_id: Some(w.id), project_id: None })
        }
        Level::Project => {
            let p = orgs::find_project(tx, id)?;
            perm::require(tx, user, Perm::ManageProject, &Target::Project(p.id.clone()))?;
            Ok(ScopeIds { org_id: p.org_id, workspace_id: Some(p.workspace_id), project_id: Some(p.id) })
        }
    }
}

/// Sets and clears keys at one level. Validates every value, applies the app's own rules, writes one audit row.
/// Returns the new effective configuration for that scope.
pub fn put_config(tx: &mut Tx<'_>, user: &User, app_id: &str, level: Level, id: &str, input: PutIn) -> MiniResult<Value> {
    let scope = resolve_level(tx, user, level, id)?;
    let schema = app_schema(tx, user, &scope.org_id, app_id)?;
    check_shown(tx, &schema, &scope, &input)?;
    let (_changed, _) = write_level(tx, user, &schema, &scope, level, input.values, true)?;
    config_json(tx, user, &schema, &scope.org_id, scope.workspace_id.as_deref(), scope.project_id.as_deref())
}

/// Refuses a write to a key that a teammate has changed since the sender read it. Values are compared in their normal form, since what was
/// read may be a default that leaves out what a stored value spells out.
fn check_shown(tx: &mut Tx<'_>, schema: &AppSchema, scope: &ScopeIds, input: &PutIn) -> MiniResult<()> {
    let Some(shown) = input.base.as_ref().and_then(Value::as_object) else { return Ok(()) };
    let layers = load_layers(tx, &scope.org_id, &schema.app_id, scope.workspace_id.as_deref(), scope.project_id.as_deref())?;
    let now = merge(&schema.defs, &layers).values;
    let normal = |key: &str, v: &Value| -> Value {
        let Some(def) = schema.defs.iter().find(|d| d.key == key) else { return v.clone() };
        validate_value(def, v).and_then(|v| normalize_setting(&schema.app_id, key, v, None)).unwrap_or_else(|_| v.clone())
    };
    let base: Map<String, Value> = shown.iter().map(|(k, v)| (k.clone(), normal(k, v))).collect();
    let fields = input.values.iter().map(|(k, v)| (k.as_str(), Some(normal(k, v)), now.get(k).map_or(Value::Null, |v| normal(k, v))));
    still_as_shown(Some(&Value::Object(base)), "these settings", fields)
}

/// Validates and stores `patch` at `level`. Returns the keys that changed and the stored row.
/// `check_impact` runs the app's guard (the Team board refuses a column change that would orphan tasks).
pub fn write_level(
    tx: &mut Tx<'_>,
    user: &User,
    schema: &AppSchema,
    scope: &ScopeIds,
    level: Level,
    patch: Map<String, Value>,
    check_impact: bool,
) -> MiniResult<(Vec<String>, Map<String, Value>)> {
    let level_id = scope.level_id(level);
    let current = load_layer(tx, &scope.org_id, &schema.app_id, level, &level_id)?.unwrap_or_default();
    let mut next = current.clone();
    let mut changed: Vec<String> = Vec::new();
    for (key, raw) in patch {
        let def = schema.defs.iter().find(|d| d.key == key).ok_or_else(|| MiniError::invalid(format!("'{key}' is not a setting of {}.", schema.name)))?;
        if !def.allows(level) {
            return Err(MiniError::invalid(format!("'{}' cannot be set at the {} level.", def.title, level.as_str())));
        }
        if raw.is_null() {
            if next.remove(&key).is_some() {
                changed.push(key);
            }
            continue;
        }
        let v = validate_value(def, &raw)?;
        let v = normalize_setting(&schema.app_id, &key, v, current.get(&key))?;
        if next.get(&key) != Some(&v) {
            next.insert(key.clone(), v);
            changed.push(key);
        }
    }
    if changed.is_empty() {
        return Ok((changed, next));
    }
    if next.len() > MAX_SETTINGS {
        return Err(MiniError::invalid("Too many settings at one level."));
    }
    if schema.app_id == boardcfg::TEAMBOARD_ID {
        boardcfg::validate_review_write(tx, scope, &current, &next)?;
    }
    if check_impact {
        guard(tx, scope, &schema.app_id, level, &next)?;
    }
    if schema.app_id == vibe::BUILDER_ID {
        vibe::guard(tx, user, scope, level, &current, &next)?;
    }
    store_level(tx, user, &schema.app_id, scope, level, &next)?;
    let cleared: Vec<&String> = changed.iter().filter(|k| !next.contains_key(*k)).collect();
    audit(
        tx,
        Some(&scope.org_id),
        Some(user),
        "appconfig.update",
        "app",
        &schema.app_id,
        json!({"app": schema.name, "level": level.as_str(), "scopeId": level_id, "keys": changed, "cleared": cleared,
               "workspaceId": scope.workspace_id, "projectId": scope.project_id}),
    )?;
    Ok((changed, next))
}

/// Upserts the level's row, or deletes it when nothing is left.
pub fn store_level(tx: &mut Tx<'_>, user: &User, app_id: &str, scope: &ScopeIds, level: Level, values: &Map<String, Value>) -> MiniResult<()> {
    let level_id = scope.level_id(level);
    if values.is_empty() {
        return tx.delete_app_config(&scope.org_id, app_id, level.as_str(), &level_id);
    }
    tx.put_app_config(&AppConfigRow {
        id: new_id("acf"),
        org_id: scope.org_id.clone(),
        app_id: app_id.into(),
        level: level.as_str().into(),
        scope_id: level_id,
        values: values.clone(),
        updated_by: user.id.clone(),
        updated_at: now_ms(),
    })
}

// ---------------------------------------------------------------- app hooks

/// App-specific normalisation of an already type-checked value (assigns ids, trims names, rejects nonsense).
fn normalize_setting(app_id: &str, key: &str, v: Value, previous: Option<&Value>) -> MiniResult<Value> {
    if app_id == boardcfg::TEAMBOARD_ID {
        return boardcfg::normalize_setting(key, v, previous);
    }
    if app_id == DASHBOARD_ID && key == DASHBOARD_LAYOUT_KEY {
        return dashboard_layout(v);
    }
    if app_id == vibe::BUILDER_ID {
        return vibe::normalize_setting(key, v);
    }
    Ok(v)
}

/// App-specific check of what a change at `level` would do to existing data.
fn guard(tx: &mut Tx<'_>, scope: &ScopeIds, app_id: &str, level: Level, next: &Map<String, Value>) -> MiniResult<()> {
    if app_id == boardcfg::TEAMBOARD_ID {
        let impacts = boardcfg::column_impacts(tx, scope, level, Some(next), &[])?;
        if let Some(bad) = impacts.iter().find(|i| !i.orphans.is_empty()) {
            return Err(boardcfg::orphan_error(bad));
        }
    }
    if app_id == DASHBOARD_ID {
        if let Some(items) = next.get(DASHBOARD_LAYOUT_KEY).and_then(|v| v.get("items")).and_then(Value::as_array) {
            for item in items {
                let Some(widget) = item.get("widget").and_then(Value::as_str) else { continue };
                let app_id = widget.strip_prefix("app:").or_else(|| widget.strip_prefix("action:")).and_then(|rest| rest.split_once(':').map(|(id, _)| id));
                let Some(app_id) = app_id else { continue };
                let person_only = tx.versions(app_id)?.into_iter().max_by_key(|v| semver::Version::parse(&v.version).ok())
                    .is_some_and(|v| v.manifest["audience"].as_str() == Some("person"));
                if person_only {
                    return Err(MiniError::invalid(format!("Person-only app {app_id} cannot be placed on a team dashboard.")));
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod dashboard_tests {
    use super::*;

    #[test]
    fn the_builder_manifest_declares_what_the_portal_knows() {
        let ours = serde_json::to_value(vibe::schema()).unwrap();
        let manifest: Value = serde_json::from_str(include_str!("../../../apps/builder/manifest.json")).unwrap();
        assert_eq!(manifest["orgSettings"], ours, "apps/builder/manifest.json orgSettings is out of date:\n{}", serde_json::to_string_pretty(&ours).unwrap());
    }

    /// The manifest and the portal must declare the same settings.
    #[test]
    fn the_dashboard_manifest_declares_what_the_portal_knows() {
        let ours = serde_json::to_value(dashboard_schema()).unwrap();
        let manifest: Value = serde_json::from_str(include_str!("../../../apps/dashboard/manifest.json")).unwrap();
        assert_eq!(manifest["orgSettings"], ours, "apps/dashboard/manifest.json orgSettings is out of date");
        assert_eq!(parse_org_settings(&manifest).unwrap().len(), 4);
    }

    #[test]
    fn a_team_layout_is_checked_when_it_is_written() {
        let ok = dashboard_layout(json!({"items": [{"widget": "builtin:needs-you", "size": "l"}, "app:dev.mini.notes:pinned", {"widget": "builtin:clock"}, "action:dev.mini.notes:notes.sync.v1"]})).unwrap();
        assert_eq!(ok["items"][3], json!({"widget": "action:dev.mini.notes:notes.sync.v1"}), "a pinned action is a team layout item too");
        assert_eq!(ok["items"][1], json!({"widget": "app:dev.mini.notes:pinned"}), "the shorthand is stored in full");
        assert_eq!(ok["items"][0]["size"], "l");
        assert!(dashboard_layout(json!({"items": []})).is_ok(), "an empty list means no team layout");
        for bad in [
            json!([]),
            json!({"items": "x"}),
            json!({"items": [{"widget": "builtin:nope"}]}),
            json!({"items": [{"widget": "notes:pinned"}]}),
            json!({"items": [{"widget": "app:dev.mini.notes"}]}),
            json!({"items": [{"widget": "builtin:clock", "size": "huge"}]}),
            json!({"items": [42]}),
        ] {
            let e = dashboard_layout(bad.clone()).unwrap_err();
            assert!(e.message.starts_with("Team layout:"), "{bad}: {}", e.message);
        }
        assert!(dashboard_layout(json!({"items": ["builtin:today"]})).is_ok(), "the Today briefing is a built-in widget too");
        assert!(dashboard_layout(json!({"items": ["builtin:capture"]})).is_ok(), "Write it down is a built-in widget too");
        assert!(dashboard_layout(json!({"items": (0..41).map(|_| json!("builtin:clock")).collect::<Vec<_>>()})).is_err());
    }

    /// The team's shell layout is stored as it is: the portal never reads inside a `mini.layout` bundle.
    #[test]
    fn a_shell_layout_is_stored_opaque() {
        let defs = dashboard_schema();
        let shell = defs.iter().find(|d| d.key == SHELL_LAYOUT_KEY).unwrap();
        let bundle = json!({"format": "mini.layout", "v": 7, "name": "Release week", "parts": {"shell": {"shell": {"shell.sidebar": {"gap": 4}}, "anything": [1, 2]}}});
        let v = validate_value(shell, &bundle).unwrap();
        assert_eq!(normalize_setting(DASHBOARD_ID, SHELL_LAYOUT_KEY, v, None).unwrap(), bundle, "not rewritten, not checked");
        assert!(validate_value(shell, &json!({"x": "y".repeat(MAX_VALUE_BYTES)})).is_err(), "64 KB at most");
        assert!(validate_value(shell, &Value::Null).is_err());
        let mode = defs.iter().find(|d| d.key == "shellLayoutMode").unwrap();
        assert!(validate_value(mode, &json!("fixed")).is_ok());
        assert!(validate_value(mode, &json!("locked")).is_err());
        assert_eq!(shell.default, Some(json!({})), "unset reads as an empty object, which Mini reads as no team layout");
    }
}
