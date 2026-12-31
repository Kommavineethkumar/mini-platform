//! Labs "Fledge": a Mini app opened as an app of its own (docs/design/fledge.md).
//!
//! The host keeps a record of each app the person gave its own launcher (`<profile>/own-apps/<slug>/`), writes the
//! launcher this computer understands (a small `.app` bundle on macOS, a `.desktop` entry on Linux, an `.ico` for the
//! satellite's Start menu shortcut on Windows), and starts the satellite: a thin Mini process that holds the one app's
//! window and borrows this host for everything else. The satellite beats every second (`POST …/beat`); the answer is
//! how the host asks it to come forward or to close, and its silence is how the host knows it is gone.
//!
//! Every route takes the shell token only, works only in the desktop role and only while `labs.fledge` is on, except
//! the beat, which answers `quit` while the switch is off so standalone windows close with it. Every path the host
//! writes is checked to lie under the platform's launcher folder or under the profile ([`confined`]).
//!
//! The launcher text and bytes (Info.plist, `.icns`, `.ico`, `.desktop`) come from pure functions here, compiled and
//! tested on every system; only starting a process differs per system ([`spawn_detached`]).

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::Write as _;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{DefaultBodyLimit, Path as UrlPath, State};
use axum::routing::{delete, get, post};
use axum::{Extension, Json, Router};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use mini_contract::{ErrorCode, Event, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::auth::Caller;
use crate::background::Background;
use crate::error::{ApiError, ApiResult};
use crate::os::Os;
use crate::state::HostState;

type S = Arc<HostState>;

/// The Labs switch. Absent means off.
pub const SETTING: &str = "labs.fledge";
/// Host event: the satellite's Back to Mini was pressed (`{ appId, viewId }`); the shell opens the view on the desk.
pub const BACK_EVENT: &str = "fledge.back";
/// The Mini version launchers are made from. A macOS bundle made by another version is cloned again at start.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Largest body of `POST /api/v1/own-apps`: four PNGs and a 64 KB bitmap, as base64.
pub const BODY_LIMIT: usize = 8 * 1024 * 1024;
/// A satellite that has not beaten for this long is not running.
pub const ALIVE: Duration = Duration::from_secs(3);
/// A satellite just started has this long to beat before an open starts another one.
const STARTING: Duration = Duration::from_secs(10);
/// Longest name, in characters, after trimming.
pub const NAME_MAX: usize = 64;
/// Longest slug.
pub const SLUG_MAX: usize = 48;
/// Largest PNG, decoded.
pub const PNG_MAX: usize = 4 * 1024 * 1024;
/// The raw window icon: 128×128 RGBA.
pub const RGBA128_LEN: usize = 128 * 128 * 4;
/// The folder of records under the profile.
pub const RECORDS: &str = "own-apps";
/// The prefix of a launcher's identity (bundle id, Linux app id and WM_CLASS).
pub const ID_PREFIX: &str = "dev.mini.app.";
/// The macOS bundle's icon file, in `Contents/Resources`.
const ICON_NAME: &str = "AppIcon";
const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

// ---------------------------------------------------------------- names and places (shared with the satellite)

/// The slug of an app id: lower case `[a-z0-9-]`, no leading, trailing or doubled `-`, at most [`SLUG_MAX`]. An id too
/// long for that keeps its start and ends with a short hash of the whole id, so two long ids do not meet.
pub fn slug(app_id: &str) -> String {
    let mut out = String::with_capacity(app_id.len());
    for c in app_id.chars() {
        let c = c.to_ascii_lowercase();
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.len() > SLUG_MAX {
        use sha2::Digest;
        let hash = hex::encode(sha2::Sha256::digest(app_id.as_bytes()));
        out.truncate(SLUG_MAX - 9);
        while out.ends_with('-') {
            out.pop();
        }
        out = format!("{out}-{}", &hash[..8]);
    }
    if out.is_empty() {
        out = "app".into();
    }
    out
}

/// The launcher's identity: macOS bundle id, Linux app id, WM_CLASS and `.desktop` name.
pub fn identity(slug: &str) -> String {
    format!("{ID_PREFIX}{slug}")
}

/// The Windows AppUserModelID the satellite sets and its Start menu shortcut carries.
pub fn windows_app_id(slug: &str) -> String {
    format!("dev.mini.App.{slug}")
}

/// `<profile>/own-apps/<slug>`.
pub fn record_dir(profile: &Path, slug: &str) -> PathBuf {
    profile.join(RECORDS).join(slug)
}

/// `~/Applications/Mini Apps`.
pub fn mac_root(home: &Path) -> PathBuf {
    home.join("Applications").join("Mini Apps")
}

/// `~/Applications/Mini Apps/<Name>.app`.
pub fn mac_bundle(home: &Path, name: &str, slug: &str) -> PathBuf {
    mac_root(home).join(format!("{}.app", mac_file_name(name, slug)))
}

/// `$XDG_DATA_HOME/applications/dev.mini.app.<slug>.desktop`.
pub fn linux_desktop_file(data_home: &Path, slug: &str) -> PathBuf {
    data_home.join("applications").join(format!("{}.desktop", identity(slug)))
}

/// `$XDG_DATA_HOME/icons/hicolor/512x512/apps/dev.mini.app.<slug>.png`.
pub fn linux_icon_file(data_home: &Path, slug: &str) -> PathBuf {
    data_home.join("icons").join("hicolor").join("512x512").join("apps").join(format!("{}.png", identity(slug)))
}

/// `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Mini Apps`.
pub fn windows_root(appdata: &Path) -> PathBuf {
    appdata.join("Microsoft").join("Windows").join("Start Menu").join("Programs").join("Mini Apps")
}

/// `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Mini Apps\<Name>.lnk`, which the satellite writes and Remove deletes.
pub fn windows_shortcut(appdata: &Path, name: &str, slug: &str) -> PathBuf {
    windows_root(appdata).join(format!("{}.lnk", windows_file_name(name, slug)))
}

/// A name as a macOS file name: no `/` or `:`, no leading dot. The slug when nothing is left.
pub fn mac_file_name(name: &str, slug: &str) -> String {
    let cleaned: String = name.chars().map(|c| if matches!(c, '/' | ':') || c.is_control() { '-' } else { c }).collect();
    let cleaned = cleaned.trim().trim_start_matches('.').trim().to_string();
    if cleaned.is_empty() {
        slug.to_string()
    } else {
        cleaned
    }
}

/// A name as a Windows file name: without `<>:"/\|?*` and control characters, without trailing dots and spaces, and
/// not a reserved device name. The slug when nothing is left.
pub fn windows_file_name(name: &str, slug: &str) -> String {
    let cleaned: String = name.chars().filter(|c| !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') && !c.is_control()).collect();
    let cleaned = cleaned.trim_start().trim_end_matches(['.', ' ']).to_string();
    let stem = cleaned.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT")) && stem.len() == 4 && stem.as_bytes()[3].is_ascii_digit());
    if cleaned.is_empty() || reserved {
        slug.to_string()
    } else {
        cleaned
    }
}

// ---------------------------------------------------------------- input

/// Marks that reorder or hide text would let a name read as something it is not.
fn hidden(c: char) -> bool {
    matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

/// The name a launcher shows: trimmed, without hidden marks, at most [`NAME_MAX`] characters, no control characters.
pub fn clean_name(name: &str) -> MiniResult<String> {
    if name.chars().any(char::is_control) {
        return Err(MiniError::invalid("name cannot contain line breaks or control characters.").with_detail(json!({ "field": "name" })));
    }
    let visible: String = name.chars().filter(|c| !hidden(*c)).collect();
    let cut: String = visible.trim().chars().take(NAME_MAX).collect();
    let cut = cut.trim_end().to_string();
    if cut.is_empty() {
        return Err(MiniError::invalid("name cannot be empty.").with_detail(json!({ "field": "name" })));
    }
    Ok(cut)
}

/// An app id as a path or a body names it: 1 to 128 of `[A-Za-z0-9._-]`, starting with a letter or digit.
fn plain_id(v: &str) -> bool {
    (1..=128).contains(&v.len()) && v.starts_with(|c: char| c.is_ascii_alphanumeric()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// A view id: 1 to 128 printable characters.
fn plain_view(v: &str) -> bool {
    !v.is_empty() && v.len() <= 128 && !v.chars().any(char::is_control)
}

/// The icons a launcher is made from, decoded and checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Icons {
    pub png1024: Vec<u8>,
    pub png512: Vec<u8>,
    pub png256: Vec<u8>,
    pub png128: Vec<u8>,
    pub rgba128: Vec<u8>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IconsBody {
    png1024: String,
    png512: String,
    png256: String,
    png128: String,
    rgba128: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateBody {
    app_id: String,
    view_id: String,
    name: String,
    icons: IconsBody,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackBody {
    app_id: String,
    view_id: String,
}

fn icon_field(field: &str) -> Value {
    json!({ "field": format!("icons.{field}") })
}

/// A PNG of `size`×`size`, at most [`PNG_MAX`] bytes. Only the signature and the header are read: the host draws nothing.
pub fn check_png(bytes: &[u8], size: u32) -> Result<(), &'static str> {
    if bytes.len() > PNG_MAX {
        return Err("is larger than 4 MB");
    }
    if bytes.len() < 24 || &bytes[..8] != PNG_MAGIC || &bytes[12..16] != b"IHDR" {
        return Err("is not a PNG");
    }
    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if width != size || height != size {
        return Err("is not the right size");
    }
    Ok(())
}

fn decode_icons(body: &IconsBody) -> MiniResult<Icons> {
    let decode = |field: &str, text: &str, limit: usize| -> MiniResult<Vec<u8>> {
        // A quick bound before decoding: base64 is four characters for three bytes.
        if text.len() / 4 * 3 > limit + 3 {
            return Err(MiniError::invalid(format!("icons.{field} is too large.")).with_detail(icon_field(field)));
        }
        B64.decode(text.trim()).map_err(|_| MiniError::invalid(format!("icons.{field} is not base64.")).with_detail(icon_field(field)))
    };
    let png = |field: &str, text: &str, size: u32| -> MiniResult<Vec<u8>> {
        let bytes = decode(field, text, PNG_MAX)?;
        check_png(&bytes, size).map_err(|why| MiniError::invalid(format!("icons.{field} {why}.")).with_detail(icon_field(field)))?;
        Ok(bytes)
    };
    let icons = Icons {
        png1024: png("png1024", &body.png1024, 1024)?,
        png512: png("png512", &body.png512, 512)?,
        png256: png("png256", &body.png256, 256)?,
        png128: png("png128", &body.png128, 128)?,
        rgba128: decode("rgba128", &body.rgba128, RGBA128_LEN)?,
    };
    if icons.rgba128.len() != RGBA128_LEN {
        return Err(MiniError::invalid("icons.rgba128 must be 128×128 RGBA (65536 bytes).").with_detail(icon_field("rgba128")));
    }
    Ok(icons)
}

impl Icons {
    const FILES: [&'static str; 5] = ["icon-1024.png", "icon-512.png", "icon-256.png", "icon-128.png", "icon-128.rgba"];

    fn parts(&self) -> [&[u8]; 5] {
        [&self.png1024, &self.png512, &self.png256, &self.png128, &self.rgba128]
    }

    fn save(&self, dir: &Path) -> MiniResult<()> {
        for (file, bytes) in Self::FILES.iter().zip(self.parts()) {
            write_atomic(&dir.join(file), bytes)?;
        }
        Ok(())
    }

    fn load(dir: &Path) -> MiniResult<Self> {
        let read = |file: &str| std::fs::read(dir.join(file)).map_err(|_| MiniError::new(ErrorCode::NotFound, "This app's icons are missing. Open it as an app again from its pane."));
        let icons = Icons { png1024: read(Self::FILES[0])?, png512: read(Self::FILES[1])?, png256: read(Self::FILES[2])?, png128: read(Self::FILES[3])?, rgba128: read(Self::FILES[4])? };
        for (bytes, size) in [(&icons.png1024, 1024), (&icons.png512, 512), (&icons.png256, 256), (&icons.png128, 128)] {
            check_png(bytes, size).map_err(|_| MiniError::new(ErrorCode::NotFound, "This app's icons are damaged. Open it as an app again from its pane."))?;
        }
        Ok(icons)
    }
}

// ---------------------------------------------------------------- the record

/// `app.json`: what the person made. `slug` is extra to the design's fields, for the satellite's convenience.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub app_id: String,
    pub view_id: String,
    pub name: String,
    #[serde(default)]
    pub slug: String,
    pub created_at: i64,
    pub mini_version: String,
}

impl Record {
    /// The record in `dir`, if it is there and readable.
    pub fn read(dir: &Path) -> Option<Record> {
        let raw = std::fs::read(dir.join("app.json")).ok()?;
        let mut r: Record = serde_json::from_slice(&raw).ok()?;
        if r.slug.is_empty() {
            r.slug = slug(&r.app_id);
        }
        (r.slug == slug(&r.app_id) && dir.file_name().is_some_and(|n| n == r.slug.as_str())).then_some(r)
    }

    fn write(&self, dir: &Path) -> MiniResult<()> {
        let text = serde_json::to_vec_pretty(self).map_err(|e| MiniError::new(ErrorCode::Internal, e.to_string()))?;
        write_atomic(&dir.join("app.json"), &text)
    }
}

// ---------------------------------------------------------------- generators

/// Text for an XML element.
pub fn xml_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c => out.push(c),
        }
    }
    out
}

const PLIST_HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n";

/// The bundle's `Contents/Info.plist`.
pub fn info_plist(slug: &str, name: &str, min_os: &str, version: &str) -> String {
    let s = |k: &str, v: &str| format!("\t<key>{k}</key>\n\t<string>{}</string>\n", xml_escape(v));
    let mut out = String::from(PLIST_HEAD);
    out.push_str("<dict>\n");
    out += &s("CFBundleDevelopmentRegion", "en");
    out += &s("CFBundleIdentifier", &identity(slug));
    out += &s("CFBundleName", name);
    out += &s("CFBundleDisplayName", name);
    out += &s("CFBundleExecutable", "mini");
    out += &s("CFBundleIconFile", ICON_NAME);
    out += &s("CFBundleInfoDictionaryVersion", "6.0");
    out += &s("CFBundlePackageType", "APPL");
    out += &s("CFBundleShortVersionString", version);
    out += &s("CFBundleVersion", version);
    out += &s("LSMinimumSystemVersion", min_os);
    out += &s("LSApplicationCategoryType", "public.app-category.productivity");
    out.push_str("\t<key>NSHighResolutionCapable</key>\n\t<true/>\n");
    out.push_str("\t<key>NSAppTransportSecurity</key>\n\t<dict>\n\t\t<key>NSAllowsLocalNetworking</key>\n\t\t<true/>\n\t</dict>\n");
    out += &s("NSMicrophoneUsageDescription", "A Mini app in this window asks to use the microphone.");
    out += &s("NSCameraUsageDescription", "A Mini app in this window asks to use the camera.");
    out.push_str("</dict>\n</plist>\n");
    out
}

/// `LSMinimumSystemVersion` of Mini's own `Info.plist` text, if it reads as a version.
pub fn min_os_of(plist: &str) -> Option<String> {
    let after = &plist[plist.find("<key>LSMinimumSystemVersion</key>")? + "<key>LSMinimumSystemVersion</key>".len()..];
    let after = after.trim_start().strip_prefix("<string>")?;
    let value = after[..after.find("</string>")?].trim();
    (!value.is_empty() && value.len() <= 16 && value.bytes().all(|b| b.is_ascii_digit() || b == b'.')).then(|| value.to_string())
}

/// An Apple icon file: `icns` and the total length, then one chunk per size (type, length with its 8-byte header, PNG).
pub fn icns(icons: &Icons) -> Vec<u8> {
    let chunks: [(&[u8; 4], &[u8]); 4] = [(b"ic10", &icons.png1024), (b"ic09", &icons.png512), (b"ic08", &icons.png256), (b"ic07", &icons.png128)];
    let total = 8 + chunks.iter().map(|(_, d)| 8 + d.len()).sum::<usize>();
    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(b"icns");
    out.extend_from_slice(&(total as u32).to_be_bytes());
    for (kind, data) in chunks {
        out.extend_from_slice(kind);
        out.extend_from_slice(&((8 + data.len()) as u32).to_be_bytes());
        out.extend_from_slice(data);
    }
    out
}

/// A Windows icon file with one 256×256 PNG entry (a width and height byte of 0 means 256).
pub fn ico(png256: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(22 + png256.len());
    out.extend_from_slice(&0u16.to_le_bytes()); // reserved
    out.extend_from_slice(&1u16.to_le_bytes()); // icon
    out.extend_from_slice(&1u16.to_le_bytes()); // one image
    out.extend_from_slice(&[0, 0, 0, 0]); // 256 × 256, no palette, reserved
    out.extend_from_slice(&1u16.to_le_bytes()); // planes
    out.extend_from_slice(&32u16.to_le_bytes()); // bits per pixel
    out.extend_from_slice(&(png256.len() as u32).to_le_bytes());
    out.extend_from_slice(&22u32.to_le_bytes()); // offset: header 6 + entry 16
    out.extend_from_slice(png256);
    out
}

/// A desktop-entry string value: backslash and the line characters escaped, a leading space as `\s`.
pub fn desktop_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for (i, c) in text.chars().enumerate() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            '\r' => out.push_str("\\r"),
            ' ' if i == 0 => out.push_str("\\s"),
            c => out.push(c),
        }
    }
    out
}

/// One `Exec` argument, quoted by the desktop-entry rules: always in double quotes, `"`, `` ` ``, `$` and `\` escaped
/// with a backslash, `%` doubled. The general string escape ([`desktop_escape`]) is applied to the whole line after.
pub fn exec_arg(arg: &str) -> String {
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    for c in arg.chars() {
        match c {
            '"' | '`' | '$' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '%' => out.push_str("%%"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The satellite's arguments on Linux and Windows (and the program `Exec` names).
pub fn satellite_args(app_id: &str, profile: &str) -> [String; 4] {
    ["--app-window".into(), app_id.into(), "--profile".into(), profile.into()]
}

/// The `.desktop` entry for an app.
pub fn desktop_entry(slug: &str, name: &str, app_id: &str, exe: &str, profile: &str) -> String {
    let id = identity(slug);
    let exec = std::iter::once(exe.to_string()).chain(satellite_args(app_id, profile)).map(|a| exec_arg(&a)).collect::<Vec<_>>().join(" ");
    let name: String = name.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    format!(
        "[Desktop Entry]\nType=Application\nVersion=1.0\nName={}\nComment={}\nExec={}\nIcon={id}\nStartupWMClass={id}\nCategories=Utility;\nTerminal=false\nX-Mini-AppId={}\n",
        desktop_escape(&name),
        desktop_escape("A Mini app"),
        desktop_escape(&exec),
        desktop_escape(app_id),
    )
}

/// The entitlements a clone keeps from Mini's own: all but those that need Mini's team signature (keychain groups,
/// application identifier, app groups, `com.apple.developer.*`). `None` when nothing is left or the text is not read.
pub fn filter_entitlements(xml: &str) -> Option<String> {
    let start = xml.find("<dict>")? + "<dict>".len();
    let end = xml.rfind("</dict>")?;
    let mut rest = xml.get(start..end)?;
    let mut kept = String::new();
    loop {
        let trimmed = rest.trim_start();
        if trimmed.is_empty() {
            break;
        }
        let after_key = trimmed.strip_prefix("<key>")?;
        let close = after_key.find("</key>")?;
        let key = &after_key[..close];
        let after = after_key[close + "</key>".len()..].trim_start();
        let len = xml_value_len(after)?;
        let drop = matches!(key, "keychain-access-groups" | "com.apple.application-identifier" | "com.apple.security.application-groups") || key.starts_with("com.apple.developer.");
        if !drop {
            kept.push_str(&format!("\t<key>{key}</key>\n\t{}\n", &after[..len]));
        }
        rest = &after[len..];
    }
    (!kept.is_empty()).then(|| format!("{PLIST_HEAD}<dict>\n{kept}</dict>\n</plist>\n"))
}

/// The length of the one XML element `s` starts with, its nested elements of the same name counted.
fn xml_value_len(s: &str) -> Option<usize> {
    let open_end = s.find('>')?;
    let tag = s.get(1..open_end)?;
    if !s.starts_with('<') || tag.starts_with('/') {
        return None;
    }
    if tag.ends_with('/') {
        return Some(open_end + 1);
    }
    let name = tag.split_whitespace().next()?;
    let (open, close) = (format!("<{name}"), format!("</{name}>"));
    let mut depth = 1usize;
    let mut at = open_end + 1;
    while depth > 0 {
        let next_close = at + s.get(at..)?.find(&close)?;
        // Opening tags of the same name before that close, not counting self-closing ones.
        let mut scan = at;
        while let Some(i) = s.get(scan..next_close).and_then(|t| t.find(&open)) {
            let i = scan + i;
            let after = s.as_bytes().get(i + open.len()).copied();
            if matches!(after, Some(b'>' | b' ' | b'\t' | b'\n')) {
                let end = i + s.get(i..)?.find('>')?;
                if !s[..end].ends_with('/') {
                    depth += 1;
                }
            }
            scan = i + open.len();
        }
        depth -= 1;
        at = next_close + close.len();
    }
    Some(at)
}

/// The `.app` folder of a path, if the path lies inside one (Mini's own `Mini.app` for its binary).
pub fn enclosing_app(exe: &Path) -> Option<PathBuf> {
    exe.ancestors().skip(1).find(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("app"))).map(Path::to_path_buf)
}

/// The bundle's `Contents/Resources/mini-app.json`: which app, which profile and where the real Mini is.
pub fn sidecar(rec: &Record, profile: &Path, exe: &Path) -> Value {
    json!({
        "appId": rec.app_id,
        "viewId": rec.view_id,
        "name": rec.name,
        "slug": rec.slug,
        "profile": profile.to_string_lossy(),
        "miniApp": enclosing_app(exe).map(|p| p.to_string_lossy().into_owned()),
        "miniExe": exe.to_string_lossy(),
        "miniVersion": VERSION,
    })
}

// ---------------------------------------------------------------- files

/// `path` with every component after `root` a plain name, and its nearest existing folder inside `root` once links
/// are followed. `root` must be absolute.
pub fn confined(root: &Path, path: &Path) -> MiniResult<()> {
    let refused = || MiniError::forbidden("Mini will not write there.").with_detail(json!({ "reason": "outside_launcher_folder" }));
    if !root.is_absolute() {
        return Err(refused());
    }
    let rest = path.strip_prefix(root).map_err(|_| refused())?;
    if rest.as_os_str().is_empty() || !rest.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(refused());
    }
    let Ok(real_root) = std::fs::canonicalize(root) else {
        // Nothing under a root that does not exist yet can lead elsewhere.
        return Ok(());
    };
    let existing = path.parent().into_iter().flat_map(Path::ancestors).find(|p| p.exists());
    match existing.map(std::fs::canonicalize) {
        Some(Ok(real)) if real.starts_with(&real_root) => Ok(()),
        _ => Err(refused()),
    }
}

fn io_err(what: &str, e: std::io::Error) -> MiniError {
    // The path is left out: it names the person's home folder.
    MiniError::new(ErrorCode::Internal, format!("Mini could not {what}: {}", e.kind()))
}

/// Writes `bytes` to a new file beside `path` and renames it over `path`.
fn write_atomic(path: &Path, bytes: &[u8]) -> MiniResult<()> {
    let dir = path.parent().ok_or_else(|| MiniError::new(ErrorCode::Internal, "A file has no folder."))?;
    std::fs::create_dir_all(dir).map_err(|e| io_err("make a folder", e))?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| io_err("write a file", e))?;
    tmp.write_all(bytes).map_err(|e| io_err("write a file", e))?;
    tmp.persist(path).map_err(|e| io_err("write a file", e.error))?;
    Ok(())
}

fn remove_path(root: &Path, path: &Path) {
    if confined(root, path).is_err() {
        return;
    }
    let result = match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => std::fs::remove_dir_all(path),
        Ok(_) => std::fs::remove_file(path),
        Err(_) => return,
    };
    if let Err(e) = result {
        tracing::warn!(error = %e.kind(), "could not remove a launcher file");
    }
}

// ---------------------------------------------------------------- places and processes

/// What starts a satellite.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Launch {
    /// macOS: `open <bundle>`.
    Open(PathBuf),
    /// Linux and Windows: Mini's own binary with [`satellite_args`].
    Exec { program: PathBuf, args: Vec<OsString> },
}

