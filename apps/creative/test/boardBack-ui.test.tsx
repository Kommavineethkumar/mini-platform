// @vitest-environment happy-dom
// The board comes back (Trail, Labs; src/BoardBack.tsx): under a session's title, one quiet line when the board it was put on has
// changed, "From the board · 2 new cards and 1 card moved" with "Bring them in". The sheet lists each, ticked; "Bring in" writes
// what is ticked in one step that can be undone, and sets the rest aside. Lab off, an older Canvas, or view only: nothing.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import type { LinkStatus } from "@mini/sdk";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, link: undefined as unknown, kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    get settings() { return fx.settings; }, get link() { return fx.link; }, on: () => () => {},
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } },
  },
}));
import { useBoardBack, type UseBoardBack } from "../src/BoardBack";
import { BOARD_BACK_KEY, readBoardBack } from "../src/fromBoard";
import type { Item } from "../src/model";
import type { Room } from "../src/rooms";

const ME = { id: "me", name: "Rico" };
const ENTRIES = [
  { id: "c1", value: { t: "card", text: "Free trial for teams", lane: "ideas", by: ME, at: 1 } },
  { id: "c2", value: { t: "card", text: "Pricing page", lane: "ideas", by: ME, at: 2 } },
];
const NOTES = [
  { id: "n1", text: "Free trial for teams", lane: "Ideas", at: 10 },
  { id: "n2", text: "Pricing page", lane: "Shortlist", at: 20 },
  { id: "n3", text: "Ask the shop", lane: "Ideas", at: 30 },
  { id: "n4", text: "Partner with schools", lane: "Decided", at: 40 },
];

