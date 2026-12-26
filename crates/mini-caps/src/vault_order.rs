//! The ops of the `vault` capability for favourites and tags (vault/order.rs). They can change nothing else about an item.
use crate::util::*;
use crate::vault::{tag_of, Organise};
use crate::vault_cap::open_unlocked_vault;
use mini_contract::*;
use serde_json::{json, Value};

/// How many items one call may name: as many as a vault can hold.
const MAX_IDS: usize = 10_000;

/// `ids`: at least one, each once.
pub(crate) fn ids(args: &Value) -> MiniResult<Vec<String>> {
    let list = args
        .get("ids")
        .and_then(Value::as_array)
        .ok_or_else(|| MiniError::invalid("ids must be a list of item ids"))?;
    let mut out: Vec<String> = list
        .iter()
        .map(|v| {
            v.as_str()
                .map(str::to_owned)
                .ok_or_else(|| MiniError::invalid("ids must be a list of item ids"))
        })
        .collect::<MiniResult<_>>()?;
    out.sort();
    out.dedup();
    if out.is_empty() || out.len() > MAX_IDS {
        return Err(MiniError::invalid("name at least one item"));
    }
    Ok(out)
}

fn tag(v: &Value) -> MiniResult<String> {
    v.as_str().and_then(tag_of).ok_or_else(|| {
        MiniError::invalid("a tag is a word or a few, up to 40 characters, with no comma")
    })
}
fn tags(args: &Value, name: &str) -> MiniResult<Vec<String>> {
    match args.get(name) {
        None | Some(Value::Null) => Ok(vec![]),
        Some(Value::Array(list)) => list.iter().map(tag).collect(),
        Some(_) => Err(MiniError::invalid(format!("{name} must be a list of tags"))),
    }
}

pub(crate) async fn call(call: CapCall) -> MiniResult<CapOutput> {
    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
        return Err(MiniError::forbidden("agents may not change vault items"));
    }
    let (args, dir) = (call.args, call.env.profile_dir());
    if call.op == "renameTag" {
        let from = tag(args.get("from").unwrap_or(&Value::Null))?;
        let to = match args.get("to") {
            Some(Value::Null) => None,
            Some(v) => Some(tag(v)?),
            None => {
                return Err(MiniError::invalid(
                    "to must be the new name, or null to take the tag away",
                ))
            }
        };
        let changed =
            blocking(move || open_unlocked_vault(&dir)?.rename_tag(&from, to.as_deref())).await?;
        return json(json!({ "changed": changed }));
    }
    let ids = ids(&args)?;
    let favourite = match args.get("favourite") {
        None | Some(Value::Null) => None,
        Some(v) => Some(
            v.as_bool()
                .ok_or_else(|| MiniError::invalid("favourite must be true or false"))?,
        ),
    };
    let change = Organise {
        favourite,
        add: tags(&args, "addTags")?,
        remove: tags(&args, "removeTags")?,
    };
    let items = blocking(move || open_unlocked_vault(&dir)?.organise(&ids, &change)).await?;
    json(json!({ "items": items }))
}
