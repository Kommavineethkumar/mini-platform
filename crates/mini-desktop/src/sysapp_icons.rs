//! The pictures of the installed applications, for their rows in the command palette (`sysapps.rs` lists the apps).
//!
//! The list of apps goes to the palette first and shows at once. The page then asks for the pictures (`system.appIcons`),
//! and they are read here on a background thread and handed over a few at a time. Each one is kept until the app changes,
//! so the next window that asks has them right away.
//!
//! macOS and Windows are asked for the picture they show themselves, so an app whose icon is in an asset catalogue, an app
//! with an old `.icns` file and a website kept as an app all work the same. On Linux the entry names its icon and the
//! picture is looked up in the person's icon theme.

use base64::Engine;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

/// Pixels along each side: twice the largest size the palette shows an app at.
#[cfg(any(target_os = "macos", windows, target_os = "linux"))]
const SIDE: u32 = 64;
/// How many pictures go to the page at once.
pub const AT_ONCE: usize = 24;
/// A larger picture is left out: a list of small rows has no use for it.
#[cfg(any(target_os = "linux", test))]
const MAX_BYTES: u64 = 256 * 1024;

/// A picture as the page can show it (`data:image/png;base64,…`), or `None` when the app has none.
pub type Icon = Option<Arc<str>>;

/// What was read, by the app's path, with when the app was last changed on disk.
type Kept = HashMap<String, (Option<SystemTime>, Icon)>;
static KEPT: Mutex<Option<Kept>> = Mutex::new(None);

/// Read the pictures of `paths` and hand them to `each` in batches, those in the order asked. Runs on the caller's thread,
/// which must not be the main one. `theme`: the person's icon theme (Linux).
pub fn read_all(paths: &[String], theme: Option<&str>, mut each: impl FnMut(Vec<(String, Icon)>)) {
    let reader = Reader::new(theme);
    for batch in paths.chunks(AT_ONCE) {
        // One reader at a time: a second window that asks meanwhile finds each batch already kept.
        let mut kept = KEPT.lock().unwrap_or_else(PoisonError::into_inner);
        let kept = kept.get_or_insert_with(HashMap::new);
        let read = |path: &String| {
            let changed = std::fs::metadata(path).and_then(|m| m.modified()).ok();
            if let Some((_, icon)) = kept.get(path).filter(|(at, _)| *at == changed) {
                return (path.clone(), icon.clone());
            }
            let icon = reader.icon(Path::new(path));
            kept.insert(path.clone(), (changed, icon.clone()));
            (path.clone(), icon)
        };
        each(batch.iter().map(read).collect());
    }
}

/// A batch as the page takes it: the picture by the app's path, `null` for an app without one.
pub fn as_json(batch: &[(String, Icon)]) -> Value {
    Value::Object(batch.iter().map(|(path, icon)| (path.clone(), icon.as_deref().map_or(Value::Null, Value::from))).collect::<Map<_, _>>())
}

fn data_uri(kind: &str, bytes: &[u8]) -> Arc<str> {
    format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)).into()
}

#[cfg(target_os = "macos")]
struct Reader;

#[cfg(target_os = "macos")]
impl Reader {
    fn new(_theme: Option<&str>) -> Reader {
        Reader
    }

    /// The icon the Finder shows for the app, drawn at the size the palette needs.
    fn icon(&self, path: &Path) -> Icon {
        use objc2::AnyThread;
        use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSCompositingOperation, NSDeviceRGBColorSpace, NSGraphicsContext, NSWorkspace};
        use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSSize, NSString};

        objc2::rc::autoreleasepool(|_| {
            let icon = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(path.to_str()?));
            let side = SIDE as isize;
            // SAFETY: with no planes given, the bitmap makes its own memory for the size and format asked.
            let bitmap = unsafe {
                NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
                    NSBitmapImageRep::alloc(), std::ptr::null_mut(), side, side, 8, 4, true, false, NSDeviceRGBColorSpace, 0, 0,
                )
            }?;
            let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&bitmap)?;
            // The current context is this thread's own, and it is put back below.
            NSGraphicsContext::saveGraphicsState_class();
            NSGraphicsContext::setCurrentContext(Some(&context));
            let whole = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(f64::from(SIDE), f64::from(SIDE)));
            icon.drawInRect_fromRect_operation_fraction(whole, NSRect::ZERO, NSCompositingOperation::Copy, 1.0);
            context.flushGraphics();
            NSGraphicsContext::restoreGraphicsState_class();
            // SAFETY: no properties are given, so none has a wrong type.
            let png = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
            Some(data_uri("image/png", &png.to_vec()))
        })
    }
}

