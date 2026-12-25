// @vitest-environment happy-dom
// "Ready to read" on the Read later page: the way in, what a row says, exchanging and leaving one with Undo, and its place on New Tab.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { withChoice, type LaterReady } from "../core/laterReady";
import type { LaterItem, LaterList } from "../core/readLater";
import { KV } from "../core/types";
import { laterReady, laterReadyAsk, laterReadyLoaded, startLaterReady } from "../laterReady";
import { ready as init, mini } from "../mini";
import { visible } from "../pages";
import { laterReading, loadReadLater } from "../readLater";
import { resetStartUpdates, startUpdates } from "../startUpdates";
import { LaterReadyDialog } from "./LaterReadyDialog";
import { ReadLaterPage } from "./ReadLater";
import { laterRows, StartLaterAll } from "./StartLater";

const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const NOW = new Date(2026, 11, 24, 8, 5).getTime(), DAY = 86_400_000;
const item = (id: string, daysAgo: number, more: Partial<LaterItem> = {}): LaterItem => ({ id, url: `https://${id}.example/story`, title: `Story ${id}`, addedAt: NOW - daysAgo * DAY, minutes: 6, copyAt: NOW - DAY, ...more });
const plan = (more: Partial<LaterReady> = {}): LaterReady => ({ ...withChoice(null, { when: { at: "08:00" }, day: "2026-12-25", count: 3, tell: true, model: false }), ...more });
const PACK = { at: NOW - 300_000, picks: [{ id: "a", why: "started" as const, about: "The tide tables of 1910 were wrong." }, { id: "b", why: "new" as const, about: "Boats plan around the moon." }] };
const LIST = [item("a", 9, { place: { block: 2, into: 0, done: 0.5 } }), item("b", 1), item("c", 40), item("d", 50)];
let root: HTMLElement, off: () => void = () => {}, call: ReturnType<typeof vi.fn>;
const originalUi = mini.ui, toast = vi.fn(), onOpen = vi.fn(), openList = vi.fn();
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(80); });
const state = async () => await mini.kv.get<LaterReady>(KV.laterReady);
const put = async (items: LaterItem[], ready: LaterReady | null) => {
  await mini.kv.set(KV.readLater, { v: 1, items } satisfies LaterList); await mini.kv.set(KV.laterReady, ready);
  await loadReadLater();
  off(); off = startLaterReady(openList);
  await settle();
};
const button = (label: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), label);
const press = async (label: string) => { await act(async () => { const b = button(label); b.focus(); b.click(); await vi.advanceTimersByTimeAsync(80); }); };
/** A row's menu, and one of its lines. */
const choose = async (name: string, line: string) => { await press(`More for ${name}`); await act(async () => { must([...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((x) => x.textContent?.startsWith(line)), line).click(); await vi.advanceTimersByTimeAsync(80); }); };
const show = async () => { act(() => render(<ReadLaterPage viewerId="v" reader={{ prefs: { theme: "auto", size: 18, width: "normal", font: "serif" }, onPrefs() {} } as never} onOpen={onOpen} onOpenTeam={() => {}} />, root)); await settle(); };
const rows = () => [...root.querySelectorAll(".lr-row")].map((r) => r.querySelector(".lr-ti")?.textContent);
const below = () => [...root.querySelectorAll(".rl-row .ti")].map((r) => r.textContent);

beforeAll(async () => { await init(); });
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear(); toast.mockClear(); onOpen.mockClear(); openList.mockClear(); resetStartUpdates();
  visible.value = true; laterReading.value = {}; laterReadyAsk.value = false; laterReady.value = null; laterReadyLoaded.value = false;
  Object.defineProperty(mini, "ui", { value: { ...originalUi, toast, toastError: vi.fn(), focus: vi.fn() }, configurable: true });
  call = vi.fn(async (id: string) => (id === "browser.watch.plan.v1" ? { modelReady: false } : { ready: 0 }));
  vi.spyOn(mini, "call").mockImplementation(call as never);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { off(); off = () => {}; act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; Object.defineProperty(mini, "ui", { value: originalUi, configurable: true }); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("the way in", () => {
  it("is offered once there is something to choose from", async () => {
    await put(LIST.slice(0, 3), null);
    await show();
    expect(root.textContent).not.toContain("Have a few ready each morning");
    await act(async () => { await mini.kv.set(KV.readLater, { v: 1, items: LIST }); await loadReadLater(); });
    await press("Have a few ready each morning…");
    expect(laterReadyAsk.value).toBe(true);
  });
  it("says how many more pages it takes while there are too few, and nothing on an empty list or once it is on", async () => {
    const says = () => /Save \d more pages? and Mini can have a few ready for you each morning\./.exec(root.textContent ?? "")?.[0];
    await put(LIST.slice(0, 1), null);
    await show();
    expect(says()).toBe("Save 3 more pages and Mini can have a few ready for you each morning.");
    const now = (items: LaterItem[]) => act(async () => { await mini.kv.set(KV.readLater, { v: 1, items }); await loadReadLater(); });
    // A page that was read is not one to choose from.
    await now([...LIST.slice(0, 3), item("done", 5, { readAt: NOW })]);
    expect(says()).toBe("Save 1 more page and Mini can have a few ready for you each morning.");
    await now(LIST);
    expect(says()).toBeUndefined();
    await now([]);
    expect(says()).toBeUndefined();
    await put(LIST.slice(0, 2), plan());
    expect(says()).toBeUndefined();
  });
  it("asks the time and how many, with choices already made, and is kept in one press", async () => {
    await put(LIST, null);
    laterReadyAsk.value = true;
    act(() => render(<LaterReadyDialog />, root)); await settle();
    const dialog = must(document.querySelector("[role=dialog]"), "dialog");
    expect(dialog.textContent).toMatch(/Every dayFirst: Tomorrow at 8:00/);
    expect(dialog.textContent).not.toContain("AI service"); // there is none here
    await press("5 pages");
    await press("Set time");
    expect(laterReadyAsk.value).toBe(false);
    expect(await state()).toMatchObject({ when: { at: "08:00" }, day: "2026-12-25", count: 5, tell: true });
    expect((await state())?.model).toBeUndefined();
    expect(toast.mock.calls.at(-1)?.[0]).toMatch(/^A few pages are ready every day at 8:00.AM\. Next: Tomorrow 8:00.AM$/);
    expect(call).toHaveBeenCalledWith("browser.readLater.ready.v1", {});
  });
  it("says when the notice comes for a time in quiet hours, and offers an AI service only where there is one, off", async () => {
    call.mockImplementation(async (id: string) => (id === "browser.watch.plan.v1" ? { modelReady: true } : { ready: 0 }));
    await put(LIST, plan({ when: { at: "06:30" } }));
    act(() => render(<LaterReadyDialog />, root)); await settle();
    const dialog = must(document.querySelector("[role=dialog]"), "dialog");
    expect(dialog.textContent).toMatch(/Your quiet hours end at 8:00.AM, so the notice comes then/);
    const ai = must([...dialog.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].at(-1), "the AI choice");
    expect(ai.checked).toBe(false);
    act(() => ai.click());
    await press("Save changes");
    expect((await state())?.model).toBe(true);
  });
  it("skips a time and stops, leaving Read later as it was", async () => {
    await put(LIST, plan({ pack: PACK }));
    act(() => render(<LaterReadyDialog />, root)); await settle();
    await press("Skip this time");
    expect((await state())?.day).toBe("2026-12-26");
    act(() => render(null, root)); act(() => render(<LaterReadyDialog />, root)); await settle();
    await press("Stop choosing pages");
    expect(await state()).toBeFalsy();
    expect((await mini.kv.get<LaterList>(KV.readLater))?.items).toHaveLength(4);
  });
});

describe("the list", () => {
  it("says how long, what each is about and why it is there, once, and counts nothing that waits", async () => {
    await put(LIST, plan({ pack: PACK }));
    await show();
    expect(rows()).toEqual(["Story a", "Story b"]);
    expect(below()).toEqual(["Story c", "Story d"]);
    expect(root.querySelector(".lr-head")?.textContent).toContain("2 pages, about 9 min");
    const said = [...root.querySelectorAll(".lr-row")].map((r) => r.textContent);
    expect(said[0]).toContain("The tide tables of 1910 were wrong.");
    expect(said[0]).toContain("3 min left · a.example · You started this one");
    expect(said[1]).toContain("6 min read · b.example · You saved it yesterday");
    expect(root.querySelector(".mini-pagehead")?.textContent).toBe("Read later");
    // In front of the person, so no notice is needed any more.
    expect((await state())?.pack?.seen).toBe(true);
  });
  it("says of a page below that its site no longer has it, once Mini found that out", async () => {
    await put([...LIST, item("e", 60, { copyAt: undefined }), item("f", 61, { copyAt: undefined })], plan({ pack: PACK, cannot: { e: { why: "gone", until: NOW + DAY } } }));
    await show();
    const about = [...root.querySelectorAll(".rl-row .ho")].map((x) => x.textContent);
    expect(about.at(-2)).toContain("No longer on its site");
    expect(about.at(-1)).toContain("Online only");
  });
  it("opens the saved words", async () => {
    await put(LIST, plan({ pack: PACK }));
    await show();
    await act(async () => { must(root.querySelector<HTMLElement>(".lr-row .lnk"), "the first page").click(); });
    expect(laterReading.value).toEqual({ v: "a" });
    expect(onOpen).not.toHaveBeenCalled();
  });
  it("leaves one for another day, with Undo, and gives the keyboard to the next", async () => {
    await put(LIST, plan({ pack: PACK }));
    await show();
    await choose("Story a", "Not today");
    expect(rows()).toEqual(["Story b"]);
    expect(below()).toContain("Story a");
    expect(document.activeElement?.closest(".lr-row")?.textContent).toContain("Story b");
    expect(root.querySelector(".rl-said")?.textContent).toContain("It’s still on Read later");
    await press("Undo");
    expect(rows()).toEqual(["Story a", "Story b"]);
  });
  it("puts another in its place, with Undo, and says when there is none", async () => {
    await put(LIST, plan({ pack: PACK }));
    await show();
    await press("Show another page instead of Story a");
    expect(root.querySelector("[role=alert]")?.textContent).toBe("There is no other page that can be ready now.");
    expect(rows()).toEqual(["Story a", "Story b"]);
    call.mockImplementation(async (_id: string, input: { do?: string; id?: string }) => {
      if (input.do !== "swap") return { ready: 0 };
      const s = must(await state(), "state"), pack = must(s.pack, "pack");
      await mini.kv.set(KV.laterReady, { ...s, pack: { ...pack, picks: pack.picks.map((p) => (p.id === input.id ? { id: "c", why: "earlier" } : p)) } });
      return { ready: 1 };
    });
    await press("Show another page instead of Story a");
    expect(rows()).toEqual(["Story c", "Story b"]);
    expect(root.textContent).toContain("From your list in November");
    await press("Undo");
    expect(rows()).toEqual(["Story a", "Story b"]);
  });
  it("ends calmly when all are read, and offers more only on a press", async () => {
    await put(LIST, plan({ pack: PACK }));
    await show();
    await choose("Story a", "Mark as read");
    await choose("Story b", "Mark as read");
    expect(rows()).toEqual([]);
    expect(root.querySelector(".lr-none")?.textContent).toContain("That’s all for now.");
    await press("Choose some now");
    expect(call).toHaveBeenCalledWith("browser.readLater.ready.v1", { do: "now" });
    expect(root.querySelector("[role=alert]")?.textContent).toBe("None of your saved pages could be made ready just now.");
  });
  it("steps aside while the person searches", async () => {
    await put([...LIST, ...Array.from({ length: 9 }, (_, i) => item(`x${i}`, 60 + i))], plan({ pack: PACK }));
    await show();
    const box = must(root.querySelector<HTMLInputElement>('[aria-label="Search Read later"]'), "the search");
    await act(async () => { box.value = "a.example"; box.dispatchEvent(new Event("input", { bubbles: true })); await vi.advanceTimersByTimeAsync(80); });
    expect(rows()).toEqual([]);
    expect(below()).toEqual(["Story a"]);
  });
});

describe("on New Tab", () => {
  it("is one row of news until the list was seen, and comes first in its Read later", async () => {
    await put(LIST, plan({ pack: PACK }));
    expect(startUpdates.value).toMatchObject([{ title: "Your reading is ready", what: "2 pages, about 9 min" }]);
    startUpdates.value[0]?.open();
    expect(openList).toHaveBeenCalled();
    await act(async () => { await startUpdates.value[0]?.dismiss(); });
    expect(startUpdates.value).toEqual([]);
    expect(laterRows().map((x) => x.id)).toEqual(["a", "b", "c"]);
    act(() => render(<StartLaterAll onAll={() => {}} />, root));
    expect(root.textContent).toBe("See all"); // how many wait is not said
  });
  it("says nothing after three lists that nobody opened", async () => {
    await put(LIST, plan({ pack: PACK, unopened: 3 }));
    expect(startUpdates.value).toEqual([]);
  });
});
