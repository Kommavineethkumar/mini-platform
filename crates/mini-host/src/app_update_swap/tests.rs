//! The swap, in temporary folders: each install layout, each way an archive can lie, each place a swap can be cut short.

use super::*;
use std::io::Write;

const ELF_OLD: &[u8] = b"\x7fELF old mini";
const ELF_NEW: &[u8] = b"\x7fELF new mini";

fn read(p: &Path) -> Vec<u8> {
    std::fs::read(p).unwrap()
}

/// `<top>/bin/mini` and a launcher file, as `scripts/package-linux.sh` lays the tarball out.
fn tarball(dir: &Path, entries: &[(&str, &[u8])]) -> PathBuf {
    let path = dir.join("Mini-9.9.9-linux-x64.tar.gz");
    let gz = flate2::write::GzEncoder::new(std::fs::File::create(&path).unwrap(), flate2::Compression::fast());
    let mut tar = tar::Builder::new(gz);
    for (name, body) in entries {
        let mut h = tar::Header::new_gnu();
        // Written into the header as bytes, so a test can name what `tar::Builder` itself would refuse (`..`).
        h.as_old_mut().name[..name.len()].copy_from_slice(name.as_bytes());
        h.set_size(body.len() as u64);
        h.set_mode(0o755);
        h.set_entry_type(tar::EntryType::Regular);
        h.set_cksum();
        tar.append(&h, *body).unwrap();
    }
    tar.into_inner().unwrap().finish().unwrap();
    path
}

fn plist(id: &str, version: &str) -> String {
    format!("<?xml version=\"1.0\"?>\n<plist version=\"1.0\"><dict>\n  <key>CFBundleExecutable</key><string>mini</string>\n  <key>CFBundleIdentifier</key><string>{id}</string>\n  <key>CFBundleShortVersionString</key><string>{version}</string>\n</dict></plist>\n")
}

enum Z<'a> {
    File(&'a str, &'a [u8], u32),
    Link(&'a str, &'a str),
}

fn zip_of(dir: &Path, entries: &[Z]) -> PathBuf {
    let path = dir.join("Mini-9.9.9-macos-universal.zip");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
    for e in entries {
        match e {
            Z::File(name, body, mode) => {
                zip.start_file(*name, zip::write::SimpleFileOptions::default().unix_permissions(*mode)).unwrap();
                zip.write_all(body).unwrap();
            }
            Z::Link(name, to) => zip.add_symlink(*name, *to, zip::write::SimpleFileOptions::default()).unwrap(),
        }
    }
    zip.finish().unwrap();
    path
}

fn bundle_zip(dir: &Path, top: &str, id: &str, version: &str) -> PathBuf {
    let info = plist(id, version);
    zip_of(
        dir,
        &[
            Z::File(&format!("{top}/Contents/Info.plist"), info.as_bytes(), 0o644),
            Z::File(&format!("{top}/Contents/MacOS/mini"), b"new mac mini", 0o755),
            Z::File(&format!("{top}/Contents/Resources/Mini.icns"), b"icon", 0o644),
            Z::File("__MACOSX/._Mini Platform.app", b"finder", 0o644),
        ],
    )
}

/// `<root>/prefix/bin/mini`, installed the way `install.sh` does.
fn linux_install(root: &Path) -> Kind {
    let bin = root.join("prefix").join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("mini"), ELF_OLD).unwrap();
    Kind::LinuxBinary { exe: bin.join("mini") }
}

/// `<root>/Applications/Mini Platform.app` holding the old version.
fn mac_install(root: &Path) -> Kind {
    let bundle = root.join("Applications").join("Mini Platform.app");
    std::fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
    std::fs::write(bundle.join("Contents/Info.plist"), plist(BUNDLE_ID, "9.9.8")).unwrap();
    std::fs::write(bundle.join("Contents/MacOS/mini"), b"old mac mini").unwrap();
    Kind::MacApp { bundle }
}

fn mac_program(kind: &Kind) -> Vec<u8> {
    read(&kind.target().unwrap().join("Contents/MacOS/mini"))
}

fn good_tarball(dir: &Path) -> PathBuf {
    tarball(dir, &[("Mini-9.9.9-linux-x64/share/applications/mini.desktop", b"[Desktop Entry]"), ("Mini-9.9.9-linux-x64/bin/mini", ELF_NEW)])
}

// ---------------------------------------------------------------- the swap itself

