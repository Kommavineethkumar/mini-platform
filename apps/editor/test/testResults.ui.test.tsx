// @vitest-environment happy-dom
// The last result of each test beside it (Labs, `labsRunErrors`) through the app, with a fake Terminal at the other end of the link.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import type { LastRun } from "@mini/sdk/last-run";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const m = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
  consumed: [] as { id: string; range: string }[], subs: new Map<string, (v: unknown) => void>(), closed: 0, call: vi.fn(async (_n: string, _a: unknown): Promise<unknown> => ({ ok: true })), send: vi.fn(async (_: unknown) => ({ ok: true })), toast: vi.fn(), asks: [] as { action: string; answer(v: unknown): void }[],
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: m, context: { workspace: "ws-run" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: m.toast, toastError: m.toast }, intents: { send: m.send },
  get settings() { return m.settings; },
  link: { consume: (id: string, o: { range: string }) => { if (id === "coding.site") return { on: () => () => {}, call: async () => ({}), close: () => {} }; m.consumed.push({ id, range: o.range }); return { on: (e: string, fn: (v: unknown) => void) => { m.subs.set(e, fn); return () => { m.subs.delete(e); }; }, call: m.call, close: () => { m.closed++; } }; } },
  on: (name: string, fn: (v: unknown) => void) => { const set = m.heard.get(name) ?? new Set(); m.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  capabilities: async () => ({ "host.pty": { available: true } }), actions: { list: async () => [{ appId: "dev.mini.terminal", id: "terminal.task.run.v1" }] },
  call: (action: string) => new Promise((answer) => { m.asks.push({ action, answer }); }),
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));

const CART = 'import { describe, it } from "vitest";\ndescribe("cart", () => {\n  it("adds up", () => {\n    total([]);\n  });\n  it("is a number", () => {\n    total([1]);\n  });\n});\nit("adds up", () => {});\n';
const FILES: Record<string, string> = { "cart.test.ts": CART, "package.json": '{ "devDependencies": { "vitest": "3" } }' };
const slow = { timeout: 5000 };
let root: HTMLDivElement, mtime = 1000;
const HOME = "/home/pat/shop";
const CART_AT = `${HOME}/cart.test.ts`;
const run = (id: string, tests: LastRun["tests"], o: Partial<LastRun> = {}): LastRun => ({ id, command: "npm test", folder: HOME, endedAt: Date.now() - 125_000, took: 1000, exit: 1, errors: 0, warnings: 0, left: null, tries: 1, running: false, files: [], ...(tests ? { tests } : {}), ...o });
const FAILED: LastRun["tests"] = { failed: 1, list: [{ name: "cart > adds up", path: CART_AT, line: 4, words: "expected 6 to be 5" }], whole: [CART_AT] };
const results = () => [...root.querySelectorAll<HTMLElement>(".cm-test-result")].map((e) => `${e.closest(".cm-line")?.textContent?.match(/"(.*)"/)?.[1]}: ${e.getAttribute("aria-label")}`);
const seen = (want: string[]) => vi.waitFor(() => expect(results()).toEqual(want), slow);
const tell = async (r: LastRun | null) => { await act(async () => { m.subs.get("status")?.({ state: "up" }); m.subs.get("state")?.({ v: 1, run: r }); await new Promise((x) => setTimeout(x, 20)); }); };
const flip = async (on: boolean) => { m.settings = { labsRunErrors: on }; await act(async () => { for (const fn of [...(m.heard.get("settings") ?? [])]) fn(m.settings); }); };
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); root.querySelector<HTMLElement>(".cm-content")?.blur(); });
const front = (name: string) => vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull(), slow);
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  await act(async () => { row()?.click(); });
  await front(name); await settle();
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };

beforeEach(() => {
  m.heard.clear(); m.subs.clear(); m.consumed = []; m.closed = 0; mtime = 1000;
  for (const f of [m.call, m.send, m.toast, m.write]) f.mockClear();
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  m.settings = { labsRunErrors: true };
  m.list.mockResolvedValue(Object.keys(FILES).map((name) => ({ name, kind: "file" })));
  m.stat.mockImplementation(async (p: string) => {
    if (p === WORKSPACE || p === HOME) return { exists: true, kind: "dir", name: "shop", size: 1, mtime: 1 };
    if (p.startsWith("/")) throw new Error("outside");
    return { exists: true, kind: "file", size: 1, mtime };
  });
  m.read.mockImplementation(async (p: string) => FILES[p.replace(`${WORKSPACE}/`, "")]);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); vi.restoreAllMocks(); });


it("shows how each test went in the last run, in words, and only what the run says", async () => {
  await mount(); await open("cart.test.ts");
  expect(results()).toEqual([]);
  await tell(run("a", FAILED));
  await seen(["adds up: Failed in the last run, 2 minutes ago", "is a number: Passed in the last run, 2 minutes ago", "adds up: Passed in the last run, 2 minutes ago"]);
  expect(root.querySelector<HTMLElement>(".cm-test-result")?.title).toContain("expected 6 to be 5");
  // Only the failed one again, and it passes: the others keep what they had.
  await tell(run("b", { failed: 0, whole: [], list: [{ name: "cart > adds up", path: CART_AT, passed: true }] }, { exit: 0, endedAt: Date.now() }));
  await seen(["adds up: Passed in the last run, just now", "is a number: Passed in an earlier run, 2 minutes ago", "adds up: Passed in an earlier run, 2 minutes ago"]);
}, 20_000);

it("a test whose lines are edited says so, one that only moves keeps its result, and a newer run settles it", async () => {
  await mount(); await open("cart.test.ts"); await tell(run("a", FAILED));
  await vi.waitFor(() => expect(results()).toHaveLength(3), slow);
  const v = editor();
  await act(async () => { v.dispatch({ changes: { from: 0, insert: "// new\n" } }); });
  expect(results()[0]).toBe("adds up: Failed in the last run, 2 minutes ago");
  await act(async () => { v.dispatch({ changes: { from: v.state.doc.line(5).to, insert: " // ok" } }); });
  expect(results()).toEqual(["adds up: Changed since the last run", "is a number: Passed in the last run, 2 minutes ago", "adds up: Passed in the last run, 2 minutes ago"]);
}, 20_000);

it("says nothing of a file written after the run, of an incomplete run's other tests, or once switched off", async () => {
  mtime = Date.now();
  await mount(); await open("cart.test.ts"); await tell(run("a", FAILED)); await settle();
  expect(results()).toEqual([]);
  await tell(run("b", { failed: 9, whole: [], list: FAILED?.list ?? [] }, { endedAt: Date.now() + 5000 }));
  await seen(["adds up: Failed in the last run, just now"]);
  await flip(false); await seen([]);
}, 20_000);

it("counts tests in the status bar", async () => {
  await mount(); await open("cart.test.ts"); await tell(run("a", FAILED));
  expect(root.querySelector(".ed-lastrun")?.textContent).toBe("Last run: 1 test failed");
}, 20_000);
