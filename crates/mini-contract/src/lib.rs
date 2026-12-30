//! Shared types and seams for the Mini platform. No I/O lives here.
//!
//! Source of truth for docs/CONTRACT.md. Owned by the integrator: change only through a reviewed
//! contract change, then update `sdk/types` to match.

#![recursion_limit = "1024"] // schema.rs builds the manifest JSON Schema with one large json! literal

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;
pub type BoxStream<'a, T> = Pin<Box<dyn futures_core::Stream<Item = T> + Send + 'a>>;

mod kinds;
pub mod app_ids;
pub mod schema;
pub mod shared_data;
pub mod data_compat;
pub use kinds::{kind_of_json, AppKind, Extends, PackBlock, PACK_TYPES};
pub mod surfaces; // AK7, AK7b: the `surfaces` block, per-surface needs, `system.read` fields
pub use surfaces::SurfaceDef;
pub mod widgets;
pub mod widget_options; // what a person may choose about a placed widget
pub use widgets::{normalize_widget_style, RunStats, WidgetClaim, WidgetDetail, WidgetExt, WidgetSource, WidgetStyle};
pub mod redaction; // AK9: presentation levels, the one redaction function for widget output
pub mod topbar; // AK17: the `topbar` block, fixed top-bar actions
pub mod topbar_activities; // AK18: proactive top-bar activities, triggers, limits, DND, presentation
pub mod launcher; // commands a package adds to the launcher
pub mod language_pack; // CR IDE4: the `pack.languagePack` block of language packs
pub mod background; // AK11: the `background` block, triggers and budgets of services and background work
pub use background::{BackgroundBlock, BackgroundTrigger};
pub mod events_allowlist; // AK11/AK18: the one registry of host events third-party code may subscribe to
pub use launcher::{LauncherArgument, LauncherBlock, LauncherCommand, LauncherOption, LauncherSearch};
pub use topbar::{TopbarAction, TopbarBlock};
pub mod sidebar_privacy; // AK9 gap (phase 3): `private` marks on sidebar rows, the app's `shell.sidebar` privacy declaration
pub mod suggestions; // AK10: widget suggestions, `relevance` rules of widget surfaces
pub mod namespace; // the reserved first-party namespace `dev.mini.*` (ids and publisher ids)
pub mod desktop_capabilities;
pub mod desktop; // `host.desktop`: the programs a grant may name, and the ones no grant reaches
pub mod card; // Trust: the approval card, the manifest hint `ActionDef.card`, stain, ledger-made line constraints
pub mod action_preview; // CONTRACT § 3 "Action previews": the optional `ActionDef.preview` hint, kept only when valid
pub mod host_range; // how far one `net.fetch` `hosts` entry reaches (`*.com` is every site under .com)
pub mod invoke_scope; // `actions.invoke` narrowed to named actions of other apps (`actions: ["*.kept.list.v1"]`)
pub mod webview_data; // `host.webview` `data.clear` (CONTRACT § 3.1.1, PAR10): the arguments, their check and the answer
pub mod webview_download; // `host.webview` `answerDownload` and `create {holdDownloads}` (CONTRACT § 3.1.1, CR F3-4)
pub mod workspace; // docs/design/workspaces.md: personal or team, the one rule and the one name limit
pub use workspace::{is_personal_workspace_id, workspace_name, WorkspaceKind, PERSONAL_ACCOUNT_ID, WORKSPACE_NAME_MAX};
pub mod relay_access; // shared phone/relay pairing scope policy and snapshot filtering
pub use action_preview::ActionPreview;
pub use card::{ActionCardHint, AmountMax, ApprovalCard, CardCell, CardFlag, Offer, OfferId, PrivateFact, PrivateNote, RuleConstraints, Stain, StainValue, StainValueKind, StainWashed, STAIN_FOUND_BY_HOST, UndoCell, UndoState};

pub const MANIFEST_SCHEMA: &str = "mini.app/v1";
pub const HOST_API_VERSION: &str = "v1";

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Prefixed random id, e.g. `new_id("req")` → `req_01J…` (uuid v7, time ordered).
pub fn new_id(prefix: &str) -> String {
    format!("{prefix}_{}", uuid::Uuid::now_v7().simple())
}

/// Days since 1970-01-01 → `(year, month 1–12, day 1–31)` (Howard Hinnant's algorithm, UTC).
pub fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

fn glob_slice<T: Copy + PartialEq>(p: &[T], t: &[T], star_tok: T, q_tok: T) -> bool {
    let (mut pi, mut ti, mut star, mut mark) = (0usize, 0usize, None::<usize>, 0usize);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == t[ti] || p[pi] == q_tok) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == star_tok {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == star_tok {
        pi += 1;
    }
    pi == p.len()
}

/// Simple `*` / `?` glob matching with fast paths for literals, `prefix*`, and ASCII slices.
pub fn glob_match(pattern: &str, text: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    if !pattern.as_bytes().iter().any(|&b| b == b'*' || b == b'?') {
        return pattern == text;
    }
    if let Some(prefix) = pattern.strip_suffix('*') {
        if !prefix.as_bytes().iter().any(|&b| b == b'*' || b == b'?') {
            return text.starts_with(prefix);
        }
    }
    if pattern.is_ascii() && text.is_ascii() {
        return glob_slice(pattern.as_bytes(), text.as_bytes(), b'*', b'?');
    }
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    glob_slice(&p, &t, '*', '?')
}

#[inline]
fn write_json_str<W: std::io::Write>(s: &str, out: &mut W) -> std::io::Result<()> {
    if s.bytes().all(|b| b >= 0x20 && b != b'"' && b != b'\\') {
        out.write_all(b"\"")?;
        out.write_all(s.as_bytes())?;
        out.write_all(b"\"")
    } else {
        serde_json::to_writer(out, s).map_err(std::io::Error::other)
    }
}

/// Stream key-sorted compact JSON directly into any `io::Write` (e.g. `Sha256` hasher or a single output buffer)
/// with zero intermediate `String` allocations per key or leaf value.
pub fn write_canonical_json<W: std::io::Write>(v: &Value, out: &mut W) -> std::io::Result<()> {
    match v {
        Value::Null => out.write_all(b"null"),
        Value::Bool(true) => out.write_all(b"true"),
        Value::Bool(false) => out.write_all(b"false"),
        Value::String(s) => write_json_str(s, out),
        Value::Object(m) => {
            out.write_all(b"{")?;
            let sorted = m.keys().zip(m.keys().skip(1)).all(|(a, b)| a <= b);
            if sorted {
                for (i, (k, val)) in m.iter().enumerate() {
                    if i > 0 {
                        out.write_all(b",")?;
                    }
                    write_json_str(k, out)?;
                    out.write_all(b":")?;
                    write_canonical_json(val, out)?;
                }
            } else {
                let mut keys: Vec<&String> = m.keys().collect();
                keys.sort_unstable();
                for (i, k) in keys.iter().enumerate() {
                    if i > 0 {
                        out.write_all(b",")?;
                    }
                    write_json_str(k, out)?;
                    out.write_all(b":")?;
                    write_canonical_json(&m[*k], out)?;
                }
            }
            out.write_all(b"}")
        }
        Value::Array(a) => {
            out.write_all(b"[")?;
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.write_all(b",")?;
                }
                write_canonical_json(x, out)?;
            }
            out.write_all(b"]")
        }
        Value::Number(n) => serde_json::to_writer(out, n).map_err(std::io::Error::other),
    }
}

/// Key-sorted compact JSON serialization: equal JSON values produce identical strings regardless of key insertion order.
pub fn canonical_json(v: &Value) -> String {
    let mut buf = Vec::with_capacity(128);
    let _ = write_canonical_json(v, &mut buf);
    String::from_utf8(buf).unwrap_or_default()
}

/// Whether an `agent.highRisk` rule's `appliesTo` specifier covers `role`.
#[inline]
pub fn policy_applies_to(spec: &str, role: Option<&str>) -> bool {
    let s = spec.trim();
    if s.is_empty()
        || s.eq_ignore_ascii_case("everyone")
        || s.eq_ignore_ascii_case("all")
        || s.eq_ignore_ascii_case("anyone")
    {
        return true;
    }
    let want = s.strip_suffix(['s', 'S']).unwrap_or(s);
    role.is_some_and(|r| r.eq_ignore_ascii_case(want) || r.eq_ignore_ascii_case(s))
}

#[inline]
fn contains_ascii_ci(hay: &str, needle: &str) -> bool {
    let nb = needle.as_bytes();
    if nb.is_empty() {
        return true;
    }
    let hb = hay.as_bytes();
    if nb.len() > hb.len() {
        return false;
    }
    let first = nb[0].to_ascii_lowercase();
    let end = hb.len() - nb.len();
    for i in 0..=end {
        if hb[i].to_ascii_lowercase() == first && hb[i..i + nb.len()].eq_ignore_ascii_case(nb) {
            return true;
        }
    }
    false
}

/// Check if `word` (case-insensitive) appears in `hay_lower` (already lowercase) or `id`, using
/// `str::contains` (SIMD/two-way) with zero heap allocation for ASCII words.
#[inline]
fn word_in_lower_or_id(hay_lower: &str, id: &str, word: &str) -> bool {
    if word.is_ascii() {
        if !word.bytes().any(|b| b.is_ascii_uppercase()) {
            return hay_lower.contains(word) || contains_ascii_ci(id, word);
        }
        if word.len() <= 64 {
            let mut buf = [0u8; 64];
            for (dst, &src) in buf.iter_mut().zip(word.as_bytes()) {
                *dst = src.to_ascii_lowercase();
            }
            if let Ok(low) = std::str::from_utf8(&buf[..word.len()]) {
                return hay_lower.contains(low) || contains_ascii_ci(id, low);
            }
        }
        return contains_ascii_ci(hay_lower, word) || contains_ascii_ci(id, word);
    }
    let w = word.to_lowercase();
    hay_lower.contains(&w) || id.to_lowercase().contains(&w)
}

/// True iff `pat` (which contains no `*`) matches a prefix of `id` immediately followed by `.`.
fn glob_dot_prefix(pat: &str, id: &str) -> bool {
    if !pat.as_bytes().contains(&b'?') {
        return id.len() > pat.len() && id.starts_with(pat) && id.as_bytes()[pat.len()] == b'.';
    }
    if pat.is_ascii() && id.is_ascii() {
        let pb = pat.as_bytes();
        let ib = id.as_bytes();
        return ib.len() > pb.len()
            && ib[pb.len()] == b'.'
            && pb.iter().zip(&ib[..pb.len()]).all(|(&p, &t)| p == b'?' || p == t);
    }
    let mut id_chars = id.chars();
    for pc in pat.chars() {
        let Some(ic) = id_chars.next() else {
            return false;
        };
        if pc != '?' && pc != ic {
            return false;
        }
    }
    id_chars.next() == Some('.')
}

/// Whether an `agent.highRisk` policy rule matches `(role, id, lowercase_canonical_input)`.
pub fn policy_rule_matches(rule: &Value, role: Option<&str>, id: &str, hay_lower: &str) -> bool {
    let Some(spec) = rule["action"].as_str() else {
        return false;
    };
    let mut words = spec.split_whitespace();
    let Some(pat) = words.next() else {
        return false;
    };
    let id_hit = if !pat.as_bytes().contains(&b'*') {
        if !pat.as_bytes().contains(&b'?') {
            id == pat || (id.len() > pat.len() && id.starts_with(pat) && id.as_bytes()[pat.len()] == b'.')
        } else {
            glob_match(pat, id) || glob_dot_prefix(pat, id)
        }
    } else {
        glob_match(pat, id)
    };
    id_hit
        && policy_applies_to(rule["appliesTo"].as_str().unwrap_or("Everyone"), role)
        && words.all(|w| word_in_lower_or_id(hay_lower, id, w))
}

// ---------------------------------------------------------------- errors

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    Unauthenticated,
    Forbidden,
    NotFound,
    InvalidInput,
    CapabilityNotDeclared,
    CapabilityNotGranted,
    DeniedByRule,
    RequestExpired,
    RequestDenied,
    Conflict,
    UnsupportedRole,
    WorkerError,
    Timeout,
    UpstreamError,
    /// Too many requests (HTTP 429, wire code `rate_limited`). A server that sends it also sends `Retry-After`; hosts
    /// carry the wait in `detail.retryAfterMs` and back off instead of retrying at once.
    RateLimited,
    Internal,
}

impl ErrorCode {
    pub fn http_status(self) -> u16 {
        match self {
            ErrorCode::Unauthenticated => 401,
            ErrorCode::Forbidden
            | ErrorCode::CapabilityNotDeclared
            | ErrorCode::CapabilityNotGranted
            | ErrorCode::DeniedByRule
            | ErrorCode::RequestDenied => 403,
            ErrorCode::NotFound => 404,
            ErrorCode::InvalidInput => 400,
            ErrorCode::Conflict => 409,
            // Not 408: to a browser that means "this connection was idle too long, send it again", and Chrome does so by itself, up to
            // three times and for a POST too. An action that took too long ran four times, and its app heard nothing meanwhile.
            ErrorCode::RequestExpired | ErrorCode::Timeout => 504,
            ErrorCode::UnsupportedRole => 422,
            ErrorCode::RateLimited => 429,
            ErrorCode::UpstreamError => 502,
            ErrorCode::WorkerError | ErrorCode::Internal => 500,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, thiserror::Error)]
#[error("{code:?}: {message}")]
pub struct MiniError {
    pub code: ErrorCode,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<Value>,
}

impl MiniError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), detail: None }
    }
    pub fn with_detail(mut self, detail: Value) -> Self {
        self.detail = Some(detail);
        self
    }
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidInput, message)
    }
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::NotFound, message)
    }
    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Forbidden, message)
    }
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Internal, message)
    }
    /// `429 rate_limited`; `retry_after_ms` (from `Retry-After`) is kept in `detail.retryAfterMs`.
    pub fn rate_limited(message: impl Into<String>, retry_after_ms: u64) -> Self {
        Self::new(ErrorCode::RateLimited, message).with_detail(serde_json::json!({ "retryAfterMs": retry_after_ms }))
    }
    /// JSON body: `{ "error": { code, message, detail } }`
    pub fn to_body(&self) -> Value {
        serde_json::json!({ "error": self })
    }
}

pub type MiniResult<T> = Result<T, MiniError>;

