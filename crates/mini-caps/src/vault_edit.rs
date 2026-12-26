//! `vault.update`: a person changes an item they keep, from an app. Each kind has the few fields that may change, the answer holds
//! names and dates only, and a saved secret is never read back: one can be replaced, not seen.
use crate::util::*;
use crate::vault::{minis_own, VaultItemPatch};
use crate::vault_cap::{open_unlocked_vault, vault_item_id};
use mini_contract::*;
use serde_json::{Map, Value};

/// What of each kind may change. The two-factor key is not here: it is set up in one go with its first code.
pub fn editable(kind: &str) -> &'static [&'static str] {
    match kind {
        "login" => &["name", "site", "username", "password", "notes"],
        "api_key" => &["name", "provider", "key"],
        "note" => &["name", "text"],
        _ => &[],
    }
}

pub(crate) async fn call(call: CapCall) -> MiniResult<CapOutput> {
    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
        return Err(MiniError::forbidden("agents may not change vault items"));
    }
    let id = vault_item_id(&call.args)?;
    let mut fields: Map<String, Value> = call.args.as_object().cloned().unwrap_or_default();
    fields.remove("id");
    let seen = match fields.remove("ifUpdatedAt") {
        None | Some(Value::Null) => None,
        Some(v) => Some(
            v.as_i64()
                .ok_or_else(|| MiniError::invalid("ifUpdatedAt must be a time in milliseconds"))?,
        ),
    };
    if fields.is_empty() {
        return Err(MiniError::invalid("name at least one field to change"));
    }
    for (name, value) in &fields {
        let text = value
            .as_str()
            .ok_or_else(|| MiniError::invalid(format!("{name} must be text")))?;
        // An empty username or no notes is a choice. An empty secret or site is a mistake.
        if text.trim().is_empty() && !matches!(name.as_str(), "username" | "notes") {
            return Err(MiniError::invalid(format!("{name} cannot be empty")));
        }
    }
    let dir = call.env.profile_dir();
    let meta = blocking(move || {
        let vault = open_unlocked_vault(&dir)?;
        let named = fields.clone();
        let name = fields
            .remove("name")
            .and_then(|v| v.as_str().map(str::to_owned));
        if fields
            .get("notes")
            .and_then(Value::as_str)
            .is_some_and(|n| n.trim().is_empty())
        {
            fields.insert("notes".into(), Value::Null);
        }
        vault.update_if(&id, VaultItemPatch { name, fields }, |item| {
            let kind = item.data.kind();
            if minis_own(kind, item.meta().username.as_deref())
                || (kind == "login"
                    && minis_own(kind, named.get("username").and_then(Value::as_str)))
            {
                return Err(MiniError::forbidden(
                    "what Mini keeps in the vault for itself cannot be changed",
                ));
            }
            if let Some(other) = named.keys().find(|k| !editable(kind).contains(&k.as_str())) {
                return Err(MiniError::invalid(format!(
                    "`{other}` cannot be changed here"
                )));
            }
            if seen.is_some_and(|at| at != item.updated_at) {
                return Err(MiniError::new(
                    ErrorCode::Conflict,
                    "this item was changed somewhere else",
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
