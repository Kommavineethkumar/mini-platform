// @vitest-environment happy-dom
// The line being read stays when the pages become the reading view and back, in the whole App. Only the page view is a stand-in: it
// says where it is and records where it is sent.
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startsOf } from "../src/carryView";
import type { ReaderSession } from "../src/session";
import type { PageScrollerHandle } from "../src/view/PageScroller";
import { fixtureModel } from "./pdf-node";

const h = vi.hoisted(() => ({ sessions: [] as ReaderSession[], kv: new Map<string, unknown>(), slow: 0, where: { page: 4, y: 0.5 }, jumps: [] as unknown[][] }));
vi.mock("@mini/sdk", () => ({ mini: {
  theme: "light", view: { params: {}, slot: "full-page" }, context: { workspace: "ws", account: "ana" },
  on: () => () => {}, handle: () => () => {}, ui: { setTitle() {}, toast() {} }, intents: { initial: () => null, send: async () => ({ ok: true }) },
  typed: () => ({ call: () => new Promise(() => {}) }),
  kv: {
    get: async (k: string) => { if (h.slow) await new Promise((r) => setTimeout(r, h.slow)); return structuredClone(h.kv.get(k)); },
    set: async () => {}, compareExchange: async (k: string, _was: unknown, next: unknown) => { h.kv.set(k, structuredClone(next)); return true; },
  },
} }));
vi.mock("../src/session", async (load) => {
  const m = await load<typeof import("../src/session")>();
  class Reading extends m.ReaderSession {
    constructor() { super(); h.sessions.push(this); }
    fileId() { return Promise.resolve(this.state.name[0]?.repeat(32) ?? ""); }
    show(doc: unknown, model: unknown) {
      this.doc = doc as never; this.startedAt = "asked";
      (this as unknown as { set(p: object): void }).set({ status: "ready", name: "a", title: "a", path: "a.pdf", pages: 1, page: 1, model, generation: this.state.generation + 1 });
    }
  }
  return { ...m, ReaderSession: Reading };
});
vi.mock("../src/api", async (load) => {
  const m = await load<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: async () => ({ prefs: {} }), library: () => new Promise(() => {}), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
vi.mock("../src/view/PageScroller", () => ({ PageScroller: ({ handle }: { handle(x: PageScrollerHandle | null): void }) => {
  useLayoutEffect(() => { handle({ scrollToPage: (n, pos) => { h.jumps.push(pos ? [n, pos] : [n]); }, where: () => h.where }); return () => handle(null); }, []);
  return <div class="pages" />;
} }));
import { App } from "../src/App";

const host = document.createElement("div");
document.body.append(host);
const settle = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const stage = () => { const el = host.querySelector<HTMLElement>("main.stage"); if (!el) throw new Error("No stage"); return el; };
const scroll = async (page: number, y: number) => {
  h.where = { page, y };
  Object.defineProperty(stage(), "clientHeight", { value: 600, configurable: true });
  await act(async () => { stage().dispatchEvent(new Event("wheel")); stage().dispatchEvent(new Event("scroll")); });
};
const press = async (label: string) => { await act(async () => { host.querySelector<HTMLElement>(`button[aria-label="${label}"]`)?.click(); }); await settle(60); };

beforeEach(async () => { h.kv.clear(); h.jumps.length = 0; await act(async () => { render(<App />, host); }); await settle(); });
afterEach(async () => { await act(async () => { render(null, host); }); });

it("keeps the line being read through the reading view and back", async () => {
  const { doc, model } = await fixtureModel("structured-fixture.pdf"), starts = await startsOf(doc, 1, model?.pages[0]?.blocks ?? []);
  // Nothing has a size here, so the reading view says it shows its last paragraph: the pages are left just below where that one starts.
  const end = starts.at(-1)?.y ?? 0, y = end + 0.005;
  expect(end).toBeGreaterThan(0.1);
  await act(async () => { (h.sessions[0] as unknown as { show(d: unknown, m: unknown): void }).show(doc, model); }); await settle();
  await scroll(1, y);
  await settle(250);
  await press("Reading view");
  expect(host.querySelector(".rpage")).not.toBeNull();
  await scroll(1, 0);
  await settle(250);
  await press("Reading view");
  expect(host.querySelector(".rpage")).toBeNull();
  expect(h.jumps.at(-1)).toEqual([1, { y }]);
});