// ---------------------------------------------------------------- manifest

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub schema: String,
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher: Publisher,
    #[serde(default)]
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Layered icon: package-relative `.svg` paths, back to front (1 to `ICON_LAYERS_MAX`). The host serves each
    /// layer on its own and the shell stacks them; absent: the app has only the flat `icon`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_layers: Option<Vec<String>>,
    #[serde(default = "default_category")]
    pub category: String,
    /// `any` (default) or `person`; person apps cannot be required or placed on team dashboards.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audience: Option<String>,
    #[serde(default)]
    pub entry: Entry,
    #[serde(default)]
    pub views: Vec<ViewDef>,
    #[serde(default)]
    pub actions: Vec<ActionDef>,
    #[serde(default)]
    pub capabilities: Vec<CapabilityRequest>,
    #[serde(default)]
    pub settings: Vec<SettingDef>,
    /// Settings that organisation admins configure for this app (org → workspace → project); the
    /// portal validates and serves them (PORTAL_API § App configuration). Kept as raw JSON here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub org_settings: Option<Value>,
    #[serde(default = "default_roles")]
    pub roles: Vec<String>,
    /// The app only makes sense on a computer, not in the phone shell (CONTRACT § 2). Only an explicit
    /// `true` counts; any other value reads as false so a malformed value never refuses an install.
    #[serde(default, deserialize_with = "lenient_true", skip_serializing_if = "std::ops::Not::not")]
    pub needs_computer: bool,
    /// The app's own capabilities it cannot do its job without (CONTRACT § 2 "Requires"). Every id is one the manifest also
    /// declares; it grants nothing. The Library says so before an install when this computer does not offer one.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub requires: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_host: Option<String>,
    /// The newest Mini this app works with (inclusive, plain semver); see `min_host`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_host: Option<String>,
    /// The shape of the stored `storage.kv` data this version reads and writes (Task 13): a whole number, 0 when absent. When an
    /// update raises it, the host calls the new version's worker export `migrateData` (`{ from, to }`) once per workspace before the
    /// new version opens; a failure keeps the old version and puts its data back. A version with a lower number is refused.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub data_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_api: Option<String>,
    /// Engine packs only: the `engine` block (CONTRACT § 3.6, BROWSER_ENGINES § 4.1). Kept as raw
    /// JSON here; the host parses and checks it (`mini-host/src/engines`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine: Option<Value>,
    /// Widgets the app offers to the Dashboard (CONTRACT § 3.7). Each is backed by one of the app's own
    /// actions with side effect `none` that returns `WidgetData`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub widgets: Vec<WidgetDef>,
    /// Intents the app handles ("send to …", CONTRACT § 3.8).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub intents: Vec<IntentDef>,
    /// Folder of the package that holds the app's agent skills, one `<name>/SKILL.md` each
    /// (CONTRACT § 3.9). A relative path inside the package such as `skills/`; absent: no skills.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skills: Option<String>,
    /// Interfaces this app offers to other apps (docs/INTEGRATION.md): `{id, version, features?}`. Declarative only:
    /// the shell reads it to connect apps, nothing here grants any access.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub provides: Vec<Provide>,
    /// Interfaces this app can use when another app offers them: `{id, range, optional?, features?}`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub consumes: Vec<Consume>,
    /// Sets of its own data the app offers to other apps, each with typed fields (CONTRACT § 3.21). Declaring one shares nothing.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shared_data: Vec<shared_data::SharedSet>,
    /// How long the app's own stored data may be kept, per data class (CONTRACT § 2 "Retention"): `{prefix, class, days?}`.
    /// The host's retention sweep honours it within the person's and the organisation's limits.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub retention: Vec<RetentionDecl>,
    /// Optional declared kind (`app`, `plugin`, `service`, `pack`, `extension`; docs/design/app-kinds.md § 3). The kind is derived
    /// from the rest of the manifest (`derive_kind`); a declared kind that disagrees is an install error. Hosts that do not know
    /// the field ignore it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Plugins and packs: the host app extension points this package attaches to (design § 4.1).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extends: Vec<Extends>,
    /// Apps: where add-ons may add something, `[{id, version, title, ui: {slot}}]` (`validate_extension_points`, kinds.rs). Kept as raw JSON.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extension_points: Option<Value>,
    /// Plugins: what the package adds to each extension point, keyed by point id. Raw JSON: the shell checks it against the point.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contributes: Option<Value>,
    /// Extensions: the WebExtension that runs inside a browser engine (design § 3). Raw JSON until AK12.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub web_extension: Option<Value>,
    /// Packs: `{type, engine | languagePack | theme}` (AK13). A pack never has `entry.worker`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pack: Option<PackBlock>,
    /// Services and background work: triggers, budgets, consent (AK11, `background.rs`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<BackgroundBlock>,
    /// Where the app shows up and what each place may use (AK7, `surfaces.rs`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub surfaces: Vec<SurfaceDef>,
    /// Fixed top-bar actions shown while the app is focused (AK17, `topbar.rs`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub topbar: Option<TopbarBlock>,
    /// Commands the package adds to the launcher (CONTRACT § 2 "Launcher commands", `launcher.rs`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launcher: Option<LauncherBlock>,
    /// A short note the shell shows once to each person the first time they open this version (Labs: First look). Plain text
    /// only, shown as text and never as markup or links; it grants nothing and runs nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intro: Option<IntroBlock>,
    /// Public Ed25519 development keys, or a single "*" for open development.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dev_keys: Vec<String>,
}

/// Most notes an `intro` may have (shown as steps: 1 of 3).
pub const INTRO_MAX_NOTES: usize = 3;
/// Longest note title, in characters.
pub const INTRO_TITLE_MAX: usize = 60;
/// Longest note body, in characters.
pub const INTRO_BODY_MAX: usize = 200;
/// Longest badge (`New`), in characters.
pub const INTRO_BADGE_MAX: usize = 12;

/// The `intro` block: an optional badge and one to three notes, shown in order the first time a person opens this version.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IntroBlock {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badge: Option<String>,
    #[serde(default)]
    pub notes: Vec<IntroNote>,
}

/// One step of an `intro`. `view`: one of the app's views; the note shows only while that view is open (absent: any view).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IntroNote {
    pub title: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
}

/// Data classes an app can declare for its `storage.kv` keys (the same classes as the person's retention settings).
pub const RETENTION_CLASSES: &[&str] = &["transcripts", "history"];
/// Most `retention` entries an app may declare.
pub const RETENTION_MAX: usize = 32;
/// Longest period an app may ask for, in days (the settings go to 3650).
pub const RETENTION_MAX_DAYS: u32 = 3650;

/// One data class of an app: the `storage.kv` keys that start with `prefix` hold `class` data. `days` is how long the app
/// wants to keep them at most; the person's setting and the organisation's `maxDays`/`minDays` still apply (the sweep uses
/// the shortest of the person's and the app's period, never below an organisation hold, never longer than an organisation cap).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RetentionDecl {
    pub prefix: String,
    pub class: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days: Option<u32>,
}

/// An interface one app offers to others (docs/INTEGRATION.md). `id` is namespaced (`voice.session`), `version` is semver:
/// minor releases only add, a major release may break.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Provide {
    pub id: String,
    pub version: String,
    /// Optional named extras inside a version (`level-signal`), so a consumer can use them without a version bump.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub features: Vec<String>,
}

/// An interface an app can use from another app. `range` is `*` or space-separated comparators with full versions
/// (`^1.0.0`, `>=1.2.0 <2.0.0`). Integrations are optional unless the app says otherwise: a missing provider never stops the app.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Consume {
    pub id: String,
    pub range: String,
    #[serde(default = "default_true")]
    pub optional: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub features: Vec<String>,
}

fn default_true() -> bool {
    true
}

/// Most `provides` / `consumes` entries an app may declare.
pub const LINKS_MAX: usize = 16;

/// Reverse-DNS app id: `[a-z0-9.-]`, 3 to 100 characters, with a dot.
pub(crate) fn id_ok(id: &str) -> bool {
    id.len() >= 3 && id.len() <= 100 && id.contains('.') && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
}

pub(crate) fn link_id_ok(id: &str) -> bool {
    let parts: Vec<&str> = id.split('.').collect();
    id.len() <= 64
        && parts.len() >= 2
        && parts.iter().all(|p| {
            let mut c = p.chars();
            c.next().is_some_and(|f| f.is_ascii_lowercase())
                && p.chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        })
}

fn feature_ok(f: &str) -> bool {
    !f.is_empty() && f.len() <= 40 && f.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-'))
}

/// One comparator of a link range: an operator and a full `x.y.z` version (a pre-release tag is allowed), or `*`.
fn comparator_ok(c: &str) -> bool {
    if c == "*" {
        return true;
    }
    let rest = ["^", "~", ">=", "<=", ">", "<", "="]
        .iter()
        .find_map(|op| c.strip_prefix(op));
    rest.is_some_and(|v| semver::Version::parse(v).is_ok_and(|p| p.build.is_empty()))
}

/// Is `range` valid in the grammar above?
pub fn range_valid(range: &str) -> bool {
    let parts: Vec<&str> = range.split_whitespace().collect();
    !parts.is_empty() && parts.len() <= 4 && (parts.len() == 1 || !parts.contains(&"*")) && parts.iter().all(|c| comparator_ok(c))
}

/// Does `version` satisfy `range`? An invalid range or version never matches. Pre-release versions match only a comparator
/// that names a pre-release of the same `x.y.z`.
pub fn range_matches(range: &str, version: &str) -> bool {
    if !range_valid(range) {
        return false;
    }
    let Ok(v) = semver::Version::parse(version) else {
        return false;
    };
    semver::VersionReq::parse(&range.split_whitespace().collect::<Vec<_>>().join(", "))
        .is_ok_and(|r| r.matches(&v))
}

/// Most layers a layered icon may have.
pub const ICON_LAYERS_MAX: usize = 12;
/// Longest single `iconLayers` path the manifest may name.
pub const ICON_LAYER_PATH_MAX: usize = 200;

/// True when `p` is a plain relative `.svg` file path inside the package: no `..` or `.` segments, no absolute,
/// drive or backslash paths, no NUL.
pub fn icon_layer_path_ok(p: &str) -> bool {
    p.len() <= ICON_LAYER_PATH_MAX
        && p.len() > ".svg".len()
        && p.to_ascii_lowercase().ends_with(".svg")
        && !p.starts_with('/')
        && !p.contains('\\')
        && !p.contains(':')
        && !p.contains('\0')
        && !p.split('/').any(|seg| seg.is_empty() || seg == "." || seg == "..")
}

/// Longest `skills` path the manifest may name.
pub const SKILLS_PATH_MAX: usize = 200;

/// Widget sizes in grid cells: `s` 1×1, `m` 2×1, `l` 2×2, `xl` 4×2.
pub const WIDGET_SIZES: &[&str] = &["s", "m", "l", "xl"];
pub const WIDGET_MIN_REFRESH_SEC: u32 = 30;
/// The intents every Mini knows (CONTRACT § 3.8). Apps may also use their own (`acme.thing`).
pub const STANDARD_INTENTS: &[&str] = &["share.text", "share.url", "share.file", "open.url", "open.file", "create.note", "create.task", "create.event", "ask.agent"];

/// A widget (CONTRACT § 3.7).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetDef {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    /// One of this app's own actions, side effect `none`, returning `WidgetData`. May be empty when `source` says
    /// where the data comes from (AK19).
    #[serde(default)]
    pub action: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sizes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_size: Option<String>,
    /// Seconds between refreshes, at least 30 (also refreshed on focus and on demand).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refresh_sec: Option<u32>,
    /// JSON schema of per-instance settings (the action's input).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Value>,
    /// `public`, `private` (default) or `secret`: how much of the widget shows when Mini is locked, shared or on a team display (AK9, `redaction.rs`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub privacy: Option<String>,
    /// Placements, preview, detail, source and needs (AK8, AK19): `widgets.rs`.
    #[serde(flatten)]
    pub ext: WidgetExt,
}

/// An intent the app handles (CONTRACT § 3.8): exactly one of `action` (run headless, `data` is the
/// input, renamed by `map`) or `view` (opened with `params: {intent, data}`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IntentDef {
    pub intent: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// Input key → `$.path` into `data`, a template with `{$.path}` parts, or a literal. Only with `action`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map: Option<serde_json::Map<String, Value>>,
    /// Which own view shows what the action made, so the shell can offer "Open" after it was sent. Only with `action`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<IntentResultView>,
    /// Only for data with a `url`: the URL schemes this handler takes (`["file"]`, `["http", "https"]`).
    /// Empty: any. Lets the Editor take `open.url` for `file:` URLs without showing up for web pages.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub schemes: Vec<String>,
    /// MIME types accepted by `open.file` or `share.file`; supports wildcards such as `image/*`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub types: Vec<String>,
    /// File extensions accepted by `open.file` or `share.file`; leading dots are optional.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extensions: Vec<String>,
}

/// `IntentDef.result`: the view that opens what the action made. `params` values are like `map`'s, read from the action's OUTPUT.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IntentResultView {
    pub view: String,
    #[serde(default)]
    pub params: serde_json::Map<String, Value>,
}

fn default_category() -> String {
    "other".into()
}

fn default_roles() -> Vec<String> {
    vec!["desktop".into()]
}

fn lenient_true<'de, D: serde::Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
    Ok(Option::<Value>::deserialize(d)? == Some(Value::Bool(true)))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Publisher {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ui: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worker: Option<String>,
    /// A second, small worker that answers the actions the app's own widgets read, and nothing else. A call loads its whole worker
    /// file first, which for a large app costs more than the widget's read. `worker` has those actions too (an older Mini uses it).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub widget_worker: Option<String>,
}

pub const SLOTS: &[&str] = &["full-page", "pane", "dock", "sidebar-panel", "topbar-island", "window"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ViewDef {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub slots: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<String>,
    /// Never discard this view's frame while it is hidden (CONTRACT § 5, "Frame lifecycle").
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub keep_alive: bool,
    /// A `mini://open` link that arrives from outside Mini (the operating system hands it over after a click in
    /// another program) may open this view. Off unless the view says so (CONTRACT § 5, "Links from outside Mini").
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub outside_links: bool,
    /// Not offered on its own in the command palette: a view that only makes sense opened by an app with params (a
    /// sheet another app opens, a panel about the thing beside it). It still opens through `openView`, intents and
    /// links. Off unless the view says so (CONTRACT § 5).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unlisted: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "snake_case")]
pub enum SideEffect {
    None,
    Local,
    External,
    Destructive,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Handler {
    Worker,
    Ui,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", from = "ActionDefWire")]
pub struct ActionDef {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "empty_object_schema")]
    pub input: Value,
    #[serde(default = "empty_object_schema")]
    pub output: Value,
    pub side_effect: SideEffect,
    pub handler: Handler,
    /// Per-call timeout for worker handlers (ms). Default 30 000, max 600 000.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
    /// For `handler: "ui"`: the view that answers the action. The shell asks an open frame of this view
    /// first and mounts it (hidden) when none is open. Defaults to the app's main view (`views[0]`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// `"sealed"` marks an action that returns the person's sealed content (chats, terminal text, history,
    /// memory). CLI, MCP and cross-app callers then need an approval (data protection, D7).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reads: Option<String>,
    /// `"every-time"`: an agent's call asks the person before every single run, whatever a rule, a mode or an earlier yes says,
    /// and only Mini's own Agent, in a chat with the person there, may ask at all (CONTRACT § 4.2). The app's worker says what
    /// the call will do ([`DESCRIBE_CALL`]). Any other value counts as `"every-time"`: a word this host does not know is never a
    /// way to run unasked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asks: Option<String>,
    /// Trust (TRUST-SPEC.md 5.8): optional hints for the approval card (kind, undo, cost, extra Where keys).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card: Option<ActionCardHint>,
    /// CONTRACT § 3 "Action previews": one sentence with `{key}` placeholders that the shell fills and draws in ⌘K. Kept
    /// only when [`action_preview::check_action_preview`] accepts it against `input`; an invalid preview, or one of a kind
    /// this host does not know, is dropped when the manifest is read, so a hint never fails an install.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<ActionPreview>,
}

/// [`ActionDef`] as written: the same fields, with `preview` taken as any JSON so that a bad one is dropped, not refused.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActionDefWire {
    id: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default = "empty_object_schema")]
    input: Value,
    #[serde(default = "empty_object_schema")]
    output: Value,
    side_effect: SideEffect,
    handler: Handler,
    #[serde(default)]
    timeout_ms: Option<u64>,
    #[serde(default)]
    view: Option<String>,
    #[serde(default)]
    reads: Option<String>,
    #[serde(default)]
    asks: Option<String>,
    #[serde(default)]
    card: Option<ActionCardHint>,
    #[serde(default)]
    preview: Option<Value>,
}

