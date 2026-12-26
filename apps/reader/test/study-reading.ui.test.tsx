// @vitest-environment happy-dom
// Excerpts in the reading view (study/ReadingMarks.tsx): the words washed in the card's colour, and the dot that opens the card.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Reflow } from "../src/Reflow";
import { partsOf, spotsByPage, useStudyReading } from "../src/study/ReadingMarks";
import type { Excerpt } from "../src/study/model";
import type { StudyMark } from "../src/view/PageScroller";
import { modelOf, must } from "./labs-kit";

const TEXT = "Worms turn the soil at night. Roots follow the paths they leave. Rain runs down the same paths.";
const model = modelOf([TEXT], ["Another page. Another page."]);
const kept = (id: string, page: number, quote: string, hue: Excerpt["hue"] = "amber", focused = false) =>
  ({ e: { id, page, quote, rects: [], rot: 0, chapter: "", hue, note: "", at: 1 } as unknown as Excerpt, m: { id, page, rects: [], hue, focused, label: `Open ${id}` } as StudyMark });
let host: HTMLElement | null = null;
afterEach(async () => { await act(() => { if (host) render(null, host); }); host?.remove(); host = null; });

async function show(rows: ReturnType<typeof kept>[], query = "") {
  const onPick = vi.fn(), study = { marks: rows.map((r) => r.m), onPick }, excerpts = rows.map((r) => r.e);
  const View = () => <Reflow model={model} title="Soil" query={query} fontPx={16} lineHeight={1.5} own={useStudyReading(study, excerpts, model)} />;
  host = document.createElement("div");
  document.body.append(host);
  await act(() => { render(<View />, host as HTMLElement); });
  return { root: host, onPick, dots: [...host.querySelectorAll<HTMLButtonElement>(".study-spot")], words: [...host.querySelectorAll<HTMLElement>(".study-words")] };
}

it("finds the words however the page broke its lines, over paragraphs too, and only where they stand once", () => {
  const block = (id: string, text: string) => ({ id, page: 1, ordinal: 0, type: "paragraph" as const, text, spans: [{ t: text }] });
  const blocks = [block("a", "Worms turn the soil."), block("b", "Roots follow. İt is so. Roots follow.")];
  expect(partsOf(blocks, "turn\nthe  SOIL")).toEqual([{ id: "a", text: "turn the soil" }]);
  expect(partsOf(blocks, "the soil. Roots")).toEqual([{ id: "a", text: "the soil." }, { id: "b", text: "Roots" }]);
  expect(partsOf(blocks, "is so")).toEqual([{ id: "b", text: "is so" }]);
  expect(partsOf(blocks, "Roots follow")).toEqual([]);
  expect(partsOf(blocks, " ")).toEqual([]);
});

it("washes the words in the card's colour, and the dot opens the card", async () => {
  const { words, dots, onPick } = await show([kept("one", 1, "Worms turn the soil", "green", true)]);
  expect(words.map((w) => [w.textContent, w.dataset.hue, w.dataset.focused])).toEqual([["Worms turn the soil", "green", ""]]);
  expect(dots.map((d) => d.getAttribute("aria-label"))).toEqual(["Open one"]);
  await act(() => must(dots[0]).click());
  expect(onPick).toHaveBeenCalledWith("one");
});

it("tells an excerpt inside another apart: the shorter, or the one whose card is open", async () => {
  const outer = (focused = false) => kept("all", 1, "Worms turn the soil at night", "amber", focused), inner = kept("in", 1, "the soil", "blue");
  const seen = ({ words }: Awaited<ReturnType<typeof show>>) => words.map((w) => [w.textContent, w.dataset.hue]);
  const first = await show([outer(), inner]);
  expect(seen(first)).toEqual([["Worms turn ", "amber"], ["the soil", "blue"], [" at night", "amber"]]);
  expect(first.dots.length).toBe(2);
  await act(() => { render(null, first.root); }); first.root.remove();
  expect(seen(await show([outer(true), inner]))).toEqual([["Worms turn the soil at night", "amber"]]);
});

it("has a dot at the top of the page, and no wash, for words it can't place", async () => {
  const { words, dots, root } = await show([kept("two", 2, "Another page.")]);
  expect([words.length, dots.length]).toEqual([0, 1]);
  expect(dots[0]?.closest("[data-page]")).toBe(root.querySelector('[data-page="2"]'));
});

it("leaves the words to Find while it is searching", async () => {
  const { words, dots, root } = await show([kept("one", 1, "Worms turn the soil")], "worms");
  expect([words.length, dots.length, root.querySelectorAll("mark.hit").length]).toEqual([0, 1, 1]);
});

it("keeps a page's marks as they are when another page's change", () => {
  const a = kept("one", 1, "Worms turn"), b = kept("two", 2, "Another page.");
  const was = spotsByPage([a.m, b.m], [a.e, b.e], model), now = spotsByPage([a.m, { ...b.m, focused: true }], [a.e, b.e], model, was);
  expect(now.get(1)).toBe(was.get(1));
  expect(now.get(2)).not.toBe(was.get(2));
});
