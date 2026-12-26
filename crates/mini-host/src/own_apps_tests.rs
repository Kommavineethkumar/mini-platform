use super::*;
use axum::body::Body;
use axum::http::Request;
use tower::ServiceExt;

/// A PNG as far as the host reads one: the signature and an `IHDR` header of `size`×`size`.
fn png(size: u32) -> Vec<u8> {
    let mut b = PNG_MAGIC.to_vec();
    b.extend_from_slice(&13u32.to_be_bytes());
    b.extend_from_slice(b"IHDR");
    b.extend_from_slice(&size.to_be_bytes());
    b.extend_from_slice(&size.to_be_bytes());
    b.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
    b
}

fn icons() -> Icons {
    Icons { png1024: png(1024), png512: png(512), png256: png(256), png128: png(128), rgba128: vec![7; RGBA128_LEN] }
}

fn icons_json() -> Value {
    let i = icons();
    json!({ "png1024": B64.encode(&i.png1024), "png512": B64.encode(&i.png512), "png256": B64.encode(&i.png256), "png128": B64.encode(&i.png128), "rgba128": B64.encode(&i.rgba128) })
}

// ---------------------------------------------------------------- pure parts

#[test]
fn slugs_are_plain_short_and_distinct() {
    assert_eq!(slug("dev.mini.canvas"), "dev-mini-canvas");
    assert_eq!(slug("Com.Example__Notes"), "com-example-notes");
    assert_eq!(slug("..a..b.."), "a-b");
    assert_eq!(slug("..."), "app");
    let long_a = format!("org.{}.a", "x".repeat(60));
    let long_b = format!("org.{}.b", "x".repeat(60));
    let (a, b) = (slug(&long_a), slug(&long_b));
    assert!(a.len() <= SLUG_MAX && b.len() <= SLUG_MAX, "{a} {b}");
    assert_ne!(a, b, "the hash tells long ids apart");
    for s in [a, b, slug("dev.mini.canvas")] {
        assert!(s.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'), "{s}");
        assert!(!s.starts_with('-') && !s.ends_with('-') && !s.contains("--"), "{s}");
    }
    assert_eq!(identity("dev-mini-canvas"), "dev.mini.app.dev-mini-canvas");
    assert_eq!(windows_app_id("dev-mini-canvas"), "dev.mini.App.dev-mini-canvas");
}

#[test]
fn names_are_trimmed_cut_and_refused_with_control_characters() {
    assert_eq!(clean_name("  Canvas  ").unwrap(), "Canvas");
    assert_eq!(clean_name("Can\u{202e}vas").unwrap(), "Canvas", "hidden marks go");
    assert_eq!(clean_name(&"é".repeat(100)).unwrap().chars().count(), NAME_MAX);
    for bad in ["", "   ", "a\nb", "a\u{0}b", "\u{200b}"] {
        assert_eq!(clean_name(bad).unwrap_err().code, ErrorCode::InvalidInput, "{bad:?}");
    }
}

#[test]
fn file_names_are_safe_on_each_system() {
    assert_eq!(mac_file_name("Notes / Work: 1", "s"), "Notes - Work- 1");
    assert_eq!(mac_file_name("...", "s"), "s");
    assert_eq!(mac_file_name(".hidden", "s"), "hidden");
    assert_eq!(windows_file_name("a<b>:c\"d/e\\f|g?h*  . ", "s"), "abcdefgh");
    assert_eq!(windows_file_name("CON", "s"), "s");
    assert_eq!(windows_file_name("com1.txt", "s"), "s");
    assert_eq!(windows_file_name("Console", "s"), "Console");
    assert_eq!(windows_file_name("???", "s"), "s");
    let appdata = Path::new("/C/Users/me/AppData/Roaming");
    assert_eq!(windows_shortcut(appdata, "My: App", "s"), appdata.join("Microsoft/Windows/Start Menu/Programs/Mini Apps/My App.lnk"));
}

#[test]
fn pngs_are_checked_by_signature_header_and_size() {
    assert!(check_png(&png(512), 512).is_ok());
    assert_eq!(check_png(&png(512), 256), Err("is not the right size"));
    assert_eq!(check_png(b"GIF89a.................", 512), Err("is not a PNG"));
    let mut big = png(512);
    big.resize(PNG_MAX + 1, 0);
    assert_eq!(check_png(&big, 512), Err("is larger than 4 MB"));
}

#[test]
fn icons_decode_and_refuse_what_is_wrong() {
    let body: IconsBody = serde_json::from_value(icons_json()).unwrap();
    assert_eq!(decode_icons(&body).unwrap(), icons());
    let mut bad = icons_json();
    bad["rgba128"] = json!(B64.encode(vec![0u8; RGBA128_LEN - 4]));
    let e = decode_icons(&serde_json::from_value(bad).unwrap()).unwrap_err();
    assert_eq!(e.detail.unwrap()["field"], "icons.rgba128");
    let mut bad = icons_json();
    bad["png512"] = json!(B64.encode(png(1024)));
    assert_eq!(decode_icons(&serde_json::from_value(bad).unwrap()).unwrap_err().detail.unwrap()["field"], "icons.png512");
    let mut bad = icons_json();
    bad["png128"] = json!("not base64!");
    assert_eq!(decode_icons(&serde_json::from_value(bad).unwrap()).unwrap_err().code, ErrorCode::InvalidInput);
}

#[test]
fn the_info_plist_escapes_the_name_and_names_the_bundle() {
    let p = info_plist("dev-mini-canvas", "Tom & Jerry <\"x\">", "13.0", "1.2.3");
    assert!(p.starts_with("<?xml"));
    assert!(p.contains("<key>CFBundleIdentifier</key>\n\t<string>dev.mini.app.dev-mini-canvas</string>"));
    assert!(p.contains("<key>CFBundleName</key>\n\t<string>Tom &amp; Jerry &lt;&quot;x&quot;&gt;</string>"));
    assert!(p.contains("<key>CFBundleDisplayName</key>\n\t<string>Tom &amp; Jerry"));
    assert!(p.contains("<key>CFBundleExecutable</key>\n\t<string>mini</string>"));
    assert!(p.contains("<key>CFBundleIconFile</key>\n\t<string>AppIcon</string>"));
    assert!(p.contains("<key>CFBundlePackageType</key>\n\t<string>APPL</string>"));
    assert!(p.contains("<key>LSMinimumSystemVersion</key>\n\t<string>13.0</string>"));
    assert!(p.contains("<key>NSAllowsLocalNetworking</key>\n\t\t<true/>"));
    assert!(p.contains("NSMicrophoneUsageDescription") && p.contains("NSCameraUsageDescription") && p.contains("NSHighResolutionCapable"));
    assert!(!p.contains("Tom & Jerry"));
    assert_eq!(p.matches("<dict>").count(), p.matches("</dict>").count());
}

#[test]
fn the_minimum_system_is_read_from_minis_own_plist() {
    let mini = info_plist("x", "Mini", "11.5", "1");
    assert_eq!(min_os_of(&mini).as_deref(), Some("11.5"));
    assert_eq!(min_os_of("<key>LSMinimumSystemVersion</key><string>evil</string>"), None);
    assert_eq!(min_os_of("<dict></dict>"), None);
}

#[test]
fn icns_chunks_carry_each_png_with_its_length() {
    let i = icons();
    let b = icns(&i);
    assert_eq!(&b[..4], b"icns");
    assert_eq!(u32::from_be_bytes(b[4..8].try_into().unwrap()) as usize, b.len());
    let mut at = 8;
    for (kind, data) in [(b"ic10", &i.png1024), (b"ic09", &i.png512), (b"ic08", &i.png256), (b"ic07", &i.png128)] {
        assert_eq!(&b[at..at + 4], kind);
        let len = u32::from_be_bytes(b[at + 4..at + 8].try_into().unwrap()) as usize;
        assert_eq!(len, data.len() + 8);
        assert_eq!(&b[at + 8..at + len], data.as_slice());
        at += len;
    }
    assert_eq!(at, b.len());
}

#[test]
fn ico_holds_one_256_png() {
    let p = png(256);
    let b = ico(&p);
    assert_eq!(&b[..6], &[0, 0, 1, 0, 1, 0]);
    assert_eq!(&b[6..10], &[0, 0, 0, 0], "0 means 256");
    assert_eq!(u16::from_le_bytes([b[10], b[11]]), 1);
    assert_eq!(u16::from_le_bytes([b[12], b[13]]), 32);
    assert_eq!(u32::from_le_bytes(b[14..18].try_into().unwrap()) as usize, p.len());
    assert_eq!(u32::from_le_bytes(b[18..22].try_into().unwrap()), 22);
    assert_eq!(&b[22..], p.as_slice());
}

#[test]
fn exec_arguments_are_quoted_by_the_desktop_entry_rules() {
    assert_eq!(exec_arg("/usr/bin/mini"), "\"/usr/bin/mini\"");
    assert_eq!(exec_arg("a b"), "\"a b\"");
    assert_eq!(exec_arg("50% $HOME `x` \"q\" \\"), "\"50%% \\$HOME \\`x\\` \\\"q\\\" \\\\\"");
    // The string escape is applied to the whole line after quoting: one backslash in a path is four in the file.
    assert_eq!(desktop_escape(&exec_arg("a\\b")), "\"a\\\\\\\\b\"");
    assert_eq!(desktop_escape(" lead\ttab\nline"), "\\slead\\ttab\\nline");
}

#[test]
fn the_desktop_entry_names_the_app_and_starts_the_satellite() {
    let t = desktop_entry("dev-mini-canvas", "Canvas \\ $1", "dev.mini.canvas", "/opt/Mini/mini", "/home/me/.mini profile");
    let lines: Vec<&str> = t.lines().collect();
    assert_eq!(lines[0], "[Desktop Entry]");
    assert!(lines.contains(&"Type=Application"));
    assert!(lines.contains(&"Name=Canvas \\\\ $1"));
    assert!(lines.contains(&"Exec=\"/opt/Mini/mini\" \"--app-window\" \"dev.mini.canvas\" \"--profile\" \"/home/me/.mini profile\""));
    assert!(lines.contains(&"Icon=dev.mini.app.dev-mini-canvas"));
    assert!(lines.contains(&"StartupWMClass=dev.mini.app.dev-mini-canvas"));
    assert!(lines.contains(&"Categories=Utility;"));
    assert!(lines.contains(&"Terminal=false"));
    let odd = desktop_entry("s", "Two\nLines", "a.b", "/x", "/p");
    assert!(odd.contains("Name=Two Lines\n"), "no line break can start a new key");
}

#[test]
fn restricted_entitlements_are_dropped_and_the_rest_kept() {
    let xml = format!(
        "{PLIST_HEAD}<dict>\n\t<key>com.apple.security.device.audio-input</key>\n\t<true/>\n\t<key>keychain-access-groups</key>\n\t<array>\n\t\t<string>T.dev.mini</string>\n\t</array>\n\t<key>com.apple.application-identifier</key>\n\t<string>T.dev.mini</string>\n\t<key>com.apple.developer.team-identifier</key>\n\t<string>T</string>\n\t<key>com.apple.security.temporary-exception.files</key>\n\t<dict>\n\t\t<key>a</key>\n\t\t<dict><key>b</key><false/></dict>\n\t</dict>\n\t<key>com.apple.security.cs.allow-jit</key>\n\t<true/>\n</dict>\n</plist>\n"
    );
    let kept = filter_entitlements(&xml).unwrap();
    assert!(kept.contains("com.apple.security.device.audio-input"));
    assert!(kept.contains("com.apple.security.cs.allow-jit"));
    assert!(kept.contains("<key>a</key>\n\t\t<dict><key>b</key><false/></dict>\n\t</dict>"), "a nested dict is kept whole: {kept}");
    for gone in ["keychain-access-groups", "application-identifier", "team-identifier", "T.dev.mini"] {
        assert!(!kept.contains(gone), "{gone}");
    }
    let only = format!("{PLIST_HEAD}<dict><key>keychain-access-groups</key><array><string>x</string></array></dict></plist>");
    assert_eq!(filter_entitlements(&only), None, "nothing left: sign without");
    assert_eq!(filter_entitlements("Executable=/x\n"), None);
    assert_eq!(filter_entitlements(&format!("{PLIST_HEAD}<dict/></plist>")), None);
    assert_eq!(filter_entitlements("<dict><key>a</key><string>unclosed</dict>"), None);
}

#[test]
fn the_enclosing_app_is_found_from_the_binary() {
    assert_eq!(enclosing_app(Path::new("/Applications/Mini.app/Contents/MacOS/mini")), Some(PathBuf::from("/Applications/Mini.app")));
    assert_eq!(enclosing_app(Path::new("/usr/bin/mini")), None);
}

#[test]
fn paths_are_confined_to_their_root() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("root");
    std::fs::create_dir_all(&root).unwrap();
    assert!(confined(&root, &root.join("a").join("b.desktop")).is_ok());
    assert!(confined(&root, &root).is_err(), "the root itself");
    assert!(confined(&root, &root.join("..").join("x")).is_err());
    assert!(confined(&root, &dir.path().join("x")).is_err());
    assert!(confined(Path::new("relative"), Path::new("relative/x")).is_err());
    #[cfg(unix)]
    {
        let outside = dir.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
        assert!(confined(&root, &root.join("link").join("x")).is_err(), "a link out of the root");
    }
}

