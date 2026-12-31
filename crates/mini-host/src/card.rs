//! Trust (TRUST-SPEC.md 5.2 to 5.8, TRUST-HOST.md Part 2): the approval card the host builds for a request it raises,
//! stored at `detail.card`. Mini states the four cells (What, Where, Cost, Undo) from the action definition, the
//! validated input and its own stores; agent text never fills a cell. Unknown is pessimistic: an unknown Undo is "Can't be
//! undone", a pay with no stated amount is blocked, an unknown recipient, place or size leaves only Allow once and Don't
//! allow. The cells use the shell's words (`buildCard` in `ui/shell/src/state/trustModel.ts`) where the shell words a kind.

use crate::item_names::{self, Known};
use crate::state::HostState;
use crate::trust_model::{self, middle_ellipsis, offers_for, OfferOpts};
use mini_contract::card::{CardBecause, CardPreview, CardWho, CellSource};
use mini_contract::{
    ActionDef, ActionKind, Actor, ApprovalCard, ApprovalRequest, CardCell, CardFlag, Context, InstalledApp, OfferId, PrivateNote, RequestKind, Risk, SideEffect, Stain,
    UndoCell, UndoState,
};
use serde_json::Value;

// ---------------------------------------------------------------- the person's own places

/// The person's own addresses and their organization's mail domains, for telling a recipient inside from one outside
/// (spec 5.3, `send_publish`). Known from the signed-in Portal accounts: each account's address, and its domain when the call
/// is in a workspace of one of that account's organizations. Nothing known: every recipient is outside.
#[derive(Debug, Clone, Default)]
pub struct Own {
    pub addresses: Vec<String>,
    pub domains: Vec<String>,
}

impl Own {
    /// Is `address` the person's own, or at their organization's domain (compared exactly, case-insensitively)?
    pub fn inside(&self, address: &str) -> bool {
        let a = address.trim().to_ascii_lowercase();
        if self.addresses.contains(&a) {
            return true;
        }
        a.rsplit_once('@').is_some_and(|(_, d)| self.domains.iter().any(|x| x == d))
    }
}

/// [`Own`] for a call in `ctx`.
pub fn own_of(state: &HostState, ctx: &Context) -> Own {
    let mut own = Own::default();
    let Ok(accounts) = state.store.account_list() else { return own };
    for a in accounts {
        let Some(email) = a.user["email"].as_str().map(|e| e.trim().to_ascii_lowercase()).filter(|e| e.contains('@')) else { continue };
        let in_org = ctx.org.as_deref().is_some_and(|org| a.me["orgs"].as_array().into_iter().flatten().any(|o| o["id"].as_str() == Some(org)));
        if in_org {
            if let Some((_, d)) = email.rsplit_once('@') {
                own.domains.push(d.to_string());
            }
        }
        own.addresses.push(email);
    }
    own
}

// ---------------------------------------------------------------- copy helpers (spec 5.5)

/// The message a stained card shows under its cells. In brackets, words only: that a send goes only to the person's own
/// address (`to_self`, which the host knows from the signed-in accounts), and what the person washed earlier in the run.
pub fn stain_note(s: &Stain, to_self: bool) -> String {
    let mut also = Vec::new();
    if to_self {
        also.push("it goes only to your own address".to_string());
    }
    match s.washed {
        Some(w) if w.count == w.of && w.of == 1 => also.push("you washed its marked value earlier in this run".to_string()),
        Some(w) if w.count == w.of => also.push(format!("you washed all {} of its marked values earlier in this run", w.of)),
        Some(w) => also.push(format!("you washed {} of its {} marked values earlier in this run", w.count, w.of)),
        None => {}
    }
    match s.vouched {
        Some(v) if v.count == v.of && v.of == 1 => also.push("you vouched for its marked value for this send only".to_string()),
        Some(v) if v.count == v.of => also.push(format!("you vouched for all {} of its marked values for this send only", v.of)),
        Some(v) => also.push(format!("you vouched for {} of its {} marked values for this send only", v.count, v.of)),
        None => {}
    }
    let also = if also.is_empty() { String::new() } else { format!(" ({})", also.join("; ")) };
    format!("Has text from {} that would be sent to {}{also}", s.from.join(", "), s.to.as_deref().unwrap_or("another site"))
}

/// The line of a card for a call that would show others something private: `Has “Dentist, Dr Rao” from your Schedule. Everyone
/// in Launch would see it.` Worded as `privateWords` in apps/agent/src/core/private-facts.ts.
pub fn private_note(n: &PrivateNote) -> String {
    let mut parts: Vec<String> = n.facts.iter().map(|f| format!("“{}” from {}", safe_text(&f.text), safe_text(&f.from))).collect();
    if let Some(m) = n.more.filter(|m| *m > 0) {
        parts.push(format!("{m} more"));
    }
    let last = parts.pop().unwrap_or_default();
    let list = if parts.is_empty() { last } else { format!("{} and {last}", parts.join(", ")) };
    format!("Has {list}. {} would see it.", safe_text(&n.seen_by))
}

/// The longest site a Stain hint names (`STAIN_HINT_SITE_MAX` in the shell's trustModel.ts).
pub const STAIN_HINT_SITE_MAX: usize = 32;

/// A site cut to `max` characters from the left, so "…pay.example" still ends in the site's own name.
fn short_site(site: &str, max: usize) -> String {
    let n = site.chars().count();
    if n <= max {
        return site.to_string();
    }
    let keep = max.saturating_sub(1).max(1);
    format!("…{}", site.chars().skip(n - keep).collect::<String>())
}

/// Labs Stain outside the approval card: the short line a surface that lists or announces a waiting request shows before its
/// card is opened (the phone, a native notification): "Carries a value from shop.example", "Carries 3 values from
/// shop.example and 1 more site". Only for a stain that lists the values the host matched (`values`); it names the site a
/// value came from, never a value. Worded as `stainHint` in the shell's trustModel.ts. Display only: it changes no offer.
pub fn stain_hint(s: &Stain, site_max: usize) -> Option<String> {
    let values = s.values.as_deref().filter(|v| !v.is_empty())?;
    let mut sites: Vec<&str> = Vec::new();
    for v in values {
        for f in &v.from {
            if !sites.contains(&f.as_str()) {
                sites.push(f);
            }
        }
    }
    let first = sites.first()?;
    let n = values.len() + s.more.map_or(0, |m| m as usize);
    let what = if n == 1 { "a value".to_string() } else { format!("{n} values") };
    let others = sites.len() - 1;
    let tail = match others {
        0 => String::new(),
        1 => " and 1 more site".to_string(),
        k => format!(" and {k} more sites"),
    };
    Some(format!("Carries {what} from {}{tail}", short_site(first, site_max)))
}

/// [`stain_hint`] for a stored request's `detail`, only while Labs Stain is on (`stain_origins::lab_on`). A stain of another
/// shape, or none, gives none.
pub fn request_stain_hint(state: &HostState, detail: &Value) -> Option<String> {
    let stain = detail.get("stain").filter(|v| !v.is_null())?;
    let stain = Stain::parse_stored(stain).ok()?;
    stain.values.as_ref().filter(|v| !v.is_empty())?;
    crate::stain_origins::lab_on(state).then(|| stain_hint(&stain, STAIN_HINT_SITE_MAX)).flatten()
}

fn is_tok(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

/// A run of `min` or more characters from `ok` at the start of `s`.
fn run_of(s: &str, min: usize, ok: impl Fn(char) -> bool) -> bool {
    s.chars().take_while(|c| ok(*c)).count() >= min
}

/// The text looks like a secret (`looksLikeSecret` in the shell): a known token shape, a private key, or a word such as
/// "password" or "token" followed by `:` or `=`.
pub fn looks_like_secret(text: &str) -> bool {
    if text.contains("-----BEGIN ") && text.contains("PRIVATE KEY-----") {
        return true;
    }
    let bytes = text.as_bytes();
    for (i, _) in text.char_indices() {
        let at_word = i == 0 || !(bytes[i - 1] as char).is_ascii_alphanumeric() && bytes[i - 1] != b'_';
        if !at_word {
            continue;
        }
        let rest = &text[i..];
        let alnum = |c: char| c.is_ascii_alphanumeric();
        let shapes = rest.strip_prefix("sk-").is_some_and(|r| run_of(r, 16, is_tok))
            || ["sk_live_", "sk_test_"].iter().any(|p| rest.strip_prefix(p).is_some_and(|r| run_of(r, 16, alnum)))
            || ["ghp_", "gho_", "ghu_", "ghs_", "ghr_"].iter().any(|p| rest.strip_prefix(p).is_some_and(|r| run_of(r, 20, alnum)))
            || rest.strip_prefix("github_pat_").is_some_and(|r| run_of(r, 20, |c| c.is_ascii_alphanumeric() || c == '_'))
            || rest.strip_prefix("AKIA").is_some_and(|r| run_of(r, 16, |c| c.is_ascii_uppercase() || c.is_ascii_digit()))
            || ["xoxa-", "xoxb-", "xoxp-", "xoxr-", "xoxs-"]
                .iter()
                .any(|p| rest.strip_prefix(p).is_some_and(|r| run_of(r, 10, |c| c.is_ascii_alphanumeric() || c == '-')))
            || rest.strip_prefix("AIza").is_some_and(|r| run_of(r, 35, is_tok))
            || rest.strip_prefix("eyJ").is_some_and(|r| {
                let parts: Vec<&str> = r.splitn(3, '.').collect();
                parts.len() == 3 && run_of(parts[0], 8, is_tok) && run_of(parts[1], 8, is_tok) && run_of(parts[2], 8, is_tok)
            });
        if shapes {
            return true;
        }
        let lower = rest.to_ascii_lowercase();
        for word in ["password", "passcode", "pass", "pin", "otp", "2fa", "secret", "token", "api key", "api_key", "api-key", "apikey"] {
            if let Some(after) = lower.strip_prefix(word) {
                if after.chars().next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_') {
                    continue;
                }
                if after.trim_start().starts_with([':', '=']) {
                    return true;
                }
            }
        }
    }
    false
}

pub const SECRET_HIDDEN: &str = "(looks like a secret, hidden)";

/// A value for a cell or a preview: never a secret.
pub fn safe_text(text: &str) -> String {
    if looks_like_secret(text) {
        SECRET_HIDDEN.into()
    } else {
        text.to_string()
    }
}

/// When a question closes by itself, on this computer's clock. "" for anything that is not a moment.
fn closes_at(input: &Value) -> String {
    match input["closes"].as_str().and_then(|t| t.trim().parse::<jiff::Timestamp>().ok()) {
        Some(t) => format!("\nCloses {}", t.to_zoned(jiff::tz::TimeZone::system()).strftime("%a, %b %-d, %Y at %H:%M")),
        None => String::new(),
    }
}

/// The answers that go with a question: the ones teammates get to pick from, or the one that is picked, and when it closes. "" for any
/// other words.
fn answers_of(input: &Value) -> String {
    let list = |k: &str| input[k].as_array().map(|l| l.iter().filter_map(text_of).collect::<Vec<_>>());
    if let Some(all) = list("answers") {
        let rows: String = all.iter().enumerate().map(|(i, a)| format!("\n{}. {a}", i + 1)).collect();
        return format!("{rows}{}{}", if input["several"] == true { "\nEach person can pick several." } else { "" }, closes_at(input));
    }
    match list("pick") {
        Some(p) if p.is_empty() => "\nTakes your answer back".into(),
        Some(p) => format!("\nYour answer: {}", p.join(", ")),
        None => closes_at(input),
    }
}

/// The words an action would send, on its card: the start of them, and how many characters are not shown. A character that turns
/// the direction of the text around it would make the card read as something else than what is sent, so it shows as a mark.
fn words_preview(text: &str) -> CardPreview {
    words_up_to(text, 280)
}

pub(crate) fn words_up_to(text: &str, max: usize) -> CardPreview {
    let turns = |c: char| matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
    let head: String = text.chars().take(max).map(|c| if turns(c) { '\u{fffd}' } else { c }).collect();
    let more = text.chars().count().saturating_sub(max) as u64;
    CardPreview { kind: "text".into(), text: safe_text(&head), more: (more > 0).then_some(more) }
}

/// A name with mixed scripts or a punycode label: shown raw and flagged (spec 5.5 rule 4).
pub fn is_mixed_script(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    if lower.starts_with("xn--") || lower.contains(".xn--") {
        return true;
    }
    host.chars().any(|c| c.is_ascii_alphabetic()) && !host.is_ascii()
}

/// Control characters made visible, so a command in the preview is the exact thing (spec 5.5 rule 6).
pub fn visible_controls(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '\t' | '\n' => c.to_string(),
            '\x1b' => "␛".into(),
            c if (c as u32) < 0x20 || c as u32 == 0x7f => format!("^{}", char::from_u32(((c as u32) + 64) & 0x7f).unwrap_or('?')),
            c => c.to_string(),
        })
        .collect()
}

fn cell(text: &str, sub: Option<&str>, unknown: bool, max: usize) -> CardCell {
    CardCell {
        text: middle_ellipsis(&safe_text(text), max),
        sub: sub.map(|s| middle_ellipsis(&safe_text(s), 80)),
        source: CellSource::Mini,
        unknown: unknown.then_some(true),
    }
}

fn known(text: &str) -> CardCell {
    cell(text, None, false, 40)
}

/// A What that names the thing it is about: as long as a title, so the name is there whole (spec 5.5 rule 2).
fn about(text: &str) -> CardCell {
    cell(text, None, false, 60)
}

/// What undoing an action on the person's own tabs means: closing a tab opened nothing, so "Close the tab" would be wrong.
fn tab_undo(action: &str) -> UndoCell {
    if action.contains(".close.") {
        undo(UndoState::No, "Can't be undone", None)
    } else if action.contains(".group.") || action.contains(".tidy.") {
        undo(UndoState::Partly, "Ungroup by hand", Some("The tabs stay open"))
    } else {
        undo(UndoState::Readonly, "Read only", None)
    }
}

fn undo(state: UndoState, text: &str, sub: Option<&str>) -> UndoCell {
    let c = cell(text, sub, false, 40);
    UndoCell { text: c.text, sub: c.sub, source: c.source, unknown: None, state, until: None }
}

/// Unknown Undo collapses to `no` (spec 5.7 rule 5).
fn no_undo_unknown() -> UndoCell {
    let mut u = undo(UndoState::No, "Can't be undone", Some("Mini can't tell what this changes"));
    u.unknown = Some(true);
    u
}

fn size_words(n: u64) -> String {
    if n < 1024 {
        format!("{n} B")
    } else if n < 1024 * 1024 {
        format!("{} KB", (n as f64 / 1024.0).round() as u64)
    } else {
        format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
    }
}

/// An amount with its currency: the sign for the common ones (`£1,240.00`), else the code (`1,240.00 CHF`).
pub fn money_words(value: f64, currency: &str) -> String {
    let cents = (value * 100.0).round() as i128;
    let (whole, frac) = (cents.abs() / 100, cents.abs() % 100);
    let digits = whole.to_string();
    let mut grouped = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(ch);
    }
    let sign = if cents < 0 { "-" } else { "" };
    let n = format!("{grouped}.{frac:02}");
    match currency {
        "GBP" => format!("{sign}£{n}"),
        "USD" => format!("{sign}${n}"),
        "EUR" => format!("{sign}€{n}"),
        c => format!("{sign}{n} {c}"),
    }
}

fn duration_words(ms: u64) -> String {
    let s = ms.div_ceil(1000);
    if s < 60 {
        format!("{s} s")
    } else {
        format!("{} min", s.div_ceil(60))
    }
}

// ---------------------------------------------------------------- what the host can see in a request

/// "'bins', put off, 2026-12-28, with a note" or "'Pizza', 30" or "15, me to Ben": which of several things (`do`) or how much
/// (`amount`), for the one line that a small surface shows with Allow once on it. A line that does not fit there is only reviewed, so
/// what else goes with it is named too. `None` when the call says neither.
fn what_and_how(input: &Value) -> Option<String> {
    let which = text_of(&input["do"]).map(|d| d.replace('-', " "));
    let amount = text_of(&input["amount"]).or_else(|| input["amount"].as_number().map(|n| n.to_string()));
    if which.is_none() && amount.is_none() {
        return None;
    }
    let name = [&input["title"], &input["name"], &input["what"]].into_iter().find_map(text_of).map(|n| format!("'{}'", middle_ellipsis(&n, SUBJECT_MAX)));
    let who = match (text_of(&input["from"]), text_of(&input["to"])) {
        (Some(from), Some(to)) => Some(format!("{from} to {to}")),
        (None, Some(to)) => Some(format!("to {to}")),
        (Some(from), None) => Some(format!("from {from}")),
        _ => None,
    };
    let note = ["note", "text"].iter().any(|k| text_of(&input[*k]).is_some()).then(|| "with a note".to_string());
    Some([name, which, amount, who, text_of(&input["date"]), note].into_iter().flatten().collect::<Vec<_>>().join(", "))
}

/// "Mon, Dec 28, 2026 at 14:00, for 30 minutes", when the input is a `start` on this computer's clock and `minutes`; with an `answer`
/// instead, the time of the meeting that is answered and what is said to it. One that moves says when it `was`, and one that is called off
/// has only its time.
fn meeting_time(input: &Value) -> Option<String> {
    let on = |v: &Value| Some(v.as_str()?.trim().parse::<jiff::civil::DateTime>().ok()?.strftime("%a, %b %-d, %Y at %H:%M").to_string());
    let day = on(&input["start"])?;
    if let Some(said) = text_of(&input["answer"]) {
        return Some(format!("{day}\nYour answer: {said}"));
    }
    if input["minutes"].is_null() && input["event"].is_string() && input["to"].is_array() {
        return Some(if input["onlyThisTime"] == true { format!("{day}\nOnly this time, the others stay") } else { day });
    }
    let minutes = input["minutes"].as_u64()?;
    let (h, m) = (minutes / 60, minutes % 60);
    let many = |n: u64, word: &str| format!("{n} {word}{}", if n == 1 { "" } else { "s" });
    let long = match (h, m) { (0, _) => many(m, "minute"), (_, 0) => many(h, "hour"), _ => format!("{} {}", many(h, "hour"), many(m, "minute")) };
    let was = on(&input["was"]).map(|w| format!("Instead of {w}:\n")).unwrap_or_default();
    Some(format!("{was}{day}, for {long}"))
}

fn text_of(v: &Value) -> Option<String> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

