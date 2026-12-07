//! Team board configuration: the organisation's own columns and task fields.
//!
//! Stored as the `dev.mini.teamboard` app's org settings (see [`crate::appconfig`]): `columns`, `fields`,
//! `cardFields`, `template` and `onboarded`, set at org, workspace or project level. A board's effective
//! setup is the merge of the levels above it, so a workspace can share one setup with all its projects and a
//! project can still have its own.
//!
//! Task values are typed and validated against the board's field set on every write. Reading is forgiving
//! and writing is strict, and neither ever deletes data: a value whose field was hidden, removed or changed
//! type stays in the task and simply is not shown while it does not fit the current field.

use crate::appconfig::{self, Effective, Layers, Level, OrgSettingDef, ScopeIds};
use crate::service::{self, conflict};
use crate::store::Tx;
use crate::tasks::{default_columns, Column};
use mini_contract::{MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashSet;

pub const TEAMBOARD_ID: &str = "dev.mini.teamboard";
pub const TEAMBOARD_NAME: &str = "Team board";
pub const MAX_COLUMNS: usize = 8;
pub const MAX_FIELDS: usize = 30;
pub const MAX_OPTIONS: usize = 50;
pub const MAX_CARD_FIELDS: usize = 2;
pub const COLORS: &[&str] = &["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];
/// Names a custom field may not take: they would be ambiguous when an agent addresses a field by name.
const RESERVED_NAMES: &[&str] = &["title", "notes", "status", "column", "assignee", "due", "labels", "fields", "id", "order", "comments", "created by"];
/// The keys the Team board stores that a template carries.
pub const TEMPLATE_KEYS: &[&str] = &["template", "columns", "fields", "cardFields"];

// ---------------------------------------------------------------- the declared settings

/// The Team board's `orgSettings`, as the portal itself knows them. `apps/teamboard/manifest.json` declares the
/// same list (a test keeps the two equal).
pub fn builtin_schema(app_id: &str) -> Option<Vec<OrgSettingDef>> {
    if app_id != TEAMBOARD_ID {
        return None;
    }
    let simple = crate::boardtpl::builtin("simple").expect("the Simple template ships with the portal");
    let def = |key: &str, kind: &str, title: &str, description: &str, default: Option<Value>| OrgSettingDef {
        key: key.into(),
        kind: kind.into(),
        title: title.into(),
        description: Some(description.into()),
        options: vec![],
        default,
        min: None,
        max: None,
        max_length: None,
        levels: vec![],
    };
    let mut template = def("template", "string", "Template", "The board template last applied here. Informational: the columns and fields below are what counts.", Some(json!("simple")));
    template.max_length = Some(80);
    let mut review = def("reviewWorkflow", "json", "Review workflow", "Require one named reviewer to move a task from Review to Done, using stable column ids.", None);
    review.levels = vec!["project".into()];
    Some(vec![
        template,
        review,
        def("onboarded", "boolean", "Template chosen", "Set once an admin has chosen (or kept) a template, which hides the 'Choose a template for your boards' card.", Some(json!(false))),
        def("columns", "json", "Workflow columns", "The board's columns, in order: a list of {id, name}. 1 to 8 columns.", Some(simple["columns"].clone())),
        def("fields", "json", "Task fields", "The custom fields every task on the board has: a list of {id, name, type, options, required, hidden}.", Some(simple["fields"].clone())),
        def("cardFields", "json", "Card fields", "Up to two field ids shown on the board's cards.", Some(simple["cardFields"].clone())),
    ])
}

// ---------------------------------------------------------------- field definitions

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FieldKind {
    Text,
    LongText,
    Number,
    Select,
    MultiSelect,
    Date,
    Person,
    Agent,
    Checkbox,
    Url,
    Tags,
}

impl FieldKind {
    pub fn has_options(self) -> bool {
        matches!(self, FieldKind::Select | FieldKind::MultiSelect)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FieldOption {
    pub id: String,
    pub label: String,
    #[serde(default = "gray")]
    pub color: String,
}

fn gray() -> String {
    "gray".into()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FieldDef {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: FieldKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub required: bool,
    /// Hidden fields are not shown in the board; their values are kept.
    #[serde(default)]
    pub hidden: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<FieldOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
}

fn id_ok(s: &str, allow_hyphen: bool) -> bool {
    let mut cs = s.chars();
    s.len() <= 32
        && cs.next().map(|c| c.is_ascii_lowercase() || (allow_hyphen && c.is_ascii_digit())).unwrap_or(false)
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || (allow_hyphen && c == '-'))
}

/// `Story points` becomes `story_points`; never empty, never starts with a digit.
fn slug_underscore(name: &str, fallback: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('_') && !out.is_empty() {
            out.push('_');
        }
    }
    let out = out.trim_matches('_').to_string();
    let out = if out.is_empty() { fallback.to_string() } else { out };
    let out = if out.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false) { format!("{fallback}_{out}") } else { out };
    out.chars().take(28).collect()
}

fn unique_id(base: String, taken: &HashSet<String>) -> String {
    if !taken.contains(&base) {
        return base;
    }
    for n in 2.. {
        let c = format!("{base}_{n}");
        if !taken.contains(&c) {
            return c;
        }
    }
    base
}

fn short(s: &str, max: usize, what: &str) -> MiniResult<String> {
    let s = s.trim();
    if s.is_empty() || s.chars().count() > max || s.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid(format!("{what} must be 1–{max} characters.")));
    }
    Ok(s.to_string())
}

