//! Install and restart, on a real host with a temporary profile and a temporary install folder. The network, the release
//! key and the install kind are given; the checks, the swap and the probation are the real ones.

use super::*;
use crate::app_update_stage::tests::{hash, host_with_newer, pubkey_line, sign_for, signing, Fake};
use crate::app_update_stage::StageRecord;
use crate::app_update_swap::Manual;
use ed25519_dalek::Signer;

const OLD: &[u8] = b"\x7fELF the Mini that is installed";
const NEW: &[u8] = b"\x7fELF the Mini from the release";
const V: &str = "99.0.0";
const BASE: &str = "https://github.com/acme/mini/releases/download/v99.0.0";
const OS: &str = "linux";
const ARCH: &str = "x86_64";
const NAME: &str = "Mini-99.0.0-linux-x64.tar.gz";

/// `INSTALLING` and `INSTALLED` belong to the process, so these tests take turns.
static TURN: Mutex<()> = Mutex::new(());

fn turn() -> std::sync::MutexGuard<'static, ()> {
    let guard = TURN.lock().unwrap_or_else(|e| e.into_inner());
    *INSTALLED.lock().unwrap() = None;
    guard
}

fn tarball(program: &[u8]) -> Vec<u8> {
    let mut tar = tar::Builder::new(flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast()));
    let mut h = tar::Header::new_gnu();
    h.set_size(program.len() as u64);
    h.set_mode(0o755);
    h.set_cksum();
    tar.append_data(&mut h, "Mini-99.0.0-linux-x64/bin/mini", program).unwrap();
    tar.into_inner().unwrap().finish().unwrap()
}

/// A release of 99.0.0 whose signed list names `file` as the tarball.
fn release(file: &[u8]) -> Fake {
    let sums = format!("{}  {NAME}\n", hash(file));
    let mut f = Fake::default();
    f.bodies.insert(format!("{BASE}/SHA256SUMS.minisig"), sign_for(sums.as_bytes(), true, "Mini v99.0.0").into_bytes());
    f.bodies.insert(format!("{BASE}/SHA256SUMS"), sums.into_bytes());
    f.bodies.insert(format!("{BASE}/{NAME}"), file.to_vec());
    f
}

fn pass(_: &Kind, _: &Path, _: &str) -> Result<(), String> {
    Ok(())
}

fn rewrite_record(w: &World, sha: String) {
    app_update::update(&w.state, |s| s.stage = Some(StageRecord { version: V.into(), stage: Stage::Ready, name: Some(NAME.into()), sha256: Some(sha), error: None }));
}

struct World {
    _profile: tempfile::TempDir,
    _install: tempfile::TempDir,
    state: S,
    available: Available,
    kind: Kind,
    key: String,
}

impl World {
    /// A host that knows about 99.0.0, and Mini installed the way install.sh does, in a temporary prefix.
    fn new() -> World {
        let (profile, state, available) = host_with_newer();
        let install = tempfile::tempdir().unwrap();
        let bin = install.path().join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("mini"), OLD).unwrap();
        World { _profile: profile, _install: install, state, available, kind: Kind::LinuxBinary { exe: bin.join("mini") }, key: pubkey_line() }
    }

    /// Download and check the release, as "Download update" does.
    fn downloaded() -> World {
        let w = World::new();
        stage::begin(&w.state, Some(&w.key)).unwrap();
        let name = swap::artifact_name(&w.kind, V, OS, ARCH);
        stage::finish_as(&w.state, &w.available, "acme/mini", Some(&w.key), name, &release(&tarball(NEW)));
        assert_eq!(app_update::status(&w.state)["stage"]["state"], "ready");
        w
    }

    fn setup(&self) -> Setup<'_> {
        Setup { kind: &self.kind, desktop: true, pubkey: Some(&self.key), current: app_update::current_version(), os: OS, arch: ARCH, preflight: &pass }
    }

    fn install(&self) -> MiniResult<String> {
        install_with(&self.state, &self.setup())
    }

    fn program(&self) -> Vec<u8> {
        std::fs::read(self.kind.target().unwrap()).unwrap()
    }

    fn held(&self) -> PathBuf {
        stage::dir_for(&self.state.profile, V)
    }

    /// Nothing was replaced, no probation started, and nothing is left unpacked beside the program.
    fn assert_untouched(&self, why: &str) {
        assert_eq!(self.program(), OLD, "{why}: the installed program");
        assert!(swap::probation(&self.state.profile).is_none(), "{why}: no probation");
        assert!(!self.kind.incoming().unwrap().exists(), "{why}: nothing left unpacked");
        assert!(!self.kind.previous().unwrap().exists(), "{why}: no swap happened");
        assert!(installed().is_none(), "{why}");
    }

    fn reason(&self, e: &MiniError) -> String {
        e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or_default().to_string()
    }
}

