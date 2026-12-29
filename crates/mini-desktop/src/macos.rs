//! The macOS menu bar, built directly with `NSMenu` (tao 0.37 has no menu API, and muda would add a
//! dependency tree for what is a screenful of code).
//!
//! Standard items (Hide, Undo, Copy, Minimize, …) use the usual first-responder selectors, so they act on
//! whatever has focus: the shell webview or a browser tab. Mini's own items (Settings, Toggle Sidebar,
//! Reload, Quit) go to a small Objective-C target that posts a [`UserEvent`] to the event loop.

use crate::app::{MenuAction, UserEvent};
use crate::ipc::AppMenuItem;
use crate::window_state::{MonitorRect, TileOp};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, Sel};
use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSColor, NSEvent, NSEventModifierFlags, NSEventType, NSFloatingWindowLevel, NSMenu, NSMenuItem, NSPasteboard, NSPasteboardTypeString, NSScreen, NSStatusWindowLevel,
    NSWindowCollectionBehavior,
};
use objc2_foundation::{MainThreadMarker, NSObject, NSObjectProtocol, NSString};
use std::cell::RefCell;
use tao::event_loop::EventLoopProxy;

pub struct TargetIvars {
    proxy: EventLoopProxy<UserEvent>,
    app_commands: RefCell<Vec<String>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MiniMenuTarget"]
    #[ivars = TargetIvars]
    pub struct MenuTarget;

    unsafe impl NSObjectProtocol for MenuTarget {}

    impl MenuTarget {
        #[unsafe(method(miniSettings:))]
        fn settings(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Settings));
        }

        #[unsafe(method(miniToggleSidebar:))]
        fn toggle_sidebar(&self, _sender: Option<&AnyObject>) {
            let app = NSApplication::sharedApplication(MainThreadMarker::from(self));
            if app.currentEvent().is_some_and(|e| e.r#type() == NSEventType::KeyDown && e.isARepeat()) {
                return;
            }
            self.post(UserEvent::Menu(MenuAction::ToggleSidebar));
        }

        #[unsafe(method(miniAllApps:))]
        fn all_apps(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::AllApps));
        }

        #[unsafe(method(miniReload:))]
        fn reload(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Reload));
        }

        #[unsafe(method(miniInspect:))]
        fn inspect(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Inspect));
        }

        #[unsafe(method(miniTogglePalette:))]
        fn toggle_palette(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::TogglePalette));
        }

        #[unsafe(method(miniPaletteGlobal:))]
        fn palette_global(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::PaletteGlobal));
        }

        #[unsafe(method(miniCloseView:))]
        fn close_view(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::CloseView));
        }

        #[unsafe(method(miniCloseWindow:))]
        fn close_window(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::CloseWindow));
        }

        #[unsafe(method(miniLock:))]
        fn lock(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Lock));
        }

        #[unsafe(method(miniToggleSkin:))]
        fn toggle_skin(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::ToggleSkin));
        }

        #[unsafe(method(miniEditLayout:))]
        fn edit_layout(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::EditLayout));
        }

        #[unsafe(method(miniQuickStyle:))]
        fn quick_style(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::QuickStyle));
        }

        #[unsafe(method(miniOpenWindows:))]
        fn open_windows(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::OpenWindows));
        }

        #[unsafe(method(miniShowMain:))]
        fn show_main(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::ShowMain));
        }

        #[unsafe(method(miniShortcuts:))]
        fn shortcuts(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Shortcuts));
        }

        #[unsafe(method(miniCheckUpdates:))]
        fn check_updates(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::CheckUpdates));
        }

        #[unsafe(method(miniDiagnostics:))]
        fn diagnostics(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Diagnostics));
        }

        #[unsafe(method(miniLayout1:))]
        fn layout_1(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::LayoutMode(1)));
        }

        #[unsafe(method(miniLayout2:))]
        fn layout_2(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::LayoutMode(2)));
        }

        #[unsafe(method(miniLayout3:))]
        fn layout_3(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::LayoutMode(3)));
        }

        #[unsafe(method(miniTileLeft:))]
        fn tile_left(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Tile(TileOp::Left)));
        }

        #[unsafe(method(miniTileRight:))]
        fn tile_right(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Tile(TileOp::Right)));
        }

        #[unsafe(method(miniTileTop:))]
        fn tile_top(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Tile(TileOp::Top)));
        }

        #[unsafe(method(miniTileBottom:))]
        fn tile_bottom(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Tile(TileOp::Bottom)));
        }

        #[unsafe(method(miniTileMaximize:))]
        fn tile_maximize(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Tile(TileOp::Maximize)));
        }

        #[unsafe(method(miniTileCenter:))]
        fn tile_center(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Tile(TileOp::Center)));
        }

        #[unsafe(method(miniTileNextScreen:))]
        fn tile_next_screen(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::Menu(MenuAction::Tile(TileOp::NextScreen)));
        }

        #[unsafe(method(miniAppItem:))]
        fn app_item(&self, sender: Option<&AnyObject>) {
            let Some(sender) = sender else { return };
            let tag: isize = unsafe { msg_send![sender, tag] };
            if tag >= 0 {
                if let Some(cmd) = self.ivars().app_commands.borrow().get(tag as usize).cloned() {
                    self.post(UserEvent::Menu(MenuAction::AppCommand(cmd)));
                }
            }
        }

        /// The app menu's Quit (⌘Q): the person's quit, which steps back while standalone apps use Mini.
        #[unsafe(method(miniQuit:))]
        fn quit(&self, _sender: Option<&AnyObject>) {
            self.post(UserEvent::UserQuit);
        }

        /// A window became covered or uncovered: the loop re-decides what it wakes up for.
        #[unsafe(method(miniOcclusionChanged:))]
        fn occlusion_changed(&self, _note: Option<&AnyObject>) {
            self.post(UserEvent::Occlusion);
        }

        /// Reduce Transparency, Increase Contrast or another accessibility display option changed in System Settings.
        #[unsafe(method(miniDisplayOptionsChanged:))]
        fn display_options_changed(&self, _note: Option<&AnyObject>) {
            self.post(UserEvent::DisplayOptions);
        }

        /// Mini became the active app: the clipboard is looked at once (something may have been copied elsewhere).
        #[unsafe(method(miniAppActivated:))]
        fn app_activated(&self, _note: Option<&AnyObject>) {
            self.post(UserEvent::Screen { activated: true });
        }
    }
);

impl MenuTarget {
    fn new(mtm: MainThreadMarker, proxy: EventLoopProxy<UserEvent>) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(TargetIvars { proxy, app_commands: RefCell::new(Vec::new()) });
        unsafe { msg_send![super(this), init] }
    }

    fn post(&self, event: UserEvent) {
        let _ = self.ivars().proxy.send_event(event);
    }
}

pub struct MenuController {
    target: Retained<MenuTarget>,
    app_menu_top: Retained<NSMenuItem>,
    app_submenu: Retained<NSMenu>,
}

fn parse_menu_shortcut(raw: &str) -> (String, NSEventModifierFlags) {
    let mut mods = NSEventModifierFlags::Command;
    let parts: Vec<&str> = raw.split('+').map(str::trim).filter(|s| !s.is_empty()).collect();
    let Some((key, rest)) = parts.split_last() else {
        return (String::new(), mods);
    };
    for m in rest {
        match m.to_ascii_lowercase().as_str() {
            "shift" => mods |= NSEventModifierFlags::Shift,
            "opt" | "option" | "alt" => mods |= NSEventModifierFlags::Option,
            "ctrl" | "control" => mods |= NSEventModifierFlags::Control,
            "cmd" | "command" | "meta" | "mod" => mods |= NSEventModifierFlags::Command,
            _ => {}
        }
    }
    // Leave the app action clickable without advertising or competing for the sidebar shortcut.
    if mods == NSEventModifierFlags::Command && key.eq_ignore_ascii_case("s") {
        return (String::new(), mods);
    }
    (key.to_string(), mods)
}

impl MenuController {
    /// Update the dynamic focused-app submenu in the macOS menu bar.
    pub fn update_app_menu(&self, title: &str, items: &[AppMenuItem]) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        self.app_submenu.removeAllItems();
        let mut cmds = self.target.ivars().app_commands.borrow_mut();
        cmds.clear();

        if items.is_empty() {
            self.app_menu_top.setHidden(true);
            return;
        }

        let clean_title = if title.trim().is_empty() { "App" } else { title.trim() };
        let ns_title = NSString::from_str(clean_title);
        self.app_menu_top.setTitle(&ns_title);
        self.app_submenu.setTitle(&ns_title);
        self.app_menu_top.setHidden(false);

        let t: &AnyObject = &self.target;
        for entry in items {
            if entry.separator {
                self.app_submenu.addItem(&NSMenuItem::separatorItem(mtm));
                continue;
            }
            let idx = cmds.len() as isize;
            cmds.push(entry.id.clone());
            let (key, mods) = parse_menu_shortcut(entry.shortcut.as_deref().unwrap_or(""));
            let it = unsafe {
                NSMenuItem::initWithTitle_action_keyEquivalent(
                    NSMenuItem::alloc(mtm),
                    &NSString::from_str(&entry.label),
                    Some(sel!(miniAppItem:)),
                    &NSString::from_str(&key),
                )
            };
            if !key.is_empty() {
                it.setKeyEquivalentModifierMask(mods);
            }
            it.setTag(idx);
            it.setEnabled(entry.enabled);
            unsafe { it.setTarget(Some(t)) };
            self.app_submenu.addItem(&it);
        }
    }
}

fn item(
    mtm: MainThreadMarker,
    title: &str,
    action: Option<Sel>,
    key: &str,
    mods: NSEventModifierFlags,
    target: Option<&AnyObject>,
) -> Retained<NSMenuItem> {
    let it = unsafe { NSMenuItem::initWithTitle_action_keyEquivalent(NSMenuItem::alloc(mtm), &NSString::from_str(title), action, &NSString::from_str(key)) };
    if !key.is_empty() {
        it.setKeyEquivalentModifierMask(mods);
    }
    if let Some(t) = target {
        unsafe { it.setTarget(Some(t)) };
    }
    it
}

/// The first-responder action behind one of the Edit menu's chords ([`crate::mackeys::EDIT_CHORDS`]), by selector name.
fn edit_chord_action(title: &str) -> &'static str {
    match title {
        "Undo" => "undo:",
        "Redo" => "redo:",
        "Cut" => "cut:",
        "Copy" => "copy:",
        "Paste" => "paste:",
        _ => "selectAll:",
    }
}

type KeyEquivalentImp = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut NSEvent) -> objc2::runtime::Bool;

/// The two `performKeyEquivalent:` implementations a web view can answer with: the one its class had (wry's, which
/// says NO for a child web view so the menu bar gets every Command chord), and the engine's own (which shows the chord
/// to the page first and passes it on to the menu bar only when the page did not take it).
#[derive(Clone, Copy)]
struct KeyEquivalents {
    menu_first: KeyEquivalentImp,
    page_first: KeyEquivalentImp,
}

static KEY_EQUIVALENTS: std::sync::OnceLock<KeyEquivalents> = std::sync::OnceLock::new();

/// A web view's `performKeyEquivalent:`. The Edit menu's chords (Undo, Redo, Cut, Copy, Paste, Select All) take the
/// engine's route: the page gets a `keydown`, and only a press it does not `preventDefault` comes back as a key
/// equivalent and reaches Edit > Select All and the rest (the coming back depends on [`window_view_command`]). That is what a browser does, and what a board that selects its
/// shapes on Command-A relies on. Every other chord keeps the class's own answer, so Mini's menu commands (Close Window,
/// the palette, Quit) still cannot be swallowed by a page.
extern "C-unwind" fn key_equivalent(this: *mut AnyObject, cmd: Sel, event: *mut NSEvent) -> objc2::runtime::Bool {
    let Some(imps) = KEY_EQUIVALENTS.get() else {
        return objc2::runtime::Bool::NO;
    };
    // SAFETY: AppKit passes a live event (or nil, which is `None`) for the length of the call.
    let edit_chord = unsafe { event.as_ref() }.is_some_and(|e| {
        e.r#type() == NSEventType::KeyDown && e.charactersIgnoringModifiers().is_some_and(|chars| crate::mackeys::is_edit_chord(&chars.to_string(), e.modifierFlags().0))
    });
    let imp = if edit_chord { imps.page_first } else { imps.menu_first };
    // SAFETY: both were read from classes as their `performKeyEquivalent:` and are called with that method's arguments.
    unsafe { imp(this, cmd, event) }
}

#[derive(Debug, PartialEq, Eq)]
enum KeyHook {
    Installed,
    /// The class already answers with the engine's implementation (or the hook is in): nothing to change.
    AlreadyPageFirst,
    Failed,
}

/// Route `cls`'s `performKeyEquivalent:` through [`key_equivalent`], with `engine` as the class whose implementation
/// shows a chord to the page first. Done once per process; all of wry's web views are one class.
fn hook_key_equivalent(cls: &objc2::runtime::AnyClass, engine: &objc2::runtime::AnyClass) -> KeyHook {
    let sel = sel!(performKeyEquivalent:);
    let (Some(current), Some(page_first)) = (cls.instance_method(sel), engine.instance_method(sel)) else {
        return KeyHook::Failed;
    };
    // Both addresses come from the runtime's method tables, so equal means the same implementation.
    if KEY_EQUIVALENTS.get().is_some() || std::ptr::fn_addr_eq(current.implementation(), page_first.implementation()) {
        return KeyHook::AlreadyPageFirst;
    }
    // SAFETY: only the pointer type changes; an IMP for `performKeyEquivalent:` takes (receiver, selector, event) and
    // returns BOOL, which is `KeyEquivalentImp`.
    let ours = unsafe { std::mem::transmute::<KeyEquivalentImp, objc2::runtime::Imp>(key_equivalent) };
    // SAFETY: as above, for the two implementations read from the classes.
    let imps = unsafe {
        KeyEquivalents {
            menu_first: std::mem::transmute::<objc2::runtime::Imp, KeyEquivalentImp>(current.implementation()),
            page_first: std::mem::transmute::<objc2::runtime::Imp, KeyEquivalentImp>(page_first.implementation()),
        }
    };
    if KEY_EQUIVALENTS.set(imps).is_err() {
        return KeyHook::Failed;
    }
    // SAFETY: `cls` is a registered class, the encoding is the replaced method's own, and `key_equivalent` has that
    // method's signature and is never unloaded. The implementations it forwards to were stored first.
    unsafe {
        let types = objc2::ffi::method_getTypeEncoding(std::ptr::from_ref(current));
        objc2::ffi::class_replaceMethod(std::ptr::from_ref(cls).cast_mut(), sel, ours, types);
    }
    KeyHook::Installed
}

type CommandImp = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, Sel);

/// The window view's own `doCommandBySelector:`, kept for the commands that are its own.
static OWN_COMMAND: std::sync::OnceLock<CommandImp> = std::sync::OnceLock::new();

/// Whether a command that reached the window's view is the view's own (it has the keyboard) or climbed the responder
/// chain from a view inside it and so belongs to whoever comes next.
fn command_is_own(view: *const AnyObject, first_responder: *const AnyObject) -> bool {
    first_responder.is_null() || std::ptr::eq(view, first_responder)
}

/// The window view's `doCommandBySelector:`. tao's view takes every command and does nothing with it, which is right
/// for keys typed at the view itself and wrong for a command sent up by a web view inside it: the engine asks the
/// responder chain what to do with a Command chord the page left alone, and a chain that swallows the question reads as
/// "handled", so the chord never comes back as a key equivalent and Edit > Select All never runs in a text field. A
/// command from below goes on along the chain, as `NSResponder` would send it.
extern "C-unwind" fn window_view_command(this: *mut AnyObject, cmd: Sel, command: Sel) {
    // SAFETY: AppKit calls this with a live view for the length of the call.
    let Some(view) = (unsafe { this.cast::<NSView>().as_ref() }) else {
        return;
    };
    let first = view.window().and_then(|w| w.firstResponder());
    let first = first.as_ref().map_or(std::ptr::null(), |r| Retained::as_ptr(r).cast::<AnyObject>());
    if command_is_own(this, first) {
        if let Some(own) = OWN_COMMAND.get() {
            // SAFETY: read from this view's class as its `doCommandBySelector:` and called with that method's arguments.
            unsafe { own(this, cmd, command) };
        }
        return;
    }
    // SAFETY: `nextResponder` is an `NSResponder` (or nil), and `doCommandBySelector:` takes a selector and returns
    // nothing.
    unsafe {
        if let Some(next) = view.nextResponder() {
            let _: () = msg_send![&*next, doCommandBySelector: command];
        }
    }
}

