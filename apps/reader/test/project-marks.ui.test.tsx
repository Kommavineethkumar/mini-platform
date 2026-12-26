// @vitest-environment happy-dom
// What is marked across a project (Labs: Projects and Study), in the whole Reader: the line under the shelf, the list it opens
// beside the start screen, the project as one note or copied, and the way to a passage.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { App } from "../src/App";
import { docKey, KEPT_KEY } from "../src/core";
import { addExcerpt, EMPTY_STUDY, studyKey, writeStudy } from "../src/study/model";

const fx = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>, opened: [] as { app: string; view: string; params: { capture: Record<string, unknown> } }[], stats: [] as string[], copied: [] as string[],
}));
vi.mock("@mini/sdk", async () => ({ ...(await import("../../../sdk/js/src/source")), mini: {
  context: { workspace: "ws-a" }, theme: "light", view: { params: {}, slot: "full-page" }, get settings() { return fx.settings; },
  on: () => () => {}, handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, openView: (t: never) => { fx.opened.push(t); } }, intents: { initial: () => null },
  fs: { stat: (p: string) => { fx.stats.push(p); return fx.stats.length > 9 ? new Promise(() => {}) : Promise.resolve({ kind: "file", exists: true, size: 9, mtime: 1 }); }, read: () => new Promise(() => {}), list: async () => [] },
  cap: () => new Promise(() => {}), sidebar: { set: async () => 0, on: () => () => {} },
  typed: () => ({ call: async (name: string) => (name === "reader.library.list.v1" ? { documents: [] } : { prefs: {} }) }),
  kv: {
    get: async (k: string) => structuredClone(fx.kv.get(k)), set: async (k: string, v: unknown) => { fx.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { fx.kv.delete(k); },
    getPrefix: async (prefix: string) => [...fx.kv].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })),
  },
} }));

const host = document.createElement("div");
/** Reads, what is drawn of them, and what that reads: each round lets the effects of the one before run. */
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 8)); }); };
const marked = (path: string, ...marks: [number, string][]) => fx.kv.set(studyKey("ws-a", path), writeStudy(marks.reduce((s, [page, quote], i) =>
  addExcerpt(s, { page, quote, rects: [], rot: 0, chapter: "" }, `x${String(i).padStart(10, "0")}`, i + 1), EMPTY_STUDY)));
const read = (path: string, page: number, pages: number) => fx.kv.set(docKey(path), { path, title: path, page, pages, progress: 0.5, updatedAt: 1 });
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (text: string) => { const b = button(text); expect(b, text).toBeTruthy(); b?.focus(); await act(async () => { b?.click(); }); await settle(); };
const panel = () => host.querySelector(".study");
const groups = () => [...host.querySelectorAll(".study-pdf-name")].map((h) => h.textContent);
const enter = async (ids: string[]) => { await act(async () => { setProjectHere(ids.length ? parseProjectHere({ name: "Trip", color: "#0a84ff", ids }) : null); }); await settle(); };

beforeEach(async () => {
  fx.kv.clear(); fx.settings = { labsStudy: true }; fx.opened = []; fx.stats = []; fx.copied = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { fx.copied.push(t); } } });
  marked("done.pdf", [4, "All read."]); marked("visa.pdf", [7, "Bring the form."], [2, "Ninety days."]); marked("other.pdf", [1, "Not of the trip."]);
  read("done.pdf", 5, 5); read("visa.pdf", 2, 9);
  document.body.append(host);
  await act(async () => { render(<App />, host); }); await settle();
});
afterEach(async () => { await act(async () => { render(null, host); }); setProjectHere(null); host.remove(); });
const TRIP = ["open:done.pdf", "visa.pdf", "plain.pdf"];

it("opens from one quiet line, by book in shelf order, and goes with a second press or the project", async () => {
  expect(host.querySelector(".shelf-marks")).toBeNull();
  await enter(TRIP);
  await press("3 passages marked in 2 PDFs");
  expect(groups()).toEqual(["visa", "done"]); // the finished one stands last, as on the shelf
  expect(host.querySelector(".shelf-marks")?.getAttribute("aria-expanded")).toBe("true");
  expect([...host.querySelectorAll('.study-scope [role="radio"]')].map((r) => [r.textContent, r.getAttribute("aria-checked")])).toEqual([["In Trip", "true"], ["All PDFs", "false"]]);
  await press("All PDFs");
  expect(groups()).toContain("other");
  await press("3 passages marked in 2 PDFs");
  expect(panel()).toBeNull();
  await press("3 passages marked in 2 PDFs");
  await act(async () => { host.querySelector<HTMLElement>('[aria-label="Close study"]')?.click(); });
  expect([panel(), (document.activeElement as HTMLElement).textContent]).toEqual([null, "3 passages marked in 2 PDFs"]);
  await press("3 passages marked in 2 PDFs");
  await enter([]);
  expect(panel()).toBeNull();
});

it("saves all of the project as one note and copies it, on a press, and offers what is found while searching", async () => {
  await enter(TRIP);
  await press("3 passages marked in 2 PDFs");
  expect(fx.opened).toEqual([]);
  await press("Save all to Notes");
  expect(fx.opened).toHaveLength(1);
  expect(fx.opened[0]).toMatchObject({ app: "dev.mini.notes", view: "capture", params: { capture: { title: "Trip: what I marked" } } });
  const words = String(fx.opened[0]?.params.capture.selection);
  expect(words.match(/^## .+$/gm)).toEqual(["## visa", "## done"]);
  expect(words).toContain("visa.pdf, page 2 · via Reader");
  expect(words).not.toContain("Not of the trip.");
  await press("Copy all");
  expect(fx.copied[0]).toContain("> — visa, p. 7");
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Search your excerpts"]');
  await act(async () => { if (field) { field.value = "ninety"; field.dispatchEvent(new InputEvent("input", { bubbles: true })); } });
  expect([button("Save all to Notes"), !!button("Select all 1 found")]).toEqual([undefined, true]);
});

it("keeps the pages of the project's PDFs, and without Study or a project says nothing of marks", async () => {
  expect(fx.kv.has(KEPT_KEY)).toBe(false);
  await enter(TRIP);
  expect(fx.kv.get(KEPT_KEY)).toEqual(["done.pdf", "visa.pdf", "plain.pdf"]);
  await act(async () => { render(null, host); });
  fx.settings = {};
  await act(async () => { render(<App />, host); }); await settle();
  expect(host.querySelectorAll(".shelf-book")).toHaveLength(3);
  expect(host.querySelector(".shelf-marks, .shelf-flag")).toBeNull();
});

// Last: the Reader's one session goes on opening it.
it("opens the PDF of the passage pressed", async () => {
  await enter(TRIP);
  await press("3 passages marked in 2 PDFs");
  await act(async () => { host.querySelector<HTMLElement>(".study-row-go")?.click(); }); await settle();
  expect(host.textContent).toContain("Opening visa.pdf");
});
