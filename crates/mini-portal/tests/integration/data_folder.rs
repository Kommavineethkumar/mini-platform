//! The data folder is the portal's own: nobody else on the computer opens it, or the database and keys inside.
#![cfg(unix)]

use crate::common::*;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

fn mode(p: &Path) -> u32 {
    std::fs::metadata(p).unwrap().permissions().mode() & 0o777
}

fn set(p: &Path, mode: u32) {
    std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode)).unwrap();
}

#[test]
fn a_new_data_folder_and_its_database_are_for_the_portals_user_only() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("made/portal");
    let p = start_at(&data, false, vec![]);
    world(&p);
    assert_eq!(mode(&data), 0o700);
    for f in ["portal.db", "portal.db-wal", "portal.db-shm"] {
        assert_eq!(mode(&data.join(f)), 0o600, "{f}");
    }
}

#[test]
fn starting_again_closes_a_data_folder_that_was_open_to_others() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("portal");
    drop(start_at(&data, false, vec![]));
    std::fs::write(data.join("federation-keys.json"), "{\"keys\":[]}").unwrap();
    set(&data, 0o755);
    set(&data.join("portal.db"), 0o644);
    set(&data.join("federation-keys.json"), 0o644);
    let _p = start_at(&data, false, vec![]);
    assert_eq!(mode(&data), 0o700);
    assert_eq!(mode(&data.join("portal.db")), 0o600);
    assert_eq!(mode(&data.join("federation-keys.json")), 0o600);
}

#[test]
fn a_folder_that_holds_other_things_keeps_its_own_permissions() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("shared");
    std::fs::create_dir(&data).unwrap();
    std::fs::write(data.join("notes.txt"), "someone else's").unwrap();
    set(&data, 0o755);
    let _p = start_at(&data, false, vec![]);
    assert_eq!(mode(&data), 0o755);
    assert_eq!(mode(&data.join("portal.db")), 0o600);
}