pub type Spawner = Arc<dyn Fn(&Launch) -> std::io::Result<()> + Send + Sync>;

/// Where launchers go on this computer, and the binary they start. Tests point these at a temporary folder.
#[derive(Debug, Clone)]
pub struct Places {
    pub os: Os,
    /// The person's home folder (macOS bundles go under `~/Applications`).
    pub home: PathBuf,
    /// `$XDG_DATA_HOME`, or `~/.local/share`.
    pub data_home: PathBuf,
    /// `%APPDATA%`.
    pub appdata: PathBuf,
    /// Mini's own binary.
    pub exe: PathBuf,
    /// Run the system's tools (`cp -c`, `codesign`, `touch`, `update-desktop-database`). Off in tests.
    pub run_tools: bool,
}

impl Places {
    pub fn detect() -> Self {
        let env = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from).filter(|p| p.is_absolute());
        let home = env("HOME").or_else(|| env("USERPROFILE")).unwrap_or_default();
        let data_home = env("XDG_DATA_HOME").unwrap_or_else(|| if home.as_os_str().is_empty() { PathBuf::new() } else { home.join(".local").join("share") });
        let appdata = env("APPDATA").unwrap_or_default();
        // A launcher outlives this run: from an AppImage it starts the file, not the program inside its mount.
        let exe = crate::linux_desktop::lasting_exe().unwrap_or_default();
        Places { os: Os::current(), home, data_home, appdata, exe, run_tools: true }
    }

    /// The folder this system's launchers go in.
    fn root(&self) -> PathBuf {
        match self.os {
            Os::Mac => mac_root(&self.home),
            Os::Linux => self.data_home.clone(),
            Os::Windows => windows_root(&self.appdata),
        }
    }

    fn need_root(&self) -> MiniResult<PathBuf> {
        let root = self.root();
        if !root.is_absolute() || !self.exe.is_absolute() {
            return Err(MiniError::new(ErrorCode::Internal, "Mini could not find where apps go on this computer."));
        }
        Ok(root)
    }
}

