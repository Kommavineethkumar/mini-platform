//! An exact, metadata-only publication for the built-in Prompt 66 fixture.
//! The catalog does not grant the declared scope. The separate playbook rehearsal is fixture-only.
use super::{
    audit, conflict,
    work_orders::{in_ws, leads, workspace},
};
use crate::{
    model::{User, Workspace},
    perm::Perm,
    store::Tx,
};
use mini_contract::{MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Debug)]
pub struct Publication {
    pub audience_workspace_id: String,
    pub contract: Value,
    pub retired: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Publish {
    audience_workspace_id: String,
}

const ACTION_ID: &str = "mini.fixture.service-record";

fn builtin_contracts() -> MiniResult<serde_json::Map<String, Value>> {
    let mut document: Value = serde_json::from_str(include_str!(
        "../../../../assets/automation/shared-action-fixture-contracts.json"
    ))
    .map_err(|_| MiniError::internal("Built-in action contract is invalid."))?;
    if document["actionId"] != ACTION_ID {
        return Err(MiniError::internal("Built-in action id is invalid."));
    }
    match document["revisions"].take() {
        Value::Object(versions) => Ok(versions),
        _ => Err(MiniError::internal(
            "Built-in action revisions are invalid.",
        )),
    }
}

pub(super) fn action(revision: i64) -> MiniResult<(&'static str, Value)> {
    builtin_contracts()?
        .remove(&revision.to_string())
        .filter(|v| v.is_object())
        .map(|contract| (ACTION_ID, contract))
        .ok_or_else(|| MiniError::not_found("Fixture action revision not found."))
}

fn manager(tx: &mut Tx<'_>, user: &User, owner: &str) -> MiniResult<Workspace> {
    let w = workspace(tx, owner)?;
    if !in_ws(tx, user, Perm::ViewWorkspace, owner)? || !leads(tx, user, &w)? {
        return Err(MiniError::not_found("Fixture action not found."));
    }
    Ok(w)
}

fn projection(id: &str, owner: &str, revision: i64, contract: &Value) -> Value {
    json!({
        "reference": {"actionId":id, "ownerTeamId":owner, "revision":revision},
        "contract":contract,
        "grantsAccess":false,
    })
}

pub fn management(tx: &mut Tx<'_>, user: &User, owner: &str) -> MiniResult<Value> {
    let publisher = manager(tx, user, owner)?;
    let mut teams = tx.workspaces_for_org(&publisher.org_id)?;
    teams.retain(|w| w.id != publisher.id);
    teams.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
    let mut versions: Vec<_> = builtin_contracts()?
        .into_iter()
        .map(|(key, contract)| {
            let revision = key
                .parse::<i64>()
                .map_err(|_| MiniError::internal("Invalid fixture action revision."))?;
            Ok((revision, contract))
        })
        .collect::<MiniResult<_>>()?;
    versions.sort_by_key(|(revision, _)| *revision);
    let mut managed = Vec::new();
    for (revision, contract) in versions {
        let stored = tx.shared_action_fixture(owner, revision)?;
        let mut row = projection(
            ACTION_ID,
            owner,
            revision,
            stored.as_ref().map_or(&contract, |p| &p.contract),
        );
        if let Some(publication) = stored {
            row["state"] = json!(if publication.retired {
                "retired"
            } else {
                "published"
            });
            let name = teams
                .iter()
                .find(|t| t.id == publication.audience_workspace_id)
                .map(|w| w.name.as_str());
            row["audience"] = json!({"id":publication.audience_workspace_id,"name":name});
        } else {
            row["state"] = json!("unpublished");
        }
        managed.push(row);
    }
    let audiences: Vec<_> = teams
        .into_iter()
        .map(|w| json!({"id":w.id,"name":w.name,"slug":w.slug}))
        .collect();
    Ok(json!({"managed":managed,"audiences":audiences}))
}

pub fn publish(
    tx: &mut Tx<'_>,
    user: &User,
    owner: &str,
    revision: i64,
    body: Publish,
) -> MiniResult<Value> {
    let publisher = manager(tx, user, owner)?;
    let (id, contract) = action(revision)?;
    let audience = tx
        .workspace_by_id(&body.audience_workspace_id)?
        .filter(|w| w.org_id == publisher.org_id && w.id != publisher.id)
        .ok_or_else(|| MiniError::invalid("Choose another team in this organisation."))?;
    if let Some(existing) = tx.shared_action_fixture(owner, revision)? {
        if !existing.retired
            && existing.audience_workspace_id == audience.id
            && existing.contract == contract
        {
            return Ok(projection(id, owner, revision, &existing.contract));
        }
        return Err(conflict(
            "This revision is already published or retired and cannot be changed.",
        ));
    }
    tx.insert_shared_action_fixture(owner, revision, &audience.id, &contract)?;
    audit(
        tx,
        Some(&publisher.org_id),
        Some(user),
        "agent.action.fixture.publish",
        "workspace",
        owner,
        json!({"actionId":id,"revision":revision,"audienceWorkspaceId":audience.id}),
    )?;
    Ok(projection(id, owner, revision, &contract))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DirectoryQuery {
    after_owner: Option<String>,
    after_revision: Option<i64>,
}

pub fn directory(
    tx: &mut Tx<'_>,
    user: &User,
    viewer: &str,
    query: DirectoryQuery,
) -> MiniResult<Value> {
    if !in_ws(tx, user, Perm::ViewWorkspace, viewer)? {
        return Err(MiniError::not_found("Fixture action directory not found."));
    }
    let team = workspace(tx, viewer)?;
    let (after_owner, after_revision) = match (query.after_owner.as_deref(), query.after_revision) {
        (None, None) => ("", 0),
        (Some(owner), Some(revision))
            if !owner.is_empty() && owner.len() <= 128 && revision > 0 =>
        {
            (owner, revision)
        }
        _ => return Err(MiniError::invalid("Invalid fixture directory cursor.")),
    };
    const PAGE: usize = 25;
    let rows = tx.offered_shared_action_fixtures(
        &team.org_id,
        viewer,
        after_owner,
        after_revision,
        PAGE + 1,
    )?;
    let next = (rows.len() > PAGE).then(|| {
        let (owner, _, revision) = &rows[PAGE - 1];
        json!({"afterOwner":owner,"afterRevision":revision})
    });
    let offered: Vec<_> = rows.into_iter().take(PAGE).map(|(owner, name, revision)| {
        json!({"ownerTeamId":owner,"ownerTeamName":name,"revision":revision})
    }).collect();
    Ok(json!({"offered":offered,"next":next}))
}

pub fn preview(
    tx: &mut Tx<'_>,
    user: &User,
    viewer: &str,
    owner: &str,
    revision: i64,
) -> MiniResult<Value> {
    let gone = || MiniError::not_found("Fixture action not found.");
    if !in_ws(tx, user, Perm::ViewWorkspace, viewer)? {
        return Err(gone());
    }
    let viewing_team = workspace(tx, viewer)?;
    let publisher = tx
        .workspace_by_id(owner)?
        .filter(|w| w.org_id == viewing_team.org_id)
        .ok_or_else(gone)?;
    let row = tx
        .shared_action_fixture(owner, revision)?
        .filter(|row| {
            !row.retired && (publisher.id == viewer || row.audience_workspace_id == viewer)
        })
        .ok_or_else(gone)?;
    let (id, _) = action(revision)?;
    Ok(projection(id, owner, revision, &row.contract))
}

pub fn retire(tx: &mut Tx<'_>, user: &User, owner: &str, revision: i64) -> MiniResult<Value> {
    let publisher = manager(tx, user, owner)?;
    let (id, _) = action(revision)?;
    let row = tx
        .shared_action_fixture(owner, revision)?
        .ok_or_else(|| MiniError::not_found("Fixture action not found."))?;
    if !row.retired {
        tx.retire_shared_action_fixture(owner, revision)?;
        audit(
            tx,
            Some(&publisher.org_id),
            Some(user),
            "agent.action.fixture.retire",
            "workspace",
            owner,
            json!({"actionId":id,"revision":revision}),
        )?;
    }
    Ok(json!({"retired":true}))
}
