//! What a vault keeps of things that are gone from it: items that were deleted, for [`KEEP_DAYS`] days, and the passwords a login had
//! before, up to [`MAX_EARLIER`].
//!
//! Deleted items are in a list of their own in the vault's file (`deleted`), sealed as the others are. So nothing that reads the
//! vault meets one: it is not listed, counted, found, filled, used for a secret, rated or exported. Earlier passwords are part of
//! their login, so they go where it goes: into a backup, into Recently deleted, and away for good with it.
use super::*;

/// How long a deleted item can be brought back.
pub const KEEP_DAYS: i64 = 30;
const KEEP_MS: i64 = KEEP_DAYS * 86_400_000;
/// How many earlier passwords a login keeps. The oldest goes first.
pub const MAX_EARLIER: usize = 10;

/// A password a login had before.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EarlierPassword {
    pub password: String,
    /// When it was put on the login, where that is known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since: Option<i64>,
    /// When another took its place. No two of one login are the same, so this names it.
    pub until: i64,
}

impl Drop for EarlierPassword {
    fn drop(&mut self) {
        self.password.zeroize();
    }
}

/// An earlier password as lists show it: when, never what.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EarlierMeta {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub since: Option<i64>,
    pub until: i64,
}

/// A deleted item as lists show it.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeletedMeta {
    #[serde(flatten)]
    pub item: VaultItemMeta,
    pub deleted_at: i64,
    /// When it goes for good.
    pub goes_at: i64,
}

/// `item` is `old` with a change in it. A password it no longer has is kept with its dates, and the new one gets its own.
pub(super) fn keep_earlier(item: &mut VaultItem, old: &VaultItem) {
    let (VaultData::Login { password: was, .. }, VaultData::Login { password: is, .. }) = (&old.data, &item.data) else { return };
    if was == is {
        // Saved by a Mini that did not write the date down: it is at least as old as the last change of anything.
        item.password_changed_at = Some(old.password_changed_at.unwrap_or(old.updated_at));
        return;
    }
    let until = item.earlier.iter().map(|e| e.until + 1).max().unwrap_or(0).max(item.updated_at);
    item.earlier.retain(|e| e.password != *is);
    item.earlier.push(EarlierPassword { password: was.clone(), since: old.password_changed_at, until });
    trim(&mut item.earlier);
    item.password_changed_at = Some(item.updated_at);
}

pub(super) fn trim(earlier: &mut Vec<EarlierPassword>) {
    if earlier.len() > MAX_EARLIER {
        earlier.drain(..earlier.len() - MAX_EARLIER);
    }
}

impl Inner {
    /// When the first of the deleted items is due to go, read while the vault is open.
    pub(super) fn plan_purge(&mut self, s: &Arc<dyn Sealer>) {
        let first = self.file.iter().flat_map(|f| &f.deleted).filter_map(|e| self.open_item(s, e).ok()?.deleted_at).min();
        self.purge_at = first.map(|at| at + KEEP_MS);
    }

    /// Deleted items whose time is over go for good. Runs with every use of an open vault, and costs nothing until one is due.
    pub(super) fn purge_due(&mut self, s: &Arc<dyn Sealer>) {
        let now = now_ms();
        if self.purge_at.is_none_or(|at| now < at) {
            return;
        }
        let Some(file) = &self.file else { return };
        let keep: Vec<EncItem> = file.deleted.iter().filter(|e| self.open_item(s, e).ok().and_then(|i| i.deleted_at).is_none_or(|at| now < at + KEEP_MS)).cloned().collect();
        let was = std::mem::replace(&mut self.file.as_mut().expect("checked").deleted, keep);
        if let Err(e) = self.save() {
            tracing::warn!("could not take deleted vault items away: {}", e.message);
            self.file.as_mut().expect("checked").deleted = was;
        }
        self.plan_purge(s);
    }

    /// Save, or put the file back as it was.
    pub(super) fn save_or(&mut self, was: VaultFile) -> MiniResult<()> {
        if let Err(e) = self.save() {
            self.file = Some(was);
            return Err(e);
        }
        self.meta_ready = false;
        self.sync();
        Ok(())
    }

    fn deleted_at_index(&self, id: &str) -> MiniResult<usize> {
        self.file.as_ref().and_then(|f| f.deleted.iter().position(|e| e.id == id)).ok_or_else(|| MiniError::not_found("this item is not in Recently deleted"))
    }
}

impl Vault {
    /// Move items to Recently deleted, all of them or none. What Mini keeps for itself is not something to bring back: it goes for good.
    pub fn trash(&self, ids: &[String]) -> MiniResult<()> {
        let mut i = self.inner();
        let s = i.sealer()?;
        let was = i.file.clone().ok_or_else(|| MiniError::not_found("no such vault item"))?;
        let mut gone = Vec::new();
        for id in ids {
            let (_, mut item) = i.find(id)?;
            if !minis_own(item.data.kind(), item.meta().username.as_deref()) {
                item.deleted_at = Some(now_ms());
                gone.push(i.seal_item(&s, &item)?);
            }
        }
        let file = i.file.as_mut().expect("checked");
        file.items.retain(|e| !ids.contains(&e.id));
        file.deleted.extend(gone);
        i.save_or(was)
    }

