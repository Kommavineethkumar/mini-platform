//! Chromium automation, pure part 2: the `input` op's arguments and the `Input.dispatch*` commands each
//! action becomes (CONTRACT § 3.1.1). Modifier bits are CDP's: Alt 1, Ctrl 2, Meta 4, Shift 8.

use super::autoplan::{err, parse_point, Point, Target, MAX_TEXT};
use mini_contract::MiniResult;
use serde_json::{json, Value};

/// One CDP command: method and params.
pub type Cmd = (&'static str, Value);

pub const ALT: u8 = 1;
pub const CTRL: u8 = 2;
pub const META: u8 = 4;
pub const SHIFT: u8 = 8;

fn bad(m: impl Into<String>) -> mini_contract::MiniError {
    err::bad_args(m)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Click,
    DblClick,
    RightClick,
    Hover,
    Focus,
    Type,
    Fill,
    Press,
    Select,
    Check,
    Uncheck,
    Scroll,
    Drag,
}

impl Action {
    pub fn parse(s: &str) -> MiniResult<Action> {
        Ok(match s {
            "click" => Action::Click,
            "dblclick" => Action::DblClick,
            "rightclick" => Action::RightClick,
            "hover" => Action::Hover,
            "focus" => Action::Focus,
            "type" => Action::Type,
            "fill" => Action::Fill,
            "press" => Action::Press,
            "select" => Action::Select,
            "check" => Action::Check,
            "uncheck" => Action::Uncheck,
            "scroll" => Action::Scroll,
            "drag" => Action::Drag,
            _ => return Err(bad("action is click, dblclick, rightclick, hover, focus, type, fill, press, select, check, uncheck, scroll or drag.")),
        })
    }
    pub fn name(self) -> &'static str {
        match self {
            Action::Click => "click",
            Action::DblClick => "dblclick",
            Action::RightClick => "rightclick",
            Action::Hover => "hover",
            Action::Focus => "focus",
            Action::Type => "type",
            Action::Fill => "fill",
            Action::Press => "press",
            Action::Select => "select",
            Action::Check => "check",
            Action::Uncheck => "uncheck",
            Action::Scroll => "scroll",
            Action::Drag => "drag",
        }
    }
    pub fn as_str(self) -> &'static str {
        self.name()
    }
    /// Sent as native events; the rest are value changes done by the page script (`trusted: false`).
    pub fn is_native(self) -> bool {
        !matches!(self, Action::Fill | Action::Select | Action::Check | Action::Uncheck | Action::Focus)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct InputArgs {
    pub action: Action,
    pub target: Option<Target>,
    pub text: Option<String>,
    pub key: Option<String>,
    pub values: Vec<String>,
    pub delta: Option<Point>,
    pub to: Option<Target>,
    pub modifiers: u8,
    pub clear: Option<bool>,
}

fn mod_bit(name: &str) -> Option<u8> {
    match name {
        "Shift" => Some(SHIFT),
        "Control" => Some(CTRL),
        "Alt" => Some(ALT),
        "Meta" => Some(META),
        _ => None,
    }
}

impl InputArgs {
    pub fn parse(a: &Value) -> MiniResult<InputArgs> {
        let action = Action::parse(a.get("action").and_then(Value::as_str).ok_or_else(|| bad("action is required."))?)?;
        let target = Target::parse(a, "the target")?;
        let text = match a.get("text") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) if s.chars().count() <= MAX_TEXT => Some(s.clone()),
            Some(Value::String(_)) => return Err(bad("text is too long.")),
            Some(_) => return Err(bad("text must be a string.")),
        };
        let key = match a.get("key") {
            None | Some(Value::Null) => None,
            Some(Value::String(k)) if !k.is_empty() && k.chars().count() <= 64 && !k.chars().any(|c| c.is_control()) => Some(k.clone()),
            Some(_) => return Err(bad("key is not valid.")),
        };
        let mut values = Vec::new();
        match a.get("values") {
            None | Some(Value::Null) => {}
            Some(Value::Array(l)) if l.len() <= 200 => {
                for v in l {
                    values.push(v.as_str().ok_or_else(|| bad("values must be a list of strings."))?.chars().take(500).collect());
                }
            }
            Some(_) => return Err(bad("values must be a list of at most 200 strings.")),
        }
        let delta = match a.get("delta") {
            None | Some(Value::Null) => None,
            Some(d) => Some(parse_point(d, "delta")?),
        };
        let to = match a.get("to") {
            None | Some(Value::Null) => None,
            Some(t) if t.is_object() => Some(Target::parse(t, "to")?.ok_or_else(|| bad("to needs a ref or a point."))?),
            Some(_) => return Err(bad("to must be an object with a ref or a point.")),
        };
        let mut modifiers = 0u8;
        match a.get("modifiers") {
            None | Some(Value::Null) => {}
            Some(Value::Array(l)) => {
                for m in l {
                    modifiers |= m.as_str().and_then(mod_bit).ok_or_else(|| bad("A modifier is Shift, Control, Alt or Meta."))?;
                }
            }
            Some(_) => return Err(bad("modifiers must be a list of strings.")),
        }
        let clear = match a.get("clear") {
            None | Some(Value::Null) => None,
            Some(Value::Bool(b)) => Some(*b),
            Some(_) => return Err(bad("clear must be true or false.")),
        };
        let me = InputArgs { action, target, text, key, values, delta, to, modifiers, clear };
        me.validate()?;
        Ok(me)
    }

    fn validate(&self) -> MiniResult<()> {
        let n = self.action.name();
        let ref_only = matches!(self.target, Some(Target::Ref(_)));
        match self.action {
            Action::Click | Action::DblClick | Action::RightClick | Action::Hover if self.target.is_none() => Err(bad(format!("{n} needs a ref or a point."))),
            Action::Focus | Action::Check | Action::Uncheck | Action::Select | Action::Fill if !ref_only => Err(bad(format!("{n} needs a ref."))),
            Action::Fill if self.text.is_none() => Err(bad("fill needs text (it may be empty to clear the field).")),
            Action::Select if self.values.is_empty() => Err(bad("select needs values.")),
            Action::Type if self.text.is_none() => Err(bad("type needs text.")),
            Action::Press => match &self.key {
                None => Err(bad("press needs a key such as \"Enter\" or \"Control+a\".")),
                Some(k) => parse_chord(k).map(|_| ()),
            },
            Action::Scroll if self.delta.is_none() => Err(bad("scroll needs delta {x, y}.")),
            Action::Drag if self.target.is_none() => Err(bad("drag needs a ref or a point to drag from.")),
            Action::Drag if self.to.is_none() => Err(bad("drag needs `to`: {ref} or {point}.")),
            _ => Ok(()),
        }
    }

    /// The `args` of `__miniAutomation.scriptInput` (the untrusted path).
    pub fn script_args(&self) -> Value {
        fn put(t: &Target, o: &mut serde_json::Map<String, Value>) {
            match t {
                Target::Ref(r) => {
                    o.insert("ref".into(), json!(r));
                }
                Target::Point(p) => {
                    o.insert("point".into(), json!({ "x": p.x, "y": p.y }));
                }
            }
        }
        let mut o = serde_json::Map::new();
        if let Some(t) = &self.target {
            put(t, &mut o);
        }
        if let Some(t) = &self.text {
            o.insert("text".into(), json!(t));
        }
        if let Some(k) = &self.key {
            o.insert("key".into(), json!(k));
        }
        if !self.values.is_empty() {
            o.insert("values".into(), json!(self.values));
        }
        if let Some(d) = self.delta {
            o.insert("delta".into(), json!({ "x": d.x, "y": d.y }));
        }
        if let Some(t) = &self.to {
            let mut to = serde_json::Map::new();
            put(t, &mut to);
            o.insert("to".into(), Value::Object(to));
        }
        if let Some(c) = self.clear {
            o.insert("clear".into(), json!(c));
        }
        let names: Vec<&str> = [(SHIFT, "Shift"), (CTRL, "Control"), (ALT, "Alt"), (META, "Meta")].iter().filter(|(b, _)| self.modifiers & b != 0).map(|(_, n)| *n).collect();
        if !names.is_empty() {
            o.insert("modifiers".into(), json!(names));
        }
        Value::Object(o)
    }
}

