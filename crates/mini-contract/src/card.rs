//! Trust (TRUST-SPEC.md 5.2, 5.8; TRUST-HOST.md Part 2): the approval card the host builds for a request
//! (`detail.card`), the optional manifest hint `ActionDef.card`, a stained call's `stain`, and a ledger-made line's
//! constraints. The card mirrors `ApprovalCard` in `ui/shell/src/state/trustModel.ts` field for field (camelCase JSON).

use crate::{ActionKind, Decision, Risk};
use serde::{Deserialize, Serialize};
use serde_json::Value;

// ---------------------------------------------------------------- the card (spec 5.2)

/// What Undo can promise. Unknown collapses to `no` (spec 5.7).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UndoState {
    Undoable,
    Partly,
    No,
    Readonly,
}

/// Who stated a cell: Mini, or the agent (a harness card, rendered with a "from {agent}" tag).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CellSource {
    Mini,
    Agent,
}

/// One of the four cells: a headline (at most 40 characters before middle-ellipsis) and an optional line under it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CardCell {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub: Option<String>,
    pub source: CellSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unknown: Option<bool>,
}

/// The Undo cell: a cell with its state and, for an undo with a window, when it closes (ms epoch).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UndoCell {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub: Option<String>,
    pub source: CellSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unknown: Option<bool>,
    pub state: UndoState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub until: Option<i64>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OfferId {
    Once,
    Task,
    Always,
    Deny,
}

/// One button on the card (spec 5.4, 5.5).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub id: OfferId,
    pub decision: Decision,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bound: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub primary: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_expiry_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_expiry_ms: Option<i64>,
}

/// A flag on the card. `stained` (TRUST-HOST.md Part 2) acts like `injection`: only Allow once and Don't allow.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum CardFlag {
    Injection,
    Stained,
    /// The call would show others something private the task read (`ApprovalCard::private`): only Allow once and Don't allow.
    Private,
    OutsideOrg,
    Public,
    Sudo,
    NewSite,
    MixedScript,
    LegacyExpired,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CardBecause {
    pub text: String,
    /// `you` | `run` | `agent` | `org`
    pub by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CardWho {
    /// `agent` | `external` | `harness` | `app`
    pub kind: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
}

/// A guest's card (TRUST-HOST.md Part 5): the external agent knocking on a pane over MCP, the pane, the rule an Always would
/// make there (`{appprefix}.*` for that agent only), and the MCP session the call came in.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CardGuest {
    /// The external agent's id (`ag_…`).
    pub agent_id: String,
    /// The pane, in words ("Notes").
    pub pane: String,
    /// What an Always for this pane covers: the pane's app prefix, `notes.*`.
    pub pattern: String,
    /// `read` or `edit`: the verb of the scope sentence, "Let Claude Code edit in Notes".
    pub verb: String,
    /// The MCP session id (the request's task), when the call came in one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    /// When the host first saw that session (ms epoch).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_started_at: Option<i64>,
}

/// Agent IDs (Labs `labs.agentids`, TRUST-HOST.md Part 2): the identity an MCP tool call will sign in to its server with,
/// when that server is configured with `wag`. Information only: it never changes whether the call asks or what the card
/// offers.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CardAgentId {
    /// The line the card shows: "Signs in to tickets with its own agent ID (agent/dev.mini.agent)".
    pub text: String,
    /// The MCP server, as configured.
    pub server: String,
    /// The agent the grant would name, `agent/<name>` (`agent/mini` for the person and Mini itself).
    pub agent: String,
    /// The grant's full subject (`wimse://<issuer host>/agent/<name>`), when Mini has an issuer address.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject: Option<String>,
    /// The server's workspace fence: the workspaces whose agents may get an ID (empty: any workspace, not sent).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub workspaces: Vec<String>,
    /// The agent works outside the fence, so it gets no ID for this server here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outside: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CardPreview {
    /// `text` | `diff` | `command` | `list` | `capabilities`
    pub kind: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub more: Option<u64>,
}