/// Starts a program that outlives this request and is not tied to Mini's terminal or process group.
pub fn spawn_detached(launch: &Launch) -> std::io::Result<()> {
    let mut cmd = match launch {
        Launch::Open(bundle) => {
            let mut c = Command::new("open");
            c.arg(bundle);
            c
        }
        Launch::Exec { program, args } => {
            let mut c = Command::new(program);
            c.args(args);
            c
        }
    };
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    let mut child = cmd.spawn()?;
    // Reaped when it ends, so a closed satellite does not linger as a zombie while Mini runs.
    std::thread::Builder::new().name("own-app-wait".into()).spawn(move || {
        let _ = child.wait();
    })?;
    Ok(())
}

/// Runs a tool and says whether it succeeded. Its output is not logged: it may name the person's folders.
fn tool(program: &str, args: &[&std::ffi::OsStr]) -> bool {
    Command::new(program).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
}

// ---------------------------------------------------------------- launchers

fn launcher_path(places: &Places, rec: &Record) -> PathBuf {
    match places.os {
        Os::Mac => mac_bundle(&places.home, &rec.name, &rec.slug),
        Os::Linux => linux_desktop_file(&places.data_home, &rec.slug),
        Os::Windows => windows_shortcut(&places.appdata, &rec.name, &rec.slug),
    }
}

