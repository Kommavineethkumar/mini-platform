//! Trust (TRUST-SPEC.md 5.6): the names behind the ids an agent acts on, for the words of an approval card.
//!
//! An agent asks to delete `{"id": "n_81c2"}`; a person needs "Delete a note 'Old ideas'". The agent got that id from an answer
//! of the same app, so the host reads the name where the agent did: each time an app answers an agent run or a guest, the ids in
//! the answer are kept with the title beside them. The same goes for the buttons of the page the agent last looked at
//! (`button "Place order" [ref=e12]`), per tab.
//!
//! Of an app made in Mini a change is asked about by more than the name: "Stage: Won, was New". What its records held is kept from
//! what the app answered last, for a few minutes, and dropped once one is changed.
//!
//! Words only: nothing here is read when Mini works out the risk, the offers or the place a yes is bound to. In memory only,
//! bounded, per caller and place (account, organization, workspace), and never written down. An id nobody showed the agent has no
//! name, and the card says that it can't tell which one is meant.

use crate::state::HostState;
use mini_contract::{Actor, Context};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};

const MAX_BOOKS: usize = 32;
const MAX_NAMES: usize = 4000;
const MAX_TABS: usize = 24;
const MAX_REFS: usize = 2000;
const MAX_ID_CHARS: usize = 200;
const MAX_NAME_CHARS: usize = 120;
/// The most values of one answer that are looked at.
const MAX_WALK: usize = 20_000;
const MAX_DEPTH: usize = 12;
/// Records of made apps whose fields are kept, and for how long: an older look says too little about what is there now.
const MAX_HELD: usize = 1000;
const HELD_MS: i64 = 10 * 60_000;
const MAX_HELD_FIELDS: usize = 40;
/// The keys an item's own name stands under, the surest first.
const NAME_KEYS: &[&str] = &["title", "name", "subject", "what", "label", "question", "front", "text"];

/// What the host knows of one call's input: names for its ids, and the button or field its `ref` is.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Known {
    names: HashMap<String, String>,
    /// The words on the element the call names, as the page gave them.
    pub control: Option<String>,
    /// The site of the page the agent last read in the tab the call names.
    pub site: Option<String>,
    /// A made app's records: which field is their name, and what the ones in the input held a moment ago, in words.
    pub title: Option<String>,
    held: HashMap<String, HashMap<String, String>>,
}

impl Known {
    /// What a field of a record held when the agent last read it; `Some("")` for nothing.
    pub fn was(&self, id: &str, field: &str) -> Option<&str> {
        self.held.get(id)?.get(field).map(String::as_str)
    }
    pub fn name(&self, id: &str) -> Option<&str> {
        self.names.get(id).map(String::as_str)
    }
}

#[derive(Debug, Default)]
struct Page {
    site: Option<String>,
    refs: HashMap<String, String>,
}

#[derive(Debug, Default)]
struct Book {
    names: HashMap<(String, String), String>,
    order: VecDeque<(String, String)>,
    /// Per browser tab, the newest look at its page: element ref to the words on it.
    tabs: VecDeque<(String, Page)>,
    /// Per table of a made app (`local.crm.deals`): what its list action says about its records (`x-record`).
    tables: HashMap<String, Value>,
    held: HashMap<(String, String), Held>,
}

/// A record's fields in words, and when they were read.
#[derive(Debug)]
struct Held {
    at: i64,
    fields: HashMap<String, String>,
}

/// One book per caller and place, the last used at the end.
#[derive(Debug, Default)]
pub struct Index {
    books: VecDeque<(String, Book)>,
}

impl Book {
    fn keep(&mut self, k: (String, String), name: String) {
        if self.names.insert(k.clone(), name).is_none() {
            self.order.push_back(k);
            if self.order.len() > MAX_NAMES {
                if let Some(old) = self.order.pop_front() {
                    self.names.remove(&old);
                }
            }
        }
    }
}