// ---------------------------------------------------------------- launchers on disk

struct Rig {
    _dir: tempfile::TempDir,
    places: Places,
    profile: PathBuf,
    spawned: Arc<Mutex<Vec<Launch>>>,
    own: Arc<OwnApps>,
}

fn rig_at(dir: tempfile::TempDir, os: Os) -> Rig {
    let base = dir.path().to_path_buf();
    let exe = base.join("bin").join("mini");
    std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
    std::fs::write(&exe, b"#!/bin/sh\n").unwrap();
    let places = Places { os, home: base.join("home"), data_home: base.join("data"), appdata: base.join("appdata"), exe, run_tools: false };
    let spawned: Arc<Mutex<Vec<Launch>>> = Arc::default();
    let log = spawned.clone();
    let own = OwnApps::new(places.clone(), Arc::new(move |l: &Launch| {
        log.lock().unwrap().push(l.clone());
        Ok(())
    }));
    Rig { profile: base.join("profile"), _dir: dir, places, spawned, own }
}

fn rig(os: Os) -> Rig {
    rig_at(tempfile::tempdir().unwrap(), os)
}

impl Rig {
    fn make(&self, app_id: &str, name: &str) -> (Record, bool) {
        self.own.create(&self.profile, app_id.into(), "main".into(), name.into(), icons()).unwrap()
    }
    fn spawns(&self) -> usize {
        self.spawned.lock().unwrap().len()
    }
}

