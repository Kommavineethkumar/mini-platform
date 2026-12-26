// @vitest-environment happy-dom
// Passing paper, a real Copy (frame/paperDuplicate.ts): only on the press of Hand across with Copy picked, the shell asks the app
// behind the pane for a duplicate (`view.duplicate`), and the Copy pane opens what the app made. An app that answers nothing, or
// `not_found`, or something malformed keeps today's Copy, whose notice says it opens the same item. Undo takes the pane back, and
// only a second press asks the same frame to delete the copy (`view.duplicate.discard`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { makeNotesDuplicate as realNotesDuplicate } from "../../../../apps/notes/src/duplicate";
import { markReady, registerFrame } from "./bridge";
import { askDuplicate } from "./paperDuplicate";
import { PassingPaperMount } from "./PassingPaper";
import { apps, layout, titles, toasts } from "../state/store";
import { emptyRooms, roomFromArrangement } from "../state/rooms";
import { currentRoomId, roomsState } from "../state/roomsStore";
import { borrowed } from "../state/paperRoomsStore";
import { labPaper } from "../state/labs";
import { crossedOpen, paper, passDialogFor, resetPaperForTest } from "../state/passingPaper";

vi.mock("../state/sharedLayouts", () => ({ findPeople: async () => [] }));

const NOTES = "dev.mini.notes";
const item = { id: "n1", appId: NOTES, viewId: "main", slot: "pane", params: { noteId: "n_1" } } as const;
type Posted = { type: string; name?: string; id?: string; args?: { params?: unknown } };
/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined): T { if (v === null || v === undefined) throw new Error("missing"); return v; }
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.trim() === text);
const settle = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); };

const regs: { unregister(): void }[] = [];
let overlays: HTMLElement;
/** A frame for pane n1 whose app answers each command with `answer(msg)` (undefined: no answer at all). */
type FrameReply = Record<string, unknown> | undefined;
function frame(answer: (m: Posted) => FrameReply | Promise<FrameReply>) {
  const win = { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  win.postMessage.mockImplementation((m: Posted) => {
    if (m.type !== "command") return;
    // Round thirty: Hand across also asks where the pane is being read; this pane is at its top.
    const reply = m.name === "view.position" ? { output: null } : answer(m);
    const post = (result: FrameReply) => {
      if (result) queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, ...result }, source: win as unknown as MessageEventSource, origin: "null" })));
    };
    if (reply instanceof Promise) void reply.then(post);
    else post(reply);
  });
  const r = registerFrame({ itemId: "n1", appId: NOTES, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  regs.push(r);
  return { sent: () => win.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === "command" && m.name !== "view.position") };
}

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
  resetPaperForTest();
});

