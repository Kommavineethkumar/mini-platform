//! The host event allowlist (docs/design/app-kinds.md §§ 7.5, 9.1; change requests AK11 and AK18; CONTRACT § 7 "Allowlisted events").
//!
//! **One registry** of the host events that third-party code may subscribe to. Two features use it and must agree:
//!
//! * `background.triggers[].on = "event:<type>"` (AK11, a service or an app's background work), and
//! * `topbar.activities[].triggers[].on = "event:<type>"` (AK18, event-triggered top-bar activities).
//!
//! A manifest that names an event type outside this list **fails install** ([`check_event_type`]). The registry is also the
//! privacy gate at run time: [`from_host_event`] turns a raw host [`Event`] into an [`Incoming`] that carries only the fields
//! the entry declares, and [`Incoming::for_app`] hands it to an app only when the scope allows (an `own-app` event is
//! delivered to the app it is about and to nobody else). Nothing outside the declared fields ever reaches third-party code.
//!
//! **Stable API** (lane P3b codes against it): [`REGISTRY`], [`all`], [`lookup`], [`is_allowed`], [`trigger_type`],
//! [`check_event_type`], [`from_host_event`], [`Incoming`], [`EventSpec`], [`EventScope`], [`Privacy`], [`registry_json`].
//! The host re-exports this module as `mini_host::events_allowlist`. The twin is `sdk/types/eventsAllowlist.ts`; both run
//! `sdk/js/contract/events-allowlist.cases.json`.
//!
//! Adding an event is a contract change: add the entry here and in the twin, add a case, and write its privacy note.

use crate::{Event, MiniError, MiniResult};
use serde_json::{json, Map, Value};

/// The prefix of a trigger's `on` that names a host event: `event:app.event`.
pub const EVENT_PREFIX: &str = "event:";

/// Whose events a subscriber may see.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventScope {
    /// Only events about the subscribing app itself: the app's own schedules, helpers, files, sidebar entries and emitted events.
    OwnApp,
    /// A fact about the computer or the session that says nothing about any app or any content.
    Host,
}

impl EventScope {
    pub fn as_str(self) -> &'static str {
        match self {
            EventScope::OwnApp => "own-app",
            EventScope::Host => "host",
        }
    }
}

/// How much the event tells code about the person. Shown in the install review for the weightier ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Privacy {
    /// Nothing about the person: the app already knows this about itself.
    None,
    /// Tells when the person is at the computer (unlock, back online).
    Presence,
    /// Tells that the person did something (a download finished), never what.
    Activity,
}