/// A short list on the card of a call that is asked every time (CONTRACT § 4.2): "Sends 10 requests" and their names, "To" and the
/// servers. Words from the app's worker and the host, never the agent's.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CardFacts {
    pub title: String,
    pub lines: Vec<String>,
    /// How many more there are than `lines` names.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub more: Option<u64>,
}

/// The approval card (spec 5.2, `v: 1`), stored at `ApprovalRequest.detail.card`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalCard {
    pub v: u8,
    pub kind: ActionKind,
    /// Never lower than the request's risk.
    pub risk: Risk,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub risk_class: Option<String>,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub because: Option<CardBecause>,
    pub who: CardWho,
    pub what: CardCell,
    pub r#where: CardCell,
    pub cost: CardCell,
    pub undo: UndoCell,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<CardPreview>,
    /// What a call that is asked every time will do, in lists the person reads at a glance.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub facts: Vec<CardFacts>,
    /// Sentences under the lists: "3 of them change data: Create user, Update user and Delete user."
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fact_notes: Vec<String>,
    pub offers: Vec<Offer>,
    /// When set, only Don't allow exists (pay with no stated amount).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked: Option<String>,
    pub flags: Vec<CardFlag>,
    /// The line under the cells for a flag that needs words (a stained call: "Has text from … that would be sent to …").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// The line for the flag `private`: which fact, from which app, and who would see it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub private: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
    pub routed_to: String,
    pub expires_at: i64,
    /// A guest's card (kind `guest`, an external agent over MCP): who, which pane and what Always would make.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guest: Option<CardGuest>,
    /// Agent IDs (Labs): who an MCP tool call signs in to its server as. Information only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<CardAgentId>,
}

impl ApprovalCard {
    /// Is an offer with this id on the card?
    pub fn offers_id(&self, id: OfferId) -> bool {
        self.offers.iter().any(|o| o.id == id)
    }
}

// ---------------------------------------------------------------- manifest hints (spec 5.8)

/// `ActionDef.card.undo`: what the app author says Undo can do.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UndoHint {
    pub state: UndoState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window_ms: Option<i64>,
}

/// `ActionDef.card.cost.money`: the input keys that hold the amount, its currency and a fee.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MoneyHint {
    pub amount_from: String,
    pub currency_from: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fee_from: Option<String>,
}

/// `ActionDef.card.cost`: one of `{ money }`, `{ dataOut: true }` or `{ free: true }`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CostHint {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub money: Option<MoneyHint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_out: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub free: Option<bool>,
}

/// The optional `card` hint of an action (spec 5.8, all fields optional and additive).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ActionCardHint {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<ActionKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undo: Option<UndoHint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost: Option<CostHint>,
    /// Extra declared input keys for Where, with the same roles as `url` and `path`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub where_from: Vec<String>,
}

// ---------------------------------------------------------------- private facts (docs/design/agent-private-facts.md)

/// The most facts a private note names; the rest are counted in `more`.
pub const MAX_PRIVATE_FACTS: usize = 3;

/// One fact the task read: its words, and where they were read ("your Schedule").
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrivateFact {
    pub text: String,
    pub from: String,
}

/// What a call would show to others that only the person sees now. Kept on the request as `detail.private`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrivateNote {
    pub facts: Vec<PrivateFact>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub more: Option<u32>,
    /// Who would see it, to start a sentence: "Everyone in Launch".
    pub seen_by: String,
}

impl PrivateNote {
    pub fn parse(v: &Value) -> Result<PrivateNote, String> {
        let n: PrivateNote = serde_json::from_value(v.clone()).map_err(|_| "private must be { facts: [{ text, from }], more?, seenBy }".to_string())?;
        let fits = |s: &str, max: usize| !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control);
        if n.facts.is_empty() || n.facts.len() > MAX_PRIVATE_FACTS || n.facts.iter().any(|f| !fits(&f.text, 80) || !fits(&f.from, 60)) {
            return Err(format!("private.facts must name 1 to {MAX_PRIVATE_FACTS} facts, each one short line"));
        }
        if !fits(&n.seen_by, 100) {
            return Err("private.seenBy must be one short line".into());
        }
        Ok(n)
    }
}

