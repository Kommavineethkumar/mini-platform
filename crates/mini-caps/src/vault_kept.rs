//! The ops of the `vault` capability for what a vault keeps of things that are gone: Recently deleted and a login's earlier passwords
//! (vault/bin.rs). They answer with names and dates, never with a password: that is shown in Mini's Settings only.
use crate::util::*;
use crate::vault::Vault;
use crate::vault_cap::{open_unlocked_vault, option_bool, vault_item_id};
use mini_contract::*;
use serde_json::{json, Value};

pub(crate) async fn call(call: CapCall) -> MiniResult<CapOutput> {
    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
        return Err(MiniError::forbidden("agents may not see or change what the vault keeps of deleted items and earlier passwords"));
    }
    let (op, args, dir) = (call.op, call.args, call.env.profile_dir());
    blocking(move || run(&op, &args, &dir)).await.map(json)?
}

fn run(op: &str, args: &Value, dir: &std::path::Path) -> MiniResult<Value> {
    let out = |v: Result<Value, serde_json::Error>| v.map_err(|_| MiniError::internal("could not serialize vault item metadata"));
    let until = || args.get("until").and_then(Value::as_i64).ok_or_else(|| MiniError::invalid("until must be the time the earlier password was replaced"));
    if op == "deleted" {
        let vault = Vault::open(dir)?;
        let locked = vault.status().locked;
        return Ok(json!({ "locked": locked, "keepDays": crate::vault::KEEP_DAYS, "items": out(serde_json::to_value(vault.deleted()))? }));
    }
    let vault = open_unlocked_vault(dir)?;
    match op {
        "restore" => out(serde_json::to_value(vault.restore(&vault_item_id(args)?)?)),
        "purge" => {
            // Everything only when it is asked for by name: a call that forgot the id takes nothing away.
            let id = if option_bool(args, "all", false)? { None } else { Some(vault_item_id(args)?) };
            Ok(json!({ "ok": true, "removed": vault.purge(id.as_deref())? }))
        }
        "earlier" => Ok(json!({ "earlier": out(serde_json::to_value(vault.earlier(&vault_item_id(args)?)?))? })),
        "putBack" => out(serde_json::to_value(vault.put_back(&vault_item_id(args)?, until()?)?)),
        "forgetEarlier" => {
            let which = if option_bool(args, "all", false)? { None } else { Some(until()?) };
            out(serde_json::to_value(vault.forget_earlier(&vault_item_id(args)?, which)?))
        }
        other => Err(unknown_op("vault", other)),
    }
}
