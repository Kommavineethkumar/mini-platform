//! @mentions, one parser for task comments and messages.
//!
//! A body mentions a person with `@{<userId>}`, `@{user:<userId>}`, `@<email>` or `@<Name>` (the name without spaces).
//! A word may end in `,` `.` `!` `:` or `;`.

use crate::model::{MemberStatus, User};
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
    Ok(tx
        .org_members(org)?
        .into_iter()
        .filter(|(member, person)| member.status == MemberStatus::Active && person.id != author && mentions(body, person))
        .map(|(_, person)| person)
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