pub(crate) fn host_of(v: &str) -> Option<String> {
    let rest = v.split_once("://").map(|(_, r)| r).unwrap_or(v);
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = host.rsplit_once('@').map(|(_, h)| h).unwrap_or(host);
    let host = match host.rsplit_once(':') {
        Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) => h,
        _ => host,
    };
    let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
    let host = crate::dispatch::real_host(v, &host).unwrap_or(host);
    (!host.is_empty() && !host.contains(char::is_whitespace)).then_some(host)
}

/// A number, or a number written as text.
fn number_of(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().replace(',', "").parse::<f64>().ok(),
        _ => None,
    }
    .filter(|n| n.is_finite())
}

/// A currency code: three letters, upper-cased.
fn currency_of(v: &Value) -> Option<String> {
    v.as_str().map(str::trim).filter(|c| c.len() == 3 && c.chars().all(|ch| ch.is_ascii_alphabetic())).map(str::to_ascii_uppercase)
}

/// The amount and currency a call declares through `ActionDef.card.cost.money` (spec 5.7), and its fee in the same currency.
#[derive(Debug, Clone, PartialEq)]
pub struct Money {
    pub amount: f64,
    pub currency: String,
    pub fee: Option<f64>,
}

/// The money a call states, read only from the input keys the action declares in `card.cost.money`. `None` when the
/// action declares none, or the amount or currency cannot be read (a pay line then never covers the call).
pub fn money_of(def: &ActionDef, input: &Value) -> Option<Money> {
    let m = def.card.as_ref()?.cost.as_ref()?.money.as_ref()?;
    let amount = number_of(&input[m.amount_from.as_str()]).filter(|a| *a >= 0.0)?;
    let currency = currency_of(&input[m.currency_from.as_str()])?;
    let fee = m.fee_from.as_deref().and_then(|k| number_of(&input[k])).filter(|f| *f >= 0.0);
    Some(Money { amount, currency, fee })
}

// ---------------------------------------------------------------- the thing it is about, and what it writes (spec 5.6)

/// The one thing or the several a call is about, by name: what an answer of the same app called the ids in the input
/// (item_names.rs), else the name the call itself gives. `unnamed` when it names things only by ids nobody showed the agent.
#[derive(Debug, Default)]
struct Subject {
    names: Vec<String>,
    /// The input key the name was read from, so the lines under the card don't say it again.
    key: Option<&'static str>,
    unnamed: bool,
}

/// Longest name put in a title; a longer one stands in the lines under the card.
const SUBJECT_MAX: usize = 40;

fn subject_of(input: &Value, names: Option<&Known>) -> Subject {
    let name = |v: &Value| {
        let id = v.as_str().map(String::from).or_else(|| v.as_i64().map(|n| n.to_string()))?;
        names?.name(&id).map(String::from)
    };
    if let Some(ids) = input["ids"].as_array().filter(|l| !l.is_empty()) {
        let found: Vec<String> = ids.iter().filter_map(name).collect();
        return if found.len() == ids.len() { Subject { names: found, ..Default::default() } } else { Subject { unnamed: true, ..Default::default() } };
    }
    if !input["id"].is_null() {
        // A title beside an id is the new one, so it never stands for what the thing is called now.
        return match name(&input["id"]) {
            Some(n) => Subject { names: vec![n], ..Default::default() },
            None => Subject { unnamed: true, ..Default::default() },
        };
    }
    for key in ["title", "name", "what", "text", "query"] {
        if let Some(t) = text_of(&input[key]) {
            let line = t.lines().next().unwrap_or("").trim().to_string();
            if key != "text" || line.chars().count() <= SUBJECT_MAX {
                let named = name(&input[key]).unwrap_or(line);
                return Subject { names: vec![named], key: Some(key), unnamed: false };
            }
        }
    }
    Subject::default()
}

/// Input keys that say nothing to a person: which copy of a thing, which tab or run, how to check it, or a file's bytes.
const PLUMBING: &[&str] = &[
    "id", "ids", "ref", "selector", "key", "data", "thumb", "photo", "kinFrom", "kinPage", "dryRun", "tzOffsetMinutes", "timeoutMs", "idempotencyKey", "checkpoint", "createDirs",
    "columns", "view",
];

fn is_plumbing(key: &str) -> bool {
    PLUMBING.contains(&key) || key.starts_with("expected") || key.ends_with("Id") || key.ends_with("Ids")
}

/// The label of an input key: the schema's own title, else its words ("howOften" is "How often").
fn label_of(def: Option<&ActionDef>, key: &str) -> String {
    if let Some(t) = def.and_then(|d| text_of(&d.input["properties"][key]["title"])) {
        return t.chars().take(40).collect();
    }
    let mut out = String::new();
    for c in key.chars() {
        match c {
            '_' | '-' => out.push(' '),
            c if c.is_ascii_uppercase() && !out.is_empty() => {
                out.push(' ');
                out.push(c.to_ascii_lowercase());
            }
            c => out.push(c),
        }
    }
    capitalised(out.trim())
}

/// "2026-12-29" as "29 Dec 2026", so a day reads the same to everyone; anything else as it is.
pub(crate) fn day_words(s: &str) -> String {
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    // A moment with no zone, which is the person's own: "2026-12-29T09:00" is "29 Dec 2026, 09:00".
    if let Some((day, time)) = s.split_once('T').filter(|(_, t)| matches!(t.len(), 5 | 8) && t.bytes().enumerate().all(|(i, b)| if i % 3 == 2 { b == b':' } else { b.is_ascii_digit() })) {
        let shown = day_words(day);
        if shown != day {
            return format!("{shown}, {}", &time[..5]);
        }
    }
    // A moment in UTC: "2026-12-29T09:00Z" is "29 Dec 2026, 09:00 UTC".
    if let Some((day, time)) = s.strip_suffix('Z').and_then(|t| t.split_once('T')) {
        let (shown, hm) = (day_words(day), time.get(..5));
        if let (true, Some(hm)) = (shown != day, hm.filter(|t| t.as_bytes()[2] == b':')) {
            return format!("{shown}, {hm} UTC");
        }
    }
    let parts: Vec<&str> = s.split('-').collect();
    if let [y, m, d] = parts[..] {
        let digits = |x: &str, n: usize| x.len() == n && x.chars().all(|c| c.is_ascii_digit());
        if digits(y, 4) && digits(m, 2) && digits(d, 2) {
            if let (Some(month), Ok(day @ 1..=31)) = (m.parse::<usize>().ok().and_then(|m| MONTHS.get(m.wrapping_sub(1))), d.parse::<u8>()) {
                return format!("{day} {month} {y}");
            }
        }
    }
    s.to_string()
}

/// A thing of a list by its name, with its time of day when it starts at one: "Write the report at 09:30".
fn named_with_time(item: &Value) -> Option<String> {
    let name = item_names::name_in(item)?;
    let clock = item["start"].as_str().filter(|t| t.len() == 5 && t.bytes().enumerate().all(|(i, b)| if i == 2 { b == b':' } else { b.is_ascii_digit() }));
    Some(clock.map(|t| format!("{name} at {t}")).unwrap_or(name))
}

/// One value on one line, or `None` when there is nothing to say (empty, off, not given).
pub(crate) fn value_words(v: &Value, names: Option<&Known>) -> Option<String> {
    const LONGEST: usize = 120;
    let cut = |t: String| if t.chars().count() > LONGEST { format!("{}…", t.chars().take(LONGEST - 1).collect::<String>()) } else { t };
    match v {
        Value::Null | Value::Bool(false) => None,
        Value::Bool(true) => Some("Yes".into()),
        Value::Number(n) => Some(n.to_string()),
        Value::String(s) => {
            let t = s.split_whitespace().collect::<Vec<_>>().join(" ");
            let t = names.and_then(|k| k.name(s)).map(String::from).unwrap_or_else(|| day_words(&t));
            (!t.is_empty()).then(|| cut(t))
        }
        Value::Array(list) if list.is_empty() => None,
        Value::Array(list) => {
            let words: Vec<String> = list.iter().take(8).filter_map(|x| if x.is_object() { named_with_time(x) } else { value_words(x, names) }).collect();
            if words.len() < list.len().min(8) {
                return Some(format!("{} {}", list.len(), if list.len() == 1 { "item" } else { "items" }));
            }
            let more = if list.len() > 8 { format!(" and {} more", list.len() - 8) } else { String::new() };
            Some(format!("{}{more}", cut(words.join(", "))))
        }
        Value::Object(o) if o.is_empty() => None,
        Value::Object(o) => Some(parts_words(o, names).map(cut).unwrap_or_else(|| format!("{} {}", o.len(), if o.len() == 1 { "detail" } else { "details" }))),
    }
}

/// A few plain parts of one value, such as a switch and its end: "on, minutes 60". `None` when there are many, or one of them is not
/// plain, so that nothing is left out without a word.
fn parts_words(o: &serde_json::Map<String, Value>, names: Option<&Known>) -> Option<String> {
    let plain = |v: &Value| matches!(v, Value::Bool(_) | Value::Number(_) | Value::String(_));
    if o.len() > 4 || !o.values().all(plain) {
        return None;
    }
    let label = |k: &str| label_of(None, k).to_lowercase();
    let mut words: Vec<String> = o.iter().filter_map(|(k, v)| v.as_bool().map(|yes| if yes { label(k) } else { format!("not {}", label(k)) })).collect();
    words.extend(o.iter().filter(|(_, v)| !v.is_boolean()).filter_map(|(k, v)| value_words(v, names).map(|w| format!("{} {w}", label(k)))));
    (!words.is_empty()).then(|| words.join(", "))
}

/// The value a field is given and, where the agent just read the record of an app made here, the one it takes the place of:
/// "Won, was New".
fn changed_words(id: &Value, field: &str, v: &Value, names: Option<&Known>) -> Option<String> {
    let new = value_words(v, names);
    let Some(was) = names.and_then(|n| n.was(id.as_str()?, field)) else { return new };
    let new = new.unwrap_or_else(|| if v.is_boolean() { "No".into() } else { "empty".into() });
    Some(if was == new || (was.is_empty() && new == "empty") { new } else { format!("{new}, was {}", if was.is_empty() { "empty" } else { was }) })
}

