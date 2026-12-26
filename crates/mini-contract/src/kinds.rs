//! App kinds and the `pack` / `extends` blocks (docs/design/app-kinds.md § 3, CONTRACT § 2 "Kinds").
//!
//! A package's kind is **derived** from what its manifest contains (first match wins) and may also be
//! **declared** as `kind`, but only if it agrees. The same rules, messages and fixture
//! (`sdk/js/contract/kinds.cases.json`) are implemented in `sdk/types/kinds.ts`; change both together.
//!
//! | Order | Manifest contains | Kind |
//! | --- | --- | --- |
//! | 1 | `webExtension` | extension |
//! | 2 | `pack` (or the older top-level `engine`) | pack |
//! | 3 | `extends`, no view in a top-level slot | plugin |
//! | 4 | `extends` and a view in a top-level slot | install error |
//! | 5 | a view in a top-level slot | app |
//! | 6 | a worker, actions or `background` | service |
//! | 7 | nothing | install error |

use crate::{id_ok, link_id_ok, range_matches, range_valid, Manifest, MiniError, MiniResult, LINKS_MAX, SLOTS};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What a package is (docs/design/app-kinds.md § 3). The UI calls a `plugin` an "Add-on".
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum AppKind {
    Extension,
    Pack,
    Plugin,
    App,
    Service,
}

impl AppKind {
    pub const ALL: [AppKind; 5] = [AppKind::App, AppKind::Plugin, AppKind::Service, AppKind::Pack, AppKind::Extension];

    pub fn as_str(self) -> &'static str {
        match self {
            AppKind::Extension => "extension",
            AppKind::Pack => "pack",
            AppKind::Plugin => "plugin",
            AppKind::App => "app",
            AppKind::Service => "service",
        }
    }

    pub fn parse(s: &str) -> Option<AppKind> {
        AppKind::ALL.into_iter().find(|k| k.as_str() == s)
    }
}

impl std::fmt::Display for AppKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Sub-types of a pack (`pack.type`). Pack sub-types share one manifest key (design § 8).
pub const PACK_TYPES: &[&str] = &["engine", "language", "theme", "skills"];

/// The `pack` block (AK13): `type` plus the block that type needs. `engine` is the engine-pack shape of CONTRACT § 3.6 and
/// `languagePack` the language-pack shape of docs/research/ide-language-packs.md § 8. `mini-contract` checks that the right
/// one is present, and checks the `languagePack` shape in full (`crate::language_pack`, CR IDE4); the host checks the
/// engine block. A pack never has `entry.worker`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PackBlock {
    #[serde(rename = "type", default)]
    pub pack_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language_pack: Option<Value>,
    /// A token map for a theme pack (design § 4.5, slot `theme`): data only, no CSS, no JavaScript.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<Value>,
}

/// A command id: lowercase letters, digits, `.`, `_` or `-`, starting with a letter or digit, at most 64 characters.
fn command_id_ok(id: &str) -> bool {
    let mut c = id.chars();
    id.len() <= 64 && c.next().is_some_and(|f| f.is_ascii_lowercase() || f.is_ascii_digit()) && c.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

/// One `extends` entry (design § 4.1): this package attaches to extension point `point` of the host app `app`, for host
/// versions in `range` (same grammar as `consumes.range`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Extends {
    #[serde(default)]
    pub app: String,
    #[serde(default)]
    pub point: String,
    #[serde(default)]
    pub range: String,
}

/// The host app of the extension points the shell declares itself.
pub const SHELL_HOST_ID: &str = "mini.shell";
/// The shell's point whose contributions are commands in the command palette, and the version of that point (`extends[].range`
/// is checked against it).
pub const PALETTE_COMMANDS_POINT: &str = "palette.commands";
pub const PALETTE_COMMANDS_VERSION: &str = "1.0.0";
/// Limits of one `palette.commands` entry (the shell keeps to the same ones: ui/shell/src/state/contributions.ts).
pub const PALETTE_COMMANDS_MAX: usize = 12;
pub const COMMAND_TITLE_MAX: usize = 60;
pub const COMMAND_DESCRIPTION_MAX: usize = 160;
/// The slots an app can declare for one of its extension points, and the limits of the list (mirror of sdk/types/extensionPoints.ts).
pub const POINT_SLOTS: &[&str] = &["context-menu"];
pub const EXTENSION_POINTS_MAX: usize = 16;
pub const POINT_TITLE_MAX: usize = 60;

