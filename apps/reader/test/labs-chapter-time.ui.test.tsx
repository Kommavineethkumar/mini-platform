// @vitest-environment happy-dom
// Time left in this chapter (Labs) in the whole App: off, the reading progress and Contents are as they were; on, both say it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import type { ReaderSession } from "../src/session";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { buildOutline } from "../src/reading/queries";
import { modelOf, must } from "./labs-kit";

const h = vi.hoisted(() => ({ sessions: [] as ReaderSession[], settings: {} as Record<string, unknown>, onSettings: new Set<(v: unknown) => void>() }));
vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, context: { workspace: "w1" }, get settings() { return h.settings; },
    kv: { get: async () => null, set: async () => {} },
    on: (name: string, cb: (v: unknown) => void) => { if (name !== "settings") return () => {}; h.onSettings.add(cb); return () => { h.onSettings.delete(cb); }; },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, openView: () => {} },
    intents: { initial: () => null }, typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));
vi.mock("../src/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/session")>();
  return { ...m, ReaderSession: class extends m.ReaderSession { constructor() { super(); h.sessions.push(this); } } };
});
vi.mock("../src/api", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: () => new Promise(() => {}), library: async () => ({ documents: [] }), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle }: Pick<PageScrollerProps, "handle">) => {
    useLayoutEffect(() => { handle({ scrollToPage: () => {} }); return () => handle(null); }, []);
    return <div class="pages" />;
  },
}));
const work = vi.hoisted(() => ({ chapters: 0 }));
vi.mock("../src/labs/chapterTime", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/labs/chapterTime")>();
  return { ...m, chapterTimes: (...a: Parameters<typeof m.chapterTimes>) => { work.chapters++; return m.chapterTimes(...a); } };
});
const { App } = await import("../src/App");

const host = document.createElement("div");
document.body.append(host);
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const set = async (settings: Record<string, unknown>) => { await act(() => { h.settings = settings; for (const fn of h.onSettings) fn(settings); }); await settle(); };
const progress = () => host.querySelector(".readleft")?.textContent;
const contents = () => [...host.querySelectorAll(".outline button")].map((b) => [...b.children].map((c) => c.textContent));
const ON = { labsChapterTime: true }, words = Array.from({ length: 46 }, () => "one two three four five").join("\n");
const read = (pages: number, chapters: number[]) => act(() => {
  const s = must(h.sessions[0]), model = modelOf(...Array.from({ length: pages }, () => [words]));
  s.doc = {} as never;
  s.state = { ...s.state, status: "ready", name: "book.pdf", title: "Book", path: "book.pdf", pages, page: 1, rotation: 0, generation: s.state.generation + 1, model, extracted: pages, textless: false, textFailed: false, outline: buildOutline(model, chapters.map((page, i) => ({ title: `Chapter ${i + 1}`, page }))) } as never;
  s.goto(2);
});

beforeEach(async () => {
  h.settings = {}; work.chapters = 0;
  await act(async () => { render(<App />, host); });
  await read(10, [2, 6, 9]);
  await act(() => { must(host.querySelector<HTMLElement>('[aria-label="Contents and search results"]')).click(); });
  await settle();
});
afterEach(async () => { await act(async () => { render(null, host); }); });

it("works out nothing and changes nothing while it is off, or for anything but true", async () => {
  const before = host.innerHTML;
  expect(progress()).toBe("20% read · 9 min left");
  expect(contents()).toEqual([["Chapter 1", "2"], ["Chapter 2", "6"], ["Chapter 3", "9"]]);
  await set({ labsChapterTime: "true" });
  expect([host.innerHTML === before, work.chapters]).toEqual([true, 0]);
  await set(ON);
  expect(progress()).toBe("20% read · 9 min left · 4 min left in this chapter");
  await set({});
  expect(host.innerHTML).toBe(before);
});
it("follows the page, and times each chapter in Contents", async () => {
  await set(ON);
  expect(contents()).toEqual([["Chapter 1", "4 min", "2"], ["Chapter 2", "3 min", "6"], ["Chapter 3", "2 min", "9"]]);
  await act(() => { must(h.sessions[0]).goto(7); });
  expect(progress()).toBe("70% read · 4 min left · 2 min left in this chapter");
  // Before the first chapter, and in the last, where what is left is the same.
  await act(() => { must(h.sessions[0]).goto(1); });
  expect(progress()).toBe("10 min left");
  await act(() => { must(h.sessions[0]).goto(9); });
  expect(progress()).toBe("90% read · 2 min left");
  expect(work.chapters).toBe(1);
});
it("adds nothing for a PDF with no chapters", async () => {
  await set(ON);
  await read(4, []);
  await settle();
  expect(progress()).toBe("50% read · 3 min left");
  expect(host.querySelector(".chapter-time, .chapter-left")).toBeNull();
});
it("waits for the PDF's own bookmarks rather than time the headings found meanwhile", async () => {
  await set(ON);
  const s = must(h.sessions[0]);
  await act(() => { s.state = { ...s.state, outlineRead: "pending" }; s.goto(3); });
  expect(progress()).toBe("30% read · 8 min left");
  await act(() => { s.state = { ...s.state, outlineRead: undefined }; s.goto(2); });
  expect(progress()).toBe("20% read · 9 min left · 4 min left in this chapter");
});
