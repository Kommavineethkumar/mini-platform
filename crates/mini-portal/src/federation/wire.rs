//! The body of `POST /fed/v1/inbox`: one message for some recipients on the receiving portal.
//!
//! ```json
//! {"v": 1, "origin": "a.example.com", "org": "acme",
//!  "to": ["user:usr_2@b.example.com"],
//!  "conversation": {"id": "a.example.com/cnv_1", "kind": "mail", "title": "Launch"},
//!  "message": {"id": "a.example.com/msg_1", "from": "user:usr_1@a.example.com", "subject": "Launch", "body": "…",
//!              "replyTo": "b.example.com/msg_7", "hops": 0, "at": 1763460000000}}
//! ```
//!
//! On the wire every address and id carries its portal's host. Inside a portal (in the outbox, and once received) this
//! portal's own are bare, or `local/…` for an id, the way a local address never carries a host (§ Foundation): the
//! transport adds this portal's host on the way out ([`Delivery::globalize`]) and the inbox removes it on the way in
//! ([`Delivery::localize`]). A delivery between two orgs of one portal is never translated.

use super::policy::Peer;
use crate::model::{Address, ConversationKind, Host};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub const VERSION: u32 = 1;

/// A conversation or message as the portal that made it names it: `<portal>/<id>`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct FedId {
    pub portal: Peer,
    pub id: String,
}

fn is_id(x: &str) -> bool {
    (1..=128).contains(&x.len()) && x.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-'))
}

impl FedId {
    /// Something made on this portal.
    pub fn local(id: &str) -> FedId {
        FedId { portal: Peer::Local, id: id.to_string() }
    }

    pub fn parse(s: &str) -> Option<FedId> {
        let (portal, id) = s.split_once('/')?;
        is_id(id).then(|| Some(FedId { portal: Peer::parse(portal)?, id: id.to_string() }))?
    }
}

impl std::fmt::Display for FedId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}/{}", self.portal, self.id)
    }
}

impl TryFrom<String> for FedId {
    type Error = String;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        FedId::parse(&s).ok_or_else(|| format!("'{s}' is not <portal>/<id>"))
    }
}

impl From<FedId> for String {
    fn from(f: FedId) -> String {
        f.to_string()
    }
}

impl Serialize for Peer {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for Peer {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Peer::parse(&s).ok_or_else(|| serde::de::Error::custom(format!("'{s}' is not a portal host")))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConversationRef {
    /// Where the conversation started: each portal and org keeps its own copy, found again by this.
    pub id: FedId,
    pub kind: ConversationKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WireMessage {
    /// The sending portal's id: every copy stores a message once under it.
    pub id: FedId,
    pub from: Address,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject: Option<String>,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<FedId>,
    /// The sender's count; the receiver takes the higher of it and its own.
    #[serde(default)]
    pub hops: i64,
    #[serde(default)]
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Delivery {
    pub v: u32,
    /// The sending portal; `local` between two orgs of one portal.
    pub origin: Peer,
    /// The sending org's slug, which the receiving org's policy names (`<origin>/<org>`). Between two orgs of one portal
    /// the receiver goes by the sending org's id, which the outbox row carries, not by this.
    pub org: String,
    /// Who it is for on the receiving portal.
    pub to: Vec<Address>,
    pub conversation: ConversationRef,
    pub message: WireMessage,
}

/// A successful inbox response accounts for each recipient with an acceptance or a refusal.
#[derive(Debug, Serialize, Deserialize)]
pub(super) struct Receipt {
    pub(super) accepted: Vec<Address>,
    pub(super) refused: Vec<RefusedTo>,
}

/// A recipient the delivery could not reach, and why (`code` as in an API error's `detail.code`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RefusedTo {
    pub to: Address,
    pub code: String,
    pub message: String,
}

impl Receipt {
    /// Validate the wire shape and match outcomes to the intended recipients.
    pub(super) fn refusals_for(raw: serde_json::Value, to: &[Address]) -> Option<Vec<RefusedTo>> {
        if !raw.is_object() || !raw.get("refused")?.as_array()?.iter().all(serde_json::Value::is_object) {
            return None;
        }
        let Self { accepted, mut refused } = serde_json::from_value(raw).ok()?;
        let intended: BTreeSet<_> = to.iter().collect();
        let mut remaining = intended.clone();
        refused.retain(|r| intended.contains(&r.to));
        let mut reported = accepted.iter().filter(|a| intended.contains(*a)).chain(refused.iter().map(|r| &r.to));
        if reported.any(|a| !remaining.remove(a)) || !remaining.is_empty() || refused.iter().any(|r| r.code.trim().is_empty()) {
            return None;
        }
        Some(refused)
    }
}

/// `a` as another portal must see it: with `me` when it is on this portal.
pub fn with_host(a: Address, me: &Host) -> Address {
    match a {
        Address::User { id, host: None } => Address::User { id, host: Some(me.clone()) },
        Address::Bot { owner, bot, host: None } => Address::Bot { owner, bot, host: Some(me.clone()) },
        other => other,
    }
}

/// `a` as this portal stores it: bare when it is on `me`.
pub fn strip_host(a: Address, me: Option<&Host>) -> Address {
    match a {
        Address::User { id, host: Some(h) } if Some(&h) == me => Address::User { id, host: None },
        Address::Bot { owner, bot, host: Some(h) } if Some(&h) == me => Address::Bot { owner, bot, host: None },
        other => other,
    }
}

fn id_out(f: FedId, me: &Host) -> FedId {
    match f.portal {
        Peer::Local => FedId { portal: Peer::Remote(me.clone()), id: f.id },
        _ => f,
    }
}

fn id_in(f: FedId, me: Option<&Host>) -> FedId {
    match &f.portal {
        Peer::Remote(h) if Some(h) == me => FedId { portal: Peer::Local, id: f.id },
        _ => f,
    }
}

impl Delivery {
    /// As another portal must see it: this portal's (`me`) addresses and ids carry its host.
    pub fn globalize(mut self, me: &Host) -> Delivery {
        if self.origin == Peer::Local {
            self.origin = Peer::Remote(me.clone());
        }
        self.to = self.to.into_iter().map(|a| with_host(a, me)).collect();
        self.conversation.id = id_out(self.conversation.id, me);
        self.message.id = id_out(self.message.id, me);
        self.message.from = with_host(self.message.from, me);
        self.message.reply_to = self.message.reply_to.map(|r| id_out(r, me));
        self
    }