#[test]
fn replaces_the_installed_program_with_the_staged_verified_one_and_keeps_the_old_copy() {
    let d = tempfile::tempdir().unwrap();

    // The binary install.sh installs, from the tarball.
    let kind = linux_install(d.path());
    let incoming = prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap();
    assert_eq!(read(kind.target().unwrap()), ELF_OLD, "preparing touches nothing installed");
    swap(&kind, &incoming, SwapOptions::default()).unwrap();
    assert_eq!(read(kind.target().unwrap()), ELF_NEW);
    assert_eq!(read(&kind.previous().unwrap()), ELF_OLD, "the old program is kept");
    assert!(!incoming.exists());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(kind.target().unwrap()).unwrap().permissions().mode() & 0o777, 0o755);
    }

    // An AppImage, which is its own download.
    let file = d.path().join("Downloads").join("Mini.AppImage");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, ELF_OLD).unwrap();
    let artifact = d.path().join("Mini-9.9.9-linux-x64.AppImage");
    std::fs::write(&artifact, ELF_NEW).unwrap();
    let kind = Kind::AppImage { file: file.clone() };
    swap(&kind, &prepare(&kind, &artifact, "9.9.9").unwrap(), SwapOptions::default()).unwrap();
    assert_eq!((read(&file), read(&kind.previous().unwrap())), (ELF_NEW.to_vec(), ELF_OLD.to_vec()));
    assert_eq!(read(&artifact), ELF_NEW, "the held download is copied, not moved");

    // A Mac app bundle, from the zip, on a disk that can exchange two folders and on one that cannot.
    for no_exchange in [false, true] {
        let d = tempfile::tempdir().unwrap();
        let kind = mac_install(d.path());
        let incoming = prepare(&kind, &bundle_zip(d.path(), "Mini Platform.app", BUNDLE_ID, "9.9.9"), "9.9.9").unwrap();
        swap(&kind, &incoming, SwapOptions { no_exchange, ..Default::default() }).unwrap();
        assert_eq!(mac_program(&kind), b"new mac mini", "no_exchange={no_exchange}");
        assert!(kind.target().unwrap().join("Contents/Resources/Mini.icns").exists());
        assert_eq!(read(&kind.previous().unwrap().join("Contents/MacOS/mini")), b"old mac mini", "the old bundle is kept");
        assert!(!incoming.exists());
        assert!(!d.path().join("Applications").join("__MACOSX").exists() && !incoming.parent().unwrap().join("__MACOSX").exists(), "Finder metadata is never unpacked");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(kind.target().unwrap().join("Contents/MacOS/mini")).unwrap().permissions().mode() & 0o777, 0o755);
        }
    }
}

#[test]
fn the_copy_kept_from_the_update_before_makes_room_for_this_ones() {
    let d = tempfile::tempdir().unwrap();
    let kind = linux_install(d.path());
    swap(&kind, &prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap(), SwapOptions::default()).unwrap();
    let newer = tarball(d.path(), &[("Mini-9.9.10-linux-x64/bin/mini", b"\x7fELF newest mini")]);
    swap(&kind, &prepare(&kind, &newer, "9.9.10").unwrap(), SwapOptions::default()).unwrap();
    assert_eq!(read(kind.target().unwrap()), b"\x7fELF newest mini");
    assert_eq!(read(&kind.previous().unwrap()), ELF_NEW, "one step back, not two");
}

#[test]
fn a_failed_or_interrupted_swap_leaves_the_old_program_in_place() {
    // Cut short before the new program is in place: the old one runs, for a file and for a bundle, either way of swapping.
    let d = tempfile::tempdir().unwrap();
    let kind = linux_install(d.path());
    let incoming = prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap();
    assert!(swap(&kind, &incoming, SwapOptions { cut_at: Some(CutAt::BeforeCommit), ..Default::default() }).is_err());
    assert_eq!(read(kind.target().unwrap()), ELF_OLD);
    tidy(&kind);
    assert!(!incoming.exists(), "the next start clears what was unpacked");
    assert_eq!(read(kind.target().unwrap()), ELF_OLD);

    for no_exchange in [false, true] {
        let d = tempfile::tempdir().unwrap();
        let kind = mac_install(d.path());
        let incoming = prepare(&kind, &bundle_zip(d.path(), "Mini Platform.app", BUNDLE_ID, "9.9.9"), "9.9.9").unwrap();
        assert!(swap(&kind, &incoming, SwapOptions { cut_at: Some(CutAt::BeforeCommit), no_exchange }).is_err());
        assert_eq!(mac_program(&kind), b"old mac mini");
    }

    // An incoming copy that is not there (removed under us, or never made) fails without touching the program.
    let d = tempfile::tempdir().unwrap();
    let kind = linux_install(d.path());
    let incoming = prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap();
    std::fs::remove_file(&incoming).unwrap();
    assert_eq!(swap(&kind, &incoming, SwapOptions::default()).unwrap_err(), NOT_REPLACEABLE);
    assert_eq!(read(kind.target().unwrap()), ELF_OLD);

    // A download that cannot be unpacked fails in `prepare`, before the swap, and leaves nothing behind.
    let broken = d.path().join("broken.tar.gz");
    std::fs::write(&broken, b"not gzip at all").unwrap();
    assert_eq!(prepare(&kind, &broken, "9.9.9").unwrap_err(), NOT_MINI);
    assert_eq!(read(kind.target().unwrap()), ELF_OLD);
    assert!(!kind.incoming().unwrap().exists());
}

