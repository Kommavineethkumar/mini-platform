//! Direct conversion between `serde_json::Value` and QuickJS values, without a JSON string in between.
//!
//! [`js_to_json`] answers what `serde_json::from_str(JSON.stringify(value))` answers. Plain objects and arrays are
//! walked here (`toJSON`, getters, skipped `undefined`/function/symbol properties, `null` for those in arrays and for
//! non-finite numbers). Everything else that is an object (a `Date`, a `Proxy`, a boxed primitive, a `Map`, a
//! function, ...) and every `BigInt` goes through QuickJS's own `JSON.stringify` for that subtree, and anything
//! unusual (a cycle, more than 127 levels) hands the whole value to it, so the errors are QuickJS's own too.
//!
//! One difference: half of a surrogate pair (text cut in the middle of an emoji) reads as U+FFFD, as
//! `String.prototype.toWellFormed` writes it. serde refuses such text, and with it the whole answer around it.

use rquickjs::function::This;
use rquickjs::object::{Filter, Property};
use rquickjs::{qjs, Array, Atom, Ctx, FromJs, Function, Object, Type, Value as JsValue};
use serde_json::{Map, Number, Value};
use std::sync::OnceLock;

/// `serde_json` refuses to parse the 128th nested container; a value is at most this deep.
const MAX_DEPTH: usize = 127;
/// Deeper host values than this are refused on the way in (the native stack is finite).
const MAX_INPUT_DEPTH: usize = 512;
/// What one converted node costs against the size limit, about what it keeps of the JS heap.
const NODE_COST: usize = 16;
/// How many of an object's names are remembered for the next object of a list.
const REMEMBERED_NAMES: usize = 32;
const SAFE_INTEGER: f64 = 9_007_199_254_740_992.0;

pub(crate) enum ConvertError {
    /// A JavaScript exception (a throwing `toJSON` or getter, a cycle, a `BigInt`): `ctx.catch()` has it.
    Js(rquickjs::Error),
    /// `JSON.stringify` wrote text `serde_json` refuses (nesting deeper than 127).
    Invalid(String),
    /// The value is larger than the limit.
    TooLarge,
}

impl From<rquickjs::Error> for ConvertError {
    fn from(e: rquickjs::Error) -> Self {
        ConvertError::Js(e)
    }
}

/// The text of a JS string, U+FFFD for each half of a surrogate pair. Text that is whole (nearly all of it) is
/// read once and checked once, as rquickjs does; only text that is not is read again.
pub(crate) fn text(s: &rquickjs::String<'_>) -> rquickjs::Result<String> {
    match s.to_string() {
        Err(rquickjs::Error::Utf8(_)) => {
            Ok(String::from_utf8(utf8_bytes(s)?).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()))
        }
        read => read,
    }
}

/// A text argument of a bridge function, read by [`text`]: rquickjs's own `String` throws on half a surrogate pair.
pub(crate) struct Text(pub String);

impl<'js> FromJs<'js> for Text {
    fn from_js(_: &Ctx<'js>, v: JsValue<'js>) -> rquickjs::Result<Self> {
        text(&rquickjs::String::from_value(v)?).map(Text)
    }
}

/// The UTF-8 of a JS string, U+FFFD for each lone surrogate (what `TextEncoder.encode` answers).
pub(crate) fn utf8_bytes(text: &rquickjs::String<'_>) -> rquickjs::Result<Vec<u8>> {
    let ctx = text.ctx().as_raw().as_ptr();
    let mut len = std::mem::MaybeUninit::uninit();
    // SAFETY: `text` is a live string of `ctx`; the C string is copied and freed before anything else runs.
    let mut bytes = unsafe {
        let ptr = qjs::JS_ToCStringLen(ctx, len.as_mut_ptr(), text.as_raw());
        if ptr.is_null() {
            return Err(rquickjs::Error::Exception);
        }
        let bytes = std::slice::from_raw_parts(ptr.cast::<u8>(), len.assume_init()).to_vec();
        qjs::JS_FreeCString(ctx, ptr);
        bytes
    };
    // QuickJS writes a lone surrogate as the three bytes ED A0..BF xx, which UTF-8 never contains otherwise.
    let mut i = 0;
    while i + 2 < bytes.len() {
        if bytes[i] == 0xED && bytes[i + 1] >= 0xA0 {
            bytes[i..i + 3].copy_from_slice(&[0xEF, 0xBF, 0xBD]);
            i += 3;
        } else {
            i += 1;
        }
    }
    Ok(bytes)
}

/// What `v` is as JSON through QuickJS's own `JSON.stringify`, for a worker's error: `None` when it cannot be said.
pub(crate) fn stringified<'js>(ctx: &Ctx<'js>, v: JsValue<'js>) -> Option<String> {
    let text = ctx.json_stringify(v).ok().flatten()?.to_string().ok()?;
    Some(mend_escapes(&text).unwrap_or(text))
}

