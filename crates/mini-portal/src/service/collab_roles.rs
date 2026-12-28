//! Who may do what with the records an app made in Builder shares (docs/design/builder-team-data.md, "Who can do what").
//!
//! Such an app keeps its shared records in rooms that begin with a key of its own: `<key>.sharing` says that they are shared and by
//! whom, `<key>.t-<table>` holds a table, `<key>.comments` what is said about records. The people who look after the app say in
//! `<key>.sharing` how far everybody else goes: `roles` for all, `role-<userId>` for one person. The app draws itself by that, and so
//! does Mini. This module is where it holds, whoever writes and with what.
//!
//! An app that sets nothing works as it always did: whoever may write in the workspace may change every record.

use super::RoomPath;
use crate::model::{CollabEntryRow, CollabRoomKey};
use crate::store::Tx;
use mini_contract::MiniResult;
use serde_json::{json, Value};

/// How far one person goes, from the least to the most.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Can {
    /// They do not see the shared records.
    Nothing,
    View,
    /// Add records, and change or remove the ones they added.
    Add,
    Edit,
    /// And say who can do what, and stop sharing.
    Manage,
}

impl Can {
    fn parse(v: Option<&Value>) -> Option<Can> {
        Some(match v?.as_str()? {
            "none" => Can::Nothing,
            "view" => Can::View,
            "add" => Can::Add,
            "edit" => Can::Edit,
            "manage" => Can::Manage,
            _ => return None,
        })
    }
    fn name(self) -> &'static str {
        match self {
            Can::Nothing => "none",
            Can::View => "view",
            Can::Add => "add",
            Can::Edit => "edit",
            Can::Manage => "manage",
        }
    }
}

const SHARING: &str = "sharing";
/// What is said about records.
const COMMENTS: &str = "comments";
const ROLES: &str = "roles";
/// One person's level, with their id after it.
const ROLE: &str = "role-";
/// Somebody who uses the shared records, with their id after it.
const PERSON: &str = "p-";

/// The key of the app's rooms and which of them this is: `ab12cd.t-leads` is `ab12cd` and `t-leads`.
fn parts(p: &RoomPath) -> Option<(&str, &str)> {
    if p.scope_kind != "workspace" || p.app_id == "core" || p.app_id.starts_with("dev.mini.") {
        return None;
    }
    let (key, what) = p.room.split_once('.')?;
    let plain = key
        .bytes()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
    (plain && (2..=16).contains(&key.len()) && !what.is_empty()).then_some((key, what))
}

/// A table of shared records, `<key>.t-<table>`: the Portal keeps what they were before (collab_past.rs).
pub fn is_table(p: &RoomPath) -> bool {
    parts(p).is_some_and(|(_, what)| what.starts_with("t-"))
}

/// What an app's levels are called among the store's permission versions, by any of the app's rooms.
pub fn version_key(p: &RoomPath) -> Option<String> {
    parts(p).map(|(key, _)| level_version(&p.app_id, &format!("{key}.{SHARING}")))
}

/// The same for a write to a room: none where it changes nobody's level.
pub fn changed_levels(app_id: &str, room: &str, entry: Option<&str>) -> Option<String> {
    let control = room.strip_suffix(SHARING).is_some_and(|key| key.ends_with('.'));
    (control && entry.is_none_or(|e| !e.starts_with(PERSON))).then(|| level_version(app_id, room))
}

fn level_version(app_id: &str, control: &str) -> String {
    format!("levels {app_id}/{control}")
}

/// The room beside a table of shared records in which people talk about them, and what they call the table there.
pub fn talk(p: &RoomPath) -> Option<(RoomPath, &str)> {
    let (key, what) = parts(p)?;
    let table = what.strip_prefix("t-")?;
    let room = format!("{key}.{COMMENTS}");
    Some((RoomPath { room, ..p.clone() }, table))
}

/// Whether a comment is about this record.
pub fn about(comment: &CollabEntryRow, table: &str, record: &str) -> bool {
    comment.ns == "e" && !comment.tomb && comment.value["t"] == table && comment.value["r"] == record
}

