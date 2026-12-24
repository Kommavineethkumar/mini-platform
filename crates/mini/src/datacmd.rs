//! `mini backup` and `mini restore` (docs/design/data-protection.md § 9, DP8).
//!
//! Like `mini export`, these go through the running host: the host raises an approval in the Mini window (risk High,
//! `via: cli`) and waits, then seals or opens the file. This process never opens the database or a keyring. The secret
//! (a passphrase or the recovery key) is never a command-line argument, because arguments show up in `ps` and in shell
//! history: it comes from a hidden prompt, `--passphrase-stdin` / `--recovery-key-stdin`, or a file.

use super::{error_text, Client, USAGE};
use anyhow::{anyhow, bail, Context as _, Result};
use base64::Engine;
use lexopt::prelude::*;
use mini_contract::now_ms;
use serde_json::{json, Value};
use std::io::{BufRead, IsTerminal, Write};
use std::path::{Path, PathBuf};

const WAIT_MS: u64 = 10 * 60 * 1000;

/// Where the secret comes from. At most one.
#[derive(Default)]
struct SecretFlags {
    pass_file: Option<PathBuf>,
    pass_stdin: bool,
    key_file: Option<PathBuf>,
    key_stdin: bool,
}

impl SecretFlags {
    fn count(&self) -> usize {
        [self.pass_file.is_some(), self.pass_stdin, self.key_file.is_some(), self.key_stdin].iter().filter(|b| **b).count()
    }

    /// The request-body field for the secret: `("passphrase", text)` or `("recoveryKey", text)`. `wrap` is what the
    /// file says it needs, when known (restore), and decides what a prompt asks for.
    fn resolve(&self, wrap: Option<&str>, confirm: bool) -> Result<(&'static str, String)> {
        if self.count() > 1 {
            bail!("give one of --passphrase-file, --passphrase-stdin, --recovery-key-file, --recovery-key-stdin");
        }
        let wants_key = |flag_is_key: bool| -> Result<()> {
            match (wrap, flag_is_key) {
                (Some("recovery"), false) => bail!("this backup was sealed with the recovery key: use --recovery-key-file or --recovery-key-stdin"),
                (Some("passphrase"), true) => bail!("this backup was sealed with a passphrase, not the recovery key"),
                _ => Ok(()),
            }
        };
        if let Some(f) = &self.pass_file {
            wants_key(false)?;
            return Ok(("passphrase", read_file_secret(f, false)?));
        }
        if self.pass_stdin {
            wants_key(false)?;
            return Ok(("passphrase", read_line_secret()?));
        }
        if let Some(f) = &self.key_file {
            wants_key(true)?;
            return Ok(("recoveryKey", read_file_secret(f, true)?));
        }
        if self.key_stdin {
            wants_key(true)?;
            return Ok(("recoveryKey", read_line_secret()?));
        }
        if !std::io::stdin().is_terminal() {
            bail!("no secret given: use --passphrase-stdin, --passphrase-file, --recovery-key-stdin or --recovery-key-file\n\n{USAGE}");
        }
        if wrap == Some("recovery") {
            return Ok(("recoveryKey", prompt("Recovery key: ")?));
        }
        let a = prompt("Passphrase for the backup: ")?;
        if confirm {
            let b = prompt("Again: ")?;
            if a != b {
                bail!("the two passphrases are not the same");
            }
        }
        Ok(("passphrase", a))
    }
}

/// A line from stdin, without its newline.
fn read_line_secret() -> Result<String> {
    let mut s = String::new();
    std::io::stdin().lock().read_line(&mut s).context("cannot read the secret from standard input")?;
    Ok(s.trim_end_matches(['\n', '\r']).to_string())
}

/// The secret from a file. A saved recovery sheet is accepted as it is: the line that looks like the key is used.
fn read_file_secret(path: &Path, recovery_key: bool) -> Result<String> {
    let text = std::fs::read_to_string(path).with_context(|| format!("cannot read {}", path.display()))?;
    if recovery_key {
        return Ok(find_recovery_key(&text));
    }
    Ok(text.trim_end_matches(['\n', '\r']).to_string())
}

