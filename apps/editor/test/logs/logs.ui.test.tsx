// @vitest-environment happy-dom
// "Read a log file" (Labs) through the app: which files show as one, a file too large for the text editor, what leads back to
// the text, and the switch off, which leaves the Editor as it was. Drawing, scrolling and dragging are checked in a browser
// (tools/e2e/labs-logview.e2e.mjs).
import { EditorView } from "@codemirror/view";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../../src/App";
import { JAVA } from "./samples";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), fetchBlobRange: vi.fn(), listeners: new Set<(s: Record<string, unknown>) => void>(), settings: {} as Record<string, unknown> }));
vi.mock("../../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, intents: { send: async () => ({ ok: true }) }, context: { workspace: "ws-log" }, get settings() { return mocks.settings; },
  kv: { get: async () => undefined, set: async () => {} },
  on: (name: string, fn: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.listeners.add(fn); return () => { mocks.listeners.delete(fn); }; },
  handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} },
} }));

const BIG = JAVA.repeat(1800);
const FILES: Record<string, string> = { "server.log": JAVA, "big.log": BIG, "said.txt": JAVA, "notes.txt": "Milk\nBread\nTea\n", "OrderService.java": `${"\n".repeat(50)}` };
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const text = (p: string) => FILES[p.slice(p.lastIndexOf("/") + 1)] ?? "";
let root: HTMLDivElement;
const start = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const open = async (name: string) => {
  await vi.waitFor(() => expect(root.querySelector(`.trow[title="${name}"]`)).not.toBeNull());
  await act(async () => { must(root.querySelector<HTMLElement>(`.trow[title="${name}"]`)).click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs .tab[data-on="true"][title="${name}"]`)).not.toBeNull());
};
const tab = (label: string, set = "View") => [...root.querySelectorAll<HTMLElement>(`[aria-label="${set}"] [role="tab"]`)].find((b) => b.textContent === label);
const rows = () => [...root.querySelectorAll('.lg [role="treeitem"]')].map((r) => r.getAttribute("aria-label") ?? "");
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 160)); });

beforeEach(() => {
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  mocks.settings = { labsLogView: true }; mocks.listeners.clear(); mocks.write.mockReset(); mocks.fetchBlobRange.mockReset();
  mocks.list.mockResolvedValue(Object.keys(FILES).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: text(p).length, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => text(p));
  mocks.fetchBlobRange.mockImplementation(async (p: string, r: { start: number; end: number }) => new Response(new TextEncoder().encode(text(p)).slice(r.start, r.end + 1), { status: 206 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); localStorage.clear(); });

it("with the switch off a log is a file like any other", async () => {
  mocks.settings = {};
  await start(); await open("server.log");
  expect(tab("Log")).toBeUndefined();
  await open("big.log");
  expect(root.textContent).toContain("is too large to edit here");
  expect(root.querySelector(".lg")).toBeNull();
  expect(mocks.fetchBlobRange).not.toHaveBeenCalled();
});
it("a .log opens as its entries, Edit shows the text, and nothing is written", async () => {
  await start(); await open("server.log");
  await vi.waitFor(async () => { await settle(); expect(rows().length).toBe(5); });
  expect(rows()[1]).toBe("14:02:11, Error, Payment for order 1841 failed after 3012 ms, 7 more lines");
  await act(async () => { must(tab("Problems", "Show")).click(); });
  expect(root.querySelector(".lg-kind-w")?.textContent).toBe("Payment for order … failed after … ms");
  await act(async () => { must(tab("Edit")).click(); });
  await vi.waitFor(() => expect(root.querySelector(".lg")).toBeNull());
  await act(async () => { must(tab("Log")).click(); });
  await vi.waitFor(() => expect(root.querySelector(".lg-kind")).not.toBeNull());
  expect(mocks.write).not.toHaveBeenCalled();
});
it("a file too large for the text editor opens, with only the rows in view in the page", async () => {
  expect(BIG.length).toBeGreaterThan(2 * 1024 * 1024);
  await start(); await open("big.log");
  await vi.waitFor(async () => { await settle(); expect(root.querySelector('.lg [role="treeitem"]')?.getAttribute("aria-setsize")).toBe("9000"); }, { timeout: 8000 });
  expect(rows().length).toBeLessThan(80);
  expect(root.textContent).not.toContain("too large");
  expect(mocks.read.mock.calls.some(([p]) => String(p).endsWith("big.log"))).toBe(false);
});
it("a .txt is offered as a log only when its lines are one, and opens as text", async () => {
  await start(); await open("said.txt");
  await vi.waitFor(() => expect(tab("Log")).toBeDefined());
  expect(tab("Edit")?.getAttribute("aria-selected")).toBe("true");
  await open("notes.txt"); await settle();
  expect(tab("Log")).toBeUndefined();
});
it("the switch turned off while a log shows gives the text back", async () => {
  await start(); await open("server.log");
  await vi.waitFor(async () => { await settle(); expect(rows().length).toBe(5); });
  await act(async () => { mocks.settings = {}; for (const f of [...mocks.listeners]) f({}); });
  expect(root.querySelector(".lg")).toBeNull();
  expect(tab("Log")).toBeUndefined();
});

it("an unfolded entry is said, its places are Tab stops, and Enter on one opens it", async () => {
  await start(); await open("server.log");
  await vi.waitFor(async () => { await settle(); expect(rows().length).toBe(5); });
  const box = must(root.querySelector<HTMLElement>(".lg-box"));
  const key = async (k: string, el: HTMLElement = box) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); await act(async () => { el.dispatchEvent(e); }); return e.defaultPrevented; };
  await act(async () => { box.focus(); });
  await key("Home"); await key("ArrowDown"); await key("ArrowRight");
  await vi.waitFor(async () => { await settle(); expect(root.querySelector(".lg-ref")).not.toBeNull(); });
  expect(root.querySelector('.lg-main > [role="status"]')?.textContent).toContain("OrderService.java");
  const place = must(root.querySelector<HTMLElement>(".lg-ref"));
  expect(place.tabIndex).toBe(0);
  // Left to the button itself, and the entry stays open.
  expect(await key("Enter", place)).toBe(false);
  expect(root.querySelector(".lg-ref")).not.toBeNull();
  await key("ArrowDown");
  expect(root.querySelector<HTMLElement>(".lg-ref")?.tabIndex).toBe(-1);
});
it("a chip taken off from the keyboard hands it to the lines, and a pattern that does not read is tied to its field", async () => {
  await start(); await open("server.log");
  await vi.waitFor(async () => { await settle(); expect(rows().length).toBe(5); });
  await act(async () => { must(tab("Problems", "Show")).click(); });
  await act(async () => { must(root.querySelector<HTMLElement>(".lg-kind")).click(); });
  await settle();
  const off = must(root.querySelector<HTMLElement>('[aria-label="Show every line"]'));
  off.focus();
  await act(async () => { off.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); off.click(); });
  await settle();
  expect(off.isConnected).toBe(false);
  expect(document.activeElement).toBe(root.querySelector(".lg-box"));
  const field = must(root.querySelector<HTMLInputElement>(".lg-find input"));
  await act(async () => { field.value = "/(/"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(async () => { await settle(); expect(field.getAttribute("aria-invalid")).toBe("true"); });
  const wrong = must(root.querySelector(".lg-bad"));
  expect(wrong.textContent).toBeTruthy();
  expect(field.getAttribute("aria-describedby")).toBe(wrong.id);
});
