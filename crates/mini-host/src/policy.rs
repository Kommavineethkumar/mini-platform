//! Org policy enforcement (CONTRACT § 4 "Org policy", PAR4 / S7): the effective policy for a context, the
//! agent-mode ceiling and high-risk rules the dispatcher applies, and `GET /api/v1/policy`.
//!
//! A policy is the **published** JSON the org's portal serves (`orgdata.rs` caches it). A key the org has not
//! published is not enforced. Model limits are applied by the model capability, which reads the same data
//! through `HostEnv::org_policy`; `browser.*` and `dashboard.*` are for those apps to enforce (their readers are
//! `apps/browser/src/orgPolicy.ts` and `apps/dashboard/src/core/orgPolicy.ts`). `devices.approval` is the portal's.
//!
//! **Every key has exactly one honest label** (PL-42): `host` or `app` means a reader and a test exist; `none`
//! is shown as "Not enforced yet". A key may not be relabelled without both (the `ENFORCEMENT` table is
//! mirrored in `apps/portal/src/policy.ts`, and a portal test compares the two).

use crate::orgdata;
use crate::state::{HostState, S};
use crate::portal;
use mini_contract::{now_ms, Actor, ApprovalRequest, Context, Decision, RequestStatus};
use serde_json::{json, Map, Value};

/// A fetch older than this is reported `stale` (the cached values still apply).
pub const STALE_MS: i64 = 30 * 60 * 1000;

/// Who enforces each key (the `enforcement` map of `GET /api/v1/policy`).
pub const ENFORCEMENT: &[(&str, &str)] = &[
    ("agent.allowAsk", "host"),
    ("agent.allowFull", "host"),
    ("agent.allowRead", "host"),
    ("agent.fullModeForGuests", "host"),
    ("agent.highRisk", "host"),
    ("agent.domains", "host"),
    ("agent.stain", "host"),
    ("browser.allowExtensions", "none"),
    ("browser.httpsOnly", "app"),
    ("browser.downloads", "app"),
    ("browser.blockedDomains", "app"),
    ("data.auditRetentionDays", "host"),
    ("data.allowExport", "none"),
    ("data.syncEnabled", "none"),
    ("data.blockSecretsInPrompts", "host"),
    ("data.retention.transcripts.maxDays", "host"),
    ("data.retention.transcripts.minDays", "host"),
    ("data.retention.audit.maxDays", "host"),
    ("data.retention.audit.minDays", "host"),
    ("data.retention.history.maxDays", "host"),
    ("data.retention.history.minDays", "host"),
    ("models.allowedProviders", "host"),
    ("models.allowOwnKeys", "host"),
    ("models.defaultModel", "host"),
    ("models.maxTokensPerRun", "host"),
    ("devices.minVersion", "warn"),
    ("devices.blockAfterDays", "none"),
    ("devices.requireEncryption", "none"),
    ("devices.approval", "portal"),
    ("devices.allowDeveloperMode", "host"),
    ("devices.allowDesktopControl", "host"),
    ("background.allow", "host"),
    ("topbar.proactive", "host"),
    ("services.allowThirdParty", "host"),
    ("notifications.details", "host"),
    ("apps.autoUpdate", "host"),
    ("apps.pins", "host"),
    ("dashboard.startPage", "app"),
    ("dashboard.inlineApprovals", "app"),
    ("dashboard.audience.person", "host"),
    ("dashboard.audience.locked", "host"),
    ("dashboard.audience.presenting", "host"),
    ("dashboard.audience.team", "host"),
    ("dashboard.proactive", "host"),
    ("publishing.publishRequires", "portal"),
    ("publishing.approverCanApproveOrg", "portal"),
    ("publishing.memberShare", "portal"),
];

#[derive(Debug, Clone, Default)]
pub struct Effective {
    pub org: Option<String>,
    pub account: Option<String>,
    /// The person's role in the org (`owner`, `admin`, `approver`, `developer`, `member`, `guest`).
    pub role: Option<String>,
    pub fetched_at: Option<i64>,
    /// `area -> {key: value}`.
    pub areas: Map<String, Value>,
}

impl Effective {
    pub fn area(&self, name: &str) -> Option<&Map<String, Value>> {
        self.areas.get(name).and_then(|v| v.as_object())
    }
    pub fn flag(&self, area: &str, key: &str) -> Option<bool> {
        self.area(area)?.get(key)?.as_bool()
    }
}

/// `devices.allowDeveloperMode` (default true): may developer mode (Inspect Element on every engine) be turned on?
/// A key the org has not published allows it; only an explicit `false` locks developer mode off.
pub fn developer_mode_allowed(eff: &Effective) -> bool {
    eff.flag("devices", "allowDeveloperMode") != Some(false)
}

/// `devices.allowDesktopControl` (default true): may apps read and press controls in other programs (`host.desktop`)?
/// A key the org has not published allows it; only an explicit `false` turns it off.
pub fn desktop_control_allowed(eff: &Effective) -> bool {
    eff.flag("devices", "allowDesktopControl") != Some(false)
}