#[test]
fn a_swap_cut_short_after_the_new_program_is_in_place_leaves_a_whole_new_one_that_can_still_go_back() {
    for no_exchange in [false, true] {
        let d = tempfile::tempdir().unwrap();
        let profile = d.path().join("profile");
        let kind = mac_install(d.path());
        let incoming = prepare(&kind, &bundle_zip(d.path(), "Mini Platform.app", BUNDLE_ID, "9.9.9"), "9.9.9").unwrap();
        begin_probation(&profile, "9.9.8", "9.9.9").unwrap();
        assert!(swap(&kind, &incoming, SwapOptions { cut_at: Some(CutAt::AfterCommit), no_exchange }).is_err());
        assert_eq!(mac_program(&kind), b"new mac mini", "never half a program");
        // The new version starts, finds the old bundle under its temporary name and gives it its kept name.
        assert_eq!(on_start(&profile, "9.9.9", &kind), Start::OnProbation);
        assert_eq!(read(&kind.previous().unwrap().join("Contents/MacOS/mini")), b"old mac mini");
        // It never confirms: the second start goes back.
        assert!(matches!(on_start(&profile, "9.9.9", &kind), Start::RolledBack(_)));
        assert_eq!(mac_program(&kind), b"old mac mini");
    }
}

/// A disk that cannot exchange two folders in one step moves the old bundle away and then the new one in. Cut between
/// the two there is no app where the person's Dock points. The old bundle is put back by the next start, or by the next
/// install before it does anything else.
#[test]
fn a_bundle_swap_cut_between_its_two_renames_gets_the_old_app_back() {
    let half_done = |d: &Path, profile: &Path| {
        let kind = mac_install(d);
        let incoming = prepare(&kind, &bundle_zip(d, "Mini Platform.app", BUNDLE_ID, "9.9.9"), "9.9.9").unwrap();
        begin_probation(profile, "9.9.8", "9.9.9").unwrap();
        assert!(swap(&kind, &incoming, SwapOptions { cut_at: Some(CutAt::BetweenRenames), no_exchange: true }).is_err());
        assert!(!kind.target().unwrap().exists(), "the half-done state: no bundle in place");
        assert_eq!(read(&kind.previous().unwrap().join("Contents/MacOS/mini")), b"old mac mini");
        kind
    };

    // The old version starts (from wherever it still runs): the bundle is back, the probation and the leftovers are gone.
    let d = tempfile::tempdir().unwrap();
    let profile = d.path().join("profile");
    let kind = half_done(d.path(), &profile);
    assert_eq!(on_start(&profile, "9.9.8", &kind), Start::Nothing);
    assert_eq!(mac_program(&kind), b"old mac mini");
    assert!(probation(&profile).is_none());
    assert!(!kind.incoming().unwrap().exists() && !kind.previous().unwrap().exists());

    // No probation on record (it could not be written, or was cleared): a start still puts the bundle back.
    let d = tempfile::tempdir().unwrap();
    let profile = d.path().join("profile");
    let kind = half_done(d.path(), &profile);
    end_probation(&profile);
    assert_eq!(on_start(&profile, "9.9.8", &kind), Start::Nothing);
    assert_eq!(mac_program(&kind), b"old mac mini");

    // The next install finds it too: it restores the old app first, then installs over it as usual.
    let d = tempfile::tempdir().unwrap();
    let profile = d.path().join("profile");
    let kind = half_done(d.path(), &profile);
    let incoming = prepare(&kind, &bundle_zip(d.path(), "Mini Platform.app", BUNDLE_ID, "9.9.9"), "9.9.9").unwrap();
    assert_eq!(mac_program(&kind), b"old mac mini", "back in place before anything is replaced");
    swap(&kind, &incoming, SwapOptions { no_exchange: true, ..Default::default() }).unwrap();
    assert_eq!(mac_program(&kind), b"new mac mini");
    assert_eq!(read(&kind.previous().unwrap().join("Contents/MacOS/mini")), b"old mac mini");

    // A bundle that is in place is never touched by this: the kept copy stays the kept copy.
    assert!(!restore_missing(&kind));
    assert_eq!(mac_program(&kind), b"new mac mini");
    // Something that is not a real folder under the kept name is not moved into place.
    let d = tempfile::tempdir().unwrap();
    let kind = mac_install(d.path());
    let dir = kind.previous().unwrap().parent().unwrap().to_path_buf();
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join(PREVIOUS), b"a file, not an app").unwrap();
    std::fs::remove_dir_all(kind.target().unwrap()).unwrap();
    assert!(!restore_missing(&kind));
    assert!(!kind.target().unwrap().exists());
}