// ------------------------------------------------------------------------------------------------ keys

#[derive(Debug, Clone, PartialEq)]
pub struct Key {
    pub key: String,
    pub code: String,
    pub text: Option<String>,
    pub vk: u32,
}

impl Key {
    pub fn is_modifier(&self) -> bool {
        matches!(self.key.as_str(), "Shift" | "Control" | "Alt" | "Meta")
    }
}

const NAMED: &[(&str, &str, u32, Option<&str>)] = &[
    ("Enter", "Enter", 13, Some("\r")),
    ("Tab", "Tab", 9, None),
    ("Escape", "Escape", 27, None),
    ("Backspace", "Backspace", 8, None),
    ("Delete", "Delete", 46, None),
    ("Insert", "Insert", 45, None),
    ("ArrowUp", "ArrowUp", 38, None),
    ("ArrowDown", "ArrowDown", 40, None),
    ("ArrowLeft", "ArrowLeft", 37, None),
    ("ArrowRight", "ArrowRight", 39, None),
    ("Home", "Home", 36, None),
    ("End", "End", 35, None),
    ("PageUp", "PageUp", 33, None),
    ("PageDown", "PageDown", 34, None),
    (" ", "Space", 32, Some(" ")),
    ("F1", "F1", 112, None),
    ("F2", "F2", 113, None),
    ("F3", "F3", 114, None),
    ("F4", "F4", 115, None),
    ("F5", "F5", 116, None),
    ("F6", "F6", 117, None),
    ("F7", "F7", 118, None),
    ("F8", "F8", 119, None),
    ("F9", "F9", 120, None),
    ("F10", "F10", 121, None),
    ("F11", "F11", 122, None),
    ("F12", "F12", 123, None),
];