async function copyToBirch() {
  act(() => { passDialogFor.value = { pane: { key: "n1", appId: NOTES, viewId: "main", title: "Notes: Plan" }, params: item.params }; });
  click(byText('[role="tab"]', "Copy"));
  click(must([...document.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Client Birch")).querySelector("input"));
  click(byText("button", "Hand across"));
  await settle();
}
const birchParams = () => roomsState.value.rooms[0]?.layout.panes?.find((p) => p.appId === NOTES)?.params;

describe("asking the app for a duplicate", () => {
  it("takes a checked answer, and gives null for not_found, a malformed answer or no frame", async () => {
    expect(await askDuplicate("n1", NOTES, item.params)).toBeNull(); // no frame
    let answer: Record<string, unknown> | undefined = { output: { params: { noteId: "n_2" }, title: "Copy of Plan", extra: 1 } };
    const f = frame(() => answer);
    expect(await askDuplicate("n1", NOTES, item.params)).toMatchObject({ params: { noteId: "n_2" }, title: "Copy of Plan" });
    expect(f.sent()[0]).toMatchObject({ name: "view.duplicate", args: { params: { noteId: "n_1" } } });
    expect(await askDuplicate("n1", "dev.mini.other", item.params)).toBeNull(); // another app's frame is never asked
    answer = { error: { code: "not_found", message: "no" } };
    expect(await askDuplicate("n1", NOTES, item.params)).toBeNull();
    answer = { output: { params: "n_2", title: "Copy of Plan" } };
    expect(await askDuplicate("n1", NOTES, item.params)).toBeNull();
    answer = undefined; // an old app that never answers
    expect(await askDuplicate("n1", NOTES, item.params, 20)).toBeNull();
  });
});

describe("Copy in the pass dialog", () => {
  it("opens the duplicate in the room, and deletes it only on a second press after Undo", async () => {
    const f = frame((m) => (m.name === "view.duplicate" ? { output: { params: { noteId: "n_2" }, title: "Copy of Plan" } } : m.name === "view.duplicate.discard" ? { output: { deleted: true } } : undefined));
    await copyToBirch();
    expect($('[role="dialog"]')).toBeNull();
    expect(birchParams()).toEqual({ noteId: "n_2" });
    expect(layout.value.items.map((i) => i.params)).toEqual([{ noteId: "n_1" }]);
    expect(f.sent().map((m) => m.name)).toEqual(["view.duplicate"]);
    const t = must(toasts.value.at(-1));
    expect(t.text).toBe("Copied Notes: Plan into Client Birch as “Copy of Plan”.");
    act(() => must(t.onAction)());
    expect(birchParams()).toBeUndefined();
    expect(f.sent().map((m) => m.name)).toEqual(["view.duplicate"]); // Undo deletes nothing
    const offer = must(toasts.value.at(-1));
    expect(offer).toMatchObject({ text: "Took the copy back from Client Birch. “Copy of Plan” is still in Notes.", action: "Delete the copy" });
    act(() => must(offer.onAction)());
    await settle();
    expect(f.sent().at(-1)).toMatchObject({ name: "view.duplicate.discard", args: { params: { noteId: "n_2" } } });
    expect(must(toasts.value.at(-1)).text).toBe("Deleted “Copy of Plan” in Notes.");
  });

  it("an app that makes no duplicate keeps today's Copy, and the notice says it opens the same item", async () => {
    const f = frame(() => ({ error: { code: "not_found", message: "This view does not handle it." } }));
    await copyToBirch();
    expect(f.sent().map((m) => m.name)).toEqual(["view.duplicate"]);
    expect(birchParams()).toEqual({ noteId: "n_1" });
    expect(must(toasts.value.at(-1)).text).toBe("Copied Notes: Plan into Client Birch. It opens the same item, not a duplicate.");
  });

  it("asks nothing for a pass that would be refused, a lend or a give", async () => {
    const f = frame(() => ({ output: { params: { noteId: "n_2" }, title: "Copy of Plan" } }));
    act(() => { roomsState.value = { ...roomsState.value, rooms: roomsState.value.rooms.map((r) => ({ ...r, layout: { ...r.layout, mode: 3, weights: [1, 1, 1], panes: [0, 1, 2].map((col) => ({ col, appId: "term", viewId: "main" })), dock: { size: 200, span: "first", appId: "term", viewId: "main" } } })) }; });
    await copyToBirch();
    expect(must($('[role="dialog"]')).textContent).toContain("Client Birch is full");
    expect(f.sent()).toEqual([]);
    expect(paper.value.passes).toHaveLength(0);
    act(() => { passDialogFor.value = null; roomsState.value = { ...roomsState.value, rooms: roomsState.value.rooms.map((r) => ({ ...r, layout: { ...r.layout, mode: 1, weights: [1], panes: [{ col: 0, appId: "term", viewId: "main" }], dock: undefined } })) }; });
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: NOTES, viewId: "main", title: "Notes: Plan" }, params: item.params }; });
    click(must([...document.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Client Birch")).querySelector("input"));
    click(byText("button", "Hand across")); // a lend
    await settle();
    expect(f.sent()).toEqual([]);
    expect(paper.value.passes[0]).toMatchObject({ mode: "lend" });
  });
});

describe("Give with Keep a copy for me (round eighteen)", () => {
  async function giveToBirch() {
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: NOTES, viewId: "main", title: "Notes: Plan" }, params: item.params }; });
    click(byText('[role="tab"]', "Give"));
    click(must([...document.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent?.startsWith("Keep a copy for me"))).querySelector("input"));
    click(must([...document.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Client Birch")).querySelector("input"));
    click(byText("button", "Hand across"));
    await settle();
  }

  it("asks for a duplicate on the press, gives the pane as it was, and turns this pane to the copy", async () => {
    const f = frame((m) => (m.name === "view.duplicate" ? { output: { params: { noteId: "n_2" }, title: "Copy of Plan" } } : m.name === "view.duplicate.discard" ? { output: { deleted: true } } : undefined));
    await giveToBirch();
    expect($('[role="dialog"]')).toBeNull();
    expect(birchParams()).toEqual({ noteId: "n_1" });
    expect(layout.value.items).toMatchObject([{ id: "n1", params: { noteId: "n_2" } }]);
    // the same frame is told to show the copy, so a later delete reaches the frame that made it
    expect(f.sent().map((m) => m.name)).toEqual(["view.duplicate", "view.params"]);
    expect(f.sent()[1]).toMatchObject({ args: { noteId: "n_2" } });
    const t = must(toasts.value.at(-1));
    expect(t.text).toBe("Gave Notes: Plan to Client Birch. You kept “Copy of Plan”.");
    act(() => { crossedOpen.value = true; });
    expect(must($(".pp-log")).textContent).toContain("Moved there · you kept “Copy of Plan”");
    act(() => { crossedOpen.value = false; });
    act(() => must(t.onAction)());
    expect(birchParams()).toBeUndefined();
    expect(layout.value.items).toMatchObject([{ id: "n1", params: { noteId: "n_1" } }]);
    expect(f.sent().map((m) => m.name)).toEqual(["view.duplicate", "view.params", "view.params"]);
    const offer = must(toasts.value.at(-1));
    expect(offer).toMatchObject({ text: "Took it back from Client Birch. Notes: Plan is back in its pane. “Copy of Plan” is still in Notes.", action: "Delete the copy" });
    act(() => must(offer.onAction)());
    await settle();
    expect(f.sent().at(-1)).toMatchObject({ name: "view.duplicate.discard", args: { params: { noteId: "n_2" } } });
    expect(must(toasts.value.at(-1)).text).toBe("Deleted “Copy of Plan” in Notes.");
  });

  it("an app that makes no duplicate keeps the same item, and the notice says so", async () => {
    const f = frame(() => ({ error: { code: "not_found", message: "no" } }));
    await giveToBirch();
    expect(f.sent().map((m) => m.name)).toEqual(["view.duplicate"]);
    expect(birchParams()).toEqual({ noteId: "n_1" });
    expect(layout.value.items).toMatchObject([{ id: "n1", params: { noteId: "n_1" } }]);
    expect(must(toasts.value.at(-1)).text).toBe("Gave Notes: Plan to Client Birch. You kept a copy. It opens the same item, not a duplicate.");
  });

  it("a give without Keep a copy asks the app for nothing", async () => {
    const f = frame(() => ({ output: { params: { noteId: "n_2" }, title: "Copy of Plan" } }));
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: NOTES, viewId: "main", title: "Notes: Plan" }, params: item.params }; });
    click(byText('[role="tab"]', "Give"));
    click(must([...document.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Client Birch")).querySelector("input"));
    click(byText("button", "Hand across"));
    await settle();
    expect(f.sent()).toEqual([]);
    expect(birchParams()).toEqual({ noteId: "n_1" });
    expect(must(toasts.value.at(-1)).text).toBe("Gave Notes: Plan to Client Birch.");
  });
});

