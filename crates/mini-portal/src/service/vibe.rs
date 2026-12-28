//! App styles and the vibe check (docs/design/builder-styles.md): how a place wants the apps made for it to look and read, and who
//! has looked at one before other people get it.
//!
//! Both are kept as Builder's settings (`crate::appconfig`), so an organisation, a workspace and a project each set their own with
//! the permission they already have. This module checks those values, says which of them count together, and holds the check: a
//! listing in a place that asks for one waits until it has it, whatever the client sent. What an app may reach is never decided
//! here; a bot that finds an app clear cannot let in new access (`bot_may_not`).

use super::*;
use crate::appconfig::{self, Effective, Layers, Level, OrgSettingDef};
use crate::store::vibe::VibeCheck;
use mini_contract::ScopeKind;
use serde_json::Map;

pub const BUILDER_ID: &str = mini_contract::app_ids::BUILDER;
pub const BUILDER_NAME: &str = "Builder";
const STYLES: &str = "styles";
const DEFAULT_STYLE: &str = "defaultStyle";
const CHECK: &str = "vibeCheck";

pub const MAX_STYLES: usize = 12;
pub const MAX_RULES: usize = 12;
const MAX_NAME: usize = 40;
const MAX_ABOUT: usize = 120;
const MAX_RULE: usize = 160;
/// The style ids that Builder has itself (`apps/builder/src/core/vibe/styles.ts`); a test there keeps the two equal.
pub const OWN_STYLES: [&str; 4] = ["mini", "compact", "friendly", "document"];
const ACCENTS: [&str; 4] = ["blue", "teal", "rust", "red"];
const DENSITIES: [&str; 2] = ["regular", "compact"];
const DISPLAYS: [&str; 3] = ["sans", "book", "rounded"];
/// How long a bot has before the people who can let an app in are asked themselves.
pub const BOT_HAS_MS: i64 = 15 * 60_000;
/// The most answers kept for one listing; the oldest go.
const MAX_CHECKS: usize = 10;

// ---------------------------------------------------------------- the settings

/// Builder's `orgSettings`, as the portal itself knows them. `apps/builder/manifest.json` declares the same list.
pub fn schema() -> Vec<OrgSettingDef> {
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
    let mut first = def(DEFAULT_STYLE, "string", "Style people start with", "The id of one of the styles, or of one of Mini's own.", json!(OWN_STYLES[0]));
    first.max_length = Some(60);
    vec![
        def(
            STYLES,
            "json",
            "Styles",
            "How apps made here look and read: {\"items\": [{\"id\": \"house\", \"name\": \"House style\", \"look\": {\"accent\": \"#0e7490\"}, \"rules\": [\"Say technician, not user\"]}]}.",
            json!({"items": []}),
        ),
        first,
        def(
            CHECK,
            "json",
            "Before an app is shared",
            r#"The vibe check: {"mode": "off" | "maker" | "admin" | "bot", "bot": "bot:<you>/<botId>", "whenClear": "publish" | "wait", "mustPass": true}. With mustPass, only an app that passes is shared, whoever shares it."#,
            json!({"mode": "off"}),
        ),
    ]
}

fn line(v: Option<&Value>, max: usize) -> Result<String, &'static str> {
    let s = match v {
        None | Some(Value::Null) => return Ok(String::new()),
        Some(Value::String(s)) => s.split_whitespace().collect::<Vec<_>>().join(" "),
        _ => return Err("is not text"),
    };
    if s.chars().any(char::is_control) {
        return Err("has characters that cannot be shown");
    }
    if s.chars().count() > max {
        return Err("is too long");
    }
    Ok(s)
}

fn word<'a>(look: &'a Value, key: &str, table: &[&str]) -> Result<&'a str, String> {
    match look.get(key) {
        None | Some(Value::Null) => Ok(""),
        Some(Value::String(s)) if table.contains(&s.as_str()) => Ok(s),
        _ => Err(format!("{key} is one of {}", table.join(", "))),
    }
}

fn style(v: &Value) -> Result<Value, String> {
    let id = v["id"].as_str().unwrap_or_default();
    if id.is_empty() || id.len() > 40 || !id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
        return Err("needs an id of small letters, digits and -".into());
    }
    if OWN_STYLES.contains(&id) {
        return Err(format!("the id {id} belongs to one of Mini's own styles"));
    }
    let name = line(v.get("name"), MAX_NAME).map_err(|e| format!("its name {e} (at most {MAX_NAME} characters)"))?;
    if name.is_empty() {
        return Err("needs a name".into());
    }
    let about = line(v.get("about"), MAX_ABOUT).map_err(|e| format!("its description {e} (at most {MAX_ABOUT} characters)"))?;
    let look = v.get("look").cloned().unwrap_or(json!({}));
    if !look.is_object() {
        return Err("its look is not an object".into());
    }
    let accent = match look.get("accent").and_then(Value::as_str) {
        None if look.get("accent").is_none_or(Value::is_null) => String::new(),
        Some(a) if ACCENTS.contains(&a) => a.into(),
        Some(a) if a.len() == 7 && a.starts_with('#') && a[1..].bytes().all(|b| b.is_ascii_hexdigit()) => a.to_ascii_lowercase(),
        _ => return Err(format!("its colour is one of {} or #rrggbb", ACCENTS.join(", "))),
    };
    let mut kept = Map::new();
    for (key, value) in [("accent", accent.as_str()), ("density", word(&look, "density", &DENSITIES)?), ("display", word(&look, "display", &DISPLAYS)?)] {
        if !value.is_empty() {
            kept.insert(key.into(), json!(value));
        }
    }
    let mut rules: Vec<String> = Vec::new();
    for r in v["rules"].as_array().into_iter().flatten() {
        let r = line(Some(r), MAX_RULE).map_err(|e| format!("one of its rules {e} (at most {MAX_RULE} characters)"))?;
        if !r.is_empty() && !rules.iter().any(|x| x.eq_ignore_ascii_case(&r)) {
            rules.push(r);
        }
    }
    if rules.len() > MAX_RULES {
        return Err(format!("has more than {MAX_RULES} rules"));
    }
    let mut out = json!({"id": id, "name": name, "look": kept, "rules": rules});
    if !about.is_empty() {
        out["about"] = json!(about);
    }
    Ok(out)
}