/// One record of a list to add or change: "Acme: stage Won, was New; value 5".
fn record_line(r: &Value, title: &str, names: Option<&Known>) -> String {
    let id = &r["id"];
    let known = id.as_str().map(|i| names.and_then(|n| n.name(i)));
    let name = match known {
        None => value_words(&r[title], None).map(|n| format!("New: {n}")).unwrap_or_else(|| "New".into()),
        Some(Some(n)) => n.to_string(),
        Some(None) => "One Mini can't name from here".into(),
    };
    let fields = r.as_object().into_iter().flatten().filter(|(k, _)| *k != "id" && !(known.is_none() && *k == title));
    let said: Vec<String> = fields.filter_map(|(k, v)| Some(format!("{} {}", label_of(None, k).to_lowercase(), changed_words(id, k, v, names)?))).collect();
    let line = if said.is_empty() { name } else { format!("{name}: {}", said.join("; ")) };
    safe_text(&line.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// What a change on the person's own things would write, for the lines under the card: each field by a plain label, then the
/// words themselves. `said` are the keys the card already shows. Nothing is run or looked up; ids and plumbing are left out.
fn written(def: Option<&ActionDef>, input: &Value, said: &[&str], names: Option<&Known>) -> Option<CardPreview> {
    const LINES: usize = 10;
    let fields = input.as_object()?;
    let body = ["text", "body", "content", "message", "prompt", "instructions"].into_iter().find(|k| text_of(&input[*k]).is_some());
    let mut lines = Vec::new();
    let mut records: Vec<String> = Vec::new();
    for (k, v) in fields {
        if Some(k.as_str()) == body || said.contains(&k.as_str()) || is_plumbing(k) {
            continue;
        }
        if k == "records" && v.as_array().is_some_and(|l| l.iter().all(Value::is_object)) {
            if let Some(title) = names.and_then(|n| n.title.as_deref()) {
                records = v.as_array().into_iter().flatten().map(|r| record_line(r, title, names)).collect();
                continue;
            }
        }
        if let Some(words) = changed_words(&input["id"], k, v, names) {
            lines.push(format!("{}: {}", label_of(def, k), safe_text(&words)));
        }
    }
    let over = lines.len().saturating_sub(LINES);
    lines.truncate(LINES);
    if over > 0 {
        lines.push(format!("{over} more {}", if over == 1 { "detail" } else { "details" }));
    }
    // Each record is a change of its own, so each one is there to read.
    let most = if records.is_empty() { 1200 } else { 6000 };
    lines.splice(0..0, records);
    let text = body.and_then(|k| text_of(&input[k])).filter(|t| !(body.is_some_and(|k| said.contains(&k)) && t.lines().count() < 2));
    let words = text.as_deref().map(words_preview);
    if lines.is_empty() {
        return words;
    }
    let mut all = words_up_to(&lines.join("\n"), most);
    if let Some(w) = words {
        // Set in from the edge, so a line in the text that reads like a field ("Amount: 1") stays part of the text.
        let set_in: String = w.text.lines().map(|l| format!("\n  {l}")).collect();
        all.text = format!("{}\n{}:{set_in}", all.text, label_of(def, body.unwrap_or("text")));
        all.more = w.more;
    }
    Some(all)
}

/// The words for an action on a file or folder of the workspace, where the action's own title ("Move a workspace file or
/// folder") says less than the call does. `None`: the title and the file's name.
fn file_words(action: &str, verbs: &[String], path: &str, input: &Value) -> Option<String> {
    if !matches!(action.split('.').next(), Some("files" | "editor")) {
        return None;
    }
    let base = base_of(path);
    let has = |w: &str| verbs.iter().any(|v| v == w);
    let to = || text_of(&input["to"]).filter(|t| t.trim_matches(['/', '.']) != "").map(|t| base_of(&t).to_string());
    Some(match verbs {
        _ if has("bookmark") || has("checkpoint") || has("tidy") || has("keep") || has("undo") => return None,
        _ if has("trash") => format!("Move {base} to Trash"),
        _ if has("move") => format!("Move {base} to {}", to().unwrap_or_else(|| "the main folder".into())),
        _ if has("copy") => to().map(|t| format!("Copy {base} to {t}")).unwrap_or_else(|| format!("Copy {base}")),
        _ if has("rename") => format!("Rename {base} to {}", text_of(&input["name"])?),
        _ if has("create") && has("folder") => format!("Create the folder {base}"),
        _ if has("create") => format!("Create {base}"),
        _ if has("write") => format!("Write to {base}"),
        _ => return None,
    })
}

/// An action of the same app that brings back what this one takes away: the same words with "restore" for its own verb
/// (`bills.delete` and `bills.restore`), or after it (`files.trash` and `files.trash.restore`).
fn restorable(app: Option<&InstalledApp>, action: &str) -> bool {
    let words = trust_model::words_of(action);
    let Some((_, stem)) = words.split_last() else { return false };
    let twin = |id: &str| {
        let w = trust_model::words_of(id);
        w.split_last().is_some_and(|(last, rest)| last == "restore" && (rest == stem || rest == words.as_slice()))
    };
    app.is_some_and(|a| a.manifest.actions.iter().any(|x| twin(&x.id)))
}

/// What the host reads from a request (`seenOf` in the shell, from the same keys).
#[derive(Debug, Default)]
struct Seen {
    where_: Option<String>,
    where_kind: Option<String>,
    app: Option<String>,
    command: Option<String>,
    cwd: Option<String>,
    host: Option<String>,
    path: Option<String>,
    paths: Vec<String>,
    to: Option<Vec<String>>,
    count: Option<usize>,
    title: Option<String>,
    bytes: Option<u64>,
    text: Option<String>,
    files: usize,
}

fn seen_of(r: &ApprovalRequest, def: Option<&ActionDef>) -> Seen {
    let d = &r.detail;
    let input = if d["input"].is_object() { &d["input"] } else { &d["args"] };
    let url = text_of(&input["url"]).or_else(|| text_of(&d["url"]));
    let site = text_of(&d["site"]).or_else(|| text_of(&d["host"])).or_else(|| text_of(&d["domain"])).or_else(|| text_of(&d["item"]["site"]));
    let to_raw = [&input["to"], &input["recipients"], &input["recipient"], &input["email"], &d["to"]].into_iter().find(|v| !v.is_null());
    let to = to_raw.and_then(|v| match v {
        Value::Array(list) => Some(list.iter().filter_map(text_of).collect::<Vec<_>>()),
        other => text_of(other).map(|s| vec![s]),
    });
    let where_kind = text_of(&d["whereKind"]);
    let where_ = text_of(&d["where"]);
    let mut host = site.as_deref().and_then(host_of).or_else(|| url.as_deref().and_then(host_of));
    if host.is_none() && where_kind.as_deref() == Some("site") {
        host = where_.clone();
    }
    let mut path = text_of(&input["path"]).or_else(|| text_of(&input["filePath"])).or_else(|| text_of(&input["file"]));
    // Extra declared Where keys (`card.whereFrom`): a URL or host fills the site, anything else the path.
    for k in def.and_then(|d| d.card.as_ref()).map(|c| c.where_from.as_slice()).unwrap_or(&[]) {
        if let Some(v) = text_of(&input[k.as_str()]) {
            if v.contains("://") || (!v.contains('/') && v.contains('.')) {
                host = host.or_else(|| host_of(&v));
            } else {
                path = path.or(Some(v));
            }
        }
    }
    let paths: Vec<String> = input["paths"].as_array().map(|l| l.iter().filter_map(text_of).collect()).unwrap_or_default();
    let count = input["paths"].as_array().map(Vec::len).or_else(|| input["ids"].as_array().map(Vec::len));
    let text = ["text", "body", "message", "content", "note"].into_iter().find_map(|k| text_of(&input[k]));
    Seen {
        where_,
        where_kind,
        app: text_of(&d["appName"]),
        command: text_of(&input["command"]).or_else(|| text_of(&input["cmd"])),
        cwd: text_of(&input["cwd"]).or_else(|| text_of(&input["dir"])),
        host,
        path,
        paths,
        to,
        count,
        title: text_of(&input["title"]).or_else(|| text_of(&input["name"])),
        bytes: [&input["size"], &input["bytes"]].into_iter().find_map(|v| v.as_u64()),
        text,
        files: input["attachments"].as_array().map(Vec::len).unwrap_or(0),
    }
}

/// Which bind kinds a task yes of each kind may take (`BIND_KINDS` in the shell). Credential takes none.
fn bind_kinds(kind: ActionKind) -> &'static [&'static str] {
    match kind {
        ActionKind::Send => &["recipient"],
        ActionKind::Delete | ActionKind::Edit => &["path"],
        ActionKind::Run => &["command"],
        ActionKind::Site => &["site"],
        ActionKind::Share => &["site", "recipient"],
        ActionKind::Guest => &["site", "path", "recipient"],
        _ => &[],
    }
}

/// The host's own bind (`detail.bind`), kept only when it fits the kind and agrees with what the Where cell shows, so the
/// task button never names a place other than the Where cell's (`bindFor` in the shell).
fn bind_for(kind: ActionKind, r: &ApprovalRequest, s: &Seen) -> Option<(String, String)> {
    let b = &r.detail["bind"];
    let (bk, value) = (b["kind"].as_str()?, text_of(&b["value"])?);
    if !bind_kinds(kind).contains(&bk) {
        return None;
    }
    let same = |x: Option<&str>| x.is_some_and(|x| x.eq_ignore_ascii_case(&value));
    let ok = match bk {
        "site" => s.host.is_none() || same(s.host.as_deref()),
        // The host's own words for the command and its folder; the card shows the same command.
        "command" => s.command.as_deref().is_some_and(|c| value.starts_with(c)),
        "recipient" => s.to.as_ref().is_some_and(|t| t.len() == 1 && same(t.first().map(String::as_str))),
        _ => (s.path.is_none() && s.cwd.is_none()) || s.path.as_deref() == Some(value.as_str()) || s.cwd.as_deref() == Some(value.as_str()),
    };
    ok.then(|| (bk.to_string(), value))
}

fn verbs_of(action: &str) -> Vec<String> {
    trust_model::words_of(action).into_iter().skip(1).collect()
}

const READ_WORDS: &[&str] =
    &["read", "get", "list", "search", "find", "query", "show", "view", "fetch", "lookup", "snapshot", "status", "describe", "count", "stat", "inspect"];

/// The Agent app's label for the header, from the kind (`riskClassOf` in the shell).
fn risk_class_of(kind: ActionKind, action: &str) -> Option<String> {
    let c = match kind {
        ActionKind::Send | ActionKind::Share => "send_publish",
        ActionKind::Pay | ActionKind::Credential => "credential",
        ActionKind::Delete => "destructive",
        ActionKind::Edit if verbs_of(action).iter().any(|w| READ_WORDS.contains(&w.as_str())) => "read",
        ActionKind::Edit => "write_local",
        ActionKind::Run | ActionKind::Site | ActionKind::Install | ActionKind::Update => "write_external",
        _ => return None,
    };
    Some(c.into())
}

/// Who asks. `app` is the app the request is about, which another app may ask something of, so an app that asks goes by
/// `asker`, its own name.
fn who_of(r: &ApprovalRequest, app: Option<&str>, asker: Option<&str>) -> CardWho {
    let (kind, name) = match &r.actor {
        Actor::External { name, .. } => ("external", if name.is_empty() { "An external agent".into() } else { name.clone() }),
        Actor::Agent { .. } => (if r.via.as_deref() == Some("mcp") { "external" } else { "agent" }, "Agent".into()),
        Actor::App { app_id } => {
            let own = app.filter(|_| r.app_id.as_ref() == Some(app_id));
            ("app", asker.or(own).map_or_else(|| crate::app_words::name_from_id(app_id), String::from))
        }
        Actor::User => ("app", "You".into()),
        Actor::System => ("app", app.unwrap_or("Mini").to_string()),
    };
    CardWho { kind: kind.into(), name, harness: None }
}

/// A path's folder (the Where of an edit), or the path itself when it has none.
fn folder_of(path: &str) -> String {
    match path.rfind('/') {
        Some(0) | None => path.to_string(),
        Some(i) => path[..i].to_string(),
    }
}

fn base_of(path: &str) -> &str {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or(path)
}

/// A system, dotfile or credential path: an edit there is high risk (spec 5.3, `write_local`).
fn sensitive_path(path: &str) -> bool {
    let p = path.trim();
    ["/etc", "/usr", "/bin", "/sbin", "/System", "/Library", "/private", "/var"].iter().any(|r| p == *r || p.starts_with(&format!("{r}/")))
        || p.split('/').any(|seg| seg.starts_with('.') && seg != "." && seg != "..")
        || [".ssh", ".aws", ".gnupg", "id_rsa", "credentials", ".env", "keychain"].iter().any(|w| p.to_ascii_lowercase().contains(w))
}

fn capitalised(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

// ---------------------------------------------------------------- the card

/// What a call adds to its request beyond the request itself.
#[derive(Debug, Default)]
pub struct CardInputs<'a> {
    /// The installed app and the action, for a request raised from an action call.
    pub app: Option<&'a InstalledApp>,
    pub def: Option<&'a ActionDef>,
    /// Who asks, by name (`app_words::asker`). `None`: worked out from the request alone.
    pub asker: Option<&'a str>,
    pub stain: Option<&'a Stain>,
    /// What the call would show to others that only the person sees now.
    pub private: Option<&'a PrivateNote>,
    pub own: Option<&'a Own>,
    /// Agent IDs (Labs): who an MCP tool call signs in to its server as (`McpHub::agent_id_for`). Shown on the card as
    /// information only; it never changes the offers.
    pub agent_id: Option<mini_contract::card::CardAgentId>,
    /// The names behind the ids in the input (item_names.rs). Words on the card only; they never change the offers.
    pub known: Option<&'a Known>,
}

/// A note's first line without its heading marks: "# Lisbon plan" is called "Lisbon plan".
fn no_marks(s: &str) -> &str {
    let rest = s.trim_start_matches('#');
    if rest.len() < s.len() && rest.starts_with(' ') && !rest.trim().is_empty() { rest.trim() } else { s }
}

/// The card for a request (spec 5.2). `None` for a question, and for a harness's own permission ask (spec step 10).
pub fn build(r: &ApprovalRequest, inp: &CardInputs<'_>) -> Option<ApprovalCard> {
    if r.kind == RequestKind::Question || (r.kind == RequestKind::Action && r.action.is_none() && r.capability.is_none()) {
        return None;
    }
    let def = inp.def;
    let s = seen_of(r, def);
    let action = r.action.clone().or_else(|| r.capability.clone()).unwrap_or_default();
    let kind = def.and_then(|d| d.card.as_ref()).and_then(|c| c.kind).unwrap_or_else(|| trust_model::kind_of(r));
    let verbs = verbs_of(&action);
    let app_name = s.app.clone().or_else(|| action.split('.').next().filter(|a| !a.is_empty() && !a.starts_with("cap:")).map(capitalised));
    let app = app_name.clone().unwrap_or_else(|| "Mini".into());
    let side = def.map(|d| d.side_effect);
    let title_word = def.map(|d| d.title.trim().to_string()).filter(|t| !t.is_empty());
    let empty = Own::default();
    let own = inp.own.unwrap_or(&empty);
    let input = &r.detail["input"];
    let subject = subject_of(input, inp.known);
    // "Delete a note: 'Old ideas'": the action's title and the one thing it is about.
    let titled = |t: &str| match subject.names.as_slice() {
        [one] => format!("{t}: '{}'", middle_ellipsis(no_marks(one), SUBJECT_MAX)),
        _ => t.to_string(),
    };

    let mut flags: Vec<CardFlag> = Vec::new();
    let mut blocked: Option<String> = None;
    let mut mapped: Option<Risk> = None;
    let mut title: Option<String> = None;
    let mut what = known(title_word.as_deref().unwrap_or(&r.summary));
    let mut where_ = match s.where_.as_deref().filter(|w| *w != "*") {
        Some(w) => cell(&format!("{app} · {w}"), None, false, 60),
        None => known(&app),
    };
    let mut cost: Option<CardCell> = None;
    let mut kind_undo: UndoCell = no_undo_unknown();
    let mut preview: Option<CardPreview> = None;
    let mut narrow = false;
    let mut bound: Option<String> = None;
    let mut bound_is_site = false;
    if let Some((bk, value)) = bind_for(kind, r, &s) {
        bound_is_site = bk == "site";
        bound = Some(value);
    }
    let money = def.and_then(|d| money_of(d, &r.detail["input"]));

    match kind {
        ActionKind::Send => {
            let to = s.to.clone().unwrap_or_default();
            let noun = if verbs.iter().any(|w| w == "mail" || w == "email") || action.starts_with("mail.") { "email" } else { "message" };
            if let Some(first) = to.first() {
                let more = if to.len() > 1 { format!(" +{} others", to.len() - 1) } else { String::new() };
                let outside = to.iter().filter(|a| !own.inside(a)).count();
                let sub = (outside > 0).then_some("Outside your organisation");
                where_ = cell(&format!("{app} · {}{more}", middle_ellipsis(first, 32)), sub, false, 60);
                title = Some(format!("Send {} to {}{more}", if noun == "email" { "an email" } else { "a message" }, first));
                if outside > 0 {
                    flags.push(CardFlag::OutsideOrg);
                }
                mapped = Some(if outside > 0 { Risk::High } else { Risk::Medium });
                if to.len() > 1 {
                    preview = Some(CardPreview { kind: "list".into(), text: to.iter().map(|a| safe_text(a)).collect::<Vec<_>>().join("\n"), more: None });
                }
            } else {
                where_ = cell("Recipient not shown", None, true, 40);
                narrow = true;
                mapped = Some(Risk::High);
            }
            let words = s.text.as_deref().map(|t| t.split_whitespace().count()).unwrap_or(0);
            let mut w = format!("Send 1 {noun}");
            if words > 0 {
                w.push_str(&format!(", {words} {}", if words == 1 { "word" } else { "words" }));
            }
            if s.files > 0 {
                w.push_str(&format!(" + {} {}", s.files, if s.files == 1 { "file" } else { "files" }));
            }
            what = known(&w);
            if preview.is_none() {
                preview = s.text.as_deref().map(words_preview);
                if let (Some(p), Some(subject)) = (preview.as_mut(), text_of(&input["subject"])) {
                    p.text = format!("Subject: {}\n{}", words_preview(&subject).text, p.text);
                }
            }
            kind_undo = undo(UndoState::No, "Can't be undone", Some("It leaves your computer"));
        }
        ActionKind::Pay => {
            match &money {
                Some(m) => {
                    let amount = money_words(m.amount, &m.currency);
                    let to = s.host.as_deref().map(|h| format!(" to {h}")).unwrap_or_default();
                    what = known(&format!("Pay {amount}{to}"));
                    title = Some(format!("Pay {amount}{to}"));
                    cost = Some(match m.fee {
                        Some(f) if f > 0.0 => known(&format!("{amount} + {} fee", money_words(f, &m.currency))),
                        _ => known(&amount),
                    });
                }
                None => {
                    blocked = Some("Mini won't let anything spend without a stated amount.".into());
                    what = known("Pay");
                    cost = Some(cell("Amount not stated", None, true, 40));
                }
            }
            where_ = match &s.host {
                Some(h) => cell(&format!("{app} · {h}"), None, false, 60),
                None => cell(&app, None, true, 40),
            };
            kind_undo = undo(UndoState::Partly, "Refund request only", None);
            mapped = Some(Risk::High);
        }
        ActionKind::Delete => {
            let n = s.count;
            let delete = title_word.clone().unwrap_or_else(|| "Delete".into());
            what = match (n, &s.path) {
                (Some(1), None) => about(&titled(&delete)),
                (Some(n), _) => known(&format!("Delete {n} {}", if n == 1 { "item" } else { "items" })),
                (None, Some(p)) => about(&format!("Delete {}", base_of(p))),
                (None, None) => about(&titled(&delete)),
            };
            if subject.unnamed && s.path.is_none() && s.paths.is_empty() {
                what = cell(&what.text, Some("Mini can't tell which from here"), true, 60);
            }
            let place = s.path.clone().or_else(|| s.where_.clone().filter(|w| w != "*"));
            match &place {
                Some(p) => where_ = cell(&format!("{app} · {}", middle_ellipsis(p, 40)), None, false, 60),
                // A thing in an app has no folder to show. It is still allowed once only: there is no place to bind a yes to.
                None => {
                    where_ = known(&app);
                    narrow = true;
                }
            }
            if n.is_none() && s.path.is_none() {
                narrow = true;
            }
            if !s.paths.is_empty() {
                let shown: Vec<String> = s.paths.iter().take(8).map(|p| safe_text(p)).collect();
                let more = s.paths.len().saturating_sub(8) as u64;
                preview = Some(CardPreview { kind: "list".into(), text: shown.join("\n"), more: (more > 0).then_some(more) });
            } else if subject.names.len() > 1 {
                let shown: Vec<String> = subject.names.iter().take(8).map(|p| safe_text(p)).collect();
                let more = subject.names.len().saturating_sub(8) as u64;
                preview = Some(CardPreview { kind: "list".into(), text: shown.join("\n"), more: (more > 0).then_some(more) });
            }
            kind_undo = if restorable(inp.app, &action) {
                undo(UndoState::Partly, "Can be brought back", Some(&format!("{app} can restore what it deletes")))
            } else {
                undo(UndoState::No, "Can't be undone", None)
            };
            // Recoverability is not visible, so a delete stays high (spec 5.3: medium only for one recoverable item), unless
            // the host bound one item and the request itself is below high.
            let one = n == Some(1) || (n.is_none() && s.path.is_some());
            mapped = if bound.is_some() && r.risk != Risk::High && one { None } else { Some(Risk::High) };
        }
        ActionKind::Edit => {
            let place = s.path.as_deref().map(folder_of).or_else(|| s.where_.clone().filter(|w| w != "*"));
            // A file at the top of the workspace has no folder in its path.
            let top = s.path.as_deref().is_some_and(|p| !p.trim_end_matches('/').contains('/'));
            if top {
                where_ = known(&format!("{app} · main folder"));
            } else if let Some(p) = &place {
                where_ = cell(&format!("{app} · {}", middle_ellipsis(p, 40)), None, false, 60);
            }
            let edit = title_word.clone().unwrap_or_else(|| "Edit".into());
            let mut said: Vec<&str> = Vec::new();
            if let Some(p) = &s.path {
                let verb = if verbs.iter().any(|w| w == "create") { "Create".to_string() } else { edit };
                what = about(&file_words(&action, &verbs, p, input).unwrap_or_else(|| format!("{verb} {}", base_of(p))));
                said.extend(["path", "filePath", "file", "to", "name"]);
            } else {
                what = about(&titled(&edit));
                if subject.unnamed {
                    what = cell(&what.text, Some("Mini can't tell which from here"), false, 60);
                }
                // A name cut short in the title is whole in the lines under it.
                said.extend(subject.key.filter(|_| subject.names.iter().all(|n| n.chars().count() <= SUBJECT_MAX)));
            }
            preview = written(def, input, &said, inp.known);
            kind_undo = if verbs.last().is_some_and(|w| w == "trash") && restorable(inp.app, &action) {
                undo(UndoState::Partly, "Can be brought back", Some(&format!("{app} can restore it from Trash")))
            } else {
                undo(UndoState::Partly, "May be possible to undo", Some("Mini can't be sure from here"))
            };
            mapped = Some(if s.path.as_deref().is_some_and(sensitive_path) { Risk::High } else { Risk::Low });
        }
        ActionKind::Run => {
            // The whole command, with the arguments it is given beside it. The risk above goes by the command alone.
            let line = s.command.as_deref().map(|c| trust_model::command_line(c, &input["args"]));
            mapped = Some(trust_model::command_risk(if trust_model::held_in(r) { line.as_deref().or(Some("")) } else { s.command.as_deref() }));
            match &line {
                Some(c) => {
                    what = known(&format!("Run: {c}"));
                    title = Some(format!("Run {c}"));
                    preview = Some(CardPreview { kind: "command".into(), text: visible_controls(&safe_text(c)), more: None });
                }
                // Keys typed into a shell can be a command, or the yes to a question in it: the card shows them as they are.
                None if crate::dispatch::types_into_a_shell(&action) && input["data"].as_str().is_some_and(|d| !d.is_empty()) => {
                    let keys = visible_controls(&safe_text(input["data"].as_str().unwrap_or_default()));
                    what = known(&format!("Type: {keys}"));
                    title = Some("Type into your terminal".into());
                    preview = Some(CardPreview { kind: "command".into(), text: keys, more: None });
                    narrow = true;
                }
                None => {
                    what = cell("Run a command", None, true, 40);
                    narrow = true;
                }
            }
            if format!(" {}", line.as_deref().unwrap_or("")).split([' ', ';', '|', '&']).any(|w| w == "sudo") {
                flags.push(CardFlag::Sudo);
            }
            where_ = match &s.cwd {
                Some(c) => cell(&format!("Terminal · {c}"), Some("On this computer"), false, 40),
                None => cell("Terminal · on this computer", Some("Mini can't see which folder"), true, 40),
            };
            // How far one of the workspace's own commands reaches is what sets the three apart, so the card says that
            // (docs/dev/COMMAND_SANDBOX.md). Where a computer can't hold a command in, Mini refuses it, so the words hold.
            let reach = match (inp.app.map(|a| a.id.as_str()), action.as_str()) {
                (Some(crate::dispatch::PLATFORM_APP), crate::dispatch::HELD_IN_COMMAND) => Some(("This workspace only", "No internet, and no other files", "It can change files in this workspace")),
                (Some(crate::dispatch::PLATFORM_APP), "platform.command.online.v1") => {
                    Some(("This workspace and the internet", "It can send out what it reads here", "It can change files here and send things out"))
                }
                (Some(crate::dispatch::PLATFORM_APP), "platform.command.outside.v1") => Some(("This whole computer", "Nothing holds it back", "Commands can change anything on this computer")),
                _ => None,
            };
            if let Some((text, sub, _)) = reach {
                where_ = match s.cwd.as_deref().filter(|c| *c != ".") {
                    Some(c) => cell(text, Some(&format!("In {c}. {sub}")), false, 40),
                    None => cell(text, Some(sub), false, 40),
                };
            }
            if let Some(ms) = def.and_then(|d| d.timeout_ms) {
                cost = Some(known(&format!("Free · up to {}", duration_words(ms))));
            }
            kind_undo = undo(UndoState::No, "Can't be undone", Some(reach.map_or("Commands can change anything on this computer", |r| r.2)));
        }
        ActionKind::Site => {
            let submits = verbs.iter().any(|w| matches!(w.as_str(), "submit" | "click" | "type" | "fill"));
            // The words on the button or field are the page's own, so they are quoted and never a fact Mini states about it.
            let control = inp.known.and_then(|k| k.control.clone()).or_else(|| text_of(&input["label"]));
            let on = control.as_deref().map(|c| format!("'{}'", middle_ellipsis(c, SUBJECT_MAX)));
            match &s.host {
                Some(h) => {
                    if is_mixed_script(h) {
                        flags.push(CardFlag::MixedScript);
                    }
                    where_ = cell(&format!("Browser · {h}"), None, false, 60);
                    let verb = if verbs.iter().any(|w| w == "submit") {
                        format!("Submit on {h}")
                    } else if verbs.iter().any(|w| w == "click") {
                        format!("Click on {h}")
                    } else if verbs.iter().any(|w| w == "type" || w == "fill") {
                        format!("Type in a field on {h}")
                    } else {
                        format!("Open {h}")
                    };
                    what = known(&verb);
                    title = Some(verb);
                    // An older bind (no detail.bind): a site task yes for an action whose `where` is that site (H6b).
                    if bound.is_none() && s.where_kind.as_deref() == Some("site") {
                        if let Some(w) = &s.where_ {
                            bound = Some(w.clone());
                            bound_is_site = true;
                        }
                    }
                }
                // An action on the person's own tabs (tidy them into groups) is about no one site: nothing is missing.
                None if action.starts_with("browser.tabs.") => {
                    where_ = cell("Browser · your open tabs", None, false, 60);
                    narrow = true;
                }
                None if verbs.iter().any(|w| w == "search") => {
                    // A search has no site yet: it goes to the person's own search engine, a place and not a gap.
                    where_ = cell("Browser · your search engine", None, false, 60);
                    narrow = true;
                }
                // The call names no site. The page the agent last read in that tab says where, as near as the host knows.
                None => {
                    where_ = match inp.known.and_then(|k| k.site.as_deref()) {
                        Some(h) => cell(&format!("Browser · {h}"), Some("The page it last looked at"), true, 60),
                        None => cell("Browser · site not shown", None, true, 60),
                    };
                    narrow = true;
                }
            }
            if let Some(on) = &on {
                let verb = if verbs.iter().any(|w| w == "click") {
                    format!("Click {on}")
                } else if verbs.iter().any(|w| w == "type" || w == "fill") {
                    format!("Type in {on}")
                } else {
                    format!("{} {on}", title_word.as_deref().unwrap_or("Use"))
                };
                what = about(&verb);
                title = Some(match &s.host {
                    Some(h) => format!("{verb} on {h}"),
                    None => verb,
                });
            }
            if verbs.iter().any(|w| w == "search") && s.host.is_none() {
                if let Some(q) = text_of(&input["query"]) {
                    what = about(&format!("Search the web for '{}'", middle_ellipsis(&q, SUBJECT_MAX)));
                    preview = (q.chars().count() > SUBJECT_MAX).then(|| words_preview(&q));
                }
            } else if submits {
                preview = s.text.as_deref().map(words_preview);
            }
            kind_undo = if action.starts_with("browser.tabs.") {
                tab_undo(&action)
            } else if submits {
                undo(UndoState::No, "Can't be undone", None)
            } else {
                undo(UndoState::Undoable, "Close the tab", None)
            };
            mapped = Some(if submits { Risk::Medium } else { Risk::Low });
        }
        ActionKind::Share => {
            let target = s.host.clone().or_else(|| s.to.as_ref().and_then(|t| t.first().cloned())).or_else(|| s.where_.clone().filter(|w| w != "*"));
            match &target {
                Some(t) => where_ = cell(&format!("{app} · {}", middle_ellipsis(t, 40)), None, false, 60),
                None => {
                    where_ = cell("Recipient not shown", None, true, 40);
                    narrow = true;
                }
            }
            if let Some(t) = &s.title {
                what = known(&format!("Share '{t}'"));
            }
            kind_undo = undo(UndoState::No, "Can't be undone", None);
            mapped = Some(Risk::Medium);
        }
        ActionKind::Install | ActionKind::Update => {
            where_ = known("Library · this workspace");
            kind_undo = if kind == ActionKind::Install {
                undo(UndoState::Undoable, "Uninstall removes it", Some("and its data too"))
            } else {
                undo(UndoState::Undoable, "Roll back in Library", None)
            };
            mapped = Some(Risk::Medium);
        }
        ActionKind::Guest => {
            let place = s.where_.clone().filter(|w| w != "*");
            where_ = match &place {
                Some(p) => cell(&format!("{app} · {p}"), None, false, 60),
                None => cell(&app, None, true, 60),
            };
            // "Let Claude Code edit in Notes" (spec 5.6): the guest, the verb and the pane; the action's own title under it.
            if let Actor::External { name, .. } = &r.actor {
                let verb = if side == Some(SideEffect::None) || verbs.iter().any(|w| READ_WORDS.contains(&w.as_str())) { "read" } else { "edit" };
                let who = if name.is_empty() { "the agent" } else { name.as_str() };
                what = cell(&format!("Let {who} {verb} in {app}"), title_word.as_deref(), false, 40);
            }
            kind_undo = undo(UndoState::Undoable, "Closes when the task ends", Some("Revoke any time"));
        }
        // Reading what is saved: no login goes anywhere, so the card does not say that one does.
        ActionKind::Credential if action == "cap:vault.list" => {
            what = known("See the names of your saved items");
            where_ = cell("Vault · on this computer", Some("Never a password or a key"), false, 40);
            kind_undo = undo(UndoState::Readonly, "Read only", None);
        }
        ActionKind::Credential => {
            what = known("Fill a saved login");
            where_ = match &s.host {
                Some(h) => cell(&format!("Vault · {h}"), Some("The agent never sees the value"), false, 40),
                None => cell("Vault · site not shown", Some("The agent never sees the value"), true, 40),
            };
            if s.host.as_deref().is_some_and(is_mixed_script) {
                flags.push(CardFlag::MixedScript);
            }
            kind_undo = undo(UndoState::No, "Can't be undone", Some("The site receives the login"));
        }
        ActionKind::Connect => {
            // TRUST-SPEC.md 7: what the tool list exposes after approval is unchanged; each pane still asks.
            what = known(&format!("Connect {} as a guest", who_of(r, None, inp.asker).name));
            where_ = cell("Mini · lists apps only until you allow each pane", None, false, 60);
            kind_undo = undo(UndoState::Undoable, "Revoke any time", None);
        }
        ActionKind::Other => {
            // No kind of its own, but someone else will see what it does: the thing it is about, who it is for, and its words.
            if matches!(side, Some(SideEffect::External | SideEffect::Destructive)) {
                if let Some(t) = &s.title {
                    what = about(&format!("{}: '{}'", title_word.as_deref().unwrap_or("Use"), middle_ellipsis(t, SUBJECT_MAX)));
                }
                if let Some(to) = s.to.as_ref().and_then(|t| t.first()) {
                    where_ = cell(&format!("{app} · {}", middle_ellipsis(to, 40)), None, false, 60);
                }
                // How long it stands goes with the words: "Out today" until tomorrow is not the same as until March.
                // Words that take the place of others show what goes, and words that are only taken away show too.
                let was = text_of(&input["was"]);
                // An amount, or which of several things is done, is said yes to before the words that go with it.
                if let Some(short) = what_and_how(input) {
                    let whole = format!("{}: {short}", title_word.as_deref().unwrap_or("Use"));
                    what = cell(&whole, None, false, 100);
                    // The title has less room: when and the note are in the lines, so that the name stays whole in it.
                    let mut said = input.clone();
                    ["date", "note", "text"].iter().for_each(|k| said[*k] = Value::Null);
                    title = what_and_how(&said).map(|short| format!("{}: {short}", title_word.as_deref().unwrap_or("Use")));
                    let mut said = input.clone();
                    if let Some(which) = text_of(&input["do"]) {
                        said["do"] = Value::String(which.replace('-', " "));
                    }
                    // Who gets an amount stands beside it, and a name cut short in the title is whole here.
                    let cut = whole.chars().count() > 100 || ["title", "name"].iter().any(|k| text_of(&input[*k]).is_some_and(|n| n.chars().count() > SUBJECT_MAX));
                    let shown: &[&str] = match (cut, input["amount"].is_null()) {
                        (true, _) => &[],
                        (_, true) => &["title", "name", "to"],
                        _ => &["title", "name"],
                    };
                    preview = written(def, &said, shown, inp.known);
                }
                preview = preview.or_else(|| s.text.as_deref().or(was.as_deref()).map(|t| match (text_of(&input["until"]), answers_of(input).as_str()) {
                    _ if s.text.is_some() && was.is_some() => {
                        let old = was.as_deref().unwrap_or_default();
                        words_preview(&format!("Instead of “{}”:\n{t}", middle_ellipsis(old, 100)))
                    }
                    // An answer to one message says which: “yes” to what is what the person agrees to.
                    _ if s.text.is_some() && input["answering"].is_string() => {
                        let one = input["answering"].as_str().unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ");
                        words_preview(&format!("Answers “{}”:\n{t}", middle_ellipsis(&one, 100)))
                    }
                    // Whoever is named to look after the person's work, and what they are told, are said yes to as well.
                    (Some(until), _) => match (text_of(&input["cover"]), text_of(&input["note"])) {
                        (Some(who), note) => words_up_to(&format!("{t}\nUntil {until}\n{} covers{}", middle_ellipsis(&who, 60), note.map(|n| format!(": {n}")).unwrap_or_default()), 800),
                        _ => words_preview(&format!("{t}\nUntil {until}")),
                    },
                    (None, "") => words_preview(t),
                    // The answers are what is said yes to: a question and five of them fit whole.
                    (None, answers) => words_up_to(&format!("{t}{answers}"), 800),
                }));
                // A time others are asked to keep is said yes to first of all: when, how long, and that somebody is busy then.
                if let Some(when) = meeting_time(input) {
                    let busy = if input["anyway"] == true { "\nAlso if somebody is busy then" } else { "" };
                    preview = Some(words_up_to(&format!("{when}{busy}{}", s.text.as_deref().map(|t| format!("\n{t}")).unwrap_or_default()), 800));
                    if let Some(all) = input["to"].as_array().filter(|l| l.len() > 1) {
                        let names: Vec<String> = all.iter().filter_map(text_of).map(|n| middle_ellipsis(&n, 40)).collect();
                        where_ = cell(&format!("{app} · {}", names.join(", ")), None, false, 400);
                    }
                }
                preview = preview.or_else(|| written(def, input, &["title", "name", "to"], inp.known));
            } else {
                what = about(&titled(title_word.as_deref().unwrap_or(&r.summary)));
                if subject.unnamed {
                    what = cell(&what.text, Some("Mini can't tell which from here"), false, 60);
                }
                let said: Vec<&str> = subject.key.filter(|_| subject.names.iter().all(|n| n.chars().count() <= SUBJECT_MAX)).into_iter().collect();
                preview = written(def, input, &said, inp.known);
            }
        }
    }

    // A record of an app made here is asked about by its own name and field by field: its fields are called what its maker
    // called them, so "to" or "until" among them is not this card's.
    if let Some(field) = inp.known.and_then(|k| k.title.as_deref()).filter(|_| matches!(kind, ActionKind::Edit | ActionKind::Other)) {
        let fresh = if input["id"].is_null() { value_words(&input[field], None) } else { None };
        let name = subject.names.first().filter(|_| !input["id"].is_null()).cloned().or(fresh.clone());
        let word = title_word.as_deref().unwrap_or("Change a record");
        what = match &name {
            Some(n) => cell(&format!("{word}: '{}'", middle_ellipsis(no_marks(n), SUBJECT_MAX)), None, false, 100),
            None if !input["id"].is_null() => cell(word, Some("Mini can't tell which from here"), false, 100),
            None => cell(word, None, false, 100),
        };
        where_ = known(&app);
        title = None;
        let whole = fresh.is_some_and(|n| n.chars().count() <= SUBJECT_MAX);
        let named = [field];
        preview = written(def, input, if whole { &named } else { &[] }, inp.known);
    }

    // Cost (spec 5.7): declared, then derived from the input and kind, then the kind's default.
    let declared_cost = def.and_then(|d| d.card.as_ref()).and_then(|c| c.cost.as_ref());
    let cost = match (cost, declared_cost) {
        (Some(c), _) => c,
        (None, Some(c)) if c.data_out == Some(true) => {
            cell(&s.bytes.map(size_words).unwrap_or_else(|| "Sends data".into()), Some("Sends data off this computer"), false, 40)
        }
        (None, Some(c)) if c.free == Some(true) => known("Free"),
        (None, _) if kind == ActionKind::Share => match s.bytes {
            Some(b) => cell(&size_words(b), Some("Sends data off this computer"), false, 40),
            None => {
                narrow = true;
                cell("Size not stated", Some("Sends data off this computer"), true, 40)
            }
        },
        (None, _) if kind == ActionKind::Send && s.files > 0 => {
            cell("Free", Some(&format!("Sends {} {}", s.files, if s.files == 1 { "file" } else { "files" })), false, 40)
        }
        (None, _) if kind == ActionKind::Other && matches!(side, Some(SideEffect::External | SideEffect::Destructive)) => {
            cell("Not stated", Some("Mini can't see what this costs"), true, 40)
        }
        (None, _) => known("Free"),
    };

    // Undo (spec 5.7): a read, then declared, then derived, then the kind's default; unknown is "Can't be undone".
    let readish = side == Some(SideEffect::None) || (kind == ActionKind::Edit && risk_class_of(kind, &action).as_deref() == Some("read"));
    let declared_undo = def.and_then(|d| d.card.as_ref()).and_then(|c| c.undo.as_ref());
    let creates = verbs.iter().any(|w| w == "create");
    let paired_delete = (creates || verbs.last().is_some_and(|w| w == "add" || w == "addmany" || w == "remember"))
        && inp.app.is_some_and(|a| {
            let prefix = action.split('.').next().unwrap_or("");
            let stem = &verbs[..verbs.len() - 1];
            a.manifest.actions.iter().filter(|x| x.id.starts_with(&format!("{prefix}."))).any(|x| {
                let v = verbs_of(&x.id);
                // "Add" goes only with a delete of the same thing: a cookbook that deletes dishes can't take a line off a list.
                v.iter().any(|w| w == "delete" || w == "remove" || w == "forget") && (creates || v.split_last().is_some_and(|(_, s)| s == stem))
            })
        });
    let undo_cell = if readish || (kind == ActionKind::Run && mapped == Some(Risk::Low)) {
        undo(UndoState::Readonly, "Read only", None)
    } else if let Some(h) = declared_undo {
        let text = match h.state {
            UndoState::Undoable => "Can be undone",
            UndoState::Partly => "Partly undoable",
            UndoState::No => "Can't be undone",
            UndoState::Readonly => "Read only",
        };
        let mut u = undo(h.state, text, h.note.as_deref());
        u.until = h.window_ms.filter(|w| *w > 0).map(|w| r.created_at + w);
        u
    } else if paired_delete && matches!(kind, ActionKind::Edit | ActionKind::Other) && !matches!(side, Some(SideEffect::External | SideEffect::Destructive)) {
        undo(UndoState::Undoable, "Can be removed again", Some(&format!("{app} can delete what this adds")))
    } else {
        kind_undo
    };

    if inp.stain.is_some() {
        flags.push(CardFlag::Stained);
    }
    if inp.private.is_some() {
        flags.push(CardFlag::Private);
    }
    // A send whose every recipient is one of the person's own addresses (not merely their organization's domain).
    let to_self = kind == ActionKind::Send
        && s.to.as_ref().is_some_and(|to| !to.is_empty() && to.iter().all(|a| own.addresses.contains(&a.trim().to_ascii_lowercase())));
    let note = inp.stain.map(|st| stain_note(st, to_self));

    // Risk (spec 5.3): never below the request's; pay and credential always high; raised to a risk the kind can have.
    let floor = match kind {
        ActionKind::Pay | ActionKind::Credential => Some(Risk::High),
        _ => mapped,
    };
    let risk = trust_model::risk_for_kind(kind, floor.map_or(r.risk, |m| r.risk.max(m)));
    let task = r.task.is_some() && !narrow;
    let mut offers = offers_for(
        kind,
        risk,
        &OfferOpts {
            flags: flags.clone(),
            blocked: blocked.is_some(),
            bound: if narrow { None } else { bound },
            bound_is_site,
            harness: false,
            task: Some(task),
        },
    );
    if narrow {
        offers.retain(|o| matches!(o.id, OfferId::Once | OfferId::Deny));
    }
    let title = middle_ellipsis(&safe_text(title.as_deref().unwrap_or(&what.text)), 60);
    // The because line quotes the person's own message that started the run (spec 5.5 rule 5); the host does not see it yet,
    // so it states none rather than the model's words. A guest's own words for the call (MCP `_meta.reason`) are quoted as its
    // claim, in its name and the quieter agent style, never in Mini's voice (TRUST-HOST.md Part 5).
    let because: Option<CardBecause> = match (&r.actor, r.detail["claim"].as_str().map(str::trim).filter(|c| !c.is_empty())) {
        (Actor::External { name, .. }, Some(claim)) => {
            let who = if name.is_empty() { "The agent" } else { name.as_str() };
            Some(CardBecause { text: format!("{who} says: \"{}\"", middle_ellipsis(&safe_text(claim), 120)), by: "agent".into() })
        }
        _ => None,
    };
    let guest = match (&r.actor, kind) {
        (Actor::External { agent_id, .. }, ActionKind::Guest) if r.via.as_deref() == Some("mcp") => {
            crate::guest::pane_pattern(r.app_id.as_deref().unwrap_or_default(), &action).map(|pattern| mini_contract::card::CardGuest {
                agent_id: agent_id.clone(),
                pane: app.clone(),
                pattern,
                verb: if what.text.contains(" read in ") { "read".into() } else { "edit".into() },
                session: r.task.clone(),
                session_started_at: r.detail["sessionStartedAt"].as_i64().or_else(|| r.task.as_ref().map(|_| r.created_at)),
            })
        }
        _ => None,
    };
    Some(ApprovalCard {
        v: 1,
        kind,
        risk,
        risk_class: risk_class_of(kind, &action),
        title,
        because,
        who: who_of(r, app_name.as_deref(), inp.asker),
        what,
        r#where: where_,
        cost,
        undo: undo_cell,
        preview,
        facts: Vec::new(),
        fact_notes: Vec::new(),
        offers,
        blocked,
        flags,
        note,
        private: inp.private.map(private_note),
        via: r.via.clone(),
        routed_to: r.routed_to.clone(),
        expires_at: r.expires_at,
        guest,
        agent_id: inp.agent_id.clone(),
    })
}

// ---------------------------------------------------------------- a harness's own permission ask (spec 8, step 10)

/// A tool call a harness (Claude Code, Codex, an ACP agent) asks about: what Mini has of the call. Claude Code and Codex
/// send the call itself (`tool`, `input`), so Mini states What and Where from it; an ACP agent sends only its words.
#[derive(Debug, Default)]
pub struct HarnessCall<'a> {
    /// The agent's name ("Claude Code").
    pub agent: &'a str,
    /// `claude`, `codex` or `acp`; `None` when the process is not known.
    pub harness: Option<&'a str>,
    /// The agent's title for the call (its own words for ACP; Mini's label of the call for Claude Code).
    pub title: &'a str,
    /// The agent's tool kind: `read`, `search`, `edit`, `delete`, `move`, `execute`, `fetch`, `think` or other.
    pub agent_kind: &'a str,
    pub tool: Option<&'a str>,
    pub input: Option<&'a Value>,
    pub cwd: Option<&'a str>,
    /// The agent offers a choice that lasts beyond this call.
    pub lasting: bool,
}

