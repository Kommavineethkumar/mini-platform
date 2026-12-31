//! What every platform's automation code shares on the main thread: the table of prompts waiting for an answer
//! (dialogs, permissions, logins, file choosers), remembered permission decisions, the cookie policy per store,
//! and the way page hooks reach the console and network logs. It holds no engine objects of its own: each
//! prompt carries a [`Responder`] closure made by the platform code, which finishes the prompt on the engine.

use crate::automation::{err, normalize_origin, Answer, AnswerArgs, CookiePolicy, PromptKind};
use crate::autostate::{parse_hook_message, HookEvent, NetEntry, PageKey, PermStore, Prompts, Unanswerable};
use crate::events::{Emitter, EventSink};
use crate::ops::Store;
use crate::registry::Registry;
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::Path;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Instant;

/// Reply channel of a native command.
pub type Reply = tokio::sync::oneshot::Sender<MiniResult<Value>>;

/// A reply the page still owes, taken by whoever answers first.
pub type Slot = Arc<std::sync::Mutex<Option<Reply>>>;

/// Finishes one prompt on the engine with the answer, then replies to the `answer*` call (`{}`, or `{picked}`).
pub type Responder = Box<dyn FnOnce(AnswerArgs, Reply)>;

pub struct Shared {
    prompts: RefCell<Prompts<Responder>>,
    /// What each page was asked and has not answered yet (`waits_for`).
    owed: RefCell<Vec<(String, std::sync::Weak<std::sync::Mutex<Option<Reply>>>)>>,
    perms: RefCell<PermStore>,
    policies: RefCell<HashMap<Store, CookiePolicy>>,
    registry: Registry,
    sink: Arc<dyn EventSink>,
    /// Whether a shell shortcut pressed in a Browser page goes to the shell. Not in the macOS window: its menu's key
    /// equivalents catch those chords before the page does, and there Ctrl+K and the like are the page's own keys.
    forward_shell_keys: bool,
    /// The run keys the person moved, by the window whose shell told them: what that window's Browser pages listen for.
    page_keys: RefCell<HashMap<String, Vec<PageKey>>>,
}

/// What a page-hook message asks of the native side beyond the logs and the app's events.
#[derive(Debug, Default, PartialEq)]
pub struct HookOutcome {
    /// The person pressed in the page.
    pub pressed: bool,
    /// The person pressed one of the shell's shortcuts in a visible Browser page: run
    /// [`crate::scripts::shell_key_script`] with the combo in that window's shell.
    pub shell_key: Option<ShellKeyPress>,
    /// The person pressed Ctrl+Tab (or Control coming up, or Escape) with the Browser's recent-tabs list in play, or one of
    /// the shell's run keys, in a visible Browser page: run this script in that window's shell. Unlike `shell_key` it is
    /// not left to the macOS menu, which has no key for either.
    pub shell_call: Option<ShellCall>,
}

/// A call into the shell of the window a page belongs to: [`crate::scripts::recent_tabs_script`] or
/// [`crate::scripts::shell_run_script`], already built from one of the fixed names.
#[derive(Debug, PartialEq)]
pub struct ShellCall {
    pub window: String,
    pub script: String,
}

/// A shell shortcut a page handed over, and the window whose shell acts on it.
#[derive(Debug, PartialEq)]
pub struct ShellKeyPress {
    pub window: String,
    /// One of [`crate::autostate::PAGE_SHELL_KEYS`].
    pub combo: &'static str,
}

/// A reply nobody waits for (a prompt that timed out or whose page went away).
fn nobody() -> Reply {
    tokio::sync::oneshot::channel().0
}

impl Shared {
    pub fn new(profile: &Path, registry: Registry, sink: Arc<dyn EventSink>) -> Rc<Shared> {
        Rc::new(Shared {
            prompts: RefCell::new(Prompts::new()),
            owed: RefCell::default(),
            perms: RefCell::new(PermStore::load(profile)),
            policies: RefCell::new(HashMap::new()),
            registry,
            sink,
            forward_shell_keys: !cfg!(target_os = "macos"),
            page_keys: RefCell::new(HashMap::new()),
        })
    }

    /// The shell of `window` says which run keys the person has moved (`{type:"pageKeys"}`). True when that is news.
    pub fn set_page_keys(&self, window: &str, keys: Vec<PageKey>) -> bool {
        if self.page_keys(window) == keys {
            return false;
        }
        self.page_keys.borrow_mut().insert(window.to_string(), keys);
        true
    }

    /// The moved run keys the Browser pages of `window` listen for.
    pub fn page_keys(&self, window: &str) -> Vec<PageKey> {
        self.page_keys.borrow().get(window).cloned().unwrap_or_default()
    }