/// A value of one of Builder's settings in the form it is stored in, or why it cannot be.
pub fn normalize_setting(key: &str, v: Value) -> MiniResult<Value> {
    match key {
        STYLES => {
            let items = v["items"].as_array().ok_or_else(|| MiniError::invalid("Styles: expected {\"items\": [...]}."))?;
            if items.len() > MAX_STYLES {
                return Err(MiniError::invalid(format!("At most {MAX_STYLES} styles. Remove one first.")));
            }
            let mut out: Vec<Value> = Vec::new();
            for (i, item) in items.iter().enumerate() {
                let s = style(item).map_err(|e| MiniError::invalid(format!("Style {}: {e}.", i + 1)))?;
                if out.iter().any(|x| x["id"] == s["id"]) {
                    return Err(MiniError::invalid(format!("Style {}: another style has the same id.", i + 1)));
                }
                out.push(s);
            }
            Ok(json!({"items": out}))
        }
        CHECK => Ok(CheckRule::read(&v)?.json()),
        _ => Ok(v),
    }
}

/// Checked when the check is set: a bot has to be the caller's own, registered here, and its owner someone who may let apps in. A
/// bot that was there already stays, so another admin can change the rest.
pub fn guard(tx: &mut Tx<'_>, user: &User, scope: &appconfig::ScopeIds, level: Level, was: &Map<String, Value>, next: &Map<String, Value>) -> MiniResult<()> {
    let bot_of = |m: &Map<String, Value>| m.get(CHECK).map(CheckRule::of).filter(|c| c.mode == Mode::Bot).and_then(|c| c.bot);
    let Some(bot) = bot_of(next) else { return Ok(()) };
    if bot_of(was).as_ref() == Some(&bot) {
        return Ok(());
    }
    let address = Address::parse(&bot).filter(|a| a.is_bot() && a.is_local()).ok_or_else(|| MiniError::invalid("Choose a bot for the vibe check."))?;
    if address.owner() != user.id {
        return Err(MiniError::forbidden("Choose one of your own bots: it checks apps on your computer, with your AI model."));
    }
    let (kind, id) = match level {
        Level::Org => (ScopeKind::Org, scope.org_id.clone()),
        Level::Workspace => (ScopeKind::Workspace, scope.workspace_id.clone().unwrap_or_default()),
        Level::Project => (ScopeKind::Project, scope.project_id.clone().unwrap_or_default()),
    };
    if !bot_stands(tx, &scope.org_id, &address, kind, &id)? {
        return Err(MiniError::invalid("That bot is not here any more. Choose another one."));
    }
    Ok(())
}

// ---------------------------------------------------------------- what counts together

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Off,
    Maker,
    Admin,
    Bot,
}

/// What a place asks for before an app is shared there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckRule {
    pub mode: Mode,
    pub bot: Option<String>,
    pub bot_name: String,
    /// With a bot: it shares an app that is clear. Otherwise an admin still says yes.
    pub publish: bool,
    /// Only an app that the check finds clear is shared, whoever shares it and whoever could let it in.
    pub must_pass: bool,
}

impl Default for CheckRule {
    fn default() -> Self {
        Self { mode: Mode::Off, bot: None, bot_name: String::new(), publish: false, must_pass: false }
    }
}

impl CheckRule {
    fn read(v: &Value) -> MiniResult<CheckRule> {
        let mode = match v["mode"].as_str() {
            Some("off") => Mode::Off,
            Some("maker") => Mode::Maker,
            Some("admin") => Mode::Admin,
            Some("bot") => Mode::Bot,
            _ => return Err(MiniError::invalid("The vibe check is off, maker, admin or bot.")),
        };
        let must_pass = match &v["mustPass"] {
            Value::Null => false,
            Value::Bool(b) => *b && mode != Mode::Off,
            _ => return Err(MiniError::invalid("mustPass is true or false.")),
        };
        if mode != Mode::Bot {
            return Ok(CheckRule { mode, must_pass, ..Default::default() });
        }
        let bot = v["bot"].as_str().filter(|b| Address::parse(b).is_some_and(|a| a.is_bot() && a.is_local())).ok_or_else(|| MiniError::invalid("Choose a bot for the vibe check."))?;
        let bot_name = line(v.get("botName"), 80).map_err(|e| MiniError::invalid(format!("The bot's name {e}.")))?;
        let publish = match v["whenClear"].as_str() {
            Some("publish") => true,
            Some("wait") | None => false,
            _ => return Err(MiniError::invalid("After the check, an app is shared (publish) or waits for an admin (wait).")),
        };
        Ok(CheckRule { mode, bot: Some(bot.into()), bot_name, publish, must_pass })
    }

