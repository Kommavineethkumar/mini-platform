//! Trust (TRUST-HOST.md): the host's model of a request's kind and risk, and how long a yes may last. Pure, no I/O.
//!
//! `kind_of`, `command_risk`, `risk_for_kind`, `expiry_for` and `offers_for` are ports of `kindOf`, `commandRisk`,
//! `riskForKind`, `expiryFor` and `offersFor` in `ui/shell/src/state/trustModel.ts`, with the same order and word lists, so
//! the shell and the host name the same kind, risk and buttons for the same request (the offers are checked against the
//! shared cases in `sdk/js/contract/trust-offers.cases.json`).

use mini_contract::{ActionKind, ApprovalRequest, CardFlag, Decision, Offer, OfferId, RequestKind, Risk};
use serde_json::Value;

pub use mini_contract::TASK_YES_MAX_MS;

pub const DAY_MS: i64 = 86_400_000;

// ---------------------------------------------------------------- command risk (spec 5.3)

const READ_ONLY_CMDS: &[&str] = &["ls", "cat", "pwd", "rg", "head", "tail", "wc"];
const READ_ONLY_GIT: &[&str] = &["status", "log", "diff", "show"];

/// `/[|;&<>`$()\\\n\r{}*?!]/`: a shell metacharacter.
fn has_meta(s: &str) -> bool {
    s.chars().any(|c| matches!(c, '|' | ';' | '&' | '<' | '>' | '`' | '$' | '(' | ')' | '\\' | '\n' | '\r' | '{' | '}' | '*' | '?' | '!'))
}

/// `s` starts with `prefix` and a word boundary follows it (the regex `^prefix\b`).
fn starts_word(s: &str, prefix: &str) -> bool {
    s.strip_prefix(prefix).is_some_and(|rest| rest.chars().next().is_none_or(|c| !(c.is_ascii_alphanumeric() || c == '_')))
}

/// One of the project test, lint or build commands (`PROJECT_CMDS`).
fn is_project_cmd(p: &str) -> bool {
    for tool in ["npm", "pnpm", "yarn", "bun"] {
        if let Some(rest) = p.strip_prefix(tool).and_then(|r| r.strip_prefix(' ')) {
            let rest = rest.strip_prefix("run ").unwrap_or(rest);
            if ["test", "lint", "build", "typecheck", "check"].iter().any(|v| starts_word(rest, v)) {
                return true;
            }
        }
    }
    if let Some(rest) = p.strip_prefix("cargo ") {
        if ["test", "check", "build", "clippy", "fmt --check"].iter().any(|v| starts_word(rest, v)) {
            return true;
        }
    }
    ["go test", "go vet", "pytest", "make test", "make check"].iter().any(|v| starts_word(p, v))
}

/// Command risk (spec 5.3): low only for one read-only command, medium for a project test or build, high otherwise.
/// Unknown (no command) is high.
pub fn command_risk(command: Option<&str>) -> Risk {
    let c = command.unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ");
    if c.is_empty() {
        return Risk::High;
    }
    if !has_meta(&c) {
        let mut words = c.split(' ');
        let head = words.next().unwrap_or("");
        let sub = words.next();
        if READ_ONLY_CMDS.contains(&head) {
            return Risk::Low;
        }
        if head == "git" && sub.is_some_and(|s| READ_ONLY_GIT.contains(&s)) {
            return Risk::Low;
        }
    }
    // `&&` is the only joiner a project command may use; every part must be on the project list.
    if c.split(" && ").all(|p| !has_meta(p) && is_project_cmd(p)) {
        return Risk::Medium;
    }
    Risk::High
}

// ---------------------------------------------------------------- kind (spec 5.3)

