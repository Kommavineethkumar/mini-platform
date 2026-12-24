//! Presentation levels of widgets (docs/design/app-kinds.md § 7.4, AK9; CONTRACT § 3.7 "Presentation levels").
//!
//! **One module decides what a widget may show to whom.** Whatever draws a widget (the Dashboard, the widget runtime, the
//! sidebar block, the top bar chip, the lock screen, a tray popover) passes the widget's output through
//! [`redact_widget_output`] and draws only what comes back. The twin is `redactWidgetOutput` in `sdk/types/redaction.ts`;
//! both run the cases in `sdk/js/contract/widget-redaction.cases.json`, so the two cannot drift. Change the Rust side, the
//! TypeScript side and the fixture together.
//!
//! The app marks, the host redacts: `widgets[].privacy` (`public`, `private` default, `secret`), `private` marks inside
//! `WidgetData`, and `WidgetData.glance`. Redaction happens before pixels exist.
//!
//! | Level | Shows |
//! | --- | --- |
//! | `full` | everything the action returned |
//! | `redacted` | structure, counts, and what is not marked private; marked items become bars; actions removed |
//! | `glance` | an icon, a tint and one string of at most 24 characters, authored by the app |
//! | `hidden` | nothing |
//!
//! | Audience | `public` | `private` | `secret` |
//! | --- | --- | --- | --- |
//! | person (unlocked, not shared) | full | full | full |
//! | locked | full | redacted | glance |
//! | presenting (screen sharing) | full | redacted | glance |
//! | team dashboard | full | redacted | hidden |
//! | island and top bar | glance | glance | glance |
//!
//! `privacy.widgetsWhenLocked` changes the locked row: `hide` shows nothing, `show` lets `private` widgets show in full
//! (the person's own choice; `secret` stays glance). An organisation can only lower a level (`dashboard.audience.*`).
//! When several audiences apply at once (locked while presenting) the lowest level wins. A widget's buttons work only at
//! `full` and never while locked (`interactive`).
//!
//! **Fail safe.** In a widget that is not `public`, data with no `private` mark anywhere is redacted whole: forgetting to
//! mark hides, it does not leak.

use crate::{Manifest, MiniError, MiniResult};
use serde_json::{json, Map, Value};

/// How much of a widget may be seen. Ordered: `Hidden < Glance < Redacted < Full`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    Hidden,
    Glance,
    Redacted,
    Full,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Level::Hidden => "hidden",
            Level::Glance => "glance",
            Level::Redacted => "redacted",
            Level::Full => "full",
        }
    }
    pub fn parse(s: &str) -> Option<Level> {
        [Level::Hidden, Level::Glance, Level::Redacted, Level::Full].into_iter().find(|l| l.as_str() == s)
    }
}

/// `widgets[].privacy`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Privacy {
    Public,
    Private,
    Secret,
}

impl Privacy {
    pub const ALL: [&'static str; 3] = ["public", "private", "secret"];
    pub fn as_str(self) -> &'static str {
        match self {
            Privacy::Public => "public",
            Privacy::Private => "private",
            Privacy::Secret => "secret",
        }
    }
    /// A missing or unknown value is `private`: the safe default.
    pub fn parse(s: Option<&str>) -> Privacy {
        match s {
            Some("public") => Privacy::Public,
            Some("secret") => Privacy::Secret,
            _ => Privacy::Private,
        }
    }
}

/// Where the widget is being drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Surface {
    Dashboard,
    Sidebar,
    /// The top band (a chip) or the island: always glance.
    Topbar,
    Island,
    /// The lock screen or any other place shown while Mini is locked.
    Lock,
    /// A team dashboard or wall display.
    Team,
}

impl Surface {
    pub fn parse(s: Option<&str>) -> Surface {
        match s {
            Some("sidebar") => Surface::Sidebar,
            Some("topbar") => Surface::Topbar,
            Some("island") => Surface::Island,
            Some("lock") => Surface::Lock,
            Some("team") => Surface::Team,
            _ => Surface::Dashboard,
        }
    }
}