impl Index {
    fn book(&mut self, key: &str) -> &mut Book {
        let book = match self.books.iter().position(|(k, _)| k == key) {
            Some(i) => self.books.remove(i),
            None => {
                if self.books.len() >= MAX_BOOKS {
                    self.books.pop_front();
                }
                None
            }
        };
        self.books.push_back(book.unwrap_or_else(|| (key.to_string(), Book::default())));
        &mut self.books.back_mut().expect("just pushed").1
    }
}

/// The caller's book. An agent's runs share one, so a second message in a chat still knows what the first one listed; a guest
/// has its own. The person and apps have none: their calls raise no card about an id.
fn key_of(actor: &Actor, ctx: &Context) -> Option<String> {
    let who = match actor {
        Actor::Agent { app_id, .. } => format!("agent:{app_id}"),
        Actor::External { agent_id, .. } if !agent_id.is_empty() => format!("external:{agent_id}"),
        _ => return None,
    };
    let part = |p: &Option<String>| p.clone().unwrap_or_default();
    Some(format!("{who}|{}|{}|{}", part(&ctx.account), part(&ctx.org), ctx.workspace))
}

/// `notes` for `notes.delete.v1`, and `local.crm` for `local.crm.deals.list.v1`: every app made here is called `local.<name>`.
fn app_of(action: &str) -> &str {
    let dots = if action.starts_with("local.") { 1 } else { 0 };
    action.match_indices('.').nth(dots).map_or(action, |(at, _)| &action[..at])
}

/// The table of a made app's action: `local.crm.deals` for `local.crm.deals.change-shared.v1`.
fn table_of(action: &str) -> Option<&str> {
    let dots: Vec<usize> = action.match_indices('.').map(|(at, _)| at).collect();
    (action.starts_with("local.") && dots.len() == 4).then(|| &action[..dots[2]])
}

/// The ids a call of a made app's action is about: its own, and those of the records in its list.
fn ids_in(input: &Value) -> Vec<String> {
    let listed = input["records"].as_array().into_iter().flatten().map(|r| &r["id"]);
    std::iter::once(&input["id"]).chain(listed).take(MAX_HELD).filter_map(id_text).collect()
}

/// Keep what a made app's records are called and hold. `words`: what the list action declares of them, when this is its answer.
fn note_records(book: &mut Book, app: &str, table: &str, words: Option<&Value>, input: &Value, output: &Value, now: i64) {
    if let Some(w) = words {
        if book.tables.len() >= MAX_BOOKS && !book.tables.contains_key(table) {
            book.tables.clear();
        }
        book.tables.insert(table.to_string(), w.clone());
    } else {
        // Changed, or tried to: what they held before is no longer known.
        for id in ids_in(input) {
            book.held.remove(&(app.to_string(), id));
        }
    }
    let Some(w) = book.tables.get(table).cloned() else { return };
    let title = w["title"].as_str().unwrap_or_default();
    let items = output["items"].as_array().into_iter().flatten().chain([&output["item"], &output["removed"]]);
    for item in items.filter(|i| i.is_object()).take(MAX_HELD) {
        let Some(id) = id_text(&item["id"]) else { continue };
        let k = (app.to_string(), id);
        if let Some(name) = name_text(&item[title]) {
            book.keep(k.clone(), name);
        }
        let fields = w["fields"].as_object().into_iter().flatten().take(MAX_HELD_FIELDS).map(|(f, kind)| {
            // A link reads as the name of what it goes to.
            let v = if kind == "link" { &item[format!("{f}Name")] } else { &item[f] };
            (f.clone(), if v == &Value::Bool(false) { "No".into() } else { crate::card::value_words(v, None).unwrap_or_default() })
        });
        let held = Held { at: now, fields: fields.collect() };
        if book.held.len() >= MAX_HELD && !book.held.contains_key(&k) {
            book.held.retain(|_, h| now - h.at < HELD_MS);
            if book.held.len() >= MAX_HELD {
                let oldest = book.held.iter().min_by_key(|(_, h)| h.at).map(|(k, _)| k.clone());
                oldest.and_then(|o| book.held.remove(&o));
            }
        }
        book.held.insert(k, held);
    }
}

