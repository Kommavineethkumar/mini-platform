//! The `pack.languagePack` block of a language pack (CR IDE4, CONTRACT § 2 "Language packs",
//! docs/research/ide-language-packs.md § 8).
//!
//! A language pack is data: which files it handles, the grammar that colours them, and the commands
//! the host may run for it (a language server, a debug adapter, a formatter, tasks). The pack never
//! runs code of its own; every command it names must also be in the allowlist of the capability
//! that runs it, so the install review shows the person exactly what can run:
//!
//! | Block | Runs through | The command must be listed in |
//! | --- | --- | --- |
//! | `lsp`, `dap` with a `command` | `host.service` | `host.service` `commands` |
//! | `format`, `tasks` without `stream` | `host.process` | `host.process` `commands` |
//! | `tasks` with `stream: true` | `host.pty` | (the pack must ask for `host.pty`) |
//!
//! The twin of this file is `sdk/types/languagePack.ts`; both run
//! `sdk/js/contract/language-pack.cases.json`. Change all three together.

use crate::CapabilityRequest;
use serde_json::{Map, Value};

/// Keys a `languagePack` block may have. Anything else is refused, so a misspelt key fails at install.
pub const KEYS: &[&str] =
    &["languages", "activation", "grammar", "lsp", "dap", "format", "tasks", "runtimes", "artifacts", "icons", "snippets"];

/// Platforms of `artifacts`, the same keys as an engine pack's (CONTRACT § 3.6).
pub const PLATFORMS: &[&str] = &["mac-arm64", "mac-x64", "linux64", "linux-arm64", "win64"];

/// Archive types the host knows how to unpack (`file` is a single program, not unpacked).
pub const ARCHIVES: &[&str] = &["zip", "tar.gz", "tar.xz", "file"];

/// Placeholders a command or argument may use. The host fills them in when it starts the command.
pub const PLACEHOLDERS: &[&str] = &["dataDir", "port", "workspace", "workspaceHash"];

pub const MAX_LANGUAGES: usize = 32;
pub const MAX_TASKS: usize = 32;
/// The largest artifact a pack may ask the host to download (the engine-pack limit).
pub const MAX_ARTIFACT_BYTES: u64 = 4 * 1024 * 1024 * 1024;
pub const READY_TIMEOUT_MS: (u64, u64) = (1_000, 300_000);

const P: &str = "pack.languagePack";

type R = Result<(), String>;

/// The first problem with a `languagePack` block, worded as an install error, or `Ok`.
/// `caps` is the manifest's `capabilities`, used for the allowlist checks in the table above.
pub fn validate(block: &Value, caps: &[CapabilityRequest]) -> R {
    let o = block.as_object().ok_or(format!("{P} must be an object"))?;
    if let Some(k) = o.keys().find(|k| !KEYS.contains(&k.as_str())) {
        return Err(format!("{P}.{k} is not a known field (known: {})", KEYS.join(", ")));
    }
    let ids = languages(o.get("languages"))?;
    activation(o.get("activation"), &ids)?;
    if let Some(g) = o.get("grammar") {
        grammar(g)?;
    }
    if let Some(l) = o.get("lsp") {
        lsp(l, caps)?;
    }
    if let Some(d) = o.get("dap") {
        dap(d, o.contains_key("lsp"), caps)?;
    }
    if let Some(f) = o.get("format") {
        format_block(f, caps)?;
    }
    if let Some(t) = o.get("tasks") {
        tasks(t, caps)?;
    }
    if let Some(r) = o.get("runtimes") {
        runtimes(r)?;
    }
    if let Some(a) = o.get("artifacts") {
        artifacts(a)?;
    }
    for k in ["icons", "snippets"] {
        if let Some(v) = o.get(k) {
            if !v.as_str().is_some_and(is_relative_path) {
                return Err(format!("{P}.{k} must be a path inside the pack"));
            }
        }
    }
    Ok(())
}

/// A language or runtime id: starts with a lowercase letter, then lowercase letters, digits, `+`, `.` or `-`, at most 64.
pub fn is_id(s: &str) -> bool {
    let mut c = s.chars();
    c.next().is_some_and(|f| f.is_ascii_lowercase())
        && s.len() <= 64
        && c.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || matches!(ch, '+' | '.' | '-'))
}

/// A path inside the pack or the workspace: not empty, at most 256 bytes, relative, `/` separated, no `..` part.
pub fn is_relative_path(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 256
        && !s.starts_with('/')
        && !s.contains('\\')
        && !s.contains(':')
        && s.split('/').all(|p| !p.is_empty() && p != "." && p != "..")
}

fn is_sha256(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn obj<'a>(v: &'a Value, path: &str) -> Result<&'a Map<String, Value>, String> {
    v.as_object().ok_or(format!("{path} must be an object"))
}

