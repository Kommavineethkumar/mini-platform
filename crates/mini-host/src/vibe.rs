//! The vibe check on this computer (docs/design/builder-styles.md): an app's package goes to Builder's own action, which reads it
//! against the style that the portal says counts in the place, with the person's AI model. Used where somebody shares an app or lets
//! one in (`POST /api/v1/vibe/check`), and by the bot that a place has for it (`botwork`).
//!
//! What it finds is said to the portal, which alone decides what follows from it. Nothing of the app runs: it is read as text.

use crate::portal::{self, enc};
use crate::state::{sha256_hex, S};
use crate::{apps, dispatch};
use mini_contract::{Actor, Context, ErrorCode, InvokeRequest, InvokeResponse, MiniError, MiniResult};
use mini_store::AccountRow;
use serde_json::{json, Value};
use std::io::Read;

pub const BUILDER_APP: &str = mini_contract::app_ids::BUILDER;
pub const CHECK_ACTION: &str = "builder.vibe.check.v1";
/// A page larger than this is not one that Builder makes, and is not read.
const PAGE_MAX: u64 = 2_000_000;

/// What the check reads of a package.
#[derive(Debug, Clone)]
pub struct Page {
    pub name: String,
    pub sha256: String,
    pub html: String,
    /// The app style it says it was made in (`data-mini-style="… @house"`, apps/builder/src/core/app/look.ts).
    pub style: Option<String>,
}

/// The style id in an app's own mark, when it has one.
fn style_in(html: &str) -> Option<String> {
    let at = html.find("data-mini-style=\"")? + "data-mini-style=\"".len();
    let words = html[at..].split('"').next()?;
    let id = words.split(' ').find_map(|w| w.strip_prefix('@'))?;
    let fits = !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    fits.then(|| id.to_string())
}

pub fn page_of(bytes: Vec<u8>) -> MiniResult<Page> {
    let pkg = apps::parse_package(bytes)?;
    let entry = pkg.manifest.entry.ui.clone().ok_or_else(|| MiniError::invalid("This app has no page of its own, so there is nothing to check."))?;
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&pkg.bytes)).map_err(|e| MiniError::invalid(format!("Not a valid .minipkg archive: {e}")))?;
    let file = zip.by_name(&entry).map_err(|_| MiniError::invalid("This app's page is missing."))?;
    let mut raw = Vec::new();
    file.take(PAGE_MAX + 1).read_to_end(&mut raw).map_err(|e| MiniError::invalid(format!("This app's page can't be read: {e}")))?;
    if raw.len() as u64 > PAGE_MAX {
        return Err(MiniError::invalid("This app's page is too large to check."));
    }
    let html = String::from_utf8(raw).map_err(|_| MiniError::invalid("This app's page is not text."))?;
    Ok(Page { name: pkg.manifest.name.clone(), sha256: pkg.sha256.clone(), style: style_in(&html), html })
}

/// Whether Builder is there to check an app, where `ctx` is.
pub fn builder_here(state: &S, ctx: &Context) -> bool {
    matches!(apps::visible_app(state, ctx, BUILDER_APP), Ok(Some(app)) if app.enabled && app.manifest.action(CHECK_ACTION).is_some())
}

/// Reads one page against one style. The style is the portal's word for it: a whole one, or the id of one of Mini's own.
pub async fn run(state: &S, ctx: &Context, page: &Page, style: &Value) -> MiniResult<Value> {
    if !builder_here(state, ctx) {
        return Err(MiniError::new(ErrorCode::NotFound, "The vibe check needs Builder. Add it from the Library, or update it, and try again.").with_detail(json!({ "reason": "no_builder" })));
    }
    let req = InvokeRequest {
        action: CHECK_ACTION.into(),
        input: json!({ "name": page.name.chars().take(200).collect::<String>(), "html": page.html, "style": style }),
        context: Some(ctx.clone()),
        task: None,
        wait_ms: 0,
        stain: None,
        private: None,
        claim: None,
        idempotency_key: None,
        attended: false,
    };
    match dispatch::invoke(state, Actor::App { app_id: BUILDER_APP.into() }, req).await? {
        InvokeResponse::Ok { output, .. } => Ok(output),
        InvokeResponse::Denied { error, .. } => Err(error),
        InvokeResponse::Pending { .. } => Err(MiniError::forbidden("The vibe check waits for your yes in Mini.")),
    }
}

