// @vitest-environment happy-dom
// The reading shelf on the start screen: books and their names, the arrows, the line under them, the list, and what is read for it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { Empty } from "../src/App";
import { docKey, KEPT_KEY, type DocRecord } from "../src/core";
import { SHELF_VIEW_KEY } from "../src/shelf/useShelf";
import { addExcerpt, EMPTY_STUDY, studyKey, writeStudy } from "../src/study/model";
import manifest from "../manifest.json";

const fx = vi.hoisted(() => ({ store: new Map<string, unknown>(), gets: [] as [string, string | undefined][], sets: [] as unknown[][], refuse: false, settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "ws-a" }, get settings() { return fx.settings; }, on: () => () => {}, ui: { toast: () => {} }, typed: () => ({ call: async () => ({}) }),
  kv: {
    get: async (k: string, ws?: string) => { fx.gets.push([k, ws]); if (fx.refuse) throw new Error("busy"); return fx.store.get(k); },
    set: async (...a: unknown[]) => { fx.sets.push(a); fx.store.set(a[0] as string, a[1]); },
  },
} }));

const host = document.body.appendChild(document.createElement("div"));
const onOpen = vi.fn(), onPick = vi.fn();
const rec = (path: string, page: number, pages: number, updatedAt = 1): DocRecord => ({ path, title: path.replace(".pdf", ""), page, pages, progress: 0.5, updatedAt });
const keep = (...docs: DocRecord[]) => { for (const d of docs) fx.store.set(docKey(d.path), d); };
const enter = async (ids: string[]) => { await act(async () => { setProjectHere(parseProjectHere({ name: "Lisbon", color: "#0a84ff", ids })); }); await settle(); };
const show = async (recent: DocRecord[] = []) => { await act(async () => { render(<Empty recent={recent} notice="" onPick={onPick} onOpen={onOpen} />, host); }); await settle(); };
const books = () => [...host.querySelectorAll<HTMLButtonElement>(".shelf-book")];
/** Let storage answer and the screen draw it. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const names = () => books().map((b) => b.getAttribute("aria-label"));
const line = () => host.querySelector(".shelf-line")?.textContent;
const press = (label: string) => act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === label)?.click(); });
const key = (k: string, more = {}) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });

beforeEach(() => { fx.store.clear(); fx.gets = []; fx.sets = []; fx.refuse = false; fx.settings = {}; onOpen.mockClear(); });
afterEach(() => { act(() => render(null, host)); setProjectHere(null); });

it("shows every PDF of the project, one out of the recents and one never saved too, and the rest under Continue reading", async () => {
  keep(rec("lease.pdf", 12, 80, 5), rec("map.pdf", 4, 4));
  await enter(["map.pdf", "open:lease.pdf", "visa.pdf"]);
  await show([rec("other.pdf", 1, 9)]);
  expect(names()).toEqual(["lease, reading, page 12 of 80, 15%", "visa, no page saved yet", "map, read, 4 pages"]);
  expect(host.querySelector('.shelf-done[role="group"]')?.getAttribute("aria-label")).toBe("Read");
  expect(host.querySelector<HTMLElement>(".shelf-ribbon")?.style.height).toBe("15%");
  expect(line()).toBe("1 of 3 read");
  expect([...host.querySelectorAll("h2")].map((h) => h.textContent?.trim())).toEqual(["In Lisbon", "Continue reading"]);
  expect([...host.querySelectorAll(".recent .rt")].map((r) => r.textContent)).toEqual(["other"]);
});

it("is not there without a project, reads nothing then, and goes when the project does", async () => {
  await show([rec("lease.pdf", 1, 9)]);
  expect(host.querySelector(".shelf")).toBeNull();
  expect([fx.gets, fx.sets]).toEqual([[], []]);
  await enter(["lease.pdf"]);
  expect(books()).toHaveLength(1);
  await act(async () => { setProjectHere(null); });
  expect(host.querySelector(".shelf")).toBeNull();
});

it("reads only the project's own PDFs, in this workspace, and there is no action that hands them out", async () => {
  await enter(["a.pdf", "../x.pdf", "open:b.pdf"]);
  await show();
  expect(new Set(fx.gets.map(([k]) => k))).toEqual(new Set([SHELF_VIEW_KEY, KEPT_KEY, docKey("a.pdf"), docKey("b.pdf")]));
  expect(fx.gets.every(([, ws]) => ws === "ws-a")).toBe(true);
  expect(manifest.actions.filter((a) => /shelf|records/i.test(a.id))).toEqual([]);
});

it("takes a newer page from the recents than the one it read", async () => {
  keep(rec("a.pdf", 2, 10, 1));
  await enter(["a.pdf"]);
  await show([rec("a.pdf", 7, 10, 9)]);
  expect(names()).toEqual(["a, reading, page 7 of 10, 70%"]);
});

describe("with the keyboard and the pointer", () => {
  beforeEach(async () => {
    keep(rec("a.pdf", 2, 10, 1), rec("b.pdf", 3, 10, 9), rec("c.pdf", 5, 5));
    await enter(["a.pdf", "b.pdf", "c.pdf"]);
    await show();
  });
  it("is one Tab stop, at the one to go on with, that the arrows, Home and End move along", async () => {
    const stops = () => books().filter((b) => b.tabIndex === 0).map((b) => b.dataset.path);
    expect(stops()).toEqual(["b.pdf"]);
    await act(async () => { books()[1]?.focus(); });
    const seen: unknown[] = [];
    for (const k of ["ArrowRight", "ArrowRight", "End", "Home", "ArrowLeft"]) { await key(k); seen.push((document.activeElement as HTMLElement).dataset.path); }
    expect(seen).toEqual(["c.pdf", "a.pdf", "c.pdf", "a.pdf", "c.pdf"]);
    expect(stops()).toEqual(["c.pdf"]);
    await key("ArrowLeft", { altKey: true }); // going back is not the shelf's
    expect((document.activeElement as HTMLElement).dataset.path).toBe("c.pdf");
  });
  it("says the title and page of the book in hand, then the sum again", async () => {
    await act(async () => { books()[0]?.focus(); });
    expect(line()).toBe("aPage 2 of 10");
    await act(async () => { books()[1]?.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" })); });
    expect(line()).toBe("bPage 3 of 10");
    await act(async () => { books()[1]?.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" })); });
    expect(line()).toBe("aPage 2 of 10");
    await act(async () => { books()[0]?.blur(); });
    expect(line()).toBe("1 of 3 read");
  });
  it("opens the book pressed, and Continue the one read last, with Open a PDF… the only primary button", async () => {
    await act(async () => { books()[2]?.click(); });
    await press("Continue b");
    expect(onOpen.mock.calls).toEqual([["c.pdf"], ["b.pdf"]]);
    expect([...host.querySelectorAll(".btn.primary")].map((b) => b.textContent)).toEqual(["Open a PDF…"]);
  });
  it("turns into the list and back with the same PDFs, and remembers it", async () => {
    await press("Show as a list");
    expect(books()).toEqual([]);
    expect([...host.querySelectorAll(".recent .rm")].map((r) => r.textContent)).toEqual(["Page 2 of 10 · 1 Jan 1970", "Page 3 of 10 · 1 Jan 1970", "Read · 5 pages · 1 Jan 1970"]);
    expect(fx.sets).toEqual([[KEPT_KEY, ["a.pdf", "b.pdf", "c.pdf"], "ws-a"], [SHELF_VIEW_KEY, "list", "ws-a"]]);
    act(() => render(null, host));
    await show();
    expect(books()).toEqual([]);
    await press("Show as a shelf");
    expect(books()).toHaveLength(3);
  });
});

it("shows the first 40, then all, with the keyboard on the first new one", async () => {
  await enter(Array.from({ length: 43 }, (_, i) => `f${i}.pdf`));
  await show();
  expect(books()).toHaveLength(40);
  await press("Show all 43");
  expect(books()).toHaveLength(43);
  expect((document.activeElement as HTMLElement).dataset.path).toBe("f40.pdf");
});

it("says so when the pages could not be read, and still opens the books", async () => {
  fx.refuse = true;
  await enter(["a.pdf", "b.pdf"]);
  await show([rec("a.pdf", 2, 9)]);
  expect(host.querySelector(".shelf-note")?.textContent).toMatch(/Could not check/);
  expect(names()).toEqual(["a, reading, page 2 of 9, 22%", "b, no page saved yet"]);
  await act(async () => { books()[1]?.click(); });
  expect(onOpen).toHaveBeenCalledWith("b.pdf");
});

describe("what is marked in them", () => {
  const marked = (path: string, ...pages: number[]) => fx.store.set(studyKey("ws-a", path), writeStudy(pages.reduce((s, page, i) =>
    addExcerpt(s, { page, quote: `Words ${i}`, rects: [], rot: 0, chapter: "" }, `x${String(i).padStart(10, "0")}`, i + 1), EMPTY_STUDY)));
  const flags = () => books().map((b) => [...b.querySelectorAll<HTMLElement>(".shelf-flag")].map((f) => f.style.top));
  beforeEach(async () => {
    keep(rec("a.pdf", 2, 10));
    marked("a.pdf", 2, 2, 9); marked("b.pdf", 4); marked("elsewhere.pdf", 1);
    await enter(["a.pdf", "b.pdf"]);
  });
  it("stands on the spine as flags and in the words, with Study on", async () => {
    fx.settings = { labsStudy: true };
    await show();
    expect(flags()).toEqual([["15.0%", "85.0%"], []]); // no page is saved of b, so where page 4 is isn't known
    expect(names()).toEqual(["a, reading, page 2 of 10, 20%, 3 passages marked", "b, no page saved yet, 1 passage marked"]);
    await act(async () => { books()[0]?.focus(); });
    expect(line()).toBe("aPage 2 of 10 · 3 passages marked");
    expect(fx.gets.some(([k]) => k === studyKey("ws-a", "elsewhere.pdf"))).toBe(false);
  });
  it("is not read or shown with Study off", async () => {
    await show();
    expect(flags()).toEqual([[], []]);
    expect(names()[0]).toBe("a, reading, page 2 of 10, 20%");
    expect(fx.gets.filter(([k]) => k.includes("study"))).toEqual([]);
  });
});