/// The words of an action id: camelCase split, lower-cased, version words (`v1`) dropped.
pub fn words_of(action: &str) -> Vec<String> {
    let mut spaced = String::with_capacity(action.len() + 4);
    let mut prev: Option<char> = None;
    for c in action.chars() {
        if c.is_ascii_uppercase() && prev.is_some_and(|p| p.is_ascii_lowercase()) {
            spaced.push('_');
        }
        spaced.push(c);
        prev = Some(c);
    }
    spaced
        .to_lowercase()
        .split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit()))
        .filter(|w| !w.is_empty())
        .filter(|w| !(w.len() > 1 && w.starts_with('v') && w[1..].chars().all(|c| c.is_ascii_digit())))
        .map(String::from)
        .collect()
}

const W_CREDENTIAL: &[&str] = &["vault", "secret", "secrets", "credential", "credentials", "password", "passwords", "token", "tokens", "apikey", "keychain"];
const W_DELETE: &[&str] = &["delete", "remove", "rm", "drop", "destroy", "wipe", "purge", "erase", "truncate"];
const W_PAY: &[&str] = &["pay", "payment", "purchase", "buy", "checkout", "charge", "transfer", "tip"];
const W_SHARE: &[&str] = &["share", "upload", "publish", "export", "release"];
const W_SEND: &[&str] = &["send", "post", "email", "mail", "reply", "notify", "broadcast", "invite", "webhook", "tweet", "message"];
const W_RUN: &[&str] = &["run", "exec", "execute", "shell", "command", "spawn", "terminal", "bash"];
const W_SITE: &[&str] = &["open", "navigate", "click", "type", "fill", "submit", "goto", "browse", "tab"];
const W_EDIT: &[&str] = &["write", "edit", "create", "update", "save", "rename", "move", "append", "replace", "set", "patch"];
const W_READ: &[&str] =
    &["read", "get", "list", "search", "find", "query", "show", "view", "fetch", "lookup", "snapshot", "status", "describe", "count", "stat", "inspect"];

/// Small changes to the person's own lists, by the last word of the action: write one down, tick it off, plan it. Each asks
/// under the kind `Edit`, so a person who is writing down five expenses can say yes once for the task. Only what adds or
/// marks: nothing that takes away, merges, connects, brings in a file, starts or stops something, or puts a setting.
const W_SMALL: &[&str] =
    &["add", "addmany", "tick", "done", "paid", "mark", "log", "record", "star", "tag", "plan", "lend", "returned", "complete", "reopen", "putoff", "talked"];
/// Words that keep an action out of [`W_SMALL`] whatever it ends in: who may do or see what, and what runs by itself.
const W_NOT_SMALL: &[&str] = &[
    "access", "admin", "agent", "allow", "app", "bot", "device", "domain", "grant", "group", "host", "hook", "key", "member", "members", "org", "origin", "permission",
    "permissions", "policy", "recipes", "role", "routine", "rule", "rules", "schedule", "server", "sharedcosts", "site", "stain", "team", "teamboard", "trust", "user", "users",
];

/// Is this local, low-risk action a small change to the person's own lists? By the action's id alone, as every kind is.
pub fn is_small_change(action: &str) -> bool {
    let words = words_of(action);
    words.len() > 1 && words.last().is_some_and(|w| W_SMALL.contains(&w.as_str())) && !words.iter().any(|w| W_NOT_SMALL.contains(&w.as_str()))
}

/// An `ActionKind` from its wire name (`detail.cardKind`).
pub fn parse_kind(v: &Value) -> Option<ActionKind> {
    serde_json::from_value(v.clone()).ok()
}