    /// As stored. A value that cannot be read asks an admin: a damaged setting never opens the door.
    fn of(v: &Value) -> CheckRule {
        Self::read(v).unwrap_or(CheckRule { mode: Mode::Admin, ..Default::default() })
    }

    fn json(&self) -> Value {
        let mut out = match self.mode {
            Mode::Off => json!({"mode": "off"}),
            Mode::Maker => json!({"mode": "maker"}),
            Mode::Admin => json!({"mode": "admin"}),
            Mode::Bot => json!({"mode": "bot", "bot": self.bot, "botName": self.bot_name, "whenClear": if self.publish { "publish" } else { "wait" }}),
        };
        if self.must_pass {
            out["mustPass"] = json!(true);
        }
        out
    }

    /// How much it asks for. With the last two an admin says yes in the end.
    fn weight(&self) -> u8 {
        match (self.mode, self.publish) {
            (Mode::Off, _) => 0,
            (Mode::Maker, _) => 1,
            (Mode::Bot, true) => 2,
            (Mode::Bot, false) | (Mode::Admin, _) => 3,
        }
    }

    /// Whether somebody other than the person sharing has to have looked.
    pub fn holds(&self) -> bool {
        matches!(self.mode, Mode::Admin | Mode::Bot)
    }
}

/// The strictest of what the levels ask for; of two that ask for as much, the one nearest to the app.
fn strictest<'a>(levels: impl Iterator<Item = (&'static str, &'a Value)>) -> (CheckRule, &'static str) {
    let mut best = (CheckRule::default(), "default");
    // Asked for at any level, it holds for all: a project cannot let in what its workspace would not.
    let mut must_pass = false;
    for (level, v) in levels {
        let rule = CheckRule::of(v);
        must_pass |= rule.must_pass;
        if rule.weight() >= best.0.weight() {
            best = (rule, level);
        }
    }
    best.0.must_pass = must_pass;
    best
}

fn each_level<'a>(layers: &'a Layers, key: &'static str) -> impl DoubleEndedIterator<Item = (&'static str, &'a Value)> {
    [("org", Some(&layers.org)), ("workspace", layers.workspace.as_ref()), ("project", layers.project.as_ref())]
        .into_iter()
        .filter_map(move |(level, m)| m.and_then(|m| m.get(key)).map(|v| (level, v)))
}

/// Builder's settings do not replace each other from level to level as others do: every level's styles can be chosen, the nearest
/// first, and the strictest check counts.
pub fn effective(e: &mut Effective, layers: &Layers) {
    let mut styles: Vec<Value> = Vec::new();
    for (level, v) in each_level(layers, STYLES).rev() {
        for s in v["items"].as_array().into_iter().flatten() {
            if !styles.iter().any(|x| x["id"] == s["id"]) {
                let mut s = s.clone();
                s["from"] = json!(level);
                styles.push(s);
            }
        }
    }
    e.values.insert(STYLES.into(), json!({"items": styles}));
    let (rule, level) = strictest(each_level(layers, CHECK));
    e.values.insert(CHECK.into(), rule.json());
    e.sources.insert(CHECK.into(), json!(level));
}

fn layers_of(tx: &mut Tx<'_>, org: &str, kind: ScopeKind, id: &str) -> MiniResult<Layers> {
    let (ws, project) = match kind {
        ScopeKind::Workspace => (Some(id.to_string()), None),
        ScopeKind::Project => (tx.project_by_id(id)?.map(|p| p.workspace_id), Some(id)),
        _ => (None, None),
    };
    appconfig::load_layers(tx, org, BUILDER_ID, ws.as_deref(), project)
}

/// Whether a bot's answers count in a place: it is still registered, and its owner may let apps in there.
fn bot_stands(tx: &mut Tx<'_>, org: &str, bot: &Address, kind: ScopeKind, id: &str) -> MiniResult<bool> {
    let Some(m) = tx.bot_member(org, bot)? else { return Ok(false) };
    let Some(owner) = tx.user_by_id(&m.owner_user_id)? else { return Ok(false) };
    perm::can(tx, &owner, Perm::Approve, &Target::Scope(kind, Some(id.to_string())))
}

/// What sharing in this place asks for now. A bot that is gone, or whose owner may not let apps in any more, leaves it to an admin.
pub fn rule_for(tx: &mut Tx<'_>, org: Option<&str>, kind: ScopeKind, id: Option<&str>) -> MiniResult<CheckRule> {
    let (Some(org), Some(id)) = (org, id) else { return Ok(CheckRule::default()) };
    if !matches!(kind, ScopeKind::Org | ScopeKind::Workspace | ScopeKind::Project) {
        return Ok(CheckRule::default());
    }
    let layers = layers_of(tx, org, kind, id)?;
    let rule = strictest(each_level(&layers, CHECK)).0;
    if let Some(bot) = rule.bot.as_deref().and_then(Address::parse) {
        if !bot_stands(tx, org, &bot, kind, id)? {
            return Ok(CheckRule { mode: Mode::Admin, must_pass: rule.must_pass, ..Default::default() });
        }
    }
    Ok(rule)
}

