// @vitest-environment happy-dom
// What the Reader keeps of the person's own on this device may be cut short, written by a newer Reader, or stand past the end of a file
// that got shorter. A change never writes over it, what can be read is still shown, and moving to a new path loses none of it.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    context: { workspace: "w1" }, settings: {}, on: () => () => {}, ui: { toast: () => {}, openView: () => {} },
    kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } },
  },
}));
import { bookmarksKey, setBookmark } from "../src/bookmarks";
import { citeKeyOf, updateCite } from "../src/cite/kept";
import { datesKey, writeDates, type KeptDate } from "../src/dates/model";
import { changeDates } from "../src/dates/store";
import { carryOver } from "../src/home/carry";
import { carryMarks } from "../src/home/carryMarks";
import { passKey } from "../src/passon/model";
import { giveDetails } from "../src/refsfile/keep";
import { UNREAD } from "../src/stored";
import { EMPTY_STUDY, addExcerpt, setNote, studyKey, writeStudy, type Study } from "../src/study/model";
import { recallKey, writeRecallOver } from "../src/study/recall";
import { useStudy, type StudyApi } from "../src/study/useStudy";
import worker from "../src/worker";
import { mini } from "@mini/sdk";

const WS = "w1", id = (n: number) => `x${n.toString(36).padStart(10, "0")}`, kv = mini.kv as never as Parameters<typeof carryOver>[0];
const add = (s: Study, n: number, page: number, quote: string) => addExcerpt(s, { page, quote, chapter: "", rects: [], rot: 0 }, id(n), n);
const quotes = (key: string) => (h.kv.get(key) as { excerpts: { quote?: string }[] }).excerpts.map((e) => e.quote);
const newer = { id: id(99), page: 2, ink: [[1, 2]], note: "drawn by hand" };
const tick = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
let root: HTMLDivElement;
beforeEach(() => { h.kv.clear(); root = document.createElement("div"); });
afterEach(() => { act(() => render(null, root)); });

describe("the excerpts of a PDF", () => {
  const KEY = studyKey(WS, "a.pdf"), told: string[] = [];
  let api: StudyApi;
  const open = async (pages: number) => {
    const View = () => {
      api = useStudy({ session: { goto() {} }, pages: { current: null }, view: () => "page", tell: (t: string) => { told.push(t); }, say() {} } as never, { path: "a.pdf", pages, generation: 1, status: "ready", rotation: 0, outline: [], title: "A", name: "a.pdf" }, true);
      return null;
    };
    act(() => render(<View />, root));
    await tick();
  };
  it("past the end of a file that got shorter stay, with their notes, when another is added", async () => {
    h.kv.set(KEY, writeStudy(setNote(add(add(EMPTY_STUDY, 1, 1, "One."), 2, 9, "Nine."), id(2), "what I thought"), "A"));
    await open(5);
    expect(api.study.excerpts.map((e) => e.quote)).toEqual(["One."]);
    api.change((s) => add(s, 3, 2, "Two."));
    await tick();
    expect(quotes(KEY)).toEqual(["One.", "Two.", "Nine."]);
    await act(async () => render(null, root));
    await open(9);
    expect(api.study.excerpts.map((e) => [e.quote, e.note])).toEqual([["One.", ""], ["Two.", ""], ["Nine.", "what I thought"]]);
  });
  it("one a newer Reader wrote stays, and none is written over when they cannot be read, which is said", async () => {
    h.kv.set(KEY, { ...writeStudy(add(EMPTY_STUDY, 1, 1, "One.")), excerpts: [newer, ...add(EMPTY_STUDY, 1, 1, "One.").excerpts] });
    await open(5);
    api.change((s) => add(s, 3, 2, "Two."));
    await tick();
    expect((h.kv.get(KEY) as { excerpts: unknown[] }).excerpts).toContainEqual(newer);
    const whole = { v: 2, notes: { a: "all of it" } };
    h.kv.set(KEY, whole);
    api.change((s) => add(s, 4, 2, "Three."));
    await tick();
    expect(h.kv.get(KEY)).toEqual(whole);
    expect(told.at(-1)).toBe(UNREAD);
  });
  it("and when they are due", () => {
    const m = { due: 1, ivl: 1, ease: 2.5, reps: 1, lapses: 0, last: 1 };
    expect(writeRecallOver({ v: 1, cards: { [id(5)]: { fsrs: [1] } } }, { [id(1)]: m }).cards).toMatchObject({ [id(5)]: { fsrs: [1] }, [id(1)]: [1, 1, 2.5, 1, 0, 1] });
    expect(() => writeRecallOver({ v: 2, deck: [] }, { [id(1)]: m })).toThrow(UNREAD);
    expect(recallKey(WS, "a.pdf")).toContain("recall");
  });
});

