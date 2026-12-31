// @vitest-environment happy-dom
// The Study panel with a lot in it: finding a card, putting several back, and copying the one the keyboard is on.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, handle: () => () => {}, ui: {}, typed: () => ({ call: () => new Promise(() => {}) }), fs: {} } }));
import { filterMap } from "../src/study/filter";
import { addExcerpt, moveUnder, setHue, setNote, studyMap, type Study } from "../src/study/model";
import { FIND_FROM, StudyPanel } from "../src/study/StudyPanel";
import type { AllApi } from "../src/study/useAllStudies";
import type { ShareApi } from "../src/study/useShare";
import type { StudyApi } from "../src/study/useStudy";

const id = (n: number) => `x${n}`.padEnd(11, "a");
const cards = (n: number): Study => Array.from({ length: n }, (_, i) => i + 1).reduce<Study>((s, i) => addExcerpt(s, { page: i, quote: `Passage ${i}`, rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }], rot: 0, chapter: "" }, id(i), i), { excerpts: [] });
const all: AllApi = { offered: false, scopes: [], scope: "this", setScope() {}, query: "", setQuery() {}, found: [], missing: new Set(), at: { path: "a.pdf", id: null }, picked: new Set(), pick() {}, chosen: [], go: async () => {}, countOf: () => 0, find() {} };
const copyOne = vi.fn();
const share = { toNotes() {}, ask() {}, toBoard() {}, copy() {}, save() {}, saveTable() {}, copyOne, send() {} } as unknown as ShareApi;

const host = document.createElement("div");
const handed: Study[] = [];
let focusOn: (id: string | null) => void = () => {};
function Panel({ start, path = "a.pdf" }: { start: Study; path?: string }) {
  const [study, setStudy] = useState(start), [focus, setFocus] = useState<string | null>(null);
  focusOn = setFocus;
  const api = { on: true, lab: true, storedAt: null, goTo() {}, keeps: true, loaded: true, study, map: studyMap(study, []), open: true, setOpen() {}, focus, setFocus, fresh: null, excerpt() {}, change: (fn: (s: Study) => Study) => setStudy((s) => { const next = fn(s); handed.push(next); return next; }), go() {}, mapInCanvas() {}, arrive() {}, scroller: null } satisfies StudyApi;
  return <StudyPanel api={api} title="A" path={path} all={all} share={share} onClose={() => {}} onGoChapter={() => {}} />;
}
const draw = (start: Study, path?: string) => act(async () => { render(<Panel start={start} path={path} />, host); });
const quotes = () => [...host.querySelectorAll(".study-quote")].map((e) => e.textContent);
const card = (n: number) => host.querySelectorAll<HTMLElement>(".study-card")[n];
const press = (key: string, mods: KeyboardEventInit = {}) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods })); });
const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Search the excerpts of this PDF"]');
const type = (words: string) => act(async () => { const f = field(); if (f) { f.value = words; f.dispatchEvent(new Event("input", { bubbles: true })); } });
beforeEach(() => { document.body.append(host); copyOne.mockClear(); });
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); vi.useRealTimers(); });

it("a long list has a search over the passages and the person's own words, and a short one has none", async () => {
  await draw(cards(FIND_FROM - 1));
  expect(field()).toBeNull();
  await act(async () => { render(null, host); });
  await draw(setNote(cards(12), id(4), "Ask Mia about this"));
  await type("mia");
  expect(quotes()).toEqual(["Passage 4"]);
  expect(host.querySelector(".study-found")?.textContent).toBe("1 excerpt found");
  await type("nowhere");
  expect(host.querySelector(".study-found")?.textContent).toBe("No excerpt has these words.");
  await type("");
  expect(quotes()).toHaveLength(12);
});

it("a card chosen on the page shows, whatever is searched for", async () => {
  await draw(cards(12));
  await type("passage 11");
  expect(quotes()).toEqual(["Passage 11"]);
  await act(async () => { focusOn(id(2)); });
  expect(quotes()).toHaveLength(12);
});

it("cards found stand side by side, also one whose own card above it was not found", () => {
  const map = studyMap(moveUnder(moveUnder(cards(3), id(2), id(1)), id(3), id(2)), []);
  expect(filterMap(map, "passage 3")[0]?.cards).toMatchObject([{ excerpt: { id: id(3) }, children: [] }]);
  expect(filterMap(map, "no such words")).toEqual([]);
});