#[test]
fn install_and_restart_replaces_the_installed_program_with_the_verified_download_and_keeps_the_old_copy() {
    let _t = turn();
    let w = World::downloaded();
    let mut rx = w.state.events.subscribe();
    let before = app_update::status(&w.state);
    assert_eq!(before["install"]["installed"], Value::Null);

    assert_eq!(w.install().unwrap(), V);
    assert_eq!(w.program(), NEW);
    assert_eq!(std::fs::read(w.kind.previous().unwrap()).unwrap(), OLD, "the old program is kept beside it");
    let p = swap::probation(&w.state.profile).unwrap();
    assert_eq!((p.from.as_str(), p.to.as_str(), p.launches), (app_update::current_version(), V, 0), "the new version is on probation");
    assert_eq!(app_update::status(&w.state)["install"]["installed"], V);
    let mut told = false;
    while let Ok(e) = rx.try_recv() {
        told |= e.kind == "app.update.installed" && e.payload["version"] == V;
    }
    assert!(told, "the desktop is told to restart");
    // A second press must not swap again: that would replace the kept old copy with the new program.
    assert_eq!(w.reason(&w.install().unwrap_err()), "installed");
    assert_eq!(std::fs::read(w.kind.previous().unwrap()).unwrap(), OLD);
}

#[test]
fn an_unverified_artifact_is_never_installed() {
    let _t = turn();
    let evil = tarball(b"\x7fELF not what the project released");
    let resigned_sums = format!("{}  {NAME}\n", hash(&evil));
    let other_key = ed25519_dalek::SigningKey::from_bytes(&[9u8; 32]);
    let by_other_key = {
        // A complete, well-formed minisign signature over the rewritten list, from a key that is not the release key.
        let sig = other_key.sign(resigned_sums.as_bytes()).to_bytes();
        let raw = [b"Ed".as_slice(), b"01234567", &sig].concat();
        let global = other_key.sign(&[sig.as_slice(), b"Mini v99.0.0".as_slice()].concat()).to_bytes();
        let b64 = |b: &[u8]| base64::Engine::encode(&base64::engine::general_purpose::STANDARD, b);
        format!("untrusted comment: signature\n{}\ntrusted comment: Mini v99.0.0\n{}\n", b64(&raw), b64(&global))
    };
    assert_ne!(other_key.verifying_key(), signing().verifying_key());

    type Tamper = Box<dyn Fn(&World)>;
    let cases: Vec<(&str, Tamper)> = vec![
        ("the file changed after it was checked", Box::new(|w| std::fs::write(w.held().join(NAME), tarball(b"\x7fELF not what the project released")).unwrap())),
        (
            "the file, the list and the record all rewritten to agree, without the release key",
            Box::new({
                let (evil, sums) = (evil.clone(), resigned_sums.clone());
                move |w| {
                    std::fs::write(w.held().join(NAME), &evil).unwrap();
                    std::fs::write(w.held().join("SHA256SUMS"), &sums).unwrap();
                    rewrite_record(w, hash(&evil));
                }
            }),
        ),
        (
            "the same, signed properly by another key",
            Box::new({
                let (evil, sums, sig) = (evil.clone(), resigned_sums.clone(), by_other_key.clone());
                move |w| {
                    std::fs::write(w.held().join(NAME), &evil).unwrap();
                    std::fs::write(w.held().join("SHA256SUMS"), &sums).unwrap();
                    std::fs::write(w.held().join("SHA256SUMS.minisig"), &sig).unwrap();
                    rewrite_record(w, hash(&evil));
                }
            }),
        ),
        (
            "a list the release key signed, but for an older release",
            Box::new({
                let (evil, sums) = (evil.clone(), resigned_sums.clone());
                move |w| {
                    std::fs::write(w.held().join(NAME), &evil).unwrap();
                    std::fs::write(w.held().join("SHA256SUMS.minisig"), sign_for(sums.as_bytes(), true, "Mini v98.0.0")).unwrap();
                    std::fs::write(w.held().join("SHA256SUMS"), &sums).unwrap();
                    rewrite_record(w, hash(&evil));
                }
            }),
        ),
        ("the signature is gone (a download from before the list was kept)", Box::new(|w| std::fs::remove_file(w.held().join("SHA256SUMS.minisig")).unwrap())),
        ("the list is gone", Box::new(|w| std::fs::remove_file(w.held().join("SHA256SUMS")).unwrap())),
        ("the file is gone", Box::new(|w| std::fs::remove_file(w.held().join(NAME)).unwrap())),
        (
            "the record names a file outside the held folder",
            Box::new(|w| {
                app_update::update(&w.state, |s| {
                    if let Some(r) = s.stage.as_mut() {
                        r.name = Some("../../../etc/passwd".into());
                    }
                })
            }),
        ),
    ];
    for (why, tamper) in cases {
        let w = World::downloaded();
        tamper(&w);
        let err = w.install().unwrap_err();
        assert_eq!((err.code, w.reason(&err).as_str()), (ErrorCode::Conflict, "not_verified"), "{why}: {}", err.message);
        w.assert_untouched(why);
        let status = app_update::status(&w.state);
        assert_eq!(status["stage"]["state"], "failed", "{why}");
        assert!(status["stage"]["error"].as_str().unwrap().contains("Download"), "{why}: the row says to download it again");
        assert!(!w.held().exists(), "{why}: the file that failed its check is discarded");
    }

    // A build with no release key cannot check anything, so it installs nothing.
    let w = World::downloaded();
    let err = install_with(&w.state, &Setup { pubkey: None, ..w.setup() }).unwrap_err();
    assert_eq!(w.reason(&err), "not_verified");
    w.assert_untouched("no key");
    let w = World::downloaded();
    let err = install_with(&w.state, &Setup { pubkey: Some("  "), ..w.setup() }).unwrap_err();
    assert_eq!(w.reason(&err), "not_verified");
    w.assert_untouched("an empty key");

    // The AppImage is a signed Mini too, but it is not what a tarball install is replaced from.
    let w = World::downloaded();
    let err = install_with(&w.state, &Setup { kind: &Kind::AppImage { file: w.kind.target().unwrap().to_path_buf() }, ..w.setup() }).unwrap_err();
    assert_eq!((w.reason(&err).as_str(), err.message.as_str()), ("not_verified", WRONG_FILE));
    w.assert_untouched("the wrong release file");
}