fn id_text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if !s.is_empty() && s.chars().count() <= MAX_ID_CHARS => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// A name on one line: its first line with words, spaces collapsed, with no character that turns the text around it.
fn name_text(v: &Value) -> Option<String> {
    let line = v.as_str()?.lines().map(str::trim).find(|l| !l.is_empty())?;
    let line: String = line
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '\u{200e}' | '\u{200f}' | '\u{61c}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .take(MAX_NAME_CHARS)
        .collect();
    (!line.is_empty()).then_some(line)
}

/// An item's own name, from the keys a name stands under.
pub fn name_in(item: &Value) -> Option<String> {
    NAME_KEYS.iter().find_map(|k| name_text(&item[*k]))
}

fn walk(v: &Value, depth: usize, left: &mut usize, out: &mut Vec<(String, String)>) {
    if depth > MAX_DEPTH || *left == 0 {
        return;
    }
    *left -= 1;
    match v {
        Value::Array(list) => list.iter().for_each(|x| walk(x, depth + 1, left, out)),
        Value::Object(o) => {
            if let (Some(id), Some(name)) = (o.get("id").and_then(id_text), name_in(v)) {
                if id != name {
                    out.push((id, name));
                }
            }
            o.values().filter(|x| x.is_array() || x.is_object()).for_each(|x| walk(x, depth + 1, left, out));
        }
        _ => {}
    }
}

/// `button "Place order" [ref=e12]`: the ref and the words, from one line of a page outline. The words are the page's own, so a
/// quote inside them is kept, and a line that names two refs (one of them in the page's own words) names neither.
fn control_in(line: &str) -> Option<(String, String)> {
    let at = line.find("[ref=")?;
    if line[at + 5..].contains("[ref=") {
        return None;
    }
    let end = line[at..].find(']')? + at;
    let r = &line[at + 5..end];
    if r.is_empty() || r.len() > 40 || !r.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return None;
    }
    let head = &line[..at];
    let (open, close) = (head.find('"')?, head.rfind('"')?);
    let words = (close > open + 1).then(|| Value::from(&head[open + 1..close]))?;
    Some((r.to_string(), name_text(&words)?))
}

/// The words on each element of an outline. A ref named twice is a page writing lines of its own, so it has no words.
fn controls_in(outline: &str) -> HashMap<String, String> {
    let mut out: HashMap<String, Option<String>> = HashMap::new();
    for (r, words) in outline.lines().filter_map(control_in).take(MAX_REFS) {
        out.entry(r).and_modify(|w| *w = None).or_insert(Some(words));
    }
    out.into_iter().filter_map(|(r, w)| Some((r, w?))).collect()
}

/// The field a made app's record is called by, for a call of one of its actions: its list action says so.
pub fn title_field(actions: &[mini_contract::ActionDef], action: &str) -> Option<String> {
    let list = format!("{}.list.v1", table_of(action)?);
    Some(actions.iter().find(|a| a.id == list)?.output["x-record"]["title"].as_str()?.to_string())
}

