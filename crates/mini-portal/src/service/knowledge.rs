//! Connecting an organisation to its knowledge repository: checks and JSON shapes for `GET`, `PUT` and `DELETE
//! /orgs/{org}/knowledge/repo`. Nothing here runs git; the sync job (and its status) lives in `knowledge::jobs`.
//!
//! The connection is stored as JSON in the repo row: `{"url", "branch", "username", "token"?, "sshKey"?}`. The token
//! follows the provider-key rule of `service::gateway`: it is kept with the config, never read back out, and shown
//! only as `tokenSet` and the last four characters. A `KnRepo` or its `config` is never formatted with `{:?}`.

use super::{audit, find_org};
use crate::knowledge::git::Remote;
use crate::knowledge::indexer::SCOPE_NONE;
use crate::knowledge::MAX_SKIPPED_SHOWN;
use crate::model::{Org, User};
use crate::perm::{self, Perm, Target};
use crate::store::knowledge::{KnFolder, KnRepo};
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// What a client is told when `git` is missing or too old.
pub const GIT_MISSING_REASON: &str = "git 2.31 or newer was not found on the portal machine.";
/// What a client is told when an ssh address comes without a key.
const SSH_NEEDS_KEY: &str = "An SSH address needs an SSH key. Put the key file in the portal's knowledge/keys folder and give its name.";
const MAX_URL_CHARS: usize = 2048;
const MAX_BRANCH_CHARS: usize = 200;
const MAX_USERNAME_CHARS: usize = 100;
const MAX_KEY_NAME_CHARS: usize = 128;
const MIN_TOKEN_CHARS: usize = 8;
const MAX_TOKEN_CHARS: usize = 512;
const DEFAULT_BRANCH: &str = "main";
const DEFAULT_USERNAME: &str = "x-access-token";
/// Where the SSH key files an operator provides sit, under the knowledge folder.
const KEYS_DIR: &str = "keys";
/// Where repositories on the portal's own disk sit, under the knowledge folder.
const LOCAL_DIR: &str = "local";
/// The `known_hosts` file the portal keeps for the hosts it fetches from over SSH.
const KNOWN_HOSTS_FILE: &str = "known_hosts";

/// What kind of address a repository URL is, after it has been checked.
#[derive(Debug, PartialEq)]
enum Address {
    Https { authority: String },
    Ssh,
    Local,
}

fn invalid<T>(message: &str) -> MiniResult<T> {
    Err(MiniError::invalid(message))
}

/// A character that may not appear anywhere in a URL, path or name the portal passes on to git.
fn is_unsafe(c: char) -> bool {
    c.is_control() || c.is_whitespace() || c == '\\'
}

fn host_ok(host: &str) -> bool {
    let mut chars = host.chars();
    host.len() <= 253
        && chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && !host.contains("..")
}

