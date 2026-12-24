// @vitest-environment happy-dom
// A PDF opens again at the line it was left at, in the whole App. Only the page view is a stand-in: it says where it is and
// records where it is sent.
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { spotsKey } from "../src/spot";
import type { ReaderSession } from "../src/session";
import type { PageScrollerHandle } from "../src/view/PageScroller";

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
    show(name: string, page: number, why: "asked" | "saved") {
      this.doc = {} as never; this.startedAt = why;
      (this as unknown as { set(p: object): void }).set({ status: "ready", name, title: name, path: `${name}.pdf`, pages: 9, page, generation: this.state.generation + 1 });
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
const open = async (name: string, page: number, why: "asked" | "saved" = "saved", wait = 5) => {
  await act(async () => { (h.sessions[0] as unknown as { show(n: string, p: number, w: string): void }).show(name, page, why); }); await settle(wait);
};
const stage = () => { const el = host.querySelector<HTMLElement>("main.stage"); if (!el) throw new Error("No stage"); return el; };
const scroll = async (page: number, y: number) => {
  h.where = { page, y };
  Object.defineProperty(stage(), "clientHeight", { value: 600, configurable: true });
  await act(async () => { stage().dispatchEvent(new Event("wheel")); stage().dispatchEvent(new Event("scroll")); });
};
const kept = () => h.kv.get(spotsKey("ana"));

beforeEach(async () => { h.kv.clear(); h.slow = 0; h.jumps.length = 0; await act(async () => { render(<App />, host); }); await settle(); });
afterEach(async () => { await act(async () => { render(null, host); }); });

it("opens a PDF at the line it was left at, and another at the top of its page", async () => {
  await open("a", 4);
  await scroll(4, 0.6);
  await settle(250);
  await open("b", 2); // going to another PDF keeps the first one's place at once
  expect(kept()).toMatchObject([{ page: 4, y: 0.6 }]);
  expect(JSON.stringify(kept())).not.toContain(".pdf");
  expect(h.jumps.at(-1)).toEqual([2]);
  await open("a", 4);
  expect(h.jumps.at(-1)).toEqual([4, { y: 0.6 }]);
});

it("stays at the page that was asked for, or that was kept later than the line", async () => {
  h.kv.set(spotsKey("ana"), [{ id: "a".repeat(32), at: 1, page: 4, y: 0.6 }]);
  await open("a", 4, "asked");
  expect(h.jumps.at(-1)).toEqual([4]);
  await open("a", 5);
  expect(h.jumps.at(-1)).toEqual([5]);
});

it("leaves the person where they went while the place was being read", async () => {
  h.kv.set(spotsKey("ana"), [{ id: "a".repeat(32), at: 1, page: 4, y: 0.6 }]);
  h.slow = 40;
  await open("a", 4, "saved", 0);
  await scroll(4, 0.2);
  await settle(80);
  expect(h.jumps.at(-1)).toEqual([4]);
});
