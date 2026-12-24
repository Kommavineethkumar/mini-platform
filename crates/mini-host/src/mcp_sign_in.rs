//! Signing in to an MCP server through its own web page (CONTRACT § 3.10). The person's browser opens the service's page, the
//! answer comes back to an address on this computer that is open for that one sign-in, and the keys go to the Vault: the agent,
//! apps, requests, the activity log and `mcp.json` never hold one. `mcp_oauth.rs` has the rules.
//!
//! What is kept beside the keys (kv `core:mcp`, `signin/<server>`) names the address the sign-in was made for, so keys are never
//! sent anywhere else, and the service that gave them, so they are renewed and taken back only there.
use crate::mcp_oauth::{self as rules, refused, Back, Challenge, Client, Resource, Service};
use crate::state::{HostState, S};
use mini_contract::{now_ms, Actor, ErrorCode, Event, MiniError, MiniResult};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const NS: &str = "core:mcp";
/// The door the answer comes back through, when nothing else has it: a service where Mini is registered by hand needs one address.
const DOOR: u16 = 47_823;
const OPEN_FOR: Duration = Duration::from_secs(10 * 60);
const MAX_ANSWER: u64 = 64 * 1024;
/// A key is renewed this long before it ends.
const EARLY_MS: i64 = 60_000;
/// The page about Mini for services that read one in place of a registration (`tools/site-web/public/oauth/mini.json`).
const DOCUMENT: &str = "https://mini-platform-downloads.web.app/oauth/mini.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Kept {
    /// The server's address as `mcp.json` has it.
    url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    signed_in: Option<SignedIn>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    needs: Option<Needs>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    by_hand: Option<ByHand>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SignedIn {
    /// The Vault item with the keys.
    item: String,
    issuer: String,
    token: String,
    revoke: Option<String>,
    resource: String,
    client: String,
    basic: bool,
    back: String,
    scopes: Vec<String>,
    ends: Option<i64>,
    at: i64,
}

/// The server turned Mini away until the person signs in, or gives it more access.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Needs {
    #[serde(default)]
    metadata: Option<String>,
    #[serde(default)]
    scopes: Vec<String>,
    /// There was a sign-in and it no longer holds.
    #[serde(default)]
    ended: bool,
    /// The sign-in holds; one tool wants more access than it gives.
    #[serde(default)]
    more: bool,
}

/// Mini as the person registered it on the service's own page.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct ByHand {
    issuer: String,
    id: String,
    /// The Vault item with its secret, if the service gave one.
    secret: Option<String>,
    /// A sign-in worked with it. Until then the person is asked again: a mistyped ID shows only on the service's own page.
    #[serde(default)]
    works: bool,
}

/// The keys as the Vault item holds them.
#[derive(Clone, Default, Serialize, Deserialize)]
struct Stored {
    access: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    refresh: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    client_secret: Option<String>,
    /// Keys of earlier sign-ins that this one took over from. They may still work at the service, and taking one back there can end
    /// the new ones with it, so they wait here for the sign-out.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    earlier: Vec<(SignedIn, Stored)>,
}
const EARLIER_KEPT: usize = 8;

pub struct Token {
    pub value: String,
    pub until: Option<Instant>,
    /// Given just now, so asking for another one cannot help.
    pub fresh: bool,
}

/// A sign-in that was taken away here and may still be told to the service.
pub struct Taken {
    was: SignedIn,
    keys: Stored,
    own: bool,
}

#[derive(Clone)]
enum Step {
    Waiting,
    Checking,
    Done,
    Failed(MiniError),
}

struct Flow {
    id: String,
    server: String,
    url: String,
    resource: String,
    service: Service,
    client: Client,
    back: String,
    scopes: Vec<String>,
    state: String,
    verifier: String,
    own: bool,
    step: Mutex<Step>,
    over: tokio::sync::Notify,
}

impl Flow {
    fn end(&self, step: Step) {
        *self.step.lock().unwrap() = step;
        self.over.notify_waiters();
    }
}

#[derive(Default)]
pub struct SignIns {
    kept: Mutex<HashMap<String, Option<Kept>>>,
    flows: Mutex<HashMap<String, Arc<Flow>>>,
}

fn locked() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "Unlock your Vault first. Mini keeps the sign-in there.").with_detail(json!({ "reason": "vault_locked" }))
}

