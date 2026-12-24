// @vitest-environment happy-dom
// Passing paper, round thirty: where you were reading goes with the pane (frame/paperPosition.ts). On the press of Hand across
// to a Room on this device, with "Open it where I am reading" left on, the shell asks the pane `view.position` and the record
// keeps the answer; turned off, or for a pass to a person, nothing is asked and nothing is kept. A Copy asks it alongside the
// duplicate. The record keeps a spot only for a pass on this device, checked as it is read back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markReady, registerFrame } from "./bridge";
import { askReading, canAskReading } from "./paperPosition";
import { PassingPaperMount, READING_SUB } from "./PassingPaper";
import { apps, layout, titles, toasts } from "../state/store";
import { emptyRooms, roomFromArrangement } from "../state/rooms";
import { currentRoomId, roomsState } from "../state/roomsStore";
import { borrowed } from "../state/paperRoomsStore";
import { labPaper } from "../state/labs";
import { emptyPaper, paper, parsePaper, passDialogFor, passPane, resetPaperForTest, serialisePaper } from "../state/passingPaper";

const findPeople = vi.fn(async (_q: string) => [{ userId: "usr_p", name: "Priya Nair" }]);
vi.mock("../state/sharedLayouts", () => ({ findPeople: (q: string) => findPeople(q) }));

const NOTES = "dev.mini.notes";
const item = { id: "n1", appId: NOTES, viewId: "main", slot: "pane", params: { noteId: "n_1" } } as const;
type Posted = { type: string; name?: string; id?: string; args?: unknown };
function must<T>(v: T | null | undefined): T { if (v === null || v === undefined) throw new Error("missing"); return v; }
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.trim() === text);
const settle = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); };
const reading = () => paper.value.passes.at(-1)?.reading;

const regs: { unregister(): void }[] = [];
let overlays: HTMLElement;
/** A ready frame for pane n1 answering each command with `answer(msg)` (undefined: no answer). */
function frame(answer: (m: Posted) => Record<string, unknown> | undefined) {
  const win = { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  win.postMessage.mockImplementation((m: Posted) => {
    if (m.type !== "command") return;
    const reply = answer(m);
    if (reply) queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, ...reply }, source: win as unknown as MessageEventSource, origin: "null" })));
  });
  const r = registerFrame({ itemId: "n1", appId: NOTES, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  regs.push(r);
  return { sent: () => win.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === "command").map((m) => m.name) };
}
const at40 = (m: Posted) => (m.name === "view.position" ? { output: { x: 0, y: 0.4 } } : undefined);

beforeEach(() => {
  resetPaperForTest();
  apps.value = [{ id: NOTES, manifest: { name: "Notes", category: "tool", views: [{ id: "main", title: "Notes", slots: ["pane", "dock"] }] } } as never];
  titles.value = { n1: { title: "Plan" } };
  layout.value = { mode: 1, items: [item] };
  const birch = roomFromArrangement({ mode: 1, items: [{ id: "t1", appId: "term", viewId: "main", slot: "pane" }] }, [], { maxCols: 3, now: Date.now() }, { id: "rm_bbbb2222", name: "Client Birch", origin: "save" });
  roomsState.value = { ...emptyRooms(), rooms: [birch] };
  overlays = document.createElement("div");
  document.body.append(overlays);
  act(() => { labPaper.value = true; render(h(PassingPaperMount, {}), overlays); });
});
afterEach(() => {
  act(() => { render(null, overlays); });
  overlays.remove();
  for (const r of regs.splice(0)) r.unregister();
  labPaper.value = false; apps.value = []; titles.value = {}; toasts.value = [];
  roomsState.value = emptyRooms(); currentRoomId.value = null; layout.value = { mode: 1, items: [] }; borrowed.value = new Map();
  resetPaperForTest(); findPeople.mockClear();
});