/// The kind from the words of an action id (or capability), for a request of kind `action`/`capability`, and `via`.
pub fn kind_of_action(action: &str, via: Option<&str>) -> ActionKind {
    let words = words_of(action);
    let app = words.first().map(String::as_str).unwrap_or("");
    let verbs = words.get(1..).unwrap_or(&[]);
    let has = |set: &[&str]| verbs.iter().any(|w| set.contains(&w.as_str()));
    let mcp = via == Some("mcp");
    if words.iter().any(|w| W_CREDENTIAL.contains(&w.as_str())) {
        return ActionKind::Credential;
    }
    if has(W_PAY) || app == "pay" || app == "wallet" {
        return ActionKind::Pay;
    }
    if has(W_DELETE) {
        return ActionKind::Delete;
    }
    if has(W_SHARE) {
        return ActionKind::Share;
    }
    if has(W_SEND) || app == "webhook" {
        return ActionKind::Send;
    }
    if app == "terminal" || app == "shell" || has(W_RUN) {
        return ActionKind::Run;
    }
    if app == "browser" || has(W_SITE) {
        return if mcp && app != "browser" { ActionKind::Guest } else { ActionKind::Site };
    }
    if mcp && (has(W_READ) || has(W_EDIT)) {
        return ActionKind::Guest;
    }
    if has(W_EDIT) || app == "editor" || app == "files" || app == "notes" {
        return ActionKind::Edit;
    }
    ActionKind::Other
}

/// The request's kind: a declared hint (`detail.cardKind`), the request kind, then the words of the action id.
pub fn kind_of(r: &ApprovalRequest) -> ActionKind {
    if let Some(k) = parse_kind(&r.detail["cardKind"]) {
        return k;
    }
    match r.kind {
        RequestKind::Install => return ActionKind::Install,
        RequestKind::Update => return ActionKind::Update,
        RequestKind::Credential => return ActionKind::Credential,
        RequestKind::AgentConnect => return ActionKind::Connect,
        _ => {}
    }
    let id = r.action.as_deref().or(r.capability.as_deref()).unwrap_or("");
    let kind = kind_of_action(id, r.via.as_deref());
    // `low` is what the host gives a change that stays on this computer (`risk_for`); anything that leaves it is higher.
    if kind == ActionKind::Other && r.kind == RequestKind::Action && r.risk == Risk::Low && r.via.as_deref() != Some("mcp") && is_small_change(id) {
        return ActionKind::Edit;
    }
    kind
}

// ---------------------------------------------------------------- risk and offers (spec 5.3, 5.4)

/// Which risks the matrix in spec 5.4 has a cell for, per kind (`MATRIX[kind][risk] !== ""`).
fn risk_occurs(kind: ActionKind, risk: Risk) -> bool {
    use ActionKind::*;
    !matches!((kind, risk), (Send | Delete | Share | Install, Risk::Low) | (Pay, Risk::Low | Risk::Medium))
}

/// A risk the kind cannot have is raised to the nearest one it can (pay is always high; send is never low).
pub fn risk_for_kind(kind: ActionKind, risk: Risk) -> Risk {
    if risk_occurs(kind, risk) {
        return risk;
    }
    for r in [Risk::Medium, Risk::High] {
        if r > risk && risk_occurs(kind, r) {
            return r;
        }
    }
    Risk::High
}

/// A command as it would be typed: the program and its arguments, each with a space or a quote in it in quotes.
pub fn command_line(command: &str, args: &Value) -> String {
    let quoted = |a: &str| {
        let plain = !a.is_empty() && !a.chars().any(|c| c.is_whitespace() || matches!(c, '\'' | '"'));
        if plain {
            a.to_string()
        } else {
            format!("'{}'", a.replace('\'', "'\\''"))
        }
    };
    let args = args.as_array().into_iter().flatten().filter_map(Value::as_str).map(quoted);
    std::iter::once(command.to_string()).chain(args).collect::<Vec<_>>().join(" ")
}

/// The host marked this request: a harmless command, held in by a sandbox that was seen to hold (`dispatch::held_in_check`).
pub fn held_in(r: &ApprovalRequest) -> bool {
    r.detail["heldIn"] == true
}

/// The command a `run` request carries: `detail.input.command` or `detail.input.cmd`, and with its arguments when it is held in.
fn command_of(r: &ApprovalRequest) -> Option<String> {
    let input = &r.detail["input"];
    let command = input["command"].as_str().or_else(|| input["cmd"].as_str()).map(str::trim).filter(|c| !c.is_empty())?;
    Some(if held_in(r) { command_line(command, &input["args"]) } else { command.to_string() })
}