fn vault_open(state: &HostState) -> MiniResult<()> {
    if state.vault()?.status()?["locked"] == true { Err(locked()) } else { Ok(()) }
}

fn as_locked(e: MiniError) -> MiniError {
    if e.code == ErrorCode::Forbidden { locked() } else { e }
}

fn host_of(address: &str) -> String {
    Url::parse(address).ok().and_then(|u| Some(match u.port() { Some(p) => format!("{}:{p}", u.host_str()?), None => u.host_str()?.to_string() })).unwrap_or_default()
}

impl SignIns {
    fn read(&self, state: &HostState, name: &str) -> Option<Kept> {
        let mut g = self.kept.lock().unwrap();
        g.entry(name.to_string())
            .or_insert_with(|| state.store.kv_get(NS, &format!("signin/{name}")).ok().flatten().and_then(|v| serde_json::from_value(v).ok()))
            .clone()
    }

    /// What is kept for this server at this address.
    fn at(&self, state: &HostState, name: &str, url: &str) -> Kept {
        self.read(state, name).filter(|k| k.url == url).unwrap_or_else(|| Kept { url: url.to_string(), ..Default::default() })
    }

    fn write(&self, state: &HostState, name: &str, kept: Option<Kept>) -> MiniResult<()> {
        let mut g = self.kept.lock().unwrap();
        let key = format!("signin/{name}");
        let kept = kept.filter(|k| k.signed_in.is_some() || k.needs.is_some() || k.by_hand.is_some());
        match &kept {
            Some(k) => state.store.kv_set(NS, &key, &serde_json::to_value(k).map_err(|e| MiniError::internal(e.to_string()))?)?,
            None => state.store.kv_delete(NS, &key).map(|_| ())?,
        }
        g.insert(name.to_string(), kept);
        Ok(())
    }

    /// For Settings: whether there is a sign-in, with whom, what it gives, and whether one is needed. Never a key.
    pub fn view(&self, state: &HostState, name: &str, url: &str) -> Value {
        let k = self.at(state, name, url);
        let needs = k.needs.as_ref();
        match (&k.signed_in, needs) {
            (Some(s), n) if !n.is_some_and(|n| n.ended) => {
                let more: Vec<&String> = n.filter(|n| n.more).into_iter().flat_map(|n| &n.scopes).filter(|w| !s.scopes.contains(w)).collect();
                json!({ "state": "in", "host": host_of(&s.issuer), "scopes": s.scopes, "at": s.at, "more": more })
            }
            (_, Some(n)) => json!({ "state": "needed", "ended": n.ended }),
            _ => Value::Null,
        }
    }

    /// Whether the server lets Mini do nothing until the person signs in.
    pub fn waits(&self, state: &HostState, name: &str, url: &str) -> bool {
        self.at(state, name, url).needs.is_some_and(|n| !n.more)
    }

    /// The server turned Mini away: remember what it said.
    pub fn turned_away(&self, state: &HostState, name: &str, url: &str, said: &Challenge) {
        let mut k = self.at(state, name, url);
        k.needs = Some(Needs { metadata: said.metadata.clone(), scopes: said.scopes.clone(), ended: k.signed_in.is_some(), more: false });
        let _ = self.write(state, name, Some(k));
        state.emit(Event::new("mcp.changed", json!({ "server": name })));
    }

    /// A tool wants access the sign-in does not give.
    pub fn wants_more(&self, state: &HostState, name: &str, url: &str, said: &Challenge) {
        let mut k = self.at(state, name, url);
        let before = k.needs.as_ref().filter(|n| n.more).map(|n| n.scopes.clone()).unwrap_or_default();
        k.needs = Some(Needs { metadata: said.metadata.clone(), scopes: rules::both(&before, &said.scopes), ended: false, more: true });
        let _ = self.write(state, name, Some(k));
        state.emit(Event::new("mcp.changed", json!({ "server": name })));
    }

    pub fn works(&self, state: &HostState, name: &str, url: &str) {
        let mut k = self.at(state, name, url);
        if k.needs.as_ref().is_some_and(|n| !n.more) {
            k.needs = None;
            let _ = self.write(state, name, Some(k));
        }
    }

    /// Whether the server has said what a sign-in is for.
    pub fn knows(&self, state: &HostState, name: &str, url: &str) -> bool {
        self.at(state, name, url).needs.is_some_and(|n| n.metadata.is_some() || !n.scopes.is_empty())
    }