/// Checks a `fields` list from a template, a board setup or an API call, assigns missing ids and returns it in normal form.
pub fn normalize_fields(v: &Value) -> MiniResult<Vec<FieldDef>> {
    let arr = v.as_array().ok_or_else(|| MiniError::invalid("Fields must be a list."))?;
    if arr.len() > MAX_FIELDS {
        return Err(MiniError::invalid(format!("A board has at most {MAX_FIELDS} custom fields.")));
    }
    // ids given explicitly are reserved first, so a generated id never steals one that comes later in the list
    let mut taken: HashSet<String> = arr.iter().filter_map(|f| f.get("id").and_then(|i| i.as_str()).map(String::from)).collect();
    let mut out: Vec<FieldDef> = Vec::new();
    for (n, raw) in arr.iter().enumerate() {
        let mut f: FieldDef = serde_json::from_value(raw_with_defaults(raw)).map_err(|e| MiniError::invalid(format!("Field {}: {e}", n + 1)))?;
        f.name = short(&f.name, 40, "A field name")?;
        let lname = f.name.to_lowercase();
        if RESERVED_NAMES.contains(&lname.as_str()) {
            return Err(MiniError::invalid(format!("'{}' is already a built-in part of every task. Choose another name.", f.name)));
        }
        if out.iter().any(|x| x.name.to_lowercase() == lname) {
            return Err(MiniError::invalid(format!("There are two fields called '{}'.", f.name)));
        }
        if f.id.is_empty() {
            f.id = unique_id(slug_underscore(&f.name, "field"), &taken);
            taken.insert(f.id.clone());
        } else if !id_ok(&f.id, false) {
            return Err(MiniError::invalid(format!("Field id '{}' must be lowercase letters, digits and '_', starting with a letter (up to 32).", f.id)));
        }
        if out.iter().any(|x| x.id == f.id) {
            return Err(MiniError::invalid(format!("The field id '{}' appears twice.", f.id)));
        }
        if let Some(d) = &mut f.description {
            *d = d.trim().to_string();
            if d.chars().count() > 200 {
                return Err(MiniError::invalid("A field description is up to 200 characters."));
            }
            if d.is_empty() {
                f.description = None;
            }
        }
        if f.kind.has_options() {
            if f.options.len() > MAX_OPTIONS {
                return Err(MiniError::invalid(format!("'{}' has more than {MAX_OPTIONS} options.", f.name)));
            }
            let mut opt_taken: HashSet<String> = f.options.iter().filter(|o| !o.id.is_empty()).map(|o| o.id.clone()).collect();
            let mut opts: Vec<FieldOption> = Vec::new();
            for mut o in std::mem::take(&mut f.options) {
                o.label = short(&o.label, 40, "An option label")?;
                if opts.iter().any(|x| x.label.to_lowercase() == o.label.to_lowercase()) {
                    return Err(MiniError::invalid(format!("'{}' has two options called '{}'.", f.name, o.label)));
                }
                if o.id.is_empty() {
                    o.id = unique_id(slug_underscore(&o.label, "option"), &opt_taken);
                    opt_taken.insert(o.id.clone());
                } else if !id_ok(&o.id, true) {
                    return Err(MiniError::invalid(format!("Option id '{}' must be lowercase letters, digits, '_' or '-' (up to 32).", o.id)));
                }
                if opts.iter().any(|x| x.id == o.id) {
                    return Err(MiniError::invalid(format!("'{}' has the option id '{}' twice.", f.name, o.id)));
                }
                if !COLORS.contains(&o.color.as_str()) {
                    return Err(MiniError::invalid(format!("Colour '{}' is not one of: {}.", o.color, COLORS.join(", "))));
                }
                opts.push(o);
            }
            f.options = opts;
        } else {
            f.options.clear();
        }
        if f.kind == FieldKind::Number {
            for b in [f.min, f.max].into_iter().flatten() {
                if !b.is_finite() {
                    return Err(MiniError::invalid("Minimum and maximum must be numbers."));
                }
            }
            if let (Some(lo), Some(hi)) = (f.min, f.max) {
                if lo > hi {
                    return Err(MiniError::invalid(format!("'{}': the minimum is above the maximum.", f.name)));
                }
            }
        } else {
            f.min = None;
            f.max = None;
        }
        if let Some(d) = f.default.take() {
            if !d.is_null() {
                if matches!(f.kind, FieldKind::Person | FieldKind::Agent) {
                    return Err(MiniError::invalid(format!("'{}' cannot have a default value.", f.name)));
                }
                f.default = check_value(&f, &d)?;
            }
        }
        out.push(f);
    }
    Ok(out)
}

/// Fills in the keys a hand-written field may leave out.
fn raw_with_defaults(raw: &Value) -> Value {
    let mut v = raw.clone();
    if let Some(o) = v.as_object_mut() {
        o.entry("id").or_insert(json!(""));
        if let Some(opts) = o.get_mut("options").and_then(|x| x.as_array_mut()) {
            for opt in opts {
                if let Some(oo) = opt.as_object_mut() {
                    oo.entry("id").or_insert(json!(""));
                }
            }
        }
    }
    v
}