/// `text` as JSON, which QuickJS's `JSON.stringify` wrote.
fn parse(text: &str) -> serde_json::Result<Value> {
    serde_json::from_str(text).or_else(|e| match mend_escapes(text) {
        Some(whole) => serde_json::from_str(&whole),
        None => Err(e),
    })
}

/// JSON text with U+FFFD in place of every escape that is half of a surrogate pair (`JSON.stringify` writes one as
/// `\ud83d`, and serde refuses it). `None` when there is no such escape.
fn mend_escapes(text: &str) -> Option<String> {
    let unit = |at: usize| {
        let hex = text.get(at..at + 6)?.strip_prefix("\\u")?;
        u16::from_str_radix(hex, 16).ok()
    };
    let mut out = String::new();
    let (mut copied, mut at) = (0, 0);
    while let Some(next) = text[at..].find('\\') {
        at += next;
        at += match unit(at) {
            Some(0xD800..=0xDBFF) if matches!(unit(at + 6), Some(0xDC00..=0xDFFF)) => 12,
            Some(0xD800..=0xDFFF) => {
                out.push_str(&text[copied..at]);
                out.push(char::REPLACEMENT_CHARACTER);
                copied = at + 6;
                6
            }
            // The backslash and the ASCII character it escapes.
            _ => 2,
        };
    }
    (copied > 0).then(|| out + &text[copied..])
}

pub(crate) fn data<'js>(v: JsValue<'js>) -> Property<JsValue<'js>> {
    Property::from(v).writable().enumerable().configurable()
}

/// What `JSON.parse(serde_json::to_string(v))` builds. Own data properties are defined, never assigned, so a
/// `__proto__` key or a setter the worker put on a prototype cannot run.
pub(crate) fn json_to_js<'js>(ctx: &Ctx<'js>, v: &Value) -> rquickjs::Result<JsValue<'js>> {
    to_js(ctx, v, 0)
}

fn to_js<'js>(ctx: &Ctx<'js>, v: &Value, depth: usize) -> rquickjs::Result<JsValue<'js>> {
    Ok(match v {
        Value::Null => JsValue::new_null(ctx.clone()),
        Value::Bool(b) => JsValue::new_bool(ctx.clone(), *b),
        Value::Number(n) => match n.as_i64() {
            Some(i) => match i32::try_from(i) {
                Ok(i) => JsValue::new_int(ctx.clone(), i),
                Err(_) => JsValue::new_float(ctx.clone(), i as f64),
            },
            None => JsValue::new_float(ctx.clone(), n.as_f64().unwrap_or(f64::NAN)),
        },
        Value::String(s) => rquickjs::String::from_str(ctx.clone(), s)?.into_value(),
        Value::Array(items) => {
            if depth >= MAX_INPUT_DEPTH {
                return Err(rquickjs::Exception::throw_range(ctx, "value is nested too deeply"));
            }
            let arr = Array::new(ctx.clone())?;
            for (i, item) in items.iter().enumerate() {
                arr.as_object().prop(i as u32, data(to_js(ctx, item, depth + 1)?))?;
            }
            arr.into_value()
        }
        Value::Object(map) => {
            if depth >= MAX_INPUT_DEPTH {
                return Err(rquickjs::Exception::throw_range(ctx, "value is nested too deeply"));
            }
            let obj = Object::new(ctx.clone())?;
            for (k, item) in map {
                obj.prop(k.as_str(), data(to_js(ctx, item, depth + 1)?))?;
            }
            obj.into_value()
        }
    })
}