    pub fn has(&self, state: &HostState, name: &str, url: &str) -> bool {
        self.at(state, name, url).signed_in.is_some()
    }

    /// The server refused the key before its time: the next one asked for is a new one.
    pub fn spent(&self, state: &HostState, name: &str, url: &str) {
        let mut k = self.at(state, name, url);
        if let Some(s) = &mut k.signed_in {
            s.ends = Some(0);
            let _ = self.write(state, name, Some(k));
        }
    }

    /// The key to send to this server, renewed when it is about to end. None: there is no sign-in. The caller holds the server's
    /// start lock, so a renewal key, which works once, is never sent twice.
    pub async fn token(&self, state: &S, name: &str, url: &str) -> MiniResult<Option<Token>> {
        let kept = self.at(state, name, url);
        let Some(s) = kept.signed_in.clone().filter(|_| !kept.needs.as_ref().is_some_and(|n| n.ended)) else { return Ok(None) };
        let keys = match stored(state, &s.item) {
            Ok(k) => k,
            // Taken out of the Vault: the same as signed out.
            Err(e) if e.code == ErrorCode::NotFound => {
                self.turned_away(state, name, url, &Challenge::default());
                return Ok(None);
            }
            Err(e) => return Err(as_locked(e)),
        };
        let until = |ends: Option<i64>| ends.map(|e| Instant::now() + Duration::from_millis((e - EARLY_MS - now_ms()).max(0) as u64));
        if s.ends.is_none_or(|e| e - EARLY_MS > now_ms()) {
            return Ok(Some(Token { value: keys.access, until: until(s.ends), fresh: false }));
        }
        let ended = || {
            self.turned_away(state, name, url, &Challenge::default());
            Ok(None)
        };
        let Some(refresh) = keys.refresh.clone() else { return ended() };
        let client = Client { id: s.client.clone(), secret: keys.client_secret.clone(), basic: s.basic };
        let mut form = vec![("grant_type", "refresh_token"), ("refresh_token", refresh.as_str()), ("resource", s.resource.as_str())];
        let header = client.sign(&mut form);
        let own = own_network(url).await;
        let (status, v) = ask(own, Some((rules::form(&form), "application/x-www-form-urlencoded")), &s.token, header).await?;
        if status != 200 {
            // Only a plain no ends the sign-in: a service that is down says nothing about it.
            return if (400..=401).contains(&status) && matches!(v["error"].as_str(), Some("invalid_grant" | "invalid_client" | "unauthorized_client")) {
                ended()
            } else {
                Err(refused("sign_in_down", "Its sign-in service did not answer properly. Try again in a moment."))
            };
        }
        let new = rules::keys(&v)?;
        let ends = new.expires_in.map(|l| now_ms() + l as i64 * 1000);
        let keys = Stored { access: new.access.clone(), refresh: new.refresh.or(keys.refresh), client_secret: keys.client_secret, earlier: keys.earlier };
        let mut now = self.at(state, name, url);
        // Signed out while the service was asked: what it gave is not kept.
        if now.signed_in.as_ref().is_none_or(|n| n.item != s.item) {
            tokio::spawn(tell(Taken { was: s, keys, own }));
            return Ok(None);
        }
        state.vault()?.update(&s.item, json!({ "token": serde_json::to_string(&keys).unwrap_or_default() })).map_err(as_locked)?;
        if let Some(n) = &mut now.signed_in {
            n.ends = ends;
            if let Some(got) = new.scopes {
                n.scopes = got;
            }
        }
        self.write(state, name, Some(now))?;
        Ok(Some(Token { value: new.access, until: until(ends), fresh: true }))
    }

    // ---- the person signs in