    /// Recently deleted, the last one first. Empty while locked.
    pub fn deleted(&self) -> Vec<DeletedMeta> {
        let mut i = self.inner();
        let Ok(s) = i.sealer() else { return vec![] };
        let mut out: Vec<_> = i.file.iter().flat_map(|f| &f.deleted).filter_map(|e| i.open_item(&s, e).ok()).map(|item| {
            let at = item.deleted_at.unwrap_or(item.updated_at);
            DeletedMeta { item: item.meta(), deleted_at: at, goes_at: at + KEEP_MS }
        }).collect();
        out.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at).then(a.item.name.cmp(&b.item.name)));
        out
    }

    /// Move the day an item was deleted back, for a test of what time does.
    #[cfg(test)]
    pub(crate) fn age_deleted(&self, id: &str, by: i64) {
        let mut i = self.inner();
        let s = i.sealer().unwrap();
        let at = i.deleted_at_index(id).unwrap();
        let mut item = i.open_item(&s, &i.file.as_ref().unwrap().deleted[at]).unwrap();
        item.deleted_at = item.deleted_at.map(|t| t - by);
        let enc = i.seal_item(&s, &item).unwrap();
        i.file.as_mut().unwrap().deleted[at] = enc;
        i.save().unwrap();
    }

    /// Bring a deleted item back as it was, with its id, so whatever used it finds it again.
    pub fn restore(&self, id: &str) -> MiniResult<VaultItemMeta> {
        let mut i = self.inner();
        let s = i.sealer()?;
        let at = i.deleted_at_index(id)?;
        let was = i.file.clone().expect("checked");
        if was.items.iter().any(|e| e.id == id) {
            return Err(MiniError::new(ErrorCode::Conflict, "this item is in the vault already"));
        }
        if was.items.len() >= MAX_ITEMS {
            return Err(MiniError::new(ErrorCode::Conflict, "the vault is full"));
        }
        let mut item = i.open_item(&s, &was.deleted[at])?;
        item.deleted_at = None;
        let enc = i.seal_item(&s, &item)?;
        let file = i.file.as_mut().expect("checked");
        file.deleted.remove(at);
        file.items.push(enc);
        i.save_or(was)?;
        Ok(item.meta())
    }

    /// Take one deleted item away for good, or with `None` all of them. Items that are not deleted are never touched.
    pub fn purge(&self, id: Option<&str>) -> MiniResult<usize> {
        let mut i = self.inner();
        i.sealer()?;
        let Some(was) = i.file.clone() else { return Ok(0) };
        if let Some(id) = id {
            i.deleted_at_index(id)?;
        }
        let deleted = &mut i.file.as_mut().expect("checked").deleted;
        deleted.retain(|e| id.is_some_and(|id| e.id != id));
        let n = was.deleted.len() - deleted.len();
        if n > 0 {
            i.save_or(was)?;
        }
        Ok(n)
    }

    /// When a login's earlier passwords were used, the last one first. Never the passwords.
    pub fn earlier(&self, id: &str) -> MiniResult<Vec<EarlierMeta>> {
        let item = self.reveal(id)?;
        Ok(item.earlier.iter().rev().map(|e| EarlierMeta { since: e.since, until: e.until }).collect())
    }

    /// Put an earlier password back on its login. The one it has now is kept in turn.
    pub fn put_back(&self, id: &str, until: i64) -> MiniResult<VaultItemMeta> {
        let item = self.reveal(id)?;
        let earlier = item.earlier.iter().find(|e| e.until == until).ok_or_else(no_earlier)?;
        let mut patch = VaultItemPatch::default();
        patch.fields.insert("password".into(), Value::String(earlier.password.clone()));
        self.update(id, patch)
    }

    /// Forget one earlier password, or with `None` all of them.
    pub fn forget_earlier(&self, id: &str, until: Option<i64>) -> MiniResult<VaultItemMeta> {
        let mut i = self.inner();
        let (idx, mut item) = i.find(id)?;
        let s = i.sealer()?;
        let had = item.earlier.len();
        item.earlier.retain(|e| until.is_some_and(|until| e.until != until));
        if until.is_some() && item.earlier.len() == had {
            return Err(no_earlier());
        }
        let was = i.file.clone().expect("checked");
        let enc = i.seal_item(&s, &item)?;
        i.file.as_mut().expect("checked").items[idx] = enc;
        i.save_or(was)?;
        Ok(item.meta())
    }
}

fn no_earlier() -> MiniError {
    MiniError::not_found("this login has no such earlier password")
}