/// The style that an app is checked against: the one its maker chose where the place has it, else the one people start with there.
/// Only the id for one of Mini's own, which Builder knows. A place with styles of its own is not checked against another.
fn guide(tx: &mut Tx<'_>, org: &str, kind: ScopeKind, id: &str, chosen: Option<&str>) -> MiniResult<Value> {
    let layers = layers_of(tx, org, kind, id)?;
    let mut e = Effective::default();
    effective(&mut e, &layers);
    let styles = e.values[STYLES]["items"].as_array().cloned().unwrap_or_default();
    let first = each_level(&layers, DEFAULT_STYLE).last().and_then(|(_, v)| v.as_str()).unwrap_or(OWN_STYLES[0]).to_string();
    let find = |id: &str| styles.iter().find(|s| s["id"] == id).cloned();
    if let Some(s) = chosen.and_then(find) {
        return Ok(s);
    }
    if let Some(c) = chosen.filter(|c| OWN_STYLES.contains(c) && (styles.is_empty() || first == *c)) {
        return Ok(json!({"id": c}));
    }
    // A style people start with that was removed since: the first there is.
    Ok(find(&first).or_else(|| (!OWN_STYLES.contains(&first.as_str())).then(|| styles.first().cloned()).flatten())
        .unwrap_or_else(|| json!({"id": if OWN_STYLES.contains(&first.as_str()) { first.as_str() } else { OWN_STYLES[0] }})))
}

/// `GET /vibe?scopeKind=&scopeId=&style=`: what sharing in this place asks for, and the style an app is checked against. For anyone
/// who can see the place.
pub fn place(tx: &mut Tx<'_>, user: &User, kind: &str, id: &str, chosen: Option<&str>) -> MiniResult<Value> {
    let kind = crate::model::parse_scope(kind)?;
    let target = Target::Scope(kind, Some(id.to_string()));
    match kind {
        ScopeKind::Org => perm::require(tx, user, Perm::ReadOrg, &target)?,
        ScopeKind::Workspace => perm::require(tx, user, Perm::ViewWorkspace, &target)?,
        ScopeKind::Project => perm::require(tx, user, Perm::ViewProject, &target)?,
        _ => return Err(MiniError::invalid("Only an organisation, workspace or project has styles.")),
    }
    let org = packages::scope_org(tx, kind, Some(id))?.ok_or_else(|| MiniError::not_found("Not found."))?;
    let rule = rule_for(tx, Some(&org), kind, Some(id))?;
    Ok(json!({"check": rule.json(), "guide": guide(tx, &org, kind, id, chosen)?, "decides": perm::can(tx, user, Perm::Approve, &target)?}))
}

// ---------------------------------------------------------------- one answer

/// A check that comes with a share, or is sent for one that waits.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VibeIn {
    #[serde(default)]
    pub result: Value,
    /// The person read it and shares (what `maker` asks for).
    #[serde(default)]
    pub confirmed: bool,
    /// Why the app is different, in the person's words.
    #[serde(default)]
    pub note: Option<String>,
}

/// An answer in the form it is kept in: known fields, cut to length. The verdict is worked out again from what each rule says, so
/// nothing can call itself clear.
fn clean_result(v: &Value) -> Value {
    let text = |v: &Value, max: usize| -> String {
        v.as_str().unwrap_or_default().chars().map(|c| if c.is_control() { ' ' } else { c }).take(max).collect::<String>().trim().to_string()
    };
    let items: Vec<Value> = v["items"].as_array().into_iter().flatten().take(40).filter_map(|i| {
        let rule = text(&i["rule"], 200);
        if rule.is_empty() {
            return None;
        }
        let state = match i["state"].as_str() {
            Some("ok") => "ok",
            Some("off") => "off",
            _ => "unsure",
        };
        let mut out = json!({"rule": rule, "state": state, "by": if i["by"] == "measured" { "measured" } else { "model" }});
        for (key, max) in [("why", 300), ("where", 160)] {
            let t = text(&i[key], max);
            if !t.is_empty() {
                out[key] = json!(t);
            }
        }
        Some(out)
    }).collect();
    let said = v["verdict"].as_str().unwrap_or("unchecked");
    let verdict = if said == "unchecked" || items.is_empty() {
        "unchecked"
    } else if said == "clear" && items.iter().all(|i| i["state"] == "ok") {
        "clear"
    } else {
        "look"
    };
    let mut out = json!({"verdict": verdict, "style": {"id": text(&v["style"]["id"], 60), "name": text(&v["style"]["name"], MAX_NAME)}, "items": items});
    let reason = text(&v["reason"], 300);
    if !reason.is_empty() {
        out["reason"] = json!(reason);
    }
    out
}

fn keep(tx: &mut Tx<'_>, l: &Listing, by: &User, kind: &str, bot: Option<(&str, &str)>, input: &VibeIn) -> MiniResult<VibeCheck> {
    let c = VibeCheck {
        id: new_id("vib"),
        listing_id: l.id.clone(),
        kind: kind.into(),
        by_user: by.id.clone(),
        bot: bot.map(|b| b.0.to_string()),
        bot_name: bot.map(|b| b.1.to_string()),
        result: clean_result(&input.result),
        note: input.note.as_deref().map(|n| n.trim().chars().take(500).collect::<String>()).filter(|n| !n.is_empty()),
        confirmed: input.confirmed,
        at: now_ms(),
    };
    tx.vibe_check_put(&c, MAX_CHECKS)?;
    Ok(c)
}

/// The check that came with a share.
pub fn keep_shared(tx: &mut Tx<'_>, l: &Listing, by: &User, decides: bool, input: Option<&VibeIn>) -> MiniResult<()> {
    if let Some(input) = input {
        keep(tx, l, by, if decides { "admin" } else { "maker" }, None, input)?;
    }
    Ok(())
}

