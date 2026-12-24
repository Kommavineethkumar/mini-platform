//! What a server's settings come to before it runs (CONTRACT § 3.10): keys written in them go to the Vault, and a program that is
//! held in may open the places its own command names. `mcp_client.rs` uses both.
use crate::state::HostState;
use mini_caps::Opens;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

/// Names whose values are taken for secrets.
pub fn looks_secret(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    ["key", "token", "secret", "pass", "auth", "cookie", "cred", "bearer"].iter().any(|w| n.contains(w))
}

pub fn is_reference(v: &str) -> bool {
    v.starts_with("vault:") || v.contains("${vault:")
}

/// Values that are keys by their look, whatever they are called.
fn is_key(v: &str) -> bool {
    const STARTS: &[&str] = &["sk-", "sk_live_", "sk_test_", "ghp_", "gho_", "ghs_", "github_pat_", "glpat-", "xoxb-", "xoxp-", "xapp-", "figd_", "lin_api_", "ntn_", "AKIA", "AIza", "eyJ"];
    v.len() >= 16 && !v.contains(char::is_whitespace) && STARTS.iter().any(|s| v.starts_with(s))
}

fn secret(name: &str, v: &str) -> bool {
    !is_reference(v) && (is_key(v) || (looks_secret(name) && v.len() >= 8 && !v.contains(['/', '\\'])) || (looks_secret(name) && v.len() >= 24))
}

/// `Bearer abc` keeps its first word.
fn scheme(v: &str) -> (&str, &str) {
    match v.split_once(' ') {
        Some((s, rest)) if ["bearer", "basic", "token"].contains(&s.to_ascii_lowercase().as_str()) => (&v[..s.len() + 1], rest.trim()),
        _ => ("", v),
    }
}

/// Move every key written out in a server's entry to the Vault and leave a reference in its place, so `mcp.json` holds none.
/// `before`: the entry as it was; a key it already held stays if the Vault is closed, so nothing else fails over it.
pub fn keep_keys(state: &HostState, server: &str, entry: &mut Map<String, Value>, before: Option<&Map<String, Value>>) -> MiniResult<usize> {
    keep_keys_with(server, entry, before, &mut |name, key| {
        let item = state.vault()?.create(json!({ "kind": "api_key", "provider": server, "name": name, "key": key }))?;
        item["id"].as_str().map(String::from).ok_or_else(|| MiniError::internal("the Vault gave no id"))
    })
}

