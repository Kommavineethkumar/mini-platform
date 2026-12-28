//! `sharedData` in a manifest (CONTRACT § 3.21): the sets of its own data an app offers to other apps. Declaring one shares nothing:
//! the person says yes to each app that wants to read it (`mini-host/src/shareddata.rs`).

use crate::{MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Most sets an app may offer, and most fields a set may have.
pub const SETS_MAX: usize = 12;
pub const FIELDS_MAX: usize = 24;
/// All field names of a set, joined with commas: what a card has room for (`net_ask::shape`).
const NAMES_MAX: usize = 300;
pub const TITLE_MAX: usize = 60;
pub const DESCRIPTION_MAX: usize = 200;
pub const ID: &str = r"^[a-z][a-zA-Z0-9-]{0,39}$";
/// The capability an app declares to read what others share. Its constraint [`KINDS`] names the kinds of record the app looks for.
pub const CAPABILITY: &str = "shared.data";
pub const KINDS: &str = "kinds";
/// Most kinds of record one app may look for.
pub const KINDS_MAX: usize = 12;
/// What a row of a set with a [`SharedRecord`] carries its record's own id under. No field id starts with `_`.
pub const ROW_ID: &str = "_id";
/// The ids of records that were joined into this one, for whoever still knows one of those. Missing where there are none.
pub const ROW_WAS: &str = "_was";
/// Most of them that a row carries.
pub const ROW_WAS_MAX: usize = 60;
pub const TABLE: &str = r"^[a-z][a-z0-9_]{0,31}$";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FieldKind {
    Text,
    Number,
    /// A day, `YYYY-MM-DD`.
    Date,
    /// A moment, in milliseconds.
    Time,
    Flag,
}
pub const FIELD_KINDS: &[&str] = &["text", "number", "date", "time", "flag"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SharedField {
    pub id: String,
    pub name: String,
    pub kind: FieldKind,
    /// The field names a record of another app, of this kind: its value is `<app id>/<set id>/<record id>`.
    #[serde(default, rename = "ref", skip_serializing_if = "Option::is_none")]
    pub refers: Option<String>,
}

/// What each row of a set is, so that an app made by somebody else can find it: "these are customers".
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SharedRecord {
    /// The kind, one word both sides agree on: `customer`. Compared as it is.
    pub kind: String,
    /// One of them, in words: "customer".
    pub one: String,
    /// The field that names a record.
    pub name: String,
    /// The app's own table, which its view opens a record of (`{ table, record }`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table: Option<String>,
}

/// One set of data: rows with the same fields.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SharedSet {
    pub id: String,
    /// What the person reads when an app asks for it: "Bills to come".
    pub title: String,
    /// One plain sentence that says what is in it.
    pub description: String,
    pub fields: Vec<SharedField>,
    /// Absent: the rows are just rows (a month's totals), and nobody finds the set by kind.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record: Option<SharedRecord>,
}

fn id_ok(s: &str) -> bool {
    s.len() <= 40 && s.starts_with(|c: char| c.is_ascii_lowercase()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
fn line_ok(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)
}

fn table_ok(s: &str) -> bool {
    s.len() <= 32 && s.starts_with(|c: char| c.is_ascii_lowercase()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// The kinds of record a [`CAPABILITY`] request or grant names. Absent is none: the app finds nothing by kind.
pub fn kinds(constraints: &serde_json::Map<String, serde_json::Value>) -> MiniResult<Vec<String>> {
    let bad = || MiniError::invalid(format!("shared.data takes `kinds` as a list of at most {KINDS_MAX} kinds of record, for example [\"customer\"]"));
    let Some(v) = constraints.get(KINDS) else { return Ok(Vec::new()) };
    let list = v.as_array().filter(|l| l.len() <= KINDS_MAX).ok_or_else(bad)?;
    list.iter().map(|k| k.as_str().filter(|k| id_ok(k)).map(String::from).ok_or_else(bad)).collect()
}

pub(crate) fn validate(sets: &[SharedSet], has_worker: bool) -> MiniResult<()> {
    if sets.is_empty() {
        return Ok(());
    }
    if !has_worker {
        return Err(MiniError::invalid("sharedData needs entry.worker: the worker gives the rows"));
    }
    if sets.len() > SETS_MAX {
        return Err(MiniError::invalid(format!("an app may offer at most {SETS_MAX} sharedData sets")));
    }
    let mut seen = HashSet::new();
    for s in sets {
        if !id_ok(&s.id) || !seen.insert(&s.id) {
            return Err(MiniError::invalid(format!("sharedData id `{}` must be used once and look like upcoming", s.id)));
        }
        if !line_ok(&s.title, TITLE_MAX) || !line_ok(&s.description, DESCRIPTION_MAX) {
            return Err(MiniError::invalid(format!("sharedData `{}` needs a title (at most {TITLE_MAX} characters) and a description (at most {DESCRIPTION_MAX})", s.id)));
        }
        if s.fields.is_empty() || s.fields.len() > FIELDS_MAX {
            return Err(MiniError::invalid(format!("sharedData `{}` needs 1 to {FIELDS_MAX} fields", s.id)));
        }
        let mut fields = HashSet::new();
        for f in &s.fields {
            if !id_ok(&f.id) || !fields.insert(&f.id) || !line_ok(&f.name, TITLE_MAX) {
                return Err(MiniError::invalid(format!("sharedData `{}` has a field `{}` without a good id or name, or twice", s.id, f.id)));
            }
            if f.refers.as_ref().is_some_and(|k| f.kind != FieldKind::Text || !id_ok(k)) {
                return Err(MiniError::invalid(format!("sharedData `{}`: `ref` of the field `{}` is a kind of record like customer, on a text field", s.id, f.id)));
            }
        }
        if let Some(r) = &s.record {
            if !id_ok(&r.kind) || !line_ok(&r.one, TITLE_MAX) || !fields.contains(&r.name) || r.table.as_ref().is_some_and(|t| !table_ok(t)) {
                return Err(MiniError::invalid(format!("sharedData `{}`: `record` needs a kind like customer, one of them in words, and as `name` one of the set's fields", s.id)));
            }
        }
        // The question the person answers names every field, so they have to fit on it.
        if s.fields.iter().map(|f| f.name.chars().count() + 2).sum::<usize>() > NAMES_MAX {
            return Err(MiniError::invalid(format!("sharedData `{}` names its fields at too great a length: all names together are at most {NAMES_MAX} characters, because the person reads them when they are asked", s.id)));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set() -> SharedSet {
        SharedSet { id: "upcoming".into(), title: "Bills to come".into(), description: "Names, days and amounts.".into(), fields: vec![SharedField { id: "name".into(), name: "Name".into(), kind: FieldKind::Text, refers: None }], record: None }
    }

    #[test]
    fn a_set_is_checked_before_an_app_is_installed() {
        assert!(validate(&[set()], true).is_ok());
        assert!(validate(&[set()], false).is_err(), "nothing would give the rows");
        assert!(validate(&[set(), set()], true).is_err(), "twice");
        for bad in [
            SharedSet { id: "Up coming".into(), ..set() },
            SharedSet { title: " ".into(), ..set() },
            SharedSet { title: "two\nlines".into(), ..set() },
            SharedSet { description: "x".repeat(DESCRIPTION_MAX + 1), ..set() },
            SharedSet { fields: vec![], ..set() },
            SharedSet { fields: [set().fields, set().fields].concat(), ..set() },
            SharedSet { fields: (0..6).map(|i| SharedField { id: format!("f{i}"), name: "n".repeat(TITLE_MAX), kind: FieldKind::Text, refers: None }).collect(), ..set() },
        ] {
            assert!(validate(std::slice::from_ref(&bad), true).is_err(), "{bad:?}");
        }
    }
    #[test]
    fn a_set_says_what_its_rows_are_and_a_reader_which_kinds_it_looks_for() {
        let is = |kind: &str, name: &str, table: Option<&str>| SharedSet { record: Some(SharedRecord { kind: kind.into(), one: "bill".into(), name: name.into(), table: table.map(String::from) }), ..set() };
        assert!(validate(&[is("bill", "name", Some("bills"))], true).is_ok());
        for bad in [is("a bill", "name", None), is("bill", "amount", None), is("bill", "name", Some("Bills!"))] {
            assert!(validate(std::slice::from_ref(&bad), true).is_err(), "{bad:?}");
        }
        let refers = |kind, to: &str| SharedSet { fields: vec![SharedField { id: "name".into(), name: "Name".into(), kind, refers: Some(to.into()) }], ..set() };
        assert!(validate(&[refers(FieldKind::Text, "customer")], true).is_ok());
        assert!(validate(&[refers(FieldKind::Number, "customer")], true).is_err() && validate(&[refers(FieldKind::Text, "A customer")], true).is_err());

        let of = |v: serde_json::Value| kinds(v.as_object().unwrap());
        assert_eq!(of(serde_json::json!({ "kinds": ["customer", "bill"] })).unwrap(), ["customer", "bill"]);
        assert!(of(serde_json::json!({})).unwrap().is_empty());
        assert!(of(serde_json::json!({ "kinds": "customer" })).is_err() && of(serde_json::json!({ "kinds": ["Any thing"] })).is_err() && of(serde_json::json!({ "kinds": vec!["a"; KINDS_MAX + 1] })).is_err());
    }
}
