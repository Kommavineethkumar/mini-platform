//! All two-factor codes at once, and a setup key for a login that is there. A saved key is used here and never leaves: the answers
//! hold codes, times and metadata. One call answers for every login, so one question covers what the screen shows.
use crate::util::*;
use crate::vault::{minis_own, Vault, VaultData, VaultItemPatch};
use crate::vault_cap::{open_unlocked_vault, option_bool, vault_item_id};
use mini_contract::*;
use serde_json::{json, Map, Value};

fn now_secs() -> MiniResult<u64> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .map_err(|_| MiniError::internal("system clock is before Unix epoch"))
}

/// The code of each login that has a setup key, with the one that comes after it. What is deleted is not among them.
fn codes(vault: &Vault, now: u64) -> Vec<Value> {
    let with = vault
        .list(None)
        .into_iter()
        .filter(|m| m.has_totp && m.kind == "login" && !minis_own(&m.kind, m.username.as_deref()));
    with.map(|m| {
        let made = vault.reveal(&m.id).and_then(|item| match &item.data {
            VaultData::Login { totp_secret: Some(secret), .. } => {
                let code = crate::totp::generate(secret, now)?;
                let next = crate::totp::generate(secret, now + code.seconds_remaining)?;
                Ok((code, next.code))
            }
            _ => Err(MiniError::not_found("this login has no TOTP secret")),
        });
        match made {
            Ok((c, next)) => json!({ "id": m.id, "code": c.code, "next": next, "digits": c.digits, "period": c.period, "secondsRemaining": c.seconds_remaining }),
            // A key that cannot be read, from an import: shown as such, and the others still show.
            Err(_) => json!({ "id": m.id, "error": "unreadable" }),
        }
    })
    .collect()
}

pub(crate) async fn call(call: CapCall) -> MiniResult<CapOutput> {
    let all = call.op == "totpCodes";
    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
        return Err(MiniError::forbidden(if all {
            "agents may not read TOTP codes"
        } else {
            "agents may not change vault items"
        }));
    }
    let dir = call.env.profile_dir();
    if all {
        return json(
            blocking(move || {
                Ok(json!({ "codes": codes(&open_unlocked_vault(&dir)?, now_secs()?) }))
            })
            .await?,
        );
    }
    let id = vault_item_id(&call.args)?;
    let secret = arg_str(&call.args, "secret")?.trim().to_string();
    let replace = option_bool(&call.args, "replace", false)?;
    // Refused before anything is saved, and the refusal never repeats the key.
    crate::totp::generate(&secret, 0)?;
    let meta = blocking(move || {
        let fields = Map::from_iter([("totpSecret".to_string(), Value::String(secret))]);
        open_unlocked_vault(&dir)?.update_if(&id, VaultItemPatch { name: None, fields }, |item| {
            let meta = item.meta();
            if minis_own(&meta.kind, meta.username.as_deref()) {
                return Err(MiniError::forbidden(
                    "what Mini keeps in the vault for itself cannot be changed",
                ));
            }
            if meta.kind != "login" {
                return Err(MiniError::invalid("only a login can have two-factor codes"));
            }
            if meta.has_totp && !replace {
                return Err(MiniError::new(
                    ErrorCode::Conflict,
                    "this login has two-factor codes already",
                ));
            }
            Ok(())
        })
    })
    .await?;
    json(
        serde_json::to_value(meta)
            .map_err(|_| MiniError::internal("could not serialize vault item metadata"))?,
    )
}