fn keep_keys_with(server: &str, entry: &mut Map<String, Value>, before: Option<&Map<String, Value>>, save: &mut dyn FnMut(String, &str) -> MiniResult<String>) -> MiniResult<usize> {
    let mut moved = 0;
    let mut put = |what: &str, key: &str, old: bool| -> MiniResult<Option<String>> {
        match save(format!("{server}: {what}"), key) {
            Ok(id) => {
                moved += 1;
                Ok(Some(format!("${{vault:{id}}}")))
            }
            Err(_) if old => Ok(None),
            Err(e) if e.code == ErrorCode::Forbidden => Err(MiniError::new(ErrorCode::Conflict, "Unlock your Vault first. Mini keeps the key for this there, and never in a file.").with_detail(json!({ "reason": "vault_locked" }))),
            Err(e) => Err(e),
        }
    };
    let had = |field: &str, v: &Value| before.is_some_and(|b| b.get(field).is_some_and(|o| match o { Value::Object(m) => m.values().any(|x| x == v), Value::Array(a) => a.contains(v), x => x == v }));
    for field in ["env", "headers"] {
        let Some(m) = entry.get_mut(field).and_then(Value::as_object_mut) else { continue };
        for (k, v) in m.iter_mut() {
            let Some(text) = v.as_str().map(String::from) else { continue };
            let (word, key) = scheme(&text);
            if secret(k, key) {
                if let Some(r) = put(k, key, had(field, v))? {
                    // A value that is the reference alone reads the same either way; the short form is the one people know.
                    *v = json!(if word.is_empty() { r.trim_start_matches("${").trim_end_matches('}').to_string() } else { format!("{word}{r}") });
                }
            }
        }
    }
    if let Some(args) = entry.get_mut("args").and_then(Value::as_array_mut) {
        for i in 0..args.len() {
            let Some(text) = args[i].as_str().map(String::from) else { continue };
            let after = i.checked_sub(1).and_then(|p| args[p].as_str()).filter(|p| p.starts_with('-') && !p.contains('=')).map(|p| p.trim_start_matches('-').to_string());
            let old = had("args", &args[i]);
            if let Some((name, v)) = text.split_once('=').filter(|(n, _)| !n.contains(char::is_whitespace)) {
                if secret(name, v) {
                    if let Some(r) = put(name.trim_start_matches('-'), v, old)? {
                        args[i] = json!(format!("{name}={r}"));
                    }
                }
            } else if !text.starts_with('-') && (is_key(&text) || after.as_deref().is_some_and(|n| secret(n, &text))) {
                if let Some(r) = put(after.as_deref().unwrap_or("key"), &text, old)? {
                    args[i] = json!(r);
                }
            }
        }
    }
    if let Some(url) = entry.get("url").and_then(Value::as_str).map(String::from) {
        let old = had("url", &json!(url));
        if let Some((base, query)) = url.split_once('?') {
            let mut parts = Vec::new();
            for p in query.split('&') {
                parts.push(match p.split_once('=') {
                    Some((name, v)) if secret(name, v) => put(name, v, old)?.map_or_else(|| p.to_string(), |r| format!("{name}={r}")),
                    _ => p.to_string(),
                });
            }
            entry.insert("url".into(), json!(format!("{base}?{}", parts.join("&"))));
        }
    }
    Ok(moved)
}

const SCRIPTS: &[&str] = &["js", "mjs", "cjs", "ts", "mts", "py", "rb", "php", "pl", "lua", "sh", "jar", "dll", "wasm"];
const PROJECT: &[&str] = &["package.json", "pyproject.toml", "requirements.txt", "Gemfile", "composer.json"];