/// The recovery key out of a pasted or saved sheet: the first line made of key groups, else the whole text trimmed.
pub fn find_recovery_key(text: &str) -> String {
    for line in text.lines() {
        let l = line.trim();
        let alnum = l.chars().filter(|c| c.is_ascii_alphanumeric()).count();
        let dashes = l.chars().filter(|c| *c == '-').count();
        if alnum >= 40 && dashes >= 8 && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == ' ') {
            return l.to_string();
        }
    }
    text.trim().to_string()
}

/// Ask on the terminal without showing what is typed (unix: `stty -echo`; elsewhere the input is shown).
fn prompt(label: &str) -> Result<String> {
    eprint!("{label}");
    let _ = std::io::stderr().flush();
    #[cfg(unix)]
    let hidden = std::process::Command::new("stty").arg("-echo").stdin(std::process::Stdio::inherit()).status().map(|s| s.success()).unwrap_or(false);
    #[cfg(not(unix))]
    let hidden = false;
    let r = read_line_secret();
    #[cfg(unix)]
    if hidden {
        let _ = std::process::Command::new("stty").arg("echo").stdin(std::process::Stdio::inherit()).status();
        eprintln!();
    }
    if !hidden {
        eprintln!("(what you type is shown; use --passphrase-stdin or --passphrase-file to avoid that)");
    }
    r
}

/// Save `bytes` at `path`, for its owner alone when it is new. A file that is there is replaced with `force`, and keeps
/// what it has when that fails: an earlier backup must outlive a disk that fills up under the next one.
pub fn write_private(path: &Path, bytes: &[u8], force: bool) -> Result<()> {
    let cannot = || format!("cannot write {}", path.display());
    match std::fs::metadata(path) {
        Ok(there) if force && there.is_file() => return mini_caps::fs::save(path, bytes).with_context(cannot),
        // Not a file, like /dev/stdout: there is nothing to keep.
        Ok(_) if force => return std::fs::write(path, bytes).with_context(cannot),
        _ => {}
    }
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(path).with_context(|| if force { cannot() } else { format!("cannot create {} (it exists? use --force to replace it)", path.display()) })?;
    f.write_all(bytes).and_then(|()| f.sync_all()).inspect_err(|_| drop(std::fs::remove_file(path))).with_context(cannot)
}

/// `mini backup --out FILE.minibackup [--no-vault] [--no-pictures] [secret flags] [--force] [--profile DIR]`
/// `mini backup --status`: how the automatic backups are doing. They are set up in the Mini window only.
fn automatic(profile: Option<PathBuf>) -> Result<()> {
    let (status, r) = Client::from_profile(profile)?.send("GET", "/api/v1/data/backup/auto", None)?;
    if status != 200 {
        bail!("{}", error_text(&r));
    }
    println!("{}", automatic_text(&r, now_ms()));
    Ok(())
}

fn automatic_text(r: &Value, now: i64) -> String {
    if r["locked"] == true {
        return "Mini is locked. Unlock it to see its automatic backups.".into();
    }
    if r["on"] != true {
        return "Automatic backups are off. Turn them on in Settings › Privacy and security › Privacy and data.".into();
    }
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    let mut lines = vec![format!("Automatic backups are on, every {}, in {}.", text(&r["every"]), text(&r["folder"]))];
    lines.push(match r["last"]["at"].as_i64() {
        Some(at) => format!("Last: {}, {}.", text(&r["last"]["name"]), ago(now - at)),
        None => "None has been made yet.".into(),
    });
    if r["last"]["vault"] == "locked" {
        lines.push("The vault was locked, so it is not in it.".into());
    }
    if let Some(message) = r["problem"]["message"].as_str() {
        lines.push(message.into());
    }
    lines.join("\n")
}

fn ago(ms: i64) -> String {
    let plural = |n: i64, one: &str| format!("{n} {one}{} ago", if n == 1 { "" } else { "s" });
    match ms / 60_000 {
        m if m < 1 => "just now".into(),
        m if m < 60 => plural(m, "minute"),
        m if m < 48 * 60 => plural(m / 60, "hour"),
        m => plural(m / (24 * 60), "day"),
    }
}

