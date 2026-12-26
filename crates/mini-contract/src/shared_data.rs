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
/// The capability an app declares to read what others share.
pub const CAPABILITY: &str = "shared.data";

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
}

fn id_ok(s: &str) -> bool {
    s.len() <= 40 && s.starts_with(|c: char| c.is_ascii_lowercase()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
fn line_ok(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)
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
        SharedSet { id: "upcoming".into(), title: "Bills to come".into(), description: "Names, days and amounts.".into(), fields: vec![SharedField { id: "name".into(), name: "Name".into(), kind: FieldKind::Text }] }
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
            SharedSet { fields: (0..6).map(|i| SharedField { id: format!("f{i}"), name: "n".repeat(TITLE_MAX), kind: FieldKind::Text }).collect(), ..set() },
        ] {
            assert!(validate(std::slice::from_ref(&bad), true).is_err(), "{bad:?}");
        }
    }
}