function fakeCanvas(answer: unknown, features = ["boards", "board"]) {
  const calls: [string, unknown][] = [];
  fx.link = {
    consume: (id: string) => {
      let status: LinkStatus = { link: id, state: "down", reason: "no_provider" };
      const subs = new Set<(s: LinkStatus) => void>();
      setTimeout(() => {
        if (id === "work.feedback.canvas") status = { link: id, state: "up", peer: { appId: "dev.mini.canvas", version: "1.8.0", features } };
        for (const f of subs) f(status);
      }, 0);
      return {
        get status() { return status; },
        on: (ev: string, fn: (s: LinkStatus) => void) => { if (ev === "status") subs.add(fn); return () => { subs.delete(fn); }; },
        call: async (name: string, args: unknown) => { calls.push([name, args]); return answer; },
        close: () => {},
      };
    },
    provide: () => ({ publish() {}, signal() {}, close() {} }),
  };
  return calls;
}
function fakeRoom() {
  const values = new Map<string, unknown>(ENTRIES.map((e) => [e.id, e.value]));
  const batches: unknown[] = [];
  const apply = (ops: { op: string; id: string; value?: unknown }[]) => { for (const o of ops) if (o.op === "del") values.delete(o.id); else values.set(o.id, o.value); };
  return {
    batches, values,
    room: { readOnly: false, status: "live", get: (id: string) => (values.has(id) ? { id, value: values.get(id) } : undefined), entries: () => [...values].map(([id, value]) => ({ id, value })),
      batch: vi.fn(async (ops: Parameters<typeof apply>[0]) => { batches.push(ops); apply(ops); }) } as unknown as Room<Item>,
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  fx.settings = { labsTrail: true }; fx.kv.clear(); fx.link = undefined;
});
afterEach(async () => { setOverlayHold(null); setOverlayReady(null); await act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

function Host(p: UseBoardBack) { return h("div", { class: "creative-app" }, useBoardBack(p)); }
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function show(o: Partial<UseBoardBack> = {}) {
  const r = fakeRoom();
  const offerUndo = vi.fn();
  await act(() => render(h(Host, { session: "s1", kind: "brainstorm", room: r.room, entries: ENTRIES, readOnly: false, me: ME, offerUndo, ...o }), root));
  await settle();
  return { ...r, offerUndo };
}
const line = () => document.querySelector(".board-back-line");
const press = async (el: Element | null | undefined) => { await act(() => { (el as HTMLElement).click(); }); await settle(); };
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

describe("The board comes back", () => {
  it("asks Canvas with the session's id and says what changed under the title", async () => {
    const calls = fakeCanvas({ ok: true, notes: NOTES });
    await show();
    expect(calls).toEqual([["board", { session: "s1" }]]);
    expect(line()?.textContent).toContain("From the board · 2 new cards and 1 card moved");
    expect(button("Bring them in")?.getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("the sheet lists each, ticked; Bring in writes what is ticked in one step, offers Undo, and sets the rest aside", async () => {
    fakeCanvas({ ok: true, notes: NOTES });
    const r = await show();
    await press(button("Bring them in"));
    const boxes = [...document.querySelectorAll<HTMLInputElement>(".board-back-sheet input[type=checkbox]")];
    expect(boxes.map((b) => b.checked)).toEqual([true, true, true]);
    expect(document.querySelector(".board-back-sheet")?.textContent).toMatch(/Ask the shop.*New in Ideas.*Partner with schools.*New in Decided.*Pricing page.*Moved to Shortlist/);
    // Untick the second new card.
    await act(() => { boxes[1]?.click(); });
    await press(button("Bring in 2"));
    expect(r.batches).toHaveLength(1);
    const ops = r.batches[0] as { op: string; id: string; value: { text: string; lane: string; by: unknown } }[];
    expect(ops.map((o) => [o.op, o.value.text, o.value.lane])).toEqual([["set", "Ask the shop", "ideas"], ["set", "Pricing page", "shortlist"]]);
    expect(ops[0]?.value.by).toEqual(ME);
    expect(r.offerUndo).toHaveBeenCalledTimes(1);
    const [, removed] = r.offerUndo.mock.calls[0] as [unknown, { text: string; restore: () => Promise<boolean> }];
    expect(removed.text).toBe("Brought in 2 from the board");
    expect(await removed.restore()).toBe(true);
    expect((r.batches[1] as { op: string }[]).map((o) => o.op)).toEqual(["del", "set"]);
    expect(readBoardBack(fx.kv.get(BOARD_BACK_KEY)).get("s1")?.aside).toEqual(["n4"]);
  });

  it("Undo leaves what a teammate did with those cards since, and says so", async () => {
    fakeCanvas({ ok: true, notes: NOTES });
    const onKept = vi.fn();
    const r = await show({ onKept });
    await press(button("Bring them in"));
    await press(button("Bring in 3"));
    const idOf = (text: string) => [...r.values].find(([, v]) => (v as { text?: string }).text === text)?.[0] ?? "";
    const shop = idOf("Ask the shop"), schools = idOf("Partner with schools");
    // Amy votes on one new card, and rewords the card that moved.
    r.values.set("v1", { t: "vote", card: shop, by: { id: "amy", name: "Amy" }, at: 50 });
    r.values.set("c2", { ...(r.values.get("c2") as object), text: "Pricing page for teams" });
    const [, removed] = r.offerUndo.mock.calls[0] as [unknown, { restore: () => Promise<boolean> }];
    expect(await removed.restore()).toBe(true);
    expect(r.values.get(shop)).toMatchObject({ text: "Ask the shop" });
    expect(r.values.has("v1")).toBe(true);
    expect(r.values.has(schools)).toBe(false);
    expect(r.values.get("c2")).toMatchObject({ text: "Pricing page for teams", lane: "ideas" });
    expect(onKept).toHaveBeenCalledWith(1);
  });

  it("Undo leaves a card where a teammate moved it since", async () => {
    fakeCanvas({ ok: true, notes: NOTES.slice(0, 2) });
    const onKept = vi.fn();
    const r = await show({ onKept });
    await press(button("Bring them in"));
    await press(button("Bring in 1"));
    r.values.set("c2", { ...(r.values.get("c2") as object), lane: "decided" });
    const [, removed] = r.offerUndo.mock.calls[0] as [unknown, { restore: () => Promise<boolean> }];
    expect(await removed.restore()).toBe(false);
    expect(r.values.get("c2")).toMatchObject({ lane: "decided" });
    expect(onKept).toHaveBeenCalledWith(1);
  });

  it("Not now closes the sheet and changes nothing", async () => {
    fakeCanvas({ ok: true, notes: NOTES });
    const r = await show();
    await press(button("Bring them in"));
    await press(button("Not now"));
    expect(document.querySelector(".board-back-sheet")).toBeNull();
    expect(r.batches).toEqual([]);
    expect(line()).not.toBeNull();
  });

  it("nothing: the board matches, an older Canvas, no answer, the lab off, or view only", async () => {
    fakeCanvas({ ok: true, notes: NOTES.slice(0, 1) });
    await show();
    expect(line()).toBeNull();
    await act(() => render(null, root));
    const calls = fakeCanvas({ ok: true, notes: NOTES }, ["boards"]);
    await show();
    expect([line(), calls]).toEqual([null, []]);
    await act(() => render(null, root));
    fakeCanvas({ ok: false });
    await show();
    expect(line()).toBeNull();
    await act(() => render(null, root));
    fx.settings = {};
    const off = fakeCanvas({ ok: true, notes: NOTES });
    await show();
    expect([line(), off]).toEqual([null, []]);
    await act(() => render(null, root));
    fx.settings = { labsTrail: true };
    fakeCanvas({ ok: true, notes: NOTES });
    await show({ readOnly: true });
    expect(line()).toBeNull();
  });
});