// Messages are shared with `sdk/types/kinds.ts` and the fixture `kinds.cases.json`; do not reword one side only.
pub const MSG_PLUGIN_SCREEN: &str = "A plugin has no screen of its own. Split it into an app and a plugin.";
pub const MSG_POINTS_APP: &str = "Only an app can declare extensionPoints: add-ons attach to something a person opens.";
pub const MSG_NOTHING: &str = "This package contributes nothing. Add a view (an app), a worker or actions (a service), extends (a plugin), a pack block or a webExtension block.";
pub const MSG_SKILLS_ONLY: &str = "A package with only skills must be a pack: add \"pack\": { \"type\": \"skills\" }.";
pub const MSG_PACK_WORKER: &str = "A pack has no code of its own: remove entry.worker (the host reads a pack's data and runs its helper programs).";
pub const MSG_KIND_UNKNOWN: &str = "must be one of app, plugin, service, pack, extension.";

pub(crate) fn kind_reason(kind: AppKind, legacy_engine: bool) -> &'static str {
    match kind {
        AppKind::Extension => "it has a webExtension block",
        AppKind::Pack if legacy_engine => "it has an engine block, the older way to write a pack",
        AppKind::Pack => "it has a pack block",
        AppKind::Plugin => "it extends another app and has no view in a top-level slot",
        AppKind::App => "it has a view in a top-level slot",
        AppKind::Service => "it has a worker, actions or a background block and no view in a top-level slot",
    }
}

fn article(kind: AppKind) -> &'static str {
    if matches!(kind, AppKind::App | AppKind::Extension) {
        "an"
    } else {
        "a"
    }
}

impl Manifest {
    /// Is there a view that opens in a top-level slot (`full-page`, `pane`, `dock`, `window`, `sidebar-panel`,
    /// `topbar-island`)? A view with no slots is placed by the host in a default slot, so it counts. Host-slot UI of
    /// a plugin and `background` do not count as top-level (design § 3).
    pub fn has_top_level_view(&self) -> bool {
        self.views.iter().any(|v| v.slots.is_empty() || v.slots.iter().any(|s| SLOTS.contains(&s.as_str())))
    }

    /// The engine block of an engine pack: `pack.engine`, or the top-level `engine` older packs use.
    pub fn engine_block(&self) -> Option<&Value> {
        self.pack.as_ref().and_then(|p| p.engine.as_ref()).or(self.engine.as_ref())
    }

    /// The kind this manifest derives to (first match wins, design § 3), with the reason in plain words, or the install
    /// error. Ignores a declared `kind`.
    pub fn derive_kind(&self) -> MiniResult<(AppKind, &'static str)> {
        if self.web_extension.is_some() {
            return Ok((AppKind::Extension, kind_reason(AppKind::Extension, false)));
        }
        if self.pack.is_some() || self.engine.is_some() {
            return Ok((AppKind::Pack, kind_reason(AppKind::Pack, self.pack.is_none())));
        }
        let top = self.has_top_level_view();
        if !self.extends.is_empty() {
            return if top { Err(MiniError::invalid(MSG_PLUGIN_SCREEN)) } else { Ok((AppKind::Plugin, kind_reason(AppKind::Plugin, false))) };
        }
        if top {
            return Ok((AppKind::App, kind_reason(AppKind::App, false)));
        }
        if self.entry.worker.is_some() || !self.actions.is_empty() || self.background.is_some() {
            return Ok((AppKind::Service, kind_reason(AppKind::Service, false)));
        }
        Err(MiniError::invalid(if self.skills.is_some() { MSG_SKILLS_ONLY } else { MSG_NOTHING }))
    }