    /// Find out how `name` is signed in to, open the door for the answer, and say what the person is about to agree to.
    pub async fn begin(self: &SignIns, state: &S, name: &str, url: &str, address: &str, asked: Option<Challenge>, body: &Value) -> MiniResult<Value> {
        vault_open(state)?;
        let server = Url::parse(address).map_err(|_| MiniError::invalid("The address cannot be read."))?;
        if server.scheme() != "https" && !rules::is_this_computer(server.host_str().unwrap_or_default()) {
            return Err(refused("sign_in_address", "Its address is not encrypted (http), so Mini does not sign in there. Use its https address."));
        }
        let mut kept = self.at(state, name, url);
        let own = own_network(address).await;
        let said = match (&kept.needs, asked) {
            (Some(n), None) => Challenge { bearer: true, metadata: n.metadata.clone(), scopes: n.scopes.clone(), error: None },
            (_, asked) => asked.unwrap_or_default(),
        };
        let (resource, service) = discover(&server, own, &said).await?;
        let before = kept.signed_in.clone().filter(|s| s.issuer == service.issuer);
        // The door it knows Mini by, if there was a sign-in: another one would have to be made known first.
        let known = before.as_ref().and_then(|b| Url::parse(&b.back).ok()).and_then(|u| u.port());
        let (listener, second) = door(known.unwrap_or(DOOR)).await?;
        let port = listener.local_addr().map_err(|e| MiniError::internal(e.to_string()))?.port();
        let mut back = format!("http://127.0.0.1:{port}/callback");

        let mut typed = false;
        if let Some(id) = body["clientId"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
            if id.len() > 2000 || id.chars().any(char::is_control) {
                return Err(MiniError::invalid("That app ID cannot be read."));
            }
            let secret = match body["clientSecret"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                Some(s) => state.vault()?.create(json!({ "kind": "api_key", "provider": name, "name": format!("{name}: app secret"), "key": s })).map_err(as_locked)?["id"].as_str().map(String::from),
                None => None,
            };
            if let Some(old) = kept.by_hand.take().and_then(|h| h.secret) {
                let _ = state.vault()?.delete(&old);
            }
            typed = true;
            kept.by_hand = Some(ByHand { issuer: service.issuer.clone(), id: id.to_string(), secret, works: false });
            self.write(state, name, Some(kept.clone()))?;
        }
        let client = if let Some(h) = kept.by_hand.as_ref().filter(|h| h.issuer == service.issuer && (h.works || typed)) {
            if port != DOOR {
                return Err(MiniError::new(ErrorCode::Conflict, format!("Another program uses the address this service sends you back to (port {DOOR}). Close it, then try again.")).with_detail(json!({ "reason": "door_taken" })));
            }
            let secret = h.secret.as_ref().map(|id| state.vault()?.secret(id, "key")).transpose().map_err(as_locked)?;
            Client { id: h.id.clone(), secret, basic: rules::basic_only(&service.auth) }
        } else if let Some(b) = before.as_ref().filter(|b| b.back == back || (second.is_some() && b.back == format!("http://localhost:{port}/callback"))) {
            back = b.back.clone();
            Client { id: b.client.clone(), secret: stored(state, &b.item).map_err(as_locked)?.client_secret, basic: b.basic }
        } else if service.reads_document && document_is_there().await {
            Client { id: DOCUMENT.into(), ..Default::default() }
        } else if let Some(at) = &service.register {
            match register(own, at, &back, &service).await {
                Err(e) if second.is_some() && e.detail.as_ref().is_some_and(|d| d["reason"] == "sign_in_register") => {
                    // Some services know this computer by its name alone.
                    back = format!("http://localhost:{port}/callback");
                    register(own, at, &back, &service).await?
                }
                r => r?,
            }
        } else {
            return Err(MiniError::new(ErrorCode::Conflict, "This service has to know Mini before you can sign in. Add Mini on its page for apps, then type the ID it gives you.")
                .with_detail(json!({ "reason": "client_needed", "back": format!("http://127.0.0.1:{DOOR}/callback"), "host": host_of(&service.issuer) })));
        };

        let given = before.map(|b| b.scopes).unwrap_or_default();
        let scopes = rules::ask_for(&said.scopes, &resource.scopes, &given, &service);
        let (secret_state, verifier) = (rules::random(), rules::random());
        let page = rules::sign_in_page(&service, &client.id, &back, &scopes, &resource.resource, &secret_state, &verifier)?;
        let host = host_of(&service.page);
        let answer = json!({
            "id": rules::random(), "page": page, "host": host, "server": host_of(address), "scopes": scopes,
            // Staying signed in is asked for every time, and services seldom repeat it in what they gave.
            "new": scopes.iter().filter(|s| !given.contains(s) && (given.is_empty() || *s != rules::STAY)).collect::<Vec<_>>(),
            "endsAt": now_ms() + OPEN_FOR.as_millis() as i64,
        });
        let flow = Arc::new(Flow {
            id: answer["id"].as_str().unwrap_or_default().to_string(),
            server: name.to_string(), url: url.to_string(), resource: resource.resource, service, client, back, scopes,
            state: secret_state, verifier, own, step: Mutex::new(Step::Waiting), over: tokio::sync::Notify::new(),
        });
        if let Some(old) = self.flows.lock().unwrap().insert(name.to_string(), flow.clone()) {
            old.end(Step::Failed(refused("sign_in_replaced", "Another sign-in was started.")));
        }
        tokio::spawn(wait_at_door(state.clone(), flow, listener, second));
        Ok(answer)
    }