pub fn normalize_columns(v: &Value) -> MiniResult<Vec<Column>> {
    let arr = v.as_array().ok_or_else(|| MiniError::invalid("Columns must be a list."))?;
    if arr.is_empty() || arr.len() > MAX_COLUMNS {
        return Err(MiniError::invalid(format!("A board has 1–{MAX_COLUMNS} columns.")));
    }
    let mut taken: HashSet<String> = arr.iter().filter_map(|c| c.get("id").and_then(|i| i.as_str()).map(String::from)).collect();
    let mut out: Vec<Column> = Vec::new();
    for c in arr {
        let name = short(c.get("name").and_then(|n| n.as_str()).unwrap_or(""), 40, "A column name")?;
        if out.iter().any(|x| x.name.eq_ignore_ascii_case(&name)) {
            return Err(MiniError::invalid(format!("There are two columns called '{name}'.")));
        }
        let id = match c.get("id").and_then(|i| i.as_str()).filter(|i| !i.is_empty()) {
            Some(id) => {
                if !id_ok(id, true) {
                    return Err(MiniError::invalid(format!("Column id '{id}' must be lowercase letters, digits, '_' or '-' (up to 32).")));
                }
                id.to_string()
            }
            None => {
                let base: String = service::slugify(&name).chars().take(28).collect();
                let base = if base.is_empty() || !id_ok(&base, true) { "column".to_string() } else { base };
                let mut id = base.clone();
                let mut n = 2;
                while taken.contains(&id) {
                    id = format!("{base}-{n}");
                    n += 1;
                }
                taken.insert(id.clone());
                id
            }
        };
        if out.iter().any(|x| x.id == id) {
            return Err(MiniError::invalid("A column appears twice."));
        }
        out.push(Column { id, name });
    }
    Ok(out)
}

pub fn normalize_card_fields(v: &Value) -> MiniResult<Vec<String>> {
    let arr = v.as_array().ok_or_else(|| MiniError::invalid("Card fields must be a list of field ids."))?;
    let mut out: Vec<String> = Vec::new();
    for x in arr {
        let id = x.as_str().filter(|s| id_ok(s, false)).ok_or_else(|| MiniError::invalid("Card fields are field ids."))?;
        if !out.iter().any(|o| o == id) {
            out.push(id.to_string());
        }
    }
    if out.len() > MAX_CARD_FIELDS {
        return Err(MiniError::invalid(format!("Cards show at most {MAX_CARD_FIELDS} fields.")));
    }
    Ok(out)
}

/// The Team board's rules for one setting (called after the generic type check).
pub fn normalize_setting(key: &str, v: Value, previous: Option<&Value>) -> MiniResult<Value> {
    Ok(match key {
        "columns" => json!(normalize_columns(&v)?),
        "reviewWorkflow" => {
            let input: ReviewInput = serde_json::from_value(v).map_err(|_| MiniError::invalid("Choose a review column, a done column, and a reviewer."))?;
            if input.review_column == input.done_column || !id_ok(&input.review_column, true) || !id_ok(&input.done_column, true) || input.reviewer_id.trim().is_empty() {
                return Err(MiniError::invalid("Choose different review and done columns and a reviewer."));
            }
            let previous: Option<ReviewWorkflow> = previous.and_then(|value| serde_json::from_value(value.clone()).ok());
            let current_revision = previous.as_ref().map_or("none", |rule| rule.revision.as_str());
            if input.expected_revision.as_deref().is_some_and(|expected| expected != current_revision) {
                return Err(conflict("The review workflow changed. Reopen Board Settings before changing the review requirement."));
            }
            // Older Board Settings do not send the flag. Only an explicit false turns it off.
            let require_exact_review = input.require_exact_review.unwrap_or_else(|| previous.as_ref().is_some_and(|rule| rule.require_exact_review));
            let revision = previous.filter(|rule| rule.review_column == input.review_column && rule.done_column == input.done_column
                && rule.reviewer_id == input.reviewer_id && rule.require_exact_review == require_exact_review)
                .map_or_else(|| mini_contract::new_id("bw"), |rule| rule.revision);
            json!(ReviewWorkflow { review_column: input.review_column, done_column: input.done_column,
                reviewer_id: input.reviewer_id, require_exact_review, revision })
        }
        "fields" => json!(normalize_fields(&v)?),
        "cardFields" => json!(normalize_card_fields(&v)?),
        "template" => json!(short(v.as_str().unwrap_or(""), 80, "The template name")?),
        _ => v,
    })
}