/// [`desktop_control_allowed`] for this computer. `host.desktop` reads whole windows of other programs whatever
/// workspace the call runs in, so the switch is a `devices` one in the full sense: an explicit `false` published by
/// any organisation an account on this profile belongs to turns it off everywhere, a personal workspace included.
pub fn desktop_control_allowed_on_device(state: &HostState, ctx: &Context) -> mini_contract::MiniResult<bool> {
    if !desktop_control_allowed(&effective(state, ctx)) {
        return Ok(false);
    }
    for account in state.cached_accounts()?.iter() {
        let orgs = account.me["orgs"].as_array().into_iter().flatten().filter_map(|o| o["id"].as_str());
        for org in orgs {
            let there = Context { account: Some(account.id.clone()), org: Some(org.into()), ..Default::default() };
            if !desktop_control_allowed(&effective(state, &there)) {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

/// Does the organisation keep apps from using `capability` at all, in the active workspace? True when a policy switch turns
/// it off, or when one of the organisation's own rules denies every use of it by apps. The call itself is checked again
/// where it is made; this only keeps the Library from offering a yes that could not count.
pub fn capability_blocked(state: &HostState, capability: &str) -> mini_contract::MiniResult<bool> {
    let ctx = state.current_context()?;
    if capability == crate::desktop_gate::CAPABILITY && !desktop_control_allowed_on_device(state, &ctx)? {
        return Ok(true);
    }
    let any_app = Actor::App { app_id: String::new() };
    let verdict = crate::dispatch::evaluate(state, &any_app, &format!("cap:{capability}.*"), mini_contract::SideEffect::External, None, &ctx)?;
    let crate::dispatch::Verdict::Deny(e) = verdict else { return Ok(false) };
    let rule = e.detail.as_ref().and_then(|d| d["rule"].as_str()).unwrap_or_default();
    // A person's own rule is theirs to change; it still applies to each call.
    Ok(state.store.rule_list()?.iter().any(|r| r.id == rule && r.source.starts_with("org:")))
}

/// What one `models.allowedClaudeAccounts` entry names.
enum ClaudeEntry {
    /// `acme.com` or `@acme.com`: every address at exactly that domain.
    Domain(String),
    /// `ana@acme.com`: that one address.
    Address(String),
    /// A Claude organization id (UUID shape).
    Organization(String),
}

fn is_domain(text: &str) -> bool {
    let labels: Vec<&str> = text.split('.').collect();
    labels.len() >= 2
        && labels.iter().all(|l| {
            !l.is_empty() && !l.starts_with('-') && !l.ends_with('-') && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

fn is_uuid(text: &str) -> bool {
    text.len() == 36
        && text.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}

/// Reads one entry: trimmed and ASCII lower-cased. `None` for anything that is not a domain, an address or an id.
fn claude_entry(raw: &str) -> Option<ClaudeEntry> {
    let text = raw.trim().to_ascii_lowercase();
    if is_uuid(&text) {
        return Some(ClaudeEntry::Organization(text));
    }
    match text.rsplit_once('@') {
        Some(("", domain)) => is_domain(domain).then(|| ClaudeEntry::Domain(domain.into())),
        Some((local, domain)) => (!local.contains('@') && is_domain(domain)).then_some(ClaudeEntry::Address(text.clone())),
        None => is_domain(&text).then_some(ClaudeEntry::Domain(text)),
    }
}

/// `models.allowedClaudeAccounts`: the Claude accounts this organisation approves for Claude Code. Absent, `null` and `[]`
/// mean no rule (banning Claude outright is `models.allowedProviders`' job). Anything else is a rule, and a value that
/// names no usable account (a typo, the wrong type) is an empty list that matches nobody: it locks Claude out instead of
/// letting everyone in. The entries come back trimmed and lower-cased, invalid ones dropped.
pub fn claude_accounts_rule(eff: &Effective) -> Option<Vec<String>> {
    let value = eff.area("models")?.get("allowedClaudeAccounts")?;
    let entries: Vec<&str> = match value {
        Value::Null => return None,
        Value::Array(list) if list.is_empty() => return None,
        Value::Array(list) => list.iter().filter_map(Value::as_str).collect(),
        Value::String(one) => vec![one.as_str()],
        _ => Vec::new(),
    };
    Some(entries.into_iter().filter(|e| claude_entry(e).is_some()).map(|e| e.trim().to_ascii_lowercase()).collect())
}

/// The Claude account rules that apply on this computer. Claude Code's login belongs to the computer, not to a workspace,
/// so the list of every organisation any account on this profile belongs to counts, personal workspaces included: the
/// signed-in Claude account has to be on each of them. Sorted and without repeats, so the same rules always read the same.
pub fn claude_account_rules_on_device(state: &HostState) -> mini_contract::MiniResult<Vec<Vec<String>>> {
    let mut rules = Vec::new();
    for account in state.cached_accounts()?.iter() {
        let orgs = account.me["orgs"].as_array().into_iter().flatten().filter_map(|o| o["id"].as_str());
        for org in orgs {
            let there = Context { account: Some(account.id.clone()), org: Some(org.into()), ..Default::default() };
            rules.extend(claude_accounts_rule(&effective(state, &there)));
        }
    }
    rules.sort();
    rules.dedup();
    Ok(rules)
}

/// Whether the signed-in Claude account is on `list`: its address, the whole domain of its address, or its organization
/// id. Domains match exactly (no subdomains, no wildcards, no suffixes) and the domain is what follows the LAST `@`.
/// An organization name never counts: anyone can create an organization with any name.
pub fn claude_account_listed(list: &[String], email: Option<&str>, org_id: Option<&str>) -> bool {
    let email = email.map(|e| e.trim().to_ascii_lowercase());
    let domain = email.as_deref().and_then(|e| e.rsplit_once('@')).filter(|(local, _)| !local.is_empty()).map(|(_, d)| d);
    let org_id = org_id.map(|o| o.trim().to_ascii_lowercase());
    list.iter().filter_map(|entry| claude_entry(entry)).any(|entry| match entry {
        ClaudeEntry::Domain(d) => domain == Some(d.as_str()),
        ClaudeEntry::Address(a) => email.as_deref() == Some(a.as_str()),
        ClaudeEntry::Organization(id) => org_id.as_deref() == Some(id.as_str()),
    })
}

/// `apps.autoUpdate` (AK6): how apps in this org update. `person` (or no key) leaves it to each person; `click`, `auto-safe` and
/// `off` decide for every app (D28: click-to-update is the default, auto-safe never installs new permissions).
pub fn apps_auto_update(eff: &Effective) -> Option<String> {
    eff.org.as_ref()?;
    let v = eff.area("apps")?.get("autoUpdate")?.as_str()?;
    matches!(v, "click" | "auto-safe" | "off").then(|| v.to_string())
}

/// `apps.pins`: `["dev.mini.notes@1.2.0", ...]`, the one version of an app the org lets its members run. A malformed entry
/// is ignored. App ids are lower case, so the match is on the exact id.
pub fn app_pins(eff: &Effective) -> Vec<(String, String)> {
    if eff.org.is_none() {
        return Vec::new();
    }
    let Some(list) = eff.area("apps").and_then(|a| a.get("pins")).and_then(|v| v.as_array()) else { return Vec::new() };
    list.iter()
        .filter_map(|v| v.as_str())
        .filter_map(|s| s.trim().split_once('@'))
        .filter(|(id, ver)| !id.is_empty() && semver::Version::parse(ver).is_ok())
        .map(|(id, ver)| (id.to_string(), ver.to_string()))
        .collect()
}

/// `background.allow` (default true): may Mini keep running with no window open and start at login (AK20, D27)? A key the
/// org has not published allows it; only an explicit `false` locks both settings off. See `background.rs`.
pub fn background_allowed(eff: &Effective) -> bool {
    eff.flag("background", "allow") != Some(false)
}

/// `notifications.details` (default `allow`): may a native notification (outside Mini's window) carry details such as a request
/// summary or a toast's text? `never` (or an explicit `false`) limits every notification to the glance line; the person's
/// Show details switch is then locked off. A key the org has not published, or any other value, allows it. See `delivery.rs`.
pub fn notification_details_allowed(eff: &Effective) -> bool {
    if eff.org.is_none() {
        return true;
    }
    match eff.area("notifications").and_then(|a| a.get("details")) {
        Some(Value::Bool(false)) => false,
        Some(Value::String(s)) => !matches!(s.as_str(), "never" | "off" | "false"),
        _ => true,
    }
}

/// `services.allowThirdParty` (default true): may services and background work from third parties (anything that is not Mini's own
/// bundled packages) run (AK11, design § 9.1)? A key the org has not published allows it; only an explicit `false` blocks them: they
/// show as "Blocked by your organization" in Settings, Running, cannot be turned on and do not run. See `bgwork.rs`.
pub fn services_third_party_allowed(eff: &Effective) -> bool {
    eff.flag("services", "allowThirdParty") != Some(false)
}

/// `topbar.proactive` (AK18, default on): may apps start alerts in the top bar when something happens? A key the org has not
/// published allows them; `false` or `"off"` turns every proactive activity off in the organisation's workspaces. Do Not Disturb and
/// per-app mute are the person's own and live in `proactive.rs`.
pub fn proactive_allowed(eff: &Effective) -> bool {
    if eff.org.is_none() {
        return true;
    }
    match eff.area("topbar").and_then(|a| a.get("proactive")) {
        Some(Value::Bool(false)) => false,
        Some(Value::String(s)) => s != "off",
        _ => true,
    }
}

/// `dashboard.audience.<person|locked|presenting|team>` (AK9, design § 7.4): the most a widget may show to that audience,
/// `full` (no limit), `redacted`, `glance` or `hidden`. An organisation can only lower what the person's own settings allow.
/// Written flat (`"audience.locked": "glance"`, what the portal form saves) or nested (`"audience": {"locked": "glance"}`);
/// an unknown word is ignored, outside an org nothing is limited. The shell reads the same keys from `GET /api/v1/policy` and
/// hands the result to `mini_contract::redaction::redact_widget_output`.
pub fn dashboard_audience(eff: &Effective) -> mini_contract::redaction::AudiencePolicy {
    use mini_contract::redaction::{AudiencePolicy, Level};
    if eff.org.is_none() {
        return AudiencePolicy::default();
    }
    let Some(d) = eff.area("dashboard") else { return AudiencePolicy::default() };
    let pick = |k: &str| -> Option<Level> {
        let v = d.get(&format!("audience.{k}")).or_else(|| d.get("audience").and_then(|a| a.get(k)));
        v.and_then(|v| v.as_str()).and_then(Level::parse)
    };
    AudiencePolicy { person: pick("person"), locked: pick("locked"), presenting: pick("presenting"), team: pick("team") }
}

/// `dashboard.proactive` (AK10, design § 7.3): may Mini suggest widgets (an app's `mini.widgets.suggest`, its `relevance` rules and
/// Mini's own usage suggestions)? Default on; only an explicit `off` (or `false`) turns every suggestion off in the org's workspaces.
/// Read by `usage.rs` (`GET /api/v1/usage` says `proactive`), which the shell and the Dashboard obey before they show a shelf.
pub fn dashboard_proactive(eff: &Effective) -> bool {
    if eff.org.is_none() {
        return true;
    }
    match eff.area("dashboard").and_then(|d| d.get("proactive")) {
        Some(Value::String(s)) => !s.eq_ignore_ascii_case("off"),
        Some(Value::Bool(b)) => *b,
        _ => true,
    }
}

/// `agent.domains`: the sites an agent may act on. `None` when the org has not published a non-empty list.
pub fn agent_domains(eff: &Effective) -> Option<Vec<String>> {
    eff.org.as_ref()?;
    let list: Vec<String> = eff
        .area("agent")?
        .get("domains")?
        .as_array()?
        .iter()
        .filter_map(|v| v.as_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    (!list.is_empty()).then_some(list)
}

/// Is `host` covered by a domain list (`example.com`, `*.example.com`, optionally with a `/path` that is ignored
/// here: the host cannot see paths)? `example.com` is exactly that host and `*.example.com` its subdomains, like
/// `net.fetch` hosts; with `plain_includes_subdomains` (block lists) `example.com` also covers its subdomains and
/// `*.example.com` also covers the bare domain, because a blocked site must stay blocked one label down.
pub fn domain_listed(list: &[String], host: &str, plain_includes_subdomains: bool) -> bool {
    let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
    list.iter().any(|entry| {
        let e = entry.trim().to_ascii_lowercase();
        let e = e.split('/').next().unwrap_or("");
        if let Some(rest) = e.strip_prefix("*.") {
            host.ends_with(&format!(".{rest}")) || (plain_includes_subdomains && host == rest)
        } else {
            host == e || (plain_includes_subdomains && host.ends_with(&format!(".{e}")))
        }
    })
}

/// The policy that applies in `ctx`: empty outside an org.
/// Zero-clone cached effective org policy for `(ctx.account, ctx.org)`, invalidated automatically by
/// `(kv_org_policy_revision, account_revision)`.
pub fn effective_arc(state: &HostState, ctx: &Context) -> std::sync::Arc<Effective> {
    static EMPTY: std::sync::OnceLock<std::sync::Arc<Effective>> = std::sync::OnceLock::new();
    let (Some(org), Some(acct)) = (ctx.org.as_deref(), ctx.account.as_deref()) else {
        return EMPTY.get_or_init(|| std::sync::Arc::new(Effective::default())).clone();
    };
    let rev = (state.store.kv_org_policy_revision(), state.store.account_revision());
    if let Ok(cache) = state.caches.effective_policy.read() {
        if cache.0 == rev {
            if let Some(hit) = cache.1.iter().find(|((a, o), _)| a == acct && o == org).map(|(_, v)| v.clone()) {
                return hit;
            }
        }
    }
    let role = state
        .cached_account(acct)
        .ok()
        .flatten()
        .and_then(|a| a.me["orgs"].as_array().and_then(|os| os.iter().find(|o| o["id"].as_str() == Some(org)).and_then(|o| o["role"].as_str().map(String::from))));
    let mut out = Effective { org: Some(org.into()), account: Some(acct.into()), role, ..Default::default() };
    if let Some(e) = orgdata::get(state, acct, org) {
        out.fetched_at = e.policy_at;
        for (area, row) in &e.policies {
            if let Some(j) = row.get("json").filter(|j| j.is_object()) {
                out.areas.insert(area.clone(), j.clone());
            }
        }
    }
    let arc = std::sync::Arc::new(out);
    if let Ok(mut cache) = state.caches.effective_policy.write() {
        if cache.0 != rev || cache.1.len() >= 64 {
            cache.0 = rev;
            cache.1.clear();
        }
        cache.1.insert((acct.to_owned(), org.to_owned()), arc.clone());
    }
    arc
}

pub fn effective(state: &HostState, ctx: &Context) -> Effective {
    (*effective_arc(state, ctx)).clone()
}

pub fn areas_value(eff: &Effective) -> Value {
    Value::Object(eff.areas.clone())
}

// ---------------------------------------------------------------- agent mode

fn rank(m: &str) -> u8 {
    match m {
        "read" => 0,
        "ask" => 1,
        _ => 2,
    }
}

/// `mode` limited by the org: a mode the org switched off becomes the next stricter one that is on
/// (`full` → `ask` → `read`); if all are off, `read`. Only for agent and external actors; the caller checks.
pub fn limit_mode(eff: &Effective, mode: &str) -> String {
    if eff.org.is_none() {
        return mode.to_string();
    }
    let guest = eff.role.as_deref() == Some("guest");
    let allowed = |m: &str| -> bool {
        let key = match m {
            "full" => "allowFull",
            "ask" => "allowAsk",
            _ => "allowRead",
        };
        if eff.flag("agent", key) == Some(false) {
            return false;
        }
        !(m == "full" && guest && eff.flag("agent", "fullModeForGuests") == Some(false))
    };
    let mut m = rank(mode);
    loop {
        let name = ["read", "ask", "full"][m as usize];
        if allowed(name) {
            return name.into();
        }
        if m == 0 {
            return "read".into();
        }
        m -= 1;
    }
}

// ---------------------------------------------------------------- high-risk rules

#[derive(Debug, Clone, PartialEq)]
pub enum RiskDecision {
    /// Always ask the person.
    Member,
    /// Ask the org's admins (the request is routed to the portal).
    Admin { route_to: String, sla_minutes: i64 },
    Blocked,
}

#[derive(Debug, Clone)]
pub struct RiskHit {
    pub decision: RiskDecision,
    pub rule: String,
}

/// The first `agent.highRisk` rule that matches this call by an agentic actor, if any.
pub fn high_risk(eff: &Effective, actor: &Actor, id: &str, input: &Value) -> Option<RiskHit> {
    if eff.org.is_none() || !actor.is_agentic() {
        return None;
    }
    let rules = eff.area("agent")?.get("highRisk")?.as_array()?;
    if rules.is_empty() {
        return None;
    }
    // Lazily serialize `input` only when a rule's action pattern + role match AND extra keyword words exist.
    let mut hay: Option<String> = None;
    for r in rules {
        let Some(spec) = r["action"].as_str() else {
            continue;
        };
        let mut words = spec.split_whitespace();
        let Some(pat) = words.next() else {
            continue;
        };
        let has_extra_words = words.next().is_some();
        let hay_str = if has_extra_words {
            // Fast check role and pattern before serializing the input payload.
            if !mini_contract::policy_applies_to(
                r["appliesTo"].as_str().unwrap_or("Everyone"),
                eff.role.as_deref(),
            ) {
                continue;
            }
            if !pat.as_bytes().contains(&b'*') && !pat.as_bytes().contains(&b'?') {
                let id_ok = id == pat
                    || (id.len() > pat.len()
                        && id.starts_with(pat)
                        && id.as_bytes()[pat.len()] == b'.');
                if !id_ok {
                    continue;
                }
            }
            hay.get_or_insert_with(|| crate::dispatch::canonical_json(input).to_ascii_lowercase())
                .as_str()
        } else {
            ""
        };
        if !mini_contract::policy_rule_matches(r, eff.role.as_deref(), id, hay_str) {
            continue;
        }
        let decision = match r["decision"].as_str() {
            Some("blocked") => RiskDecision::Blocked,
            Some("member") => RiskDecision::Member,
            _ => RiskDecision::Admin {
                route_to: r["routeTo"].as_str().unwrap_or("approvers").to_string(),
                sla_minutes: r["slaMinutes"].as_i64().unwrap_or(30),
            },
        };
        return Some(RiskHit { decision, rule: spec.to_string() });
    }
    None
}

/// `agent.stain`: what happens to a stained call (text from a web page going out) by an actor that is not the person.
/// `"member"` (the default, and any unknown value) leaves it to the person; `"admin"` routes it to the org's approvers like
/// an `agent.highRisk` admin rule; `"blocked"` refuses it. Also `{decision, routeTo?, slaMinutes?}`. Outside an org: member.
pub fn stain_rule(eff: &Effective) -> RiskDecision {
    if eff.org.is_none() {
        return RiskDecision::Member;
    }
    let Some(v) = eff.area("agent").and_then(|a| a.get("stain")) else { return RiskDecision::Member };
    let (decision, obj) = match v {
        Value::String(s) => (s.as_str(), None),
        Value::Object(m) => (m.get("decision").and_then(Value::as_str).unwrap_or(""), Some(m)),
        _ => return RiskDecision::Member,
    };
    let d = decision.trim();
    if d.eq_ignore_ascii_case("blocked") {
        RiskDecision::Blocked
    } else if d.eq_ignore_ascii_case("admin") {
        let route_to = obj.and_then(|m| m.get("routeTo")).and_then(Value::as_str).filter(|r| *r == "admins").unwrap_or("approvers");
        let sla_minutes = obj.and_then(|m| m.get("slaMinutes")).and_then(Value::as_i64).filter(|n| *n > 0).unwrap_or(30);
        RiskDecision::Admin { route_to: route_to.into(), sla_minutes }
    } else {
        RiskDecision::Member
    }
}

// ---------------------------------------------------------------- versions and the response

fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let core = v.trim().trim_start_matches('v').split(['-', '+']).next()?;
    let mut it = core.split('.');
    let a = it.next()?.parse().ok()?;
    let b = it.next().unwrap_or("0").parse().ok()?;
    let c = it.next().unwrap_or("0").parse().ok()?;
    Some((a, b, c))
}

/// `true` when `have` is older than `min` (both `1.4.0`-style; unparsable counts as fine).
pub fn older_than(have: &str, min: &str) -> bool {
    matches!((parse_version(have), parse_version(min)), (Some(h), Some(m)) if h < m)
}

pub fn warnings(eff: &Effective, version: &str) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(min) = eff.area("devices").and_then(|d| d.get("minVersion")).and_then(|v| v.as_str()).filter(|v| !v.trim().is_empty()) {
        if older_than(version, min) {
            out.push(json!({
                "key": "devices.minVersion",
                "message": format!("This Mini is {version}; your organisation asks for {} or newer. Update Mini.", min.trim()),
            }));
        }
    }
    out
}

/// The body of `GET /api/v1/policy`.
pub fn response(state: &HostState, ctx: &Context) -> Value {
    let eff = effective(state, ctx);
    let enforcement: Map<String, Value> = ENFORCEMENT.iter().map(|(k, v)| (k.to_string(), json!(v))).collect();
    let stale = eff.org.is_some() && eff.fetched_at.is_none_or(|t| now_ms() - t > STALE_MS);
    json!({
        "org": eff.org, "account": eff.account, "role": eff.role,
        "fetchedAt": eff.fetched_at, "stale": stale,
        "policy": areas_value(&eff),
        "enforcement": enforcement,
        "warnings": warnings(&eff, env!("CARGO_PKG_VERSION")),
    })
}

// ---------------------------------------------------------------- routing to admins

/// Send an `agent.highRisk` request marked `admin` to the org's admins through the portal
/// (`POST /orgs/{org}/agent-requests`), then follow it: the admin's decision decides the host request
/// (allow becomes `allow_once`), as the org (`decidedBy: "org:<id>"`). Fail-soft: if the portal cannot be
/// reached the request stays waiting until it expires, and nobody on this Mac can decide it.
pub fn route_to_admins(state: &S, request: &ApprovalRequest, ctx: &Context, policy: &Value) {
    let (Some(account), Some(org)) = (ctx.account.clone(), ctx.org.clone()) else { return };
    let st = state.clone();
    let id = request.id.clone();
    let role = if policy["routeTo"].as_str() == Some("admins") { "admin" } else { "approver" };
    let body = json!({
        "summary": request.summary,
        // The card this Mac built (its preview is redacted) and the Mac's name, for the Portal's card (TRUST-SPEC.md 5.11).
        "detail": { "hostRequest": request.id, "action": request.action, "input": request.detail["input"], "where": request.detail["where"], "policy": policy, "actor": request.actor.label(), "card": request.detail["card"], "device": portal::hostname() },
        "risk": request.risk,
        "routedToRole": role,
        "expiresInMs": (request.expires_at - now_ms()).max(60_000),
    });
    let mut expires_at = request.expires_at;
    tokio::spawn(async move {
        let mut decided = st.decided.subscribe();
        let Ok(acct) = portal::account(&st, &account) else { return };
        let bytes = serde_json::to_vec(&body).unwrap_or_default();
        let created = match portal::call(&st, &acct, "POST", &format!("orgs/{}/agent-requests", portal::enc(&org)), Some((bytes, "application/json".into()))).await {
            Ok(r) if r.ok() => r.json(),
            _ => {
                tracing::info!(request = %id, "could not send a request to the org's admins");
                return;
            }
        };
        let Some(areq) = created["request"]["id"].as_str().map(String::from) else { return };
        if let Ok(Some(mut r)) = st.store.request_get(&id) {
            if let Value::Object(m) = &mut r.detail {
                m.insert("portalRequest".into(), json!(areq));
            }
            let _ = st.store.request_update(&r);
        }
        loop {
            wait_for_admins(&mut decided, &id, expires_at).await;
            match st.store.request_get(&id) {
                Ok(Some(r)) if r.status == RequestStatus::Pending && r.expires_at > now_ms() => expires_at = r.expires_at,
                _ => return,
            }
            let Ok(r) = portal::call(&st, &acct, "GET", &format!("agent-requests/{}", portal::enc(&areq)), None).await else { continue };
            if !r.ok() {
                continue;
            }
            let status = r.json()["request"]["status"].as_str().unwrap_or("pending").to_string();
            let by = format!("org:{org}");
            let note = r.json()["request"]["note"].as_str().map(String::from);
            match status.as_str() {
                "allowed" => {
                    let task = r.json()["request"]["allowedFor"].as_str() == Some("task");
                    admin_allow(&st, &id, task, note, &by);
                    return;
                }
                "denied" => {
                    let _ = crate::dispatch::decide_full(&st, &id, Decision::Deny, None, note, None, &by);
                    return;
                }
                "expired" => return,
                _ => {}
            }
        }
    });
}

/// The host's decision for an admin's yes (TRUST-SPEC.md 5.11, plan row 12). "Allow once" is `allow_once`. "Allow for this
/// task" is the task yes this Mac's own card offers for the request (`allow_task`, or `allow_task_where` / `allow_task_site`
/// bound to the request's place, T·), never one the Portal names, and only where the card offers it; anything else is
/// `allow_once`.
pub fn admin_decision(r: &ApprovalRequest, task: bool) -> Decision {
    if !task {
        return Decision::AllowOnce;
    }
    crate::card::of(r)
        .filter(|c| c.blocked.is_none())
        .and_then(|c| c.offers.into_iter().find(|o| o.id == mini_contract::OfferId::Task))
        .map(|o| o.decision)
        .filter(|d| matches!(d, Decision::AllowTask | Decision::AllowTaskSite | Decision::AllowTaskWhere))
        .unwrap_or(Decision::AllowOnce)
}

/// Decide a request an org admin allowed in the Portal, as the org (`by = "org:<id>"`). A yes for the task goes through the
/// same limits as the person's own (no task yes at high risk, for pay or install, unbound for send, delete or share, the
/// 8-hour cap, the binding the request carries); if the host refuses it, the admin's yes still covers this one request.
/// Never a lasting rule (T7).
pub fn admin_allow(state: &HostState, id: &str, task: bool, note: Option<String>, by: &str) {
    let decision = match state.store.request_get(id) {
        Ok(Some(r)) => admin_decision(&r, task),
        _ => return,
    };
    if decision != Decision::AllowOnce && crate::dispatch::decide_full(state, id, decision, None, note.clone(), None, by).is_ok() {
        return;
    }
    let _ = crate::dispatch::decide_full(state, id, Decision::AllowOnce, None, note, None, by);
}

/// How often a request routed to an org's admins asks the portal whether they decided.
const ADMIN_POLL_MS: i64 = 3_000;

/// Wait before asking the portal again: [`ADMIN_POLL_MS`], or less when the request is decided or expires on this Mac first
/// (the caller's check then ends the follow-up at once, without another call to the portal).
async fn wait_for_admins(decided: &mut tokio::sync::broadcast::Receiver<String>, id: &str, expires_at: i64) {
    let wait = (expires_at - now_ms() + 1).clamp(0, ADMIN_POLL_MS) as u64;
    let sleep = tokio::time::sleep(std::time::Duration::from_millis(wait));
    tokio::pin!(sleep);
    loop {
        tokio::select! {
            _ = &mut sleep => return,
            got = decided.recv() => match got {
                Ok(changed) if changed != id => {}
                // Closed: the host is going away; keep the old pace rather than spin.
                Err(tokio::sync::broadcast::error::RecvError::Closed) => return sleep.await,
                // This request changed, or some ids were missed (one may be it): look now.
                _ => return,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn the_admin_follow_up_looks_again_at_once_when_its_request_is_decided_here() {
        let (tx, mut rx) = tokio::sync::broadcast::channel::<String>(8);
        let far = now_ms() + 3_600_000;
        let t = tokio::time::Instant::now();
        // other requests changing do not cut the wait short
        let _ = tx.send("req_other".into());
        let waiting = tokio::spawn(async move {
            wait_for_admins(&mut rx, "req_1", far).await;
            rx
        });
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        assert!(!waiting.is_finished());
        let _ = tx.send("req_1".into());
        let mut rx = waiting.await.unwrap();
        assert_eq!(t.elapsed(), std::time::Duration::from_millis(500), "woken by its own decision, not the 3 s poll");
        // nothing happening: the usual 3 s
        let t = tokio::time::Instant::now();
        wait_for_admins(&mut rx, "req_1", far).await;
        assert_eq!(t.elapsed(), std::time::Duration::from_millis(ADMIN_POLL_MS as u64));
        // expiring sooner than the next poll: woken at the expiry
        let t = tokio::time::Instant::now();
        wait_for_admins(&mut rx, "req_1", now_ms() + 1_000).await;
        assert!(t.elapsed() <= std::time::Duration::from_millis(1_001), "{:?}", t.elapsed());
        // already expired: no wait
        let t = tokio::time::Instant::now();
        wait_for_admins(&mut rx, "req_1", now_ms() - 5).await;
        assert_eq!(t.elapsed(), std::time::Duration::ZERO);
    }

    fn eff(role: &str, agent: Value) -> Effective {
        let mut areas = Map::new();
        areas.insert("agent".into(), agent);
        Effective { org: Some("o1".into()), account: Some("a1".into()), role: Some(role.into()), fetched_at: Some(1), areas }
    }

    #[test]
    fn mode_ceiling_steps_down() {
        let e = eff("member", json!({"allowFull": false}));
        assert_eq!(limit_mode(&e, "full"), "ask");
        assert_eq!(limit_mode(&e, "ask"), "ask");
        assert_eq!(limit_mode(&e, "read"), "read");
        let e = eff("member", json!({"allowFull": false, "allowAsk": false}));
        assert_eq!(limit_mode(&e, "full"), "read");
        let e = eff("member", json!({"allowFull": false, "allowAsk": false, "allowRead": false}));
        assert_eq!(limit_mode(&e, "full"), "read", "all off still lands on read");
        // nothing published -> nothing enforced
        assert_eq!(limit_mode(&eff("member", json!({})), "full"), "full");
        assert_eq!(limit_mode(&Effective::default(), "full"), "full");
    }

    #[test]
    fn guests_lose_full_unless_allowed() {
        let off = eff("guest", json!({"fullModeForGuests": false}));
        assert_eq!(limit_mode(&off, "full"), "ask");
        assert_eq!(limit_mode(&eff("member", json!({"fullModeForGuests": false})), "full"), "full");
        assert_eq!(limit_mode(&eff("guest", json!({"fullModeForGuests": true})), "full"), "full");
        assert_eq!(limit_mode(&eff("guest", json!({})), "full"), "full", "unpublished key is not enforced");
    }

    #[test]
    fn high_risk_matching() {
        let e = eff(
            "member",
            json!({"highRisk": [
                {"action": "terminal.run git push", "appliesTo": "Everyone", "decision": "admin", "routeTo": "admins", "slaMinutes": 15},
                {"action": "files.delete", "appliesTo": "Guests", "decision": "blocked", "routeTo": "approvers", "slaMinutes": 30},
                {"action": "mail.*", "appliesTo": "Members", "decision": "member"}
            ]}),
        );
        let ag = Actor::Agent { run_id: "r".into(), app_id: "a".into() };
        let hit = high_risk(&e, &ag, "terminal.run.v1", &json!({"command": "git push origin main"})).unwrap();
        assert_eq!(hit.decision, RiskDecision::Admin { route_to: "admins".into(), sla_minutes: 15 });
        assert!(high_risk(&e, &ag, "terminal.run.v1", &json!({"command": "ls"})).is_none(), "the words must appear in the input");
        assert!(high_risk(&e, &ag, "files.delete.v1", &json!({})).is_none(), "the rule is for guests only");
        assert_eq!(high_risk(&e, &ag, "mail.send.v1", &json!({})).unwrap().decision, RiskDecision::Member);
        assert!(high_risk(&e, &Actor::User, "mail.send.v1", &json!({})).is_none(), "people are not subject to the agent rules");
        let g = eff("guest", e.area("agent").map(|a| Value::Object(a.clone())).unwrap());
        assert_eq!(high_risk(&g, &ag, "files.delete.v1", &json!({})).unwrap().decision, RiskDecision::Blocked);
    }

    #[test]
    fn stain_rule_reads_member_admin_or_blocked() {
        let admin = RiskDecision::Admin { route_to: "approvers".into(), sla_minutes: 30 };
        assert_eq!(stain_rule(&Effective::default()), RiskDecision::Member, "outside an org the person decides");
        assert_eq!(stain_rule(&eff("member", json!({}))), RiskDecision::Member, "an unpublished key is today's behaviour");
        assert_eq!(stain_rule(&eff("member", json!({"stain": "member"}))), RiskDecision::Member);
        assert_eq!(stain_rule(&eff("member", json!({"stain": "admin"}))), admin);
        assert_eq!(stain_rule(&eff("member", json!({"stain": "blocked"}))), RiskDecision::Blocked);
        assert_eq!(stain_rule(&eff("member", json!({"stain": "sometimes"}))), RiskDecision::Member, "an unknown word is member");
        assert_eq!(stain_rule(&eff("member", json!({"stain": 3}))), RiskDecision::Member);
        assert_eq!(stain_rule(&eff("member", json!({"stain": {"decision": "blocked"}}))), RiskDecision::Blocked);
        assert_eq!(stain_rule(&eff("member", json!({"stain": {"decision": "admin"}}))), admin);
        assert_eq!(
            stain_rule(&eff("member", json!({"stain": {"decision": "admin", "routeTo": "admins", "slaMinutes": 15}}))),
            RiskDecision::Admin { route_to: "admins".into(), sla_minutes: 15 }
        );
        assert_eq!(
            stain_rule(&eff("member", json!({"stain": {"decision": "admin", "routeTo": "elsewhere", "slaMinutes": -4}}))),
            admin,
            "an unknown route goes to the approvers"
        );
        assert_eq!(stain_rule(&eff("member", json!({"stain": {"routeTo": "admins"}}))), RiskDecision::Member);
        let no_org = Effective { org: None, ..eff("member", json!({"stain": "blocked"})) };
        assert_eq!(stain_rule(&no_org), RiskDecision::Member);
        assert!(ENFORCEMENT.contains(&("agent.stain", "host")));
    }

    #[test]
    fn proactive_alerts_are_on_unless_the_org_turns_them_off() {
        let topbar = |v: Value| {
            let mut areas = Map::new();
            areas.insert("topbar".into(), v);
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert!(proactive_allowed(&Effective::default()), "outside an org nothing is enforced");
        assert!(proactive_allowed(&topbar(json!({}))), "an unpublished key is not enforced");
        assert!(proactive_allowed(&topbar(json!({"proactive": true}))));
        assert!(proactive_allowed(&topbar(json!({"proactive": "on"}))));
        assert!(!proactive_allowed(&topbar(json!({"proactive": false}))));
        assert!(!proactive_allowed(&topbar(json!({"proactive": "off"}))));
        assert!(ENFORCEMENT.iter().any(|(k, who)| *k == "topbar.proactive" && *who == "host"), "the key is listed as host-enforced");
    }

    #[test]
    fn developer_mode_is_allowed_unless_the_org_says_no() {
        let devices = |v: Value| {
            let mut areas = Map::new();
            areas.insert("devices".into(), v);
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert!(developer_mode_allowed(&Effective::default()), "outside an org nothing is enforced");
        assert!(developer_mode_allowed(&devices(json!({}))), "an unpublished key is not enforced");
        assert!(developer_mode_allowed(&devices(json!({"allowDeveloperMode": true}))));
        assert!(!developer_mode_allowed(&devices(json!({"allowDeveloperMode": false}))));
        // only a real boolean locks it: a mistyped value never silently locks people out
        assert!(developer_mode_allowed(&devices(json!({"allowDeveloperMode": "no"}))));
        assert!(ENFORCEMENT.contains(&("devices.allowDeveloperMode", "host")));
    }

    fn claude_rule_in(v: Value) -> Effective {
        let mut areas = Map::new();
        areas.insert("models".into(), json!({ "allowedClaudeAccounts": v }));
        Effective { org: Some("o".into()), areas, ..Default::default() }
    }

    fn list(entries: &[&str]) -> Vec<String> {
        entries.iter().map(|e| e.to_string()).collect()
    }

    #[test]
    fn claude_accounts_rule_is_unset_for_absent_null_and_empty_list() {
        assert_eq!(claude_accounts_rule(&Effective::default()), None, "outside an org nothing is enforced");
        assert_eq!(claude_accounts_rule(&Effective { org: Some("o".into()), ..Default::default() }), None);
        let mut areas = Map::new();
        areas.insert("models".into(), json!({ "allowedProviders": ["local"] }));
        assert_eq!(claude_accounts_rule(&Effective { areas, ..Default::default() }), None, "an unpublished key is not enforced");
        assert_eq!(claude_accounts_rule(&claude_rule_in(Value::Null)), None);
        assert_eq!(claude_accounts_rule(&claude_rule_in(json!([]))), None, "an empty list is not set, it does not mean nobody");
        assert_eq!(claude_accounts_rule(&claude_rule_in(json!(["acme.com"]))), Some(list(&["acme.com"])));
    }

    #[test]
    fn a_bare_string_is_one_entry() {
        assert_eq!(claude_accounts_rule(&claude_rule_in(json!(" ACME.com "))), Some(list(&["acme.com"])));
    }

    #[test]
    fn a_malformed_rule_refuses_every_account() {
        for bad in [json!(7), json!({"acme.com": true}), json!([1, 2]), json!(["acme,com"]), json!([""]), json!(["acme"]), json!(true)] {
            let rule = claude_accounts_rule(&claude_rule_in(bad.clone()));
            assert_eq!(rule, Some(Vec::new()), "{bad} is a rule that matches nobody");
            assert!(!claude_account_listed(&rule.unwrap(), Some("ana@acme.com"), Some("9d1f3c1e-2b4a-4c6d-8e0f-123456789abc")));
        }
        assert_eq!(claude_accounts_rule(&claude_rule_in(json!(["acme,com", "acme.com", 3]))), Some(list(&["acme.com"])), "valid entries are kept");
    }

    #[test]
    fn a_domain_entry_matches_that_whole_domain_only() {
        let rule = list(&["acme.com"]);
        assert!(claude_account_listed(&rule, Some("ana@acme.com"), None));
        assert!(claude_account_listed(&rule, Some("  Ana@ACME.com "), None), "case and padding do not matter");
        for other in ["ana@evil-acme.com", "ana@acme.com.evil.io", "ana@sub.acme.com", "ana@acme.co", "ana@xacme.com", "ana@acme.com."] {
            assert!(!claude_account_listed(&rule, Some(other), None), "{other}");
        }
        assert!(claude_account_listed(&list(&["ACME.com"]), Some("ana@acme.com"), None));
        assert!(claude_account_listed(&list(&["@acme.com"]), Some("ana@acme.com"), None), "a leading @ is allowed");
        assert!(!claude_account_listed(&list(&["acme.com."]), Some("ana@acme.com"), None), "a trailing dot is not a domain");
        assert!(!claude_account_listed(&rule, Some("acme.com"), None), "a bare domain is not an address");
        assert!(!claude_account_listed(&rule, Some("@acme.com"), None), "an address needs something before the @");
    }

    #[test]
    fn an_address_entry_matches_that_address_only() {
        let rule = list(&["ana@acme.com"]);
        assert!(claude_account_listed(&rule, Some("ana@acme.com"), None));
        assert!(claude_account_listed(&rule, Some("ANA@Acme.com"), None));
        assert!(!claude_account_listed(&rule, Some("bo@acme.com"), None));
        assert!(!claude_account_listed(&rule, Some("xana@acme.com"), None));
        assert!(!claude_account_listed(&rule, Some("ana@acme.com.evil.io"), None));
    }

    #[test]
    fn an_organization_id_entry_matches_only_that_id_and_a_name_never_matches() {
        let id = "9d1f3c1e-2b4a-4c6d-8e0f-123456789abc";
        let rule = list(&[id]);
        assert!(claude_account_listed(&rule, None, Some(id)));
        assert!(claude_account_listed(&rule, None, Some(&id.to_uppercase())));
        assert!(claude_account_listed(&rule, Some("anyone@else.io"), Some(id)), "the id alone is enough");
        assert!(!claude_account_listed(&rule, Some("anyone@else.io"), Some("00000000-0000-4000-8000-000000000000")));
        assert!(!claude_account_listed(&rule, Some("anyone@else.io"), None));
        // A name is not an entry at all: "Acme Inc" is dropped, and a name-shaped domain matches nothing but that domain.
        assert_eq!(claude_accounts_rule(&claude_rule_in(json!(["Acme Inc"]))), Some(Vec::new()));
        assert!(!claude_account_listed(&list(&["acme"]), Some("ana@acme.com"), None));
    }

    #[test]
    fn an_email_with_two_at_signs_is_judged_by_its_last_domain() {
        assert!(!claude_account_listed(&list(&["acme.com"]), Some("x@acme.com@evil.io"), None));
        assert!(claude_account_listed(&list(&["evil.io"]), Some("x@acme.com@evil.io"), None));
        assert!(!claude_account_listed(&list(&["x@acme.com@evil.io"]), Some("x@acme.com@evil.io"), None), "such an entry is not valid");
    }

    #[test]
    fn nothing_is_listed_on_an_empty_list_or_without_an_account() {
        assert!(!claude_account_listed(&[], Some("ana@acme.com"), Some("9d1f3c1e-2b4a-4c6d-8e0f-123456789abc")));
        assert!(!claude_account_listed(&list(&["acme.com"]), None, None));
        assert!(!claude_account_listed(&list(&["acme.com"]), Some(""), None));
    }

    /// Allow on an app's page in the Library (`apps::allow_capability`) asks this first: the desktop switch of any organisation
    /// the person belongs to counts, whatever workspace is open, and it says nothing about other capabilities.
    #[test]
    fn the_desktop_switch_keeps_host_desktop_from_being_allowed_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        assert!(!capability_blocked(&state, "host.desktop").unwrap(), "no organisation, no switch");
        state.store.account_upsert(&mini_store::AccountRow {
            id: "acct_1".into(),
            portal_url: "http://portal.test".into(),
            user: json!({"id": "u", "email": "u@x.test", "name": "U"}),
            me: json!({"orgs": [{"id": "org_a", "role": "member"}]}),
            status: "online".into(),
            token_item: None,
            created_at: 1,
            updated_at: 1,
        }).unwrap();
        for (allowed, blocked) in [(true, false), (false, true)] {
            let mut entry = orgdata::OrgEntry::default();
            entry.policies.insert("devices".into(), json!({"version": 1, "publishedAt": 1, "json": {"allowDesktopControl": allowed}}));
            orgdata::put(&state, "acct_1", "org_a", entry);
            assert_eq!(capability_blocked(&state, "host.desktop").unwrap(), blocked);
            assert!(!capability_blocked(&state, "host.fs").unwrap());
        }
    }

    #[test]
    fn every_organization_on_the_device_must_list_the_account() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        assert_eq!(claude_account_rules_on_device(&state).unwrap(), Vec::<Vec<String>>::new(), "no account, no rule");
        let account = |id: &str, orgs: &[&str]| mini_store::AccountRow {
            id: id.into(),
            portal_url: "http://portal.test".into(),
            user: json!({"id": "u", "email": "u@x.test", "name": "U"}),
            me: json!({"orgs": orgs.iter().map(|o| json!({"id": o, "role": "member"})).collect::<Vec<_>>()}),
            status: "online".into(),
            token_item: None,
            created_at: 1,
            updated_at: 1,
        };
        let publish = |acct: &str, org: &str, area: Option<Value>| {
            let mut entry = orgdata::OrgEntry::default();
            if let Some(json) = area {
                entry.policies.insert("models".into(), json!({"version": 1, "publishedAt": 1, "json": json}));
            }
            orgdata::put(&state, acct, org, entry);
        };
        state.store.account_upsert(&account("acct_1", &["org_a", "org_b"])).unwrap();
        state.store.account_upsert(&account("acct_2", &["org_c"])).unwrap();
        publish("acct_1", "org_a", Some(json!({"allowedClaudeAccounts": ["acme.com"]})));
        publish("acct_1", "org_b", None);
        publish("acct_2", "org_c", Some(json!({"allowedClaudeAccounts": ["beta.io", "acme.com"]})));
        let rules = claude_account_rules_on_device(&state).unwrap();
        assert_eq!(rules, vec![list(&["acme.com"]), list(&["beta.io", "acme.com"])], "one list per organisation that sets one, whatever workspace is open");
        assert!(rules.iter().all(|r| claude_account_listed(r, Some("ana@acme.com"), None)));
        assert!(!rules.iter().all(|r| claude_account_listed(r, Some("bo@beta.io"), None)), "the strictest list wins");
        // An organization that never published the key, or has no cached policy yet, adds nothing.
        publish("acct_2", "org_c", Some(json!({"allowedProviders": ["local"]})));
        assert_eq!(claude_account_rules_on_device(&state).unwrap(), vec![list(&["acme.com"])]);
    }

    #[test]
    fn the_claude_accounts_key_is_not_in_the_enforcement_table() {
        // The Portal's policy-enforcement test would then demand an admin form row for it; that is a follow-up.
        assert!(!ENFORCEMENT.iter().any(|(key, _)| *key == "models.allowedClaudeAccounts"));
    }

    #[test]
    fn desktop_control_defaults_to_allowed_and_only_false_locks() {
        let devices = |v: Value| {
            let mut areas = Map::new();
            areas.insert("devices".into(), v);
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert!(desktop_control_allowed(&Effective::default()), "outside an org nothing is enforced");
        assert!(desktop_control_allowed(&devices(json!({}))), "an unpublished key is not enforced");
        assert!(desktop_control_allowed(&devices(json!({"allowDesktopControl": true}))));
        assert!(!desktop_control_allowed(&devices(json!({"allowDesktopControl": false}))));
        assert!(desktop_control_allowed(&devices(json!({"allowDesktopControl": "no"}))), "a mistyped value never locks people out");
        assert!(ENFORCEMENT.contains(&("devices.allowDesktopControl", "host")));
    }

    #[test]
    fn notification_details_are_allowed_unless_the_org_says_never() {
        let eff = |v: Value| {
            let mut areas = Map::new();
            areas.insert("notifications".into(), v);
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert!(notification_details_allowed(&Effective::default()), "outside an org nothing is enforced");
        assert!(notification_details_allowed(&eff(json!({}))), "an unpublished key is not enforced");
        assert!(notification_details_allowed(&eff(json!({"details": "allow"}))));
        assert!(!notification_details_allowed(&eff(json!({"details": "never"}))));
        assert!(!notification_details_allowed(&eff(json!({"details": false}))));
        assert!(notification_details_allowed(&eff(json!({"details": 3}))), "a wrongly typed value is not an explicit never");
        assert!(ENFORCEMENT.contains(&("notifications.details", "host")));
    }

    #[test]
    fn third_party_services_are_allowed_unless_the_org_says_no() {
        let svc = |v: Value| {
            let mut areas = Map::new();
            areas.insert("services".into(), v);
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert!(services_third_party_allowed(&Effective::default()), "outside an org nothing is enforced");
        assert!(services_third_party_allowed(&svc(json!({}))), "an unpublished key is not enforced");
        assert!(services_third_party_allowed(&svc(json!({"allowThirdParty": true}))));
        assert!(!services_third_party_allowed(&svc(json!({"allowThirdParty": false}))));
        assert!(services_third_party_allowed(&svc(json!({"allowThirdParty": "no"}))), "a wrongly typed value is not an explicit false");
        assert!(ENFORCEMENT.contains(&("services.allowThirdParty", "host")));
    }

    #[test]
    fn background_mini_is_allowed_unless_the_org_says_no() {
        let bg = |v: Value| {
            let mut areas = Map::new();
            areas.insert("background".into(), v);
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert!(background_allowed(&Effective::default()), "outside an org nothing is enforced");
        assert!(background_allowed(&bg(json!({}))), "an unpublished key is not enforced");
        assert!(background_allowed(&bg(json!({"allow": true}))));
        assert!(!background_allowed(&bg(json!({"allow": false}))));
        assert!(background_allowed(&bg(json!({"allow": "no"}))), "a wrongly typed value is not an explicit false");
        assert!(ENFORCEMENT.contains(&("background.allow", "host")));
    }

    #[test]
    fn agent_domains_and_domain_lists() {
        let eff = |list: Value| {
            let mut areas = Map::new();
            areas.insert("agent".into(), json!({ "domains": list }));
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert_eq!(agent_domains(&eff(json!([]))), None, "an empty list allows any site");
        assert_eq!(agent_domains(&Effective::default()), None, "outside an org nothing is enforced");
        assert_eq!(agent_domains(&eff(json!([" Shop.Example ", "*.docs.example", 3]))), Some(vec!["shop.example".to_string(), "*.docs.example".to_string()]));
        let allow = vec!["shop.example".to_string(), "*.docs.example/guides".to_string()];
        assert!(domain_listed(&allow, "shop.example", false));
        assert!(!domain_listed(&allow, "www.shop.example", false), "plain entries are that host only");
        assert!(domain_listed(&allow, "a.docs.example", false));
        assert!(!domain_listed(&allow, "docs.example", false), "a wildcard is for subdomains");
        let block = vec!["bad.example".to_string(), "*.worse.example".to_string()];
        assert!(domain_listed(&block, "bad.example", true));
        assert!(domain_listed(&block, "cdn.bad.example", true), "a blocked site stays blocked one label down");
        assert!(domain_listed(&block, "worse.example", true));
        assert!(!domain_listed(&block, "notbad.example", true), "no accidental suffix matches");
    }

    #[test]
    fn every_key_has_one_label_and_none_is_honest() {
        let label = |k: &str| ENFORCEMENT.iter().find(|(n, _)| *n == k).map(|(_, v)| *v);
        for k in ["agent.domains", "data.auditRetentionDays", "data.blockSecretsInPrompts", "models.defaultModel"] {
            assert_eq!(label(k), Some("host"), "{k} has a host reader");
        }
        assert_eq!(label("devices.approval"), Some("portal"));
        for k in ["browser.allowExtensions", "data.allowExport", "data.syncEnabled", "devices.blockAfterDays", "devices.requireEncryption"] {
            assert_eq!(label(k), Some("none"), "{k} is not enforced yet and says so");
        }
        let mut names: Vec<&str> = ENFORCEMENT.iter().map(|(k, _)| *k).collect();
        names.sort();
        names.dedup();
        assert_eq!(names.len(), ENFORCEMENT.len(), "no key is listed twice");
    }

    #[test]
    fn apps_policy_readers() {
        let eff = |apps: Value| {
            let mut areas = Map::new();
            areas.insert("apps".into(), apps);
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert_eq!(apps_auto_update(&eff(json!({"autoUpdate": "auto-safe"}))).as_deref(), Some("auto-safe"));
        assert_eq!(apps_auto_update(&eff(json!({"autoUpdate": "person"}))), None, "person leaves it to each person");
        assert_eq!(apps_auto_update(&eff(json!({"autoUpdate": "sometimes"}))), None);
        assert_eq!(apps_auto_update(&Effective::default()), None, "outside an org nothing applies");
        let pins = app_pins(&eff(json!({"pins": ["dev.mini.notes@1.2.0", "bad", "x@oops", 5]})));
        assert_eq!(pins, vec![("dev.mini.notes".to_string(), "1.2.0".to_string())]);
        assert!(app_pins(&Effective::default()).is_empty());
        assert!(ENFORCEMENT.contains(&("apps.autoUpdate", "host")) && ENFORCEMENT.contains(&("apps.pins", "host")));
    }

    #[test]
    fn dashboard_proactive_is_on_unless_the_org_says_off() {
        let dash = |v: Value| {
            let mut areas = Map::new();
            areas.insert("dashboard".into(), v);
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert!(dashboard_proactive(&Effective::default()), "outside an org nothing is limited");
        assert!(dashboard_proactive(&dash(json!({}))), "an unpublished key is not enforced");
        assert!(dashboard_proactive(&dash(json!({"proactive": "on"}))));
        assert!(!dashboard_proactive(&dash(json!({"proactive": "off"}))));
        assert!(!dashboard_proactive(&dash(json!({"proactive": "OFF"}))));
        assert!(!dashboard_proactive(&dash(json!({"proactive": false}))));
        assert!(dashboard_proactive(&dash(json!({"proactive": "sometimes"}))), "an unknown word never turns suggestions off");
        assert!(ENFORCEMENT.contains(&("dashboard.proactive", "host")));
    }

    #[test]
    fn dashboard_audience_ceilings() {
        use mini_contract::redaction::{redact_widget_output, AudienceContext, Level};
        let dash = |v: Value| {
            let mut areas = Map::new();
            areas.insert("dashboard".into(), v);
            Effective { org: Some("o".into()), areas, ..Default::default() }
        };
        assert_eq!(dashboard_audience(&Effective::default()), Default::default(), "outside an org nothing is limited");
        assert_eq!(dashboard_audience(&dash(json!({"startPage": "dashboard"}))), Default::default(), "an unpublished key is not enforced");
        let flat = dashboard_audience(&dash(json!({"audience.locked": "glance", "audience.presenting": "redacted", "audience.team": "hidden", "audience.person": "full"})));
        assert_eq!((flat.locked, flat.presenting, flat.team, flat.person), (Some(Level::Glance), Some(Level::Redacted), Some(Level::Hidden), Some(Level::Full)));
        let nested = dashboard_audience(&dash(json!({"audience": {"locked": "hidden"}})));
        assert_eq!(nested.locked, Some(Level::Hidden));
        assert_eq!(dashboard_audience(&dash(json!({"audience.locked": "sometimes", "audience.team": 3}))), Default::default(), "an unknown word never lowers a level");
        for k in ["person", "locked", "presenting", "team"] {
            let key = format!("dashboard.audience.{k}");
            assert!(ENFORCEMENT.iter().any(|(n, v)| *n == key && *v == "host"), "{key} is labelled host");
        }
        // The org's ceiling is what the shell hands the redaction function: a locked Mini shows a private widget as glance.
        let ctx = AudienceContext { locked: true, policy: dashboard_audience(&dash(json!({"audience.locked": "glance"}))), ..Default::default() };
        let out = redact_widget_output(&json!({"kind": "metric", "value": 1, "glance": {"text": "1 open"}}), Some("private"), &ctx);
        assert_eq!(out.level, Level::Glance);
        assert_eq!(out.glance, Some(json!({"text": "1 open"})));
    }

    #[test]
    fn version_compare() {
        assert!(older_than("1.2.0", "1.4.0"));
        assert!(!older_than("1.4.0", "1.4.0"));
        assert!(!older_than("1.10.0", "1.4.0"));
        assert!(!older_than("1.2.0", "oops"));
        let mut areas = Map::new();
        areas.insert("devices".into(), json!({"minVersion": "9.0.0"}));
        let e = Effective { org: Some("o".into()), areas, ..Default::default() };
        assert_eq!(warnings(&e, "1.0.0")[0]["key"], "devices.minVersion");
        assert!(warnings(&e, "9.0.1").is_empty());
    }
}

#[cfg(test)]
mod ac4;
