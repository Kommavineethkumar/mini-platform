//! `GET /orgs/{org}/conversations/questions`: the questions with answers to pick that the caller asked, with what people picked,
//! for the inbox's "Waiting on others" (docs/PORTAL_API.md, "Questions you asked"). What a question, a pick and a closing are is
//! `sdk/types/itemQuestion.ts`; the picks are entries of the core room `picks` of the place the discussion is in. This only
//! finds both and gives them as they are kept, so there is one reading of them.
use super::messages::{can_read_seq, message_json};
use super::{collab, find_org};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{ErrorCode, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

/// A question nobody closes closes by itself after this long (`OPEN_MS`).
const OPEN_MS: i64 = 30 * 86_400_000;
/// The newest of the caller's questions that are looked at.
const MOST: usize = 50;

/// Every entry of the room `picks` of a place; nothing when the caller may not see it.
fn picks(tx: &mut Tx<'_>, user: &User, org: &str, kind: &str, id: &str) -> MiniResult<Map<String, Value>> {
    let at = collab::RoomPath { org: org.into(), scope_kind: kind.into(), scope_id: id.into(), app_id: "core".into(), room: "picks".into() };
    match collab::load(tx, user, &at, None) {
        Ok(mut doc) => Ok(doc["entries"].as_object_mut().map(std::mem::take).unwrap_or_default()),
        Err(e) if matches!(e.code, ErrorCode::NotFound | ErrorCode::Forbidden) => Ok(Map::new()),
        Err(e) => Err(e),
    }
}

pub fn asked(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let (mut rooms, mut names, mut out) = (HashMap::<String, Map<String, Value>>::new(), Map::new(), Vec::new());
    for m in tx.messages_asked(&org.id, &Address::User { id: user.id.clone(), host: None }, mini_contract::now_ms() - OPEN_MS, MOST)? {
        let Some(c) = tx.conversation_by_id(&m.conversation_id)? else { continue };
        let (kind, id, workspace, project) = match &c.scope {
            ConversationScope::Workspace(w) => ("workspace", w.clone(), w.clone(), None),
            ConversationScope::Project { workspace, project } => ("project", project.clone(), workspace.clone(), Some(project.clone())),
            // No room of picks belongs to an organization.
            ConversationScope::Org => continue,
        };
        if !can_read_seq(tx, user, &c.id, Some(m.seq))? {
            continue;
        }
        if !rooms.contains_key(&id) {
            let all = picks(tx, user, &org.id, kind, &id)?;
            rooms.insert(id.clone(), all);
        }
        let (ask, pick) = (format!("ask:{}", m.id), format!("pick:{}:", m.id));
        let about: Map<String, Value> = rooms[&id].iter().filter(|(k, e)| (**k == ask || k.starts_with(&pick)) && e["tomb"] != json!(true)).map(|(k, e)| (k.clone(), e.clone())).collect();
        let people = m.mentions.iter().map(|a| a.owner().to_string()).chain(about.values().filter_map(|e| e["by"].as_str().map(String::from)));
        for person in people.collect::<Vec<_>>() {
            if !names.contains_key(&person) {
                if let Some(u) = tx.user_by_id(&person)? {
                    names.insert(person, json!(u.name));
                }
            }
        }
        out.push(json!({"message": message_json(&m), "title": c.title, "workspaceId": workspace, "projectId": project, "entries": about}));
    }
    Ok(json!({"questions": out, "names": names}))
}