/// Whether the launcher the host makes is in place (on Windows the `.ico`; the shortcut is the satellite's).
fn launcher_present(places: &Places, profile: &Path, rec: &Record) -> bool {
    match places.os {
        Os::Windows => record_dir(profile, &rec.slug).join("icon.ico").is_file(),
        _ => launcher_path(places, rec).exists(),
    }
}

fn install(places: &Places, profile: &Path, rec: &Record, icons: &Icons) -> MiniResult<()> {
    match places.os {
        Os::Mac => install_mac(places, profile, rec, icons),
        Os::Linux => install_linux(places, profile, rec, icons),
        Os::Windows => {
            let path = record_dir(profile, &rec.slug).join("icon.ico");
            confined(&profile.join(RECORDS), &path)?;
            write_atomic(&path, &ico(&icons.png256))
        }
    }
}

fn utf8<'a>(path: &'a Path, what: &str) -> MiniResult<&'a str> {
    path.to_str().ok_or_else(|| MiniError::new(ErrorCode::UnsupportedRole, format!("Mini cannot make a launcher because the path of {what} is not plain text.")))
}

fn install_linux(places: &Places, profile: &Path, rec: &Record, icons: &Icons) -> MiniResult<()> {
    let root = places.need_root()?;
    let (desktop, icon) = (linux_desktop_file(&root, &rec.slug), linux_icon_file(&root, &rec.slug));
    confined(&root, &desktop)?;
    confined(&root, &icon)?;
    let text = desktop_entry(&rec.slug, &rec.name, &rec.app_id, utf8(&places.exe, "Mini")?, utf8(profile, "the profile")?);
    // The icon first: a launcher that appears before its icon shows a blank one until the next refresh.
    write_atomic(&icon, &icons.png512)?;
    write_atomic(&desktop, text.as_bytes())?;
    if places.run_tools {
        if let Some(dir) = desktop.parent() {
            let _ = tool("update-desktop-database", &[dir.as_os_str()]);
        }
    }
    Ok(())
}