fn text<'a>(o: &'a Map<String, Value>, key: &str, path: &str) -> Result<&'a str, String> {
    match o.get(key).and_then(Value::as_str) {
        Some(s) if !s.trim().is_empty() && s.len() <= 256 => Ok(s),
        _ => Err(format!("{path}.{key} must be text of 1 to 256 characters")),
    }
}

fn strings<'a>(v: Option<&'a Value>, path: &str) -> Result<Vec<&'a str>, String> {
    let Some(v) = v else { return Ok(vec![]) };
    let a = v.as_array().filter(|a| a.len() <= 64).ok_or(format!("{path} must be a list of at most 64 strings"))?;
    a.iter()
        .map(|s| s.as_str().filter(|s| !s.is_empty() && s.len() <= 256).ok_or(format!("{path} must be a list of at most 64 strings")))
        .collect()
}

fn flag(o: &Map<String, Value>, key: &str, path: &str) -> Result<bool, String> {
    match o.get(key) {
        None => Ok(false),
        Some(Value::Bool(b)) => Ok(*b),
        Some(_) => Err(format!("{path}.{key} must be true or false")),
    }
}

/// `${name}` placeholders must be ones the host fills in; anything else would reach the program as literal text.
fn placeholders(s: &str, path: &str) -> R {
    let mut rest = s;
    while let Some(i) = rest.find("${") {
        let after = &rest[i + 2..];
        let end = after.find('}').ok_or(format!("{path} has an unclosed ${{"))?;
        let name = &after[..end];
        if !PLACEHOLDERS.contains(&name) {
            return Err(format!("{path} uses ${{{name}}}; the host fills in only {}", PLACEHOLDERS.iter().map(|p| format!("${{{p}}}")).collect::<Vec<_>>().join(", ")));
        }
        rest = &after[end + 1..];
    }
    Ok(())
}

/// The command and its arguments: text, known placeholders only.
fn command<'a>(o: &'a Map<String, Value>, path: &str) -> Result<&'a str, String> {
    let c = text(o, "command", path)?;
    placeholders(c, &format!("{path}.command"))?;
    for a in strings(o.get("args"), &format!("{path}.args"))? {
        placeholders(a, &format!("{path}.args"))?;
    }
    Ok(c)
}

/// The commands a capability of this manifest allows, or `None` when the manifest does not ask for it.
fn allowed<'a>(caps: &'a [CapabilityRequest], id: &str) -> Option<Vec<&'a str>> {
    let c = caps.iter().find(|c| c.id == id)?;
    Some(c.constraints.get("commands").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default())
}

fn listed(caps: &[CapabilityRequest], cap: &str, cmd: &str, path: &str) -> R {
    match allowed(caps, cap) {
        Some(list) if list.contains(&cmd) => Ok(()),
        Some(_) => Err(format!("{path}.command {cmd} is not in the {cap} commands the pack asks for; add it there")),
        None => Err(format!("{path} runs a command, so the pack must ask for {cap} and list {cmd} in its commands")),
    }
}

fn transport(o: &Map<String, Value>, path: &str) -> R {
    match o.get("transport") {
        None => Ok(()),
        Some(Value::String(t)) if t == "stdio" || t == "tcp" => Ok(()),
        Some(_) => Err(format!("{path}.transport must be stdio or tcp")),
    }
}

fn languages(v: Option<&Value>) -> Result<Vec<String>, String> {
    let path = format!("{P}.languages");
    let a = v
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty() && a.len() <= MAX_LANGUAGES)
        .ok_or(format!("{path} must be a list of 1 to {MAX_LANGUAGES} languages"))?;
    let mut ids: Vec<String> = Vec::new();
    for (i, l) in a.iter().enumerate() {
        let lp = format!("{path}[{i}]");
        let o = obj(l, &lp)?;
        let id = o.get("id").and_then(Value::as_str).filter(|s| is_id(s)).ok_or(format!(
            "{lp}.id must be a lowercase language id (letters, digits, + . -, starting with a letter)"
        ))?;
        if ids.iter().any(|x| x == id) {
            return Err(format!("{lp}.id {id} is listed twice"));
        }
        for s in strings(o.get("suffixes"), &format!("{lp}.suffixes"))? {
            if !(s.starts_with('.') && s.len() >= 2 && s.len() <= 32 && !s.contains('/') && !s.contains('\\')) {
                return Err(format!("{lp}.suffixes must look like .java (a dot, then at most 31 characters, no slashes)"));
            }
        }
        strings(o.get("aliases"), &format!("{lp}.aliases"))?;
        if let Some(f) = o.get("firstLine") {
            if !f.as_str().is_some_and(|f| !f.is_empty() && f.len() <= 200) {
                return Err(format!("{lp}.firstLine must be text of 1 to 200 characters"));
            }
        }
        ids.push(id.to_string());
    }
    Ok(ids)
}