/// Route `cls`'s `doCommandBySelector:` through [`window_view_command`]. Done once per process. Only a class with its
/// own implementation is touched: one that inherits `NSResponder`'s already passes commands on.
fn hook_window_view_command(cls: &objc2::runtime::AnyClass) -> KeyHook {
    let sel = sel!(doCommandBySelector:);
    if OWN_COMMAND.get().is_some() {
        return KeyHook::AlreadyPageFirst;
    }
    let Some(current) = cls.instance_method(sel) else {
        return KeyHook::Failed;
    };
    let inherited = cls.superclass().and_then(|sup| sup.instance_method(sel));
    if inherited.is_some_and(|m| std::ptr::fn_addr_eq(m.implementation(), current.implementation())) {
        return KeyHook::AlreadyPageFirst;
    }
    // SAFETY: only the pointer type changes; an IMP for `doCommandBySelector:` takes (receiver, selector, selector) and
    // returns nothing, which is `CommandImp`.
    let own = unsafe { std::mem::transmute::<objc2::runtime::Imp, CommandImp>(current.implementation()) };
    if OWN_COMMAND.set(own).is_err() {
        return KeyHook::Failed;
    }
    // SAFETY: as above, the other way.
    let ours = unsafe { std::mem::transmute::<CommandImp, objc2::runtime::Imp>(window_view_command) };
    // SAFETY: `cls` is a registered class, the encoding is the replaced method's own, and `window_view_command` has that
    // method's signature and is never unloaded. The implementation it forwards to was stored first.
    unsafe {
        let types = objc2::ffi::method_getTypeEncoding(std::ptr::from_ref(current));
        objc2::ffi::class_replaceMethod(std::ptr::from_ref(cls).cast_mut(), sel, ours, types);
    }
    KeyHook::Installed
}

/// Let pages see the Edit menu's chords before the menu bar does (see [`key_equivalent`]). `webview` is any of wry's web
/// views; they share a class, so the first call covers the shell, app pages and browser tabs alike.
pub fn give_pages_the_edit_chords(webview: &AnyObject) {
    let Some(engine) = objc2::runtime::AnyClass::get(c"WKWebView") else {
        return;
    };
    let cls = webview.class();
    if std::ptr::eq(cls, engine) {
        return;
    }
    // The way back to the menu bar first: a page given a chord it cannot hand on would swallow it.
    let way_back = objc2::runtime::AnyClass::get(c"TaoView").map_or(KeyHook::Failed, hook_window_view_command);
    if way_back == KeyHook::Failed || hook_key_equivalent(cls, engine) == KeyHook::Failed {
        tracing::warn!("Could not hand the Edit menu's shortcuts to pages first: Command-A in an app selects its text");
    }
}

fn submenu(mtm: MainThreadMarker, title: &str, items: &[Retained<NSMenuItem>]) -> (Retained<NSMenuItem>, Retained<NSMenu>) {
    let menu = NSMenu::initWithTitle(NSMenu::alloc(mtm), &NSString::from_str(title));
    menu.setAutoenablesItems(false);
    for it in items {
        menu.addItem(it);
    }
    let top = NSMenuItem::new(mtm);
    top.setTitle(&NSString::from_str(title));
    top.setSubmenu(Some(&menu));
    (top, menu)
}

/// One entry of a menu built from the pure model below.
#[derive(Debug, Clone, PartialEq)]
enum Entry {
    Separator,
    /// A standard first-responder item: `action` is the selector name, `mods` are `MOD_*` bits, `tag` is passed to the
    /// action (the `NSTextFinderAction` for Find items).
    Std { title: &'static str, action: &'static str, key: &'static str, mods: u8, tag: isize },
    Sub { title: &'static str, items: Vec<Entry> },
}

const MOD_CMD: u8 = 1;
const MOD_SHIFT: u8 = 2;
const MOD_OPT: u8 = 4;
const MOD_CTRL: u8 = 8;

const fn std_item(title: &'static str, action: &'static str, key: &'static str, mods: u8) -> Entry {
    Entry::Std { title, action, key, mods, tag: 0 }
}

/// `NSTextFinderAction` values for `performTextFinderAction:` (NSTextFinder.h): ShowFindInterface, NextMatch,
/// PreviousMatch, SetSearchString.
const FIND_SHOW: isize = 1;
const FIND_NEXT: isize = 2;
const FIND_PREVIOUS: isize = 3;
const FIND_USE_SELECTION: isize = 7;

/// The standard Edit menu. WKWebView answers these selectors itself (and the ones it does not stay disabled).
///
/// Undo, Redo, Cut, Copy, Paste and Select All are read from [`crate::mackeys::EDIT_CHORDS`], the table that also
/// decides which chords a page is shown before the menu bar ([`key_equivalent`]), so the two cannot drift apart. The
/// items around them (Paste and Match Style, Delete, Find, Spelling…) are not page-first: their chords stay the menu's.
fn edit_menu_model() -> Vec<Entry> {
    let find = |title, key, mods, tag| Entry::Std { title, action: "performTextFinderAction:", key, mods, tag };
    let mut entries = Vec::new();
    for chord in crate::mackeys::EDIT_CHORDS {
        if chord.title == "Cut" {
            entries.push(Entry::Separator);
        }
        if chord.title == "Select All" {
            entries.push(std_item("Paste and Match Style", "pasteAsPlainText:", "v", MOD_CMD | MOD_SHIFT | MOD_OPT));
            entries.push(std_item("Delete", "delete:", "", 0));
        }
        entries.push(std_item(chord.title, edit_chord_action(chord.title), chord.key, if chord.shift { MOD_CMD | MOD_SHIFT } else { MOD_CMD }));
    }
    entries.extend([
        Entry::Separator,
        Entry::Sub {
            title: "Find",
            items: vec![
                // No key for Find… (the browser band's Mod+F) or Find Previous (the Cue sheet's Mod+Shift+G): the shell owns
                // those chords, and a menu key equivalent would take them before the page sees them.
                find("Find…", "", 0, FIND_SHOW),
                find("Find Next", "g", MOD_CMD, FIND_NEXT),
                find("Find Previous", "", 0, FIND_PREVIOUS),
                find("Use Selection for Find", "e", MOD_CMD, FIND_USE_SELECTION),
            ],
        },
        Entry::Sub {
            title: "Spelling and Grammar",
            items: vec![
                std_item("Show Spelling and Grammar", "showGuessPanel:", ":", MOD_CMD),
                std_item("Check Document Now", "checkSpelling:", ";", MOD_CMD),
                Entry::Separator,
                std_item("Check Spelling While Typing", "toggleContinuousSpellChecking:", "", 0),
                std_item("Check Grammar With Spelling", "toggleGrammarChecking:", "", 0),
                std_item("Correct Spelling Automatically", "toggleAutomaticSpellingCorrection:", "", 0),
            ],
        },
        Entry::Sub {
            title: "Substitutions",
            items: vec![
                std_item("Show Substitutions", "orderFrontSubstitutionsPanel:", "", 0),
                Entry::Separator,
                std_item("Smart Copy/Paste", "toggleSmartInsertDelete:", "", 0),
                std_item("Smart Quotes", "toggleAutomaticQuoteSubstitution:", "", 0),
                std_item("Smart Dashes", "toggleAutomaticDashSubstitution:", "", 0),
                std_item("Smart Links", "toggleAutomaticLinkDetection:", "", 0),
                std_item("Text Replacement", "toggleAutomaticTextReplacement:", "", 0),
            ],
        },
        Entry::Sub {
            title: "Transformations",
            items: vec![
                std_item("Make Upper Case", "uppercaseWord:", "", 0),
                std_item("Make Lower Case", "lowercaseWord:", "", 0),
                std_item("Capitalize", "capitalizeWord:", "", 0),
            ],
        },
        Entry::Sub { title: "Speech", items: vec![std_item("Start Speaking", "startSpeaking:", "", 0), std_item("Stop Speaking", "stopSpeaking:", "", 0)] },
    ]);
    entries
}

fn modifier_flags(mods: u8) -> NSEventModifierFlags {
    let mut flags = NSEventModifierFlags::empty();
    for (bit, flag) in [(MOD_CMD, NSEventModifierFlags::Command), (MOD_SHIFT, NSEventModifierFlags::Shift), (MOD_OPT, NSEventModifierFlags::Option), (MOD_CTRL, NSEventModifierFlags::Control)] {
        if mods & bit != 0 {
            flags |= flag;
        }
    }
    flags
}

/// Append the model's entries to `menu`, with submenus that validate against the first responder.
fn fill_menu(mtm: MainThreadMarker, menu: &NSMenu, entries: &[Entry]) {
    menu.setAutoenablesItems(true);
    for entry in entries {
        match entry {
            Entry::Separator => menu.addItem(&NSMenuItem::separatorItem(mtm)),
            Entry::Std { title, action, key, mods, tag } => {
                let name = std::ffi::CString::new(*action).expect("selector names have no NUL");
                let it = item(mtm, title, Some(Sel::register(&name)), key, modifier_flags(*mods), None);
                it.setTag(*tag);
                menu.addItem(&it);
            }
            Entry::Sub { title, items } => {
                let (top, sub) = submenu(mtm, title, &[]);
                fill_menu(mtm, &sub, items);
                menu.addItem(&top);
            }
        }
    }
}

/// Install the menu bar. The returned controller must stay alive as long as the menu is in use.
pub fn install(mtm: MainThreadMarker, proxy: EventLoopProxy<UserEvent>, app_name: &str, dev: bool) -> MenuController {
    observe_power_state(proxy.clone());
    let target = MenuTarget::new(mtm, proxy);
    observe(&target, sel!(miniOcclusionChanged:), "NSWindowDidChangeOcclusionStateNotification");
    observe(&target, sel!(miniAppActivated:), "NSApplicationDidBecomeActiveNotification");
    observe_workspace(&target, sel!(miniDisplayOptionsChanged:), "NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification");
    // Menu items hold their target weakly; `Retained<MenuTarget>` derefs to NSObject.
    let t: &AnyObject = &target;
    let cmd = NSEventModifierFlags::Command;
    let shift = NSEventModifierFlags::Shift;
    let opt = NSEventModifierFlags::Option;
    let ctrl = NSEventModifierFlags::Control;
    let none = NSEventModifierFlags::empty();
    let sep = || NSMenuItem::separatorItem(mtm);

    // Mini. Services sits where every Mac app has it, above Hide; AppKit fills it (`setServicesMenu` below) with what
    // other apps offer for the current selection, and it keeps its own item enabling.
    let (services_top, services_menu) = submenu(mtm, "Services", &[]);
    services_menu.setAutoenablesItems(true);
    let mini_items = [
        item(mtm, &format!("About {app_name}"), Some(sel!(orderFrontStandardAboutPanel:)), "", none, None),
        item(mtm, "Check for Updates…", Some(sel!(miniCheckUpdates:)), "", none, Some(t)),
        sep(),
        item(mtm, "Settings…", Some(sel!(miniSettings:)), ",", cmd, Some(t)),
        sep(),
        item(mtm, &format!("Lock {app_name}"), Some(sel!(miniLock:)), "l", cmd | ctrl, Some(t)),
        sep(),
        services_top,
        sep(),
        item(mtm, &format!("Hide {app_name}"), Some(sel!(hide:)), "h", cmd, None),
        item(mtm, "Hide Others", Some(sel!(hideOtherApplications:)), "h", cmd | opt, None),
        item(mtm, "Show All", Some(sel!(unhideAllApplications:)), "", none, None),
        sep(),
        item(mtm, &format!("Quit {app_name}"), Some(sel!(miniQuit:)), "q", cmd, Some(t)),
    ];
    let (mini_top, _) = submenu(mtm, app_name, &mini_items);

    // File
    let file_items = [
        item(mtm, "Command Palette…", Some(sel!(miniTogglePalette:)), "k", cmd, Some(t)),
        item(mtm, "Global Command Palette…", Some(sel!(miniPaletteGlobal:)), "", none, Some(t)),
        item(mtm, "All Apps…", Some(sel!(miniAllApps:)), "a", cmd | shift, Some(t)),
        sep(),
        item(mtm, "Close View", Some(sel!(miniCloseView:)), "w", cmd, Some(t)),
        item(mtm, "Close Window", Some(sel!(miniCloseWindow:)), "w", cmd | shift, Some(t)),
    ];
    let (file_top, _) = submenu(mtm, "File", &file_items);

    // Edit: every item goes up the responder chain (no target) and AppKit enables it from the first responder, so
    // `autoenablesItems` stays on here. Emoji & Symbols and Start Dictation are added by AppKit itself. Its six plain
    // chords come from the table that also decides which chords a page sees before the menu does
    // (`give_pages_the_edit_chords`), so each of those is one a page can handle itself.
    let (edit_top, edit_menu) = submenu(mtm, "Edit", &[]);
    fill_menu(mtm, &edit_menu, &edit_menu_model());


    // View
    let mut view_items = Vec::new();
    if dev {
        view_items.push(item(mtm, "Reload", Some(sel!(miniReload:)), "r", cmd, Some(t)));
        view_items.push(sep());
    }
    view_items.push(item(mtm, "Developer Tools", Some(sel!(miniInspect:)), "i", cmd | opt, Some(t)));
    // AppKit handles both chords before a focused app frame or native browser page can take Save.
    view_items.push(item(mtm, "Toggle Sidebar", Some(sel!(miniToggleSidebar:)), "s", cmd, Some(t)));
    let alternate = item(mtm, "Toggle Sidebar", Some(sel!(miniToggleSidebar:)), "\\", cmd, Some(t));
    alternate.setHidden(true);
    alternate.setAllowsKeyEquivalentWhenHidden(true);
    view_items.push(alternate);
    view_items.push(item(mtm, "Fill Window", Some(sel!(miniToggleSkin:)), "f", cmd | shift, Some(t)));
    view_items.push(item(mtm, "Windows & Runtimes…", Some(sel!(miniOpenWindows:)), "m", cmd | shift, Some(t)));
    view_items.push(item(mtm, "Edit Layout…", Some(sel!(miniEditLayout:)), "e", cmd | shift, Some(t)));
    view_items.push(item(mtm, "Appearance & Layout…", Some(sel!(miniQuickStyle:)), "l", cmd | shift, Some(t)));
    view_items.push(sep());
    view_items.push(item(mtm, "1 Column", Some(sel!(miniLayout1:)), "1", cmd, Some(t)));
    view_items.push(item(mtm, "2 Columns", Some(sel!(miniLayout2:)), "2", cmd, Some(t)));
    view_items.push(item(mtm, "3 Columns", Some(sel!(miniLayout3:)), "3", cmd, Some(t)));
    view_items.push(sep());
    view_items.push(item(mtm, "Enter Full Screen", Some(sel!(toggleFullScreen:)), "f", cmd | ctrl, None));
    let (view_top, _) = submenu(mtm, "View", &view_items);

    // Dynamic focused app submenu (hidden when no app commands are registered).
    let (app_menu_top, app_submenu) = submenu(mtm, "App", &[]);
    app_menu_top.setHidden(true);

    // Window: `setWindowsMenu` below registers every titled window with AppKit; ⌘` and ⌘~ stay untouched so macOS's
    // native `_cycleWindows:` handles them once per press without racing a menu key equivalent.
    // The seven tiling commands sit one level down, as on macOS, so the Window menu stays a short list.
    let (move_resize_top, _) = submenu(
        mtm,
        "Move & Resize",
        &[
            item(mtm, "Tile Left Half", Some(sel!(miniTileLeft:)), "", none, Some(t)),
            item(mtm, "Tile Right Half", Some(sel!(miniTileRight:)), "", none, Some(t)),
            item(mtm, "Tile Top Half", Some(sel!(miniTileTop:)), "", none, Some(t)),
            item(mtm, "Tile Bottom Half", Some(sel!(miniTileBottom:)), "", none, Some(t)),
            sep(),
            item(mtm, "Maximize Window", Some(sel!(miniTileMaximize:)), "", none, Some(t)),
            item(mtm, "Center Window", Some(sel!(miniTileCenter:)), "", none, Some(t)),
            sep(),
            item(mtm, "Move to Next Display", Some(sel!(miniTileNextScreen:)), "", none, Some(t)),
        ],
    );
    let window_items = [
        item(mtm, "Minimize", Some(sel!(performMiniaturize:)), "m", cmd, None),
        item(mtm, "Zoom", Some(sel!(performZoom:)), "", none, None),
        item(mtm, "Bring All to Front", Some(sel!(arrangeInFront:)), "", none, None),
        item(mtm, "Show Main Window", Some(sel!(miniShowMain:)), "", none, Some(t)),
        sep(),
        move_resize_top,
    ];
    let (window_top, window_menu) = submenu(mtm, "Window", &window_items);

    // Help: the help-like commands live here once (not repeated in the Mini menu under other words).
    let help_items = [
        item(mtm, "Keyboard Shortcuts", Some(sel!(miniShortcuts:)), "/", cmd, Some(t)),
        item(mtm, "Diagnostics", Some(sel!(miniDiagnostics:)), "", none, Some(t)),
    ];
    let (help_top, help_menu) = submenu(mtm, "Help", &help_items);

    let bar = NSMenu::initWithTitle(NSMenu::alloc(mtm), &NSString::from_str(""));
    for top in [&mini_top, &file_top, &edit_top, &view_top, &app_menu_top, &window_top, &help_top] {
        bar.addItem(top);
    }
    let app = NSApplication::sharedApplication(mtm);
    app.setMainMenu(Some(&bar));
    app.setWindowsMenu(Some(&window_menu));
    app.setServicesMenu(Some(&services_menu));
    app.setHelpMenu(Some(&help_menu));
    install_dock_menu(mtm, &app, &target);
    MenuController { target, app_menu_top, app_submenu }
}

// ---------------------------------------------------------------- a standalone app's menu (Fledge)

/// The menu bar of a standalone Mini app (the Fledge satellite, `satellite.rs`): the app menu (Hide, Hide Others, Show
/// All, Quit), Edit (so Command-C and Command-V reach the web view) and Window. Every item goes up the responder chain;
/// nothing here talks to a host. The returned menu stays the app's main menu.
pub fn install_standalone_menu(mtm: MainThreadMarker, app_name: &str) -> Retained<NSMenu> {
    let cmd = NSEventModifierFlags::Command;
    let opt = NSEventModifierFlags::Option;
    let none = NSEventModifierFlags::empty();
    let app_items = [
        item(mtm, &format!("Hide {app_name}"), Some(sel!(hide:)), "h", cmd, None),
        item(mtm, "Hide Others", Some(sel!(hideOtherApplications:)), "h", cmd | opt, None),
        item(mtm, "Show All", Some(sel!(unhideAllApplications:)), "", none, None),
        NSMenuItem::separatorItem(mtm),
        item(mtm, &format!("Quit {app_name}"), Some(sel!(terminate:)), "q", cmd, None),
    ];
    let (app_top, _) = submenu(mtm, app_name, &app_items);
    let (edit_top, edit_menu) = submenu(mtm, "Edit", &[]);
    fill_menu(mtm, &edit_menu, &edit_menu_model());
    let window_items = [
        item(mtm, "Minimize", Some(sel!(performMiniaturize:)), "m", cmd, None),
        item(mtm, "Zoom", Some(sel!(performZoom:)), "", none, None),
        item(mtm, "Close", Some(sel!(performClose:)), "w", cmd, None),
    ];
    let (window_top, window_menu) = submenu(mtm, "Window", &window_items);
    let bar = NSMenu::initWithTitle(NSMenu::alloc(mtm), &NSString::from_str(""));
    for top in [&app_top, &edit_top, &window_top] {
        bar.addItem(top);
    }
    let app = NSApplication::sharedApplication(mtm);
    app.setMainMenu(Some(&bar));
    app.setWindowsMenu(Some(&window_menu));
    bar
}

/// A plain modal error alert, for a standalone app that could not open its window. Does nothing off the main thread.
pub fn alert(title: &str, text: &str) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let app = NSApplication::sharedApplication(mtm);
    #[allow(deprecated)]
    app.activateIgnoringOtherApps(true);
    let alert = objc2_app_kit::NSAlert::new(mtm);
    alert.setMessageText(&NSString::from_str(title));
    alert.setInformativeText(&NSString::from_str(text));
    alert.runModal();
}

// ---------------------------------------------------------------- Dock menu

/// What Mini adds to the Dock icon's menu (right-click or long-press). The Dock lists the open windows and Quit by
/// itself; these are app-level commands that make sense with no window focused. Each one sends the selector its
/// menu-bar twin sends to the same [`MenuTarget`], so both post the same event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DockItem {
    /// Window ▸ Show Main Window: a Dock click does not bring back a hidden main window while a pop-out is showing.
    ShowMain,
    /// File ▸ Global Command Palette….
    PaletteGlobal,
    /// Mini ▸ Settings…
    Settings,
}