pub fn backup(mut p: lexopt::Parser) -> Result<()> {
    let (mut out, mut profile, mut force, mut vault, mut pictures, mut status) = (None::<PathBuf>, None, false, true, true, false);
    let mut sf = SecretFlags::default();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(p.value()?.into()),
            Long("passphrase-file") => sf.pass_file = Some(p.value()?.into()),
            Long("passphrase-stdin") => sf.pass_stdin = true,
            Long("recovery-key-file") => sf.key_file = Some(p.value()?.into()),
            Long("recovery-key-stdin") => sf.key_stdin = true,
            Long("out") | Short('o') => out = Some(p.value()?.into()),
            Long("force") => force = true,
            Long("no-vault") => vault = false,
            Long("no-pictures") => pictures = false,
            Long("status") => status = true,
            other => return Err(other.unexpected().into()),
        }
    }
    if status {
        return automatic(profile);
    }
    let out = out.ok_or_else(|| anyhow!("missing --out FILE\n\n{USAGE}"))?;
    if out.exists() && !force {
        bail!("{} exists already (use --force to replace it)", out.display());
    }
    let (field, secret) = sf.resolve(None, true)?;
    let client = Client::from_profile(profile)?;
    eprintln!("Waiting for your approval in the Mini window...");
    let (status, r) = client.send("POST", "/api/v1/data/backup", Some(&json!({ field: secret, "includeVault": vault, "includePictures": pictures, "waitMs": WAIT_MS })))?;
    match status {
        200 => {
            let bytes = base64::engine::general_purpose::STANDARD.decode(r["file"].as_str().ok_or_else(|| anyhow!("the host sent no file"))?).context("the host sent a damaged file")?;
            write_private(&out, &bytes, force)?;
            let c = &r["counts"];
            eprintln!(
                "Saved {} ({} bytes): {} items, {} history entries, {} pictures{}. Keep the {} safe: without it the backup cannot be opened.",
                out.display(),
                bytes.len(),
                c["kv"].as_i64().unwrap_or(0),
                c["history"].as_i64().unwrap_or(0),
                c["files"].as_i64().unwrap_or(0),
                if vault { format!(", {} vault items", c["vault"].as_i64().unwrap_or(0)) } else { String::new() },
                if field == "recoveryKey" { "recovery key" } else { "passphrase" }
            );
            Ok(())
        }
        202 => {
            eprintln!("waiting for approval: request {}", r["request"].as_str().unwrap_or("?"));
            std::process::exit(2);
        }
        _ => bail!("{}", error_text(&r)),
    }
}

/// What `mini restore` was asked to do with the file.
#[derive(Default)]
struct RestoreFlags {
    look: bool,
    undo: bool,
    newer: bool,
    without_undo: bool,
    /// Always its own workspace, also on a new Mini.
    own_workspace: bool,
    apps: Vec<String>,
}

impl RestoreFlags {
    /// The body of the restore call, beside the file and the secret. Only what was asked for is sent: the host's own
    /// defaults (everything, and what is here stays) are the safe ones.
    fn body(&self) -> serde_json::Map<String, serde_json::Value> {
        let mut b = serde_json::Map::new();
        if self.newer {
            b.insert("whenDifferent".into(), json!("newer"));
        }
        if self.without_undo {
            b.insert("withoutWayBack".into(), json!(true));
        }
        // On a new Mini the backup comes into the workspace that is there, so there are not two called Personal.
        b.insert("into".into(), json!(if self.own_workspace { "own" } else { "auto" }));
        if !self.apps.is_empty() {
            // Choosing apps means those apps and nothing else.
            b.insert("apps".into(), json!(self.apps));
            b.insert("sections".into(), json!(["kv"]));
        }
        b
    }
}