    fn flow(&self, name: &str, id: &str) -> MiniResult<Arc<Flow>> {
        self.flows.lock().unwrap().get(name).filter(|f| f.id == id).cloned().ok_or_else(|| MiniError::not_found("That sign-in is over. Start again."))
    }

    /// Where a sign-in stands.
    pub fn step(&self, name: &str, id: &str) -> MiniResult<Value> {
        let f = self.flow(name, id)?;
        let step = f.step.lock().unwrap().clone();
        Ok(match step {
            Step::Waiting => json!({ "state": "waiting" }),
            Step::Checking => json!({ "state": "checking" }),
            Step::Done => json!({ "state": "done" }),
            Step::Failed(e) => json!({ "state": "failed", "message": e.message, "reason": e.detail.map(|d| d["reason"].clone()) }),
        })
    }

    pub fn cancel(&self, name: &str, id: &str) -> MiniResult<()> {
        let f = self.flow(name, id)?;
        self.flows.lock().unwrap().remove(name);
        f.end(Step::Failed(refused("sign_in_cancelled", "The sign-in was stopped.")));
        Ok(())
    }

    /// The address the browser ended on, given by hand: the browser may be on another computer than Mini.
    pub async fn returned(&self, state: &S, name: &str, id: &str, address: &str) -> MiniResult<Value> {
        let f = self.flow(name, id)?;
        let not_it = || MiniError::invalid("That is not the address this sign-in ends on. It starts with the one your browser could not open, and has “code=” in it.");
        let u = Url::parse(address.trim()).map_err(|_| not_it())?;
        if u.path() != "/callback" || !answered(state, &f, u.query().unwrap_or_default()).await {
            return Err(not_it());
        }
        self.step(name, id)
    }

    /// Trade the code for keys and keep them.
    async fn finish(&self, state: &S, f: &Flow, code: &str) -> MiniResult<()> {
        let mut form = vec![("grant_type", "authorization_code"), ("code", code), ("redirect_uri", f.back.as_str()), ("code_verifier", f.verifier.as_str()), ("resource", f.resource.as_str())];
        let header = f.client.sign(&mut form);
        let (status, v) = ask(f.own, Some((rules::form(&form), "application/x-www-form-urlencoded")), &f.service.token, header).await?;
        if status != 200 {
            return Err(refused("sign_in_failed", "Its sign-in service did not accept the answer. Try again."));
        }
        let new = rules::keys(&v)?;
        let mut keys = Stored { access: new.access, refresh: new.refresh, client_secret: f.client.secret.clone(), earlier: vec![] };
        let was = |item: String| SignedIn {
            item, issuer: f.service.issuer.clone(), token: f.service.token.clone(), revoke: f.service.revoke.clone(), resource: f.resource.clone(),
            client: f.client.id.clone(), basic: f.client.basic, back: f.back.clone(),
            // Left out, it gave what was asked for.
            scopes: new.scopes.clone().unwrap_or_else(|| f.scopes.clone()), ends: new.expires_in.map(|l| now_ms() + l as i64 * 1000), at: now_ms(),
        };
        // Stopped or replaced while the service was asked: what it gave is handed back, not kept.
        if self.flow(&f.server, &f.id).is_err() {
            tokio::spawn(tell(Taken { was: was(String::new()), keys, own: f.own }));
            return Err(refused("sign_in_cancelled", "The sign-in was stopped."));
        }
        let old = self.read(state, &f.server).and_then(|o| o.signed_in);
        if let Some((was, mut k)) = old.as_ref().and_then(|o| Some((o.clone(), stored(state, &o.item).ok()?))) {
            keys.earlier = std::mem::take(&mut k.earlier);
            keys.earlier.push((was, k));
            let n = keys.earlier.len();
            keys.earlier.drain(..n.saturating_sub(EARLIER_KEPT));
        }
        let vault = state.vault()?;
        let made = vault
            .create(json!({ "kind": "portal_token", "portalUrl": f.resource, "name": format!("{}: sign-in", f.server), "token": serde_json::to_string(&keys).unwrap_or_default() }))
            .map_err(as_locked)?;
        let item = made["id"].as_str().ok_or_else(|| MiniError::internal("the Vault gave no id"))?.to_string();
        let mut kept = self.at(state, &f.server, &f.url);
        kept.signed_in = Some(was(item));
        kept.needs = None;
        if let Some(h) = kept.by_hand.as_mut().filter(|h| h.id == f.client.id) {
            h.works = true;
        }
        self.write(state, &f.server, Some(kept))?;
        if let Some(o) = old {
            let _ = vault.delete(&o.item);
        }
        Ok(())
    }