/// What the app's `sharing` room says, for one person.
pub struct Made {
    what: String,
    /// The switch: `{on, by, …}`.
    sharing: Option<Value>,
    roles: Option<Value>,
    can: Can,
    /// They look after the app, or run the workspace: more than somebody who was given `manage`, they say who looks after it.
    keeps: bool,
}

fn id_of<'a>(v: Option<&'a Value>, field: &str) -> Option<&'a str> {
    v?.get(field)?
        .get("id")?
        .as_str()
        .filter(|id| !id.is_empty())
}

impl Made {
    /// `writes`: they may write in this workspace. `manages`: they may drop its rooms, as its owner and admins may.
    fn new(what: &str, rows: [Option<Value>; 3], user: &str, writes: bool, manages: bool) -> Made {
        let [sharing, roles, own] = rows;
        // A level of one person's counts only beside the one for everybody, which is what says that there are levels at all.
        let own = own.filter(|_| roles.is_some());
        // Whoever looks after the app keeps every right, also where a level of theirs says less.
        let keeper = id_of(roles.as_ref(), "owner").or_else(|| id_of(sharing.as_ref(), "by"));
        let said = match (&own, &roles) {
            // What this Portal cannot read is no permission.
            (Some(v), _) => Can::parse(v.get("can")).unwrap_or(Can::View),
            (None, Some(v)) => Can::parse(v.get("all")).unwrap_or(Can::View).min(Can::Edit),
            (None, None) => Can::Edit,
        };
        let keeps = manages || (writes && keeper == Some(user));
        let can = if keeps {
            Can::Manage
        } else if writes {
            said
        } else {
            said.min(Can::View)
        };
        Made {
            what: what.into(),
            sharing,
            roles,
            can,
            keeps,
        }
    }

    /// Somebody who does not see the records learns that they are shared, and that it is not with them. No more.
    pub fn readable(&self, user: &str, rows: &mut Vec<CollabEntryRow>) {
        if self.can == Can::Nothing {
            rows.retain(|r| {
                r.ns == "e"
                    && (r.key == SHARING
                        || r.key == ROLES
                        || [ROLE, PERSON]
                            .iter()
                            .any(|lead| r.key.strip_prefix(lead) == Some(user)))
            });
        }
    }

    pub fn closed(&self) -> bool {
        self.can == Can::Nothing && self.what != SHARING
    }

    pub fn answer(&self) -> Value {
        json!({"can": self.can.name(), "past": true})
    }

    pub fn adds_records(&self) -> bool {
        self.can >= Can::Add
    }

    pub fn manages(&self) -> bool {
        self.can == Can::Manage
    }

    fn on(&self) -> bool {
        self.sharing.as_ref().is_some_and(|s| s["on"] == true)
    }

    /// Whether this person may write this. `was`: what is there, without what was removed.
    pub fn may(
        &self,
        user: &str,
        ns: &str,
        key: &str,
        was: Option<&CollabEntryRow>,
        value: &Value,
        tomb: bool,
    ) -> bool {
        if self.what == SHARING && ns == "e" {
            return self.may_say(user, key, was, value, tomb);
        }
        // What somebody said stays in their words, whatever level the others have. Who manages can take it out.
        if self.what == COMMENTS && self.can >= Can::Edit {
            return ns == "e"
                && ((tomb && self.manages()) || self.adds(user, was, value, tomb));
        }
        match self.can {
            Can::Nothing | Can::View => false,
            Can::Edit | Can::Manage => true,
            Can::Add => ns == "e" && self.adds(user, was, value, tomb),
        }
    }

    /// Whether this person may clear away what others said about records that are gone.
    pub fn tidies(&self) -> bool {
        self.what == COMMENTS && self.can >= Can::Edit
    }

    /// Whose a record is, it says itself. One that does not is of whoever wrote it.
    fn adds(&self, user: &str, was: Option<&CollabEntryRow>, value: &Value, tomb: bool) -> bool {
        let signed = |v: &Value| {
            v.get("addedById")
                .and_then(Value::as_str)
                .filter(|_| self.what.starts_with("t-"))
                .map(String::from)
        };
        match was {
            Some(row) => {
                let by = signed(&row.value);
                by.as_deref().map_or(row.by_user == user, |id| id == user)
                    && (tomb || signed(value) == by)
            }
            None => tomb || signed(value).is_none_or(|id| id == user),
        }
    }