impl From<ActionDefWire> for ActionDef {
    fn from(w: ActionDefWire) -> Self {
        let preview = action_preview::keep_action_preview(w.preview.as_ref(), &w.input);
        ActionDef {
            id: w.id,
            title: w.title,
            description: w.description,
            input: w.input,
            output: w.output,
            side_effect: w.side_effect,
            handler: w.handler,
            timeout_ms: w.timeout_ms,
            view: w.view,
            reads: w.reads,
            asks: w.asks,
            card: w.card,
            preview,
        }
    }
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

fn empty_object_schema() -> Value {
    serde_json::json!({ "type": "object" })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityRequest {
    pub id: String,
    #[serde(default)]
    pub reason: String,
    /// Capability-specific constraints, e.g. `{ "hosts": [...] }`, `{ "roots": [...], "mode": "rw" }`.
    #[serde(flatten)]
    pub constraints: serde_json::Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SettingDef {
    pub key: String,
    /// string | number | boolean | enum | secret | json
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    /// The lowest value of a `number`, itself allowed. Other types ignore it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    /// The highest value of a `number`, itself allowed. Other types ignore it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
}

/// The largest value of a `json` setting, as JSON text (the same as an organisation's `json` setting on the portal).
pub const SETTING_JSON_MAX_BYTES: usize = 64 * 1024;

impl SettingDef {
    /// Whether `v` may be saved for this setting; the refusal is a sentence for the person. `null` (which unsets a setting) is
    /// the caller's to handle.
    pub fn check_value(&self, v: &Value) -> MiniResult<()> {
        let ok = match self.kind.as_str() {
            "string" | "secret" => v.is_string(),
            "number" => v.is_number(),
            "boolean" => v.is_boolean(),
            "enum" => v.as_str().is_some_and(|s| self.options.iter().any(|o| o == s)),
            _ => true,
        };
        if !ok {
            return Err(MiniError::invalid(format!("{} has the wrong type (expected {}).", self.title, self.kind)));
        }
        if self.kind == "number" {
            let n = v.as_f64().unwrap_or(f64::NAN);
            let outside = self.min.is_some_and(|m| n < m) || self.max.is_some_and(|m| n > m);
            if let (true, Some(range)) = (outside, self.range_words()) {
                return Err(MiniError::invalid(format!("{} must be {range}.", self.title)));
            }
        }
        if self.kind == "json" && serde_json::to_vec(v).map_or(true, |b| b.len() > SETTING_JSON_MAX_BYTES) {
            return Err(MiniError::invalid(format!("{} is too large: {} KB at most.", self.title, SETTING_JSON_MAX_BYTES / 1024)));
        }
        Ok(())
    }

    fn range_words(&self) -> Option<String> {
        match (self.min, self.max) {
            (Some(a), Some(b)) => Some(format!("from {a} to {b}")),
            (Some(a), None) => Some(format!("{a} or more")),
            (None, Some(b)) => Some(format!("{b} or less")),
            (None, None) => None,
        }
    }
}

/// Every capability id the host knows. Unknown ids in a manifest are an install error.
pub const CAPABILITIES: &[&str] = &[
    "storage.kv",
    "storage.docs",
    "storage.person",
    "host.fs",
    "host.git",
    "host.pty",
    "host.process",
    "net.fetch",
    "host.webview",
    "vault",
    "model",
    "condense",
    "actions.invoke",
    "notify",
    "portal.api",
    "shell.views",
    "activity.read",
    "browser.data",
    "schedule",
    "speech",
    "device.microphone",
    "shell.sidebar",
    "host.service",
    "host.metrics",
    "system.read",
    "collab.messages",
    "channels.read",
    "channels.send",
    "host.desktop",
    "skills.write",
    "shell.launcher",
    "shell.settings",
    "web.pdf",
    "net.listen",
    "web.data",
    "web.api",
    "shared.data",
    "collab.room",
];

/// What an app does with a capability, in the words a person reads when it is refused: "Habits is not allowed to use reminders
/// and schedules." The names are the ones the Library's permission lines show (sdk/types/capabilities.ts `title`); the test
/// below reads that table, so the two cannot drift. `None` for an id this version does not know.
pub fn capability_use(id: &str) -> Option<&'static str> {
    Some(match id {
        "storage.kv" => "use its own storage",
        "storage.docs" => "use its own search index",
        "storage.person" => "use your own data across workspaces",
        "host.fs" => "use your files",
        "host.git" => "use Git",
        "host.pty" => "use the terminal",
        "host.process" => "run programs on this computer",
        "net.fetch" => "use the network",
        "host.webview" => "show web pages",
        "vault" => "use the vault",
        "model" => "use AI models",
        "condense" => "shorten or translate text",
        "actions.invoke" => "use other apps",
        "notify" => "show notifications",
        "portal.api" => "use your organisation's portal",
        "shell.views" => "open other apps",
        "activity.read" => "read the activity log",
        "browser.data" => "use browser data",
        "schedule" => "use reminders and schedules",
        "speech" => "use speech on this device",
        "device.microphone" => "use the microphone",
        "shell.sidebar" => "use the sidebar",
        "host.service" => "run a helper program",
        "host.metrics" => "see Mini's own resource use",
        "system.read" => "see this computer's resource use",
        "collab.messages" => "use team messages",
        "channels.read" => "see your connected chats",
        "channels.send" => "send messages to your chats",
        "host.desktop" => "use other programs",
        "skills.write" => "save skills",
        "shell.launcher" => "change the command bar",
        "shell.settings" => "change everyday settings",
        "web.pdf" => "save PDFs from the web",
        "net.listen" => "answer other programs on this computer",
        "web.data" => "read data from websites",
        "web.api" => "use website APIs",
        "shared.data" => "read data other apps share",
        "collab.room" => "read its own team rooms",
        topbar_activities::CONSENT_ID => "show top bar alerts",
        _ => return None,
    })
}

/// Capabilities granted without a review prompt. (`shell.views` is not here: an app may always open
/// its own views, but declaring it asks the person to let the app open other apps and hand them work.)
pub const AUTO_GRANTED: &[&str] = &["storage.kv", "storage.docs", "notify", "shell.sidebar"];

/// A version with its build metadata removed: semver precedence ignores it, but `semver::Version`'s own ordering does not.
pub fn host_precedence(v: &semver::Version) -> semver::Version {
    semver::Version { build: semver::BuildMetadata::EMPTY, ..v.clone() }
}

impl Manifest {
    /// The Mini versions this app declares it works with (`minHost`, `maxHost`: plain semver, both inclusive). A value that is not a
    /// version, or a `minHost` above the `maxHost`, is an error that names the field.
    pub fn host_range(&self) -> MiniResult<(Option<semver::Version>, Option<semver::Version>)> {
        let one = |field: &str, v: &Option<String>| match v {
            None => Ok(None),
            Some(v) => semver::Version::parse(v)
                .map(Some)
                .map_err(|_| MiniError::invalid(format!("{field} must be a version like 1.2.3, not {v:?}"))),
        };
        let (min, max) = (one("minHost", &self.min_host)?, one("maxHost", &self.max_host)?);
        if let (Some(lo), Some(hi)) = (&min, &max) {
            if host_precedence(lo) > host_precedence(hi) {
                return Err(MiniError::invalid(format!("minHost {lo} is above maxHost {hi}")));
            }
        }
        Ok((min, max))
    }

    /// Structural validation shared by host install and portal scan.
    pub fn validate(&self) -> MiniResult<()> {
        if self.dev_keys != ["*"] && self.dev_keys.iter().any(|k| {
            k.len() != 64 || !k.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        }) {
            return Err(MiniError::invalid("devKeys must contain lowercase hex Ed25519 public keys or a single *"));
        }
        if self.schema != MANIFEST_SCHEMA {
            return Err(MiniError::invalid(format!("schema must be {MANIFEST_SCHEMA}")));
        }
        if !id_ok(&self.id) {
            return Err(MiniError::invalid("id must be reverse-DNS: [a-z0-9.-], 3–100 chars"));
        }
        if self.name.trim().is_empty() {
            return Err(MiniError::invalid("name is required"));
        }
        if semver::Version::parse(&self.version).is_err() {
            return Err(MiniError::invalid("version must be semver"));
        }
        self.host_range()?;
        // An app with its own server moves its own data when that server starts (mini-host service_data.rs).
        if self.data_version > 0 && self.entry.worker.is_none() && !self.capabilities.iter().any(|c| c.id == "host.service" && c.constraints.get("confined") == Some(&Value::Bool(true))) {
            return Err(MiniError::invalid("dataVersion needs entry.worker: the data migration (`migrateData`) runs in the worker"));
        }
        if self.audience.as_deref().is_some_and(|a| !matches!(a, "any" | "person")) {
            return Err(MiniError::invalid("audience must be \"any\" or \"person\""));
        }
        self.validate_kind()?;
        shared_data::validate(&self.shared_data, self.entry.worker.is_some())?;
        for v in &self.views {
            for s in &v.slots {
                if !SLOTS.contains(&s.as_str()) && s != surfaces::SETTINGS_PAGE_SLOT {
                    return Err(MiniError::invalid(format!("unknown slot {s} in view {}", v.id)));
                }
            }
        }
        if !self.views.is_empty() && self.entry.ui.is_none() {
            return Err(MiniError::invalid("views need entry.ui"));
        }
        let mut seen = std::collections::HashSet::new();
        for a in &self.actions {
            if !seen.insert(a.id.clone()) {
                return Err(MiniError::invalid(format!("duplicate action {}", a.id)));
            }
            let parts: Vec<&str> = a.id.split('.').collect();
            if parts.len() < 3 || !parts.last().map(|p| p.starts_with('v')).unwrap_or(false) {
                return Err(MiniError::invalid(format!("action id {} must look like name.verb.v1", a.id)));
            }
            if let Some(v) = &a.view {
                if a.handler != Handler::Ui {
                    return Err(MiniError::invalid(format!("action {} sets view but is not handled by the UI", a.id)));
                }
                if !self.views.iter().any(|x| &x.id == v) {
                    return Err(MiniError::invalid(format!("action {} names the unknown view {v}", a.id)));
                }
            }
            if a.handler == Handler::Worker && self.entry.worker.is_none() {
                return Err(MiniError::invalid(format!("action {} uses a worker but entry.worker is missing", a.id)));
            }
            if let Some(asks) = &a.asks {
                if asks != "every-time" || a.handler != Handler::Worker {
                    return Err(MiniError::invalid(format!("action {}: asks takes \"every-time\", on an action with handler \"worker\"", a.id)));
                }
            }
        }
        if self.entry.widget_worker.is_some() && self.entry.worker.is_none() {
            return Err(MiniError::invalid("entry.widgetWorker needs entry.worker, which answers the same actions on an older Mini"));
        }
        for (i, id) in self.requires.iter().enumerate() {
            if self.declares(id).is_none() {
                return Err(MiniError::invalid(format!("requires names {id}, which is not one of this app's capabilities: add it to capabilities, or take it out of requires")));
            }
            if self.requires[..i].contains(id) {
                return Err(MiniError::invalid(format!("requires lists {id} twice")));
            }
        }
        for c in &self.capabilities {
            if !CAPABILITIES.contains(&c.id.as_str()) {
                return Err(MiniError::invalid(format!("unknown capability {}", c.id)));
            }
            if c.id == "actions.invoke" {
                invoke_scope::parse(&c.constraints)?;
            }
            if c.id == shared_data::CAPABILITY {
                shared_data::kinds(&c.constraints)?;
            }
        }
        // Every declaration is checked, and there may be only one: a second entry would otherwise skip the check and
        // could carry a program the first one was refused for.
        let mut desktops = self.capabilities.iter().filter(|c| c.id == desktop::CAPABILITY);
        if let Some(c) = desktops.next() {
            desktop::parse_apps(&c.constraints)?;
            if desktops.next().is_some() {
                return Err(MiniError::invalid("host.desktop can be declared only once"));
            }
        }
        self.validate_settings()?;
        self.validate_widgets()?;
        self.validate_intents()?;
        self.validate_skills()?;
        self.validate_icon_layers()?;
        self.validate_links()?;
        self.validate_retention()?;
        self.validate_surfaces()?;
        self.validate_topbar()?;
        self.validate_launcher()?;
        self.validate_intro()?;
        self.validate_background()?;
        self.validate_widget_privacy()?;
        self.validate_sidebar_privacy()?;
        self.validate_relevance()?;
        Ok(())
    }

    /// CONTRACT § 2 "Settings": what a number's range and a `json` setting's default promise has to hold. Everything a manifest
    /// could say before those two existed is still accepted as it was.
    fn validate_settings(&self) -> MiniResult<()> {
        for s in &self.settings {
            if s.kind == "number" && matches!((s.min, s.max), (Some(a), Some(b)) if a > b) {
                return Err(MiniError::invalid(format!("setting {}: min is above max", s.key)));
            }
            let limited = s.kind == "json" || (s.kind == "number" && (s.min.is_some() || s.max.is_some()));
            if let Some(d) = s.default.as_ref().filter(|d| limited && !d.is_null()) {
                s.check_value(d).map_err(|e| MiniError::invalid(format!("setting {}: its default is refused: {}", s.key, e.message)))?;
            }
        }
        Ok(())
    }

    /// CONTRACT § 2 "Retention": known class, a non-empty key prefix without control characters, a sane period, no repeats, bounded.
    fn validate_retention(&self) -> MiniResult<()> {
        if self.retention.len() > RETENTION_MAX {
            return Err(MiniError::invalid(format!("an app may declare at most {RETENTION_MAX} retention entries")));
        }
        let mut seen = std::collections::HashSet::new();
        for r in &self.retention {
            if !RETENTION_CLASSES.contains(&r.class.as_str()) {
                return Err(MiniError::invalid(format!("retention class `{}` must be one of {}", r.class, RETENTION_CLASSES.join(", "))));
            }
            if r.prefix.is_empty() || r.prefix.len() > 100 || r.prefix.chars().any(|c| c.is_control()) {
                return Err(MiniError::invalid("retention prefix must be 1 to 100 characters of a storage key, without control characters"));
            }
            if matches!(r.days, Some(0)) || r.days.is_some_and(|d| d > RETENTION_MAX_DAYS) {
                return Err(MiniError::invalid(format!("retention days for `{}` must be from 1 to {RETENTION_MAX_DAYS} (leave it out to follow the person's setting)", r.prefix)));
            }
            if !seen.insert(r.prefix.clone()) {
                return Err(MiniError::invalid(format!("duplicate retention prefix `{}`", r.prefix)));
            }
        }
        Ok(())
    }

    /// Labs: First look. Short plain text without control characters (the shell draws it as text), one to three notes, known views.
    fn validate_intro(&self) -> MiniResult<()> {
        let Some(intro) = &self.intro else { return Ok(()) };
        let text_ok = |s: &str, max: usize| !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(|c| c.is_control());
        if intro.notes.is_empty() || intro.notes.len() > INTRO_MAX_NOTES {
            return Err(MiniError::invalid(format!("intro.notes must have 1 to {INTRO_MAX_NOTES} notes")));
        }
        if let Some(b) = &intro.badge {
            if !text_ok(b, INTRO_BADGE_MAX) {
                return Err(MiniError::invalid(format!("intro.badge must be 1 to {INTRO_BADGE_MAX} characters, without control characters")));
            }
        }
        for (i, n) in intro.notes.iter().enumerate() {
            if !text_ok(&n.title, INTRO_TITLE_MAX) {
                return Err(MiniError::invalid(format!("intro.notes[{i}].title must be 1 to {INTRO_TITLE_MAX} characters, without control characters")));
            }
            if !text_ok(&n.body, INTRO_BODY_MAX) {
                return Err(MiniError::invalid(format!("intro.notes[{i}].body must be 1 to {INTRO_BODY_MAX} characters, without control characters")));
            }
            if let Some(v) = &n.view {
                if !self.views.iter().any(|x| &x.id == v) {
                    return Err(MiniError::invalid(format!("intro.notes[{i}].view names the unknown view {v}")));
                }
            }
        }
        Ok(())
    }

    /// docs/INTEGRATION.md: namespaced ids, semver versions, ranges in the Mini grammar, no repeats, bounded.
    fn validate_links(&self) -> MiniResult<()> {
        if self.provides.len() > LINKS_MAX || self.consumes.len() > LINKS_MAX {
            return Err(MiniError::invalid(format!("an app may declare at most {LINKS_MAX} provides and {LINKS_MAX} consumes")));
        }
        let mut seen = std::collections::HashSet::new();
        for p in &self.provides {
            if !link_id_ok(&p.id) {
                return Err(MiniError::invalid(format!("provides id `{}` must look like voice.session (lowercase, dotted, at most 64 characters)", p.id)));
            }
            if !seen.insert(p.id.clone()) {
                return Err(MiniError::invalid(format!("provides `{}` is declared twice", p.id)));
            }
            if semver::Version::parse(&p.version).is_err() {
                return Err(MiniError::invalid(format!("provides `{}` needs a semver version like 1.0.0", p.id)));
            }
            if p.features.len() > 16 || !p.features.iter().all(|f| feature_ok(f)) {
                return Err(MiniError::invalid(format!("provides `{}` has an invalid feature list", p.id)));
            }
        }
        let mut seen = std::collections::HashSet::new();
        for c in &self.consumes {
            if !link_id_ok(&c.id) {
                return Err(MiniError::invalid(format!("consumes id `{}` must look like voice.session", c.id)));
            }
            if !seen.insert(c.id.clone()) {
                return Err(MiniError::invalid(format!("consumes `{}` is declared twice", c.id)));
            }
            if !range_valid(&c.range) {
                return Err(MiniError::invalid(format!("consumes `{}`: range `{}` must be * or comparators with full versions, like ^1.0.0 or >=1.2.0 <2.0.0", c.id, c.range)));
            }
            if c.features.len() > 16 || !c.features.iter().all(|f| feature_ok(f)) {
                return Err(MiniError::invalid(format!("consumes `{}` has an invalid feature list", c.id)));
            }
        }
        Ok(())
    }

    /// § 3.9: `skills` is a plain relative folder inside the package (no `..`, no absolute or drive paths,
    /// no backslashes); the host re-checks every file it reads from it.
    fn validate_skills(&self) -> MiniResult<()> {
        let Some(p) = &self.skills else { return Ok(()) };
        let t = p.trim_end_matches('/');
        let ok = !t.is_empty()
            && p.len() <= SKILLS_PATH_MAX
            && !p.starts_with('/')
            && !p.contains('\\')
            && !p.contains(':')
            && !p.contains('\0')
            && !t.split('/').any(|seg| seg.is_empty() || seg == "." || seg == "..");
        if ok {
            Ok(())
        } else {
            Err(MiniError::invalid("skills must be a folder inside the package, like skills/ (no .., no absolute path)"))
        }
    }

    /// § 3.1: `iconLayers` lists 1 to 12 distinct `.svg` files inside the package, back to front.
    fn validate_icon_layers(&self) -> MiniResult<()> {
        let Some(layers) = &self.icon_layers else { return Ok(()) };
        if layers.is_empty() || layers.len() > ICON_LAYERS_MAX {
            return Err(MiniError::invalid(format!("iconLayers needs 1 to {ICON_LAYERS_MAX} entries")));
        }
        let mut seen = std::collections::HashSet::new();
        for p in layers {
            if !icon_layer_path_ok(p) {
                return Err(MiniError::invalid("iconLayers entries must be .svg files inside the package (no .., no absolute path)"));
            }
            if !seen.insert(p.as_str()) {
                return Err(MiniError::invalid(format!("iconLayers lists {p} twice")));
            }
        }
        Ok(())
    }

    /// § 3.7: unique ids, the action is this app's own with side effect `none`, known sizes, refresh ≥ 30 s.
    fn validate_widgets(&self) -> MiniResult<()> {
        let mut seen = std::collections::HashSet::new();
        for w in &self.widgets {
            let id_ok = !w.id.is_empty() && w.id.len() <= 100 && w.id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
            if !id_ok {
                return Err(MiniError::invalid(format!("widget id {:?} must be 1–100 characters of a-z, 0-9, . - _", w.id)));
            }
            if !seen.insert(w.id.as_str()) {
                return Err(MiniError::invalid(format!("duplicate widget {}", w.id)));
            }
            if w.title.trim().is_empty() || w.title.chars().count() > 100 {
                return Err(MiniError::invalid(format!("widget {} needs a title of at most 100 characters", w.id)));
            }
            if !(w.action.is_empty() && w.ext.source.is_some()) {
                let Some(a) = self.action(&w.action) else {
                    return Err(MiniError::invalid(format!("widget {} names {}, which is not one of this app's actions", w.id, w.action)));
                };
                if a.side_effect != SideEffect::None {
                    return Err(MiniError::invalid(format!("widget {}: action {} must have side effect none", w.id, w.action)));
                }
            }
            if let Some(s) = w.sizes.iter().find(|s| !WIDGET_SIZES.contains(&s.as_str())) {
                return Err(MiniError::invalid(format!("widget {}: unknown size {s} (s, m, l, xl)", w.id)));
            }
            if let Some(d) = &w.default_size {
                let allowed = if w.sizes.is_empty() { WIDGET_SIZES.contains(&d.as_str()) } else { w.sizes.contains(d) };
                if !allowed {
                    return Err(MiniError::invalid(format!("widget {}: defaultSize {d} is not one of its sizes", w.id)));
                }
            }
            if w.refresh_sec.is_some_and(|r| r < WIDGET_MIN_REFRESH_SEC) {
                return Err(MiniError::invalid(format!("widget {}: refreshSec must be at least {WIDGET_MIN_REFRESH_SEC}", w.id)));
            }
            if w.input.as_ref().is_some_and(|i| !i.is_object()) {
                return Err(MiniError::invalid(format!("widget {}: input must be a JSON schema object", w.id)));
            }
            widgets::validate_widget(self, w)?;
        }
        Ok(())
    }

    /// § 3.8: a dotted intent name, a title, exactly one of an own action or an own view; `map` only with an action.
    fn validate_intents(&self) -> MiniResult<()> {
        let mut seen = std::collections::HashSet::new();
        for i in &self.intents {
            let name_ok = i.intent.len() >= 3
                && i.intent.len() <= 100
                && i.intent.contains('.')
                && !i.intent.starts_with('.')
                && !i.intent.ends_with('.')
                && i.intent.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | '_'));
            if !name_ok {
                return Err(MiniError::invalid(format!("intent {:?} must look like share.url ([a-z0-9._-], 3–100 characters)", i.intent)));
            }
            if i.title.trim().is_empty() || i.title.chars().count() > 100 {
                return Err(MiniError::invalid(format!("intent {} needs a title of at most 100 characters", i.intent)));
            }
            let target = match (&i.action, &i.view) {
                (Some(a), None) => {
                    if self.action(a).is_none() {
                        return Err(MiniError::invalid(format!("intent {} names {a}, which is not one of this app's actions", i.intent)));
                    }
                    a.clone()
                }
                (None, Some(v)) => {
                    if !self.views.iter().any(|x| &x.id == v) {
                        return Err(MiniError::invalid(format!("intent {} names the unknown view {v}", i.intent)));
                    }
                    if i.map.is_some() {
                        return Err(MiniError::invalid(format!("intent {}: map only applies to an action", i.intent)));
                    }
                    if i.result.is_some() {
                        return Err(MiniError::invalid(format!("intent {}: result only applies to an action", i.intent)));
                    }
                    format!("view:{v}")
                }
                _ => return Err(MiniError::invalid(format!("intent {} needs exactly one of action or view", i.intent))),
            };
            if !seen.insert((i.intent.clone(), target)) {
                return Err(MiniError::invalid(format!("intent {} is declared twice for the same handler", i.intent)));
            }
            if i.schemes.len() > 10 || i.schemes.iter().any(|x| x.is_empty() || x.len() > 32 || !x.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '+' | '-' | '.'))) {
                return Err(MiniError::invalid(format!("intent {}: schemes must be lowercase URL schemes like https or file", i.intent)));
            }
            if i.types.len() > 32 || i.types.iter().any(|x| {
                let Some((major, minor)) = x.split_once('/') else { return true };
                major.is_empty() || minor.is_empty() || x.len() > 128
                    || !major.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
                    || !(minor == "*" || minor.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '+' | '-')))
            }) {
                return Err(MiniError::invalid(format!("intent {}: types must be MIME types, optionally with a wildcard subtype", i.intent)));
            }
            if i.extensions.len() > 32 || i.extensions.iter().any(|x| {
                let x = x.strip_prefix('.').unwrap_or(x);
                x.is_empty() || x.len() > 32 || !x.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
            }) {
                return Err(MiniError::invalid(format!("intent {}: extensions must be file extensions without path separators", i.intent)));
            }
            if let Some(m) = &i.map {
                if m.len() > 50 || m.keys().any(|k| k.is_empty() || k.len() > 100) {
                    return Err(MiniError::invalid(format!("intent {}: map has too many or invalid keys", i.intent)));
                }
            }
            if let Some(r) = &i.result {
                if !self.views.iter().any(|x| x.id == r.view) {
                    return Err(MiniError::invalid(format!("intent {}: result names the unknown view {}", i.intent, r.view)));
                }
                if r.params.len() > 50 || r.params.keys().any(|k| k.is_empty() || k.len() > 100) {
                    return Err(MiniError::invalid(format!("intent {}: result.params has too many or invalid keys", i.intent)));
                }
            }
        }
        Ok(())
    }

    pub fn widget(&self, id: &str) -> Option<&WidgetDef> {
        self.widgets.iter().find(|w| w.id == id)
    }

    pub fn declares(&self, capability: &str) -> Option<&CapabilityRequest> {
        self.capabilities.iter().find(|c| c.id == capability)
    }

    pub fn action(&self, id: &str) -> Option<&ActionDef> {
        self.actions.iter().find(|a| a.id == id)
    }

    /// The worker file that answers `action`: `entry.widgetWorker` for one a widget of this app reads, else `entry.worker`.
    pub fn worker_for(&self, action: &str) -> Option<&str> {
        let reads = |w: &WidgetDef| match &w.ext.source {
            Some(s) => s.app.is_none() && s.action.as_deref() == Some(action),
            None => w.action == action,
        };
        match &self.entry.widget_worker {
            Some(small) if self.widgets.iter().any(reads) => Some(small.as_str()),
            _ => self.entry.worker.as_deref(),
        }
    }
}

