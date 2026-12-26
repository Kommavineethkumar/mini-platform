//! An app by name, in the sentences a person reads: "Board wants to add an event (Schedule)". A request's `summary` is read by
//! the approval card, the phone, notifications, a chat an approval is answered in, the Dashboard and the terminal, so the name
//! is put in here, once. The id stays where it is data: `actor`, `appId` and every rule, record and lookup.
//!
//! The person decides by these words, so they follow the shell's own rule (`askingApp` in ui/shell/src/state/askWords.ts):
//! the name is the installed manifest's, and an app that Mini did not make carries its publisher, so that one called "Notes"
//! cannot pass for Notes. A name, a publisher and a title are someone else's words: one plain line, cut to size, never markup.

use crate::apps;
use crate::channels::text::label;
use crate::state::HostState;
use mini_contract::namespace::id_is_reserved;
use mini_contract::{ActionDef, Actor, InstalledApp};

const NAME_MAX: usize = 60;
const PUBLISHER_MAX: usize = 40;
const TITLE_MAX: usize = 100;
/// Said after the name of an app Mini did not make when its publisher cannot say so (`NOT_FROM_MINI` in sdk/types/appNames.ts).
const NOT_FROM_MINI: &str = "(not from Mini)";

/// The name of an app that asks for something: its own, with its publisher when Mini did not make it ("Notes by Acme"). A
/// publisher that calls itself Mini is not believed ("Notes (not from Mini)").
fn asking_app(app: &InstalledApp) -> String {
    let Some(name) = label(&app.manifest.name, NAME_MAX) else {
        return name_from_id(&app.id);
    };
    // An app linked from a developer's own folder may use Mini's namespace and keeps its name there (`apps::violates_namespace`).
    if apps::is_first_party(app) || (id_is_reserved(&app.id) && app.source == apps::DEV_SOURCE) {
        return name;
    }
    match label(&app.manifest.publisher.name, PUBLISHER_MAX) {
        Some(by) if !says_mini(&by) => format!("{name} by {by}"),
        _ => format!("{name} {NOT_FROM_MINI}"),
    }
}

/// Does a publisher's name hold "Mini" as a word of its own, or letters drawn to look like others (circled, mathematical and
/// wide ones), which could spell it?
fn says_mini(name: &str) -> bool {
    let styled = |c: char| matches!(c, '\u{2100}'..='\u{214f}' | '\u{2460}'..='\u{24ff}' | '\u{ff01}'..='\u{ff5e}' | '\u{1d400}'..='\u{1d7ff}' | '\u{1f100}'..='\u{1f1ff}');
    name.chars().any(styled)
        || name
            .split(|c: char| !c.is_ascii_alphanumeric())
            .any(|w| w.eq_ignore_ascii_case("mini"))
}

/// The name of an app that is known only by its id, because it is not installed any more: the name it has in Mini's own
/// catalogue, else the last part of the id as words ("com.acme.time-sheet" is "Time sheet (not from Mini)").
pub(crate) fn name_from_id(id: &str) -> String {
    let ours = id_is_reserved(id);
    if let Some(name) = ours.then(|| crate::updates::bundled_name(id)).flatten() {
        return name.to_string();
    }
    let last = id
        .rsplit('.')
        .find(|part| !part.is_empty())
        .unwrap_or_default()
        .replace(['-', '_'], " ");
    let name = label(&last, NAME_MAX).map_or_else(
        || "An app".into(),
        |l| first_letter(&l, |c| c.to_uppercase().collect()),
    );
    if ours {
        name
    } else {
        format!("{name} {NOT_FROM_MINI}")
    }
}

/// Who asks, as a person reads it: the app's name for an app, and [`Actor::name`] for anyone else.
pub(crate) fn asker(state: &HostState, actor: &Actor) -> String {
    match actor {
        Actor::App { app_id } => apps::find_app_arc(state, app_id)
            .ok()
            .flatten()
            .map_or_else(|| name_from_id(app_id), |app| asking_app(&app)),
        _ => actor.name(),
    }
}

/// "Board wants to add an event (Schedule)": what `actor` asks for when it runs `def` of `app`. An app that runs its own
/// action is named once.
pub(crate) fn wants(
    state: &HostState,
    app: &InstalledApp,
    def: &ActionDef,
    actor: &Actor,
) -> String {
    let own = match actor {
        Actor::App { app_id } => *app_id == app.id,
        // The Agent goes by one name whichever app its run was started from, so only its own actions name it twice.
        Actor::Agent { .. } => app.id == crate::botwork::AGENT_APP,
        _ => false,
    };
    let asked = format!(
        "{} wants to {}",
        asker(state, actor),
        in_a_sentence(&def.title)
    );
    if own {
        return asked;
    }
    format!(
        "{asked} ({})",
        label(&app.manifest.name, NAME_MAX).unwrap_or_else(|| name_from_id(&app.id))
    )
}