it("several cards removed one after another all come back, the last one first", async () => {
  await draw(cards(5));
  card(1)?.focus();
  await press("Delete");
  await press("Delete");
  expect(quotes()).toEqual(["Passage 1", "Passage 4", "Passage 5"]);
  expect(host.querySelector(".study-undo span")?.textContent).toBe("2 cards removed");
  await press("z", { ctrlKey: true });
  expect(quotes()).toEqual(["Passage 1", "Passage 3", "Passage 4", "Passage 5"]);
  expect(document.activeElement).toBe(card(1));
  await press("z", { metaKey: true });
  expect(quotes()).toHaveLength(5);
  expect(document.activeElement).toBe(card(1));
  expect(host.querySelector(".study-undo")).toBeNull();
});

it("the way back waits while it is pointed at, and ends with another PDF", async () => {
  vi.useFakeTimers();
  await draw(cards(3));
  card(0)?.focus();
  await press("Delete");
  const line = () => host.querySelector(".study-undo");
  await act(async () => { line()?.dispatchEvent(new Event("pointerenter")); });
  await act(async () => { vi.advanceTimersByTime(60_000); });
  expect(line()).not.toBeNull();
  await act(async () => { line()?.dispatchEvent(new Event("pointerleave")); });
  await act(async () => { vi.advanceTimersByTime(9_000); });
  expect(line()).toBeNull();
  card(0)?.focus();
  await press("Delete");
  expect(line()).not.toBeNull();
  await draw(cards(3), "b.pdf");
  expect(line()).toBeNull();
});

it("Copy takes the card the keyboard is on, and in the person's own words it is the field's", async () => {
  await draw(cards(2));
  card(1)?.focus();
  await press("c", { ctrlKey: true });
  expect(copyOne).toHaveBeenCalledWith("A", expect.objectContaining({ quote: "Passage 2" }));
  host.querySelector<HTMLElement>(".study-note")?.focus();
  await press("c", { ctrlKey: true });
  expect(copyOne).toHaveBeenCalledTimes(1);
});

it("the excerpts of one PDF can be saved as a table, with their chapters, as those of several can", async () => {
  const saveTable = vi.spyOn(share, "saveTable");
  await draw(cards(2));
  await act(async () => { host.querySelector<HTMLElement>('[aria-label="More for these excerpts"]')?.click(); });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Save as a CSV file"));
  expect(item).toBeDefined();
  await act(async () => { item?.click(); });
  expect(saveTable.mock.calls[0]?.[0]).toMatchObject([{ title: "A", path: "a.pdf", chapters: [{ excerpts: [{ quote: "Passage 1" }, { quote: "Passage 2" }] }] }]);
  saveTable.mockRestore();
});

const colour = () => host.querySelector<HTMLSelectElement>('select[aria-label="Colour to show"]');
const choose = (value: string) => act(async () => { const s = colour(); if (s) { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); } });
it("one colour can be shown, and only what is found is sent on", async () => {
  const save = vi.spyOn(share, "saveTable");
  await draw(cards(12));
  expect(colour()).toBeNull(); // all of one colour: nothing to choose
  await act(async () => { render(null, host); });
  await draw(setHue(setHue(cards(12), id(4), "green"), id(7), "green"));
  expect([...colour()?.options ?? []].map((o) => o.textContent)).toEqual(["All colours", "Amber (10)", "Green (2)"]);
  await choose("green");
  expect(quotes()).toEqual(["Passage 4", "Passage 7"]);
  expect(host.querySelector(".study-found")?.textContent).toBe("2 excerpts found");
  await act(async () => { host.querySelector<HTMLElement>('[aria-label="More for the 2 excerpts found"]')?.click(); });
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Save as a CSV file")?.click(); });
  expect(save.mock.calls[0]?.[0][0]?.chapters.flatMap((c) => c.excerpts.map((e) => e.quote))).toEqual(["Passage 4", "Passage 7"]);
  await type("nowhere");
  expect(host.querySelector(".study-found")?.textContent).toBe("No green excerpt has these words.");
  // One chosen on the page shows whatever its colour.
  await act(async () => { focusOn(id(2)); });
  expect(quotes()).toHaveLength(12);
  expect(colour()?.value).toBe("all");
});

it("words typed just before the window is put away are handed in", async () => {
  await draw(cards(2));
  const note = () => host.querySelector<HTMLTextAreaElement>(".study-note");
  await act(async () => { card(0)?.focus(); });
  await act(async () => { const t = note(); if (t) { t.focus(); t.value = "Ask Mia"; t.dispatchEvent(new Event("input", { bubbles: true })); } });
  await act(async () => { window.dispatchEvent(new Event("pagehide")); });
  expect(handed.at(-1)?.excerpts[0]?.note).toBe("Ask Mia");
});