fn mini_min_os(exe: &Path) -> String {
    let plist = exe.parent().and_then(Path::parent).map(|contents| contents.join("Info.plist"));
    plist.and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| min_os_of(&t)).unwrap_or_else(|| "12.0".into())
}

fn install_mac(places: &Places, profile: &Path, rec: &Record, icons: &Icons) -> MiniResult<()> {
    let root = places.need_root()?;
    let bundle = mac_bundle(&places.home, &rec.name, &rec.slug);
    confined(&root, &bundle)?;
    std::fs::create_dir_all(&root).map_err(|e| io_err("make the Mini Apps folder", e))?;
    // Built beside the final place, then renamed in, so the Dock never sees half a bundle.
    let staging = tempfile::Builder::new().prefix(".mini-app-").tempdir_in(&root).map_err(|e| io_err("make an app", e))?;
    let tmp = staging.path().join("b.app");
    let contents = tmp.join("Contents");
    write_atomic(&contents.join("Info.plist"), info_plist(&rec.slug, &rec.name, &mini_min_os(&places.exe), VERSION).as_bytes())?;
    write_atomic(&contents.join("Resources").join(format!("{ICON_NAME}.icns")), &icns(icons))?;
    let side = serde_json::to_vec_pretty(&sidecar(rec, profile, &places.exe)).unwrap_or_default();
    write_atomic(&contents.join("Resources").join("mini-app.json"), &side)?;
    let program = contents.join("MacOS").join("mini");
    std::fs::create_dir_all(contents.join("MacOS")).map_err(|e| io_err("make an app", e))?;
    // An APFS clone takes no space; a plain copy elsewhere.
    let cloned = places.run_tools && tool("cp", &["-c".as_ref(), places.exe.as_os_str(), program.as_os_str()]);
    if !cloned {
        std::fs::copy(&places.exe, &program).map_err(|e| io_err("copy Mini into the app", e))?;
    }
    if places.run_tools {
        sign(&places.exe, &tmp, &identity(&rec.slug))?;
    }
    if bundle.exists() {
        let old = staging.path().join("old.app");
        std::fs::rename(&bundle, &old).map_err(|e| io_err("replace the app", e))?;
    }
    std::fs::rename(&tmp, &bundle).map_err(|e| io_err("put the app in place", e))?;
    if places.run_tools {
        // LaunchServices reads the icon again when the bundle's date changes.
        let _ = tool("touch", &[bundle.as_os_str()]);
    }
    Ok(())
}