impl Privacy {
    pub fn as_str(self) -> &'static str {
        match self {
            Privacy::None => "none",
            Privacy::Presence => "presence",
            Privacy::Activity => "activity",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FieldType {
    String,
    Number,
    Bool,
    Object,
    Array,
}

impl FieldType {
    pub fn as_str(self) -> &'static str {
        match self {
            FieldType::String => "string",
            FieldType::Number => "number",
            FieldType::Bool => "boolean",
            FieldType::Object => "object",
            FieldType::Array => "array",
        }
    }
    fn accepts(self, v: &Value) -> bool {
        match self {
            FieldType::String => v.is_string(),
            FieldType::Number => v.is_number(),
            FieldType::Bool => v.is_boolean(),
            FieldType::Object => v.is_object(),
            FieldType::Array => v.is_array(),
        }
    }
}

/// One field of an event's payload. Only declared fields are ever delivered.
#[derive(Debug, Clone, Copy)]
pub struct Field {
    pub name: &'static str,
    pub ty: FieldType,
    pub optional: bool,
    /// Longest serialised value in bytes; a longer one is dropped (the field is left out, the event still arrives).
    pub max_bytes: usize,
    pub note: &'static str,
}

const fn f(name: &'static str, ty: FieldType, optional: bool, max_bytes: usize, note: &'static str) -> Field {
    Field { name, ty, optional, max_bytes, note }
}

/// One allowlisted event type.
#[derive(Debug, Clone, Copy)]
pub struct EventSpec {
    /// What a manifest writes after `event:`.
    pub id: &'static str,
    pub scope: EventScope,
    pub fields: &'static [Field],
    pub privacy: Privacy,
    /// Why this is safe to give to third-party code, in a sentence. Shown in the developer docs and the Builder.
    pub privacy_note: &'static str,
    /// Plain words for the install review ("Wakes up when ..."). Empty for events that need no review line.
    pub review: &'static str,
    /// The raw host event this one comes from (equal to `id` unless the host's own event is broader or named differently).
    pub source: &'static str,
    /// Does the host emit it today? `false`: reserved. A trigger on it installs and never fires until the host emits it.
    pub emitted: bool,
}

const S: FieldType = FieldType::String;
const N: FieldType = FieldType::Number;
const B: FieldType = FieldType::Bool;
const O: FieldType = FieldType::Object;
const A: FieldType = FieldType::Array;

/// The registry. Order is the order of the docs.
pub const REGISTRY: &[EventSpec] = &[
    EventSpec {
        id: "app.event",
        scope: EventScope::OwnApp,
        fields: &[
            f("name", S, false, 64, "A name the app chose for what happened, up to 64 characters."),
            f("data", O, true, 4096, "Whatever small object the app attached, up to 4 KB."),
        ],
        privacy: Privacy::None,
        privacy_note: "The app told itself; it is delivered only back to the app that emitted it (POST /api/v1/app-events).",
        review: "",
        source: "app.event",
        emitted: true,
    },
    EventSpec {
        id: "schedule.fired",
        scope: EventScope::OwnApp,
        fields: &[
            f("id", S, false, 64, "The id of the app's own schedule."),
            f("status", S, false, 16, "ok, pending, denied or error."),
            f("at", N, false, 32, "When it was due, unix ms."),
        ],
        privacy: Privacy::None,
        privacy_note: "About the app's own routines only.",
        review: "",
        source: "schedule.fired",
        emitted: true,
    },
    EventSpec {
        id: "schedule.paused",
        scope: EventScope::OwnApp,
        fields: &[
            f("id", S, false, 64, "The id of the app's own schedule."),
            f("reason", S, false, 300, "Why the host switched it off."),
            f("failures", N, true, 32, "Failed runs in a row."),
        ],
        privacy: Privacy::None,
        privacy_note: "About the app's own routines only.",
        review: "",
        source: "schedule.paused",
        emitted: true,
    },
    EventSpec {
        id: "service.exited",
        scope: EventScope::OwnApp,
        fields: &[
            f("id", S, false, 64, "The id of the app's own helper."),
            f("code", N, true, 32, "Exit code."),
            f("signal", S, true, 32, "Signal name, if it was killed."),
            f("expected", B, false, 8, "False when it was not asked to stop (a crash)."),
        ],
        privacy: Privacy::None,
        privacy_note: "About the app's own helpers only.",
        review: "",
        source: "service.exited",
        emitted: true,
    },
    EventSpec {
        id: "fs.changed",
        scope: EventScope::OwnApp,
        fields: &[
            f("watchId", S, false, 64, "The id host.fs/watch returned."),
            f("path", S, false, 1024, "The path the app asked to watch, as the app wrote it."),
            f("changes", A, false, 4096, "Entries {name?, kind}: created, modified or removed."),
        ],
        privacy: Privacy::None,
        privacy_note: "Only for a watch the app started inside a folder the person granted it; names come from that folder.",
        review: "",
        source: "fs.changed",
        emitted: true,
    },
    EventSpec {
        id: "sidebar.changed",
        scope: EventScope::OwnApp,
        fields: &[f("workspace", S, false, 128, "The workspace whose entries changed.")],
        privacy: Privacy::None,
        privacy_note: "Says that the app's own sidebar entries changed, nothing else.",
        review: "",
        source: "sidebar.changed",
        emitted: true,
    },
    EventSpec {
        id: "session.unlocked",
        scope: EventScope::Host,
        fields: &[f("at", N, false, 32, "When Mini's data was unlocked, unix ms.")],
        privacy: Privacy::Presence,
        privacy_note: "Tells code that the person has just unlocked Mini (so they are at the computer). No account, workspace or content.",
        review: "when you unlock Mini",
        source: "dataProtection.changed",
        emitted: true,
    },
    EventSpec {
        id: "network.online",
        scope: EventScope::Host,
        fields: &[f("at", N, false, 32, "When the connection came back, unix ms.")],
        privacy: Privacy::Presence,
        privacy_note: "Tells code that the computer got a connection back. No address, network name or place.",
        review: "when the computer goes back online",
        source: "network.online",
        emitted: false,
    },
    EventSpec {
        id: "download.finished",
        scope: EventScope::Host,
        fields: &[f("ok", B, false, 8, "Whether it finished or failed."), f("bytes", N, true, 32, "Size in bytes.")],
        privacy: Privacy::Activity,
        privacy_note: "Tells code that a download ended. Never the file name, the address or the page it came from.",
        review: "when a download finishes",
        source: "download.finished",
        emitted: false,
    },
];

pub fn all() -> &'static [EventSpec] {
    REGISTRY
}

