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
    /// Sign-ins made for an address this server had before (`mcp.json` was changed by hand while the Vault was locked). Their keys
    /// are sent nowhere and are taken back at the next chance.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    left: Vec<SignedIn>,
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
    /// How long before its end a key is renewed: a minute, or less for one that lasts minutes.
    #[serde(default)]
    early: i64,
    at: i64,
    /// The service is on the person's own network.
    #[serde(default)]
    own: bool,
    /// Another sign-in was begun with this registration and has not ended well. The service may have forgotten it, which shows
    /// only on its own page, so the next one starts from a new registration.
    #[serde(default)]
    tried: bool,
}
impl SignedIn {
    fn due(&self) -> bool {
        self.ends.is_some_and(|e| e - self.early <= now_ms())
    }
    fn lasts(&mut self, seconds: Option<u64>) {
        let ms = seconds.map(|s| s as i64 * 1000);
        self.ends = ms.map(|m| now_ms() + m);
        self.early = ms.map_or(0, |m| EARLY_MS.min(m / 4));
    }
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
    /// It greets anybody, and turned Mini away when a tool was used: a connection that works says nothing about the sign-in.
    #[serde(default)]
    at_use: bool,
}

/// Mini as the person registered it on the service's own page.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct ByHand {
    issuer: String,
    id: String,
    /// The Vault item with its secret, if the service gave one.
    secret: Option<String>,
    /// The last sign-in with it worked. Otherwise the person is asked again: a mistyped ID shows only on the service's own page.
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
    /// Which sign-in it is of.
    pub item: String,
}

