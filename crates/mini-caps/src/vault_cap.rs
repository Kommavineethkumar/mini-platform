//! `vault` capability for apps: list metadata, fill a login into a webview, and (host-internal) use a secret.
//! Apps never receive a secret from here.
use crate::util::*;
use crate::vault::Vault;
use mini_contract::*;
use serde_json::{json, Value};

pub struct VaultCap;

impl Capability for VaultCap {
    fn id(&self) -> &'static str {
        "vault"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["list", "fill", "use"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "list" => SideEffect::None,
            _ => SideEffect::External,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            match call.op.as_str() {
                "list" => {
                    let vault = Vault::open(&call.env.profile_dir())?;
                    let site = opt_str(&call.args, "site");
                    let kind = opt_str(&call.args, "kind");
                    let items: Vec<_> = vault
                        .list(site)
                        .into_iter()
                        .filter(|m| kind.is_none_or(|k| m.kind == k))
                        .collect();
                    json(json!({ "items": items, "locked": vault.status().locked }))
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
                            let site = meta.as_ref().and_then(|m| m.site.clone()).unwrap_or_default();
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