pub fn lookup(id: &str) -> Option<&'static EventSpec> {
    REGISTRY.iter().find(|e| e.id == id)
}

pub fn is_allowed(id: &str) -> bool {
    lookup(id).is_some()
}

/// `event:app.event` → `app.event`. `None` when `on` is not an event trigger.
pub fn trigger_type(on: &str) -> Option<&str> {
    on.strip_prefix(EVENT_PREFIX)
}

/// The install check for one event type. `path` names the field in the error (`background.triggers[1].on`).
/// An unknown type fails install with the list of allowed ones.
pub fn check_event_type(path: &str, id: &str) -> MiniResult<&'static EventSpec> {
    lookup(id).ok_or_else(|| {
        let names: Vec<&str> = REGISTRY.iter().map(|e| e.id).collect();
        MiniError::invalid(format!("{path}: `{id}` is not an event third-party code may listen to. Allowed events: {}.", names.join(", ")))
    })
}

/// The install check for a trigger's whole `on` value when it starts with `event:`. `Ok(None)` when it is not an event trigger.
pub fn check_on(path: &str, on: &str) -> MiniResult<Option<&'static EventSpec>> {
    match trigger_type(on) {
        None => Ok(None),
        Some(t) => check_event_type(path, t).map(Some),
    }
}

/// A host event after the allowlist has looked at it.
#[derive(Debug, Clone)]
pub struct Incoming {
    pub spec: &'static EventSpec,
    /// The app the event is about (the host's app tag, else the payload's `appId`). `None` for host-wide events.
    pub about: Option<String>,
    /// Only the declared fields, type-checked and size-capped. Never carries `appId`.
    pub payload: Value,
    /// When the host emitted it, unix ms.
    pub at: i64,
}

impl Incoming {
    /// The payload for `app_id`, or `None` when this app may not see this event. `own-app` events go to the app they are about
    /// only; `host` events go to every subscriber.
    pub fn for_app(&self, app_id: &str) -> Option<Value> {
        match self.spec.scope {
            EventScope::Host => Some(self.payload.clone()),
            EventScope::OwnApp => (self.about.as_deref() == Some(app_id)).then(|| self.payload.clone()),
        }
    }
}

fn project(spec: &EventSpec, src: &Map<String, Value>) -> Option<Value> {
    let mut out = Map::new();
    for fld in spec.fields {
        match src.get(fld.name) {
            Some(v) if !v.is_null() && fld.ty.accepts(v) && v.to_string().len() <= fld.max_bytes => {
                out.insert(fld.name.into(), v.clone());
            }
            _ if fld.optional => {}
            _ => return None, // a required field is missing or wrong: not an event we can hand over
        }
    }
    Some(Value::Object(out))
}

/// Look at one raw host event. `None` when it is not on the allowlist (or lacks a required field).
pub fn from_host_event(ev: &Event) -> Option<Incoming> {
    // The raw event may be named differently from the allowlisted one.
    let (spec, about, src): (&'static EventSpec, Option<String>, Map<String, Value>) = match ev.kind.as_str() {
        "dataProtection.changed" => {
            if ev.payload.get("state").and_then(Value::as_str) != Some("ready") {
                return None;
            }
            let mut m = Map::new();
            m.insert("at".into(), json!(ev.at));
            (lookup("session.unlocked")?, None, m)
        }
        kind => {
            let spec = REGISTRY.iter().find(|e| e.source == kind)?;
            let about = ev.app_id.clone().or_else(|| ev.payload.get("appId").and_then(Value::as_str).map(String::from));
            let mut m = ev.payload.clone();
            // Events the host does not stamp with a time carry the emit time.
            m.entry("at").or_insert_with(|| json!(ev.at));
            (spec, about, m)
        }
    };
    if spec.scope == EventScope::OwnApp && about.is_none() {
        return None;
    }
    Some(Incoming { spec, about, payload: project(spec, &src)?, at: ev.at })
}