fn activation(v: Option<&Value>, ids: &[String]) -> R {
    let path = format!("{P}.activation");
    let o = v.ok_or(format!("{path} is required: say which file types or workspace files turn the pack on"))?;
    let o = obj(o, &path)?;
    if let Some(k) = o.keys().find(|k| *k != "fileTypes" && *k != "workspaceContains") {
        return Err(format!("{path}.{k} is not a known field (known: fileTypes, workspaceContains)"));
    }
    let types = strings(o.get("fileTypes"), &format!("{path}.fileTypes"))?;
    let files = strings(o.get("workspaceContains"), &format!("{path}.workspaceContains"))?;
    if types.is_empty() && files.is_empty() {
        return Err(format!("{path} needs fileTypes or workspaceContains"));
    }
    if let Some(t) = types.iter().find(|t| !ids.iter().any(|i| i == *t)) {
        return Err(format!("{path}.fileTypes names {t}, which is not in {P}.languages"));
    }
    if let Some(f) = files.iter().find(|f| !is_relative_path(f)) {
        return Err(format!("{path}.workspaceContains entry {f} must be a path inside the workspace"));
    }
    Ok(())
}

/// `{lezer: "<package>"}` (a grammar Mini already ships) or `{wasm, sha256, size}` (a tree-sitter grammar in the pack).
fn grammar(v: &Value) -> R {
    let path = format!("{P}.grammar");
    let o = obj(v, &path)?;
    match (o.get("lezer"), o.get("wasm")) {
        (Some(_), Some(_)) | (None, None) => Err(format!("{path} needs exactly one of lezer or wasm")),
        (Some(l), None) => {
            if o.len() != 1 {
                return Err(format!("{path} with lezer takes no other fields"));
            }
            let ok = l.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 214 && !s.contains(' '));
            if ok { Ok(()) } else { Err(format!("{path}.lezer must be a package name")) }
        }
        (None, Some(w)) => {
            if !w.as_str().is_some_and(|w| is_relative_path(w) && w.ends_with(".wasm")) {
                return Err(format!("{path}.wasm must be a .wasm path inside the pack"));
            }
            hash_and_size(o, &path, 64 * 1024 * 1024)
        }
    }
}

fn hash_and_size(o: &Map<String, Value>, path: &str, max: u64) -> R {
    if !o.get("sha256").and_then(Value::as_str).is_some_and(is_sha256) {
        return Err(format!("{path}.sha256 must be 64 lowercase hex characters"));
    }
    match o.get("size").and_then(Value::as_u64) {
        Some(n) if n > 0 && n <= max => Ok(()),
        _ => Err(format!("{path}.size must be a whole number of bytes from 1 to {max}")),
    }
}

fn lsp(v: &Value, caps: &[CapabilityRequest]) -> R {
    let path = format!("{P}.lsp");
    let o = obj(v, &path)?;
    if !o.get("id").and_then(Value::as_str).is_some_and(is_id) {
        return Err(format!("{path}.id must be a lowercase server id"));
    }
    let cmd = command(o, &path)?;
    transport(o, &path)?;
    if o.get("initializationOptions").is_some_and(|v| !v.is_object()) {
        return Err(format!("{path}.initializationOptions must be an object"));
    }
    if let Some(t) = o.get("readyTimeoutMs") {
        let (lo, hi) = READY_TIMEOUT_MS;
        if !t.as_u64().is_some_and(|t| (lo..=hi).contains(&t)) {
            return Err(format!("{path}.readyTimeoutMs must be a whole number from {lo} to {hi}"));
        }
    }
    listed(caps, "host.service", cmd, &path)
}

/// A debug adapter is either its own program (`command`, run through `host.service`) or a session the language
/// server starts (`startRequest`, an LSP command, as JDT LS does), which needs `lsp`.
fn dap(v: &Value, has_lsp: bool, caps: &[CapabilityRequest]) -> R {
    let path = format!("{P}.dap");
    let o = obj(v, &path)?;
    if !o.get("type").and_then(Value::as_str).is_some_and(is_id) {
        return Err(format!("{path}.type must be a lowercase adapter type"));
    }
    transport(o, &path)?;
    match (o.contains_key("command"), o.get("startRequest")) {
        (false, None) => Err(format!("{path} needs a command, or a startRequest the language server answers")),
        (_, Some(s)) if !s.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 256) => {
            Err(format!("{path}.startRequest must be text of 1 to 256 characters"))
        }
        (false, Some(_)) if !has_lsp => Err(format!("{path}.startRequest is sent to the language server, so the pack needs {P}.lsp")),
        (false, Some(_)) => Ok(()),
        (true, _) => {
            let cmd = command(o, &path)?;
            listed(caps, "host.service", cmd, &path)
        }
    }
}

