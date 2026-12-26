//! Widget placements, previews, sources, detail and the budgets of the lightweight widget runtime
//! (docs/design/app-kinds.md §§ 7.0, 7.1, 7.6; change requests AK8 and AK19; CONTRACT § 3.7).
//!
//! `WidgetDef` (in `lib.rs`) carries one `#[serde(flatten)] ext: WidgetExt`, so every field added here is additive to
//! `mini.app/v1`: an older host ignores `placements`, `preview`, `source`, `detailAction`, `detail` and `needs`.
//! The twin of this file is `sdk/types/widgets.ts`; the shared numbers and rules are tested on both sides.
//!
//! Also here: `validate_data` (the one checker for a `WidgetData` value, used by the host for pulled and pushed data and by
//! the manifest check for `preview`), the budget constants, and the plain shapes the host and the shell exchange
//! (`WidgetClaim`, `RunStats`).

use crate::{Manifest, MiniError, MiniResult, SideEffect, WidgetDef};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

/// Where a widget may be placed (docs/design/app-kinds.md § 7.0). A widget never shows where it lists no placement.
pub const PLACEMENTS: &[&str] = &["topbar", "sidebar", "dashboard", "menubar"];
/// What a widget with no `placements` supports.
pub const DEFAULT_PLACEMENTS: &[&str] = &["dashboard"];
/// Largest `preview` (serialised bytes). A preview is static sample data shipped in the manifest.
pub const PREVIEW_MAX_BYTES: usize = 8 * 1024;

pub const KINDS: &[&str] = &["metric", "list", "chart", "table", "markdown", "progress", "timeline", "empty"];
pub const TINTS: &[&str] = &["accent", "agent", "ok", "warn", "danger"];
pub const MAX_ITEMS: usize = 100;
/// Row avatar limits. The seed length and the hue count are `BOT_IDENTITY_LIMITS.lookSeed` and `BOT_HUES` in `sdk/types/bot.ts`.
pub const AVATAR_SEED_MAX: usize = 64;
pub const AVATAR_GLYPH_MAX: usize = 16;
pub const AVATAR_ICON_MAX: usize = 24;
pub const AVATAR_HUES: u64 = 360;

/// Budgets of the lightweight widget runtime (docs/design/app-kinds.md § 7.6). The host enforces them; the numbers are here so
/// the shell, the docs and the tests read one set.
pub mod budget {
    /// Worker CPU a single refresh may use (ms). More is an overrun.
    pub const CPU_MS_PER_REFRESH: u64 = 50;
    /// Shell render time of one widget (ms); measured by the shell and shown next to the host's numbers.
    pub const RENDER_MS: u64 = 20;
    /// A pulled or pushed `WidgetData` above this is rejected (bytes of JSON).
    pub const PAYLOAD_MAX_BYTES: usize = 50 * 1024;
    /// What the host keeps of one widget's last data (bytes). A single payload is already below it.
    pub const HELD_MAX_BYTES: usize = 1024 * 1024;
    /// Widget actions running at the same time across the host.
    pub const IN_FLIGHT_MAX: usize = 4;
    /// A widget refresh that takes longer is cancelled.
    pub const TIMEOUT_MS: u64 = 5_000;
    /// Per app: share of one core averaged over `APP_CPU_WINDOW_MS`, in thousandths (20 = 2 %).
    pub const APP_CPU_PERMILLE: u64 = 20;
    pub const APP_CPU_WINDOW_MS: i64 = 60_000;
    /// Per app: worker memory above idle used by one widget run (bytes).
    pub const APP_MEM_BYTES: u64 = 16 * 1024 * 1024;
    /// After an overrun the widget refreshes this rarely (seconds).
    pub const THROTTLED_REFRESH_SEC: u32 = 300;
    /// Overruns in a row that pause the widget.
    pub const PAUSE_AFTER_OVERRUNS: u32 = 3;
    /// `mini.widgets.update` is accepted at most this often per widget (ms).
    pub const PUSH_MIN_INTERVAL_MS: i64 = 5_000;
    /// Data older than this many refresh periods shows as stale.
    pub const STALE_AFTER_PERIODS: u32 = 2;
    /// The reason shown when a widget is paused for using too much.
    pub const PAUSED_REASON: &str = "Paused: used too much";
}

// ---------------------------------------------------------------- widget themes (docs/design/liquid-glass-and-widget-themes.md § 2)

/// The preset registry's ids. Exactly one ships now. The tokens (CSS values) live only in `sdk/types/widgets.ts`
/// (`WIDGET_PRESETS`); the ids are mirrored here so the host reads a stored style the same way.
pub const WIDGET_PRESET_IDS: &[&str] = &["glass"];
pub const DEFAULT_WIDGET_PRESET: &str = "glass";
pub const STYLE_MODES: &[&str] = &["auto", "light", "dark"];

/// The look of one widget instance: `preset`, `mode` (`auto` follows the scheme), an optional `tint` and the `split` layout.
/// Always build one with [`normalize_widget_style`]; the serde form is camelCase and reads the same way (never fails).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetStyle {
    pub preset: String,
    pub mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tint: Option<String>,
    pub split: bool,
}

impl Default for WidgetStyle {
    fn default() -> Self {
        WidgetStyle { preset: DEFAULT_WIDGET_PRESET.into(), mode: "auto".into(), tint: None, split: true }
    }
}

impl<'de> Deserialize<'de> for WidgetStyle {
    /// Lenient, like [`normalize_widget_style`]: any JSON value gives a valid style.
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Ok(normalize_widget_style(&Value::deserialize(d)?))
    }
}

/// Read a stored, imported or typed-in style as a valid `WidgetStyle`; never fails. Not an object: the default. An unknown `preset`
/// is `glass`, a bad `mode` `auto`, a bad `tint` is dropped, a `split` that is not a boolean is `true`; other keys are dropped.
/// Mirror of `normalizeWidgetStyle` in `sdk/types/widgets.ts`; both run `sdk/js/contract/widget-style.cases.json`.
pub fn normalize_widget_style(v: &Value) -> WidgetStyle {
    let Some(o) = v.as_object() else { return WidgetStyle::default() };
    let preset = o.get("preset").and_then(Value::as_str).filter(|p| WIDGET_PRESET_IDS.contains(p)).unwrap_or(DEFAULT_WIDGET_PRESET);
    let mode = o.get("mode").and_then(Value::as_str).filter(|m| STYLE_MODES.contains(m)).unwrap_or("auto");
    let tint = o.get("tint").and_then(Value::as_str).filter(|t| TINTS.contains(t));
    let split = o.get("split").and_then(Value::as_bool).unwrap_or(true);
    WidgetStyle { preset: preset.into(), mode: mode.into(), tint: tint.map(str::to_string), split }
}

/// Where a widget's data comes from when it is not simply the widget's own `action` (§ 7.6 "What feeds it"). Exactly one of
/// `action` (optionally of another app, `app`), `kv` or `url`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetSource {
    /// A `none` action returning `WidgetData`. With `app`, another app's action (this app needs `actions.invoke`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    /// Fixed input for the action; the instance's own settings are merged over it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Value>,
    /// A key in this app's `storage.kv` that holds `WidgetData`: the widget runs with no worker at all.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kv: Option<String>,
    /// An https URL on a host the app declared in `net.fetch`; a GET that returns `WidgetData`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