    /// The derived kind, or `app` for a manifest that no longer derives (installed before kinds existed). For listings.
    pub fn effective_kind(&self) -> AppKind {
        self.derive_kind().map(|(k, _)| k).unwrap_or(AppKind::App)
    }

    /// Install check for `kind`, `extends`, `pack`, `webExtension` and `background` (AK1, AK13). Part of `validate()`.
    pub(crate) fn validate_kind(&self) -> MiniResult<()> {
        let declared = match self.kind.as_deref() {
            Some(k) => Some(AppKind::parse(k).ok_or_else(|| MiniError::invalid(format!("kind \"{k}\" {MSG_KIND_UNKNOWN}")))?),
            None => None,
        };
        self.validate_extends()?;
        self.validate_extension_points()?;
        self.validate_pack()?;
        {
            let (name, v) = ("webExtension", &self.web_extension);
            if v.as_ref().is_some_and(|v| !v.is_object()) {
                return Err(MiniError::invalid(format!("{name} must be an object")));
            }
        }
        let (derived, reason) = self.derive_kind()?;
        if self.extension_points.is_some() && derived != AppKind::App {
            return Err(MiniError::invalid(MSG_POINTS_APP));
        }
        if let Some(d) = declared.filter(|d| *d != derived) {
            return Err(MiniError::invalid(format!(
                "kind is \"{d}\", but this manifest is {} {derived}: {reason}. Remove \"kind\" or change the manifest.",
                article(derived)
            )));
        }
        Ok(())
    }

    fn validate_extends(&self) -> MiniResult<()> {
        if self.extends.len() > LINKS_MAX {
            return Err(MiniError::invalid(format!("extends can list at most {LINKS_MAX} entries")));
        }
        for (i, e) in self.extends.iter().enumerate() {
            if !id_ok(&e.app) {
                return Err(MiniError::invalid(format!("extends[{i}].app must be an app id like dev.mini.editor")));
            }
            if !link_id_ok(&e.point) {
                return Err(MiniError::invalid(format!("extends[{i}].point must look like editor.keymap (lowercase, dotted, at most 64 characters)")));
            }
            if !range_valid(&e.range) {
                return Err(MiniError::invalid(format!("extends[{i}].range must be * or comparators with full versions, like ^1.0.0")));
            }
            if e.app == SHELL_HOST_ID && e.point == PALETTE_COMMANDS_POINT {
                if !range_matches(&e.range, PALETTE_COMMANDS_VERSION) {
                    return Err(MiniError::invalid(format!(
                        "extends[{i}].range does not include version {PALETTE_COMMANDS_VERSION} of {SHELL_HOST_ID} {PALETTE_COMMANDS_POINT}"
                    )));
                }
                self.validate_palette_commands()?;
            }
        }
        Ok(())
    }

