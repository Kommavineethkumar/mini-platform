// @vitest-environment happy-dom
// What showing the Dashboard again costs the host: the real `main.tsx` wiring and the real Store, with every host call
// counted. Showing it re-reads what may have changed (inbox, widgets list, org) and refreshes only widgets that went
// stale; a real Portal change still re-reads every widget past the host's cache.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { HostApi, HostWidget } from "../src/client";
import type { Doc, WidgetDecl } from "../src/core/types";

const W = 6;
const decls: WidgetDecl[] = Array.from({ length: W }, (_, i) => ({ appId: "dev.mini.notes", appName: "Notes", id: `w${i}`, title: `W${i}`, action: `notes.w${i}.v1`, sizes: ["s", "m"], defaultSize: "s", refreshSec: 300 }));
const docOf = (ids: string[]): Doc => ({ v: 1, items: ids.map((id, i) => ({ id: `i${i}`, ref: { t: "app" as const, app: "dev.mini.notes", widget: id }, size: "s" as const })), customs: {}, edited: true, seeded: [] });

const h = vi.hoisted(() => ({
  listeners: new Map<string, Set<(data: unknown) => void>>(),
  context: { workspace: "ws-a" } as { workspace: string; org?: string },
  data: new Map<string, unknown>(),
  calls: [] as string[],
  policy: { org: "o", policy: { dashboard: { inlineApprovals: "person" } } } as unknown,
  team: {} as Record<string, unknown>,
  host: null as unknown,
}));

vi.mock("@mini/kit", () => ({ mayWriteHere: () => true, watchProjectHere: () => () => {} }));
vi.mock("../src/styles.css", () => ({}));
vi.mock("../src/ui/App", () => ({ App: () => null }));
vi.mock("../src/ui/Redacted", () => ({ wireAudience: () => {} }));
vi.mock("../src/ui/Suggested", () => ({ watchSuggestions: () => {}, wireSuggestions: () => {} }));
vi.mock("../src/host", () => ({ createHost: () => h.host }));
vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()), createBridge: () => ({ onLibrary: () => {}, onStarted: () => () => {}, onDashWrite: () => () => {}, send: () => {} }) }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: async () => ({}), settings: {},
  handle: () => () => {}, // Copy as call (ui/pastedTile.ts) answers the shell through a handler
  get context() { return h.context; },
  kv: {
    async get(k: string, ws: string) { h.calls.push("kv.get"); return structuredClone(h.data.get(`${ws}/${k}`) ?? null); },
    async set(k: string, v: unknown, ws: string) { h.calls.push("kv.set"); h.data.set(`${ws}/${k}`, structuredClone(v)); },
    async list(prefix: string, ws: string) { h.calls.push("kv.list"); return [...h.data.keys()].filter((k) => k.startsWith(`${ws}/${prefix}`)).map((k) => k.slice(ws.length + 1)); },
  },
  on: (type: string, fn: (data: unknown) => void) => {
    const set = h.listeners.get(type) ?? new Set();
    h.listeners.set(type, set);
    set.add(fn);
    return () => set.delete(fn);
  },
} }));

const ok = (): HostWidget => ({ status: "ok", data: { kind: "metric", value: 1 }, updatedAt: 1 });
const counting: HostApi = {
  async widgets() { h.calls.push("widgets"); return { decls, source: "widgets" }; },
  async actions() { return []; },
  async invokeRead(a) { h.calls.push(`invoke:${a}`); return {}; },
  async invokePerson() { return {}; },
  async activity() { h.calls.push("activity"); return []; },
  async requests() { h.calls.push("requests"); return { ok: true, requests: [] }; },
  async summary() { h.calls.push("summary"); return { count: 0, apps: [], sessions: null, source: "actions" }; },
  async policy() { h.calls.push("policy"); return structuredClone(h.policy); },
  async orgConfig() { h.calls.push("orgConfig"); return { values: structuredClone(h.team) }; },
  async widgetRead(_app, widget, _input, force) { h.calls.push(`read:${widget}:${force ? "forced" : "cached"}`); return ok(); },
  async widgetWatch() { h.calls.push("watch"); },
  appIconUrl: () => "",
  openView: () => {},
  async askAgent() { return "intent"; },
  toast: () => {},
};
h.host = counting;

const emit = (type: string, data?: unknown) => { for (const fn of h.listeners.get(type) ?? []) fn(data); };
const settle = () => vi.advanceTimersByTimeAsync(0);
const count = (p: RegExp) => h.calls.filter((c) => p.test(c)).length;
const reads = () => count(/^read:/), forced = () => count(/^read:.*:forced$/);
/** Hide for `parkedMs`, show, and let the resume's work finish. */
async function cycle(parkedMs: number) {
  emit("visibility", false); await settle();
  await vi.advanceTimersByTimeAsync(parkedMs);
  emit("visibility", true); await settle(); await settle();
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  h.data.set("ws-a/dashboard.v1", docOf(decls.map((d) => d.id)));
  h.data.set("ws-b/dashboard.v1", docOf(["w0"]));
  document.body.innerHTML = '<div id="app"></div>';
  await import("../src/main");
  await vi.waitFor(async () => { await settle(); expect(reads()).toBe(W); });
});
afterAll(() => { vi.useRealTimers(); });
beforeEach(async () => {
  h.context.workspace = "ws-a";
  h.policy = { org: "o", policy: { dashboard: { inlineApprovals: "person" } } };
  h.team = {};
  await cycle(0);
  await vi.advanceTimersByTimeAsync(21_000); // past the widgets-list throttle
  h.calls.length = 0;
});

