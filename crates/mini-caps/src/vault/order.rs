//! Favourites and tags: how a person keeps order among their items. They are sealed inside each item, so they go into a backup and into
//! Recently deleted with it. Changing them is no change of the item: neither its date nor its password's moves.
use super::*;

const MAX_TAGS: usize = 20;
const MAX_TAG_CHARS: usize = 40;

/// A tag as it is kept: one line, no spaces around it. `None` when nothing is left or it is too long to be one.
pub(crate) fn tag_of(text: &str) -> Option<String> {
    let tag = text
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    (!tag.is_empty() && tag.chars().count() <= MAX_TAG_CHARS && !tag.contains(',')).then_some(tag)
}
fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}
/// Tags that come from a file: only what is a tag, each once.
pub(super) fn tidy(tags: &mut Vec<String>) {
    let mut out: Vec<String> = Vec::new();
    for tag in tags.iter().filter_map(|t| tag_of(t)) {
        if out.len() < MAX_TAGS && !out.iter().any(|t| same(t, &tag)) {
            out.push(tag);
        }
    }
    *tags = out;
}

/// What to change on some items.
#[derive(Debug, Clone, Default)]
pub struct Organise {
    pub favourite: Option<bool>,
    pub add: Vec<String>,
    pub remove: Vec<String>,
}

impl Vault {
    /// Change favourites and tags of these items, all of them or none.
    pub fn organise(&self, ids: &[String], change: &Organise) -> MiniResult<Vec<VaultItemMeta>> {
        let mut i = self.inner();
        let s = i.sealer()?;
        let was = i
            .file
            .clone()
            .ok_or_else(|| MiniError::not_found("no such vault item"))?;
        // "work" joins the "Work" that is there: one tag is written one way.
        let known: Vec<String> = i.meta.iter().flat_map(|m| m.tags.iter().cloned()).collect();
        let add: Vec<String> = change
            .add
            .iter()
            .map(|t| known.iter().find(|k| same(k, t)).unwrap_or(t).clone())
            .collect();
        // Put in place only once every item is ready: one that is gone or refused must leave the others as they were.
        let mut ready = Vec::with_capacity(ids.len());
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            let (idx, mut item) = i.find(id)?;
            if minis_own(item.data.kind(), item.meta().username.as_deref()) {
                return Err(MiniError::forbidden(
                    "what Mini keeps in the vault for itself cannot be changed",
                ));
            }
            if let Some(favourite) = change.favourite {
                item.favourite = favourite;
            }
            item.tags
                .retain(|t| !change.remove.iter().any(|r| same(r, t)));
            for tag in &add {
                if !item.tags.iter().any(|t| same(t, tag)) {
                    item.tags.push(tag.clone());
                }
            }
            if item.tags.len() > MAX_TAGS {
                return Err(MiniError::invalid(format!(
                    "an item can have {MAX_TAGS} tags at most"
                )));
            }
            ready.push((idx, i.seal_item(&s, &item)?));
            out.push(item.meta());
        }
        let file = i.file.as_mut().expect("checked");
        for (idx, enc) in ready {
            file.items[idx] = enc;
        }
        i.save_or(was)?;
        Ok(out)
    }

    /// Give a tag another name wherever it is, on deleted items too, or take it off them all. Answers how many items had it.
    pub fn rename_tag(&self, from: &str, to: Option<&str>) -> MiniResult<usize> {
        let mut i = self.inner();
        let s = i.sealer()?;
        let Some(was) = i.file.clone() else {
            return Ok(0);
        };
        let mut changed = 0;
        let mut again = |i: &Inner, list: &[EncItem], count: bool| -> MiniResult<Vec<EncItem>> {
            list.iter()
                .map(|e| {
                    // One that does not open is left as it is.
                    let Ok(mut item) = i.open_item(&s, e) else {
                        return Ok(e.clone());
                    };
                    let Some(at) = item.tags.iter().position(|t| same(t, from)) else {
                        return Ok(e.clone());
                    };
                    changed += usize::from(count);
                    item.tags.remove(at);
                    if let Some(to) = to {
                        item.tags.retain(|t| !same(t, to));
                        item.tags.insert(at.min(item.tags.len()), to.to_string());
                    }
                    i.seal_item(&s, &item)
                })
                .collect()
        };
        let (items, deleted) = (
            again(&i, &was.items, true)?,
            again(&i, &was.deleted, false)?,
        );
        let file = i.file.as_mut().expect("checked");
        file.items = items;
        file.deleted = deleted;
        i.save_or(was)?;
        Ok(changed)
    }
}
