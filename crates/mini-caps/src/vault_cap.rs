//! `vault` capability for apps: manage metadata, fill a login into a webview, and (host-internal) use a secret.
//! Apps never receive a secret from here.
use crate::util::*;
use crate::vault::Vault;
use mini_contract::*;
use rand::{seq::SliceRandom, Rng};
use serde_json::{json, Value};

pub struct VaultCap;

/// The package id of the Vault app that comes with Mini: the only app that may ask for a full export.
pub const VAULT_APP_ID: &str = "dev.mini.vault";

fn vault_item_id(args: &Value) -> MiniResult<String> {
    let field = if args.get("id").is_some() { "id" } else { "itemId" };
    Ok(arg_str(args, field)?.to_string())
}

fn open_unlocked_vault(dir: &std::path::Path) -> MiniResult<Vault> {
    let vault = Vault::open(dir)?;
    if vault.status().locked {
        return Err(MiniError::forbidden("the vault is locked"));
    }
    Ok(vault)
}

impl Capability for VaultCap {
    fn id(&self) -> &'static str {
        "vault"
    }
    fn ops(&self) -> &'static [&'static str] {
        &[
            "status",
            "list",
            "fill",
            "use",
            "totpCode",
            "create",
            "saveLogin",
            "delete",
            "generatePassword",
            "checkPassword",
            "reuseReport",
            "exportLogins",
        ]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "status" | "list" | "generatePassword" | "checkPassword" | "reuseReport" => SideEffect::None,
            "create" | "saveLogin" => SideEffect::Local,
            "delete" => SideEffect::Destructive,
            // `exportLogins` puts every password in a file outside the vault.
            "fill" | "use" | "totpCode" | "exportLogins" => SideEffect::External,
            _ => SideEffect::External,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            match call.op.as_str() {
                // Whether the vault is locked and how many items it holds, and nothing about any item: no names,
                // sites, kinds or ids (CHANGE_REQUESTS WG-VAULT1). A locked vault reads as zero items, as `list` does.
                "status" => {
                    let dir = call.env.profile_dir();
                    let (locked, count) = blocking(move || {
                        let vault = Vault::open(&dir)?;
                        let locked = vault.status().locked;
                        Ok((locked, if locked { 0 } else { vault.list(None).len() }))
                    })
                    .await?;
                    json(json!({ "locked": locked, "count": count }))
                }
                "list" => {
                    let dir = call.env.profile_dir();
                    let site = opt_str(&call.args, "site").map(str::to_owned);
                    let kind = opt_str(&call.args, "kind").map(str::to_owned);
                    // Opening reads and decrypts the vault file: off the async threads.
                    let (items, locked) = blocking(move || {
                        let vault = Vault::open(&dir)?;
                        let items: Vec<_> = vault
                            .list(site.as_deref())
                            .into_iter()
                            .filter(|m| kind.as_deref().is_none_or(|k| m.kind == k))
                            .collect();
                        Ok((items, vault.status().locked))
                    })
                    .await?;
                    json(json!({ "items": items, "locked": locked }))
                }
                "totpCode" => {
                    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
                        return Err(MiniError::forbidden("agents may not read TOTP codes"));
                    }
                    let id = vault_item_id(&call.args)?;
                    let dir = call.env.profile_dir();
                    let code = blocking(move || {
                        let vault = open_unlocked_vault(&dir)?;
                        let item = vault.reveal(&id)?;
                        match &item.data {
                            crate::vault::VaultData::Login {
                                totp_secret: Some(secret),
                                ..
                            } if !secret.is_empty() => {
                                let now = std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .map_err(|_| {
                                        MiniError::internal("system clock is before Unix epoch")
                                    })?
                                    .as_secs();
                                crate::totp::generate(secret, now)
                            }
                            _ => Err(MiniError::not_found("this login has no TOTP secret")),
                        }
                    })
                    .await?;
                    json(
                        serde_json::to_value(code)
                            .map_err(|_| MiniError::internal("could not serialize TOTP code"))?,
                    )
                }
                "generatePassword" => json(generate_password(&call.args)?),
                "checkPassword" => json(check_password(arg_str(&call.args, "password")?)),
                "create" => {
                    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
                        return Err(MiniError::forbidden("agents may not create vault items directly"));
                    }
                    let item: crate::vault::NewVaultItem = serde_json::from_value(call.args)
                        .map_err(|_| MiniError::invalid("invalid vault item"))?;
                    if item.data.kind() == "portal_token" {
                        return Err(MiniError::forbidden("portal tokens are managed by the portal login flow"));
                    }
                    if let crate::vault::VaultData::Login { totp_secret: Some(secret), .. } = &item.data {
                        if !secret.is_empty() {
                            crate::totp::generate(secret, 0)?;
                        }
                    }
                    let dir = call.env.profile_dir();
                    let meta = blocking(move || {
                        let vault = open_unlocked_vault(&dir)?;
                        vault.create(item)
                    }).await?;
                    json(serde_json::to_value(meta).map_err(|_| MiniError::internal("could not serialize vault item metadata"))?)
                }
                "saveLogin" => {
                    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
                        return Err(MiniError::forbidden("agents may not save logins to the vault"));
                    }
                    let (site, username, password) = save_login_args(&call.args)?;
                    let dir = call.env.profile_dir();
                    blocking(move || save_login(&open_unlocked_vault(&dir)?, site, username, password)).await.map(json)?
                }
                "delete" => {
                    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
                        return Err(MiniError::forbidden("agents may not delete vault items"));
                    }
                    let id = vault_item_id(&call.args)?;
                    let dir = call.env.profile_dir();
                    blocking(move || {
                        let vault = open_unlocked_vault(&dir)?;
                        let item = vault.list(None).into_iter().find(|item| item.id == id)
                            .ok_or_else(|| MiniError::not_found("no such vault item"))?;
                        if item.kind == "portal_token" {
                            return Err(MiniError::forbidden("portal tokens are managed by the portal login flow"));
                        }
                        vault.delete(&id)?;
                        Ok(json!({ "ok": true, "id": id }))
                    }).await.map(json)?
                }
                // Which saved logins share a password: `{groups: [[itemId, …], …]}`. The passwords are compared here;
                // no password, hash or length is in the answer. Refused while locked, and for anyone but the Vault app
                // itself: the answer is a map for trying one stolen password on other sites (the host also checks that
                // it is the copy that comes with Mini: `vault_check` in mini-host).
                "reuseReport" => {
                    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
                        return Err(MiniError::forbidden("agents may not read the reused-password report"));
                    }
                    if !matches!(&call.actor, Actor::App { app_id } if app_id == VAULT_APP_ID) || call.app_id.as_deref() != Some(VAULT_APP_ID) {
                        return Err(MiniError::forbidden("only the Vault app can read which logins share a password"));
                    }
                    let dir = call.env.profile_dir();
                    let groups = blocking(move || crate::vault_export::reuse_groups(&Vault::open(&dir)?)).await?;
                    json(json!({ "groups": groups }))
                }
                // The full export: every login with its password, written by the host to a new file in the person's
                // Downloads folder. The answer is `{ok, count, fileName, folder}`: the passwords never pass through the
                // app, an event or a log. Only the Vault app itself may ask (the host also checks that it is the copy
                // that comes with Mini, and asks the person every time: `vault_check` in mini-host).
                "exportLogins" => {
                    if !matches!(&call.actor, Actor::App { app_id } if app_id == VAULT_APP_ID) || call.app_id.as_deref() != Some(VAULT_APP_ID) {
                        return Err(MiniError::forbidden("only the Vault app can export logins with their passwords"));
                    }
                    let dir = call.env.profile_dir();
                    let done = blocking(move || {
                        let vault = open_unlocked_vault(&dir)?;
                        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|_| MiniError::internal("system clock is before Unix epoch"))?.as_secs();
                        crate::vault_export::export_logins(&vault, &crate::vault_export::downloads_dir()?, now)
                    })
                    .await?;
                    let name = |p: Option<&std::ffi::OsStr>| p.map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                    json(json!({ "ok": true, "count": done.count, "fileName": name(done.path.file_name()), "folder": done.path.parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default() }))
                }
                "fill" => {
                    let webview = arg_str(&call.args, "webviewId")?.to_string();
                    let item_id = arg_str(&call.args, "itemId")?.to_string();
                    let env = call.env.clone();
                    let (username, password, site) = blocking({
                        let item_id = item_id.clone();
                        let dir = env.profile_dir();
                        move || {
                            let vault = Vault::open(&dir)?;
                            if vault.status().locked {
                                return Err(MiniError::forbidden(
                                    "the vault is locked; unlock it to fill a login",
                                ));
                            }
                            let meta = vault.list(None).into_iter().find(|m| m.id == item_id);
                            let site = meta
                                .as_ref()
                                .and_then(|m| m.site.clone())
                                .unwrap_or_default();
                            match meta.map(|m| m.kind).as_deref() {
                                None => return Err(MiniError::not_found("no such vault item")),
                                Some("login") => {}
                                Some(_) => {
                                    return Err(MiniError::invalid(
                                        "only logins can be filled into a page",
                                    ))
                                }
                            }
                            Ok((
                                vault.secret(&item_id, "username")?,
                                vault.secret(&item_id, "password")?,
                                site,
                            ))
                        }
                    })
                    .await?;
                    // The desktop crate implements this op; the secret goes straight into the page and not back to the app.
                    // Routed under the asking app, so the desktop checks that this app owns the page.
                    let asking_app = app_id_of(&call);
                    // `site` is the login's site: the desktop fills only a page on that site.
                    let args = json!({ "id": webview, "username": username, "password": password, "appId": asking_app, "site": site });
                    env.cap(
                        Actor::System,
                        asking_app.clone(),
                        call.context.clone(),
                        "host.webview".into(),
                        "fillCredentials".into(),
                        args,
                    )
                    .await?;
                    json(json!({ "ok": true }))
                }
                "use" => {
                    // Host-internal: only the host itself (system actor) may resolve a secret.
                    if !matches!(call.actor, Actor::System) {
                        return Err(MiniError::forbidden(
                            "vault secrets are never handed to apps",
                        ));
                    }
                    let item = arg_str(&call.args, "itemId")?.to_string();
                    let field = opt_str(&call.args, "field").unwrap_or("key").to_string();
                    let dir = call.env.profile_dir();
                    let value: String =
                        blocking(move || Vault::open(&dir)?.secret(&item, &field)).await?;
                    json(Value::Object(serde_json::Map::from_iter([(
                        "value".to_string(),
                        Value::String(value),
                    )])))
                }
                other => Err(unknown_op("vault", other)),
            }
        })
    }
}