fn user_ok(user: &str) -> bool {
    user.len() <= 64
        && user
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
        && user
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// `host` or `host:port`.
fn host_port_ok(s: &str) -> bool {
    match s.split_once(':') {
        None => host_ok(s),
        Some((host, port)) => {
            host_ok(host)
                && !port.is_empty()
                && port.len() <= 5
                && port.chars().all(|c| c.is_ascii_digit())
                && port.parse::<u16>().is_ok_and(|p| p > 0)
        }
    }
}

/// A path after the host: something after the slash, no query, no fragment, no `..` step.
fn path_ok(path: &str) -> bool {
    path.len() > 1
        && !path.chars().any(|c| is_unsafe(c) || c == '?' || c == '#')
        && !path.split('/').any(|step| step == "..")
}

fn local_name_ok(name: &str) -> bool {
    let mut chars = name.chars();
    name.len() <= 64
        && chars
            .next()
            .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && chars
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

const URL_FORMS: &str =
    "Use https://host/path, ssh://user@host/path, user@host:path or local:name.";

/// Checks a repository address and returns it in the form it is stored (the short ssh form becomes `ssh://`).
fn parse_url(input: &str) -> MiniResult<(String, Address)> {
    let url = input.trim();
    if url.is_empty() || url.chars().count() > MAX_URL_CHARS || url.chars().any(is_unsafe) {
        return invalid(&format!("The repository address is not valid. {URL_FORMS}"));
    }
    let bad = || MiniError::invalid(format!("The repository address is not valid. {URL_FORMS}"));
    if let Some(rest) = url.strip_prefix("https://") {
        let (authority, path) = rest
            .split_once('/')
            .map(|(a, p)| (a, format!("/{p}")))
            .ok_or_else(bad)?;
        if !host_port_ok(authority) || !path_ok(&path) {
            return Err(bad());
        }
        return Ok((
            url.to_string(),
            Address::Https {
                authority: authority.to_ascii_lowercase(),
            },
        ));
    }
    if let Some(rest) = url.strip_prefix("ssh://") {
        let (authority, path) = rest
            .split_once('/')
            .map(|(a, p)| (a, format!("/{p}")))
            .ok_or_else(bad)?;
        let host_part = match authority.split_once('@') {
            Some((user, host)) if user_ok(user) => host,
            Some(_) => return Err(bad()),
            None => authority,
        };
        if !host_port_ok(host_part) || !path_ok(&path) {
            return Err(bad());
        }
        return Ok((url.to_string(), Address::Ssh));
    }
    if let Some(name) = url.strip_prefix("local:") {
        if !local_name_ok(name) {
            return invalid("A local repository is local:name, with a name of lower-case letters, digits, dots, dashes and underscores (at most 64).");
        }
        return Ok((url.to_string(), Address::Local));
    }
    if !url.contains("://") {
        if let Some((user, rest)) = url.split_once('@') {
            if let Some((host, path)) = rest.split_once(':') {
                let path_in_url = if path.starts_with('/') {
                    path.to_string()
                } else {
                    format!("/{path}")
                };
                if user_ok(user) && host_ok(host) && path_ok(&path_in_url) {
                    return Ok((format!("ssh://{user}@{host}{path_in_url}"), Address::Ssh));
                }
            }
        }
    }
    Err(bad())
}

fn parse_branch(input: &str) -> MiniResult<String> {
    let b = input.trim();
    let unsafe_char = |c: char| is_unsafe(c) || matches!(c, ':' | '~' | '^' | '?' | '*' | '[');
    if b.is_empty()
        || b.chars().count() > MAX_BRANCH_CHARS
        || b.starts_with('-')
        || b.starts_with('/')
        || b.ends_with('/')
        || b.ends_with('.')
        || b.contains("..")
        || b.contains("//")
        || b.contains("@{")
        || b.chars().any(unsafe_char)
    {
        return invalid("A branch name is 1 to 200 characters, with no spaces or `..` and not starting with `-`.");
    }
    Ok(b.to_string())
}

fn parse_username(input: &str) -> MiniResult<String> {
    let u = input.trim();
    if u.is_empty()
        || u.chars().count() > MAX_USERNAME_CHARS
        || u.chars().any(|c| is_unsafe(c) || c == ':')
    {
        return invalid("A username is 1 to 100 characters, with no spaces or colons.");
    }
    Ok(u.to_string())
}

fn parse_token(input: &str) -> MiniResult<String> {
    let t = input.trim();
    let n = t.chars().count();
    if !(MIN_TOKEN_CHARS..=MAX_TOKEN_CHARS).contains(&n)
        || t.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return invalid("A token is 8 to 512 characters without spaces.");
    }
    Ok(t.to_string())
}

/// An SSH key is the name of a file in the keys folder, never a path.
fn key_name(input: &str) -> MiniResult<String> {
    let name = input.trim();
    let mut chars = name.chars();
    let ok = name.chars().count() <= MAX_KEY_NAME_CHARS
        && chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        && !name.contains("..");
    if !ok {
        return invalid(
            "An SSH key is the name of a file in the portal's keys folder, not a path.",
        );
    }
    Ok(name.to_string())
}

/// An organisation id is a folder name under `local/`, `keys/` and `clones/`; anything else is refused.
pub(crate) fn check_org_folder(org_id: &str) -> MiniResult<()> {
    if org_id.is_empty()
        || !org_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return invalid("The organisation id cannot name a folder.");
    }
    Ok(())
}