function openDialog(how: "Lend" | "Give" | "Copy" = "Lend") {
  act(() => { passDialogFor.value = { pane: { key: "n1", appId: NOTES, viewId: "main", title: "Notes: Plan" }, params: item.params }; });
  click(byText('[role="radio"]', how));
}
const pickBirch = () => click(must([...document.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Client Birch")).querySelector("input"));
const readingBox = () => [...document.querySelectorAll<HTMLElement>("label, [role=checkbox]")].find((e) => e.textContent?.includes("Open it where I am reading"));

describe("asking where the pane is being read", () => {
  it("takes a checked answer, and gives null with no frame, for another app, at the top, on an older SDK or when slow", async () => {
    expect(canAskReading("n1", NOTES)).toBe(false);
    expect(await askReading("n1", NOTES)).toBeNull();
    let answer: Record<string, unknown> | undefined = { output: { x: 0, y: 0.123456 } };
    frame(() => answer);
    expect(canAskReading("n1", NOTES)).toBe(true);
    expect(canAskReading("n1", "dev.mini.other")).toBe(false);
    expect(await askReading("n1", NOTES)).toEqual({ x: 0, y: 0.1235 });
    expect(await askReading("n1", "dev.mini.other")).toBeNull();
    answer = { output: null };
    expect(await askReading("n1", NOTES)).toBeNull();
    answer = { error: { code: "not_found", message: "no" } };
    expect(await askReading("n1", NOTES)).toBeNull();
    answer = undefined;
    expect(await askReading("n1", NOTES, 20)).toBeNull();
  });
});

describe("Hand across to a room on this device", () => {
  it("carries where the pane is being read, with the box left on", async () => {
    const f = frame(at40);
    openDialog();
    expect(readingBox()).toBeUndefined(); // nobody picked yet
    pickBirch();
    expect(must(readingBox()).textContent).toContain(READING_SUB);
    click(byText("button", "Hand across"));
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(f.sent()).toEqual(["view.position"]);
    expect(reading()).toEqual({ x: 0, y: 0.4 });
    expect(must(toasts.value.at(-1)).text).toBe("Lent Notes: Plan to Client Birch.");
  });

  it("asks nothing and keeps nothing when the person turns the box off", async () => {
    const f = frame(at40);
    openDialog();
    pickBirch();
    click(must(readingBox()).querySelector("input") ?? readingBox());
    click(byText("button", "Hand across"));
    await settle();
    expect(f.sent()).toEqual([]);
    expect(paper.value.passes).toHaveLength(1);
    expect(reading()).toBeUndefined();
  });

  it("still passes, at its top, when the pane does not answer in time", async () => {
    frame(() => undefined);
    openDialog();
    pickBirch();
    click(byText("button", "Hand across"));
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    expect(paper.value.passes).toHaveLength(1);
    expect(reading()).toBeUndefined();
  });

  it("a Copy asks it alongside the duplicate, and the copy carries it", async () => {
    const f = frame((m) => (m.name === "view.duplicate" ? { output: { params: { noteId: "n_2" }, title: "Copy of Plan" } } : at40(m)));
    openDialog("Copy");
    pickBirch();
    click(byText("button", "Hand across"));
    await settle();
    expect([...f.sent()].sort()).toEqual(["view.duplicate", "view.position"]);
    expect(reading()).toEqual({ x: 0, y: 0.4 });
    expect(paper.value.passes.at(-1)?.mode).toBe("copy");
  });

  it("offers no box and asks nothing for a pass to a person, which stays a preview", async () => {
    const f = frame(at40);
    openDialog();
    await act(async () => { await new Promise((r) => setTimeout(r, 260)); });
    click(must(byText("label", "Priya Nair")).querySelector("input") ?? byText("label", "Priya Nair"));
    expect(readingBox()).toBeUndefined();
    click(byText("button", "Hand across"));
    await settle();
    expect(f.sent()).toEqual([]);
    expect(reading()).toBeUndefined();
  });
});

describe("the record keeps a reading spot only on this device", () => {
  const pane = { key: "n1", appId: NOTES, viewId: "main", title: "Plan" };
  const place = { roomId: "rm_b", key: "c1", appId: NOTES, viewId: "main" };
  let n = 0;
  const id = () => `id${++n}`;

  it("keeps a checked spot for a room or a window, never for a person, and drops a malformed one", () => {
    const now = Date.now();
    const toRoom = passPane(emptyPaper(), { pane, mode: "lend", holder: { userId: "room:rm_b", name: "B" }, place, reading: { x: 0, y: 0.55555 } }, now, id);
    expect(toRoom.ok && toRoom.pass.reading).toEqual({ x: 0, y: 0.5556 });
    const toPerson = passPane(emptyPaper(), { pane, mode: "lend", holder: { userId: "usr_p", name: "Priya" }, reading: { x: 0, y: 0.5 } }, now, id);
    expect(toPerson.ok && toPerson.pass.reading).toBeUndefined();
    const junk = passPane(emptyPaper(), { pane, mode: "copy", holder: { userId: "room:rm_b", name: "B" }, place, reading: { y: "half" } }, now, id);
    expect(junk.ok && junk.pass.reading).toBeUndefined();
    const toWin = passPane(emptyPaper(), { pane, mode: "give", holder: { userId: "win:w2", name: "W" }, window: { windowId: "w2", appId: NOTES, viewId: "main" }, reading: { x: 1, y: 2 } }, now, id);
    expect(toWin.ok && toWin.pass.reading).toEqual({ x: 1, y: 1 });
  });

  it("reads it back checked, and drops one on a record that went nowhere on this device", () => {
    const now = Date.now();
    const r = passPane(emptyPaper(), { pane, mode: "lend", holder: { userId: "room:rm_b", name: "B" }, place, reading: { x: 0, y: 0.3 } }, now, id);
    if (!r.ok) throw new Error(r.message);
    expect(parsePaper(serialisePaper(r.state), now).passes[0]?.reading).toEqual({ x: 0, y: 0.3 });
    const raw = JSON.parse(serialisePaper(r.state)) as { passes: Record<string, unknown>[] };
    raw.passes[0] = { ...raw.passes[0], reading: { x: 0, y: 9 } };
    expect(parsePaper(JSON.stringify(raw), now).passes[0]?.reading).toEqual({ x: 0, y: 1 });
    raw.passes[0] = { ...raw.passes[0], place: undefined, reading: { x: 0, y: 0.3 } };
    expect(parsePaper(JSON.stringify(raw), now).passes[0]?.reading).toBeUndefined();
  });
});