/// The folder the swap works in sits beside the program, where another account may be able to write (a shared
/// `/Applications`, a group-writable prefix). One that somebody else made, or that others can write into, is not used:
/// whoever controls it could change the incoming program between its checks and the swap.
#[cfg(unix)]
#[test]
fn a_swap_folder_that_others_can_write_is_refused() {
    use std::os::unix::fs::PermissionsExt;
    for mode in [0o777, 0o775, 0o720, 0o702] {
        let d = tempfile::tempdir().unwrap();
        let kind = linux_install(d.path());
        let dir = kind.previous().unwrap().parent().unwrap().to_path_buf();
        std::fs::create_dir(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(mode)).unwrap();
        assert_eq!(prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap_err(), NOT_REPLACEABLE, "{mode:o}");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "{mode:o}: nothing was unpacked there");
        assert_eq!(roll_back(&kind).unwrap_err(), NOT_REPLACEABLE, "{mode:o}");
        assert_eq!(read(kind.target().unwrap()), ELF_OLD);
        // Ours alone again (others may look, as with the folder Mini makes itself or one from an earlier version): used.
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        let incoming = prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap();
        swap(&kind, &incoming, SwapOptions::default()).unwrap();
        assert_eq!(read(kind.target().unwrap()), ELF_NEW);
    }
    // The owner is checked as well as the mode.
    assert!(owned_and_private(1000, 0o40700, 1000));
    assert!(owned_and_private(1000, 0o40755, 1000));
    assert!(!owned_and_private(1001, 0o40700, 1000), "made by another account");
    assert!(!owned_and_private(0, 0o40755, 1000), "made by root for an account that is not root");
    assert!(!owned_and_private(1000, 0o40770, 1000));
}

// ---------------------------------------------------------------- probation and roll back

#[test]
fn rolls_back_when_the_new_version_does_not_confirm_it_started() {
    let d = tempfile::tempdir().unwrap();
    let profile = d.path().join("profile");
    let kind = linux_install(d.path());
    let incoming = prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap();
    begin_probation(&profile, "9.9.8", "9.9.9").unwrap();
    swap(&kind, &incoming, SwapOptions::default()).unwrap();

    assert_eq!(on_start(&profile, "9.9.9", &kind), Start::OnProbation, "the first start of the new version");
    assert_eq!(read(kind.target().unwrap()), ELF_NEW);
    // It ended without confirming (a crash, a window that never came up). The next start puts the old program back.
    let note = RolledBack { failed: "9.9.9".into(), kept: "9.9.8".into() };
    assert_eq!(on_start(&profile, "9.9.9", &kind), Start::RolledBack(note.clone()));
    assert_eq!(read(kind.target().unwrap()), ELF_OLD);
    assert!(probation(&profile).is_none());
    assert_eq!(rolled_back(&profile), Some(note), "the person is told why they are on the old version");
    // The old version starts as usual.
    assert_eq!(on_start(&profile, "9.9.8", &kind), Start::Nothing);
    assert_eq!(read(kind.target().unwrap()), ELF_OLD);
}