#[test]
fn linux_launcher_files_are_written_and_removed() {
    let r = rig(Os::Linux);
    let (rec, launched) = r.make("dev.mini.canvas", "Canvas");
    assert!(launched);
    let dir = record_dir(&r.profile, "dev-mini-canvas");
    assert_eq!(Record::read(&dir).unwrap(), rec);
    for f in Icons::FILES {
        assert!(dir.join(f).is_file(), "{f}");
    }
    let desktop = linux_desktop_file(&r.places.data_home, "dev-mini-canvas");
    let text = std::fs::read_to_string(&desktop).unwrap();
    assert!(text.contains("Name=Canvas\n") && text.contains(&format!("\"{}\"", r.places.exe.display())));
    assert_eq!(std::fs::read(linux_icon_file(&r.places.data_home, "dev-mini-canvas")).unwrap(), png(512));
    let spawned = r.spawned.lock().unwrap().clone();
    assert_eq!(
        spawned,
        vec![Launch::Exec { program: r.places.exe.clone(), args: vec!["--app-window".into(), "dev.mini.canvas".into(), "--profile".into(), r.profile.clone().into_os_string()] }]
    );
    r.own.remove(&r.profile, &rec);
    assert!(!desktop.exists() && !linux_icon_file(&r.places.data_home, "dev-mini-canvas").exists() && !dir.exists());
}