/// `mini restore FILE.minibackup [--look] [--app ID]... [--newer] [--without-undo] [--own-workspace] [secret flags] [--profile DIR]`, or
/// `mini restore --undo [--profile DIR]`
pub fn restore(mut p: lexopt::Parser) -> Result<()> {
    let (mut file, mut profile) = (None::<PathBuf>, None);
    let mut sf = SecretFlags::default();
    let mut flags = RestoreFlags::default();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(p.value()?.into()),
            Long("passphrase-file") => sf.pass_file = Some(p.value()?.into()),
            Long("passphrase-stdin") => sf.pass_stdin = true,
            Long("recovery-key-file") => sf.key_file = Some(p.value()?.into()),
            Long("recovery-key-stdin") => sf.key_stdin = true,
            Long("look") => flags.look = true,
            Long("undo") => flags.undo = true,
            Long("newer") => flags.newer = true,
            Long("without-undo") => flags.without_undo = true,
            Long("own-workspace") => flags.own_workspace = true,
            Long("app") => flags.apps.push(p.value()?.string()?),
            Value(v) if file.is_none() => file = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    if flags.undo {
        if file.is_some() || flags.look || flags.newer || flags.without_undo || flags.own_workspace || !flags.apps.is_empty() {
            bail!("--undo takes back the last restore, so it goes alone\n\n{USAGE}");
        }
        return undo_restore(&Client::from_profile(profile)?);
    }
    let file = file.ok_or_else(|| anyhow!("missing the backup file\n\n{USAGE}"))?;
    let bytes = std::fs::read(&file).with_context(|| format!("cannot read {}", file.display()))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    drop(bytes);
    let client = Client::from_profile(profile)?;
    // The header says whether a passphrase or the recovery key opens it; nothing is opened yet.
    let (st, info) = client.send("POST", "/api/v1/data/backup/inspect", Some(&json!({ "file": encoded })))?;
    if st != 200 {
        bail!("{}", error_text(&info));
    }
    let (field, secret) = sf.resolve(info["wrap"].as_str(), false)?;
    let mut body = flags.body();
    if flags.look {
        body.retain(|k, _| k == "into");
    }
    body.insert("file".into(), json!(encoded));
    body.insert(field.into(), json!(secret));
    body.insert("waitMs".into(), json!(WAIT_MS));
    eprintln!("Waiting for your approval in the Mini window...");
    let path = if flags.look { "/api/v1/data/restore/preview" } else { "/api/v1/data/restore" };
    let (status, r) = client.send("POST", path, Some(&serde_json::Value::Object(body)))?;
    match status {
        200 if flags.look => {
            print!("{}", look_text(&r));
            Ok(())
        }
        200 => {
            eprint!("{}", restored_text(&r["restored"], flags.newer));
            Ok(())
        }
        202 => {
            eprintln!("waiting for approval: request {}", r["request"].as_str().unwrap_or("?"));
            std::process::exit(2);
        }
        _ => bail!("{}", error_text(&r)),
    }
}

fn undo_restore(client: &Client) -> Result<()> {
    eprintln!("Waiting for your approval in the Mini window...");
    let (status, r) = client.send("POST", "/api/v1/data/restore/undo", Some(&json!({ "waitMs": WAIT_MS })))?;
    match status {
        200 => {
            let n = |k: &str| r["undone"][k].as_i64().unwrap_or(0);
            eprintln!("Undone: {} added entries removed, {} earlier values back. Left as they are because they changed since the restore: {}.", n("removed"), n("putBack"), n("changed") + n("workspacesKept"));
            Ok(())
        }
        202 => {
            eprintln!("waiting for approval: request {}", r["request"].as_str().unwrap_or("?"));
            std::process::exit(2);
        }
        _ => bail!("{}", error_text(&r)),
    }
}

/// What a backup holds next to what is here, one line for each app.
fn look_text(seen: &serde_json::Value) -> String {
    use std::fmt::Write;
    let n = |v: &serde_json::Value| v.as_i64().unwrap_or(0);
    let mut out = String::new();
    for a in seen["apps"].as_array().into_iter().flatten() {
        let _ = writeln!(
            out,
            "{} ({}): {} to add, {} the same, {} different ({} newer in the backup)",
            a["name"].as_str().unwrap_or("?"),
            a["id"].as_str().unwrap_or("?"),
            n(&a["add"]),
            n(&a["same"]),
            n(&a["differ"]),
            n(&a["backupNewer"])
        );
    }
    for (key, name) in [("workspaces", "Workspaces"), ("history", "Browsing history"), ("activity", "Activity"), ("requests", "Requests"), ("skills", "Your own skills"), ("pictures", "Pictures"), ("vault", "Vault")] {
        let v = &seen[key];
        if v["locked"] == true {
            let _ = writeln!(out, "{name}: {} in the backup (the vault here is locked)", n(&v["count"]));
        } else if v.is_object() {
            let _ = writeln!(out, "{name}: {} to add, {} here already", n(&v["add"]), n(&v["here"]));
        }
    }
    let s = &seen["settings"];
    if s.is_object() {
        let differ = if s["replace"] == true { "taken from the backup, because this Mini is new" } else { "set differently here, and they stay" };
        let _ = writeln!(out, "Settings: {} to add, {} the same, {} {differ}", n(&s["add"]), n(&s["same"]), n(&s["differ"]));
    }
    if seen["place"]["into"] == "here" {
        let _ = writeln!(out, "It goes into {}, the workspace you are in. For a workspace of its own, add --own-workspace.", seen["place"]["to"].as_str().unwrap_or("?"));
    }
    out.push_str(&missing_text(&seen["missingApps"]));
    for l in seen["leftOut"].as_array().into_iter().flatten() {
        let _ = writeln!(out, "Left out: {}", l["why"].as_str().unwrap_or("?"));
    }
    out
}