/// A sign-in that was taken away here and may still be told to the service.
pub struct Taken {
    was: SignedIn,
    keys: Stored,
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
    /// Held while a server's keys are exchanged for new ones.
    turns: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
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
        match self.read(state, name) {
            Some(k) if k.url == url => k,
            other => Kept { url: url.to_string(), left: other.map(|k| k.left.into_iter().chain(k.signed_in).collect()).unwrap_or_default(), ..Default::default() },
        }
    }

    fn change(&self, state: &HostState, name: &str, url: &str, f: impl FnOnce(&mut Kept)) -> MiniResult<()> {
        let mut k = self.at(state, name, url);
        f(&mut k);
        self.write(state, name, Some(k))
    }

    fn write(&self, state: &HostState, name: &str, kept: Option<Kept>) -> MiniResult<()> {
        let mut g = self.kept.lock().unwrap();
        let key = format!("signin/{name}");
        let kept = kept.filter(|k| k.signed_in.is_some() || k.needs.is_some() || k.by_hand.is_some() || !k.left.is_empty());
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
                json!({ "state": "in", "host": host_of(&s.issuer), "scopes": s.scopes, "at": s.at, "more": more, "wants": n.is_some_and(|n| n.more) })
            }
            (_, Some(n)) => json!({ "state": "needed", "ended": n.ended }),
            _ => Value::Null,
        }
    }

    /// Whether the server lets Mini do nothing until the person signs in.
    pub fn waits(&self, state: &HostState, name: &str, url: &str) -> bool {
        self.at(state, name, url).needs.is_some_and(|n| !n.more)
    }

    /// The sign-in whose keys are sent now.
    fn live(k: &Kept) -> Option<&str> {
        k.signed_in.as_ref().filter(|_| !k.needs.as_ref().is_some_and(|n| n.ended)).map(|s| s.item.as_str())
    }

    /// The server turned Mini away: remember what it said. `with`: the sign-in it refused, if one was sent. False when there is
    /// another sign-in by now, which this says nothing about.
    pub fn turned_away(&self, state: &HostState, name: &str, url: &str, with: Option<&str>, at_use: bool, said: &Challenge) -> bool {
        let mut k = self.at(state, name, url);
        if Self::live(&k) != with {
            return false;
        }
        k.needs = Some(Needs { metadata: said.metadata.clone(), scopes: said.scopes.clone(), ended: k.signed_in.is_some(), more: false, at_use });
        let _ = self.write(state, name, Some(k));
        state.emit(Event::new("mcp.changed", json!({ "server": name })));
        true
    }

    /// A tool wants access the sign-in does not give.
    pub fn wants_more(&self, state: &HostState, name: &str, url: &str, said: &Challenge) {
        let mut k = self.at(state, name, url);
        let before = k.needs.as_ref().filter(|n| n.more).map(|n| n.scopes.clone()).unwrap_or_default();
        k.needs = Some(Needs { metadata: said.metadata.clone(), scopes: rules::both(&before, &said.scopes), ended: false, more: true, at_use: true });
        let _ = self.write(state, name, Some(k));
        state.emit(Event::new("mcp.changed", json!({ "server": name })));
    }

    /// The server took Mini in, with this sign-in or with none. False: that sign-in is not the one there is now, or it says nothing
    /// about the one that is needed.
    pub fn works(&self, state: &HostState, name: &str, url: &str, with: Option<&str>) -> bool {
        let mut k = self.at(state, name, url);
        let open = k.needs.as_ref().is_some_and(|n| !n.more);
        if Self::live(&k) != with || (open && with.is_none() && k.needs.as_ref().is_some_and(|n| n.at_use || n.ended)) {
            return false;
        }
        if open {
            k.needs = None;
            let _ = self.write(state, name, Some(k));
        }
        true
    }

    pub fn has(&self, state: &HostState, name: &str, url: &str) -> bool {
        Self::live(&self.at(state, name, url)).is_some()
    }

    /// The server refused the key before its time: the next one asked for is a new one.
    pub fn spent(&self, state: &HostState, name: &str, url: &str, with: &str) {
        let mut k = self.at(state, name, url);
        if let Some(s) = k.signed_in.as_mut().filter(|s| s.item == with) {
            s.ends = Some(0);
            let _ = self.write(state, name, Some(k));
        }
    }

    fn held(&self, state: &HostState, name: &str, url: &str) -> MiniResult<Option<(SignedIn, Stored)>> {
        let k = self.at(state, name, url);
        let Some(s) = k.signed_in.clone().filter(|_| Self::live(&k).is_some()) else { return Ok(None) };
        match stored(state, &s.item) {
            Ok(keys) => Ok(Some((s, keys))),
            // Taken out of the Vault: the same as signed out.
            Err(e) if e.code == ErrorCode::NotFound => {
                self.turned_away(state, name, url, Some(&s.item), false, &Challenge::default());
                Ok(None)
            }
            Err(e) => Err(as_locked(e)),
        }
    }

    /// The key to send to this server, renewed when it is about to end. None: there is no sign-in.
    pub async fn token(&self, state: &S, name: &str, url: &str) -> MiniResult<Option<Token>> {
        let Some((s, keys)) = self.held(state, name, url)? else { return Ok(None) };
        if !s.due() {
            return Ok(Some(token_of(&s, keys.access, false)));
        }
        // On its own: a renewal key works once, so whoever asked may go away and the answer is still kept.
        let (state, name, url) = (state.clone(), name.to_string(), url.to_string());
        tokio::spawn(async move { state.mcp.sign_ins.renew(&state, &name, &url).await }).await.map_err(|e| MiniError::internal(e.to_string()))?
    }

    fn turn(&self, name: &str) -> Arc<tokio::sync::Mutex<()>> {
        self.turns.lock().unwrap().entry(name.to_string()).or_default().clone()
    }

    async fn renew(&self, state: &S, name: &str, url: &str) -> MiniResult<Option<Token>> {
        let turn = self.turn(name);
        let _turn = turn.lock().await;
        let Some((mut s, keys)) = self.held(state, name, url)? else { return Ok(None) };
        if !s.due() {
            return Ok(Some(token_of(&s, keys.access, true)));
        }
        let ended = |s: &SignedIn| {
            self.turned_away(state, name, url, Some(&s.item), false, &Challenge::default());
            Ok(None)
        };
        let Some(refresh) = keys.refresh.clone() else { return ended(&s) };
        let client = Client { id: s.client.clone(), secret: keys.client_secret.clone(), basic: s.basic };
        let mut form = vec![("grant_type", "refresh_token"), ("refresh_token", refresh.as_str()), ("resource", s.resource.as_str())];
        let header = client.sign(&mut form);
        let (status, v) = ask(s.own, Some((rules::form(&form), "application/x-www-form-urlencoded")), &s.token, header).await?;
        if status != 200 || v["error"].is_string() {
            // Only a plain no ends the sign-in: a service that is down says nothing about it. Some say no with a 200.
            return match v["error"].as_str().filter(|_| matches!(status, 200 | 400 | 401 | 403)) {
                Some("invalid_grant" | "bad_refresh_token") => ended(&s),
                Some("invalid_client" | "unauthorized_client") => {
                    self.unknown(state, name, url)?;
                    ended(&s)
                }
                _ => Err(refused("sign_in_down", "Its sign-in service did not answer properly. Try again in a moment.")),
            };
        }
        let new = rules::keys(&v)?;
        let keys = Stored { access: new.access.clone(), refresh: new.refresh.or(keys.refresh), client_secret: keys.client_secret, earlier: keys.earlier };
        // Signed out while the service was asked: what it gave is not kept.
        if Self::live(&self.at(state, name, url)) != Some(s.item.as_str()) {
            tokio::spawn(tell(vec![Taken { was: s, keys }]));
            return Ok(None);
        }
        state.vault()?.update(&s.item, json!({ "token": serde_json::to_string(&keys).unwrap_or_default() })).map_err(as_locked)?;
        s.lasts(new.expires_in);
        if let Some(got) = new.scopes {
            s.scopes = got;
        }
        self.change(state, name, url, |k| {
            if let Some(n) = k.signed_in.as_mut().filter(|n| n.item == s.item) {
                (n.ends, n.early, n.scopes) = (s.ends, s.early, s.scopes.clone());
            }
        })?;
        Ok(Some(token_of(&s, new.access, true)))
    }

    /// The service no longer takes what Mini says it is: the next sign-in starts from there.
    fn unknown(&self, state: &HostState, name: &str, url: &str) -> MiniResult<()> {
        self.change(state, name, url, |k| {
            if let Some(s) = &mut k.signed_in {
                s.tried = true;
            }
            if let Some(h) = &mut k.by_hand {
                h.works = false;
            }
        })
    }

    // ---- the person signs in

    /// Find out how `name` is signed in to, open the door for the answer, and say what the person is about to agree to.
    pub async fn begin(self: &SignIns, state: &S, name: &str, url: &str, address: &str, asked: Challenge, body: &Value) -> MiniResult<Value> {
        vault_open(state)?;
        let server = Url::parse(address).map_err(|_| MiniError::invalid("The address cannot be read."))?;
        if server.scheme() != "https" && !rules::is_this_computer(server.host_str().unwrap_or_default()) {
            return Err(refused("sign_in_address", "Its address is not encrypted (http), so Mini does not sign in there. Use its https address."));
        }
        let kept = self.at(state, name, url);
        let own = own_network(address).await;
        // What it says now goes before what it said then, unless it was a tool that asked for more.
        let wants = kept.needs.as_ref().is_some_and(|n| n.more);
        let said = match kept.needs {
            Some(n) if n.more || !asked.bearer => Challenge { bearer: true, metadata: asked.metadata.or(n.metadata), scopes: rules::both(&n.scopes, &asked.scopes), error: None },
            _ => asked,
        };
        let (resource, service) = discover(&server, own, &said).await?;
        // One at a time: the door of the one before is shut first, so this one can stand there.
        if let Some(old) = self.flows.lock().unwrap().remove(name) {
            old.end(Step::Failed(refused("sign_in_replaced", "Another sign-in was started.")));
        }
        let before = kept.signed_in.clone().filter(|s| s.issuer == service.issuer);
        // The door it knows Mini by, if there was a sign-in: another one would have to be made known first.
        let known = before.as_ref().and_then(|b| Url::parse(&b.back).ok()).and_then(|u| u.port());
        let (listener, second) = door(known.unwrap_or(DOOR)).await?;
        let port = listener.local_addr().map_err(|e| MiniError::internal(e.to_string()))?.port();
        let mut back = format!("http://127.0.0.1:{port}/callback");

        let mut by_hand = kept.by_hand.clone().filter(|h| h.issuer == service.issuer);
        let client_needed = |id: Option<&str>| MiniError::new(ErrorCode::Conflict, "This service has to know Mini before you can sign in. Add Mini on its page for apps, then type the ID it gives you.")
            .with_detail(json!({ "reason": "client_needed", "back": format!("http://127.0.0.1:{DOOR}/callback"), "host": host_of(&service.issuer), "id": id }));
        let typed = body["clientId"].as_str().map(str::trim).filter(|s| !s.is_empty());
        if let Some(id) = typed {
            // Typed for the service that was on the screen, and for no other one the server may name since.
            if body["for"].as_str() != Some(host_of(&service.issuer).as_str()) {
                return Err(client_needed(None));
            }
            if id.len() > 2000 || id.chars().any(char::is_control) {
                return Err(MiniError::invalid("That app ID cannot be read."));
            }
            let was = by_hand.take().filter(|h| h.id == id).and_then(|h| h.secret);
            let secret = match body["clientSecret"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                Some(s) => state.vault()?.create(json!({ "kind": "api_key", "provider": name, "name": format!("{name}: app secret"), "key": s })).map_err(as_locked)?["id"].as_str().map(String::from),
                None => was,
            };
            let old = kept.by_hand.as_ref().and_then(|h| h.secret.clone()).filter(|o| Some(o) != secret.as_ref());
            by_hand = Some(ByHand { issuer: service.issuer.clone(), id: id.to_string(), secret, works: false });
            self.change(state, name, url, |k| k.by_hand = by_hand.clone())?;
            if let Some(old) = old {
                let _ = state.vault()?.delete(&old);
            }
        }
        let missing = |e: &MiniError| e.code == ErrorCode::NotFound;
        let again = before.as_ref().filter(|b| !b.tried && (b.back == back || (second.is_some() && b.back == format!("http://localhost:{port}/callback"))));
        // Its keys can be gone from the Vault, and the secret of the registration with them: then a new one is made.
        let again = match again.map(|b| Ok::<_, MiniError>((b, stored(state, &b.item)?.client_secret))).transpose() {
            Err(e) if missing(&e) => None,
            r => r.map_err(as_locked)?,
        };
        let client = if let Some(h) = by_hand.as_ref().filter(|h| h.works || typed.is_some()) {
            if port != DOOR {
                return Err(MiniError::new(ErrorCode::Conflict, format!("Something else uses the address this service sends you back to (port {DOOR}): another sign-in or another program. Finish or close it, then try again.")).with_detail(json!({ "reason": "door_taken" })));
            }
            let secret = match h.secret.as_ref().map(|id| state.vault()?.secret(id, "key")).transpose() {
                Err(e) if missing(&e) => return Err(client_needed(Some(&h.id))),
                r => r.map_err(as_locked)?,
            };
            Client { id: h.id.clone(), secret, basic: rules::basic_only(&service.auth) }
        } else if let Some((b, secret)) = again {
            back = b.back.clone();
            Client { id: b.client.clone(), secret, basic: b.basic }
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
            return Err(client_needed(by_hand.as_ref().map(|h| h.id.as_str())));
        };

        let given = before.map(|b| b.scopes).unwrap_or_default();
        // A tool wants more and the server does not say what: all it lists.
        let challenged = if wants && said.scopes.iter().all(|s| given.contains(s)) { rules::both(&said.scopes, &resource.scopes) } else { said.scopes };
        let scopes = rules::ask_for(&challenged, &resource.scopes, &given, &service);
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
        if !state.mcp.signs_in_at(state, name, url) {
            return Err(refused("sign_in_replaced", "Its address was changed meanwhile. Start again."));
        }
        // Until it ends well, this is no proof that the service still knows Mini.
        self.unknown(state, name, url)?;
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
        let (st, query) = (state.clone(), u.query().unwrap_or_default().to_string());
        // On its own: the answer works once, so it is used to the end even if the window that gave it closes.
        let took = u.path() == "/callback" && tokio::spawn(async move { answered(&st, &f, &query).await }).await.unwrap_or(false);
        if !took {
            return Err(not_it());
        }
        self.step(name, id)
    }

    /// Trade the code for keys and keep them.
    async fn finish(&self, state: &S, f: &Flow, code: &str) -> MiniResult<()> {
        // The code works once, so there has to be a place for the keys first; and no renewal of the keys before runs beside it.
        vault_open(state)?;
        let turn = self.turn(&f.server);
        let _turn = turn.lock().await;
        let mut form = vec![("grant_type", "authorization_code"), ("code", code), ("redirect_uri", f.back.as_str()), ("code_verifier", f.verifier.as_str()), ("resource", f.resource.as_str())];
        let header = f.client.sign(&mut form);
        let (status, v) = ask(f.own, Some((rules::form(&form), "application/x-www-form-urlencoded")), &f.service.token, header).await?;
        if status != 200 {
            return Err(refused("sign_in_failed", "Its sign-in service did not accept the answer. Try again."));
        }
        let new = rules::keys(&v)?;
        let mut keys = Stored { access: new.access, refresh: new.refresh, client_secret: f.client.secret.clone(), earlier: vec![] };
        let mut was = SignedIn {
            item: String::new(), issuer: f.service.issuer.clone(), token: f.service.token.clone(), revoke: f.service.revoke.clone(), resource: f.resource.clone(),
            client: f.client.id.clone(), basic: f.client.basic, back: f.back.clone(),
            // Left out, it gave what was asked for.
            scopes: new.scopes.clone().unwrap_or_else(|| f.scopes.clone()), ends: None, early: 0, at: now_ms(), own: f.own, tried: false,
        };
        was.lasts(new.expires_in);
        // Stopped or replaced while the service was asked: what it gave is handed back, not kept.
        if self.flow(&f.server, &f.id).is_err() || !state.mcp.signs_in_at(state, &f.server, &f.url) {
            tokio::spawn(tell(vec![Taken { was, keys }]));
            return Err(refused("sign_in_cancelled", "The sign-in was stopped."));
        }
        let old = self.at(state, &f.server, &f.url).signed_in;
        if let Some((before, mut k)) = old.as_ref().and_then(|o| Some((o.clone(), stored(state, &o.item).ok()?))) {
            keys.earlier = std::mem::take(&mut k.earlier);
            keys.earlier.push((before, k));
            let n = keys.earlier.len();
            keys.earlier.drain(..n.saturating_sub(EARLIER_KEPT));
        }
        let vault = state.vault()?;
        let made = match vault.create(json!({ "kind": "portal_token", "portalUrl": f.resource, "name": format!("{}: sign-in", f.server), "token": serde_json::to_string(&keys).unwrap_or_default() })) {
            Ok(m) => m,
            Err(e) => {
                keys.earlier.clear();
                tokio::spawn(tell(vec![Taken { was, keys }]));
                return Err(as_locked(e));
            }
        };
        was.item = made["id"].as_str().ok_or_else(|| MiniError::internal("the Vault gave no id"))?.to_string();
        let mut kept = self.at(state, &f.server, &f.url);
        kept.signed_in = Some(was);
        kept.needs = None;
        if let Some(h) = kept.by_hand.as_mut().filter(|h| h.id == f.client.id) {
            h.works = true;
        }
        self.write(state, &f.server, Some(kept))?;
        if let Some(o) = old {
            let _ = vault.delete(&o.item);
        }
        if let Ok(t) = self.clear(state, &f.server) {
            tokio::spawn(tell(t));
        }
        Ok(())
    }

    // ---- and out again

    /// Take the sign-in away here: the keys leave the Vault. The answer is for telling the service.
    pub fn take(&self, state: &HostState, name: &str) -> MiniResult<Vec<Taken>> {
        self.flows.lock().unwrap().remove(name).inspect(|f| f.end(Step::Failed(refused("sign_in_cancelled", "The sign-in was stopped."))));
        let Some(mut kept) = self.read(state, name) else { return Ok(vec![]) };
        if let Some(was) = kept.signed_in.take() {
            kept.left.push(was);
            kept.needs = Some(Needs { at_use: true, ..Default::default() });
        }
        // Whole or not at all: with the Vault locked the keys cannot be taken out, so nothing changes.
        if !kept.left.is_empty() {
            vault_open(state)?;
        }
        self.write(state, name, Some(kept))?;
        self.clear(state, name)
    }

    /// Take the keys of sign-ins that are over out of the Vault.
    fn clear(&self, state: &HostState, name: &str) -> MiniResult<Vec<Taken>> {
        let mut out = vec![];
        while let Some(mut kept) = self.read(state, name) {
            let Some(was) = kept.left.pop() else { break };
            match stored(state, &was.item) {
                Ok(keys) => {
                    state.vault()?.delete(&was.item).map_err(as_locked)?;
                    out.push(Taken { was, keys });
                }
                Err(e) if e.code == ErrorCode::NotFound => {}
                Err(e) => return Err(as_locked(e)),
            }
            self.write(state, name, Some(kept))?;
        }
        Ok(out)
    }

    /// The server is gone, or has another address: nothing about its sign-in is kept.
    pub fn forget(&self, state: &HostState, name: &str) -> MiniResult<()> {
        if self.read(state, name).is_none() {
            return Ok(());
        }
        let t = self.take(state, name)?;
        if let Ok(rt) = tokio::runtime::Handle::try_current() {
            rt.spawn(tell(t));
        }
        self.write(state, name, None)
    }

    /// `mcp.json` was changed by hand: sign-ins of servers that are gone or live elsewhere now go too. With the Vault locked they
    /// stay, sent nowhere, until there is another chance.
    pub fn keep_only(&self, state: &HostState, there: impl Fn(&str) -> Option<String>) {
        for key in state.store.kv_list(NS, "signin/").unwrap_or_default() {
            let name = key.trim_start_matches("signin/");
            if self.read(state, name).is_some_and(|k| there(name).as_ref() != Some(&k.url)) {
                let _ = self.forget(state, name);
            }
        }
    }
}