    // ---- and out again

    /// Take the sign-in away here: the keys leave the Vault. The answer is for telling the service.
    pub fn take(&self, state: &HostState, name: &str) -> MiniResult<Option<Taken>> {
        self.flows.lock().unwrap().remove(name).inspect(|f| f.end(Step::Failed(refused("sign_in_cancelled", "The sign-in was stopped."))));
        let Some(mut kept) = self.read(state, name) else { return Ok(None) };
        let Some(was) = kept.signed_in.take() else { return Ok(None) };
        let keys = match stored(state, &was.item) {
            Ok(k) => Some(k),
            Err(e) if e.code == ErrorCode::NotFound => None,
            Err(e) => return Err(as_locked(e)),
        };
        if keys.is_some() {
            state.vault()?.delete(&was.item).map_err(as_locked)?;
        }
        let own = Url::parse(&was.resource).ok().and_then(|u| u.host_str().map(mini_caps::net::is_local_host)).unwrap_or(false);
        kept.needs = Some(Needs::default());
        self.write(state, name, Some(kept))?;
        Ok(keys.map(|keys| Taken { was, keys, own }))
    }

    /// The server is gone, or has another address: nothing about its sign-in is kept.
    pub fn forget(&self, state: &HostState, name: &str) -> MiniResult<()> {
        if let Some(t) = self.take(state, name)? {
            if let Ok(rt) = tokio::runtime::Handle::try_current() {
                rt.spawn(tell(t));
            }
        }
        self.write(state, name, None)
    }
}

/// Tell the service that the keys are no longer to work. False: it could not be told.
pub async fn tell(t: Taken) -> bool {
    let mut all = true;
    for (was, keys) in t.keys.earlier.iter().chain([&(t.was, t.keys.clone())]) {
        all &= tell_one(t.own, was, keys).await;
    }
    all
}

async fn tell_one(own: bool, was: &SignedIn, keys: &Stored) -> bool {
    let Some(at) = was.revoke.clone() else { return false };
    let client = Client { id: was.client.clone(), secret: keys.client_secret.clone(), basic: was.basic };
    let mut all = true;
    // The lasting key first: most services end the other one with it.
    for (key, kind) in [(keys.refresh.as_deref(), "refresh_token"), (Some(keys.access.as_str()), "access_token")] {
        let Some(key) = key else { continue };
        let mut form = vec![("token", key), ("token_type_hint", kind)];
        let header = client.sign(&mut form);
        let r = ask(own, Some((rules::form(&form), "application/x-www-form-urlencoded")), &at, header).await;
        all &= matches!(r, Ok((200..=299, _)));
    }
    all
}

fn stored(state: &HostState, item: &str) -> MiniResult<Stored> {
    serde_json::from_str(&state.vault()?.secret(item, "token")?).map_err(|_| MiniError::not_found("No such sign-in."))
}

async fn own_network(address: &str) -> bool {
    let Some((host, port)) = Url::parse(address).ok().and_then(|u| Some((u.host_str()?.to_string(), u.port_or_known_default()?))) else { return false };
    tokio::task::spawn_blocking(move || mini_caps::net::leads_home(&host, port)).await.unwrap_or(false)
}