/// The key file for `name`, which must be a regular file that really sits inside the organisation's own keys folder
/// (`keys/<org id>/`). The id comes from the store, never from the request.
fn existing_key(knowledge_root: &Path, org_id: &str, name: &str) -> MiniResult<PathBuf> {
    let missing = || MiniError::invalid("That SSH key is not in the portal's keys folder.");
    check_org_folder(org_id)?;
    let keys =
        std::fs::canonicalize(knowledge_root.join(KEYS_DIR).join(org_id)).map_err(|_| missing())?;
    let file = std::fs::canonicalize(keys.join(name)).map_err(|_| missing())?;
    if file.starts_with(&keys) && file.is_file() {
        Ok(file)
    } else {
        Err(missing())
    }
}

fn text<'a>(config: &'a Value, key: &str) -> Option<&'a str> {
    config.get(key).and_then(Value::as_str)
}

/// `"token"`, `"ssh"` or `"none"`.
fn auth_of(config: &Value) -> &'static str {
    if text(config, "token").is_some() {
        "token"
    } else if text(config, "url").is_some_and(|u| u.starts_with("ssh://")) {
        "ssh"
    } else {
        "none"
    }
}

/// The remote git is to fetch from and the branch, built from a stored config. The checks of `put_repo` run again, so
/// a config edited in the database still cannot name a file outside the keys folder or a path outside `local/`.
pub fn remote_of(
    config: &Value,
    knowledge_root: &Path,
    org_id: &str,
) -> MiniResult<(Remote, String)> {
    let (url, address) = parse_url(text(config, "url").unwrap_or_default())?;
    let branch = parse_branch(text(config, "branch").unwrap_or(DEFAULT_BRANCH))?;
    let remote = match address {
        Address::Https { .. } => Remote::Https {
            url,
            username: parse_username(text(config, "username").unwrap_or(DEFAULT_USERNAME))?,
            token: text(config, "token").map(String::from),
        },
        Address::Ssh => {
            let Some(name) = text(config, "sshKey") else {
                return invalid(SSH_NEEDS_KEY);
            };
            Remote::Ssh {
                url,
                key: Some(existing_key(knowledge_root, org_id, &key_name(name)?)?),
                known_hosts: knowledge_root.join(KNOWN_HOSTS_FILE),
            }
        }
        Address::Local => {
            // A local repository belongs to one organisation: `local/<org id>/<name>`. The id comes from the store.
            check_org_folder(org_id)?;
            let name = url.strip_prefix("local:").unwrap_or_default();
            Remote::Local {
                path: knowledge_root.join(LOCAL_DIR).join(org_id).join(name),
            }
        }
    };
    Ok((remote, branch))
}

/// What a client may see of the connection: everything but the token.
fn repo_json(config: &Value) -> Value {
    let token = text(config, "token");
    json!({
        "url": text(config, "url"),
        "branch": text(config, "branch").unwrap_or(DEFAULT_BRANCH),
        "username": text(config, "username").unwrap_or(DEFAULT_USERNAME),
        "auth": auth_of(config),
        "tokenSet": token.is_some(),
        "tokenHint": token.map(|t| format!("…{}", t.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect::<String>())),
        "sshKey": text(config, "sshKey"),
    })
}

/// The audit detail of a connect or disconnect: the address, the branch and how it signs in, never the token.
fn audit_detail(config: &Value) -> Value {
    json!({"url": text(config, "url"), "branch": text(config, "branch"), "auth": auth_of(config)})
}

