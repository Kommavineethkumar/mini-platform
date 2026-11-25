// Mini worker prelude. Evaluated as a script in every fresh worker context before the app's
// worker module. Captures the private Rust bridges and removes them from the global object, then
// installs the small standard surface workers get (console, crypto, timers, TextEncoder/Decoder).
(() => {
  "use strict";
  const g = globalThis;
  const bridge = {
    log: g.__mini_log,
    cap: g.__mini_cap,
    invoke: g.__mini_invoke,
    widgetUpdate: g.__mini_widget_update,
    sleep: g.__mini_sleep,
    uuid: g.__mini_uuid,
    random: g.__mini_random,
    utf8: g.__mini_utf8,
  };
  for (const k of ["__mini_log", "__mini_cap", "__mini_invoke", "__mini_widget_update", "__mini_sleep", "__mini_uuid", "__mini_random", "__mini_utf8"]) {
    delete g[k];
  }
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
      const s = String(input);
      const out = [];
      for (const ch of s) {
        let c = ch.codePointAt(0);
        if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd; // lone surrogate
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
      return new Uint8Array(out);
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
      return bridge.utf8(bytes);
    }
  }
  g.TextEncoder = TextEncoder;
  g.TextDecoder = TextDecoder;

  // Bridge results come back as JSON envelopes: {"ok": value} or {"err": {code, message, detail}}.
  const unwrap = (json) => {
    const r = JSON.parse(json);
    if (r && Object.prototype.hasOwnProperty.call(r, "err")) {
      const e = new Error(r.err.message);
      e.code = r.err.code;
      if (r.err.detail !== undefined) e.detail = r.err.detail;
      throw e;
    }
    return r.ok;
  };
  const toJson = (v) => {
    const s = JSON.stringify(v === undefined ? {} : v);
    return s === undefined ? "{}" : s;
  };

  const run = async (mod, action, inputJson, metaJson) => {
    const meta = JSON.parse(metaJson);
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
      cap: async (capability, op, args) => unwrap(await bridge.cap(String(capability), String(op), toJson(args))),
      invoke: async (target, input) => unwrap(await bridge.invoke(String(target), toJson(input))),
      log: (...args) => bridge.log("info", fmt(args)),
      // Push new WidgetData for one of this app's own widgets (AK19): `await ctx.widgets.update("pinned", data)`. The host checks
      // the data and the 5 s rate limit and answers {accepted, reason?}.
      widgets: Object.freeze({
        update: async (widget, data, input) => unwrap(bridge.widgetUpdate(String(widget), input === undefined ? "" : toJson(input), toJson(data))),
      }),
    });
    const out = await fn.call(self, JSON.parse(inputJson), ctx);
    const s = JSON.stringify(out === undefined ? null : out);
    return s === undefined ? "null" : s;
  };
  Object.defineProperty(g, "__miniRun", { value: run, writable: false, configurable: false, enumerable: false });
})();
