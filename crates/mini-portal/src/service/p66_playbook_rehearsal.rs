//! Rehearse just the exact playbook's built-in fixture action. No model,
//! application tool, shell, network, or general action dispatcher is involved.
use super::{conflict, hash_token, project, sort_keys, valid_shared_pin};
use crate::{
    model::User,
    perm::{self, Perm, Target},
    service::{audit, shared_action_fixture},
    store::Tx,
};
use mini_contract::{new_id, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

const ASK_SCOPE: &str = "fixture.service-record.read";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Plan {
    method_hash: String,
    input: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Confirm {
    plan: Plan,
    review_binding: String,
    approved_scope: Option<String>,
    request_id: String,
}

#[derive(Clone, Copy)]
pub struct ExactPlaybook<'a> {
    pub project: &'a str,
    pub publisher: &'a str,
    pub id: &'a str,
    pub revision: i64,
}

pub struct Receipt {
    pub workspace_id: String,
    pub fingerprint: String,
    pub result: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReceiptQuery {
    method_hash: String,
    review_binding: String,
}

fn request_id(value: &str) -> MiniResult<&str> {
    if (16..=64).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        Ok(value)
    } else {
        Err(MiniError::invalid("Invalid rehearsal request id."))
    }
}

fn same_receipt(result: &Value, exact: ExactPlaybook<'_>, hash: &str, binding: &str) -> bool {
    let playbook = &result["playbook"];
    playbook["projectId"] == exact.project
        && playbook["publisherId"] == exact.publisher
        && playbook["playbookId"] == exact.id
        && playbook["revision"] == exact.revision
        && playbook["methodHash"] == hash
        && result["reviewBinding"] == binding
}

pub fn receipt(
    tx: &mut dyn Tx,
    user: &User,
    exact: ExactPlaybook<'_>,
    request: &str,
    query: ReceiptQuery,
) -> MiniResult<Value> {
    let p = project(tx, user, exact.project)?;
    perm::require(tx, user, Perm::WriteCollab, &Target::Project(p.id.clone()))?;
    let request = request_id(request)?;
    let found = tx
        .fixture_rehearsal_receipt(&p.id, &user.id, request)?
        .filter(|r| {
            r.workspace_id == p.workspace_id
                && same_receipt(&r.result, exact, &query.method_hash, &query.review_binding)
        });
    Ok(match found {
        Some(r) => json!({"state":"recorded","receipt":r.result}),
        None => json!({"state":"unconfirmed"}),
    })
}

struct Reviewed {
    org: String,
    binding: String,
    playbook: Value,
    action: Value,
    contract: Value,
    value: String,
}

fn review(
    tx: &mut dyn Tx,
    user: &User,
    exact: ExactPlaybook<'_>,
    plan: Plan,
) -> MiniResult<Reviewed> {
    let p = project(tx, user, exact.project)?;
    perm::require(tx, user, Perm::WriteCollab, &Target::Project(p.id.clone()))?;
    let row = tx
        .playbook_revision(&p.id, exact.publisher, exact.id, exact.revision)?
        .filter(|row| row.retired_at.is_none())
        .ok_or_else(|| MiniError::not_found("Active playbook revision not found."))?;
    if row.method_hash != plan.method_hash {
        return Err(conflict("The playbook differs from the reviewed revision."));
    }
    let pin = row
        .method
        .get("sharedAction")
        .filter(|pin| valid_shared_pin(pin))
        .ok_or_else(|| MiniError::invalid("This playbook has no supported fixture action."))?;
    let owner = pin["ownerTeamId"]
        .as_str()
        .ok_or_else(|| MiniError::invalid("Invalid fixture owner."))?;
    let version = pin["revision"]
        .as_i64()
        .ok_or_else(|| MiniError::invalid("Invalid fixture revision."))?;
    let metadata = shared_action_fixture::preview(tx, user, &p.workspace_id, owner, version)?;
    let (action_id, mut builtin) = shared_action_fixture::action(version)?;
    sort_keys(&mut builtin);
    if metadata["contract"] != builtin
        || pin["actionId"] != action_id
        || pin["contractHash"] != hash_token(&builtin.to_string())
        || builtin["scope"] != ASK_SCOPE
        || builtin["sideEffect"] != "read"
    {
        return Err(conflict(
            "The active fixture differs from the pinned action contract.",
        ));
    }
    let field = builtin["input"]
        .as_str()
        .ok_or_else(|| MiniError::internal("Invalid fixture input contract."))?;
    let value = plan
        .input
        .as_object()
        .filter(|object| object.len() == 1)
        .and_then(|object| object.get(field))
        .and_then(Value::as_str)
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 32
                && s.as_bytes()[0].is_ascii_lowercase()
                && s.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
        .ok_or_else(|| MiniError::invalid("Supply exactly the reviewed fixture input field."))?;
    let playbook = json!({"projectId":p.id,"publisherId":row.publisher_id,"playbookId":row.playbook_id,
        "revision":row.revision,"methodHash":row.method_hash});
    let mut reviewed = json!({"version":1,"purpose":"fixture-only-rehearsal","actor":user.id,"workspace":p.workspace_id,
        "playbook":playbook,"action":pin,"scope":ASK_SCOPE,"input":plan.input});
    sort_keys(&mut reviewed);
    Ok(Reviewed {
        org: p.org_id,
        binding: hash_token(&reviewed.to_string()),
        playbook,
        action: pin.clone(),
        contract: builtin,
        value: value.into(),
    })
}

pub fn preview(
    tx: &mut dyn Tx,
    user: &User,
    exact: ExactPlaybook<'_>,
    plan: Plan,
) -> MiniResult<Value> {
    let reviewed = review(tx, user, exact, plan)?;
    Ok(
        json!({"reviewBinding":reviewed.binding,"playbook":reviewed.playbook,"action":reviewed.action,
        "contract":reviewed.contract,"requiredScope":ASK_SCOPE,"grantsAccess":false,"fixtureOnly":true}),
    )
}

pub fn run(
    tx: &mut dyn Tx,
    user: &User,
    exact: ExactPlaybook<'_>,
    body: Confirm,
) -> MiniResult<Value> {
    if body.approved_scope.as_deref() != Some(ASK_SCOPE) {
        return Err(MiniError::forbidden(
            "Approve the exact synthetic read for this rehearsal.",
        ));
    }
    let p = project(tx, user, exact.project)?;
    perm::require(tx, user, Perm::WriteCollab, &Target::Project(p.id.clone()))?;
    let request = request_id(&body.request_id)?;
    let mut request_content = json!({"version":1,"methodHash":body.plan.method_hash,
        "reviewBinding":body.review_binding,"input":body.plan.input});
    sort_keys(&mut request_content);
    let fingerprint = hash_token(&request_content.to_string());
    if let Some(prior) = tx.fixture_rehearsal_receipt(&p.id, &user.id, request)? {
        if prior.workspace_id != p.workspace_id
            || prior.fingerprint != fingerprint
            || !same_receipt(
                &prior.result,
                exact,
                &body.plan.method_hash,
                &body.review_binding,
            )
        {
            return Err(conflict(
                "This rehearsal request id is already bound to a different review.",
            ));
        }
        return Ok(prior.result);
    }
    let r = review(tx, user, exact, body.plan)?;
    if r.binding != body.review_binding {
        return Err(conflict(
            "Review the exact playbook, action, and input before rehearsing.",
        ));
    }
    let fixtures: Value = serde_json::from_str(include_str!(
        "../../../../assets/automation/shared-action-fixture-records.json"
    ))
    .map_err(|_| MiniError::internal("Built-in rehearsal data is invalid."))?;
    if fixtures["recordId"] != r.value {
        return Err(MiniError::not_found("Synthetic fixture record not found."));
    }
    let version = r.action["revision"].to_string();
    let output_key = r.contract["output"]
        .as_str()
        .ok_or_else(|| MiniError::internal("Invalid fixture output contract."))?;
    let output = fixtures["byRevision"]
        .get(&version)
        .and_then(Value::as_object)
        .filter(|record| record.len() == 1 && record.get(output_key).is_some_and(Value::is_string))
        .ok_or_else(|| {
            MiniError::internal("The fixture record does not match the pinned output contract.")
        })?;
    let run_id = new_id("fixture");
    audit(
        tx,
        Some(&r.org),
        Some(user),
        "agent.action.fixture.rehearse",
        "fixture_rehearsal",
        &run_id,
        json!({"playbook":r.playbook,"action":r.action,"scope":ASK_SCOPE,"fixtureOnly":true}),
    )?;
    let result = json!({"runId":run_id,"requestId":request,"reviewBinding":r.binding,"playbook":r.playbook,
        "action":r.action,"result":output,"fixtureOnly":true});
    tx.insert_fixture_rehearsal_receipt(
        &p.id,
        &user.id,
        request,
        &Receipt {
            workspace_id: p.workspace_id,
            fingerprint,
            result: result.clone(),
        },
    )?;
    Ok(result)
}