/// The apps of a backup that are not here: a restore never installs one.
fn missing_text(apps: &serde_json::Value) -> String {
    use std::fmt::Write;
    let mut out = String::new();
    for a in apps.as_array().into_iter().flatten() {
        let how = if a["add"] == true { "add it from the Library in the Mini window" } else { "it did not come from Mini's Library, so get it again where you got it" };
        let _ = writeln!(out, "Not here: {} ({}); {how}", a["name"].as_str().unwrap_or("?"), a["id"].as_str().unwrap_or("?"));
    }
    out
}

fn restored_text(rep: &serde_json::Value, newer: bool) -> String {
    use std::fmt::Write;
    let n = |k: &str| rep[k]["restored"].as_i64().unwrap_or(0);
    let skipped = |k: &str| rep[k]["skipped"].as_i64().unwrap_or(0);
    let mut out = String::new();
    let _ = writeln!(
        out,
        "Restored {} items, {} activity entries, {} requests, {} history entries, {} vault items. Left as they were because they exist here already: {}.",
        n("kv"),
        n("activity"),
        n("requests"),
        n("history"),
        n("vault"),
        ["kv", "activity", "requests", "history", "vault"].iter().map(|k| skipped(k)).sum::<i64>()
    );
    match rep["kv"]["replaced"].as_i64().unwrap_or(0) {
        0 => {}
        replaced => {
            let _ = writeln!(out, "{replaced} of the items replaced an older one here.");
        }
    }
    match rep["kv"]["kept"].as_i64().unwrap_or(0) {
        0 => {}
        kept if newer => {
            let _ = writeln!(out, "{kept} items differ from the backup and stay, because they are not older here.");
        }
        kept => {
            let _ = writeln!(out, "{kept} items differ from the backup and stay as they are here. To take the newer of the two, restore again with --newer.");
        }
    }
    if n("settings") + n("pictures") + n("skills") > 0 {
        let _ = writeln!(out, "Also {} settings, {} pictures and {} of your own skills.", n("settings"), n("pictures"), n("skills"));
    }
    if let Some(name) = rep["into"]["name"].as_str() {
        let _ = writeln!(out, "It is in {name}, the workspace you are in.");
    }
    out.push_str(&missing_text(&rep["missingApps"]));
    for l in rep["kv"]["appsLeftOut"].as_array().into_iter().flatten() {
        let _ = writeln!(out, "Left out: {}", l["why"].as_str().unwrap_or("?"));
    }
    if rep["undo"].is_string() {
        let _ = writeln!(out, "To take this back: mini restore --undo");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_key_is_found_on_a_saved_sheet_or_pasted_alone() {
        let key = "7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1";
        let sheet = format!("==========\n  MINI RECOVERY KEY\n==========\n\nKey check: 1CE1-6CFB\n\n  {key}\n\nKeep this safe.\n");
        assert_eq!(find_recovery_key(&sheet), key);
        assert_eq!(find_recovery_key(&format!("{key}\n")), key);
        assert_eq!(find_recovery_key("  not a key  "), "not a key");
    }

    #[test]
    fn the_state_of_automatic_backups_is_said_in_words() {
        let day = 24 * 60 * 60 * 1000;
        assert!(automatic_text(&json!({ "locked": true }), 0).contains("locked"));
        assert!(automatic_text(&json!({ "on": false }), 0).contains("off"));
        let t = automatic_text(&json!({ "on": true, "every": "day", "folder": "/b", "last": { "at": day, "name": "x.minibackup", "vault": "locked" }, "problem": { "message": "The folder b is not there." } }), 4 * day);
        assert!(t.contains("every day, in /b") && t.contains("x.minibackup, 3 days ago") && t.contains("vault was locked") && t.contains("not there"), "{t}");
        assert_eq!((ago(5), ago(60_000), ago(3 * 3_600_000)), ("just now".into(), "1 minute ago".into(), "3 hours ago".into()));
    }

    #[test]
    fn a_plain_restore_sends_no_choices_and_each_flag_sends_its_own() {
        assert_eq!(serde_json::Value::Object(RestoreFlags::default().body()), json!({ "into": "auto" }), "the host's defaults are the safe ones");
        assert_eq!(RestoreFlags { own_workspace: true, ..Default::default() }.body()["into"], "own");
        let f = RestoreFlags { newer: true, without_undo: true, apps: vec!["dev.mini.notes".into()], ..Default::default() };
        assert_eq!(serde_json::Value::Object(f.body()), json!({ "whenDifferent": "newer", "withoutWayBack": true, "into": "auto", "apps": ["dev.mini.notes"], "sections": ["kv"] }));
    }

    #[test]
    fn what_was_not_restored_is_said() {
        let t = restored_text(&json!({ "kv": { "restored": 2, "skipped": 3, "replaced": 1, "kept": 2, "appsLeftOut": [{ "why": "Notes is updating." }] }, "undo": "1" }), false);
        assert!(t.contains("Restored 2 items") && t.contains("already: 3."), "{t}");
        assert!(t.contains("1 of the items replaced") && t.contains("--newer") && t.contains("Left out: Notes is updating.") && t.contains("--undo"), "{t}");
        let t = restored_text(&json!({ "kv": { "restored": 0, "skipped": 1 }, "undo": null }), false);
        assert_eq!(t.lines().count(), 1, "{t}");
        let t = restored_text(&json!({ "kv": { "restored": 1, "skipped": 1, "replaced": 1, "kept": 1 }, "undo": null }), true);
        assert!(t.contains("not older here") && !t.contains("--newer"), "{t}");
        let t = look_text(&json!({ "apps": [{ "id": "dev.mini.notes", "name": "Notes", "add": 4, "same": 1, "differ": 2, "backupNewer": 1 }], "vault": { "count": 3, "locked": true }, "history": { "add": 5, "here": 6 } }));
        assert!(t.contains("Notes (dev.mini.notes): 4 to add, 1 the same, 2 different (1 newer in the backup)"), "{t}");
        assert!(t.contains("Vault: 3 in the backup") && t.contains("Browsing history: 5 to add, 6 here already"), "{t}");
    }

    #[test]
    fn at_most_one_secret_flag() {
        let sf = SecretFlags { pass_stdin: true, key_stdin: true, ..Default::default() };
        assert!(sf.resolve(None, false).unwrap_err().to_string().contains("one of"));
        // a passphrase flag against a recovery-sealed backup, and the other way round, say so
        let sf = SecretFlags { pass_file: Some("/nonexistent".into()), ..Default::default() };
        assert!(sf.resolve(Some("recovery"), false).unwrap_err().to_string().contains("recovery key"));
        let sf = SecretFlags { key_stdin: true, ..Default::default() };
        assert!(sf.resolve(Some("passphrase"), false).unwrap_err().to_string().contains("passphrase"));
    }

    #[test]
    fn secrets_from_files_lose_only_the_line_end() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("p");
        std::fs::write(&f, "  a phrase with spaces  \n").unwrap();
        assert_eq!(read_file_secret(&f, false).unwrap(), "  a phrase with spaces  ");
    }

    #[test]
    fn output_files_are_private_and_not_replaced_by_accident() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("b.minibackup");
        write_private(&f, b"one", false).unwrap();
        assert!(write_private(&f, b"two", false).is_err());
        assert_eq!(std::fs::read(&f).unwrap(), b"one");
        write_private(&f, b"two", true).unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"two");
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            write_private(Path::new("/dev/null"), b"nowhere", true).unwrap();
            assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }
}