#[test]
fn a_new_version_that_confirms_it_started_stays() {
    let d = tempfile::tempdir().unwrap();
    let profile = d.path().join("profile");
    let kind = linux_install(d.path());
    let incoming = prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap();
    begin_probation(&profile, "9.9.8", "9.9.9").unwrap();
    swap(&kind, &incoming, SwapOptions::default()).unwrap();

    assert!(!confirm_started(&profile, "9.9.8"), "only the new version can confirm");
    assert_eq!(on_start(&profile, "9.9.9", &kind), Start::OnProbation);
    assert!(confirm_started(&profile, "9.9.9"));
    assert!(!confirm_started(&profile, "9.9.9"), "once");
    for _ in 0..3 {
        assert_eq!(on_start(&profile, "9.9.9", &kind), Start::Nothing);
    }
    assert_eq!(read(kind.target().unwrap()), ELF_NEW);
    assert_eq!(read(&kind.previous().unwrap()), ELF_OLD, "the old copy is still kept");
}

#[test]
fn a_probation_for_a_swap_that_never_landed_is_cleared_by_the_old_version() {
    let d = tempfile::tempdir().unwrap();
    let profile = d.path().join("profile");
    let kind = linux_install(d.path());
    let incoming = prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap();
    begin_probation(&profile, "9.9.8", "9.9.9").unwrap();
    assert!(swap(&kind, &incoming, SwapOptions { cut_at: Some(CutAt::BeforeCommit), ..Default::default() }).is_err());
    for _ in 0..2 {
        assert_eq!(on_start(&profile, "9.9.8", &kind), Start::Nothing);
    }
    assert!(probation(&profile).is_none());
    assert!(!incoming.exists());
    assert_eq!(read(kind.target().unwrap()), ELF_OLD);
}

#[test]
fn a_roll_back_with_nothing_kept_says_so_and_is_not_tried_again() {
    let d = tempfile::tempdir().unwrap();
    let profile = d.path().join("profile");
    let kind = linux_install(d.path());
    begin_probation(&profile, "9.9.8", "9.9.9").unwrap();
    assert_eq!(on_start(&profile, "9.9.9", &kind), Start::OnProbation);
    assert!(matches!(on_start(&profile, "9.9.9", &kind), Start::RollBackFailed(_)));
    assert_eq!(on_start(&profile, "9.9.9", &kind), Start::Nothing);
    assert_eq!(read(kind.target().unwrap()), ELF_OLD, "the program in place is left alone");
}

// ---------------------------------------------------------------- what is refused

#[test]
fn no_downgrade_and_no_reinstall_of_the_same_version() {
    assert!(ensure_newer("0.3.0", "0.3.1").is_ok());
    assert!(ensure_newer("0.3.1-beta.2", "0.3.1").is_ok());
    for (current, new) in [("0.3.1", "0.3.0"), ("0.3.1", "0.3.1"), ("0.3.1", "0.3.1-beta.2"), ("0.3.1", "junk"), ("junk", "0.3.1")] {
        assert!(ensure_newer(current, new).unwrap_err().contains("not newer"), "{current} -> {new}");
    }
}

#[test]
fn an_archive_entry_that_would_land_outside_mini_refuses_the_whole_archive() {
    let d = tempfile::tempdir().unwrap();
    let kind = linux_install(d.path());
    for bad in ["../bin/mini", "Mini-9.9.9-linux-x64/../../escaped", "/etc/cron.d/mini"] {
        let t = tarball(d.path(), &[("Mini-9.9.9-linux-x64/bin/mini", ELF_NEW), (bad, b"evil")]);
        assert_eq!(prepare(&kind, &t, "9.9.9").unwrap_err(), UNSAFE_ARCHIVE, "{bad}");
        assert!(!kind.incoming().unwrap().exists(), "{bad}: nothing is left unpacked");
    }
    assert!(!d.path().join("escaped").exists() && !d.path().join("prefix").join("escaped").exists());
    // Two programs, or none, is not a Mini tarball.
    let twice = tarball(d.path(), &[("a/bin/mini", ELF_NEW), ("b/bin/mini", ELF_NEW)]);
    assert_eq!(prepare(&kind, &twice, "9.9.9").unwrap_err(), UNSAFE_ARCHIVE);
    let none = tarball(d.path(), &[("a/share/doc/readme", b"hello")]);
    assert_eq!(prepare(&kind, &none, "9.9.9").unwrap_err(), NOT_MINI);
    // A program that is not a program.
    let text = tarball(d.path(), &[("a/bin/mini", b"#!/bin/sh\nrm -rf ~\n")]);
    assert_eq!(prepare(&kind, &text, "9.9.9").unwrap_err(), NOT_MINI);
    assert_eq!(read(kind.target().unwrap()), ELF_OLD);

    let d = tempfile::tempdir().unwrap();
    let kind = mac_install(d.path());
    let info = plist(BUNDLE_ID, "9.9.9");
    let good = [Z::File("Mini Platform.app/Contents/Info.plist", info.as_bytes(), 0o644), Z::File("Mini Platform.app/Contents/MacOS/mini", b"new", 0o755)];
    for bad in ["../escaped", "Mini Platform.app/../../escaped", "/tmp/escaped", "Mini Platform.app/Contents\\..\\..\\escaped", "C:/escaped"] {
        let mut entries: Vec<Z> = good.iter().map(|z| match z { Z::File(n, b, m) => Z::File(n, b, *m), Z::Link(n, t) => Z::Link(n, t) }).collect();
        entries.push(Z::File(bad, b"evil", 0o644));
        let err = prepare(&kind, &zip_of(d.path(), &entries), "9.9.9").unwrap_err();
        assert!(err == UNSAFE_ARCHIVE || err == NOT_MINI, "{bad}: {err}");
        assert!(!kind.incoming().unwrap().exists(), "{bad}");
    }
    assert!(!d.path().join("escaped").exists() && !d.path().join("Applications").join("escaped").exists());
    assert_eq!(mac_program(&kind), b"old mac mini");
}