const DOCK_ITEMS: [DockItem; 3] = [DockItem::ShowMain, DockItem::PaletteGlobal, DockItem::Settings];

impl DockItem {
    fn title(self) -> &'static str {
        match self {
            DockItem::ShowMain => "Show Main Window",
            DockItem::PaletteGlobal => "Global Command Palette…",
            DockItem::Settings => "Settings…",
        }
    }

    fn selector(self) -> Sel {
        match self {
            DockItem::ShowMain => sel!(miniShowMain:),
            DockItem::PaletteGlobal => sel!(miniPaletteGlobal:),
            DockItem::Settings => sel!(miniSettings:),
        }
    }
}

/// The Dock menu and the target its items send to (items hold their target weakly), kept for the life of the app.
struct DockMenu {
    menu: Retained<NSMenu>,
    _target: Retained<MenuTarget>,
}

thread_local! {
    /// Set once on the main thread; `applicationDockMenu:` hands out this same menu every time.
    static DOCK_MENU: std::cell::OnceCell<DockMenu> = const { std::cell::OnceCell::new() };
}

/// `- (NSMenu *)applicationDockMenu:(NSApplication *)sender`, as the C function the runtime calls.
type DockMenuImp = extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> *mut NSMenu;

/// The Objective-C type encoding of [`DockMenuImp`]: returns an object; takes `self`, `_cmd` and one object.
const DOCK_MENU_TYPES: &std::ffi::CStr = c"@@:@";

/// AppKit asks the app delegate for this on the main thread each time the Dock menu opens. Null (no menu was built,
/// or the thread is going away) means "nothing to add".
extern "C-unwind" fn application_dock_menu(_this: *mut AnyObject, _cmd: Sel, _app: *mut AnyObject) -> *mut NSMenu {
    DOCK_MENU
        .try_with(|cell| cell.get().map_or(std::ptr::null_mut(), |dock| Retained::as_ptr(&dock.menu).cast_mut()))
        .unwrap_or(std::ptr::null_mut())
}

#[derive(Debug, PartialEq, Eq)]
enum DockMethod {
    Added,
    /// The class (or a superclass) already has an implementation: it is left alone.
    AlreadyAnswers,
    Failed,
}

/// Give `cls` an `applicationDockMenu:` unless it already has one. Never replaces an implementation.
fn add_dock_menu_method(cls: &objc2::runtime::AnyClass) -> DockMethod {
    let sel = sel!(applicationDockMenu:);
    if cls.responds_to(sel) || cls.instance_method(sel).is_some() {
        return DockMethod::AlreadyAnswers;
    }
    // SAFETY: only the pointer type changes. The runtime calls an IMP with (receiver, selector, declared arguments),
    // which for `DOCK_MENU_TYPES` is exactly the `DockMenuImp` signature.
    let imp = unsafe { std::mem::transmute::<DockMenuImp, objc2::runtime::Imp>(application_dock_menu) };
    // SAFETY: `cls` is a registered class (it has a live instance), `imp` matches `DOCK_MENU_TYPES`, and the encoding
    // is a NUL-terminated static string. `class_addMethod` adds to this class only and refuses (returns NO) when the
    // class already has the method, so nothing is replaced. The function it installs is never unloaded.
    let added = unsafe { objc2::ffi::class_addMethod(std::ptr::from_ref(cls).cast_mut(), sel, imp, DOCK_MENU_TYPES.as_ptr()) };
    if added.as_bool() {
        DockMethod::Added
    } else {
        DockMethod::Failed
    }
}

/// Add the Dock menu. tao owns the app delegate and has no `applicationDockMenu:`, so the method is added to the
/// delegate's class at run time: once, and only when nothing answers that selector yet (a later tao may bring its
/// own). Any failure is logged and leaves Mini without a Dock menu.
fn install_dock_menu(mtm: MainThreadMarker, app: &NSApplication, target: &Retained<MenuTarget>) {
    if DOCK_MENU.with(|cell| cell.get().is_some()) {
        return;
    }
    // SAFETY: `delegate` is a plain getter that returns an object or nil; the app is used on the main thread (`mtm`).
    let delegate: Option<Retained<AnyObject>> = unsafe { msg_send![app, delegate] };
    let Some(delegate) = delegate else {
        return tracing::debug!("no Dock menu: the app has no delegate yet");
    };
    let sel = sel!(applicationDockMenu:);
    // SAFETY: `respondsToSelector:` is an NSObject-protocol method taking a selector and returning BOOL.
    let answers: bool = unsafe { msg_send![&*delegate, respondsToSelector: sel] };
    if answers {
        return tracing::debug!("no Dock menu from Mini: the app delegate already has one");
    }

    // Items are always enabled (no auto-enabling), so they work with no key window and with the main window hidden.
    let menu = NSMenu::initWithTitle(NSMenu::alloc(mtm), &NSString::from_str(""));
    menu.setAutoenablesItems(false);
    let t: &AnyObject = target;
    for dock_item in DOCK_ITEMS {
        menu.addItem(&item(mtm, dock_item.title(), Some(dock_item.selector()), "", NSEventModifierFlags::empty(), Some(t)));
    }
    // The menu is in place before the method exists, so the method never sees an empty slot.
    DOCK_MENU.with(|cell| {
        let _ = cell.set(DockMenu { menu, _target: target.clone() });
    });
    match add_dock_menu_method(delegate.class()) {
        DockMethod::Added => {}
        outcome => tracing::debug!(?outcome, "no Dock menu: the method was not added to the app delegate's class"),
    }
}

// ---------------------------------------------------------------- floating panels, screens, pasteboard

/// Style a borderless auxiliary window (Global Palette / Menu Bar Popover) with floating level,
/// all-Spaces visibility, rounded vibrancy glass, and shadow.
pub fn configure_floating_panel(window: &Window, corner_radius: f64) {
    let Some(win) = ns_window(window) else { return };
    win.setLevel(NSFloatingWindowLevel + 1);
    win.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::Transient
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    win.setHidesOnDeactivate(false);
    win.setHasShadow(true);
    win.setOpaque(false);
    win.setBackgroundColor(Some(&NSColor::clearColor()));
    if let Some(content) = win.contentView() {
        content.setWantsLayer(true);
        unsafe {
            let layer: Option<Retained<AnyObject>> = msg_send![&*content, layer];
            if let Some(layer) = layer {
                let _: () = msg_send![&*layer, setCornerRadius: corner_radius];
                let _: () = msg_send![&*layer, setMasksToBounds: true];
            }
        }
    }
    install_vibrancy_in(window, NSVisualEffectMaterial::Popover, NSVisualEffectState::Active);
}

/// Style the quick-entry palette like a Spotlight panel: the floating glass look of [`configure_floating_panel`], plus
/// the window will not activate Mini when it becomes key, so summoning it leaves the app the person was in frontmost and
/// Mini's other windows where they were. tao's window is a `TaoWindow` (an `NSWindow` subclass that already answers
/// `canBecomeKeyWindow`), not an `NSPanel`, and its class carries ivars, so it is not re-classed. The same effect comes
/// from the window's prevents-activation flag, which AppKit applies to a plain window through the private
/// `_setPreventsActivation:` (the `nonactivatingPanel` style bit is also set, which keeps the window server's tags in
/// step). Returns whether the flag could be set; `false` means the caller keeps the activating behaviour.
pub fn configure_quick_entry_panel(window: &Window, corner_radius: f64) -> bool {
    configure_floating_panel(window, corner_radius);
    let Some(win) = ns_window(window) else { return false };
    let responds: Bool = unsafe { msg_send![win, respondsToSelector: sel!(_setPreventsActivation:)] };
    if !responds.as_bool() {
        return false;
    }
    win.setStyleMask(win.styleMask() | NSWindowStyleMask::NonactivatingPanel);
    unsafe {
        let _: () = msg_send![win, _setPreventsActivation: Bool::YES];
    }
    true
}

/// A panel that stays while the person works elsewhere: on every Space, beside another app's full screen, and not taken away with the
/// transient windows when Mission Control opens.
pub fn keep_in_view(window: &Window) {
    let Some(win) = ns_window(window) else { return };
    win.setCollectionBehavior(NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::FullScreenAuxiliary | NSWindowCollectionBehavior::Stationary | NSWindowCollectionBehavior::IgnoresCycle);
}

/// Where the pointer is, in Tao logical top-left coordinates.
pub fn mouse_point() -> Option<(f64, f64)> {
    let primary_h = primary_screen_height(MainThreadMarker::new()?)?;
    let pt = NSEvent::mouseLocation();
    Some((pt.x, primary_h - pt.y))
}

/// Show or take away what macOS draws for a floating panel: the glass behind its page and the shadow round it. Without them a page that
/// paints nothing is a window nobody sees, which is how the menu bar window starts to unfold.
pub fn show_panel(window: &Window, on: bool) {
    let Some(win) = ns_window(window) else { return };
    if let Some(glass) = win.contentView().and_then(|c| vibrancy_view(&c)) {
        glass.setHidden(!on || crate::engine_warmup::low_power_mode());
    }
    win.setHasShadow(on);
    match_backing_to_shadow(win);
    win.invalidateShadow();
}

pub fn set_alpha(window: &Window, alpha: f64) {
    if let Some(win) = ns_window(window) {
        win.setAlphaValue(alpha);
    }
}

/// Style the notch island's window: above the menu bar (so it can sit in the notch strip), on every Space but not over
/// another app's full screen, out of the window cycle, with no shadow and no glass. The page draws the black shape.
pub fn configure_island_panel(window: &Window) {
    let Some(win) = ns_window(window) else { return };
    win.setLevel(NSStatusWindowLevel + 1);
    win.setCollectionBehavior(NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::Stationary | NSWindowCollectionBehavior::IgnoresCycle);
    win.setHidesOnDeactivate(false);
    win.setHasShadow(false);
    win.setOpaque(false);
    win.setBackgroundColor(Some(&NSColor::clearColor()));
}

/// Move and size a window in one step, at once. `r` is in Tao logical top-left coordinates. Tao's own calls are queued on
/// the main thread, one for the size and one for the place, so the window is seen between the two.
pub fn place_window(window: &Window, r: crate::magnet::Rect) {
    let Some(primary_h) = MainThreadMarker::new().and_then(primary_screen_height) else { return };
    if let Some(win) = ns_window(window) {
        let mut frame = win.frame();
        frame.origin.x = r.x;
        frame.origin.y = primary_h - (r.y + r.h);
        frame.size.width = r.w;
        frame.size.height = r.h;
        win.setFrame_display(frame, true);
    }
}

/// Put a window on screen without making it the key window or bringing Mini to the front.
pub fn show_without_focus(window: &Window) {
    if let Some(win) = ns_window(window) {
        win.orderFrontRegardless();
    }
}

/// The screen the island sits on: the first one with a notch, otherwise the primary one. Tao logical top-left
/// coordinates. The notch facts are macOS 12+; an older system reads as "no notch".
pub fn island_screen() -> Option<crate::island::ScreenInfo> {
    use crate::magnet::Rect;
    let mtm = MainThreadMarker::new()?;
    let primary_h = primary_screen_height(mtm)?;
    let to_rect = |r: NSRect| Rect { x: r.origin.x, y: primary_h - (r.origin.y + r.size.height), w: r.size.width, h: r.size.height };
    let ear = |r: NSRect| (r.size.width > 0.0 && r.size.height > 0.0).then(|| to_rect(r));
    let info = |s: &NSScreen| {
        let (frame, visible) = (s.frame(), s.visibleFrame());
        let modern: bool = unsafe { msg_send![s, respondsToSelector: sel!(safeAreaInsets)] };
        let (safe_top, left_ear, right_ear) = if modern {
            let insets: objc2_foundation::NSEdgeInsets = unsafe { msg_send![s, safeAreaInsets] };
            let (l, r): (NSRect, NSRect) = unsafe { (msg_send![s, auxiliaryTopLeftArea], msg_send![s, auxiliaryTopRightArea]) };
            (insets.top, ear(l), ear(r))
        } else {
            (0.0, None, None)
        };
        let menu_bar_h = ((frame.origin.y + frame.size.height) - (visible.origin.y + visible.size.height)).max(0.0);
        crate::island::ScreenInfo { frame: to_rect(frame), safe_top, left_ear, right_ear, menu_bar_h }
    };
    let screens = NSScreen::screens(mtm);
    let all: Vec<_> = screens.iter().map(|s| info(&s)).collect();
    all.iter().find(|i| i.safe_top > 0.0 && i.left_ear.is_some() && i.right_ear.is_some()).or(all.first()).copied()
}

fn primary_screen_height(mtm: MainThreadMarker) -> Option<f64> {
    let screens = NSScreen::screens(mtm);
    screens.firstObject().map(|s| s.frame().size.height)
}

fn appkit_rect_to_tao(r: NSRect, primary_h: f64) -> MonitorRect {
    (r.origin.x, primary_h - (r.origin.y + r.size.height), r.size.width, r.size.height)
}

/// Work areas (excluding menu bar & Dock) of all displays in Tao logical top-left coordinates.
pub fn all_screen_work_areas() -> Vec<MonitorRect> {
    let Some(mtm) = MainThreadMarker::new() else { return Vec::new() };
    let Some(primary_h) = primary_screen_height(mtm) else { return Vec::new() };
    NSScreen::screens(mtm).iter().map(|s| appkit_rect_to_tao(s.visibleFrame(), primary_h)).collect()
}