// ---------------------------------------------------------------- context and scopes

/// Where something is installed or listed.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum ScopeKind {
    User,
    Project,
    Workspace,
    Org,
    Public,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct Scope {
    pub kind: ScopeKind,
    /// `None` for `user` (the local person) and `public`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

/// The active place a person is working in (sidebar switcher).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    /// Portal account id; `None` for personal workspaces.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub org: Option<String>,
    /// `local:ws_…` or a portal workspace id.
    pub workspace: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
}

// ---------------------------------------------------------------- actors

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum Actor {
    /// The person using this Mac (shell or CLI).
    User,
    /// An app acting on its own behalf (UI or worker).
    App { app_id: String },
    /// The built-in agent running a task for the person.
    Agent { run_id: String, app_id: String },
    /// An external agent connected through MCP or the API.
    External { agent_id: String, name: String },
    System,
}

impl Actor {
    pub fn kind_str(&self) -> &'static str {
        match self {
            Actor::User => "user",
            Actor::App { .. } => "app",
            Actor::Agent { .. } => "agent",
            Actor::External { .. } => "external",
            Actor::System => "system",
        }
    }
    pub fn is_agentic(&self) -> bool {
        matches!(self, Actor::Agent { .. } | Actor::External { .. })
    }
    pub fn label(&self) -> String {
        match self {
            Actor::User => "You".into(),
            Actor::App { app_id } => app_id.clone(),
            Actor::Agent { run_id, .. } => format!("Agent ({run_id})"),
            Actor::External { name, .. } => name.clone(),
            Actor::System => "Mini".into(),
        }
    }
    /// The name a person reads in a question ("Agent wants to create a note"): no run id, which the request carries itself.
    pub fn name(&self) -> String {
        match self {
            Actor::Agent { .. } => "Agent".into(),
            _ => self.label(),
        }
    }
}

// ---------------------------------------------------------------- installed apps

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub id: String,
    pub version: String,
    /// Shared, not copied: a manifest is large (every action's schema), and most requests go through a copy of the whole app list.
    pub manifest: Arc<Manifest>,
    pub scope: Scope,
    pub enabled: bool,
    /// Installed because an org/workspace template requires it.
    #[serde(default)]
    pub required: bool,
    /// `local` | `portal:<accountId>` | `file` | `dev`
    pub source: String,
    pub sha256: String,
    pub installed_at: i64,
    /// Absolute path of the unpacked package.
    pub dir: PathBuf,
}

// ---------------------------------------------------------------- actions

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvokeRequest {
    pub action: String,
    #[serde(default)]
    pub input: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context: Option<Context>,
    /// Agent task/run id: lets `allow_task` decisions cover the whole run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    /// Wait for a pending request up to this long before returning `pending` (ms). 0 = return at once.
    #[serde(default)]
    pub wait_ms: u64,
    /// Trust (TRUST-HOST.md Part 2): the input carries text from other sites, `{ from: string[], to?: string }`. Checked by
    /// the host (`Stain::parse`); a stained call is never covered by a rule or a task yes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stain: Option<Value>,
    /// What the task read in the person's own apps and this call would show to others, `{ facts: [{ text, from }], more?, seenBy }`
    /// (`PrivateNote::parse`). Counted only from Mini's own Agent; it can only add a question, never take one away.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub private: Option<Value>,
    /// Trust (TRUST-HOST.md Part 5): what an external agent says the call is for (MCP `_meta.reason`). The card quotes it
    /// in its because line as the agent's words (`Claude Code says: "…"`), never in a cell and never in Mini's voice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claim: Option<String>,
    /// Retry identity: the same caller repeating the same key never runs a side-effecting action twice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idempotency_key: Option<String>,
    /// The person is in the chat this call comes from and can answer (CONTRACT § 4.2). Counted only for Mini's own Agent calling
    /// from its open view; every other way in clears it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub attended: bool,
}

