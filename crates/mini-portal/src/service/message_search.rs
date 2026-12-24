//! `GET /orgs/{org}/conversations/search`: the messages that hold every word asked for, newest first, among the conversations
//! the caller reads (docs/PORTAL_API.md, "Search messages"). It finds nothing that opening each conversation would not show: a
//! conversation the caller is not in is not looked at, nor is what was said before they joined.
use super::messages::{answers_for, floor, readable};
use crate::model::*;
use crate::store::Tx;
use mini_contract::{MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};

const MAX_QUERY_CHARS: usize = 200;
const DEFAULT_MATCHES: usize = 20;
const MAX_MATCHES: usize = 50;
/// The most messages one search reads, newest conversations first. Past them the answer says `partial`.
const MAX_SCANNED: usize = 20_000;
/// How much of a matching message is answered, around the first word found.
const EXCERPT_CHARS: usize = 600;

#[derive(Debug, Default, Deserialize)]
pub struct MessageSearchQ {
    pub q: Option<String>,
    pub kind: Option<ConversationKind>,
    /// One scope alone: a workspace's own conversations (not its projects'), or a project's.
    pub workspace: Option<String>,
    pub project: Option<String>,
    /// Only what this person, or a bot of theirs, wrote: a user's id.
    pub by: Option<String>,
    pub limit: Option<usize>,
}

/// A message as it is searched: in lower case, with each `@{…}` left out, since an id is not something anyone wrote.
fn hay(m: &MessageRow) -> String {
    let mut out = m.subject.clone().unwrap_or_default();
    out.push('\n');
    let mut rest = m.body.as_str();
    while let Some(at) = rest.find("@{") {
        let Some(end) = rest[at..].find('}') else { break };
        out.push_str(&rest[..at]);
        out.push(' ');
        rest = &rest[at + end + 1..];
    }
    out.push_str(rest);
    out.to_lowercase()
}

/// The part of a long message around the first of the words, cut between words so that a mention stays whole. The bools say
/// whether something was left out before and after it.
fn excerpt(body: &str, words: &[String]) -> (String, bool, bool) {
    let chars: Vec<(usize, char)> = body.char_indices().collect();
    if chars.len() <= EXCERPT_CHARS {
        return (body.to_string(), false, false);
    }
    let lower: Vec<char> = chars.iter().map(|(_, c)| c.to_lowercase().next().unwrap_or(*c)).collect();
    let found = words
        .iter()
        .filter_map(|w| {
            let w: Vec<char> = w.chars().collect();
            lower.windows(w.len().max(1)).position(|x| x == w.as_slice())
        })
        .min()
        .unwrap_or(0);
    let gap = |i: usize| chars[i].1.is_whitespace();
    let mut start = found.saturating_sub(EXCERPT_CHARS / 3);
    while start > 0 && start < found && !gap(start - 1) {
        start += 1;
    }
    let mut end = (start + EXCERPT_CHARS).min(chars.len());
    if end < chars.len() {
        // A run of text with no gap in it is cut where it stands.
        end = (found + 1..end).rev().find(|i| gap(*i)).unwrap_or(end);
    }
    let to = chars.get(end).map_or(body.len(), |(i, _)| *i);
    (body[chars[start].0..to].trim().to_string(), start > 0, end < chars.len())
}