describe("a PDF found at a new path", () => {
  const old = () => writeStudy(add(EMPTY_STUDY, 1, 1, "One."), "Old");
  it("does not go over excerpts there that cannot be read, nor let go of one of its own", async () => {
    const [a, b] = [studyKey(WS, "old.pdf"), studyKey(WS, "new.pdf")];
    for (const [here, there] of [[old(), { v: 2, notes: {} }], [{ ...old(), excerpts: [...old().excerpts, newer] }, undefined]] as const) {
      h.kv.clear();
      h.kv.set(a, here); if (there) h.kv.set(b, there);
      const before = structuredClone([...h.kv]);
      expect(await carryOver(kv, WS, "old.pdf", "new.pdf", { study: true, title: "" })).toMatchObject({ excerpts: 0, left: 1 });
      expect([...h.kv]).toEqual(before);
    }
  });
  it("does not go over what was made from it, nor let go of a mark it does not know", async () => {
    const mark = { id: "z", made: "poem" }, a = passKey(WS, "old.pdf");
    h.kv.set(a, { v: 1, marks: [mark] });
    await carryMarks(kv, WS, "old.pdf", "new.pdf", { passed: true, sitting: false, paper: false, dates: false });
    expect(h.kv.get(a)).toEqual({ v: 1, marks: [mark] });
  });
});

describe("bookmarks, dates and details", () => {
  const doc = "a".repeat(32), shelf = { kv: mini.kv, workspace: WS, account: undefined, id: doc } as never as Parameters<typeof setBookmark>[0];
  it("bookmarks", async () => {
    const odd = { doc: "b", marks: { 4: "the good part" } }, key = bookmarksKey(undefined);
    h.kv.set(key, [odd]);
    await setBookmark(shelf, 3, true, 5);
    expect(h.kv.get(key)).toEqual([{ id: doc, pages: [3], at: 5 }, odd]);
    h.kv.set(key, { v: 2, docs: [odd] });
    await expect(setBookmark(shelf, 4, true)).rejects.toThrow(UNREAD);
    expect(h.kv.get(key)).toEqual({ v: 2, docs: [odd] });
  });
  const date: KeptDate = { id: "d0000000001", path: "a.pdf", pdf: "A", page: 1, quote: "Due on 5 January 2027.", mark: [7, 21], nth: 0, day: "2027-01-05", label: "Rent", at: 1 }, odd = { id: "z", when: "every May" };
  it("kept dates, from the Reader and from Schedule", async () => {
    const key = datesKey(WS);
    h.kv.set(key, { v: 1, items: [odd] });
    await changeDates(WS, (k) => ({ ...k, told: true }));
    expect(h.kv.get(key)).toEqual({ v: 1, told: true, items: [odd] });
    h.kv.set(key, { v: 2, days: [odd] });
    await expect(changeDates(WS, (k) => ({ ...k, told: true }))).rejects.toThrow(UNREAD);
    expect(h.kv.get(key)).toEqual({ v: 2, days: [odd] });

    const host = createTestHost({ manifest: manifest as never, now: new Date(2026, 11, 24, 10), settings: { labsKeepDates: true } }), restore = host.clock.install();
    try {
      const mine = datesKey("local:ws_1"), stored = { ...writeDates({ told: false, items: [date] }), items: [date, odd] };
      host.kv.set(mine, stored);
      await host.run(worker, "reader.dates.done.v1", { id: date.id }, { actor: { kind: "app", appId: "dev.mini.schedule" } });
      expect((host.kv.get(mine) as { items: unknown[] }).items).toEqual([{ ...date, done: true }, odd]);
    } finally { restore(); }
  });
  it("the details a person typed for a PDF, also when a file of references is brought in", async () => {
    const typed = { v: 2, mine: { title: "My own title" } }, at = (p: string) => citeKeyOf(WS, p);
    h.kv.set(at("a.pdf"), typed);
    await expect(updateCite(kv as never, WS, "a.pdf", (k) => ({ ...k, found: { title: "Untitled" } }))).rejects.toThrow(UNREAD);
    const ref = (path: string) => ({ path, ref: { details: { title: "From the file" } } }) as never;
    expect(await giveDetails(kv as never, WS, "refs.bib", [ref("a.pdf"), ref("b.pdf")])).toBe(1);
    expect(h.kv.get(at("a.pdf"))).toEqual(typed);
    expect(h.kv.get(at("b.pdf"))).toMatchObject({ v: 1, given: { title: "From the file" } });
  });
});