/// `saveLogin {site, username?, password}`: the site as its host, the sign-in name, the password.
fn save_login_args(args: &Value) -> MiniResult<(String, String, String)> {
    let text = |name: &str| match args.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(MiniError::invalid(format!("{name} must be text"))),
    };
    let site = crate::vault::host_of(text("site")?.unwrap_or(""));
    if site.is_empty() || site.len() > 253 || site.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(MiniError::invalid("site must be the address of a website"));
    }
    let username = text("username")?.unwrap_or("").trim().to_string();
    let password = text("password")?.unwrap_or("").to_string();
    if password.is_empty() {
        return Err(MiniError::invalid("password is required"));
    }
    Ok((site, username, password))
}

/// Keep one login per site and sign-in name: create it when there is none, change only the password when it differs
/// (the 2FA secret, the notes and the name stay), and say `unchanged` when the vault already holds this password. The
/// answer is `{status, item}` with the item's metadata; the password is compared here and never handed back.
fn save_login(vault: &Vault, site: String, username: String, password: String) -> MiniResult<Value> {
    use crate::vault::{NewVaultItem, VaultData, VaultItemPatch};
    // With several logins for one sign-in name, the one changed last is the one in use.
    let same = vault.logins_for(&site, &username);
    let meta_json = |meta| serde_json::to_value(meta).map_err(|_| MiniError::internal("could not serialize vault item metadata"));
    for m in &same {
        if matches!(&vault.reveal(&m.id)?.data, VaultData::Login { password: saved, .. } if *saved == password) {
            return Ok(json!({ "status": "unchanged", "item": meta_json(m.clone())? }));
        }
    }
    if let Some(m) = same.first() {
        let mut patch = VaultItemPatch::default();
        patch.fields.insert("password".into(), Value::String(password));
        return Ok(json!({ "status": "updated", "item": meta_json(vault.update(&m.id, patch)?)? }));
    }
    let item = NewVaultItem { name: String::new(), data: VaultData::Login { site, username, password, totp_secret: None, notes: None } };
    Ok(json!({ "status": "created", "item": meta_json(vault.create(item)?)? }))
}

