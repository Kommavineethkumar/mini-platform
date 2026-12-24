//! Whose an entry of the core room `picks` is (docs/design/collaboration-framework.md, "A question with answers").
//!
//! `pick:<message>:<person>` is what a person picked, `ask:<message>` says where a question is and how it closed, from whoever asked it.
//! Only they write them. Somebody else may take one out when it counts nowhere or is old, and whoever asked takes out what came after
//! the end before the question is open again. What a question and a pick are is `sdk/types/itemQuestion.ts`.

use super::RoomPath;
use crate::model::{Address, CollabEntryRow, MessageRow};
use serde_json::Value;

/// A question nobody closes closes by itself after this long (`OPEN_MS`).
const OPEN_MS: i64 = 30 * 86_400_000;
/// In a full room a question goes this long after it was closed (`SHUT_MS`), and a room with more entries than this is full (`ROOM_MAX`).
const SHUT_MS: i64 = 7 * 86_400_000;
const ROOM_MAX: usize = 400;

pub(super) fn is_picks_room(p: &RoomPath) -> bool {
    p.app_id == "core" && p.room == "picks"
}

pub(super) fn is_full(entries: usize) -> bool {
    entries > ROOM_MAX
}

/// The message an entry is about, and for a pick whose it is. `None` for an id that is neither.
pub(super) fn about(key: &str) -> Option<(&str, Option<&str>)> {
    let parts: Vec<&str> = key.split(':').collect();
    match parts[..] {
        ["ask", message] if !message.is_empty() => Some((message, None)),
        ["pick", message, person] if !message.is_empty() && !person.is_empty() => {
            Some((message, Some(person)))
        }
        _ => None,
    }
}

/// What there is to know of the question an entry is about.
pub(super) struct Question {
    /// Nothing when the message is not there any more, or was taken back.
    pub message: Option<MessageRow>,
    /// Its `ask:` entry.
    pub ask: Option<CollabEntryRow>,
    /// The room has so many entries that closed questions go sooner.
    pub full: bool,
}

/// Whether `user` may write (`tomb`: take out) the entry `key`, which stands as `live`.
pub(super) fn theirs(
    q: &Question,
    user: &str,
    key: &str,
    live: Option<&CollabEntryRow>,
    tomb: bool,
    now: i64,
) -> bool {
    let Some((_, person)) = about(key) else {
        return true;
    };
    let message = q.message.as_ref();
    let author = message.and_then(|m| match &m.from {
        Address::User { id, host: None } => Some(id.as_str()),
        _ => None,
    });
    let whose = person.or(author);
    // Of a question that is not there only a pick is somebody's to write.
    if whose == Some(user) || (whose.is_none() && message.is_none()) {
        return true;
    }
    let Some(row) = live.filter(|_| tomb) else {
        return false;
    };
    // Under somebody's name and not theirs, or of a question that is not there: it counts nowhere.
    let Some(m) = message.filter(|m| {
        Some(row.by_user.as_str()) == whose
            && row.value["conversation"].as_str() == Some(m.conversation_id.as_str())
    }) else {
        return true;
    };
    // What somebody else wrote there closes nothing.
    let ask = q
        .ask
        .as_ref()
        .filter(|a| author == Some(a.by_user.as_str()));
    let closed = ask.is_some_and(|a| a.value["closed"].is_number());
    if now - m.at >= OPEN_MS && now - row.at >= OPEN_MS
        || q.full && closed && ask.is_some_and(|a| now - a.at >= SHUT_MS)
    {
        return true;
    }
    let end = ask
        .and_then(|a| until(&a.value))
        .unwrap_or(i64::MAX)
        .min(m.at + OPEN_MS);
    let late = row.at >= end || closed && ask.is_some_and(|a| row.seq > a.seq);
    person.is_some()
        && author == Some(user)
        && (late || row.value["picks"].as_array().is_none_or(|p| p.is_empty()))
}

/// When a question closes by itself, where whoever asked said so.
fn until(ask: &Value) -> Option<i64> {
    ask["until"].as_i64().filter(|n| *n > 0)
}