    /// The `contributes["palette.commands"]` list of a package that extends the shell's palette point: every entry is a
    /// well-formed command naming one of this package's own actions. (The shell drops a bad entry quietly; an install says why.)
    fn validate_palette_commands(&self) -> MiniResult<()> {
        let at = format!("contributes[\"{PALETTE_COMMANDS_POINT}\"]");
        let Some(entries) = self.contributes.as_ref().and_then(|c| c.get(PALETTE_COMMANDS_POINT)).filter(|v| !v.is_null()) else { return Ok(()) };
        let list = entries.as_array().filter(|l| l.len() <= PALETTE_COMMANDS_MAX);
        let Some(list) = list else {
            return Err(MiniError::invalid(format!("{at} must be a list of at most {PALETTE_COMMANDS_MAX} commands")));
        };
        let (mut ids, mut actions) = (std::collections::HashSet::new(), std::collections::HashSet::new());
        for (j, c) in list.iter().enumerate() {
            let text = |k: &str| c.get(k).and_then(Value::as_str);
            let title = text("title").map(str::trim).unwrap_or("");
            let shaped = text("id").is_some_and(command_id_ok)
                && !title.is_empty()
                && title.encode_utf16().count() <= COMMAND_TITLE_MAX
                && !title.contains(['\r', '\n'])
                && text("action").is_some();
            if !shaped {
                return Err(MiniError::invalid(format!(
                    "{at}[{j}] needs an id like open (lowercase letters, digits, . _ -), a one-line title of at most {COMMAND_TITLE_MAX} characters and an action"
                )));
            }
            let (id, action) = (text("id").unwrap_or(""), text("action").unwrap_or(""));
            if !self.actions.iter().any(|a| a.id == action) {
                return Err(MiniError::invalid(format!("{at}[{j}].action {action} is not one of this package's actions")));
            }
            if !ids.insert(id) || !actions.insert(action) {
                return Err(MiniError::invalid(format!("{at}[{j}] repeats an id or an action that an earlier command already has")));
            }
            if let Some(d) = c.get("description").filter(|d| !d.is_null()) {
                if !d.as_str().is_some_and(|d| d.trim().encode_utf16().count() <= COMMAND_DESCRIPTION_MAX) {
                    return Err(MiniError::invalid(format!("{at}[{j}].description must be text of at most {COMMAND_DESCRIPTION_MAX} characters")));
                }
            }
        }
        Ok(())
    }

    /// The points an app offers to add-ons (D25): a well-formed id, a full version, a title a person can read and a known slot.
    /// What an add-on adds is checked against the point by the shell, which knows both packages.
    fn validate_extension_points(&self) -> MiniResult<()> {
        let Some(raw) = &self.extension_points else { return Ok(()) };
        let Some(list) = raw.as_array().filter(|l| l.len() <= EXTENSION_POINTS_MAX) else {
            return Err(MiniError::invalid(format!("extensionPoints must be a list of at most {EXTENSION_POINTS_MAX} points")));
        };
        let mut ids = std::collections::HashSet::new();
        for (i, p) in list.iter().enumerate() {
            let text = |k: &str| p.get(k).and_then(Value::as_str);
            let title = text("title").map(str::trim).unwrap_or("");
            let version = text("version").and_then(|v| semver::Version::parse(v).ok()).is_some_and(|v| v.pre.is_empty() && v.build.is_empty());
            let shaped = text("id").is_some_and(link_id_ok) && version && !title.is_empty() && title.encode_utf16().count() <= POINT_TITLE_MAX && !title.contains(['\r', '\n']);
            if !shaped {
                return Err(MiniError::invalid(format!(
                    "extensionPoints[{i}] needs an id like editor.command (lowercase, dotted, at most 64 characters), a full version like 1.0.0 and a one-line title of at most {POINT_TITLE_MAX} characters"
                )));
            }
            let slot = p.get("ui").and_then(|u| u.get("slot")).and_then(Value::as_str);
            if !slot.is_some_and(|s| POINT_SLOTS.contains(&s)) {
                return Err(MiniError::invalid(format!("extensionPoints[{i}].ui.slot must be {}", POINT_SLOTS.join(" or "))));
            }
            let id = text("id").unwrap_or("");
            if !ids.insert(id) {
                return Err(MiniError::invalid(format!("extensionPoints[{i}] repeats the id {id}")));
            }
        }
        Ok(())
    }