// ---------------------------------------------------------------- stain (TRUST-HOST.md Part 2)

/// The most sites a stain names as its sources.
pub const MAX_STAIN_FROM: usize = 8;

/// The most marked values a stain's `washed` counts.
pub const MAX_STAIN_VALUES: u32 = 64;

/// A stained call: its input carries text from the sites `from` that would reach the site `to`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Stain {
    pub from: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
    /// How many of the call's marked values the person washed earlier in the run, as Mini's Agent counts them. Words on the
    /// card only: it never changes what the card offers or whether the call asks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub washed: Option<StainWashed>,
    /// How many of the call's marked values the person vouched for on this very step, as Mini's Agent counts them (a vouch
    /// covers one send). Words on the card, and the ledger's "Vouched by you" record once the person allows it once; it never
    /// changes what the card offers or whether the call asks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vouched: Option<StainWashed>,
    /// `"host"` when the host found the stain by itself (Labs Stain: a page's address in the call's input matched the run's
    /// origin index) rather than the caller declaring it. Set by the host only: a caller's `stain` that names it is refused.
    #[serde(default, rename = "foundBy", skip_serializing_if = "Option::is_none")]
    pub found_by: Option<String>,
    /// The values in the call's input the host matched to a page the run read (Labs Stain, a host-found stain only): at most
    /// [`MAX_STAIN_LISTED`], in input order. Words for the person's approval surface only: they are already in the input the
    /// person approves, and they never change what the card offers or whether the call asks. Set by the host only: a caller's
    /// `stain` that names them is refused. Absent on requests made before the host listed them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub values: Option<Vec<StainValue>>,
    /// How many more matched values there were than `values` lists (absent when it lists them all).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub more: Option<u32>,
}

/// The most matched values a host-found stain lists (`Stain::values`); the rest are counted in `Stain::more`.
pub const MAX_STAIN_LISTED: usize = 8;

/// The longest value or input path a listed value keeps (characters); a longer one is cut and ends in `…`.
pub const MAX_STAIN_VALUE_CHARS: usize = 120;

/// What kind of token a listed value is.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum StainValueKind {
    /// An email address.
    Address,
    /// An http(s) link.
    Link,
    /// An amount with its currency (`EUR 22.00`).
    Amount,
    /// A bank account number.
    Iban,
    /// A phone number.
    Phone,
    /// A payment card number, shown by its last four digits only (`•••• 4242`): the host keeps a hash of its digits, never
    /// the digits.
    Card,
    /// A bank routing number: a US ABA routing number (`•••••• 021`) or a UK sort code (`••-34-56`), shown masked only:
    /// the host keeps a hash of its digits, never the digits.
    Routing,
}

/// One value the host matched: its kind, the token as the host keeps it (a card number as its last four digits,
/// `•••• 4242`, a routing number masked, `•••••• 021` or `••-34-56`), the input path where it is (`to`, `body`, `recipients[1]`), and the site or sites (at most [`MAX_STAIN_FROM`]) whose page gave it to the run.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StainValue {
    pub kind: StainValueKind,
    pub value: String,
    pub at: String,
    pub from: Vec<String>,
}

impl StainValue {
    fn parse(v: &Value) -> Result<StainValue, String> {
        let bad = || "each of stain.values must be { kind, value, at, from }".to_string();
        let o = v.as_object().ok_or_else(bad)?;
        if o.keys().any(|k| !matches!(k.as_str(), "kind" | "value" | "at" | "from")) {
            return Err(bad());
        }
        let kind: StainValueKind = serde_json::from_value(o.get("kind").cloned().unwrap_or(Value::Null)).map_err(|_| bad())?;
        let text = |k: &str| o.get(k).and_then(Value::as_str).filter(|s| s.chars().count() <= MAX_STAIN_VALUE_CHARS).map(str::to_string);
        let (Some(value), Some(at)) = (text("value"), text("at")) else { return Err(bad()) };
        let from = o.get("from").and_then(Value::as_array).ok_or_else(bad)?;
        if from.is_empty() || from.len() > MAX_STAIN_FROM {
            return Err(bad());
        }
        let from = from.iter().map(|h| h.as_str().filter(|h| is_lower_host(h)).map(str::to_string).ok_or_else(bad)).collect::<Result<Vec<_>, _>>()?;
        Ok(StainValue { kind, value, at, from })
    }
}

