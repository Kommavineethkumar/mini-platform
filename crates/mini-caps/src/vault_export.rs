//! Two things the `vault` capability does with saved passwords without handing one to an app (CONTRACT § 3):
//!
//! * the reuse report: which saved logins share a password, as groups of item ids. The passwords are compared here and
//!   nothing derived from one (no hash, no length) is in the answer;
//! * the full export: every login with its password, written by the host straight to a new file in the person's
//!   Downloads folder. The app that asked gets the file's name and a count, never the text of the file.
//!
//! The file is CSV in the column layout the Vault app's importer reads back (`apps/vault/src/transferCore.ts`).
use crate::util::home_dir;
use crate::vault::{Vault, VaultData};
use mini_contract::*;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

/// The header row of a full export. The importer recognises exactly this row as Vault's own file, and only then takes
/// the leading apostrophe [`plain_cell`] adds back off.
pub const EXPORT_HEADER: [&str; 6] = ["name", "url", "username", "password", "totp", "note"];

fn need_unlocked(vault: &Vault) -> MiniResult<()> {
    if vault.status().locked {
        return Err(MiniError::forbidden("the vault is locked"));
    }
    Ok(())
}

/// The saved logins that share a password with another saved login: one group of item ids per shared password, each
/// group and the list of groups in the vault's own order. A login that shares with nobody is in no group.
pub fn reuse_groups(vault: &Vault) -> MiniResult<Vec<Vec<String>>> {
    need_unlocked(vault)?;
    // The items are wiped when they drop at the end of this function; the map only borrows from them.
    let items = vault.export_all()?;
    let mut order: Vec<&str> = Vec::new();
    let mut by_password: HashMap<&str, Vec<String>> = HashMap::new();
    for item in &items {
        if let VaultData::Login { password, .. } = &item.data {
            let ids = by_password.entry(password.as_str()).or_insert_with(|| {
                order.push(password.as_str());
                Vec::new()
            });
            ids.push(item.id.clone());
        }
    }
    Ok(order.into_iter().filter_map(|password| by_password.remove(password)).filter(|ids| ids.len() > 1).collect())
}

/// How many logins a full export would write. Zero while locked.
pub fn login_count(vault: &Vault) -> usize {
    vault.list(None).iter().filter(|m| m.kind == "login").count()
}

/// A cell a spreadsheet would run as a formula is written as text: a leading apostrophe. A cell that already starts
/// with an apostrophe gets one more, so taking one off again (Vault's importer does, for this file only) is exact.
fn plain_cell(value: &str) -> Zeroizing<String> {
    let mut out = Zeroizing::new(String::with_capacity(value.len() + 1));
    if value.starts_with(['=', '+', '-', '@', '\t', '\r', '\'']) {
        out.push('\'');
    }
    out.push_str(value);
    out
}

fn push_field(out: &mut String, value: &str) {
    let cell = plain_cell(value);
    let quote = cell.contains(['"', ',', '\r', '\n', ';', '\t']) || cell.starts_with(char::is_whitespace) || cell.ends_with(char::is_whitespace);
    if !quote {
        out.push_str(&cell);
        return;
    }
    out.push('"');
    for c in cell.chars() {
        if c == '"' {
            out.push('"');
        }
        out.push(c);
    }
    out.push('"');
}

/// Every login as CSV text (UTF-8 with a byte-order mark, CRLF line ends) and how many there are. Needs an unlocked
/// vault. API keys, notes and portal tokens are not logins and are not written.
pub fn logins_csv(vault: &Vault) -> MiniResult<(Zeroizing<String>, usize)> {
    need_unlocked(vault)?;
    let items = vault.export_all()?;
    // Sized up front: a text that grows by reallocation would leave copies of the passwords behind in freed memory.
    let size: usize = items
        .iter()
        .map(|item| match &item.data {
            VaultData::Login { site, username, password, totp_secret, notes } => {
                let text = item.name.len() + site.len() + username.len() + password.len() + totp_secret.as_ref().map_or(0, String::len) + notes.as_ref().map_or(0, String::len);
                // Every character doubled (quotes), two quotes and an apostrophe per field, separators and the line end.
                text * 2 + 6 * 3 + 8
            }
            _ => 0,
        })
        .sum();
    let mut out = Zeroizing::new(String::with_capacity(size + 64));
    out.push('\u{feff}');
    out.push_str(&EXPORT_HEADER.join(","));
    out.push_str("\r\n");
    let mut count = 0;
    for item in &items {
        let VaultData::Login { site, username, password, totp_secret, notes } = &item.data else { continue };
        let fields = [item.name.as_str(), site, username, password, totp_secret.as_deref().unwrap_or(""), notes.as_deref().unwrap_or("")];
        for (i, field) in fields.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            push_field(&mut out, field);
        }
        out.push_str("\r\n");
        count += 1;
    }
    Ok((out, count))
}