    /// AK13: a known `pack.type`, exactly the block that type needs, and never a worker.
    fn validate_pack(&self) -> MiniResult<()> {
        if (self.pack.is_some() || self.engine.is_some()) && self.entry.worker.is_some() {
            return Err(MiniError::invalid(MSG_PACK_WORKER));
        }
        let Some(p) = &self.pack else {
            if self.engine.as_ref().is_some_and(|e| !e.is_object()) {
                return Err(MiniError::invalid("engine must be an object"));
            }
            return Ok(());
        };
        if !PACK_TYPES.contains(&p.pack_type.as_str()) {
            return Err(MiniError::invalid(format!("pack.type must be one of {}", PACK_TYPES.join(", "))));
        }
        let t = p.pack_type.as_str();
        if p.engine.is_some() && self.engine.is_some() {
            return Err(MiniError::invalid("pack.engine and the top-level engine are both set: keep pack.engine"));
        }
        let have = [
            ("engine", p.engine.is_some() || self.engine.is_some()),
            ("languagePack", p.language_pack.is_some()),
            ("theme", p.theme.is_some()),
        ];
        let needs = match t {
            "engine" => Some("engine"),
            "language" => Some("languagePack"),
            "theme" => Some("theme"),
            _ => None,
        };
        for (name, present) in have {
            match (Some(name) == needs, present) {
                (true, false) => return Err(MiniError::invalid(format!("pack.type is {t}, so the pack needs a pack.{name} block"))),
                (false, true) => return Err(MiniError::invalid(format!("pack.type is {t}, so pack.{name} must not be set"))),
                _ => {}
            }
        }
        for (name, v) in [("engine", p.engine.as_ref().or(self.engine.as_ref())), ("languagePack", p.language_pack.as_ref()), ("theme", p.theme.as_ref())] {
            if v.is_some_and(|v| !v.is_object()) {
                return Err(MiniError::invalid(format!("pack.{name} must be an object")));
            }
        }
        if let Some(lp) = &p.language_pack {
            crate::language_pack::validate(lp, &self.capabilities).map_err(MiniError::invalid)?;
        }
        if t == "skills" && self.skills.is_none() {
            return Err(MiniError::invalid("pack.type is skills, so the pack needs a skills folder (\"skills\": \"skills/\")"));
        }
        Ok(())
    }
}