/// The risk the host goes by for a request of `kind`: never below what the request says, pay and credential always high,
/// a command at its [`command_risk`] (high when none can be seen), raised to a risk the kind can have.
pub fn effective_risk(r: &ApprovalRequest, kind: ActionKind) -> Risk {
    let floor = match kind {
        ActionKind::Pay | ActionKind::Credential => Risk::High,
        ActionKind::Run => command_risk(command_of(r).as_deref()),
        _ => Risk::Low,
    };
    risk_for_kind(kind, r.risk.max(floor))
}

/// Does this call run a command that does more than the one a yes was given for? A yes for a kind of command that only looks
/// names the action and no command, so without this it would open every command to whoever holds it.
pub fn command_beyond(given: &ApprovalRequest, def: &mini_contract::ActionDef, input: &Value) -> bool {
    let kind = kind_of(given);
    kind == ActionKind::Run && command_call_risk(def, input) > effective_risk(given, kind)
}

/// The risk of a call that runs a command: its action's, or the [`command_risk`] of the command with its arguments when that is
/// higher.
pub fn command_call_risk(def: &mini_contract::ActionDef, input: &Value) -> Risk {
    let command = input["command"].as_str().or_else(|| input["cmd"].as_str()).map(str::trim).filter(|c| !c.is_empty());
    command_risk(command.map(|c| command_line(c, &input["args"])).as_deref()).max(crate::dispatch::risk_for(def.side_effect))
}

/// The default and longest end of an Always line made from a card (spec 6.4): low 90 days, medium 30. High risk has none
/// from a card (a lasting yes at high risk is never made from a decision).
pub fn expiry_for(risk: Risk) -> Option<(i64, i64)> {
    match risk {
        Risk::Low => Some((90 * DAY_MS, 90 * DAY_MS)),
        Risk::Medium => Some((30 * DAY_MS, 30 * DAY_MS)),
        Risk::High => None,
    }
}

/// Kinds that never get a lasting yes from a decision, at any risk (spec 5.4, "Always is only offered where undo or scope
/// is bounded").
pub fn lasting_needs_ledger(kind: ActionKind) -> bool {
    matches!(kind, ActionKind::Send | ActionKind::Pay | ActionKind::Delete | ActionKind::Share | ActionKind::Install)
}

// ---------------------------------------------------------------- offers (spec 5.4)

/// One cell of the matrix in spec 5.4: which offers exist (`T*` is the task yes bound to the Where place). `""` means the
/// risk cannot occur for the kind.
fn matrix(kind: ActionKind, risk: Risk) -> &'static str {
    use ActionKind::*;
    match (kind, risk) {
        (Send | Delete | Share, Risk::Low) => "",
        (Send | Delete | Share, Risk::Medium) => "O T* D",
        (Pay, Risk::Low | Risk::Medium) => "",
        (Edit | Guest, Risk::Low) => "O T A D",
        (Edit | Guest, Risk::Medium) => "O T* A D",
        (Run, Risk::Low) => "O T A D",
        (Run, Risk::Medium) => "O T* D",
        (Site, Risk::Low) => "O T* A D",
        (Site, Risk::Medium) => "O T* D",
        (Install, Risk::Low) => "",
        (Credential, _) => "O T* D",
        (_, _) => "O D",
    }
}

/// The matrix as text, for the table test: "O T· D", or "-" when the risk cannot occur for the kind.
pub fn matrix_cell(kind: ActionKind, risk: Risk) -> String {
    let c = matrix(kind, risk);
    if c.is_empty() {
        "-".into()
    } else {
        c.replace("T*", "T·")
    }
}