    /// An emitter for the app that owns `page`, if the page is still open.
    pub fn emitter(&self, page: &str) -> Option<Emitter> {
        let e = self.registry.get(page)?;
        Some(Emitter { sink: self.sink.clone(), app_id: e.app_id, id: page.to_string() })
    }

    /// The page closed itself (`window.close()`): its tab is the app's to close, and the page stays until the app does.
    pub fn closes_itself(&self, page: &str) {
        if let Some(em) = self.emitter(page) {
            em.emit("closesItself", json!({}));
        }
    }

    pub fn store_of(&self, page: &str) -> Option<Store> {
        self.registry.get(page).map(|e| e.store)
    }

    pub fn url_of(&self, page: &str) -> Option<String> {
        self.registry.get(page).map(|e| e.url)
    }

    /// Hold a prompt and tell the owning app (`dialog`, `permission`, `authRequest`, `fileChooser`). A page that
    /// is already gone gets the safe answer at once. `fields` is the event's object without `requestId`.
    pub fn raise(&self, page: &str, kind: PromptKind, mut fields: Value, responder: Responder) {
        let Some(em) = self.emitter(page) else {
            responder(kind.default_answer(), nobody());
            return;
        };
        let id = self.prompts.borrow_mut().add(page, kind, Instant::now(), responder);
        fields["requestId"] = json!(id);
        em.emit(kind.name(), fields);
        if kind == PromptKind::Dialog {
            let owed = std::mem::take(&mut *self.owed.borrow_mut());
            let (stuck, rest): (Vec<_>, Vec<_>) = owed.into_iter().partition(|(p, _)| p == page);
            *self.owed.borrow_mut() = rest;
            for (_, slot) in stuck {
                let Some(reply) = slot.upgrade().and_then(|s| s.lock().unwrap_or_else(|e| e.into_inner()).take()) else { continue };
                let _ = reply.send(Err(err::dialog_open()));
            }
        }
    }

    /// A message of the page (`alert`, `confirm`, `prompt`, "Leave site?") waits for its answer, and none of the page's scripts run
    /// until it has one.
    pub fn dialog_open(&self, page: &str) -> bool {
        self.prompts.borrow().any(page, PromptKind::Dialog)
    }

    /// `page` was asked something only its scripts can answer. A message that comes up meanwhile ends the wait: each wait holds one of
    /// the six connections that Mini's window has to its host, so a few of them kept everything in Mini from answering.
    pub fn waits_for(&self, page: &str, slot: &Slot) {
        let mut owed = self.owed.borrow_mut();
        owed.retain(|(_, s)| s.upgrade().is_some_and(|s| s.lock().unwrap_or_else(|e| e.into_inner()).is_some()));
        owed.push((page.to_string(), Arc::downgrade(slot)));
    }

    /// `answerDialog`, `answerPermission`, `answerAuth`, `answerFileChooser`.
    pub fn answer(&self, a: Answer, reply: Reply) {
        let kind = a.answer.kind();
        let taken = self.prompts.borrow_mut().take(&a.request_id, &a.id, kind);
        match taken {
            Ok(responder) => responder(a.answer, reply),
            Err(Unanswerable::NotFound) => {
                let _ = reply.send(Err(err::not_found("That request is not waiting for an answer. It may have been answered already, timed out, or belong to another page.")));
            }
            Err(Unanswerable::WrongKind(k)) => {
                let _ = reply.send(Err(err::bad_args(format!("That request is a {} request, not a {} one.", k.name(), kind.name()))));
            }
        }
    }

    /// `holdPrompt {id, requestId}`: the person has the prompt now; keep it past its backstop.
    pub fn hold(&self, page: &str, request_id: &str) -> MiniResult<Value> {
        match self.prompts.borrow_mut().hold(request_id, page, Instant::now()) {
            Ok(_) => Ok(json!({})),
            Err(_) => Err(err::not_found("That request is not waiting for an answer. It may have been answered already, timed out, or belong to another page.")),
        }
    }

    /// Give prompts whose time has run out their safe answer (dismiss, deny, cancel).
    pub fn expire(&self, now: Instant) {
        let due = self.prompts.borrow_mut().expired(now);
        for (_, kind, responder) in due {
            responder(kind.default_answer(), nobody());
        }
    }

    /// A page is closing: whatever it was waiting for is answered with the safe answer.
    pub fn drop_page(&self, page: &str) {
        let gone = self.prompts.borrow_mut().drop_page(page);
        for (_, kind, responder) in gone {
            responder(kind.default_answer(), nobody());
        }
    }

    /// Quit: every prompt gets its safe answer.
    pub fn drain(&self) {
        let all = self.prompts.borrow_mut().drain_all();
        for (_, kind, responder) in all {
            responder(kind.default_answer(), nobody());
        }
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        self.prompts.borrow().next_deadline()
    }

