//! What a guest is shown of the people in an organisation (docs/PORTAL_API.md § Organisations, "Member pages and lookup"):
//! everybody's name, and an email address only of themself. Many answers name a person (`{id, name, email}`), so the rule is
//! kept in one place, on the way out of the API, and an answer added later follows it without being told to.

use crate::http::{bearer_token, ApiError, PortalState};
use crate::model::User;
use axum::body::{Body, HttpBody};
use axum::extract::{Request, State};
use axum::http::header;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde::de::{DeserializeSeed, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::{BTreeSet, HashMap};

/// The key every answer uses for an address, as it stands in the body: an answer without it is passed on unread.
const EMAIL_KEY: &[u8] = b"\"email\"";

/// Leaves out the addresses the caller may not see, from any JSON answer of the API.
pub(crate) async fn hide_addresses(State(s): State<PortalState>, req: Request, next: Next) -> Response {
    let token = bearer_token(req.headers());
    let res = next.run(req).await;
    match token {
        Some(token) if is_whole_json(&res) => seen_by_caller(&s, &token, res).await.unwrap_or_else(|e| ApiError(e).into_response()),
        _ => res,
    }
}

/// A JSON body that is there in full. A stream (events, a model's answer) and a download are never held back to be read.
pub(crate) fn is_whole_json(res: &Response) -> bool {
    res.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|t| t.starts_with("application/json"))
        && res.body().size_hint().exact().is_some()
}

async fn seen_by_caller(s: &PortalState, token: &str, res: Response) -> MiniResult<Response> {
    let (mut parts, body) = res.into_parts();
    let bytes = axum::body::to_bytes(body, usize::MAX).await.map_err(|e| MiniError::internal(e.to_string()))?;
    if !bytes.windows(EMAIL_KEY.len()).any(|w| w == EMAIL_KEY) {
        return Ok(Response::from_parts(parts, Body::from(bytes)));
    }
    let Some(mut people) = named(&bytes).filter(|p| !p.is_empty()) else {
        return Ok(Response::from_parts(parts, Body::from(bytes)));
    };
    let caller = match s.store.authenticate_cached(token).await {
        Ok((caller, _)) => caller,
        // Whatever needs a caller has refused this token already: signing in with an old one sent along is still answered.
        Err(e) if e.code == ErrorCode::Unauthenticated => return Ok(Response::from_parts(parts, Body::from(bytes))),
        Err(e) => return Err(e),
    };
    people.remove(&caller.user.id);
    if caller.user.is_operator || people.is_empty() {
        return Ok(Response::from_parts(parts, Body::from(bytes)));
    }
    let hidden = s.store.read(move |tx| tx.addresses_hidden_from(&caller.user.id, &people.into_iter().collect::<Vec<_>>())).await?;
    if hidden.is_empty() {
        return Ok(Response::from_parts(parts, Body::from(bytes)));
    }
    let mut answer = serde_json::from_slice::<Value>(&bytes).map_err(|e| MiniError::internal(e.to_string()))?;
    blank(&mut answer, &hidden.into_iter().map(|u: User| (u.id, u.email)).collect());
    let bytes = serde_json::to_vec(&answer).map_err(|e| MiniError::internal(e.to_string()))?;
    parts.headers.remove(header::CONTENT_LENGTH);
    Ok(Response::from_parts(parts, Body::from(bytes)))
}

/// The user id of an object that names a person with an address.
fn person(o: &serde_json::Map<String, Value>) -> Option<&str> {
    o.get("email")?.as_str().filter(|e| !e.is_empty())?;
    o.get("userId").or_else(|| o.get("id"))?.as_str()
}

/// The people an answer names with an address, as [`person`] tells them. It reads the text once and keeps nothing else: almost
/// everybody may see every address, and an answer (a long Board, say) can be a megabyte. `None` when it is not JSON.
fn named(json: &[u8]) -> Option<BTreeSet<String>> {
    let mut out = BTreeSet::new();
    let mut from = serde_json::Deserializer::from_slice(json);
    Named(&mut out).deserialize(&mut from).ok()?;
    from.end().ok()?;
    Some(out)
}

/// Walks one JSON value for [`named`] and answers its text when it is a string.
struct Named<'p>(&'p mut BTreeSet<String>);

