//! Conservative three-way field/text merge. Ambiguous overlapping edits remain conflicts.
use serde_json::{Map, Value};
use std::collections::BTreeSet;

fn text(base: &str, mine: &str, theirs: &str) -> Option<String> {
    let lines: Vec<_> = base.split('\n').collect();
    fn edit<'a>(base: &[&str], next: &'a str) -> (usize, usize, Vec<&'a str>) {
        let lines: Vec<_> = next.split('\n').collect();
        let (mut start, mut end, mut finish) = (0, base.len(), lines.len());
        while start < end && start < finish && base[start] == lines[start] {
            start += 1;
        }
        while end > start && finish > start && base[end - 1] == lines[finish - 1] {
            end -= 1;
            finish -= 1;
        }
        (start, end, lines[start..finish].to_vec())
    }
    let a = edit(&lines, mine);
    let b = edit(&lines, theirs);
    if (a.1 > b.0 && b.1 > a.0) || a.0 == b.0 {
        return None;
    }
    let mut result = lines;
    let mut edits = [a, b];
    edits.sort_by_key(|e| std::cmp::Reverse(e.0));
    for (start, end, next) in edits {
        result.splice(start..end, next);
    }
    Some(result.join("\n"))
}
pub fn merge(base: &Value, mine: &Value, theirs: &Value) -> Option<Value> {
    if mine == theirs || theirs == base {
        return Some(mine.clone());
    }
    if mine == base {
        return Some(theirs.clone());
    }
    if let (Some(b), Some(m), Some(t)) = (base.as_str(), mine.as_str(), theirs.as_str()) {
        return text(b, m, t).map(Value::String);
    }
    let (b, m, t) = (base.as_object()?, mine.as_object()?, theirs.as_object()?);
    let keys: BTreeSet<_> = b.keys().chain(m.keys()).chain(t.keys()).collect();
    let mut out = Map::new();
    for key in keys {
        if let Some(value) = field(b.get(key), m.get(key), t.get(key))? {
            out.insert(key.clone(), value);
        }
    }
    Some(Value::Object(out))
}
/// One field of an object. A field that one side took out is out of the result, not there as `null`: an app that knows the field as
/// text refuses the whole value for it.
fn field(base: Option<&Value>, mine: Option<&Value>, theirs: Option<&Value>) -> Option<Option<Value>> {
    let said = |v: Option<&Value>| v.cloned().unwrap_or(Value::Null);
    let (b, m, t) = (said(base), said(mine), said(theirs));
    if m == t || t == b {
        return Some(mine.cloned());
    }
    if m == b {
        return Some(theirs.cloned());
    }
    merge(&b, &m, &t).map(Some)
}

pub fn versions(previous: Option<&crate::model::CollabEntryRow>, value: &Value, seq: i64) -> Value {
    let mut versions = previous
        .and_then(|p| p.field_versions.as_object())
        .cloned()
        .unwrap_or_default();
    let old = previous
        .filter(|p| !p.tomb)
        .and_then(|p| p.value.as_object());
    if let (Some(previous),Some(old))=(previous,old){for key in old.keys(){versions.entry(key.clone()).or_insert_with(||Value::from(previous.seq));}}
    let next = value.as_object();
    let keys: BTreeSet<_> = old
        .into_iter()
        .flat_map(|o| o.keys())
        .chain(next.into_iter().flat_map(|o| o.keys()))
        .collect();
    for key in keys {
        if old.and_then(|o| o.get(key)) != next.and_then(|o| o.get(key)) {
            if next.is_some_and(|n| n.contains_key(key)) {
                versions.insert(key.clone(), Value::from(seq));
            } else {
                versions.remove(key);
            }
        }
    }
    if let Some(next_obj) = next {
        versions.retain(|k, _| next_obj.contains_key(k));
    }
    Value::Object(versions)
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn independent_fields_and_lines_merge_but_overlaps_do_not() {
        assert_eq!(
            merge(
                &json!({"title":"a","body":"one\ntwo\nthree"}),
                &json!({"title":"a","body":"ONE\ntwo\nthree"}),
                &json!({"title":"b","body":"one\ntwo\nTHREE"})
            ),
            Some(json!({"title":"b","body":"ONE\ntwo\nTHREE"}))
        );
        assert_eq!(merge(&json!("a"), &json!("b"), &json!("c")), None);
    }
    #[test]
    fn a_field_one_side_took_out_is_gone_not_null() {
        let base = json!({"name":"Bins","gone":"2026-12-24","tag":{"color":"red","due":"soon"}});
        let without = json!({"name":"Bins","tag":{"color":"red"}});
        let renamed = json!({"name":"Take out the bins","gone":"2026-12-24","tag":{"color":"blue","due":"soon"}});
        let merged = json!({"name":"Take out the bins","tag":{"color":"blue"}});
        assert_eq!(merge(&base, &without, &renamed), Some(merged.clone()));
        assert_eq!(merge(&base, &renamed, &without), Some(merged));
        // Taken out here and changed there: a person has to choose.
        assert_eq!(merge(&base, &without, &json!({"name":"Bins","gone":"2026-12-25","tag":{"color":"red","due":"soon"}})), None);
        // A field that holds null on purpose keeps it.
        assert_eq!(merge(&json!({"a":1,"b":1}), &json!({"a":null,"b":1}), &json!({"a":1,"b":2})), Some(json!({"a":null,"b":2})));
    }
}
