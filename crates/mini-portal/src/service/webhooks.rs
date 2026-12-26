//! SIEM audit webhooks: registration, HMAC-SHA256 signing and host delivery queue.

use super::{audit, find_org, hmac_sha256, http_url, random_token};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::BTreeMap;

fn webhook_view(w: &WebhookRow, reveal_secret: bool) -> Value {
    let masked = if w.secret.len() <= 4 { "****".to_string() } else { format!("{}***", &w.secret[..4]) };
    json!({
        "id": w.id, "orgId": w.org_id, "url": w.url, "description": w.description,
        "secret": if reveal_secret { w.secret.clone() } else { masked },
        "events": w.events, "enabled": w.enabled, "createdBy": w.created_by, "createdAt": w.created_at,
    })
}

fn clean_secret(secret: &str) -> MiniResult<String> {
    if !(16..=512).contains(&secret.len()) || !secret.is_ascii() {
        return Err(MiniError::invalid("Webhook secret must be 16 to 512 ASCII bytes."));
    }
    Ok(secret.to_owned())
}

fn clean_description(raw: &str) -> MiniResult<String> {
    let s = raw.trim();
    if s.chars().count() > 500 || s.chars().any(char::is_control) {
        return Err(MiniError::invalid("description must be at most 500 characters without control characters."));
    }
    Ok(s.to_owned())
}

fn webhook_events(v: Option<&Value>) -> MiniResult<Vec<String>> {
    let Some(value) = v else { return Ok(vec!["*".into()]) };
    let values = value.as_array().ok_or_else(|| MiniError::invalid("events must be an array of event names."))?;
    if values.is_empty() || values.len() > 100 {
        return Err(MiniError::invalid("events must contain 1 to 100 event names."));
    }
    let mut out = Vec::new();
    for value in values {
        let name = value
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 100)
            .ok_or_else(|| MiniError::invalid("Each webhook event name must be 1 to 100 characters."))?;
        if !out.iter().any(|e| e == name) {
            out.push(name.to_owned());
        }
    }
    Ok(out)
}

pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let webhooks = tx.webhooks_for_org(&org.id)?.iter().map(|w| webhook_view(w, false)).collect::<Vec<_>>();
    Ok(json!({ "webhooks": webhooks }))
}

pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let raw_secret = match body["secret"].as_str().filter(|s| !s.is_empty()) {
        Some(s) => clean_secret(s)?,
        None => random_token(),
    };
    let row = WebhookRow {
        id: new_id("whk"),
        org_id: org.id.clone(),
        url: http_url(body["url"].as_str().unwrap_or_default(), "Webhook URL")?,
        description: clean_description(body.get("description").and_then(Value::as_str).unwrap_or_default())?,
        secret: raw_secret.clone(),
        events: webhook_events(body.get("events"))?,
        enabled: body.get("enabled").and_then(Value::as_bool).unwrap_or(true),
        created_by: user.id.clone(),
        created_at: now_ms(),
    };
    tx.insert_webhook(&row)?;
    audit(tx, Some(&org.id), Some(user), "webhook.create", "webhook", &row.id, json!({"url": row.url, "description": row.description, "events": row.events}))?;
    Ok(json!({ "webhook": webhook_view(&row, true), "secret": raw_secret }))
}

pub fn patch(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let mut row = tx.webhook_by_id(&org.id, id)?.ok_or_else(|| MiniError::not_found("Webhook not found."))?;
    if let Some(url) = body.get("url").and_then(Value::as_str) {
        row.url = http_url(url, "Webhook URL")?;
    }
    if let Some(description) = body.get("description").and_then(Value::as_str) {
        row.description = clean_description(description)?;
    }
    if body.get("events").is_some() {
        row.events = webhook_events(body.get("events"))?;
    }
    if let Some(enabled) = body.get("enabled").and_then(Value::as_bool) {
        row.enabled = enabled;
    }
    if let Some(secret) = body.get("secret").and_then(Value::as_str) {
        row.secret = clean_secret(secret)?;
    }
    tx.update_webhook(&row)?;
    audit(tx, Some(&org.id), Some(user), "webhook.update", "webhook", id, json!({"url": row.url, "description": row.description, "enabled": row.enabled}))?;
    Ok(json!({ "webhook": webhook_view(&row, false) }))
}