pub fn canonical(name: &str) -> Option<&'static str> {
    Some(match name.to_ascii_lowercase().as_str() {
        "ctrl" | "control" => "Control",
        "cmd" | "command" | "meta" | "super" | "win" => "Meta",
        "option" | "alt" => "Alt",
        "shift" => "Shift",
        "esc" | "escape" => "Escape",
        "return" | "enter" => "Enter",
        "del" | "delete" => "Delete",
        "backspace" => "Backspace",
        "tab" => "Tab",
        "space" | "spacebar" => " ",
        "up" | "arrowup" => "ArrowUp",
        "down" | "arrowdown" => "ArrowDown",
        "left" | "arrowleft" => "ArrowLeft",
        "right" | "arrowright" => "ArrowRight",
        "home" => "Home",
        "end" => "End",
        "pageup" => "PageUp",
        "pagedown" => "PageDown",
        "insert" => "Insert",
        _ => return None,
    })
}

pub fn named(name: &str, mods: u8) -> Option<Key> {
    let (key, code, vk, text) = NAMED.iter().find(|n| n.0 == name)?;
    let text = if mods & (CTRL | ALT | META) != 0 { None } else { text.map(String::from) };
    Some(Key { key: key.to_string(), code: code.to_string(), text, vk: *vk })
}

pub fn modifier_key(bit: u8) -> Key {
    let (key, code, vk) = match bit {
        SHIFT => ("Shift", "ShiftLeft", 16),
        CTRL => ("Control", "ControlLeft", 17),
        ALT => ("Alt", "AltLeft", 18),
        _ => ("Meta", "MetaLeft", 91),
    };
    Key { key: key.into(), code: code.into(), text: None, vk }
}

/// (code, virtual key) of a printable ASCII character on a US layout.
fn char_key(c: char) -> (String, u32) {
    if c.is_ascii_alphabetic() {
        return (format!("Key{}", c.to_ascii_uppercase()), c.to_ascii_uppercase() as u32);
    }
    if c.is_ascii_digit() {
        return (format!("Digit{c}"), c as u32);
    }
    let (code, vk) = match c {
        ' ' => ("Space", 32),
        '-' | '_' => ("Minus", 189),
        '=' | '+' => ("Equal", 187),
        '[' | '{' => ("BracketLeft", 219),
        ']' | '}' => ("BracketRight", 221),
        '\\' | '|' => ("Backslash", 220),
        ';' | ':' => ("Semicolon", 186),
        '\'' | '"' => ("Quote", 222),
        ',' | '<' => ("Comma", 188),
        '.' | '>' => ("Period", 190),
        '/' | '?' => ("Slash", 191),
        '`' | '~' => ("Backquote", 192),
        '!' => ("Digit1", 49),
        '@' => ("Digit2", 50),
        '#' => ("Digit3", 51),
        '$' => ("Digit4", 52),
        '%' => ("Digit5", 53),
        '^' => ("Digit6", 54),
        '&' => ("Digit7", 55),
        '*' => ("Digit8", 56),
        '(' => ("Digit9", 57),
        ')' => ("Digit0", 48),
        _ => ("", 0),
    };
    (code.to_string(), vk)
}

/// Whether typing `c` needs Shift on a US layout.
pub fn needs_shift(c: char) -> bool {
    c.is_ascii_uppercase() || "~!@#$%^&*()_+{}|:\"<>?".contains(c)
}

