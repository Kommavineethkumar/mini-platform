//! `storage.kv` — per app × workspace key-value storage over `HostEnv::kv_*`.
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};

pub const MAX_VALUE_BYTES: usize = 1024 * 1024;
const MAX_KEY_BYTES: usize = 512;
const MAX_BATCH_KEYS: usize = 500;
const MAX_BATCH_BYTES: usize = 4 * 1024 * 1024;

/// Counts serialized JSON byte length without allocating a buffer.
struct LenWriter(usize);
impl std::io::Write for LenWriter {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0 += buf.len();
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn json_byte_len(v: &Value) -> usize {
    let mut w = LenWriter(0);
    if serde_json::to_writer(&mut w, v).is_ok() { w.0 } else { usize::MAX }
}

pub struct KvCap;

fn app_id_of<'a>(app_id: &'a Option<String>, actor: &'a Actor) -> MiniResult<&'a str> {
    match (app_id, actor) {
        (Some(a), _) => Ok(a),
        (None, Actor::App { app_id }) | (None, Actor::Agent { app_id, .. }) => Ok(app_id),
        _ => Err(MiniError::invalid(
            "storage.kv needs an app to store data for",
        )),
    }
}

pub(crate) fn namespace(call: &CapCall) -> MiniResult<String> {
    Ok(format!("app:{}:{}", app_id_of(&call.app_id, &call.actor)?, call.context.workspace))
}

fn key_of(args: &Value) -> MiniResult<&str> {
    validate_key(arg_str(args, "key")?)
}

fn validate_key(k: &str) -> MiniResult<&str> {
    if k.is_empty() || k.len() > MAX_KEY_BYTES {
        return Err(MiniError::invalid(format!(
            "`key` must be 1–{MAX_KEY_BYTES} bytes"
        )));
    }
    Ok(k)
}

/// An absent key and a stored JSON null have different expectations.
fn exchange_value<'a>(wrapper: Option<&'a Value>, name: &str) -> MiniResult<Option<&'a Value>> {
    let obj = wrapper.and_then(Value::as_object).ok_or_else(|| MiniError::invalid(format!("{name} must be an object")))?;
    match (obj.get("present").and_then(Value::as_bool), obj.get("value")) {
        (Some(false), None) => Ok(None),
        (Some(true), Some(value)) => Ok(Some(value)),
        _ => Err(MiniError::invalid(format!("invalid {name} wrapper"))),
    }
}

struct ConditionalBatch {
    checks: Vec<(String, Option<Value>)>,
    entries: Vec<(String, String)>,
    delete_keys: Vec<String>,
}

fn exchange_value_take(v: Option<&mut Value>, name: &str) -> MiniResult<Option<Value>> {
    match v {
        Some(Value::Object(m)) => match (m.get("present").and_then(Value::as_bool), m.contains_key("value")) {
            (Some(false), false) => Ok(None),
            (Some(true), true) => Ok(m.remove("value")),
            _ => Err(MiniError::invalid(format!("invalid {name} wrapper"))),
        },
        _ => Err(MiniError::invalid(format!("invalid {name} wrapper"))),
    }
}