it("20 quick show/hide cycles with nothing changed: no forced widget reads, the org read once per show", async () => {
  for (let i = 0; i < 20; i++) await cycle(2_000);
  const perResume = h.calls.length / 20;
  console.info(`[resume-cost] 20 cycles: ${reads()} widget reads (${forced()} forced), ${h.calls.length} host+kv calls, ${perResume.toFixed(1)} per resume; widgets() ${count(/^widgets$/)}, policy ${count(/^policy$/)}`);
  expect(forced()).toBe(0);
  expect(reads()).toBe(0);
  expect(count(/^policy$/)).toBe(20);
  expect(count(/^orgConfig$/)).toBe(20);
});

it("a widget that Mini read again is asked for by itself, from the host's cache, also when that was while the Dashboard was hidden", async () => {
  emit("widget.changed", { app: "dev.mini.notes", widget: "w2" }); await settle();
  expect(h.calls).toEqual(["read:w2:cached"]);
  // Another app's widget of the same name, one that is not here, and a word that is not one.
  for (const e of [{ app: "local.desk", widget: "w2" }, { app: "dev.mini.notes", widget: "w99" }, {}]) emit("widget.changed", e);
  await settle();
  expect(reads()).toBe(1);
  emit("visibility", false); await settle();
  emit("widget.changed", { app: "dev.mini.notes", widget: "w3" }); await settle();
  expect(reads()).toBe(1);
  emit("visibility", true); await settle(); await settle();
  expect(h.calls.filter((c) => c.startsWith("read:"))).toEqual(["read:w2:cached", "read:w3:cached"]);
});

it("a long park still refreshes the widgets that went stale, from the host's cache", async () => {
  await cycle(200_000);
  console.info(`[resume-cost] long park: ${reads()} reads (${forced()} forced)`);
  expect(reads()).toBe(W);
  expect(forced()).toBe(0);
});

it("a policy change while parked re-reads every widget past the host cache", async () => {
  emit("visibility", false); await settle();
  h.policy = { org: "o", policy: { dashboard: { inlineApprovals: "off" } } };
  emit("visibility", true); await settle(); await settle();
  expect(forced()).toBe(W);
});

it("a team layout change while parked re-reads past the host cache", async () => {
  emit("visibility", false); await settle();
  h.team = { layoutMode: "fixed", layout: { items: ["app:dev.mini.notes:w1", "app:dev.mini.notes:w2"] } };
  emit("visibility", true); await settle(); await settle();
  expect(forced()).toBeGreaterThan(0);
  h.team = {};
  await cycle(0);
});

it("a real Portal change while shown still forces every widget", async () => {
  emit("portal.invalidate");
  await vi.advanceTimersByTimeAsync(150); await settle();
  expect(forced()).toBe(W);
});

it("a `context` event while parked in the same workspace owes one widgets-list ask, no reload", async () => {
  emit("visibility", false); await settle();
  await vi.advanceTimersByTimeAsync(1_000);
  h.calls.length = 0;
  emit("context"); emit("apps.changed"); await settle();
  expect(h.calls).toEqual([]);
  emit("visibility", true); await settle(); await settle();
  console.info(`[resume-cost] parked context, same workspace: ${h.calls.length} calls, ${reads()} reads (${forced()} forced), widgets() ${count(/^widgets$/)}, policy ${count(/^policy$/)}, kv.get ${count(/^kv\.get$/)}`);
  expect(count(/^widgets$/)).toBe(1);
  expect(count(/^policy$/)).toBe(1);
  expect(count(/^kv\.get$/)).toBeLessThanOrEqual(1); // the inbox pull's legacy key; the dashboard doc is not re-read
  expect(reads()).toBe(0);
});

it("apps installed while parked are asked for once on return, even inside the 20 s throttle", async () => {
  emit("visibility", true); await settle(); // a fresh ask just happened in beforeEach's cycle; stay inside 20 s
  emit("visibility", false); await settle();
  emit("apps.changed");
  emit("visibility", true); await settle(); await settle();
  expect(count(/^widgets$/)).toBe(1);
});

it("nothing owed inside the throttle: showing it does not ask for the widgets list", async () => {
  await cycle(0);
  h.calls.length = 0;
  await cycle(1_000);
  expect(count(/^widgets$/)).toBe(0);
});

it("a `context` event that switched workspace while parked reloads once, without the resume's own reads on top", async () => {
  emit("visibility", false); await settle();
  h.context.workspace = "ws-b";
  emit("context");
  emit("visibility", true); await settle(); await settle(); await settle();
  console.info(`[resume-cost] parked context, new workspace: ${h.calls.length} calls, ${reads()} reads (${forced()} forced), widgets() ${count(/^widgets$/)}, policy ${count(/^policy$/)}`);
  expect(count(/^widgets$/)).toBe(1);
  expect(count(/^policy$/)).toBe(1);
  expect(count(/^orgConfig$/)).toBe(1);
  expect(reads()).toBe(1); // ws-b's one widget, read once
  h.context.workspace = "ws-a";
  emit("context"); await settle(); await settle();
});
