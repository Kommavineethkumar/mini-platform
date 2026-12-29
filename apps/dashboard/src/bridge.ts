// What the SDK does not expose: the app token (for `GET /api/v1/widgets` and friends) and `view.params`. This is a second,
// read-only listener on the same `window` message channel (CONTRACT § 5). It must be installed before `mini.ready()` so it
// sees `init`. (CHANGE_REQUESTS DB1: `mini.request` / `mini.token`.) Lifecycle goes through the SDK's `mini.on("lifecycle")`.

type Listener<T> = (v: T) => void;

export interface Bridge {
  token(): string | null;
  hostUrl(): string | null;
  onToken(fn: Listener<string>): () => void;
  onViewParams(fn: Listener<unknown>): () => void;
  /** The shell's Suggested widgets (AK10): the cards to draw, sent after `init` and on every change. */
  onSuggestions(fn: Listener<unknown>): () => void;
  /** The goals started here from first run or the command bar (sdk/types/startGoals.ts), sent with the cards. */
  onStarted(fn: Listener<string[]>): () => void;
  /** Dashboard that writes itself (labs.dashwrite): `{on, hints}`, sent after `init` and on every change. */
  onDashWrite(fn: Listener<{ on?: unknown; hints?: unknown }>): () => void;
  /** The widgets of Library apps that are not installed (the catalog shows them; the Dashboard cannot read the catalogue itself). */
  onLibrary(fn: Listener<unknown>): () => void;
  /** Tell the shell what the person pressed on a card, whether the Dashboard is on screen, or to place a widget in its sidebar. */
  send(type: "suggestion.act" | "suggestions.watch" | "widget.place" | "dashwrite.clear" | "calls.show" | "calls.tile", payload: Record<string, unknown>): void;
}

interface Env {
  parent: { postMessage(m: unknown, o: string): void } | null;
  listen(cb: (data: unknown, fromParent: boolean) => void): () => void;
}

const windowEnv = (w: Window): Env => ({
  parent: w.parent === w ? null : w.parent,
  listen(cb) { const h = (e: MessageEvent) => cb(e.data, e.source === w.parent); w.addEventListener("message", h); return () => w.removeEventListener("message", h); },
});

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function createBridge(env: Env = windowEnv(window)): Bridge {
  let token: string | null = null, hostUrl: string | null = null;
  const tokenL = new Set<Listener<string>>(), paramsL = new Set<Listener<unknown>>(), suggL = new Set<Listener<unknown>>(), libL = new Set<Listener<unknown>>();
  let lastLib: unknown, haveLib = false;
  const startL = new Set<Listener<string[]>>();
  let started: string[] = [];
  const dwL = new Set<Listener<{ on?: unknown; hints?: unknown }>>();
  let lastDw: { on?: unknown; hints?: unknown } | undefined;
  let lastCards: unknown, haveCards = false; // the shell sends cards at hello, often before the app subscribes: replay them

  env.listen((data, fromParent) => {
    if (!fromParent || !isObj(data) || data.mini !== 1 || typeof data.type !== "string") return;
    switch (data.type) {
      case "init":
        if (typeof data.token === "string") token = data.token;
        if (typeof data.hostUrl === "string") hostUrl = data.hostUrl.replace(/\/+$/, "");
        break;
      case "token":
        if (typeof data.token === "string") { token = data.token; tokenL.forEach((f) => f(data.token as string)); }
        break;
      case "suggestions":
        lastCards = data.cards; haveCards = true;
        suggL.forEach((f) => f(data.cards));
        started = Array.isArray(data.goals) ? data.goals.filter((g): g is string => typeof g === "string") : [];
        for (const f of startL) f(started);
        break;
      case "dashwrite": {
        const dw = { on: data.on, hints: data.hints };
        lastDw = dw;
        for (const f of dwL) f(dw);
        break;
      }
      case "widgets.library":
        lastLib = data.widgets; haveLib = true;
        libL.forEach((f) => f(data.widgets));
        break;
      case "command":
        if (data.name === "view.params") paramsL.forEach((f) => f((data.args as { params?: unknown } | undefined)?.params));
        break;
    }
  });

  const sub = <T,>(set: Set<Listener<T>>) => (fn: Listener<T>) => { set.add(fn); return () => { set.delete(fn); }; };
  return {
    token: () => token,
    hostUrl: () => hostUrl,
    onToken: sub(tokenL),
    onViewParams: sub(paramsL),
    onSuggestions: (fn) => { const off = sub(suggL)(fn); if (haveCards) fn(lastCards); return off; },
    onStarted: (fn) => { const off = sub(startL)(fn); fn(started); return off; },
    onDashWrite: (fn) => { const off = sub(dwL)(fn); if (lastDw) fn(lastDw); return off; },
    onLibrary: (fn) => { const off = sub(libL)(fn); if (haveLib) fn(lastLib); return off; },
    send: (type, payload) => { env.parent?.postMessage({ ...payload, mini: 1, type }, "*"); },
  };
}

/** How long after a change the tiles are read again, and how far apart two such reads are at least. */
const SOON_MS = 100, EVERY_MS = 3_000;
/** The same after a change in a shared list (a note typed in, a status, a reaction): hardly a tile shows one, and a team makes many. */
const LISTS_EVERY_MS = 30_000;

/**
 * Subscribe only while visible. Each refresh reads every tile again, so a team that keeps changing things gets one now and
 * then one every few seconds, never one per change. The last change is always followed by a refresh.
 * What it starts with counts as such a read: a window that opens says a word to the team itself, and hears it back at once.
 */
export function watchPortal(subscribe: (type: string, fn: (event?: unknown) => void) => () => void, refresh: () => void) {
  let off: (() => void)[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = Infinity, last = 0;
  const stop = () => { clearTimeout(timer); timer = undefined; due = Infinity; };
  return (visible: boolean) => {
    if (!visible) {
      for (const f of off) f(); off = [];
      stop();
    } else if (!off.length) {
      last ||= Date.now();
      const changed = (event?: unknown) => {
        const action = (event as { action?: unknown } | undefined)?.action, now = Date.now();
        const at = Math.max(now + SOON_MS, last + (typeof action === "string" && action.startsWith("collab.") ? LISTS_EVERY_MS : EVERY_MS));
        if (due <= at) return;
        stop();
        due = at;
        timer = setTimeout(() => { stop(); last = Date.now(); refresh(); }, at - now);
      };
      off = [subscribe("portal.invalidate", changed), subscribe("portal.event", changed)];
    }
  };
}