#[cfg(windows)]
struct Reader {
    com: bool,
}

#[cfg(windows)]
impl Reader {
    fn new(_theme: Option<&str>) -> Reader {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        // SAFETY: balanced in `drop`, on the same thread.
        Reader { com: unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok() }
    }

    /// The icon the Start menu shows for the shortcut, without the arrow of a link.
    fn icon(&self, path: &Path) -> Icon {
        let (wide, high, bgra) = shell_picture(path).ok()?;
        Some(data_uri("image/png", &png_of(wide, high, &bgra)?))
    }
}

#[cfg(windows)]
impl Drop for Reader {
    fn drop(&mut self) {
        if self.com {
            // SAFETY: `new` started COM on this thread.
            unsafe { windows::Win32::System::Com::CoUninitialize() };
        }
    }
}

/// The picture Windows keeps for `path`: its width, height and pixels (blue, green, red, alpha, from the top).
#[cfg(windows)]
fn shell_picture(path: &Path) -> windows::core::Result<(u32, u32, Vec<u8>)> {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{E_FAIL, SIZE};
    use windows::Win32::Graphics::Gdi::{DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CreateCompatibleDC, DIB_RGB_COLORS};
    use windows::Win32::UI::Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_ICONONLY};
    // SAFETY: COM runs on this thread (`Reader::new`); the bitmap and the DC are let go of below, and the buffer has the
    // size that a 32-bit picture of these measures needs.
    unsafe {
        let item: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(path.as_os_str()), None)?;
        let picture = item.GetImage(SIZE { cx: SIDE as i32, cy: SIDE as i32 }, SIIGBF_ICONONLY)?;
        let mut about = BITMAP::default();
        let known = GetObjectW(picture.into(), size_of::<BITMAP>() as i32, Some((&raw mut about).cast()));
        let (wide, high) = (about.bmWidth, about.bmHeight.abs());
        let mut pixels = Vec::new();
        let mut lines = 0;
        if known != 0 && (1..=1024).contains(&wide) && (1..=1024).contains(&high) {
            pixels.resize(wide as usize * high as usize * 4, 0u8);
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: wide, biHeight: -high, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() },
                ..Default::default()
            };
            let dc = CreateCompatibleDC(None);
            lines = GetDIBits(dc, picture, 0, high as u32, Some(pixels.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
            let _ = DeleteDC(dc);
        }
        let _ = DeleteObject(picture.into());
        if lines == high && lines > 0 { Ok((wide as u32, high as u32, pixels)) } else { Err(E_FAIL.into()) }
    }
}

/// Windows' pixels as a PNG. Their colours are already multiplied by the alpha, which a PNG's are not; a picture from
/// before icons had an alpha says 0 everywhere and is solid.
#[cfg(any(windows, test))]
fn png_of(wide: u32, high: u32, bgra: &[u8]) -> Option<Vec<u8>> {
    if bgra.is_empty() || bgra.len() != wide as usize * high as usize * 4 {
        return None;
    }
    let (pixels, _) = bgra.as_chunks::<4>();
    let solid = pixels.iter().all(|p| p[3] == 0);
    let rgba: Vec<u8> = pixels
        .iter()
        .flat_map(|&[b, g, r, a]| {
            let a = if solid { 255 } else { a };
            let plain = |c: u8| if a == 0 { 0 } else { ((u32::from(c) * 255 + u32::from(a) / 2) / u32::from(a)).min(255) as u8 };
            [plain(r), plain(g), plain(b), a]
        })
        .collect();
    let mut out = Vec::new();
    let mut png = png::Encoder::new(&mut out, wide, high);
    png.set_color(png::ColorType::Rgba);
    png.set_depth(png::BitDepth::Eight);
    let mut writer = png.write_header().ok()?;
    writer.write_image_data(&rgba).ok()?;
    writer.finish().ok()?;
    Some(out)
}

#[cfg(target_os = "linux")]
struct Reader {
    theme: icon_theme::IconTheme,
}

#[cfg(target_os = "linux")]
impl Reader {
    fn new(theme: Option<&str>) -> Reader {
        Reader { theme: icon_theme::IconTheme::load(&icon_theme::roots(), theme) }
    }