/// Where a full export is written: the person's Downloads folder (the folder the Browser's downloads go to).
pub fn downloads_dir() -> MiniResult<PathBuf> {
    std::env::var_os("XDG_DOWNLOAD_DIR")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| home_dir().map(|home| home.join("Downloads")))
        .ok_or_else(|| MiniError::internal("Mini could not find your Downloads folder."))
}

/// The civil date (UTC) of a Unix time, for the file's name.
fn ymd(unix_secs: u64) -> (i64, u32, u32) {
    let z = i64::try_from(unix_secs / 86_400).unwrap_or(0) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = u32::try_from(doy - (153 * mp + 2) / 5 + 1).unwrap_or(1);
    let month = u32::try_from(if mp < 10 { mp + 3 } else { mp - 9 }).unwrap_or(1);
    (yoe + era * 400 + i64::from(month <= 2), month, day)
}

/// Most copies of one day's export kept side by side before the person is asked to tidy up.
const MAX_SAME_DAY: u32 = 50;

/// Write `text` to a new file in `dir`, private to the person where the system allows it (mode 0600). A file that is
/// already there is never replaced or followed (a link included): the name gets a number instead. Answers the path.
fn write_new(dir: &Path, text: &[u8], unix_secs: u64) -> MiniResult<PathBuf> {
    std::fs::create_dir_all(dir).map_err(|_| MiniError::internal("Mini could not open your Downloads folder."))?;
    let (y, m, d) = ymd(unix_secs);
    for n in 1..=MAX_SAME_DAY {
        let name = if n == 1 { format!("vault-logins-{y:04}-{m:02}-{d:02}.csv") } else { format!("vault-logins-{y:04}-{m:02}-{d:02} ({n}).csv") };
        let path = dir.join(name);
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = match opts.open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err(MiniError::internal("Mini could not create the file in your Downloads folder.")),
        };
        if file.write_all(text).and_then(|()| file.sync_all()).is_err() {
            drop(file);
            // Half a file of passwords is not left behind.
            let _ = std::fs::remove_file(&path);
            return Err(MiniError::internal("Mini could not finish writing the file. Check that the disk has room."));
        }
        return Ok(path);
    }
    Err(MiniError::new(ErrorCode::Conflict, "Your Downloads folder already holds many vault exports from today. Delete the ones you no longer need, then try again."))
}

/// What a finished export tells the app: where the file is and how many logins it holds. No part of the file.
#[derive(Debug, Clone, PartialEq)]
pub struct Exported {
    pub path: PathBuf,
    pub count: usize,
}