/// What a held program may open beyond its own folder: the folder it is told to work in and the folders and files its command
/// names, to change, and the code it is, to read. The person sees these places before they agree.
pub fn opens(program: &Path, args: &[String], cwd: Option<&Path>, profile: &Path) -> Opens {
    let mut o = Opens::default();
    let add = |to: &mut Vec<PathBuf>, p: PathBuf| if !to.contains(&p) { to.push(p) };
    let fine = |p: &Path| mini_caps::too_much(p, profile).is_none();
    if let Some(d) = cwd.and_then(|c| c.canonicalize().ok()) {
        add(&mut o.change, d);
    }
    // The program itself, and what lies beside it.
    if let Ok(p) = program.canonicalize() {
        match p.parent().filter(|d| fine(d)) {
            Some(d) => add(&mut o.read, d.to_path_buf()),
            None => add(&mut o.read, p),
        }
    }
    for a in args.iter().filter(|a| !is_reference(a)) {
        let named = a.split_once('=').map_or(a.as_str(), |(_, v)| v);
        let p = [a.as_str(), named].into_iter().map(Path::new).find(|p| p.is_absolute() && p.exists());
        let Some(p) = p.and_then(|p| p.canonicalize().ok()) else { continue };
        if p.is_dir() {
            add(&mut o.change, p);
        } else if p.extension().and_then(|e| e.to_str()).is_some_and(|e| SCRIPTS.contains(&e.to_ascii_lowercase().as_str())) {
            // A script needs the rest of its project: the nearest folder above it that is one, else the folder it is in.
            let top = p.ancestors().skip(1).take(4).find(|d| PROJECT.iter().any(|n| d.join(n).is_file())).or_else(|| p.parent()).filter(|d| fine(d)).map(Path::to_path_buf);
            add(&mut o.read, top.unwrap_or(p));
        } else {
            add(&mut o.change, p);
        }
    }
    let change = o.change.clone();
    o.read.retain(|p| !change.contains(p));
    o
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keep(entry: Value, open: bool, before: Option<Value>) -> (MiniResult<usize>, Value, Vec<(String, String)>) {
        let mut m = entry.as_object().unwrap().clone();
        let mut kept = Vec::new();
        let r = keep_keys_with("linear", &mut m, before.as_ref().and_then(Value::as_object), &mut |name, key| {
            if !open {
                return Err(MiniError::forbidden("the vault is locked"));
            }
            kept.push((name, key.to_string()));
            Ok(format!("vi_{}", kept.len()))
        });
        (r, Value::Object(m), kept)
    }

    #[test]
    fn a_key_written_out_goes_to_the_vault_wherever_it_stands() {
        let (n, e, kept) = keep(json!({
            "command": "npx", "args": ["-y", "server", "--api-key", "abcd1234efgh", "--token=zyxw9876vuts", "ghp_0123456789abcdefghij", "--depth=12345678"],
            "env": { "API_KEY": "secret-value-1", "LOG_LEVEL": "information", "MAX_TOKENS": "4096", "KEY_FILE": "/home/ann/key.pem", "DONE": "vault:vi_9" },
        }), true, None);
        assert_eq!(n.unwrap(), 4);
        assert_eq!(e["args"], json!(["-y", "server", "--api-key", "${vault:vi_2}", "--token=${vault:vi_3}", "${vault:vi_4}", "--depth=12345678"]));
        assert_eq!(e["env"], json!({ "API_KEY": "vault:vi_1", "LOG_LEVEL": "information", "MAX_TOKENS": "4096", "KEY_FILE": "/home/ann/key.pem", "DONE": "vault:vi_9" }));
        assert_eq!(kept[0], ("linear: API_KEY".into(), "secret-value-1".into()));
        let (n, e, kept) = keep(json!({ "url": "https://t.example/mcp?apiKey=abcd1234efgh&page=2", "headers": { "Authorization": "Bearer abcd1234", "X-Team": "design" } }), true, None);
        assert_eq!((n.unwrap(), e["url"].as_str(), e["headers"]["Authorization"].as_str()), (2, Some("https://t.example/mcp?apiKey=${vault:vi_2}&page=2"), Some("Bearer ${vault:vi_1}")));
        assert_eq!(kept[0].1, "abcd1234", "without the word before it");
        assert_eq!(e["headers"]["X-Team"], "design");
    }

    #[test]
    fn a_closed_vault_stops_a_new_key_and_not_one_that_was_there() {
        let entry = json!({ "url": "https://t.example/mcp", "headers": { "Authorization": "Bearer abcd1234" } });
        let (r, _, _) = keep(entry.clone(), false, None);
        assert_eq!(r.unwrap_err().detail.unwrap()["reason"], "vault_locked");
        let (r, e, _) = keep(entry.clone(), false, Some(entry.clone()));
        assert_eq!((r.unwrap(), &e), (0, &entry));
    }

    #[test]
    fn a_held_program_opens_what_its_command_names() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        for d in ["profile", "notes", "server/dist", "bin"] {
            std::fs::create_dir_all(base.join(d)).unwrap();
        }
        for f in ["server/package.json", "server/dist/index.js", "data.db", "bin/tool"] {
            std::fs::write(base.join(f), "").unwrap();
        }
        let s = |p: &str| base.join(p).to_string_lossy().to_string();
        let o = opens(&base.join("bin/tool"), &[s("server/dist/index.js"), s("notes"), format!("--db={}", s("data.db")), "relative/x".into(), s("missing"), "vault:vi_1".into()], None, &base.join("profile"));
        assert_eq!(o.change, vec![base.join("notes"), base.join("data.db")]);
        assert_eq!(o.read, vec![base.join("bin"), base.join("server")]);
    }
}