#[test]
fn mac_bundle_is_laid_out_with_its_sidecar_and_renamed_with_the_app() {
    let r = rig(Os::Mac);
    let (rec, _) = r.make("dev.mini.canvas", "Canvas");
    let bundle = mac_bundle(&r.places.home, "Canvas", "dev-mini-canvas");
    assert!(bundle.ends_with("Applications/Mini Apps/Canvas.app"));
    let c = bundle.join("Contents");
    assert!(std::fs::read_to_string(c.join("Info.plist")).unwrap().contains("dev.mini.app.dev-mini-canvas"));
    assert_eq!(std::fs::read(c.join("Resources/AppIcon.icns")).unwrap(), icns(&icons()));
    assert_eq!(std::fs::read(c.join("MacOS/mini")).unwrap(), b"#!/bin/sh\n");
    let side: Value = serde_json::from_slice(&std::fs::read(c.join("Resources/mini-app.json")).unwrap()).unwrap();
    assert_eq!(side["appId"], "dev.mini.canvas");
    assert_eq!(side["miniVersion"], VERSION);
    assert_eq!(side["profile"], r.profile.to_string_lossy().as_ref());
    assert_eq!(r.spawned.lock().unwrap()[0], Launch::Open(bundle.clone()));
    let leftovers: Vec<_> = std::fs::read_dir(mac_root(&r.places.home)).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(leftovers, vec![std::ffi::OsString::from("Canvas.app")], "no staging folder is left behind");
    // A new name moves the bundle; the record keeps when it was made.
    let (again, _) = r.make("dev.mini.canvas", "Sketch");
    assert_eq!(again.created_at, rec.created_at);
    assert!(!bundle.exists() && mac_bundle(&r.places.home, "Sketch", "dev-mini-canvas").is_dir());
    // A bundle cloned from another version is made again at start; a current one is left alone.
    assert_eq!(r.own.refresh(&r.profile), 0);
    let side_path = mac_bundle(&r.places.home, "Sketch", "dev-mini-canvas").join("Contents/Resources/mini-app.json");
    std::fs::write(&side_path, json!({ "miniVersion": "0.0.1" }).to_string()).unwrap();
    assert_eq!(r.own.refresh(&r.profile), 1);
    let side: Value = serde_json::from_slice(&std::fs::read(&side_path).unwrap()).unwrap();
    assert_eq!(side["miniVersion"], VERSION);
    r.own.remove(&r.profile, &again);
    assert!(!mac_bundle(&r.places.home, "Sketch", "dev-mini-canvas").exists());
}

