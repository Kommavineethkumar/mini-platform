//! Settings of the portal itself that its operator can change while it runs (docs/PORTAL_API.md § Portal settings): the
//! address people reach it at, and who may create an account.
//!
//! Both can also be given where the server is started (`--public-url`, `--closed` and their variables). What is given there
//! wins and cannot be changed from a browser, so a server run from a file keeps doing what the file says. Otherwise the
//! stored choice is used, and before there is one, the start defaults: no address, and anyone may create an account.

use crate::{http::PortalState, model::User, perm::{self, Perm, Target}, service, store::Tx};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::RwLock;

const PUBLIC_URL: &str = "public_url";
const SIGN_UP: &str = "sign_up";

/// Who may create an account, and with it an organisation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SignUp {
    /// Anyone who can reach the portal.
    Open,
    /// Only people with an invitation; only the operator creates organisations.
    Invite,
}

impl SignUp {
    fn as_str(self) -> &'static str {
        match self {
            SignUp::Open => "open",
            SignUp::Invite => "invite",
        }
    }
}

#[derive(Debug, Clone)]
struct Live {
    public_url: Option<String>,
    public_url_fixed: bool,
    sign_up: SignUp,
    sign_up_fixed: bool,
}

/// The settings in force, read on every request that needs one.
pub struct Settings(RwLock<Live>);

impl Settings {
    /// As the server was started. An address given there is fixed; `closed` is fixed until [`load`] is told otherwise.
    pub(crate) fn new(public_url: Option<String>, self_serve: bool) -> Self {
        Self(RwLock::new(Live {
            public_url_fixed: public_url.is_some(),
            public_url,
            sign_up: if self_serve { SignUp::Open } else { SignUp::Invite },
            sign_up_fixed: !self_serve,
        }))
    }

    fn live(&self) -> Live {
        self.0.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn change(&self, f: impl FnOnce(&mut Live)) {
        f(&mut self.0.write().unwrap_or_else(|e| e.into_inner()));
    }

    pub(crate) fn public_url(&self) -> Option<String> {
        self.live().public_url
    }

    pub(crate) fn self_serve(&self) -> bool {
        self.live().sign_up == SignUp::Open
    }

    /// Is `origin` (an `Origin` header) the address people reach this portal at?
    pub(crate) fn is_public_origin(&self, origin: &[u8]) -> bool {
        self.live().public_url.is_some_and(|u| u.split('/').take(3).collect::<Vec<_>>().join("/").as_bytes() == origin)
    }

    fn view(&self) -> Value {
        let l = self.live();
        json!({
            "publicUrl": {"value": l.public_url, "fixed": l.public_url_fixed},
            "signUp": {"value": l.sign_up, "fixed": l.sign_up_fixed},
        })
    }
}

/// At start: takes up what the operator chose earlier. `sign_up_fixed`: who may sign up was given where the server started.
pub(crate) async fn load(state: &PortalState, sign_up_fixed: bool) -> MiniResult<()> {
    let (url, sign_up) = state.store.read(|tx| Ok((tx.portal_setting(PUBLIC_URL)?, tx.portal_setting(SIGN_UP)?))).await?;
    state.inner.settings.change(|l| {
        l.sign_up_fixed = sign_up_fixed;
        if !l.public_url_fixed {
            l.public_url = url.filter(|u| !u.is_empty());
        }
        if !sign_up_fixed {
            l.sign_up = if sign_up.as_deref() == Some("invite") { SignUp::Invite } else { SignUp::Open };
        }
    });
    Ok(())
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsPatch {
    /// `null` removes the address: invitations are then codes without a link.
    #[serde(default, deserialize_with = "service::double_option")]
    public_url: Option<Option<String>>,
    #[serde(default)]
    sign_up: Option<SignUp>,
}

fn fixed(what: &str, how: &str) -> MiniError {
    MiniError::new(ErrorCode::Conflict, format!("{what} is set where this server is started ({how}). Change it there."))
        .with_detail(json!({"reason": "set_at_start"}))
}

fn save(tx: &mut dyn Tx, user: &User, live: &Live, patch: &SettingsPatch) -> MiniResult<()> {
    perm::require(tx, user, Perm::Operate, &Target::Portal)?;
    let mut changed = serde_json::Map::new();
    if let Some(url) = patch.public_url.as_ref().filter(|u| **u != live.public_url) {
        if live.public_url_fixed {
            return Err(fixed("The address", "--public-url"));
        }
        tx.put_portal_setting(PUBLIC_URL, url.as_deref().unwrap_or_default())?;
        changed.insert("publicUrl".into(), json!(url));
    }
    if let Some(s) = patch.sign_up.filter(|s| *s != live.sign_up) {
        if live.sign_up_fixed {
            return Err(fixed("Who can create an account", "--closed"));
        }
        tx.put_portal_setting(SIGN_UP, s.as_str())?;
        changed.insert("signUp".into(), json!(s));
    }
    if !changed.is_empty() {
        service::audit(tx, None, Some(user), "portal.settings", "portal", "settings", Value::Object(changed))?;
    }
    Ok(())
}

/// `GET /admin/settings`, for the operator.
pub(crate) async fn get(state: &PortalState, user: User) -> MiniResult<Value> {
    state.store.read(move |tx| perm::require(tx, &user, Perm::Operate, &Target::Portal)).await?;
    Ok(json!({"settings": state.inner.settings.view()}))
}

/// `PATCH /admin/settings`, for the operator. In force at once, and after a restart.
pub(crate) async fn patch(state: &PortalState, user: User, mut patch: SettingsPatch) -> MiniResult<Value> {
    if let Some(Some(url)) = &mut patch.public_url {
        *url = url.trim().trim_end_matches('/').to_string();
        if crate::invite_public_origin(url).is_none() {
            return Err(MiniError::invalid("Enter the address people open, such as https://portal.example.com, with nothing after the name."));
        }
    }
    let (live, url, sign_up) = (state.inner.settings.live(), patch.public_url.clone(), patch.sign_up);
    state.store.write(move |tx| save(tx, &user, &live, &patch)).await?;
    state.inner.settings.change(|l| {
        if let Some(url) = url {
            l.public_url = url;
        }
        if let Some(s) = sign_up {
            l.sign_up = s;
        }
    });
    Ok(json!({"settings": state.inner.settings.view()}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_the_server_was_started_with_is_fixed() {
        let given = Settings::new(Some("https://portal.example.com".into()), false).view();
        assert_eq!(given["publicUrl"], json!({"value": "https://portal.example.com", "fixed": true}));
        assert_eq!(given["signUp"], json!({"value": "invite", "fixed": true}));
        let plain = Settings::new(None, true);
        assert_eq!(plain.view()["publicUrl"], json!({"value": null, "fixed": false}));
        assert!(plain.self_serve());
    }

    #[test]
    fn only_the_whole_origin_matches() {
        let s = Settings::new(Some("https://portal.example.com:8443/team".into()), true);
        assert!(s.is_public_origin(b"https://portal.example.com:8443"));
        for other in ["https://portal.example.com", "https://portal.example.com:84430", "null", ""] {
            assert!(!s.is_public_origin(other.as_bytes()), "{other}");
        }
        assert!(!Settings::new(None, true).is_public_origin(b""));
    }
}