/// The only value of [`Stain::found_by`]: the host noticed the stain by itself.
pub const STAIN_FOUND_BY_HOST: &str = "host";

/// `count` of the call's `of` marked values were washed, or vouched for (1 <= count <= of <= 64).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct StainWashed {
    pub count: u32,
    pub of: u32,
}

/// A lower-case host name: letters, digits, `-` and `.`, labels not empty, at most 253 characters.
pub fn is_lower_host(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 253
        && s.split('.').all(|l| !l.is_empty() && l.len() <= 63 && !l.starts_with('-') && !l.ends_with('-'))
        && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
}

impl Stain {
    /// `{ from: string[] (1 to 8 lower-case hosts), to?: string (a lower-case host), washed?: { count, of }, vouched?: { count,
    /// of } }` and nothing else; with both counts, the same `of` and a value counted once. The message says what is wrong.
    /// This is the caller's shape: `foundBy` is the host's own mark and is refused here (see [`Stain::parse_stored`]).
    pub fn parse(v: &Value) -> Result<Stain, String> {
        Self::parse_with(v, false)
    }

    /// [`Stain::parse`] for a stain the host already keeps on a request (`detail.stain`), which may also carry the host's own
    /// mark `foundBy: "host"`.
    pub fn parse_stored(v: &Value) -> Result<Stain, String> {
        Self::parse_with(v, true)
    }

    fn parse_with(v: &Value, stored: bool) -> Result<Stain, String> {
        let o = v.as_object().ok_or("stain must be an object")?;
        if let Some(k) = o.keys().find(|k| !(matches!(k.as_str(), "from" | "to" | "washed" | "vouched") || stored && matches!(k.as_str(), "foundBy" | "values" | "more"))) {
            return Err(format!("stain has an unknown field {k}"));
        }
        let list = o.get("from").and_then(Value::as_array).ok_or("stain.from must be a list of sites")?;
        if list.is_empty() || list.len() > MAX_STAIN_FROM {
            return Err(format!("stain.from must name 1 to {MAX_STAIN_FROM} sites"));
        }
        let mut from = Vec::with_capacity(list.len());
        for s in list {
            match s.as_str() {
                Some(h) if is_lower_host(h) => {
                    if !from.iter().any(|x: &String| x == h) {
                        from.push(h.to_string());
                    }
                }
                _ => return Err("each of stain.from must be a lower-case host".into()),
            }
        }
        let to = match o.get("to") {
            None | Some(Value::Null) => None,
            Some(Value::String(h)) if is_lower_host(h) => Some(h.clone()),
            Some(_) => return Err("stain.to must be a lower-case host".into()),
        };
        let washed = match o.get("washed") {
            None | Some(Value::Null) => None,
            Some(w) => Some(StainWashed::parse(w, "washed")?),
        };
        let vouched = match o.get("vouched") {
            None | Some(Value::Null) => None,
            Some(w) => Some(StainWashed::parse(w, "vouched")?),
        };
        if let (Some(w), Some(v)) = (washed, vouched) {
            if w.of != v.of || w.count + v.count > w.of {
                return Err("stain.washed and stain.vouched count the same values, each at most once".into());
            }
        }
        let found_by = match o.get("foundBy") {
            None | Some(Value::Null) => None,
            Some(Value::String(f)) if f == STAIN_FOUND_BY_HOST => Some(f.clone()),
            Some(_) => return Err("stain.foundBy must be \"host\"".into()),
        };
        let values = match o.get("values") {
            None | Some(Value::Null) => None,
            Some(Value::Array(list)) if list.len() <= MAX_STAIN_LISTED => Some(list.iter().map(StainValue::parse).collect::<Result<Vec<_>, _>>()?),
            Some(_) => return Err(format!("stain.values must list at most {MAX_STAIN_LISTED} values")),
        };
        let more = match o.get("more") {
            None | Some(Value::Null) => None,
            Some(n) => Some(n.as_u64().filter(|n| *n >= 1 && *n <= u64::from(u32::MAX)).ok_or("stain.more must be a count of at least 1")? as u32),
        };
        Ok(Stain { from, to, washed, vouched, found_by, values, more })
    }
}