    pub fn has_prompts(&self) -> bool {
        !self.prompts.borrow().is_empty()
    }

    // ------------------------------------------------------------------------------------ permissions

    /// A remembered decision for this page's store, origin and permission.
    pub fn remembered(&self, page: &str, origin: &str, permission: &str) -> Option<bool> {
        let store = self.store_of(page)?;
        self.perms.borrow().get(store, &normalize_origin(origin)?, permission)
    }

    pub fn remember(&self, page: &str, origin: &str, permissions: &[&str], allow: bool) {
        let (Some(store), Some(origin)) = (self.store_of(page), normalize_origin(origin)) else { return };
        let mut perms = self.perms.borrow_mut();
        for p in permissions {
            perms.set(store, &origin, p, allow);
        }
    }

    // ------------------------------------------------------------------------------------ cookie policy

    /// The third-party cookie policy of a store: what `setStorePolicy` or the first `create` said, else block.
    pub fn policy(&self, store: Store) -> CookiePolicy {
        self.policies.borrow().get(&store).copied().unwrap_or(CookiePolicy::Block)
    }

    pub fn set_policy(&self, store: Store, policy: CookiePolicy) {
        self.policies.borrow_mut().insert(store, policy);
    }

    /// Clearing a project profile: its remembered site permissions go too.
    pub fn forget_store(&self, store: Store) {
        self.perms.borrow_mut().forget_store(store);
    }

    // ------------------------------------------------------------------------------------ logs

    /// A message from the page hooks (console and, where the engine has no feed of its own, network; presses).
    /// Returns whether the message reported a press in the page; [`Shared::hook_outcome`] says the rest.
    #[cfg(test)]
    pub fn hook(&self, page: &str, body: &str, nonce: &str) -> bool {
        self.hook_outcome(page, body, nonce).pressed
    }

    /// The Browser's own key `key`, pressed in a page that can't hand it on itself. None for a page the person doesn't see in the Browser.
    #[cfg(any(target_os = "linux", test))]
    pub fn stuck_page_key(&self, page: &str, key: &str) -> Option<ShellCall> {
        let owner = self.registry.get(page).filter(|e| e.visible && e.app_id == mini_contract::app_ids::BROWSER && e.store != Store::Agent)?;
        self.forward_shell_keys.then(|| ShellCall { window: owner.window, script: crate::scripts::browser_key_script(key) })
    }

    /// A message from the page hooks, and what it asks of the native side: a press, a shell shortcut.
    pub fn hook_outcome(&self, page: &str, body: &str, nonce: &str) -> HookOutcome {
        let events = parse_hook_message(body, nonce);
        if events.is_empty() {
            return HookOutcome::default();
        }
        let pressed = events.iter().any(|e| matches!(e, HookEvent::Press));
        let now = Instant::now();
        let mut errors = Vec::new();
        let mut dom = false;
        let mut grab = false;
        let mut mark = false;
        let mut peek = None;
        let mut shell_key = None;
        let mut shell_call = None;
        let mut shell_chord = None;
        self.registry.with_logs(page, |logs| {
            for ev in events {
                match ev {
                    HookEvent::Console(e) => {
                        let (seq, emit) = logs.push_console(e, now);
                        if emit {
                            errors.push(seq);
                        }
                    }
                    HookEvent::Net(n) => {
                        logs.push_network(n);
                    }
                    HookEvent::Press => {}
                    HookEvent::Dom => dom = logs.dom_notice(now),
                    HookEvent::Grab => grab = logs.grab_notice(now) || grab,
                    HookEvent::Mark => mark = logs.mark_notice(now) || mark,
                    HookEvent::PeekLink(url) => peek = Some(("peekLink", json!({ "url": url }))),
                    HookEvent::OpenTab { url, front } => peek = Some(("newWindow", if front { json!({ "url": url }) } else { json!({ "url": url, "behind": true }) })),
                    HookEvent::PeekDismiss => peek = Some(("peekDismiss", json!({}))),
                    HookEvent::ShellKey(combo) => shell_key = Some(combo),
                    HookEvent::RecentTabs(act) => shell_call = Some(crate::scripts::recent_tabs_script(act)),
                    HookEvent::ShellRun(key) => shell_call = Some(crate::scripts::shell_run_script(key)),
                    // The macOS menu has these, as it has the shell's shortcuts.
                    HookEvent::BrowserKey(key) if self.forward_shell_keys => shell_call = Some(crate::scripts::browser_key_script(key)),
                    HookEvent::BrowserKey(_) => {}
                    HookEvent::ShellChord(key) => shell_chord = Some(key),
                }
            }
        });
        self.announce_errors(page, &errors);
        // Only a page the person sees in the Browser speaks for them; the agent's pages never do.
        let person_page = || self.registry.get(page).filter(|e| e.visible && e.app_id == mini_contract::app_ids::BROWSER && e.store != Store::Agent);
        if let Some((event, fields)) = peek {
            if let Some(owner) = person_page() {
                Emitter { sink: self.sink.clone(), app_id: owner.app_id, id: page.into() }.emit(event, fields);
            }
        }
        let shell_key = shell_key
            .filter(|_| self.forward_shell_keys)
            .and_then(|combo| person_page().map(|owner| ShellKeyPress { window: owner.window, combo }));
        let shell_call = shell_call.and_then(|script| person_page().map(|owner| ShellCall { window: owner.window, script })).or_else(|| {
            let (key, owner) = (shell_chord?, person_page()?);
            let told = self.page_keys.borrow().get(&owner.window).is_some_and(|keys| keys.iter().any(|k| k.key == key));
            told.then(|| ShellCall { script: crate::scripts::shell_run_script(&key), window: owner.window })
        });
        if dom {
            // A pending wait checks again at once (the Browser's `browser.wait_for`).
            if let Some(em) = self.emitter(page) {
                em.emit("domChanged", json!({}));
            }
        }
        if grab {
            // Visible hands: the person grabbed the agent's cursor; the Browser pauses the run (CONTRACT § 3.1.1).
            if let Some(em) = self.emitter(page) {
                em.emit("overlayGrab", json!({}));
            }
        }
        if mark {
            // Gathered highlights: the person pressed one of their marks; the Browser asks which (`marks {take}`).
            if let Some(em) = self.emitter(page) {
                em.emit("marksPressed", json!({}));
            }
        }
        HookOutcome { pressed, shell_key, shell_call }
    }