    fn icon(&self, path: &Path) -> Icon {
        let file = self.theme.find(&crate::sysapps::icon_name(path)?, SIDE)?;
        let kind = icon_theme::kind(&file)?;
        let size = std::fs::metadata(&file).ok()?.len();
        if size == 0 || size > MAX_BYTES {
            return None;
        }
        Some(data_uri(kind, &std::fs::read(&file).ok()?))
    }
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
struct Reader;

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
impl Reader {
    fn new(_theme: Option<&str>) -> Reader {
        Reader
    }

    fn icon(&self, _path: &Path) -> Icon {
        None
    }
}

/// Finding the picture an entry names (freedesktop Icon Theme Specification), in the folders as they are on disk: themes
/// name them `48x48/apps`, `apps/48` or `scalable/apps`, so the sizes are read from the names.
#[cfg(target_os = "linux")]
mod icon_theme {
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};

    /// Where themes are kept, most important first, and at the end the folder of pictures that belong to no theme.
    pub struct Roots {
        pub themes: Vec<PathBuf>,
        pub loose: Vec<PathBuf>,
    }

    pub fn roots() -> Roots {
        let get = |k: &str| std::env::var_os(k);
        let mut themes: Vec<PathBuf> = get("HOME").map(|h| PathBuf::from(h).join(".icons")).into_iter().collect();
        themes.extend(mini_host::linux_desktop::data_dirs(&get, "icons"));
        Roots { themes, loose: mini_host::linux_desktop::data_dirs(&get, "pixmaps") }
    }

    /// The picture for `name` in one theme, by how good it is: drawn at any size, or this many pixels wide.
    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    enum Size {
        Any,
        Pixels(u32),
    }

    /// The app pictures of the person's theme, the themes it builds on, and `hicolor`, which every theme falls back to.
    pub struct IconTheme {
        /// By theme, in order: the pictures there by icon name.
        themes: Vec<HashMap<String, Vec<(Size, PathBuf)>>>,
        loose: Vec<PathBuf>,
    }