/// `privacy.widgetsWhenLocked`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhenLocked {
    Redact,
    Hide,
    Show,
}

impl WhenLocked {
    pub fn parse(s: Option<&str>) -> WhenLocked {
        match s {
            Some("hide") => WhenLocked::Hide,
            Some("show") => WhenLocked::Show,
            _ => WhenLocked::Redact,
        }
    }
}

/// Who is looking. The audiences a surface and the shell's state add up to (see [`audiences`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Audience {
    Island,
    Locked,
    Presenting,
    Team,
    Person,
}

impl Audience {
    pub fn as_str(self) -> &'static str {
        match self {
            Audience::Island => "island",
            Audience::Locked => "locked",
            Audience::Presenting => "presenting",
            Audience::Team => "team",
            Audience::Person => "person",
        }
    }
}

/// Organisation ceilings (`dashboard.audience.<audience>`): a level an audience may not exceed. Absent: no ceiling.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AudiencePolicy {
    pub person: Option<Level>,
    pub locked: Option<Level>,
    pub presenting: Option<Level>,
    pub team: Option<Level>,
}

impl AudiencePolicy {
    /// From the `dashboard.audience` object of an org policy: `{person?, locked?, presenting?, team?}`, each `full`,
    /// `redacted`, `glance` or `hidden`. Anything else is ignored (an unknown word never lowers a level).
    pub fn from_json(v: &Value) -> AudiencePolicy {
        let get = |k: &str| v.get(k).and_then(|x| x.as_str()).and_then(Level::parse);
        AudiencePolicy { person: get("person"), locked: get("locked"), presenting: get("presenting"), team: get("team") }
    }
    fn ceiling(&self, a: Audience) -> Option<Level> {
        match a {
            Audience::Person => self.person,
            Audience::Locked => self.locked,
            Audience::Presenting => self.presenting,
            Audience::Team => self.team,
            Audience::Island => None,
        }
    }
}

/// Everything the function needs to know about the viewer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AudienceContext {
    pub surface: Surface,
    /// Mini is locked (idle lock, vault locked, the person locked it).
    pub locked: bool,
    /// The Presenting switch is on (screen sharing: private details are hidden everywhere).
    pub presenting: bool,
    pub widgets_when_locked: WhenLocked,
    pub policy: AudiencePolicy,
}

impl Default for AudienceContext {
    fn default() -> Self {
        AudienceContext { surface: Surface::Dashboard, locked: false, presenting: false, widgets_when_locked: WhenLocked::Redact, policy: AudiencePolicy::default() }
    }
}

impl AudienceContext {
    /// `{surface?, locked?, presenting?, widgetsWhenLocked?, policy?: {person?, locked?, presenting?, team?}}`.
    pub fn from_json(v: &Value) -> AudienceContext {
        AudienceContext {
            surface: Surface::parse(v.get("surface").and_then(|x| x.as_str())),
            locked: v.get("locked").and_then(|x| x.as_bool()).unwrap_or(false),
            presenting: v.get("presenting").and_then(|x| x.as_bool()).unwrap_or(false),
            widgets_when_locked: WhenLocked::parse(v.get("widgetsWhenLocked").and_then(|x| x.as_str())),
            policy: v.get("policy").map(AudiencePolicy::from_json).unwrap_or_default(),
        }
    }
}

/// The audiences that apply, in the order ties are explained. Never empty.
pub fn audiences(ctx: &AudienceContext) -> Vec<Audience> {
    let mut out = Vec::new();
    if matches!(ctx.surface, Surface::Topbar | Surface::Island) {
        out.push(Audience::Island);
    }
    if ctx.locked || ctx.surface == Surface::Lock {
        out.push(Audience::Locked);
    }
    if ctx.presenting {
        out.push(Audience::Presenting);
    }
    if ctx.surface == Surface::Team {
        out.push(Audience::Team);
    }
    if out.is_empty() {
        out.push(Audience::Person);
    }
    out
}

