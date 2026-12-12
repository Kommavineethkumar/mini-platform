//! Read-only candidate keys from an indexed collection in the calling app's workspace.

use crate::util::{arg_str, blocking, json, unknown_op};
use mini_contract::{
    BoxFuture, CapCall, CapOutput, Capability, DocumentCollection, DocumentFacet, DocumentOrder,
    MiniError, MiniResult, SideEffect,
};

pub(crate) struct DocsCap;

impl Capability for DocsCap {
    fn id(&self) -> &'static str {
        "storage.docs"
    }

    fn ops(&self) -> &'static [&'static str] {
        &["search", "list"]
    }

    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::None
    }

    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(blocking(move || {
            if !matches!(call.op.as_str(), "search" | "list") {
                return Err(unknown_op("storage.docs", &call.op));
            }
            let collection = match (call.app_id.as_deref(), arg_str(&call.args, "collection")?) {
                (Some("dev.mini.notes"), "notes") => DocumentCollection::Notes,
                (Some("dev.mini.agent"), "conversations") => DocumentCollection::Conversations,
                _ => {
                    return Err(MiniError::forbidden(
                        "That document collection is unavailable to this app.",
                    ))
                }
            };
            if call
                .args
                .get("expectedWorkspace")
                .is_some_and(|expected| expected.as_str() != Some(call.context.workspace.as_str()))
            {
                return Err(MiniError::invalid(
                    "storage.docs workspace changed; retry in the original workspace",
                ));
            }
            let namespace = crate::kv::namespace(&call)?;
            let facet = facet(&call, collection)?;
            if call.op == "list" {
                return list(&call, &namespace, collection, facet.as_ref());
            }
            let term = arg_str(&call.args, "term")?;
            if !(3..=256).contains(&term.len()) || !term.bytes().all(|byte| byte.is_ascii_graphic())
            {
                return Err(MiniError::invalid(
                    "`term` must have 3–256 printable ASCII characters without spaces",
                ));
            }
            let keys = call
                .env
                .document_search(&namespace, collection, term, facet.as_ref())?;
            json(match facet {
                Some(_) => serde_json::json!({ "keys": keys, "facet": true }),
                None => serde_json::json!({ "keys": keys }),
            })
        }))
    }
}

/// The optional `facet` argument: `{is: string}` or `{not: [string, …]}` over the collection's facet field, which
/// only Notes has (the note's `kind`). An answer to a call that carried one says `facet: true`, so a caller can
/// tell it from the unfiltered answer of a host that predates the argument and ignores it.
fn facet(call: &CapCall, collection: DocumentCollection) -> MiniResult<Option<DocumentFacet>> {
    const SHAPE: &str =
        "`facet` must be {is: string} or {not: [string, …]}: at most 16 strings of 1–64 bytes";
    let Some(value) = call.args.get("facet").filter(|value| !value.is_null()) else {
        return Ok(None);
    };
    if collection != DocumentCollection::Notes {
        return Err(MiniError::invalid(
            "That document collection has no facet to filter by.",
        ));
    }
    let name = |value: &serde_json::Value| {
        value
            .as_str()
            .filter(|name| (1..=64).contains(&name.len()))
            .map(str::to_owned)
    };
    let facet = match value.as_object().filter(|object| object.len() == 1) {
        Some(object) => match (object.get("is"), object.get("not")) {
            (Some(is), None) => name(is).map(DocumentFacet::Is),
            (None, Some(not)) => not
                .as_array()
                .filter(|names| names.len() <= 16)
                .and_then(|names| names.iter().map(name).collect::<Option<Vec<_>>>())
                .map(DocumentFacet::Not),
            _ => None,
        },
        None => None,
    };
    facet.map(Some).ok_or_else(|| MiniError::invalid(SHAPE))
}