fn token_of(s: &SignedIn, value: String, fresh: bool) -> Token {
    Token { value, until: s.ends.map(|e| Instant::now() + Duration::from_millis((e - s.early - now_ms()).max(0) as u64)), fresh, item: s.item.clone() }
}

/// Tell the service that the keys are no longer to work. False: it could not be told.
pub async fn tell(taken: Vec<Taken>) -> bool {
    let mut all = true;
    for t in taken {
        for (was, keys) in t.keys.earlier.iter().chain([&(t.was, t.keys.clone())]) {
            all &= tell_one(was, keys).await;
        }
    }
    all
}

async fn tell_one(was: &SignedIn, keys: &Stored) -> bool {
    let Some(at) = was.revoke.clone() else { return false };
    let client = Client { id: was.client.clone(), secret: keys.client_secret.clone(), basic: was.basic };
    let mut all = true;
    // The lasting key first: most services end the other one with it.
    for (key, kind) in [(keys.refresh.as_deref(), "refresh_token"), (Some(keys.access.as_str()), "access_token")] {
        let Some(key) = key else { continue };
        let mut form = vec![("token", key), ("token_type_hint", kind)];
        let header = client.sign(&mut form);
        let r = ask(was.own, Some((rules::form(&form), "application/x-www-form-urlencoded")), &at, header).await;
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
        // One it names wrongly, or that does not answer, is no reason to stop: the known places come next.
        if ok(&page).is_err() {
            continue;
        }
        let Ok((status, doc)) = ask(own, None, &page, None).await else { continue };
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
        let (status, doc) = match ask(own, None, &page, None).await {
            Ok(r) => r,
            Err(e) => {
                last = e;
                continue;
            }
        };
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
    let mut l = TcpListener::bind(("127.0.0.1", first)).await;
    for _ in 0..5 {
        if l.is_ok() {
            break;
        }
        // A sign-in that just ended may still be shutting it.
        tokio::time::sleep(Duration::from_millis(40)).await;
        l = TcpListener::bind(("127.0.0.1", first)).await;
    }
    let l = match l {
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
