//! The two ways to speak to an MCP server (<https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning>). Pure.
//!
//! * **Modern** (`2026-07-28` and later): no opening handshake. Every request says its version, who asks and what Mini can do in
//!   `_meta`, and over HTTP repeats some of that in headers.
//! * **Older** (`2025-11-25` and before): `initialize` first, then requests; over HTTP perhaps a session id.
//!
//! `server/discover` finds out which one a server speaks; anything but a modern answer means an older server.
use serde_json::{json, Value};

pub const MODERN: &str = "2026-07-28";
/// The older versions Mini speaks, newest first. The first is the one it asks for.
pub const OLDER: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const HEADER_MISMATCH: i64 = -32020;
const MISSING_CAPABILITY: i64 = -32021;
const UNSUPPORTED_VERSION: i64 = -32022;

/// What `server/discover` came to.
#[derive(Debug, PartialEq)]
pub enum Era {
    Modern,
    Older,
    /// It is modern, and there is no version both speak: what it does speak.
    Neither(String),
}

fn pick(supported: &Value) -> Era {
    let names: Vec<&str> = supported.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    if names.contains(&MODERN) {
        Era::Modern
    } else if names.iter().any(|n| OLDER.contains(n)) {
        Era::Older
    } else {
        Era::Neither(names.iter().take(5).map(|n| n.chars().take(20).collect::<String>()).collect::<Vec<_>>().join(", "))
    }
}

/// The era a `server/discover` result tells.
pub fn era_of_result(r: &Value) -> Era {
    if r["supportedVersions"].is_array() { pick(&r["supportedVersions"]) } else { Era::Older }
}

/// The era a JSON-RPC error to it tells: `None` for a modern server that refuses for another reason.
pub fn era_of_error(code: Option<i64>, data: &Value) -> Option<Era> {
    match code {
        Some(UNSUPPORTED_VERSION) => Some(pick(&data["supported"])),
        Some(HEADER_MISMATCH | MISSING_CAPABILITY) => None,
        _ => Some(Era::Older),
    }
}

/// `params` with what a modern request must carry.
pub fn with_meta(params: Value) -> Value {
    let mut p = if params.is_object() { params } else { json!({}) };
    p["_meta"] = json!({
        "io.modelcontextprotocol/protocolVersion": MODERN,
        "io.modelcontextprotocol/clientInfo": { "name": "mini", "version": env!("CARGO_PKG_VERSION") },
        "io.modelcontextprotocol/clientCapabilities": {},
    });
    p
}

/// Whether a result is one Mini can use: `Err` with the reason in words when it is not. Older servers leave the type out.
pub fn finished(r: &Value) -> Result<(), &'static str> {
    match r.get("resultType").map(|t| t.as_str().unwrap_or_default()) {
        None | Some("complete") => Ok(()),
        Some("input_required") => Err("needs an answer from you that Mini cannot pass on yet. Do this step in the service itself."),
        Some(_) => Err("answered in a way Mini does not know."),
    }
}

/// A value as a header may carry it.
fn header_value(s: &str) -> String {
    let plain = s.bytes().all(|b| matches!(b, 0x20..=0x7e | 0x09)) && s.trim() == s && !(s.starts_with("=?base64?") && s.ends_with("?="));
    if plain {
        return s.to_string();
    }
    use base64::Engine;
    format!("=?base64?{}?=", base64::engine::general_purpose::STANDARD.encode(s))
}

/// The headers of one modern request over HTTP. `schema` is the called tool's own input description, as listed.
pub fn headers(method: &str, params: &Value, schema: Option<&Value>) -> Vec<(String, String)> {
    let mut out = vec![("MCP-Protocol-Version".to_string(), MODERN.to_string()), ("Mcp-Method".to_string(), header_value(method))];
    if method == "tools/call" {
        out.push(("Mcp-Name".into(), header_value(params["name"].as_str().unwrap_or_default())));
        for (name, path) in schema.and_then(|s| mirrored(s).ok()).unwrap_or_default() {
            let value = path.iter().fold(&params["arguments"], |v, k| &v[k.as_str()]);
            let text = match value {
                Value::String(s) => s.clone(),
                Value::Bool(b) => b.to_string(),
                Value::Number(n) if n.is_i64() || n.is_u64() => n.to_string(),
                Value::Number(n) if n.as_f64().is_some_and(|f| f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0) => format!("{:.0}", n.as_f64().unwrap_or_default()),
                _ => continue,
            };
            out.push((format!("Mcp-Param-{name}"), header_value(&text)));
        }
    }
    out
}

/// The inputs of a tool that go into headers too (`x-mcp-header`), as (name, where in the input). `Err` for a tool that breaks
/// the rules for them: such a tool must not be offered.
pub fn mirrored(schema: &Value) -> Result<Vec<(String, Vec<String>)>, ()> {
    let mut out: Vec<(String, Vec<String>)> = Vec::new();
    let mut path = Vec::new();
    walk(schema, true, &mut path, &mut out, 0)?;
    let mut names: Vec<String> = out.iter().map(|(n, _)| n.to_ascii_lowercase()).collect();
    names.sort();
    names.dedup();
    if names.len() == out.len() { Ok(out) } else { Err(()) }
}