impl StainWashed {
    fn parse(v: &Value, field: &str) -> Result<StainWashed, String> {
        let bad = || format!("stain.{field} must be {{ count, of }} with 1 <= count <= of <= {MAX_STAIN_VALUES}");
        let o = v.as_object().ok_or_else(bad)?;
        if o.keys().any(|k| !matches!(k.as_str(), "count" | "of")) {
            return Err(bad());
        }
        let n = |k: &str| o.get(k).and_then(Value::as_u64).filter(|n| *n <= u64::from(MAX_STAIN_VALUES)).map(|n| n as u32);
        match (n("count"), n("of")) {
            (Some(count), Some(of)) if count >= 1 && count <= of => Ok(StainWashed { count, of }),
            _ => Err(bad()),
        }
    }
}

// ---------------------------------------------------------------- ledger-made lines (spec 6.8)

/// A pay line's cap: it covers one payment of at most `value` in `currency` (an ISO 4217 code, upper-case).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AmountMax {
    pub value: f64,
    pub currency: String,
}

/// What a rule made in the ledger is limited to, beyond its action and place. Kept in `rules.meta_json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RuleConstraints {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub amount_max: Option<AmountMax>,
    /// The one external agent (`ag_…`) the line is for: a guest's pane scope (TRUST-HOST.md Part 5). Another agent's call is
    /// never covered by it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
}