/// The organisation, once the caller is known to manage its knowledge repository. Everything else comes after this.
fn manage_org(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Org> {
    let org = find_org(tx, org_key)?;
    perm::require(
        tx,
        user,
        Perm::ManageKnowledge,
        &Target::Org(org.id.clone()),
    )?;
    Ok(org)
}

/// The checks `PUT` and `POST /sync` need before git is looked for, so that a member who may not manage the
/// repository is refused before anything else is said, and one who may is told when git is missing. Returns the
/// organisation id.
pub fn require_manage(
    tx: &mut dyn Tx,
    user: &User,
    org_key: &str,
    git_ok: bool,
) -> MiniResult<String> {
    let org = manage_org(tx, user, org_key)?;
    if !git_ok {
        return invalid(GIT_MISSING_REASON);
    }
    Ok(org.id)
}

/// `POST /orgs/{org}/knowledge/repo/sync`: the checks of [`require_manage`], and a repository must be connected.
/// Returns the organisation id.
pub fn sync_target(
    tx: &mut dyn Tx,
    user: &User,
    org_key: &str,
    git_ok: bool,
) -> MiniResult<String> {
    let org_id = require_manage(tx, user, org_key, git_ok)?;
    if tx.kn_repo(&org_id)?.is_none() {
        return invalid("No knowledge repository is connected.");
    }
    Ok(org_id)
}

/// The folders to list as unattached: each workspace or project folder that matched nothing, but not a project
/// folder inside a workspace folder that is already listed. Sorted.
fn unattached(folders: &[KnFolder]) -> Vec<String> {
    let none: BTreeSet<&str> = folders
        .iter()
        .filter(|f| f.scope_kind == SCOPE_NONE)
        .map(|f| f.path.as_str())
        .collect();
    none.iter()
        .filter(|p| {
            let parts: Vec<&str> = p.split('/').collect();
            match parts.as_slice() {
                ["workspaces", _] => true,
                ["workspaces", ws, "projects", _] => {
                    !none.contains(format!("workspaces/{ws}").as_str())
                }
                _ => false,
            }
        })
        .map(|p| p.to_string())
        .collect()
}

/// `GET /orgs/{org}/knowledge/repo`. `syncing` says whether a sync of the organisation (by id) is running.
pub fn repo_view(
    tx: &mut dyn Tx,
    user: &User,
    org_key: &str,
    git_ok: bool,
    syncing: impl Fn(&str) -> bool,
) -> MiniResult<Value> {
    let org = manage_org(tx, user, org_key)?;
    let mut out = Map::new();
    out.insert("available".into(), json!(git_ok));
    if !git_ok {
        out.insert("reason".into(), json!(GIT_MISSING_REASON));
    }
    let Some(repo) = tx.kn_repo(&org.id)? else {
        out.insert("connected".into(), json!(false));
        return Ok(Value::Object(out));
    };
    let (entries, folders) = tx.kn_counts(&org.id)?;
    let (skipped, skipped_total) = tx.kn_skipped(&org.id, MAX_SKIPPED_SHOWN)?;
    let rows = tx.kn_folders(&org.id)?;
    // A broken `ACCESS` file is listed once, at its own folder; the folders below carry the same fault. The root is
    // always listed: a broken manifest is a fault of the root alone, whatever its rules come from.
    let faults: Vec<Value> = rows
        .iter()
        .filter(|f| f.path.is_empty() || f.rules_from == f.path)
        .filter_map(|f| {
            f.fault
                .as_ref()
                .map(|fault| json!({"folder": f.path, "message": fault}))
        })
        .collect();
    let last_error = repo
        .last_error
        .as_ref()
        .map(|message| json!({"at": repo.last_error_at, "message": message}));
    let rest = json!({
        "connected": true,
        "syncing": syncing(&org.id),
        "repo": repo_json(&repo.config),
        "indexedCommit": repo.indexed_commit,
        "lastSyncAt": repo.last_sync_at,
        "lastError": last_error,
        "unreachableSince": repo.unreachable_since,
        "counts": {"entries": entries, "folders": folders},
        "skipped": skipped.into_iter().map(|(path, reason)| json!({"path": path, "reason": reason})).collect::<Vec<_>>(),
        "skippedTotal": skipped_total,
        "faults": faults,
        "unattached": unattached(&rows),
    });
    if let Value::Object(rest) = rest {
        out.extend(rest);
    }
    Ok(Value::Object(out))
}

/// What `PUT` does with `token`.
enum TokenChange {
    Keep,
    Remove,
    Set(String),
}

fn token_change(obj: &Map<String, Value>) -> MiniResult<TokenChange> {
    // Absent keeps the stored token; null or "" removes it; a string replaces it. The token is never read back out.
    match obj.get("token") {
        None => Ok(TokenChange::Keep),
        Some(Value::Null) => Ok(TokenChange::Remove),
        Some(Value::String(s)) if s.is_empty() => Ok(TokenChange::Remove),
        Some(Value::String(s)) => Ok(TokenChange::Set(parse_token(s)?)),
        Some(_) => invalid("token must be a string or null."),
    }
}

/// An optional text field: absent or null is `None`, anything but a string is refused.
fn optional_text<'a>(obj: &'a Map<String, Value>, key: &str) -> MiniResult<Option<&'a str>> {
    match obj.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => invalid(&format!("{key} must be a string.")),
    }
}

