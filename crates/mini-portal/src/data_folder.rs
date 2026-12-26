//! The data folder holds every team's work, accounts and keys, so it is for the portal's own user.
//!
//! On Unix the folder is made `0700` and the database `0600`; ones that are open to others are closed at the next start.
//! A folder that holds other things too (no portal in it yet, but not empty) keeps its permissions. None of this stops a
//! start: a file system without permissions, or files another user owns, are left as they are.

use std::io;
use std::path::Path;

const DB: &str = "portal.db";

#[cfg(not(unix))]
pub fn prepare(dir: &Path) -> io::Result<()> {
    std::fs::create_dir_all(dir)
}

/// Makes the folder when it is missing, and closes it and the files in it to other users.
#[cfg(unix)]
pub fn prepare(dir: &Path) -> io::Result<()> {
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    let db = dir.join(DB);
    if dir.is_dir() {
        let own = db.exists() || std::fs::read_dir(dir).is_ok_and(|mut d| d.next().is_none());
        if own {
            close(dir, 0o700);
        }
    } else {
        if let Some(parent) = dir.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
    }
    // Made here, empty, since SQLite would make it readable by everyone; its -wal and -shm files take after it.
    let _ = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&db);
    for file in [DB, "portal.db-wal", "portal.db-shm", crate::federation::keys::FILE] {
        close(&dir.join(file), 0o600);
    }
    Ok(())
}

/// Takes from `path` what `mode` does not allow, when it is this process's user's own.
#[cfg(unix)]
fn close(path: &Path, mode: u32) {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let Ok(meta) = std::fs::metadata(path) else { return };
    let now = meta.mode() & 0o7777;
    // The system refuses a change to somebody else's file, except to root, who says so here where /proc does.
    let ours = std::fs::metadata("/proc/self").map_or(true, |me| me.uid() == meta.uid());
    // A sticky folder (/tmp) is shared on purpose.
    if ours && now & 0o1000 == 0 && now & 0o777 & !mode != 0 {
        if let Err(e) = std::fs::set_permissions(path, std::fs::Permissions::from_mode(now & mode)) {
            tracing::warn!(path = %path.display(), error = %e, "the portal's data stays open to other users of this computer");
        }
    }
}
