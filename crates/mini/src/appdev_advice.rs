//! What `mini app check` says beyond the install errors: mistakes an install lets through and a person, or the agent, meets
//! later. Each line names the place and what to write. Advice never changes the exit status, so only add a rule that is right
//! nearly every time it speaks.
use mini_contract::invoke_scope;
use serde_json::{Map, Value};

/// The launcher takes more, but a person looking for one command reads past a long list.
const MANY_COMMANDS: usize = 5;
/// Last words of an action id (`notes.create.v1`) that say it changes something.
const CHANGES: [&str; 11] = ["add", "clear", "create", "delete", "edit", "remove", "rename", "save", "send", "set", "update"];

/// `worker` is the built `worker.js`, when there is one.
pub fn advice(manifest: &Value, worker: Option<&str>) -> Vec<String> {
    let mut out = Vec::new();
    let list = |key: &str| manifest[key].as_array().map(Vec::as_slice).unwrap_or_default();
    let silent = |a: &&Value| text(a, "description").is_empty() || text(a, "description").eq_ignore_ascii_case(text(a, "title"));
    let unsaid: Vec<&str> = list("actions").iter().filter(silent).map(|a| text(a, "id")).collect();
    if let [first, rest @ ..] = unsaid.as_slice() {
        let who = match rest.len() {
            0 => format!("{first} has no description of its own"),
            n => format!("{first} and {n} more action{} have no description of their own", if n == 1 { "" } else { "s" }),
        };
        out.push(format!("{who}. Mini's agent picks actions by it: say what it does and when to use it."));
    }
    for a in list("actions") {
        let id = text(a, "id");
        if a["sideEffect"] == "none" && id.rsplit('.').nth(1).is_some_and(|w| CHANGES.contains(&w)) {
            out.push(format!("{id} has sideEffect \"none\", so an agent runs it without asking. Its name says that it changes something: use \"local\", \"external\" or \"destructive\"."));
        }
    }
    for c in list("capabilities") {
        let (id, reason) = (text(c, "id"), text(c, "reason"));
        if reason.is_empty() || reason.eq_ignore_ascii_case(id) || reason.eq_ignore_ascii_case("test") {
            out.push(format!("{id} has no reason. The person reads it when they decide whether to allow it: say what your app does with it, such as \"Keep your list on this device\"."));
        }
    }
    let commands = manifest["launcher"]["commands"].as_array().map_or(0, Vec::len);
    if commands > MANY_COMMANDS {
        out.push(format!("launcher.commands has {commands} commands. One to three are easy to find: keep what people do most, and give the rest \"default\": false or one screen to search."));
    }
    if let Some(js) = worker {
        out.extend(undeclared(manifest, js));
    }
    out
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default().trim()
}

/// What the worker calls by name and the manifest does not allow: it builds, installs, and then fails in front of the person.
fn undeclared(manifest: &Value, js: &str) -> Vec<String> {
    let caps = manifest["capabilities"].as_array().map(Vec::as_slice).unwrap_or_default();
    let declared = |id: &str| caps.iter().find(|c| c["id"] == id);
    let mut out = Vec::new();
    for id in first_arguments(js, &[".cap(", ".capStream("]) {
        if mini_contract::CAPABILITIES.contains(&id) && declared(id).is_none() {
            out.push(format!("worker.js uses {id}, but manifest.json does not declare it, so the call is refused. Add {{ \"id\": \"{id}\", \"reason\": \"...\" }} to capabilities."));
        }
    }
    let own = |id: &str| manifest["actions"].as_array().is_some_and(|a| a.iter().any(|x| x["id"] == id));
    for id in first_arguments(js, &[".invoke("]) {
        let is_action = id.rsplit_once(".v").is_some_and(|(name, v)| name.contains('.') && !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()));
        if !is_action || own(id) {
            continue;
        }
        let empty = Map::new();
        match declared("actions.invoke") {
            None => out.push(format!("worker.js uses {id} of another app, but manifest.json does not declare actions.invoke, so the call is refused. Add {{ \"id\": \"actions.invoke\", \"reason\": \"...\", \"actions\": [\"{id}\"] }} to capabilities.")),
            Some(c) if !invoke_scope::allows_call(c.as_object().unwrap_or(&empty), id, true) => out.push(format!("worker.js uses {id}, which is not in the \"actions\" list of actions.invoke, so the call is refused. Add it to that list.")),
            Some(_) => {}
        }
    }
    out
}