/// Work area of the display currently under the mouse cursor (Tao logical top-left coordinates).
pub fn mouse_screen_work_area() -> Option<MonitorRect> {
    let mtm = MainThreadMarker::new()?;
    let primary_h = primary_screen_height(mtm)?;
    let pt = NSEvent::mouseLocation();
    let screens = NSScreen::screens(mtm);
    let found = screens.iter().find(|s| {
        let f = s.frame();
        pt.x >= f.origin.x && pt.x < f.origin.x + f.size.width && pt.y >= f.origin.y && pt.y < f.origin.y + f.size.height
    });
    found.or_else(|| screens.firstObject()).map(|s| appkit_rect_to_tao(s.visibleFrame(), primary_h))
}

/// Work area of the display containing a Tao logical top-left point `(x, y)`.
pub fn screen_work_area_for_point(x: f64, y: f64) -> Option<MonitorRect> {
    let mtm = MainThreadMarker::new()?;
    let primary_h = primary_screen_height(mtm)?;
    let ay = primary_h - y;
    let screens = NSScreen::screens(mtm);
    let found = screens.iter().find(|s| {
        let f = s.frame();
        x >= f.origin.x && x < f.origin.x + f.size.width && ay >= f.origin.y && ay < f.origin.y + f.size.height
    });
    found.or_else(|| screens.firstObject()).map(|s| appkit_rect_to_tao(s.visibleFrame(), primary_h))
}

pub fn pasteboard_change_count() -> isize {
    NSPasteboard::generalPasteboard().changeCount()
}

/// The type names on the current copy, so a concealed or transient mark can be seen before the text is read.
pub fn pasteboard_types() -> Vec<String> {
    NSPasteboard::generalPasteboard()
        .types()
        .map(|types| types.iter().map(|t| t.to_string()).collect())
        .unwrap_or_default()
}

pub fn pasteboard_text() -> Option<String> {
    let pb = NSPasteboard::generalPasteboard();
    unsafe { pb.stringForType(NSPasteboardTypeString) }.map(|s| s.to_string())
}

pub fn clear_pasteboard() {
    let _ = NSPasteboard::generalPasteboard().clearContents();
}

/// The Dock tile's badge: `Some(text)` shows it, `None` clears it. Main thread only (a call from elsewhere does nothing).
pub fn set_dock_badge(label: Option<&str>) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let tile = NSApplication::sharedApplication(mtm).dockTile();
    tile.setBadgeLabel(label.map(NSString::from_str).as_deref());
}

// ---------------------------------------------------------------- window chrome, page frames, snapshots

use crate::geometry::from_appkit_frame;
use crate::ipc::Appearance;
use crate::ops::Bounds;
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSAutoresizingMaskOptions, NSBitmapImageFileType,
    NSBitmapImageRep, NSImage, NSUserInterfaceItemIdentification, NSView, NSVisualEffectBlendingMode, NSVisualEffectMaterial, NSVisualEffectState,
    NSVisualEffectView, NSWindow, NSWindowOcclusionState, NSWindowOrderingMode, NSWindowStyleMask,
};
use objc2_foundation::{NSDictionary, NSError, NSPoint, NSRect, NSSize};
use objc2_foundation::{NSNumber, NSUserDefaults};
use objc2_web_kit::{WKContentMode, WKSnapshotConfiguration, WKWebView};
use tao::platform::macos::WindowExtMacOS;
use tao::window::Window;

/// Where the traffic lights' centre line sits below the window's top: level with the sidebar's first row
/// (the 48 pt band; `Metrics.lightsY` in the original app's Theme.swift).
pub const LIGHTS_CENTRE_Y: f64 = 25.0;
/// The close button's left edge.
pub const LIGHTS_X: f64 = 20.0;
/// A pop-out window's slim title bar is 38 pt tall (`.pop-bar` in the shell): the lights are centred in it.
pub const POP_LIGHTS_CENTRE_Y: f64 = 19.0;
pub const POP_LIGHTS_X: f64 = 14.0;

/// Have the default notification center call `action` on `target` for every `name` notification (from any object).
/// The center holds the observer weakly and drops it when the target goes (macOS 10.11+).
fn observe(target: &MenuTarget, action: Sel, name: &str) {
    let name = NSString::from_str(name);
    let none: Option<&AnyObject> = None;
    unsafe {
        let center: *mut AnyObject = msg_send![objc2::class!(NSNotificationCenter), defaultCenter];
        if let Some(center) = center.as_ref() {
            let _: () = msg_send![center, addObserver: target, selector: action, name: &*name, object: none];
        }
    }
}

/// [`observe`] for a notification that `NSWorkspace` posts to its own center instead of the default one.
fn observe_workspace(target: &MenuTarget, action: Sel, name: &str) {
    let name = NSString::from_str(name);
    let none: Option<&AnyObject> = None;
    let center = objc2_app_kit::NSWorkspace::sharedWorkspace().notificationCenter();
    unsafe {
        let _: () = msg_send![&*center, addObserver: target, selector: action, name: &*name, object: none];
    }
}

/// Post [`UserEvent::DisplayOptions`] whenever Low Power Mode goes on or off. Foundation posts that notification on
/// whichever thread noticed, so the observer is a block on the main queue rather than a selector on the main-thread-only
/// [`MenuTarget`]. The notification center keeps the observer (and the block) for the life of the app.
fn observe_power_state(proxy: EventLoopProxy<UserEvent>) {
    let block = block2::RcBlock::new(move |_note: std::ptr::NonNull<AnyObject>| {
        let _ = proxy.send_event(UserEvent::DisplayOptions);
    });
    let name = NSString::from_str("NSProcessInfoPowerStateDidChangeNotification");
    let none: Option<&AnyObject> = None;
    unsafe {
        let center: *mut AnyObject = msg_send![objc2::class!(NSNotificationCenter), defaultCenter];
        let queue: *mut AnyObject = msg_send![objc2::class!(NSOperationQueue), mainQueue];
        if let (Some(center), Some(queue)) = (center.as_ref(), queue.as_ref()) {
            let _observer: *mut AnyObject = msg_send![center, addObserverForName: &*name, object: none, queue: queue, usingBlock: &*block];
        }
    }
}

/// Whether `window` is entirely covered (another window, another Space, the screen off). AppKit reports a shown,
/// unminimized window as covered only when none of it can be seen.
pub fn window_occluded(window: &Window) -> bool {
    ns_window(window).is_some_and(|w| !w.occlusionState().contains(NSWindowOcclusionState::Visible))
}

/// Whether Mini is the active application.
pub fn app_active() -> bool {
    MainThreadMarker::new().is_some_and(|mtm| NSApplication::sharedApplication(mtm).isActive())
}

fn ns_window(window: &Window) -> Option<&NSWindow> {
    let ptr = window.ns_window() as *const NSWindow;
    // SAFETY: tao hands out its live NSWindow; we only use it on the main thread while `window` lives.
    unsafe { ptr.as_ref() }
}

/// Bring `window` forward as key without queuing tao's async `activateIgnoringOtherApps(true)` when Mini is already
/// the active application (re-activating `NSApp` mid-Space-transition snaps macOS Full Screen Spaces back and forth).
pub fn focus_window(window: &Window) {
    let (Some(mtm), Some(win)) = (MainThreadMarker::new(), ns_window(window)) else { return };
    let app = NSApplication::sharedApplication(mtm);
    if !app.isActive() {
        #[allow(deprecated)]
        app.activateIgnoringOtherApps(true);
    }
    if !win.isKeyWindow() || !win.isVisible() {
        win.makeKeyAndOrderFront(None);
    }
}

/// Whether `window` is the key window now (false when it has no NSWindow yet).
pub fn is_key_window(window: &Window) -> bool {
    ns_window(window).is_some_and(|win| win.isKeyWindow())
}

/// The window as glass: an `NSVisualEffectView` (`Sidebar` material, the wallpaper-tinted glass of a native sidebar,
/// behind-window blending, following the window's active state) under the transparent shell webview. Following the window means the
/// glass settles to its inactive look when another window has focus, as a native sidebar does. System Reduce
/// Transparency is still honoured by AppKit, and Low Power Mode hides the view for a solid window ([`set_forced_glass`]). Tagged with [`VIBRANCY_ID`], so native Liquid Glass can find
/// it with [`vibrancy_view`] and hide it while it is on.
pub fn install_vibrancy(window: &Window) {
    install_vibrancy_in(window, NSVisualEffectMaterial::Sidebar, NSVisualEffectState::FollowsWindowActiveState);
}

/// [`install_vibrancy`] with its own `material` and `state`: the floating panels (palette, menu bar popover) keep `Popover` and stay `Active`,
/// since they are shown without being the window the user last worked in.
fn install_vibrancy_in(window: &Window, material: NSVisualEffectMaterial, state: NSVisualEffectState) {
    let (Some(mtm), Some(win)) = (MainThreadMarker::new(), ns_window(window)) else { return };
    let Some(content) = win.contentView() else { return };
    let effect = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), content.bounds());
    effect.setMaterial(material);
    effect.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    effect.setState(state);
    effect.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
    effect.setIdentifier(Some(ns_string!(VIBRANCY_ID)));
    // A window opened under Low Power Mode starts solid, with no blur to pay for before its shell first reports in.
    effect.setHidden(crate::engine_warmup::low_power_mode());
    // Below every other subview (the shell webview and the pages).
    content.addSubview_positioned_relativeTo(&effect, NSWindowOrderingMode::Below, None);
    match_backing_to_shadow(win);
}

/// Alpha of a transparent window's background: all but clear while it casts a system shadow, fully clear otherwise.
const fn backing_alpha(has_shadow: bool) -> f64 {
    if has_shadow { 0.01 } else { 0.0 }
}

/// Give a transparent window a background that is not quite clear while it has a system shadow: with a fully clear
/// one AppKit can leave a visible gap between the shadow and the content. Windows without a shadow (the notch island,
/// a window under Liquid Glass) stay fully clear. Under Low Power Mode a glass window (one with a vibrancy view) gets
/// the system's solid window colour instead: nothing behind it is blurred then, and nothing should show through. Call
/// again whenever the window's shadow is turned on or off, and when Low Power Mode changes.
pub fn match_backing_to_shadow(win: &NSWindow) {
    if win.isOpaque() {
        return;
    }
    let solid = crate::engine_warmup::low_power_mode() && win.contentView().is_some_and(|c| vibrancy_view(&c).is_some());
    let colour = if solid { NSColor::windowBackgroundColor() } else { NSColor::clearColor().colorWithAlphaComponent(backing_alpha(win.hasShadow())) };
    win.setBackgroundColor(Some(&colour));
}

/// How far the window server blurs what is behind a forced-glass window, in points.
const FORCED_BLUR_RADIUS: i32 = 30;

/// Keep `window`'s glass while System Reduce Transparency is on (`on`: Settings › Appearance › Reduce transparency is
/// "Off"), or go back to what AppKit does. AppKit swaps the `NSVisualEffectView` material for a solid fill under that
/// system setting, so the view is hidden and the window server blurs behind the window instead ([`set_window_blur`]);
/// the shell's own tint is all that is painted over it. With the system setting off there is nothing to override: the
/// material is the glass. `glass_on`: native Liquid Glass has the vibrancy view hidden for its own reasons, so it stays
/// hidden. Low Power Mode outranks all of it: a live blur behind the window is paid for on every frame, so there is
/// neither material nor forced blur then and the window's background turns solid ([`match_backing_to_shadow`]). The
/// caller asks again when the system's display options or Low Power Mode change and when the window becomes key.
pub fn set_forced_glass(window: &Window, on: bool, glass_on: bool) {
    let Some(win) = ns_window(window) else { return };
    let Some(view) = win.contentView().and_then(|c| vibrancy_view(&c)) else { return };
    let low_power = crate::engine_warmup::low_power_mode();
    // Increase Contrast wins over "Off": it asks for solid surfaces, and macOS turns Reduce Transparency on with it.
    let workspace = objc2_app_kit::NSWorkspace::sharedWorkspace();
    let force = on
        && !low_power
        && workspace.accessibilityDisplayShouldReduceTransparency()
        && !workspace.accessibilityDisplayShouldIncreaseContrast();
    // Only hide the material once the blur is really on, so a miss leaves the solid fallback and not a bare window.
    let blurred = set_window_blur(win, if force { FORCED_BLUR_RADIUS } else { 0 });
    let hidden = glass_on || low_power || (force && blurred);
    if view.isHidden() != hidden {
        view.setHidden(hidden);
        win.invalidateShadow();
    }
    match_backing_to_shadow(win);
}

/// Ask the window server to blur what is behind `win`. `CGSSetWindowBackgroundBlurRadius` is private API, so both
/// symbols are looked up at run time; false when either is missing or the call fails, and nothing has changed then.
fn set_window_blur(win: &NSWindow, radius: i32) -> bool {
    type Connection = unsafe extern "C" fn() -> i32;
    type SetBlur = unsafe extern "C" fn(i32, i32, i32) -> i32;
    // SAFETY: the names are NUL-terminated literals; each pointer is checked before it is called, with the signatures
    // these two functions have had since macOS 10.5 (connection id, window number, radius; a `CGError` back).
    unsafe {
        let connection = libc::dlsym(libc::RTLD_DEFAULT, c"CGSDefaultConnectionForThread".as_ptr());
        let set_blur = libc::dlsym(libc::RTLD_DEFAULT, c"CGSSetWindowBackgroundBlurRadius".as_ptr());
        if connection.is_null() || set_blur.is_null() {
            return false;
        }
        let connection = std::mem::transmute::<*mut libc::c_void, Connection>(connection);
        let set_blur = std::mem::transmute::<*mut libc::c_void, SetBlur>(set_blur);
        set_blur(connection(), win.windowNumber() as i32, radius) == 0
    }
}

/// The identifier [`install_vibrancy`] gives its view.
const VIBRANCY_ID: &str = "mini.vibrancy";

/// The vibrancy view [`install_vibrancy`] put in `content` (a window's content view), if it did.
pub fn vibrancy_view(content: &NSView) -> Option<Retained<NSView>> {
    content.subviews().iter().find(|v| v.identifier().is_some_and(|id| id.isEqualToString(ns_string!(VIBRANCY_ID))))
}

/// Whether `window` is in macOS full screen (its own Space, the title bar and its buttons hidden until the pointer
/// reaches the top edge).
pub fn is_full_screen(window: &Window) -> bool {
    ns_window(window).is_some_and(|win| win.styleMask().contains(NSWindowStyleMask::FullScreen))
}

/// Enter macOS full screen (its own Space), as the View menu's item does, unless `window` is in it already. Call it on
/// a window that is on screen: a hidden one does not take native full screen well. Does nothing off the main thread.
pub fn enter_full_screen(window: &Window) {
    set_full_screen(window, true);
}

/// Enter (`on`) or leave full screen with the same native toggle as the View menu's item, and do nothing when the window is
/// already as wanted. Does nothing off the main thread.
pub fn set_full_screen(window: &Window, on: bool) {
    if MainThreadMarker::new().is_none() || is_full_screen(window) == on {
        return;
    }
    if let Some(win) = ns_window(window) {
        win.toggleFullScreen(None);
    }
}

/// What a double click on a title bar does, per System Settings → Desktop & Dock → "Double-click a window's title
/// bar to".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TitleDoubleClick {
    Zoom,
    Minimize,
    Nothing,
}

/// The action for the global default `AppleActionOnDoubleClick` (`"Maximize"`, `"Minimize"` or `"None"`), falling
/// back to the older boolean `AppleMiniaturizeOnDoubleClick`, then to AppKit's own default: zoom.
fn title_double_click_from(action: Option<&str>, miniaturize: bool) -> TitleDoubleClick {
    match action {
        Some("Minimize") => TitleDoubleClick::Minimize,
        Some("None") => TitleDoubleClick::Nothing,
        Some(_) => TitleDoubleClick::Zoom,
        None if miniaturize => TitleDoubleClick::Minimize,
        None => TitleDoubleClick::Zoom,
    }
}

/// The user's title-bar double-click setting, read fresh on every double click (it can change while Mini runs).
pub fn title_double_click() -> TitleDoubleClick {
    let defaults = NSUserDefaults::standardUserDefaults();
    let action = defaults.stringForKey(&NSString::from_str("AppleActionOnDoubleClick")).map(|s| s.to_string());
    let miniaturize = defaults.boolForKey(&NSString::from_str("AppleMiniaturizeOnDoubleClick"));
    title_double_click_from(action.as_deref(), miniaturize)
}

/// Register [`launch_defaults`]: AppKit's autofill heuristic controller off (other apps with custom text input report
/// it makes typing lag on macOS 26) and continuous spell checking on. Registered (not set), so a value the user or an
/// admin sets explicitly still wins and nothing is written to disk. Call before the event loop runs, so it is in
/// place before launch finishes.
pub fn register_launch_defaults() {
    let (keys, numbers): (Vec<_>, Vec<_>) = launch_defaults().iter().map(|(k, v)| (NSString::from_str(k), NSNumber::new_bool(*v))).unzip();
    let key_refs: Vec<&NSString> = keys.iter().map(|k| &**k).collect();
    let values: Vec<&AnyObject> = numbers.iter().map(|n| &***n as &AnyObject).collect();
    let defaults = NSDictionary::from_slices(&key_refs, &values);
    // SAFETY: every value is an NSNumber, a property-list type, which is all `registerDefaults:` accepts.
    unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&defaults) };
}