impl WidgetSource {
    pub fn kinds(&self) -> usize {
        usize::from(self.action.is_some()) + usize::from(self.kv.is_some()) + usize::from(self.url.is_some())
    }
}

/// `detail`: a click on the widget opens this view of the app (`params` are passed to it).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetDetail {
    pub view: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<Value>,
}

/// The fields AK8 and AK19 add to a widget declaration (flattened into `WidgetDef`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetExt {
    /// `topbar`, `sidebar`, `dashboard`. Absent or empty: `dashboard` only.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub placements: Vec<String>,
    /// Sample `WidgetData` for the Widget Gallery: static, never fetched, never real (§ 7.1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<Value>,
    /// A second `none` action returning `WidgetData` (`table`, `chart` or `markdown`) the shell draws in a detail sheet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail_action: Option<String>,
    /// Or: a view of the app to open on a click.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<WidgetDetail>,
    /// Where the data comes from, when it is not the widget's own `action`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<WidgetSource>,
    /// The capabilities this widget's runs may use: fewer than the app has, never more. Absent: the app's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs: Option<Vec<String>>,
    /// What a person may choose about it where they put it (`widget_options.rs`): the answers are the `input` of its runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Value>,
}

impl WidgetDef {
    /// The placements a widget supports (`dashboard` when it lists none).
    pub fn placements_or_default(&self) -> Vec<String> {
        if self.ext.placements.is_empty() {
            DEFAULT_PLACEMENTS.iter().map(|s| s.to_string()).collect()
        } else {
            self.ext.placements.clone()
        }
    }
    pub fn supports(&self, placement: &str) -> bool {
        self.placements_or_default().iter().any(|p| p == placement)
    }
}

/// The `surface` claim a widget run carries (§ 6.2, § 7.6 "Capabilities"): its worker may use only `needs`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetClaim {
    /// Always `widget`.
    pub surface: String,
    pub widget: String,
    /// `None`: the app's own capabilities (nothing narrowed).
    pub needs: Option<Vec<String>>,
}

impl WidgetClaim {
    pub fn new(widget: &WidgetDef) -> Self {
        WidgetClaim { surface: "widget".into(), widget: widget.id.clone(), needs: widget.ext.needs.clone() }
    }
    /// May a run under this claim use `capability`?
    pub fn allows(&self, capability: &str) -> bool {
        self.needs
            .as_ref()
            .is_none_or(|n| n.iter().any(|c| c == capability))
    }
}

/// What the worker runtime measured for one call.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RunStats {
    /// Time spent running the worker's JavaScript (not waiting for the host), in microseconds.
    pub cpu_micros: u64,
    /// Heap in use when the call ended (bytes).
    pub heap_bytes: u64,
}

// ---------------------------------------------------------------- manifest checks

fn bad(w: &WidgetDef, msg: impl std::fmt::Display) -> MiniError {
    MiniError::invalid(format!("widget {}: {msg}", w.id))
}

/// The checks of the fields in `WidgetExt`, run for each widget by `Manifest::validate`.
pub fn validate_widget(m: &Manifest, w: &WidgetDef) -> MiniResult<()> {
    let e = &w.ext;
    let mut seen = std::collections::HashSet::new();
    for p in &e.placements {
        if !PLACEMENTS.contains(&p.as_str()) {
            return Err(bad(w, format!("unknown placement {p} (topbar, sidebar, dashboard, menubar)")));
        }
        if !seen.insert(p.as_str()) {
            return Err(bad(w, format!("placement {p} is listed twice")));
        }
    }
    if let Some(pv) = &e.preview {
        validate_data(pv).map_err(|x| bad(w, format!("preview is not valid WidgetData: {}", x.message)))?;
        if serde_json::to_string(pv).map(|s| s.len()).unwrap_or(usize::MAX) > PREVIEW_MAX_BYTES {
            return Err(bad(w, format!("preview is larger than {} KB", PREVIEW_MAX_BYTES / 1024)));
        }
    }
    if e.detail.is_some() && e.detail_action.is_some() {
        return Err(bad(w, "give detail or detailAction, not both"));
    }
    if let Some(a) = &e.detail_action {
        match m.action(a) {
            None => return Err(bad(w, format!("detailAction {a} is not one of this app's actions"))),
            Some(d) if d.side_effect != SideEffect::None => return Err(bad(w, format!("detailAction {a} must have side effect none"))),
            Some(_) => {}
        }
    }
    if let Some(d) = &e.detail {
        if !m.views.iter().any(|v| v.id == d.view) {
            return Err(bad(w, format!("detail.view {} is not one of this app's views", d.view)));
        }
    }
    if let Some(s) = &e.source {
        if s.kinds() != 1 {
            return Err(bad(w, "source needs exactly one of action, kv or url"));
        }
        if s.app.is_some() && s.action.is_none() {
            return Err(bad(w, "source.app only goes with source.action"));
        }
        if let Some(a) = &s.action {
            match &s.app {
                None => match m.action(a) {
                    None => return Err(bad(w, format!("source.action {a} is not one of this app's actions"))),
                    Some(d) if d.side_effect != SideEffect::None => return Err(bad(w, format!("source.action {a} must have side effect none"))),
                    Some(_) => {}
                },
                Some(app) => {
                    if app == &m.id {
                        return Err(bad(w, "source.app is this app: leave it out"));
                    }
                    if m.declares("actions.invoke").is_none() {
                        return Err(bad(w, "another app's action as the source needs the actions.invoke capability"));
                    }
                }
            }
        }
        if let Some(k) = &s.kv {
            if k.is_empty() || k.chars().count() > 200 {
                return Err(bad(w, "source.kv must be a key of 1-200 characters"));
            }
            if m.declares("storage.kv").is_none() {
                return Err(bad(w, "source.kv needs the storage.kv capability"));
            }
        }
        if let Some(u) = &s.url {
            let host = u.strip_prefix("https://").map(|r| r.split(['/', '?', '#']).next().unwrap_or("").split('@').next_back().unwrap_or("").split(':').next().unwrap_or(""));
            let Some(host) = host.filter(|h| !h.is_empty()) else {
                return Err(bad(w, "source.url must be an https:// address"));
            };
            let hosts: Vec<&str> = m.declares("net.fetch").and_then(|c| c.constraints.get("hosts")).and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            let listed = hosts.iter().any(|h| *h == host || h.strip_prefix("*.").is_some_and(|d| host.ends_with(&format!(".{d}"))));
            if !listed {
                return Err(bad(w, format!("source.url names {host}, which is not one of the hosts declared for net.fetch")));
            }
        }
    }
    if w.action.is_empty() && e.source.is_none() {
        return Err(bad(w, "needs an action or a source"));
    }
    if let Some(needs) = &e.needs {
        for n in needs {
            if m.declares(n).is_none() {
                return Err(bad(w, format!("needs {n}, which the app does not declare: a widget can have less than its app, never more")));
            }
        }
    }
    if let Some(options) = &e.options {
        crate::widget_options::check_options(options, &|a| m.action(a).map(|d| d.side_effect == SideEffect::None)).map_err(|x| bad(w, x))?;
    }
    Ok(())
}

