// Mini worker prelude. Evaluated once in every worker context, ahead of time (the context then waits in the
// pool until a call takes it), before the app's worker module. Captures the private Rust bridges and removes
// them from the global object, then installs the small standard surface workers get (console, crypto, timers,
// TextEncoder/Decoder, and `Intl`, which is loaded on first use).
(() => {
  "use strict";
  const g = globalThis;
  const bridge = {
    log: g.__mini_log,
    cap: g.__mini_cap,
    streamOpen: g.__mini_stream_open,
    streamNext: g.__mini_stream_next,
    streamClose: g.__mini_stream_close,
    invoke: g.__mini_invoke,
    widgetUpdate: g.__mini_widget_update,
    sleep: g.__mini_sleep,
    uuid: g.__mini_uuid,
    random: g.__mini_random,
    utf8Decode: g.__miniUtf8Decode,
    utf8Encode: g.__miniUtf8Encode,
    tz: g.__mini_tz,
    tzDefault: g.__mini_tz_default,
    intl: g.__mini_intl,
  };
  for (const k of [
    "__mini_log", "__mini_cap", "__mini_stream_open", "__mini_stream_next", "__mini_stream_close", "__mini_invoke", "__mini_widget_update", "__mini_sleep", "__mini_uuid", "__mini_random",
    "__miniUtf8Decode", "__miniUtf8Encode", "__mini_tz", "__mini_tz_default", "__mini_intl",
  ]) {
    delete g[k];
  }
  const defineProperty = Object.defineProperty;
  const apply = Reflect.apply;

  // `Intl` (intl.js) is evaluated when the worker first asks for it. Until then `Intl` is an accessor on the
  // global object; the first read (or a write) makes it the plain writable, configurable data property it
  // would otherwise have been. The five prototype methods are these functions from the start: they keep the
  // names and lengths of the shim's own and call into it.
  let intl;
  const intlNow = () => (intl ??= bridge.intl()(bridge.tz, bridge.tzDefault));
  const hide = (target, name, value) => defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false });
  defineProperty(g, "Intl", {
    get() {
      const value = intlNow().Intl;
      hide(g, "Intl", value);
      return value;
    },
    set(value) {
      hide(g, "Intl", value);
    },
    configurable: true,
    enumerable: false,
  });
  const routed = (name) => intlNow().routes[name];
  const dateMethods = {
    toLocaleString(locales, options) { return apply(routed("Date.toLocaleString"), this, [locales, options]); },
  };
  const numberMethods = {
    toLocaleString(locales, options) { return apply(routed("Number.toLocaleString"), this, [locales, options]); },
  };
  hide(Date.prototype, "toLocaleString", dateMethods.toLocaleString);
  hide(Date.prototype, "toLocaleDateString", function toLocaleDateString(locales, options) { return apply(routed("Date.toLocaleDateString"), this, [locales, options]); });
  hide(Date.prototype, "toLocaleTimeString", function toLocaleTimeString(locales, options) { return apply(routed("Date.toLocaleTimeString"), this, [locales, options]); });
  hide(Number.prototype, "toLocaleString", numberMethods.toLocaleString);
  hide(String.prototype, "localeCompare", function localeCompare(that, locales, options) { return apply(routed("String.localeCompare"), this, [that, locales, options]); });
  // No string evaluation of code from the worker.
  delete g.eval;

  const show = (a) => {
    if (typeof a === "string") return a;
    if (a instanceof Error) return a.stack ? `${a.name}: ${a.message}\n${a.stack}` : `${a.name}: ${a.message}`;
    if (a === undefined) return "undefined";
    if (typeof a === "function") return `[function ${a.name || "anonymous"}]`;
    if (typeof a === "bigint") return `${a}n`;
    try {
      const s = JSON.stringify(a);
      return s === undefined ? String(a) : s;
    } catch (_) {
      return String(a);
    }
  };
  const fmt = (args) => args.map(show).join(" ");
  const logger = (level) => (...args) => {
    bridge.log(level, fmt(args));
  };
  Object.defineProperty(g, "console", {
    value: Object.freeze({
      log: logger("info"),
      info: logger("info"),
      debug: logger("debug"),
      warn: logger("warn"),
      error: logger("error"),
    }),
    writable: false,
    configurable: false,
  });

  Object.defineProperty(g, "crypto", {
    value: Object.freeze({
      randomUUID: () => bridge.uuid(),
      getRandomValues: (view) => {
        if (!ArrayBuffer.isView(view) || view instanceof Float32Array || view instanceof Float64Array) {
          throw new TypeError("getRandomValues needs an integer typed array");
        }
        if (view.byteLength > 65536) throw new RangeError("getRandomValues is limited to 65536 bytes");
        const bytes = bridge.random(view.byteLength);
        new Uint8Array(view.buffer, view.byteOffset, view.byteLength).set(bytes);
        return view;
      },
    }),
    writable: false,
    configurable: false,
  });

  // The worker has no DOM; agent cancellation needs this small AbortSignal surface.
  class AbortSignal {
    constructor() { this.aborted = false; this.listeners = new Set(); }
    addEventListener(type, fn) { if (type === "abort" && typeof fn === "function") this.listeners.add(fn); }
    removeEventListener(type, fn) { if (type === "abort") this.listeners.delete(fn); }
  }
  class AbortController {
    constructor() { this.signal = new AbortSignal(); }
    abort() {
      if (this.signal.aborted) return;
      this.signal.aborted = true;
      const listeners = [...this.signal.listeners];
      this.signal.listeners.clear();
      for (const fn of listeners) fn({ type: "abort", target: this.signal });
    }
  }
  g.AbortSignal = AbortSignal;
  g.AbortController = AbortController;

  // Timers: bounded by the call's deadline on the Rust side; they die with the call.
  let nextTimer = 1;
  const timers = new Map();
  g.setTimeout = (fn, ms = 0, ...args) => {
    if (typeof fn !== "function") throw new TypeError("setTimeout needs a function");
    const id = nextTimer++;
    timers.set(id, true);
    bridge.sleep(Math.max(0, Number(ms) || 0)).then(() => {
      if (timers.delete(id)) fn(...args);
    });
    return id;
  };
  g.clearTimeout = (id) => {
    timers.delete(id);
  };
  g.queueMicrotask = (fn) => {
    Promise.resolve().then(fn);
  };

  class TextEncoder {
    get encoding() {
      return "utf-8";
    }
    encode(input = "") {
      // UTF-8 in Rust; a lone surrogate becomes U+FFFD.
      return bridge.utf8Encode(String(input));
    }
  }
  class TextDecoder {
    constructor(label = "utf-8") {
      const l = String(label).toLowerCase();
      if (l !== "utf-8" && l !== "utf8") throw new RangeError("TextDecoder supports utf-8 only");
    }
    get encoding() {
      return "utf-8";
    }
    decode(input) {
      if (input === undefined) return "";
      let bytes;
      if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
      else if (input instanceof Uint8Array) bytes = input;
      else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      else throw new TypeError("decode needs an ArrayBuffer or a typed array");
      return bridge.utf8Decode(bytes);
    }
  }
  // A deep copy, as the standard function makes one. App code is written and tested where it exists, so a worker without it
  // failed on lines that pass everywhere else. Copies JSON's kinds, dates, patterns, maps, sets, errors and bytes, loops included;
  // refuses functions, symbols and what only makes sense in place. Nothing is moved: there is nowhere to transfer to.
  const errors = { Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError };
  const kindOf = Function.prototype.call.bind(Object.prototype.toString);
  const uncloneable = (what) => {
    const e = new Error(`${what} could not be cloned.`);
    e.name = "DataCloneError";
    return e;
  };
  g.structuredClone = function structuredClone(value) {
    if (arguments.length === 0) throw new TypeError("structuredClone needs a value");
    const seen = new Map();
    const copy = (v) => {
      if (typeof v === "function" || typeof v === "symbol") throw uncloneable(String(v).slice(0, 80));
      if (v === null || typeof v !== "object") return v;
      if (seen.has(v)) return seen.get(v);
      const keep = (out) => { seen.set(v, out); return out; };
      const fields = (out) => { for (const k of Object.keys(v)) defineProperty(out, k, { value: copy(v[k]), writable: true, enumerable: true, configurable: true }); return out; };
      if (Array.isArray(v)) return fields(keep(new Array(v.length)));
      if (v instanceof Date) return keep(new Date(v.getTime()));
      if (v instanceof RegExp) return keep(new RegExp(v.source, v.flags));
      if (v instanceof Map) {
        const out = keep(new Map());
        for (const [k, x] of [...v]) out.set(copy(k), copy(x));
        return out;
      }
      if (v instanceof Set) {
        const out = keep(new Set());
        for (const x of [...v]) out.add(copy(x));
        return out;
      }
      if (v instanceof ArrayBuffer) return keep(v.slice(0));
      if (ArrayBuffer.isView(v)) {
        const bytes = copy(v.buffer);
        return keep(v instanceof DataView ? new DataView(bytes, v.byteOffset, v.byteLength) : new v.constructor(bytes, v.byteOffset, v.length));
      }
      if (v instanceof Error) {
        const out = keep(new (Object.hasOwn(errors, v.name) ? errors[v.name] : Error)(v.message));
        if (typeof v.stack === "string") hide(out, "stack", v.stack);
        if (Object.hasOwn(v, "cause")) hide(out, "cause", copy(v.cause));
        return out;
      }
      if (v instanceof Boolean || v instanceof Number || v instanceof String) return keep(Object(v.valueOf()));
      if (v instanceof Promise || v instanceof WeakMap || v instanceof WeakSet || v instanceof WeakRef) throw uncloneable(kindOf(v));
      return fields(keep({}));
    };
    return copy(value);
  };

  g.TextEncoder = TextEncoder;
  g.TextDecoder = TextDecoder;

  // Bridge results come back as envelopes, built as objects on the Rust side: {ok: value} or
  // {err: {code, message, detail}}. What a worker passes goes the other way as the value itself; Rust reads it
  // the way JSON.stringify would (see convert.rs), `{}` for undefined and for what JSON cannot say.
  const unwrap = (r) => {
    if (r && Object.prototype.hasOwnProperty.call(r, "err")) {
      const e = new Error(r.err.message);
      e.code = r.err.code;
      if (r.err.detail !== undefined) e.detail = r.err.detail;
      throw e;
    }
    return r.ok;
  };

  const run = async (mod, action, input, meta) => {
    const exp = mod.default;
    let fn = exp && typeof exp === "object" ? exp[action] : undefined;
    let self = exp;
    if (typeof fn !== "function" && typeof mod[action] === "function") {
      fn = mod[action];
      self = mod;
    }
    if (typeof fn !== "function") {
      const e = new Error(`worker does not export action ${action}`);
      e.code = "not_found";
      throw e;
    }
    const ctx = Object.freeze({
      actor: meta.actor,
      context: meta.context,
      task: meta.task ?? null,
      deadlineAt: meta.deadlineAt,
      policy: Object.freeze(meta.policy ?? {}),
      settings: Object.freeze(meta.settings ?? {}),
      app: Object.freeze(meta.app),
      action,
      cap: async (capability, op, args) => unwrap(await bridge.cap(String(capability), String(op), args)),
      // The same call as `cap`, read as it comes: `for await (const chunk of ctx.capStream("model", "complete", req))`. Leaving
      // the loop (or `return()`) stops the host's side at once. An op that answers one value gives that one value.
      capStream(capability, op, args) {
        const id = unwrap(bridge.streamOpen(String(capability), String(op), args));
        let parts = [], at = 0, over = false;
        const end = (value) => ({ value, done: true });
        return {
          [Symbol.asyncIterator]() { return this; },
          async next() {
            if (at >= parts.length && !over) {
              let got = null;
              try {
                got = unwrap(await bridge.streamNext(id));
              } catch (e) {
                if (over) return end();
                over = true;
                throw e;
              }
              if (got === null) over = true;
              else if (!over) { parts = got; at = 0; }
            }
            return at < parts.length ? { value: parts[at++], done: false } : end();
          },
          async return(value) {
            over = true;
            parts = [];
            at = 0;
            bridge.streamClose(id);
            return end(value);
          },
        };
      },
      invoke: async (target, input) => unwrap(await bridge.invoke(String(target), input)),
      log: (...args) => bridge.log("info", fmt(args)),
      // Push new WidgetData for one of this app's own widgets (AK19): `await ctx.widgets.update("pinned", data)`. The host checks
      // the data and the 5 s rate limit and answers {accepted, reason?}.
      widgets: Object.freeze({
        update: async (widget, data, input) => unwrap(bridge.widgetUpdate(String(widget), input, data)),
      }),
    });
    // In an array: a result with a `then` of its own is the result, not something to wait for again.
    return [await fn.call(self, input, ctx)];
  };
  Object.defineProperty(g, "__miniRun", { value: run, writable: false, configurable: false, enumerable: false });
})();
