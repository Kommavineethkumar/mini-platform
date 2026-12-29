//! Entries that are one person's own, in Mini's rooms (docs/PORTAL_API.md, "A person's own entry in an app's room").
//!
//! Most of what a team shares is everybody's to change. Some of it is one person's word: a vote, a check-in, the days they are away. The
//! id of such an entry names them, or it is of whoever wrote it, and [`OWN`] says which ids those are. Only they write one. Taking one
//! out is theirs too, and whoever runs the place may; others only where the app that keeps it tidies up, as [`Also`] says.

use super::RoomPath;
use crate::model::CollabEntryRow;
use mini_contract::app_ids;

const DAY: i64 = 86_400_000;

/// Where an id says whose it is.
#[derive(Clone, Copy)]
enum Who {
    /// All that comes after the lead.
    Rest,
    /// The last part, with this between the parts.
    Last(char),
    /// This part, counted from 0 with the lead in it.
    Part(char, usize),
    /// It does not: whoever wrote it.
    Writer,
}

/// Who else may take an entry out.
#[derive(Clone, Copy)]
enum Also {
    /// The person in this part of the id. With `Last` parts in front of them it counts from the end.
    Part(char, usize),
    FromEnd(char, usize),
    /// Whoever this field of the value names, by their id or at the end of an id with this between its parts.
    Named(&'static str, char),
    /// Anyone, once it was written this many days ago.
    Days(i64),
    /// Anyone, with this many newer entries in the room.
    Behind(usize),
    /// Anyone, when the entry it goes with is not there: this lead and that part of the id.
    Without(&'static str, char, usize),
    /// The same, where the ids of what it goes with have a further part, which is a person's.
    WithoutAny(&'static str, char, usize),
    /// Whoever wrote the entry it goes with, named as for `Without`, and anyone once that is closed or this many days old.
    Kept(&'static str, char, usize, i64),
    /// Anyone, when the day in the `date` of the entry it goes with was this many days ago.
    DayOver(&'static str, char, usize, i64),
}

/// One kind of entry.
struct Own {
    app: &'static str,
    /// The room's name, or how it begins with a `*` after that.
    room: &'static str,
    lead: &'static str,
    /// `None` where it is everybody's after all: the first line that fits an id counts.
    who: Option<Who>,
    also: &'static [Also],
    /// It goes with its card and comes back with it, whoever takes the card out or puts it back.
    card: bool,
}

const fn own(app: &'static str, room: &'static str, lead: &'static str, who: Who) -> Own {
    Own {
        app,
        room,
        lead,
        who: Some(who),
        also: &[],
        card: false,
    }
}
const fn or(
    app: &'static str,
    room: &'static str,
    lead: &'static str,
    who: Who,
    also: &'static [Also],
) -> Own {
    Own {
        app,
        room,
        lead,
        who: Some(who),
        also,
        card: false,
    }
}
const fn shared(app: &'static str, room: &'static str, lead: &'static str) -> Own {
    Own {
        app,
        room,
        lead,
        who: None,
        also: &[],
        card: false,
    }
}
const fn on_card(lead: &'static str) -> Own {
    Own {
        app: app_ids::CREATIVE,
        room: "s.*",
        lead,
        who: Some(Who::Part(':', 2)),
        also: &[],
        card: true,
    }
}

use Also::{Behind, DayOver, Days, FromEnd, Kept, Named, Without, WithoutAny};
use Who::{Last, Part, Rest, Writer};

/// A chore's entries go after a month, with their chore, and the oldest in a full list.
const OF_A_CHORE: &[Also] = &[Days(27), Without("c:", ':', 1), Behind(1000)];
const OF_A_HABIT: &[Also] = &[Without("h:", ':', 1)];
/// What people say to a dinner goes with it, and a week after its day.
const OF_A_DINNER: &[Also] = &[Without("d:", ':', 1), DayOver("d:", ':', 1, 6)];
const OF_A_CHANGE: &[Also] = &[Kept("c.", '.', 1, 29)];
const OF_AN_APP: &[Also] = &[Named("app", '~')];

static OWN: &[Own] = &[
    // The main window
    own("core", "status", "status:", Rest),
    own("core", "status", "zone:", Rest),
    own("core", "about", "about-", Rest),
    // What Mini has told a person of, and when they want to hear: another of their devices goes by it.
    own("core", "told", "due-", Rest),
    or("core", "starters", "steps-", Rest, &[Days(179)]),
    or("core", "starters", "hello-", Last('~'), &[Days(59)]),
    or("core", "starters", "coming-", Last('~'), &[Days(59)]),
    // Whom it is for takes it out once they have read it.
    or(
        "core",
        "starters",
        "back-",
        Last('~'),
        &[Also::Part('~', 0)],
    ),
    or("core", "starters", "yes-", Last('~'), &[Also::Part('~', 0)]),
    own("core", "starters", "gone-", Last('~')),
    or(
        "core",
        "starters",
        "over-",
        Last('~'),
        &[Also::Part('~', 0)],
    ),
    or("core", "activity", "", Writer, &[Behind(150)]),
    or("core", "ruleruns", "run-", Writer, &[Days(1), Behind(900)]),
    // Check-ins
    own(app_ids::CHECKIN, "blockers", "h:", Last('~')),
    own(app_ids::CHECKIN, "blockers", "a:", Last('~')),
    own(app_ids::CHECKIN, "blockers", "m:", Last('~')),
    own(app_ids::CHECKIN, "days", "a:", Last('~')),
    own(app_ids::CHECKIN, "days", "p:", Rest),
    own(app_ids::CHECKIN, "signoffs", "s:", Last('~')),
    own(app_ids::CHECKIN, "handover", "h:", Rest),
    own(app_ids::CHECKIN, "handover", "a:", Last('~')),
    own(app_ids::CHECKIN, "replies", "r:", Writer),
    own(app_ids::CHECKIN, "highlights", "x:", Last('~')),
    own(app_ids::CHECKIN, "highlights", "t:", Last('~')),
    // Whoever wrote the line may take it off the highlights again.
    or(
        app_ids::CHECKIN,
        "highlights",
        "h:",
        Last('~'),
        &[Named("who", '~')],
    ),
    // What somebody shows with a line of their own check-in.
    own(app_ids::CHECKIN, "shown", "w:", Last('~')),
    // What somebody said of a goal is their word. It goes for good with the goal, whoever tidies up.
    or(
        app_ids::CHECKIN,
        "goals",
        "m:",
        Last('~'),
        &[Without("g:", ':', 1)],
    ),
    // Schedule
    own(app_ids::SCHEDULE, "schedule-replies", "", Last('~')),
    own(app_ids::SCHEDULE, "schedule-which-time", "q~", Last('~')),
    own(app_ids::SCHEDULE, "schedule-which-time", "a~", Last('~')),
    own(app_ids::SCHEDULE, "schedule-open", "", Last('~')),
    own(app_ids::SCHEDULE, "schedule-away", "", Last('~')),
    own(app_ids::SCHEDULE, "schedule-busy", "", Last('~')),
    // Focus
    own(app_ids::FOCUS, "in-focus", "", Rest),
    shared(app_ids::FOCUS, "focus-plans", "every."),
    own(app_ids::FOCUS, "focus-plans", "", Last(':')),
    own(app_ids::FOCUS, "focus-promises", "", Last(':')),
    shared(app_ids::FOCUS, "focus-notes", "read:"),
    shared(app_ids::FOCUS, "focus-notes", "now:"),
    or(
        app_ids::FOCUS,
        "focus-notes",
        "",
        Part(':', 0),
        &[Named("to", ':')],
    ),
    // Dashboard
    own(app_ids::DASHBOARD, "team-today", "", Rest),
    own(app_ids::DASHBOARD, "notices", "notice.", Last('.')),
    own(app_ids::DASHBOARD, "notices", "seen.", Last('.')),
    or(
        app_ids::DASHBOARD,
        "questions",
        "ask.",
        Last('.'),
        &[Days(1)],
    ),
    or(
        app_ids::DASHBOARD,
        "questions",
        "answer.",
        Last('.'),
        &[Days(1)],
    ),
    or(
        app_ids::DASHBOARD,
        "goals",
        "sum.",
        Last('.'),
        &[Without("goal.", '.', 1), Days(1)],
    ),
    // Habits and Chores
    own(app_ids::HABITS, "together", "m:", Last(':')),
    own(app_ids::HABITS, "together", "a:", Rest),
    or(app_ids::HABITS, "together", "c:", Last(':'), OF_A_HABIT),
    or(app_ids::HABITS, "together", "n:", Last(':'), OF_A_HABIT),
    or(app_ids::HABITS, "together", "t:", Last(':'), OF_A_HABIT),
    or(app_ids::HABITS, "together", "i:", Last(':'), OF_A_HABIT),
    own(app_ids::CHORES, "chores", "a:", Rest),
    or(app_ids::CHORES, "chores", "d:", Last(':'), OF_A_CHORE),
    or(app_ids::CHORES, "chores", "h:", Last(':'), OF_A_CHORE),
    or(app_ids::CHORES, "chores", "t:", Last(':'), OF_A_CHORE),
    or(app_ids::CHORES, "chores", "y:", Last(':'), OF_A_CHORE),
    or(app_ids::CHORES, "chores", "p:", Last(':'), OF_A_CHORE),
    or(app_ids::CHORES, "chores", "n:", Last(':'), OF_A_CHORE),
    or(app_ids::CHORES, "chores", "o:", Last(':'), OF_A_CHORE),
    // Reader and Articles
    own(app_ids::READER, "review-looks", "ask:", Part(':', 1)),
    own(app_ids::READER, "review-looks", "answer:", Part(':', 1)),
    own(app_ids::READER, "team-highlights", "share:", Part(':', 1)),
    own(app_ids::READER, "team-highlights", "mark:", Part(':', 1)),
    own(app_ids::READER, "team-highlights", "reply:", Part(':', 1)),
    or(
        app_ids::ARTICLES,
        "reading",
        "r:",
        Last(':'),
        &[Without("a:", ':', 1)],
    ),
    // Cookbook, Bills and Recipes
    or(
        app_ids::COOKBOOK,
        "dinners",
        "c:",
        Last(':'),
        &[Without("d:", ':', 1)],
    ),
    or(app_ids::COOKBOOK, "dinners", "e:", Last(':'), OF_A_DINNER),
    or(app_ids::COOKBOOK, "dinners", "b:", Last(':'), OF_A_DINNER),
    or(app_ids::COOKBOOK, "dinners", "h:", Last(':'), OF_A_DINNER),
    or(app_ids::COOKBOOK, "dinners", "t:", Last(':'), OF_A_DINNER),
    or(
        app_ids::COOKBOOK,
        "dishes",
        "w:",
        Last(':'),
        &[Without("d:", ':', 1)],
    ),
    own(app_ids::COOKBOOK, "trips", "t:", Rest),
    own(app_ids::COOKBOOK, "eaters", "n:", Rest),
    own(app_ids::BILLS, "subscriptions", "u:", Last('~')),
    own(app_ids::RECIPES, "recipe-library", "recipe~", Last('~')),
    own(app_ids::RECIPES, "recipe-library", "suggest~", Last('~')),
    own(app_ids::RECIPES, "recipe-library", "runs~", Last('~')),
    own(app_ids::RECIPES, "recipe-library", "result~", Last('~')),
    own(app_ids::RECIPES, "recipe-library", "ask~", Last('~')),
    own(app_ids::RECIPES, "recipe-library", "cover~", Last('~')),
    own(app_ids::RECIPES, "recipe-library", "offer~", Last('~')),
    own(app_ids::RECIPES, "recipe-library", "answer~", Part('~', 2)),
    or(
        app_ids::RECIPES,
        "recipe-library",
        "reply~",
        Last('~'),
        &[FromEnd('~', 1)],
    ),
    // Browser
    own(app_ids::BROWSER, "team-pages", "r:", Rest),
    own(app_ids::BROWSER, "team-pages", "k:", Rest),
    own(app_ids::BROWSER, "team-pages", "w:", Rest),
    own(app_ids::BROWSER, "team-pages", "q:", Writer),
    own(app_ids::BROWSER, "team-pages", "y:", Writer),
    own(app_ids::BROWSER, "team-pages", "h:", Writer),
    own(app_ids::BROWSER, "team-watches", "f:", Rest),
    // Editor and Terminal
    or(
        app_ids::EDITOR,
        "change-looks",
        "a.",
        Last('.'),
        OF_A_CHANGE,
    ),
    or(app_ids::EDITOR, "change-looks", "m.", Writer, OF_A_CHANGE),
    own(app_ids::TERMINAL, "shared-commands", "s~", Last('~')),
    own(app_ids::TERMINAL, "shared-commands", "p~", Last('~')),
    own(app_ids::TERMINAL, "shared-commands", "b~", Last('~')),
    own(app_ids::TERMINAL, "shared-commands", "w~", Last('~')),
    or(
        app_ids::TERMINAL,
        "shared-commands",
        "t~",
        Last('~'),
        &[WithoutAny("b~", '~', 1)],
    ),
    or(
        app_ids::TERMINAL,
        "shared-commands",
        "n~",
        Last('~'),
        &[WithoutAny("b~", '~', 1)],
    ),
    or(
        app_ids::TERMINAL,
        "shared-commands",
        "d~",
        Last('~'),
        &[WithoutAny("b~", '~', 1)],
    ),
    // Voice
    own(app_ids::VOICE, "messages", "t~", Part('~', 1)),
    or(
        app_ids::VOICE,
        "messages",
        "r~",
        Last('~'),
        &[Also::Part('~', 1)],
    ),
    own(app_ids::VOICE, "handoffs", "h~", Part('~', 1)),
    own(app_ids::VOICE, "handoffs", "m~", Part('~', 1)),
    or(
        app_ids::VOICE,
        "handoffs",
        "a~",
        Last('~'),
        &[Also::Part('~', 1)],
    ),
    own(app_ids::VOICE, "words", "w-", Writer),
    // Moldable and Builder
    own(app_ids::MOLDABLE, "shared-views", "v/", Part('/', 1)),
    own(app_ids::MOLDABLE, "pinned-results", "r/", Part('/', 1)),
    own(app_ids::MOLDABLE, "pinned-results", "ran/", Part('/', 1)),
    own(app_ids::BUILDER, "team-apps", "app~", Last('~')),
    own(app_ids::BUILDER, "team-apps", "done~", Last('~')),
    own(app_ids::BUILDER, "team-apps", "hand~", Last('~')),
    own(app_ids::BUILDER, "team-apps", "ask~", Last('~')),
    or(app_ids::BUILDER, "team-apps", "say~", Last('~'), OF_AN_APP),
    or(
        app_ids::BUILDER,
        "team-apps",
        "answer~",
        Last('~'),
        OF_AN_APP,
    ),
    or(app_ids::BUILDER, "team-apps", "pick~", Last('~'), OF_AN_APP),
    or(app_ids::BUILDER, "team-apps", "work~", Last('~'), OF_AN_APP),
    or(app_ids::BUILDER, "team-apps", "take~", Last('~'), OF_AN_APP),
    or(app_ids::BUILDER, "team-apps", "used~", Last('~'), OF_AN_APP),
    or(
        app_ids::BUILDER,
        "team-apps",
        "want~",
        Last('~'),
        &[Named("ask", '~')],
    ),
    or(
        app_ids::BUILDER,
        "team-apps",
        "make~",
        Last('~'),
        &[Named("ask", '~')],
    ),
    own(app_ids::BUILDER, "team-app-*", "", Last('~')),
    // Canvas and Creative
    own(app_ids::CANVAS, "canvas-workshop*", "w:", Rest),
    own(app_ids::CANVAS, "canvas-workshop*", "v:", Last(':')),
    own(app_ids::CANVAS, "canvas-workshop*", "i:", Writer),
    own(app_ids::CANVAS, "canvas-feedback*", "r:", Writer),
    own(app_ids::CANVAS, "canvas-looks*", "ask:", Part(':', 1)),
    own(app_ids::CANVAS, "canvas-looks*", "answer:", Part(':', 1)),
    own(app_ids::CREATIVE, "going", "", Last('~')),
    on_card("v:"),
    on_card("r:"),
    on_card("k:"),
];

/// Whether the room `p` has a person's own entries. What there is to know of the others is only read where it has.
pub(super) fn has_own(p: &RoomPath) -> bool {
    OWN.iter().any(|o| o.is_in(p))
}

impl Own {
    fn is_in(&self, p: &RoomPath) -> bool {
        self.app == p.app_id
            && match self.room.strip_suffix('*') {
                Some(start) => p.room.starts_with(start),
                None => self.room == p.room,
            }
    }

    /// Whom the id names. `None` where that is nobody: such an entry is no one's own.
    fn person<'a>(&self, who: Who, key: &'a str) -> Option<&'a str> {
        let name = match who {
            Rest => key.strip_prefix(self.lead),
            Last(sep) => key.rsplit(sep).next(),
            Part(sep, n) => key.split(sep).nth(n),
            Writer => None,
        };
        name.filter(|n| is_person(n))
    }
}

/// What a person's id looks like (`usr_…`). Other ids at that place are an older Mini's, or a place where nobody is signed in.
fn is_person(id: &str) -> bool {
    id.strip_prefix("usr_").is_some_and(|rest| !rest.is_empty())
}

/// What else there is to know when somebody changes an entry.
pub(super) struct Around<'a> {
    /// A live entry of the room by its id.
    pub entry: &'a dyn Fn(&str) -> Option<CollabEntryRow>,
    /// All its live entries.
    pub all: &'a dyn Fn() -> Vec<&'a CollabEntryRow>,
    /// Does this request take the entry with this id out?
    pub leaving: &'a dyn Fn(&str) -> bool,
    /// The person runs the place (`Perm::ManageCollab`).
    pub manages: bool,
    pub now: i64,
}

/// Is the card that `key` is on gone, or going in this request?
fn off(key: &str, around: &Around) -> bool {
    let card = key.split(':').nth(1).unwrap_or_default();
    (around.leaving)(card) || (around.entry)(card).is_none()
}

/// Whether `user` may write (`tomb`: take out) the entry `key`, kept as `was` (a tombstone, when it is
/// gone).
pub(super) fn theirs(
    p: &RoomPath,
    user: &str,
    key: &str,
    was: Option<&CollabEntryRow>,
    tomb: bool,
    around: &Around,
) -> bool {
    let live = was.filter(|row| !row.tomb);
    let Some(kind) = OWN.iter().find(|o| key.starts_with(o.lead) && o.is_in(p)) else {
        return true;
    };
    let writer = live.map(|row| row.by_user.as_str());
    let whose = match kind.who {
        None => return true,
        Some(Writer) => match writer {
            // A new one is anybody's to write.
            None => return true,
            writer => writer,
        },
        Some(who) => match kind.person(who, key) {
            None => return true,
            person => person,
        },
    };
    if whose == Some(user) {
        return true;
    }
    let Some(row) = live else {
        if !kind.card {
            return tomb;
        }
        // A card that comes back brings what went with it, not what a person took off it. While votes are hidden, the
        // answer to a delete is the same with and without a vote.
        return if tomb {
            around.manages || off(key, around)
        } else {
            was.is_some_and(|row| Some(row.by_user.as_str()) != whose)
        };
    };
    if !tomb {
        return false;
    }
    // Under somebody's name and not from them: no Mini reads it as theirs. A row that names nobody says nothing of this.
    if around.manages || (writer != whose && writer != Some("")) {
        return true;
    }
    if kind.card {
        return off(key, around);
    }
    kind.also
        .iter()
        .any(|also| also.lets(user, key, row, around))
}

impl Also {
    fn lets(self, user: &str, key: &str, row: &CollabEntryRow, around: &Around) -> bool {
        let part = |sep: char, n: usize| key.split(sep).nth(n).unwrap_or_default();
        match self {
            // The first part has the lead in front: `over-<person>~…`.
            Self::Part(sep, n) => part(sep, n).rsplit('-').next() == Some(user),
            Self::FromEnd(sep, n) => key.rsplit(sep).nth(n) == Some(user),
            Named(field, sep) => row.value[field]
                .as_str()
                .is_some_and(|v| v.rsplit(sep).next() == Some(user)),
            Days(days) => around.now - row.at >= days * DAY,
            Behind(newer) => (around.all)().iter().filter(|e| e.seq > row.seq).count() >= newer,
            Without(lead, sep, n) => (around.entry)(&format!("{lead}{}", part(sep, n))).is_none(),
            WithoutAny(lead, sep, n) => {
                let start = format!("{lead}{}{sep}", part(sep, n));
                !(around.all)().iter().any(|e| e.key.starts_with(&start))
            }
            Kept(lead, sep, n, days) => (around.entry)(&format!("{lead}{}", part(sep, n)))
                .is_none_or(|to| {
                    to.by_user == user
                        || !to.value["closed"].is_null()
                        || around.now - to.at >= days * DAY
                }),
            DayOver(lead, sep, n, days) => (around.entry)(&format!("{lead}{}", part(sep, n)))
                .is_some_and(|to| {
                    to.value["date"]
                        .as_str()
                        .is_some_and(|date| date < day_of(around.now - days * DAY).as_str())
                }),
        }
    }
}

/// The day `at` is in, as `2026-12-24`.
fn day_of(at: i64) -> String {
    let (y, m, d) = mini_contract::civil_from_days(at.div_euclid(DAY));
    format!("{y:04}-{m:02}-{d:02}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    const NOW: i64 = 20_000 * DAY;
    const ANA: &str = "usr_ana";
    const BEN: &str = "usr_ben";
    const CLEO: &str = "usr_cleo";

    fn room(app: &str, name: &str) -> RoomPath {
        RoomPath {
            org: "org".into(),
            scope_kind: "workspace".into(),
            scope_id: "w".into(),
            app_id: app.into(),
            room: name.into(),
        }
    }
    fn row(key: &str, by: &str, days: i64, value: Value) -> CollabEntryRow {
        CollabEntryRow {
            ns: "e".into(),
            key: key.into(),
            value,
            seq: 1,
            by_user: by.into(),
            at: NOW - days * DAY,
            tomb: false,
            field_versions: Default::default(),
        }
    }

    /// Everything that is in a room, and what one person may do there.
    struct There(RoomPath, Vec<CollabEntryRow>);
    impl There {
        fn may(&self, user: &str, key: &str, tomb: bool, manages: bool, leaving: &[&str]) -> bool {
            let at = |id: &str| self.1.iter().find(|e| e.key == id);
            let around = Around {
                entry: &|id| at(id).filter(|e| !e.tomb).cloned(),
                all: &|| self.1.iter().collect(),
                leaving: &|id| leaving.contains(&id),
                manages,
                now: NOW,
            };
            theirs(&self.0, user, key, at(key), tomb, &around)
        }
        fn set(&self, user: &str, key: &str) -> bool {
            self.may(user, key, false, false, &[])
        }
        fn del(&self, user: &str, key: &str) -> bool {
            self.may(user, key, true, false, &[])
        }
    }
    fn there(app: &str, name: &str, rows: &[(&str, &str, i64, Value)]) -> There {
        There(
            room(app, name),
            rows.iter()
                .map(|(k, by, days, v)| row(k, by, *days, v.clone()))
                .collect(),
        )
    }

    #[test]
    fn an_entry_that_names_a_person_is_theirs() {
        for (app, name, key) in [
            ("core", "status", "status:usr_ben"),
            ("core", "about", "about-usr_ben"),
            ("core", "told", "due-usr_ben"),
            (app_ids::CHECKIN, "blockers", "h:2026-12-24~usr_ben"),
            (app_ids::CHECKIN, "handover", "h:usr_ben"),
            (app_ids::CHECKIN, "highlights", "x:u1~usr_ben"),
            (app_ids::CHECKIN, "highlights", "t:u1:k1~usr_ben"),
            (app_ids::CHECKIN, "highlights", "h:u1:k1~usr_ben"),
            (app_ids::CHECKIN, "shown", "w:u1:k1~usr_ben"),
            (app_ids::SCHEDULE, "schedule-away", "0f1e~usr_ben"),
            (app_ids::SCHEDULE, "schedule-which-time", "a~k1~2~usr_ben"),
            (app_ids::FOCUS, "in-focus", "usr_ben"),
            (app_ids::FOCUS, "focus-plans", "in.t1:usr_ben"),
            (app_ids::FOCUS, "focus-notes", "usr_ben:t1"),
            (app_ids::DASHBOARD, "notices", "seen.k1.usr_ben"),
            (app_ids::HABITS, "together", "m:h1:t1:usr_ben"),
            (app_ids::READER, "team-highlights", "mark:usr_ben:m1"),
            (app_ids::COOKBOOK, "eaters", "n:usr_ben"),
            (
                app_ids::RECIPES,
                "recipe-library",
                "answer~r1~usr_ben~usr_ana",
            ),
            (
                app_ids::RECIPES,
                "recipe-library",
                "offer~r1~usr_ana~usr_cleo~usr_ben",
            ),
            (app_ids::BROWSER, "team-watches", "f:usr_ben"),
            (app_ids::VOICE, "messages", "t~usr_ben~m1"),
            (app_ids::MOLDABLE, "shared-views", "v/usr_ben/s1"),
            (app_ids::BUILDER, "team-app-notes-x", "abc~0~usr_ben"),
            (app_ids::CANVAS, "canvas-workshop.team.t1", "v:s1:usr_ben"),
            (app_ids::CANVAS, "canvas-looks", "ask:usr_ben:abc:1"),
            (
                app_ids::CANVAS,
                "canvas-looks.team.t1",
                "answer:usr_ben:abc:1",
            ),
            (app_ids::CREATIVE, "going", "s1~usr_ben"),
        ] {
            let none = there(app, name, &[]);
            assert!(none.set(BEN, key) && !none.set(ANA, key), "a new {key}");
            let has = there(app, name, &[(key, BEN, 0, json!({"v": 1}))]);
            assert!(has.set(BEN, key) && has.del(BEN, key), "their own {key}");
            assert!(
                !has.set(ANA, key) && !has.del(ANA, key),
                "somebody else's {key}"
            );
            // Whoever runs the place takes it out, and says nothing in their name.
            assert!(
                has.may(ANA, key, true, true, &[]) && !has.may(ANA, key, false, true, &[]),
                "{key} for whoever runs the place"
            );
            // What stands under their name from somebody else is anyone's to take out, and theirs to write over.
            let odd = there(app, name, &[(key, CLEO, 0, json!({"v": 1}))]);
            assert!(
                odd.del(ANA, key) && odd.set(BEN, key) && !odd.set(ANA, key),
                "{key} from another"
            );
            // The same id in another room, or in another app, means nothing.
            assert!(
                there(app, "other", &[]).set(ANA, key)
                    && there("dev.mini.other", name, &[]).set(ANA, key)
            );
        }
    }

    #[test]
    fn what_a_team_shares_stays_everybodys() {
        for (app, name, key) in [
            (app_ids::FOCUS, "focus-plans", "every.t1:usr_ben"),
            (app_ids::FOCUS, "focus-notes", "read:t1:usr_ben"),
            (app_ids::RECIPES, "recipe-library", "covers~r1~usr_ben"),
            (app_ids::CHORES, "chores", "c:c1"),
            (app_ids::HABITS, "together", "h:h1"),
            (app_ids::BROWSER, "team-pages", "p:p1"),
            (app_ids::CHECKIN, "replies", "t:t1"),
            (app_ids::CHECKIN, "goals", "g:g1"),
            (app_ids::CHECKIN, "blockers", "h:2026-12-24~not a person"),
            (app_ids::CREATIVE, "s.s1", "c1"),
            (app_ids::CREATIVE, "s.s1", "cp:usr_ben"),
        ] {
            let has = there(app, name, &[(key, BEN, 0, json!({"v": 1}))]);
            assert!(has.set(ANA, key) && has.del(ANA, key), "{key}");
        }
        assert!(
            has_own(&room(app_ids::BUILDER, "team-app-x"))
                && !has_own(&room(app_ids::BUILDER, "team-appx"))
                && !has_own(&room(app_ids::TRIPS, "trip.t1"))
        );
    }

    #[test]
    fn an_entry_that_names_nobody_is_of_whoever_wrote_it() {
        let has = there(
            app_ids::BROWSER,
            "team-pages",
            &[("q:p1:x", BEN, 0, json!({"v": 1}))],
        );
        assert!(has.set(ANA, "q:p1:y") && has.set(BEN, "q:p1:x") && has.del(BEN, "q:p1:x"));
        assert!(
            !has.set(ANA, "q:p1:x")
                && !has.del(ANA, "q:p1:x")
                && has.may(ANA, "q:p1:x", true, true, &[])
        );
    }

    #[test]
    fn others_take_out_what_is_over() {
        let old =
            |app, name, key, days| there(app, name, &[(key, BEN, days, json!({}))]).del(ANA, key);
        assert!(
            !old("core", "starters", "steps-usr_ben", 170)
                && old("core", "starters", "steps-usr_ben", 180)
        );
        assert!(
            !old("core", "starters", "hello-usr_cleo~usr_ben", 50)
                && old("core", "starters", "hello-usr_cleo~usr_ben", 60)
        );
        assert!(
            !old(app_ids::DASHBOARD, "questions", "answer.k1.usr_ben", 0)
                && old(app_ids::DASHBOARD, "questions", "answer.k1.usr_ben", 2)
        );
        assert!(!old("core", "ruleruns", "run-1", 0) && old("core", "ruleruns", "run-1", 2));
        // The oldest of a list that is full.
        let rows: Vec<_> = (1..=200)
            .map(|n| CollabEntryRow {
                seq: n,
                ..row(&format!("did{n}"), BEN, 0, json!({}))
            })
            .collect();
        let full = There(room("core", "activity"), rows);
        assert!(full.del(ANA, "did20") && !full.del(ANA, "did100") && !full.set(ANA, "did20"));
    }

    #[test]
    fn others_take_out_what_goes_with_something_that_is_gone() {
        let chore = [
            ("c:c1", ANA, 3, json!({})),
            ("t:c1:usr_ben", BEN, 3, json!({})),
        ];
        assert!(
            !there(app_ids::CHORES, "chores", &chore).del(ANA, "t:c1:usr_ben")
                && there(app_ids::CHORES, "chores", &chore[1..]).del(ANA, "t:c1:usr_ben")
        );
        // What somebody said of a goal: theirs while the goal is there, and nobody else says it for them.
        let goal = [
            ("g:g1", ANA, 3, json!({})),
            ("m:g1:u1~usr_ben", BEN, 3, json!({})),
        ];
        let (kept, over) = (
            there(app_ids::CHECKIN, "goals", &goal),
            there(app_ids::CHECKIN, "goals", &goal[1..]),
        );
        assert!(
            kept.set(BEN, "m:g1:u1~usr_ben")
                && !kept.set(ANA, "m:g1:u1~usr_ben")
                && !kept.set(ANA, "m:g1:u2~usr_ben")
                && !kept.del(ANA, "m:g1:u1~usr_ben")
                && over.del(ANA, "m:g1:u1~usr_ben")
        );
        let notebook = [
            ("b~b1~usr_cleo", CLEO, 3, json!({})),
            ("t~b1~s1~usr_ben", BEN, 3, json!({})),
        ];
        assert!(
            !there(app_ids::TERMINAL, "shared-commands", &notebook).del(ANA, "t~b1~s1~usr_ben")
                && there(app_ids::TERMINAL, "shared-commands", &notebook[1..])
                    .del(ANA, "t~b1~s1~usr_ben")
        );
        // A dinner's day, over a week ago and yet to come.
        let dinner = |days: i64| {
            there(
                app_ids::COOKBOOK,
                "dinners",
                &[
                    ("d:d1", CLEO, 9, json!({"date": day_of(NOW - days * DAY)})),
                    ("e:d1:usr_ben", BEN, 9, json!({})),
                    ("c:d1:usr_ben", BEN, 9, json!({})),
                ],
            )
        };
        assert!(
            !dinner(5).del(ANA, "e:d1:usr_ben")
                && dinner(8).del(ANA, "e:d1:usr_ben")
                && !dinner(8).del(ANA, "c:d1:usr_ben")
        );
        // What is said to a change goes with it, for whoever shared it, and for anyone once it is closed.
        let change = |closed: Value| {
            there(
                app_ids::EDITOR,
                "change-looks",
                &[
                    ("c.x1", ANA, 0, json!({"closed": closed})),
                    ("a.x1.usr_ben", BEN, 0, json!({})),
                    ("m.x1.o1", BEN, 0, json!({})),
                ],
            )
        };
        for key in ["a.x1.usr_ben", "m.x1.o1"] {
            assert!(
                change(Value::Null).del(ANA, key)
                    && !change(Value::Null).del(CLEO, key)
                    && change(json!(5)).del(CLEO, key)
                    && !change(json!(5)).set(CLEO, key)
            );
        }
    }

    #[test]
    fn whom_it_is_for_may_take_it_out_too() {
        let has = |app, name, key, value: Value| there(app, name, &[(key, BEN, 0, value)]);
        for (it, key) in [
            (
                has("core", "starters", "over-usr_ana~usr_ben", json!({})),
                "over-usr_ana~usr_ben",
            ),
            (
                has("core", "starters", "back-usr_ana~usr_ben", json!({})),
                "back-usr_ana~usr_ben",
            ),
            (
                has("core", "starters", "yes-usr_ana~usr_ben", json!({})),
                "yes-usr_ana~usr_ben",
            ),
            (
                has(
                    app_ids::VOICE,
                    "messages",
                    "r~usr_ana~m1~usr_ben",
                    json!({}),
                ),
                "r~usr_ana~m1~usr_ben",
            ),
            (
                has(
                    app_ids::RECIPES,
                    "recipe-library",
                    "reply~q1~usr_ana~usr_ben",
                    json!({}),
                ),
                "reply~q1~usr_ana~usr_ben",
            ),
            (
                has(
                    app_ids::FOCUS,
                    "focus-notes",
                    "usr_ben:t1",
                    json!({"to": "usr_ana"}),
                ),
                "usr_ben:t1",
            ),
            (
                has(
                    app_ids::BUILDER,
                    "team-apps",
                    "say~s1~usr_ben",
                    json!({"app": "app~notes~usr_ana"}),
                ),
                "say~s1~usr_ben",
            ),
            (
                has(
                    app_ids::BUILDER,
                    "team-apps",
                    "want~a1~usr_ben",
                    json!({"ask": "ask~a1~usr_ana"}),
                ),
                "want~a1~usr_ben",
            ),
        ] {
            assert!(
                it.del(ANA, key) && !it.del(CLEO, key) && !it.set(ANA, key),
                "{key}"
            );
        }
    }

    #[test]
    fn what_is_on_a_card_goes_and_comes_back_with_it() {
        let on = [
            ("c1", ANA, 0, json!({"t": "card"})),
            ("v:c1:usr_ben", BEN, 0, json!({"t": "vote"})),
            ("r:c1:usr_ben:up", BEN, 0, json!({"t": "react"})),
        ];
        let board = there(app_ids::CREATIVE, "s.s1", &on);
        for key in ["v:c1:usr_ben", "r:c1:usr_ben:up"] {
            assert!(
                !board.set(ANA, key) && !board.del(ANA, key) && board.del(BEN, key),
                "{key}"
            );
            assert!(
                board.may(ANA, key, true, false, &["c1"]),
                "{key} with its card"
            );
            assert!(
                there(app_ids::CREATIVE, "s.s1", &on[1..]).del(ANA, key),
                "{key} after its card"
            );
            // It comes back when it went with the card, not when the person took it off, and never made up.
            let once = |by: &str| {
                let mut board = there(app_ids::CREATIVE, "s.s1", &on[..1]);
                let mut gone = row(key, by, 0, Value::Null);
                gone.tomb = true;
                board.1.push(gone);
                board
            };
            assert!(once(CLEO).set(ANA, key), "{key} comes back");
            assert!(!once(BEN).set(ANA, key), "{key} taken off");
            let bare = there(app_ids::CREATIVE, "s.s1", &on[..1]);
            assert!(
                !bare.set(ANA, key) && !bare.del(ANA, key),
                "{key} never there"
            );
        }
    }
}