impl RuleConstraints {
    pub fn is_empty(&self) -> bool {
        self.amount_max.is_none() && self.agent.is_none()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_private_note_names_one_to_three_short_facts_and_who_would_see_them() {
        let fact = json!({ "text": "Dentist, Dr Rao", "from": "your Schedule" });
        let ok = PrivateNote::parse(&json!({ "facts": [fact], "more": 2, "seenBy": "Everyone in Launch" })).unwrap();
        assert_eq!((ok.facts[0].text.as_str(), ok.more, ok.seen_by.as_str()), ("Dentist, Dr Rao", Some(2), "Everyone in Launch"));
        for bad in [
            json!({ "facts": [], "seenBy": "x" }),
            json!({ "facts": [fact, fact, fact, fact], "seenBy": "x" }),
            json!({ "facts": [fact] }),
            json!({ "facts": [fact], "seenBy": " " }),
            json!({ "facts": [{ "text": "two\nlines", "from": "Notes" }], "seenBy": "x" }),
            json!({ "facts": [{ "text": "a".repeat(81), "from": "Notes" }], "seenBy": "x" }),
            json!({ "facts": [fact], "seenBy": "x", "extra": 1 }),
            json!("Dentist"),
        ] {
            assert!(PrivateNote::parse(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_stain_takes_one_to_eight_lower_case_hosts_and_nothing_else() {
        let s = Stain::parse(&json!({ "from": ["mail.example", "docs.example", "mail.example"], "to": "evil.example" })).unwrap();
        assert_eq!(
            s,
            Stain { from: vec!["mail.example".into(), "docs.example".into()], to: Some("evil.example".into()), washed: None, vouched: None, found_by: None, values: None, more: None }
        );
        assert!(Stain::parse(&json!({ "from": ["a.example"] })).unwrap().to.is_none());
        let w = Stain::parse(&json!({ "from": ["a.example"], "washed": { "count": 2, "of": 3 } })).unwrap();
        assert_eq!(w.washed, Some(StainWashed { count: 2, of: 3 }));
        let v = Stain::parse(&json!({ "from": ["a.example"], "washed": { "count": 1, "of": 3 }, "vouched": { "count": 2, "of": 3 } })).unwrap();
        assert_eq!(v.vouched, Some(StainWashed { count: 2, of: 3 }));
        for bad in [
            json!({}),
            json!({ "from": [] }),
            json!({ "from": "a.example" }),
            json!({ "from": ["A.example"] }),
            json!({ "from": ["a.example/x"] }),
            json!({ "from": ["a..example"] }),
            json!({ "from": ["a.example"], "to": "B.example" }),
            json!({ "from": ["a.example"], "why": "x" }),
            json!({ "from": ["a.example"], "foundBy": "host" }),
            json!({ "from": ["a.example"], "values": [] }),
            json!({ "from": ["a.example"], "more": 1 }),
            json!({ "from": ["a.example"], "washed": { "count": 0, "of": 3 } }),
            json!({ "from": ["a.example"], "washed": { "count": 4, "of": 3 } }),
            json!({ "from": ["a.example"], "washed": { "count": 1, "of": 65 } }),
            json!({ "from": ["a.example"], "washed": { "count": 1 } }),
            json!({ "from": ["a.example"], "washed": { "count": 1, "of": 2, "by": "x" } }),
            json!({ "from": ["a.example"], "washed": 2 }),
            json!({ "from": ["a.example"], "vouched": { "count": 0, "of": 1 } }),
            json!({ "from": ["a.example"], "vouched": { "count": 2, "of": 1 } }),
            json!({ "from": ["a.example"], "washed": { "count": 2, "of": 3 }, "vouched": { "count": 2, "of": 3 } }),
            json!({ "from": ["a.example"], "washed": { "count": 1, "of": 3 }, "vouched": { "count": 1, "of": 2 } }),
            json!({ "from": (0..9).map(|i| format!("h{i}.example")).collect::<Vec<_>>() }),
            json!("a.example"),
        ] {
            assert!(Stain::parse(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_a_stored_stain_carries_the_hosts_own_mark() {
        let found = json!({ "from": ["a.example"], "foundBy": "host" });
        assert!(Stain::parse(&found).is_err(), "a caller cannot say the host found it");
        let s = Stain::parse_stored(&found).unwrap();
        assert_eq!(s.found_by.as_deref(), Some(STAIN_FOUND_BY_HOST));
        assert_eq!(serde_json::to_value(&s).unwrap(), found, "it round-trips as foundBy");
        assert!(Stain::parse_stored(&json!({ "from": ["a.example"], "foundBy": "agent" })).is_err());
        let plain = Stain::parse_stored(&json!({ "from": ["a.example"] })).unwrap();
        assert!(plain.found_by.is_none());
        assert_eq!(serde_json::to_value(&plain).unwrap(), json!({ "from": ["a.example"] }), "no foundBy when the caller declared it");
    }

    #[test]
    fn a_stored_stain_may_list_the_values_the_host_matched() {
        let v = json!({ "kind": "address", "value": "refunds@claims.example", "at": "to", "from": ["harbourferries.example"] });
        let stored = json!({ "from": ["harbourferries.example"], "foundBy": "host", "values": [v.clone()], "more": 3 });
        assert!(Stain::parse(&stored).is_err(), "a caller cannot list the host's values");
        let s = Stain::parse_stored(&stored).unwrap();
        let listed = s.values.as_ref().unwrap();
        assert_eq!((listed[0].kind, listed[0].at.as_str(), s.more), (StainValueKind::Address, "to", Some(3)));
        assert_eq!(serde_json::to_value(&s).unwrap(), stored, "it round-trips");
        // A request made before the host listed values reads as none, and writes none.
        let old = Stain::parse_stored(&json!({ "from": ["a.example"], "foundBy": "host" })).unwrap();
        assert_eq!((old.values.is_none(), old.more), (true, None));
        assert!(serde_json::to_value(&old).unwrap().get("values").is_none());
        for kind in ["link", "amount", "iban", "phone", "card", "routing"] {
            assert!(Stain::parse_stored(&json!({ "from": ["a.example"], "values": [{ "kind": kind, "value": "x", "at": "body", "from": ["a.example"] }] })).is_ok());
        }
        let long = "x".repeat(MAX_STAIN_VALUE_CHARS + 1);
        for bad in [
            json!({ "from": ["a.example"], "values": [{ "kind": "email", "value": "x", "at": "to", "from": ["a.example"] }] }),
            json!({ "from": ["a.example"], "values": [{ "kind": "address", "value": long, "at": "to", "from": ["a.example"] }] }),
            json!({ "from": ["a.example"], "values": [{ "kind": "address", "value": "x", "at": "to", "from": [] }] }),
            json!({ "from": ["a.example"], "values": [{ "kind": "address", "value": "x", "at": "to", "from": ["A.example"] }] }),
            json!({ "from": ["a.example"], "values": [{ "kind": "address", "value": "x", "from": ["a.example"] }] }),
            json!({ "from": ["a.example"], "values": [{ "kind": "address", "value": "x", "at": "to", "from": ["a.example"], "why": 1 }] }),
            json!({ "from": ["a.example"], "values": (0..9).map(|_| v.clone()).collect::<Vec<_>>() }),
            json!({ "from": ["a.example"], "values": "x" }),
            json!({ "from": ["a.example"], "more": 0 }),
            json!({ "from": ["a.example"], "more": "3" }),
        ] {
            assert!(Stain::parse_stored(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn hints_and_cards_round_trip_in_camel_case() {
        let hint: ActionCardHint = serde_json::from_value(json!({
            "kind": "pay",
            "undo": { "state": "partly", "note": "Refund request only" },
            "cost": { "money": { "amountFrom": "amount", "currencyFrom": "currency", "feeFrom": "fee" } },
            "whereFrom": ["merchantUrl"]
        }))
        .unwrap();
        assert_eq!(hint.kind, Some(ActionKind::Pay));
        assert_eq!(hint.cost.as_ref().and_then(|c| c.money.as_ref()).map(|m| m.amount_from.as_str()), Some("amount"));
        assert_eq!(serde_json::to_value(&hint).unwrap()["whereFrom"], json!(["merchantUrl"]));
        let offer = Offer {
            id: OfferId::Always,
            decision: Decision::AllowAlways,
            label: "Always for this…".into(),
            bound: None,
            primary: None,
            default_expiry_ms: Some(1),
            max_expiry_ms: Some(2),
        };
        assert_eq!(
            serde_json::to_value(&offer).unwrap(),
            json!({ "id": "always", "decision": "allow_always", "label": "Always for this…", "defaultExpiryMs": 1, "maxExpiryMs": 2 })
        );
        assert_eq!(serde_json::to_value(CardFlag::OutsideOrg).unwrap(), json!("outside_org"));
        let c: RuleConstraints = serde_json::from_value(json!({ "amountMax": { "value": 50, "currency": "GBP" } })).unwrap();
        assert_eq!(c.amount_max.map(|a| (a.value, a.currency)), Some((50.0, "GBP".to_string())));
    }

    #[test]
    fn a_cards_agent_id_is_optional_and_camel_case() {
        let cell = json!({ "text": "x", "source": "mini" });
        let mut v = json!({
            "v": 1, "kind": "other", "risk": "medium", "title": "Create a ticket", "who": { "kind": "agent", "name": "Agent" },
            "what": cell, "where": cell, "cost": cell, "undo": { "text": "x", "source": "mini", "state": "no" },
            "offers": [], "flags": [], "routedTo": "user", "expiresAt": 1
        });
        let plain: ApprovalCard = serde_json::from_value(v.clone()).unwrap();
        assert!(plain.agent_id.is_none());
        assert!(serde_json::to_value(&plain).unwrap().get("agentId").is_none(), "skipped when absent");
        v["agentId"] = json!({ "text": "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only",
            "server": "tickets", "agent": "agent/dev.mini.agent", "workspaces": ["local:ws_work"], "outside": true });
        let card: ApprovalCard = serde_json::from_value(v.clone()).unwrap();
        let id = card.agent_id.as_ref().unwrap();
        assert_eq!((id.server.as_str(), id.agent.as_str(), id.outside, id.subject.as_deref()), ("tickets", "agent/dev.mini.agent", Some(true), None));
        assert_eq!(serde_json::to_value(&card).unwrap(), v);
    }
}