/// `open`: reached from the top through `properties` alone.
fn walk(v: &Value, open: bool, path: &mut Vec<String>, out: &mut Vec<(String, Vec<String>)>, depth: usize) -> Result<(), ()> {
    if depth > 64 {
        return Err(());
    }
    match v {
        Value::Array(a) => a.iter().try_for_each(|x| walk(x, false, path, out, depth + 1)),
        Value::Object(m) => {
            if let Some(h) = m.get("x-mcp-header") {
                let name = h.as_str().filter(|n| !n.is_empty() && n.len() <= 100 && n.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))).ok_or(())?;
                if !open || path.is_empty() || !matches!(m.get("type").and_then(Value::as_str), Some("string" | "integer" | "boolean")) {
                    return Err(());
                }
                out.push((name.to_string(), path.clone()));
            }
            for (k, x) in m {
                if let ("properties", Some(props)) = (k.as_str(), x.as_object()) {
                    for (name, p) in props {
                        path.push(name.clone());
                        walk(p, open, path, out, depth + 1)?;
                        path.pop();
                    }
                } else if !matches!(k.as_str(), "x-mcp-header" | "const" | "default" | "enum" | "examples") {
                    walk(x, false, path, out, depth + 1)?;
                }
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_servers_era_follows_what_it_answers() {
        assert_eq!(era_of_result(&json!({ "supportedVersions": ["2026-07-28", "2025-11-25"] })), Era::Modern);
        assert_eq!(era_of_result(&json!({ "supportedVersions": ["2025-11-25"] })), Era::Older);
        assert_eq!(era_of_result(&json!({ "supportedVersions": ["2030-01-01"] })), Era::Neither("2030-01-01".into()));
        assert_eq!(era_of_result(&json!({})), Era::Older, "an answer that is none");
        for code in [Some(-32601), Some(-32602), Some(-32000), None] {
            assert_eq!(era_of_error(code, &Value::Null), Some(Era::Older), "{code:?}");
        }
        assert_eq!(era_of_error(Some(-32022), &json!({ "supported": ["2025-06-18"] })), Some(Era::Older));
        assert_eq!(era_of_error(Some(-32022), &json!({ "supported": ["2031-01-01"] })), Some(Era::Neither("2031-01-01".into())));
        assert_eq!(era_of_error(Some(-32021), &Value::Null), None);
    }

    #[test]
    fn headers_say_what_the_body_says() {
        let schema = json!({ "type": "object", "properties": {
            "region": { "type": "string", "x-mcp-header": "Region" },
            "opts": { "type": "object", "properties": { "n": { "type": "integer", "x-mcp-header": "N" }, "dry": { "type": "boolean", "x-mcp-header": "Dry" } } },
            "query": { "type": "string" } } });
        let h = headers("tools/call", &json!({ "name": "run", "arguments": { "region": "Hello, 世界", "opts": { "n": 42.0 }, "query": "x" } }), Some(&schema));
        let get = |k: &str| h.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
        assert_eq!((get("Mcp-Method"), get("Mcp-Name"), get("MCP-Protocol-Version")), (Some("tools/call"), Some("run"), Some("2026-07-28")));
        assert_eq!((get("Mcp-Param-Region"), get("Mcp-Param-N"), get("Mcp-Param-Dry")), (Some("=?base64?SGVsbG8sIOS4lueVjA==?="), Some("42"), None));
        assert!(headers("tools/list", &json!({}), None).len() == 2);
        // Examples from the protocol's own table.
        assert_eq!(header_value("us-west1"), "us-west1");
        assert_eq!(header_value(" padded "), "=?base64?IHBhZGRlZCA=?=");
        assert_eq!(header_value("line1\nline2"), "=?base64?bGluZTEKbGluZTI=?=");
        assert_eq!(header_value("=?base64?literal?="), "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=");
    }

    #[test]
    fn a_tool_that_breaks_the_header_rules_is_refused() {
        let one = |p: Value| json!({ "type": "object", "properties": p });
        assert!(mirrored(&one(json!({ "a": { "type": "string" } }))).unwrap().is_empty());
        for bad in [
            one(json!({ "a": { "type": "string", "x-mcp-header": "" } })),
            one(json!({ "a": { "type": "string", "x-mcp-header": "A\r\nB: c" } })),
            one(json!({ "a": { "type": "number", "x-mcp-header": "A" } })),
            one(json!({ "a": { "type": "string", "x-mcp-header": "A" }, "b": { "type": "string", "x-mcp-header": "a" } })),
            one(json!({ "a": { "type": "array", "items": { "type": "string", "x-mcp-header": "A" } } })),
            json!({ "type": "object", "anyOf": [one(json!({ "a": { "type": "string", "x-mcp-header": "A" } }))] }),
        ] {
            assert!(mirrored(&bad).is_err(), "{bad}");
        }
        // A property may be called that itself.
        assert!(mirrored(&one(json!({ "x-mcp-header": { "type": "string" } }))).unwrap().is_empty());
    }

    #[test]
    fn a_result_that_is_not_finished_is_no_answer() {
        assert!(finished(&json!({ "content": [] })).is_ok() && finished(&json!({ "resultType": "complete" })).is_ok());
        assert!(finished(&json!({ "resultType": "input_required" })).is_err() && finished(&json!({ "resultType": "task" })).is_err());
    }
}