pub fn delete(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    if tx.delete_webhook(&org.id, id)? == 0 {
        return Err(MiniError::not_found("Webhook not found."));
    }
    audit(tx, Some(&org.id), Some(user), "webhook.delete", "webhook", id, json!({}))?;
    Ok(json!({ "ok": true }))
}

pub fn deliveries(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, limit: Option<i64>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    if tx.webhook_by_id(&org.id, id)?.is_none() {
        return Err(MiniError::not_found("Webhook not found."));
    }
    let rows = tx.webhook_deliveries(&org.id, id, limit.unwrap_or(100).clamp(1, 1000))?;
    let deliveries = rows
        .into_iter()
        .map(|d| json!({"id": d.id, "webhookId": d.webhook_id, "eventAction": d.event_action, "payload": d.payload, "signature": d.signature, "status": d.status, "attempts": d.attempts, "lastError": d.last_error, "createdAt": d.created_at, "deliveredAt": d.delivered_at}))
        .collect::<Vec<_>>();
    Ok(json!({ "deliveries": deliveries }))
}

/// Queued outbound webhook requests for a host-owned delivery worker.
pub fn pending_dispatches(tx: &mut Tx<'_>, org_key: &str, limit: Option<i64>) -> MiniResult<Vec<WebhookDispatch>> {
    let org = find_org(tx, org_key)?;
    let urls: BTreeMap<String, String> = tx
        .webhooks_for_org(&org.id)?
        .into_iter()
        .filter(|w| w.enabled)
        .map(|w| (w.id, w.url))
        .collect();
    let rows = tx.pending_webhook_deliveries(&org.id, limit.unwrap_or(100).clamp(1, 1000))?;
    Ok(rows
        .into_iter()
        .filter_map(|delivery| urls.get(&delivery.webhook_id).map(|url| WebhookDispatch { url: url.clone(), delivery }))
        .collect())
}

/// Records one outbound attempt after the host's HTTP transport finishes.
pub fn record_attempt(tx: &mut Tx<'_>, mut dispatch: WebhookDispatch, result: Result<(), String>) -> MiniResult<Value> {
    if dispatch.delivery.status != "pending" {
        return Err(MiniError::invalid("Webhook delivery is no longer pending."));
    }
    dispatch.delivery.attempts += 1;
    match result {
        Ok(()) => {
            dispatch.delivery.status = "delivered".into();
            dispatch.delivery.last_error = None;
            dispatch.delivery.delivered_at = Some(now_ms());
        }
        Err(error) => {
            dispatch.delivery.status = "failed".into();
            dispatch.delivery.last_error = Some(error.chars().take(1000).collect());
            dispatch.delivery.delivered_at = None;
        }
    }
    if tx.update_webhook_delivery(&dispatch.delivery)? == 0 {
        return Err(MiniError::not_found("Webhook delivery not found."));
    }
    Ok(json!({"delivery": {"id": dispatch.delivery.id, "status": dispatch.delivery.status, "attempts": dispatch.delivery.attempts, "lastError": dispatch.delivery.last_error, "deliveredAt": dispatch.delivery.delivered_at}}))
}

pub fn test(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let w = tx.webhook_by_id(&org.id, id)?.filter(|w| w.enabled).ok_or_else(|| MiniError::not_found("Enabled webhook not found."))?;
    let payload = json!({"id": new_id("evt"), "type": "webhook.test", "orgId": org.id, "createdAt": now_ms()});
    let body = serde_json::to_vec(&payload).map_err(|e| MiniError::internal(e.to_string()))?;
    let signature = format!("sha256={}", hmac_sha256(w.secret.as_bytes(), &body));
    let row = WebhookDeliveryRow {
        id: new_id("whd"),
        webhook_id: w.id.clone(),
        org_id: org.id.clone(),
        event_action: "webhook.test".into(),
        payload,
        signature,
        status: "pending".into(),
        attempts: 0,
        last_error: None,
        created_at: now_ms(),
        delivered_at: None,
    };
    tx.insert_webhook_delivery(&row)?;
    audit(tx, Some(&org.id), Some(user), "webhook.test", "webhook", id, json!({"deliveryId": row.id, "status": "pending"}))?;
    Ok(json!({ "delivery": { "id": row.id, "status": row.status, "signature": row.signature }, "queued": true }))
}