/// Whether a share may go out without anyone else having looked, by the check alone.
pub fn lets_through(rule: &CheckRule, decides: bool, input: Option<&VibeIn>) -> bool {
    let confirmed = input.is_some_and(|i| i.confirmed);
    match rule.mode {
        Mode::Off => true,
        Mode::Maker => confirmed,
        Mode::Admin | Mode::Bot => decides && confirmed,
    }
}

/// Whether a check found an app clear against this style: every rule the style has now was looked at and is kept. Mini's own styles
/// are known to Builder only, so for one of those a rule has to have been read at all.
fn passes(guide: &Value, result: &Value) -> bool {
    let items = result["items"].as_array().map(Vec::as_slice).unwrap_or_default();
    result["verdict"] == "clear"
        && result["style"]["id"] == guide["id"]
        && match guide["rules"].as_array() {
            Some(rules) => rules.iter().all(|r| items.iter().any(|i| i["rule"] == *r && i["state"] == "ok")),
            None => items.iter().any(|i| i["by"] == "model"),
        }
}

fn must_pass(why: &str) -> MiniError {
    MiniError::forbidden(format!("Only apps that pass the vibe check can be shared here. {why}")).with_detail(json!({"reason": "vibe_must_pass"}))
}

/// Where only apps that pass are shared, somebody whose own check counts is stopped before anything is sent. Everybody else's app
/// waits for the bot or an admin, and passes there or not at all.
pub fn passed_or_refused(tx: &mut Tx<'_>, rule: &CheckRule, org: Option<&str>, kind: ScopeKind, id: Option<&str>, decides: bool, input: Option<&VibeIn>) -> MiniResult<()> {
    let (true, Some(org), Some(id)) = (rule.must_pass && (rule.mode == Mode::Maker || decides), org, id) else { return Ok(()) };
    let Some(input) = input else { return Err(must_pass("Run the check first. If you can't, update Mini.")) };
    let result = clean_result(&input.result);
    let guide = guide(tx, org, kind, id, result["style"]["id"].as_str())?;
    if passes(&guide, &result) { Ok(()) } else { Err(must_pass("This one has something to change first, or was not checked against the style here as it is now.")) }
}

/// Whether the check that counts for an app that waits found it clear: the newest one by the bot or an admin where the place asks
/// for theirs, and never the word of whoever asks.
fn passed(tx: &mut Tx<'_>, l: &Listing, rule: &CheckRule) -> MiniResult<bool> {
    let (Some(org), Some(id)) = (l.org_id.as_deref(), l.scope_id.as_deref()) else { return Ok(false) };
    let counts = |c: &VibeCheck| !rule.holds() || c.kind == "bot" || (c.kind == "admin" && c.by_user != l.requested_by);
    let Some(c) = tx.vibe_checks(&l.id)?.into_iter().find(counts) else { return Ok(false) };
    Ok(passes(&guide(tx, org, l.scope_kind, id, c.result["style"]["id"].as_str())?, &c.result))
}

/// A bot was asked and still has time to answer: nobody else has to look yet.
pub fn bot_has_it(tx: &mut Tx<'_>, l: &Listing) -> MiniResult<bool> {
    if l.status != ListingStatus::Pending || now_ms() - l.requested_at >= BOT_HAS_MS {
        return Ok(false);
    }
    let rule = rule_for(tx, l.org_id.as_deref(), l.scope_kind, l.scope_id.as_deref())?;
    Ok(rule.mode == Mode::Bot && !tx.vibe_checks(&l.id)?.iter().any(|c| c.kind == "bot"))
}

/// The owner of the bot that checks in this place, whose computer has to hear of a new request.
pub fn bot_owner(rule: &CheckRule) -> Option<String> {
    rule.bot.as_deref().and_then(Address::parse).map(|a| a.owner().into_owned())
}

/// The name of the bot that answered this request by itself, where one did: its check let the app in, or sent it back.
pub fn answered_by_bot(tx: &mut Tx<'_>, l: &Listing) -> MiniResult<Option<String>> {
    let yes = l.status == ListingStatus::Approved;
    Ok(tx.vibe_checks(&l.id)?.into_iter().find(|c| c.kind == "bot" && if yes { c.result["verdict"] == "clear" && c.result["held"].is_null() } else { l.status == ListingStatus::Rejected && c.result["held"] == FAILED })
        .map(|c| c.bot_name.filter(|n| !n.is_empty()).unwrap_or_else(|| "A bot".into())))
}

/// What a listing says of its check: what is asked for, who is on it, and the answers so far, newest first.
pub fn view(tx: &mut Tx<'_>, l: &Listing) -> MiniResult<Value> {
    let mut checks = Vec::new();
    let kept = tx.vibe_checks(&l.id)?;
    for c in &kept {
        let mut v = c.result.clone();
        v["kind"] = json!(c.kind);
        v["by"] = user_brief(tx, &c.by_user)?;
        v["at"] = json!(c.at);
        v["confirmed"] = json!(c.confirmed);
        for (key, value) in [("botName", &c.bot_name), ("note", &c.note)] {
            if let Some(x) = value {
                v[key] = json!(x);
            }
        }
        checks.push(v);
    }
    let waits = l.status == ListingStatus::Pending;
    let rule = if waits { rule_for(tx, l.org_id.as_deref(), l.scope_kind, l.scope_id.as_deref())? } else { CheckRule::default() };
    if rule.mode == Mode::Off && checks.is_empty() {
        return Ok(Value::Null);
    }
    let mut out = json!({"checks": checks});
    if waits {
        out["check"] = rule.json();
        out["waitsFor"] = json!(if rule.mode == Mode::Bot && !kept.iter().any(|c| c.kind == "bot") { "bot" } else { "admin" });
        if let (Some(org), Some(id)) = (l.org_id.as_deref(), l.scope_id.as_deref()) {
            let chosen = kept.iter().find_map(|c| c.result["style"]["id"].as_str().map(String::from));
            out["guide"] = guide(tx, org, l.scope_kind, id, chosen.as_deref())?;
        }
        if rule.must_pass {
            out["passes"] = json!(passed(tx, l, &rule)?);
        }
    }
    // Once it is answered, only that it went back: whoever asked hears that a check did, and no person.
    if let Some(why) = kept.iter().find(|c| c.kind == "bot").and_then(|c| c.result["held"].as_str()).filter(|w| waits || *w == FAILED) {
        out["held"] = json!(why);
    }
    Ok(out)
}

