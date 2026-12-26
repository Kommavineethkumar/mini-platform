//! Whose an entry of the core room `asked` is (docs/design/collaboration-framework.md, "A poll for everyone" and "A look back").
//!
//! The room holds polls and look backs, and what each person said in them. An entry's id names its person, and only
//! that person writes it. Somebody else may take it out when nobody reads it any more, and whoever asked a poll takes
//! out what came after its end, which never counted, before they open it again. What a poll and a look back are is
//! `sdk/types/teamPolls.ts` and `lookBacks.ts`; this reads no more of them than it needs to tell when one is over.

use super::{Op, RoomPath};
use crate::model::CollabEntryRow;
use serde_json::Value;

/// Nobody reads what ended longer ago than this. A poll or look back nobody closes ends by itself after as long.
const KEEP_MS: i64 = 30 * 86_400_000;

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Poll,
    Look,
}

impl Kind {
    /// How many that are over a place lists.
    fn listed(self) -> usize {
        match self {
            Kind::Poll => 30,
            Kind::Look => 8,
        }
    }
}

/// What an id says: which poll or look back it is about, whose it is, and whether it is the poll or look back itself.
struct About<'a> {
    kind: Kind,
    of: &'a str,
    person: &'a str,
    whole: bool,
}

pub(super) fn is_asked_room(p: &RoomPath) -> bool {
    p.app_id == "core" && p.room == "asked"
}

/// `None` for an id that names nobody.
fn about(key: &str) -> Option<About<'_>> {
    let parts: Vec<&str> = key.split(':').collect();
    let (kind, whole, len) = match *parts.first()? {
        "poll" => (Kind::Poll, true, 3),
        "pick" => (Kind::Poll, false, 3),
        "made" => (Kind::Poll, false, 4),
        "look" => (Kind::Look, true, 3),
        "too" => (Kind::Look, false, 3),
        "note" | "next" => (Kind::Look, false, 4),
        _ => return None,
    };
    (parts.len() == len && parts.iter().all(|p| !p.is_empty())).then(|| About {
        kind,
        of: parts[1],
        person: parts[2],
        whole,
    })
}

/// Does one of these take out what somebody else said? Then the whole room says whether it may ([`theirs`]).
pub(super) fn needs_room(ops: &[Option<Op>], user: &str) -> bool {
    ops.iter()
        .flatten()
        .any(|op| matches!(op, Op::Del { id, .. } if about(id).is_some_and(|a| a.person != user)))
}

/// When a poll or look back ends or did. Not before whoever asked last wrote it, whatever it says: what they closed, and what
/// says nothing readable, ended when it was written.
fn ends(row: &CollabEntryRow) -> i64 {
    let v = &row.value;
    if v["v"] != 1 || v["closed"].is_number() {
        return row.at;
    }
    let millis = |v: &Value| v.as_i64().filter(|n| *n > 0);
    let last = millis(&v["asked"]).map_or(row.at, |at| at.min(row.at)) + KEEP_MS;
    millis(&v["until"])
        .map_or(last, |until| until.min(last))
        .max(row.at)
}

/// Is `row` one its person wrote? What stands under somebody's name and is not theirs counts nowhere.
fn own(row: &CollabEntryRow) -> bool {
    about(&row.key).is_none_or(|a| a.person == row.by_user)
}

/// The polls or look backs of a room that count as one.
fn wholes(
    room: &[CollabEntryRow],
    kind: Kind,
) -> impl Iterator<Item = (&CollabEntryRow, About<'_>)> {
    room.iter()
        .filter(|r| r.ns == "e" && !r.tomb && own(r))
        .filter_map(move |r| {
            about(&r.key)
                .filter(|a| a.whole && a.kind == kind)
                .map(|a| (r, a))
        })
}

/// Is it out of the list of those that are over? `row` is over.
fn out_of_list(room: &[CollabEntryRow], kind: Kind, row: &CollabEntryRow, now: i64) -> bool {
    let end = ends(row);
    wholes(room, kind)
        .filter(|(r, _)| r.key != row.key && ends(r) <= now && ends(r) > end)
        .count()
        >= kind.listed()
}

/// May anybody take out what was said in the poll or look back `row`, or itself? Whoever asked need not wait.
fn read_no_more(
    room: &[CollabEntryRow],
    kind: Kind,
    row: &CollabEntryRow,
    user: &str,
    now: i64,
) -> bool {
    let end = ends(row);
    let old = now - end >= KEEP_MS;
    // A poll leaves the list by its age, too.
    if kind == Kind::Poll && old {
        return true;
    }
    end <= now && (old || row.by_user == user) && out_of_list(room, kind, row, now)
}

