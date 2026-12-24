// @vitest-environment happy-dom
// Each PDF comes back at the size it was left at, whichever was open in between; a new one takes the size last used.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { ReaderSession } from "../src/session";

const h = vi.hoisted(() => ({ sessions: [] as ReaderSession[], kv: new Map<string, unknown>(), down: false, view: { fit: "", zoom: 0 }, slow: 0 }));
vi.mock("@mini/sdk", () => ({ mini: {
  theme: "light", view: { params: {}, slot: "full-page" }, context: { workspace: "ws", account: "ana" },
  on: () => () => {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {} }, intents: { initial: () => null, send: async () => ({ ok: true }) },
  typed: () => ({ call: () => new Promise(() => {}) }),
  kv: {
    get: async (k: string) => { if (h.slow) await new Promise((r) => setTimeout(r, h.slow)); if (h.down) throw new Error("away"); return structuredClone(h.kv.get(k)); },
    set: async () => {}, compareExchange: async (k: string, _was: unknown, next: unknown) => { h.kv.set(k, structuredClone(next)); return true; },
  },
} }));
vi.mock("../src/session", async (load) => {
  const m = await load<typeof import("../src/session")>();
  class Reading extends m.ReaderSession {
    constructor() { super(); h.sessions.push(this); }
    fileId() { return Promise.resolve(this.state.name[0]?.repeat(32) ?? ""); }
    show(name: string) { this.doc = {} as never; (this as unknown as { set(p: object): void }).set({ status: "ready", name, title: name, path: `${name}.pdf`, pages: 9, page: 1, generation: this.state.generation + 1 }); }
  }
  return { ...m, ReaderSession: Reading };
});
vi.mock("../src/api", async (load) => {
  const m = await load<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: async () => ({ prefs: {} }), library: () => new Promise(() => {}), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
vi.mock("../src/view/PageScroller", () => ({ PageScroller: ({ view }: { view: { fit: string; zoom: number } }) => { h.view = view; return <div class="pages" />; } }));
import { App } from "../src/App";

const host = document.createElement("div");
document.body.append(host);
const settle = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const open = async (name: string) => { await act(async () => { (h.sessions[0] as unknown as { show(n: string): void }).show(name); }); await settle(); };
const press = async (label: string) => { await act(async () => { const b = host.querySelector<HTMLElement>(`button[aria-label="${label}"]`); if (!b) throw new Error(`No ${label}`); b.click(); }); await settle(); };

beforeEach(async () => { h.kv.clear(); h.down = false; h.slow = 0; await act(async () => { render(<App />, host); }); await settle(); });
afterEach(async () => { await act(async () => { render(null, host); }); });

it("opens each PDF at its own size, and one never opened at the size last used", async () => {
  await open("a");
  await press("Larger zoom"); await press("Larger zoom");
  const large = h.view.zoom;
  expect(large).toBeGreaterThan(1.3);
  await open("b");
  expect(h.view.zoom).toBe(large);
  await press("Smaller zoom"); await press("Smaller zoom");
  const small = h.view.zoom;
  expect(small).toBeLessThan(large);
  await open("a");
  expect(h.view.zoom).toBe(large);
  await open("b");
  expect(h.view.zoom).toBe(small);
  // Coming back to a PDF is no choice: the next new one is as the last one changed, not as the last one opened.
  await open("a");
  await open("c");
  expect(h.view.zoom).toBe(small);
  await settle(450);
  expect(JSON.stringify([...h.kv.entries()])).not.toContain(".pdf");
});

it("lets a size chosen while the kept one is still being read stand", async () => {
  await open("a"); await press("Larger zoom"); const once = h.view.zoom; await settle(450);
  await open("b"); await press("Smaller zoom");
  h.slow = 40;
  await open("a"); await press("Larger zoom"); await press("Larger zoom");
  const chosen = h.view.zoom;
  await settle(60);
  expect(h.view.zoom).toBe(chosen);
  expect(chosen).not.toBe(once);
});

it("reads on in the view last used when storage is away", async () => {
  h.down = true;
  await open("a"); await press("Larger zoom");
  const large = h.view.zoom;
  await open("b");
  expect(h.view.zoom).toBe(large);
});