// ---------------------------------------------------------------- effective board setup

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReviewInput {
    review_column: String,
    done_column: String,
    reviewer_id: String,
    require_exact_review: Option<bool>,
    expected_revision: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewWorkflow {
    pub review_column: String,
    pub done_column: String,
    pub reviewer_id: String,
    #[serde(default)]
    pub require_exact_review: bool,
    pub revision: String,
}

impl ReviewWorkflow {
    fn validate_columns(&self, columns: &[Column]) -> MiniResult<()> {
        if ![&self.review_column, &self.done_column].iter().all(|id| columns.iter().any(|c| &c.id == *id)) {
            return Err(conflict("Keep the configured Review and Done columns, or change the review workflow first."));
        }
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub struct BoardConfig {
    pub columns: Vec<Column>,
    pub review_workflow: Option<ReviewWorkflow>,
    pub fields: Vec<FieldDef>,
    pub card_fields: Vec<String>,
    pub template: Option<String>,
    pub onboarded: bool,
    /// Level each of the keys came from (`default`, `org`, `workspace`, `project`).
    pub sources: Map<String, Value>,
}

/// Reads an effective configuration forgivingly: anything malformed falls back instead of failing a board load.
pub fn from_effective(e: &Effective) -> BoardConfig {
    let columns = e
        .values
        .get("columns")
        .and_then(|v| serde_json::from_value::<Vec<Column>>(v.clone()).ok())
        .filter(|c| !c.is_empty())
        .unwrap_or_else(default_columns);
    let fields = e
        .values
        .get("fields")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|f| serde_json::from_value::<FieldDef>(f.clone()).ok()).collect())
        .unwrap_or_default();
    let card_fields = e
        .values
        .get("cardFields")
        .and_then(|v| serde_json::from_value::<Vec<String>>(v.clone()).ok())
        .unwrap_or_default();
    BoardConfig {
        columns,
        review_workflow: e.values.get("reviewWorkflow").and_then(|v| serde_json::from_value(v.clone()).ok()),
        fields,
        card_fields,
        template: e.values.get("template").and_then(|v| v.as_str()).map(String::from),
        onboarded: e.values.get("onboarded").and_then(|v| v.as_bool()).unwrap_or(false),
        sources: e.sources.clone(),
    }
}

impl BoardConfig {
    pub fn done_column(&self) -> Option<&str> {
        self.review_workflow.as_ref().map(|r| r.done_column.as_str()).or_else(|| self.columns.last().map(|c| c.id.as_str()))
    }
}

/// Validate the effective project config, including a project with no tasks/board row yet.
pub fn validate_review_write(tx: &mut dyn Tx, scope: &ScopeIds, current: &Map<String, Value>, next: &Map<String, Value>) -> MiniResult<()> {
    let Some(project) = scope.project_id.as_deref() else { return Ok(()) };
    let mut layers = appconfig::load_layers(tx, &scope.org_id, TEAMBOARD_ID, scope.workspace_id.as_deref(), Some(project))?;
    layers.project = Some(next.clone());
    let cfg = from_effective(&effective_from_layers(&layers));
    let Some(workflow) = &cfg.review_workflow else { return Ok(()) };
    workflow.validate_columns(&cfg.columns)?;
    // Pin columns on opt-in so an ancestor's normal edits cannot silently remove or rename the workflow.
    if !next.contains_key("columns") {
        return Err(MiniError::invalid("Save the columns at the project level when configuring its review workflow."));
    }
    if current.get("reviewWorkflow") == next.get("reviewWorkflow") {
        return Ok(());
    }
    let target = crate::perm::Target::Project(project.to_string());
    let member = tx.org_member(&scope.org_id, &workflow.reviewer_id)?;
    let reviewer = tx.user_by_id(&workflow.reviewer_id)?;
    if !member.is_some_and(|m| m.status == crate::model::MemberStatus::Active)
        || !match reviewer { Some(u) => crate::perm::can(tx, &u, crate::perm::Perm::WriteTasks, &target)?, None => false }
    {
        return Err(MiniError::invalid("The reviewer must be an active teammate who can edit this board."));
    }
    // Continuing with the old Done column preserves existing completions; a new Done column must be empty.
    layers.project = Some(current.clone());
    let before = from_effective(&effective_from_layers(&layers));
    if before.done_column() != Some(workflow.done_column.as_str()) {
        if let Some(board) = tx.board_by_key(project)? {
            if tx.tasks_for_board(&board.id)?.iter().any(|t| t.column_id == workflow.done_column) {
                return Err(conflict("Move the tasks out of the new Done column before saving the review workflow."));
            }
        }
    }
    Ok(())
}

pub fn effective_from_layers(layers: &Layers) -> Effective {
    let defs = builtin_schema(TEAMBOARD_ID).unwrap_or_default();
    appconfig::merge(&defs, layers)
}

pub fn load_board_config(tx: &mut dyn Tx, org_id: &str, workspace_id: &str, project_id: Option<&str>) -> MiniResult<BoardConfig> {
    let layers = appconfig::load_layers(tx, org_id, TEAMBOARD_ID, Some(workspace_id), project_id)?;
    Ok(from_effective(&effective_from_layers(&layers)))
}

// ---------------------------------------------------------------- what a column change does to tasks

#[derive(Debug, Clone)]
pub struct Orphan {
    pub column_id: String,
    pub column_name: String,
    pub count: i64,
}

#[derive(Debug, Clone)]
pub struct Impact {
    pub board_id: String,
    pub label: String,
    pub old_columns: Vec<Column>,
    pub new_columns: Vec<Column>,
    pub orphans: Vec<Orphan>,
}

/// For every existing board under `level` (the org, a workspace with its projects, or one project): what the
/// board's columns become when `next_row` replaces the row at that level and `reset_below` keys are dropped from
/// the levels under it, and which tasks would be left in a column that no longer exists.
pub fn column_impacts(tx: &mut dyn Tx, scope: &ScopeIds, level: Level, next_row: Option<&Map<String, Value>>, reset_below: &[&str]) -> MiniResult<Vec<Impact>> {
    let boards = match level {
        Level::Org => tx.boards_in_scope(&scope.org_id, None, None)?,
        Level::Workspace => tx.boards_in_scope(&scope.org_id, scope.workspace_id.as_deref(), None)?,
        Level::Project => tx.boards_in_scope(&scope.org_id, None, scope.project_id.as_deref())?,
    };
    let mut out = Vec::new();
    for b in boards {
        let before = appconfig::load_layers(tx, &b.org_id, TEAMBOARD_ID, Some(&b.workspace_id), b.project_id.as_deref())?;
        let mut layers = before.clone();
        match level {
            Level::Org => {
                if let Some(r) = next_row {
                    layers.org = r.clone();
                }
            }
            Level::Workspace => {
                if let Some(r) = next_row {
                    layers.workspace = Some(r.clone());
                }
            }
            Level::Project => {
                if let Some(r) = next_row {
                    layers.project = Some(r.clone());
                }
            }
        }
        let strip = |m: &mut Map<String, Value>| {
            // Match reset_lower_levels: never strip a project's explicit review setup.
            if m.contains_key("reviewWorkflow") {
                return;
            }
            for k in reset_below {
                m.remove(*k);
            }
        };
        if level == Level::Org {
            if let Some(w) = layers.workspace.as_mut() {
                strip(w);
            }
        }
        if matches!(level, Level::Org | Level::Workspace) {
            if let Some(p) = layers.project.as_mut() {
                strip(p);
            }
        }
        let old_columns = from_effective(&effective_from_layers(&before)).columns;
        let next_cfg = from_effective(&effective_from_layers(&layers));
        if let Some(workflow) = &next_cfg.review_workflow {
            workflow.validate_columns(&next_cfg.columns)?;
        }
        let new_columns = next_cfg.columns;
        let mut orphans: Vec<Orphan> = Vec::new();
        if old_columns != new_columns {
            for t in tx.tasks_for_board(&b.id)? {
                if new_columns.iter().any(|c| c.id == t.column_id) {
                    continue;
                }
                match orphans.iter_mut().find(|o| o.column_id == t.column_id) {
                    Some(o) => o.count += 1,
                    None => orphans.push(Orphan {
                        column_name: old_columns.iter().find(|c| c.id == t.column_id).map(|c| c.name.clone()).unwrap_or_else(|| t.column_id.clone()),
                        column_id: t.column_id.clone(),
                        count: 1,
                    }),
                }
            }
        }
        let label = {
            let ws = tx.workspace_by_id(&b.workspace_id)?.map(|w| w.name).unwrap_or_default();
            match &b.project_id {
                Some(p) => format!("{ws} · {}", tx.project_by_id(p)?.map(|x| x.name).unwrap_or_default()),
                None => ws,
            }
        };
        out.push(Impact { board_id: b.id.clone(), label, old_columns, new_columns, orphans });
    }
    Ok(out)
}

/// `409` naming the first column that still holds tasks.
pub fn orphan_error(i: &Impact) -> MiniError {
    let o = &i.orphans[0];
    conflict(format!("Move or delete the tasks in '{}' before removing that column ({}).", o.column_name, i.label)).with_detail(json!({
        "reason": "columns_in_use",
        "board": i.label,
        "columns": i.orphans.iter().map(|o| json!({"id": o.column_id, "name": o.column_name, "tasks": o.count})).collect::<Vec<_>>(),
    }))
}

// ---------------------------------------------------------------- values

fn bad(def: &FieldDef, what: impl std::fmt::Display) -> MiniError {
    MiniError::invalid(format!("{}: {what}", def.name))
}

fn text_value(def: &FieldDef, s: &str, max: usize, multiline: bool) -> MiniResult<String> {
    let s = if multiline { s.trim_end() } else { s.trim() };
    if s.chars().count() > max {
        return Err(bad(def, format!("at most {max} characters.")));
    }
    if s.chars().any(|c| c.is_control() && !(multiline && (c == '\n' || c == '\t' || c == '\r'))) {
        return Err(bad(def, "contains control characters."));
    }
    Ok(s.to_string())
}

/// A clean option id for what a person or agent wrote: the id, or the label in any case.
fn option_id(def: &FieldDef, v: &Value) -> MiniResult<String> {
    let s = v.as_str().map(str::trim).ok_or_else(|| bad(def, "choose one of the options."))?;
    def.options
        .iter()
        .find(|o| o.id == s)
        .or_else(|| def.options.iter().find(|o| o.label.eq_ignore_ascii_case(s)))
        .map(|o| o.id.clone())
        .ok_or_else(|| bad(def, format!("'{s}' is not an option. Options: {}.", def.options.iter().map(|o| o.label.as_str()).collect::<Vec<_>>().join(", "))))
}

pub fn clean_tags(def: &FieldDef, items: Vec<String>) -> MiniResult<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for t in items {
        let t = t.trim();
        if t.is_empty() {
            continue;
        }
        if t.chars().count() > 24 || t.chars().any(|c| c.is_control()) {
            return Err(bad(def, "each tag is 1–24 characters."));
        }
        if !out.iter().any(|x| x.eq_ignore_ascii_case(t)) {
            out.push(t.to_string());
        }
    }
    if out.len() > 12 {
        return Err(bad(def, "at most 12 tags."));
    }
    Ok(out)
}