/// The most one audience may see of a widget with this privacy, before any organisation ceiling.
fn base_level(a: Audience, p: Privacy, when_locked: WhenLocked) -> Level {
    match a {
        Audience::Person => Level::Full,
        Audience::Island => Level::Glance,
        Audience::Locked => match (when_locked, p) {
            (WhenLocked::Hide, _) => Level::Hidden,
            (_, Privacy::Public) => Level::Full,
            (WhenLocked::Show, Privacy::Private) => Level::Full,
            (_, Privacy::Private) => Level::Redacted,
            (_, Privacy::Secret) => Level::Glance,
        },
        Audience::Presenting => match p {
            Privacy::Public => Level::Full,
            Privacy::Private => Level::Redacted,
            Privacy::Secret => Level::Glance,
        },
        Audience::Team => match p {
            Privacy::Public => Level::Full,
            Privacy::Private => Level::Redacted,
            Privacy::Secret => Level::Hidden,
        },
    }
}

/// Why a level is lower than `full`: the audience, or `policy` when an organisation ceiling did it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LimitedBy {
    Audience(Audience),
    Policy,
}

impl LimitedBy {
    pub fn as_str(self) -> &'static str {
        match self {
            LimitedBy::Audience(a) => a.as_str(),
            LimitedBy::Policy => "policy",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Decision {
    pub level: Level,
    /// Buttons work: only at `full`, and never while locked.
    pub interactive: bool,
    pub limited_by: Option<LimitedBy>,
}

/// The level a widget with `privacy` may be drawn at for this viewer.
pub fn widget_level(privacy: Privacy, ctx: &AudienceContext) -> Decision {
    let auds = audiences(ctx);
    let mut best: Option<(Level, LimitedBy)> = None;
    for a in &auds {
        let base = base_level(*a, privacy, ctx.widgets_when_locked);
        let (level, by) = match ctx.policy.ceiling(*a) {
            Some(c) if c < base => (c, LimitedBy::Policy),
            _ => (base, LimitedBy::Audience(*a)),
        };
        if best.is_none_or(|(l, _)| level < l) {
            best = Some((level, by));
        }
    }
    let (level, by) = best.unwrap_or((Level::Hidden, LimitedBy::Policy));
    Decision { level, interactive: level == Level::Full && !auds.contains(&Audience::Locked), limited_by: (level != Level::Full).then_some(by) }
}

/// What a widget may draw: the level, whether its buttons work, why it is limited, and the data to draw.
#[derive(Debug, Clone, PartialEq)]
pub struct RedactedWidget {
    pub level: Level,
    pub interactive: bool,
    pub limited_by: Option<LimitedBy>,
    /// `full` and `redacted`: the `WidgetData` to draw (for `redacted`, with `redacted: true` and no actions).
    pub data: Option<Value>,
    /// `glance`: `{text?, icon?, tint?}`. Empty when the app wrote no glance: draw the app's icon, never a guess.
    pub glance: Option<Value>,
}

impl RedactedWidget {
    pub fn to_json(&self) -> Value {
        let mut o = Map::new();
        o.insert("level".into(), json!(self.level.as_str()));
        o.insert("interactive".into(), json!(self.interactive));
        if let Some(b) = self.limited_by {
            o.insert("limitedBy".into(), json!(b.as_str()));
        }
        if let Some(d) = &self.data {
            o.insert("data".into(), d.clone());
        }
        if let Some(g) = &self.glance {
            o.insert("glance".into(), g.clone());
        }
        Value::Object(o)
    }
}

impl Manifest {
    /// `widgets[].privacy` must be `public`, `private` or `secret`.
    pub(crate) fn validate_widget_privacy(&self) -> MiniResult<()> {
        for w in &self.widgets {
            if let Some(p) = &w.privacy {
                if !Privacy::ALL.contains(&p.as_str()) {
                    return Err(MiniError::invalid(format!("widget {}: privacy must be public, private or secret", w.id)));
                }
            }
        }
        Ok(())
    }
}

const TINTS: [&str; 5] = ["accent", "agent", "ok", "warn", "danger"];
/// Longest glance text, in characters.
pub const GLANCE_MAX: usize = 24;

fn icon_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Never part of a glance: control characters, the marks that turn the words after them the other way until they are closed (the
/// glance stands beside other words, and its end may be cut off), and a byte order mark. The marks Arabic and Hebrew are written
/// with stay.
fn not_shown(c: char) -> bool {
    c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

/// `WidgetData.glance` made safe: text without control characters, trimmed, cut to 24 characters (with an ellipsis), a known
/// tint, a kit icon name. Anything else is dropped.
pub fn glance_of(data: &Value) -> Value {
    let mut o = Map::new();
    if let Some(g) = data.get("glance").filter(|g| g.is_object()) {
        if let Some(t) = g.get("text").and_then(|t| t.as_str()) {
            let clean: String = t.chars().filter(|c| !not_shown(*c)).collect();
            let clean = clean.trim();
            let n = clean.chars().count();
            let text: String = if n > GLANCE_MAX { clean.chars().take(GLANCE_MAX - 1).collect::<String>() + "…" } else { clean.to_string() };
            if !text.is_empty() {
                o.insert("text".into(), json!(text));
            }
        }
        if let Some(t) = g.get("tint").and_then(|t| t.as_str()).filter(|t| TINTS.contains(t)) {
            o.insert("tint".into(), json!(t));
        }
        if let Some(i) = g.get("icon").and_then(|t| t.as_str()).filter(|i| icon_ok(i)) {
            o.insert("icon".into(), json!(i));
        }
    }
    Value::Object(o)
}

fn has_marks(data: &Value) -> bool {
    data.get("private").is_some_and(|p| p.is_boolean()) || data.get("items").and_then(|i| i.as_array()).is_some_and(|items| items.iter().any(|it| it.get("private").is_some_and(|p| p.is_boolean())))
}

fn count_of(data: &Value) -> Option<usize> {
    data.get("items").and_then(|i| i.as_array()).map(|a| a.len()).or_else(|| data.get("rows").and_then(|r| r.as_array()).map(|a| a.len()))
}

/// Fields of the body that `private: true` on the whole widget removes.
const BODY: [&str; 10] = ["title", "subtitle", "value", "unit", "delta", "caption", "series", "columns", "rows", "markdown"];

/// The `redacted` form of `data`: structure and counts, what is marked public, bars for what is marked private, no actions.
fn redact_data(data: &Value, whole: bool) -> Value {
    let mut o = Map::new();
    o.insert("kind".into(), data.get("kind").cloned().unwrap_or(Value::Null));
    o.insert("redacted".into(), json!(true));
    if let Some(t) = data.get("updatedAt").filter(|t| t.is_number()) {
        o.insert("updatedAt".into(), t.clone());
    }
    if whole {
        if let Some(n) = count_of(data) {
            o.insert("count".into(), json!(n));
        }
        return Value::Object(o);
    }
    let top_private = data.get("private").and_then(|p| p.as_bool()) == Some(true);
    if let Some(c) = data.get("chart").filter(|c| c.is_string()) {
        o.insert("chart".into(), c.clone());
    }
    if let Some(n) = count_of(data) {
        o.insert("count".into(), json!(n));
    }
    if !top_private {
        for k in BODY.iter().chain(["progress"].iter()) {
            if let Some(v) = data.get(*k) {
                o.insert((*k).into(), v.clone());
            }
        }
        if let Some(f) = data.get("footer").filter(|f| f.is_object()) {
            o.insert("footer".into(), f.clone());
        }
        if let Some(e) = data.get("empty").and_then(|e| e.as_object()) {
            let mut e = e.clone();
            e.remove("action");
            o.insert("empty".into(), Value::Object(e));
        }
    } else if let Some(p) = data.get("progress").and_then(|p| p.as_object()) {
        // The bar itself is structure; its label is words.
        let mut p = p.clone();
        p.remove("label");
        o.insert("progress".into(), Value::Object(p));
    }
    if let Some(items) = data.get("items").and_then(|i| i.as_array()) {
        let out: Vec<Value> = items
            .iter()
            .map(|it| {
                let mut r = Map::new();
                let marked = it.get("private").and_then(|p| p.as_bool());
                // `private: true` on the widget covers its rows; a row that may show says so itself.
                if marked == Some(true) || (top_private && marked != Some(false)) {
                    r.insert("redacted".into(), json!(true));
                    for k in ["icon", "tint"] {
                        if let Some(v) = it.get(k) {
                            r.insert(k.into(), v.clone());
                        }
                    }
                } else if let Some(src) = it.as_object() {
                    for (k, v) in src {
                        if k != "action" && k != "more" && k != "private" {
                            r.insert(k.clone(), v.clone());
                        }
                    }
                }
                Value::Object(r)
            })
            .collect();
        o.insert("items".into(), Value::Array(out));
    }
    Value::Object(o)
}

/// **The one call every widget output goes through before it is drawn.** `data` is what the widget's action returned
/// (`WidgetData`), `privacy` is `widgets[].privacy` (`None` or unknown: `private`), `ctx` says who is looking.
/// Draw only what is returned: `data` at `full` and `redacted`, `glance` at `glance`, nothing at `hidden`; enable buttons
/// only when `interactive`.
pub fn redact_widget_output(data: &Value, privacy: Option<&str>, ctx: &AudienceContext) -> RedactedWidget {
    let privacy = Privacy::parse(privacy);
    let d = widget_level(privacy, ctx);
    let hidden = |by: Option<LimitedBy>| RedactedWidget { level: Level::Hidden, interactive: false, limited_by: by, data: None, glance: None };
    if !data.is_object() {
        return hidden(d.limited_by);
    }
    let mut out = RedactedWidget { level: d.level, interactive: d.interactive, limited_by: d.limited_by, data: None, glance: None };
    match d.level {
        Level::Hidden => {}
        Level::Glance => out.glance = Some(glance_of(data)),
        Level::Redacted => out.data = Some(redact_data(data, privacy != Privacy::Public && !has_marks(data))),
        Level::Full => out.data = Some(data.clone()),
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cases() -> Vec<Value> {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/widget-redaction.cases.json");
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        doc["cases"].as_array().unwrap().clone()
    }

    /// The fixture shared with `sdk/js/test/redaction.test.ts`: the same input gives the same output.
    #[test]
    fn redaction_matches_the_shared_cases() {
        let all = cases();
        assert!(all.len() >= 60, "the fixture has {} cases", all.len());
        for c in &all {
            let name = c["name"].as_str().unwrap();
            let ctx = AudienceContext::from_json(&c["ctx"]);
            let got = redact_widget_output(&c["data"], c["privacy"].as_str(), &ctx).to_json();
            assert_eq!(got, c["expect"], "{name}");
        }
    }

    #[test]
    fn levels_only_go_down() {
        // Every audience, privacy and policy: the result never exceeds the person's own view and `hidden` is the floor.
        for p in [Privacy::Public, Privacy::Private, Privacy::Secret] {
            for locked in [false, true] {
                for presenting in [false, true] {
                    for surface in [Surface::Dashboard, Surface::Team, Surface::Topbar, Surface::Lock] {
                        let ctx = AudienceContext { surface, locked, presenting, ..Default::default() };
                        let d = widget_level(p, &ctx);
                        assert!(d.level <= Level::Full);
                        assert_eq!(d.interactive, d.level == Level::Full && !audiences(&ctx).contains(&Audience::Locked));
                    }
                }
            }
        }
    }

    #[test]
    fn a_policy_can_lower_but_never_raise() {
        let ctx = AudienceContext { locked: true, policy: AudiencePolicy { locked: Some(Level::Full), ..Default::default() }, ..Default::default() };
        assert_eq!(widget_level(Privacy::Private, &ctx).level, Level::Redacted, "a ceiling of full does not raise redacted");
        let ctx = AudienceContext { locked: true, policy: AudiencePolicy { locked: Some(Level::Glance), ..Default::default() }, ..Default::default() };
        assert_eq!(widget_level(Privacy::Private, &ctx).level, Level::Glance);
        assert_eq!(AudiencePolicy::from_json(&json!({"locked": "nonsense", "team": "glance"})).locked, None);
    }
}