fn list(
    call: &CapCall,
    namespace: &str,
    collection: DocumentCollection,
    facet: Option<&DocumentFacet>,
) -> MiniResult<CapOutput> {
    if collection != DocumentCollection::Notes {
        return Err(MiniError::forbidden(
            "That document collection does not support indexed listing.",
        ));
    }
    let order = match arg_str(&call.args, "order")? {
        "pinnedFirst" => DocumentOrder::PinnedFirst,
        "updated" => DocumentOrder::Updated,
        "pinnedOnly" => DocumentOrder::PinnedOnly,
        _ => return Err(MiniError::invalid("Unsupported document list order")),
    };
    let limit = call
        .args
        .get("limit")
        .and_then(serde_json::Value::as_u64)
        .filter(|limit| (1..=500).contains(limit))
        .ok_or_else(|| MiniError::invalid("`limit` must be an integer from 1 to 500"))?;
    let answer = call
        .env
        .document_list(namespace, order, limit as usize, facet)?;
    let mut reply = match answer {
        Some(page) => serde_json::json!(page),
        None => serde_json::json!({ "rows": null, "total": null }),
    };
    if facet.is_some() {
        reply["facet"] = serde_json::json!(true);
    }
    json(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{ctx, FakeEnv};
    use mini_contract::{Actor, ErrorCode};
    use serde_json::{json, Value};

    fn call(app: &str, args: Value) -> CapCall {
        CapCall {
            actor: Actor::App { app_id: app.into() },
            app_id: Some(app.into()),
            context: ctx("local:original"),
            op: "search".into(),
            args,
            constraints: Value::Null,
            env: FakeEnv::temp(),
        }
    }

    #[tokio::test]
    async fn a_host_without_an_index_requests_a_scan() {
        let r = DocsCap
            .call(call(
                "dev.mini.notes",
                json!({"collection":"notes","term":"abcdef"}),
            ))
            .await;
        assert!(matches!(r, Ok(CapOutput::Json(value)) if value == json!({"keys":null})));
    }

    #[tokio::test]
    async fn rejects_another_apps_collection_and_a_stale_workspace() {
        let args = json!({"collection":"notes","term":"abcdef"});
        let r = DocsCap.call(call("dev.mini.files", args.clone())).await;
        assert!(matches!(r, Err(e) if e.code == ErrorCode::Forbidden));
        let mut stale = call("dev.mini.notes", args);
        stale.args["expectedWorkspace"] = json!("local:new");
        assert!(matches!(DocsCap.call(stale).await, Err(e) if e.code == ErrorCode::InvalidInput));
    }

    #[tokio::test]
    async fn accepts_list_arguments_only_for_the_notes_namespace() {
        let args = json!({"collection":"notes","order":"pinnedOnly","limit":50});
        let mut input = call("dev.mini.notes", args.clone());
        input.op = "list".into();
        let result = DocsCap.call(input).await;
        assert!(
            matches!(result, Ok(CapOutput::Json(value)) if value == json!({"rows":null,"total":null}))
        );

        let mut foreign = call("dev.mini.files", args.clone());
        foreign.op = "list".into();
        assert!(matches!(DocsCap.call(foreign).await, Err(e) if e.code == ErrorCode::Forbidden));

        let mut stale = call("dev.mini.notes", args);
        stale.op = "list".into();
        stale.args["expectedWorkspace"] = json!("local:another");
        assert!(matches!(DocsCap.call(stale).await, Err(e) if e.code == ErrorCode::InvalidInput));
    }

    #[tokio::test]
    async fn rejects_unbounded_or_unknown_list_requests() {
        for (order, limit) in [("title", 10), ("updated", 0), ("pinnedFirst", 501)] {
            let mut input = call(
                "dev.mini.notes",
                json!({"collection":"notes","order":order,"limit":limit}),
            );
            input.op = "list".into();
            assert!(
                matches!(DocsCap.call(input).await, Err(e) if e.code == ErrorCode::InvalidInput)
            );
        }
    }

    #[tokio::test]
    async fn an_answer_to_a_facet_says_so_and_one_without_keeps_its_shape() {
        for facet in [
            json!({"is":"clip"}),
            json!({"not":["clip","bookmark"]}),
            json!({"not":[]}),
        ] {
            let search = json!({"collection":"notes","term":"abcdef","facet":facet});
            let r = DocsCap.call(call("dev.mini.notes", search)).await;
            assert!(
                matches!(r, Ok(CapOutput::Json(value)) if value == json!({"keys":null,"facet":true}))
            );
            let mut listing = call(
                "dev.mini.notes",
                json!({"collection":"notes","order":"updated","limit":3,"facet":facet}),
            );
            listing.op = "list".into();
            assert!(
                matches!(DocsCap.call(listing).await, Ok(CapOutput::Json(value)) if value == json!({"rows":null,"total":null,"facet":true}))
            );
        }
        let unfiltered = json!({"collection":"notes","term":"abcdef","facet":null});
        let r = DocsCap.call(call("dev.mini.notes", unfiltered)).await;
        assert!(matches!(r, Ok(CapOutput::Json(value)) if value == json!({"keys":null})));
    }

    #[tokio::test]
    async fn rejects_malformed_facets_and_collections_without_one() {
        let long = "k".repeat(65);
        let many: Vec<String> = (0..17).map(|n| format!("kind{n}")).collect();
        for facet in [
            json!("clip"),
            json!({}),
            json!({"is":""}),
            json!({"is":7}),
            json!({"is":long}),
            json!({"is":"clip","not":["note"]}),
            json!({"is":"clip","extra":true}),
            json!({"not":"clip"}),
            json!({"not":["clip",7]}),
            json!({"not":many}),
            json!({"in":["clip"]}),
        ] {
            let search = json!({"collection":"notes","term":"abcdef","facet":facet});
            let r = DocsCap.call(call("dev.mini.notes", search)).await;
            assert!(matches!(r, Err(e) if e.code == ErrorCode::InvalidInput));
            let mut listing = call(
                "dev.mini.notes",
                json!({"collection":"notes","order":"updated","limit":3,"facet":facet}),
            );
            listing.op = "list".into();
            assert!(
                matches!(DocsCap.call(listing).await, Err(e) if e.code == ErrorCode::InvalidInput)
            );
        }
        let chats = json!({"collection":"conversations","term":"cobalt","facet":{"is":"clip"}});
        let r = DocsCap.call(call("dev.mini.agent", chats)).await;
        assert!(matches!(r, Err(e) if e.code == ErrorCode::InvalidInput));
    }

    #[tokio::test]
    async fn rejects_unusable_terms() {
        for term in ["a", "ab c", "İfg", "abc\n"] {
            let r = DocsCap
                .call(call(
                    "dev.mini.notes",
                    json!({"collection":"notes","term":term}),
                ))
                .await;
            assert!(matches!(r, Err(e) if e.code == ErrorCode::InvalidInput));
        }
    }

    #[tokio::test]
    async fn limits_agent_chats_to_agents_search() {
        let search = json!({"collection":"conversations","term":"cobalt"});
        let r = DocsCap.call(call("dev.mini.agent", search.clone())).await;
        assert!(matches!(r, Ok(CapOutput::Json(value)) if value == json!({"keys":null})));
        let r = DocsCap.call(call("dev.mini.notes", search)).await;
        assert!(matches!(r, Err(e) if e.code == ErrorCode::Forbidden));
        let mut listing = call(
            "dev.mini.agent",
            json!({"collection":"conversations","order":"updated","limit":3}),
        );
        listing.op = "list".into();
        assert!(matches!(DocsCap.call(listing).await, Err(e) if e.code == ErrorCode::Forbidden));
    }
}