/// One question to an address a service named: its answer as JSON, or null when it is none.
async fn ask(own: bool, send: Option<(String, &'static str)>, address: &str, header: Option<String>) -> MiniResult<(u16, Value)> {
    let address = address.to_string();
    tokio::task::spawn_blocking(move || {
        let a = mini_caps::net::handed_over_agent(own);
        let r = match send {
            Some((body, kind)) => {
                let mut r = a.post(&address).header("Accept", "application/json").header("Content-Type", kind);
                if let Some(h) = &header {
                    r = r.header("Authorization", h);
                }
                r.send(body)
            }
            None => a.get(&address).header("Accept", "application/json").call(),
        };
        let mut r = r.map_err(|_| refused("sign_in_down", "Mini could not reach its sign-in service. Check your connection, then try again."))?;
        let status = r.status().as_u16();
        let text = r.body_mut().with_config().limit(MAX_ANSWER).read_to_string().unwrap_or_default();
        Ok((status, serde_json::from_str(&text).unwrap_or(Value::Null)))
    })
    .await
    .map_err(|e| MiniError::internal(e.to_string()))?
}

/// Who signs people in to this server, and what for.
async fn discover(server: &Url, own: bool, said: &Challenge) -> MiniResult<(Resource, Service)> {
    let here = rules::is_this_computer(server.host_str().unwrap_or_default());
    let ok = |a: &str| rules::usable(a, own, here);
    let mut resource = None;
    let named = said.metadata.iter().cloned();
    for page in named.chain(rules::resource_pages(server)) {
        ok(&page)?;
        let (status, doc) = ask(own, None, &page, None).await?;
        if status == 200 && doc.is_object() {
            resource = Some(rules::resource(&doc, server)?);
            break;
        }
    }
    // A server from before there was such a page signs people in itself.
    let resource = resource.unwrap_or_else(|| Resource { resource: rules::resource_of(server), service: server.origin().ascii_serialization(), scopes: vec![] });
    let issuer = ok(&resource.service)?;
    let mut last = refused("sign_in_unknown", "Mini could not find out how to sign in to it. If it gives you a key, add the key instead.");
    for page in rules::service_pages(&issuer) {
        let (status, doc) = ask(own, None, &page, None).await?;
        if status == 200 && doc.is_object() {
            match rules::service(&doc, &resource.service, &ok) {
                Ok(s) => return Ok((resource, s)),
                Err(e) => last = e,
            }
        }
    }
    Err(last)
}

/// Whether the page about Mini is there and says what it must: a service that reads it would otherwise turn the person away.
async fn document_is_there() -> bool {
    matches!(ask(false, None, DOCUMENT, None).await, Ok((200, d)) if d["client_id"] == DOCUMENT)
}

/// Tell the service about Mini (RFC 7591).
async fn register(own: bool, at: &str, back: &str, service: &Service) -> MiniResult<Client> {
    // A program on somebody's computer can keep no secret of its own, so it takes one only where the service insists.
    let auth = if service.auth.is_empty() || service.auth.iter().any(|m| m == "none") {
        "none"
    } else if rules::basic_only(&service.auth) {
        "client_secret_basic"
    } else {
        "client_secret_post"
    };
    let about = json!({
        "client_name": "Mini", "redirect_uris": [back], "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
        "token_endpoint_auth_method": auth, "application_type": "native",
    });
    let (status, v) = ask(own, Some((about.to_string(), "application/json")), at, None).await?;
    let id = v["client_id"].as_str().filter(|s| !s.is_empty() && s.len() <= 2000);
    let (200..=299, Some(id)) = (status, id) else {
        return Err(refused("sign_in_register", "Its sign-in service did not accept Mini. If it gives you a key, add the key instead."));
    };
    let secret = v["client_secret"].as_str().filter(|s| !s.is_empty()).map(String::from);
    let how = v["token_endpoint_auth_method"].as_str().unwrap_or(auth);
    Ok(Client { id: id.to_string(), basic: how == "client_secret_basic", secret: secret.filter(|_| how != "none") })
}

/// Open the address the answer comes back to, on this computer alone. The second is the same door by its other number, for
/// services that call it `localhost`; none means somebody else may stand there, so that name is not used.
async fn door(first: u16) -> MiniResult<(TcpListener, Option<TcpListener>)> {
    let l = match TcpListener::bind(("127.0.0.1", first)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| MiniError::internal(format!("could not open an address for the answer: {e}")))?,
    };
    let port = l.local_addr().map_err(|e| MiniError::internal(e.to_string()))?.port();
    let second = TcpListener::bind(("::1", port)).await.ok();
    Ok((l, second))
}