/// The JSON value of `v`, `None` where `JSON.stringify` answers `undefined` (`undefined`, a function, a symbol).
/// `max_bytes` bounds what the result may cost the host.
pub(crate) fn js_to_json<'js>(ctx: &Ctx<'js>, v: JsValue<'js>, max_bytes: usize) -> Result<Option<Value>, ConvertError> {
    // Fast path for primitives: avoids `plain_classes`, `Atom::from_str("toJSON")`, and `Walk` setup.
    match v.type_of() {
        Type::Undefined | Type::Uninitialized | Type::Symbol | Type::Function | Type::Constructor => {
            return if max_bytes >= NODE_COST { Ok(None) } else { Err(ConvertError::TooLarge) };
        }
        Type::Null => {
            return if max_bytes >= NODE_COST { Ok(Some(Value::Null)) } else { Err(ConvertError::TooLarge) };
        }
        Type::Bool => {
            if max_bytes < NODE_COST {
                return Err(ConvertError::TooLarge);
            }
            return Ok(Some(Value::Bool(v.as_bool().unwrap_or(false))));
        }
        Type::Int => {
            if max_bytes < NODE_COST {
                return Err(ConvertError::TooLarge);
            }
            return Ok(Some(Value::Number(Number::from(v.as_int().unwrap_or(0)))));
        }
        Type::Float => {
            if max_bytes < NODE_COST {
                return Err(ConvertError::TooLarge);
            }
            let f = v.as_float().unwrap_or(f64::NAN);
            if !f.is_finite() {
                return Ok(Some(Value::Null));
            }
            if f == 0.0 {
                return Ok(Some(Value::Number(Number::from(0))));
            }
            if f.fract() == 0.0 && f.abs() < SAFE_INTEGER {
                return Ok(Some(Value::Number(Number::from(f as i64))));
            }
            if f.fract() != 0.0 {
                return Ok(Some(match Number::from_f64(f) {
                    Some(n) => Value::Number(n),
                    None => Value::Null,
                }));
            }
        }
        _ => {}
    }
    let (plain, array) = plain_classes(ctx)?;
    let mut walk = Walk {
        ctx,
        to_json: Atom::from_str(ctx.clone(), "toJSON")?,
        stack: Vec::with_capacity(8),
        left: max_bytes,
        names: Vec::new(),
        plain,
        array,
    };
    match walk.value(v.clone(), Key::Root, true) {
        Ok(out) => Ok(out),
        Err(Stop::Js(e)) => Err(ConvertError::Js(e)),
        Err(Stop::TooLarge) => Err(ConvertError::TooLarge),
        Err(Stop::Native) => stringify_and_parse(ctx, v, max_bytes),
    }
}

/// The reference path: QuickJS's `JSON.stringify`, then `serde_json`.
fn stringify_and_parse<'js>(ctx: &Ctx<'js>, v: JsValue<'js>, max_bytes: usize) -> Result<Option<Value>, ConvertError> {
    let Some(text) = ctx.json_stringify(v)? else { return Ok(None) };
    let text = text.to_string()?;
    if text.len() > max_bytes {
        return Err(ConvertError::TooLarge);
    }
    parse(&text).map(Some).map_err(|e| ConvertError::Invalid(e.to_string()))
}

/// The class ids of `{}` and `[]`, the same in every runtime of this QuickJS build.
fn plain_classes(ctx: &Ctx<'_>) -> rquickjs::Result<(u32, u32)> {
    static IDS: OnceLock<(u32, u32)> = OnceLock::new();
    if let Some(ids) = IDS.get() {
        return Ok(*ids);
    }
    let obj = Object::new(ctx.clone())?;
    let arr = Array::new(ctx.clone())?;
    // SAFETY: both values are live objects of this context.
    let ids = unsafe { (qjs::JS_GetClassID(obj.as_raw()), qjs::JS_GetClassID(arr.as_raw())) };
    Ok(*IDS.get_or_init(|| ids))
}

enum Stop {
    Js(rquickjs::Error),
    TooLarge,
    /// Let QuickJS's `JSON.stringify` do the whole value.
    Native,
}

impl From<rquickjs::Error> for Stop {
    fn from(e: rquickjs::Error) -> Self {
        Stop::Js(e)
    }
}

/// The property a value sits under: what its `toJSON(key)` is given.
enum Key<'a, 'js> {
    Root,
    Index(u32),
    /// The worker's own name, half a surrogate pair and all.
    Name(&'a Atom<'js>),
}

impl<'js> Key<'_, 'js> {
    fn atom(&self, ctx: &Ctx<'js>) -> rquickjs::Result<Atom<'js>> {
        match self {
            Key::Root => Atom::from_str(ctx.clone(), ""),
            // Not `from_u32`: `toJSON` is given a text.
            Key::Index(i) => Atom::from_str(ctx.clone(), &i.to_string()),
            Key::Name(name) => Ok((*name).clone()),
        }
    }
}

struct Walk<'a, 'js> {
    ctx: &'a Ctx<'js>,
    to_json: Atom<'js>,
    /// The objects being serialized, outermost first (cycle detection, depth).
    stack: Vec<*mut std::ffi::c_void>,
    left: usize,
    /// The names read last, each at its place in its object: see [`Walk::name`].
    names: Vec<(Atom<'js>, String)>,
    plain: u32,
    array: u32,
}

impl<'js> Walk<'_, 'js> {
    fn charge(&mut self, bytes: usize) -> Result<(), Stop> {
        self.left = self.left.checked_sub(bytes).ok_or(Stop::TooLarge)?;
        Ok(())
    }

    /// `first` is false for what a `toJSON` returned: its own `toJSON` is not called again.
    fn value(&mut self, v: JsValue<'js>, key: Key<'_, 'js>, first: bool) -> Result<Option<Value>, Stop> {
        self.charge(NODE_COST)?;
        match v.type_of() {
            Type::Null => Ok(Some(Value::Null)),
            Type::Bool => Ok(Some(Value::Bool(v.as_bool().unwrap_or(false)))),
            Type::Int => Ok(Some(Value::Number(Number::from(i64::from(v.as_int().unwrap_or(0)))))),
            Type::Float => Ok(Some(number(v.as_float().unwrap_or(f64::NAN)))),
            Type::String => {
                let Some(s) = v.as_string() else { return Err(Stop::Native) };
                let s = text(s)?;
                self.charge(s.len())?;
                Ok(Some(Value::String(s)))
            }
            Type::Uninitialized | Type::Undefined | Type::Symbol => Ok(None),
            Type::BigInt => self.native(v, key, first),
            _ => self.object(v, key, first),
        }
    }