#[test]
fn nothing_is_installed_before_a_download_without_a_newer_version_or_as_a_downgrade() {
    let _t = turn();
    let w = World::new();
    let err = w.install().unwrap_err();
    assert_eq!((err.code, w.reason(&err).as_str(), err.message.as_str()), (ErrorCode::Conflict, "not_downloaded", "Download the update first."));
    w.assert_untouched("not downloaded");

    let dir = tempfile::tempdir().unwrap();
    let bare = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
    assert_eq!(install_with(&bare, &w.setup()).unwrap_err().code, ErrorCode::NotFound);

    // The running version is already later than the held one (the check and the swap must both hold the line).
    let w = World::downloaded();
    let err = install_with(&w.state, &Setup { current: "100.0.0", ..w.setup() }).unwrap_err();
    assert_eq!(w.reason(&err), "not_newer");
    assert!(err.message.contains("not newer"));
    w.assert_untouched("a downgrade");
    let err = install_with(&w.state, &Setup { current: V, ..w.setup() }).unwrap_err();
    assert_eq!(w.reason(&err), "not_newer", "the same version again");
    assert_eq!(app_update::status(&w.state)["stage"]["state"], "ready", "the held file is still good");
}

#[test]
fn an_install_kind_the_swap_cannot_do_safely_says_what_to_do_instead_and_attempts_nothing() {
    let _t = turn();
    for why in [Manual::SystemPackage, Manual::ReadOnly, Manual::Translocated, Manual::WindowsSetup, Manual::WindowsPortable, Manual::NotARelease] {
        let w = World::downloaded();
        let err = install_with(&w.state, &Setup { kind: &Kind::Manual(why), ..w.setup() }).unwrap_err();
        assert_eq!((err.code, w.reason(&err).as_str()), (ErrorCode::Conflict, "manual_install"), "{why:?}");
        assert_eq!(err.message, why.help(V, None));
        w.assert_untouched(&format!("{why:?}"));
        assert!(w.held().join(NAME).exists(), "{why:?}: the checked download is left alone");
    }
    // A Mini with no window of its own (`mini serve`) cannot restart itself.
    let w = World::downloaded();
    let err = install_with(&w.state, &Setup { desktop: false, ..w.setup() }).unwrap_err();
    assert_eq!((err.code, err.message.as_str()), (ErrorCode::UnsupportedRole, NO_WINDOW));
    w.assert_untouched("no window");
}