/// Ad-hoc signs `bundle` with its own identifier, with Mini's entitlements less the restricted ones.
fn sign(exe: &Path, bundle: &Path, id: &str) -> MiniResult<()> {
    let read = Command::new("codesign").args(["-d", "--entitlements", ":-"]).arg(exe).stdin(Stdio::null()).stderr(Stdio::null()).output();
    let ents = read.ok().filter(|o| o.status.success()).and_then(|o| String::from_utf8(o.stdout).ok()).and_then(|x| filter_entitlements(&x));
    let file = match ents {
        Some(xml) => {
            let mut f = tempfile::NamedTempFile::new().map_err(|e| io_err("sign the app", e))?;
            f.write_all(xml.as_bytes()).map_err(|e| io_err("sign the app", e))?;
            Some(f)
        }
        None => None,
    };
    let mut cmd = Command::new("codesign");
    cmd.args(["--force", "--sign", "-", "--identifier", id]);
    if let Some(f) = &file {
        cmd.arg("--entitlements").arg(f.path());
    }
    let ok = cmd.arg(bundle).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success());
    if !ok {
        return Err(MiniError::new(ErrorCode::Internal, "Mini could not sign the app it made. Try again, or check that Xcode's command line tools are installed."));
    }
    Ok(())
}

fn remove_launcher(places: &Places, rec: &Record) {
    let root = places.root();
    match places.os {
        Os::Mac | Os::Windows => remove_path(&root, &launcher_path(places, rec)),
        Os::Linux => {
            remove_path(&root, &linux_desktop_file(&root, &rec.slug));
            remove_path(&root, &linux_icon_file(&root, &rec.slug));
            if places.run_tools {
                let dir = root.join("applications");
                if dir.is_dir() {
                    let _ = tool("update-desktop-database", &[dir.as_os_str()]);
                }
            }
        }
    }
}

fn launch_for(places: &Places, profile: &Path, rec: &Record) -> Launch {
    match places.os {
        Os::Mac => Launch::Open(mac_bundle(&places.home, &rec.name, &rec.slug)),
        _ => Launch::Exec {
            program: places.exe.clone(),
            args: vec!["--app-window".into(), rec.app_id.clone().into(), "--profile".into(), profile.as_os_str().to_owned()],
        },
    }
}

// ---------------------------------------------------------------- the running satellites

#[derive(Debug, Default, Clone, Copy)]
struct Beat {
    last: Option<Instant>,
    launched: Option<Instant>,
    focus: bool,
    quit: bool,
}

impl Beat {
    fn alive(&self, now: Instant) -> bool {
        self.last.is_some_and(|t| now.saturating_duration_since(t) < ALIVE)
    }

    /// Started a moment ago and has not beaten since.
    fn starting(&self, now: Instant) -> bool {
        self.launched.is_some_and(|t| now.saturating_duration_since(t) < STARTING && self.last.is_none_or(|b| b < t))
    }
}

/// The satellites, and where launchers go. One per host.
pub struct OwnApps {
    places: Places,
    spawn: Spawner,
    beats: Mutex<HashMap<String, Beat>>,
    /// One write of launchers and records at a time.
    writing: Mutex<()>,
}

impl OwnApps {
    pub fn new(places: Places, spawn: Spawner) -> Arc<Self> {
        Arc::new(OwnApps { places, spawn, beats: Mutex::default(), writing: Mutex::default() })
    }

    /// This computer's places, and real processes.
    pub fn detect() -> Arc<Self> {
        Self::new(Places::detect(), Arc::new(spawn_detached))
    }

    fn beats(&self) -> std::sync::MutexGuard<'_, HashMap<String, Beat>> {
        self.beats.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn running(&self, app_id: &str) -> bool {
        self.beats().get(app_id).is_some_and(|b| b.alive(Instant::now()))
    }

    /// How many satellites are open now: those whose beat is alive. The desktop keeps Mini's engine running while any is
    /// (closing Mini's window or quitting Mini steps back instead of ending), and ends it once the last one has gone.
    pub fn live_count(&self) -> usize {
        let now = Instant::now();
        self.beats().values().filter(|b| b.alive(now)).count()
    }

    /// Starts the satellite, or asks the running one to come forward. `true` when one was started.
    fn launch_or_focus(&self, profile: &Path, rec: &Record) -> MiniResult<bool> {
        let now = Instant::now();
        {
            let mut beats = self.beats();
            let b = beats.entry(rec.app_id.clone()).or_default();
            b.quit = false;
            if b.alive(now) || b.starting(now) {
                b.focus = true;
                return Ok(false);
            }
        }
        (self.spawn)(&launch_for(&self.places, profile, rec)).map_err(|e| MiniError::new(ErrorCode::Internal, format!("Mini could not start the app: {}", e.kind())))?;
        self.beats().entry(rec.app_id.clone()).or_default().launched = Some(Instant::now());
        Ok(true)
    }