/// The boolean defaults registered at launch. `WebContinuousSpellCheckingEnabled` is the key WebKit reads for "Check
/// Spelling While Typing": it is off in a WKWebView until someone turns it on in the context menu, so without it
/// the red underlines and the spelling suggestions never appear. Registered, so the person's own choice in the
/// Spelling and Grammar menu (which writes the key) still wins.
fn launch_defaults() -> [(&'static str, bool); 2] {
    // The autofill heuristic is unmeasured for WKWebView: Mini has no reproduction of the lag; this follows the
    // reports from native text views.
    [("NSAutoFillHeuristicControllerEnabled", false), ("WebContinuousSpellCheckingEnabled", true)]
}

mod traffic_lights;
pub(crate) use traffic_lights::TrafficLights;

#[cfg(feature = "desktop-rehearsal")]
pub fn check_traffic_lights(window: &Window) -> anyhow::Result<()> {
    traffic_lights::check(ns_window(window).ok_or_else(|| anyhow::anyhow!("Missing rehearsal window"))?)
}

pub(crate) fn watch_traffic_lights(window: &Window, pop: bool) -> Option<Retained<TrafficLights>> {
    ns_window(window).map(|win| TrafficLights::watch(win, pop))
}

pub fn place_traffic_lights(window: &Window, pop: bool) {
    if let Some(win) = ns_window(window) {
        traffic_lights::place(win, pop);
    }
}

/// Follow the shell's theme: the window's appearance drives the glass and the traffic lights.
pub fn set_appearance(window: &Window, appearance: Appearance) {
    let Some(win) = ns_window(window) else { return };
    // SAFETY: AppKit's constant appearance names.
    let name = unsafe {
        match appearance {
            Appearance::Light => Some(NSAppearanceNameAqua),
            Appearance::Dark => Some(NSAppearanceNameDarkAqua),
            Appearance::System => None,
        }
    };
    let ap: Option<Retained<NSAppearance>> = name.and_then(NSAppearance::appearanceNamed);
    win.setAppearance(ap.as_deref());
}

/// Give `to` the appearance `from` has now (an auxiliary window built after the shell last chose its theme).
pub fn copy_appearance(from: &Window, to: &Window) {
    let (Some(from), Some(to)) = (ns_window(from), ns_window(to)) else { return };
    to.setAppearance(from.appearance().as_deref());
}

/// WebKit adjusts a webview's content insets for a full-size content view title bar, which would put the
/// shell's CSS `y = 0` below the title bar while the pages are placed from the window's top. Switch it off
/// (the selectors are checked first; when they are missing the shell's viewport report corrects for it).
pub fn no_content_insets(wk: &WKWebView) {
    unsafe {
        if wk.respondsToSelector(sel!(_setAutomaticallyAdjustsContentInsets:)) {
            let _: () = msg_send![wk, _setAutomaticallyAdjustsContentInsets: false];
        }
        if wk.respondsToSelector(sel!(_setTopContentInset:)) {
            let _: () = msg_send![wk, _setTopContentInset: 0.0f64];
        }
    }
}

/// Apply Safari's desktop identity to Browser page views.
/// Note: `wk.configuration()` returns a copy of `WKWebViewConfiguration`, so only live reference
/// properties (`defaultWebpagePreferences`, `preferences`, `userContentController`) take effect here.
pub fn configure_browser_page(wk: &WKWebView, user_agent: &str) {
    unsafe {
        wk.setCustomUserAgent(Some(&NSString::from_str(user_agent)));
        wk.configuration().defaultWebpagePreferences().setPreferredContentMode(WKContentMode::Desktop);
    }
}

#[path = "macos/page_container.rs"]
mod page_container;
pub use page_container::ChildContainer;

/// Clip a page's layer to `corners` (WebKit's container and the built-in Chromium's own layer). The curve is the circular one the
/// shell's CSS draws the card with, so the two edges are one line. A square layer is marked opaque, so WindowServer can cull the
/// vibrancy behind the page; a round one is not, or its corners would be drawn black.
pub fn round_layer(layer: &AnyObject, corners: crate::geometry::PageCorners) {
    objc2_quartz_core::CATransaction::begin();
    objc2_quartz_core::CATransaction::setDisableActions(true);
    // SAFETY: CALayer getters and setters on the main thread, with the types CALayer declares.
    unsafe {
        let square = corners.square();
        let _: () = msg_send![layer, setOpaque: square];
        if !square {
            let flipped: bool = msg_send![layer, contentsAreFlipped];
            let _: () = msg_send![layer, setMaskedCorners: corners.layer_mask(flipped)];
        }
        let _: () = msg_send![layer, setCornerRadius: if square { 0.0 } else { corners.radius }];
        let _: () = msg_send![layer, setMasksToBounds: true];
    }
    objc2_quartz_core::CATransaction::commit();
}

pub fn mount_page_container(window: &Window, bounds: Bounds, shown: bool) -> Option<ChildContainer> {
    MainThreadMarker::new()?;
    let parent = ns_window(window)?.contentView()?;
    let container = ChildContainer::new(&parent, bounds, shown, ns_string!(crate::lift::PAGE_ID));
    // Added on top: back under the shell if it is lifted over an open overlay right now.
    crate::lift::restack_parent(&parent);
    Some(container)
}

/// Is the keyboard responder inside this page (including its internal content view)?
pub fn has_keyboard_focus(wk: &WKWebView) -> bool {
    let Some(window) = wk.window() else { return false };
    let Some(responder) = window.firstResponder() else { return false };
    responder.downcast_ref::<NSView>().is_some_and(|view| view.isDescendantOf(wk))
}

/// Move keyboard focus to this webview inside its window (e.g. from a child page back to the shell).
pub fn focus_webview(wk: &WKWebView) {
    if let Some(window) = wk.window() {
        let _: bool = unsafe { msg_send![&*window, makeFirstResponder: wk] };
    }
}

/// A page's frame back in the window content view, including its container's offset.
pub fn frame_of(wk: &WKWebView) -> (Bounds, bool) {
    let root = wk.window().and_then(|w| w.contentView());
    let f = wk.convertRect_toView(wk.bounds(), root.as_deref());
    let frame = (f.origin.x, f.origin.y, f.size.width, f.size.height);
    let b = match root {
        Some(p) => from_appkit_frame(frame, p.bounds().size.height, p.isFlipped()),
        None => Bounds { x: frame.0, y: frame.1, w: frame.2, h: frame.3 },
    };
    (b, !wk.isHiddenOrHasHiddenAncestor())
}

/// What a snapshot is for, which decides its encoding and its size.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SnapFormat {
    /// The stand-in the shell shows in place of a page: JPEG, at the view's own pixels (long side capped).
    Jpeg,
    /// The page as it is on screen, for `capture`: PNG, at the view's own pixels.
    Png,
    /// The Browser's 200-pixel sidebar preview. Scale in WebKit before encoding and IPC.
    Thumbnail,
}

/// The longest side, in pixels, of the stand-in a Retina window gets. 4096 keeps a 1500×1000-point page at 2x
/// (3000×2000) and a 2048-point window at 2x whole, and stops a huge or 3x window from costing a second to encode.
pub(crate) const STAND_IN_MAX_PIXELS: f64 = 4096.0;

/// WebKit multiplies snapshotWidth (points) by the window's backing scale. Never enlarge a narrow pane.
/// `size` is the view's size in points. `None` means "take the default snapshot": the view's own pixels.
fn snapshot_width(format: SnapFormat, size: (f64, f64), scale: f64) -> Option<f64> {
    let (width, height) = size;
    if !width.is_finite() || width < 1.0 || !height.is_finite() || height < 1.0 || !scale.is_finite() || scale < 1.0 {
        return None;
    }
    let pixels = match format {
        SnapFormat::Png => return None,
        // The view's own backing pixels, the long side capped so a very large window stays fast.
        SnapFormat::Jpeg => (width * scale).min(width * STAND_IN_MAX_PIXELS / width.max(height)),
        SnapFormat::Thumbnail => 200.0,
    };
    let points = (pixels / scale).max(1.0);
    (points < width).then_some(points)
}

/// `takeSnapshotWithConfiguration:completionHandler:` → JPEG or PNG (via the bitmap representation) → base64. On the
/// main thread only the image's `CGImage` is retained (no copy, no encoding; the TIFF bytes when it has none of the
/// right size); the encoding and the base64 run on a short-lived thread, and `done` is called back on the main thread.
pub fn snapshot(wk: &WKWebView, format: SnapFormat, done: SnapDone) {
    use block2::RcBlock;
    let slot = std::cell::RefCell::new(Some(done));
    let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        let Some(done) = slot.borrow_mut().take() else { return };
        // SAFETY: WebKit passes either a live image or an error for the duration of the call.
        match unsafe { image.as_ref() } {
            Some(img) => match snapshot_cg_image(img) {
                Some(cg) => encode_elsewhere(SnapSource::Image(cg), format, done),
                None => match img.TIFFRepresentation() {
                    Some(tiff) => encode_elsewhere(SnapSource::Tiff(tiff.to_vec()), format, done),
                    None => done(Err("the snapshot has no image data".into())),
                },
            },
            None => {
                let msg = unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string()).unwrap_or_else(|| "no image".into());
                done(Err(msg))
            }
        }
    });
    let config = MainThreadMarker::new().and_then(|mtm| {
        let scale = wk.window().map_or(1.0, |w| w.backingScaleFactor());
        let size = wk.bounds().size;
        let width = snapshot_width(format, (size.width, size.height), scale)?;
        let config = unsafe { WKSnapshotConfiguration::new(mtm) };
        unsafe { config.setSnapshotWidth(Some(&NSNumber::new_f64(width))) };
        Some(config)
    });
    unsafe { wk.takeSnapshotWithConfiguration_completionHandler(config.as_deref(), &handler) };
}

type SnapDone = Box<dyn FnOnce(Result<String, String>) + 'static>;

/// `createPDFWithConfiguration:completionHandler:` with no configuration: one PDF page holding the whole page as it
/// is laid out now. `done` gets the base64 PDF on the main thread, once.
pub fn pdf(wk: &WKWebView, done: SnapDone) {
    use base64::Engine as _;
    use block2::RcBlock;
    let slot = RefCell::new(Some(done));
    let handler = RcBlock::new(move |data: *mut objc2_foundation::NSData, error: *mut NSError| {
        let Some(done) = slot.borrow_mut().take() else { return };
        // SAFETY: WebKit passes either live data or an error for the duration of the call.
        match unsafe { data.as_ref() } {
            Some(d) => done(Ok(base64::engine::general_purpose::STANDARD.encode(d.to_vec()))),
            None => {
                let msg = unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string()).unwrap_or_else(|| "no PDF data".into());
                done(Err(msg))
            }
        }
    });
    unsafe { wk.createPDFWithConfiguration_completionHandler(None, &handler) };
}

/// Open the system print dialog for the page, as a sheet on the page's window. `Err` when the page is not in a
/// window (there is nothing to attach the sheet to).
pub fn print_dialog(wk: &WKWebView) -> Result<(), String> {
    let window = wk.window().ok_or("the page is not shown in a window")?;
    // SAFETY: plain AppKit calls on the main thread (the caller is the event loop); a nil delegate is allowed.
    unsafe {
        let info: Retained<AnyObject> = msg_send![objc2::class!(NSPrintInfo), sharedPrintInfo];
        let op: Retained<AnyObject> = msg_send![wk, printOperationWithPrintInfo: &*info];
        let null: *mut AnyObject = std::ptr::null_mut();
        let no_sel: Option<Sel> = None;
        let () = msg_send![&*op, runOperationModalForWindow: &*window, delegate: null, didRunSelector: no_sel, contextInfo: std::ptr::null_mut::<std::ffi::c_void>()];
    }
    Ok(())
}

/// An `IOSurface` (`IOSurfaceRef`), opaque, as Core Image's method signature encodes it.
#[repr(C)]
struct IoSurface {
    _private: [u8; 0],
}

// SAFETY: `IOSurfaceRef` is a pointer to the `__IOSurface` struct.
unsafe impl objc2::encode::RefEncode for IoSurface {
    const ENCODING_REF: objc2::encode::Encoding = objc2::encode::Encoding::Pointer(&objc2::encode::Encoding::Struct("__IOSurface", &[]));
}

thread_local! {
    /// The Core Image context that reads surfaces back (making one is slow; it is made once, on the main thread).
    static SURFACE_READER: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
}

/// The part of a surface that is on screen, in Core Image's pixels (origin bottom left). `shown` is the layer's
/// `contentsRect`: unit coordinates of the surface with the origin top left. `None` when there is nothing to read.
fn shown_pixels((width, height): (f64, f64), [x, y, w, h]: [f64; 4]) -> Option<[f64; 4]> {
    if ![width, height, x, y, w, h].iter().all(|v| v.is_finite()) || width < 1.0 || height < 1.0 {
        return None;
    }
    let (x0, x1) = (x.clamp(0.0, 1.0), (x + w).clamp(0.0, 1.0));
    let (y0, y1) = (y.clamp(0.0, 1.0), (y + h).clamp(0.0, 1.0));
    let (pw, ph) = (((x1 - x0) * width).round(), ((y1 - y0) * height).round());
    (pw >= 1.0 && ph >= 1.0).then(|| [(x0 * width).round(), ((1.0 - y1) * height).round(), pw, ph])
}

/// Take a JPEG snapshot of what a layer shows of an `IOSurface` (a built-in Chromium page's frame): the `shown` part
/// (the layer's `contentsRect`), at `scale` pixels per point. Main thread; `done` runs later on the main thread, like
/// [`snapshot`]'s. The caller keeps the surface alive for the length of the call.
pub fn snapshot_surface(surface: *mut std::ffi::c_void, shown: [f64; 4], scale: f64, done: SnapDone) {
    // SAFETY: `surface` is a live `IOSurfaceRef`. Core Image reads it into an image of its own before this returns.
    let image = unsafe {
        let ci: *mut AnyObject = msg_send![objc2::class!(CIImage), imageWithIOSurface: surface.cast::<IoSurface>()];
        ci.as_ref().and_then(|ci| {
            let extent: NSRect = msg_send![ci, extent];
            let [x, y, w, h] = shown_pixels((extent.size.width, extent.size.height), shown)?;
            let rect = NSRect::new(NSPoint::new(extent.origin.x + x, extent.origin.y + y), NSSize::new(w, h));
            let reader = SURFACE_READER.with_borrow_mut(|slot| {
                if slot.is_none() {
                    let made: Option<Retained<AnyObject>> = msg_send![objc2::class!(CIContext), context];
                    *slot = made;
                }
                slot.clone()
            })?;
            // `createCGImage:fromRect:` returns an image the caller owns; `CgImage` releases it.
            let cg: *mut CGImage = msg_send![&*reader, createCGImage: ci, fromRect: rect];
            let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
            std::ptr::NonNull::new(cg).map(|cg| CgImage(cg, NSSize::new(w / scale, h / scale)))
        })
    };
    match image {
        Some(cg) => encode_elsewhere(SnapSource::Image(cg), SnapFormat::Jpeg, done),
        None => done(Err("could not read the page's frame".into())),
    }
}

thread_local! {
    /// Snapshots being encoded elsewhere, by ticket: their (main-thread) callbacks.
    static ENCODING: RefCell<std::collections::HashMap<u64, SnapDone>> = RefCell::new(std::collections::HashMap::new());
}
static NEXT_ENCODING: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// A snapshot's pixels on their way to the encoding thread.
enum SnapSource {
    Image(CgImage),
    Tiff(Vec<u8>),
}

/// Encode a snapshot off the main thread; `done` gets the result back on the main thread (the main operation queue,
/// which the event loop serves).
fn encode_elsewhere(src: SnapSource, format: SnapFormat, done: SnapDone) {
    let ticket = NEXT_ENCODING.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    ENCODING.with(|m| m.borrow_mut().insert(ticket, done));
    let spawned = std::thread::Builder::new().name("mini-snapshot".into()).spawn(move || {
        let data = objc2::rc::autoreleasepool(|_| match &src {
            SnapSource::Image(cg) => cg_base64(cg, format),
            SnapSource::Tiff(tiff) => tiff_base64(tiff, format),
        });
        on_main(move || finish_encoding(ticket, data));
    });
    if let Err(e) = spawned {
        finish_encoding(ticket, Err(format!("could not encode the snapshot: {e}")));
    }
}

fn finish_encoding(ticket: u64, data: Result<String, String>) {
    if let Some(done) = ENCODING.with(|m| m.borrow_mut().remove(&ticket)) {
        done(data);
    }
}

/// Run `f` on the main thread, from any thread (`NSOperationQueue.mainQueue`).
fn on_main(f: impl FnOnce() + Send + 'static) {
    let slot = std::cell::Cell::new(Some(f));
    let block = block2::RcBlock::new(move || {
        if let Some(f) = slot.take() {
            f();
        }
    });
    unsafe {
        let queue: *mut AnyObject = msg_send![objc2::class!(NSOperationQueue), mainQueue];
        if let Some(queue) = queue.as_ref() {
            let _: () = msg_send![queue, addOperationWithBlock: &*block];
        }
    }
}