/// What a place asks for, and the style that an app is checked against there (portal `GET /vibe`).
pub async fn place(state: &S, acct: &AccountRow, kind: &str, id: &str, style: Option<&str>) -> MiniResult<Value> {
    let mut path = format!("vibe?scopeKind={}&scopeId={}", enc(kind), enc(id));
    if let Some(s) = style {
        path.push_str(&format!("&style={}", enc(s)));
    }
    portal::call(state, acct, "GET", &path, None).await?.into_result()
}

/// The apps that wait for one of this person's bots, which this computer has: each is read, and what was found is said to the
/// portal. A bot that is not here, or no Builder, leaves it to another computer, and in the end to an admin.
pub async fn pull(state: &S, acct: &AccountRow, org: &str, contexts: &[(Context, std::collections::HashSet<String>)]) -> MiniResult<()> {
    let r = portal::call(state, acct, "GET", &format!("orgs/{}/vibe/work", enc(org)), None).await?;
    if r.status == 404 {
        return Ok(()); // a portal from before the vibe check
    }
    for w in r.into_result()?["apps"].as_array().into_iter().flatten() {
        let (Some(listing), Some(sha)) = (w["listingId"].as_str(), w["sha256"].as_str()) else { continue };
        let Some(bot) = w["bot"].as_str().and_then(|b| b.rsplit_once('/')).map(|b| b.1) else { continue };
        let Some((ctx, _)) = contexts.iter().find(|(c, bots)| bots.contains(bot) && builder_here(state, c)) else { continue };
        let result = match read_one(state, acct, ctx, w, sha).await {
            Ok(found) => found,
            // Said as it is, so an admin is asked now and not when the bot's time has run out.
            Err(e) => {
                tracing::info!(listing, error = %e.message, "vibe check did not finish");
                json!({ "verdict": "unchecked", "style": w["guide"], "items": [], "reason": "The bot could not read this app." })
            }
        };
        let body = json!({ "as": "bot", "sha256": sha, "result": result });
        let said = portal::call(state, acct, "POST", &format!("listings/{}/vibe", enc(listing)), Some((serde_json::to_vec(&body).unwrap_or_default(), "application/json".into()))).await?;
        // Answered meanwhile, by a person or by this bot on another computer: nothing to do.
        if !said.ok() && said.status != 409 {
            tracing::info!(listing, status = said.status, "vibe check not taken");
        }
    }
    Ok(())
}

async fn read_one(state: &S, acct: &AccountRow, ctx: &Context, work: &Value, sha: &str) -> MiniResult<Value> {
    let (id, version) = (work["packageId"].as_str().unwrap_or_default(), work["version"].as_str());
    let bytes = portal::download(state, &acct.id, id, version).await?;
    if sha256_hex(&bytes) != sha {
        return Err(MiniError::invalid("The package is not the one that was shared."));
    }
    let page = page_of(bytes)?;
    run(state, ctx, &page, &work["guide"]).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_style_is_read_from_the_apps_own_mark_only() {
        assert_eq!(style_in(r#"<head><style data-mini-style="focus blue regular sans @house">"#).as_deref(), Some("house"));
        assert_eq!(style_in(r#"<style data-mini-style="focus blue regular sans">"#), None);
        assert_eq!(style_in(r#"<style data-mini-style="focus @../../x">"#), None);
        assert_eq!(style_in("<p>@house</p>"), None);
    }
}