/// The worker handler an action with `asks: "every-time"` is described by. The host adds it to its own copy of the manifest for
/// the one call, so it is no action: nobody can list it or call it.
pub const DESCRIBE_CALL: &str = "describeCall";
/// The input key the host puts what the person said yes to under, for the run it allows: `{ plan }`. No caller can send it.
pub const ASKED_KEY: &str = "$asked";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum InvokeResponse {
    Ok { output: Value, invocation: String },
    Pending { request: String, expires_at: i64, invocation: String },
    Denied { error: MiniError, invocation: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionInfo {
    pub app_id: String,
    pub app_name: String,
    /// The action definition; its `id` is the action id (serialized flat, once).
    #[serde(flatten)]
    pub def: ActionDef,
}

impl ActionInfo {
    pub fn id(&self) -> &str {
        &self.def.id
    }
}

// ---------------------------------------------------------------- grants, rules, requests

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RuleDecision {
    Allow,
    Ask,
    Deny,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Grant {
    pub id: String,
    pub app_id: String,
    pub capability: String,
    #[serde(default)]
    pub constraints: Value,
    pub scope: Scope,
    pub decision: RuleDecision,
    pub granted_by: String,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub id: String,
    /// user | agent | external | any
    pub actor_kind: String,
    /// glob on action id, e.g. `terminal.*`, or `cap:vault.fill`
    pub action_pattern: String,
    /// domain, path or `*`
    #[serde(default = "star")]
    pub r#where: String,
    pub decision: RuleDecision,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<Scope>,
    /// `local` or `org:<orgId>` (locked)
    pub source: String,
    pub created_at: i64,
    /// When the rule stops applying (ms epoch). `None`: no end (a legacy local rule, or an org rule).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    /// Where the rule came from: the request it was made from and the surface it was decided on, or `settings`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_from: Option<RuleOrigin>,
    /// The kind the host worked out when the rule was made from a request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<ActionKind>,
    /// The risk the line was made at (a line made in the ledger: the person's reading, never below the kind's floor).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub risk: Option<Risk>,
    /// What a line made in the ledger is limited to (a pay line's `amountMax`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub constraints: Option<RuleConstraints>,
}

/// Where a rule was made (Trust, TRUST-HOST.md).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuleOrigin {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// A decide surface (`menubar`, `island`), or `settings` for the rules API.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
}

/// What an action does, in the approval card's vocabulary (TRUST-SPEC.md 5.3).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum ActionKind {
    Send,
    Pay,
    Delete,
    Edit,
    Run,
    Site,
    Share,
    Install,
    Guest,
    Credential,
    Connect,
    Update,
    Other,
}

impl ActionKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ActionKind::Send => "send",
            ActionKind::Pay => "pay",
            ActionKind::Delete => "delete",
            ActionKind::Edit => "edit",
            ActionKind::Run => "run",
            ActionKind::Site => "site",
            ActionKind::Share => "share",
            ActionKind::Install => "install",
            ActionKind::Guest => "guest",
            ActionKind::Credential => "credential",
            ActionKind::Connect => "connect",
            ActionKind::Update => "update",
            ActionKind::Other => "other",
        }
    }
}

/// The longest a task yes (`allow_task`, `allow_task_site`, `allow_task_where`) lives: 8 hours from the decision.
pub const TASK_YES_MAX_MS: i64 = 8 * 60 * 60 * 1000;

fn star() -> String {
    "*".into()
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RequestKind {
    Action,
    Capability,
    Credential,
    AgentConnect,
    Install,
    Update,
    /// A question an agent run asks the person (CONTRACT § 4, H32).
    Question,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RequestStatus {
    Pending,
    Allowed,
    Denied,
    Expired,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    AllowOnce,
    AllowTask,
    /// Allow the action for the rest of the task on the request's site only (CONTRACT § 4, H6b). An alias of
    /// `allow_task_where` that only binds to a site.
    AllowTaskSite,
    /// Allow the action for the rest of the task at the request's place only (`detail.bind`: a site, a folder or one
    /// recipient).
    AllowTaskWhere,
    AllowAlways,
    /// The person's answer to a `question` request (stored at `detail.answer`).
    Answer,
    Deny,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Risk {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
    pub id: String,
    pub kind: RequestKind,
    pub actor: Actor,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capability: Option<String>,
    pub summary: String,
    #[serde(default)]
    pub detail: Value,
    pub risk: Risk,
    pub status: RequestStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision: Option<Decision>,
    #[serde(default)]
    pub limits: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_at: Option<i64>,
    /// `user` or `org:<orgId>` when policy routes to admins.
    pub routed_to: String,
    /// The person's answer to a `question` request: `{choiceId?, text?, done?}` (also kept in `detail.answer`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answer: Option<Value>,
    /// How the call reached the host when it did not come from the shell or an app's own UI: `cli`, `mcp` or
    /// `integration` (data protection, D7). Set by the host from the token, never from the request body.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
}

// ---------------------------------------------------------------- activity

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEvent {
    pub id: String,
    pub at: i64,
    pub actor: Actor,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
    /// e.g. `action.invoke`, `capability.call`, `request.decided`, `app.installed`
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    pub summary: String,
    /// ok | denied | pending | error
    pub result: String,
    #[serde(default)]
    pub detail: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context: Option<Context>,
}

// ---------------------------------------------------------------- events

/// Server → client message on `/api/v1/events`. Serialized as `{ "type": "...", "at": ms, ...payload }`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    #[serde(rename = "type")]
    pub kind: String,
    pub at: i64,
    /// When set, only this app's tokens (and the shell) receive it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
    #[serde(flatten)]
    pub payload: serde_json::Map<String, Value>,
}

impl Event {
    pub fn new(kind: &str, payload: Value) -> Self {
        let payload = match payload {
            Value::Object(m) => m,
            Value::Null => serde_json::Map::new(),
            other => {
                let mut m = serde_json::Map::new();
                m.insert("value".into(), other);
                m
            }
        };
        Self { kind: kind.into(), at: now_ms(), app_id: None, payload }
    }
    pub fn for_app(mut self, app_id: &str) -> Self {
        self.app_id = Some(app_id.into());
        self
    }
}

// ---------------------------------------------------------------- capability seam

/// Output of a capability call: JSON, or a stream of JSON chunks (sent to clients as SSE).
pub enum CapOutput {
    Json(Value),
    Stream(BoxStream<'static, Value>),
}

/// One capability call, already authorized by the host (declared + granted).
#[derive(Clone)]
pub struct CapCall {
    pub actor: Actor,
    pub app_id: Option<String>,
    pub context: Context,
    pub op: String,
    pub args: Value,
    /// Constraints from the grant (manifest constraints narrowed by the person or org).
    pub constraints: Value,
    pub env: Arc<dyn HostEnv>,
}

/// A host service an app can use. Implemented in `mini-caps` (and `mini-desktop` for `host.webview`).
pub trait Capability: Send + Sync {
    fn id(&self) -> &'static str;
    fn ops(&self) -> &'static [&'static str];
    /// Side-effect class of an op, used for agent rules (`cap:<id>.<op>`).
    fn op_side_effect(&self, op: &str) -> SideEffect;
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>>;
}

/// One turn for a registered local agent (see [`HostEnv::local_model_complete`]).
#[derive(Debug, Clone, Default)]
pub struct LocalTurn {
    /// The whole conversation as one prompt, for an agent that starts without any of it.
    pub prompt: String,
    /// The caller's name for the conversation. An agent kept from the conversation's last turn already
    /// has what came before, so it is sent only the messages after its last reply. `None` starts a new
    /// agent session every turn.
    pub conversation: Option<String>,
    /// The conversation's messages in order, each as its role and its text.
    pub messages: Vec<(String, String)>,
    /// The project folder the person gave this conversation. `None` runs the agent in an empty folder of its own.
    pub project: Option<LocalProject>,
}

/// A project folder a local agent works in for one conversation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalProject {
    /// The folder itself: found, not a link, and directly inside the workspace folder.
    pub folder: PathBuf,
    /// Whether the agent may change files in it without asking each time. Commands and everything outside it still ask.
    pub edit: bool,
}

/// The document layouts that hosts can index from an app's sealed KV storage.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocumentCollection {
    Notes,
    Conversations,
}

/// Orders supported by the indexed Notes list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocumentOrder {
    PinnedFirst,
    Updated,
    PinnedOnly,
}

/// A filter on the one string field a collection's index keeps as its facet (Notes: the note's `kind`).
/// A document whose facet field is absent or is not a string has no value: `Is` never selects it, `Not` always does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DocumentFacet {
    /// Documents whose facet is exactly this string.
    Is(String),
    /// Documents whose facet is none of these strings, including documents without one.
    Not(Vec<String>),
}

/// A candidate for the Notes list. The app compares this rank to the record it subsequently reads.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentListRow {
    pub key: String,
    pub pinned: bool,
    pub updated_at: f64,
}

/// Rows in the requested order, including cutoff ties, and the total for its filter.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DocumentList {
    pub rows: Vec<DocumentListRow>,
    pub total: usize,
}

/// `net.fetch` wants to reach an address on the person's own network that the app did not list (`askLocal`): what the host
/// asks the person about, once for each app and address.
#[derive(Debug, Clone)]
pub struct LocalReach {
    pub actor: Actor,
    pub app_id: String,
    pub context: Context,
    /// The host as the request names it, lower-cased and without brackets.
    pub host: String,
    pub port: u16,
}

/// How a saved secret goes into a request (`net.fetch` `attach.as`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AttachAs {
    Bearer,
    Basic,
    Header,
    Query,
}

/// `net.fetch` wants the host to put a saved secret into a request (`attach`): what the host checks and asks the person
/// about, once for each app, vault item and origin.
#[derive(Debug, Clone)]
pub struct SecretSend {
    pub actor: Actor,
    pub app_id: String,
    pub context: Context,
    pub item_id: String,
    pub how: AttachAs,
    /// `http` or `https`.
    pub scheme: String,
    /// Lower-cased and without brackets.
    pub host: String,
    pub port: u16,
}

/// The secret [`HostEnv::secret_for_request`] lends to a provider for one request. Never given to an app, logged or stored;
/// `Debug` hides it.
#[derive(Clone)]
pub struct LentSecret {
    pub username: Option<String>,
    pub secret: String,
}

impl std::fmt::Debug for LentSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("LentSecret(••••••)")
    }
}

/// What the host lends to capability providers and the worker runtime.
pub trait HostEnv: Send + Sync {
    fn profile_dir(&self) -> PathBuf;
    /// Folder bound to a workspace (local workspaces can have one), used for `${workspace}` roots.
    fn workspace_folder(&self, context: &Context) -> Option<PathBuf>;
    /// True only when the host read this personal workspace's record and it names no folder. An unknown workspace,
    /// a failed read, or a folder that is set but gone from the disk is false: none of those prove there is no folder.
    fn personal_workspace_unbound(&self, _context: &Context) -> bool {
        false
    }
    /// The person's Downloads folder, where the Browser's pages save (`web.pdf/keep`). `None` when it is not known.
    fn downloads_dir(&self) -> Option<PathBuf> {
        None
    }
    fn emit(&self, event: Event);
    fn log_activity(&self, event: ActivityEvent);