pub fn key_for_char(c: char, mods: u8) -> Key {
    if c == '\n' || c == '\r' {
        return named("Enter", mods).expect("Enter");
    }
    if c == '\t' {
        return named("Tab", mods).expect("Tab");
    }
    let (code, vk) = char_key(c);
    let text = if mods & (CTRL | ALT | META) != 0 { None } else { Some(c.to_string()) };
    Key { key: c.to_string(), code, text, vk }
}

/// `"Control+a"` → (modifier bits, key). Names are case-insensitive aliases.
pub fn parse_chord(s: &str) -> MiniResult<(u8, Key)> {
    if s == "+" {
        return Ok((0, key_for_char('+', 0)));
    }
    let mut parts: Vec<&str> = s.split('+').collect();
    let mut last = parts.pop().unwrap_or_default();
    if last.is_empty() && !parts.is_empty() {
        last = "+";
        parts.pop();
    }
    let mut mods = 0u8;
    for p in &parts {
        let bit = canonical(p).and_then(mod_bit).ok_or_else(|| bad(format!("Unknown modifier \"{}\". Use Control, Shift, Alt or Meta.", p.chars().take(20).collect::<String>())))?;
        mods |= bit;
    }
    if let Some(name) = canonical(last) {
        if let Some(bit) = mod_bit(name) {
            return Ok((mods, modifier_key(bit)));
        }
        return named(name, mods).map(|k| (mods, k)).ok_or_else(|| bad(format!("Unknown key \"{}\".", last.chars().take(20).collect::<String>())));
    }
    let mut it = last.chars();
    match (it.next(), it.next()) {
        (Some(c), None) => {
            if c.is_uppercase() {
                mods |= SHIFT;
            }
            Ok((mods, key_for_char(c, mods)))
        }
        _ => named(last, mods).map(|k| (mods, k)).ok_or_else(|| bad(format!("Unknown key \"{}\".", last.chars().take(20).collect::<String>()))),
    }
}

/// The editing command a shortcut triggers (headless Chromium needs it named on Linux and Windows too).
fn edit_command(key: &str, mods: u8, mac: bool) -> Option<&'static str> {
    let cmd = if mac { mods & META != 0 } else { mods & CTRL != 0 };
    if !cmd || mods & ALT != 0 {
        return None;
    }
    match (key.to_ascii_lowercase().as_str(), mods & SHIFT != 0) {
        ("a", false) => Some("selectAll"),
        ("c", false) => Some("copy"),
        ("x", false) => Some("cut"),
        ("v", false) => Some("paste"),
        ("z", false) => Some("undo"),
        ("z", true) | ("y", false) => Some("redo"),
        _ => None,
    }
}

pub fn key_cmd(down: bool, k: &Key, mods: u8, mac: bool) -> Cmd {
    let ty = if !down {
        "keyUp"
    } else if k.text.is_some() {
        "keyDown"
    } else {
        "rawKeyDown"
    };
    let mut p = json!({ "type": ty, "modifiers": mods, "key": k.key, "code": k.code, "windowsVirtualKeyCode": k.vk, "nativeVirtualKeyCode": k.vk });
    if down {
        if let Some(t) = &k.text {
            p["text"] = json!(t);
            p["unmodifiedText"] = json!(t);
        }
        if let Some(c) = edit_command(&k.key, mods, mac) {
            p["commands"] = json!([c]);
        }
    }
    ("Input.dispatchKeyEvent", p)
}

/// A chord: modifiers down, key down and up, modifiers up.
pub fn chord_cmds(chord: &str, base: u8, mac: bool) -> MiniResult<Vec<Cmd>> {
    let (cm, key) = parse_chord(chord)?;
    let mods = base | cm;
    let held: Vec<u8> = [SHIFT, CTRL, ALT, META].into_iter().filter(|b| mods & b != 0 && modifier_key(*b).key != key.key).collect();
    let mut out = Vec::new();
    let mut so_far = 0u8;
    for b in &held {
        so_far |= b;
        out.push(key_cmd(true, &modifier_key(*b), so_far, mac));
    }
    out.push(key_cmd(true, &key, mods, mac));
    out.push(key_cmd(false, &key, mods, mac));
    let mut rest = mods;
    for b in held.iter().rev() {
        rest &= !b;
        out.push(key_cmd(false, &modifier_key(*b), rest, mac));
    }
    Ok(out)
}