/// Validates a value for a field and returns it in the form it is stored in. `None` means "no value" (an empty
/// text, an empty list, `null`). Person values are returned as written (an id, an email or a name): the caller
/// resolves them against the board's members.
pub fn check_value(def: &FieldDef, v: &Value) -> MiniResult<Option<Value>> {
    if v.is_null() {
        return Ok(None);
    }
    Ok(match def.kind {
        FieldKind::Text => {
            let s = text_value(def, v.as_str().ok_or_else(|| bad(def, "expected text."))?, 200, false)?;
            (!s.is_empty()).then(|| json!(s))
        }
        FieldKind::LongText => {
            let s = text_value(def, v.as_str().ok_or_else(|| bad(def, "expected text."))?, 10_000, true)?;
            (!s.is_empty()).then(|| json!(s))
        }
        FieldKind::Url => {
            let s = text_value(def, v.as_str().ok_or_else(|| bad(def, "expected a web address."))?, 2000, false)?;
            if s.is_empty() {
                None
            } else {
                let lower = s.to_ascii_lowercase();
                if !(lower.starts_with("https://") || lower.starts_with("http://")) || s.contains(char::is_whitespace) || s.len() < 11 {
                    return Err(bad(def, "a web address starts with http:// or https://."));
                }
                Some(json!(s))
            }
        }
        FieldKind::Number => {
            let n = match v {
                Value::Number(n) => n.as_f64(),
                Value::String(s) if s.trim().is_empty() => return Ok(None),
                Value::String(s) => s.trim().parse::<f64>().ok(),
                _ => None,
            }
            .filter(|n| n.is_finite())
            .ok_or_else(|| bad(def, "expected a number."))?;
            if def.min.map(|m| n < m).unwrap_or(false) || def.max.map(|m| n > m).unwrap_or(false) {
                return Err(bad(
                    def,
                    format!("must be between {} and {}.", def.min.map(fmt_num).unwrap_or_else(|| "any".into()), def.max.map(fmt_num).unwrap_or_else(|| "any".into())),
                ));
            }
            Some(if n.fract() == 0.0 && n.abs() < 1e15 { json!(n as i64) } else { json!(n) })
        }
        FieldKind::Select => {
            if v.as_str().map(|s| s.trim().is_empty()).unwrap_or(false) {
                return Ok(None);
            }
            Some(json!(option_id(def, v)?))
        }
        FieldKind::MultiSelect => {
            let items: Vec<&Value> = match v {
                Value::Array(a) => a.iter().collect(),
                Value::String(s) if s.trim().is_empty() => vec![],
                other => vec![other],
            };
            let mut ids: Vec<String> = Vec::new();
            for i in items {
                let id = option_id(def, i)?;
                if !ids.contains(&id) {
                    ids.push(id);
                }
            }
            (!ids.is_empty()).then(|| json!(ids))
        }
        FieldKind::Date => {
            let s = v.as_str().ok_or_else(|| bad(def, "a date looks like 2026-11-30."))?;
            crate::tasks::clean_due(s).map_err(|_| bad(def, "a date looks like 2026-11-30."))?.map(|d| json!(d))
        }
        FieldKind::Person => {
            let s = match v {
                Value::String(s) => s.trim().to_string(),
                Value::Object(o) => o.get("id").and_then(|i| i.as_str()).unwrap_or("").trim().to_string(),
                _ => return Err(bad(def, "choose a person.")),
            };
            (!s.is_empty()).then(|| json!(s))
        }
        FieldKind::Agent => {
            let s = v.as_str().ok_or_else(|| bad(def, "expected an agent name."))?;
            let s = s.trim().strip_prefix("agent:").unwrap_or(s.trim()).trim();
            if s.is_empty() {
                None
            } else {
                Some(json!(short(s, 60, "The agent name")?))
            }
        }
        FieldKind::Checkbox => Some(json!(v.as_bool().ok_or_else(|| bad(def, "expected true or false."))?)),
        FieldKind::Tags => {
            let items: Vec<String> = match v {
                Value::Array(a) => a.iter().map(|x| x.as_str().map(String::from).ok_or_else(|| bad(def, "tags are text."))).collect::<MiniResult<_>>()?,
                Value::String(s) => s.split(',').map(String::from).collect(),
                _ => return Err(bad(def, "expected a list of tags.")),
            };
            let tags = clean_tags(def, items)?;
            (!tags.is_empty()).then(|| json!(tags))
        }
    })
}