    /// Namespaced key-value storage: namespace is usually `app:<id>:<scope>`.
    fn kv_get(&self, namespace: &str, key: &str) -> MiniResult<Option<Value>>;
    fn kv_get_many(&self, namespace: &str, keys: &[String]) -> MiniResult<std::collections::HashMap<String, Value>> {
        let mut out = std::collections::HashMap::with_capacity(keys.len());
        for k in keys {
            if let Some(v) = self.kv_get(namespace, k)? {
                out.insert(k.clone(), v);
            }
        }
        Ok(out)
    }
    /// Non-blocking cache probe for `kv_get`. Returns `Some(val)` only when the host knows its
    /// in-memory cache is fresh and holds `key` (present or absent), avoiding blocking-pool hops.
    fn try_kv_get_cached(&self, _namespace: &str, _key: &str) -> Option<Option<Value>> {
        None
    }
    /// Non-blocking cache probe for `kv_get_many`. Returns `Some(map)` only when the cache is
    /// fresh and every requested key is resolved in memory.
    fn try_kv_get_many_cached(
        &self,
        _namespace: &str,
        _keys: &[&str],
    ) -> Option<serde_json::Map<String, Value>> {
        None
    }
    fn kv_get_prefix(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<(String, Value)>> {
        let keys = self.kv_list(namespace, prefix)?;
        let mut out = Vec::with_capacity(keys.len());
        for k in keys {
            if let Some(v) = self.kv_get(namespace, &k)? {
                out.push((k, v));
            }
        }
        Ok(out)
    }
    /// At most `limit` rows in key order. Hosts with an indexed store can apply the limit in their query.
    fn kv_get_prefix_limited(
        &self,
        namespace: &str,
        prefix: &str,
        limit: usize,
    ) -> MiniResult<Vec<(String, Value)>> {
        let mut rows = self.kv_get_prefix(namespace, prefix)?;
        rows.truncate(limit);
        Ok(rows)
    }
    /// Candidate keys for an ASCII substring, in key order. `None` requests a full scan. With a facet, keys the
    /// index knows to be outside it are left out; the answer stays a superset of the matches inside it.
    fn document_search(
        &self,
        _namespace: &str,
        _collection: DocumentCollection,
        _term: &str,
        _facet: Option<&DocumentFacet>,
    ) -> MiniResult<Option<Vec<String>>> {
        Ok(None)
    }
    /// Candidate keys for a limited Notes list. `None` requests a full scan. With a facet, the rows and the total
    /// cover only the notes inside it.
    fn document_list(
        &self,
        _namespace: &str,
        _order: DocumentOrder,
        _limit: usize,
        _facet: Option<&DocumentFacet>,
    ) -> MiniResult<Option<DocumentList>> {
        Ok(None)
    }
    fn kv_set(&self, namespace: &str, key: &str, value: &Value) -> MiniResult<()>;
    fn kv_set_raw_json(&self, namespace: &str, key: &str, json: &str) -> MiniResult<()> {
        let v: Value = serde_json::from_str(json).map_err(|e| MiniError::invalid(format!("invalid JSON: {e}")))?;
        self.kv_set(namespace, key, &v)
    }
    fn kv_set_many_raw(&self, namespace: &str, entries: &[(String, String)]) -> MiniResult<()> {
        for (k, json) in entries {
            self.kv_set_raw_json(namespace, k, json)?;
        }
        Ok(())
    }
    /// Atomic compare-and-exchange; None denotes an absent key, not JSON null.
    fn kv_compare_exchange(&self, _namespace: &str, _key: &str, _expected: Option<&Value>, _value: Option<&Value>) -> MiniResult<bool> {
        Err(MiniError::invalid("atomic storage is unavailable"))
    }
    /// Check the expected values and apply all writes in one transaction. `None` tests for an absent key.
    fn kv_compare_exchange_many(
        &self,
        _namespace: &str,
        _checks: &[(String, Option<Value>)],
        _entries: &[(String, String)],
        _delete_keys: &[String],
    ) -> MiniResult<bool> {
        Err(MiniError::invalid("atomic batch storage is unavailable"))
    }
    fn kv_delete(&self, namespace: &str, key: &str) -> MiniResult<()>;
    fn kv_delete_many(&self, namespace: &str, keys: &[String]) -> MiniResult<usize> {
        for k in keys {
            self.kv_delete(namespace, k)?;
        }
        Ok(keys.len())
    }
    fn kv_list(&self, namespace: &str, prefix: &str) -> MiniResult<Vec<String>>;

    /// Catalogs for locally registered agent runtimes that the person enabled for model calls.
    fn local_model_providers(&self) -> MiniResult<Vec<Value>> {
        Ok(Vec::new())
    }

    /// Host providers the person turned on that cannot be used right now, as `{id, name, kind, reason}`
    /// (a coding agent whose check failed, an env key whose catalog could not be fetched). Listed so a
    /// model picker can show them disabled with the reason instead of silently dropping them.
    fn unavailable_model_providers(&self) -> MiniResult<Vec<Value>> {
        Ok(Vec::new())
    }

    /// Run one turn in the registered local agent `id`. `asker` is who the turn is for: when the agent
    /// asks before making one of its own tool calls, the person is asked in that actor's name.
    fn local_model_complete(&self, _id: String, _model: String, _turn: LocalTurn, _asker: Actor) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async { Err(MiniError::not_found("Local model runtimes are unavailable.")) })
    }

    /// Read a secret field from the vault for host-side use only (model keys, fills). Never return it to apps.
    fn vault_secret(&self, item_id: &str, field: &str) -> MiniResult<String>;

    /// May this app reach this address on the person's own network? The host answers from the person's earlier yes, or asks
    /// them. A host that cannot ask refuses.
    fn allow_local_reach(&self, ask: LocalReach) -> BoxFuture<'static, MiniResult<()>> {
        Box::pin(async move { Err(MiniError::forbidden(format!("`{}` is on your own network, and Mini cannot ask about it here", ask.host))) })
    }

    /// A saved secret for one request, after every check (the app holds `vault` and `net.fetch`, no agent is behind the
    /// call, the vault is unlocked) and the person's yes for this app, item and origin. Host-side only.
    fn secret_for_request(&self, _ask: SecretSend) -> BoxFuture<'static, MiniResult<LentSecret>> {
        Box::pin(async { Err(MiniError::forbidden("saved keys cannot be used here")) })
    }

    /// Read a model API key from the host's environment, live, for a provider the host surfaced from
    /// it (`apiKeyEnv`). Host-side only, like [`HostEnv::vault_secret`]; hosts limit it to known key variables.
    fn env_secret(&self, var: &str) -> MiniResult<String> {
        Err(MiniError::not_found(format!("The environment variable {var} is not available here.")))
    }

    /// Invoke an action through the full dispatcher (grants, rules, requests).
    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>>;

    /// Call a capability through the checked path (used by workers: `ctx.cap`).
    fn cap(&self, actor: Actor, app_id: String, context: Context, capability: String, op: String, args: Value)
        -> BoxFuture<'static, MiniResult<CapOutput>>;

    /// Ask the person (or org) and wait for the decision.
    fn ask(&self, request: ApprovalRequest, wait_ms: u64) -> BoxFuture<'static, MiniResult<ApprovalRequest>>;

    /// The person's settings for an app (stored values merged over manifest defaults, secrets
    /// included: workers may read them). `Null` means "unknown": workers then see manifest defaults only.
    /// Workers expose the result as `ctx.settings` (CR R2/H5).
    fn app_settings(&self, _app_id: &str, _context: &Context) -> MiniResult<Value> {
        Ok(Value::Null)
    }

    /// The country the person chose in Settings, General, "Where you are" (`general.region`), like `IN`. Workers read it
    /// as `miniCountry` and write dates in its order, as the app's page does. `None` where nothing is chosen.
    fn person_country(&self) -> Option<String> {
        None
    }

    /// The published org policy that applies in `context`: `{<area>: {<key>: value}}`, `{}` outside an
    /// org or when nothing is published (CONTRACT § 4 "Org policy"). Providers read their keys from it
    /// (`models.*`); workers expose it as `ctx.policy`.
    fn org_policy(&self, _context: &Context) -> Value {
        Value::Object(Default::default())
    }

    /// `ctx.widgets.update(widgetId, data)` from a worker (AK19): push new `WidgetData` for one of the app's own widgets.
    /// Answers `{accepted: bool, reason?}`; a host without the widget runtime keeps the default.
    fn widget_push(&self, _app_id: &str, _context: &Context, _widget: &str, _input: &Value, _data: Value) -> MiniResult<Value> {
        Err(MiniError::new(ErrorCode::UnsupportedRole, "This host has no widget runtime."))
    }
}

// ---------------------------------------------------------------- worker seam

/// Runs `worker.js` actions headless. Implemented by `mini-runtime`.
pub trait WorkerExecutor: Send + Sync {
    #[allow(clippy::too_many_arguments)]
    fn run(
        &self,
        app: InstalledApp,
        action: String,
        input: Value,
        actor: Actor,
        context: Context,
        task: Option<String>,
        env: Arc<dyn HostEnv>,
    ) -> BoxFuture<'static, MiniResult<Value>>;

    /// Cancel every call of `app_id` that is running now (`POST /api/v1/apps/{id}/stop`, CR F5).
    /// Returns how many calls were told to stop. Executors that cannot cancel keep the default.
    fn stop(&self, _app_id: &str) -> usize {
        0
    }

    /// Like `run`, and also reports what the call cost (`RunStats`): the widget runtime's budgets (AK19) read it.
    /// Executors that cannot measure keep the default, which reports zero.
    #[allow(clippy::too_many_arguments)]
    fn run_measured(&self, app: InstalledApp, action: String, input: Value, actor: Actor, context: Context, task: Option<String>, env: Arc<dyn HostEnv>)
        -> BoxFuture<'static, MiniResult<(Value, RunStats)>> {
        let f = self.run(app, action, input, actor, context, task, env);
        Box::pin(async move { f.await.map(|v| (v, RunStats::default())) })
    }
}

// ---------------------------------------------------------------- gateway seam (MCP, CLI)