    fn may_say(
        &self,
        user: &str,
        key: &str,
        was: Option<&CollabEntryRow>,
        value: &Value,
        tomb: bool,
    ) -> bool {
        let manages = self.can == Can::Manage;
        if key == SHARING {
            // Sharing that is off is anyone's to turn on, as their own, until somebody has said who can do what.
            let open = !self.on() && self.roles.is_none() && self.can >= Can::Edit;
            let theirs = id_of(Some(value), "by")
                .is_none_or(|by| by == user || Some(by) == id_of(self.sharing.as_ref(), "by"));
            return manages || (open && !tomb && theirs);
        }
        if key == ROLES {
            // Before the records are shared there is nobody to ask: whoever is about to share says it first.
            let first = !self.on()
                && self.roles.is_none()
                && self.can >= Can::Edit
                && !tomb
                && id_of(Some(value), "owner") == Some(user);
            let keeper =
                id_of(self.roles.as_ref(), "owner").or_else(|| id_of(self.sharing.as_ref(), "by"));
            return first
                || self.keeps
                || (manages && !tomb && id_of(Some(value), "owner") == keeper);
        }
        if key.starts_with(ROLE) {
            return manages;
        }
        if let Some(person) = key.strip_prefix(PERSON) {
            return if tomb {
                person == user || manages
            } else {
                person == user && self.can > Can::Nothing
            };
        }
        match self.can {
            Can::Nothing | Can::View => false,
            Can::Add => self.adds(user, was, value, tomb),
            Can::Edit | Can::Manage => true,
        }
    }

    /// Whether a value says what this Portal can hold people to.
    pub fn valid(&self, key: &str, value: &Value) -> bool {
        if self.what != SHARING {
            return true;
        }
        if key == ROLES {
            return Can::parse(value.get("all")).is_some_and(|all| all < Can::Manage)
                && id_of(Some(value), "owner").is_some();
        }
        !key.starts_with(ROLE) || (self.roles.is_some() && Can::parse(value.get("can")).is_some())
    }

    /// The people who may read the workspace's notices are more than the ones who see these records once roles are set.
    pub fn quiet(&self) -> bool {
        self.roles.is_some()
    }

    pub fn is_control(&self) -> bool {
        self.what == SHARING
    }
}

/// What holds for `user` in this room, or none where it is not a room of an app made in Builder.
pub fn of(
    tx: &mut Tx<'_>,
    key: &CollabRoomKey,
    p: &RoomPath,
    user: &str,
    writes: bool,
    manages: bool,
) -> MiniResult<Option<Made>> {
    let Some((app, what)) = parts(p) else {
        return Ok(None);
    };
    let control = CollabRoomKey {
        room: format!("{app}.{SHARING}"),
        ..key.clone()
    };
    let mut read = |id: &str| -> MiniResult<Option<Value>> {
        Ok(tx
            .collab_entry(&control, "e", id)?
            .filter(|r| !r.tomb)
            .map(|r| r.value))
    };
    let rows = [
        read(SHARING)?,
        read(ROLES)?,
        read(&format!("{ROLE}{user}"))?,
    ];
    if what != SHARING && rows.iter().all(Option::is_none) {
        return Ok(None);
    }
    Ok(Some(Made::new(what, rows, user, writes, manages)))
}