/// What a card's offers depend on besides its kind and risk (`OfferOpts` in the shell).
#[derive(Debug, Clone, Default)]
pub struct OfferOpts {
    pub flags: Vec<CardFlag>,
    pub blocked: bool,
    /// The place the task yes is bound to, in words ("northwind.example", "~/Downloads/old").
    pub bound: Option<String>,
    /// The bound place is a site host (label "Allow {host} for this task", decision `allow_task_site`). Otherwise a folder,
    /// a recipient or a command the host named in `detail.bind` ("Allow for this task, {place} only", `allow_task_where`).
    pub bound_is_site: bool,
    /// A harness card ("Allow for this conversation").
    pub harness: bool,
    /// The request belongs to a task; without one there is no task yes to give. `None` counts as a task (the shell's default).
    pub task: Option<bool>,
}

/// Middle ellipsis so a path keeps its file name and an address keeps its domain (`middleEllipsis` in the shell, the same rule).
/// Between words the cut falls on a space, so no part of a word is left on either side of it; a path, an address or a long word
/// has none near and is cut where it is. A hidden number ("•••• 4242") keeps its dots: the space in it is no place to cut. Never
/// longer than `max`.
pub fn middle_ellipsis(s: &str, max: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= max {
        return s.to_string();
    }
    let keep = max.saturating_sub(1);
    let tail = (keep * 6).div_ceil(10);
    let (mut head, mut end) = (keep - tail, chars.len() - tail);
    if chars[head] != ' ' {
        if let Some(i) = chars[..head].iter().rposition(|c| *c == ' ').filter(|i| *i > 0 && i * 2 >= head) {
            head = i;
        }
    }
    if end > 0 && chars[end - 1] != ' ' {
        if let Some(i) = chars[end..].iter().position(|c| *c == ' ').filter(|i| chars[end + i - 1] != '•' && i * 2 <= tail) {
            end += i;
        }
    }
    let before: String = chars[..head].iter().collect();
    let after: String = chars[end..].iter().collect();
    format!("{}…{}", before.trim_end_matches(' '), after.trim_start_matches(' '))
}

fn offer(id: OfferId, decision: Decision, label: impl Into<String>) -> Offer {
    Offer { id, decision, label: label.into(), bound: None, primary: None, default_expiry_ms: None, max_expiry_ms: None }
}

/// The buttons for a card, in tab order (Don't allow first, the safest first). Once and Deny are always there unless the
/// card is blocked. High risk never offers a task or a lasting yes; pay and install never do; send, pay, delete, share and
/// install never offer Always. `injection` and `stained` leave Once and Deny; `blocked` leaves Deny.
pub fn offers_for(kind: ActionKind, risk: Risk, opts: &OfferOpts) -> Vec<Offer> {
    let connect = kind == ActionKind::Connect;
    let deny = offer(OfferId::Deny, Decision::Deny, if connect { "Don't connect" } else { "Don't allow" });
    if opts.blocked {
        return vec![deny];
    }
    let risk = risk_for_kind(kind, risk);
    let cell = matrix(kind, risk);
    let mut out = vec![deny, offer(OfferId::Once, Decision::AllowOnce, if connect { "Connect" } else { "Allow once" })];
    let flagged = opts.flags.iter().any(|f| matches!(f, CardFlag::Injection | CardFlag::Stained | CardFlag::Private));
    if !flagged && opts.task.unwrap_or(true) {
        if cell.contains("T*") {
            // A bound task yes needs a place to bind to; without one there is no task yes (never an unbound one in its stead).
            if let Some(bound) = &opts.bound {
                let label = if opts.harness {
                    "Allow for this conversation".to_string()
                } else if opts.bound_is_site {
                    format!("Allow {bound} for this task")
                } else {
                    format!("Allow for this task, {} only", middle_ellipsis(bound, 40))
                };
                let decision = if opts.bound_is_site { Decision::AllowTaskSite } else { Decision::AllowTaskWhere };
                let mut o = offer(OfferId::Task, decision, label);
                o.bound = Some(bound.clone());
                out.push(o);
            }
        } else if cell.contains('T') {
            let label = if opts.harness { "Allow for this conversation" } else { "Allow for this task" };
            out.push(offer(OfferId::Task, Decision::AllowTask, label));
        }
    }
    if let (false, true, Some((default_ms, max_ms)), false) = (flagged, cell.contains('A'), expiry_for(risk), opts.harness) {
        let mut o = offer(OfferId::Always, Decision::AllowAlways, "Always for this…");
        o.default_expiry_ms = Some(default_ms);
        o.max_expiry_ms = Some(max_ms);
        out.push(o);
    }
    // Primary: the task yes at low risk, once at medium and high. Deny is never primary.
    let primary = if risk == Risk::Low { out.iter().position(|o| o.id == OfferId::Task).or_else(|| out.iter().position(|o| o.id == OfferId::Once)) } else { out.iter().position(|o| o.id == OfferId::Once) };
    if let Some(i) = primary {
        out[i].primary = Some(true);
    }
    out
}