    /// What a picture's file is, by its ending; `None` for one a page cannot show (`.xpm`).
    pub fn kind(file: &Path) -> Option<&'static str> {
        match file.extension()?.to_str()? {
            "png" => Some("image/png"),
            "svg" => Some("image/svg+xml"),
            _ => None,
        }
    }

    fn folders(dir: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(dir).map(|e| e.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect()).unwrap_or_default()
    }

    /// `48`, `48x48`, `32x32@2`, `64@2x`: the pixels a picture there has. `scalable`: any size.
    fn size_of(name: &str) -> Option<Size> {
        if name == "scalable" {
            return Some(Size::Any);
        }
        let (size, scale) = name.split_once('@').map_or((name, 1), |(s, x)| (s, x.trim_end_matches('x').parse().unwrap_or(1)));
        size.split('x').next()?.parse::<u32>().ok().map(|n| Size::Pixels(n.saturating_mul(scale)))
    }

    /// The folders of a theme that hold app pictures, `48x48/apps` or `apps/48`.
    fn app_folders(theme: &Path) -> Vec<(Size, PathBuf)> {
        let name = |p: &Path| p.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
        let mut out = Vec::new();
        for outer in folders(theme) {
            if name(&outer) == "apps" {
                out.extend(folders(&outer).into_iter().filter_map(|inner| Some((size_of(&name(&inner))?, inner))));
            } else if let Some(size) = size_of(&name(&outer)) {
                let inner = outer.join("apps");
                if inner.is_dir() {
                    out.push((size, inner));
                }
            }
        }
        out
    }

    fn inherits(index: &str) -> Vec<String> {
        index.lines().find_map(|l| l.trim().strip_prefix("Inherits")?.trim_start().strip_prefix('=')).map(|v| v.split(',').map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect()).unwrap_or_default()
    }

    /// A theme's name is one folder's name, never a way out of the folder.
    fn plain(name: &str) -> bool {
        !name.is_empty() && !name.contains('/') && name != "." && name != ".."
    }

    impl IconTheme {
        pub fn load(roots: &Roots, theme: Option<&str>) -> IconTheme {
            let mut order: Vec<String> = theme.filter(|t| plain(t)).map(String::from).into_iter().collect();
            let mut at = 0;
            while at < order.len() && order.len() < 16 {
                let index = roots.themes.iter().find_map(|r| std::fs::read_to_string(r.join(&order[at]).join("index.theme")).ok());
                for next in inherits(&index.unwrap_or_default()) {
                    if plain(&next) && next != "hicolor" && !order.contains(&next) {
                        order.push(next);
                    }
                }
                at += 1;
            }
            order.retain(|t| t != "hicolor");
            order.push("hicolor".into());
            let themes = order.iter().map(|theme| {
                let mut found: HashMap<String, Vec<(Size, PathBuf)>> = HashMap::new();
                for (size, dir) in roots.themes.iter().flat_map(|r| app_folders(&r.join(theme))) {
                    for file in std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()) {
                        if let (Some(kind), Some(name)) = (kind(&file), file.file_stem().and_then(|s| s.to_str())) {
                            let size = if kind == "image/svg+xml" { Size::Any } else { size };
                            found.entry(name.to_string()).or_default().push((size, file));
                        }
                    }
                }
                found
            });
            IconTheme { themes: themes.collect(), loose: roots.loose.clone() }
        }

        /// The picture an entry's `Icon` names: a file, or a name in the themes. Of several sizes, the smallest that is large
        /// enough, else the largest.
        pub fn find(&self, icon: &str, side: u32) -> Option<PathBuf> {
            if icon.starts_with('/') {
                return Some(PathBuf::from(icon)).filter(|p| p.is_file());
            }
            // Some entries write the ending too, which the specification does not allow.
            let name = [".png", ".svg", ".xpm"].iter().find_map(|e| icon.strip_suffix(e)).unwrap_or(icon);
            let worse = |size: &Size| match *size {
                Size::Pixels(n) if n >= side => (0, n - side),
                Size::Any => (1, 0),
                Size::Pixels(n) => (2, side - n),
            };
            if let Some((_, file)) = self.themes.iter().find_map(|t| t.get(name)?.iter().min_by_key(|(size, _)| worse(size))) {
                return Some(file.clone());
            }
            if !plain(name) {
                return None;
            }
            self.loose.iter().flat_map(|d| ["png", "svg"].map(|e| d.join(format!("{name}.{e}")))).find(|p| p.is_file())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn put(root: &Path, file: &str) {
            let path = root.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "x").unwrap();
        }

        #[test]
        fn a_picture_comes_from_the_persons_theme_then_what_it_builds_on_then_hicolor() {
            let dir = tempfile::tempdir().unwrap();
            let (themes, loose) = (dir.path().join("icons"), dir.path().join("pixmaps"));
            std::fs::create_dir_all(themes.join("Night")).unwrap();
            std::fs::write(themes.join("Night/index.theme"), "[Icon Theme]\nName=Night\nInherits=Day, hicolor\n").unwrap();
            for f in ["Night/apps/48/mail.svg", "Day/64x64/apps/mail.png", "Day/scalable/apps/maps.svg", "hicolor/48x48/apps/maps.png", "hicolor/16x16/apps/draw.png", "hicolor/128x128/apps/draw.png", "hicolor/256x256/apps/draw.png", "hicolor/48x48/apps/old.xpm", "hicolor/48x48/mimetypes/text.png"] {
                put(&themes, f);
            }
            put(&loose, "tool.png");
            let theme = IconTheme::load(&Roots { themes: vec![themes.clone()], loose: vec![loose.clone()] }, Some("Night"));
            let find = |name: &str| theme.find(name, 64);
            assert_eq!(find("mail"), Some(themes.join("Night/apps/48/mail.svg")));
            assert_eq!(find("maps"), Some(themes.join("Day/scalable/apps/maps.svg")));
            assert_eq!(find("draw"), Some(themes.join("hicolor/128x128/apps/draw.png")), "the smallest that is large enough");
            assert_eq!(find("draw.png"), Some(themes.join("hicolor/128x128/apps/draw.png")));
            assert_eq!(find("tool"), Some(loose.join("tool.png")));
            for none in ["old", "text", "nothing", "../pixmaps/tool"] {
                assert_eq!(find(none), None, "{none}");
            }
            let own = loose.join("tool.png");
            assert_eq!(find(own.to_str().unwrap()), Some(own));
        }

        #[test]
        fn two_themes_that_name_each_other_end() {
            let dir = tempfile::tempdir().unwrap();
            for (a, b) in [("One", "Two"), ("Two", "One")] {
                std::fs::create_dir_all(dir.path().join(a)).unwrap();
                std::fs::write(dir.path().join(a).join("index.theme"), format!("Inherits={b},../out\n")).unwrap();
            }
            assert_eq!(IconTheme::load(&Roots { themes: vec![dir.path().into()], loose: vec![] }, Some("One")).themes.len(), 3);
        }

        #[test]
        fn a_folders_name_says_its_size() {
            for (name, size) in [("48x48", Size::Pixels(48)), ("22", Size::Pixels(22)), ("32x32@2", Size::Pixels(64)), ("64@2x", Size::Pixels(128)), ("scalable", Size::Any)] {
                assert_eq!(size_of(name), Some(size), "{name}");
            }
            assert_eq!(size_of("symbolic"), None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_pixels_become_a_png_with_their_own_colours() {
        // Half see-through red, as Windows keeps it, solid blue, and nothing.
        let png = png_of(3, 1, &[0, 0, 128, 128, 255, 0, 0, 255, 0, 0, 0, 0]).unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(png)).read_info().unwrap();
        let mut rgba = vec![0; reader.output_buffer_size().unwrap()];
        reader.next_frame(&mut rgba).unwrap();
        assert_eq!(rgba, [255, 0, 0, 128, 0, 0, 255, 255, 0, 0, 0, 0]);
        // An icon from before there was an alpha.
        let png = png_of(1, 1, &[1, 2, 3, 0]).unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(png)).read_info().unwrap();
        let mut rgba = vec![0; reader.output_buffer_size().unwrap()];
        reader.next_frame(&mut rgba).unwrap();
        assert_eq!(rgba, [3, 2, 1, 255]);
        assert!(png_of(2, 2, &[0; 4]).is_none());
    }

    #[test]
    fn a_batch_names_each_app_and_says_which_has_no_picture() {
        let batch = [("/a.app".to_string(), Some(data_uri("image/png", b"x"))), ("/b.app".to_string(), None)];
        assert_eq!(as_json(&batch), serde_json::json!({ "/a.app": "data:image/png;base64,eA==", "/b.app": null }));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn pictures_come_in_order_and_are_read_again_only_when_the_app_changed() {
        let dir = tempfile::tempdir().unwrap();
        let (entry, picture) = (dir.path().join("maps.desktop"), dir.path().join("maps.png"));
        let write = |bytes: &[u8], at: u64| {
            std::fs::write(&picture, bytes).unwrap();
            std::fs::write(&entry, format!("[Desktop Entry]\nType=Application\nName=Maps\nExec=x\nIcon={}\n", picture.display())).unwrap();
            let at = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(at);
            std::fs::File::options().write(true).open(&entry).unwrap().set_modified(at).unwrap();
        };
        let gone = dir.path().join("gone.desktop").display().to_string();
        let paths = [entry.display().to_string(), gone.clone()];
        let read = || {
            let mut out = Vec::new();
            read_all(&paths, None, |batch| out.extend(batch));
            assert_eq!(out[1], (gone.clone(), None));
            assert_eq!(out[0].0, paths[0]);
            out[0].1.as_deref().map(String::from)
        };
        write(b"one", 1000);
        assert_eq!(read().as_deref(), Some("data:image/png;base64,b25l"));
        std::fs::write(&picture, b"two").unwrap();
        assert_eq!(read().as_deref(), Some("data:image/png;base64,b25l"), "kept");
        write(b"two", 2000);
        assert_eq!(read().as_deref(), Some("data:image/png;base64,dHdv"));
    }

    /// Only a Mac can say what it shows for an app: one of its own, whose icon is in an asset catalogue, and a made-up one.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_mac_app_has_the_picture_the_finder_shows() {
        let dir = tempfile::tempdir().unwrap();
        let made_up = dir.path().join("Made up.app");
        std::fs::create_dir_all(made_up.join("Contents/MacOS")).unwrap();
        let paths = ["/System/Applications/Calculator.app".to_string(), made_up.display().to_string()];
        let mut out = Vec::new();
        read_all(&paths, None, |batch| out.extend(batch));
        let icons: Vec<&str> = out.iter().map(|(p, i)| i.as_deref().unwrap_or_else(|| panic!("{p} has no picture"))).collect();
        assert!(icons.iter().all(|i| i.starts_with("data:image/png;base64,")));
        assert_ne!(icons[0], icons[1], "a real app does not show the picture of an app without one");
    }
}