fn conditional_batch(args: &mut Value) -> MiniResult<ConditionalBatch> {
    let obj = args.as_object_mut().ok_or_else(|| MiniError::invalid("`checks` must be an object"))?;
    let checks_len = obj.get("checks").and_then(Value::as_object).ok_or_else(|| MiniError::invalid("`checks` must be an object"))?.len();
    let entries_len = obj.get("entries").map(|v| v.as_object().ok_or_else(|| MiniError::invalid("`entries` must be an object")).map(serde_json::Map::len)).transpose()?.unwrap_or(0);
    let deletes_len = obj.get("deleteKeys").map(|v| v.as_array().ok_or_else(|| MiniError::invalid("`deleteKeys` must be an array")).map(Vec::len)).transpose()?.unwrap_or(0);
    if checks_len + entries_len + deletes_len > MAX_BATCH_KEYS {
        return Err(MiniError::invalid("a conditional batch may name at most 500 keys"));
    }
    let mut approx_bytes = 64usize;
    let mut batch = ConditionalBatch {
        checks: Vec::with_capacity(checks_len),
        entries: Vec::with_capacity(entries_len),
        delete_keys: Vec::with_capacity(deletes_len),
    };
    if let Some(Value::Object(checks)) = obj.get_mut("checks") {
        for (key, wrapper) in checks.iter_mut() {
            validate_key(key)?;
            let expected = exchange_value_take(Some(wrapper), "check")?;
            let val_len = expected.as_ref().map_or(4, json_byte_len);
            if val_len > MAX_VALUE_BYTES {
                return Err(MiniError::invalid("value is larger than 1 MB"));
            }
            approx_bytes = approx_bytes.saturating_add(key.len() + val_len + 32);
            batch.checks.push((key.clone(), expected));
        }
    }
    if let Some(Value::Object(entries)) = obj.get("entries") {
        for (key, value) in entries {
            validate_key(key)?;
            let raw = serde_json::to_string(value).map_err(|e| MiniError::invalid(format!("cannot serialize value: {e}")))?;
            if raw.len() > MAX_VALUE_BYTES {
                return Err(MiniError::invalid("value is larger than 1 MB"));
            }
            approx_bytes = approx_bytes.saturating_add(key.len() + raw.len() + 8);
            batch.entries.push((key.clone(), raw));
        }
    }
    if let Some(Value::Array(delete_keys)) = obj.get("deleteKeys") {
        for value in delete_keys {
            let key = value.as_str().ok_or_else(|| MiniError::invalid("each delete key must be a string"))?;
            validate_key(key)?;
            approx_bytes = approx_bytes.saturating_add(key.len() + 4);
            batch.delete_keys.push(key.to_owned());
        }
    }
    if approx_bytes > MAX_BATCH_BYTES {
        return Err(MiniError::invalid("a conditional batch may be at most 4 MiB"));
    }
    Ok(batch)
}