/// Keep the names in an app's answer to an agent run or a guest. `words`: what the action declares of the records it lists
/// (`x-record`, an app made in Mini).
pub fn note(state: &HostState, actor: &Actor, ctx: &Context, action: &str, words: Option<&Value>, input: &Value, output: &Value) {
    let Some(key) = key_of(actor, ctx) else { return };
    let app = app_of(action).to_string();
    let mut found = Vec::new();
    // What a web page says is no item of the Browser's: only its tabs' own outline is read there.
    let outline = (app == "browser").then(|| output["outline"].as_str()).flatten();
    if app != "browser" {
        walk(output, 0, &mut { MAX_WALK }, &mut found);
    }
    let table = table_of(action);
    if found.is_empty() && outline.is_none() && table.is_none() {
        return;
    }
    let mut index = state.item_names.lock().unwrap_or_else(|e| e.into_inner());
    let book = index.book(&key);
    for (id, name) in found {
        book.keep((app.clone(), id), name);
    }
    if let Some(table) = table {
        note_records(book, &app, table, words, input, output, mini_contract::now_ms());
    }
    if let (Some(text), Some(tab)) = (outline, output["tabId"].as_str()) {
        book.tabs.retain(|(t, _)| t != tab);
        if book.tabs.len() >= MAX_TABS {
            book.tabs.pop_front();
        }
        book.tabs.push_back((tab.to_string(), Page { site: output["url"].as_str().and_then(crate::card::host_of), refs: controls_in(text) }));
    }
}

/// What is known of a call's input: a name for every id in it that an answer of the same app gave one, and the words on the
/// element its `ref` names. A `ref` with no `tabId` goes to the agent's latest tab, which the host does not see here, so it is
/// named only when a single tab was looked at: a card never names a button of another page.
pub fn known(state: &HostState, actor: &Actor, ctx: &Context, action: &str, input: &Value) -> Known {
    let mut out = Known::default();
    let Some(key) = key_of(actor, ctx) else { return out };
    let index = state.item_names.lock().unwrap_or_else(|e| e.into_inner());
    let Some((_, book)) = index.books.iter().find(|(k, _)| *k == key) else { return out };
    let app = app_of(action).to_string();
    if app == "browser" {
        if input["url"].is_null() {
            let page = match input["tabId"].as_str() {
                Some(tab) => book.tabs.iter().find(|(t, _)| t == tab),
                None if book.tabs.len() == 1 => book.tabs.front(),
                None => None,
            };
            let page = page.map(|(_, p)| p);
            out.control = page.and_then(|p| p.refs.get(input["ref"].as_str()?)).cloned();
            out.site = page.and_then(|p| p.site.clone());
        }
        return out;
    }
    let Some(fields) = input.as_object() else { return out };
    if table_of(action).is_some() {
        let now = mini_contract::now_ms();
        for id in ids_in(input) {
            let k = (app.clone(), id);
            if let Some(name) = book.names.get(&k) {
                out.names.insert(k.1.clone(), name.clone());
            }
            if let Some(h) = book.held.get(&k).filter(|h| now - h.at < HELD_MS) {
                out.held.insert(k.1, h.fields.clone());
            }
        }
    }
    for v in fields.values() {
        let list = v.as_array().map(Vec::as_slice).unwrap_or(std::slice::from_ref(v));
        for id in list.iter().take(200).filter_map(id_text) {
            if let Some(name) = book.names.get(&(app.clone(), id.clone())) {
                out.names.insert(id, name.clone());
            }
        }
    }
    out
}

#[cfg(test)]
pub(crate) fn known_of(names: &[(&str, &str)], control: Option<&str>) -> Known {
    Known { names: names.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), control: control.map(String::from), ..Default::default() }
}