fn option_bool(args: &Value, name: &str, default: bool) -> MiniResult<bool> {
    match args.get(name) {
        None => Ok(default),
        Some(v) => v
            .as_bool()
            .ok_or_else(|| MiniError::invalid(format!("{name} must be a boolean"))),
    }
}
fn option_number(args: &Value, name: &str, default: u64) -> MiniResult<u64> {
    match args.get(name) {
        None => Ok(default),
        Some(v) => v
            .as_u64()
            .ok_or_else(|| MiniError::invalid(format!("{name} must be a positive integer"))),
    }
}
fn generate_password(args: &Value) -> MiniResult<Value> {
    let mut rng = rand::rng();
    if option_bool(args, "passphrase", false)? {
        const WORDS: &[&str] = &[
            "apple", "arch", "bamboo", "beacon", "berry", "birch", "bloom", "blue", "brave",
            "brook", "cabin", "cedar", "cloud", "coral", "crane", "dawn", "delta", "drift",
            "eagle", "earth", "ember", "fern", "field", "flame", "forest", "frost", "garden",
            "glade", "glass", "globe", "gold", "grove", "harbor", "hazel", "hill", "island",
            "jade", "lake", "lemon", "lunar", "maple", "meadow", "mist", "moon", "moss", "north",
            "ocean", "olive", "opal", "orchid", "pearl", "pine", "rain", "river", "rose", "sky",
            "snow", "solar", "stone", "sun", "tiger", "trail", "wave", "willow",
        ];
        let count = option_number(args, "words", 6)?;
        if !(3..=20).contains(&count) {
            return Err(MiniError::invalid("words must be between 3 and 20"));
        }
        let password = (0..count)
            .map(|_| WORDS[rng.random_range(0..WORDS.len())])
            .collect::<Vec<_>>()
            .join("-");
        return Ok(json!({"password": password}));
    }
    let length = option_number(args, "length", 20)? as usize;
    if !(1..=1024).contains(&length) {
        return Err(MiniError::invalid("length must be between 1 and 1024"));
    }
    let mut classes: Vec<&[u8]> = Vec::new();
    for (name, chars, default) in [
        ("uppercase", &b"ABCDEFGHIJKLMNOPQRSTUVWXYZ"[..], true),
        ("lowercase", &b"abcdefghijklmnopqrstuvwxyz"[..], true),
        ("digits", &b"0123456789"[..], true),
        ("symbols", &b"!@#$%^&*()-_=+[]{}?"[..], true),
    ] {
        if option_bool(args, name, default)? {
            classes.push(chars);
        }
    }
    if classes.is_empty() || length < classes.len() {
        return Err(MiniError::invalid(
            "select character classes that fit the requested length",
        ));
    }
    let all: Vec<u8> = classes.iter().flat_map(|c| c.iter().copied()).collect();
    let mut password: Vec<u8> = classes
        .iter()
        .map(|c| c[rng.random_range(0..c.len())])
        .collect();
    while password.len() < length {
        password.push(all[rng.random_range(0..all.len())]);
    }
    password.shuffle(&mut rng);
    Ok(json!({"password": String::from_utf8(password).expect("ASCII password")}))
}
fn check_password(password: &str) -> Value {
    let mut pool = 0u32;
    if password.chars().any(|c| c.is_ascii_lowercase()) {
        pool += 26;
    }
    if password.chars().any(|c| c.is_ascii_uppercase()) {
        pool += 26;
    }
    if password.chars().any(|c| c.is_ascii_digit()) {
        pool += 10;
    }
    if password
        .chars()
        .any(|c| c.is_ascii_punctuation() || c == ' ')
    {
        pool += 33;
    }
    if !password.is_ascii() {
        pool += 32;
    }
    let count = password.chars().count();
    let unique = password
        .chars()
        .collect::<std::collections::HashSet<_>>()
        .len();
    let lower = password.to_lowercase();
    let common = ["password", "123456", "qwerty", "letmein", "admin"]
        .iter()
        .any(|s| lower.contains(s));
    let mut entropy = count as f64 * f64::from(pool.max(1)).log2();
    if common {
        entropy = entropy.min(20.0);
    }
    if unique <= 2 {
        entropy = entropy.min(count as f64);
    }
    let score = if entropy < 28.0 {
        0
    } else if entropy < 36.0 {
        1
    } else if entropy < 60.0 {
        2
    } else if entropy < 80.0 {
        3
    } else {
        4
    };
    let mut suggestions = Vec::new();
    if count < 12 {
        suggestions.push("Use at least 12 characters.");
    }
    if common || unique <= 2 {
        suggestions.push("Avoid common words and repeated characters.");
    }
    if score < 4 {
        suggestions.push("Use a longer random password or passphrase.");
    }
    json!({"entropyBits": (entropy * 10.0).round() / 10.0, "score": score, "label": (["Very weak", "Weak", "Fair", "Strong", "Very strong"][score]), "suggestions": suggestions})
}