#[test]
fn windows_writes_the_ico_and_remove_deletes_the_satellites_shortcut() {
    let r = rig(Os::Windows);
    let (rec, _) = r.make("dev.mini.canvas", "Canvas: Board");
    let dir = record_dir(&r.profile, "dev-mini-canvas");
    assert_eq!(std::fs::read(dir.join("icon.ico")).unwrap(), ico(&png(256)));
    // The satellite writes the shortcut; the host only removes it.
    let lnk = windows_shortcut(&r.places.appdata, "Canvas: Board", "dev-mini-canvas");
    assert!(lnk.ends_with("Mini Apps/Canvas Board.lnk"));
    std::fs::create_dir_all(lnk.parent().unwrap()).unwrap();
    std::fs::write(&lnk, b"lnk").unwrap();
    r.own.remove(&r.profile, &rec);
    assert!(!lnk.exists() && !dir.exists());
}

#[test]
fn open_makes_a_launcher_deleted_by_hand_again() {
    let r = rig(Os::Linux);
    let (rec, _) = r.make("dev.mini.canvas", "Canvas");
    let desktop = linux_desktop_file(&r.places.data_home, "dev-mini-canvas");
    std::fs::remove_file(&desktop).unwrap();
    r.own.beats().clear(); // not running, not starting
    assert!(r.own.open(&r.profile, &rec).unwrap());
    assert!(desktop.is_file());
}

#[test]
fn a_second_app_with_the_same_slug_is_refused() {
    let r = rig(Os::Linux);
    r.make("dev.mini.canvas", "Canvas");
    let e = r.own.create(&r.profile, "dev-mini-canvas".into(), "main".into(), "Other".into(), icons()).unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict);
}