/// The plain string each `call` starts with, once each, in order. A name put together while running is not seen.
fn first_arguments<'a>(js: &'a str, calls: &[&str]) -> Vec<&'a str> {
    let mut found: Vec<&str> = Vec::new();
    for call in calls {
        for (at, _) in js.match_indices(call) {
            let rest = &js[at + call.len()..];
            let Some(quote) = rest.chars().next().filter(|c| matches!(c, '"' | '\'' | '`')) else { continue };
            let Some(end) = rest[1..].find(quote) else { continue };
            let id = &rest[1..=end];
            if id.len() <= 120 && !found.contains(&id) {
                found.push(id);
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn good() -> Value {
        json!({
            "actions": [
                { "id": "list.add.v1", "title": "Add an item", "description": "Adds one item to the list.", "sideEffect": "local" },
                { "id": "list.read.v1", "title": "Read the list", "description": "Reads every item.", "sideEffect": "none" }
            ],
            "capabilities": [
                { "id": "storage.kv", "reason": "Keep your list" },
                { "id": "actions.invoke", "reason": "Read today's events", "actions": ["schedule.events.list.v1"] }
            ]
        })
    }

    #[test]
    fn a_sound_app_hears_nothing() {
        let js = r#"e.cap("storage.kv","get",{});e.invoke("schedule.events.list.v1",{});e.invoke("list.read.v1");e.invoke(name);x.cap("not a capability")"#;
        assert_eq!(advice(&good(), Some(js)), Vec::<String>::new());
        assert_eq!(advice(&json!({}), Some("")), Vec::<String>::new());
    }

    #[test]
    fn calls_the_manifest_does_not_allow_are_named_once_with_what_to_add() {
        let js = "e.cap('net.fetch',\"request\");e.cap(\"net.fetch\",\"request\");e.capStream(`model`,1);e.invoke(\"notes.create.v1\",{})";
        let said = advice(&good(), Some(js));
        assert_eq!(said.len(), 3, "{said:#?}");
        assert!(said[0].contains("\"id\": \"net.fetch\""), "{said:#?}");
        assert!(said[1].contains("uses model"), "{said:#?}");
        assert!(said[2].contains("notes.create.v1, which is not in the \"actions\" list"), "{said:#?}");
        let mut none = good();
        none["capabilities"] = json!([]);
        let said = advice(&none, Some("e.invoke(\"notes.create.v1\",{})"));
        assert!(said[0].contains("\"actions\": [\"notes.create.v1\"]"), "{said:#?}");
    }

    #[test]
    fn words_a_person_or_an_agent_depends_on() {
        let mut m = good();
        m["actions"][0] = json!({ "id": "list.add.v1", "title": "Add", "description": "add", "sideEffect": "none" });
        m["capabilities"][0]["reason"] = json!(" ");
        m["launcher"] = json!({ "commands": [{}, {}, {}, {}, {}, {}] });
        let said = advice(&m, None);
        assert_eq!(said.len(), 4, "{said:#?}");
        m["actions"][1]["description"] = json!("");
        assert!(advice(&m, None)[0].starts_with("list.add.v1 and 1 more action have no description"), "said once, not once for each");
        for (line, part) in said.iter().zip(["no description of its own", "without asking", "storage.kv has no reason", "6 commands"]) {
            assert!(line.contains(part), "{line}");
        }
    }
}
