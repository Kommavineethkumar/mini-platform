//! Read-only candidate keys from an indexed collection in the calling app's workspace.

use crate::util::{arg_str, blocking, json, unknown_op};
use mini_contract::{
    BoxFuture, CapCall, CapOutput, Capability, DocumentCollection, DocumentOrder, MiniError,
    MiniResult, SideEffect,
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
            if call.op == "list" {
                return list(&call, &namespace, collection);
            }
            let term = arg_str(&call.args, "term")?;
            if !(3..=256).contains(&term.len()) || !term.bytes().all(|byte| byte.is_ascii_graphic())
            {
                return Err(MiniError::invalid(
                    "`term` must have 3–256 printable ASCII characters without spaces",
                ));
            }
            let keys = call.env.document_search(&namespace, collection, term)?;
            json(serde_json::json!({ "keys": keys }))
        }))
    }
}

fn list(call: &CapCall, namespace: &str, collection: DocumentCollection) -> MiniResult<CapOutput> {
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
    let answer = call.env.document_list(namespace, order, limit as usize)?;
    json(match answer {
        Some(page) => serde_json::json!(page),
        None => serde_json::json!({ "rows": null, "total": null }),
    })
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