/// The kind of a manifest given as JSON (a catalogue entry, a stored manifest), or `None` when it is not a manifest this
/// host understands. Never fails on unknown fields.
pub fn kind_of_json(manifest: &Value) -> Option<AppKind> {
    Manifest::deserialize(manifest).ok().map(|m| m.effective_kind())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn repo(path: &str) -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(path)
    }

    fn cases() -> Vec<Value> {
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(repo("sdk/js/contract/kinds.cases.json")).unwrap()).unwrap();
        doc["cases"].as_array().unwrap().clone()
    }

    fn manifest_of(c: &Value) -> Value {
        match c["file"].as_str() {
            Some(f) => serde_json::from_str(&std::fs::read_to_string(repo(f)).unwrap()).unwrap(),
            None => c["manifest"].clone(),
        }
    }

    /// The fixture shared with `sdk/js/test/kinds.test.ts`: the same manifests give the same kind or the same install error.
    #[test]
    fn kinds_match_the_shared_cases() {
        let all = cases();
        assert!(all.len() >= 40);
        for c in &all {
            let name = c["name"].as_str().unwrap();
            let m: Manifest = serde_json::from_value(manifest_of(c)).unwrap_or_else(|e| panic!("{name}: {e}"));
            match (c["kind"].as_str(), c["error"].as_str()) {
                (Some(kind), None) => {
                    m.validate().unwrap_or_else(|e| panic!("{name}: {}", e.message));
                    assert_eq!(m.derive_kind().unwrap().0.as_str(), kind, "{name}");
                    assert_eq!(m.effective_kind().as_str(), kind, "{name}");
                    assert_eq!(kind_of_json(&manifest_of(c)).map(|k| k.as_str()), Some(kind), "{name}");
                }
                (None, Some(error)) => assert_eq!(m.validate().unwrap_err().message, error, "{name}"),
                _ => panic!("{name}: a case needs exactly one of kind or error"),
            }
        }
    }

    #[test]
    fn every_mini_app_is_in_the_fixture_and_derives_as_expected() {
        let listed: Vec<String> = cases().iter().filter_map(|c| c["file"].as_str().map(String::from)).collect();
        let mut dirs: Vec<String> = std::fs::read_dir(repo("apps"))
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().join("manifest.json").is_file())
            .map(|e| format!("apps/{}/manifest.json", e.file_name().to_string_lossy()))
            .collect();
        dirs.sort();
        for d in &dirs {
            assert!(listed.contains(d), "{d} is not in kinds.cases.json: add it with its expected kind");
        }
    }

    #[test]
    fn the_chromium_engine_pack_rederives_as_a_pack() {
        let m: Manifest = serde_json::from_str(&std::fs::read_to_string(repo("apps/browser-chromium/manifest.json")).unwrap()).unwrap();
        m.validate().unwrap();
        assert_eq!(m.derive_kind().unwrap().0, AppKind::Pack);
        assert!(m.engine_block().is_some(), "installed packs keep working: the engine block is found wherever it is written");
    }

    /// An old host has no `kind`, `extends`, `pack`, ... fields; it must parse a new manifest and ignore them (design principle 1).
    #[test]
    fn an_old_host_ignores_the_new_fields() {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        #[allow(dead_code)]
        struct OldManifest {
            schema: String,
            id: String,
            name: String,
            version: String,
            publisher: crate::Publisher,
            #[serde(default)]
            entry: crate::Entry,
            #[serde(default)]
            views: Vec<crate::ViewDef>,
            #[serde(default)]
            actions: Vec<crate::ActionDef>,
            #[serde(default)]
            capabilities: Vec<crate::CapabilityRequest>,
        }
        for c in cases() {
            let raw = manifest_of(&c);
            let old: OldManifest = serde_json::from_value(raw.clone()).unwrap_or_else(|e| panic!("{}: {e}", c["name"]));
            assert_eq!(old.id, raw["id"].as_str().unwrap());
        }
        // And this host keeps what it does not know out of its way: nothing here uses deny_unknown_fields.
        let m: Manifest = serde_json::from_value(json!({
            "schema": "mini.app/v1", "id": "dev.t.future", "name": "F", "version": "1.0.0", "publisher": {"id": "t", "name": "T"},
            "entry": {"ui": "ui/index.html"}, "views": [{"id": "m", "title": "M", "slots": ["pane"]}], "somethingFromTheFuture": [1, 2]
        }))
        .unwrap();
        m.validate().unwrap();
    }

    #[test]
    fn a_declared_kind_round_trips_and_is_optional() {
        let mut m: Manifest = serde_json::from_value(manifest_of(&cases().iter().find(|c| c["name"] == "apps/notes").unwrap().clone())).unwrap();
        assert!(m.kind.is_none());
        assert!(serde_json::to_value(&m).unwrap().get("kind").is_none(), "absent stays absent");
        m.kind = Some("app".into());
        m.validate().unwrap();
        assert_eq!(serde_json::to_value(&m).unwrap()["kind"], "app");
        m.kind = Some("service".into());
        let e = m.validate().unwrap_err();
        assert!(e.message.starts_with("kind is \"service\", but this manifest is an app"), "{}", e.message);
    }

    #[test]
    fn app_kind_names() {
        for k in AppKind::ALL {
            assert_eq!(AppKind::parse(k.as_str()), Some(k));
            assert_eq!(serde_json::to_value(k).unwrap(), k.as_str());
        }
        assert_eq!(AppKind::parse("widget"), None);
    }

    #[test]
    fn a_pack_with_a_worker_is_refused_in_either_spelling() {
        let base = |extra: Value| -> Manifest {
            let mut v = json!({
                "schema": "mini.app/v1", "id": "dev.t.p", "name": "P", "version": "1.0.0", "publisher": {"id": "t", "name": "T"},
                "entry": {"worker": "worker.js"}
            });
            v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            serde_json::from_value(v).unwrap()
        };
        assert_eq!(base(json!({ "pack": {"type": "theme", "theme": {}} })).validate().unwrap_err().message, MSG_PACK_WORKER);
        assert_eq!(base(json!({ "engine": {"family": "chromium"} })).validate().unwrap_err().message, MSG_PACK_WORKER);
    }
}