/// The action surface external agents and the CLI use. Implemented by `mini-host` (in-process)
/// and by an HTTP client (for `mini mcp` talking to a running host).
pub trait ActionGateway: Send + Sync {
    fn list_actions(&self, actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>>;
    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>>;
    fn list_apps(&self, actor: Actor) -> BoxFuture<'static, MiniResult<Value>>;
    fn activity(&self, actor: Actor, limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>>;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Manifest {
        serde_json::from_value(serde_json::json!({
            "schema": "mini.app/v1", "id": "dev.mini.notes", "name": "Notes", "version": "1.0.0",
            "publisher": {"id": "mini", "name": "Mini"},
            "entry": {"ui": "ui/index.html", "worker": "worker.js"},
            "views": [{"id": "main", "title": "Notes", "slots": ["pane"]}],
            "actions": [{"id": "notes.create.v1", "title": "Create", "sideEffect": "local", "handler": "worker"}],
            "capabilities": [{"id": "storage.kv", "reason": "Keep notes"}, {"id": "net.fetch", "hosts": ["a.example.com"]}]
        }))
        .unwrap()
    }

    /// `entry.widgetWorker` answers what the app's own widgets read; everything else, and every app without it, stays with `entry.worker`.
    #[test]
    fn a_widget_worker_answers_only_what_a_widget_of_the_app_reads() {
        let action = |id: &str| serde_json::json!({"id": id, "title": id, "sideEffect": "none", "handler": "worker"});
        let mut raw = serde_json::to_value(sample()).unwrap();
        raw["actions"] = serde_json::json!([action("notes.list.v1"), action("notes.widget.recent.v1"), action("notes.widget.pinned.v1")]);
        raw["widgets"] = serde_json::json!([
            {"id": "recent", "title": "Recent", "action": "notes.widget.recent.v1", "sizes": ["s"]},
            {"id": "pinned", "title": "Pinned", "source": {"action": "notes.widget.pinned.v1"}, "sizes": ["s"]}
        ]);
        let read = |raw: &Value| serde_json::from_value::<Manifest>(raw.clone()).unwrap();
        assert_eq!(read(&raw).worker_for("notes.widget.recent.v1"), Some("worker.js"));

        raw["entry"]["widgetWorker"] = "widget-worker.js".into();
        let m = read(&raw);
        m.validate().unwrap();
        assert_eq!(m.worker_for("notes.widget.recent.v1"), Some("widget-worker.js"));
        assert_eq!(m.worker_for("notes.widget.pinned.v1"), Some("widget-worker.js"));
        assert_eq!(m.worker_for("notes.list.v1"), Some("worker.js"));
        assert_eq!(serde_json::to_value(&m).unwrap()["entry"]["widgetWorker"], "widget-worker.js");

        raw["entry"].as_object_mut().unwrap().remove("worker");
        raw["actions"] = serde_json::json!([]);
        raw["widgets"] = serde_json::json!([]);
        assert!(read(&raw).validate().unwrap_err().message.contains("entry.widgetWorker needs entry.worker"));
    }

    fn with_settings(settings: Value) -> Result<Manifest, String> {
        let mut raw = serde_json::to_value(sample()).unwrap();
        raw["settings"] = settings;
        let m: Manifest = serde_json::from_value(raw).map_err(|e| e.to_string())?;
        m.validate().map(|_| m).map_err(|e| e.message)
    }

    #[test]
    fn a_manifest_may_declare_json_settings_and_number_ranges() {
        let settings = serde_json::json!([
            {"key": "templates", "type": "json", "title": "Templates", "default": {"weekly": true}},
            {"key": "autosave", "type": "number", "title": "Autosave seconds", "default": 10, "min": 2, "max": 60.5},
            {"key": "sort", "type": "enum", "title": "Sort by", "options": ["recent"], "default": "recent"}
        ]);
        let m = with_settings(settings).unwrap();
        // The bounds reach the shell, and a setting without them says nothing about them.
        let out = serde_json::to_value(&m.settings).unwrap();
        assert_eq!((out[1]["min"].as_f64(), out[1]["max"].as_f64()), (Some(2.0), Some(60.5)));
        assert!(out[2].get("min").is_none() && out[2].get("max").is_none(), "{out}");
        assert_eq!(serde_json::from_value::<Vec<SettingDef>>(out).unwrap(), m.settings);
    }

    #[test]
    fn a_range_and_a_json_default_must_hold_and_older_manifests_are_read_as_before() {
        let number = |extra: Value| {
            let mut s = serde_json::json!({"key": "n", "type": "number", "title": "Count"});
            s.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            with_settings(serde_json::json!([s]))
        };
        assert_eq!(number(serde_json::json!({"min": 9, "max": 2})).unwrap_err(), "setting n: min is above max");
        assert_eq!(number(serde_json::json!({"min": 2, "default": 1})).unwrap_err(), "setting n: its default is refused: Count must be 2 or more.");
        assert_eq!(number(serde_json::json!({"max": 2, "default": "1"})).unwrap_err(), "setting n: its default is refused: Count has the wrong type (expected number).");
        assert!(number(serde_json::json!({"min": "2"})).is_err(), "a bound is a number");
        number(serde_json::json!({"min": 2, "max": 2, "default": 2})).unwrap();
        let big = with_settings(serde_json::json!([{"key": "j", "type": "json", "title": "Rules", "default": "x".repeat(SETTING_JSON_MAX_BYTES)}]));
        assert_eq!(big.unwrap_err(), "setting j: its default is refused: Rules is too large: 64 KB at most.");
        // What the host never checked it still does not refuse: a default of another type, a type it does not know, bounds elsewhere.
        with_settings(serde_json::json!([
            {"key": "a", "type": "number", "title": "A", "default": "ten"},
            {"key": "b", "type": "colour", "title": "B", "default": 3},
            {"key": "c", "type": "string", "title": "C", "min": 9, "max": 2}
        ])).unwrap();
    }

    #[test]
    fn a_setting_refuses_a_value_outside_its_range_or_too_large_in_a_sentence() {
        let def = |v: Value| serde_json::from_value::<SettingDef>(v).unwrap();
        let why = |d: &SettingDef, v: Value| d.check_value(&v).err().map(|e| e.message);
        let autosave = def(serde_json::json!({"key": "a", "type": "number", "title": "Autosave seconds", "min": 2, "max": 60}));
        for ok in [serde_json::json!(2), serde_json::json!(60.0), serde_json::json!(2.5)] {
            assert_eq!(why(&autosave, ok), None);
        }
        for out in [serde_json::json!(1.99), serde_json::json!(61), serde_json::json!(-1e300)] {
            assert_eq!(why(&autosave, out).as_deref(), Some("Autosave seconds must be from 2 to 60."));
        }
        assert_eq!(why(&autosave, serde_json::json!("10")).as_deref(), Some("Autosave seconds has the wrong type (expected number)."));
        assert_eq!(why(&SettingDef { min: None, ..autosave.clone() }, serde_json::json!(61)).as_deref(), Some("Autosave seconds must be 60 or less."));
        assert_eq!(why(&SettingDef { max: None, ..autosave }, serde_json::json!(0.5)).as_deref(), Some("Autosave seconds must be 2 or more."));
        let templates = def(serde_json::json!({"key": "t", "type": "json", "title": "Templates"}));
        for ok in [serde_json::json!({"weekly": [1, "x"]}), serde_json::json!("text"), serde_json::json!(false)] {
            assert_eq!(why(&templates, ok), None);
        }
        // The limit counts the JSON text: a string is its characters and two quotes.
        assert_eq!(why(&templates, serde_json::json!("x".repeat(SETTING_JSON_MAX_BYTES - 2))), None);
        assert_eq!(why(&templates, serde_json::json!("x".repeat(SETTING_JSON_MAX_BYTES - 1))).as_deref(), Some("Templates is too large: 64 KB at most."));
    }

    #[test]
    fn rate_limited_is_a_429_with_a_snake_case_wire_code() {
        assert_eq!(ErrorCode::RateLimited.http_status(), 429);
        assert_eq!(serde_json::to_value(ErrorCode::RateLimited).unwrap(), "rate_limited");
        assert_eq!(serde_json::from_value::<ErrorCode>(serde_json::json!("rate_limited")).unwrap(), ErrorCode::RateLimited);
        let e = MiniError::rate_limited("Slow down.", 1500);
        assert_eq!(e.detail.as_ref().unwrap()["retryAfterMs"], 1500);
        assert_eq!(e.to_body()["error"]["code"], "rate_limited");
        // every other code keeps its status
        let all = [
            (ErrorCode::Unauthenticated, 401), (ErrorCode::Forbidden, 403), (ErrorCode::NotFound, 404), (ErrorCode::InvalidInput, 400),
            (ErrorCode::Conflict, 409), (ErrorCode::Timeout, 504), (ErrorCode::RequestExpired, 504), (ErrorCode::UnsupportedRole, 422), (ErrorCode::UpstreamError, 502),
            (ErrorCode::Internal, 500),
        ];
        for (c, st) in all {
            assert_eq!(c.http_status(), st, "{c:?}");
        }
    }

    #[test]
    fn manifest_round_trip_and_validate() {
        let m = sample();
        m.validate().unwrap();
        assert_eq!(m.declares("net.fetch").unwrap().constraints["hosts"][0], "a.example.com");
        let back: Manifest = serde_json::from_value(serde_json::to_value(&m).unwrap()).unwrap();
        assert_eq!(back, m);
    }

    #[test]
    fn requires_names_only_declared_capabilities_once() {
        let with = |v: Value| {
            let mut raw = serde_json::to_value(sample()).unwrap();
            raw["requires"] = v;
            serde_json::from_value::<Manifest>(raw)
        };
        let declared = sample().capabilities[0].id.clone();
        let ok = with(serde_json::json!([declared])).unwrap();
        ok.validate().unwrap();
        assert_eq!(serde_json::to_value(&ok).unwrap()["requires"], serde_json::json!([declared]));
        assert!(serde_json::to_value(sample()).unwrap().get("requires").is_none(), "left out when empty");
        assert!(with(serde_json::json!(["host.desktop"])).unwrap().validate().unwrap_err().to_string().contains("requires names host.desktop"));
        assert!(with(serde_json::json!([declared, declared])).unwrap().validate().unwrap_err().to_string().contains("twice"));
        assert!(with(serde_json::json!("host.pty")).is_err(), "a list, not one id");
    }

    #[test]
    fn needs_computer_counts_only_an_explicit_true() {
        let with = |v: Option<Value>| {
            let mut raw = serde_json::to_value(sample()).unwrap();
            if let Some(v) = v {
                raw["needsComputer"] = v;
            }
            serde_json::from_value::<Manifest>(raw).unwrap()
        };
        let yes = with(Some(serde_json::json!(true)));
        assert!(yes.needs_computer);
        assert_eq!(serde_json::to_value(&yes).unwrap()["needsComputer"], true);
        let back: Manifest = serde_json::from_value(serde_json::to_value(&yes).unwrap()).unwrap();
        assert!(back.needs_computer);
        let absent = with(None);
        assert!(!absent.needs_computer);
        assert!(serde_json::to_value(&absent).unwrap().get("needsComputer").is_none());
        for bad in [serde_json::json!("yes"), serde_json::json!(1), serde_json::json!(null), serde_json::json!(false)] {
            let m = with(Some(bad.clone()));
            assert!(!m.needs_computer, "{bad}");
            m.validate().unwrap();
        }
    }

    #[test]
    fn host_desktop_is_installed_only_with_a_list_of_programs() {
        use serde_json::json;
        let declare = |extra: Value| {
            let mut m = sample();
            let mut c = extra;
            c["id"] = json!("host.desktop");
            m.capabilities.push(serde_json::from_value(c).unwrap());
            m.validate()
        };
        declare(json!({ "apps": ["com.apple.mail", "com.apple.Notes"], "reason": "File the receipt into your notes" })).unwrap();
        assert!(declare(json!({})).unwrap_err().message.contains("needs apps"));
        assert!(declare(json!({ "apps": ["*"] })).is_err());
        assert!(declare(json!({ "apps": ["com.apple.Terminal"] })).unwrap_err().message.contains("com.apple.Terminal"));
        assert!(!AUTO_GRANTED.contains(&"host.desktop"));
        // A second declaration cannot ride in behind a good first one.
        let mut m = sample();
        for apps in [json!(["com.apple.Notes"]), json!(["com.apple.Terminal"])] {
            m.capabilities.push(serde_json::from_value(json!({ "id": "host.desktop", "apps": apps })).unwrap());
        }
        assert!(m.validate().unwrap_err().message.contains("only once"));
    }

    /// Every capability has words for a refusal, never its id, and they name it as the Library does.
    #[test]
    fn every_capability_has_the_librarys_name_in_a_refusal() {
        let table = include_str!("../../../sdk/types/capabilities.ts");
        let words = |s: &str| -> Vec<String> {
            s.to_lowercase().split(|c: char| !c.is_alphanumeric()).map(|w| w.trim_end_matches('s').to_string()).filter(|w| w.len() > 2 && !["and", "the", "own", "it", "your", "read", "change"].contains(&w.as_str())).collect()
        };
        for id in CAPABILITIES {
            let said = capability_use(id).unwrap_or_else(|| panic!("no words for {id}"));
            assert!(!said.contains('.'), "{id} reads as an id: {said}");
            let case = table.split(&format!("case \"{id}\":")).nth(1).unwrap_or_else(|| panic!("{id} is not in the Library's table"));
            let title = case.split("title:").nth(1).and_then(|t| t.split("sentence").next()).unwrap();
            let named = words(title);
            assert!(words(said).iter().any(|w| named.contains(w)), "{id}: \"{said}\" does not name what the Library calls {title}");
        }
        assert_eq!(capability_use("made.up"), None);
    }

    #[test]
    fn audience_is_optional_and_restricted_to_any_or_person() {
        let mut m = sample();
        m.validate().unwrap();
        m.audience = Some("any".into());
        m.validate().unwrap();
        assert_eq!(serde_json::to_value(&m).unwrap()["audience"], "any");
        m.audience = Some("person".into());
        m.validate().unwrap();
        m.audience = Some("team".into());
        assert!(m.validate().is_err());
    }

    #[test]
    fn view_keep_alive_is_optional_and_round_trips() {
        let m = sample();
        assert!(!m.views[0].keep_alive);
        assert!(serde_json::to_value(&m.views[0]).unwrap().get("keepAlive").is_none());
        let v: ViewDef = serde_json::from_value(serde_json::json!({"id": "main", "title": "Terminal", "slots": ["pane"], "keepAlive": true})).unwrap();
        assert!(v.keep_alive);
        assert_eq!(serde_json::to_value(&v).unwrap()["keepAlive"], true);
    }

    /// CONTRACT § 5 "Links from outside Mini": off unless the view says so, and absent from what is written when off.
    #[test]
    fn view_outside_links_is_off_by_default_and_round_trips() {
        let m = sample();
        assert!(!m.views[0].outside_links);
        assert!(serde_json::to_value(&m.views[0]).unwrap().get("outsideLinks").is_none());
        let v: ViewDef = serde_json::from_value(serde_json::json!({"id": "main", "title": "Canvas", "slots": ["pane"], "outsideLinks": true})).unwrap();
        assert!(v.outside_links);
        assert_eq!(serde_json::to_value(&v).unwrap()["outsideLinks"], true);
        assert!(serde_json::from_value::<ViewDef>(serde_json::json!({"id": "main", "title": "Canvas", "outsideLinks": "yes"})).is_err());
    }

    /// CONTRACT § 5: a view is listed in the palette unless it says `unlisted`, which round-trips and is absent when off.
    #[test]
    fn view_unlisted_is_off_by_default_and_round_trips() {
        let m = sample();
        assert!(!m.views[0].unlisted);
        assert!(serde_json::to_value(&m.views[0]).unwrap().get("unlisted").is_none());
        let v: ViewDef = serde_json::from_value(serde_json::json!({"id": "about", "title": "Kept about this", "slots": ["sidebar-panel"], "unlisted": true})).unwrap();
        assert!(v.unlisted);
        assert_eq!(serde_json::to_value(&v).unwrap()["unlisted"], true);
        assert!(serde_json::from_value::<ViewDef>(serde_json::json!({"id": "about", "title": "Kept about this", "unlisted": "yes"})).is_err());
    }

    /// CONTRACT § 3 "Action previews": a valid preview is kept and round-trips (also flat in `ActionInfo`); an invalid one,
    /// or one of an unknown kind, is dropped and the manifest still reads and validates.
    #[test]
    fn action_preview_is_kept_when_valid_and_dropped_otherwise() {
        let action = |preview: Value| -> Value {
            serde_json::json!({"id": "notes.make.v1", "title": "Make", "sideEffect": "local", "handler": "worker",
                "input": {"type": "object", "properties": {"text": {"type": "string"}}}, "preview": preview})
        };
        let good = serde_json::json!({"kind": "text", "template": "Creates a note titled “{text}”"});
        let mut m = sample();
        m.actions.push(serde_json::from_value(action(good.clone())).unwrap());
        m.validate().unwrap();
        assert_eq!(m.actions[1].preview, Some(ActionPreview::Text { template: "Creates a note titled “{text}”".into() }));
        let back: Manifest = serde_json::from_value(serde_json::to_value(&m).unwrap()).unwrap();
        assert_eq!(back.actions[1].preview, m.actions[1].preview);
        assert_eq!(serde_json::to_value(&back.actions[1]).unwrap()["preview"], good);
        assert!(serde_json::to_value(&back.actions[0]).unwrap().get("preview").is_none(), "absent stays absent");
        let info: ActionInfo = serde_json::from_value(serde_json::json!({"appId": "a.b.c", "appName": "Notes", "id": "notes.make.v1",
            "title": "Make", "sideEffect": "local", "handler": "worker", "input": {"properties": {"text": {}}}, "preview": good})).unwrap();
        assert!(info.def.preview.is_some());
        assert_eq!(serde_json::to_value(&info).unwrap()["preview"], good);
        for bad in [
            serde_json::json!({"kind": "image", "src": "x.png"}),
            serde_json::json!({"kind": "text", "template": "Creates “{title}”"}),
            serde_json::json!({"kind": "text", "template": "one\ntwo"}),
            serde_json::json!("Creates a note"),
            serde_json::json!(null),
        ] {
            let def: ActionDef = serde_json::from_value(action(bad.clone())).unwrap_or_else(|e| panic!("{bad} refused the action: {e}"));
            assert!(def.preview.is_none(), "{bad} was kept");
            let mut m = sample();
            m.actions.push(def);
            m.validate().unwrap();
        }
    }

    #[test]
    fn rejects_bad_action_id() {
        let mut m = sample();
        m.actions[0].id = "create".into();
        assert!(m.validate().is_err());
    }

    #[test]
    fn ui_action_view_must_exist_and_be_a_ui_action() {
        let mut m = sample();
        m.actions.push(serde_json::from_value(serde_json::json!(
            {"id": "notes.focus.v1", "title": "Focus", "sideEffect": "none", "handler": "ui", "view": "main"}
        )).unwrap());
        m.validate().unwrap();
        let back: Manifest = serde_json::from_value(serde_json::to_value(&m).unwrap()).unwrap();
        assert_eq!(back.actions[1].view.as_deref(), Some("main"));
        assert!(back.actions[0].view.is_none() && serde_json::to_value(&back.actions[0]).unwrap().get("view").is_none());
        m.actions[1].view = Some("gone".into());
        assert!(m.validate().is_err());
        m.actions[1].view = Some("main".into());
        m.actions[0].view = Some("main".into()); // a worker action cannot name a view
        assert!(m.validate().is_err());
    }

    #[test]
    fn widgets_are_optional_and_validated() {
        let m = sample();
        assert!(m.widgets.is_empty() && m.intents.is_empty());
        assert!(serde_json::to_value(&m).unwrap().get("widgets").is_none(), "empty lists are not serialised");
        let mut m = sample();
        m.actions.push(serde_json::from_value(serde_json::json!(
            {"id": "notes.widget.pinned.v1", "title": "Pinned", "sideEffect": "none", "handler": "worker"}
        )).unwrap());
        let w = |v: serde_json::Value| -> WidgetDef { serde_json::from_value(v).unwrap() };
        m.widgets = vec![w(serde_json::json!({"id": "pinned", "title": "Pinned notes", "action": "notes.widget.pinned.v1", "sizes": ["s", "m"], "defaultSize": "m", "refreshSec": 60}))];
        m.validate().unwrap();
        let back: Manifest = serde_json::from_value(serde_json::to_value(&m).unwrap()).unwrap();
        assert_eq!(back, m);
        assert_eq!(serde_json::to_value(&m).unwrap()["widgets"][0]["defaultSize"], "m");
        let bad = |mut f: Box<dyn FnMut(&mut WidgetDef)>| { let mut c = m.clone(); f(&mut c.widgets[0]); c.validate().is_err() };
        assert!(bad(Box::new(|w| w.action = "notes.create.v1".into())), "side effect must be none");
        assert!(bad(Box::new(|w| w.action = "other.widget.v1".into())), "own action only");
        assert!(bad(Box::new(|w| w.sizes = vec!["huge".into()])));
        assert!(bad(Box::new(|w| w.default_size = Some("l".into()))), "defaultSize must be in sizes");
        assert!(bad(Box::new(|w| w.refresh_sec = Some(5))));
        assert!(bad(Box::new(|w| w.title = " ".into())));
        let mut dup = m.clone();
        dup.widgets.push(dup.widgets[0].clone());
        assert!(dup.validate().is_err());
    }

    #[test]
    fn intents_are_validated() {
        let mut m = sample();
        let i = |v: serde_json::Value| -> IntentDef { serde_json::from_value(v).unwrap() };
        m.intents = vec![
            i(serde_json::json!({"intent": "share.url", "title": "Save to Notes", "action": "notes.create.v1", "map": {"text": "$.url"}, "result": {"view": "main", "params": {"noteId": "$.id"}}})),
            i(serde_json::json!({"intent": "create.note", "title": "New note", "view": "main"})),
            i(serde_json::json!({"intent": "open.file", "title": "Open file", "action": "notes.create.v1", "types": ["application/pdf", "image/*"], "extensions": ["pdf", ".png"]})),
        ];
        m.validate().unwrap();
        let back: Manifest = serde_json::from_value(serde_json::to_value(&m).unwrap()).unwrap();
        assert_eq!(back, m);
        let bad = |idx: usize, f: &dyn Fn(&mut IntentDef)| { let mut c = m.clone(); f(&mut c.intents[idx]); c.validate().is_err() };
        assert!(bad(0, &|x| x.action = Some("gone.thing.v1".into())));
        assert!(bad(0, &|x| x.view = Some("main".into())), "not both");
        assert!(bad(1, &|x| x.view = None), "one of them");
        assert!(bad(1, &|x| x.view = Some("nope".into())));
        assert!(bad(1, &|x| x.map = Some(Default::default())), "map needs an action");
        let shows = |v: &str| Some(IntentResultView { view: v.into(), params: Default::default() });
        assert!(bad(1, &|x| x.result = shows("main")), "result needs an action");
        assert!(bad(0, &|x| x.result = shows("nope")), "result names a view of this app");
        assert!(bad(0, &|x| x.result.as_mut().unwrap().params = (0..51).map(|n| (n.to_string(), Value::Null)).collect()));
        assert!(serde_json::from_value::<IntentDef>(serde_json::json!({"intent": "share.url", "title": "T", "action": "a.b.v1", "result": {"params": {}}})).is_err(), "result needs a view");
        assert!(bad(0, &|x| x.intent = "Share URL".into()));
        assert!(bad(0, &|x| x.intent = "share".into()));
        assert!(bad(2, &|x| x.types = vec!["image/".into()]));
        assert!(bad(2, &|x| x.extensions = vec!["../pdf".into()]));
        let mut dup = m.clone();
        dup.intents.push(dup.intents[0].clone());
        assert!(dup.validate().is_err());
    }

    #[test]
    fn provides_and_consumes_are_optional_validated_and_round_trip() {
        let mut m = sample();
        assert!(m.provides.is_empty() && m.consumes.is_empty());
        let v = serde_json::to_value(&m).unwrap();
        assert!(v.get("provides").is_none() && v.get("consumes").is_none(), "absent stays absent");
        m.provides = vec![Provide { id: "voice.session".into(), version: "1.0.0".into(), features: vec!["level-signal".into()] }];
        m.consumes = vec![Consume { id: "island.activities".into(), range: "^1.0.0".into(), optional: true, features: vec![] }];
        m.validate().unwrap();
        let back: Manifest = serde_json::from_value(serde_json::to_value(&m).unwrap()).unwrap();
        assert_eq!(back, m);
        // `optional` defaults to true when the app does not say
        let c: Consume = serde_json::from_value(serde_json::json!({"id": "a.b", "range": "*"})).unwrap();
        assert!(c.optional);
        let hard: Consume = serde_json::from_value(serde_json::json!({"id": "a.b", "range": "*", "optional": false})).unwrap();
        assert!(!hard.optional);
        // older hosts drop fields they do not know; this one keeps them
        let raw = serde_json::json!({"schema": "mini.app/v1", "id": "dev.t.x", "name": "X", "version": "1.0.0", "publisher": {"id": "t", "name": "T"}, "entry": {"ui": "ui/index.html"}, "views": [{"id": "m", "title": "M", "slots": ["pane"]}],
            "provides": [{"id": "voice.session", "version": "1.2.0"}], "consumes": [{"id": "island.activities", "range": ">=1.0.0 <2.0.0"}]});
        let m: Manifest = serde_json::from_value(raw).unwrap();
        m.validate().unwrap();
        assert_eq!(m.provides[0].version, "1.2.0");
    }

    #[test]
    fn bad_provides_and_consumes_are_rejected() {
        let base = |extra: serde_json::Value| {
            let mut raw = serde_json::json!({"schema": "mini.app/v1", "id": "dev.t.x", "name": "X", "version": "1.0.0", "publisher": {"id": "t", "name": "T"}, "entry": {"ui": "ui/index.html"}, "views": [{"id": "m", "title": "M", "slots": ["pane"]}]});
            for (k, v) in extra.as_object().unwrap() {
                raw[k] = v.clone();
            }
            serde_json::from_value::<Manifest>(raw).unwrap().validate()
        };
        assert!(base(serde_json::json!({"provides": [{"id": "voice", "version": "1.0.0"}]})).is_err(), "needs a namespace");
        assert!(base(serde_json::json!({"provides": [{"id": "Voice.Session", "version": "1.0.0"}]})).is_err());
        assert!(base(serde_json::json!({"provides": [{"id": "voice.session", "version": "1.0"}]})).is_err(), "full semver");
        assert!(base(serde_json::json!({"provides": [{"id": "a.b", "version": "1.0.0"}, {"id": "a.b", "version": "1.1.0"}]})).is_err());
        assert!(base(serde_json::json!({"provides": [{"id": "a.b", "version": "1.0.0", "features": ["Bad Feature"]}]})).is_err());
        assert!(base(serde_json::json!({"consumes": [{"id": "a.b", "range": "1.0"}]})).is_err(), "operator and full version");
        assert!(base(serde_json::json!({"consumes": [{"id": "a.b", "range": "^1"}]})).is_err());
        assert!(base(serde_json::json!({"consumes": [{"id": "a.b", "range": ">=1.0.0, <2.0.0"}]})).is_err(), "space, not comma");
        assert!(base(serde_json::json!({"consumes": [{"id": "a.b", "range": "latest"}]})).is_err());
        assert!(base(serde_json::json!({"consumes": [{"id": "a.b", "range": "*"}, {"id": "a.b", "range": "*"}]})).is_err());
        let many: Vec<_> = (0..17).map(|i| serde_json::json!({"id": format!("a.b{i}"), "range": "*"})).collect();
        assert!(base(serde_json::json!({ "consumes": many })).is_err());
    }

    /// Shared with the SDK (`sdk/js/src/link.ts`): the same ranges and versions must give the same answers.
    #[test]
    fn link_ranges_match_the_shared_cases() {
        let doc: serde_json::Value = serde_json::from_str(include_str!("../../../sdk/js/contract/link-ranges.cases.json")).unwrap();
        for c in doc["cases"].as_array().unwrap() {
            let (range, version) = (c["range"].as_str().unwrap(), c["version"].as_str().unwrap());
            if let Some(valid) = c.get("valid").and_then(|v| v.as_bool()) {
                assert_eq!(range_valid(range), valid, "valid? {range}");
            }
            if let Some(m) = c.get("matches").and_then(|v| v.as_bool()) {
                assert_eq!(range_matches(range, version), m, "{version} in {range}");
            }
        }
    }

    #[test]
    fn skills_path_is_optional_and_confined() {
        let mut m = sample();
        assert!(m.skills.is_none());
        assert!(serde_json::to_value(&m).unwrap().get("skills").is_none(), "absent stays absent");
        for ok in ["skills", "skills/", "agent/skills/", "a.b/c_d-e"] {
            m.skills = Some(ok.into());
            m.validate().unwrap_or_else(|e| panic!("{ok}: {}", e.message));
        }
        let back: Manifest = serde_json::from_value(serde_json::to_value(&m).unwrap()).unwrap();
        assert_eq!(back, m);
        for bad in ["", "/", "/etc", "../skills", "skills/../../x", "a//b", "./skills", "C:skills", "skills\\x", "a/./b", &"x".repeat(SKILLS_PATH_MAX + 1)] {
            m.skills = Some(bad.into());
            assert!(m.validate().is_err(), "{bad:?} must be refused");
        }
    }

    #[test]
    fn icon_layers_are_optional_and_round_trip() {
        let mut m = sample();
        assert!(m.icon_layers.is_none());
        assert!(serde_json::to_value(&m).unwrap().get("iconLayers").is_none(), "absent stays absent");
        m.icon_layers = Some(vec!["icon/1-back.svg".into(), "icon/2-body.svg".into()]);
        m.validate().unwrap();
        let v = serde_json::to_value(&m).unwrap();
        assert_eq!(v["iconLayers"][1], "icon/2-body.svg");
        let back: Manifest = serde_json::from_value(v).unwrap();
        assert_eq!(back, m);
    }

    #[test]
    fn icon_layers_need_one_to_twelve_entries() {
        let mut m = sample();
        m.icon_layers = Some(vec!["icon/a.svg".into()]);
        m.validate().unwrap();
        m.icon_layers = Some((0..ICON_LAYERS_MAX).map(|i| format!("icon/{i}.svg")).collect());
        m.validate().unwrap();
        m.icon_layers = Some(vec![]);
        assert!(m.validate().is_err(), "0 layers");
        m.icon_layers = Some((0..=ICON_LAYERS_MAX).map(|i| format!("icon/{i}.svg")).collect());
        assert!(m.validate().is_err(), "13 layers");
    }

    #[test]
    fn icon_layers_stay_inside_the_package() {
        let mut m = sample();
        for bad in ["../x.svg", "/x.svg", "a\\b.svg", "./x.svg", "a//b.svg", "C:x.svg", "a/../b.svg", ".svg"] {
            m.icon_layers = Some(vec![bad.into()]);
            assert!(m.validate().is_err(), "{bad:?} must be refused");
        }
        m.icon_layers = Some(vec![format!("{}.svg", "x".repeat(ICON_LAYER_PATH_MAX))]);
        assert!(m.validate().is_err(), "over-long path");
    }

    #[test]
    fn icon_layers_are_svg_and_distinct() {
        let mut m = sample();
        m.icon_layers = Some(vec!["icon/a.png".into()]);
        assert!(m.validate().is_err());
        m.icon_layers = Some(vec!["icon/a.svg".into(), "icon/a.svg".into()]);
        assert!(m.validate().is_err());
    }

    #[test]
    fn invoke_response_shape() {
        let r = InvokeResponse::Pending { request: "req_1".into(), expires_at: 5, invocation: "inv_1".into() };
        let v = serde_json::to_value(&r).unwrap();
        assert_eq!(v["status"], "pending");
        assert_eq!(v["expiresAt"], 5);
    }

    #[test]
    fn event_flattens() {
        let e = Event::new("island", serde_json::json!({"state": "working"}));
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["type"], "island");
        assert_eq!(v["state"], "working");
    }

    #[test]
    fn actor_tagging() {
        let a = Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() };
        let v = serde_json::to_value(&a).unwrap();
        assert_eq!(v["kind"], "external");
        assert_eq!(v["agentId"], "ag_1");
    }