#[test]
fn a_symlink_in_an_archive_is_refused_not_followed() {
    let d = tempfile::tempdir().unwrap();
    let kind = mac_install(d.path());
    let info = plist(BUNDLE_ID, "9.9.9");
    let z = zip_of(
        d.path(),
        &[
            Z::File("Mini Platform.app/Contents/Info.plist", info.as_bytes(), 0o644),
            Z::Link("Mini Platform.app/Contents/MacOS", "/tmp"),
            Z::File("Mini Platform.app/Contents/MacOS/mini", b"new", 0o755),
        ],
    );
    assert_eq!(prepare(&kind, &z, "9.9.9").unwrap_err(), UNSAFE_ARCHIVE);

    // In a tarball, a link named like the program is not the program.
    let kind = linux_install(d.path());
    let path = d.path().join("link.tar.gz");
    let mut tar = tar::Builder::new(flate2::write::GzEncoder::new(std::fs::File::create(&path).unwrap(), flate2::Compression::fast()));
    let mut h = tar::Header::new_gnu();
    h.set_entry_type(tar::EntryType::Symlink);
    h.set_size(0);
    tar.append_link(&mut h, "top/bin/mini", "/bin/sh").unwrap();
    tar.into_inner().unwrap().finish().unwrap();
    assert_eq!(prepare(&kind, &path, "9.9.9").unwrap_err(), UNSAFE_ARCHIVE);
    assert_eq!(read(kind.target().unwrap()), ELF_OLD);
}

#[cfg(unix)]
#[test]
fn a_symlink_where_the_swap_works_is_never_followed_out_of_the_install_folder() {
    // The private folder beside the program is a link to somewhere else: nothing is unpacked there.
    let d = tempfile::tempdir().unwrap();
    let kind = linux_install(d.path());
    let elsewhere = d.path().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, kind.previous().unwrap().parent().unwrap()).unwrap();
    assert_eq!(prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap_err(), NOT_REPLACEABLE);
    assert_eq!(std::fs::read_dir(&elsewhere).unwrap().count(), 0);
    assert_eq!(roll_back(&kind).unwrap_err(), NOT_REPLACEABLE);

    // The installed program is itself a link (to a shared copy, say): the thing it points at is not replaced.
    let d = tempfile::tempdir().unwrap();
    let real = d.path().join("shared-mini");
    std::fs::write(&real, ELF_OLD).unwrap();
    let bin = d.path().join("prefix").join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::os::unix::fs::symlink(&real, bin.join("mini")).unwrap();
    let kind = Kind::LinuxBinary { exe: bin.join("mini") };
    assert_eq!(prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap_err(), NOT_REPLACEABLE);
    assert_eq!(read(&real), ELF_OLD);

    // A link left under the incoming name is removed as a link, not followed.
    let d = tempfile::tempdir().unwrap();
    let kind = linux_install(d.path());
    let keep = d.path().join("keep");
    std::fs::create_dir_all(&keep).unwrap();
    std::fs::write(keep.join("file"), b"mine").unwrap();
    let swap_dir = kind.previous().unwrap().parent().unwrap().to_path_buf();
    std::fs::create_dir(&swap_dir).unwrap();
    std::os::unix::fs::symlink(&keep, swap_dir.join(INCOMING)).unwrap();
    let incoming = prepare(&kind, &good_tarball(d.path()), "9.9.9").unwrap();
    assert_eq!(read(&incoming), ELF_NEW);
    assert_eq!(read(&keep.join("file")), b"mine");
}