/// `PUT /orgs/{org}/knowledge/repo`: connects the repository, or changes the connection. `url`, `branch` and
/// `username` replace what was there; `token` is kept when left out.
pub fn put_repo(
    tx: &mut dyn Tx,
    user: &User,
    org_key: &str,
    body: &Value,
    knowledge_root: &Path,
) -> MiniResult<Value> {
    let org = manage_org(tx, user, org_key)?;
    let Some(obj) = body.as_object() else {
        return invalid("Send a JSON object.");
    };
    let Some(url_in) = obj.get("url").and_then(Value::as_str) else {
        return invalid("url is required.");
    };
    let (url, address) = parse_url(url_in)?;
    let branch = parse_branch(optional_text(obj, "branch")?.unwrap_or(DEFAULT_BRANCH))?;
    let username = parse_username(optional_text(obj, "username")?.unwrap_or(DEFAULT_USERNAME))?;
    let ssh_key = optional_text(obj, "sshKey")?
        .filter(|s| !s.is_empty())
        .map(key_name)
        .transpose()?;
    let change = token_change(obj)?;
    if ssh_key.is_some() && matches!(change, TokenChange::Set(_)) {
        return invalid("Use a token or an SSH key, not both.");
    }
    if ssh_key.is_some() && address != Address::Ssh {
        return invalid("An SSH key goes with an ssh:// or user@host:path address.");
    }
    if matches!(change, TokenChange::Set(_)) && !matches!(address, Address::Https { .. }) {
        return invalid("A token goes with an https:// address.");
    }
    let prev = tx.kn_repo(&org.id)?;
    // An ssh address always signs in with a key from the keys folder, never with whatever the portal's own user has.
    // Leaving `sshKey` out keeps the stored one; null or "" (removing it) leaves none, which is refused.
    let ssh_key = if address == Address::Ssh {
        let kept = if obj.contains_key("sshKey") {
            None
        } else {
            prev.as_ref()
                .and_then(|r| text(&r.config, "sshKey"))
                .map(String::from)
        };
        match ssh_key.or(kept) {
            Some(name) => Some(name),
            None => return invalid(SSH_NEEDS_KEY),
        }
    } else {
        None
    };
    if let Some(name) = &ssh_key {
        existing_key(knowledge_root, &org.id, name)?;
    }
    let token = match (&address, change) {
        (Address::Https { .. }, TokenChange::Set(t)) => Some(t),
        (_, TokenChange::Set(_) | TokenChange::Remove)
        | (Address::Ssh | Address::Local, TokenChange::Keep) => None,
        (Address::Https { authority }, TokenChange::Keep) => {
            let stored = prev
                .as_ref()
                .and_then(|r| text(&r.config, "token").map(String::from));
            if stored.is_some() {
                // A kept token is only ever sent to the host it was saved for.
                let same_host = prev
                    .as_ref()
                    .and_then(|r| text(&r.config, "url"))
                    .and_then(|u| parse_url(u).ok())
                    .is_some_and(|(_, a)| {
                        a == Address::Https {
                            authority: authority.clone(),
                        }
                    });
                if !same_host {
                    return invalid("The address is on a different host from the one the token was saved for. Send the token again, or send token as null to remove it.");
                }
            }
            stored
        }
    };

    let mut config = Map::new();
    config.insert("url".into(), json!(url));
    config.insert("branch".into(), json!(branch));
    config.insert("username".into(), json!(username));
    if let Some(t) = token {
        config.insert("token".into(), json!(t));
    }
    if let Some(k) = ssh_key {
        config.insert("sshKey".into(), json!(k));
    }
    let config = Value::Object(config);
    // The stored config has to be one the sync job can use.
    remote_of(&config, knowledge_root, &org.id)?;

    let same_source = prev.as_ref().is_some_and(|r| {
        text(&r.config, "url") == text(&config, "url")
            && text(&r.config, "branch") == text(&config, "branch")
    });
    let same_config = prev.as_ref().is_some_and(|r| r.config == config);
    if prev.is_some() && !same_source {
        // A different repository or branch: the old index rows go with it, so an empty `indexed_commit` always means
        // an empty index.
        tx.kn_delete_repo(&org.id)?;
    }
    let row = match prev {
        // Same repository and branch: the index still describes it. A new credential only makes the old error stale.
        Some(old) if same_source => KnRepo {
            config: config.clone(),
            last_error: if same_config { old.last_error } else { None },
            last_error_at: if same_config { old.last_error_at } else { None },
            unreachable_since: if same_config {
                old.unreachable_since
            } else {
                None
            },
            updated_by: user.id.clone(),
            updated_at: now_ms(),
            ..old
        },
        _ => KnRepo {
            org_id: org.id.clone(),
            config: config.clone(),
            indexed_commit: None,
            folders_digest: None,
            last_sync_at: None,
            last_error: None,
            last_error_at: None,
            unreachable_since: None,
            updated_by: user.id.clone(),
            updated_at: now_ms(),
        },
    };
    tx.kn_put_repo(&row)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "knowledge.repo.connect",
        "knowledge",
        &org.id,
        audit_detail(&config),
    )?;
    Ok(json!({"connected": true, "repo": repo_json(&config)}))
}