/// TIFF bytes → JPEG or PNG → base64. Uses no main-thread-only AppKit (an image representation made and used on one
/// thread).
fn tiff_base64(tiff: &[u8], format: SnapFormat) -> Result<String, String> {
    let tiff = objc2_foundation::NSData::with_bytes(tiff);
    let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("could not read the snapshot")?;
    rep_base64(&rep, format)
}

/// A bitmap → JPEG at [`crate::occlusion::JPEG_QUALITY`], or PNG → base64 (any thread: the representation is made and
/// used on this one).
fn rep_base64(rep: &NSBitmapImageRep, format: SnapFormat) -> Result<String, String> {
    use base64::Engine as _;
    let data = match format {
        SnapFormat::Jpeg => {
            let quality = objc2_foundation::NSNumber::new_f64(crate::occlusion::JPEG_QUALITY);
            let value: &AnyObject = &quality;
            // SAFETY: an AppKit constant, valid for the life of the process.
            let key = unsafe { objc2_app_kit::NSImageCompressionFactor };
            let props = NSDictionary::from_slices(&[key], &[value]);
            // SAFETY: the compression factor is an `NSNumber`, the type AppKit documents for that key.
            unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &props) }
        }
        SnapFormat::Png | SnapFormat::Thumbnail => {
            let props = NSDictionary::new();
            // SAFETY: an empty property dictionary of the right key type.
            unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &props) }
        }
    };
    Ok(base64::engine::general_purpose::STANDARD.encode(data.ok_or("could not encode the snapshot")?.to_vec()))
}

/// Core Graphics' opaque image (`CGImageRef`), reached through AppKit's messages (no Core Graphics image bindings).
#[repr(C)]
struct CGImage {
    _private: [u8; 0],
}

// SAFETY: `CGImageRef` is a pointer to the `CGImage` struct, as AppKit's method signatures encode it.
unsafe impl objc2::encode::RefEncode for CGImage {
    const ENCODING_REF: objc2::encode::Encoding = objc2::encode::Encoding::Pointer(&objc2::encode::Encoding::Struct("CGImage", &[]));
}

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGImageRetain(image: *mut CGImage) -> *mut CGImage;
    fn CGImageRelease(image: *mut CGImage);
    fn CGImageGetWidth(image: *mut CGImage) -> usize;
    fn CGImageGetHeight(image: *mut CGImage) -> usize;
}

/// A retained `CGImage`, released on drop (also when the encoding thread could not start), and the size in points of
/// the representation it came from (so the JPEG records the same resolution as the TIFF path's).
struct CgImage(std::ptr::NonNull<CGImage>, NSSize);

// SAFETY: a `CGImage` is immutable once made, and Core Graphics' retain and release are thread-safe.
unsafe impl Send for CgImage {}

impl Drop for CgImage {
    fn drop(&mut self) {
        // SAFETY: this holds one retain of a live image.
        unsafe { CGImageRelease(self.0.as_ptr()) }
    }
}

/// The snapshot's pixels as a retained `CGImage` (WebKit's image wraps one, so nothing is drawn, copied or encoded):
/// main-thread work of a retain. `None` unless it has exactly the pixel size of the image's representation, the size
/// the TIFF path would encode, so either way the shell gets the same picture.
fn snapshot_cg_image(img: &NSImage) -> Option<CgImage> {
    let rep = img.representations().firstObject()?;
    let (w, h) = (usize::try_from(rep.pixelsWide()).ok()?, usize::try_from(rep.pixelsHigh()).ok()?);
    if w == 0 || h == 0 {
        return None;
    }
    // One point per pixel, no context: the image's own bitmap when it is that size, not a resampled one.
    let mut rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(w as f64, h as f64));
    // SAFETY: `CGImageForProposedRect:context:hints:` takes a rect pointer and two optional objects, and returns an
    // image owned by `img` (retained here before it can go).
    let cg: *mut CGImage = unsafe { msg_send![img, CGImageForProposedRect: &mut rect as *mut NSRect, context: None::<&AnyObject>, hints: None::<&AnyObject>] };
    let cg = std::ptr::NonNull::new(cg)?;
    // SAFETY: a live image; the retain is released by `CgImage`'s drop.
    let image = CgImage(unsafe { std::ptr::NonNull::new_unchecked(CGImageRetain(cg.as_ptr())) }, rep.size());
    // SAFETY: a live, retained image.
    let size = unsafe { (CGImageGetWidth(image.0.as_ptr()), CGImageGetHeight(image.0.as_ptr())) };
    (size == (w, h)).then_some(image)
}

/// A `CGImage` → JPEG or PNG → base64, on the encoding thread.
fn cg_base64(image: &CgImage, format: SnapFormat) -> Result<String, String> {
    use objc2::AnyThread as _;
    // SAFETY: `initWithCGImage:` retains the live image it is given.
    let rep: Option<Retained<NSBitmapImageRep>> = unsafe { msg_send![NSBitmapImageRep::alloc(), initWithCGImage: image.0.as_ptr()] };
    let rep = rep.ok_or("could not read the snapshot")?;
    rep.setSize(image.1);
    rep_base64(&rep, format)
}


// ---------------------------------------------------------------------------------------------- cookies

use crate::cookies::{self, Cookie, NsKey, NsValue, Report};
use objc2::rc::Retained as Rc_;
use objc2::ClassType;
use objc2::runtime::AnyObject as Obj;
use objc2_foundation::{
    ns_string, NSArray, NSDate, NSHTTPCookie, NSHTTPCookieDomain, NSHTTPCookieExpires, NSHTTPCookieName, NSHTTPCookiePath, NSHTTPCookiePropertyKey, NSHTTPCookieSecure,
    NSHTTPCookieValue, NSHTTPCookieVersion, NSMutableDictionary, NSUUID,
};
use objc2_web_kit::{WKHTTPCookieStore, WKWebsiteDataStore};
use std::ptr::NonNull;

type ExportDone = Box<dyn FnOnce(Result<Vec<Cookie>, String>) + 'static>;
type ImportDone = Box<dyn FnOnce(Result<Report, String>) + 'static>;

/// The cookie store of a Mini store. Personal and agent pages use `WKWebsiteDataStore`s made from fixed
/// identifiers (macOS 14+, the same ones `native.rs` gives wry); on older systems they all use the default store.
fn cookie_store(identifier: Option<[u8; 16]>, mtm: MainThreadMarker) -> Rc_<WKHTTPCookieStore> {
    let custom = WKWebsiteDataStore::class().class_method(sel!(dataStoreForIdentifier:)).is_some();
    // SAFETY: plain class-method calls on the main thread.
    let data_store = match (custom, identifier) {
        (true, Some(bytes)) => unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&NSUUID::from_bytes(bytes), mtm) },
        _ => unsafe { WKWebsiteDataStore::defaultDataStore(mtm) },
    };
    unsafe { data_store.httpCookieStore() }
}

/// Whether this macOS keeps a separate `WKWebsiteDataStore` per identifier (macOS 14+). Without it every page shares
/// the default store, so a project profile cannot be kept apart.
pub fn separate_stores() -> bool {
    WKWebsiteDataStore::class().class_method(sel!(dataStoreForIdentifier:)).is_some()
}

type ClearDone = Box<dyn FnOnce(Result<(), String>) + 'static>;

/// Remove every kind of website data (cookies, local and session storage, IndexedDB, caches, service workers) of the
/// store made from `identifier`, and only that store.
pub fn clear_store(identifier: Option<[u8; 16]>, done: ClearDone) {
    let Some(mtm) = MainThreadMarker::new() else { return done(Err("The data store can only be cleared on the main thread.".into())) };
    let Some(bytes) = identifier.filter(|_| separate_stores()) else { return done(Err("This store has no data store of its own to clear.".into())) };
    // SAFETY: class-method and instance calls on the main thread; the block is copied by WebKit and called once.
    unsafe {
        let store = WKWebsiteDataStore::dataStoreForIdentifier(&NSUUID::from_bytes(bytes), mtm);
        let types = WKWebsiteDataStore::allWebsiteDataTypes(mtm);
        let slot = std::cell::RefCell::new(Some(done));
        let handler = block2::RcBlock::new(move || {
            if let Some(done) = slot.borrow_mut().take() {
                done(Ok(()));
            }
        });
        store.removeDataOfTypes_modifiedSince_completionHandler(&types, &NSDate::distantPast(), &handler);
    }
}

/// `-[WKHTTPCookieStore getAllCookies:]` → Mini cookies. SameSite, HttpOnly, Secure and the expiry date are
/// read from the `NSHTTPCookie`; macOS reports "no SameSite policy" as `null`.
pub fn export_cookies(identifier: Option<[u8; 16]>, done: ExportDone) {
    let Some(mtm) = MainThreadMarker::new() else { return done(Err("The cookie store can only be read on the main thread.".into())) };
    let store = cookie_store(identifier, mtm);
    let slot = std::cell::RefCell::new(Some(done));
    let handler = block2::RcBlock::new(move |list: NonNull<NSArray<NSHTTPCookie>>| {
        let Some(done) = slot.borrow_mut().take() else { return };
        // SAFETY: WebKit hands over a live array for the duration of the call.
        let list = unsafe { list.as_ref() };
        done(Ok(list.to_vec().iter().map(|c| from_ns_cookie(c)).collect()));
    });
    // SAFETY: the block is copied by WebKit and called once on the main thread.
    unsafe { store.getAllCookies(&handler) };
}

fn from_ns_cookie(c: &NSHTTPCookie) -> Cookie {
    let expires = c.expiresDate().map(|d| d.timeIntervalSince1970());
    // Compared as text: the constants' type differs between SDKs (wry issue 1616).
    let policy = c.sameSitePolicy().map(|p| p.to_string());
    cookies::from_ns(&c.name().to_string(), &c.value().to_string(), &c.domain().to_string(), &c.path().to_string(), expires, c.isSecure(), c.isHTTPOnly(), policy.as_deref())
}

/// Mini cookie → `NSHTTPCookie` (all attributes, including SameSite).
fn to_ns_cookie(c: &Cookie) -> Option<Rc_<NSHTTPCookie>> {
    let props: Rc_<NSMutableDictionary<NSHTTPCookiePropertyKey, Obj>> = NSMutableDictionary::new();
    for (key, value) in cookies::ns_properties(c) {
        // SAFETY: the NSHTTPCookie… constants are immutable global strings.
        let key: &NSString = unsafe {
            match key {
                NsKey::Name => NSHTTPCookieName,
                NsKey::Value => NSHTTPCookieValue,
                NsKey::Domain => NSHTTPCookieDomain,
                NsKey::Path => NSHTTPCookiePath,
                NsKey::Expires => NSHTTPCookieExpires,
                NsKey::Secure => NSHTTPCookieSecure,
                NsKey::Version => NSHTTPCookieVersion,
                // The documented literal keys (see wry issue 1616 for why not the constants).
                NsKey::HttpOnly => ns_string!("HttpOnly"),
                NsKey::SameSite => ns_string!("SameSite"),
            }
        };
        match value {
            NsValue::Text(t) => props.insert(key, &*NSString::from_str(&t)),
            NsValue::Date(secs) => props.insert(key, &*NSDate::dateWithTimeIntervalSince1970(secs)),
        };
    }
    // SAFETY: a plain factory call; it returns nil for a dictionary it cannot use.
    unsafe { NSHTTPCookie::cookieWithProperties(&props) }
}

/// `-[WKHTTPCookieStore setCookie:completionHandler:]` for each cookie. Cookies WebKit cannot build are skipped.
pub fn import_cookies(identifier: Option<[u8; 16]>, list: Vec<Cookie>, done: ImportDone) {
    let Some(mtm) = MainThreadMarker::new() else { return done(Err("The cookie store can only be changed on the main thread.".into())) };
    let store = cookie_store(identifier, mtm);
    let cookies: Vec<Rc_<NSHTTPCookie>> = list.iter().filter_map(to_ns_cookie).collect();
    let mut report = Report { imported: 0, skipped: list.len() - cookies.len() };
    if cookies.is_empty() {
        return done(Ok(report));
    }
    report.imported = cookies.len();
    let left = std::rc::Rc::new(std::cell::Cell::new(cookies.len()));
    let slot = std::rc::Rc::new(std::cell::RefCell::new(Some(done)));
    for cookie in &cookies {
        let (left, slot) = (left.clone(), slot.clone());
        let handler = block2::RcBlock::new(move || {
            left.set(left.get() - 1);
            if left.get() == 0 {
                if let Some(done) = slot.borrow_mut().take() {
                    done(Ok(report));
                }
            }
        });
        // SAFETY: the block is copied by WebKit and called once on the main thread.
        unsafe { store.setCookie_completionHandler(cookie, Some(&handler)) };
    }
}

/// WebKit's engine-level clipboard switches for one webview. Each `true` is a switch this WebKit has (in
/// [`engine_clipboard_switches_present`]) or one now off on that webview (in [`switch_off_script_clipboard`]).
/// The names are private WebKit ones, probed on macOS 27.2.1 / WebKit 22625.2.8.11.9 and asked for before every use.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct EngineClipboard {
    /// The `AsyncClipboardAPIEnabled` feature: off, `navigator.clipboard` and `Clipboard` exist in no realm of the
    /// page, child frames' initial empty documents included.
    pub async_clipboard_api: bool,
    /// `_setJavaScriptCanAccessClipboard:` NO: script cannot `execCommand("copy"|"cut")` without a click.
    pub javascript_clipboard: bool,
    /// `_setDOMPasteAllowed:` NO: script cannot `execCommand("paste")`.
    pub dom_paste: bool,
    /// The `DOMPasteAccessRequestsEnabled` feature: off, a page's paste never asks the person with a "Paste" button.
    pub paste_requests: bool,
}

impl EngineClipboard {
    pub fn all(&self) -> bool {
        self.async_clipboard_api && self.javascript_clipboard && self.dom_paste && self.paste_requests
    }
}

const ASYNC_CLIPBOARD_API_FEATURE: &str = "AsyncClipboardAPIEnabled";
const PASTE_REQUESTS_FEATURE: &str = "DOMPasteAccessRequestsEnabled";

/// The `+[WKPreferences _features]` entry whose key is `key`, where this WebKit lists one. `_features` starts
/// WebKit itself, which WebKit only allows on the main thread (elsewhere it kills the process), hence the marker.
fn webkit_feature(_mtm: MainThreadMarker, prefs_class: &objc2::runtime::AnyClass, key: &str) -> Option<Retained<AnyObject>> {
    // SAFETY: `_features` is sent only where the class answers to it and returns an `NSArray` of `_WKFeature`
    // objects; `key` is sent only to entries that answer to it and returns an `NSString`.
    unsafe {
        let listed: bool = msg_send![prefs_class, respondsToSelector: sel!(_features)];
        if !listed {
            return None;
        }
        let list: Option<Retained<AnyObject>> = msg_send![prefs_class, _features];
        let list = list?;
        let count: usize = msg_send![&*list, count];
        (0..count).find_map(|i| {
            let entry: Retained<AnyObject> = msg_send![&*list, objectAtIndex: i];
            let keyed: bool = msg_send![&*entry, respondsToSelector: sel!(key)];
            let name: Option<Retained<NSString>> = if keyed { msg_send![&*entry, key] } else { None };
            name.is_some_and(|n| n.to_string() == key).then_some(entry)
        })
    }
}

/// The private `WKPreferences` methods the switches are sent through, as (feature toggles, script clipboard,
/// DOM paste). Asks the class only; it does not start WebKit, so any thread may ask.
pub fn engine_clipboard_selectors_present() -> (bool, bool, bool) {
    let Some(prefs_class) = objc2::runtime::AnyClass::get(c"WKPreferences") else { return (false, false, false) };
    // SAFETY: `instancesRespondToSelector:` is an NSObject class method; it only asks.
    let has = |s: Sel| -> bool { unsafe { msg_send![prefs_class, instancesRespondToSelector: s] } };
    (
        has(sel!(_setEnabled:forFeature:)) && has(sel!(_isEnabledForFeature:)),
        has(sel!(_setJavaScriptCanAccessClipboard:)) && has(sel!(_javaScriptCanAccessClipboard)),
        has(sel!(_setDOMPasteAllowed:)) && has(sel!(_domPasteAllowed)),
    )
}

/// Which engine clipboard switches this machine's WebKit has. Asks the classes only (no webview).
pub fn engine_clipboard_switches_present(mtm: MainThreadMarker) -> EngineClipboard {
    let Some(prefs_class) = objc2::runtime::AnyClass::get(c"WKPreferences") else { return EngineClipboard::default() };
    let (toggles, javascript_clipboard, dom_paste) = engine_clipboard_selectors_present();
    EngineClipboard {
        async_clipboard_api: toggles && webkit_feature(mtm, prefs_class, ASYNC_CLIPBOARD_API_FEATURE).is_some(),
        javascript_clipboard,
        dom_paste,
        paste_requests: toggles && webkit_feature(mtm, prefs_class, PASTE_REQUESTS_FEATURE).is_some(),
    }
}