it("completes the local Passing Paper copy outcome using Notes rules and fake storage", async () => {
  const original = "Plan\ndraft to pass";
  const have = new Map<string, string>([["n_1", original]]);
  const discarded: string[] = [];
  const notes = realNotesDuplicate(() => ({
    refusal: () => null,
    open: async () => ({ id: "n_1", text: must(have.get("n_1")) }),
    create: async (text, source) => {
      expect(source).toBe("n_1");
      have.set("n_2", text);
      return { id: "n_2" };
    },
    read: async id => have.get(id) ?? null,
    trash: async id => { discarded.push(id); return have.delete(id); },
  }));
  const f = frame(async m => {
    const req = { params: (m.args?.params as Record<string, unknown> | undefined) ?? null };
    if (m.name === "view.duplicate") return { output: await notes.duplicate(req) };
    if (m.name === "view.duplicate.discard") return { output: await notes.discard(req) };
    return undefined;
  });
  await copyToBirch();
  await vi.waitFor(() => expect(birchParams()).toEqual({ noteId: "n_2" }));
  expect(have.get("n_1")).toBe(original);
  expect(have.get("n_2")).toBe("Copy of Plan\ndraft to pass");
  expect(layout.value.items.map(i => i.params)).toEqual([{ noteId: "n_1" }]);
  expect(f.sent().map(m => m.name)).toEqual(["view.duplicate"]);
  act(() => must(must(toasts.value.at(-1)).onAction)());
  expect(birchParams()).toBeUndefined();
  expect(have.has("n_2")).toBe(true);
  expect(discarded).toEqual([]);
  const offer = must(toasts.value.at(-1));
  expect(offer.action).toBe("Delete the copy");
  act(() => must(offer.onAction)());
  await settle();
  await vi.waitFor(() => expect(must(toasts.value.at(-1)).text).toBe("Deleted “Copy of Plan” in Notes."));
  expect(discarded).toEqual(["n_2"]);
  expect([...have]).toEqual([["n_1", original]]);
});
