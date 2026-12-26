// A job Mini was closed on goes on although the person came back to another app: the Agent is opened out of sight, once.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { SbEntry } from "./sidebarModel";

beforeAll(async () => {
  const mem = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  vi.stubGlobal("location", { search: "", origin: "http://127.0.0.1:7410" });
  vi.stubGlobal("window", { innerWidth: 1400, innerHeight: 900, matchMedia: undefined, addEventListener() {}, location: { search: "" } });
  vi.stubGlobal("document", { documentElement: { classList: { toggle() {} }, style: {}, dataset: {}, setAttribute() {}, removeAttribute() {}, getAttribute: () => null }, addEventListener() {}, visibilityState: "visible" });
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", text: async () => "{}" }));
  await import("./jobsAtStart");
}, 60_000);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const AGENT = "dev.mini.agent";
const app = (enabled = true) => ({
  id: AGENT, version: "1.0.0", enabled, required: false, source: "local", sha256: "", installedAt: 0, dir: "", scope: { kind: "user" },
  manifest: { schema: "mini.app/v1", id: AGENT, name: "Agent", version: "1.0.0", category: "agent", publisher: { id: "mini", name: "Mini" }, entry: { ui: "ui/index.html" }, actions: [], capabilities: [],
    views: [{ id: "main", title: "Agent", slots: ["pane"], default: "pane", keepAlive: true }] },
}) as never;
const row = (over: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id: "run:1", kind: "run", title: "Working…", state: { agent: true, loading: true }, ...over });

async function setup(rows: SbEntry[], installed = [app()]) {
  const [s, f, sb, j] = await Promise.all([import("./store"), import("./frames"), import("./sidebar"), import("./jobsAtStart")]);
  s.apps.value = installed;
  s.layout.value = { mode: 1, items: [] };
  f.parked.value = [];
  sb.sidebarEntries.value = rows;
  sb.sidebarLoaded.value = true;
  return { s, f, sb, j };
}

it("opens the Agent out of sight for a job that was under way, and only once", async () => {
  const { s, f, j } = await setup([row()]);
  expect(j.openAgentForJobs()).toBe(true);
  expect(f.parked.value.map((p) => [p.item.appId, p.item.viewId])).toEqual([[AGENT, "main"]]);
  expect(s.layout.value.items).toEqual([]);
  expect(j.openAgentForJobs()).toBe(false);
  // Opening the Agent brings that very view to the front.
  f.startFrameLifecycle();
  const id = f.parked.value[0].item.id;
  expect(s.openView({ appId: AGENT })).toBe(id);
});

it("leaves things alone when nothing was under way, an Agent view is there, or the list was not read", async () => {
  for (const rows of [[], [row({ kind: "chat" })], [row({ state: { unread: true } })], [row({ appId: "dev.mini.recipes" })]]) {
    const { f, j } = await setup(rows);
    expect(j.openAgentForJobs()).toBe(false);
    expect(f.parked.value).toEqual([]);
  }
  const there = await setup([row()]);
  there.s.layout.value = { mode: 1, items: [{ id: "v1", appId: AGENT, viewId: "main", slot: "pane" }] };
  expect(there.j.openAgentForJobs()).toBe(false);
  const unread = await setup([row()]);
  unread.sb.sidebarLoaded.value = false;
  expect(unread.j.openAgentForJobs()).toBe(false);
  expect((await setup([row()], [app(false)])).j.openAgentForJobs()).toBe(false);
});

it("waits until a silent owner counts as gone", async () => {
  const { f, j } = await setup([row()]);
  j.startJobsAtStart();
  await vi.advanceTimersByTimeAsync(j.JOBS_WAIT_MS - 1);
  expect(f.parked.value).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(f.parked.value).toHaveLength(1);
});