/// An admin lets an app in where someone has to have looked: they say that it is cleared, or that they let it in without a check.
pub fn said_with_yes(tx: &mut Tx<'_>, l: &Listing, said: Option<&str>) -> MiniResult<Option<String>> {
    let rule = rule_for(tx, l.org_id.as_deref(), l.scope_kind, l.scope_id.as_deref())?;
    if rule.must_pass {
        return if passed(tx, l, &rule)? { Ok(Some("cleared".into())) } else { Err(must_pass("Run the check, and say no with what to change if it finds something.")) };
    }
    match said {
        Some("cleared") if tx.vibe_checks(&l.id)?.iter().all(|c| c.result["verdict"] == "unchecked") => {
            Err(MiniError::invalid("Nobody has checked this app yet. Run the vibe check, or share it without one.").with_detail(json!({"reason": "vibe_unchecked"})))
        }
        Some(s @ ("cleared" | "skipped")) => Ok(Some(s.into())),
        Some(_) => Err(MiniError::invalid("vibe is cleared or skipped.")),
        None if rule.holds() => Err(MiniError::invalid("This place asks for a vibe check first. Say that the app is cleared, or that you share it without a check. If you can't, update Mini.")
            .with_detail(json!({"reason": "vibe_needed"}))),
        None => Ok(None),
    }
}

/// Why a bot sent an app back by itself, as its check keeps it.
const FAILED: &str = "failed";

// ---------------------------------------------------------------- the bot