    fn object(&mut self, v: JsValue<'js>, key: Key<'_, 'js>, first: bool) -> Result<Option<Value>, Stop> {
        // SAFETY: `v` is a live value of this context.
        let class = unsafe { qjs::JS_GetClassID(v.as_raw()) };
        if class != self.plain && class != self.array {
            return self.native(v, key, first);
        }
        let Some(obj) = v.as_object().cloned() else { return self.native(v, key, first) };
        if first {
            let to_json: JsValue = obj.get(self.to_json.clone())?;
            if to_json.is_function() {
                let Some(f) = to_json.into_function() else { return Err(Stop::Native) };
                let out: JsValue = Function::call(&f, (This(obj), key.atom(self.ctx)?.to_js_string()?))?;
                return self.value(out, key, false);
            }
        }
        // SAFETY: only compared, never dereferenced.
        let id = unsafe { qjs::JS_VALUE_GET_PTR(v.as_raw()) };
        if self.stack.len() >= MAX_DEPTH || self.stack.contains(&id) {
            return Err(Stop::Native);
        }
        self.stack.push(id);
        let out = if class == self.array { self.array_items(&obj) } else { self.object_entries(&obj) };
        self.stack.pop();
        out.map(Some)
    }

    fn array_items(&mut self, obj: &Object<'js>) -> Result<Value, Stop> {
        let Some(arr) = obj.as_array() else { return Err(Stop::Native) };
        let len = arr.len();
        // Every slot costs, holes too: `new Array(4e9)` is free in the JS heap and must not be here.
        self.charge(len.saturating_mul(NODE_COST))?;
        let mut out = Vec::with_capacity(len.min(1024));
        for i in 0..len {
            let item: JsValue = arr.get(i)?;
            out.push(self.value(item, Key::Index(i as u32), true)?.unwrap_or(Value::Null));
        }
        Ok(Value::Array(out))
    }

    fn object_entries(&mut self, obj: &Object<'js>) -> Result<Value, Stop> {
        // The enumerable own string keys, taken before any getter runs (as `JSON.stringify` does).
        let keys: Vec<Atom<'js>> = obj.own_keys::<Atom>(Filter::new().string().enum_only()).collect::<rquickjs::Result<_>>()?;
        let mut out = Map::new();
        for (at, atom) in keys.into_iter().enumerate() {
            let item: JsValue = obj.get(atom.clone())?;
            if matches!(item.type_of(), Type::Uninitialized | Type::Undefined | Type::Symbol) {
                self.charge(NODE_COST)?;
                continue;
            }
            let name = self.name(at, &atom)?;
            if let Some(v) = self.value(item, Key::Name(&atom), true)? {
                self.charge(name.len())?;
                out.insert(name, v);
            }
        }
        Ok(Value::Object(out))
    }

    /// The text of an object's name number `at`. The objects of a list have the same names in the same order, so what
    /// the object before had there is nearly always it, and saves asking QuickJS for the text again.
    fn name(&mut self, at: usize, atom: &Atom<'js>) -> Result<String, Stop> {
        if let Some((_, name)) = self.names.get(at).filter(|(before, _)| before == atom) {
            return Ok(name.clone());
        }
        // Not the atom's own `to_string`: it ends at a NUL and takes half a surrogate pair for UTF-8.
        let name = text(&atom.to_js_string()?)?;
        if at < self.names.len() {
            self.names[at] = (atom.clone(), name.clone());
        } else if at == self.names.len() && at < REMEMBERED_NAMES {
            self.names.push((atom.clone(), name.clone()));
        }
        Ok(name)
    }

    /// One subtree through QuickJS's `JSON.stringify`, under a holder so `toJSON` is given the right key.
    fn native(&mut self, v: JsValue<'js>, key: Key<'_, 'js>, first: bool) -> Result<Option<Value>, Stop> {
        if !first {
            // `JSON.stringify` would call this value's `toJSON`, which must not run a second time.
            return Err(Stop::Native);
        }
        let holder = Object::new(self.ctx.clone())?;
        holder.prop(key.atom(self.ctx)?, data(v))?;
        let Some(text) = self.ctx.json_stringify(holder)? else { return Ok(None) };
        let text = text.to_string()?;
        self.charge(text.len())?;
        let Ok(Value::Object(parsed)) = parse(&text) else { return Err(Stop::Native) };
        let Some((_, out)) = parsed.into_iter().next() else { return Ok(None) };
        if self.stack.len() + depth_of(&out) > MAX_DEPTH {
            return Err(Stop::Native);
        }
        Ok(Some(out))
    }
}