impl<'de> DeserializeSeed<'de> for Named<'_> {
    type Value = Option<Cow<'de, str>>;
    fn deserialize<D: Deserializer<'de>>(self, from: D) -> Result<Self::Value, D::Error> {
        from.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Named<'_> {
    type Value = Option<Cow<'de, str>>;
    fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("JSON")
    }
    fn visit_borrowed_str<E>(self, v: &'de str) -> Result<Self::Value, E> {
        Ok(Some(Cow::Borrowed(v)))
    }
    fn visit_str<E>(self, v: &str) -> Result<Self::Value, E> {
        Ok(Some(Cow::Owned(v.to_owned())))
    }
    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        Ok(None)
    }
    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        Ok(None)
    }
    fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
        Ok(None)
    }
    fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
        Ok(None)
    }
    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        Ok(None)
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut all: A) -> Result<Self::Value, A::Error> {
        while all.next_element_seed(Named(&mut *self.0))?.is_some() {}
        Ok(None)
    }
    fn visit_map<A: MapAccess<'de>>(self, mut all: A) -> Result<Self::Value, A::Error> {
        let (mut email, mut user_id, mut id) = (None, None, None);
        while let Some(key) = all.next_key_seed(Named(&mut *self.0))? {
            let value = all.next_value_seed(Named(&mut *self.0))?;
            match key.as_deref() {
                Some("email") => email = value,
                Some("userId") => user_id = Some(value),
                Some("id") => id = Some(value),
                _ => {}
            }
        }
        if email.is_some_and(|e| !e.is_empty()) {
            self.0.extend(user_id.or(id).flatten().map(Cow::into_owned));
        }
        Ok(None)
    }
}

/// Empties the address of each person in `hidden` (user id → address). Only that person's own address counts, so text
/// somebody wrote that merely looks like a person is left as it is.
fn blank(v: &mut Value, hidden: &HashMap<String, String>) {
    match v {
        Value::Object(o) => {
            if person(o).and_then(|id| hidden.get(id)).is_some_and(|address| o["email"] == address.as_str()) {
                o.insert("email".into(), Value::String(String::new()));
            }
            o.values_mut().for_each(|v| blank(v, hidden));
        }
        Value::Array(a) => a.iter_mut().for_each(|v| blank(v, hidden)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_the_named_persons_own_address_is_emptied() {
        let mut v = json!({"by": {"id": "usr_a", "name": "Ana", "email": "ana@acme.test"},
            "rows": [{"userId": "usr_b", "email": "ben@acme.test"}, {"id": "usr_a", "email": "someone@else.test"}, {"email": "ana@acme.test"}]});
        assert_eq!(named(v.to_string().as_bytes()).unwrap(), ["usr_a".to_string(), "usr_b".to_string()].into());
        blank(&mut v, &HashMap::from([("usr_a".to_string(), "ana@acme.test".to_string())]));
        assert_eq!(v["by"], json!({"id": "usr_a", "name": "Ana", "email": ""}));
        assert_eq!(v["rows"], json!([{"userId": "usr_b", "email": "ben@acme.test"}, {"id": "usr_a", "email": "someone@else.test"}, {"email": "ana@acme.test"}]));
    }
    /// Which people an answer names has to come out the same as reading it whole, however it is written.
    #[test]
    fn people_are_found_in_the_text_as_in_the_read_answer() {
        fn read(v: &Value, out: &mut BTreeSet<String>) {
            match v {
                Value::Object(o) => {
                    out.extend(person(o).map(str::to_owned));
                    o.values().for_each(|v| read(v, out));
                }
                Value::Array(a) => a.iter().for_each(|v| read(v, out)),
                _ => {}
            }
        }
        for text in [
            r#"{"people":[{"id":"usr_a","email":"a@acme.test"},{"email":"b@acme.test","id":"usr_b","n":[1,-2,0.5,true,null]}],"total":2}"#,
            r#"[{"id":"mem_1","userId":"usr_c","email":"c@acme.test"},{"userId":null,"id":"usr_no","email":"d@acme.test"}]"#,
            r#"{"id":"usr_\u00e9\n","\u0065mail":"e@acme.test"}"#,
            r#"{"id":"usr_no","email":""}"#,
            r#"{"id":"usr_no","email":null}"#,
            r#"{"id":7,"email":"f@acme.test"}"#,
            r#"{"id":{"id":"usr_g","email":"g@acme.test"},"email":{"x":1}}"#,
            r#"{"id":"usr_first","id":"usr_last","email":"h@acme.test"}"#,
            r#""email""#,
        ] {
            let mut whole = BTreeSet::new();
            read(&serde_json::from_str(text).unwrap(), &mut whole);
            assert_eq!(named(text.as_bytes()).unwrap(), whole, "{text}");
        }
        assert_eq!(named(br#"{"id":"usr_a","email":"a@acme.test""#), None);
        assert_eq!(named(br#"{"id":"usr_a","email":"a@acme.test"} more"#), None);
    }
}