#[test]
fn a_running_satellite_is_asked_to_come_forward_and_a_removed_one_to_quit() {
    let r = rig(Os::Linux);
    let (rec, launched) = r.make("a.b", "App");
    assert!(launched);
    // Starting: a second open before its first beat does not start another.
    assert!(!r.own.launch_or_focus(&r.profile, &rec).unwrap());
    assert_eq!(r.spawns(), 1);
    assert_eq!(r.own.beat("a.b", true), (true, false), "focus once");
    assert_eq!(r.own.beat("a.b", true), (false, false));
    assert!(r.own.running("a.b"));
    assert!(!r.own.launch_or_focus(&r.profile, &rec).unwrap());
    assert_eq!(r.spawns(), 1);
    assert_eq!(r.own.beat("a.b", true), (true, false));
    // Silent for longer than ALIVE: not running, so the next open starts it again.
    r.own.beats().get_mut("a.b").unwrap().last = Instant::now().checked_sub(ALIVE + Duration::from_secs(1));
    r.own.beats().get_mut("a.b").unwrap().launched = Instant::now().checked_sub(STARTING + Duration::from_secs(1));
    assert!(!r.own.running("a.b"));
    assert!(r.own.launch_or_focus(&r.profile, &rec).unwrap());
    assert_eq!(r.spawns(), 2);
    r.own.remove(&r.profile, &rec);
    assert_eq!(r.own.beat("a.b", true), (false, true), "quit after Remove");
    assert_eq!(r.own.beat("a.b", false), (false, true), "and no record: still quit");
}

#[test]
fn live_count_is_the_satellites_beating_now() {
    let r = rig(Os::Linux);
    assert_eq!(r.own.live_count(), 0);
    let (rec, _) = r.make("a.b", "App");
    r.make("c.d", "Other");
    assert_eq!(r.own.live_count(), 0, "started, not beating yet");
    r.own.beat("a.b", true);
    assert_eq!(r.own.live_count(), 1);
    r.own.beat("c.d", true);
    assert_eq!(r.own.live_count(), 2);
    // Silent for longer than ALIVE: gone.
    r.own.beats().get_mut("c.d").unwrap().last = Instant::now().checked_sub(ALIVE + Duration::from_secs(1));
    assert_eq!(r.own.live_count(), 1);
    // Removed: asked to quit, and no longer counted once it has been told.
    r.own.remove(&r.profile, &rec);
    assert_eq!(r.own.live_count(), 0);
    assert_eq!(r.own.beat("a.b", true), (false, true));
    assert_eq!(r.own.live_count(), 0);
}

// ---------------------------------------------------------------- routes

struct Host {
    _dir: tempfile::TempDir,
    state: S,
    rig: Rig,
    bg: Background,
}

async fn host(role: &str) -> Host {
    let dir = tempfile::tempdir().unwrap();
    let state = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).role(role).build().unwrap().state;
    let app = dir.path().join("fixture");
    std::fs::create_dir_all(&app).unwrap();
    std::fs::write(
        app.join("manifest.json"),
        json!({
            "schema": "mini.app/v1", "id": "test.fledge.notes", "name": "Notes", "version": "1.0.0",
            "publisher": { "id": "test", "name": "Test" }, "entry": { "ui": "index.html" },
            "views": [{ "id": "main", "title": "Notes", "slots": ["pane"] }]
        })
        .to_string(),
    )
    .unwrap();
    std::fs::write(app.join("index.html"), "fixture").unwrap();
    crate::apps::dev_link(&state, &app).unwrap();
    let mut rig = rig(Os::Linux);
    rig.profile = state.profile.clone();
    let bg = Background::new(state.clone(), crate::service::Services::new(&state.profile));
    Host { _dir: dir, state, rig, bg }
}

impl Host {
    fn lab(&self, on: bool) {
        self.state.store.setting_set(SETTING, &json!(on)).unwrap();
    }