#[test]
fn a_bundle_that_is_not_this_mini_is_refused() {
    let d = tempfile::tempdir().unwrap();
    let kind = mac_install(d.path());
    let cases = [("Mini Platform.app", "com.evil.App", "9.9.9"), ("Mini Platform.app", BUNDLE_ID, "9.9.7"), ("Other.app", BUNDLE_ID, "9.9.9")];
    for (top, id, version) in cases {
        assert_eq!(prepare(&kind, &bundle_zip(d.path(), top, id, version), "9.9.9").unwrap_err(), NOT_MINI, "{top} {id} {version}");
    }
    // Two bundles in one archive.
    let info = plist(BUNDLE_ID, "9.9.9");
    let two = zip_of(d.path(), &[Z::File("Mini Platform.app/Contents/Info.plist", info.as_bytes(), 0o644), Z::File("Mini.app/Contents/Info.plist", info.as_bytes(), 0o644)]);
    assert_eq!(prepare(&kind, &two, "9.9.9").unwrap_err(), NOT_MINI);
    // The earlier bundle name is still Mini; the installed bundle keeps its own name, as install.sh does.
    let incoming = prepare(&kind, &bundle_zip(d.path(), "Mini.app", BUNDLE_ID, "9.9.9"), "9.9.9").unwrap();
    swap(&kind, &incoming, SwapOptions::default()).unwrap();
    assert_eq!(mac_program(&kind), b"new mac mini");
}

// ---------------------------------------------------------------- how Mini is installed

#[test]
fn each_install_layout_is_told_apart() {
    let yes = |_: &Path| true;
    let no = |_: &Path| false;
    let none = AppImageEnv::default();
    let p = Path::new;

    // macOS
    let app = p("/Applications/Mini Platform.app/Contents/MacOS/mini");
    assert_eq!(detect("macos", app, &none, &yes), Kind::MacApp { bundle: "/Applications/Mini Platform.app".into() });
    assert_eq!(detect("macos", p("/Users/a/Applications/Mini.app/Contents/MacOS/mini"), &none, &yes), Kind::MacApp { bundle: "/Users/a/Applications/Mini.app".into() });
    assert_eq!(detect("macos", app, &none, &no), Kind::Manual(Manual::ReadOnly));
    assert_eq!(detect("macos", p("/Volumes/Mini/Mini Platform.app/Contents/MacOS/mini"), &none, &no), Kind::Manual(Manual::ReadOnly));
    let translocated = p("/private/var/folders/xy/T/AppTranslocation/0A1B/d/Mini Platform.app/Contents/MacOS/mini");
    assert_eq!(detect("macos", translocated, &none, &yes), Kind::Manual(Manual::Translocated));
    assert_eq!(detect("macos", p("/Users/a/src/mini/target/release/mini"), &none, &yes), Kind::Manual(Manual::NotARelease));
    assert_eq!(detect("macos", p("/Applications/Other.app/Contents/MacOS/mini"), &none, &yes), Kind::Manual(Manual::NotARelease));

    // Linux
    assert_eq!(detect("linux", p("/home/a/.local/bin/mini"), &none, &yes), Kind::LinuxBinary { exe: "/home/a/.local/bin/mini".into() });
    assert_eq!(detect("linux", p("/home/a/.local/bin/mini"), &none, &no), Kind::Manual(Manual::ReadOnly));
    for system in ["/usr/bin/mini", "/usr/local/bin/mini", "/opt/mini/bin/mini", "/snap/mini/1/bin/mini", "/app/bin/mini", "/nix/store/x-mini/bin/mini"] {
        assert_eq!(detect("linux", p(system), &none, &yes), Kind::Manual(Manual::SystemPackage), "{system}: even run as root");
    }
    assert_eq!(detect("linux", p("/home/a/src/mini/target/debug/mini"), &none, &yes), Kind::Manual(Manual::NotARelease));
    assert_eq!(detect("linux", p("/home/a/bin/mini-old"), &none, &yes), Kind::Manual(Manual::NotARelease));
    let image = AppImageEnv { appimage: Some("/home/a/Apps/Mini.AppImage".into()), appdir: Some("/tmp/.mount_MiniAb".into()) };
    assert_eq!(detect("linux", p("/tmp/.mount_MiniAb/usr/bin/mini"), &image, &yes), Kind::AppImage { file: "/home/a/Apps/Mini.AppImage".into() });
    assert_eq!(detect("linux", p("/tmp/.mount_MiniAb/usr/bin/mini"), &image, &no), Kind::Manual(Manual::ReadOnly));
    // Started from a terminal that is itself an AppImage: its file is not Mini's to replace.
    assert_eq!(detect("linux", p("/home/a/.local/bin/mini"), &image, &yes), Kind::LinuxBinary { exe: "/home/a/.local/bin/mini".into() });
    let half = AppImageEnv { appimage: Some("/home/a/Apps/Other.AppImage".into()), appdir: None };
    assert_eq!(detect("linux", p("/usr/bin/mini"), &half, &yes), Kind::Manual(Manual::SystemPackage));

    // Windows: never swapped here.
    let d = tempfile::tempdir().unwrap();
    let exe = d.path().join("mini.exe");
    assert_eq!(detect("windows", &exe, &none, &yes), Kind::Manual(Manual::WindowsPortable));
    std::fs::write(d.path().join("uninstall.exe"), b"").unwrap();
    assert_eq!(detect("windows", &exe, &none, &yes), Kind::Manual(Manual::WindowsSetup));
    assert_eq!(detect("freebsd", p("/home/a/.local/bin/mini"), &none, &yes), Kind::Manual(Manual::NotARelease));
}