    /// A console entry from the engine's own feed.
    pub fn console(&self, page: &str, entry: crate::autostate::ConsoleEntry) {
        let mut errors = Vec::new();
        self.registry.with_logs(page, |logs| {
            let (seq, emit) = logs.push_console(entry, Instant::now());
            if emit {
                errors.push(seq);
            }
        });
        self.announce_errors(page, &errors);
    }

    /// Look again (`docCache`): the page's top document's response said this about keeping it.
    pub fn doc_response(&self, page: &str, cache_control: Option<String>) {
        self.registry.with_logs(page, |logs| logs.doc_response(cache_control));
    }

    pub fn net(&self, page: &str, entry: NetEntry) {
        self.registry.with_logs(page, |logs| {
            logs.push_network(entry);
        });
    }

    fn announce_errors(&self, page: &str, seqs: &[u64]) {
        if seqs.is_empty() {
            return;
        }
        if let Some(em) = self.emitter(page) {
            for seq in seqs {
                em.emit("console", json!({ "seq": seq, "level": "error" }));
            }
        }
    }
}

/// `MiniError` for a failed engine call while answering.
pub fn engine_error(what: &str, e: impl std::fmt::Display) -> MiniError {
    MiniError::internal(format!("{what}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::tests::Collect;
    use crate::registry::tests::entry;
    use std::cell::Cell;

    fn shared() -> (Rc<Shared>, Arc<Collect>, Registry) {
        let reg = Registry::new();
        reg.insert("wv_1", entry("a", "v")).unwrap();
        let sink = Arc::new(Collect::default());
        // decisions are written to the profile, so each test gets its own (small, left to the temp cleaner)
        let dir = tempfile::tempdir().unwrap().keep();
        (Shared::new(&dir, reg.clone(), sink.clone()), sink, reg)
    }

    fn answer_of(id: &str, rq: &str, a: AnswerArgs) -> Answer {
        Answer { id: id.into(), request_id: rq.into(), answer: a }
    }

    #[test]
    fn a_message_of_a_page_ends_the_waits_for_that_page_alone() {
        let (s, _, reg) = shared();
        reg.insert("wv_2", entry("a", "v")).unwrap();
        let ask = |page: &str| {
            let (tx, rx) = tokio::sync::oneshot::channel();
            let slot: Slot = Arc::new(std::sync::Mutex::new(Some(tx)));
            s.waits_for(page, &slot);
            (slot, rx)
        };
        let (_kept, mut stuck) = ask("wv_1");
        let (_other, mut free) = ask("wv_2");
        assert!(!s.dialog_open("wv_1"));
        s.raise("wv_1", PromptKind::Permission, json!({}), Box::new(|_, _| {}));
        assert!(stuck.try_recv().is_err(), "a page goes on while it asks for a permission");
        s.raise("wv_1", PromptKind::Dialog, json!({ "kind": "alert" }), Box::new(|_, _| {}));
        assert!(s.dialog_open("wv_1") && !s.dialog_open("wv_2"));
        let refused = stuck.try_recv().unwrap().unwrap_err();
        assert_eq!(refused.detail.unwrap()["reason"], "dialog_open");
        assert!(free.try_recv().is_err(), "another page still answers");
        s.drop_page("wv_1");
        assert!(!s.dialog_open("wv_1"));
    }

    #[test]
    fn a_raised_prompt_is_announced_and_answered_once() {
        let (s, sink, _) = shared();
        let seen: Rc<Cell<Option<bool>>> = Rc::default();
        let seen2 = seen.clone();
        s.raise(
            "wv_1",
            PromptKind::Dialog,
            json!({"kind": "confirm", "message": "Sure?"}),
            Box::new(move |a, reply| {
                if let AnswerArgs::Dialog { accept, .. } = a {
                    seen2.set(Some(accept));
                }
                let _ = reply.send(Ok(json!({})));
            }),
        );
        let ev = serde_json::to_value(&sink.0.lock().unwrap()[0]).unwrap();
        assert_eq!(ev["event"], "dialog");
        assert_eq!(ev["requestId"], "rq_1");
        assert_eq!(ev["message"], "Sure?");
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        s.answer(answer_of("wv_1", "rq_1", AnswerArgs::Dialog { accept: true, text: None }), tx);
        assert_eq!(seen.get(), Some(true));
        assert_eq!(rx.try_recv().unwrap().unwrap(), json!({}));
        // a second answer finds nothing
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        s.answer(answer_of("wv_1", "rq_1", AnswerArgs::Dialog { accept: true, text: None }), tx);
        assert_eq!(err::contract_code(&rx.try_recv().unwrap().unwrap_err()), "not_found");
    }

    #[test]
    fn answers_must_match_the_page_and_the_kind() {
        let (s, _, _) = shared();
        s.raise("wv_1", PromptKind::Permission, json!({"permission": "camera", "origin": "https://a.test"}), Box::new(|_, r| {
            let _ = r.send(Ok(json!({})));
        }));
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        s.answer(answer_of("wv_1", "rq_1", AnswerArgs::Dialog { accept: true, text: None }), tx);
        assert_eq!(err::contract_code(&rx.try_recv().unwrap().unwrap_err()), "bad_args");
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        s.answer(answer_of("wv_2", "rq_1", AnswerArgs::Permission { allow: true, remember: false }), tx);
        assert_eq!(err::contract_code(&rx.try_recv().unwrap().unwrap_err()), "not_found");
        assert!(s.has_prompts(), "wrong answers leave the prompt waiting");
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        s.answer(answer_of("wv_1", "rq_1", AnswerArgs::Permission { allow: false, remember: false }), tx);
        assert!(rx.try_recv().unwrap().is_ok());
        assert!(!s.has_prompts());
    }

    #[test]
    fn unanswered_prompts_get_the_safe_answer_when_time_runs_out_or_the_page_closes() {
        let (s, _, _) = shared();
        let got: Rc<RefCell<Vec<AnswerArgs>>> = Rc::default();
        for kind in [PromptKind::Dialog, PromptKind::Permission, PromptKind::Auth, PromptKind::FileChooser] {
            let got = got.clone();
            s.raise("wv_1", kind, json!({}), Box::new(move |a, _| got.borrow_mut().push(a)));
        }
        let later = Instant::now() + std::time::Duration::from_secs(61);
        s.expire(later);
        assert_eq!(got.borrow().len(), 2, "dialogs and permissions time out after 60 s, logins and files after 120 s");
        assert!(s.next_deadline().is_some());
        s.drop_page("wv_1");
        assert_eq!(
            *got.borrow(),
            vec![
                AnswerArgs::Dialog { accept: false, text: None },
                AnswerArgs::Permission { allow: false, remember: false },
                AnswerArgs::Auth { creds: None },
                AnswerArgs::FileChooser { pick: false },
            ]
        );
        assert!(!s.has_prompts());
        // a closed page gets the safe answer at once and no event
        let n = Rc::new(Cell::new(0));
        let n2 = n.clone();
        s.raise("wv_9", PromptKind::Auth, json!({}), Box::new(move |a, _| {
            assert_eq!(a, AnswerArgs::Auth { creds: None });
            n2.set(n2.get() + 1);
        }));
        assert_eq!(n.get(), 1);
    }

    #[test]
    fn peek_requires_a_visible_browser_page_a_web_link_and_the_nonce() {
        let (s, sink, reg) = shared();
        reg.insert("web", entry("dev.mini.browser", "v")).unwrap();
        let mut agent = entry("dev.mini.browser", "agent");
        agent.store = Store::Agent;
        reg.insert("agent", agent).unwrap();
        let link = |url: &str| json!({"n":"secret", "b":[{"k":"peekLink", "url":url}]}).to_string();
        let valid = link("https://shop.test/item");
        s.hook("web", &valid, "wrong");
        s.hook("wv_1", &valid, "secret");
        s.hook("agent", &valid, "secret");
        for url in ["javascript:void(0)", "file:///test", "about:blank", "https://"] {
            s.hook("web", &link(url), "secret");
        }
        reg.set_visible("web", false);
        s.hook("web", &valid, "secret");
        reg.set_visible("web", true);
        assert!(!s.hook("web", &valid, "secret"));
        s.hook("web", r#"{"n":"secret","b":[{"k":"peekDismiss"}]}"#, "secret");
        let events: Vec<_> = sink.0.lock().unwrap().iter().map(|e| serde_json::to_value(e).unwrap()).collect();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0]["event"], "peekLink");
        assert_eq!(events[0]["id"], "web");
        assert_eq!(events[0]["url"], "https://shop.test/item");
        assert_eq!(events[1]["event"], "peekDismiss");
    }

    #[test]
    fn a_link_pressed_for_a_tab_opens_one_behind_the_page_or_in_front() {
        let (s, sink, reg) = shared();
        reg.insert("web", entry("dev.mini.browser", "v")).unwrap();
        let mut agent = entry("dev.mini.browser", "agent");
        agent.store = Store::Agent;
        reg.insert("agent", agent).unwrap();
        let press = |url: &str, front: bool| json!({"n":"secret", "b":[{"k":"openTab", "url":url, "front":front}]}).to_string();
        s.hook("web", &press("https://shop.test/item", false), "wrong");
        s.hook("agent", &press("https://shop.test/item", false), "secret");
        s.hook("web", &press("file:///test", false), "secret");
        s.hook("web", &press("https://shop.test/item", false), "secret");
        s.hook("web", &press("https://shop.test/item", true), "secret");
        let events: Vec<_> = sink.0.lock().unwrap().iter().map(|e| serde_json::to_value(e).unwrap()).collect();
        assert_eq!(events.len(), 2);
        assert_eq!((&events[0]["event"], &events[0]["url"], &events[0]["behind"]), (&json!("newWindow"), &json!("https://shop.test/item"), &json!(true)));
        assert_eq!((&events[1]["event"], events[1].get("behind")), (&json!("newWindow"), None));
    }

    #[test]
    fn a_shell_key_goes_to_the_shell_of_a_visible_browser_pages_window_and_never_to_the_app() {
        let (mut s, sink, reg) = shared();
        Rc::get_mut(&mut s).unwrap().forward_shell_keys = true;
        let mut web = entry("dev.mini.browser", "v");
        web.window = "win_2".into();
        reg.insert("web", web).unwrap();
        let mut agent = entry("dev.mini.browser", "agent");
        agent.store = Store::Agent;
        reg.insert("agent", agent).unwrap();
        let key = r#"{"n":"secret","b":[{"k":"shellKey","combo":"Mod+K"}]}"#;
        let press = Some(ShellKeyPress { window: "win_2".into(), combo: "Mod+K" });
        assert_eq!(s.hook_outcome("web", key, "secret"), HookOutcome { pressed: false, shell_key: press, shell_call: None });
        assert_eq!(s.hook_outcome("web", key, "wrong"), HookOutcome::default(), "needs the nonce");
        assert_eq!(s.hook_outcome("web", r#"{"n":"secret","b":[{"k":"shellKey","combo":"Mod+W"}]}"#, "secret"), HookOutcome::default());
        assert_eq!(s.hook_outcome("wv_1", key, "secret"), HookOutcome::default(), "only the Browser's pages");
        assert_eq!(s.hook_outcome("agent", key, "secret"), HookOutcome::default(), "never the agent's");
        reg.set_visible("web", false);
        assert_eq!(s.hook_outcome("web", key, "secret"), HookOutcome::default(), "only a page the person sees");
        reg.set_visible("web", true);
        Rc::get_mut(&mut s).unwrap().forward_shell_keys = false;
        assert_eq!(s.hook_outcome("web", key, "secret"), HookOutcome::default(), "the macOS menu has these keys");
        assert!(sink.0.lock().unwrap().is_empty(), "the app hears nothing of it");
    }

    #[test]
    fn a_recent_tabs_step_and_a_run_key_go_to_the_shell_of_a_visible_browser_pages_window_on_every_platform() {
        let (mut s, sink, reg) = shared();
        // The macOS menu has no key for either, so the switch that mutes shell keys there does not mute these.
        Rc::get_mut(&mut s).unwrap().forward_shell_keys = false;
        let mut web = entry("dev.mini.browser", "v");
        web.window = "win_2".into();
        reg.insert("web", web).unwrap();
        let mut agent = entry("dev.mini.browser", "agent");
        agent.store = Store::Agent;
        reg.insert("agent", agent).unwrap();
        let run = crate::autostate::PAGE_RUN_KEYS[2];
        let steps = r#"{"n":"secret","b":[{"k":"recentTabs","act":"next"}]}"#;
        let jump = format!(r#"{{"n":"secret","b":[{{"k":"shellRun","key":"{run}"}}]}}"#);
        let call = |script: String| HookOutcome { shell_call: Some(ShellCall { window: "win_2".into(), script }), ..Default::default() };
        assert_eq!(s.hook_outcome("web", steps, "secret"), call(crate::scripts::recent_tabs_script("next")));
        assert_eq!(s.hook_outcome("web", &jump, "secret"), call(crate::scripts::shell_run_script(run)));
        assert_eq!(s.hook_outcome("web", steps, "wrong"), HookOutcome::default(), "needs the nonce");
        assert_eq!(s.hook_outcome("wv_1", steps, "secret"), HookOutcome::default(), "only the Browser's pages");
        assert_eq!(s.hook_outcome("agent", steps, "secret"), HookOutcome::default(), "never the agent's");
        assert_eq!(s.hook_outcome("agent", &jump, "secret"), HookOutcome::default(), "never the agent's");
        reg.set_visible("web", false);
        assert_eq!(s.hook_outcome("web", steps, "secret"), HookOutcome::default(), "only a page the person sees");
        assert!(sink.0.lock().unwrap().is_empty(), "the app hears nothing of it");
    }

    #[test]
    fn a_stuck_pages_key_goes_to_the_shell_of_its_window_only_for_a_page_the_person_sees() {
        let (mut s, _, reg) = shared();
        Rc::get_mut(&mut s).unwrap().forward_shell_keys = true;
        let mut web = entry("dev.mini.browser", "v");
        web.window = "win_2".into();
        reg.insert("web", web).unwrap();
        let mut agent = entry("dev.mini.browser", "agent");
        agent.store = Store::Agent;
        reg.insert("agent", agent).unwrap();
        let close = Some(ShellCall { window: "win_2".into(), script: crate::scripts::browser_key_script("closeTab") });
        assert_eq!(s.stuck_page_key("web", "closeTab"), close);
        assert_eq!(s.stuck_page_key("wv_1", "closeTab"), None, "only the Browser's pages");
        assert_eq!(s.stuck_page_key("agent", "closeTab"), None, "never the agent's");
        assert_eq!(s.stuck_page_key("gone", "closeTab"), None);
        reg.set_visible("web", false);
        assert_eq!(s.stuck_page_key("web", "closeTab"), None);
    }

    #[test]
    fn a_browser_key_goes_to_the_shell_of_a_visible_browser_pages_window_where_no_menu_has_it() {
        let (mut s, _, reg) = shared();
        Rc::get_mut(&mut s).unwrap().forward_shell_keys = true;
        let mut web = entry("dev.mini.browser", "v");
        web.window = "win_2".into();
        reg.insert("web", web).unwrap();
        let mut agent = entry("dev.mini.browser", "agent");
        agent.store = Store::Agent;
        reg.insert("agent", agent).unwrap();
        let find = r#"{"n":"secret","b":[{"k":"browserKey","key":"find"}]}"#;
        let call = HookOutcome { shell_call: Some(ShellCall { window: "win_2".into(), script: crate::scripts::browser_key_script("find") }), ..Default::default() };
        assert_eq!(s.hook_outcome("web", find, "secret"), call);
        assert_eq!(s.hook_outcome("web", find, "wrong"), HookOutcome::default(), "needs the nonce");
        assert_eq!(s.hook_outcome("wv_1", find, "secret"), HookOutcome::default(), "only the Browser's pages");
        assert_eq!(s.hook_outcome("agent", find, "secret"), HookOutcome::default(), "never the agent's");
        reg.set_visible("web", false);
        assert_eq!(s.hook_outcome("web", find, "secret"), HookOutcome::default(), "only a page the person sees");
        reg.set_visible("web", true);
        Rc::get_mut(&mut s).unwrap().forward_shell_keys = false;
        assert_eq!(s.hook_outcome("web", find, "secret"), HookOutcome::default(), "the macOS menu has it");
    }

    #[test]
    fn a_moved_run_key_goes_to_the_shell_only_by_a_name_that_pages_window_was_told() {
        let (s, _, reg) = shared();
        let mut web = entry("dev.mini.browser", "v");
        web.window = "win_2".into();
        reg.insert("web", web).unwrap();
        let mut agent = entry("dev.mini.browser", "agent");
        agent.window = "win_2".into();
        agent.store = Store::Agent;
        reg.insert("agent", agent).unwrap();
        let key = PageKey { key: "Mod+Alt+Y".into(), code: "KeyY".into(), ctrl: true, alt: true, shift: false, meta: false };
        let press = |name: &str| format!(r#"{{"n":"secret","b":[{{"k":"shellChord","key":"{name}"}}]}}"#);
        assert_eq!(s.hook_outcome("web", &press("Mod+Alt+Y"), "secret"), HookOutcome::default(), "no shell told it yet");
        assert!(s.set_page_keys("main", vec![key.clone()]));
        assert_eq!(s.hook_outcome("web", &press("Mod+Alt+Y"), "secret"), HookOutcome::default(), "another window's shell did");
        assert!(s.set_page_keys("win_2", vec![key.clone()]));
        assert!(!s.set_page_keys("win_2", vec![key]), "the same keys are no news");
        let call = HookOutcome { shell_call: Some(ShellCall { window: "win_2".into(), script: crate::scripts::shell_run_script("Mod+Alt+Y") }), ..Default::default() };
        assert_eq!(s.hook_outcome("web", &press("Mod+Alt+Y"), "secret"), call);
        assert_eq!(s.hook_outcome("web", &press("Mod+Alt+Y"), "wrong"), HookOutcome::default(), "needs the nonce");
        assert_eq!(s.hook_outcome("web", &press("Mod+Alt+U"), "secret"), HookOutcome::default(), "a name nobody told");
        assert_eq!(s.hook_outcome("agent", &press("Mod+Alt+Y"), "secret"), HookOutcome::default(), "never the agent's");
        reg.set_visible("web", false);
        assert_eq!(s.hook_outcome("web", &press("Mod+Alt+Y"), "secret"), HookOutcome::default(), "only a page the person sees");
        assert!(s.set_page_keys("win_2", vec![]), "moved back to its default");
    }

    #[test]
    fn hook_messages_fill_the_logs_and_error_events_are_rate_limited() {
        let (s, sink, reg) = shared();
        let msg = |t: &str| format!(r#"{{"n":"N","b":[{{"k":"c","l":"error","t":"{t}","ts":1}}]}}"#);
        s.hook("wv_1", &msg("one"), "N");
        s.hook("wv_1", &msg("two"), "N");
        s.hook("wv_1", &msg("forged"), "wrong nonce");
        let events: Vec<_> = sink.0.lock().unwrap().iter().map(|e| serde_json::to_value(e).unwrap()).collect();
        assert_eq!(events.len(), 1, "one error event a second");
        assert_eq!(events[0]["event"], "console");
        assert_eq!(events[0]["seq"], 1);
        assert_eq!(events[0]["level"], "error");
        let c = reg.with_logs("wv_1", |l| l.console_result(None, &[], 10)).unwrap();
        assert_eq!(c["entries"].as_array().unwrap().len(), 2, "both entries are kept");
    }

    #[test]
    fn dom_notices_become_events_only_for_a_watched_page() {
        let (s, sink, reg) = shared();
        let msg = r#"{"n":"N","b":[{"k":"d","ts":1}]}"#;
        let count = || sink.0.lock().unwrap().iter().filter(|e| serde_json::to_value(e).unwrap()["event"] == "domChanged").count();
        s.hook("wv_1", msg, "N");
        assert_eq!(count(), 0, "nobody is waiting on this page");
        reg.with_logs("wv_1", |l| l.watch(Some(std::time::Duration::from_secs(5)), Instant::now()));
        s.hook("wv_1", msg, "wrong nonce");
        assert_eq!(count(), 0, "a forged notice is dropped");
        s.hook("wv_1", msg, "N");
        s.hook("wv_1", msg, "N");
        assert_eq!(count(), 1, "one event, then the gap holds");
        assert!(!s.hook("wv_1", msg, "N"), "a notice is not a press");
    }

    #[test]
    fn remembered_permissions_are_per_store_and_origin() {
        let (s, _, _) = shared();
        assert_eq!(s.remembered("wv_1", "https://a.test/x", "camera"), None);
        s.remember("wv_1", "https://a.test/x", &["camera", "microphone"], true);
        assert_eq!(s.remembered("wv_1", "https://A.test:443/", "camera"), Some(true));
        assert_eq!(s.remembered("wv_1", "https://b.test/", "camera"), None);
        assert_eq!(s.remembered("wv_1", "https://a.test/", "geolocation"), None);
        assert_eq!(s.policy(Store::Personal), CookiePolicy::Block);
        s.set_policy(Store::Personal, CookiePolicy::Allow);
        assert_eq!(s.policy(Store::Personal), CookiePolicy::Allow);
        assert_eq!(s.policy(Store::Agent), CookiePolicy::Block);
    }
}