    async fn call(&self, method: &str, path: &str, token: &str, body: Option<Value>) -> (u16, Value) {
        let app = router(self.state.clone(), self.bg.clone(), self.rig.own.clone());
        let req = Request::builder().method(method).uri(path).header("authorization", format!("Bearer {token}"));
        let req = match body {
            Some(b) => req.header("content-type", "application/json").body(Body::from(b.to_string())),
            None => req.body(Body::empty()),
        };
        let res = app.oneshot(req.unwrap()).await.unwrap();
        let status = res.status().as_u16();
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn shell(&self, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
        let token = self.state.shell_token.clone();
        self.call(method, path, &token, body).await
    }
}

fn create_body(app: &str, view: &str) -> Value {
    json!({ "appId": app, "viewId": view, "name": "  My Notes ", "icons": icons_json() })
}

#[tokio::test]
async fn refused_while_the_lab_is_off_except_the_beat_which_says_quit() {
    let h = host("desktop").await;
    for (m, p, b) in [
        ("GET", "/api/v1/own-apps", None),
        ("POST", "/api/v1/own-apps", Some(create_body("test.fledge.notes", "main"))),
        ("POST", "/api/v1/own-apps/test.fledge.notes/open", None),
        ("DELETE", "/api/v1/own-apps/test.fledge.notes", None),
        ("POST", "/api/v1/own-apps/back", Some(json!({ "appId": "test.fledge.notes", "viewId": "main" }))),
    ] {
        let (status, body) = h.shell(m, p, b).await;
        assert_eq!((status, body["error"]["detail"]["reason"].as_str()), (403, Some("lab_off")), "{m} {p} {body}");
    }
    let (status, body) = h.shell("POST", "/api/v1/own-apps/test.fledge.notes/beat", None).await;
    assert_eq!((status, body), (200, json!({ "focus": false, "quit": true })));
    assert_eq!(h.rig.spawns(), 0);
}

#[tokio::test]
async fn only_the_shell_on_the_desktop_may_call() {
    let h = host("desktop").await;
    h.lab(true);
    let cli = h.state.cli_token.clone();
    for (m, p) in [("GET", "/api/v1/own-apps"), ("POST", "/api/v1/own-apps/test.fledge.notes/beat")] {
        assert_eq!(h.call(m, p, &cli, None).await.0, 403, "{m} {p}");
        assert_eq!(h.call(m, p, "nope", None).await.0, 401, "{m} {p}");
    }
    let server = host("server").await;
    server.lab(true);
    let (status, body) = server.shell("GET", "/api/v1/own-apps", None).await;
    assert_eq!((status, body["error"]["code"].as_str()), (422, Some("unsupported_role")), "{body}");
}

#[tokio::test]
async fn create_checks_its_input_and_stores_under_the_profile() {
    let h = host("desktop").await;
    h.lab(true);
    assert_eq!(h.shell("POST", "/api/v1/own-apps", Some(create_body("test.not.installed", "main"))).await.0, 404);
    assert_eq!(h.shell("POST", "/api/v1/own-apps", Some(create_body("test.fledge.notes", "nope"))).await.0, 400);
    let mut bad = create_body("test.fledge.notes", "main");
    bad["name"] = json!("a\nb");
    assert_eq!(h.shell("POST", "/api/v1/own-apps", Some(bad)).await.0, 400);
    let mut bad = create_body("test.fledge.notes", "main");
    bad["icons"]["png1024"] = json!(B64.encode(png(512)));
    assert_eq!(h.shell("POST", "/api/v1/own-apps", Some(bad)).await.0, 400);
    assert_eq!(h.rig.spawns(), 0, "nothing started for a refused call");

    let (status, body) = h.shell("POST", "/api/v1/own-apps", Some(create_body("test.fledge.notes", "main"))).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["launched"], true);
    assert_eq!(body["app"]["appId"], "test.fledge.notes");
    assert_eq!(body["app"]["name"], "My Notes");
    assert_eq!(body["app"]["running"], false, "started, not yet beating");
    let dir = h.state.profile.join("own-apps").join("test-fledge-notes");
    let stored: Value = serde_json::from_slice(&std::fs::read(dir.join("app.json")).unwrap()).unwrap();
    assert_eq!((stored["appId"].as_str(), stored["viewId"].as_str(), stored["miniVersion"].as_str()), (Some("test.fledge.notes"), Some("main"), Some(VERSION)));
    assert!(stored["createdAt"].as_i64().unwrap() > 0);
    assert_eq!(std::fs::read(dir.join("icon-128.rgba")).unwrap().len(), RGBA128_LEN);
    assert!(linux_desktop_file(&h.rig.places.data_home, "test-fledge-notes").is_file());

    let (status, body) = h.shell("GET", "/api/v1/own-apps", None).await;
    assert_eq!(status, 200);
    assert_eq!(body["apps"].as_array().unwrap().len(), 1);
    assert_eq!(body["apps"][0]["viewId"], "main");
}