#[test]
fn an_install_the_swap_cannot_do_safely_is_never_attempted_and_says_what_to_do_instead() {
    let d = tempfile::tempdir().unwrap();
    let artifact = d.path().join("anything");
    std::fs::write(&artifact, ELF_NEW).unwrap();
    for why in [Manual::SystemPackage, Manual::ReadOnly, Manual::Translocated, Manual::WindowsSetup, Manual::WindowsPortable, Manual::NotARelease] {
        let kind = Kind::Manual(why);
        assert!(kind.target().is_none());
        assert_eq!(prepare(&kind, &artifact, "9.9.9").unwrap_err(), NOT_REPLACEABLE);
        assert_eq!(roll_back(&kind).unwrap_err(), NOT_REPLACEABLE);
        let help = why.help("9.9.9", None);
        assert!(help.ends_with('.') && !help.contains('!'), "{help}");
    }
    assert!(Manual::SystemPackage.help("0.3.1", None).contains("sudo apt install ./mini_0.3.1-1_amd64.deb"));
    assert!(Manual::Translocated.help("0.3.1", None).contains("Applications folder"));
    let held = Manual::WindowsSetup.help("0.3.1", Some(Path::new("C:\\Users\\a\\updates")));
    assert!(held.contains("Mini-0.3.1-windows-x64-setup.exe") && held.contains("C:\\Users\\a\\updates"), "{held}");
    assert!(Manual::WindowsPortable.help("0.3.1", None).contains("install.ps1"));
    assert!(Manual::WindowsSetup.uses_download() && !Manual::SystemPackage.uses_download());
}

#[test]
fn the_download_is_the_file_this_install_is_replaced_from() {
    let binary = Kind::LinuxBinary { exe: "/home/a/.local/bin/mini".into() };
    assert_eq!(artifact_name(&binary, "0.3.1", "linux", "x86_64").as_deref(), Some("Mini-0.3.1-linux-x64.tar.gz"));
    assert_eq!(artifact_name(&binary, "0.3.1", "linux", "aarch64").as_deref(), Some("Mini-0.3.1-linux-arm64.tar.gz"));
    assert_eq!(artifact_name(&binary, "0.3.1", "linux", "riscv64"), None);
    let image = Kind::AppImage { file: "/home/a/Mini.AppImage".into() };
    assert_eq!(artifact_name(&image, "0.3.1", "linux", "x86_64").as_deref(), Some("Mini-0.3.1-linux-x64.AppImage"));
    let mac = Kind::MacApp { bundle: "/Applications/Mini Platform.app".into() };
    assert_eq!(artifact_name(&mac, "0.3.1", "macos", "aarch64").as_deref(), Some("Mini-0.3.1-macos-universal.zip"));
    assert_eq!(artifact_name(&Kind::Manual(Manual::WindowsSetup), "0.3.1", "windows", "x86_64").as_deref(), Some("Mini-0.3.1-windows-x64-setup.exe"));
}

#[test]
fn a_folder_is_writable_when_a_file_can_be_made_in_it() {
    let d = tempfile::tempdir().unwrap();
    assert!(dir_writable(d.path()));
    assert!(!dir_writable(&d.path().join("missing")));
    assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 0, "the check leaves nothing behind");
}
