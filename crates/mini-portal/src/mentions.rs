//! @mentions, one parser for task comments and messages.
//!
//! A body mentions a person with `@{<userId>}`, `@{user:<userId>}`, `@<email>` or `@<Name>` (the name without spaces).
//! A word may end in `,` `.` `!` `:` or `;`.

use crate::model::User;
use crate::store::Tx;
use mini_contract::MiniResult;

/// Does `body` mention `person`?
pub fn mentions(body: &str, person: &User) -> bool {
    let explicit = [format!("@{{{}}}", person.id), format!("@{{user:{}}}", person.id)];
    let email = format!("@{}", person.email);
    let named = format!("@{}", person.name.replace(' ', ""));
    explicit.iter().any(|e| body.contains(e.as_str()))
        || body
            .split_whitespace()
            .map(|word| word.trim_end_matches([',', '.', '!', ':', ';']))
            .any(|word| word == email || word == named)
}

/// The active members of `org` that `body` mentions, leaving out `author`.
pub fn mentioned_members(tx: &mut dyn Tx, org: &str, body: &str, author: &str) -> MiniResult<Vec<User>> {
    if !body.contains('@') {
        return Ok(Vec::new());
    }
    let mut ids: Vec<&str> = Vec::new();
    let mut emails: Vec<&str> = Vec::new();
    let mut compact_names: Vec<&str> = Vec::new();
    // Extract explicit `@{<id>}` and `@{user:<id>}` mentions anywhere in body.
    for (at, _) in body.match_indices("@{") {
        let rest = &body[at + 2..];
        if let Some(end) = rest.find('}') {
            let inner = &rest[..end];
            let id = inner.strip_prefix("user:").unwrap_or(inner);
            if !id.is_empty() && !id.contains(':') && !ids.contains(&id) {
                ids.push(id);
            }
        }
    }
    // Extract whitespace-delimited `@<email>` and `@<CompactName>` tokens.
    for word in body.split_whitespace() {
        let w = word.trim_end_matches([',', '.', '!', ':', ';']);
        if let Some(rest) = w.strip_prefix('@') {
            if rest.is_empty() || rest.starts_with('{') {
                continue;
            }
            if rest.contains('@') {
                if !emails.contains(&rest) {
                    emails.push(rest);
                }
            } else if !compact_names.contains(&rest) {
                compact_names.push(rest);
            }
        }
    }
    if ids.is_empty() && emails.is_empty() && compact_names.is_empty() {
        return Ok(Vec::new());
    }
    let candidates = tx.mentioned_org_users(org, author, &ids, &emails, &compact_names)?;
    Ok(candidates
        .into_iter()
        .filter(|person| person.id != author && mentions(body, person))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rahul() -> User {
        User { id: "usr_1".into(), email: "rahul@acme.test".into(), name: "Rahul K".into(), is_operator: false, created_at: 0 }
    }

    #[test]
    fn every_form_of_a_mention_is_found() {
        let p = rahul();
        for body in ["hi @{usr_1}", "hi @{user:usr_1}!", "@rahul@acme.test, look", "thanks @RahulK.", "@RahulK: ok"] {
            assert!(mentions(body, &p), "{body}");
        }
    }

    #[test]
    fn near_misses_are_not_mentions() {
        let p = rahul();
        for body in ["hi @{usr_10}", "mail rahul@acme.test", "@Rahul", "@RahulKay", "@{bot:usr_1/b}"] {
            assert!(!mentions(body, &p), "{body}");
        }
    }
}