/// How many containers deep `v` goes (a scalar is 0).
fn depth_of(v: &Value) -> usize {
    match v {
        Value::Array(a) => 1 + a.iter().map(depth_of).max().unwrap_or(0),
        Value::Object(m) => 1 + m.values().map(depth_of).max().unwrap_or(0),
        _ => 0,
    }
}

/// The number `serde_json` reads from what `JSON.stringify` writes for `f`.
fn number(f: f64) -> Value {
    if !f.is_finite() {
        return Value::Null;
    }
    if f.fract() == 0.0 {
        if f.abs() < SAFE_INTEGER {
            return Value::Number(Number::from(f as i64));
        }
        if f.abs() < 1e21 {
            // Written as the shortest digits that read back as `f`, padded with zeros: an integer `serde_json`
            // keeps as u64 / i64 when it fits (and that is not always `f as u64`).
            if let Ok(v) = serde_json::from_str::<Value>(&format!("{f}")) {
                return v;
            }
        }
    }
    Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rquickjs::{CatchResultExt, Context, Runtime};
    use serde_json::json;

    const NO_LIMIT: usize = 64 * 1024 * 1024;

    fn with_ctx(f: impl FnOnce(Ctx<'_>)) {
        let rt = Runtime::new().unwrap();
        let ctx = Context::full(&rt).unwrap();
        ctx.with(f);
    }

    /// What the old path answered: `serde_json::from_str(JSON.stringify(v))`. `Ok(None)` where `JSON.stringify` says
    /// `undefined`, `Err(true)` where it throws, `Err(false)` where serde refuses its text.
    fn through_text<'js>(ctx: &Ctx<'js>, v: JsValue<'js>) -> Result<Option<Value>, bool> {
        match ctx.json_stringify(v).catch(ctx) {
            Err(_) => Err(true),
            Ok(None) => Ok(None),
            Ok(Some(text)) => serde_json::from_str(&text.to_string().unwrap()).map(Some).map_err(|_| false),
        }
    }

    /// Equal, where a fraction may differ in its last place: serde reads a decimal text to the nearest double only
    /// with its `float_roundtrip` feature, which the workspace does not turn on, while the direct path has the
    /// worker's double itself. Integers, and whether a number is one, must match exactly.
    fn same(a: Option<&Value>, b: Option<&Value>) -> bool {
        match (a, b) {
            (None, None) => true,
            (Some(Value::Number(x)), Some(Value::Number(y))) if x.is_f64() && y.is_f64() => {
                let (x, y) = (x.as_f64().unwrap(), y.as_f64().unwrap());
                (x - y).abs() <= x.abs() * 2.0 * f64::EPSILON
            }
            (Some(Value::Array(x)), Some(Value::Array(y))) => x.len() == y.len() && x.iter().zip(y).all(|(x, y)| same(Some(x), Some(y))),
            (Some(Value::Object(x)), Some(Value::Object(y))) => {
                x.len() == y.len() && x.iter().zip(y).all(|((kx, x), (ky, y))| kx == ky && same(Some(x), Some(y)))
            }
            (Some(x), Some(y)) => x == y,
            _ => false,
        }
    }

    #[test]
    fn a_fraction_keeps_the_workers_exact_double() {
        with_ctx(|ctx| {
            let got = js_to_json(&ctx, eval(&ctx, "123456789.123456789"), NO_LIMIT).ok().flatten();
            assert_eq!(got.and_then(|v| v.as_f64()), Some(123_456_789.123_456_79_f64));
        });
    }

    fn eval<'js>(ctx: &Ctx<'js>, case: &str) -> JsValue<'js> {
        ctx.eval(format!("({case})")).catch(ctx).unwrap_or_else(|e| panic!("{case}: {e}"))
    }

    #[test]
    fn js_values_read_as_json_stringify_writes_them() {
        let cases = [
            // Scalars.
            "null", "true", "false", "0", "-0", "1", "-1", "0.1", "1.5 * 2", "2 ** 31", "-(2 ** 31) - 1", "2 ** 53", "2 ** 53 + 2", "-(2 ** 63)",
            "2 ** 64", "1e20", "1e21", "1.7976931348623157e308", "1e-7", "5e-324", "123456789.123456789", "NaN", "Infinity", "-Infinity",
            "''", "'plain'", "'é ✓ 😀'", "'quote \" slash \\\\ tab \\t nul \\u0000 ls \\u2028'",
            // What JSON cannot say.
            "undefined", "() => 1", "Symbol('s')", "class A {}",
            // Arrays.
            "[]", "[1, , 3]", "[undefined, () => 1, Symbol('x'), NaN, -Infinity]", "[[[]], [[1, [2, [3]]]]]", "new Array(3)",
            "Object.assign([1, 2], { extra: 3 })", "(() => { const o = { a: 1 }; return [o, o]; })()",
            // Objects.
            "({})", "({ a: undefined, b() {}, c: Symbol('x'), d: NaN, e: null, f: 0 })", "({ a: { b: [1, { c: 'd' }] } })",
            "({ [Symbol('k')]: 1, 2: 'two', 1: 'one', b: 1, a: 2, '': 'empty' })", "({ get a() { return 7; } })",
            "Object.create({ inherited: 1 })", "Object.create(null)", "Object.assign(Object.create(null), { a: 1 })",
            "(() => { const o = { a: 1 }; Object.defineProperty(o, 'hidden', { value: 2, enumerable: false }); return o; })()",
            "JSON.parse('{\"__proto__\": {\"x\": 1}, \"a\": 2}')", "new (class A { constructor() { this.x = 1; } })()",
            // toJSON.
            "new Date(0)", "({ when: new Date(86400000) })", "new Date(NaN)", "({ toJSON() { return { x: 1 }; } })",
            "({ toJSON(k) { return 'key:' + k; } })", "({ a: { toJSON(k) { return 'key:' + k; } } })", "[{ toJSON(k) { return typeof k + k; } }]",
            "({ toJSON() { return undefined; } })", "[{ toJSON() { return undefined; } }]", "({ a: { toJSON() { return undefined; } }, b: 1 })",
            "({ toJSON: 5, a: 1 })", "({ toJSON() { return { toJSON() { return 'twice'; } }; } })", "({ toJSON() { return this.v * 2; }, v: 21 })",
            "({ a: { toJSON() { return [undefined, new Date(0)]; } } })",
            // Everything else that is an object.
            "new Map([[1, 2]])", "new Set([1])", "new Uint8Array([1, 2, 3])", "new ArrayBuffer(2)", "new String('boxed')", "new Number(5)",
            "new Boolean(false)", "[new String('s'), new Number(NaN)]", "new Error('e')", "/re/g", "new Proxy({ a: 1 }, {})", "new Proxy([1, 2], {})",
            "({ p: new Proxy({ a: [undefined] }, {}) })", "Promise.resolve(1)", "Math", "globalThis.JSON",
            // Refused.
            "1n", "({ a: 1n })", "[Object(1n)]", "(() => { const o = {}; o.self = o; return o; })()", "(() => { const a = []; a.push(a); return a; })()",
            "(() => { const a = { b: { c: [] } }; a.b.c.push(a); return a; })()", "({ get a() { throw new Error('boom'); } })",
            "({ toJSON() { throw new TypeError('no'); } })", "new Proxy({}, { ownKeys() { throw new Error('trap'); } })",
            // Depth: fine for both, then past what serde reads, then past what QuickJS writes.
            "(() => { let v = 1; for (let i = 0; i < 100; i++) v = [v]; return v; })()",
            "(() => { let v = 1; for (let i = 0; i < 126; i++) v = { v }; return v; })()",
            "(() => { let v = 1; for (let i = 0; i < 127; i++) v = { v }; return v; })()",
            "(() => { let v = 1; for (let i = 0; i < 128; i++) v = [v]; return v; })()",
            "(() => { let v = 1; for (let i = 0; i < 400; i++) v = [v]; return v; })()",
        ];
        with_ctx(|ctx| {
            for case in cases {
                let expected = through_text(&ctx, eval(&ctx, case));
                let got = js_to_json(&ctx, eval(&ctx, case), NO_LIMIT);
                match (expected, got) {
                    (Ok(e), Ok(g)) => assert!(same(g.as_ref(), e.as_ref()), "{case}: text path {e:?}, direct path {g:?}"),
                    (Err(true), Err(ConvertError::Js(e))) => {
                        // The exception is the worker's own, still there to be caught.
                        assert!(e.is_exception(), "{case}: {e}");
                        let _ = ctx.catch();
                    }
                    (Err(false), Err(ConvertError::Invalid(_))) => {}
                    (e, g) => panic!("{case}: text path {e:?}, direct path {}", match g {
                        Ok(v) => format!("{v:?}"),
                        Err(ConvertError::Js(e)) => format!("threw {e}"),
                        Err(ConvertError::Invalid(m)) => format!("invalid: {m}"),
                        Err(ConvertError::TooLarge) => "too large".into(),
                    }),
                }
            }
        });
    }

    #[test]
    fn half_an_emoji_reads_as_to_well_formed_writes_it() {
        let whole = r"(v) => { const w = (v) => typeof v === 'string' ? v.toWellFormed() : Array.isArray(v) ? v.map(w)
            : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.toWellFormed(), w(x)])) : v;
            return w(v); }";
        let cases = [
            // Cut at either end, alone, in a row, the wrong way round, and beside whole ones.
            r"'\ud83d'", r"'\ude00'", r"'note \ud83d'", r"'\ude00 note'", r"'a\ud800b'", r"'\ud83d\ud83d\ude00'", r"'\ude00\ud83d'",
            r"'😀'.slice(0, 1) + '😀' + '😀'.slice(1)", r"'\udbff\udbff'", r"'\ud7ff\ue000\ufffd'", r"'é ✓ \ud83d \u0000 \\ud83d'",
            // Two halves that meet are whole again.
            r"'\ud83d' + '\ude00'", r"['\ud83d', '\ude00'].join('')",
            // In a list and as a name, where one bad text must not cost the others.
            r"[{ t: 'one' }, { t: 'two\ud83d' }, { t: 'three' }]", r"({ ['k\ud83d']: 1, b: 2 })", r"({ ['\ud83d']: 1, ['\ude00']: 2, '\ufffd': 3 })",
        ];
        with_ctx(|ctx| {
            let whole: Function = ctx.eval(whole).unwrap();
            for case in cases {
                let expected = through_text(&ctx, whole.call((eval(&ctx, case),)).unwrap()).unwrap().unwrap();
                let got = js_to_json(&ctx, eval(&ctx, case), NO_LIMIT).ok().flatten();
                assert_eq!(got.as_ref(), Some(&expected), "{case}");
            }
        });
    }

    #[test]
    fn half_an_emoji_is_mended_in_what_quickjs_writes_itself() {
        // These subtrees, or the whole value, go through `JSON.stringify`, which writes half a pair as an escape.
        let cases = [
            (r"new String('b\ud83d')", json!("b\u{fffd}")),
            (r"({ a: new String('b\ud83d'), c: 1 })", json!({ "a": "b\u{fffd}", "c": 1 })),
            (r"[new Proxy({ t: '\ude00x', w: '😀' }, {})]", json!([{ "t": "\u{fffd}x", "w": "😀" }])),
            (r"({ ['k\ud83d']: new String('v') })", json!({ "k\u{fffd}": "v" })),
            (r"new Proxy({ ['k\ud83d']: 'v' }, {})", json!({ "k\u{fffd}": "v" })),
            // A backslash and letters that only look like an escape stay what they are.
            (r"new String('\\ud83d \\\\ud83d \ud83d')", json!(r"\ud83d \\ud83d ".to_string() + "\u{fffd}")),
        ];
        with_ctx(|ctx| {
            for (case, expected) in cases {
                assert_eq!(js_to_json(&ctx, eval(&ctx, case), NO_LIMIT).ok().flatten(), Some(expected), "{case}");
            }
        });
    }

    #[test]
    fn a_name_is_read_whole_and_to_json_is_given_the_workers_own() {
        with_ctx(|ctx| {
            let read = |case: &str| js_to_json(&ctx, eval(&ctx, case), NO_LIMIT).ok().flatten();
            assert_eq!(read(r"({ 'a\0b': 1, 'a\0c': 2 })"), Some(json!({ "a\0b": 1, "a\0c": 2 })));
            assert_eq!(read(r"({ ['k\ud83d']: { toJSON(k) { return k === 'k\ud83d'; } } })"), Some(json!({ "k\u{fffd}": true })));
            assert_eq!(read("[{ toJSON(k) { return k === '0'; } }]"), Some(json!([true])));
        });
    }

    #[test]
    fn the_names_of_one_object_never_pass_for_anothers() {
        with_ctx(|ctx| {
            let case = "[{ a: 1, b: 2 }, { b: 3, a: 4 }, { a: { b: 5, c: 6 }, b: 7 }, {}, { 0: 8, a: 9 }, ...Array.from({ length: 80 }, (_, i) => ({ ['k' + i]: i, [i]: i })),
                Object.fromEntries(Array.from({ length: 80 }, (_, i) => ['n' + i, i])), Object.fromEntries(Array.from({ length: 80 }, (_, i) => ['n' + (79 - i), i]))]";
            let expected = through_text(&ctx, eval(&ctx, case)).unwrap();
            assert_eq!(js_to_json(&ctx, eval(&ctx, case), NO_LIMIT).ok().flatten(), expected);
        });
    }

    #[test]
    fn a_getter_runs_once_beside_half_an_emoji() {
        with_ctx(|ctx| {
            let v = eval(&ctx, r"globalThis.reads = 0, { get n() { return ++reads; }, t: '\ud83d', b: new String('\ud83d') }");
            assert_eq!(js_to_json(&ctx, v, NO_LIMIT).ok().flatten(), Some(json!({ "n": 1, "t": "\u{fffd}", "b": "\u{fffd}" })));
            assert_eq!(ctx.eval::<i32, _>("reads").unwrap(), 1);
        });
    }

    #[test]
    fn json_values_arrive_as_json_parse_builds_them() {
        let cases = [
            json!(null), json!(true), json!(0), json!(-1), json!(1.5), json!(1e-7), json!(1e300), json!(u64::MAX), json!(i64::MIN),
            json!(9007199254740993u64), json!(""), json!("é ✓ 😀 \u{0000} \" \\ \u{2028}"), json!([]), json!({}),
            json!([1, "two", null, [], {}, [[["deep"]]]]),
            json!({ "b": 1, "a": 2, "2": "two", "1": "one", "": "empty", "__proto__": { "polluted": true }, "constructor": 1, "toString": null }),
            json!({ "a": { "b": { "c": [1, 2, { "d": [null, false] }] } } }),
        ];
        with_ctx(|ctx| {
            let describe: Function = ctx
                .eval(
                    "(v) => { const walk = (v) => v === null || typeof v !== 'object' ? [typeof v, Object.is(v, -0) ? '-0' : String(v)]
                        : [Array.isArray(v) ? 'array' : 'object', Object.getPrototypeOf(v) === (Array.isArray(v) ? Array.prototype : Object.prototype),
                           Object.isExtensible(v), Reflect.ownKeys(v).map((k) => [k, JSON.stringify(Object.getOwnPropertyDescriptor(v, k), (n, x) => n === 'value' ? undefined : x), walk(v[k])])];
                      return JSON.stringify(walk(v)); }",
                )
                .unwrap();
            for case in cases {
                let text = serde_json::to_string(&case).unwrap();
                let parsed = ctx.json_parse(text.clone()).unwrap();
                let direct = json_to_js(&ctx, &case).unwrap();
                let (a, b): (String, String) = (describe.call((parsed,)).unwrap(), describe.call((direct,)).unwrap());
                assert_eq!(b, a, "{text}");
                assert!(ctx.eval::<bool, _>("({}).polluted === undefined").unwrap(), "{text} reached Object.prototype");
            }
            // Deeper than any value serde itself would have read: refused, not a native stack overflow. The deepest
            // value it still takes arrives whole.
            let deep = nested(MAX_INPUT_DEPTH);
            let direct = json_to_js(&ctx, &deep).unwrap();
            let depth: usize = ctx
                .eval::<Function, _>("(v) => { let n = 0; while (Array.isArray(v)) { v = v[0]; n++; } return n; }")
                .unwrap()
                .call((direct,))
                .unwrap();
            assert_eq!(depth, MAX_INPUT_DEPTH);
            drop_nested(deep);
            let deep = nested(2000);
            assert!(json_to_js(&ctx, &deep).is_err());
            let _ = ctx.catch();
            drop_nested(deep);
        });
    }

    /// `1` inside `levels` arrays, built by moving each level in. Not `deep = json!([deep])`: that copies `deep`
    /// through serde's serializer, which recurses once per level (and drops the old copy, which recurses too), so
    /// 2000 levels of it overflow a test thread's stack before the code under test runs.
    fn nested(levels: usize) -> Value {
        let mut v = json!(1);
        for _ in 0..levels {
            v = Value::Array(vec![v]);
        }
        v
    }

    /// Drops what [`nested`] built one level at a time: `Value`'s own drop recurses once per level.
    fn drop_nested(mut v: Value) {
        while let Value::Array(mut items) = v {
            v = items.pop().unwrap_or(Value::Null);
        }
    }

    #[test]
    fn half_an_emoji_does_not_cost_the_whole_result() {
        with_ctx(|ctx| {
            let v: JsValue = ctx
                .eval(r#"({ title: 'party 🎉'.slice(0, -1) + '…', ['🎉'[1]]: 1, whole: '🎉', path: '\\ud83d \n', list: ['🎉🎉'.slice(1, 3)] })"#)
                .unwrap();
            assert_eq!(
                js_to_json(&ctx, v, 4096).ok().flatten(),
                Some(json!({ "title": "party \u{FFFD}…", "\u{FFFD}": 1, "whole": "🎉", "path": "\\ud83d \n", "list": ["\u{FFFD}\u{FFFD}"] }))
            );
        });
    }

    #[test]
    fn a_result_larger_than_the_limit_is_refused_before_it_is_built() {
        with_ctx(|ctx| {
            for (case, limit) in [("'x'.repeat(5000)", 1000), ("new Array(50_000_000)", 1 << 20), ("Array.from({ length: 5000 }, (_, i) => ({ i }))", 4096), ("({ ['k'.repeat(5000)]: 1 })", 1000)] {
                let v: JsValue = ctx.eval(format!("({case})")).unwrap();
                assert!(matches!(js_to_json(&ctx, v, limit), Err(ConvertError::TooLarge)), "{case}");
            }
            let v: JsValue = ctx.eval("({ a: [1, 2, 3], b: 'small' })").unwrap();
            assert_eq!(js_to_json(&ctx, v, 4096).ok().flatten(), Some(json!({ "a": [1, 2, 3], "b": "small" })));
        });
    }
}