fn fmt_num(n: f64) -> String {
    if n.fract() == 0.0 {
        format!("{}", n as i64)
    } else {
        n.to_string()
    }
}

/// Reads a stored value through the current definition. Anything that no longer fits (a removed option, a
/// field that changed type) yields `None` and stays in the task untouched.
pub fn coerce_stored(def: &FieldDef, v: &Value) -> Option<Value> {
    let single = |v: &Value| -> Option<String> {
        match v {
            Value::String(s) => Some(s.clone()),
            Value::Array(a) => a.first().and_then(|x| x.as_str()).map(String::from),
            _ => None,
        }
    };
    let many = |v: &Value| -> Vec<String> {
        match v {
            Value::String(s) => vec![s.clone()],
            Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
            _ => vec![],
        }
    };
    match def.kind {
        FieldKind::Text | FieldKind::LongText | FieldKind::Url | FieldKind::Agent => match v {
            Value::String(s) if !s.is_empty() => Some(json!(s)),
            Value::Number(n) => Some(json!(n.to_string())),
            Value::Array(a) if a.iter().all(|x| x.is_string()) && !a.is_empty() => Some(json!(a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", "))),
            _ => None,
        },
        FieldKind::Person => v.as_str().filter(|s| !s.is_empty()).map(|s| json!(s)),
        FieldKind::Number => match v {
            Value::Number(n) => n.as_f64().filter(|n| n.is_finite()).map(|_| v.clone()),
            Value::String(s) => s.trim().parse::<f64>().ok().filter(|n| n.is_finite()).map(|n| if n.fract() == 0.0 { json!(n as i64) } else { json!(n) }),
            _ => None,
        },
        FieldKind::Select => single(v).filter(|s| def.options.iter().any(|o| &o.id == s)).map(|s| json!(s)),
        FieldKind::MultiSelect => {
            let mut ids: Vec<String> = Vec::new();
            for s in many(v) {
                if def.options.iter().any(|o| o.id == s) && !ids.contains(&s) {
                    ids.push(s);
                }
            }
            (!ids.is_empty()).then(|| json!(ids))
        }
        FieldKind::Date => v.as_str().and_then(|s| crate::tasks::clean_due(s).ok().flatten()).map(|d| json!(d)),
        FieldKind::Checkbox => match v {
            Value::Bool(b) => Some(json!(b)),
            Value::String(s) if s == "true" => Some(json!(true)),
            Value::String(s) if s == "false" => Some(json!(false)),
            _ => None,
        },
        FieldKind::Tags => {
            let items = match v {
                Value::String(s) => s.split(',').map(String::from).collect(),
                _ => many(v),
            };
            let tags = clean_tags(def, items).ok()?;
            (!tags.is_empty()).then(|| json!(tags))
        }
    }
}