/// Typed text: a key down and up per ASCII character, `Input.insertText` for anything else.
pub fn type_cmds(text: &str, base: u8, mac: bool) -> Vec<Cmd> {
    let mut out = Vec::new();
    for c in text.chars() {
        let known = c == '\n' || c == '\r' || c == '\t' || (c.is_ascii() && !c.is_ascii_control());
        if !known {
            out.push(("Input.insertText", json!({ "text": c.to_string() })));
            continue;
        }
        let mut m = base;
        if needs_shift(c) {
            m |= SHIFT;
        }
        let k = key_for_char(c, m);
        out.push(key_cmd(true, &k, m, mac));
        out.push(key_cmd(false, &k, m, mac));
    }
    out
}

// ---------------------------------------------------------------------------------------------- mouse

fn mouse(ty: &str, p: Point, button: &str, buttons: u8, count: u32, mods: u8) -> Cmd {
    ("Input.dispatchMouseEvent", json!({ "type": ty, "x": p.x, "y": p.y, "button": button, "buttons": buttons, "clickCount": count, "modifiers": mods }))
}

/// Move, press, release (twice for a double click).
pub fn click_cmds(p: Point, button: &str, double: bool, mods: u8) -> Vec<Cmd> {
    let held = match button {
        "right" => 2,
        "middle" => 4,
        _ => 1,
    };
    let mut out = vec![mouse("mouseMoved", p, "none", 0, 0, mods)];
    for n in 1..=(if double { 2 } else { 1 }) {
        out.push(mouse("mousePressed", p, button, held, n, mods));
        out.push(mouse("mouseReleased", p, button, 0, n, mods));
    }
    out
}

pub fn hover_cmds(p: Point, mods: u8) -> Vec<Cmd> {
    vec![mouse("mouseMoved", Point { x: p.x - 1.0, y: p.y - 1.0 }, "none", 0, 0, mods), mouse("mouseMoved", p, "none", 0, 0, mods)]
}

pub fn scroll_cmds(at: Point, d: Point, mods: u8) -> Vec<Cmd> {
    vec![
        mouse("mouseMoved", at, "none", 0, 0, mods),
        ("Input.dispatchMouseEvent", json!({ "type": "mouseWheel", "x": at.x, "y": at.y, "deltaX": d.x, "deltaY": d.y, "modifiers": mods })),
    ]
}

pub fn drag_cmds(from: Point, to: Point, mods: u8) -> Vec<Cmd> {
    let mut out = vec![mouse("mouseMoved", from, "none", 0, 0, mods), mouse("mousePressed", from, "left", 1, 1, mods)];
    const STEPS: u32 = 8;
    for i in 1..=STEPS {
        let t = i as f64 / STEPS as f64;
        out.push(mouse("mouseMoved", Point { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }, "left", 1, 0, mods));
    }
    out.push(mouse("mouseReleased", to, "left", 0, 1, mods));
    out
}