/// An action's title inside a sentence. Only its first letter is lowered, since any other capital belongs to a name ("Open in
/// GitHub"), and not even that one where the first word is a name or an abbreviation itself ("PDF outline", "GitHub sync").
fn in_a_sentence(title: &str) -> String {
    let title = label(title, TITLE_MAX).unwrap_or_default();
    let first = title.split(' ').next().unwrap_or_default();
    if first
        .chars()
        .skip(1)
        .any(|c| c.is_uppercase() || c.is_numeric())
    {
        return title;
    }
    first_letter(&title, |c| c.to_lowercase().collect())
}

fn first_letter(s: &str, change: impl Fn(char) -> String) -> String {
    let mut chars = s.chars();
    chars
        .next()
        .map_or_else(String::new, |c| change(c) + chars.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::{RequestKind, Risk, Scope, ScopeKind};
    use serde_json::json;

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        (dir, host)
    }

    fn app(id: &str, name: &str, publisher: &str, source: &str) -> InstalledApp {
        let mut manifest = crate::dispatch::blank_manifest();
        manifest.id = id.into();
        manifest.name = name.into();
        manifest.publisher.name = publisher.into();
        InstalledApp {
            id: id.into(),
            version: "1.0.0".into(),
            manifest: manifest.into(),
            scope: Scope {
                kind: ScopeKind::User,
                id: None,
            },
            enabled: true,
            required: false,
            source: source.into(),
            sha256: String::new(),
            installed_at: 0,
            dir: Default::default(),
        }
    }

    fn action(title: &str) -> ActionDef {
        serde_json::from_value(
            json!({ "id": "x.do.v1", "title": title, "sideEffect": "local", "handler": "worker" }),
        )
        .unwrap()
    }

    fn from(id: &str) -> Actor {
        Actor::App { app_id: id.into() }
    }

    fn agent() -> Actor {
        Actor::Agent {
            run_id: "run_1".into(),
            app_id: "dev.mini.teamboard".into(),
        }
    }

    #[test]
    fn an_app_that_asks_another_is_named_and_never_shown_by_its_id() {
        let (_d, h) = host();
        let schedule = app("dev.mini.schedule", "Schedule", "Mini", "local");
        h.state
            .store
            .app_upsert(&app("dev.mini.teamboard", "Board", "Mini", "local"))
            .unwrap();
        let add = action("Add an event");
        assert_eq!(
            wants(&h.state, &schedule, &add, &from("dev.mini.teamboard")),
            "Board wants to add an event (Schedule)"
        );
        assert_eq!(
            wants(&h.state, &schedule, &add, &agent()),
            "Agent wants to add an event (Schedule)"
        );
        let guest = Actor::External {
            agent_id: "ag_1".into(),
            name: "Claude Code".into(),
        };
        assert_eq!(
            wants(&h.state, &schedule, &add, &guest),
            "Claude Code wants to add an event (Schedule)"
        );
    }

    #[test]
    fn an_app_that_asks_for_its_own_action_is_named_once() {
        let (_d, h) = host();
        let board = app("dev.mini.teamboard", "Board", "Mini", "local");
        h.state.store.app_upsert(&board).unwrap();
        assert_eq!(
            wants(
                &h.state,
                &board,
                &action("Delete a task"),
                &from("dev.mini.teamboard")
            ),
            "Board wants to delete a task"
        );
        assert_eq!(
            wants(&h.state, &board, &action("Delete a task"), &agent()),
            "Agent wants to delete a task (Board)",
            "a run started from Board is still the Agent's"
        );
        let own = app("dev.mini.agent", "Agent", "Mini", "local");
        assert_eq!(
            wants(&h.state, &own, &action("Remember a fact"), &agent()),
            "Agent wants to remember a fact"
        );
    }

    #[test]
    fn an_app_that_mini_did_not_make_says_whose_it_is() {
        let (_d, h) = host();
        let notes = app("dev.mini.notes", "Notes", "Mini", "local");
        for (publisher, name) in [
            ("Acme", "Notes by Acme"),
            ("Mini", "Notes (not from Mini)"),
            ("The mini team", "Notes (not from Mini)"),
            ("\u{ff2d}ini", "Notes (not from Mini)"),
            ("Minimal", "Notes by Minimal"),
            ("", "Notes (not from Mini)"),
        ] {
            h.state
                .store
                .app_upsert(&app("com.acme.notes", "Notes", publisher, "file"))
                .unwrap();
            assert_eq!(
                wants(
                    &h.state,
                    &notes,
                    &action("Create a note"),
                    &from("com.acme.notes")
                ),
                format!("{name} wants to create a note (Notes)")
            );
        }
        // Linked from a developer's own folder: Mini's own app, being worked on.
        assert_eq!(
            asking_app(&app("dev.mini.notes", "Notes", "Mini", "dev")),
            "Notes"
        );
        assert_eq!(
            asking_app(&app("com.acme.notes", "Notes", "Acme", "dev")),
            "Notes by Acme"
        );
    }

    #[test]
    fn an_app_that_is_gone_goes_by_the_name_it_had_in_mini_or_a_tidy_form_of_its_id() {
        let (_d, h) = host();
        assert_eq!(asker(&h.state, &from("dev.mini.teamboard")), "Board");
        assert_eq!(asker(&h.state, &from("dev.mini.checkin")), "Check-ins");
        assert_eq!(asker(&h.state, &from("dev.mini.new-thing")), "New thing");
        assert_eq!(
            asker(&h.state, &from("com.acme.time-sheet")),
            "Time sheet (not from Mini)"
        );
        assert_eq!(
            asker(&h.state, &from("com.acme.notes")),
            "Notes (not from Mini)",
            "never read as Mini's own"
        );
        assert_eq!(asker(&h.state, &from("...")), "An app (not from Mini)");
    }

    #[test]
    fn a_title_keeps_the_capitals_that_belong_to_a_name() {
        for (title, words) in [
            ("Add an event", "add an event"),
            ("Add to iCloud", "add to iCloud"),
            ("Open in GitHub", "open in GitHub"),
            ("Ask Mini's agent", "ask Mini's agent"),
            ("iCloud sync", "iCloud sync"),
            ("GitHub sync", "GitHub sync"),
            ("PDF outline", "PDF outline"),
            ("S3 upload", "S3 upload"),
            ("To-dos in notes", "to-dos in notes"),
            ("A new list", "a new list"),
            ("Übersetzen", "übersetzen"),
            ("create_issue", "create_issue"),
        ] {
            assert_eq!(in_a_sentence(title), words);
        }
    }

    #[test]
    fn a_name_and_a_title_are_one_short_plain_line() {
        let (_d, h) = host();
        h.state
            .store
            .app_upsert(&app(
                "com.acme.notes",
                "No\u{202e}tes\n\u{1b}[31m",
                "Ac\nme",
                "file",
            ))
            .unwrap();
        let long = app("dev.mini.schedule", &"S".repeat(500), "Mini", "local");
        let said = wants(
            &h.state,
            &long,
            &action(&format!("Add\n{}", "x".repeat(5000))),
            &from("com.acme.notes"),
        );
        assert!(
            said.starts_with("Notes [31m by Ac me wants to add xxx"),
            "{said}"
        );
        assert!(
            !said.contains(char::is_control) && said.chars().count() < 250,
            "{said}"
        );
        // Markup is only characters: every place that shows the words draws them as text.
        assert_eq!(
            asking_app(&app("com.acme.b", "<b>Hi</b> & **you**", "Acme", "file")),
            "<b>Hi</b> & **you** by Acme"
        );
    }

    /// The words are for the person. What the request is bound to, and what the activity log keeps, still says the id.
    #[test]
    fn a_request_and_its_record_keep_the_id_beside_the_words() {
        let (_d, h) = host();
        let (board, schedule) = (
            app("dev.mini.teamboard", "Board", "Mini", "local"),
            app("dev.mini.schedule", "Schedule", "Mini", "local"),
        );
        h.state.store.app_upsert(&board).unwrap();
        let (add, actor) = (action("Add an event"), from(&board.id));
        let mut r = crate::dispatch::new_request(
            RequestKind::Action,
            &actor,
            Some(&schedule.id),
            Some(&add.id),
            None,
            wants(&h.state, &schedule, &add, &actor),
            json!({ "appName": "Schedule" }),
            Risk::Medium,
            None,
        );
        let who = asker(&h.state, &actor);
        crate::card::attach(
            &mut r,
            &crate::card::CardInputs {
                app: Some(&schedule),
                def: Some(&add),
                asker: Some(&who),
                ..Default::default()
            },
        );
        let r = crate::dispatch::create_request(&h.state, r).unwrap();
        let card = crate::card::of(&r).unwrap();
        assert_eq!(
            (
                card.who.kind.as_str(),
                card.who.name.as_str(),
                card.r#where.text.as_str()
            ),
            ("app", "Board", "Schedule"),
            "the asker, not the app it asks"
        );
        assert_eq!(
            (&r.actor, r.app_id.as_deref()),
            (&actor, Some("dev.mini.schedule"))
        );
        let log = h
            .state
            .store
            .activity_query(&mini_store::ActivityQuery {
                limit: 5,
                ..Default::default()
            })
            .unwrap();
        let row = log.iter().find(|e| e.kind == "request.created").unwrap();
        assert_eq!(
            (row.summary.as_str(), &row.actor),
            ("Board wants to add an event (Schedule)", &actor)
        );
        // The phone is given the name, since it lists only the apps it can open.
        let snap = crate::remote::build_snapshot(&h.state).unwrap();
        let q = &snap["requests"][0];
        assert_eq!(
            (&q["summary"], &q["actor"]),
            (
                &json!("Board wants to add an event (Schedule)"),
                &json!({ "kind": "app", "appId": "dev.mini.teamboard", "name": "Board" })
            )
        );
    }
}
