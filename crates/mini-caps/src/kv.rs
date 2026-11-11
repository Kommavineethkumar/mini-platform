//! `storage.kv` — per app × workspace key-value storage over `HostEnv::kv_*`.
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};

pub const MAX_VALUE_BYTES: usize = 1024 * 1024;
const MAX_KEY_BYTES: usize = 512;

pub struct KvCap;

pub(crate) fn namespace(call: &CapCall) -> MiniResult<String> {
    let app = match (&call.app_id, &call.actor) {
        (Some(a), _) => a.clone(),
        (None, Actor::App { app_id }) | (None, Actor::Agent { app_id, .. }) => app_id.clone(),
        _ => {
            return Err(MiniError::invalid(
                "storage.kv needs an app to store data for",
            ))
        }
    };
    Ok(format!("app:{}:{}", app, call.context.workspace))
}

fn key_of(args: &Value) -> MiniResult<&str> {
    let k = arg_str(args, "key")?;
    if k.is_empty() || k.len() > MAX_KEY_BYTES {
        return Err(MiniError::invalid(format!(
            "`key` must be 1–{MAX_KEY_BYTES} bytes"
        )));
    }
    Ok(k)
}

impl Capability for KvCap {
    fn id(&self) -> &'static str {
        "storage.kv"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["get", "set", "delete", "list", "getGuarded", "setGuarded", "deleteGuarded", "listGuarded", "compareExchange"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "set" | "setGuarded" => SideEffect::Local,
            "delete" | "deleteGuarded" | "compareExchange" => SideEffect::Destructive,
            _ => SideEffect::None,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            if call.op.ends_with("Guarded") && call.args.get("expectedWorkspace").is_none() {
                return Err(MiniError::invalid("storage.kv requires expectedWorkspace"));
            }
            if let Some(expected) = call.args.get("expectedWorkspace") {
                if expected.as_str() != Some(call.context.workspace.as_str()) {
                    return Err(MiniError::invalid("storage.kv workspace changed; retry in the original workspace"));
                }
            }
            let ns = namespace(&call)?;
            let env = &call.env;
            match call.op.as_str() {
                "get" | "getGuarded" => {
                    let v = env.kv_get(&ns, key_of(&call.args)?)?;
                    json(json!({ "value": v.unwrap_or(Value::Null) }))
                }
                "set" | "setGuarded" => {
                    let key = key_of(&call.args)?;
                    let value = call.args.get("value").cloned().unwrap_or(Value::Null);
                    let size = serde_json::to_vec(&value)
                        .map(|v| v.len())
                        .unwrap_or(usize::MAX);
                    if size > MAX_VALUE_BYTES {
                        return Err(MiniError::invalid("value is larger than 1 MB")
                            .with_detail(json!({ "size": size })));
                    }
                    env.kv_set(&ns, key, &value)?;
                    json(json!({ "ok": true }))
                }
                "compareExchange" => {
                    // Wrappers distinguish a missing key from a stored JSON null.
                    let parse = |name: &str| -> MiniResult<Option<Value>> {
                        let wrapper = call.args.get(name).and_then(Value::as_object).ok_or_else(|| MiniError::invalid(format!("{name} must be an object")))?;
                        match wrapper.get("present").and_then(Value::as_bool) {
                            Some(false) if !wrapper.contains_key("value") => Ok(None),
                            Some(true) if wrapper.contains_key("value") => Ok(wrapper.get("value").cloned()),
                            _ => Err(MiniError::invalid(format!("invalid {name} wrapper"))),
                        }
                    };
                    let expected = parse("expected")?;
                    let value = parse("replacement")?;
                    for v in [expected.as_ref(), value.as_ref()].into_iter().flatten() {
                        if serde_json::to_vec(v).map(|b| b.len()).unwrap_or(usize::MAX) > MAX_VALUE_BYTES {
                            return Err(MiniError::invalid("value is larger than 1 MB"));
                        }
                    }
                    let swapped = env.kv_compare_exchange(&ns, key_of(&call.args)?, expected.as_ref(), value.as_ref())?;
                    json(json!({ "swapped": swapped }))
                }
                "delete" | "deleteGuarded" => {
                    env.kv_delete(&ns, key_of(&call.args)?)?;
                    json(json!({ "ok": true }))
                }
                "list" | "listGuarded" => {
                    let prefix = opt_str(&call.args, "prefix").unwrap_or("");
                    let mut keys = env.kv_list(&ns, prefix)?;
                    keys.sort();
                    json(json!({ "keys": keys }))
                }
                other => Err(unknown_op("storage.kv", other)),
            }
        })
    }
}
