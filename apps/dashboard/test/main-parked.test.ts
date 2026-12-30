// @vitest-environment happy-dom
// A parked Dashboard (the shell says `visible: false`; `document.hidden` stays false) does no host work for events: the
// work they ask for happens once when it is shown again. (What showing it costs the host, with the real Store: resume-cost.test.ts.)
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  watchStart: vi.fn((..._args: unknown[]) => () => {}),
  listeners: new Map<string, (data: unknown) => void>(),
  store: null as null | {
    calls: { load: number; declsForced: number; declsResume: number; inbox: number; owe: number };
    hidden: boolean;
  },
}));

vi.mock("@mini/kit", () => ({ watchProjectHere: () => () => {} }));
vi.mock("../src/styles.css", () => ({}));
vi.mock("../src/ui/App", () => ({ App: () => null }));
vi.mock("../src/ui/Redacted", () => ({ wireAudience: () => {} }));
vi.mock("../src/ui/Suggested", () => ({ watchSuggestions: () => {}, wireSuggestions: () => {} }));
vi.mock("../src/host", () => ({ createHost: () => ({}) }));
vi.mock("../src/startPublisher", () => ({ watchStart: (...a: unknown[]) => h.watchStart(...a) })); // the Browser's note is not what this file is about; only that it is wired
vi.mock("../src/client", () => ({ explain: String, parseWidgets: () => [] }));
vi.mock("../src/bridge", () => ({ createBridge: () => ({ onLibrary: () => {}, onStarted: () => () => {}, onDashWrite: () => () => {}, send: () => {} }), watchPortal: () => () => {} }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: async () => ({}), kv: {}, settings: {}, context: { workspace: "ws-a" },
  handle: () => () => {}, // Copy as call (ui/pastedTile.ts) answers the shell through a handler
  on: (type: string, fn: (data: unknown) => void) => { h.listeners.set(type, fn); return () => h.listeners.delete(type); },
} }));
// The real Store's visibility bookkeeping (hidden while any reason holds; showing again pulls the inbox and re-asks for
// widgets, throttled unless owed), with the host work it would do counted instead of done.
vi.mock("../src/dashWriter", () => ({ DashWriter: class { visible() {} fromShell() {} } }));
vi.mock("../src/store", () => ({ Store: class {
  calls = { load: 0, declsForced: 0, declsResume: 0, inbox: 0, owe: 0 };
  library = { value: [] as unknown[] };
  pins = { pane: "", receive: async () => {} };
  minute = { value: 0 };
  scheduler = { pause: () => {} };
  toShell?: unknown;
  private hiddenBy = new Set<string>();
  constructor() { h.store = this; }
  get hidden() { return this.hiddenBy.size > 0; }
  setHidden(reason: string, hidden: boolean) {
    const was = this.hidden;
    if (hidden) this.hiddenBy.add(reason); else this.hiddenBy.delete(reason);
    if (was && !this.hidden) { void this.pullInbox(); void this.refreshDecls(true, false); }
  }
  async load() { this.calls.load++; }
  async refreshDecls(_resync = true, force = true) { if (force) this.calls.declsForced++; else this.calls.declsResume++; }
  async pullInbox() { this.calls.inbox++; }
  oweDecls() { this.calls.owe++; }
  expireBoardScope() {}
  async portalChanged() {}
  async flush() {}
  focused() {}
  setMine() {}
} }));

const emit = (type: string, data?: unknown) => { const fn = h.listeners.get(type); if (!fn) throw new Error(`no listener for ${type}`); fn(data); };
const store = () => { if (!h.store) throw new Error("no store yet"); return h.store; };
const zero = () => { const c = store().calls; c.load = c.declsForced = c.declsResume = c.inbox = c.owe = 0; };
const own = { activity: { appId: "dev.mini.dashboard" } };

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  await import("../src/main");
  await vi.waitFor(() => expect(store().calls.load).toBe(1));
});
beforeEach(() => { emit("visibility", true); zero(); });

it("events while parked cost nothing; showing it again does the resume's own work once, with no reload on top", () => {
  emit("visibility", false);
  expect(document.hidden).toBe(false);
  expect(store().hidden).toBe(true);
  for (let i = 0; i < 3; i++) { emit("context"); emit("apps.changed"); emit("activity.appended", own); }
  // `context` and `apps.changed` only mark the widgets ask as owed (the Store reloads on show if the workspace changed).
  expect(store().calls).toEqual({ load: 0, declsForced: 0, declsResume: 0, inbox: 0, owe: 6 });

  emit("visibility", true);
  // The resume's own inbox pull and one widget ask (past the throttle, since it is owed); nothing from main on top.
  expect(store().calls).toEqual({ load: 0, declsForced: 0, declsResume: 1, inbox: 1, owe: 6 });
  emit("visibility", true);
  expect(store().calls.declsResume).toBe(1);
});

it("apps installed while parked are asked for once on return, past the 20 s throttle", () => {
  emit("visibility", false);
  emit("apps.changed"); emit("apps.changed");
  expect(store().calls.declsForced).toBe(0);
  emit("visibility", true);
  expect(store().calls).toEqual({ load: 0, declsForced: 0, declsResume: 1, inbox: 1, owe: 2 });
});

it("nothing owed: showing it again does only the resume's own work", () => {
  emit("visibility", false);
  emit("activity.appended", own);
  emit("visibility", true);
  expect(store().calls).toEqual({ load: 0, declsForced: 0, declsResume: 1, inbox: 1, owe: 0 });
});

it("while shown, events act at once as before", () => {
  emit("context"); emit("apps.changed"); emit("activity.appended", own); emit("activity.appended", { activity: { appId: "other" } });
  expect(store().calls).toEqual({ load: 1, declsForced: 1, declsResume: 0, inbox: 1, owe: 0 });
});

it("hidden for another reason too (the window): the owed work waits for both", () => {
  emit("visibility", false);
  emit("context");
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  emit("visibility", true);
  expect(store().calls).toEqual({ load: 0, declsForced: 0, declsResume: 0, inbox: 0, owe: 1 });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  document.dispatchEvent(new Event("visibilitychange"));
  expect(store().calls).toEqual({ load: 0, declsForced: 0, declsResume: 1, inbox: 1, owe: 1 });
});

it("counts as hidden once its page goes away, so the host stops refreshing its widgets, and as shown if the page comes back", () => {
  window.dispatchEvent(new Event("pagehide"));
  expect(store().hidden).toBe(true);
  window.dispatchEvent(new Event("pageshow"));
  expect(store().hidden).toBe(false);
});

it("keeps the Browser's note: watchStart is wired once, with the store and the current workspace", () => {
  expect(h.watchStart).toHaveBeenCalledTimes(1);
  const [source, kv, opts] = h.watchStart.mock.calls[0] as [unknown, unknown, { workspace: () => string }];
  expect(source).toBe(store());
  expect(kv).toBeDefined();
  expect(opts.workspace()).toBe("ws-a");
});
