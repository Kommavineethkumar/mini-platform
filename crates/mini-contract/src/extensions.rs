//! Data-only extension points. Packages remain independent installs. A contribution
//! maps a small public vocabulary to a plugin's own read-only worker actions.
use crate::{link_id_ok, range_matches, AppKind, Handler, Manifest, MiniError, MiniResult, SideEffect, LINKS_MAX};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

pub const CHANNELS: &[&str] = &["labs", "beta", "stable"];
pub const SLOTS: &[&str] = &["panel", "toolbar-item", "statusbar-item", "renderer", "context-menu", "settings-section", "theme"];
pub const MAX_TIMEOUT_MS: u64 = 2500;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtensionPoint {
    pub id: String,
    pub title: String,
    pub version: String,
    pub ui: Slot,
    pub calls: Vec<Call>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub multiplicity: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contribution: Option<Value>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Slot {
    pub slot: String,
    pub mode: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Call {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Contribution {
    pub id: String,
    pub title: String,
    pub handlers: BTreeMap<String, String>,
}

fn name_ok(s: &str) -> bool {
    s.len() <= 64
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '.'))
}

fn title_ok(s: &str) -> bool {
    !s.trim().is_empty() && s.chars().count() <= 120 && !s.chars().any(char::is_control)
}

// An intentionally small JSON Schema subset, checked at install. Unsupported
// constraints are errors: in particular an unimplemented constraint must never
// silently widen the data a host accepts.
fn valid_schema(s: &Value) -> bool {
    let Some(obj) = s.as_object() else { return false };
    let Some(kind) = s["type"].as_str() else { return false };
    matches!(kind, "object" | "array" | "boolean" | "integer" | "number" | "string" | "null")
        && obj.iter().all(|(k, v)| match k.as_str() {
            "type" | "description" | "title" => v.is_string(),
            "properties" => kind == "object" && v.as_object().is_some_and(|p| p.values().all(valid_schema)),
            "required" => kind == "object" && v.as_array().is_some_and(|a| a.iter().all(Value::is_string)),
            "additionalProperties" => kind == "object" && v.is_boolean(),
            "items" => kind == "array" && valid_schema(v),
            "minLength" | "maxLength" => kind == "string" && v.is_u64(),
            "enum" => v.as_array().is_some_and(|a| !a.is_empty()),
            _ => false,
        })
}

/// Validate a payload against a schema previously accepted by validate_extensions.
pub fn accepts(s: &Value, data: &Value) -> bool {
    if s["enum"].as_array().is_some_and(|values| !values.contains(data)) {
        return false;
    }
    match s["type"].as_str() {
        Some("object") => data.as_object().is_some_and(|obj| {
            s["required"].as_array().into_iter().flatten().all(|k| k.as_str().is_some_and(|k| obj.contains_key(k)))
                && obj.iter().all(|(k, v)| match s["properties"].get(k) {
                    Some(schema) => accepts(schema, v),
                    None => s["additionalProperties"] != false,
                })
        }),
        Some("array") => data.as_array().is_some_and(|a| s.get("items").is_none_or(|i| a.iter().all(|v| accepts(i, v)))),
        Some("string") => data.as_str().is_some_and(|v| {
            let len = v.chars().count() as u64;
            s["minLength"].as_u64().is_none_or(|min| len >= min) && s["maxLength"].as_u64().is_none_or(|max| len <= max)
        }),
        Some("number") => data.is_number(),
        Some("integer") => data.is_i64() || data.is_u64(),
        Some("boolean") => data.is_boolean(),
        Some("null") => data.is_null(),
        _ => false,
    }
}

impl Manifest {
    pub(crate) fn validate_extensions(&self) -> MiniResult<()> {
        if self.release_channel.as_deref().is_some_and(|c| !CHANNELS.contains(&c)) {
            return Err(MiniError::invalid("releaseChannel must be labs, beta or stable"));
        }
        if self.extension_points.len() > LINKS_MAX || (!self.extension_points.is_empty() && self.effective_kind() != AppKind::App) {
            return Err(MiniError::invalid(format!("Only apps may offer up to {LINKS_MAX} extension points")));
        }
        let mut ids = HashSet::new();
        for p in &self.extension_points {
            if !link_id_ok(&p.id)
                || !ids.insert(&p.id)
                || !title_ok(&p.title)
                || semver::Version::parse(&p.version).is_err()
                || !SLOTS.contains(&p.ui.slot.as_str())
                || p.ui.mode != "data"
                || p.multiplicity.as_deref().is_some_and(|m| m != "many")
                || p.contribution.as_ref().is_some_and(|s| s["type"] != "object" || !valid_schema(s))
                || !(1..=LINKS_MAX).contains(&p.calls.len())
            {
                return Err(MiniError::invalid(format!("Invalid or duplicate data extension point {}", p.id)));
            }
            let mut calls = HashSet::new();
            for c in &p.calls {
                if !name_ok(&c.id)
                    || !calls.insert(&c.id)
                    || c.timeout_ms.is_some_and(|ms| !(1..=MAX_TIMEOUT_MS).contains(&ms))
                    || c.input.iter().chain(&c.output).any(|s| !valid_schema(s))
                {
                    return Err(MiniError::invalid(format!("Invalid or duplicate call {} on {}", c.id, p.id)));
                }
            }
        }
        if let Some(raw) = &self.contributes {
            let map = raw
                .as_object()
                .filter(|m| (1..=LINKS_MAX).contains(&m.len()))
                .ok_or_else(|| MiniError::invalid("contributes must map extension points to contributions"))?;
            for key in map.keys() {
                self.contributions(key, None)?;
            }
        }
        Ok(())
    }

    fn contributions(&self, key: &str, point: Option<&ExtensionPoint>) -> MiniResult<Vec<Contribution>> {
        let Some(raw) = self.contributes.as_ref().and_then(|m| m.get(key)) else { return Ok(vec![]) };
        if self.effective_kind() != AppKind::Plugin
            || self.entry.worker.is_none()
            || self.extends.iter().filter(|e| e.point == key && e.app != self.id).count() != 1
        {
            return Err(MiniError::invalid(format!("contributes.{key} needs a plugin worker and one matching extends entry")));
        }
        let rows = raw
            .as_array()
            .filter(|a| (1..=LINKS_MAX).contains(&a.len()))
            .ok_or_else(|| MiniError::invalid(format!("contributes.{key} needs 1 to {LINKS_MAX} contributions")))?;
        let mut ids = HashSet::new();
        rows.iter()
            .map(|row| {
                let c: Contribution =
                    serde_json::from_value(row.clone()).map_err(|e| MiniError::invalid(format!("Invalid contribution to {key}: {e}")))?;
                if !name_ok(&c.id)
                    || !ids.insert(c.id.clone())
                    || !title_ok(&c.title)
                    || !(1..=LINKS_MAX).contains(&c.handlers.len())
                    || point.and_then(|p| p.contribution.as_ref()).is_some_and(|s| !accepts(s, row))
                {
                    return Err(MiniError::invalid(format!("Invalid or duplicate contribution {} to {key}", c.id)));
                }
                for (call, action) in &c.handlers {
                    if !name_ok(call)
                        || point.is_some_and(|p| !p.calls.iter().any(|c| c.id == *call))
                        || action.starts_with("mcp.")
                        || !self.action(action).is_some_and(|a| {
                            a.handler == Handler::Worker && a.side_effect == SideEffect::None && valid_schema(&a.input) && valid_schema(&a.output)
                        })
                    {
                        return Err(MiniError::invalid(format!(
                            "{key}.{call} must bind a declared call to the plugin's own read-only worker action with supported schemas"
                        )));
                    }
                }
                Ok(c)
            })
            .collect()
    }

    /// Pair against the actual host point version, independently of the host app
    /// release. Unavailable or incompatible points stay dormant across upgrades.
    pub fn contributions_for(&self, host: &str, point: &ExtensionPoint) -> MiniResult<Vec<Contribution>> {
        if self.extends.iter().any(|e| e.app == host && e.point == point.id && range_matches(&e.range, &point.version)) {
            self.contributions(&point.id, Some(point))
        } else {
            Ok(vec![])
        }
    }
}

fn name_schema() -> Value {
    json!({"type": "string", "pattern": "^[a-z][a-z0-9.-]*$", "maxLength": 64})
}

pub(crate) fn points_schema(pattern: &str) -> Value {
    json!({"type": "array", "maxItems": LINKS_MAX, "items": {
        "type": "object", "required": ["id","title","version","ui","calls"], "additionalProperties": false,
        "properties": {
            "id": {"type":"string", "pattern": pattern, "maxLength":64},
            "title": {"type":"string","minLength":1,"maxLength":120},
            "version": {"type":"string","description":"Semantic version of the point."},
            "multiplicity": {"const":"many"}, "contribution":{"type":"object"},
            "ui": {"type":"object","required":["slot","mode"],"additionalProperties":false,
                "properties":{"slot":{"enum":SLOTS},"mode":{"const":"data"}}},
            "calls": {"type":"array","minItems":1,"maxItems":LINKS_MAX,"items":{
                "type":"object","required":["id"],"additionalProperties":false,
                "properties":{"id":name_schema(),"timeoutMs":{"type":"integer","minimum":1,"maximum":MAX_TIMEOUT_MS},
                    "input":{"type":"object"},"output":{"type":"object"}}
            }}
        }
    }})
}

pub(crate) fn contributions_schema(pattern: &str) -> Value {
    json!({"type":"object","minProperties":1,"maxProperties":LINKS_MAX,"propertyNames":{"pattern":pattern,"maxLength":64},
        "additionalProperties":{"type":"array","minItems":1,"maxItems":LINKS_MAX,"items":{
            "type":"object","required":["id","title","handlers"],"additionalProperties":false,
            "properties":{"id":name_schema(),"title":{"type":"string","minLength":1,"maxLength":120},
                "handlers":{"type":"object","minProperties":1,"maxProperties":LINKS_MAX,"propertyNames":name_schema(),
                    "additionalProperties":{"type":"string"}}}
        }}
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host() -> Manifest {
        serde_json::from_value(json!({
            "schema":"mini.app/v1","id":"test.acme.editor","version":"7.0.0","name":"Editor","publisher":{"id":"acme","name":"Acme"},
            "entry":{"ui":"index.html"}, "views":[{"id":"editor","title":"Editor","slots":["pane"]}],
            "extensionPoints":[{"id":"editor.menu","version":"1.2.1","title":"Selection","ui":{"slot":"context-menu","mode":"data"},
                "calls":[{"id":"call","timeoutMs":900}]}]
        }))
        .unwrap()
    }

    fn plugin() -> Manifest {
        serde_json::from_value(json!({
            "schema":"mini.app/v1","id":"test.acme.quote","version":"0.1.0","name":"Quote","publisher":{"id":"acme","name":"Acme"},
            "releaseChannel":"labs", "entry":{"worker":"worker.js"},
            "extends":[{"app":"test.acme.editor","point":"editor.menu","range":"^1.0.0"}],
            "contributes":{"editor.menu":[{"id":"quote","title":"Quote text","handlers":{"call":"quote.format.v1"}}]},
            "actions":[{"id":"quote.format.v1","title":"Format","sideEffect":"none","handler":"worker"}]
        }))
        .unwrap()
    }

    #[test]
    fn pairing_binds_the_named_host_and_the_version_of_the_point() {
        let mut h = host();
        let p = plugin();
        h.validate().unwrap();
        p.validate().unwrap();
        let point = &mut h.extension_points[0];
        let rows = p.contributions_for(&h.id, point).unwrap();
        assert_eq!(rows[0].handlers["call"], "quote.format.v1");
        assert!(p.contributions_for("test.acme.other", point).unwrap().is_empty());
        point.version = "2.0.0".into();
        assert!(p.contributions_for(&h.id, point).unwrap().is_empty());
        point.version = "1.2.1".into();
        point.contribution = Some(json!({"type":"object","properties":{"id":{"type":"string","enum":["other"]}}}));
        assert!(p.contributions_for(&h.id, point).is_err());
        point.contribution = None;
        point.calls[0].id = "different".into();
        assert!(p.contributions_for(&h.id, point).is_err());
    }

    #[test]
    fn manifest_rejects_ambiguous_ids_unknown_modes_unbounded_calls_and_foreign_workers() {
        let mut h = host();
        h.extension_points.push(h.extension_points[0].clone());
        assert!(h.validate().is_err());
        h.extension_points.pop();
        h.extension_points[0].ui.mode = "frame".into();
        assert!(h.validate().is_err());
        h.extension_points[0].ui.mode = "data".into();
        for timeout in [0, MAX_TIMEOUT_MS + 1] {
            h.extension_points[0].calls[0].timeout_ms = Some(timeout);
            assert!(h.validate().is_err());
        }
        let mut p = plugin();
        p.actions[0].handler = Handler::Ui;
        assert!(p.validate().is_err());
        p.actions[0].handler = Handler::Worker;
        p.actions[0].side_effect = SideEffect::External;
        assert!(p.validate().is_err());
        p.actions[0].side_effect = SideEffect::None;
        p.release_channel = Some("preview".into());
        assert!(p.validate().is_err());
        p.release_channel = None;
        p.contributes.as_mut().unwrap()["editor.menu"][0]["handlers"]["call"] = json!("other.app.v1");
        assert!(p.validate().is_err());
        let mut p = plugin();
        let rows = p.contributes.as_mut().unwrap()["editor.menu"].as_array_mut().unwrap();
        rows.push(rows[0].clone());
        assert!(p.validate().is_err());
    }

    #[test]
    fn both_directions_enforce_declared_nested_shapes_and_reject_unknown_constraints() {
        let s = json!({"type":"object","required":["values"],"additionalProperties":false,
            "properties":{"values":{"type":"array","items":{"type":"string","maxLength":3}}}});
        assert!(valid_schema(&s));
        assert!(accepts(&s, &json!({"values":["abc","🌈"]})));
        for bad in [json!({}), json!({"values":["abcd"]}), json!({"values":[null]}), json!({"values":[],"extra":true})] {
            assert!(!accepts(&s, &bad));
        }
        let mut h = host();
        h.extension_points[0].calls[0].input = Some(json!({"type":"object","$ref":"external"}));
        assert!(h.validate().is_err());
    }
}
