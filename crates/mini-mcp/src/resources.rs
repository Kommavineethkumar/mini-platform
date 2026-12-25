//! MCP resources: what a client can put into a chat without the agent looking for it. Recent activity, and the items of the team the
//! person works in (`mini://open?…`, the link "Copy link" gives), so a coding agent's person can point at a board or a file by name.
//! The items come from Platform tools actions through the gateway, so the person's rules apply as to any other call.
use crate::{pretty, McpServer, RpcError, INTERNAL_ERROR};
use mini_contract::{Actor, InvokeRequest, InvokeResponse};
use serde_json::{json, Value};

const ACTIVITY_URI: &str = "mini://activity/recent";
const ITEM_PREFIX: &str = "mini://open?";
/// The longest text read as a Mini link (`LINK_MAX_LENGTH` in sdk/types/itemLink.ts).
const ITEM_URI_MAX: usize = 2048;
const ITEMS_ACTION: &str = "platform.team.items.v1";
const ITEM_ACTION: &str = "platform.team.item.v1";
/// The most items listed: a list to pick from, not everything there is.
const ITEMS_LISTED: usize = 50;

fn not_found(uri: &str, why: &str) -> RpcError {
    let mut e = RpcError::new(-32002, if why.is_empty() { "Resource not found".into() } else { format!("Resource not found: {why}") });
    e.data = Some(json!({ "uri": uri }));
    e
}

/// Where an item stands, in a few words: "on the team shelf, with You, 4 comments".
fn about(item: &Value) -> String {
    let mut parts: Vec<String> = Vec::new();
    if item["shelf"].is_object() {
        parts.push("on the team shelf".into());
    }
    if let Some(to) = item["discussion"]["with"]["to"].as_str() {
        parts.push(if to == "You" { "with you".into() } else { format!("with {to}") });
    }
    if let Some(n) = item["discussion"]["messages"].as_u64() {
        parts.push(format!("{n} comment{}", if n == 1 { "" } else { "s" }));
    }
    if item["discussion"]["resolved"] == true {
        parts.push("resolved".into());
    }
    parts.join(", ")
}

fn item_resource(item: &Value, place: &str) -> Option<Value> {
    let uri = item["link"].as_str().filter(|u| u.starts_with(ITEM_PREFIX) && u.len() <= ITEM_URI_MAX)?;
    let title = item["title"].as_str().filter(|t| !t.is_empty())?;
    let about = about(item);
    let place = if place.is_empty() { String::new() } else { format!(" in {place}") };
    Some(json!({
        "uri": uri,
        "name": title,
        "title": title,
        "description": format!("What your team has on this item{place}{}{about}.", if about.is_empty() { "" } else { ": " }),
        "mimeType": "application/json",
    }))
}

impl McpServer {
    /// Runs a read for a resource. `None` when a rule of the person has them decide first: a list does not wait for that.
    async fn read_quietly(&self, actor: &Actor, session: Option<&str>, action: &str, input: Value) -> Result<Option<Value>, String> {
        let request = InvokeRequest {
            action: action.into(), input, context: None, task: session.map(String::from), wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false,
        };
        match self.gateway.invoke(actor.clone(), request).await {
            Ok(InvokeResponse::Ok { output, .. }) => Ok(Some(output)),
            Ok(InvokeResponse::Pending { .. }) => Ok(None),
            Ok(InvokeResponse::Denied { error, .. }) => Err(error.message),
            Err(e) => Err(e.message),
        }
    }

    pub(crate) async fn resources_list(&self, actor: &Actor, session: Option<&str>) -> Result<Value, RpcError> {
        let mut list = vec![json!({
            "uri": ACTIVITY_URI,
            "name": "recent-activity",
            "title": "Recent Mini activity",
            "description": "The latest activity in Mini you are allowed to see, as JSON.",
            "mimeType": "application/json"
        })];
        // Offered only to an agent that may both list the items and read one. A personal workspace has no team: nothing is added then.
        let actions = self.fetch_actions(actor).await?;
        let may = |id: &str| actions.iter().any(|a| a.def.id == id);
        if may(ITEMS_ACTION) && may(ITEM_ACTION) {
            match self.read_quietly(actor, session, ITEMS_ACTION, json!({ "limit": ITEMS_LISTED })).await {
                Ok(Some(r)) => {
                    let place = r["place"]["name"].as_str().unwrap_or_default();
                    list.extend(r["items"].as_array().into_iter().flatten().filter_map(|i| item_resource(i, place)));
                }
                Ok(None) => {}
                Err(why) => tracing::debug!("no team items to list as resources: {why}"),
            }
        }
        Ok(json!({ "resources": list }))
    }

    pub(crate) async fn resources_read(&self, actor: &Actor, session: Option<&str>, params: &Value) -> Result<Value, RpcError> {
        let uri = params["uri"].as_str().unwrap_or_default();
        let text = if uri == ACTIVITY_URI {
            let events = self.gateway.activity(actor.clone(), 50).await.map_err(|e| RpcError::new(INTERNAL_ERROR, e.message))?;
            pretty(&json!(events))
        } else if uri.starts_with(ITEM_PREFIX) && uri.len() <= ITEM_URI_MAX {
            match self.read_quietly(actor, session, ITEM_ACTION, json!({ "link": uri })).await {
                // Holds teammates' words, and says so itself (`untrusted`).
                Ok(Some(answer)) => pretty(&answer),
                Ok(None) => return Err(not_found(uri, "the person has to allow it in Mini first. Call the tool for it, platform__team__item__v1, to wait for them.")),
                Err(why) => return Err(not_found(uri, &why)),
            }
        } else {
            return Err(not_found(uri, ""));
        };
        Ok(json!({ "contents": [{ "uri": uri, "mimeType": "application/json", "text": text }] }))
    }
}