pub fn search(tx: &mut Tx<'_>, user: &User, org_key: &str, q: MessageSearchQ) -> MiniResult<Value> {
    let query = q.q.as_deref().unwrap_or("").trim().to_lowercase();
    let words: Vec<String> = query.split_whitespace().map(str::to_string).collect::<BTreeSet<_>>().into_iter().collect();
    if words.is_empty() || query.chars().count() > MAX_QUERY_CHARS || query.chars().any(char::is_control) {
        return Err(MiniError::invalid("q must be 1 to 200 characters: the words to look for."));
    }
    let limit = q.limit.unwrap_or(DEFAULT_MATCHES).clamp(1, MAX_MATCHES);
    let (org, mut listed, capped) = readable(tx, user, org_key, q.kind)?;
    listed.retain(|c| {
        let (workspace, project) = match &c.scope {
            ConversationScope::Org => (None, None),
            ConversationScope::Workspace(w) => (Some(w.as_str()), None),
            ConversationScope::Project { project, .. } => (None, Some(project.as_str())),
        };
        q.workspace.as_deref().is_none_or(|w| workspace == Some(w)) && q.project.as_deref().is_none_or(|p| project == Some(p))
    });
    let ids: Vec<&str> = listed.iter().map(|c| c.id.as_str()).collect();
    let mut members: HashMap<String, Vec<ConversationMember>> = HashMap::new();
    for (id, m) in tx.conversation_members_of(&ids)? {
        members.entry(id).or_default().push(m);
    }

    let (mut found, mut left, mut partial): (Vec<(MessageRow, Option<String>)>, usize, bool) = (Vec::new(), MAX_SCANNED, capped);
    for c in &listed {
        let ms = members.get(&c.id).map(Vec::as_slice).unwrap_or_default();
        if c.head == 0 || !answers_for(user, ms) {
            continue;
        }
        if left == 0 {
            partial = true;
            break;
        }
        let (scanned, rows) = tx.messages_matching(&c.id, floor(user, ms), left, |m| {
            m.removed_at.is_none() && q.by.as_deref().is_none_or(|by| m.sender_id == by) && { let h = hay(m); words.iter().all(|w| h.contains(w.as_str())) }
        })?;
        // Stopped inside this conversation: older messages of it were not looked at.
        partial |= scanned == left && rows_left(ms, user, c, scanned);
        left -= scanned;
        found.extend(rows.into_iter().map(|m| (m, c.title.clone())));
    }
    found.sort_by(|(a, _), (b, _)| b.at.cmp(&a.at).then_with(|| b.id.cmp(&a.id)));
    let more = found.len() > limit;
    found.truncate(limit);

    let addresses: BTreeSet<String> = found.iter().flat_map(|(m, _)| std::iter::once(&m.from).chain(&m.mentions)).filter_map(|a| match a {
        Address::User { id, host: None } => Some(id.clone()),
        _ => None,
    }).collect();
    let refs: Vec<&str> = addresses.iter().map(String::as_str).collect();
    let names: serde_json::Map<String, Value> = tx
        .users_by_ids(&refs)?
        .into_iter()
        .map(|u| (format!("user:{}", u.id), json!(if u.name.trim().is_empty() { u.email } else { u.name })))
        .collect();
    let matches: Vec<Value> = found
        .iter()
        .map(|(m, title)| {
            let (text, before, after) = excerpt(&m.body, &words);
            let mut v = json!({"conversation": m.conversation_id, "title": title, "id": m.id, "seq": m.seq, "from": m.from, "at": m.at, "text": text});
            for (k, x) in [("via", &m.via), ("subject", &m.subject)] {
                if let Some(x) = x {
                    v[k] = json!(x);
                }
            }
            for (k, x) in [("cutBefore", before), ("cutAfter", after)] {
                if x {
                    v[k] = json!(true);
                }
            }
            v
        })
        .collect();
    Ok(json!({"org": org.id, "matches": matches, "names": names, "more": more, "partial": partial}))
}

fn rows_left(members: &[ConversationMember], user: &User, c: &ConversationRow, scanned: usize) -> bool {
    c.head - floor(user, members) > scanned as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_message_is_cut_around_the_word_and_never_inside_a_mention() {
        let w = |s: &str| vec![s.to_string()];
        assert_eq!(excerpt("Use Postgres", &w("postgres")), ("Use Postgres".into(), false, false));
        let long = format!("{}we chose Postgres @{{user:u_1}} {}", "före ".repeat(300), "after ".repeat(300));
        let (text, before, after) = excerpt(&long, &w("postgres"));
        assert!(before && after && text.contains("chose Postgres @{user:u_1} after"), "{text}");
        assert!(text.starts_with("före") && text.ends_with("after") && text.chars().count() <= EXCERPT_CHARS, "{text}");
        // One run of text with no gap in it, and a word found nowhere in the body (it stood in the subject).
        let run = "x".repeat(5_000);
        assert_eq!(excerpt(&run, &w("nowhere")).0.chars().count(), EXCERPT_CHARS);
        assert!(excerpt(&format!("{run}postgres"), &w("postgres")).0.contains("postgres"));
    }
}