/// Whether the record a comment is about is not there any more.
pub fn left_over(
    tx: &mut Tx<'_>,
    key: &CollabRoomKey,
    p: &RoomPath,
    comment: &CollabEntryRow,
) -> MiniResult<bool> {
    let Some((app, _)) = parts(p) else {
        return Ok(false);
    };
    let (Some(table), Some(record)) = (comment.value["t"].as_str(), comment.value["r"].as_str())
    else {
        return Ok(true);
    };
    let records = CollabRoomKey {
        room: format!("{app}.t-{table}"),
        ..key.clone()
    };
    Ok(tx
        .collab_entry(&records, "e", record)?
        .is_none_or(|r| r.tomb))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ANA: &str = "usr_ana";
    const BEN: &str = "usr_ben";
    const CLEO: &str = "usr_cleo";

    fn sharing(on: bool) -> Option<Value> {
        Some(json!({"on": on, "by": {"id": ANA, "name": "Ana"}, "at": 1}))
    }
    fn roles(all: &str) -> Option<Value> {
        Some(json!({"all": all, "owner": {"id": ANA, "name": "Ana"}}))
    }
    fn level(can: &str) -> Option<Value> {
        Some(json!({"can": can}))
    }
    fn at(what: &str, rows: [Option<Value>; 3], user: &str) -> Made {
        Made::new(what, rows, user, true, false)
    }
    fn row(by: &str, value: Value) -> CollabEntryRow {
        CollabEntryRow {
            ns: "e".into(),
            key: "r1".into(),
            value,
            seq: 1,
            by_user: by.into(),
            at: 0,
            tomb: false,
            field_versions: json!({}),
        }
    }
    fn room(kind: &str, app: &str, name: &str) -> RoomPath {
        RoomPath {
            org: "o".into(),
            scope_kind: kind.into(),
            scope_id: "w".into(),
            app_id: app.into(),
            room: name.into(),
        }
    }

    #[test]
    fn only_the_rooms_of_a_made_app_have_levels() {
        assert_eq!(
            parts(&room("workspace", "local.crm", "ab12cd.t-leads")),
            Some(("ab12cd", "t-leads"))
        );
        for p in [
            room("workspace", "dev.mini.notes", "notes.brief"),
            room("workspace", "core", "ab12cd.sharing"),
            room("project", "local.crm", "ab12cd.sharing"),
            room("workspace", "local.crm", "leads"),
            room("workspace", "local.crm", "a-b.sharing"),
            room("workspace", "local.crm", "abcdefghijklmnopq.sharing"),
        ] {
            assert_eq!(parts(&p), None, "{p:?}");
        }
    }

    #[test]
    fn a_person_has_their_own_level_or_everybodys_and_never_more_than_the_workspace_gives() {
        let can =
            |rows, user, writes, manages| Made::new("t-leads", rows, user, writes, manages).can;
        assert_eq!(
            can([sharing(true), None, None], BEN, true, false),
            Can::Edit,
            "nothing set: as it always was"
        );
        assert_eq!(
            can([sharing(true), None, level("none")], BEN, true, false),
            Can::Edit,
            "no levels without the one for all"
        );
        assert_eq!(
            can([sharing(true), roles("view"), None], BEN, true, false),
            Can::View
        );
        assert_eq!(
            can(
                [sharing(true), roles("view"), level("add")],
                BEN,
                true,
                false
            ),
            Can::Add
        );
        assert_eq!(
            can([sharing(true), roles("manage"), None], BEN, true, false),
            Can::Edit,
            "nobody manages by not being named"
        );
        assert_eq!(
            can(
                [sharing(true), roles("edit"), level("owner")],
                BEN,
                true,
                false
            ),
            Can::View,
            "a level nobody knows gives nothing"
        );
        assert_eq!(
            can(
                [sharing(true), roles("none"), level("view")],
                ANA,
                true,
                false
            ),
            Can::Manage,
            "who looks after it"
        );
        assert_eq!(
            can([sharing(true), roles("none"), None], CLEO, true, true),
            Can::Manage,
            "who runs the workspace"
        );
        // A guest or a viewer of the workspace.
        assert_eq!(
            can(
                [sharing(true), roles("edit"), level("manage")],
                BEN,
                false,
                false
            ),
            Can::View
        );
        assert_eq!(
            can([sharing(true), roles("none"), None], BEN, false, false),
            Can::Nothing
        );
        assert_eq!(
            can([sharing(true), roles("edit"), None], ANA, false, false),
            Can::View,
            "who shared them is a guest now"
        );
    }

    #[test]
    fn who_adds_changes_their_own_records_only() {
        let made = at("t-leads", [sharing(true), roles("add"), None], BEN);
        let may = |was: Option<&CollabEntryRow>, value: Value, tomb| {
            made.may(BEN, "e", "r1", was, &value, tomb)
        };
        let (bens, anas) = (
            json!({"n": 1, "addedById": BEN}),
            json!({"n": 1, "addedById": ANA}),
        );
        assert!(may(None, bens.clone(), false) && may(None, json!({"n": 1}), false));
        assert!(
            !may(None, anas.clone(), false),
            "not in somebody else's name"
        );
        // Theirs stays theirs, also after somebody else changed it.
        let (own, other) = (row(ANA, bens.clone()), row(BEN, anas.clone()));
        assert!(
            may(Some(&own), json!({"n": 2, "addedById": BEN}), false)
                && may(Some(&own), Value::Null, true)
        );
        assert!(!may(Some(&own), anas, false) && !may(Some(&own), json!({"n": 2}), false));
        assert!(
            !may(Some(&other), json!({"n": 2, "addedById": ANA}), false)
                && !may(Some(&other), bens, false)
                && !may(Some(&other), Value::Null, true)
        );
        // One that says nothing is of whoever wrote it.
        let (mine, theirs) = (row(BEN, json!({"n": 1})), row(ANA, json!({"n": 1})));
        assert!(
            may(Some(&mine), json!({"n": 2}), false) && !may(Some(&theirs), json!({"n": 2}), false)
        );
        assert!(
            !made.may(BEN, "a", "order", None, &json!([]), false),
            "the order is everybody's"
        );
        // What is said about a record goes by who said it, whatever it holds.
        let talk = at("comments", [sharing(true), roles("add"), None], BEN);
        assert!(!talk.may(
            BEN,
            "e",
            "c-1",
            Some(&row(ANA, json!({"text": "Hi", "addedById": BEN}))),
            &Value::Null,
            true
        ));
    }

    #[test]
    fn what_somebody_said_is_theirs_to_change_and_who_manages_can_take_it_out() {
        let (bens, anas) = (row(BEN, json!({"text": "Hi"})), row(ANA, json!({"text": "Hi"})));
        let words = json!({"text": "Hello"});
        for (level_of_ben, takes_out) in [("add", false), ("edit", false), ("manage", true)] {
            let talk = at(
                "comments",
                [sharing(true), roles("view"), level(level_of_ben)],
                BEN,
            );
            let may = |was: Option<&CollabEntryRow>, tomb| {
                let value = if tomb { Value::Null } else { words.clone() };
                talk.may(BEN, "e", "c-1", was, &value, tomb)
            };
            assert!(may(None, false) && may(Some(&bens), false) && may(Some(&bens), true));
            assert!(!may(Some(&anas), false), "{level_of_ben}");
            assert_eq!(may(Some(&anas), true), takes_out, "{level_of_ben}");
        }
        // The same without levels.
        let talk = at("comments", [sharing(true), None, None], BEN);
        assert!(!talk.may(BEN, "e", "c-1", Some(&anas), &words, false));
        assert!(!talk.may(BEN, "e", "c-1", Some(&anas), &Value::Null, true));
        assert!(talk.may(BEN, "e", "c-2", None, &words, false));
    }

    #[test]
    fn looking_changes_nothing_and_without_access_there_is_nothing_to_see() {
        for all in ["view", "none"] {
            let made = at("t-leads", [sharing(true), roles(all), None], BEN);
            assert!(
                !made.may(BEN, "e", "r1", None, &json!({}), false)
                    && !made.may(
                        BEN,
                        "e",
                        "r1",
                        Some(&row(BEN, json!({}))),
                        &Value::Null,
                        true
                    )
            );
            assert_eq!(made.closed(), all == "none");
        }
        let made = at("sharing", [sharing(true), roles("none"), None], BEN);
        assert!(!made.closed(), "they learn that it is not with them");
        let mut rows: Vec<_> = [
            "sharing",
            "roles",
            "role-usr_ben",
            "role-usr_cleo",
            "p-usr_cleo",
            "p-usr_ben",
        ]
        .iter()
        .map(|k| CollabEntryRow {
            key: (*k).into(),
            ..row(ANA, json!({}))
        })
        .collect();
        made.readable(BEN, &mut rows);
        assert_eq!(
            rows.iter().map(|r| r.key.as_str()).collect::<Vec<_>>(),
            ["sharing", "roles", "role-usr_ben", "p-usr_ben"]
        );
    }

    #[test]
    fn only_who_manages_says_who_can_do_what() {
        let say = |made: &Made, user: &str, key: &str, value: Value| {
            made.may(user, "e", key, None, &value, false)
        };
        let (off, all) = (
            json!({"on": false, "by": {"id": ANA}}),
            json!({"all": "view", "owner": {"id": ANA}}),
        );
        for (rows, may) in [
            ([sharing(true), None, None], false),
            ([sharing(true), roles("edit"), None], false),
            ([sharing(true), roles("edit"), level("manage")], true),
        ] {
            let made = at("sharing", rows, BEN);
            assert_eq!(say(&made, BEN, "sharing", off.clone()), may);
            assert_eq!(say(&made, BEN, "roles", all.clone()), may);
            assert_eq!(
                say(&made, BEN, "role-usr_cleo", json!({"can": "edit"})),
                may
            );
            assert_eq!(
                say(&made, BEN, "role-usr_ben", json!({"can": "manage"})),
                may,
                "nobody lifts themselves"
            );
            assert!(
                say(&made, BEN, "p-usr_ben", json!({"name": "Ben"}))
                    && !say(&made, BEN, "p-usr_cleo", json!({"name": "Cleo"}))
            );
            assert!(
                !say(
                    &made,
                    BEN,
                    "roles",
                    json!({"all": "view", "owner": {"id": BEN}})
                ),
                "who looks after it is not theirs to say"
            );
        }
        for made in [
            at("sharing", [sharing(true), roles("edit"), None], ANA),
            Made::new(
                "sharing",
                [sharing(true), roles("edit"), None],
                CLEO,
                true,
                true,
            ),
        ] {
            let who = if made.sharing.is_some() && made.can == Can::Manage {
                ANA
            } else {
                CLEO
            };
            assert!(
                say(
                    &made,
                    who,
                    "roles",
                    json!({"all": "view", "owner": {"id": BEN}})
                ),
                "handed over"
            );
        }
    }

    #[test]
    fn sharing_that_is_off_is_anyones_to_turn_on_until_there_are_levels() {
        let on = |by: &str| json!({"on": true, "by": {"id": by}, "at": 2});
        for rows in [[None, None, None], [sharing(false), None, None]] {
            let made = at("sharing", rows, BEN);
            assert!(
                made.may(BEN, "e", "sharing", None, &on(BEN), false)
                    && !made.may(BEN, "e", "sharing", None, &on(CLEO), false)
            );
            // Who may do what can be said before anybody sees a record.
            assert!(made.may(
                BEN,
                "e",
                "roles",
                None,
                &json!({"all": "view", "owner": {"id": BEN}}),
                false
            ));
            assert!(!made.may(
                BEN,
                "e",
                "roles",
                None,
                &json!({"all": "view", "owner": {"id": CLEO}}),
                false
            ));
        }
        let made = at("sharing", [sharing(false), roles("edit"), None], BEN);
        assert!(
            !made.may(BEN, "e", "sharing", None, &on(BEN), false)
                && !made.may(
                    BEN,
                    "e",
                    "roles",
                    None,
                    &json!({"all": "view", "owner": {"id": BEN}}),
                    false
                )
        );
    }

    #[test]
    fn a_level_is_one_this_portal_knows() {
        let made = at("sharing", [sharing(true), roles("edit"), None], ANA);
        assert!(
            made.valid("roles", &json!({"all": "none", "owner": {"id": ANA}}))
                && made.valid("role-usr_ben", &json!({"can": "manage"}))
                && made.valid("p-usr_ben", &json!({}))
        );
        for (key, value) in [
            ("roles", json!({"all": "manage", "owner": {"id": ANA}})),
            ("roles", json!({"all": "view"})),
            ("roles", json!({"owner": {"id": ANA}})),
            ("role-usr_ben", json!({"can": "boss"})),
        ] {
            assert!(!made.valid(key, &value), "{key} {value}");
        }
        assert!(
            !at("sharing", [sharing(true), None, None], ANA)
                .valid("role-usr_ben", &json!({"can": "view"})),
            "the one for everybody comes first"
        );
    }
}