    #[test]
    fn retention_declarations_are_optional_validated_and_round_trip() {
        let mut m = sample();
        assert!(m.retention.is_empty());
        assert!(serde_json::to_value(&m).unwrap().get("retention").is_none(), "absent stays absent");
        m.retention = vec![
            RetentionDecl { prefix: "conv:".into(), class: "transcripts".into(), days: Some(14) },
            RetentionDecl { prefix: "visits:".into(), class: "history".into(), days: None },
        ];
        m.validate().unwrap();
        let back: Manifest = serde_json::from_value(serde_json::to_value(&m).unwrap()).unwrap();
        assert_eq!(back, m);
        let bad = |mutate: &dyn Fn(&mut Manifest)| {
            let mut m = sample();
            mutate(&mut m);
            m.validate().unwrap_err().message
        };
        let one = |p: &str, c: &str, d: Option<u32>| vec![RetentionDecl { prefix: p.into(), class: c.into(), days: d }];
        assert!(bad(&|m| m.retention = one("a:", "audit", None)).contains("must be one of"), "audit rows are the host's, not an app's");
        assert!(bad(&|m| m.retention = one("", "transcripts", None)).contains("prefix"));
        assert!(bad(&|m| m.retention = one("a\nb", "transcripts", None)).contains("control"));
        assert!(bad(&|m| m.retention = one("a:", "transcripts", Some(0))).contains("from 1 to 3650"));
        assert!(bad(&|m| m.retention = one("a:", "transcripts", Some(4000))).contains("from 1 to 3650"));
        assert!(bad(&|m| m.retention = [one("a:", "transcripts", None), one("a:", "history", None)].concat()).contains("duplicate"));
        assert!(bad(&|m| m.retention = (0..33).map(|i| RetentionDecl { prefix: format!("p{i}:"), class: "history".into(), days: None }).collect()).contains("at most 32"));
        // an older manifest without the field still parses
        let raw = serde_json::json!({"schema": "mini.app/v1", "id": "dev.t.x", "name": "X", "version": "1.0.0", "publisher": {"id": "t", "name": "T"}, "entry": {"ui": "ui/index.html"}, "views": [{"id": "m", "title": "M", "slots": ["pane"]}],
            "retention": [{"prefix": "chat:", "class": "transcripts", "days": 7}]});
        let m: Manifest = serde_json::from_value(raw).unwrap();
        m.validate().unwrap();
        assert_eq!(m.retention[0].days, Some(7));
    }

    #[test]
    fn intro_is_optional_validated_and_round_trips() {
        let mut m = sample();
        assert!(m.intro.is_none());
        assert!(serde_json::to_value(&m).unwrap().get("intro").is_none(), "absent stays absent");
        let note = |t: &str, b: &str, v: Option<&str>| IntroNote { title: t.into(), body: b.into(), view: v.map(Into::into) };
        m.intro = Some(IntroBlock { badge: Some("New".into()), notes: vec![note("Notes are here", "Write things down.", None), note("Pin a note", "Pinned notes stay on top.", Some("main"))] });
        m.validate().unwrap();
        let v = serde_json::to_value(&m).unwrap();
        assert_eq!(v["intro"]["badge"], "New");
        assert!(v["intro"]["notes"][0].get("view").is_none());
        assert_eq!(v["intro"]["notes"][1]["view"], "main");
        let back: Manifest = serde_json::from_value(v).unwrap();
        assert_eq!(back.intro, m.intro);
        let bad = |mutate: &dyn Fn(&mut IntroBlock)| {
            let mut c = m.clone();
            mutate(c.intro.as_mut().unwrap());
            c.validate().unwrap_err().message
        };
        assert!(bad(&|i| i.notes.clear()).contains("1 to 3 notes"));
        assert!(bad(&|i| i.notes = vec![i.notes[0].clone(); 4]).contains("1 to 3 notes"));
        assert!(bad(&|i| i.notes[0].title = " ".into()).contains("title"));
        assert!(bad(&|i| i.notes[0].title = "x".repeat(INTRO_TITLE_MAX + 1)).contains("title"));
        assert!(bad(&|i| i.notes[0].body = "x".repeat(INTRO_BODY_MAX + 1)).contains("body"));
        assert!(bad(&|i| i.notes[0].body = "two\nlines".into()).contains("control"));
        assert!(bad(&|i| i.badge = Some("".into())).contains("badge"));
        assert!(bad(&|i| i.badge = Some("x".repeat(INTRO_BADGE_MAX + 1))).contains("badge"));
        assert!(bad(&|i| i.notes[1].view = Some("gone".into())).contains("unknown view"));
        // the limits count characters, not bytes
        let mut ok = m.clone();
        ok.intro.as_mut().unwrap().notes[0].title = "é".repeat(INTRO_TITLE_MAX);
        ok.validate().unwrap();
    }

    #[test]
    #[ignore]
    fn bench_mini_contract_hot_paths() {
        use std::hint::black_box;
        use std::time::Instant;

        let payload = serde_json::json!({
            "z_key": "value with \"quotes\" and\nnewline",
            "action": "mail.send.v1",
            "nested": { "b": 42, "a": true, "list": [1, 2, 3, "four", { "x": "y", "k": null }] },
            "to": ["alice@example.com", "bob@example.com"],
            "amount": 125.50
        });
        let rule_hit = serde_json::json!({ "action": "mail.send external", "appliesTo": "Members" });
        let rule_miss = serde_json::json!({ "action": "payments.wire", "appliesTo": "Everyone" });
        let hay = canonical_json(&payload).to_ascii_lowercase();

        let bench = |name: &str, iters: u64, mut f: Box<dyn FnMut()>| {
            for _ in 0..iters.min(1000) {
                f();
            }
            let t0 = Instant::now();
            for _ in 0..iters {
                f();
            }
            let ns = t0.elapsed().as_nanos() as f64 / iters as f64;
            println!("BENCH {name:<36} {ns:>10.1} ns/op ({iters} iters)");
        };

        bench("contract::canonical_json", 50_000, Box::new(|| {
            black_box(canonical_json(black_box(&payload)));
        }));
        bench("contract::policy_applies_to", 500_000, Box::new(|| {
            black_box(policy_applies_to(black_box("Members"), black_box(Some("member"))));
        }));
        bench("contract::policy_rule_matches_miss", 200_000, Box::new(|| {
            black_box(policy_rule_matches(black_box(&rule_miss), black_box(Some("member")), black_box("mail.send.v1"), black_box(&hay)));
        }));
        bench("contract::policy_rule_matches_hit", 200_000, Box::new(|| {
            black_box(policy_rule_matches(black_box(&rule_hit), black_box(Some("member")), black_box("mail.send.v1"), black_box(&hay)));
        }));
        bench("contract::glob_match_prefix", 500_000, Box::new(|| {
            black_box(glob_match(black_box("mail.*"), black_box("mail.send.v1")));
        }));
    }
}
