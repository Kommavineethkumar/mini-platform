// What an app's own code threw, where the browser will not say. An app's page is sandboxed with an opaque origin, and WebKit (Mini's
// window on macOS and Linux) hides the words of an error that a listener, a timer or a frame callback of such a page throws: the
// window hears "Script error." with no error object, file or line, for a real failure and for the browser's own resize note alike.
// The sandbox stays as it is. The page looks at what its own callbacks throw, from inside, on the way past: each error is noted and
// thrown on, so the browser does with it what it always did, and nothing leaves the page here (`faults.ts` decides what is reported).
//
// Runs once a page, as the SDK is made and so before the app's own code, and only where words are hidden. A callback that was
// handed over before that, or by a way not listed here, keeps "Script error.".

export interface Thrown {
  /** What the callback that just failed threw, once. Null when none did. */
  take: () => { error: unknown } | null;
  /** True once when the hidden error now being told of is the browser's resize note, which is no fault. */
  isResizeNote: () => boolean;
}

type Page = Window & typeof globalThis;
type Fn = (this: unknown, ...args: unknown[]) => unknown;

const watched = new WeakMap<Window, Thrown>();

/** WebKit, in a page with an opaque origin. Every Chromium says AppleWebKit/537.36, and keeps the words of an app's errors. */
const hidesWords = (win: Page): boolean => win.origin === "null" && /AppleWebKit\/(?!537\.36)/.test(win.navigator?.userAgent ?? "");

/** Interfaces whose `on…` handlers an app sets (`button.onclick = …`). */
const HANDLED = ["HTMLElement", "SVGElement", "Document", "XMLHttpRequestEventTarget", "XMLHttpRequest", "WebSocket", "EventSource", "MessagePort", "BroadcastChannel", "Worker", "FileReader", "MediaRecorder", "MediaQueryList", "AbortSignal"];

/** The watch over `win`, when there is one (see `watchThrown`). */
export const thrownIn = (win: Window): Thrown | undefined => watched.get(win);

/** Starts noting what the callbacks of this page throw. Does nothing where the browser says it itself, and once a page. */
export function watchThrown(win: Page | null | undefined): void {
  if (!win || watched.has(win) || !hidesWords(win)) return;
  const later = win.setTimeout;
  let last: { error: unknown } | null = null;
  const made = new WeakMap<object, Fn>();
  const own = new WeakMap<object, unknown>();
  /** `f` as the browser is given it: the same one for the same `f`, so that adding it twice or taking it away goes on working. */
  const guard = <T>(f: T): T => {
    const object = typeof f === "object" && f !== null;
    if (typeof f !== "function" && !object) return f;
    const had = made.get(f as object);
    if (had) return had as T;
    const run: Fn = function (this: unknown, ...args) {
      // A listener may be an object with `handleEvent`, looked up at each event.
      try { return object ? (f as unknown as { handleEvent: Fn }).handleEvent(...args) : Reflect.apply(f as unknown as Fn, this, args); }
      catch (error) {
        // The window is told at once, by an event whose listeners run through here too. Nobody listening leaves it for no later error.
        const mine = { error };
        last = mine;
        later(() => { if (last === mine) last = null; }, 0);
        throw error;
      }
    };
    made.set(f as object, run);
    own.set(run, f);
    return run as T;
  };

  const target = win.EventTarget.prototype;
  const { addEventListener: add, removeEventListener: remove } = target;
  target.addEventListener = function (this: EventTarget, type, f, options) { return add.call(this, type, guard(f), options); };
  target.removeEventListener = function (this: EventTarget, type, f, options) {
    remove.call(this, type, f, options); // one added before this began
    const had = f && made.get(f);
    if (had) remove.call(this, type, had, options);
  };

  const calls = win as unknown as Record<string, Fn | undefined>;
  for (const name of ["setTimeout", "setInterval", "requestAnimationFrame", "queueMicrotask"]) {
    const native = calls[name];
    if (native) calls[name] = function (this: unknown, f, ...rest) { return Reflect.apply(native, this, [typeof f === "function" ? guard(f) : f, ...rest]); };
  }

  // The resize note comes at most once a frame, straight after that frame's resize callbacks and before any other work. The error of
  // a callback that threw is told first, and is in `last`.
  let due = false, settling = false;
  const settle = () => { settling = false; due = false; };
  const observed = (f: Fn): Fn => function (this: unknown, ...args) {
    due = true;
    if (!settling) { settling = true; later(settle, 0); } // the next task: the frame, and its note, are over
    return Reflect.apply(f, this, args);
  };
  const makers = win as unknown as Record<string, (new (...args: never[]) => object) | undefined>;
  for (const name of ["ResizeObserver", "MutationObserver", "IntersectionObserver"]) {
    const Native = makers[name];
    if (Native) makers[name] = new Proxy(Native, {
      construct: (t, [f, ...rest]: unknown[], self) => Reflect.construct(t, [typeof f !== "function" ? f : name === "ResizeObserver" ? observed(guard(f as Fn)) : guard(f), ...rest], self),
    });
  }

  for (const on of [win, ...HANDLED.map((name) => makers[name]?.prototype as object | undefined)]) {
    if (!on) continue;
    for (const [name, d] of Object.entries(Object.getOwnPropertyDescriptors(on))) {
      const { get, set } = d;
      if (!name.startsWith("on") || !get || !set || !d.configurable) continue;
      Object.defineProperty(on, name, { ...d,
        get(this: unknown) { const f = get.call(this); return own.get(f as object) ?? f; },
        set(this: unknown, f: unknown) { set.call(this, typeof f === "function" ? guard(f) : f); } });
    }
  }

  watched.set(win, {
    take: () => { const was = last; last = null; return was; },
    isResizeNote: () => { const was = due; due = false; return was; },
  });
}