/// An answer that never counted: one that was taken back, or that came after the end of the poll. One from before whoever asked last
/// changed the poll is not late.
fn never_counted(poll: &CollabEntryRow, pick: &CollabEntryRow) -> bool {
    pick.value["picks"].as_array().is_none_or(Vec::is_empty)
        || (pick.seq > poll.seq && (poll.value["closed"].is_number() || pick.at >= ends(poll)))
}

/// Whether `user` may write (`tomb`: take out) the entry `key`, which stands as `live`. `room` is the whole room as it was when the
/// request came, where [`needs_room`] asks for it.
pub(super) fn theirs(
    room: &[CollabEntryRow],
    user: &str,
    key: &str,
    live: Option<&CollabEntryRow>,
    tomb: bool,
    now: i64,
) -> bool {
    let Some(a) = about(key) else { return true };
    if a.person == user {
        return true;
    }
    let Some(row) = live.filter(|_| tomb) else {
        return false;
    };
    if !own(row) {
        return true;
    }
    if a.whole {
        return read_no_more(room, a.kind, row, user, now);
    }
    let mut of = wholes(room, a.kind)
        .filter(|(_, w)| w.of == a.of)
        .map(|(r, _)| r)
        .peekable();
    if of.peek().is_none() {
        // Whoever took the poll or look back out may be about to undo that.
        return now - row.at >= KEEP_MS;
    }
    // The answer says whose poll it is for: nobody else's stands in for it.
    let asked_by_user = |poll: &CollabEntryRow| {
        poll.by_user == user
            && row.value["conversation"]
                .as_str()
                .is_some_and(|c| c.starts_with(&format!("poll.{user}.")))
    };
    let mut all_over = true;
    for whole in of {
        if a.kind == Kind::Poll
            && key.starts_with("pick:")
            && asked_by_user(whole)
            && never_counted(whole, row)
        {
            return true;
        }
        all_over &= read_no_more(room, a.kind, whole, user, now);
    }
    all_over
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
            field_versions: json!({}),
        }
    }
    fn poll(id: &str, by: &str, seq: i64, days: i64, more: Value) -> CollabEntryRow {
        let mut v = json!({"v": 1, "text": "Which day?", "answers": ["Mon", "Tue"], "asked": NOW - days * DAY});
        v.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        row(&format!("poll:{id}:{by}"), by, seq, days, v)
    }
    fn pick(id: &str, by: &str, seq: i64, days: i64, picks: Value) -> CollabEntryRow {
        row(
            &format!("pick:{id}:{by}"),
            by,
            seq,
            days,
            json!({"v": 1, "conversation": "poll.asha.abc-def", "place": 1, "picks": picks}),
        )
    }
    fn look(id: &str, by: &str, seq: i64, days: i64) -> CollabEntryRow {
        row(
            &format!("look:{id}:{by}"),
            by,
            seq,
            days,
            json!({"v": 1, "about": "Launch", "asked": NOW - days * DAY, "closed": NOW - days * DAY}),
        )
    }
    /// May `user` take `key` out of `room`?
    fn out(room: &[CollabEntryRow], user: &str, key: &str) -> bool {
        theirs(
            room,
            user,
            key,
            room.iter().find(|r| r.key == key),
            true,
            NOW,
        )
    }

    #[test]
    fn only_the_person_an_entry_names_writes_it() {
        for key in [
            "poll:a:ben",
            "pick:a:ben",
            "made:a:ben:1",
            "look:a:ben",
            "note:a:ben:1",
            "too:a:ben",
            "next:a:ben:1",
        ] {
            let there = row(key, "ben", 1, 0, json!({"v": 1}));
            for live in [None, Some(&there)] {
                assert!(theirs(&[], "ben", key, live, false, NOW), "{key}");
                assert!(theirs(&[], "ben", key, live, true, NOW), "{key}");
                assert!(!theirs(&[], "asha", key, live, false, NOW), "{key}");
                assert!(!theirs(&[], "asha", key, live, true, NOW), "{key}");
            }
        }
        // An id that names nobody is everybody's, and what stands under somebody else's name is nobody's answer.
        for key in [
            "card_1",
            "pick:a",
            "pick::ben",
            "poll:a:ben:1",
            "note:a:ben",
            "",
        ] {
            assert!(theirs(&[], "asha", key, None, false, NOW), "{key}");
        }
        assert!(out(
            &[
                poll("a", "asha", 1, 0, json!({})),
                row("pick:a:ben", "cy", 2, 0, json!({"v": 1}))
            ],
            "dev",
            "pick:a:ben"
        ));
    }

    #[test]
    fn whoever_asked_takes_out_only_what_never_counted() {
        let open = [
            poll("a", "asha", 1, 2, json!({})),
            pick("a", "ben", 2, 1, json!([0])),
            pick("a", "cy", 3, 1, json!([])),
        ];
        assert!(!out(&open, "asha", "pick:a:ben"));
        assert!(out(&open, "asha", "pick:a:cy"));
        assert!(!out(&open, "ben", "pick:a:cy"));

        let closed = [
            pick("a", "ben", 2, 1, json!([0])),
            poll("a", "asha", 3, 1, json!({"closed": 1})),
            pick("a", "cy", 4, 0, json!([1])),
        ];
        assert!(!out(&closed, "asha", "pick:a:ben"));
        assert!(out(&closed, "asha", "pick:a:cy"));
        assert!(!out(&closed, "ben", "pick:a:cy"));

        // A poll with an end: what came after it, and not what came before a new end was written.
        let ran_out = [
            poll("a", "asha", 1, 3, json!({"until": NOW - DAY})),
            pick("a", "ben", 2, 2, json!([0])),
            pick("a", "cy", 3, 0, json!([1])),
        ];
        assert!(!out(&ran_out, "asha", "pick:a:ben"));
        assert!(out(&ran_out, "asha", "pick:a:cy"));
        let moved = [
            pick("a", "ben", 2, 2, json!([0])),
            poll(
                "a",
                "asha",
                3,
                0,
                json!({"until": NOW - 3 * DAY, "asked": 1}),
            ),
        ];
        assert!(!out(&moved, "asha", "pick:a:ben"));

        // Another poll with the same id does not make somebody who asked of its writer.
        let twin = [
            poll("a", "asha", 1, 2, json!({})),
            poll("a", "dev", 2, 2, json!({"closed": 0})),
            pick("a", "ben", 3, 1, json!([0])),
        ];
        assert!(!out(&twin, "dev", "pick:a:ben"));
    }

    #[test]
    fn anybody_takes_out_what_nobody_reads_any_more() {
        let room = |days: i64| {
            [
                poll("a", "asha", 1, days, json!({"closed": 1})),
                pick("a", "ben", 2, days, json!([0])),
                row("made:a:ben:1", "ben", 3, days, json!({"v": 1})),
            ]
        };
        for key in ["poll:a:asha", "pick:a:ben", "made:a:ben:1"] {
            assert!(!out(&room(29), "dev", key), "{key}");
            assert!(out(&room(30), "dev", key), "{key}");
        }
        // Nobody closed it: it was over after 30 days, and could be read for 30 more.
        assert!(!out(
            &[poll("a", "asha", 1, 59, json!({}))],
            "dev",
            "poll:a:asha"
        ));
        assert!(out(
            &[poll("a", "asha", 1, 60, json!({}))],
            "dev",
            "poll:a:asha"
        ));
        // The poll was taken out: its answers wait for an undo.
        assert!(!out(
            &[pick("a", "ben", 1, 29, json!([0]))],
            "asha",
            "pick:a:ben"
        ));
        assert!(out(
            &[pick("a", "ben", 1, 30, json!([0]))],
            "dev",
            "pick:a:ben"
        ));
    }

    #[test]
    fn a_long_list_makes_room_and_the_older_ones_go() {
        let mut room = vec![
            pick("a", "ben", 1, 11, json!([0])),
            poll("a", "asha", 2, 10, json!({"closed": 1})),
        ];
        room.extend((0..29).map(|n| poll(&format!("n{n}"), "dev", 3 + n, 5, json!({"closed": 0}))));
        assert!(!out(&room, "asha", "pick:a:ben"));
        room.push(poll("last", "dev", 50, 1, json!({"closed": 0})));
        assert!(out(&room, "asha", "pick:a:ben"));
        assert!(!out(&room, "dev", "pick:a:ben"));
        assert!(!out(&room, "dev", "poll:a:asha"));

        // The last look backs can be read for as long as they are the last.
        let mut looks = vec![
            look("a", "asha", 1, 90),
            row("note:a:ben:1", "ben", 2, 91, json!({"v": 1})),
            look("b", "asha", 3, 20),
            row("too:b:ben", "ben", 4, 20, json!({"v": 1})),
        ];
        looks.extend((0..7).map(|n| look(&format!("n{n}"), "dev", 10 + n, 5)));
        assert!(out(&looks, "dev", "note:a:ben:1") && out(&looks, "dev", "look:a:asha"));
        assert!(!out(&looks, "asha", "too:b:ben"));
        looks.push(look("last", "dev", 30, 1));
        assert!(out(&looks, "asha", "too:b:ben"));
        assert!(!out(&looks, "dev", "too:b:ben"));
        looks.remove(4);
        looks.remove(4);
        assert!(!out(&looks, "dev", "note:a:ben:1"));
    }
}