/// The widgets of a manifest (as JSON) in the short form the catalogue and the Widget Gallery use for apps that are not
/// installed yet: no action ids, no input schema, only what a person needs to see and choose (`CatalogEntry.widgets`, AK8).
pub fn catalog_widgets(manifest: &Value) -> Vec<Value> {
    manifest["widgets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|w| {
            let id = w["id"].as_str()?;
            let title = w["title"].as_str()?;
            let sizes: Vec<Value> = w["sizes"].as_array().filter(|a| !a.is_empty()).cloned().unwrap_or_else(|| vec![json!("m")]);
            let default_size = w["defaultSize"].as_str().filter(|d| sizes.iter().any(|s| s == d)).map(str::to_string).or_else(|| sizes[0].as_str().map(str::to_string));
            let placements: Vec<Value> = w["placements"].as_array().filter(|a| !a.is_empty()).cloned().unwrap_or_else(|| DEFAULT_PLACEMENTS.iter().map(|p| json!(p)).collect());
            Some(json!({
                "id": id, "title": title, "description": w["description"].as_str().unwrap_or(""),
                "sizes": sizes, "defaultSize": default_size, "placements": placements,
                "preview": w["preview"].clone(),
            }))
        })
        .collect()
}

// ---------------------------------------------------------------- WidgetData

/// A row's `avatar`: `seed` 1..=64 characters, optional whole `hue` 0..=359, optional `glyph` of at most 16 characters,
/// optional `icon` (a name) of at most 24.
/// Unknown keys are ignored.
fn check_avatar(v: &Value, at: &str) -> Result<(), MiniError> {
    let a = v.as_object().ok_or_else(|| inv(format!("{at}.avatar must be an object")))?;
    let seed_ok = a.get("seed").and_then(Value::as_str).is_some_and(|s| (1..=AVATAR_SEED_MAX).contains(&s.chars().count()));
    if !seed_ok {
        return Err(inv(format!("{at}.avatar.seed must be 1 to {AVATAR_SEED_MAX} characters")));
    }
    if let Some(h) = a.get("hue").filter(|h| !h.is_null()) {
        let whole = h.as_u64().or_else(|| h.as_f64().filter(|f| f.fract() == 0.0 && *f >= 0.0 && *f < AVATAR_HUES as f64).map(|f| f as u64));
        if !whole.is_some_and(|n| n < AVATAR_HUES) {
            return Err(inv(format!("{at}.avatar.hue must be a whole number from 0 to {}", AVATAR_HUES - 1)));
        }
    }
    if let Some(g) = a.get("glyph").filter(|g| !g.is_null()) {
        if !g.as_str().is_some_and(|s| s.chars().count() <= AVATAR_GLYPH_MAX) {
            return Err(inv(format!("{at}.avatar.glyph must be at most {AVATAR_GLYPH_MAX} characters")));
        }
    }
    if let Some(i) = a.get("icon").filter(|i| !i.is_null()) {
        if !i.as_str().is_some_and(|s| s.len() <= AVATAR_ICON_MAX) {
            return Err(inv(format!("{at}.avatar.icon must be a name of at most {AVATAR_ICON_MAX} characters")));
        }
    }
    Ok(())
}

fn inv(msg: impl Into<String>) -> MiniError {
    MiniError::invalid(msg.into())
}

fn opt_string(o: &Map<String, Value>, k: &str, max: usize) -> MiniResult<()> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(()),
        Some(Value::String(s)) if s.chars().count() <= max => Ok(()),
        _ => Err(inv(format!("{k} must be a string of at most {max} characters"))),
    }
}

fn check_open(v: Option<&Value>, at: &str) -> MiniResult<()> {
    match v {
        None | Some(Value::Null) => Ok(()),
        Some(Value::Object(o)) if o.get("app").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) => Ok(()),
        _ => Err(inv(format!("{at}.open needs app"))),
    }
}

fn check_action(v: Option<&Value>, at: &str) -> MiniResult<()> {
    match v {
        None | Some(Value::Null) => Ok(()),
        Some(Value::Object(o)) if good_action(o) => Ok(()),
        _ => Err(inv(format!("{at}.action needs id and label"))),
    }
}

fn filled(o: &serde_json::Map<String, Value>, k: &str) -> bool {
    o.get(k).and_then(Value::as_str).is_some_and(|s| !s.is_empty())
}

fn text_or_none(o: &serde_json::Map<String, Value>, k: &str) -> bool {
    o.get(k).is_none_or(|v| v.is_null() || v.is_string())
}

fn good_action(o: &serde_json::Map<String, Value>) -> bool {
    filled(o, "id")
        && filled(o, "label")
        && text_or_none(o, "icon")
        && text_or_none(o, "done")
        && o.get("undo").is_none_or(|u| u.is_null() || u.as_object().is_some_and(|u| filled(u, "id")))
}

/// The last moment a JavaScript `Date` can hold (ms either side of 1970): past it a time would be drawn as "Invalid Date".
const TIME_MAX: f64 = 8.64e15;

fn good_time(v: &Value) -> bool {
    v.as_f64().is_some_and(|n| n.abs() <= TIME_MAX)
}

/// The latest `WidgetData.endsAt` (year 2100), as for an activity's times (CONTRACT § 3.11).
pub const ENDS_AT_MAX: f64 = 4_102_444_800_000.0;

fn good_end(v: &Value) -> bool {
    v.as_f64().is_some_and(|n| n.fract() == 0.0 && n > 0.0 && n <= ENDS_AT_MAX)
}

/// Most buttons a widget may have for itself (`WidgetData.actions`).
pub const ACTIONS_MAX: usize = 3;
/// Most entries a row's "More" menu may have (`items[].more`).
pub const ROW_MORE_MAX: usize = 4;
/// Longest `hint` of such an entry, in characters: a few quiet words after its label ("Mon 28 Dec").
pub const HINT_MAX: usize = 24;

fn good_hint(v: Option<&Value>) -> bool {
    v.is_none_or(|h| h.is_null() || h.as_str().is_some_and(|s| s.chars().count() <= HINT_MAX))
}

/// What an IANA time zone looks like ("Asia/Tokyo", "Etc/GMT+3"). Whether it exists is asked where the time is drawn.
fn zone_shaped(s: &str) -> bool {
    let part = |p: &str| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'+' | b'-'));
    s.len() <= 64 && s.starts_with(|c: char| c.is_ascii_alphabetic()) && s.split('/').count() <= 3 && s.split('/').all(part)
}