#[test]
fn a_new_mini_that_does_not_run_here_replaces_nothing() {
    let _t = turn();
    let w = World::downloaded();
    let err = install_with(&w.state, &Setup { preflight: &|_, _, _| Err(WONT_RUN.into()), ..w.setup() }).unwrap_err();
    assert_eq!((w.reason(&err).as_str(), err.message.as_str()), ("not_installed", WONT_RUN));
    w.assert_untouched("the new program did not run");
    assert_eq!(app_update::status(&w.state)["stage"]["state"], "ready");

    // A swap that cannot happen (the program vanished from under us) ends the probation it started.
    let w = World::downloaded();
    let target = w.kind.target().unwrap().to_path_buf();
    let err = install_with(&w.state, &Setup { preflight: &|_, _, _| std::fs::remove_file(&target).map_err(|e| e.to_string()), ..w.setup() }).unwrap_err();
    assert_eq!(w.reason(&err), "not_installed");
    assert!(swap::probation(&w.state.profile).is_none());
    assert!(!w.kind.incoming().unwrap().exists());
}

#[cfg(unix)]
fn script(dir: &Path, name: &str, body: &str) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let path = dir.join(name);
    std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path
}

#[cfg(unix)]
#[test]
fn the_new_program_is_tried_before_it_replaces_anything() {
    let d = tempfile::tempdir().unwrap();
    let limit = Duration::from_secs(10);
    assert!(preflight_version(&script(d.path(), "good", "echo 'mini 9.9.9'"), "9.9.9", limit).is_ok());
    assert_eq!(preflight_version(&script(d.path(), "older", "echo 'mini 9.9.8'"), "9.9.9", limit).unwrap_err(), WONT_RUN);
    assert!(preflight_version(&script(d.path(), "fails", "echo 'mini 9.9.9'; exit 3"), "9.9.9", limit).is_err());
    assert!(preflight_version(&d.path().join("missing"), "9.9.9", limit).is_err());
    let not_a_program = d.path().join("text");
    std::fs::write(&not_a_program, b"mini 9.9.9").unwrap();
    assert!(preflight_version(&not_a_program, "9.9.9", limit).is_err());
    let started = Instant::now();
    assert!(preflight_version(&script(d.path(), "hangs", "sleep 30; echo 'mini 9.9.9'"), "9.9.9", Duration::from_millis(300)).is_err());
    assert!(started.elapsed() < Duration::from_secs(10), "a program that hangs is stopped");
}