/// `DELETE /orgs/{org}/knowledge/repo`: removes the connection and every index row of the organisation (and no other
/// organisation's). Returns the organisation id so the route can remove the clone. Harmless when nothing is connected.
pub fn delete_repo(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<String> {
    let org = manage_org(tx, user, org_key)?;
    if let Some(repo) = tx.kn_repo(&org.id)? {
        tx.kn_delete_repo(&org.id)?;
        audit(
            tx,
            Some(&org.id),
            Some(user),
            "knowledge.repo.disconnect",
            "knowledge",
            &org.id,
            audit_detail(&repo.config),
        )?;
    }
    Ok(org.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_local_remote_resolves_inside_the_organisations_own_folder() {
        let root = Path::new("/data/knowledge");
        let config = json!({"url": "local:notes", "branch": "main"});
        let path_of = |org: &str| match remote_of(&config, root, org).unwrap().0 {
            Remote::Local { path } => path,
            other => panic!("{other:?}"),
        };
        assert_eq!(path_of("org_a"), root.join("local/org_a/notes"));
        assert_eq!(path_of("org_b"), root.join("local/org_b/notes"));
        assert!(remote_of(&config, root, "../x").is_err());
        assert!(remote_of(&config, root, "").is_err());
    }

    #[test]
    fn a_stored_ssh_connection_without_a_key_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("keys/org_a")).unwrap();
        std::fs::write(root.join("keys/org_a/k"), "k").unwrap();
        let config = json!({"url": "ssh://git@h.example.test/r.git", "branch": "main"});
        assert!(remote_of(&config, root, "org_a").is_err());
        let keyed =
            json!({"url": "ssh://git@h.example.test/r.git", "branch": "main", "sshKey": "k"});
        assert!(remote_of(&keyed, root, "org_a").is_ok());
    }

    /// A store with one organisation `acme` (id `a`) and an operator, which may manage its repository.
    fn store(dir: &Path) -> (crate::store::Store, User) {
        use crate::store::sqlite::SqliteBackend;
        let path = dir.join("portal.db");
        let backend = SqliteBackend::open(&path, 1).unwrap();
        rusqlite::Connection::open(&path)
            .unwrap()
            .execute_batch(
                "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('usr_u','u@b.c','U','x',1,1);
                 INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('a','acme','Acme',1,'usr_u');",
            )
            .unwrap();
        let user = User {
            id: "usr_u".into(),
            email: "u@b.c".into(),
            name: "U".into(),
            is_operator: true,
            created_at: 1,
        };
        (crate::store::Store::new(std::sync::Arc::new(backend)), user)
    }

    async fn rows(s: &crate::store::Store) -> (crate::store::knowledge::KnRepo, usize, bool, i64) {
        s.write(|tx| {
            Ok((
                tx.kn_repo("a")?.unwrap(),
                tx.kn_folders("a")?.len(),
                tx.kn_entry("a", "org/a.md")?.is_some(),
                tx.kn_skipped("a", 10)?.1,
            ))
        })
        .await
        .unwrap()
    }

    /// Pretend a sync indexed organisation `a`: a commit, a folder, an entry, a skipped file and an error.
    async fn seed_index(store: &crate::store::Store) {
        use crate::store::knowledge::{KnEntry, KnEntryHead, KnFolder};
        store
            .write(|tx| {
                let mut repo = tx.kn_repo("a")?.unwrap();
                repo.indexed_commit = Some("c1".into());
                repo.last_error = Some("boom".into());
                repo.last_error_at = Some(3);
                tx.kn_put_repo(&repo)?;
                tx.kn_replace_folders(
                    "a",
                    &[KnFolder {
                        org_id: "a".into(),
                        path: "org".into(),
                        scope_kind: "org".into(),
                        scope_id: None,
                        ws_id: None,
                        rules: json!({}),
                        rules_from: "default".into(),
                        fault: None,
                        commit_id: "c1".into(),
                    }],
                )?;
                tx.kn_upsert_entry(&KnEntry {
                    org_id: "a".into(),
                    head: KnEntryHead {
                        path: "org/a.md".into(),
                        folder: "org".into(),
                        title: "A".into(),
                        kind: "note".into(),
                        share: None,
                        pin: None,
                        url: None,
                        commit_id: "c1".into(),
                        author: "x".into(),
                        updated_at: 1,
                    },
                    body: "text".into(),
                })?;
                tx.kn_set_skipped("a", "big.md", Some("too large"))
            })
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn a_new_repository_or_branch_empties_the_index_and_a_new_credential_keeps_it() {
        let dir = tempfile::tempdir().unwrap();
        let (store, user) = store(dir.path());
        let root = dir.path().to_path_buf();
        let put = |body: Value| {
            let (user, root) = (user.clone(), root.clone());
            store.write(move |tx| put_repo(tx, &user, "acme", &body, &root))
        };
        put(json!({"url": "https://git.acme.test/k.git", "token": "ghp_abcdefgh1234"}))
            .await
            .unwrap();
        seed_index(&store).await;
        // Only the token changes: the index stays, and the old error goes.
        put(json!({"url": "https://git.acme.test/k.git", "token": "ghp_newtoken5678"}))
            .await
            .unwrap();
        let (repo, folders, entry, skipped) = rows(&store).await;
        assert_eq!(repo.indexed_commit.as_deref(), Some("c1"));
        assert!(repo.last_error.is_none());
        assert_eq!((folders, entry, skipped), (1, true, 1));

        // A different branch: everything of the old repository goes, down to the entries.
        put(json!({"url": "https://git.acme.test/k.git", "branch": "dev"}))
            .await
            .unwrap();
        let (repo, folders, entry, skipped) = rows(&store).await;
        assert!(repo.indexed_commit.is_none() && repo.last_error.is_none());
        assert_eq!((folders, entry, skipped), (0, false, 0));
    }

    #[tokio::test]
    async fn a_new_url_empties_the_index() {
        let dir = tempfile::tempdir().unwrap();
        let (store, user) = store(dir.path());
        let root = dir.path().to_path_buf();
        let put = |body: Value| {
            let (user, root) = (user.clone(), root.clone());
            store.write(move |tx| put_repo(tx, &user, "acme", &body, &root))
        };
        put(json!({"url": "https://git.acme.test/k.git", "token": "ghp_abcdefgh1234"}))
            .await
            .unwrap();
        seed_index(&store).await;
        let (repo, folders, entry, skipped) = rows(&store).await;
        assert!(repo.indexed_commit.is_some() && repo.last_error.is_some());
        assert_eq!((folders, entry, skipped), (1, true, 1));
        // Only the url changes; the branch stays `main`.
        put(json!({"url": "https://git.acme.test/other.git", "token": "ghp_abcdefgh1234"}))
            .await
            .unwrap();
        let (repo, folders, entry, skipped) = rows(&store).await;
        assert_eq!(repo.config["branch"], "main");
        assert!(repo.indexed_commit.is_none() && repo.last_error.is_none());
        assert!(repo.unreachable_since.is_none());
        assert_eq!((folders, entry, skipped), (0, false, 0));
    }

    #[test]
    fn a_stored_ssh_key_resolves_inside_the_organisations_own_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let keys = |org: &str| root.join("keys").join(org);
        std::fs::create_dir_all(keys("org_a")).unwrap();
        std::fs::write(keys("org_a").join("deploy_key"), "k").unwrap();
        let config = json!({"url": "ssh://git@h.example.test/r.git", "sshKey": "deploy_key"});
        match remote_of(&config, root, "org_a").unwrap().0 {
            Remote::Ssh { key, .. } => assert_eq!(
                key.unwrap(),
                std::fs::canonicalize(keys("org_a").join("deploy_key")).unwrap()
            ),
            other => panic!("{other:?}"),
        }
        // The key exists only under another organisation's id: refused, as is a missing folder.
        assert!(remote_of(&config, root, "org_b").is_err());
        std::fs::create_dir_all(keys("org_b")).unwrap();
        assert!(remote_of(&config, root, "org_b").is_err());
        assert!(remote_of(&config, root, "../org_a").is_err());
        // A key directly in `keys/` is nobody's.
        std::fs::write(root.join("keys").join("shared"), "k").unwrap();
        let shared = json!({"url": "ssh://git@h.example.test/r.git", "sshKey": "shared"});
        assert!(remote_of(&shared, root, "org_a").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_key_link_into_another_organisations_folder_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let (a, b) = (root.join("keys/org_a"), root.join("keys/org_b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        std::fs::write(a.join("deploy_key"), "k").unwrap();
        std::os::unix::fs::symlink(a.join("deploy_key"), b.join("deploy_key")).unwrap();
        let config = json!({"url": "ssh://git@h.example.test/r.git", "sshKey": "deploy_key"});
        assert!(remote_of(&config, root, "org_a").is_ok());
        assert!(remote_of(&config, root, "org_b").is_err());
    }
}