/// [`known_of`] for a made app's records: their name's field, and what each of them held.
#[cfg(test)]
pub(crate) fn records_of(title: &str, held: &[(&str, &[(&str, &str)])]) -> Known {
    let words = |f: &[(&str, &str)]| f.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect::<HashMap<_, _>>();
    Known {
        names: held.iter().filter_map(|(id, f)| Some((id.to_string(), f.iter().find(|(k, _)| *k == title)?.1.to_string()))).collect(),
        title: Some(title.into()),
        held: held.iter().map(|(id, f)| (id.to_string(), words(f))).collect(),
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("p")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        (dir, host)
    }

    fn at(ws: &str) -> Context {
        Context { account: None, org: None, workspace: ws.into(), project: None }
    }

    fn agent(run: &str) -> Actor {
        Actor::Agent { app_id: "dev.mini.agent".into(), run_id: run.into() }
    }

    #[test]
    fn an_id_the_agent_was_given_has_the_name_that_came_with_it() {
        let (_d, h) = host();
        let (st, ws) = (&h.state, at("local:ws_1"));
        let list = json!({ "notes": [{ "id": "n1", "title": "Old ideas", "body": "x" }, { "id": "n2", "text": "\n  Milk and\u{202e} eggs \nbread" }, { "id": 7, "name": "Seven" }, { "id": "n3" }] });
        note(st, &agent("run_1"), &ws, "notes.list.v1", None, &Value::Null, &list);
        let ask = |who: &Actor, ctx: &Context, action: &str, input: Value| known(st, who, ctx, action, &input);
        let k = ask(&agent("run_1"), &ws, "notes.delete.v1", json!({ "id": "n1" }));
        assert_eq!(k.name("n1"), Some("Old ideas"));
        let k = ask(&agent("run_2"), &ws, "notes.delete.v1", json!({ "ids": ["n2", "n3", 7] }));
        assert_eq!((k.name("n2"), k.name("n3"), k.name("7")), (Some("Milk and eggs"), None, Some("Seven")), "a later message in the chat still knows it");
        // Another app's id, another workspace and another caller have no name; nor does an id no answer named.
        assert_eq!(ask(&agent("run_1"), &ws, "bills.delete.v1", json!({ "id": "n1" })), Known::default());
        assert_eq!(ask(&agent("run_1"), &at("local:ws_2"), "notes.delete.v1", json!({ "id": "n1" })), Known::default());
        let guest = Actor::External { agent_id: "claude".into(), name: "Claude".into() };
        assert_eq!(ask(&guest, &ws, "notes.delete.v1", json!({ "id": "n1" })), Known::default());
        // A new title replaces the old one.
        note(st, &agent("run_2"), &ws, "notes.get.v1", None, &Value::Null, &json!({ "id": "n1", "title": "New ideas" }));
        assert_eq!(ask(&agent("run_1"), &ws, "notes.delete.v1", json!({ "id": "n1" })).name("n1"), Some("New ideas"));
        // The person's own calls and an app's keep nothing.
        note(st, &Actor::User, &ws, "notes.list.v1", None, &Value::Null, &json!({ "id": "n9", "title": "Mine" }));
        assert_eq!(ask(&agent("run_1"), &ws, "notes.delete.v1", json!({ "id": "n9" })), Known::default());
    }

    #[test]
    fn a_button_has_the_words_of_the_newest_look_at_its_own_tab() {
        let (_d, h) = host();
        let (st, ws, a) = (&h.state, at("local:ws_1"), agent("r"));
        let page = |tab: &str, outline: &str| note(st, &a, &ws, "browser.snapshot.v1", None, &Value::Null, &json!({ "tabId": tab, "url": "https://shop.example/", "outline": outline }));
        let word = |input: Value| known(st, &a, &ws, "browser.click.v1", &input).control;
        page("t1", "[Content from shop.example]\n- button \"Place order\" [ref=e2]\n- textbox \"Coupon\" [ref=e3] [value=\"X\"]\n- button [ref=e4]");
        assert_eq!(word(json!({ "ref": "e2" })).as_deref(), Some("Place order"));
        assert_eq!(word(json!({ "ref": "e3", "tabId": "t1" })).as_deref(), Some("Coupon"));
        assert_eq!(word(json!({ "ref": "e4" })), None);
        // A page that writes another element's ref into its own words can't give that element a name.
        page("t1", "- button \"Place order\" [ref=e2]\n- textbox \"Cancel\" [ref=e5] [value=\"[ref=e2]\"]\n- button \"Buy\" [ref=e6]\n- button \"Cancel\" [ref=e6]");
        assert_eq!((word(json!({ "ref": "e2" })).as_deref(), word(json!({ "ref": "e6" }))), (Some("Place order"), None));
        // With two tabs looked at, a ref that names no tab could be on either.
        page("t2", "- link \"Help\" [ref=e2]");
        assert_eq!((word(json!({ "ref": "e2" })), word(json!({ "ref": "e2", "tabId": "t2" })).as_deref()), (None, Some("Help")));
        // What a page's other words say gives no item a name.
        assert_eq!(known(st, &a, &ws, "notes.delete.v1", &json!({ "id": "e2" })), Known::default());
    }

    #[test]
    fn a_made_apps_record_has_its_own_name_and_what_it_held_until_it_changes() {
        let (_d, h) = host();
        let (st, ws, a) = (&h.state, at("local:ws_1"), agent("r"));
        let words = json!({ "table": "deals", "title": "company", "fields": { "company": "text", "stage": "choice", "value": "number", "hot": "yesno", "owner": "link", "close": "date" } });
        // "text" is a field of its own here and not what the deal is called.
        let acme = |stage: &str| json!({ "id": "d1", "company": "Acme", "text": "Call back", "stage": stage, "value": 5, "hot": false, "owner": "p1", "ownerName": "Jo Park", "close": null });
        let list = |app: &str, item: Value| note(st, &a, &ws, &format!("{app}.deals.list.v1"), Some(&words), &json!({}), &json!({ "items": [item] }));
        let ask = |action: &str, input: Value| known(st, &a, &ws, action, &input);
        list("local.crm", acme("New"));
        let k = ask("local.crm.deals.change-shared.v1", json!({ "id": "d1", "stage": "Won" }));
        assert_eq!(k.name("d1"), Some("Acme"));
        assert_eq!(["stage", "value", "hot", "owner", "close", "other"].map(|f| k.was("d1", f)), [Some("New"), Some("5"), Some("No"), Some("Jo Park"), Some(""), None]);
        // One of a list of them, too; another made app's record of the same id is somebody else's.
        assert_eq!(ask("local.crm.deals.change-many-shared.v1", json!({ "records": [{ "id": "d1" }, { "company": "Birch" }] })).was("d1", "stage"), Some("New"));
        assert_eq!(ask("local.shop.deals.change-shared.v1", json!({ "id": "d1" })), Known::default());
        // Changed: its answer says what it holds now. Without an answer nothing is said about it, and it keeps its name.
        note(st, &a, &ws, "local.crm.deals.change-shared.v1", None, &json!({ "id": "d1" }), &json!({ "item": acme("Won") }));
        assert_eq!(ask("local.crm.deals.update.v1", json!({ "id": "d1" })).was("d1", "stage"), Some("Won"));
        note(st, &a, &ws, "local.crm.deals.change-many-shared.v1", None, &json!({ "records": [{ "id": "d1" }] }), &json!({ "changed": 1 }));
        let k = ask("local.crm.deals.update.v1", json!({ "id": "d1" }));
        assert_eq!((k.name("d1"), k.was("d1", "stage")), (Some("Acme"), None));
    }

    #[test]
    fn it_stays_small() {
        let (_d, h) = host();
        let (st, ws) = (&h.state, at("local:ws_1"));
        let list: Vec<Value> = (0..MAX_NAMES + 50).map(|i| json!({ "id": format!("n{i}"), "title": format!("Note {i}") })).collect();
        note(st, &agent("r"), &ws, "notes.list.v1", None, &Value::Null, &json!({ "notes": list }));
        for i in 0..MAX_BOOKS + 5 {
            note(st, &agent("r"), &at(&format!("local:w{i}")), "notes.get.v1", None, &Value::Null, &json!({ "id": "a", "title": "A" }));
        }
        let index = st.item_names.lock().unwrap();
        assert_eq!(index.books.len(), MAX_BOOKS);
        assert!(index.books.iter().all(|(_, b)| b.names.len() <= MAX_NAMES && b.names.len() == b.order.len()));
    }
}