/// The full export: every login with its password into a new file in `dir`. Refused while locked and when there is no
/// login to write (nothing is created then).
pub fn export_logins(vault: &Vault, dir: &Path, unix_secs: u64) -> MiniResult<Exported> {
    let (text, count) = logins_csv(vault)?;
    if count == 0 {
        return Err(MiniError::not_found("there are no logins to export"));
    }
    let path = write_new(dir, text.as_bytes(), unix_secs)?;
    Ok(Exported { path, count })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::NewVaultItem;
    use serde_json::json;

    fn add(vault: &Vault, item: serde_json::Value) -> String {
        vault.create(serde_json::from_value::<NewVaultItem>(item).unwrap()).unwrap().id
    }
    fn login(vault: &Vault, site: &str, password: &str) -> String {
        add(vault, json!({ "kind": "login", "site": site, "username": "ava", "password": password }))
    }

    #[test]
    fn reuse_groups_name_the_logins_that_share_a_password_and_nothing_else() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::open(tmp.path()).unwrap();
        assert!(reuse_groups(&vault).unwrap().is_empty());
        let mail = login(&vault, "mail.example", "Tr0ub4dor-shared");
        let _bank = login(&vault, "bank.example", "bank-only");
        let shop = login(&vault, "shop.example", "Tr0ub4dor-shared");
        let a = login(&vault, "a.example", "second-shared");
        let b = login(&vault, "b.example", "second-shared");
        let forum = login(&vault, "forum.example", "Tr0ub4dor-shared");
        // An API key or a note with the same text is not a login and is not compared.
        add(&vault, json!({ "kind": "api_key", "provider": "x", "key": "bank-only" }));
        add(&vault, json!({ "kind": "note", "text": "bank-only" }));
        let groups = reuse_groups(&vault).unwrap();
        assert_eq!(groups, vec![vec![mail, shop, forum], vec![a, b]]);
        let text = serde_json::to_string(&groups).unwrap();
        assert!(!text.contains("shared") && !text.contains("bank-only"));
    }

    #[test]
    fn a_locked_vault_gives_no_report_and_no_export() {
        let tmp = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let vault = Vault::open(tmp.path()).unwrap();
        vault.set_passphrase(Some("correct horse battery")).unwrap();
        login(&vault, "mail.example", "pw-1");
        vault.lock();
        assert_eq!(reuse_groups(&vault).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(export_logins(&vault, out.path(), 0).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 0);
        assert_eq!(login_count(&vault), 0);
    }

    #[test]
    fn the_export_holds_every_login_in_the_layout_the_importer_reads() {
        let tmp = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let vault = Vault::open(tmp.path()).unwrap();
        add(&vault, json!({ "kind": "login", "name": "Mail, \"main\"", "site": "https://mail.example", "username": "ava", "password": "p,a\"ss\nword", "totpSecret": "JBSWY3DPEHPK3PXP", "notes": "two\nlines" }));
        add(&vault, json!({ "kind": "login", "name": "=HYPERLINK(\"http://evil.example\")", "site": "bank.example", "username": "+15550100", "password": "-starts-with-dash" }));
        add(&vault, json!({ "kind": "login", "site": "shop.example", "username": "", "password": "'quoted start" }));
        add(&vault, json!({ "kind": "login", "site": "pad.example", "username": "ava", "password": " spaces " }));
        add(&vault, json!({ "kind": "api_key", "provider": "x", "key": "sk-not-a-login" }));
        add(&vault, json!({ "kind": "note", "text": "note-not-a-login" }));
        assert_eq!(login_count(&vault), 4);
        // 2026-12-16 12:00 UTC
        let done = export_logins(&vault, out.path(), 1_797_422_400).unwrap();
        assert_eq!(done.count, 4);
        assert_eq!(done.path, out.path().join("vault-logins-2026-12-16.csv"));
        let text = std::fs::read_to_string(&done.path).unwrap();
        let expected = concat!(
            "\u{feff}name,url,username,password,totp,note\r\n",
            "\"Mail, \"\"main\"\"\",https://mail.example,ava,\"p,a\"\"ss\nword\",JBSWY3DPEHPK3PXP,\"two\nlines\"\r\n",
            "\"'=HYPERLINK(\"\"http://evil.example\"\")\",bank.example,'+15550100,'-starts-with-dash,,\r\n",
            "shop.example,shop.example,,''quoted start,,\r\n",
            "pad.example,pad.example,ava,\" spaces \",,\r\n",
        );
        assert_eq!(text, expected);
        assert!(!text.contains("sk-not-a-login") && !text.contains("note-not-a-login"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&done.path).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn an_export_never_replaces_or_follows_a_file_that_is_already_there() {
        let tmp = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let vault = Vault::open(tmp.path()).unwrap();
        login(&vault, "mail.example", "pw-1");
        let first = out.path().join("vault-logins-2026-12-16.csv");
        std::fs::write(&first, "mine").unwrap();
        #[cfg(unix)]
        {
            let elsewhere = out.path().join("elsewhere.txt");
            std::os::unix::fs::symlink(&elsewhere, out.path().join("vault-logins-2026-12-16 (2).csv")).unwrap();
            let done = export_logins(&vault, out.path(), 1_797_422_400).unwrap();
            assert_eq!(done.path, out.path().join("vault-logins-2026-12-16 (3).csv"));
            assert!(!elsewhere.exists(), "a link in the folder was followed");
        }
        #[cfg(not(unix))]
        assert_eq!(export_logins(&vault, out.path(), 1_797_422_400).unwrap().path, out.path().join("vault-logins-2026-12-16 (2).csv"));
        assert_eq!(std::fs::read_to_string(&first).unwrap(), "mine");
    }

    #[test]
    fn a_vault_with_no_logins_writes_no_file() {
        let tmp = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let vault = Vault::open(tmp.path()).unwrap();
        add(&vault, json!({ "kind": "note", "text": "only a note" }));
        assert_eq!(export_logins(&vault, out.path(), 0).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 0);
    }

    #[test]
    fn the_file_is_named_by_the_date_across_month_and_leap_edges() {
        assert_eq!(ymd(0), (1970, 1, 1));
        assert_eq!(ymd(951_782_400), (2000, 2, 29));
        assert_eq!(ymd(1_709_251_199), (2024, 2, 29));
        assert_eq!(ymd(1_709_251_200), (2024, 3, 1));
        assert_eq!(ymd(1_798_761_599), (2026, 12, 31));
        assert_eq!(ymd(1_798_761_600), (2027, 1, 1));
    }
}