/// `GET /orgs/{org}/vibe/work`: the apps that wait for one of the caller's bots.
pub fn work(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for l in tx.listings(Some(ListingStatus::Pending), Some(&org.id))? {
        let rule = rule_for(tx, Some(&org.id), l.scope_kind, l.scope_id.as_deref())?;
        if rule.mode != Mode::Bot || bot_owner(&rule).as_deref() != Some(user.id.as_str()) || tx.vibe_checks(&l.id)?.iter().any(|c| c.kind == "bot") {
            continue;
        }
        let Some(v) = tx.version(&l.package_id, &l.version)? else { continue };
        let w = view(tx, &l)?;
        out.push(json!({"listingId": l.id, "packageId": l.package_id, "version": l.version, "sha256": v.sha256, "bot": rule.bot, "botName": rule.bot_name,
            "scopeKind": l.scope_kind, "scopeId": l.scope_id, "guide": w["guide"]}));
    }
    Ok(json!({"apps": out}))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerIn {
    /// `admin`: whoever may let the app in ran it. `bot`: the bot of this place did, on its owner's computer.
    #[serde(rename = "as")]
    pub kind: String,
    /// The package that was looked at.
    pub sha256: String,
    #[serde(flatten)]
    pub vibe: VibeIn,
}

/// Why a bot does not share an app that it finds clear, or `None` when it does. A bot looks at style. Where an admin would have been
/// asked about this app without the check too, it shares only what reaches nothing new.
fn bot_may_not(tx: &mut Tx<'_>, l: &Listing, owner: &User, rule: &CheckRule) -> MiniResult<Option<&'static str>> {
    if !rule.publish {
        return Ok(Some("wait"));
    }
    if l.availability == Availability::Required {
        return Ok(Some("required"));
    }
    let Some(asker) = tx.user_by_id(&l.requested_by)? else { return Ok(Some("asker")) };
    let scope = Target::Scope(l.scope_kind, l.scope_id.clone());
    if !perm::can(tx, &asker, Perm::Publish, &scope)? {
        return Ok(Some("asker"));
    }
    let reviewed = match l.org_id.as_deref() {
        Some(o) if l.scope_kind == ScopeKind::Project => perm::org_policy(tx, o)?.review_own_publish,
        _ => false,
    };
    // The organisation wants somebody else to look: a bot of the person who asks is not somebody else.
    if reviewed && asker.id == owner.id {
        return Ok(Some("own"));
    }
    // Whoever may let apps in is still asked about here when the organisation wants somebody else to look.
    let decides = !reviewed && perm::can(tx, &asker, Perm::Approve, &scope)?;
    let id = l.scope_id.as_deref().unwrap_or_default();
    let not_refused = app_sharing::own_and_not_refused(tx, &asker, &l.package_id, l.scope_kind, id)?;
    if decides || (!reviewed && not_refused && perm::may_share_alone(tx, &asker, l.scope_kind, id)?) {
        return Ok(None);
    }
    if app_sharing::was_refused(tx, &asker.id, &l.package_id, l.scope_kind, id)? {
        return Ok(Some("refused"));
    }
    Ok(if packages::asks_for_new_access(tx, l)? { Some("access") } else { None })
}

/// `POST /listings/{id}/vibe`: an answer for an app that waits. An admin's is kept beside the request, which they still answer. A
/// bot's ends the wait where the place says so and nothing else stands in the way.
pub fn answer(tx: &mut Tx<'_>, user: &User, id: &str, input: AnswerIn) -> MiniResult<Value> {
    let mut l = tx.listing_by_id(id)?.ok_or_else(|| MiniError::not_found("Listing not found."))?;
    perm::require(tx, user, Perm::Approve, &Target::Scope(l.scope_kind, l.scope_id.clone()))?;
    if l.status != ListingStatus::Pending {
        return Err(MiniError::new(ErrorCode::Conflict, format!("This listing is already {}.", l.status)));
    }
    let v = tx.version(&l.package_id, &l.version)?.ok_or_else(|| MiniError::not_found("Version not found."))?;
    if v.sha256 != input.sha256 {
        return Err(MiniError::new(ErrorCode::Conflict, "That is a check of another version."));
    }
    if v.blocked_at.is_some() {
        return Err(MiniError::forbidden("This version was blocked by the portal operator."));
    }
    if input.kind == "admin" {
        keep(tx, &l, user, "admin", None, &VibeIn { confirmed: false, ..input.vibe })?;
        said(tx, &l, user, None)?;
        return Ok(json!({"listing": packages::listing_json(tx, &l)?}));
    }
    if input.kind != "bot" {
        return Err(MiniError::invalid("as is admin or bot."));
    }
    let rule = rule_for(tx, l.org_id.as_deref(), l.scope_kind, l.scope_id.as_deref())?;
    if rule.mode != Mode::Bot || bot_owner(&rule).as_deref() != Some(user.id.as_str()) {
        return Err(MiniError::forbidden("The vibe check here is not your bot's."));
    }
    if tx.vibe_checks(id)?.iter().any(|c| c.kind == "bot") {
        return Err(MiniError::new(ErrorCode::Conflict, "This app was checked already."));
    }
    let bot = rule.bot.clone().unwrap_or_default();
    let mut c = keep(tx, &l, user, "bot", Some((&bot, &rule.bot_name)), &VibeIn { confirmed: false, ..input.vibe })?;
    let held = match c.result["verdict"].as_str() {
        Some("clear") => bot_may_not(tx, &l, user, &rule)?,
        // Nobody could let it in as it is, so it goes back to whoever asked, with what to change.
        Some("look") if rule.must_pass => Some(FAILED),
        Some("look") => Some("look"),
        _ => Some("unchecked"),
    };
    // Clear, but against the style as it was when the check began.
    let held = if held.is_none() && rule.must_pass && !passed(tx, &l, &rule)? { Some("unchecked") } else { held };
    if let Some(why) = held {
        c.result["held"] = json!(why);
        tx.vibe_check_result(&c)?;
        if why == FAILED {
            return send_back(tx, l, user, &rule, &c.result);
        }
        said(tx, &l, user, Some(why))?;
        return Ok(json!({"listing": packages::listing_json(tx, &l)?, "shared": false, "held": why}));
    }
    let name = if rule.bot_name.is_empty() { "The bot".to_string() } else { rule.bot_name.clone() };
    l.status = ListingStatus::Approved;
    l.decided_by = Some(user.id.clone());
    l.decided_at = Some(now_ms());
    l.note = Some(format!("{name} checked it: clear"));
    tx.update_listing(&l)?;
    app_sharing::tell_shared(tx, &l)?;
    app_sharing::replace_older(tx, &l)?;
    app_sharing::tell_requester(tx, &l, user)?;
    audit(tx, l.org_id.as_deref(), Some(user), "listing.approve", "listing", &l.id,
        json!({"packageId": l.package_id, "version": l.version, "availability": l.availability, "note": l.note, "scopeKind": l.scope_kind, "scopeId": l.scope_id,
               "people": l.people, "requestedBy": l.requested_by, "vibe": "cleared", "bot": bot, "auto": true}))?;
    Ok(json!({"listing": packages::listing_json(tx, &l)?, "shared": true}))
}

/// The bot's check found something to change where only apps that pass are shared: the request ends, and says what to change. It is
/// no word on whoever asked, so their next version is not held back for it (`app_sharing::was_refused`).
fn send_back(tx: &mut Tx<'_>, mut l: Listing, user: &User, rule: &CheckRule, result: &Value) -> MiniResult<Value> {
    let off: Vec<&str> = result["items"].as_array().into_iter().flatten().filter(|i| i["state"] != "ok").filter_map(|i| i["rule"].as_str()).collect();
    let more = if off.len() > 3 { format!(", and {} more", off.len() - 3) } else { String::new() };
    l.status = ListingStatus::Rejected;
    l.decided_by = Some(user.id.clone());
    l.decided_at = Some(now_ms());
    l.note = Some(format!("The vibe check found something to change: {}{more}.", off.iter().take(3).copied().collect::<Vec<_>>().join("; ")));
    tx.update_listing(&l)?;
    app_sharing::tell_requester(tx, &l, user)?;
    audit(tx, l.org_id.as_deref(), Some(user), "listing.reject", "listing", &l.id,
        json!({"packageId": l.package_id, "version": l.version, "note": l.note, "scopeKind": l.scope_kind, "scopeId": l.scope_id, "requestedBy": l.requested_by, "bot": rule.bot, "auto": true}))?;
    Ok(json!({"listing": packages::listing_json(tx, &l)?, "shared": false, "held": FAILED}))
}

/// Those who can let the app in, and whoever asked, hear that there is an answer.
fn said(tx: &mut Tx<'_>, l: &Listing, by: &User, held: Option<&str>) -> MiniResult<()> {
    let mut asked = if held.is_some() { app_sharing::tell_approvers(tx, l)? } else { Vec::new() };
    asked.push(l.requested_by.clone());
    asked.sort();
    asked.dedup();
    audit(tx, l.org_id.as_deref(), Some(by), "listing.vibe", "listing", &l.id,
        json!({"packageId": l.package_id, "version": l.version, "scopeKind": l.scope_kind, "scopeId": l.scope_id, "requestedBy": l.requested_by, "asked": asked, "held": held}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_style_is_kept_in_one_form_or_refused_with_its_place() {
        let ok = normalize_setting(STYLES, json!({"items": [{"id": "house", "name": "  House   style ", "look": {"accent": "#0E7490", "density": "compact"}, "rules": ["Say  technician", "say technician", ""], "junk": 1}]})).unwrap();
        assert_eq!(ok, json!({"items": [{"id": "house", "name": "House style", "look": {"accent": "#0e7490", "density": "compact"}, "rules": ["Say technician"]}]}));
        for (bad, says) in [
            (json!({"items": [{"id": "mini", "name": "x"}]}), "Mini's own"),
            (json!({"items": [{"id": "A b", "name": "x"}]}), "id"),
            (json!({"items": [{"id": "a", "name": ""}]}), "name"),
            (json!({"items": [{"id": "a", "name": "x", "look": {"accent": "url(x)"}}]}), "colour"),
            (json!({"items": [{"id": "a", "name": "x", "look": {"display": "comic"}}]}), "display"),
            (json!({"items": [{"id": "a", "name": "x", "rules": ["y".repeat(161)]}]}), "rules"),
            (json!({"items": [{"id": "a", "name": "x"}, {"id": "a", "name": "y"}]}), "same id"),
            (json!([]), "items"),
        ] {
            let e = normalize_setting(STYLES, bad.clone()).unwrap_err();
            assert!(e.message.contains(says), "{bad}: {}", e.message);
        }
    }

    #[test]
    fn the_strictest_check_counts_and_a_damaged_one_asks_an_admin() {
        let m = |v: Value| Map::from_iter([(CHECK.to_string(), v)]);
        let bot = json!({"mode": "bot", "bot": "bot:usr_a/b1", "botName": "Style bot", "whenClear": "publish"});
        let of = |org: Value, ws: Value, project: Option<Value>| {
            let layers = Layers { org: m(org), workspace: Some(m(ws)), project: project.map(m) };
            let mut e = Effective::default();
            effective(&mut e, &layers);
            (e.values[CHECK]["mode"].as_str().unwrap().to_string(), e.sources[CHECK].as_str().unwrap().to_string())
        };
        assert_eq!(of(json!({"mode": "off"}), json!({"mode": "maker"}), None), ("maker".into(), "workspace".into()));
        assert_eq!(of(json!({"mode": "off"}), json!({"mode": "admin"}), Some(json!({"mode": "off"}))), ("admin".into(), "workspace".into()), "a project cannot switch it off");
        assert_eq!(of(json!({"mode": "admin"}), bot.clone(), None), ("admin".into(), "org".into()), "a bot that shares by itself asks for less than an admin");
        assert_eq!(of(json!({"mode": "off"}), json!({"mode": "nonsense"}), None).0, "admin");
        assert!(CheckRule::read(&json!({"mode": "bot"})).is_err(), "a bot check needs a bot");
        assert!(CheckRule::read(&json!({"mode": "bot", "bot": "user:usr_a"})).is_err());
    }

    #[test]
    fn the_styles_of_every_level_can_be_chosen_the_nearest_first() {
        let m = |ids: &[&str]| Map::from_iter([(STYLES.to_string(), json!({"items": ids.iter().map(|i| json!({"id": i, "name": i, "look": {}, "rules": []})).collect::<Vec<_>>()}))]);
        let layers = Layers { org: m(&["brand", "house"]), workspace: Some(m(&["house"])), project: None };
        let mut e = Effective::default();
        effective(&mut e, &layers);
        let got: Vec<_> = e.values[STYLES]["items"].as_array().unwrap().iter().map(|s| (s["id"].as_str().unwrap(), s["from"].as_str().unwrap())).collect();
        assert_eq!(got, [("house", "workspace"), ("brand", "org")]);
    }

    #[test]
    fn an_answer_cannot_call_itself_clear() {
        let item = |state: &str| json!({"rule": "One main button", "state": state, "where": "Save\n<b>", "extra": true});
        let v = |verdict: &str, items: Value| clean_result(&json!({"verdict": verdict, "style": {"id": "house", "name": "House"}, "items": items}))["verdict"].clone();
        assert_eq!(v("clear", json!([item("ok")])), "clear");
        assert_eq!(v("clear", json!([item("ok"), item("off")])), "look");
        assert_eq!(v("clear", json!([item("maybe")])), "look");
        assert_eq!(v("clear", json!([])), "unchecked", "nothing was looked at");
        assert_eq!(v("anything", json!([item("ok")])), "look");
        assert_eq!(clean_result(&json!({"verdict": "clear", "items": [item("ok")]}))["items"][0], json!({"rule": "One main button", "state": "ok", "by": "model", "where": "Save <b>"}));
    }
}