#[tokio::test]
async fn beat_focus_quit_and_delete() {
    let h = host("desktop").await;
    h.lab(true);
    h.shell("POST", "/api/v1/own-apps", Some(create_body("test.fledge.notes", "main"))).await;
    let beat = "/api/v1/own-apps/test.fledge.notes/beat";
    assert_eq!(h.shell("POST", beat, None).await.1, json!({ "focus": false, "quit": false }));
    assert_eq!(h.shell("GET", "/api/v1/own-apps", None).await.1["apps"][0]["running"], true);
    let (status, body) = h.shell("POST", "/api/v1/own-apps/test.fledge.notes/open", None).await;
    assert_eq!((status, &body["launched"]), (200, &json!(false)), "running: asked to come forward");
    assert_eq!(h.rig.spawns(), 1);
    assert_eq!(h.shell("POST", beat, None).await.1, json!({ "focus": true, "quit": false }));
    assert_eq!(h.shell("POST", beat, None).await.1, json!({ "focus": false, "quit": false }));

    let (status, _) = h.shell("DELETE", "/api/v1/own-apps/test.fledge.notes", None).await;
    assert_eq!(status, 200);
    assert_eq!(h.shell("POST", beat, None).await.1, json!({ "focus": false, "quit": true }));
    assert!(!h.state.profile.join("own-apps").join("test-fledge-notes").exists());
    assert!(!linux_desktop_file(&h.rig.places.data_home, "test-fledge-notes").exists());
    assert_eq!(h.shell("GET", "/api/v1/own-apps", None).await.1, json!({ "apps": [] }));
    assert_eq!(h.shell("DELETE", "/api/v1/own-apps/test.fledge.notes", None).await.0, 404);
    assert_eq!(h.shell("POST", "/api/v1/own-apps/test.fledge.notes/open", None).await.0, 404);

    // Turning the lab off closes a satellite that is still beating.
    h.shell("POST", "/api/v1/own-apps", Some(create_body("test.fledge.notes", "main"))).await;
    assert_eq!(h.shell("POST", beat, None).await.1["quit"], false);
    h.lab(false);
    assert_eq!(h.shell("POST", beat, None).await.1, json!({ "focus": false, "quit": true }));
}

#[tokio::test]
async fn back_emits_the_event_and_asks_for_the_main_window() {
    let h = host("desktop").await;
    h.lab(true);
    let mut events = h.state.events.subscribe();
    let mut opens = h.bg.open_requests();
    assert_eq!(h.shell("POST", "/api/v1/own-apps/back", Some(json!({ "appId": "../x", "viewId": "main" }))).await.0, 400);
    let (status, _) = h.shell("POST", "/api/v1/own-apps/back", Some(json!({ "appId": "test.fledge.notes", "viewId": "main" }))).await;
    assert_eq!(status, 200);
    let event = loop {
        let e = events.try_recv().unwrap();
        if e.kind == BACK_EVENT {
            break e;
        }
    };
    assert_eq!(event.payload.get("appId"), Some(&json!("test.fledge.notes")));
    assert_eq!(event.payload.get("viewId"), Some(&json!("main")));
    assert!(opens.try_recv().is_ok(), "the main window was asked for");
}

#[tokio::test]
async fn back_closes_the_running_standalone_window_but_not_a_later_one() {
    let h = host("desktop").await;
    h.lab(true);
    h.shell("POST", "/api/v1/own-apps", Some(create_body("test.fledge.notes", "main"))).await;
    let beat = "/api/v1/own-apps/test.fledge.notes/beat";
    assert_eq!(h.shell("POST", beat, None).await.1["quit"], false);
    h.shell("POST", "/api/v1/own-apps/back", Some(json!({ "appId": "test.fledge.notes", "viewId": "main" }))).await;
    assert_eq!(h.shell("POST", beat, None).await.1["quit"], true, "its next beat closes it");
    // Nothing beats now; a back for it again does not leave a quit waiting for the next launch.
    h.shell("POST", "/api/v1/own-apps/back", Some(json!({ "appId": "test.fledge.notes", "viewId": "main" }))).await;
    assert_eq!(h.shell("POST", beat, None).await.1["quit"], false);
}