impl Capability for KvCap {
    fn id(&self) -> &'static str {
        "storage.kv"
    }
    fn ops(&self) -> &'static [&'static str] {
        &[
            "get",
            "set",
            "delete",
            "list",
            "getMany",
            "getPrefix",
            "setMany",
            "deleteMany",
            "getGuarded",
            "setGuarded",
            "deleteGuarded",
            "listGuarded",
            "compareExchange",
            "compareExchangeMany",
        ]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "set" | "setGuarded" | "setMany" => SideEffect::Local,
            "delete" | "deleteGuarded" | "deleteMany" | "compareExchange" | "compareExchangeMany" => SideEffect::Destructive,
            _ => SideEffect::None,
        }
    }
    fn call(&self, mut call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        // Validate workspace guard synchronously before any cache probe or thread-pool hop.
        if call.op.ends_with("Guarded") && call.args.get("expectedWorkspace").is_none() {
            return Box::pin(std::future::ready(Err(MiniError::invalid(
                "storage.kv requires expectedWorkspace",
            ))));
        }
        if let Some(expected) = call.args.get("expectedWorkspace") {
            if expected.as_str() != Some(call.context.workspace.as_str()) {
                return Box::pin(std::future::ready(Err(MiniError::invalid(
                    "storage.kv workspace changed; retry in the original workspace",
                ))));
            }
        }
        // Non-blocking fast path for warm cache hits (`get`, `getGuarded`, `getMany`): answers directly
        // on the caller thread without a `tokio::task::spawn_blocking` thread-pool hop.
        match call.op.as_str() {
            "get" | "getGuarded" => {
                if let (Ok(ns), Ok(key)) = (namespace(&call), key_of(&call.args)) {
                    if let Some(hit) = call.env.try_kv_get_cached(&ns, key) {
                        return Box::pin(std::future::ready(json(json!({
                            "value": hit.unwrap_or(Value::Null)
                        }))));
                    }
                }
            }
            "getMany" => {
                if let (Ok(ns), Some(arr)) = (
                    namespace(&call),
                    call.args.get("keys").and_then(Value::as_array),
                ) {
                    if arr.len() <= MAX_BATCH_KEYS {
                        let mut key_refs: Vec<&str> = Vec::with_capacity(arr.len());
                        let mut valid = true;
                        for item in arr {
                            match item.as_str() {
                                Some(k) if !k.is_empty() && k.len() <= MAX_KEY_BYTES => {
                                    key_refs.push(k);
                                }
                                _ => {
                                    valid = false;
                                    break;
                                }
                            }
                        }
                        if valid {
                            if let Some(values) = call.env.try_kv_get_many_cached(&ns, &key_refs) {
                                let mut out = serde_json::Map::with_capacity(1);
                                out.insert("values".to_string(), Value::Object(values));
                                return Box::pin(std::future::ready(json(Value::Object(out))));
                            }
                        }
                    }
                }
            }
            _ => {}
        }
        // Cache miss or mutating/scanning op: run synchronous SQLite call off the async threads.
        Box::pin(blocking(move || {
            let ns = namespace(&call)?;
            let env = &call.env;
            let app = app_id_of(&call.app_id, &call.actor)?;
            let workspace = call.context.workspace.as_str();
            let changed = |key: &str| env.emit(Event::new("storage.changed", json!({
                "workspace": workspace, "key": key,
            })).for_app(app));
            let keys_of = |args: &Value| -> MiniResult<Vec<String>> {
                let arr = args
                    .get("keys")
                    .and_then(Value::as_array)
                    .ok_or_else(|| MiniError::invalid("`keys` must be an array"))?;
                if arr.len() > 500 {
                    return Err(MiniError::invalid("`keys` may contain at most 500 items"));
                }
                let mut keys = Vec::with_capacity(arr.len());
                for item in arr {
                    let k = item.as_str().ok_or_else(|| MiniError::invalid("each key must be a string"))?;
                    if k.is_empty() || k.len() > MAX_KEY_BYTES {
                        return Err(MiniError::invalid(format!("`key` must be 1–{MAX_KEY_BYTES} bytes")));
                    }
                    keys.push(k.to_string());
                }
                Ok(keys)
            };
            let serialize_val = |v: &Value| -> MiniResult<String> {
                let raw = serde_json::to_string(v)
                    .map_err(|e| MiniError::invalid(format!("cannot serialize value: {e}")))?;
                if raw.len() > MAX_VALUE_BYTES {
                    return Err(MiniError::invalid("value is larger than 1 MB")
                        .with_detail(json!({ "size": raw.len() })));
                }
                Ok(raw)
            };
            match call.op.as_str() {
                "get" | "getGuarded" => {
                    let v = env.kv_get(&ns, key_of(&call.args)?)?;
                    json(json!({ "value": v.unwrap_or(Value::Null) }))
                }
                "getMany" => {
                    let keys = keys_of(&call.args)?;
                    let map = env.kv_get_many(&ns, &keys)?;
                    let mut values = serde_json::Map::with_capacity(map.len());
                    for (k, v) in map {
                        values.insert(k, v);
                    }
                    json(json!({ "values": values }))
                }
                "getPrefix" => {
                    let prefix = opt_str(&call.args, "prefix").unwrap_or("");
                    let limit = call.args.get("limit").and_then(Value::as_u64).unwrap_or(500).clamp(1, 2000) as usize;
                    let rows = env.kv_get_prefix_limited(&ns, prefix, limit)?;
                    let entries: Vec<Value> = rows.into_iter().map(|(k, v)| json!({ "key": k, "value": v })).collect();
                    json(json!({ "entries": entries }))
                }
                "set" | "setGuarded" => {
                    let key = key_of(&call.args)?;
                    let raw = serialize_val(call.args.get("value").unwrap_or(&Value::Null))?;
                    env.kv_set_raw_json(&ns, key, &raw)?;
                    changed(key);
                    json(json!({ "ok": true }))
                }
                "setMany" => {
                    let obj = call.args.get("entries").and_then(Value::as_object).ok_or_else(|| MiniError::invalid("`entries` must be an object"))?;
                    if obj.len() > 500 {
                        return Err(MiniError::invalid("`entries` may contain at most 500 items"));
                    }
                    let mut pairs = Vec::with_capacity(obj.len());
                    for (k, v) in obj {
                        if k.is_empty() || k.len() > MAX_KEY_BYTES {
                            return Err(MiniError::invalid(format!("`key` must be 1–{MAX_KEY_BYTES} bytes")));
                        }
                        pairs.push((k.clone(), serialize_val(v)?));
                    }
                    env.kv_set_many_raw(&ns, &pairs)?;
                    for (k, _) in &pairs {
                        changed(k);
                    }
                    json(json!({ "ok": true, "count": pairs.len() }))
                }
                "deleteMany" => {
                    let keys = keys_of(&call.args)?;
                    let deleted = env.kv_delete_many(&ns, &keys)?;
                    for k in &keys {
                        changed(k);
                    }
                    json(json!({ "ok": true, "deleted": deleted }))
                }
                "compareExchange" => {
                    let expected = exchange_value(call.args.get("expected"), "expected")?;
                    let value = exchange_value(call.args.get("replacement"), "replacement")?;
                    for v in [expected, value].into_iter().flatten() {
                        if json_byte_len(v) > MAX_VALUE_BYTES {
                            return Err(MiniError::invalid("value is larger than 1 MB"));
                        }
                    }
                    let key = key_of(&call.args)?;
                    let swapped = env.kv_compare_exchange(&ns, key, expected, value)?;
                    if swapped { changed(key); }
                    json(json!({ "swapped": swapped }))
                }
                "compareExchangeMany" => {
                    let batch = conditional_batch(&mut call.args)?;
                    let swapped = env.kv_compare_exchange_many(&ns, &batch.checks, &batch.entries, &batch.delete_keys)?;
                    if swapped {
                        for key in batch.entries.iter().map(|(key, _)| key).chain(&batch.delete_keys) {
                            changed(key);
                        }
                    }
                    json(json!({ "swapped": swapped }))
                }
                "delete" | "deleteGuarded" => {
                    let key = key_of(&call.args)?;
                    env.kv_delete(&ns, key)?;
                    changed(key);
                    json(json!({ "ok": true }))
                }
                "list" | "listGuarded" => {
                    let prefix = opt_str(&call.args, "prefix").unwrap_or("");
                    let mut keys = env.kv_list(&ns, prefix)?;
                    if !keys.windows(2).all(|w| w[0] <= w[1]) {
                        keys.sort();
                    }
                    json(json!({ "keys": keys }))
                }
                other => Err(unknown_op("storage.kv", other)),
            }
        }))
    }
}

