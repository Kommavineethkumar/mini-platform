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
use serde_json::json;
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

fn write_private(path: &Path, bytes: &[u8], force: bool) -> Result<()> {
    let mut o = std::fs::OpenOptions::new();
    o.write(true);
    if force {
        o.create(true).truncate(true);
    } else {
        o.create_new(true);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(path).with_context(|| if force { format!("cannot write {}", path.display()) } else { format!("cannot create {} (it exists? use --force to replace it)", path.display()) })?;
    f.write_all(bytes).with_context(|| format!("cannot write {}", path.display()))?;
    Ok(())
}

/// `mini backup --out FILE.minibackup [--no-vault] [secret flags] [--force] [--profile DIR]`
pub fn backup(mut p: lexopt::Parser) -> Result<()> {
    let (mut out, mut profile, mut force, mut vault) = (None::<PathBuf>, None, false, true);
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
            other => return Err(other.unexpected().into()),
        }
    }
    let out = out.ok_or_else(|| anyhow!("missing --out FILE\n\n{USAGE}"))?;
    if out.exists() && !force {
        bail!("{} exists already (use --force to replace it)", out.display());
    }
    let (field, secret) = sf.resolve(None, true)?;
    let client = Client::from_profile(profile)?;
    eprintln!("Waiting for your approval in the Mini window...");
    let (status, r) = client.send("POST", "/api/v1/data/backup", Some(&json!({ field: secret, "includeVault": vault, "waitMs": WAIT_MS })))?;
    match status {
        200 => {
            let bytes = base64::engine::general_purpose::STANDARD.decode(r["file"].as_str().ok_or_else(|| anyhow!("the host sent no file"))?).context("the host sent a damaged file")?;
            write_private(&out, &bytes, force)?;
            let c = &r["counts"];
            eprintln!(
                "Saved {} ({} bytes): {} items, {} history entries{}. Keep the {} safe: without it the backup cannot be opened.",
                out.display(),
                bytes.len(),
                c["kv"].as_i64().unwrap_or(0),
                c["history"].as_i64().unwrap_or(0),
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

/// `mini restore FILE.minibackup [secret flags] [--profile DIR]`
pub fn restore(mut p: lexopt::Parser) -> Result<()> {
    let (mut file, mut profile) = (None::<PathBuf>, None);
    let mut sf = SecretFlags::default();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(p.value()?.into()),
            Long("passphrase-file") => sf.pass_file = Some(p.value()?.into()),
            Long("passphrase-stdin") => sf.pass_stdin = true,
            Long("recovery-key-file") => sf.key_file = Some(p.value()?.into()),
            Long("recovery-key-stdin") => sf.key_stdin = true,
            Value(v) if file.is_none() => file = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    let file = file.ok_or_else(|| anyhow!("missing the backup file\n\n{USAGE}"))?;
    let bytes = std::fs::read(&file).with_context(|| format!("cannot read {}", file.display()))?;
    let body = base64::engine::general_purpose::STANDARD.encode(&bytes);
    drop(bytes);
    let client = Client::from_profile(profile)?;
    // The header says whether a passphrase or the recovery key opens it; nothing is opened yet.
    let (st, info) = client.send("POST", "/api/v1/data/backup/inspect", Some(&json!({ "file": body })))?;
    if st != 200 {
        bail!("{}", error_text(&info));
    }
    let (field, secret) = sf.resolve(info["wrap"].as_str(), false)?;
    eprintln!("Waiting for your approval in the Mini window...");
    let (status, r) = client.send("POST", "/api/v1/data/restore", Some(&json!({ "file": body, field: secret, "waitMs": WAIT_MS })))?;
    match status {
        200 => {
            let rep = &r["restored"];
            let n = |k: &str| rep[k]["restored"].as_i64().unwrap_or(0);
            let skipped = |k: &str| rep[k]["skipped"].as_i64().unwrap_or(0);
            eprintln!(
                "Restored {} items, {} activity entries, {} requests, {} history entries, {} vault items. Left as they were because they exist here already: {}.",
                n("kv"),
                n("activity"),
                n("requests"),
                n("history"),
                n("vault"),
                ["kv", "activity", "requests", "history", "vault"].iter().map(|k| skipped(k)).sum::<i64>()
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
    fn at_most_one_secret_flag() {
        let mut sf = SecretFlags::default();
        sf.pass_stdin = true;
        sf.key_stdin = true;
        assert!(sf.resolve(None, false).unwrap_err().to_string().contains("one of"));
        // a passphrase flag against a recovery-sealed backup, and the other way round, say so
        let mut sf = SecretFlags::default();
        sf.pass_file = Some("/nonexistent".into());
        assert!(sf.resolve(Some("recovery"), false).unwrap_err().to_string().contains("recovery key"));
        let mut sf = SecretFlags::default();
        sf.key_stdin = true;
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
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }
}