pub fn select_all_cmds(mac: bool) -> Vec<Cmd> {
    chord_cmds(if mac { "Meta+a" } else { "Control+a" }, 0, mac).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn types(c: &[Cmd]) -> Vec<String> {
        c.iter().map(|(_, p)| p["type"].as_str().unwrap_or("").to_string()).collect()
    }

    #[test]
    fn input_args_validate_each_action() {
        let a = InputArgs::parse(&json!({ "action": "click", "ref": "abcde-1", "modifiers": ["Shift", "Alt"] })).unwrap();
        assert_eq!((a.action, a.modifiers), (Action::Click, SHIFT | ALT));
        for bad in [
            json!({ "action": "click" }),
            json!({ "action": "fill", "point": { "x": 1, "y": 1 }, "text": "a" }),
            json!({ "action": "fill", "ref": "abcde-1" }),
            json!({ "action": "select", "ref": "abcde-1" }),
            json!({ "action": "type" }),
            json!({ "action": "press", "key": "Hyper+q" }),
            json!({ "action": "scroll" }),
            json!({ "action": "drag", "ref": "abcde-1" }),
            json!({ "action": "dance" }),
            json!({ "action": "click", "ref": "abcde-1", "modifiers": ["Super"] }),
        ] {
            assert_eq!(err::contract_code(&InputArgs::parse(&bad).unwrap_err()), "bad_args", "{bad}");
        }
        assert!(InputArgs::parse(&json!({ "action": "type", "text": "hi" })).is_ok());
        assert!(InputArgs::parse(&json!({ "action": "drag", "ref": "abcde-1", "to": { "point": { "x": 3, "y": 4 } } })).is_ok());
        let s = InputArgs::parse(&json!({ "action": "fill", "ref": "abcde-1", "text": "x", "clear": false })).unwrap().script_args();
        assert_eq!((s["ref"].as_str(), s["text"].as_str(), s["clear"].as_bool()), (Some("abcde-1"), Some("x"), Some(false)));
        assert!(!Action::Fill.is_native() && Action::Click.is_native() && Action::Type.is_native());
    }

    #[test]
    fn chords_parse() {
        let (m, k) = parse_chord("Control+a").unwrap();
        assert_eq!((m, k.key.as_str(), k.vk), (CTRL, "a", 65));
        assert_eq!(k.text.as_deref(), None);
        let (m, k) = parse_chord("ctrl+shift+Z").unwrap();
        assert_eq!((m, k.key.as_str()), (CTRL | SHIFT, "Z"));
        let (_, k) = parse_chord("Enter").unwrap();
        assert_eq!((k.text.as_deref(), k.vk), (Some("\r"), 13));
        let (m, k) = parse_chord("Control++").unwrap();
        assert_eq!((m, k.key.as_str()), (CTRL, "+"));
        assert_eq!(parse_chord("A").unwrap().0, SHIFT);
        assert_eq!(parse_chord("Shift").unwrap().1.key, "Shift");
        assert!(parse_chord("Hyper+a").is_err());
        assert!(parse_chord("Foo").is_err());
        assert_eq!(parse_chord("F5").unwrap().1.vk, 116);
    }

    #[test]
    fn chords_press_modifiers_around_the_key() {
        let c = chord_cmds("Control+a", 0, false).unwrap();
        assert_eq!(types(&c), ["rawKeyDown", "rawKeyDown", "keyUp", "keyUp"]);
        assert_eq!(c[1].1["commands"], json!(["selectAll"]));
        assert_eq!(c[1].1["modifiers"], CTRL);
        assert_eq!(c[3].1["modifiers"], 0);
        // On a Mac the command key does it.
        assert!(chord_cmds("Control+a", 0, true).unwrap()[1].1.get("commands").is_none());
        assert_eq!(chord_cmds("Meta+a", 0, true).unwrap()[1].1["commands"], json!(["selectAll"]));
        // Enter types a carriage return.
        let e = chord_cmds("Enter", 0, false).unwrap();
        assert_eq!((e[0].1["type"].as_str(), e[0].1["text"].as_str()), (Some("keyDown"), Some("\r")));
        // A bare modifier is a key of its own.
        assert_eq!(chord_cmds("Shift", 0, false).unwrap().len(), 2);
    }

    #[test]
    fn typing_sends_keys_and_inserts_the_rest() {
        let c = type_cmds("Hi!", 0, false);
        assert_eq!(c.len(), 6);
        assert_eq!(c[0].1["text"], "H");
        assert_eq!(c[0].1["modifiers"], SHIFT);
        assert_eq!(c[2].1["modifiers"], 0);
        assert_eq!(c[4].1["code"], "Digit1");
        let c = type_cmds("é\n", 0, false);
        assert_eq!(c[0], ("Input.insertText", json!({ "text": "é" })));
        assert_eq!(c[1].1["key"], "Enter");
        assert_eq!(c[1].1["text"], "\r");
    }

    #[test]
    fn mouse_gestures() {
        let p = Point { x: 10.0, y: 20.0 };
        let c = click_cmds(p, "left", false, 0);
        assert_eq!(types(&c), ["mouseMoved", "mousePressed", "mouseReleased"]);
        assert_eq!((c[1].1["clickCount"].as_u64(), c[1].1["buttons"].as_u64()), (Some(1), Some(1)));
        let c = click_cmds(p, "right", true, CTRL);
        assert_eq!(c.len(), 5);
        assert_eq!((c[3].1["clickCount"].as_u64(), c[3].1["button"].as_str(), c[3].1["modifiers"].as_u64()), (Some(2), Some("right"), Some(2)));
        let c = scroll_cmds(p, Point { x: 0.0, y: 300.0 }, 0);
        assert_eq!((c[1].1["type"].as_str(), c[1].1["deltaY"].as_f64()), (Some("mouseWheel"), Some(300.0)));
        let c = drag_cmds(p, Point { x: 110.0, y: 20.0 }, 0);
        assert_eq!(c.len(), 11);
        assert_eq!(c[2].1["x"], 22.5);
        assert_eq!(c.last().unwrap().1["type"], "mouseReleased");
        assert_eq!(hover_cmds(p, 0).len(), 2);
    }
}