#[cfg(test)]
mod conditional_tests {
    use super::*;

    #[test]
    fn conditional_batch_preserves_absence_and_null() {
        let mut raw = json!({
            "checks": {"missing": {"present": false}, "null": {"present": true, "value": null}},
            "entries": {"null": 3},
            "deleteKeys": ["old"]
        });
        let batch = conditional_batch(&mut raw).unwrap();
        assert!(batch.checks.contains(&("missing".into(), None)));
        assert!(batch.checks.contains(&("null".into(), Some(Value::Null))));
        assert_eq!(batch.entries, [("null".into(), "3".into())]);
        assert_eq!(batch.delete_keys, ["old"]);
    }

    #[test]
    fn conditional_batch_rejects_invalid_or_oversized_input() {
        for mut args in [
            json!({"checks":{"a":{"present":false,"value":null}}}),
            json!({"checks":{"a":{"present":true}}}),
            json!({"checks":{},"entries":[]}),
            json!({"checks":{},"deleteKeys":vec!["key"; MAX_BATCH_KEYS + 1]}),
            json!({"checks":{},"entries":{"key": "x".repeat(MAX_VALUE_BYTES)}}),
        ] {
            assert!(matches!(conditional_batch(&mut args), Err(e) if e.code == ErrorCode::InvalidInput));
        }
    }
}