/// A row's `more`: other things to do with it, each an action like the row's own.
fn check_more(v: Option<&Value>, at: &str) -> MiniResult<()> {
    match v {
        None | Some(Value::Null) => Ok(()),
        Some(Value::Array(a)) if a.len() <= ROW_MORE_MAX => match a.iter().position(|a| !a.as_object().is_some_and(good_action)) {
            Some(i) => Err(inv(format!("{at}.more[{i}] needs id and label"))),
            None => match a.iter().position(|a| !good_hint(a.get("hint"))) {
                Some(i) => Err(inv(format!("{at}.more[{i}].hint must be at most {HINT_MAX} characters"))),
                None => Ok(()),
            },
        },
        Some(_) => Err(inv(format!("{at}.more must be a list of at most {ROW_MORE_MAX}"))),
    }
}

/// `actions` (buttons for the widget as a whole) and `add` (a one-line box whose text goes to an action). Any kind may have them.
fn check_acts(o: &serde_json::Map<String, Value>) -> MiniResult<()> {
    match o.get("actions") {
        None | Some(Value::Null) => {}
        Some(Value::Array(a)) if a.len() <= ACTIONS_MAX => {
            if let Some(i) = a.iter().position(|a| !a.as_object().is_some_and(good_action)) {
                return Err(inv(format!("actions[{i}] needs id and label")));
            }
        }
        Some(_) => return Err(inv(format!("actions must be a list of at most {ACTIONS_MAX}"))),
    }
    match o.get("add") {
        None | Some(Value::Null) => Ok(()),
        Some(Value::Object(a))
            if ["id", "label", "field"].iter().all(|k| filled(a, k))
                && ["placeholder", "done"].iter().all(|k| text_or_none(a, k))
                && a.get("input").is_none_or(|v| v.is_null() || v.is_object()) =>
        {
            // The input field that takes a day, a time or a length read out of the words. It cannot be the one the words go to.
            let mut reads = 0;
            for k in ["day", "when", "minutes"] {
                match a.get(k) {
                    None | Some(Value::Null) => {}
                    Some(Value::String(d)) if !d.is_empty() && a.get("field").and_then(Value::as_str) != Some(d.as_str()) => reads += 1,
                    Some(_) => return Err(inv(format!("add.{k} must name another field than add.field"))),
                }
            }
            if reads > 1 {
                return Err(inv("add takes one of day, when and minutes"));
            }
            Ok(())
        }
        Some(_) => Err(inv("add needs id, label and field")),
    }
}

/// Most marks and bars of a strip of days (`days`), and the longest sentence about it, in characters.
pub const DAY_MARKS_MAX: usize = 14;
pub const DAY_BARS_MAX: usize = 31;
pub const DAYS_TEXT_MAX: usize = 120;
pub const DAY_MARKS: &[&str] = &["done", "partly", "missed", "off", "today"];

/// What a day looks like (`YYYY-MM-DD`). Whether the month has that many days is not asked.
fn day_shaped(s: &str) -> bool {
    let b = s.as_bytes();
    let digits = |r: std::ops::Range<usize>| b[r].iter().all(u8::is_ascii_digit);
    let two = |i: usize| (b[i] - b'0') * 10 + (b[i + 1] - b'0');
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && digits(0..4) && digits(5..7) && digits(8..10) && (1..=12).contains(&two(5)) && (1..=31).contains(&two(8))
}

/// `days` (of the widget or of a row): a few days as marks or bars, with the sentence that says them.
/// The twin of `checkWidgetDays` in `sdk/js/src/widgets.ts`; both run `sdk/js/contract/widget-days.cases.json`.
fn check_days(v: Option<&Value>, at: &str) -> MiniResult<()> {
    let Some(v) = v.filter(|v| !v.is_null()) else { return Ok(()) };
    let o = v.as_object().ok_or_else(|| inv(format!("{at} must be an object")))?;
    if !o.get("text").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= DAYS_TEXT_MAX) {
        return Err(inv(format!("{at}.text must be a sentence of at most {DAYS_TEXT_MAX} characters")));
    }
    if !o.get("from").and_then(Value::as_str).is_some_and(day_shaped) {
        return Err(inv(format!("{at}.from must be a day such as 2026-12-24")));
    }
    let part = |k: &str| o.get(k).filter(|v| !v.is_null());
    let count = match (part("marks"), part("bars")) {
        (Some(marks), None) => marks
            .as_array()
            .filter(|a| (2..=DAY_MARKS_MAX).contains(&a.len()) && a.iter().all(|m| m.as_str().is_some_and(|m| DAY_MARKS.contains(&m))))
            .map(Vec::len)
            .ok_or_else(|| inv(format!("{at}.marks must be 2 to {DAY_MARKS_MAX} of {}", DAY_MARKS.join(", "))))?,
        (None, Some(bars)) => bars
            .as_array()
            .filter(|a| (2..=DAY_BARS_MAX).contains(&a.len()) && a.iter().all(|n| n.as_f64().is_some_and(|n| n.is_finite() && n >= 0.0)))
            .map(Vec::len)
            .ok_or_else(|| inv(format!("{at}.bars must be 2 to {DAY_BARS_MAX} numbers from 0")))?,
        _ => return Err(inv(format!("{at} needs marks or bars, and not both"))),
    };
    if part("today").is_some_and(|t| !t.as_f64().is_some_and(|n| n.fract() == 0.0 && n >= 0.0 && n < count as f64)) {
        return Err(inv(format!("{at}.today must be the place of one of its days, from 0")));
    }
    Ok(())
}