async fn wait_at_door(state: S, f: Arc<Flow>, a: TcpListener, b: Option<TcpListener>) {
    let end = tokio::time::sleep(OPEN_FOR);
    tokio::pin!(end);
    loop {
        let over = f.over.notified();
        if matches!(*f.step.lock().unwrap(), Step::Done | Step::Failed(_)) {
            return;
        }
        let second = async { match &b { Some(b) => b.accept().await, None => std::future::pending().await } };
        let got = tokio::select! {
            r = a.accept() => r,
            r = second => r,
            _ = over => return,
            _ = &mut end => return f.end(Step::Failed(refused("sign_in_late", "Nobody signed in within 10 minutes. Start again."))),
        };
        if let Ok((s, _)) = got {
            tokio::spawn(serve(state.clone(), f.clone(), s));
        }
    }
}

/// One visit to the door: the answer, or a browser asking for an icon.
async fn serve(state: S, f: Arc<Flow>, mut s: tokio::net::TcpStream) {
    let mut buf = Vec::new();
    let read = async {
        let mut part = [0u8; 4096];
        while buf.len() < 32 * 1024 && !buf.windows(4).any(|w| w == b"\r\n\r\n") {
            match s.read(&mut part).await {
                Ok(n) if n > 0 => buf.extend_from_slice(&part[..n]),
                _ => break,
            }
        }
    };
    if tokio::time::timeout(Duration::from_secs(10), read).await.is_err() {
        return;
    }
    let text = String::from_utf8_lossy(&buf);
    let mut line = text.lines().next().unwrap_or_default().split(' ');
    let target = if line.next() == Some("GET") { line.next().unwrap_or_default() } else { "" };
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let (status, title, body) = if path != "/callback" || !answered(&state, &f, query).await {
        ("404 Not Found", "Nothing here".to_string(), "This page belongs to a sign-in in Mini. Go back to Mini and start there.".to_string())
    } else {
        let step = f.step.lock().unwrap().clone();
        match step {
            Step::Failed(e) => ("200 OK", format!("Not signed in to {}", f.server), format!("{} You can close this page and go back to Mini.", e.message)),
            _ => ("200 OK", format!("Signed in to {}", f.server), "You can close this page and go back to Mini.".to_string()),
        }
    };
    let page = page(&title, &body);
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n", page.len());
    let _ = s.write_all(head.as_bytes()).await;
    let _ = s.write_all(page.as_bytes()).await;
    let _ = s.shutdown().await;
}

/// Mini's own words only: nothing a page or an address said is in it.
fn page(title: &str, body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><meta name=\"color-scheme\" content=\"light dark\"><title>{title}</title><style>body{{font:16px/1.5 system-ui,sans-serif;display:grid;place-content:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box;text-align:center}}h1{{font-size:22px;margin:0 0 8px}}p{{margin:0;max-width:40ch}}</style><h1>{title}</h1><p>{body}</p></html>"
    )
}

/// Take an answer once. False when it is not an answer to this sign-in.
async fn answered(state: &S, f: &Arc<Flow>, query: &str) -> bool {
    let said = rules::back(query, &f.state, &f.service);
    if said == Back::NotMine {
        return false;
    }
    {
        let mut step = f.step.lock().unwrap();
        if !matches!(*step, Step::Waiting) {
            return true; // a second look at the same page
        }
        *step = Step::Checking;
    }
    let r = match said {
        Back::Code(code) => state.mcp.sign_ins.finish(state, f, &code).await,
        Back::Failed(reason, words) => Err(refused(reason, words)),
        Back::NotMine => return false,
    };
    if r.is_ok() {
        state.mcp.signed_in(state, &f.server);
        let host = host_of(&f.service.issuer);
        state.log(&Actor::User, Some(crate::mcp_client::APP_ID), "mcp.signed_in", None, format!("Signed in to {} through {host}", f.server), "ok", json!({ "server": f.server, "host": host, "scopes": f.scopes }), None, None);
    }
    f.end(match r {
        Ok(()) => Step::Done,
        Err(e) => Step::Failed(e),
    });
    true
}
