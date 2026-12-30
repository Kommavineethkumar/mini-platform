//! The data of an app that brings its own server (`host.service` with `confined: true`).
//!
//! * **One folder per workspace**, as `storage.kv` has one namespace per workspace: `<profile>/services/<app>/w/<workspace>`.
//!   Each workspace also has its own running server ([`Slot`]), so a window in one never reads another's.
//! * **A copy before every update** (`<profile>/service-copies/<app>/<time>-<version>`), taken while no server of the app runs.
//!   No copy, no update. The newest [`KEPT`] are kept.
//! * **Going back**: an update that raised the manifest's `dataVersion` changed the shape of the data, so the earlier version
//!   gets the copy from before it, and what the newer one saved is itself kept as a copy. With the same `dataVersion` both read
//!   the same data and it stays where it is, so nothing entered since is lost.

use crate::service::Services;
use mini_contract::{now_ms, Context, ErrorCode, Manifest, MiniError, MiniResult};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// How many copies one app keeps.
pub const KEPT: usize = 3;

/// What was live while an earlier copy takes its place. Found with no live folder, it is the live one ([`settle`]).
const ASIDE: &str = ".w-aside";

/// Finish what a stop in the middle of [`put_back`] left: the data that was live goes back in its place.
pub fn settle(svcs: &Services, app_id: &str) {
    let (live, aside) = (svcs.data_dir(app_id).join("w"), svcs.data_dir(app_id).join(ASIDE));
    if aside.is_dir() && !live.exists() {
        let _ = std::fs::rename(&aside, &live);
    }
}

/// Whether this version's own server holds its data in these folders.
pub fn has_own_data(m: &Manifest) -> bool {
    m.capabilities.iter().any(|c| c.id == crate::service::CAPABILITY && c.constraints.get("confined").and_then(Value::as_bool) == Some(true))
}

/// What the install review says first when this app's own server can't start on this computer: such an app adds without a word, and then
/// never opens. `can`: whether this computer holds a program ([`mini_caps::confine::possible`]).
pub fn cannot_run(m: &Manifest, can: bool) -> Option<String> {
    (!can && has_own_data(m)).then(|| format!("{} can't work on this computer. It brings its own server, and Mini runs one only on a Mac or on Linux 6.12 or newer.", m.name))
}

/// The languages this app's own server needs that Mini would download, once the person has said yes in the install review.
pub fn downloads(m: &Manifest) -> Vec<&'static mini_caps::runtimes::Runtime> {
    let mut out: Vec<&'static mini_caps::runtimes::Runtime> = Vec::new();
    if mini_caps::confine::possible().is_err() {
        return out; // the server would not start with it either
    }
    for c in m.capabilities.iter().filter(|_| has_own_data(m)).filter(|c| c.id == crate::service::CAPABILITY) {
        for r in c.constraints.get("commands").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).filter_map(mini_caps::runtimes::missing) {
            if !out.iter().any(|o| o.id == r.id) {
                out.push(r);
            }
        }
    }
    out
}

/// Which running helper and which folder a call means. A helper the system does not hold keeps the one folder it always had.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Slot {
    /// The helper's key among the app's helpers and its place in the proxy path.
    pub key: String,
    pub dir: PathBuf,
}

/// A workspace id as a folder name: readable, and never two for one name.
fn folder(workspace: &str) -> String {
    let plain: String = workspace.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '_' | '-') { c } else { '_' }).take(48).collect();
    format!("{plain}-{}", &hex::encode(Sha256::digest(workspace.as_bytes()))[..8])
}

pub fn slot(svcs: &Services, app_id: &str, id: &str, ctx: &Context, confined: bool) -> Slot {
    let root = svcs.data_dir(app_id);
    if !confined {
        return Slot { key: id.to_string(), dir: root };
    }
    let w = folder(&ctx.workspace);
    // `~` is not a character an app may put in an id, so no app can name another workspace's helper by accident.
    Slot { key: format!("{id}~{}", &w[w.len() - 8..]), dir: root.join("w").join(w) }
}

fn copies_root(profile: &Path, app_id: &str) -> PathBuf {
    profile.join("service-copies").join(app_id)
}

fn io(what: &str) -> impl Fn(std::io::Error) -> MiniError + '_ {
    move |e| MiniError::new(ErrorCode::Conflict, format!("{what}: {e}")).with_detail(json!({ "reason": "data_copy_failed" }))
}

pub(crate) fn size(dir: &Path) -> u64 {
    let list = std::fs::read_dir(dir).into_iter().flatten().flatten();
    list.map(|e| match e.metadata() {
        Ok(m) if m.is_dir() => size(&e.path()),
        Ok(m) if m.is_file() => m.len(),
        _ => 0,
    })
    .sum()
}

/// Plain files and folders only: a link could lead out of the folder, and a server has no use for one in its data.
fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let kind = e.file_type()?;
        if kind.is_dir() {
            copy_tree(&e.path(), &to.join(e.file_name()))?;
        } else if kind.is_file() {
            std::fs::copy(e.path(), to.join(e.file_name()))?;
        }
    }
    Ok(())
}