/// Check a `WidgetData` value (CONTRACT § 3.7): the kind is known and the fields that kind draws are there and well-typed.
/// Extra fields are allowed (ignored by the shell). The twin is `checkWidgetData` in `sdk/js/src/widgets.ts`; both run
/// `sdk/js/contract/widget-data.cases.json`.
pub fn validate_data(v: &Value) -> MiniResult<()> {
    let o = v.as_object().ok_or_else(|| inv("WidgetData must be an object"))?;
    let kind = o.get("kind").and_then(Value::as_str).unwrap_or("");
    if !KINDS.contains(&kind) {
        return Err(inv(format!("kind must be one of {}", KINDS.join(", "))));
    }
    for k in ["title", "subtitle", "caption", "unit"] {
        opt_string(o, k, 300)?;
    }
    if let Some(t) = o.get("updatedAt").filter(|t| !t.is_null()) {
        if !(good_time(t) && t.as_f64().is_some_and(|n| n >= 0.0)) {
            return Err(inv("updatedAt must be a time in milliseconds"));
        }
    }
    if let Some(t) = o.get("endsAt").filter(|t| !t.is_null()) {
        if !good_end(t) {
            return Err(inv("endsAt must be a time in milliseconds"));
        }
    }
    let items = match o.get("items") {
        None | Some(Value::Null) => None,
        Some(Value::Array(a)) if a.len() <= MAX_ITEMS => Some(a),
        Some(_) => return Err(inv(format!("items must be a list of at most {MAX_ITEMS}"))),
    };
    if let Some(items) = items {
        for (i, it) in items.iter().enumerate() {
            let at = format!("items[{i}]");
            let io = it.as_object().ok_or_else(|| inv(format!("{at} must be an object")))?;
            if !io.get("title").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
                return Err(inv(format!("{at}.title is required")));
            }
            for k in ["subtitle", "icon", "badge", "id"] {
                opt_string(io, k, 300).map_err(|e| inv(format!("{at}: {}", e.message)))?;
            }
            if let Some(t) = io.get("tint").filter(|t| !t.is_null()) {
                if !t.as_str().is_some_and(|t| TINTS.contains(&t)) {
                    return Err(inv(format!("{at}.tint must be one of {}", TINTS.join(", "))));
                }
            }
            if let Some(t) = io.get("time").filter(|t| !t.is_null()) {
                if !good_time(t) {
                    return Err(inv(format!("{at}.time must be a time in milliseconds")));
                }
            }
            if let Some(c) = io.get("clock").filter(|c| !c.is_null()) {
                if !c.as_str().is_some_and(zone_shaped) {
                    return Err(inv(format!("{at}.clock must be a time zone such as Asia/Tokyo")));
                }
            }
            for k in ["endsAt", "since"] {
                if io.get(k).is_some_and(|t| !t.is_null() && !good_end(t)) {
                    return Err(inv(format!("{at}.{k} must be a time in milliseconds")));
                }
            }
            check_open(io.get("open"), &at)?;
            check_action(io.get("action"), &at)?;
            check_days(io.get("days"), &format!("{at}.days"))?;
            check_more(io.get("more"), &at)?;
            if let Some(a) = io.get("avatar").filter(|a| !a.is_null()) {
                check_avatar(a, &at)?;
            }
        }
    }
    match kind {
        "metric" => match o.get("value") {
            Some(Value::String(_)) | Some(Value::Number(_)) => {}
            _ => return Err(inv("a metric needs a value (string or number)")),
        },
        "list" | "timeline" => {
            if items.is_none() {
                return Err(inv(format!("a {kind} needs items")));
            }
        }
        "chart" => {
            let s = o.get("series").and_then(Value::as_array).ok_or_else(|| inv("a chart needs series"))?;
            for (i, se) in s.iter().enumerate() {
                let pts = se.get("points").and_then(Value::as_array).ok_or_else(|| inv(format!("series[{i}].points is required")))?;
                let ok = pts.iter().all(|p| p.as_array().is_some_and(|p| p.len() == 2 && (p[0].is_number() || p[0].is_string()) && p[1].is_number()));
                if !ok || !se.get("name").is_some_and(Value::is_string) {
                    return Err(inv(format!("series[{i}] needs a name and [x, y] points")));
                }
            }
            if let Some(c) = o.get("chart").filter(|c| !c.is_null()) {
                if !c.as_str().is_some_and(|c| matches!(c, "line" | "bar" | "area")) {
                    return Err(inv("chart must be line, bar or area"));
                }
            }
        }
        "table" => {
            let cols = o.get("columns").and_then(Value::as_array).ok_or_else(|| inv("a table needs columns"))?;
            let rows = o.get("rows").and_then(Value::as_array).ok_or_else(|| inv("a table needs rows"))?;
            if !cols.iter().all(Value::is_string) || !rows.iter().all(|r| r.as_array().is_some_and(|r| r.iter().all(|c| c.is_string() || c.is_number()))) {
                return Err(inv("columns are strings; rows are lists of strings and numbers"));
            }
        }
        "markdown" => {
            if !o.get("markdown").is_some_and(Value::is_string) {
                return Err(inv("a markdown widget needs markdown"));
            }
        }
        "progress" => {
            let p = o.get("progress").and_then(Value::as_object).ok_or_else(|| inv("a progress widget needs progress"))?;
            if !(p.get("value").is_some_and(Value::is_number) && p.get("max").is_some_and(Value::is_number)) {
                return Err(inv("progress needs value and max"));
            }
        }
        "empty" => {
            let e = o.get("empty").and_then(Value::as_object).ok_or_else(|| inv("an empty widget needs empty.text"))?;
            if !e.get("text").is_some_and(Value::is_string) {
                return Err(inv("an empty widget needs empty.text"));
            }
            if !text_or_none(e, "icon") {
                return Err(inv("empty.icon must be the name of an icon"));
            }
            check_action(e.get("action"), "empty")?;
        }
        _ => {}
    }
    check_days(o.get("days"), "days")?;
    check_acts(o)?;
    if let Some(f) = o.get("footer").filter(|f| !f.is_null()) {
        if !f.get("text").is_some_and(Value::is_string) {
            return Err(inv("footer needs text"));
        }
        check_open(f.get("open"), "footer")?;
    }
    if let Some(c) = o.get("chosen").filter(|c| !c.is_null()) {
        if !c.as_object().is_some_and(|c| text_or_none(c, "text") && text_or_none(c, "gone") && text_or_none(c, "ask")) {
            return Err(inv("chosen needs text, gone or ask"));
        }
    }
    Ok(())
}