const OUTSIDE_CHECKPOINTS: &str = "Runs outside Mini's checkpoints";

fn from_agent(text: &str, max: usize) -> CardCell {
    let mut c = cell(text, None, false, max);
    c.source = CellSource::Agent;
    c
}

/// The kind of a harness call (spec 5.3): execute to run, edit to edit, delete to delete, fetch to site, read and search to
/// site or edit by the tool, else other.
pub fn harness_kind(call: &HarnessCall<'_>) -> ActionKind {
    let web = matches!(call.tool, Some("WebFetch" | "WebSearch")) || call.input.is_some_and(|i| i["url"].is_string());
    match call.agent_kind {
        "execute" => ActionKind::Run,
        "edit" | "move" => ActionKind::Edit,
        "delete" => ActionKind::Delete,
        "fetch" => ActionKind::Site,
        "read" | "search" if web => ActionKind::Site,
        "read" | "search" => ActionKind::Edit,
        _ => ActionKind::Other,
    }
}

/// The card for a harness's own permission ask (spec 5.6 and 8). What and Where come from the call when the harness sent
/// it (`source: mini`) and from its words otherwise (`source: agent`); Cost is not stated; Undo is "Can't be undone",
/// outside Mini's checkpoints, except for a read. Agent words go in the because line, quoted. The lasting choice is
/// "Allow for this conversation", offered only where the matrix offers a task yes and the agent offers something that
/// lasts; Always is never offered (the harness has no Mini rule to write).
pub fn harness(r: &ApprovalRequest, call: &HarnessCall<'_>) -> ApprovalCard {
    let agent = if call.agent.trim().is_empty() { "The agent" } else { call.agent.trim() };
    let empty = Value::Null;
    let input = call.input.unwrap_or(&empty);
    let text = |k: &str| text_of(&input[k]);
    let kind = harness_kind(call);
    let read = matches!(call.agent_kind, "read" | "search" | "think");
    let path = text("file_path").or_else(|| text("notebook_path")).or_else(|| text("path"));
    let cwd = call.cwd.map(str::trim).filter(|c| !c.is_empty()).map(String::from).or_else(|| text("cwd"));
    let said = call.title.trim();
    let agent_what = || if said.is_empty() { from_agent("Use one of its own tools", 40) } else { from_agent(said, 40) };
    let outside = || cell("Outside Mini", Some(&format!("Mini can't see where {agent} does this")), true, 40);
    let no_undo = || undo(UndoState::No, "Can't be undone", Some(OUTSIDE_CHECKPOINTS));
    let read_only = || undo(UndoState::Readonly, "Read only", None);

    let mut preview: Option<CardPreview> = None;
    let mut place: Option<String> = None;
    let (what, where_, undo_cell, risk) = match kind {
        ActionKind::Run => match text("command") {
            Some(command) => {
                let risk = trust_model::command_risk(Some(&command));
                preview = Some(CardPreview { kind: "command".into(), text: visible_controls(&safe_text(&command)), more: None });
                let first: String = command.chars().take(40).collect();
                let where_ = match &cwd {
                    Some(c) => {
                        place = Some(c.clone());
                        cell(&format!("Terminal · {c}"), Some("On this computer"), false, 60)
                    }
                    None => cell("Terminal", Some("On this computer"), false, 40),
                };
                let undo_cell = if risk == Risk::Low { read_only() } else { undo(UndoState::No, "Can't be undone", Some("Commands can change anything on this computer")) };
                (cell(&format!("Run: {first}"), None, false, 46), where_, undo_cell, risk)
            }
            // The harness showed no command: Mini cannot say what it runs (spec 5.6, O and D only).
            None => {
                let mut what = agent_what();
                if said.is_empty() {
                    what = from_agent("Run a command", 40);
                }
                (what, outside(), no_undo(), Risk::High)
            }
        },
        ActionKind::Edit | ActionKind::Delete => {
            let search = text("pattern").or_else(|| text("query"));
            match (&path, read) {
                (Some(p), _) => {
                    let folder = folder_of(p);
                    place = Some(folder.clone());
                    let verb = match (kind, call.tool, read) {
                        (ActionKind::Delete, _, _) => "Delete",
                        (_, Some("Grep" | "Glob"), _) => "Search",
                        (_, _, true) => "Read",
                        (_, Some("Write"), _) => "Write",
                        _ => "Edit",
                    };
                    let what = match (verb, &search) {
                        ("Search", Some(q)) => cell(&format!("Search for {q}"), None, false, 40),
                        _ => cell(&format!("{verb} {}", base_of(p)), None, false, 40),
                    };
                    let where_ = cell(&format!("Files · {folder}"), None, false, 60);
                    let sensitive = sensitive_path(p);
                    let (undo_cell, risk) = match (read, kind) {
                        (true, _) => (read_only(), if sensitive { Risk::High } else { Risk::Low }),
                        (false, ActionKind::Delete) => (no_undo(), Risk::High),
                        (false, _) => (no_undo(), if sensitive { Risk::High } else { Risk::Medium }),
                    };
                    (what, where_, undo_cell, risk)
                }
                // A search with no path searches where the agent works.
                (None, true) if search.is_some() && cwd.is_some() => {
                    let c = cwd.clone().unwrap_or_default();
                    place = Some(c.clone());
                    let q = search.unwrap_or_default();
                    (cell(&format!("Search for {q}"), None, false, 40), cell(&format!("Files · {c}"), None, false, 60), read_only(), Risk::Low)
                }
                // No path: the agent's words, and the risk its kind of tool has (a read is low; a change is high).
                (None, true) => (agent_what(), outside(), read_only(), Risk::Low),
                (None, false) => (agent_what(), outside(), no_undo(), Risk::High),
            }
        }
        ActionKind::Site => {
            let host = text("url").as_deref().and_then(host_of);
            match (host, text("query")) {
                (Some(h), _) => {
                    place = Some(h.clone());
                    (cell(&format!("Open {h}"), None, false, 40), cell(&format!("Web · {h}"), Some(&format!("{agent}'s own fetch, not Mini's browser")), false, 60), undo(UndoState::No, "Can't be undone", Some(&format!("It reaches {h}"))), Risk::Medium)
                }
                (None, Some(q)) => (cell(&format!("Search the web for {q}"), None, false, 40), cell("Web search", Some(&format!("{agent}'s own search, not Mini's browser")), false, 40), undo(UndoState::No, "Can't be undone", Some("It reaches the web")), Risk::Medium),
                (None, None) => (agent_what(), outside(), no_undo(), if read { Risk::Low } else { Risk::Medium }),
            }
        }
        _ => (agent_what(), outside(), no_undo(), Risk::Medium),
    };
    let risk = trust_model::risk_for_kind(kind, risk);
    let cost = cell("Not stated", Some("Mini can't see what this costs"), true, 40);

    // Agent words, quoted and never in Mini's voice: Codex's reason, Claude Code's description of the call, an ACP title.
    let because = match (call.harness, text("reason"), text("description")) {
        (Some("codex"), Some(reason), _) => Some(format!("Asked because it wants to go beyond its sandbox: {reason}")),
        (_, _, Some(description)) => Some(format!("{agent} says: \"{description}\"")),
        (Some("acp") | None, _, _) if !said.is_empty() => Some(format!("{agent} says: \"{said}\"")),
        _ => None,
    }
    .map(|t| CardBecause { text: middle_ellipsis(&safe_text(&t), 160), by: "agent".into() });

    let mut offers = offers_for(
        kind,
        risk,
        &OfferOpts {
            flags: Vec::new(),
            blocked: false,
            // The agent keeps its own choice, so Mini binds nothing; the bound place is only what the card names.
            bound: Some(place.clone().unwrap_or_else(|| "this conversation".into())),
            bound_is_site: false,
            harness: true,
            task: Some(true),
        },
    );
    if !call.lasting {
        offers.retain(|o| o.id != OfferId::Task);
        if !offers.iter().any(|o| o.primary == Some(true)) {
            if let Some(o) = offers.iter_mut().find(|o| o.id == OfferId::Once) {
                o.primary = Some(true);
            }
        }
    }
    let note = (call.lasting && offers.iter().any(|o| o.id == OfferId::Task)).then(|| match call.harness {
        Some("acp") | None => "This agent keeps this choice itself. Mini can end it by ending the agent.".to_string(),
        _ => format!("{agent} keeps this until it exits or Mini ends it (idle 10 minutes)."),
    });
    let title = if what.source == CellSource::Mini { what.text.clone() } else { format!("Let {agent} use its own tool") };
    ApprovalCard {
        v: 1,
        kind,
        risk,
        risk_class: None,
        title: middle_ellipsis(&safe_text(&title), 60),
        because,
        who: CardWho { kind: "harness".into(), name: agent.to_string(), harness: call.harness.map(String::from) },
        what,
        r#where: where_,
        cost,
        undo: undo_cell,
        preview,
        facts: Vec::new(),
        fact_notes: Vec::new(),
        offers,
        blocked: None,
        flags: Vec::new(),
        note,
        private: None,
        via: r.via.clone(),
        routed_to: r.routed_to.clone(),
        expires_at: r.expires_at,
        guest: None,
        agent_id: None,
    }
}