/// Does `value`, written to the `ask:` entry that stands as `live`, put the end of the question where it can not be put? An end is
/// ahead when it is set, and stays as it was when the question is closed after it: so what came before it never turns late.
pub(super) fn ends_before_now(
    key: &str,
    live: Option<&CollabEntryRow>,
    value: &Value,
    now: i64,
) -> bool {
    matches!(about(key), Some((_, None)))
        && until(value)
            .is_some_and(|end| end <= now && live.and_then(|row| until(&row.value)) != Some(end))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const DAY: i64 = 86_400_000;
    const NOW: i64 = 1_000 * DAY;

    fn row(key: &str, by: &str, seq: i64, days: i64, value: Value) -> CollabEntryRow {
        CollabEntryRow {
            ns: "e".into(),
            key: key.into(),
            value,
            seq,
            by_user: by.into(),
            at: NOW - days * DAY,
            tomb: false,
            field_versions: Default::default(),
        }
    }
    fn pick(by: &str, seq: i64, days: i64, picks: Value) -> CollabEntryRow {
        row(
            "pick:m1:ben",
            by,
            seq,
            days,
            json!({"v": 1, "conversation": "c1", "place": 3, "picks": picks}),
        )
    }
    fn asked(days: i64, ask: Option<CollabEntryRow>) -> Question {
        let from = Address::User {
            id: "ana".into(),
            host: None,
        };
        let message = MessageRow {
            id: "m1".into(),
            conversation_id: "c1".into(),
            seq: 3,
            from,
            sender_id: "ana".into(),
            via: None,
            client_id: None,
            subject: Some("question".into()),
            body: "Tea?\n1. Yes\n2. No".into(),
            mentions: vec![],
            reply_to: None,
            hops: 0,
            at: NOW - days * DAY,
            edited_at: None,
            removed_at: None,
        };
        Question {
            message: Some(message),
            ask,
            full: false,
        }
    }
    fn ask(seq: i64, days: i64, more: Value) -> CollabEntryRow {
        let mut value = json!({"v": 1, "conversation": "c1", "place": 3});
        value
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        row("ask:m1", "ana", seq, days, value)
    }
    fn takes_out(q: &Question, user: &str, row: &CollabEntryRow) -> bool {
        theirs(q, user, &row.key, Some(row), true, NOW)
    }

    #[test]
    fn a_pick_is_written_by_its_person_and_an_ask_by_whoever_asked() {
        let q = asked(1, None);
        for (user, key, may) in [
            ("ben", "pick:m1:ben", true),
            ("ana", "pick:m1:ben", false),
            ("ana", "ask:m1", true),
            ("ben", "ask:m1", false),
            ("ben", "else", true),
        ] {
            assert_eq!(theirs(&q, user, key, None, false, NOW), may, "{user} {key}");
        }
        let gone = Question { message: None, ..q };
        assert!(theirs(&gone, "ben", "ask:m1", None, false, NOW));
        assert!(!theirs(&gone, "ana", "pick:m1:ben", None, false, NOW));
    }

    #[test]
    fn whoever_asked_takes_out_only_what_does_not_count() {
        let given = pick("ben", 5, 1, json!([1]));
        assert!(!takes_out(&asked(2, None), "ana", &given));
        assert!(!takes_out(
            &asked(2, Some(ask(9, 0, json!({"closed": 1})))),
            "ana",
            &given
        ));
        let late = asked(3, Some(ask(4, 2, json!({"closed": 0}))));
        assert!(takes_out(&late, "ana", &given) && !takes_out(&late, "cy", &given));
        assert!(takes_out(
            &asked(4, Some(ask(4, 3, json!({"until": NOW - 2 * DAY})))),
            "ana",
            &given
        ));
        assert!(takes_out(
            &asked(2, None),
            "ana",
            &pick("ben", 5, 1, json!([]))
        ));
        // Written by somebody else, an end is none.
        let mut forged = ask(4, 2, json!({"closed": 0}));
        forged.by_user = "cy".into();
        assert!(!takes_out(&asked(3, Some(forged.clone())), "ana", &given));
        assert!(takes_out(&asked(3, None), "ben", &forged));
    }

    #[test]
    fn an_end_is_ahead_when_it_is_set() {
        let at = |days: i64| json!({"until": NOW + days * DAY, "closed": 1});
        assert!(
            !ends_before_now("ask:m1", None, &at(1), NOW)
                && !ends_before_now("ask:m1", None, &json!({}), NOW)
        );
        assert!(ends_before_now("ask:m1", None, &at(-1), NOW));
        // Closed after its end, a question keeps the end it had.
        assert!(!ends_before_now(
            "ask:m1",
            Some(&ask(4, 3, json!({"until": NOW - DAY}))),
            &at(-1),
            NOW
        ));
        assert!(ends_before_now(
            "ask:m1",
            Some(&ask(4, 3, json!({"until": NOW - DAY}))),
            &at(-2),
            NOW
        ));
        assert!(!ends_before_now("pick:m1:ben", None, &at(-1), NOW));
    }

    #[test]
    fn anybody_takes_out_what_is_old_or_counts_nowhere() {
        let given = pick("ben", 5, 1, json!([1]));
        assert!(!takes_out(&asked(2, None), "cy", &given));
        assert!(takes_out(
            &asked(2, None),
            "cy",
            &pick("dee", 5, 1, json!([1]))
        ));
        assert!(takes_out(
            &Question {
                message: None,
                ask: None,
                full: false
            },
            "cy",
            &given
        ));
        let old = pick("ben", 5, 30, json!([1]));
        assert!(
            takes_out(&asked(31, None), "cy", &old) && !takes_out(&asked(29, None), "cy", &old)
        );
        let shut = |days, full| Question {
            full,
            ..asked(20, Some(ask(9, days, json!({"closed": 1}))))
        };
        assert!(takes_out(&shut(7, true), "cy", &given));
        assert!(
            !takes_out(&shut(6, true), "cy", &given) && !takes_out(&shut(7, false), "cy", &given)
        );
        assert!(takes_out(
            &shut(7, true),
            "cy",
            &ask(9, 7, json!({"closed": 1}))
        ));
    }
}