    /// As this portal (`me`) stores it: its own addresses and ids are bare again. An origin of `me` stays as it is, so the
    /// alignment check refuses it (a peer cannot speak for this portal).
    pub fn localize(mut self, me: Option<&Host>) -> Delivery {
        self.to = self.to.into_iter().map(|a| strip_host(a, me)).collect();
        self.conversation.id = id_in(self.conversation.id, me);
        self.message.id = id_in(self.message.id, me);
        self.message.from = strip_host(self.message.from, me);
        self.message.reply_to = self.message.reply_to.map(|r| id_in(r, me));
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(s: &str) -> Host {
        Host::parse(s).unwrap()
    }

    fn sample() -> Delivery {
        Delivery {
            v: VERSION,
            origin: Peer::Local,
            org: "acme".into(),
            to: vec![Address::parse("user:u2@b.test").unwrap()],
            conversation: ConversationRef { id: FedId::local("cnv_1"), kind: ConversationKind::Mail, title: Some("Hi".into()) },
            message: WireMessage {
                id: FedId::local("msg_1"),
                from: Address::bot("u1", "scout").unwrap(),
                via: Some("scout".into()),
                subject: None,
                body: "hello".into(),
                reply_to: Some(FedId::parse("b.test/msg_9").unwrap()),
                hops: 2,
                at: 5,
            },
        }
    }

    #[test]
    fn this_portals_names_get_its_host_on_the_way_out_and_lose_it_on_the_way_in() {
        let out = sample().globalize(&h("a.test"));
        let wire = serde_json::to_value(&out).unwrap();
        assert_eq!(wire["origin"], "a.test");
        assert_eq!(wire["to"], serde_json::json!(["user:u2@b.test"]));
        assert_eq!(wire["conversation"]["id"], "a.test/cnv_1");
        assert_eq!(wire["message"]["id"], "a.test/msg_1");
        assert_eq!(wire["message"]["from"], "bot:u1/scout@a.test");
        assert_eq!(wire["message"]["replyTo"], "b.test/msg_9");
        // at b.test
        let back: Delivery = serde_json::from_value(wire).unwrap();
        let got = back.localize(Some(&h("b.test")));
        assert_eq!(got.to, vec![Address::user("u2").unwrap()]);
        assert_eq!(got.message.from, Address::parse("bot:u1/scout@a.test").unwrap());
        assert_eq!(got.message.reply_to, Some(FedId::local("msg_9")));
        assert_eq!(got.conversation.id, FedId::parse("a.test/cnv_1").unwrap());
        assert_eq!(got.origin, Peer::Remote(h("a.test")));
    }

    #[test]
    fn unknown_fields_and_bad_ids_are_refused() {
        let mut v = serde_json::to_value(sample().globalize(&h("a.test"))).unwrap();
        v["message"]["sender_id"] = "usr_x".into();
        assert!(serde_json::from_value::<Delivery>(v.clone()).is_err());
        v["message"].as_object_mut().unwrap().remove("sender_id");
        v["conversation"]["id"] = "a.test/cnv 1".into();
        assert!(serde_json::from_value::<Delivery>(v).is_err());
        assert_eq!(FedId::parse("local/x").unwrap().portal, Peer::Local);
        assert!(FedId::parse("A.test/x").is_none() && FedId::parse("a.test").is_none() && FedId::parse("a.test/").is_none());
    }
}