fn format_block(v: &Value, caps: &[CapabilityRequest]) -> R {
    let path = format!("{P}.format");
    let o = obj(v, &path)?;
    let cmd = command(o, &path)?;
    flag(o, "stdin", &path)?;
    listed(caps, "host.process", cmd, &path)
}

fn tasks(v: &Value, caps: &[CapabilityRequest]) -> R {
    let path = format!("{P}.tasks");
    let a = v.as_array().filter(|a| a.len() <= MAX_TASKS).ok_or(format!("{path} must be a list of at most {MAX_TASKS} tasks"))?;
    let mut ids: Vec<&str> = Vec::new();
    for (i, t) in a.iter().enumerate() {
        let tp = format!("{path}[{i}]");
        let o = obj(t, &tp)?;
        let id = o.get("id").and_then(Value::as_str).filter(|s| is_id(s)).ok_or(format!("{tp}.id must be a lowercase task id"))?;
        if ids.contains(&id) {
            return Err(format!("{tp}.id {id} is listed twice"));
        }
        ids.push(id);
        let cmd = command(o, &tp)?;
        if let Some(d) = o.get("detect") {
            if !d.as_str().is_some_and(is_relative_path) {
                return Err(format!("{tp}.detect must be a path inside the workspace"));
            }
        }
        if flag(o, "stream", &tp)? {
            if allowed(caps, "host.pty").is_none() {
                return Err(format!("{tp} streams its output, so the pack must ask for host.pty"));
            }
        } else {
            listed(caps, "host.process", cmd, &tp)?;
        }
    }
    Ok(())
}

fn runtimes(v: &Value) -> R {
    let path = format!("{P}.runtimes");
    let a = v.as_array().filter(|a| a.len() <= 8).ok_or(format!("{path} must be a list of at most 8 runtimes"))?;
    for (i, r) in a.iter().enumerate() {
        let rp = format!("{path}[{i}]");
        let o = obj(r, &rp)?;
        if !o.get("id").and_then(Value::as_str).is_some_and(is_id) {
            return Err(format!("{rp}.id must be a lowercase runtime id, for example jdk"));
        }
        let ok = match o.get("minVersion") {
            None => true,
            Some(Value::Number(n)) => n.as_f64().is_some_and(|n| n > 0.0),
            Some(Value::String(s)) => !s.is_empty() && s.len() <= 32,
            Some(_) => false,
        };
        if !ok {
            return Err(format!("{rp}.minVersion must be a positive number or a version like 3.10"));
        }
    }
    Ok(())
}

fn artifacts(v: &Value) -> R {
    let path = format!("{P}.artifacts");
    let o = obj(v, &path)?;
    for (platform, a) in o {
        if !PLATFORMS.contains(&platform.as_str()) {
            return Err(format!("{path}.{platform} is not a platform (use {})", PLATFORMS.join(", ")));
        }
        let ap = format!("{path}.{platform}");
        let a = obj(a, &ap)?;
        if !a.get("url").and_then(Value::as_str).is_some_and(|u| u.starts_with("https://") && u.len() > 8 && u.len() <= 2048) {
            return Err(format!("{ap}.url must be an https:// address"));
        }
        hash_and_size(a, &ap, MAX_ARTIFACT_BYTES)?;
        if !a.get("entry").and_then(Value::as_str).is_some_and(is_relative_path) {
            return Err(format!("{ap}.entry must be a path inside the unpacked artifact"));
        }
        if let Some(t) = a.get("archive") {
            if !t.as_str().is_some_and(|t| ARCHIVES.contains(&t)) {
                return Err(format!("{ap}.archive must be one of {}", ARCHIVES.join(", ")));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::Manifest;
    use serde_json::Value;

    /// The fixture shared with `sdk/js/test/languagePack.test.ts`: `base` with each case's `languagePack` (and
    /// `capabilities`, when given) is a manifest; `error` is the exact first install error, absent when it installs.
    #[test]
    fn the_block_matches_the_shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/language-pack.cases.json");
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let cases = doc["cases"].as_array().unwrap();
        assert!(cases.len() >= 20, "the fixture lost cases");
        for c in cases {
            let mut m = doc["base"].clone();
            m["pack"]["languagePack"] = c["languagePack"].clone();
            if let Some(caps) = c.get("capabilities") {
                m["capabilities"] = caps.clone();
            }
            let m: Manifest = serde_json::from_value(m).unwrap();
            match c["error"].as_str() {
                Some(e) => assert_eq!(m.validate().unwrap_err().message, e, "{}", c["name"]),
                None => m.validate().unwrap_or_else(|e| panic!("{}: {}", c["name"], e.message)),
            }
        }
    }
}