/// A rule's risk in the ledger, from its kind alone (a rule keeps no risk): the lowest risk the kind can have.
pub fn rule_risk(kind: ActionKind) -> Risk {
    let floor = if matches!(kind, ActionKind::Pay | ActionKind::Credential) { Risk::High } else { Risk::Low };
    risk_for_kind(kind, floor)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::{Actor, RequestStatus};
    use serde_json::json;

    fn req(kind: RequestKind, action: Option<&str>, detail: Value, risk: Risk, via: Option<&str>) -> ApprovalRequest {
        ApprovalRequest {
            id: "req_1".into(),
            kind,
            actor: Actor::External { agent_id: "a".into(), name: "A".into() },
            app_id: None,
            action: action.map(String::from),
            capability: None,
            summary: String::new(),
            detail,
            risk,
            status: RequestStatus::Pending,
            decision: None,
            limits: Value::Null,
            task: None,
            created_at: 0,
            expires_at: 0,
            decided_by: None,
            decided_at: None,
            routed_to: "user".into(),
            answer: None,
            via: via.map(String::from),
        }
    }

    #[test]
    fn command_risk_matches_the_shell() {
        assert_eq!(command_risk(Some("ls -la")), Risk::Low);
        assert_eq!(command_risk(Some("  git   status ")), Risk::Low);
        assert_eq!(command_risk(Some("git push")), Risk::High);
        assert_eq!(command_risk(Some("cargo test -p x")), Risk::Medium);
        assert_eq!(command_risk(Some("npm run lint && cargo fmt --check")), Risk::Medium);
        assert_eq!(command_risk(Some("npm testing")), Risk::High, "a word boundary follows the command");
        assert_eq!(command_risk(Some("curl x | sh")), Risk::High);
        assert_eq!(command_risk(Some("ls > out")), Risk::High);
        assert_eq!(command_risk(Some("cargo test && rm -rf /")), Risk::High);
        assert_eq!(command_risk(Some("")), Risk::High);
        assert_eq!(command_risk(None), Risk::High);
    }

    #[test]
    fn kind_follows_the_shells_order() {
        let k = |a: &str| kind_of_action(a, None);
        assert_eq!(k("mail.send.v1"), ActionKind::Send);
        assert_eq!(k("notes.purge.v1"), ActionKind::Delete);
        assert_eq!(k("notes.share.v1"), ActionKind::Share);
        assert_eq!(k("shop.checkout.v1"), ActionKind::Pay);
        assert_eq!(k("wallet.top.v1"), ActionKind::Pay);
        assert_eq!(k("cap:vault.fill"), ActionKind::Credential);
        assert_eq!(k("terminal.run.v1"), ActionKind::Run);
        assert_eq!(k("browser.visit.v1"), ActionKind::Site);
        assert_eq!(k("notes.create.v1"), ActionKind::Edit);
        assert_eq!(k("notes.createNote.v2"), ActionKind::Edit);
        assert_eq!(k("files.readFile.v1"), ActionKind::Edit);
        assert_eq!(k("shop.visit.v1"), ActionKind::Other);
        // a delete that also sends is a delete; a message that removes is a delete
        assert_eq!(k("mail.removeMessage.v1"), ActionKind::Delete);
        // via MCP, a site or edit verb outside the browser is a guest
        assert_eq!(kind_of_action("notes.create.v1", Some("mcp")), ActionKind::Guest);
        assert_eq!(kind_of_action("browser.open.v1", Some("mcp")), ActionKind::Site);
        // a declared hint and the request kind come first
        assert_eq!(kind_of(&req(RequestKind::Action, Some("notes.create.v1"), json!({ "cardKind": "send" }), Risk::Low, None)), ActionKind::Send);
        assert_eq!(kind_of(&req(RequestKind::Install, Some("notes.create.v1"), json!({}), Risk::Low, None)), ActionKind::Install);
        assert_eq!(kind_of(&req(RequestKind::AgentConnect, None, json!({}), Risk::Low, None)), ActionKind::Connect);
    }

    #[test]
    fn effective_risk_is_never_below_the_requests_and_respects_the_kind() {
        let r = |action: &str, detail: Value, risk: Risk| {
            let r = req(RequestKind::Action, Some(action), detail, risk, None);
            effective_risk(&r, kind_of(&r))
        };
        assert_eq!(r("notes.create.v1", json!({}), Risk::Low), Risk::Low);
        assert_eq!(r("notes.create.v1", json!({}), Risk::High), Risk::High);
        assert_eq!(r("shop.checkout.v1", json!({}), Risk::Low), Risk::High, "pay is always high");
        assert_eq!(r("mail.send.v1", json!({}), Risk::Low), Risk::Medium, "send is never low");
        assert_eq!(r("terminal.run.v1", json!({ "input": { "command": "ls" } }), Risk::Low), Risk::Low);
        assert_eq!(r("terminal.run.v1", json!({ "input": { "cmd": "cargo test" } }), Risk::Low), Risk::Medium);
        assert_eq!(r("terminal.run.v1", json!({}), Risk::Low), Risk::High, "no command seen is high");
        assert_eq!(effective_risk(&req(RequestKind::Credential, None, json!({}), Risk::Low, None), ActionKind::Credential), Risk::High);
    }

    #[test]
    fn expiry_and_kind_limits() {
        assert_eq!(expiry_for(Risk::Low), Some((90 * DAY_MS, 90 * DAY_MS)));
        assert_eq!(expiry_for(Risk::Medium), Some((30 * DAY_MS, 30 * DAY_MS)));
        assert_eq!(expiry_for(Risk::High), None);
        for k in [ActionKind::Send, ActionKind::Pay, ActionKind::Delete, ActionKind::Share, ActionKind::Install] {
            assert!(lasting_needs_ledger(k));
        }
        assert!(!lasting_needs_ledger(ActionKind::Edit));
        assert_eq!(risk_for_kind(ActionKind::Pay, Risk::Low), Risk::High);
        assert_eq!(risk_for_kind(ActionKind::Delete, Risk::Low), Risk::Medium);
        assert_eq!(risk_for_kind(ActionKind::Edit, Risk::Low), Risk::Low);
        assert_eq!(TASK_YES_MAX_MS, 8 * 60 * 60 * 1000);
    }

    /// The matrix in spec 5.4, cell for cell.
    #[test]
    fn the_matrix_is_the_specs() {
        use ActionKind::*;
        let rows = [
            (Send, ["-", "O T· D", "O D"]),
            (Pay, ["-", "-", "O D"]),
            (Delete, ["-", "O T· D", "O D"]),
            (Edit, ["O T A D", "O T· A D", "O D"]),
            (Run, ["O T A D", "O T· D", "O D"]),
            (Site, ["O T· A D", "O T· D", "O D"]),
            (Share, ["-", "O T· D", "O D"]),
            (Install, ["-", "O D", "O D"]),
            (Guest, ["O T A D", "O T· A D", "O D"]),
            (Credential, ["O T· D", "O T· D", "O T· D"]),
            (Connect, ["O D", "O D", "O D"]),
            (Update, ["O D", "O D", "O D"]),
            (Other, ["O D", "O D", "O D"]),
        ];
        for (kind, cells) in rows {
            for (risk, want) in [Risk::Low, Risk::Medium, Risk::High].into_iter().zip(cells) {
                assert_eq!(matrix_cell(kind, risk), want, "{kind:?} {risk:?}");
                assert_eq!(matrix(kind, risk).is_empty(), !risk_occurs(kind, risk), "{kind:?} {risk:?}");
            }
        }
    }

    /// `offers_for` gives the shell's `offersFor` list for every case in sdk/js/contract/trust-offers.cases.json (read at test
    /// time: the shell may add cases).
    #[test]
    fn offers_equal_the_shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/trust-offers.cases.json");
        let text = std::fs::read_to_string(&path).expect("sdk/js/contract/trust-offers.cases.json");
        let file: Value = serde_json::from_str(&text).unwrap();
        let cases = file["cases"].as_array().expect("cases");
        assert!(cases.len() >= 351, "{}", cases.len());
        for c in cases {
            let kind: ActionKind = serde_json::from_value(c["kind"].clone()).unwrap();
            let risk: Risk = serde_json::from_value(c["risk"].clone()).unwrap();
            let o = &c["opts"];
            let opts = OfferOpts {
                flags: o["flags"].as_array().map(|l| l.iter().filter_map(|f| serde_json::from_value(f.clone()).ok()).collect()).unwrap_or_default(),
                blocked: o["blocked"] == true,
                bound: o["bound"].as_str().map(String::from),
                bound_is_site: o["boundIsSite"] == true,
                harness: o["harness"] == true,
                task: o["task"].as_bool(),
            };
            let got = serde_json::to_value(offers_for(kind, risk, &opts)).unwrap();
            assert_eq!(got, c["offers"], "{kind:?} {risk:?} {o}");
        }
    }

    #[test]
    fn invariants_of_the_offers() {
        use ActionKind::*;
        let all = [Send, Pay, Delete, Edit, Run, Site, Share, Install, Guest, Credential, Connect, Update, Other];
        let bound = OfferOpts { bound: Some("x.example".into()), ..Default::default() };
        for kind in all {
            for risk in [Risk::Low, Risk::Medium, Risk::High] {
                let ids: Vec<OfferId> = offers_for(kind, risk, &bound).into_iter().map(|o| o.id).collect();
                assert!(ids.contains(&OfferId::Once) && ids.contains(&OfferId::Deny), "{kind:?} {risk:?}");
                if risk_for_kind(kind, risk) == Risk::High && kind != Credential {
                    assert!(!ids.contains(&OfferId::Task) && !ids.contains(&OfferId::Always), "{kind:?} {risk:?}");
                }
                if matches!(kind, Pay | Install) {
                    assert!(!ids.contains(&OfferId::Task) && !ids.contains(&OfferId::Always));
                }
                if lasting_needs_ledger(kind) {
                    assert!(!ids.contains(&OfferId::Always));
                }
                for flag in [CardFlag::Injection, CardFlag::Stained, CardFlag::Private] {
                    let flagged = OfferOpts { flags: vec![flag], ..bound.clone() };
                    let ids: Vec<OfferId> = offers_for(kind, risk, &flagged).into_iter().map(|o| o.id).collect();
                    assert_eq!(ids, [OfferId::Deny, OfferId::Once], "{kind:?} {risk:?} {flag:?}");
                }
                let blocked = OfferOpts { blocked: true, ..bound.clone() };
                assert_eq!(offers_for(kind, risk, &blocked).into_iter().map(|o| o.id).collect::<Vec<_>>(), [OfferId::Deny]);
            }
        }
    }
}