    fn beat(&self, app_id: &str, exists: bool) -> (bool, bool) {
        let mut beats = self.beats();
        let b = beats.entry(app_id.to_string()).or_default();
        if b.quit || !exists {
            beats.remove(app_id);
            return (false, true);
        }
        b.last = Some(Instant::now());
        (std::mem::take(&mut b.focus), false)
    }

    fn ask_to_quit(&self, app_id: &str) {
        let mut beats = self.beats();
        let b = beats.entry(app_id.to_string()).or_default();
        *b = Beat { quit: true, ..Beat::default() };
    }

    /// Asks a running satellite to close at its next beat; does nothing when none is running, so a later launch is not
    /// told to quit.
    fn close_if_running(&self, app_id: &str) {
        let now = Instant::now();
        if let Some(b) = self.beats().get_mut(app_id).filter(|b| b.alive(now)) {
            b.quit = true;
        }
    }

    fn view(&self, rec: &Record) -> Value {
        json!({ "appId": rec.app_id, "viewId": rec.view_id, "name": rec.name, "createdAt": rec.created_at, "running": self.running(&rec.app_id) })
    }

    // ---- the work behind each route (blocking)

    fn list(&self, profile: &Path) -> Vec<Record> {
        let mut out: Vec<Record> = std::fs::read_dir(profile.join(RECORDS))
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter_map(|e| Record::read(&e.path()))
            .collect();
        out.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.name.cmp(&b.name)));
        out
    }

    fn create(&self, profile: &Path, app_id: String, view_id: String, name: String, icons: Icons) -> MiniResult<(Record, bool)> {
        let _one = self.writing.lock().unwrap_or_else(|e| e.into_inner());
        let slug = slug(&app_id);
        let dir = record_dir(profile, &slug);
        confined(&profile.join(RECORDS), &dir)?;
        let before = Record::read(&dir);
        if let Some(b) = before.as_ref().filter(|b| b.app_id != app_id) {
            return Err(MiniError::new(ErrorCode::Conflict, format!("{} already has its own launcher under the same name. Remove it first.", b.name)).with_detail(json!({ "reason": "slug_taken" })));
        }
        let rec = Record { app_id, view_id, name, slug, created_at: before.as_ref().map_or_else(mini_contract::now_ms, |b| b.created_at), mini_version: VERSION.into() };
        icons.save(&dir)?;
        rec.write(&dir)?;
        if let Some(b) = before.as_ref().filter(|b| launcher_path(&self.places, b) != launcher_path(&self.places, &rec)) {
            remove_launcher(&self.places, b);
        }
        install(&self.places, profile, &rec, &icons)?;
        let launched = self.launch_or_focus(profile, &rec)?;
        Ok((rec, launched))
    }

    fn open(&self, profile: &Path, rec: &Record) -> MiniResult<bool> {
        {
            let _one = self.writing.lock().unwrap_or_else(|e| e.into_inner());
            if !launcher_present(&self.places, profile, rec) {
                let icons = Icons::load(&record_dir(profile, &rec.slug))?;
                install(&self.places, profile, rec, &icons)?;
            }
        }
        self.launch_or_focus(profile, rec)
    }

    fn remove(&self, profile: &Path, rec: &Record) {
        let _one = self.writing.lock().unwrap_or_else(|e| e.into_inner());
        self.ask_to_quit(&rec.app_id);
        remove_launcher(&self.places, rec);
        remove_path(&profile.join(RECORDS), &record_dir(profile, &rec.slug));
    }

    /// Makes again the launchers that are out of date: a macOS bundle cloned from another Mini version (its sidecar
    /// says which), a `.desktop` entry whose text changed (Mini moved). Launchers the person deleted stay deleted.
    pub fn refresh(&self, profile: &Path) -> usize {
        let mut refreshed = 0;
        for rec in self.list(profile) {
            let path = launcher_path(&self.places, &rec);
            let stale = match self.places.os {
                Os::Mac => path.is_dir() && {
                    let side = std::fs::read(path.join("Contents").join("Resources").join("mini-app.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
                    side.as_ref().and_then(|v| v["miniVersion"].as_str()) != Some(VERSION)
                },
                Os::Linux => path.is_file() && {
                    let want = match (self.places.exe.to_str(), profile.to_str()) {
                        (Some(exe), Some(p)) => desktop_entry(&rec.slug, &rec.name, &rec.app_id, exe, p),
                        _ => continue,
                    };
                    std::fs::read_to_string(&path).ok().as_deref() != Some(want.as_str())
                },
                Os::Windows => false,
            };
            if !stale {
                continue;
            }
            let _one = self.writing.lock().unwrap_or_else(|e| e.into_inner());
            let dir = record_dir(profile, &rec.slug);
            let done = Icons::load(&dir).and_then(|icons| install(&self.places, profile, &rec, &icons)).and_then(|()| Record { mini_version: VERSION.into(), ..rec.clone() }.write(&dir));
            match done {
                Ok(()) => refreshed += 1,
                Err(e) => tracing::warn!(app = %rec.app_id, error = %e.message, "could not refresh an app's own launcher"),
            }
        }
        refreshed
    }
}

/// Refreshes out-of-date launchers off the start path. Desktop role, with the lab on.
pub fn spawn_refresh(state: S, own: Arc<OwnApps>) {
    if state.role != "desktop" || !lab_on(&state) {
        return;
    }
    tokio::task::spawn_blocking(move || {
        let n = own.refresh(&state.profile);
        if n > 0 {
            tracing::info!(count = n, "refreshed apps' own launchers for this Mini version");
        }
    });
}

// ---------------------------------------------------------------- HTTP

/// Whether the person turned the Labs switch on.
pub fn lab_on(state: &HostState) -> bool {
    matches!(state.setting_cached(SETTING), Ok(Some(Value::Bool(true))))
}

fn desktop_only(state: &HostState, c: &Caller) -> ApiResult<()> {
    c.need_shell()?;
    if state.role != "desktop" {
        return Err(ApiError(MiniError::new(ErrorCode::UnsupportedRole, "Opening an app as an app of its own needs the Mini desktop app.").with_detail(json!({ "reason": "not_desktop" }))));
    }
    Ok(())
}

fn gate(state: &HostState, c: &Caller) -> ApiResult<()> {
    desktop_only(state, c)?;
    if !lab_on(state) {
        return Err(ApiError(MiniError::forbidden("Opening an app as an app of its own is turned off. Turn on “Open a pane as its own app” in Settings › Advanced › Labs.").with_detail(json!({ "reason": "lab_off" }))));
    }
    Ok(())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> MiniResult<T> + Send + 'static) -> ApiResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|_| ApiError(MiniError::new(ErrorCode::Internal, "The work stopped before it finished.")))?.map_err(ApiError)
}

fn not_found() -> MiniError {
    MiniError::new(ErrorCode::NotFound, "That app has no launcher of its own.")
}

/// The installed, switched-on app `app_id`, and its view `view_id` when given.
fn check_app(state: &HostState, app_id: &str, view_id: Option<&str>) -> MiniResult<()> {
    if !plain_id(app_id) {
        return Err(MiniError::invalid("appId is not an app id.").with_detail(json!({ "field": "appId" })));
    }
    let apps = state.cached_apps()?;
    let Some(app) = apps.iter().find(|a| a.id == app_id) else {
        return Err(MiniError::new(ErrorCode::NotFound, "That app is not installed.").with_detail(json!({ "field": "appId" })));
    };
    if !app.enabled {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{} is switched off. Switch it on in the Library first.", app.manifest.name)).with_detail(json!({ "reason": "app_disabled" })));
    }
    if let Some(view) = view_id {
        if !plain_view(view) || !app.manifest.views.iter().any(|v| v.id == view) {
            return Err(MiniError::invalid(format!("{} has no such view.", app.manifest.name)).with_detail(json!({ "field": "viewId" })));
        }
    }
    Ok(())
}

pub fn router(state: S, bg: Background, own: Arc<OwnApps>) -> Router {
    Router::new()
        .route("/api/v1/own-apps", get(list).post(create).layer(DefaultBodyLimit::max(BODY_LIMIT)))
        .route("/api/v1/own-apps/back", post(back))
        .route("/api/v1/own-apps/{app_id}", delete(remove))
        .route("/api/v1/own-apps/{app_id}/open", post(open))
        .route("/api/v1/own-apps/{app_id}/beat", post(beat))
        .layer(Extension(bg))
        .layer(Extension(own))
        .with_state(state)
}

async fn list(State(s): State<S>, Extension(own): Extension<Arc<OwnApps>>, c: Caller) -> ApiResult<Json<Value>> {
    gate(&s, &c)?;
    let (profile, own2) = (s.profile.clone(), own.clone());
    let records = blocking(move || Ok(own2.list(&profile))).await?;
    Ok(Json(json!({ "apps": records.iter().map(|r| own.view(r)).collect::<Vec<_>>() })))
}

async fn create(State(s): State<S>, Extension(own): Extension<Arc<OwnApps>>, c: Caller, crate::api::JsonBody(body): crate::api::JsonBody<CreateBody>) -> ApiResult<Json<Value>> {
    gate(&s, &c)?;
    check_app(&s, &body.app_id, Some(&body.view_id))?;
    let name = clean_name(&body.name)?;
    let (profile, own2) = (s.profile.clone(), own.clone());
    let (rec, launched) = blocking(move || {
        let icons = decode_icons(&body.icons)?;
        own2.create(&profile, body.app_id, body.view_id, name, icons)
    })
    .await?;
    tracing::info!(app = %rec.app_id, launched, "an app has its own launcher");
    Ok(Json(json!({ "app": own.view(&rec), "launched": launched })))
}

fn stored(s: &HostState, app_id: &str) -> MiniResult<Record> {
    if !plain_id(app_id) {
        return Err(not_found());
    }
    Record::read(&record_dir(&s.profile, &slug(app_id))).filter(|r| r.app_id == app_id).ok_or_else(not_found)
}

async fn open(State(s): State<S>, Extension(own): Extension<Arc<OwnApps>>, c: Caller, UrlPath(app_id): UrlPath<String>) -> ApiResult<Json<Value>> {
    gate(&s, &c)?;
    let rec = stored(&s, &app_id)?;
    check_app(&s, &app_id, None)?;
    let (profile, own2, rec2) = (s.profile.clone(), own.clone(), rec.clone());
    let launched = blocking(move || own2.open(&profile, &rec2)).await?;
    Ok(Json(json!({ "app": own.view(&rec), "launched": launched })))
}

async fn remove(State(s): State<S>, Extension(own): Extension<Arc<OwnApps>>, c: Caller, UrlPath(app_id): UrlPath<String>) -> ApiResult<Json<Value>> {
    gate(&s, &c)?;
    let rec = stored(&s, &app_id)?;
    let profile = s.profile.clone();
    blocking(move || {
        own.remove(&profile, &rec);
        Ok(())
    })
    .await?;
    tracing::info!(app = %app_id, "removed an app's own launcher");
    Ok(Json(json!({ "ok": true })))
}

async fn beat(State(s): State<S>, Extension(own): Extension<Arc<OwnApps>>, c: Caller, UrlPath(app_id): UrlPath<String>) -> ApiResult<Json<Value>> {
    desktop_only(&s, &c)?;
    if !lab_on(&s) {
        return Ok(Json(json!({ "focus": false, "quit": true })));
    }
    let exists = plain_id(&app_id) && record_dir(&s.profile, &slug(&app_id)).join("app.json").is_file();
    let (focus, quit) = own.beat(&app_id, exists);
    Ok(Json(json!({ "focus": focus, "quit": quit })))
}

async fn back(State(s): State<S>, Extension(bg): Extension<Background>, Extension(own): Extension<Arc<OwnApps>>, c: Caller, crate::api::JsonBody(body): crate::api::JsonBody<BackBody>) -> ApiResult<Json<Value>> {
    gate(&s, &c)?;
    if !plain_id(&body.app_id) {
        return Err(ApiError(MiniError::invalid("appId is not an app id.").with_detail(json!({ "field": "appId" }))));
    }
    if !plain_view(&body.view_id) {
        return Err(ApiError(MiniError::invalid("viewId is not a view id.").with_detail(json!({ "field": "viewId" }))));
    }
    s.emit(Event::new(BACK_EVENT, json!({ "appId": body.app_id, "viewId": body.view_id })));
    bg.request_open();
    // The view is back on the desk: the standalone window closes itself, and its next beat makes sure of it in case the
    // webview ignored the close.
    own.close_if_running(&body.app_id);
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
#[path = "own_apps_tests.rs"]
mod tests;