fn room(at: &Path) -> Option<u64> {
    let disks = sysinfo::Disks::new_with_refreshed_list().ok()?;
    disks.iter().filter(|d| at.starts_with(d.mount_point())).max_by_key(|d| d.mount_point().as_os_str().len()).map(|d| d.available_space())
}

fn copy_now(profile: &Path, app_id: &str, version: &str, src: &Path) -> MiniResult<PathBuf> {
    let need = size(src);
    if room(profile).is_some_and(|free| free < need + (64 << 20)) {
        return Err(MiniError::new(ErrorCode::Conflict, "There is not enough room on this computer to keep a copy of the app's data first.").with_detail(json!({ "reason": "no_room", "needBytes": need })));
    }
    let root = copies_root(profile, app_id);
    let say = "The app's data could not be copied";
    std::fs::create_dir_all(&root).map_err(io(say))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(profile.join("service-copies"), std::fs::Permissions::from_mode(0o700));
    }
    let safe: String = version.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-') { c } else { '_' }).take(40).collect();
    let mut at = now_ms();
    while root.join(format!("{at}-{safe}")).exists() {
        at += 1;
    }
    let dest = root.join(format!("{at}-{safe}"));
    let part = root.join(format!(".part-{at}"));
    let done = copy_tree(src, &part).and_then(|()| std::fs::rename(&part, &dest));
    if let Err(e) = done {
        let _ = std::fs::remove_dir_all(&part);
        return Err(io(say)(e));
    }
    Ok(dest)
}

/// Newest first: `(time, version, folder)`.
pub fn copies(profile: &Path, app_id: &str) -> Vec<(i64, String, PathBuf)> {
    let mut v: Vec<(i64, String, PathBuf)> = std::fs::read_dir(copies_root(profile, app_id))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let (at, version) = name.split_once('-')?;
            Some((at.parse().ok()?, version.to_string(), e.path()))
        })
        .collect();
    v.sort_by_key(|c| std::cmp::Reverse(c.0));
    v
}

fn prune(profile: &Path, app_id: &str) {
    for (_, _, dir) in copies(profile, app_id).into_iter().skip(KEPT) {
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// Before an update replaces `version`: a copy of what its server saved. `None` when there is nothing to copy.
/// Call it while the app's helpers are held ([`Services::hold`]).
pub fn keep_copy(svcs: &Services, app_id: &str, version: &str) -> MiniResult<Option<PathBuf>> {
    settle(svcs, app_id);
    let src = svcs.data_dir(app_id).join("w");
    if !src.is_dir() {
        return Ok(None);
    }
    let copy = copy_now(svcs.profile(), app_id, version, &src)?;
    prune(svcs.profile(), app_id);
    Ok(Some(copy))
}

/// Put `copy` in the place of what the app has saved now, which is kept as a copy under `now_version` (the answer).
/// Call it while the app's helpers are held.
pub fn put_back(svcs: &Services, app_id: &str, copy: &Path, now_version: &str) -> MiniResult<Option<PathBuf>> {
    let say = "The earlier data could not be put back";
    if !copy.starts_with(copies_root(svcs.profile(), app_id)) || !copy.is_dir() {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{say}: its copy is gone.")).with_detail(json!({ "reason": "data_copy_gone" })));
    }
    settle(svcs, app_id);
    let live = svcs.data_dir(app_id).join("w");
    let fresh = svcs.data_dir(app_id).join(".w-back");
    let _ = std::fs::remove_dir_all(&fresh);
    copy_tree(copy, &fresh).map_err(io(say))?;
    let mut kept = None;
    if live.is_dir() {
        match copy_now(svcs.profile(), app_id, now_version, &live) {
            Ok(copy) => kept = Some(copy),
            Err(e) => {
                let _ = std::fs::remove_dir_all(&fresh);
                return Err(e);
            }
        }
    }
    // Two renames, nothing deleted before the new folder is in place: a stop in between leaves the old one beside it.
    let aside = svcs.data_dir(app_id).join(ASIDE);
    let had = live.is_dir();
    if had {
        let _ = std::fs::remove_dir_all(&aside);
        std::fs::rename(&live, &aside).map_err(io(say))?;
    }
    if let Err(e) = std::fs::rename(&fresh, &live) {
        if had {
            let _ = std::fs::rename(&aside, &live);
        }
        return Err(io(say)(e));
    }
    let _ = std::fs::remove_dir_all(&aside);
    prune(svcs.profile(), app_id);
    Ok(kept)
}

pub fn forget(profile: &Path, app_id: &str) {
    let _ = std::fs::remove_dir_all(copies_root(profile, app_id));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_app_whose_server_cannot_start_here_is_named_before_it_is_added() {
        let app = |confined: bool| -> Manifest {
            serde_json::from_value(json!({
                "schema": "mini.app/v1", "id": "dev.test.stock", "name": "Stock", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"},
                "capabilities": [{"id": "host.service", "commands": ["python3"], "confined": confined}]
            }))
            .unwrap()
        };
        let said = cannot_run(&app(true), false).unwrap();
        assert!(said.starts_with("Stock can't work on this computer."), "{said}");
        assert_eq!(cannot_run(&app(true), true), None);
        assert_eq!(cannot_run(&app(false), false), None, "a helper that is not held starts everywhere");
    }
}