/// Switch script clipboard access off in WebKit itself for one webview (a window bound to another computer):
/// called right after the webview is built, before the run loop turns, so before any of its page script runs.
/// The preferences changed are that webview's own: wry gives every webview a new `WKWebViewConfiguration`
/// (Mini never passes one), so other windows, and the webview a rebind to local builds, keep WebKit's defaults.
/// What could not be switched off comes back `false`; nothing is sent that this WebKit does not answer to.
pub fn switch_off_script_clipboard(view: &wry::WebView) -> EngineClipboard {
    use wry::WebViewExtMacOS as _;
    // Webviews are built on the main thread; anywhere else nothing is sent.
    let Some(mtm) = MainThreadMarker::new() else { return EngineClipboard::default() };
    let present = engine_clipboard_switches_present(mtm);
    let Some(prefs_class) = objc2::runtime::AnyClass::get(c"WKPreferences") else { return EngineClipboard::default() };
    let wk: Retained<objc2_web_kit::WKWebView> = view.webview().into_super();
    let mut off = EngineClipboard::default();
    // SAFETY: plain message sends on live objects on the main thread (the webview was just built there); every
    // private selector was found by `engine_clipboard_switches_present` first, and each feature object comes from
    // WebKit's own list. `configuration` returns a copy that shares the webview's live `preferences`.
    unsafe {
        let cfg: Retained<AnyObject> = msg_send![&*wk, configuration];
        let prefs: Retained<AnyObject> = msg_send![&*cfg, preferences];
        let feature_off = |key: &str| -> bool {
            let Some(feature) = webkit_feature(mtm, prefs_class, key) else { return false };
            let () = msg_send![&*prefs, _setEnabled: false, forFeature: &*feature];
            let on: bool = msg_send![&*prefs, _isEnabledForFeature: &*feature];
            !on
        };
        off.async_clipboard_api = present.async_clipboard_api && feature_off(ASYNC_CLIPBOARD_API_FEATURE);
        off.paste_requests = present.paste_requests && feature_off(PASTE_REQUESTS_FEATURE);
        if present.javascript_clipboard {
            let () = msg_send![&*prefs, _setJavaScriptCanAccessClipboard: false];
            let on: bool = msg_send![&*prefs, _javaScriptCanAccessClipboard];
            off.javascript_clipboard = !on;
        }
        if present.dom_paste {
            let () = msg_send![&*prefs, _setDOMPasteAllowed: false];
            let on: bool = msg_send![&*prefs, _domPasteAllowed];
            off.dom_paste = !on;
        }
    }
    off
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_picture_is_the_part_of_its_frame_that_is_on_screen() {
        // The whole frame.
        assert_eq!(shown_pixels((2000.0, 1000.0), [0.0, 0.0, 1.0, 1.0]), Some([0.0, 0.0, 2000.0, 1000.0]));
        // The top left 3/4 x 1/2 of a frame larger than the pane: Core Image counts rows from the bottom.
        assert_eq!(shown_pixels((2000.0, 1000.0), [0.0, 0.0, 0.75, 0.5]), Some([0.0, 500.0, 1500.0, 500.0]));
        // A layer may ask past the frame's edge (it repeats edge pixels there); the picture stops at the edge.
        assert_eq!(shown_pixels((2000.0, 1000.0), [-0.1, 0.0, 1.2, 1.0]), Some([0.0, 0.0, 2000.0, 1000.0]));
        // Nothing to read.
        assert_eq!(shown_pixels((0.0, 1000.0), [0.0, 0.0, 1.0, 1.0]), None);
        assert_eq!(shown_pixels((2000.0, 1000.0), [0.0, 0.0, 0.0, 1.0]), None);
        assert_eq!(shown_pixels((2000.0, 1000.0), [f64::NAN, 0.0, 1.0, 1.0]), None);
    }
    use objc2::AnyThread as _;

    #[test]
    fn thumbnail_size_is_in_pixels_without_shrinking_normal_screenshots() {
        use SnapFormat::{Jpeg, Png, Thumbnail};
        let page = (1280.0, 800.0);
        assert_eq!(snapshot_width(Thumbnail, page, 2.0), Some(100.0));
        assert_eq!(snapshot_width(Thumbnail, page, 1.0), Some(200.0));
        assert_eq!(snapshot_width(Thumbnail, (80.0, 80.0), 2.0), None);
        assert_eq!(snapshot_width(Thumbnail, (0.0, 800.0), 2.0), None);
        assert_eq!(snapshot_width(Png, page, 2.0), None);
        // The stand-in is the view's own pixels, so the default snapshot already is that: no width to ask for.
        assert_eq!(snapshot_width(Jpeg, page, 1.0), None);
        assert_eq!(snapshot_width(Jpeg, page, 2.0), None);
        assert_eq!(snapshot_width(Jpeg, page, 3.0), None);
        assert_eq!(snapshot_width(Jpeg, (0.0, 800.0), 2.0), None);
        assert_eq!(snapshot_width(Jpeg, (1280.0, f64::NAN), 2.0), None);
        assert_eq!(snapshot_width(Jpeg, page, 0.5), None);
    }

    #[test]
    fn the_stand_in_is_the_views_own_pixels_with_the_long_side_capped() {
        use SnapFormat::Jpeg;
        let near = |got: Option<f64>, want: f64| assert!(got.is_some_and(|g| (g - want).abs() < 1e-6), "{got:?} vs {want}");
        // 1x, 2x, 3x: a page that fits the cap is taken as it is (the default snapshot is the view's own pixels).
        assert_eq!(snapshot_width(Jpeg, (1500.0, 1000.0), 1.0), None);
        assert_eq!(snapshot_width(Jpeg, (1500.0, 1000.0), 2.0), None, "3000x2000 px is under the cap");
        // A 3x display: 4500x3000 px is over it, so ask WebKit for 4096 px wide = 4096/3 points.
        near(snapshot_width(Jpeg, (1500.0, 1000.0), 3.0), 4096.0 / 3.0);
        // A big 2x window: 2400 points wide is 4800 px; 4096 px / 2 = 2048 points.
        near(snapshot_width(Jpeg, (2400.0, 1500.0), 2.0), 2048.0);
        // Exactly the cap is not shrunk.
        assert_eq!(snapshot_width(Jpeg, (2048.0, 1000.0), 2.0), None);
        // The long side counts, not the width: a tall pane scales its width by 4096 / height.
        assert_eq!(snapshot_width(Jpeg, (1000.0, 2000.0), 2.0), None, "4000 px tall is under the cap");
        near(snapshot_width(Jpeg, (1000.0, 2400.0), 2.0), 1000.0 * 4096.0 / 2400.0 / 2.0);
        // PNG (capture) and the thumbnail keep their own rules, whatever the size.
        assert_eq!(snapshot_width(SnapFormat::Png, (2400.0, 1500.0), 3.0), None);
        near(snapshot_width(SnapFormat::Thumbnail, (2400.0, 1500.0), 3.0), 200.0 / 3.0);
    }

    /// `cargo test -p mini-desktop --lib stand_in_encode_cost -- --ignored --nocapture`
    #[test]
    #[ignore = "a timing, not a pass/fail"]
    fn stand_in_encode_cost() {
        use base64::Engine as _;
        for (w, h) in [(1500u16, 1000u16), (3000, 2000), (4096, 2731)] {
            let cg = snapshot_cg_image(&webkit_like_image(w, h)).unwrap();
            let mut ms = Vec::new();
            let mut len = 0;
            for _ in 0..7 {
                let t = std::time::Instant::now();
                let b64 = objc2::rc::autoreleasepool(|_| cg_base64(&cg, SnapFormat::Jpeg)).unwrap();
                ms.push(t.elapsed().as_secs_f64() * 1000.0);
                len = b64.len();
                assert_eq!(jpeg_dimensions(&b64), Some((u32::from(w), u32::from(h))));
            }
            ms.sort_by(f64::total_cmp);
            println!("{w}x{h} px @ {}: median {:.1} ms (min {:.1}, max {:.1}), {} KiB base64", crate::occlusion::JPEG_QUALITY, ms[3], ms[0], ms[6], len / 1024);
            // The same pixels at a higher quality, to see what a raise would cost.
            let rep: Retained<NSBitmapImageRep> = unsafe { msg_send![NSBitmapImageRep::alloc(), initWithCGImage: cg.0.as_ptr()] };
            for q in [0.9, 0.95] {
                let mut ms = Vec::new();
                for _ in 0..7 {
                    let t = std::time::Instant::now();
                    let n = objc2::rc::autoreleasepool(|_| {
                        let quality = objc2_foundation::NSNumber::new_f64(q);
                        let value: &AnyObject = &quality;
                        let key = unsafe { objc2_app_kit::NSImageCompressionFactor };
                        let props = NSDictionary::from_slices(&[key], &[value]);
                        let data = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &props) }.unwrap();
                        base64::engine::general_purpose::STANDARD.encode(data.to_vec()).len()
                    });
                    ms.push(t.elapsed().as_secs_f64() * 1000.0);
                    len = n;
                }
                ms.sort_by(f64::total_cmp);
                println!("{w}x{h} px @ {q}: median {:.1} ms, {} KiB base64", ms[3], len / 1024);
            }
        }
    }

    #[test]
    fn title_double_click_follows_the_user_default() {
        assert_eq!(title_double_click_from(Some("Minimize"), false), TitleDoubleClick::Minimize);
        assert_eq!(title_double_click_from(Some("Maximize"), true), TitleDoubleClick::Zoom);
        assert_eq!(title_double_click_from(Some("None"), true), TitleDoubleClick::Nothing);
        assert_eq!(title_double_click_from(None, true), TitleDoubleClick::Minimize);
        assert_eq!(title_double_click_from(None, false), TitleDoubleClick::Zoom);
    }

    #[test]
    fn launch_defaults_turn_spell_checking_on_and_the_autofill_heuristic_off() {
        let d = launch_defaults();
        assert!(d.contains(&("WebContinuousSpellCheckingEnabled", true)));
        assert!(d.contains(&("NSAutoFillHeuristicControllerEnabled", false)));
    }

    #[test]
    fn only_a_shadowed_window_gets_a_near_clear_backing() {
        assert_eq!(backing_alpha(true), 0.01);
        assert_eq!(backing_alpha(false), 0.0);
    }

    #[test]
    fn edit_menu_has_the_standard_items_and_no_appkit_managed_ones() {
        fn flat(entries: &[Entry], out: &mut Vec<(String, &'static str, &'static str, u8, isize)>) {
            for e in entries {
                match e {
                    Entry::Std { title, action, key, mods, tag } => out.push((title.to_string(), action, key, *mods, *tag)),
                    Entry::Sub { items, .. } => flat(items, out),
                    Entry::Separator => {}
                }
            }
        }
        let mut all = Vec::new();
        flat(&edit_menu_model(), &mut all);
        for title in ["Undo", "Redo", "Cut", "Copy", "Paste", "Paste and Match Style", "Delete", "Select All", "Find…", "Find Next", "Find Previous", "Use Selection for Find", "Smart Quotes", "Start Speaking", "Stop Speaking"] {
            assert!(all.iter().any(|e| e.0 == title), "missing {title}");
        }
        // AppKit adds these to the Edit menu itself.
        assert!(!all.iter().any(|e| e.0.contains("Emoji") || e.0.contains("Dictation")));
        assert!(all.iter().all(|e| e.1.ends_with(':')));
        let mut seen = std::collections::HashSet::new();
        for e in all.iter().filter(|e| !e.2.is_empty()) {
            assert!(seen.insert((e.2, e.3)), "duplicate shortcut for {}", e.0);
        }
        // Chords the shell binds itself (`shortcutsModel.ts`, `labKeys.ts`): the Edit menu must not claim them.
        for (key, mods) in [("f", MOD_CMD), ("g", MOD_CMD | MOD_SHIFT)] {
            assert!(!all.iter().any(|e| e.2 == key && e.3 == mods), "Edit menu claims a shell shortcut: {key}");
        }
        let find_tags: Vec<isize> = all.iter().filter(|e| e.1 == "performTextFinderAction:").map(|e| e.4).collect();
        assert_eq!(find_tags, [FIND_SHOW, FIND_NEXT, FIND_PREVIOUS, FIND_USE_SELECTION]);
        let paste_style = all.iter().find(|e| e.0 == "Paste and Match Style").unwrap();
        assert_eq!(paste_style.3, MOD_CMD | MOD_SHIFT | MOD_OPT);
        // The chords a page is shown first are the menu's own: same title, key, modifiers and first-responder action.
        for chord in crate::mackeys::EDIT_CHORDS {
            let mods = if chord.shift { MOD_CMD | MOD_SHIFT } else { MOD_CMD };
            let entry = all.iter().find(|e| e.0 == chord.title).unwrap_or_else(|| panic!("missing {chord:?}"));
            assert_eq!((entry.1, entry.2, entry.3), (edit_chord_action(chord.title), chord.key, mods), "{chord:?}");
        }
        let titles: Vec<&str> = all.iter().take(8).map(|e| e.0.as_str()).collect();
        assert_eq!(titles, ["Undo", "Redo", "Cut", "Copy", "Paste", "Paste and Match Style", "Delete", "Select All"]);
    }

    #[test]
    fn modifier_bits_map_to_appkit_flags() {
        assert_eq!(modifier_flags(0), NSEventModifierFlags::empty());
        assert_eq!(modifier_flags(MOD_CMD | MOD_CTRL), NSEventModifierFlags::Command | NSEventModifierFlags::Control);
    }

    #[test]
    fn dock_items_reuse_the_menu_bar_selectors() {
        let items: Vec<(&str, &std::ffi::CStr)> = DOCK_ITEMS.iter().map(|i| (i.title(), i.selector().name())).collect();
        assert_eq!(items, [("Show Main Window", c"miniShowMain:"), ("Global Command Palette…", c"miniPaletteGlobal:"), ("Settings…", c"miniSettings:")]);
        // Each selector is a real `MenuTarget` method, so a Dock item cannot point at nothing.
        let target = <MenuTarget as objc2::ClassType>::class();
        for dock_item in DOCK_ITEMS {
            assert!(target.responds_to(dock_item.selector()), "{dock_item:?}");
        }
    }

    #[test]
    fn the_dock_menu_method_is_added_once_and_never_replaces_one() {
        let builder = objc2::runtime::ClassBuilder::new(c"MiniDockMenuTestDelegate", objc2::class!(NSObject)).expect("a fresh class name");
        let cls = builder.register();
        let sel = sel!(applicationDockMenu:);
        assert!(!cls.responds_to(sel));
        assert_eq!(add_dock_menu_method(cls), DockMethod::Added);
        assert!(cls.responds_to(sel));
        assert_eq!(add_dock_menu_method(cls), DockMethod::AlreadyAnswers);
        // A subclass inherits the method, and that counts as answering too.
        let sub = objc2::runtime::ClassBuilder::new(c"MiniDockMenuTestSubDelegate", cls).expect("a fresh class name").register();
        assert_eq!(add_dock_menu_method(sub), DockMethod::AlreadyAnswers);

        // Calling it goes through the declared type encoding; no menu was built on this thread, so it answers nil.
        let delegate: Retained<AnyObject> = unsafe { msg_send![cls, new] };
        let none: Option<&AnyObject> = None;
        let menu: Option<Retained<NSMenu>> = unsafe { msg_send![&*delegate, applicationDockMenu: none] };
        assert!(menu.is_none());
    }

    #[test]
    fn app_menus_leave_command_s_to_the_sidebar() {
        assert!(parse_menu_shortcut("Mod+S").0.is_empty());
        assert!(parse_menu_shortcut("Cmd+s").0.is_empty());
        assert_eq!(parse_menu_shortcut("Cmd+Shift+s").0, "s");
    }

    extern "C-unwind" fn claims_the_key(_this: &AnyObject, _cmd: Sel, _event: *mut NSEvent) -> objc2::runtime::Bool {
        objc2::runtime::Bool::YES
    }

    extern "C-unwind" fn leaves_the_key(_this: &AnyObject, _cmd: Sel, _event: *mut NSEvent) -> objc2::runtime::Bool {
        objc2::runtime::Bool::NO
    }

    /// A key event as AppKit builds one for a press: `chars` is `charactersIgnoringModifiers`.
    fn key_event(kind: NSEventType, chars: &str, flags: usize) -> Retained<NSEvent> {
        let chars = NSString::from_str(chars);
        let event: Option<Retained<NSEvent>> = unsafe {
            msg_send![objc2::class!(NSEvent), keyEventWithType: kind.0, location: objc2_foundation::NSPoint::new(0.0, 0.0), modifierFlags: flags, timestamp: 0.0f64,
                windowNumber: 0isize, context: None::<&AnyObject>, characters: &*chars, charactersIgnoringModifiers: &*chars, isARepeat: objc2::runtime::Bool::NO, keyCode: 0u16]
        };
        event.expect("a key event")
    }

    /// The defect this guards: a child web view answered NO to every key equivalent, so Command-A went to Edit > Select
    /// All and selected the window's text before the page in the focused frame was shown the key.
    #[test]
    fn a_page_is_offered_the_edit_chords_before_the_menu_bar_and_no_others() {
        use crate::mackeys::{FLAG_COMMAND, FLAG_OPTION, FLAG_SHIFT};
        let sel = sel!(performKeyEquivalent:);
        // An engine class that shows the page every chord (and here "the page took it"), and a view class like wry's
        // that hands every chord to the menu bar instead.
        let mut engine = objc2::runtime::ClassBuilder::new(c"MiniKeyTestEngine", objc2::class!(NSObject)).expect("a fresh class name");
        unsafe { engine.add_method(sel, claims_the_key as extern "C-unwind" fn(_, _, _) -> _) };
        let engine = engine.register();
        let mut view = objc2::runtime::ClassBuilder::new(c"MiniKeyTestView", engine).expect("a fresh class name");
        unsafe { view.add_method(sel, leaves_the_key as extern "C-unwind" fn(_, _, _) -> _) };
        let view = view.register();

        let object: Retained<AnyObject> = unsafe { msg_send![view, new] };
        let offered = |kind: NSEventType, chars: &str, flags: usize| -> bool {
            let event = key_event(kind, chars, flags);
            let taken: objc2::runtime::Bool = unsafe { msg_send![&*object, performKeyEquivalent: &*event] };
            taken.as_bool()
        };
        // Before: the menu bar gets Command-A.
        assert!(!offered(NSEventType::KeyDown, "a", FLAG_COMMAND));

        assert_eq!(hook_key_equivalent(view, engine), KeyHook::Installed);
        for chord in crate::mackeys::EDIT_CHORDS {
            let flags = if chord.shift { FLAG_COMMAND | FLAG_SHIFT } else { FLAG_COMMAND };
            let chars = if chord.shift { chord.key.to_uppercase() } else { chord.key.to_string() };
            assert!(offered(NSEventType::KeyDown, &chars, flags), "{chord:?}");
        }
        // Caps Lock and the other device-dependent bits do not make it a different chord.
        assert!(offered(NSEventType::KeyDown, "A", FLAG_COMMAND | (1 << 16) | 0x100));
        // Mini's own commands stay with the menu bar, so a page cannot swallow them; so does a key release.
        for (chars, flags) in [("s", FLAG_COMMAND), ("w", FLAG_COMMAND), ("q", FLAG_COMMAND), ("k", FLAG_COMMAND), ("A", FLAG_COMMAND | FLAG_SHIFT), ("a", FLAG_COMMAND | FLAG_OPTION), ("a", 0)] {
            assert!(!offered(NSEventType::KeyDown, chars, flags), "{chars} {flags:#x}");
        }
        assert!(!offered(NSEventType::KeyUp, "a", FLAG_COMMAND));

        // Once is enough: a second web view of the class, or the engine's class itself, changes nothing.
        assert_eq!(hook_key_equivalent(view, engine), KeyHook::AlreadyPageFirst);
        assert_eq!(hook_key_equivalent(engine, engine), KeyHook::AlreadyPageFirst);
        assert!(offered(NSEventType::KeyDown, "a", FLAG_COMMAND));
    }

    static OWN_COMMANDS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    static PASSED_ON: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    static FAKE_WINDOW: std::sync::atomic::AtomicPtr<AnyObject> = std::sync::atomic::AtomicPtr::new(std::ptr::null_mut());
    static FAKE_FIRST: std::sync::atomic::AtomicPtr<AnyObject> = std::sync::atomic::AtomicPtr::new(std::ptr::null_mut());

    extern "C-unwind" fn swallows_the_command(_this: &AnyObject, _cmd: Sel, _command: Sel) {
        OWN_COMMANDS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }
    extern "C-unwind" fn records_the_command(_this: &AnyObject, _cmd: Sel, _command: Sel) {
        PASSED_ON.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }
    extern "C-unwind" fn fake_window(_this: &AnyObject, _cmd: Sel) -> *mut AnyObject {
        FAKE_WINDOW.load(std::sync::atomic::Ordering::SeqCst)
    }
    extern "C-unwind" fn fake_first_responder(_this: &AnyObject, _cmd: Sel) -> *mut AnyObject {
        FAKE_FIRST.load(std::sync::atomic::Ordering::SeqCst)
    }

    #[test]
    fn a_command_is_the_views_own_only_when_it_has_the_keyboard() {
        let (view, other) = (8usize as *const AnyObject, 16usize as *const AnyObject);
        assert!(command_is_own(view, view));
        assert!(command_is_own(view, std::ptr::null()));
        assert!(!command_is_own(view, other));
    }

    /// The defect this guards: with pages given the Edit chords first, the window's view swallowed the engine's "did
    /// anyone want this?" for a chord the page left alone, so Command-A, C, X, V and Z did nothing in a text field.
    #[test]
    fn a_command_from_a_view_inside_the_window_view_goes_on_along_the_chain() {
        use std::sync::atomic::Ordering::SeqCst;
        let sel = sel!(doCommandBySelector:);
        // A window view like tao's, which takes every command; a window that reports who has the keyboard; and the
        // responder after the view, standing in for the engine's sink at the end of the chain.
        let mut view = objc2::runtime::ClassBuilder::new(c"MiniCommandTestView", objc2::class!(NSView)).expect("a fresh class name");
        unsafe {
            view.add_method(sel, swallows_the_command as extern "C-unwind" fn(_, _, _));
            view.add_method(sel!(window), fake_window as extern "C-unwind" fn(_, _) -> _);
        }
        let view = view.register();
        let mut window = objc2::runtime::ClassBuilder::new(c"MiniCommandTestWindow", objc2::class!(NSObject)).expect("a fresh class name");
        unsafe { window.add_method(sel!(firstResponder), fake_first_responder as extern "C-unwind" fn(_, _) -> _) };
        let window = window.register();
        let mut next = objc2::runtime::ClassBuilder::new(c"MiniCommandTestNext", objc2::class!(NSResponder)).expect("a fresh class name");
        unsafe { next.add_method(sel, records_the_command as extern "C-unwind" fn(_, _, _)) };
        let next = next.register();

        let view_object: Retained<AnyObject> = unsafe { msg_send![view, new] };
        let window_object: Retained<AnyObject> = unsafe { msg_send![window, new] };
        let next_object: Retained<AnyObject> = unsafe { msg_send![next, new] };
        let page: Retained<AnyObject> = unsafe { msg_send![objc2::class!(NSObject), new] };
        let _: () = unsafe { msg_send![&*view_object, setNextResponder: &*next_object] };
        FAKE_WINDOW.store(Retained::as_ptr(&window_object).cast_mut(), SeqCst);
        let send = |first: &AnyObject| -> (usize, usize) {
            FAKE_FIRST.store(std::ptr::from_ref(first).cast_mut(), SeqCst);
            let (own, passed) = (OWN_COMMANDS.load(SeqCst), PASSED_ON.load(SeqCst));
            let _: () = unsafe { msg_send![&*view_object, doCommandBySelector: sel!(noop:)] };
            (OWN_COMMANDS.load(SeqCst) - own, PASSED_ON.load(SeqCst) - passed)
        };
        // Before: the view swallows a command that came up from the page.
        assert_eq!(send(&page), (1, 0));

        assert_eq!(hook_window_view_command(view), KeyHook::Installed);
        assert_eq!(send(&page), (0, 1));
        // Keys typed at the view itself are still its own.
        assert_eq!(send(&view_object), (1, 0));
        // Once is enough, and a class that only inherits the method is left alone.
        assert_eq!(hook_window_view_command(view), KeyHook::AlreadyPageFirst);
    }

    /// A 1×1 8-bit grey uncompressed TIFF (little-endian), as WebKit's image would hand over.
    fn tiny_tiff() -> Vec<u8> {
        let entries: [(u16, u16, u32); 8] = [(256, 3, 1), (257, 3, 1), (258, 3, 8), (259, 3, 1), (262, 3, 1), (273, 4, 110), (278, 3, 1), (279, 4, 1)];
        let mut b = b"II*\0".to_vec();
        b.extend_from_slice(&8u32.to_le_bytes());
        b.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        for (tag, kind, value) in entries {
            b.extend_from_slice(&tag.to_le_bytes());
            b.extend_from_slice(&kind.to_le_bytes());
            b.extend_from_slice(&1u32.to_le_bytes());
            b.extend_from_slice(&value.to_le_bytes());
        }
        b.extend_from_slice(&0u32.to_le_bytes());
        assert_eq!(b.len(), 110);
        b.push(0x80);
        b
    }

    #[test]
    fn a_snapshot_is_encoded_off_the_main_thread() {
        let tiff = tiny_tiff();
        let jpeg = std::thread::spawn(move || objc2::rc::autoreleasepool(|_| tiff_base64(&tiff, SnapFormat::Jpeg))).join().unwrap().unwrap();
        assert_eq!(jpeg_dimensions(&jpeg), Some((1, 1)));
        assert_eq!(
            std::thread::spawn(|| tiff_base64(b"not an image", SnapFormat::Jpeg)).join().unwrap(),
            Err("could not read the snapshot".to_string())
        );
    }

    /// `capture` hands the snapshot to `png_dimensions_b64`, so the snapshot it asks for has to be a PNG.
    #[test]
    fn a_capture_snapshot_is_a_png_the_capture_path_can_read() {
        let (tiff, again) = (tiny_tiff(), tiny_tiff());
        let png = std::thread::spawn(move || objc2::rc::autoreleasepool(|_| tiff_base64(&tiff, SnapFormat::Png))).join().unwrap().unwrap();
        assert_eq!(crate::automation::png_dimensions_b64(&png), Some((1, 1)));
        let jpeg = std::thread::spawn(move || objc2::rc::autoreleasepool(|_| tiff_base64(&again, SnapFormat::Jpeg))).join().unwrap().unwrap();
        assert_eq!(crate::automation::png_dimensions_b64(&jpeg), None);
    }

    /// A `w`×`h` 8-bit grey uncompressed TIFF with a gradient (every row and column differ).
    fn grey_tiff(w: u16, h: u16) -> Vec<u8> {
        let (w32, h32) = (u32::from(w), u32::from(h));
        let entries: [(u16, u16, u32); 8] =
            [(256, 3, w32), (257, 3, h32), (258, 3, 8), (259, 3, 1), (262, 3, 1), (273, 4, 110), (278, 3, h32), (279, 4, w32 * h32)];
        let mut b = b"II*\0".to_vec();
        b.extend_from_slice(&8u32.to_le_bytes());
        b.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        for (tag, kind, value) in entries {
            b.extend_from_slice(&tag.to_le_bytes());
            b.extend_from_slice(&kind.to_le_bytes());
            b.extend_from_slice(&1u32.to_le_bytes());
            b.extend_from_slice(&value.to_le_bytes());
        }
        b.extend_from_slice(&0u32.to_le_bytes());
        assert_eq!(b.len(), 110);
        b.extend((0..h32).flat_map(|y| (0..w32).map(move |x| ((x * 7 + y * 3) % 256) as u8)));
        b
    }

    /// What WebKit hands the snapshot handler: an image wrapping a `CGImage`, at 2× (its size in points is half its
    /// pixels).
    fn webkit_like_image(w: u16, h: u16) -> Retained<NSImage> {
        let data = objc2_foundation::NSData::with_bytes(&grey_tiff(w, h));
        let rep = NSBitmapImageRep::imageRepWithData(&data).unwrap();
        let cg: *mut CGImage = unsafe { msg_send![&*rep, CGImage] };
        assert!(!cg.is_null());
        let size = NSSize::new(f64::from(w) / 2.0, f64::from(h) / 2.0);
        unsafe { msg_send![NSImage::alloc(), initWithCGImage: cg, size: size] }
    }

    #[test]
    fn thumbnail_png_preserves_preview_dimensions_and_reduces_transfer() {
        // Compare the PNGs a 1280×800-point Retina viewport and its thumbnail send over IPC.
        let encode = |w, h, format| {
            let cg = snapshot_cg_image(&webkit_like_image(w, h)).unwrap();
            cg_base64(&cg, format).unwrap()
        };
        let full = encode(2560, 1600, SnapFormat::Png);
        let thumb = encode(200, 125, SnapFormat::Thumbnail);
        assert_eq!(crate::automation::png_dimensions_b64(&thumb), Some((200, 125)));
        assert!(thumb.len() < full.len());
        eprintln!("Synthetic gradient, base64 PNG bytes: full {}, thumbnail {}", full.len(), thumb.len());
    }

    #[test]
    fn a_snapshot_keeps_its_pixels_without_tiff_on_the_main_thread_and_encodes_the_same_size() {
        let (w, h) = (640u16, 400u16);
        let img = webkit_like_image(w, h);
        // The TIFF path, as before: the JPEG it makes.
        let tiff = img.TIFFRepresentation().unwrap().to_vec();
        let before = std::thread::spawn(move || objc2::rc::autoreleasepool(|_| tiff_base64(&tiff, SnapFormat::Jpeg))).join().unwrap().unwrap();
        // The new path: only a retained CGImage crosses to the encoding thread.
        let cg = snapshot_cg_image(&img).expect("a CGImage of the representation's pixel size");
        drop(img);
        let after = std::thread::spawn(move || objc2::rc::autoreleasepool(|_| cg_base64(&cg, SnapFormat::Jpeg))).join().unwrap().unwrap();
        let px = (u32::from(w), u32::from(h));
        assert_eq!(jpeg_dimensions(&before), Some(px));
        assert_eq!(jpeg_dimensions(&after), Some(px));
        let (pb, pa) = (decoded(&before), decoded(&after));
        assert_eq!(pa.0, pb.0, "same layout (width, height, bits per pixel)");
        assert!(pa.1 == pb.1, "the same pixels either way");
        assert_eq!(after, before, "and the same JPEG, resolution included");
    }

    fn bytes_of(b64: &str) -> Vec<u8> {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD.decode(b64).unwrap()
    }

    /// The pixel size in a JPEG's frame header (SOF0..SOF15 except DHT, JPG and DAC), or `None` if it is not a JPEG.
    fn jpeg_dimensions(b64: &str) -> Option<(u32, u32)> {
        let b = bytes_of(b64);
        if b.get(..2) != Some(&[0xFF, 0xD8]) {
            return None;
        }
        let mut at = 2;
        while at + 9 <= b.len() {
            if b[at] != 0xFF {
                return None;
            }
            let marker = b[at + 1];
            let len = u16::from_be_bytes([b[at + 2], b[at + 3]]) as usize;
            if (0xC0..=0xCF).contains(&marker) && ![0xC4, 0xC8, 0xCC].contains(&marker) {
                let h = u16::from_be_bytes([b[at + 5], b[at + 6]]);
                let w = u16::from_be_bytes([b[at + 7], b[at + 8]]);
                return Some((u32::from(w), u32::from(h)));
            }
            at += 2 + len;
        }
        None
    }

    /// A picture decoded by AppKit: (width, height, bits per pixel) and its rows, without row padding.
    fn decoded(b64: &str) -> ((isize, isize, isize), Vec<u8>) {
        let data = objc2_foundation::NSData::with_bytes(&bytes_of(b64));
        let rep = NSBitmapImageRep::imageRepWithData(&data).unwrap();
        let (w, h, bpp, row) = (rep.pixelsWide(), rep.pixelsHigh(), rep.bitsPerPixel(), rep.bytesPerRow() as usize);
        let used = (w * bpp / 8) as usize;
        let base = rep.bitmapData();
        assert!(!base.is_null());
        let rows = (0..h as usize).flat_map(|y| unsafe { std::slice::from_raw_parts(base.add(y * row), used) }.to_vec()).collect();
        ((w, h, bpp), rows)
    }

    #[test]
    fn an_image_without_a_representation_falls_back_to_tiff() {
        let empty: Retained<NSImage> = unsafe { msg_send![NSImage::alloc(), initWithSize: NSSize::new(10.0, 10.0)] };
        assert!(snapshot_cg_image(&empty).is_none());
    }

    /// Main-thread work per snapshot, before (TIFF + copy) and after (retain the CGImage), on a 1280×800 1× bitmap
    /// (a 2560×1600 Retina window at one pixel per point). `cargo test -p mini-desktop --lib -- --ignored --nocapture
    /// snapshot_main_thread_cost`.
    #[test]
    #[ignore]
    fn snapshot_main_thread_cost() {
        const N: u32 = 40;
        let images: Vec<_> = (0..2 * N).map(|_| webkit_like_image(1280, 800)).collect();
        let t = std::time::Instant::now();
        let mut bytes = 0;
        for img in &images[..N as usize] {
            bytes += img.TIFFRepresentation().unwrap().to_vec().len();
        }
        let tiff = t.elapsed() / N;
        let t = std::time::Instant::now();
        let mut kept = 0;
        for img in &images[N as usize..] {
            kept += usize::from(snapshot_cg_image(img).is_some());
        }
        let cg = t.elapsed() / N;
        assert_eq!(kept, N as usize);
        println!("main thread per snapshot: TIFF {tiff:?} ({} KiB copied), CGImage {cg:?}", bytes / N as usize / 1024);
    }
}