#[cfg(unix)]
#[test]
fn the_restart_command_waits_for_the_old_mini_to_end_and_then_starts_the_new_one() {
    let d = tempfile::tempdir().unwrap();
    let mark = d.path().join("started");
    // An odd folder name: the program's path is an argument, never part of the script.
    let odd = d.path().join("it's $HOME; \"quoted\"");
    std::fs::create_dir(&odd).unwrap();
    let exe = script(&odd, "mini", &format!("echo started > '{}'", mark.display()));
    let mut old = std::process::Command::new("/bin/sh").args(["-c", "sleep 1"]).spawn().unwrap();
    relaunch_command(&Kind::LinuxBinary { exe }, old.id()).unwrap().spawn().unwrap();
    std::thread::sleep(Duration::from_millis(400));
    assert!(!mark.exists(), "not while the old Mini is still running");
    old.wait().unwrap();
    let waited = Instant::now();
    while !mark.exists() && waited.elapsed() < Duration::from_secs(20) {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(mark.exists(), "the new program started once the old one was gone");
}

#[test]
fn each_install_kind_restarts_its_own_program() {
    let cmd = |kind: &Kind| relaunch_command(kind, 4242).map(|r| (r.program, r.args[3..].to_vec()));
    let os = |parts: &[&str]| parts.iter().map(OsString::from).collect::<Vec<_>>();
    let sh = PathBuf::from("/bin/sh");
    assert_eq!(cmd(&Kind::MacApp { bundle: "/Applications/Mini Platform.app".into() }), Some((sh.clone(), os(&["4242", "/usr/bin/open", "-n", "/Applications/Mini Platform.app"]))));
    assert_eq!(cmd(&Kind::LinuxBinary { exe: "/home/a/.local/bin/mini".into() }), Some((sh.clone(), os(&["4242", "/home/a/.local/bin/mini"]))));
    assert_eq!(cmd(&Kind::AppImage { file: "/home/a/Mini.AppImage".into() }), Some((sh, os(&["4242", "/home/a/Mini.AppImage"]))));
    assert_eq!(cmd(&Kind::Manual(Manual::WindowsSetup)), None);
}

#[test]
fn a_new_version_that_never_confirms_is_rolled_back_and_the_old_one_is_started_instead() {
    let _t = turn();
    let w = World::downloaded();
    w.install().unwrap();
    let profile = &w.state.profile;
    // The new version (99.0.0) starts for the first time, then again without having confirmed.
    assert_eq!(on_start_with(profile, V, &w.kind, 7), None);
    assert_eq!(w.program(), NEW);
    let back = on_start_with(profile, V, &w.kind, 7).expect("the old program is started instead");
    assert_eq!(back, relaunch_command(&w.kind, 7).unwrap());
    assert_eq!(w.program(), OLD, "the kept copy is back in place");
    // The old version says what happened, next to the update it can try again.
    let status = app_update::status(&w.state);
    assert_eq!(status["install"]["rolledBack"], json!({ "failed": V, "kept": app_update::current_version() }));
    assert_eq!(on_start_with(profile, app_update::current_version(), &w.kind, 7), None);
}

#[test]
fn the_shell_reaching_the_host_confirms_the_update_and_frees_the_download() {
    let _t = turn();
    let w = World::downloaded();
    let profile = &w.state.profile;
    // As if this build were the update: a probation from an older version to the running one.
    swap::begin_probation(profile, "0.0.1", app_update::current_version()).unwrap();
    assert_eq!(on_start_with(profile, app_update::current_version(), &w.kind, 7), None);
    assert!(swap::probation(profile).is_some());
    confirm_started(&w.state);
    assert!(swap::probation(profile).is_none());
    assert!(!w.held().exists(), "the held download is no longer needed");
    for _ in 0..2 {
        assert_eq!(on_start_with(profile, app_update::current_version(), &w.kind, 7), None, "no roll back after a confirmed start");
    }
    assert_eq!(w.program(), OLD, "untouched: nothing was swapped in this test");
}

#[test]
fn the_status_says_whether_install_and_restart_can_work_here() {
    let _t = turn();
    let d = tempfile::tempdir().unwrap();
    let a = Available { version: "0.3.1".into(), url: String::new(), prerelease: false, published: None };
    let binary = Kind::LinuxBinary { exe: "/home/a/.local/bin/mini".into() };

    let ok = status_for(&binary, true, true, d.path(), Some(&a));
    assert_eq!(ok, json!({ "supported": true, "help": null, "usesDownload": true, "installed": null, "rolledBack": null }));
    assert_eq!(status_for(&binary, true, false, d.path(), Some(&a))["supported"], false, "a build that cannot check a download installs none");

    let headless = status_for(&binary, false, true, d.path(), Some(&a));
    assert_eq!((headless["supported"].clone(), headless["help"].clone()), (json!(false), json!(NO_WINDOW)));

    let deb = status_for(&Kind::Manual(Manual::SystemPackage), true, true, d.path(), Some(&a));
    assert_eq!((deb["supported"].clone(), deb["usesDownload"].clone()), (json!(false), json!(false)));
    assert!(deb["help"].as_str().unwrap().contains("sudo apt install ./mini_0.3.1-1_amd64.deb"));
    assert_eq!(status_for(&Kind::Manual(Manual::SystemPackage), true, true, d.path(), None)["help"], Value::Null, "nothing to say with no update");

    let win = status_for(&Kind::Manual(Manual::WindowsSetup), true, true, d.path(), Some(&a));
    assert_eq!((win["supported"].clone(), win["usesDownload"].clone()), (json!(false), json!(true)), "the checked installer is what the person runs");
    assert!(!win["help"].as_str().unwrap().contains(" from "), "no folder is named before the download exists");
    std::fs::create_dir_all(stage::dir_for(d.path(), "0.3.1")).unwrap();
    let win = status_for(&Kind::Manual(Manual::WindowsSetup), true, true, d.path(), Some(&a));
    assert!(win["help"].as_str().unwrap().contains(&stage::dir_for(d.path(), "0.3.1").display().to_string()));

    // The test binary itself is not an installed release, and the host's status says so.
    let (_p, state, _) = host_with_newer();
    let status = app_update::status(&state);
    assert_eq!(status["install"]["supported"], false);
    assert!(status["install"]["help"].as_str().unwrap().contains("not installed from a release"));
}
