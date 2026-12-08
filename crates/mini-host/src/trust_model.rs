//! Trust (TRUST-HOST.md): the host's model of a request's kind and risk, and how long a yes may last. Pure, no I/O.
//!
//! `kind_of`, `command_risk`, `risk_for_kind` and `expiry_for` are ports of `kindOf`, `commandRisk`, `riskForKind` and
//! `expiryFor` in `ui/shell/src/state/trustModel.ts`, with the same order and word lists, so the shell and the host name
//! the same kind and risk for the same request.

use mini_contract::{ActionKind, ApprovalRequest, RequestKind, Risk};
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
    kind_of_action(id, r.via.as_deref())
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

/// The command a `run` request carries: `detail.input.command` or `detail.input.cmd`.
fn command_of(r: &ApprovalRequest) -> Option<&str> {
    let input = &r.detail["input"];
    input["command"].as_str().or_else(|| input["cmd"].as_str()).map(str::trim).filter(|c| !c.is_empty())
}

/// The risk the host goes by for a request of `kind`: never below what the request says, pay and credential always high,
/// a command at its [`command_risk`] (high when none can be seen), raised to a risk the kind can have.
pub fn effective_risk(r: &ApprovalRequest, kind: ActionKind) -> Risk {
    let floor = match kind {
        ActionKind::Pay | ActionKind::Credential => Risk::High,
        ActionKind::Run => command_risk(command_of(r)),
        _ => Risk::Low,
    };
    risk_for_kind(kind, r.risk.max(floor))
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
}