/// A task's values as clients see them: only fields the board has now, only values that fit them.
pub fn values_out(defs: &[FieldDef], stored: &Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for d in defs {
        if let Some(v) = stored.get(&d.id).and_then(|v| coerce_stored(d, v)) {
            out.insert(d.id.clone(), v);
        }
    }
    out
}

/// The field a client means by `key`: an id, else a name in any case.
pub fn find_field<'a>(defs: &'a [FieldDef], key: &str) -> Option<&'a FieldDef> {
    defs.iter().find(|d| d.id == key).or_else(|| defs.iter().find(|d| d.name.eq_ignore_ascii_case(key.trim())))
}

/// `field=<id or name>:<value>` of a board query.
#[derive(Debug, Clone)]
pub struct FieldFilter {
    pub key: String,
    pub value: String,
}

impl FieldFilter {
    pub fn parse(s: &str) -> MiniResult<FieldFilter> {
        match s.split_once(':') {
            Some((k, v)) if !k.trim().is_empty() => Ok(FieldFilter { key: k.trim().into(), value: v.trim().into() }),
            _ => Err(MiniError::invalid("field must look like <field>:<value>.")),
        }
    }

    /// Does the task's value match? `me` matches the caller on a person field; an empty value means "has no value".
    pub fn matches(&self, defs: &[FieldDef], stored: &Map<String, Value>, me: &str) -> MiniResult<bool> {
        let def = find_field(defs, &self.key).ok_or_else(|| MiniError::invalid(format!("This board has no field '{}'.", self.key)))?;
        let val = stored.get(&def.id).and_then(|v| coerce_stored(def, v));
        let want = self.value.as_str();
        if want.is_empty() || want == "none" {
            return Ok(val.is_none());
        }
        let Some(val) = val else { return Ok(false) };
        let w = want.to_lowercase();
        Ok(match def.kind {
            FieldKind::Select | FieldKind::MultiSelect => {
                let id = def.options.iter().find(|o| o.id.to_lowercase() == w || o.label.to_lowercase() == w).map(|o| o.id.clone()).unwrap_or(w.clone());
                match &val {
                    Value::Array(a) => a.iter().any(|x| x.as_str() == Some(id.as_str())),
                    v => v.as_str() == Some(id.as_str()),
                }
            }
            FieldKind::Person => val.as_str() == Some(if w == "me" { me } else { want }),
            FieldKind::Agent => val.as_str().map(|s| s.to_lowercase() == w).unwrap_or(false),
            FieldKind::Checkbox => val.as_bool() == Some(matches!(w.as_str(), "true" | "yes" | "1" | "checked")),
            FieldKind::Tags => val.as_array().map(|a| a.iter().any(|x| x.as_str().map(|s| s.to_lowercase() == w).unwrap_or(false))).unwrap_or(false),
            FieldKind::Number => val.as_f64() == want.parse::<f64>().ok(),
            FieldKind::Text | FieldKind::LongText | FieldKind::Url => val.as_str().map(|s| s.to_lowercase().contains(&w)).unwrap_or(false),
            FieldKind::Date => val.as_str() == Some(want),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(v: Value) -> FieldDef {
        normalize_fields(&json!([v])).unwrap().remove(0)
    }

    /// The manifest and the portal must declare the same settings. Run with `DUMP_ORG_SETTINGS=path` to write the
    /// portal's list to a file (to paste into the manifest after changing it).
    #[test]
    fn the_manifest_declares_what_the_portal_knows() {
        let ours = serde_json::to_value(builtin_schema(TEAMBOARD_ID).unwrap()).unwrap();
        if let Ok(path) = std::env::var("DUMP_ORG_SETTINGS") {
            std::fs::write(path, serde_json::to_string_pretty(&ours).unwrap()).unwrap();
        }
        let manifest: Value = serde_json::from_str(include_str!("../../../apps/teamboard/manifest.json")).unwrap();
        assert_eq!(manifest["orgSettings"], ours, "apps/teamboard/manifest.json orgSettings is out of date");
        assert_eq!(crate::appconfig::parse_org_settings(&manifest).unwrap().len(), 6);
    }

    #[test]
    fn ids_are_generated_unique_and_reserved_names_refused() {
        let f = normalize_fields(&json!([{"name": "Story points", "type": "number"}, {"name": "STORY POINTS", "type": "text"}]));
        assert!(f.is_err(), "same name twice");
        let f = normalize_fields(&json!([{"name": "Story points", "type": "number"}, {"name": "story_points", "type": "text"}])).unwrap();
        assert_eq!(f[0].id, "story_points");
        assert_eq!(f[1].id, "story_points_2");
        assert!(normalize_fields(&json!([{"name": "Due", "type": "date"}])).is_err());
        assert!(normalize_fields(&json!([{"name": "Status", "type": "text"}])).is_err());
        assert!(normalize_fields(&json!([{"id": "Bad Id", "name": "A", "type": "text"}])).is_err());
        assert!(normalize_fields(&json!([{"name": "A", "type": "nope"}])).is_err());
    }

    #[test]
    fn options_get_ids_and_colours_are_checked() {
        let f = field(json!({"name": "Size", "type": "select", "options": [{"label": "Small"}, {"label": "Extra large", "color": "red"}]}));
        assert_eq!(f.options[0].id, "small");
        assert_eq!(f.options[0].color, "gray");
        assert_eq!(f.options[1].id, "extra_large");
        assert!(normalize_fields(&json!([{"name": "S", "type": "select", "options": [{"label": "A", "color": "chartreuse"}]}])).is_err());
        assert!(normalize_fields(&json!([{"name": "S", "type": "select", "options": [{"label": "A"}, {"label": "a"}]}])).is_err());
    }

    #[test]
    fn values_are_typed_and_checked() {
        let sel = field(json!({"name": "Priority", "type": "select", "options": [{"id": "low", "label": "Low"}, {"id": "high", "label": "High"}]}));
        assert_eq!(check_value(&sel, &json!("High")).unwrap(), Some(json!("high")));
        assert_eq!(check_value(&sel, &json!("low")).unwrap(), Some(json!("low")));
        assert!(check_value(&sel, &json!("nope")).is_err());
        assert_eq!(check_value(&sel, &Value::Null).unwrap(), None);
        let num = field(json!({"name": "Points", "type": "number", "min": 0, "max": 10}));
        assert_eq!(check_value(&num, &json!(3)).unwrap(), Some(json!(3)));
        assert_eq!(check_value(&num, &json!("2.5")).unwrap(), Some(json!(2.5)));
        assert!(check_value(&num, &json!(11)).is_err());
        assert!(check_value(&num, &json!(true)).is_err());
        let date = field(json!({"name": "When", "type": "date"}));
        assert!(check_value(&date, &json!("2026-02-30")).is_err());
        let url = field(json!({"name": "Link", "type": "url"}));
        assert!(check_value(&url, &json!("javascript:alert(1)")).is_err());
        assert!(check_value(&url, &json!("https://example.com/a")).unwrap().is_some());
        let tags = field(json!({"name": "Tags", "type": "tags"}));
        assert_eq!(check_value(&tags, &json!(["a", "A", " b "])).unwrap(), Some(json!(["a", "b"])));
        let multi = field(json!({"name": "Parts", "type": "multiselect", "options": [{"label": "A"}, {"label": "B"}]}));
        assert_eq!(check_value(&multi, &json!(["a", "B", "a"])).unwrap(), Some(json!(["a", "b"])));
        let chk = field(json!({"name": "Blocked", "type": "checkbox"}));
        assert_eq!(check_value(&chk, &json!(false)).unwrap(), Some(json!(false)));
        assert!(check_value(&chk, &json!("yes")).is_err());
    }

    #[test]
    fn stored_values_survive_type_changes_and_removed_options() {
        let mut sel = field(json!({"name": "Priority", "type": "select", "id": "p", "options": [{"id": "low", "label": "Low"}, {"id": "high", "label": "High"}]}));
        let stored: Map<String, Value> = json!({"p": "high", "gone": "x"}).as_object().unwrap().clone();
        assert_eq!(values_out(std::slice::from_ref(&sel), &stored)["p"], json!("high"));
        // the option is removed: the value is not shown, and not deleted
        sel.options.retain(|o| o.id != "high");
        assert!(values_out(std::slice::from_ref(&sel), &stored).get("p").is_none());
        // the field becomes a multi select with the option back: the old single value reads as a list of one
        sel.kind = FieldKind::MultiSelect;
        sel.options.push(FieldOption { id: "high".into(), label: "High".into(), color: "red".into() });
        assert_eq!(values_out(std::slice::from_ref(&sel), &stored)["p"], json!(["high"]));
        // a number that becomes text reads as text
        let n = FieldDef { kind: FieldKind::Text, ..field(json!({"name": "N", "type": "number", "id": "n"})) };
        assert_eq!(coerce_stored(&n, &json!(5)), Some(json!("5")));
    }

    #[test]
    fn defaults_must_be_valid() {
        assert!(normalize_fields(&json!([{"name": "P", "type": "select", "options": [{"id": "a", "label": "A"}], "default": "b"}])).is_err());
        let f = normalize_fields(&json!([{"name": "P", "type": "select", "options": [{"id": "a", "label": "A"}], "default": "A"}])).unwrap();
        assert_eq!(f[0].default, Some(json!("a")));
        assert!(normalize_fields(&json!([{"name": "Who", "type": "person", "default": "u_1"}])).is_err());
    }

    #[test]
    fn columns_and_card_fields() {
        let c = normalize_columns(&json!([{"name": "Backlog"}, {"id": "doing", "name": "Doing"}, {"name": "backlog"}]));
        assert!(c.is_err());
        let c = normalize_columns(&json!([{"name": "Backlog"}, {"id": "doing", "name": "Doing"}])).unwrap();
        assert_eq!(c[0].id, "backlog");
        assert!(normalize_columns(&json!([])).is_err());
        assert!(normalize_columns(&json!((0..9).map(|i| json!({"name": format!("c{i}")})).collect::<Vec<_>>())).is_err());
        assert_eq!(normalize_card_fields(&json!(["a", "a", "b"])).unwrap(), vec!["a", "b"]);
        assert!(normalize_card_fields(&json!(["a", "b", "c"])).is_err());
    }

    #[test]
    fn field_filters() {
        let defs = normalize_fields(&json!([
            {"id": "p", "name": "Priority", "type": "select", "options": [{"id": "hi", "label": "High"}]},
            {"id": "t", "name": "Tags", "type": "tags"}
        ])).unwrap();
        let task: Map<String, Value> = json!({"p": "hi", "t": ["x"]}).as_object().unwrap().clone();
        let f = |s: &str| FieldFilter::parse(s).unwrap().matches(&defs, &task, "me").unwrap();
        assert!(f("priority:High") && f("p:hi") && f("tags:X") && !f("p:none") && !f("tags:y"));
        assert!(FieldFilter::parse("nope:1").unwrap().matches(&defs, &task, "me").is_err());
    }
}