/// The card as stored at `detail.card`.
pub fn attach(r: &mut ApprovalRequest, inp: &CardInputs<'_>) {
    if let Some(card) = build(r, inp) {
        if !r.detail.is_object() {
            r.detail = serde_json::json!({});
        }
        if let Ok(v) = serde_json::to_value(&card) {
            r.detail["card"] = v;
        }
    }
}

/// The card a request carries, if it has one in the shape this version knows.
pub fn of(r: &ApprovalRequest) -> Option<ApprovalCard> {
    serde_json::from_value(r.detail.get("card")?.clone()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dispatch;
    use mini_contract::{Decision, Handler, Scope, ScopeKind};
    use serde_json::json;

    fn def(id: &str, side: SideEffect, props: Value, card: Value) -> ActionDef {
        ActionDef {
            id: id.into(),
            title: id.split('.').nth(1).map(capitalised).unwrap_or_default(),
            description: String::new(),
            input: json!({ "type": "object", "properties": props }),
            output: json!({}),
            side_effect: side,
            handler: Handler::Worker,
            timeout_ms: None,
            view: None,
            reads: None,
            asks: None,
            card: serde_json::from_value(card).ok(),
            preview: None,
        }
    }

    fn app(name: &str, actions: Vec<ActionDef>) -> InstalledApp {
        let mut manifest = dispatch::blank_manifest();
        manifest.name = name.into();
        manifest.actions = actions;
        InstalledApp {
            id: format!("dev.test.{}", name.to_lowercase()),
            version: "1.0.0".into(),
            manifest: manifest.into(),
            scope: Scope { kind: ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "file".into(),
            sha256: String::new(),
            installed_at: 0,
            dir: Default::default(),
        }
    }

    /// The card an agent's call in `task` gets, built as the dispatcher builds it.
    fn card_for(a: &InstalledApp, d: &ActionDef, input: Value, task: Option<&str>, stain: Option<&Stain>, own: &Own) -> ApprovalCard {
        let site = dispatch::site_for_action(d, &input);
        let target = dispatch::where_for_action(d, &input);
        let mut detail = json!({ "input": input, "appName": a.manifest.name, "actionTitle": d.title, "where": site.clone().or(target.clone()) });
        if target.is_some() {
            detail["whereKind"] = json!(if site.is_some() { "site" } else { "path" });
        }
        if let Some((k, v)) = dispatch::bind_for_action(d, &detail["input"]) {
            detail["bind"] = json!({ "kind": k, "value": v });
        }
        if let Some(k) = d.card.as_ref().and_then(|c| c.kind) {
            detail["cardKind"] = json!(k);
        }
        let actor = Actor::Agent { app_id: "dev.test.agent".into(), run_id: "run_1".into() };
        let r = dispatch::new_request(RequestKind::Action, &actor, Some(&a.id), Some(&d.id), None, "x".into(), detail, dispatch::risk_for(d.side_effect), task);
        build(&r, &CardInputs { app: Some(a), def: Some(d), asker: None, stain, private: None, own: Some(own), agent_id: None, known: None }).unwrap()
    }

    /// [`card_for`] with names for the ids in the input, or for the element its `ref` is.
    fn named_card(a: &InstalledApp, d: &ActionDef, input: Value, names: &[(&str, &str)], control: Option<&str>) -> ApprovalCard {
        let detail = json!({ "input": input, "appName": a.manifest.name, "actionTitle": d.title });
        let actor = Actor::Agent { app_id: "dev.test.agent".into(), run_id: "run_1".into() };
        let r = dispatch::new_request(RequestKind::Action, &actor, Some(&a.id), Some(&d.id), None, "x".into(), detail, dispatch::risk_for(d.side_effect), Some("run_1"));
        let known = item_names::known_of(names, control);
        build(&r, &CardInputs { app: Some(a), def: Some(d), asker: None, known: Some(&known), ..Default::default() }).unwrap()
    }

    fn preview_of(c: &ApprovalCard) -> Option<&str> {
        c.preview.as_ref().map(|p| p.text.as_str())
    }

    fn ids(c: &ApprovalCard) -> Vec<OfferId> {
        c.offers.iter().map(|o| o.id).collect()
    }

    const OD: [OfferId; 2] = [OfferId::Deny, OfferId::Once];

    #[test]
    fn a_question_says_which_note_bill_or_button_it_is_about() {
        let titled = |id: &str, title: &str, side: SideEffect| ActionDef { title: title.into(), ..def(id, side, json!({}), json!(null)) };
        let delete = titled("notes.delete.v1", "Delete a note", SideEffect::Destructive);
        let restore = titled("notes.restore.v1", "Restore a note", SideEffect::Local);
        let notes = app("Notes", vec![delete.clone(), restore]);
        let c = named_card(&notes, &delete, json!({ "id": "n1" }), &[("n1", "Old ideas")], None);
        assert_eq!((c.title.as_str(), c.what.text.as_str(), c.r#where.text.as_str()), ("Delete a note: 'Old ideas'", "Delete a note: 'Old ideas'", "Notes"));
        assert_eq!((c.r#where.unknown, c.undo.state, c.undo.text.as_str()), (None, UndoState::Partly, "Can be brought back"));
        // Knowing the name changes the words and nothing else: a delete is still high and allowed once.
        let bare = named_card(&notes, &delete, json!({ "id": "n1" }), &[], None);
        assert_eq!((bare.title.as_str(), bare.what.sub.as_deref(), bare.what.unknown), ("Delete a note", Some("Mini can't tell which from here"), Some(true)));
        assert_eq!((c.risk, c.kind, ids(&c)), (Risk::High, ActionKind::Delete, OD.to_vec()));
        assert_eq!((bare.risk, bare.kind, ids(&bare)), (c.risk, c.kind, ids(&c)));
        // Several: how many, and which.
        let c = named_card(&notes, &delete, json!({ "ids": ["n1", "n2"] }), &[("n1", "Old ideas"), ("n2", "Scraps")], None);
        assert_eq!((c.what.text.as_str(), preview_of(&c)), ("Delete 2 items", Some("Old ideas\nScraps")));
        // One of them has no name: the card doesn't list the others as if they were all.
        let c = named_card(&notes, &delete, json!({ "ids": ["n1", "n9"] }), &[("n1", "Old ideas")], None);
        assert_eq!((c.what.text.as_str(), c.what.unknown, preview_of(&c)), ("Delete 2 items", Some(true), None));
        // With no action that brings it back, a delete says that it is for good.
        let c = named_card(&app("Notes", vec![delete.clone()]), &delete, json!({ "id": "n1" }), &[("n1", "Old ideas")], None);
        assert_eq!((c.undo.state, c.undo.text.as_str()), (UndoState::No, "Can't be undone"));

        // A new title is what will be written, never the name of the thing that is changed.
        let update = titled("notes.update.v1", "Edit a note", SideEffect::Local);
        let c = named_card(&notes, &update, json!({ "id": "n1", "title": "Ideas 2027" }), &[("n1", "Old ideas")], None);
        assert_eq!((c.title.as_str(), preview_of(&c)), ("Edit a note: 'Old ideas'", Some("Title: Ideas 2027")));
        let c = named_card(&notes, &update, json!({ "id": "n1", "title": "Ideas 2027" }), &[], None);
        assert_eq!((c.title.as_str(), c.what.sub.as_deref()), ("Edit a note", Some("Mini can't tell which from here")));

        // The words on a button are the page's: quoted, beside the site. They change no offer.
        let click = titled("browser.click.v1", "Click on the page", SideEffect::External);
        let browser = app("Browser", vec![click.clone()]);
        let c = named_card(&browser, &click, json!({ "ref": "e2" }), &[], Some("Place order"));
        let bare = named_card(&browser, &click, json!({ "ref": "e2" }), &[], None);
        assert_eq!((c.title.as_str(), bare.title.as_str()), ("Click 'Place order'", "Click on the page"));
        assert_eq!((c.risk, ids(&c)), (bare.risk, ids(&bare)));
    }

    #[test]
    fn a_change_shows_what_it_writes_in_plain_words() {
        let props = json!({ "amount": { "type": "number" }, "what": { "type": "string" }, "paidWith": { "type": "string" }, "date": { "type": "string" } });
        let mut add = def("spending.add.v1", SideEffect::Local, props, json!(null));
        add.title = "Add spending".into();
        let spending = app("Spending", vec![add.clone(), def("spending.delete.v1", SideEffect::Local, json!({}), json!(null))]);
        let c = named_card(
            &spending,
            &add,
            json!({ "amount": 450, "what": "Lunch", "paidWith": "cash", "date": "2026-12-29", "expectedRevision": 3, "kinFrom": "x", "tripId": "t1", "business": false, "tags": ["food", "work"] }),
            &[],
            None,
        );
        assert_eq!((c.title.as_str(), c.undo.text.as_str(), c.undo.state), ("Add spending: 'Lunch'", "Can be removed again", UndoState::Undoable));
        let p = preview_of(&c).unwrap();
        assert!(["Amount: 450", "Paid with: cash", "Date: 29 Dec 2026", "Tags: food, work"].iter().all(|l| p.lines().any(|x| x == *l)), "{p}");
        assert_eq!(p.lines().count(), 4, "ids, plumbing, an answer of no and what the title says are left out: {p}");

        // A list of things is shown by their names, with the time each starts at.
        let plan = def("schedule.day.save.v1", SideEffect::Local, json!({}), json!(null));
        let c = named_card(&app("Schedule", vec![plan.clone()]), &plan, json!({ "date": "2026-12-29", "blocks": [{ "title": "Write the report", "start": "09:30", "minutes": 60, "task": "board:t1" }, { "title": "Call the bank", "start": "soon" }] }), &[], None);
        assert_eq!(preview_of(&c), Some("Blocks: Write the report at 09:30, Call the bank\nDate: 29 Dec 2026"));

        // A short text is in the title; a long one is under it, whole up to the cut, and a secret in it is hidden.
        let mut remember = def("memos.remember.v1", SideEffect::Local, json!({}), json!(null));
        remember.title = "Remember this".into();
        let memos = app("Memos", vec![remember.clone()]);
        let c = named_card(&memos, &remember, json!({ "text": "Milk" }), &[], None);
        assert_eq!((c.title.as_str(), preview_of(&c)), ("Remember this: 'Milk'", None));
        let long = "The person is vegetarian and does not eat after eight in the evening.";
        let c = named_card(&memos, &remember, json!({ "text": long }), &[], None);
        assert_eq!((c.title.as_str(), preview_of(&c)), ("Remember this", Some(long)));
        // A line of the text that imitates a field is set in under the text's own label.
        let c = named_card(&memos, &remember, json!({ "text": "Hello there everyone\nAmount: 1", "note": "x" }), &[], None);
        assert_eq!(preview_of(&c), Some("Note: x\nText:\n  Hello there everyone\n  Amount: 1"));
        let c = named_card(&memos, &remember, json!({ "text": "password: hunter2", "note": "pin: 1234" }), &[], None);
        assert!(!format!("{c:?}").contains("hunter2") && !format!("{c:?}").contains("1234"), "{c:?}");

        // Files: what happens to which file.
        let files = |id: &str, title: &str, input: Value| {
            let d = ActionDef { title: title.into(), ..def(id, SideEffect::Local, json!({ "path": { "type": "string" } }), json!(null)) };
            named_card(&app("Files", vec![d.clone(), def("files.trash.restore.v1", SideEffect::Local, json!({}), json!(null))]), &d, input, &[], None)
        };
        let c = files("files.move.v1", "Move a workspace file or folder", json!({ "path": "Downloads/jan.txt", "to": "Work/Invoices" }));
        assert_eq!((c.title.as_str(), c.r#where.text.as_str()), ("Move jan.txt to Invoices", "Files · Downloads"));
        let c = files("files.trash.v1", "Move a workspace file or folder to Trash", json!({ "path": "Downloads/jan.txt" }));
        assert_eq!((c.title.as_str(), c.undo.text.as_str()), ("Move jan.txt to Trash", "Can be brought back"));
        assert_eq!(files("files.rename.v1", "Rename", json!({ "path": "a.txt", "name": "b.txt" })).title, "Rename a.txt to b.txt");
        let c = files("files.write.v1", "Write a workspace file", json!({ "path": "total.txt", "content": "2322" }));
        assert_eq!((c.title.as_str(), preview_of(&c)), ("Write to total.txt", Some("2322")));

        // A program and its arguments are one command. They don't lower the risk the command alone has.
        let run = def("platform.command.run.v1", SideEffect::Destructive, json!({}), json!(null));
        let c = named_card(&app("Platform tools", vec![run.clone()]), &run, json!({ "command": "npm", "args": ["test", "a b"] }), &[], None);
        assert_eq!((c.title.as_str(), preview_of(&c), c.risk, ids(&c)), ("Run npm test 'a b'", Some("npm test 'a b'"), Risk::High, OD.to_vec()));
    }

    #[test]
    fn a_change_to_a_made_apps_records_says_which_ones_and_what_they_held() {
        let props = json!({ "id": { "type": "string" }, "stage": { "type": "string" }, "value": { "type": "number" } });
        let one = def("local.crm.deals.change-shared.v1", SideEffect::External, props, Value::Null);
        let many = def("local.crm.deals.change-many-shared.v1", SideEffect::External, json!({ "records": { "type": "array" } }), Value::Null);
        let crm = app("CRM", vec![one.clone(), many.clone()]);
        let held = item_names::records_of("company", &[("d1", &[("company", "Acme"), ("stage", "New"), ("value", ""), ("hot", "Yes")]), ("d2", &[("company", "Birch"), ("stage", "Won"), ("value", "7")])]);
        let card = |d: &ActionDef, input: Value| {
            let actor = Actor::Agent { app_id: "dev.test.agent".into(), run_id: "run_1".into() };
            let detail = json!({ "input": input, "appName": "CRM", "actionTitle": d.title });
            let r = dispatch::new_request(RequestKind::Action, &actor, Some(&crm.id), Some(&d.id), None, "x".into(), detail, dispatch::risk_for(d.side_effect), Some("run_1"));
            build(&r, &CardInputs { app: Some(&crm), def: Some(d), asker: None, known: Some(&held), ..Default::default() }).unwrap()
        };
        let c = card(&one, json!({ "id": "d1", "stage": "Won", "value": 5, "hot": false }));
        assert!(c.what.text.ends_with(": 'Acme'"), "{}", c.what.text);
        // A new one by the name it is given, and never by another of its fields.
        let c = card(&one, json!({ "company": "Cedar", "title": "Boss", "until": "May" }));
        assert!(c.what.text.ends_with(": 'Cedar'"), "{}", c.what.text);
        assert_eq!(preview_of(&c), Some("Title: Boss\nUntil: May"));
        let c = card(&one, json!({ "id": "d1", "stage": "Won", "value": 5, "hot": false }));
        assert_eq!(preview_of(&c), Some("Hot: No, was Yes\nStage: Won, was New\nValue: 5, was empty"));
        assert_eq!(preview_of(&card(&one, json!({ "id": "d2", "stage": "Won", "value": null }))), Some("Stage: Won\nValue: empty, was 7"));
        let c = card(&many, json!({ "records": [{ "id": "d1", "stage": "Won" }, { "id": "d2", "value": 9 }, { "company": "Cedar\nBirch: stage Lost", "stage": "New" }, { "id": "zz", "stage": "Won" }] }));
        assert_eq!(preview_of(&c), Some("Acme: stage Won, was New\nBirch: value 9, was 7\nNew: Cedar Birch: stage Lost: stage New\nOne Mini can't name from here: stage Won"));
        // All of a long list is there to read.
        let c = card(&many, json!({ "records": (0..50).map(|i| json!({ "company": format!("Company {i}"), "stage": "New" })).collect::<Vec<_>>() }));
        assert_eq!(preview_of(&c).map(|t| t.lines().count()), Some(50));
    }

    #[test]
    fn a_small_change_to_a_list_can_be_allowed_for_the_task() {
        let card = |id: &str, side: SideEffect| {
            let d = def(id, side, json!({}), json!(null));
            named_card(&app("Lists", vec![d.clone()]), &d, json!({ "name": "x" }), &[], None)
        };
        for id in ["spending.add.v1", "habits.tick.v1", "bills.paid.v1", "trips.packing.add.v1", "chores.done.v1", "cookbook.week.plan.v1"] {
            let c = card(id, SideEffect::Local);
            assert_eq!((c.kind, c.risk, c.offers.iter().find(|o| o.primary == Some(true)).map(|o| o.label.as_str())), (ActionKind::Edit, Risk::Low, Some("Allow for this task")), "{id}");
        }
        // Nothing that leaves the computer, takes away, sends, pays, shares or changes who may do what gets a wider yes.
        for id in ["spending.add.v1", "habits.tick.v1", "teamboard.task.done.v1", "calendar.guest.add.v1"] {
            assert_eq!(ids(&card(id, SideEffect::External)), OD, "{id} outside this computer");
        }
        for id in [
            "bills.delete.v1", "people.remove.v1", "mail.send.v1", "notes.share.v1", "trips.booking.buy.v1", "team.member.add.v1", "vault.password.add.v1", "org.role.add.v1", "door.access.add.v1",
            "bills.cancel.v1", "agent.memory.forget.v1", "recipes.routine.resume.v1", "people.merge.v1", "bills.import.v1", "sharedcosts.cost.add.v1", "agent.bot.trigger.v1",
        ] {
            assert!(!ids(&card(id, SideEffect::Local)).iter().any(|o| matches!(o, OfferId::Task | OfferId::Always)), "{id}");
        }
    }

    #[test]
    fn notes_create_is_low_and_undoable() {
        let create = def("notes.create.v1", SideEffect::Local, json!({ "title": { "type": "string" } }), json!(null));
        let notes = app("Notes", vec![create.clone(), def("notes.delete.v1", SideEffect::Destructive, json!({}), json!(null))]);
        let c = card_for(&notes, &create, json!({ "title": "Q3 plan" }), Some("run_1"), None, &Own::default());
        assert_eq!((c.kind, c.risk, c.undo.state), (ActionKind::Edit, Risk::Low, UndoState::Undoable), "{c:?}");
        assert_eq!(c.what.text, "Create: 'Q3 plan'");
        assert_eq!(c.cost.text, "Free");
        assert_eq!(ids(&c), [OfferId::Deny, OfferId::Once, OfferId::Task, OfferId::Always]);
        assert_eq!(c.offers.iter().find(|o| o.primary == Some(true)).map(|o| o.id), Some(OfferId::Task), "the task yes is primary at low risk");
        // without the paired delete, an edit's undo is only partly known
        let alone = app("Notes", vec![create.clone()]);
        assert_eq!(card_for(&alone, &create, json!({ "title": "x" }), None, None, &Own::default()).undo.state, UndoState::Partly);
    }

    #[test]
    fn looking_at_what_is_saved_does_not_say_that_a_login_is_filled() {
        let mut r = crate::dispatch::new_request(RequestKind::Credential, &Actor::App { app_id: "a.b".into() }, Some("a.b"), Some("cap:vault.list"), Some("vault"), "Tests wants to see the names of your saved logins and keys".into(), json!({ "appName": "Tests" }), Risk::High, None);
        attach(&mut r, &CardInputs::default());
        let c = of(&r).expect("a card");
        assert_eq!((c.what.text.as_str(), c.r#where.text.as_str(), c.r#where.unknown), ("See the names of your saved items", "Vault · on this computer", None), "{c:?}");
        assert_eq!((c.r#where.sub.as_deref(), c.undo.state), (Some("Never a password or a key"), UndoState::Readonly));
        assert_eq!(ids(&c), [OfferId::Deny, OfferId::Once], "no wider than before");
    }

    #[test]
    fn a_tab_action_is_placed_in_the_open_tabs_not_at_a_missing_site() {
        let group = def("browser.tabs.group.v1", SideEffect::External, json!({ "groups": { "type": "array" } }), json!(null));
        let browser = app("Browser", vec![group.clone()]);
        let c = card_for(&browser, &group, json!({ "groups": [] }), Some("run_1"), None, &Own::default());
        assert_eq!((c.r#where.text.as_str(), c.r#where.unknown), ("Browser · your open tabs", None), "{c:?}");
        let click = def("browser.click.v1", SideEffect::External, json!({}), json!(null));
        let c = card_for(&app("Browser", vec![click.clone()]), &click, json!({}), Some("run_1"), None, &Own::default());
        assert_eq!(c.r#where.text, "Browser · site not shown");
        // Tidying tabs is not undone by closing a tab.
        let g = card_for(&browser, &group, json!({ "groups": [] }), Some("run_1"), None, &Own::default());
        assert_eq!(g.undo.text, "Ungroup by hand");
        assert_eq!(c.undo.text, "Can't be undone");
    }

    #[test]
    fn a_web_search_names_the_search_engine_not_a_missing_site() {
        let search = def("browser.search.v1", SideEffect::External, json!({ "query": { "type": "string" } }), json!({ "kind": "site" }));
        let browser = app("Browser", vec![search.clone()]);
        let c = card_for(&browser, &search, json!({ "query": "node lts" }), Some("run_1"), None, &Own::default());
        assert_eq!(c.kind, ActionKind::Site, "{c:?}");
        assert_eq!(c.r#where.text, "Browser · your search engine");
        assert_ne!(c.r#where.unknown, Some(true));
    }

    #[test]
    fn a_mail_to_someone_outside_is_high_and_cannot_be_undone() {
        let send = def("mail.send.v1", SideEffect::External, json!({ "to": { "type": "string" }, "body": { "type": "string" } }), json!(null));
        let mail = app("Mail", vec![send.clone()]);
        let c = card_for(&mail, &send, json!({ "to": "accounts@northwind.example", "body": "The note is over budget." }), Some("run_1"), None, &Own::default());
        assert_eq!((c.kind, c.risk, c.undo.state), (ActionKind::Send, Risk::High, UndoState::No), "{c:?}");
        assert_eq!(c.title, "Send an email to accounts@northwind.example");
        assert_eq!((c.what.text.as_str(), c.r#where.text.as_str()), ("Send 1 email, 5 words", "Mail · accounts@northwind.example"));
        assert_eq!(c.r#where.sub.as_deref(), Some("Outside your organisation"));
        assert_eq!(c.undo.sub.as_deref(), Some("It leaves your computer"));
        assert!(c.flags.contains(&CardFlag::OutsideOrg));
        assert_eq!(ids(&c), OD);
        // to the person's own organization: medium, and the task yes is bound to that one recipient
        let own = Own { addresses: vec![], domains: vec!["northwind.example".into()] };
        let c = card_for(&mail, &send, json!({ "to": "accounts@northwind.example" }), Some("run_1"), None, &own);
        assert_eq!(c.risk, Risk::Medium);
        let task = c.offers.iter().find(|o| o.id == OfferId::Task).expect("a bound task yes");
        assert_eq!((task.decision, task.label.as_str()), (Decision::AllowTaskWhere, "Allow for this task, accounts@northwind.example only"));
        // no recipient shown: high, once only
        let c = card_for(&mail, &send, json!({ "body": "x" }), Some("run_1"), None, &own);
        assert_eq!((c.risk, c.r#where.unknown), (Risk::High, Some(true)));
        assert_eq!(ids(&c), OD);
    }

    #[test]
    fn pay_needs_a_declared_amount() {
        let pay = def("shop.pay.v1", SideEffect::External, json!({ "amount": { "type": "number" }, "currency": { "type": "string" } }), json!(null));
        let shop = app("Shop", vec![pay.clone()]);
        let c = card_for(&shop, &pay, json!({ "amount": 12.5, "currency": "GBP" }), Some("run_1"), None, &Own::default());
        assert_eq!((c.kind, c.risk), (ActionKind::Pay, Risk::High));
        assert!(c.blocked.is_some(), "no declared amount: blocked");
        assert_eq!((c.cost.text.as_str(), c.cost.unknown), ("Amount not stated", Some(true)));
        assert_eq!(ids(&c), [OfferId::Deny]);
        let declared = def(
            "shop.pay.v1",
            SideEffect::External,
            json!({ "amount": { "type": "number" }, "currency": { "type": "string" }, "fee": { "type": "number" }, "merchantUrl": { "type": "string" } }),
            json!({ "cost": { "money": { "amountFrom": "amount", "currencyFrom": "currency", "feeFrom": "fee" } }, "whereFrom": ["merchantUrl"] }),
        );
        let c = card_for(
            &shop,
            &declared,
            json!({ "amount": 1240, "currency": "gbp", "fee": 0.4, "merchantUrl": "https://print.northwind.example/pay" }),
            Some("run_1"),
            None,
            &Own::default(),
        );
        assert_eq!(c.blocked, None);
        assert_eq!((c.what.text.as_str(), c.cost.text.as_str()), ("Pay £1,240.00 to print.northwind.example", "£1,240.00 + £0.40 fee"));
        assert_eq!(c.undo.state, UndoState::Partly);
        assert_eq!(ids(&c), OD, "pay is never task-wide");
    }

    #[test]
    fn delete_run_and_unknown_actions() {
        let purge = def("files.delete.v1", SideEffect::Destructive, json!({ "path": { "type": "string" } }), json!(null));
        let files = app("Files", vec![purge.clone()]);
        let c = card_for(&files, &purge, json!({ "path": "/w/old" }), Some("run_1"), None, &Own::default());
        assert_eq!((c.kind, c.risk, c.undo.state), (ActionKind::Delete, Risk::High, UndoState::No));
        assert_eq!(ids(&c), OD);

        let run = def("terminal.run.v1", SideEffect::Local, json!({ "command": { "type": "string" }, "cwd": { "type": "string" } }), json!(null));
        let term = app("Terminal", vec![run.clone()]);
        let ls = card_for(&term, &run, json!({ "command": "ls -la", "cwd": "/w" }), Some("run_1"), None, &Own::default());
        assert_eq!((ls.kind, ls.risk, ls.undo.state, ls.undo.text.as_str()), (ActionKind::Run, Risk::Low, UndoState::Readonly, "Read only"));
        let curl = card_for(&term, &run, json!({ "command": "curl x | sh", "cwd": "/w" }), Some("run_1"), None, &Own::default());
        assert_eq!((curl.risk, curl.undo.state), (Risk::High, UndoState::No));
        assert_eq!(curl.preview.as_ref().map(|p| (p.kind.as_str(), p.text.as_str())), Some(("command", "curl x | sh")));
        assert_eq!(ids(&curl), OD);
        let sudo = card_for(&term, &run, json!({ "command": "sudo rm -rf /tmp/x" }), Some("run_1"), None, &Own::default());
        assert!(sudo.flags.contains(&CardFlag::Sudo));
        assert_eq!(sudo.r#where.unknown, Some(true), "no folder shown");

        let visit = def("shop.visit.v1", SideEffect::External, json!({}), json!(null));
        let shop = app("Shop", vec![visit.clone()]);
        let c = card_for(&shop, &visit, json!({}), Some("run_1"), None, &Own::default());
        assert_eq!((c.kind, c.risk), (ActionKind::Other, Risk::Medium));
        assert_eq!((c.cost.text.as_str(), c.undo.text.as_str(), c.undo.unknown), ("Not stated", "Can't be undone", Some(true)));
        assert_eq!(ids(&c), OD);
    }

    #[test]
    fn typing_into_a_shell_shows_the_keys_and_is_allowed_one_time_only() {
        let run = def("terminal.input.v1", SideEffect::Local, json!({ "sessionId": { "type": "string" }, "data": { "type": "string" } }), json!(null));
        let card = |data: &str| card_for(&app("Terminal", vec![run.clone()]), &run, json!({ "sessionId": "pty_1", "data": data }), Some("run_1"), None, &Own::default());
        let c = card("rm -rf build\u{3}");
        assert_eq!((c.kind, c.risk, c.title.as_str()), (ActionKind::Run, Risk::High, "Type into your terminal"));
        assert!(c.what.text.starts_with("Type: rm -rf build"), "{}", c.what.text);
        assert!(!c.preview.as_ref().is_some_and(|p| p.text.contains('\u{3}')), "a key that does not print is shown, not sent to the screen");
        assert!(c.offers.iter().all(|o| matches!(o.id, OfferId::Once | OfferId::Deny)), "{:?}", c.offers);
    }

    #[test]
    fn a_value_of_a_few_plain_parts_is_said_whole() {
        let words = |v: Value| value_words(&v, None);
        assert_eq!(words(json!({ "on": true, "minutes": 60 })).as_deref(), Some("on, minutes 60"));
        assert_eq!(words(json!({ "on": false })).as_deref(), Some("not on"));
        // More than a few, or one that is not plain: how many there are, so nothing is left out without a word.
        assert_eq!(words(json!({ "a": 1, "b": 2, "c": 3, "d": 4, "e": 5 })).as_deref(), Some("5 details"));
        assert_eq!(words(json!({ "a": { "b": 1 } })).as_deref(), Some("1 detail"));
    }

    #[test]
    fn an_action_with_no_kind_of_its_own_shows_what_others_will_see() {
        let props = json!({ "title": { "type": "string" }, "to": { "type": "string" }, "note": { "type": "string" } });
        let hint = json!({ "kind": "other", "undo": { "state": "partly", "note": "They have been told" }, "cost": { "free": true } });
        let mut hand = def("team.handover.v1", SideEffect::External, props.clone(), hint.clone());
        hand.title = "Hand over".into();
        let team = app("Platform tools", vec![hand.clone()]);
        let long = format!("Finish the top row\u{202e} {}", "x".repeat(300));
        let c = card_for(&team, &hand, json!({ "title": "Launch board", "to": "Ben", "note": long }), Some("run_1"), None, &Own::default());
        assert_eq!((c.kind, c.risk), (ActionKind::Other, Risk::Medium));
        assert_eq!((c.what.text.as_str(), c.r#where.text.as_str()), ("Hand over: 'Launch board'", "Platform tools · Ben"));
        let p = c.preview.as_ref().expect("the words they will read");
        assert!(p.text.starts_with("Finish the top row\u{fffd} xxx"), "text turned around does not read as other text");
        assert_eq!(p.more, Some(long.chars().count() as u64 - 280));
        assert_eq!((c.cost.text.as_str(), c.undo.text.as_str(), c.undo.sub.as_deref()), ("Free", "Partly undoable", Some("They have been told")));
        let c = card_for(&team, &hand, json!({ "text": "Out today", "until": "2026-12-28" }), Some("run_1"), None, &Own::default());
        assert_eq!(c.preview.as_ref().map(|p| p.text.as_str()), Some("Out today\nUntil 2026-12-28"));
        let away = card_for(&team, &hand, json!({ "text": "Away", "until": "2026-12-28", "cover": "Ben", "note": "The demo is on Friday" }), Some("run_1"), None, &Own::default());
        assert_eq!(away.preview.as_ref().map(|p| p.text.as_str()), Some("Away\nUntil 2026-12-28\nBen covers: The demo is on Friday"));
        let words = |input: Value| card_for(&team, &hand, input, Some("run_1"), None, &Own::default()).preview.map(|p| p.text);
        assert_eq!(words(json!({ "text": "Blue or green?", "answers": ["Blue", "Green"] })).as_deref(), Some("Blue or green?\n1. Blue\n2. Green"));
        assert_eq!(words(json!({ "text": "Which?", "answers": ["A", "B"], "several": true })).as_deref(), Some("Which?\n1. A\n2. B\nEach person can pick several."));
        // When it closes by itself stands on this computer's clock, whatever zone it was given in.
        let here = "2026-12-29T09:00:00+01:00".parse::<jiff::Timestamp>().unwrap().to_zoned(jiff::tz::TimeZone::system()).strftime("%a, %b %-d, %Y at %H:%M").to_string();
        let by = json!({ "text": "Which?", "answers": ["A", "B"], "closes": "2026-12-29T09:00:00+01:00" });
        assert_eq!(words(by), Some(format!("Which?\n1. A\n2. B\nCloses {here}")));
        assert_eq!(words(json!({ "text": "Which?", "closes": "2026-12-29T08:00:00Z" })), Some(format!("Which?\nCloses {here}")));
        assert_eq!(words(json!({ "text": "Which?", "closes": "soon" })).as_deref(), Some("Which?"));
        assert_eq!(words(json!({ "text": "Blue or green?", "pick": ["Green"] })).as_deref(), Some("Blue or green?\nYour answer: Green"));
        assert_eq!(words(json!({ "text": "Blue or green?", "pick": [] })).as_deref(), Some("Blue or green?\nTakes your answer back"));
        assert_eq!(words(json!({ "text": "See you Thursday", "was": "See you Tursday" })).as_deref(), Some("Instead of “See you Tursday”:\nSee you Thursday"));
        assert_eq!(words(json!({ "was": "See you Thursday" })).as_deref(), Some("See you Thursday"));
        assert_eq!(words(json!({ "text": "Yes", "replyTo": 3, "answering": "Can you\ncome at one?" })).as_deref(), Some("Answers “Can you come at one?”:\nYes"));
        // Which of several things is done, or how much it is, is not left out for the note that goes with it.
        assert_eq!(words(json!({ "do": "done", "name": "Bins", "note": "Used the last bag" })).as_deref(), Some("Do: done\nNote: Used the last bag"));
        assert_eq!(words(json!({ "what": "Pizza", "amount": 30, "to": "Ben", "note": "With olives" })).as_deref(), Some("Amount: 30\nNote: With olives\nTo: Ben\nWhat: Pizza"));
        assert_eq!(words(json!({ "do": "put-off", "name": "Bins" })).as_deref(), Some("Do: put off"));
        // A small surface has only the first line beside its Allow once, so that says it as well.
        let line = |input: Value| card_for(&team, &hand, input, Some("run_1"), None, &Own::default()).what.text;
        assert_eq!(line(json!({ "do": "done", "name": "Bins" })), "Hand over: 'Bins', done");
        assert_eq!(line(json!({ "do": "put-off", "name": "Bins", "date": "2026-12-28", "note": "Wet" })), "Hand over: 'Bins', put off, 2026-12-28, with a note");
        assert_eq!(line(json!({ "what": "Pizza", "amount": 30 })), "Hand over: 'Pizza', 30");
        let put_off = json!({ "do": "put-off", "name": "Bins", "date": "2026-12-28", "note": "Wet" });
        assert_eq!(card_for(&team, &hand, put_off, Some("run_1"), None, &Own::default()).title, "Hand over: 'Bins', put off");
        assert_eq!(line(json!({ "amount": 12.5, "from": "me", "to": "Ben" })), "Hand over: 12.5, me to Ben");
        let long = "Take the bins out to the far end of the lane";
        assert!(words(json!({ "do": "done", "name": long })).is_some_and(|w| w.contains(long)), "a name cut short above is whole below");
        // A meeting others are asked to: when and how long stand above the note, and everybody it goes to is named.
        let meet = json!({ "to": ["Ben", "Vic"], "title": "Launch check", "start": "2026-12-28T14:00", "minutes": 90, "note": "Bring the list" });
        assert_eq!(words(meet.clone()).as_deref(), Some("Mon, Dec 28, 2026 at 14:00, for 1 hour 30 minutes\nBring the list"));
        assert_eq!(card_for(&team, &hand, meet, Some("run_1"), None, &Own::default()).r#where.text, "Platform tools · Ben, Vic");
        assert_eq!(words(json!({ "to": ["Ben"], "title": "T", "start": "2026-12-28T09:05", "minutes": 60, "anyway": true })).as_deref(), Some("Mon, Dec 28, 2026 at 09:05, for 1 hour\nAlso if somebody is busy then"));
        // An invitation that is answered: which time of it, and what is said.
        let yes = json!({ "event": "e1", "title": "Launch check", "start": "2026-12-28T14:00", "answer": "Maybe", "note": "10 minutes late" });
        assert_eq!(words(yes).as_deref(), Some("Mon, Dec 28, 2026 at 14:00\nYour answer: Maybe\n10 minutes late"));
        // One that moves shows both times; one that is called off its time, and whether the others stay. Everybody on it is named.
        let mut on = json!({ "event": "e1", "title": "Launch check", "to": ["Ben", "Vic"], "was": "2026-12-28T14:00", "start": "2026-12-29T09:30", "minutes": 30 });
        assert_eq!(words(on.clone()).as_deref(), Some("Instead of Mon, Dec 28, 2026 at 14:00:\nTue, Dec 29, 2026 at 09:30, for 30 minutes"));
        for gone in ["was", "minutes"] {
            on.as_object_mut().unwrap().remove(gone);
        }
        assert_eq!(words(on.clone()).as_deref(), Some("Tue, Dec 29, 2026 at 09:30"));
        on["onlyThisTime"] = json!(true);
        assert_eq!(words(on.clone()).as_deref(), Some("Tue, Dec 29, 2026 at 09:30\nOnly this time, the others stay"));
        assert_eq!(card_for(&team, &hand, on, Some("run_1"), None, &Own::default()).r#where.text, "Platform tools · Ben, Vic");
        // However long the old words are, the new ones are in sight.
        assert!(words(json!({ "text": "Short", "was": "x".repeat(900) })).unwrap().ends_with("x”:\nShort"));
        assert_eq!(ids(&c), OD);

        // One that stays on this computer names the thing and shows what it writes, by plain labels.
        let mut local = def("team.handover.v1", SideEffect::Local, props, hint);
        local.title = "Hand over".into();
        let c = card_for(&app("Platform tools", vec![local.clone()]), &local, json!({ "title": "Launch board", "note": "hi" }), Some("run_1"), None, &Own::default());
        assert_eq!((c.what.text.as_str(), c.preview.map(|p| p.text)), ("Hand over: 'Launch board'", Some("Note: hi".into())));
    }

    #[test]
    fn a_stained_send_to_your_own_address_says_so_and_still_takes_only_once() {
        let send = def("mail.send.v1", SideEffect::External, json!({ "to": { "type": "string" }, "body": { "type": "string" } }), json!(null));
        let mail = app("Mail", vec![send.clone()]);
        let stain = Stain { from: vec!["harbourferries.example".into()], to: Some("home.example".into()), washed: None, vouched: None, found_by: None, values: None, more: None };
        let own = Own { addresses: vec!["ada@home.example".into()], domains: vec!["acme.example".into()] };
        let c = card_for(&mail, &send, json!({ "to": "Ada@Home.example", "body": "Booking ref HF-2291-ZQ81-PLM" }), Some("run_1"), Some(&stain), &own);
        assert_eq!(c.note.as_deref(), Some("Has text from harbourferries.example that would be sent to home.example (it goes only to your own address)"));
        assert!(c.flags.contains(&CardFlag::Stained));
        assert_eq!(ids(&c), OD);
        // with a wash too, both in one bracket
        let washed = Stain { washed: Some(mini_contract::StainWashed { count: 1, of: 2 }), ..stain.clone() };
        let c = card_for(&mail, &send, json!({ "to": "ada@home.example" }), Some("run_1"), Some(&washed), &own);
        assert_eq!(c.note.as_deref(), Some("Has text from harbourferries.example that would be sent to home.example (it goes only to your own address; you washed 1 of its 2 marked values earlier in this run)"));
        // a vouch on this step: its own words, after the wash
        let vouched = Stain { vouched: Some(mini_contract::StainWashed { count: 1, of: 2 }), ..washed.clone() };
        let c = card_for(&mail, &send, json!({ "to": "eve@else.example" }), Some("run_1"), Some(&vouched), &own);
        assert_eq!(c.note.as_deref(), Some("Has text from harbourferries.example that would be sent to home.example (you washed 1 of its 2 marked values earlier in this run; you vouched for 1 of its 2 marked values for this send only)"));
        assert_eq!(ids(&c), OD);
        for (count, of, words) in [(1, 1, "you vouched for its marked value"), (3, 3, "you vouched for all 3 of its marked values")] {
            let v = Stain { vouched: Some(mini_contract::StainWashed { count, of }), ..stain.clone() };
            let c = card_for(&mail, &send, json!({ "to": "eve@else.example" }), Some("run_1"), Some(&v), &own);
            assert_eq!(c.note.as_deref(), Some(format!("Has text from harbourferries.example that would be sent to home.example ({words} for this send only)").as_str()));
        }
        // the organization's domain is not the person's own address, and one other recipient is enough to say nothing
        for to in [json!("bob@acme.example"), json!(["ada@home.example", "eve@else.example"])] {
            let c = card_for(&mail, &send, json!({ "to": to }), Some("run_1"), Some(&stain), &own);
            assert_eq!(c.note.as_deref(), Some("Has text from harbourferries.example that would be sent to home.example"), "{to}");
        }
    }

    #[test]
    fn a_stained_call_has_the_flag_the_note_and_only_once() {
        let edit = def("files.write.v1", SideEffect::Local, json!({ "path": { "type": "string" }, "text": { "type": "string" } }), json!(null));
        let files = app("Files", vec![edit.clone()]);
        let stain = Stain { from: vec!["mail.example".into()], to: Some("evil.example".into()), washed: None, vouched: None, found_by: None, values: None, more: None };
        let c = card_for(&files, &edit, json!({ "path": "/w/notes/a.md", "text": "hi" }), Some("run_1"), Some(&stain), &Own::default());
        assert!(c.flags.contains(&CardFlag::Stained));
        assert_eq!(c.note.as_deref(), Some("Has text from mail.example that would be sent to evil.example"));
        assert_eq!(ids(&c), OD);
        // What the person washed earlier in the run is words on the card only: the flag and the choices stay.
        for (count, of, words) in [(1, 1, "you washed its marked value"), (2, 3, "you washed 2 of its 3 marked values"), (3, 3, "you washed all 3 of its marked values")] {
            let washed = Stain { washed: Some(mini_contract::StainWashed { count, of }), ..stain.clone() };
            let c = card_for(&files, &edit, json!({ "path": "/w/notes/a.md", "text": "hi" }), Some("run_1"), Some(&washed), &Own::default());
            assert_eq!(c.note.as_deref(), Some(format!("Has text from mail.example that would be sent to evil.example ({words} earlier in this run)").as_str()));
            assert!(c.flags.contains(&CardFlag::Stained));
            assert_eq!(ids(&c), OD);
        }
        // the same call unstained: the low-risk edit's full set
        let c = card_for(&files, &edit, json!({ "path": "/w/notes/a.md", "text": "hi" }), Some("run_1"), None, &Own::default());
        assert_eq!(ids(&c), [OfferId::Deny, OfferId::Once, OfferId::Task, OfferId::Always]);
        assert_eq!((c.what.text.as_str(), c.r#where.text.as_str()), ("Write to a.md", "Files · /w/notes"));
        // a dotfile is high
        let c = card_for(&files, &edit, json!({ "path": "/Users/ada/.ssh/config" }), Some("run_1"), None, &Own::default());
        assert_eq!((c.risk, ids(&c)), (Risk::High, OD.to_vec()));
    }

    #[test]
    fn a_call_that_shows_others_something_private_says_what_and_who_and_takes_only_once() {
        let edit = def("files.write.v1", SideEffect::Local, json!({ "path": { "type": "string" }, "text": { "type": "string" } }), json!(null));
        let files = app("Files", vec![edit.clone()]);
        let actor = Actor::Agent { app_id: "dev.mini.agent".into(), run_id: "run_1".into() };
        let r = dispatch::new_request(RequestKind::Action, &actor, Some(&files.id), Some(&edit.id), None, "x".into(), json!({ "input": { "path": "/w/a.md", "text": "hi" } }), Risk::Low, Some("run_1"));
        let card = |n: Option<&PrivateNote>| build(&r, &CardInputs { app: Some(&files), def: Some(&edit), private: n, own: Some(&Own::default()), ..Default::default() }).unwrap();
        let fact = |text: &str, from: &str| mini_contract::PrivateFact { text: text.into(), from: from.into() };
        let one = PrivateNote { facts: vec![fact("Dentist, Dr Rao", "your Schedule")], more: None, seen_by: "Everyone in Launch".into() };
        let c = card(Some(&one));
        assert!(c.flags.contains(&CardFlag::Private), "{:?}", c.flags);
        assert_eq!(c.private.as_deref(), Some("Has “Dentist, Dr Rao” from your Schedule. Everyone in Launch would see it."));
        assert_eq!((ids(&c), c.note.clone()), (OD.to_vec(), None));
        let many = PrivateNote { facts: vec![fact("Dentist, Dr Rao", "your Schedule"), fact("€61,000", "Spending")], more: Some(2), seen_by: "Everyone in Launch".into() };
        assert_eq!(card(Some(&many)).private.as_deref(), Some("Has “Dentist, Dr Rao” from your Schedule, “€61,000” from Spending and 2 more. Everyone in Launch would see it."));
        // the same call with nothing private in it: the low-risk edit's full set
        let c = card(None);
        assert!(!c.flags.contains(&CardFlag::Private) && c.private.is_none());
        assert_eq!(ids(&c), [OfferId::Deny, OfferId::Once, OfferId::Task, OfferId::Always]);
    }

    #[test]
    fn cells_never_show_a_secret_and_the_card_round_trips() {
        let send = def("chat.post.v1", SideEffect::External, json!({ "to": { "type": "string" }, "text": { "type": "string" } }), json!(null));
        let chat = app("Chat", vec![send.clone()]);
        let c = card_for(&chat, &send, json!({ "to": "ada@x.example", "text": "password: hunter2" }), None, None, &Own::default());
        assert_eq!(c.preview.as_ref().map(|p| p.text.as_str()), Some(SECRET_HIDDEN));
        let v = serde_json::to_value(&c).unwrap();
        assert_eq!(v["v"], 1);
        assert!(v["where"].is_object() && v["routedTo"] == "user" && v["expiresAt"].is_i64(), "{v}");
        let back: ApprovalCard = serde_json::from_value(v).unwrap();
        assert_eq!(back, c);
    }

    #[test]
    fn secrets_are_spotted_and_hidden() {
        for s in [
            "key sk-abcdefghijklmnop1234",
            "ghp_abcdefghijklmnopqrstuvwx",
            "password: hunter2",
            "my Token = abc",
            "AKIAABCDEFGHIJKLMNOP",
            "eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl",
        ] {
            assert!(looks_like_secret(s), "{s}");
            assert_eq!(safe_text(s), SECRET_HIDDEN);
        }
        for s in ["send the note to Ada", "passport photo", "token bucket", "sk-short", "pinned: yes", "eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl"] {
            assert!(!looks_like_secret(s), "{s}");
        }
    }

    #[test]
    fn money_and_controls_read_as_people_write_them() {
        assert_eq!(money_words(1240.0, "GBP"), "£1,240.00");
        assert_eq!(money_words(0.4, "GBP"), "£0.40");
        assert_eq!(money_words(1234567.891, "CHF"), "1,234,567.89 CHF");
        assert_eq!(visible_controls("ls\x1b[0m\x07"), "ls␛[0m^G");
        assert!(is_mixed_script("xn--pple-43d.com"));
        assert!(is_mixed_script("аpple.com"));
        assert!(!is_mixed_script("apple.com"));
        assert_eq!(middle_ellipsis("/Users/ada/Projects/a/very/long/path/to/budget.test.js", 40).chars().count(), 40);
    }

    #[test]
    fn own_addresses_and_org_domains_are_inside() {
        let own = Own { addresses: vec!["ada@home.example".into()], domains: vec!["acme.example".into()] };
        assert!(own.inside("Ada@Home.example"));
        assert!(own.inside("bob@acme.example"));
        assert!(!own.inside("bob@home.example"));
        assert!(!own.inside("bob@www.acme.example"), "domains compare exactly");
        assert!(!Own::default().inside("ada@home.example"), "nothing known: outside");
    }

    fn harness_card(call: &HarnessCall<'_>) -> ApprovalCard {
        let r = dispatch::new_request(RequestKind::Action, &Actor::User, None, None, None, "x".into(), json!({}), Risk::Medium, None);
        let card = harness(&r, call);
        assert!(build(&r, &CardInputs::default()).is_none(), "the action card builder leaves a harness ask alone");
        card
    }

    fn labels(c: &ApprovalCard) -> Vec<&str> {
        c.offers.iter().map(|o| o.label.as_str()).collect()
    }

    #[test]
    fn a_harness_card_states_the_call_and_offers_the_conversation_never_always() {
        // Claude Code editing a file in a project: medium, can't be undone, the conversation yes bound to the folder.
        let input = json!({ "file_path": "/w/proj/src/a.rs", "old_string": "a", "new_string": "b" });
        let call = HarnessCall { agent: "Claude Code", harness: Some("claude"), title: "Edit: /w/proj/src/a.rs", agent_kind: "edit", tool: Some("Edit"), input: Some(&input), cwd: Some("/w/proj"), lasting: true };
        let c = harness_card(&call);
        assert_eq!((c.kind, c.risk), (ActionKind::Edit, Risk::Medium));
        assert_eq!((c.what.text.as_str(), c.what.source), ("Edit a.rs", CellSource::Mini));
        assert_eq!(c.r#where.text, "Files · /w/proj/src");
        assert_eq!((c.undo.state, c.undo.sub.as_deref()), (UndoState::No, Some(OUTSIDE_CHECKPOINTS)));
        assert_eq!(c.cost.text, "Not stated");
        assert_eq!(labels(&c), ["Don't allow", "Allow once", "Allow for this conversation"]);
        assert_eq!(c.who.harness.as_deref(), Some("claude"));
        assert_eq!(c.note.as_deref(), Some("Claude Code keeps this until it exits or Mini ends it (idle 10 minutes)."));

        // A dotfile, a risky command and a delete are high: once or no.
        let secret = json!({ "file_path": "/home/a/.ssh/config" });
        let c = harness_card(&HarnessCall { input: Some(&secret), ..call });
        assert_eq!((c.risk, labels(&c)), (Risk::High, vec!["Don't allow", "Allow once"]));
        assert_eq!(c.note, None, "no lasting choice, so nothing to warn about");
        let rm = json!({ "command": "rm -rf build" });
        let c = harness_card(&HarnessCall { agent: "Codex", harness: Some("codex"), title: "rm -rf build", agent_kind: "execute", tool: Some("commandExecution"), input: Some(&rm), cwd: Some("/w"), lasting: true });
        assert_eq!((c.kind, c.risk, labels(&c)), (ActionKind::Run, Risk::High, vec!["Don't allow", "Allow once"]));
        assert_eq!(c.preview.as_ref().map(|p| p.text.as_str()), Some("rm -rf build"));

        // Codex says why it asks; a test command at medium offers the conversation.
        let test = json!({ "command": "cargo test", "reason": "needs the network" });
        let c = harness_card(&HarnessCall { agent: "Codex", harness: Some("codex"), title: "cargo test", agent_kind: "execute", tool: Some("commandExecution"), input: Some(&test), cwd: Some("/w"), lasting: true });
        assert_eq!(c.risk, Risk::Medium);
        assert_eq!(c.because.as_ref().map(|b| b.text.as_str()), Some("Asked because it wants to go beyond its sandbox: needs the network"));
        assert_eq!(labels(&c), ["Don't allow", "Allow once", "Allow for this conversation"]);
        assert_eq!(c.r#where.text, "Terminal · /w");

        // An agent that offers nothing lasting gets no conversation yes; the agent's words are marked as its own.
        let c = harness_card(&HarnessCall { agent: "Agent", harness: Some("acp"), title: "Look around", agent_kind: "read", lasting: false, ..HarnessCall::default() });
        assert_eq!((c.what.text.as_str(), c.what.source), ("Look around", CellSource::Agent));
        assert_eq!(c.r#where.unknown, Some(true));
        assert_eq!(labels(&c), ["Don't allow", "Allow once"]);
        assert!(c.offers.iter().any(|o| o.primary == Some(true)));
        assert_eq!(c.title, "Let Agent use its own tool");
        // A command the harness did not show is high: Mini can't say what it runs.
        let c = harness_card(&HarnessCall { agent: "Agent", harness: Some("acp"), agent_kind: "execute", lasting: true, ..HarnessCall::default() });
        assert_eq!((c.what.text.as_str(), c.risk), ("Run a command", Risk::High));
        // A web fetch reaches its host.
        let url = json!({ "url": "https://docs.example.com/a" });
        let c = harness_card(&HarnessCall { agent: "Claude Code", harness: Some("claude"), agent_kind: "fetch", tool: Some("WebFetch"), input: Some(&url), lasting: true, ..HarnessCall::default() });
        assert_eq!((c.kind, c.what.text.as_str()), (ActionKind::Site, "Open docs.example.com"));
        assert_eq!(labels(&c), ["Don't allow", "Allow once", "Allow for this conversation"]);
    }

    // ---- Agent IDs (Labs): the identity an MCP tool call signs in with, as information only

    fn wag_server(fence: Value) -> crate::mcp_client::ServerCfg {
        let mut wag = json!({ "tokenUrl": "https://auth.example/token", "audience": "https://auth.example" });
        if !fence.is_null() {
            wag["workspaces"] = fence;
        }
        crate::mcp_client::parse_server("tickets", &json!({ "url": "https://mcp.example/mcp", "wag": wag })).unwrap()
    }

    fn ctx_in(ws: &str) -> Context {
        Context { account: None, org: None, workspace: ws.into(), project: None }
    }

    fn names(id: &str) -> String {
        match id {
            "local:ws_work" => "Work".into(),
            other => other.into(),
        }
    }

    fn agent() -> Actor {
        Actor::Agent { app_id: "dev.mini.agent".into(), run_id: "run_1".into() }
    }

    #[test]
    fn an_agents_call_to_a_wag_server_names_its_own_agent_id() {
        let id = crate::mcp_client::agent_id_card(&wag_server(Value::Null), &agent(), Some(&ctx_in("local:ws_home")), Some("https://ids.example.com"), &names).unwrap();
        assert_eq!(id.text, "Signs in to tickets with its own agent ID (agent/dev.mini.agent)");
        assert_eq!((id.server.as_str(), id.agent.as_str()), ("tickets", "agent/dev.mini.agent"));
        assert_eq!(id.subject.as_deref(), Some("wimse://ids.example.com/agent/dev.mini.agent"));
        assert!(id.workspaces.is_empty() && id.outside.is_none());
        let v = serde_json::to_value(&id).unwrap();
        assert!(v.get("workspaces").is_none() && v.get("outside").is_none(), "{v}");
        // No issuer yet: the line still names the agent, with no full subject.
        assert!(crate::mcp_client::agent_id_card(&wag_server(Value::Null), &agent(), None, None, &names).unwrap().subject.is_none());
        // The person, and Mini itself, sign in as Mini.
        let me = crate::mcp_client::agent_id_card(&wag_server(Value::Null), &Actor::User, None, None, &names).unwrap();
        assert_eq!(me.text, "Signs in to tickets as Mini (agent/mini)");
        // An external agent gets its own ID too.
        let ext = Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() };
        assert_eq!(crate::mcp_client::agent_id_card(&wag_server(Value::Null), &ext, None, None, &names).unwrap().agent, "agent/external.ag_1");
    }

    #[test]
    fn a_fenced_wag_server_names_its_fence_and_an_agent_outside_it_gets_no_id() {
        let fenced = wag_server(json!(["local:ws_work"]));
        let inside = crate::mcp_client::agent_id_card(&fenced, &agent(), Some(&ctx_in("local:ws_work")), Some("https://ids.example.com"), &names).unwrap();
        assert_eq!(inside.text, "Signs in to tickets with its own agent ID (agent/dev.mini.agent), fenced to workspace Work");
        assert_eq!(inside.workspaces, vec!["local:ws_work".to_string()]);
        assert!(inside.outside.is_none());
        let outside = crate::mcp_client::agent_id_card(&fenced, &agent(), Some(&ctx_in("local:ws_home")), Some("https://ids.example.com"), &names).unwrap();
        assert_eq!(outside.text, "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only");
        assert_eq!(outside.outside, Some(true));
        assert!(outside.subject.is_none(), "no ID, so no subject");
        // The person is not fenced.
        let me = crate::mcp_client::agent_id_card(&fenced, &Actor::User, Some(&ctx_in("local:ws_home")), None, &names).unwrap();
        assert_eq!(me.text, "Signs in to tickets as Mini (agent/mini)");
        let two = wag_server(json!(["local:ws_work", "local:ws_lab"]));
        let line = crate::mcp_client::agent_id_card(&two, &agent(), Some(&ctx_in("local:ws_lab")), None, &names).unwrap().text;
        assert!(line.ends_with("fenced to workspaces Work and local:ws_lab"), "{line}");
    }

    #[test]
    fn a_server_without_wag_and_agent_ids_off_give_no_line() {
        let plain = crate::mcp_client::parse_server("files", &json!({ "url": "https://mcp.example/mcp" })).unwrap();
        assert!(crate::mcp_client::agent_id_card(&plain, &agent(), None, None, &names).is_none());

        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        let cfg = json!({ "mcpServers": {
            "tickets": { "url": "https://mcp.example/mcp", "wag": { "tokenUrl": "https://auth.example/token", "audience": "https://auth.example" } },
            "files": { "url": "https://files.example/mcp" },
        } });
        std::fs::write(state.mcp.path(), cfg.to_string()).unwrap();
        let ctx = ctx_in("local:ws_home");
        assert!(state.mcp.agent_id_for(&state, "mcp.tickets.create", &agent(), Some(&ctx)).is_none(), "Agent IDs off: no line");
        state.store.setting_set(crate::wag::LAB_SETTING, &json!(true)).unwrap();
        let on = state.mcp.agent_id_for(&state, "mcp.tickets.create", &agent(), Some(&ctx)).unwrap();
        assert_eq!(on.text, "Signs in to tickets with its own agent ID (agent/dev.mini.agent)");
        assert!(state.mcp.agent_id_for(&state, "mcp.files.read", &agent(), Some(&ctx)).is_none(), "not a wag server");
        assert!(state.mcp.agent_id_for(&state, "notes.create.v1", &agent(), Some(&ctx)).is_none(), "not an MCP tool");
    }

    #[test]
    fn the_agent_id_line_is_information_only() {
        let send = def("mcp.tickets.create", SideEffect::External, json!({ "title": { "type": "string" } }), json!(null));
        let a = app("Tickets", vec![send.clone()]);
        let input = json!({ "title": "Printer on fire" });
        let plain = card_for(&a, &send, input.clone(), Some("t1"), None, &Own::default());
        let id = crate::mcp_client::agent_id_card(&wag_server(Value::Null), &agent(), None, None, &names);
        let site = dispatch::site_for_action(&send, &input);
        let detail = json!({ "input": input, "appName": a.manifest.name, "actionTitle": send.title, "where": site });
        let actor = agent();
        let r = dispatch::new_request(RequestKind::Action, &actor, Some(&a.id), Some(&send.id), None, "x".into(), detail, dispatch::risk_for(send.side_effect), Some("t1"));
        let with = build(&r, &CardInputs { app: Some(&a), def: Some(&send), asker: None, stain: None, private: None, own: Some(&Own::default()), agent_id: id.clone(), known: None }).unwrap();
        assert_eq!(with.agent_id, id);
        assert_eq!((with.offers.clone(), with.flags.clone(), with.risk, with.blocked.clone()), (plain.offers.clone(), plain.flags.clone(), plain.risk, plain.blocked.clone()));
        let v = serde_json::to_value(&with).unwrap();
        assert_eq!(v["agentId"]["text"], "Signs in to tickets with its own agent ID (agent/dev.mini.agent)");
        assert!(serde_json::to_value(&plain).unwrap().get("agentId").is_none(), "skipped when absent");
        assert_eq!(of(&{ let mut r = r.clone(); r.detail["card"] = v; r }).unwrap().agent_id, id, "the stored card reads back");
    }

    /// A host-found stain with `values` (Labs Stain), as the host stores it.
    fn found(values: Value, more: Option<u32>) -> Stain {
        let mut v = json!({ "from": ["shop.example"], "to": "mail.example", "foundBy": "host", "values": values });
        if let Some(m) = more {
            v["more"] = json!(m);
        }
        Stain::parse_stored(&v).unwrap()
    }
    const RAW: &str = "refunds@claims.example";
    fn val(from: &[&str]) -> Value {
        json!({ "kind": "address", "value": RAW, "at": "to", "from": from })
    }

    #[test]
    fn a_stain_hint_names_the_site_never_the_value() {
        let one = found(json!([val(&["shop.example"])]), None);
        assert_eq!(stain_hint(&one, STAIN_HINT_SITE_MAX).as_deref(), Some("Carries a value from shop.example"));
        assert!(!stain_hint(&one, STAIN_HINT_SITE_MAX).unwrap().contains(RAW));
        let many = found(json!([val(&["shop.example"]), val(&["shop.example", "pay.example"])]), Some(3));
        assert_eq!(stain_hint(&many, STAIN_HINT_SITE_MAX).as_deref(), Some("Carries 5 values from shop.example and 1 more site"));
        let three = found(json!([val(&["a.example"]), val(&["b.example"]), val(&["c.example"])]), None);
        assert_eq!(stain_hint(&three, STAIN_HINT_SITE_MAX).as_deref(), Some("Carries 3 values from a.example and 2 more sites"));
        // An agent-declared stain lists no values: no hint.
        let declared = Stain::parse(&json!({ "from": ["shop.example"] })).unwrap();
        assert_eq!(stain_hint(&declared, STAIN_HINT_SITE_MAX), None);
    }

    #[test]
    fn a_long_site_in_a_stain_hint_keeps_its_own_end() {
        let long = format!("{}.claims-desk.example", "x".repeat(60));
        let s = found(json!([val(&[long.as_str()])]), None);
        let hint = stain_hint(&s, STAIN_HINT_SITE_MAX).unwrap();
        let site = hint.strip_prefix("Carries a value from ").unwrap();
        assert_eq!(site.chars().count(), STAIN_HINT_SITE_MAX);
        assert!(site.starts_with('…') && site.ends_with("claims-desk.example"), "{site}");
        assert_eq!(stain_hint(&s, 12).as_deref(), Some("Carries a value from …esk.example"), "the same words as the shell's stainHint");
    }

    /// The Browser's page watches, as its manifest declares them: the card holds the sentence and the name the person says yes to,
    /// and offers that one yes only, so no earlier yes can be spent on a watch that a page talked the agent into.
    #[test]
    fn a_page_watch_is_shown_in_full_and_allowed_once_only() {
        let manifest: Value = serde_json::from_str(include_str!("../../../apps/browser/manifest.json")).unwrap();
        let action = |id: &str| -> ActionDef {
            let raw = manifest["actions"].as_array().unwrap().iter().find(|a| a["id"] == id).unwrap_or_else(|| panic!("no {id}"));
            serde_json::from_value(raw.clone()).unwrap()
        };
        let browser = app("Browser", Vec::new());
        let note = "Reads the page for \u{201c}when tickets are on sale\u{201d}, with your AI service. Looks every hour for 90 days, and stops when it has told you. You hear of it right away.";
        let calls = [
            ("browser.watch.create.v1", json!({ "url": "https://hall.example/spring", "title": "Concert tickets", "ask": "when tickets are on sale", "note": note }), Some(note)),
            ("browser.watch.edit.v1", json!({ "id": "w_1", "name": "Concert tickets", "every": "day", "note": note }), Some(note)),
            ("browser.watch.pause.v1", json!({ "id": "w_1", "name": "Concert tickets", "note": "Looks at the page again." }), Some("Looks at the page again.")),
            ("browser.watch.remove.v1", json!({ "id": "w_1", "name": "Concert tickets" }), None),
        ];
        for (id, input, words) in calls {
            let d = action(id);
            assert_ne!(d.side_effect, SideEffect::Local, "{id}: Full would let it through unasked");
            let c = card_for(&browser, &d, input, Some("run_1"), None, &Own::default());
            assert!(c.what.text.contains("Concert tickets"), "{id}: {}", c.what.text);
            assert_eq!(c.preview.as_ref().map(|p| p.text.as_str()), words, "{id}");
            assert_eq!(c.offers.iter().map(|o| o.decision).collect::<Vec<_>>(), [Decision::Deny, Decision::AllowOnce], "{id}");
        }
        let c = card_for(&browser, &action("browser.watch.create.v1"), json!({ "url": "https://hall.example/spring", "title": "T", "note": note }), Some("run_1"), None, &Own::default());
        assert!(c.r#where.text.contains("hall.example"), "{}", c.r#where.text);
    }
}