/// JSON Schema of one event's payload (for the docs and the Builder).
pub fn payload_schema(spec: &EventSpec) -> Value {
    let mut props = Map::new();
    let mut required = Vec::new();
    for fld in spec.fields {
        props.insert(fld.name.into(), json!({ "type": fld.ty.as_str(), "description": fld.note }));
        if !fld.optional {
            required.push(fld.name);
        }
    }
    json!({ "type": "object", "properties": props, "required": required, "additionalProperties": false })
}

/// The whole registry as JSON: what the docs, the Builder and the cases fixture read.
pub fn registry_json() -> Value {
    Value::Array(
        REGISTRY
            .iter()
            .map(|e| {
                json!({
                    "id": e.id, "scope": e.scope.as_str(), "privacy": e.privacy.as_str(), "privacyNote": e.privacy_note,
                    "review": e.review, "source": e.source, "emitted": e.emitted, "payload": payload_schema(e),
                })
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(kind: &str, app: Option<&str>, payload: Value) -> Event {
        let e = Event::new(kind, payload);
        match app {
            Some(a) => e.for_app(a),
            None => e,
        }
    }

    #[test]
    fn ids_are_unique_and_every_entry_has_a_privacy_note() {
        let mut seen = std::collections::HashSet::new();
        for e in REGISTRY {
            assert!(seen.insert(e.id), "{} twice", e.id);
            assert!(!e.privacy_note.is_empty(), "{} needs a privacy note", e.id);
            assert!(!e.fields.is_empty(), "{} needs a payload schema", e.id);
            if e.privacy != Privacy::None {
                assert!(!e.review.is_empty(), "{} tells the host about the person, so the review needs a line", e.id);
            }
        }
    }

    #[test]
    fn unknown_events_fail_with_the_path_and_the_list() {
        assert!(check_event_type("background.triggers[0].on", "app.event").is_ok());
        let e = check_event_type("background.triggers[2].on", "vault.status").unwrap_err();
        assert!(e.message.starts_with("background.triggers[2].on: `vault.status` is not an event"), "{}", e.message);
        assert!(e.message.contains("schedule.fired"));
        assert_eq!(check_on("x", "startup").unwrap().map(|s| s.id), None);
        assert!(check_on("x", "event:request.created").is_err());
        assert_eq!(check_on("x", "event:network.online").unwrap().unwrap().id, "network.online");
    }

    #[test]
    fn only_the_declared_fields_get_through_and_never_the_app_id() {
        let e = ev("schedule.fired", Some("dev.acme.a"), json!({ "id": "main", "status": "ok", "at": 5, "secret": "x", "appId": "dev.acme.a" }));
        let i = from_host_event(&e).unwrap();
        assert_eq!(i.spec.id, "schedule.fired");
        assert_eq!(i.payload, json!({ "id": "main", "status": "ok", "at": 5 }));
        assert_eq!(i.for_app("dev.acme.a"), Some(json!({ "id": "main", "status": "ok", "at": 5 })));
    }

    #[test]
    fn an_own_app_event_reaches_only_its_app() {
        let i = from_host_event(&ev("app.event", Some("dev.acme.a"), json!({ "name": "synced", "data": { "n": 2 } }))).unwrap();
        assert!(i.for_app("dev.acme.a").is_some());
        assert!(i.for_app("dev.acme.b").is_none(), "another app must never see it");
        // the owner may also be named in the payload when the host did not tag the event
        let i = from_host_event(&ev("sidebar.changed", None, json!({ "appId": "dev.acme.a", "workspace": "local:ws_1" }))).unwrap();
        assert_eq!(i.about.as_deref(), Some("dev.acme.a"));
        assert!(i.for_app("dev.acme.b").is_none());
        // an own-app event with no owner is dropped
        assert!(from_host_event(&ev("sidebar.changed", None, json!({ "workspace": "w" }))).is_none());
    }

    #[test]
    fn host_events_go_to_everyone_and_the_unlock_is_translated() {
        assert!(from_host_event(&ev("dataProtection.changed", None, json!({ "state": "locked" }))).is_none());
        let i = from_host_event(&ev("dataProtection.changed", None, json!({ "state": "ready" }))).unwrap();
        assert_eq!(i.spec.id, "session.unlocked");
        assert!(i.for_app("dev.acme.a").is_some() && i.for_app("dev.acme.b").is_some());
        assert!(i.payload.get("state").is_none());
    }

    #[test]
    fn wrong_types_and_oversize_values_are_left_out() {
        // required field wrong: no event
        assert!(from_host_event(&ev("schedule.fired", Some("a"), json!({ "id": 5, "status": "ok", "at": 1 }))).is_none());
        // optional field too big: left out, the event still arrives
        let big = "x".repeat(5000);
        let i = from_host_event(&ev("app.event", Some("a"), json!({ "name": "n", "data": { "x": big } }))).unwrap();
        assert_eq!(i.payload, json!({ "name": "n" }));
    }

    /// `portal.event` (the org event feed the host syncs from a portal) carries who did what in a team. It is for the shell and
    /// first-party apps over the host's own event stream, never for third-party triggers: a manifest that names it fails install
    /// and the raw host event is dropped by [`from_host_event`].
    #[test]
    fn portal_org_events_stay_off_the_third_party_list() {
        for kind in ["portal.event", "portal.invalidate", "portal.resync", "portal.feed"] {
            assert!(!is_allowed(kind), "{kind}");
            assert!(from_host_event(&ev(kind, Some("dev.acme.a"), json!({ "action": "task.create", "actorId": "u1", "seq": 1 }))).is_none(), "{kind}");
            let e = check_on("background.triggers[0].on", &format!("event:{kind}")).unwrap_err();
            assert!(e.message.starts_with(&format!("background.triggers[0].on: `{kind}` is not an event")), "{}", e.message);
        }
    }

    #[test]
    fn events_that_are_not_on_the_list_are_not_seen() {
        for kind in ["vault.status", "request.created", "apps.changed", "settings.changed", "portal.status", "toast"] {
            assert!(from_host_event(&ev(kind, Some("a"), json!({}))).is_none(), "{kind}");
        }
    }

    fn repo(path: &str) -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(path)
    }

    fn fixture() -> Value {
        serde_json::from_str(&std::fs::read_to_string(repo("sdk/js/contract/events-allowlist.cases.json")).unwrap()).unwrap()
    }

    /// The fixture shared with `sdk/js/test/eventsAllowlist.test.ts`: the same registry, the same install messages, the same deliveries.
    #[test]
    fn the_registry_matches_the_shared_cases() {
        let doc = fixture();
        let want = doc["registry"].as_array().unwrap();
        assert_eq!(want.len(), REGISTRY.len());
        for (w, e) in want.iter().zip(REGISTRY) {
            assert_eq!(w["id"], e.id);
            assert_eq!(w["scope"], e.scope.as_str(), "{}", e.id);
            assert_eq!(w["privacy"], e.privacy.as_str(), "{}", e.id);
            assert_eq!(w["emitted"], e.emitted, "{}", e.id);
            assert_eq!(w["source"], e.source, "{}", e.id);
            let names = |optional: bool| e.fields.iter().filter(|f| f.optional == optional).map(|f| f.name.to_string()).collect::<Vec<_>>();
            assert_eq!(w["required"], json!(names(false)), "{}", e.id);
            assert_eq!(w["optional"], json!(names(true)), "{}", e.id);
        }
        for c in doc["check"].as_array().unwrap() {
            let r = check_event_type(c["path"].as_str().unwrap(), c["type"].as_str().unwrap());
            match c["error"].as_str() {
                Some(m) => assert_eq!(r.unwrap_err().message, m, "{}", c["name"]),
                None => assert!(r.is_ok(), "{}", c["name"]),
            }
        }
        for c in doc["deliver"].as_array().unwrap() {
            let ev: Event = serde_json::from_value(c["event"].clone()).unwrap_or_else(|e| panic!("{}: {e}", c["name"]));
            let got = from_host_event(&ev).and_then(|i| i.for_app(c["to"].as_str().unwrap()));
            let want = if c["payload"].is_null() { None } else { Some(c["payload"].clone()) };
            assert_eq!(got, want, "{}", c["name"]);
        }
    }
}