/// `validate_data` plus the payload cap (§ 7.6): the check the host applies to every pulled or pushed value.
pub fn validate_payload(v: &Value) -> MiniResult<usize> {
    let len = serde_json::to_string(v).map(|s| s.len()).unwrap_or(usize::MAX);
    if len > budget::PAYLOAD_MAX_BYTES {
        return Err(MiniError::new(crate::ErrorCode::InvalidInput, format!("The widget sent {} KB; the most a widget may send is {} KB.", len.div_ceil(1024), budget::PAYLOAD_MAX_BYTES / 1024))
            .with_detail(json!({ "reason": "payload_too_large", "bytes": len, "maxBytes": budget::PAYLOAD_MAX_BYTES })));
    }
    validate_data(v)?;
    Ok(len)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(widgets: Value) -> Manifest {
        let mut m: Manifest = serde_json::from_value(json!({
            "schema": "mini.app/v1", "id": "dev.acme.thing", "name": "Thing", "version": "1.0.0", "publisher": {"id": "acme", "name": "Acme"},
            "entry": {"ui": "ui/index.html", "worker": "worker.js"},
            "views": [{"id": "main", "title": "Thing", "slots": ["full-page"]}, {"id": "detail", "title": "Detail", "slots": ["pane"]}],
            "actions": [
                {"id": "thing.widget.v1", "title": "W", "sideEffect": "none", "handler": "worker"},
                {"id": "thing.detail.v1", "title": "D", "sideEffect": "none", "handler": "worker"},
                {"id": "thing.write.v1", "title": "X", "sideEffect": "local", "handler": "worker"}
            ],
            "capabilities": [{"id": "storage.kv", "reason": "k"}, {"id": "net.fetch", "reason": "n", "hosts": ["api.example.com", "*.cdn.example.org"]}]
        })).unwrap();
        m.widgets = serde_json::from_value(widgets).unwrap();
        m
    }

    fn check(w: Value) -> Result<(), String> {
        manifest(json!([w])).validate().map_err(|e| e.message)
    }

    #[test]
    fn flattened_fields_round_trip_and_old_manifests_are_unchanged() {
        let w: WidgetDef = serde_json::from_value(json!({"id": "a", "title": "A", "action": "thing.widget.v1"})).unwrap();
        assert!(w.ext == WidgetExt::default());
        assert_eq!(serde_json::to_value(&w).unwrap(), json!({"id": "a", "title": "A", "action": "thing.widget.v1"}));
        let w: WidgetDef = serde_json::from_value(json!({"id": "a", "title": "A", "action": "thing.widget.v1", "placements": ["sidebar", "dashboard"],
            "preview": {"kind": "metric", "value": 3}, "detail": {"view": "detail", "params": {"x": 1}}, "needs": ["storage.kv"]})).unwrap();
        assert_eq!(w.ext.placements, ["sidebar", "dashboard"]);
        assert_eq!(w.ext.detail.as_ref().unwrap().view, "detail");
        let back = serde_json::to_value(&w).unwrap();
        assert_eq!(back["placements"], json!(["sidebar", "dashboard"]));
        assert_eq!(back["preview"]["value"], 3);
        assert!(w.supports("sidebar") && !w.supports("topbar"));
        let plain: WidgetDef = serde_json::from_value(json!({"id": "a", "title": "A", "action": "x"})).unwrap();
        assert!(plain.supports("dashboard") && !plain.supports("sidebar"), "dashboard is the default placement");
    }

    #[test]
    fn placements_preview_detail_are_checked() {
        let base = || json!({"id": "a", "title": "A", "action": "thing.widget.v1"});
        let with = |k: &str, v: Value| { let mut b = base(); b[k] = v; b };
        assert!(check(with("placements", json!(["sidebar", "topbar", "dashboard"]))).is_ok());
        assert!(check(with("placements", json!(["dashboard", "menubar"]))).is_ok(), "the menu bar popover is a placement");
        assert!(check(with("placements", json!(["lockscreen"]))).unwrap_err().contains("unknown placement"));
        assert!(check(with("placements", json!(["dock"]))).unwrap_err().contains("(topbar, sidebar, dashboard, menubar)"));
        assert!(check(with("placements", json!(["sidebar", "sidebar"]))).unwrap_err().contains("twice"));
        assert!(check(with("preview", json!({"kind": "list", "items": [{"title": "One"}]}))).is_ok());
        assert!(check(with("preview", json!({"kind": "pie"}))).unwrap_err().contains("preview is not valid"));
        let big = json!({"kind": "markdown", "markdown": "x".repeat(PREVIEW_MAX_BYTES + 10)});
        assert!(check(with("preview", big)).unwrap_err().contains("larger than"));
        assert!(check(with("detailAction", json!("thing.detail.v1"))).is_ok());
        assert!(check(with("detailAction", json!("thing.write.v1"))).unwrap_err().contains("side effect none"));
        assert!(check(with("detailAction", json!("nope.v1"))).unwrap_err().contains("not one of this app's actions"));
        assert!(check(with("detail", json!({"view": "detail"}))).is_ok());
        assert!(check(with("detail", json!({"view": "missing"}))).unwrap_err().contains("not one of this app's views"));
        let mut both = base();
        both["detail"] = json!({"view": "detail"});
        both["detailAction"] = json!("thing.detail.v1");
        assert!(check(both).unwrap_err().contains("not both"));
    }

    #[test]
    fn options_are_checked_and_handed_on_as_written() {
        let options = json!([{"id": "note", "label": "Note", "kind": "choice", "choices": [{"value": "", "label": "Every note"}], "from": "thing.detail.v1"}, {"id": "days", "label": "Days ahead", "kind": "number", "default": 7, "min": 1, "max": 60}]);
        let with = |o: Value| json!({"id": "a", "title": "A", "action": "thing.widget.v1", "options": o});
        assert!(check(with(options.clone())).is_ok());
        let w: WidgetDef = serde_json::from_value(with(options.clone())).unwrap();
        assert_eq!(serde_json::to_value(&w).unwrap()["options"], options);
        let mut write = options;
        write[0]["from"] = json!("thing.write.v1");
        assert!(check(with(write)).unwrap_err().contains("widget a: option note: from thing.write.v1 must have side effect none"));
        assert!(check(with(json!([1, 2, 3, 4, 5]))).unwrap_err().contains("at most 4"));
    }

    #[test]
    fn what_was_chosen_is_checked() {
        let with = |c: Value| validate_data(&json!({"kind": "metric", "value": 1, "chosen": c}));
        assert!(with(json!({"text": "Website"})).is_ok() && with(json!({"gone": "note"})).is_ok() && with(json!({"ask": "note"})).is_ok() && with(Value::Null).is_ok());
        assert!(with(json!({"text": 3})).is_err() && with(json!({"ask": true})).is_err() && with(json!("Website")).is_err());
    }

    /// The fixture shared with `sdk/js/test/widgetDays.test.ts`: the same strip of days, the same answer.
    #[test]
    fn days_match_the_shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/widget-days.cases.json");
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let all = doc["cases"].as_array().unwrap();
        assert!(all.len() >= 18, "the fixture has {} cases", all.len());
        for c in all {
            let (name, problem) = (&c["name"], c["problem"].as_str().map(str::to_string));
            let whole = validate_data(&json!({"kind": "metric", "value": 1, "days": c["days"]})).err().map(|e| e.message);
            assert_eq!(whole, problem, "{name}");
            let row = validate_data(&json!({"kind": "list", "items": [{"title": "A", "days": c["days"]}]})).err().map(|e| e.message);
            assert_eq!(row, problem.map(|p| format!("items[0].{p}")), "{name} (row)");
        }
    }

    #[test]
    fn sources_and_needs_are_checked() {
        let base = |s: Value| json!({"id": "a", "title": "A", "source": s});
        assert!(check(base(json!({"action": "thing.widget.v1"}))).is_ok(), "a widget may have a source and no action");
        assert!(check(base(json!({"kv": "widget.cache"}))).is_ok());
        assert!(check(base(json!({"url": "https://api.example.com/w.json"}))).is_ok());
        assert!(check(base(json!({"url": "https://x.cdn.example.org/w.json"}))).is_ok(), "wildcard hosts match");
        assert!(check(base(json!({"url": "https://evil.example.net/w.json"}))).unwrap_err().contains("not one of the hosts"));
        assert!(check(base(json!({"url": "http://api.example.com/w.json"}))).unwrap_err().contains("https"));
        assert!(check(base(json!({"action": "thing.widget.v1", "kv": "k"}))).unwrap_err().contains("exactly one"));
        assert!(check(base(json!({"action": "thing.write.v1"}))).unwrap_err().contains("side effect none"));
        assert!(check(base(json!({"app": "dev.other", "action": "other.w.v1"}))).unwrap_err().contains("actions.invoke"));
        assert!(check(json!({"id": "a", "title": "A"})).unwrap_err().contains("not one of this app's actions"));
        let w = |needs: Value| json!({"id": "a", "title": "A", "action": "thing.widget.v1", "needs": needs});
        assert!(check(w(json!(["storage.kv"]))).is_ok());
        assert!(check(w(json!(["host.fs"]))).unwrap_err().contains("less than its app, never more"));
    }

    #[test]
    fn claim_allows_only_needs() {
        let m = manifest(json!([{"id": "a", "title": "A", "action": "thing.widget.v1", "needs": ["storage.kv"]}, {"id": "b", "title": "B", "action": "thing.widget.v1"}]));
        let a = WidgetClaim::new(&m.widgets[0]);
        assert!(a.allows("storage.kv") && !a.allows("net.fetch"));
        assert!(WidgetClaim::new(&m.widgets[1]).allows("net.fetch"), "no needs: the app's own capabilities");
    }

    #[test]
    fn catalog_form_has_what_a_person_chooses_from() {
        let man = json!({"widgets": [{"id": "a", "title": "A", "action": "x", "sizes": ["s", "l"], "defaultSize": "l", "placements": ["sidebar"], "preview": {"kind": "metric", "value": 1}}, {"id": "b", "title": "B", "action": "y"}]});
        let c = catalog_widgets(&man);
        assert_eq!(c.len(), 2);
        assert_eq!(c[0]["placements"], json!(["sidebar"]));
        assert_eq!(c[0]["defaultSize"], "l");
        assert!(c[0].get("action").is_none(), "action ids are not part of the catalogue form");
        assert_eq!(c[1]["placements"], json!(["dashboard"]));
        assert_eq!(c[1]["sizes"], json!(["m"]));
    }

    #[test]
    fn payload_cap() {
        assert!(validate_payload(&json!({"kind": "metric", "value": 1})).is_ok());
        let big = json!({"kind": "markdown", "markdown": "x".repeat(60 * 1024)});
        let e = validate_payload(&big).unwrap_err();
        assert_eq!(e.detail.as_ref().unwrap()["reason"], "payload_too_large");
        assert!(e.message.contains("50 KB"));
    }

    /// The fixture shared with `sdk/js/test/widgetStyle.test.ts`: the same input gives the same style.
    #[test]
    fn widget_style_matches_the_shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/widget-style.cases.json");
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert_eq!(doc["presets"], json!(WIDGET_PRESET_IDS), "the fixture names the registry's ids");
        let all = doc["cases"].as_array().unwrap();
        assert!(all.len() >= 20, "the fixture has {} cases", all.len());
        for c in all {
            let got = serde_json::to_value(normalize_widget_style(&c["input"])).unwrap();
            assert_eq!(got, c["expect"], "{}", c["name"]);
            // normalizing is idempotent, and serde reads it the same way
            assert_eq!(serde_json::to_value(normalize_widget_style(&got)).unwrap(), got, "{} (idempotent)", c["name"]);
            let via_serde: WidgetStyle = serde_json::from_value(c["input"].clone()).unwrap();
            assert_eq!(serde_json::to_value(via_serde).unwrap(), c["expect"], "{} (serde)", c["name"]);
        }
    }

    #[test]
    fn widget_style_serialises_camel_case_with_no_empty_tint() {
        let s = normalize_widget_style(&json!({"preset": "glass", "mode": "dark", "tint": "warn", "split": false}));
        assert_eq!(serde_json::to_value(&s).unwrap(), json!({"preset": "glass", "mode": "dark", "tint": "warn", "split": false}));
        assert_eq!(serde_json::to_value(WidgetStyle::default()).unwrap(), json!({"preset": "glass", "mode": "auto", "split": true}));
    }

    /// The fixture shared with `sdk/js/test/widgetData.test.ts`: what one side takes the other takes, and what is refused is refused
    /// for the same field.
    #[test]
    fn widget_data_follows_the_shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/widget-data.cases.json");
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let cases = doc["cases"].as_array().unwrap();
        assert!(cases.len() >= 60, "the fixture has {} cases", cases.len());
        for c in cases {
            let (name, got) = (&c["name"], validate_data(&c["data"]).map_err(|e| e.message));
            match c["refused"].as_str() {
                None => assert_eq!(got, Ok(()), "{name}"),
                Some(about) => assert!(got.as_ref().is_err_and(|m| m.contains(about)), "{name}: got {got:?}, wanted a refusal about {about}"),
            }
        }
    }

    #[test]
    fn widget_data_kinds() {
        assert!(validate_data(&json!({"kind": "metric", "value": 3, "unit": "tasks"})).is_ok());
        assert!(validate_data(&json!({"kind": "metric"})).is_err());
        assert!(validate_data(&json!({"kind": "list", "items": [{"title": "A", "tint": "warn", "open": {"app": "dev.mini.notes", "params": {"id": "n1"}}}]})).is_ok());
        assert!(validate_data(&json!({"kind": "list", "items": [{"subtitle": "no title"}]})).is_err());
        assert!(validate_data(&json!({"kind": "list", "items": [{"title": "A", "tint": "pink"}]})).is_err());
        assert!(validate_data(&json!({"kind": "list", "items": [{"title": "A", "action": {"id": "x.y.v1"}}]})).is_err());
        assert!(validate_data(&json!({"kind": "chart", "chart": "bar", "series": [{"name": "runs", "points": [["Mon", 2], [2, 3]]}]})).is_ok());
        assert!(validate_data(&json!({"kind": "chart", "series": [{"name": "runs", "points": [[1]]}]})).is_err());
        assert!(validate_data(&json!({"kind": "table", "columns": ["a"], "rows": [["x"], [1]]})).is_ok());
        assert!(validate_data(&json!({"kind": "progress", "progress": {"value": 1, "max": 3}})).is_ok());
        assert!(validate_data(&json!({"kind": "empty", "empty": {"text": "Nothing yet", "action": {"id": "a.b.v1", "label": "Add"}}})).is_ok());
        assert!(validate_data(&json!({"kind": "empty"})).is_err());
        assert!(validate_data(&json!({"kind": "markdown", "markdown": "**hi**", "footer": {"text": "All", "open": {"app": "x"}}})).is_ok());
        assert!(validate_data(&json!({"kind": "pie"})).is_err());
        assert!(validate_data(&json!([])).is_err());
    }

    fn row_with_avatar(avatar: Value) -> Value {
        json!({"kind": "list", "items": [{"title": "A", "avatar": avatar}]})
    }

    #[test]
    fn row_avatar_accepts_valid_shapes() {
        assert!(validate_data(&row_with_avatar(json!({"seed": "ada", "hue": 200, "glyph": "A"}))).is_ok());
        assert!(validate_data(&row_with_avatar(json!({"seed": "ada"}))).is_ok());
        assert!(validate_data(&row_with_avatar(json!({"seed": "ada", "hue": null, "glyph": null}))).is_ok());
        assert!(validate_data(&row_with_avatar(Value::Null)).is_ok());
        assert!(validate_data(&row_with_avatar(json!({"seed": "ada", "hue": 200.0}))).is_ok());
        assert!(validate_data(&row_with_avatar(json!({"seed": "ada", "hue": 0}))).is_ok());
        assert!(validate_data(&row_with_avatar(json!({"seed": "ada", "hue": 359}))).is_ok());
        assert!(validate_data(&row_with_avatar(json!({"seed": "ada", "extra": [1]}))).is_ok());
        assert!(validate_data(&json!({"kind": "list", "items": [{"title": "A"}]})).is_ok());
    }

    #[test]
    fn row_avatar_refusals_name_the_row() {
        let cases = [
            (json!("ada"), "items[0].avatar must be an object"),
            (json!([]), "items[0].avatar must be an object"),
            (json!({}), "items[0].avatar.seed must be 1 to 64 characters"),
            (json!({"seed": 5}), "items[0].avatar.seed must be 1 to 64 characters"),
            (json!({"seed": ""}), "items[0].avatar.seed must be 1 to 64 characters"),
            (json!({"seed": "a".repeat(65)}), "items[0].avatar.seed must be 1 to 64 characters"),
            (json!({"seed": "a", "hue": 200.5}), "items[0].avatar.hue must be a whole number from 0 to 359"),
            (json!({"seed": "a", "hue": -1}), "items[0].avatar.hue must be a whole number from 0 to 359"),
            (json!({"seed": "a", "hue": 360}), "items[0].avatar.hue must be a whole number from 0 to 359"),
            (json!({"seed": "a", "hue": "200"}), "items[0].avatar.hue must be a whole number from 0 to 359"),
            (json!({"seed": "a", "glyph": 7}), "items[0].avatar.glyph must be at most 16 characters"),
            (json!({"seed": "a", "glyph": "g".repeat(17)}), "items[0].avatar.glyph must be at most 16 characters"),
        ];
        for (avatar, want) in cases {
            let err = validate_data(&row_with_avatar(avatar.clone())).expect_err(&format!("{avatar} should be refused"));
            assert!(err.message.contains(want), "{avatar}: got {:?}, wanted {want}", err.message);
        }
    }

    #[test]
    fn a_row_may_have_a_few_more_actions() {
        let row = |more: Value| json!({"kind": "list", "items": [{"title": "A", "more": more}]});
        let go = json!({"id": "a.b.v1", "label": "Move to tomorrow", "icon": "clock", "done": "Moved", "undo": {"id": "a.b.v1"}});
        for ok in [json!([]), Value::Null, json!([go]), json!([go, go, go, go])] {
            assert!(validate_data(&row(ok.clone())).is_ok(), "{ok}");
        }
        for (more, want) in [
            (json!([go, go, go, go, go]), "items[0].more must be a list of at most 4"),
            (json!({}), "items[0].more must be a list of at most 4"),
            (json!([go, {"id": "a.b.v1"}]), "items[0].more[1] needs id and label"),
            (json!([{"id": "a.b.v1", "label": "Go", "undo": {}}]), "items[0].more[0] needs id and label"),
            (json!([null]), "items[0].more[0] needs id and label"),
        ] {
            assert_eq!(validate_data(&row(more.clone())).expect_err("refused").message, want, "{more}");
        }
    }

    #[test]
    fn an_entry_of_a_rows_menu_may_have_a_short_hint() {
        let row = |hint: Value| json!({"kind": "list", "items": [{"title": "A", "more": [{"id": "a.b.v1", "label": "Go"}, {"id": "a.b.v1", "label": "Move to next week", "hint": hint}]}]});
        for ok in [Value::Null, json!(""), json!("Mon 28 Dec"), json!("é".repeat(24))] {
            assert!(validate_data(&row(ok.clone())).is_ok(), "{ok}");
        }
        for hint in [json!("é".repeat(25)), json!(28), json!({})] {
            assert_eq!(validate_data(&row(hint.clone())).expect_err("refused").message, "items[0].more[1].hint must be at most 24 characters", "{hint}");
        }
    }

    #[test]
    fn row_avatar_seed_counts_characters_not_bytes() {
        assert!(validate_data(&row_with_avatar(json!({"seed": "a".repeat(64)}))).is_ok());
        assert!(validate_data(&row_with_avatar(json!({"seed": "é".repeat(64)}))).is_ok());
        assert!(validate_data(&row_with_avatar(json!({"seed": "é".repeat(65)}))).is_err());
        assert!(validate_data(&row_with_avatar(json!({"seed": "a", "glyph": "é".repeat(16)}))).is_ok());
    }

    #[test]
    fn buttons_and_the_box_of_a_widget() {
        let go = json!({"id": "a.b.v1", "label": "Go", "icon": "check", "done": "Done", "undo": {"id": "a.c.v1"}});
        let ok = json!({"kind": "metric", "value": 1, "actions": [go], "add": {"id": "a.b.v1", "label": "Add", "field": "text", "input": {}}});
        assert!(validate_data(&ok).is_ok());
        for bad in [
            json!({"kind": "metric", "value": 1, "actions": [go, go, go, go]}),
            json!({"kind": "metric", "value": 1, "actions": [{"id": "a.b.v1", "label": "Go", "undo": {}}]}),
            json!({"kind": "metric", "value": 1, "add": {"id": "a.b.v1", "label": "Add"}}),
            json!({"kind": "metric", "value": 1, "add": {"id": "a.b.v1", "label": "Add", "field": "text", "input": [1]}}),
        ] {
            assert!(validate_data(&bad).is_err(), "{bad} should be refused");
        }
    }

    #[test]
    fn the_box_of_a_widget_may_name_a_field_for_a_day() {
        let with = |day: Value| json!({"kind": "metric", "value": 1, "add": {"id": "a.b.v1", "label": "Add", "field": "text", "day": day}});
        for good in [json!("due"), Value::Null] {
            assert!(validate_data(&with(good.clone())).is_ok(), "{good}");
        }
        for bad in [json!(""), json!("text"), json!(7), json!(true)] {
            assert_eq!(validate_data(&with(bad.clone())).expect_err(&bad.to_string()).message, "add.day must name another field than add.field");
        }
    }

    #[test]
    fn a_row_that_is_a_clock_names_a_time_zone() {
        let with = |z: Value| json!({"kind": "list", "items": [{"title": "Tokyo", "clock": z}]});
        for good in [json!("Asia/Tokyo"), json!("UTC"), json!("Etc/GMT+3"), json!("America/Argentina/Buenos_Aires"), Value::Null] {
            validate_data(&with(good.clone())).unwrap_or_else(|e| panic!("{good}: {}", e.message));
        }
        for bad in [json!(""), json!(9), json!("Asia/"), json!("a b"), json!("a/b/c/d"), json!("x".repeat(65))] {
            assert_eq!(validate_data(&with(bad.clone())).expect_err(&bad.to_string()).message, "items[0].clock must be a time zone such as Asia/Tokyo");
        }
    }

    #[test]
    fn a_widget_may_say_when_it_ends() {
        let with = |t: Value| json!({"kind": "progress", "progress": {"value": 13, "max": 25, "label": "12 min left"}, "endsAt": t});
        for ok in [json!(1_766_570_400_000_u64), Value::Null] {
            assert!(validate_data(&with(ok.clone())).is_ok(), "{ok}");
        }
        for bad in [json!("10:00"), json!(0), json!(-1), json!(1.5), json!(9e15)] {
            assert_eq!(validate_data(&with(bad.clone())).expect_err(&bad.to_string()).message, "endsAt must be a time in milliseconds");
        }
    }
}
