// @vitest-environment happy-dom
// Which Canvas boards the open note is on, in the bar under it, and the one row in More (src/ui/OnBoards.tsx): one board, several, none, no
// Canvas, its switch off, another note opened meanwhile, coming back, a team's note, and typing that is not saved yet.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniCollab } from "@mini/sdk";
import type { Note } from "../src/core";

const ACTION = "canvas.copies.where.v1";
const NOTE = { id: "n_1", text: "# Plan\n- Town hall", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({ list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn() }));
const h = vi.hoisted(() => ({ collab: undefined as unknown, openView: vi.fn(), call: vi.fn(), toastError: vi.fn(), listed: undefined as unknown, active: new Set<(a: boolean) => void>(), params: {} as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get context() { return h.collab ? { workspace: "ws_1", account: "acc_1", org: "org_1" } : { workspace: "local:ws_1" }; }, get collab() { return h.collab; }, settings: {}, get view() { return { params: h.params, slot: "pane" }; },
    cap: async (capability: string, op: string) => { if (capability !== "actions.invoke" || op !== "list") throw new Error("no"); return h.listed; },
    call: h.call, onActive: (cb: (a: boolean) => void) => { h.active.add(cb); cb(true); return () => { h.active.delete(cb); }; },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, request: async () => [], kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: h.toastError, openView: h.openView },
  },
}));
import { createCollabRoom } from "@mini/sdk";
import { App } from "../src/App";
import { note, noteScope, sharedNotes } from "./shared-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.body.appendChild(document.createElement("div"));
const rooms: { close(): void }[] = [];
const PLAN = { title: "Launch plan", frame: "Ideas", back: { go: "f:1", ws: "local:ws_1" } }, TRIP = { title: "Trip", back: { board: "canvas.copy.b1" } };
let clock = 0, boards: unknown = { on: true, boards: [] };
beforeEach(() => {
  boards = { on: true, boards: [] };
  Object.assign(h, { collab: undefined, params: { noteId: "n_1" }, listed: { actions: [{ id: ACTION }] } });
  h.call.mockImplementation(async (a: string) => { if (a !== ACTION) return {}; if (boards instanceof Error) throw boards; return boards; });
  apiMocks.list.mockResolvedValue([NOTE, { ...NOTE, id: "n_2", text: "# Budget\n- Ask", title: "Budget" }]);
  clock = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => clock);
});
afterEach(async () => { await act(async () => { render(null, host); }); for (const r of rooms.splice(0)) r.close(); vi.restoreAllMocks(); vi.clearAllMocks(); h.call.mockReset(); });
const tick = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); await tick(); };
const press = async (b: Element | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { (b as HTMLElement).click(); }); await tick(); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const names = () => rows().map((b) => b.querySelector(".t")?.firstChild?.textContent);
const row = (name: string) => rows()[names().indexOf(name)];
const more = async () => { await press(host.querySelector('.editor .bar [aria-label="More"]')); if (names().includes("More…")) await press(row("More…")); };
const chip = () => host.querySelector<HTMLElement>(".foot .on-boards");
const asked = () => h.call.mock.calls.filter(([a]) => a === ACTION).map(([, i]) => i);
/** Back to Notes from another view, later than the last look. */
const back = async () => { clock += 5000; await act(async () => { for (const cb of [...h.active]) { cb(false); cb(true); } window.dispatchEvent(new Event("focus")); }); await tick(); };

it("says the board the note is on, opens Canvas at its frame, and More opens it too, in place of the two ways to put it on one", async () => {
  boards = { on: true, boards: [PLAN] };
  await mount();
  expect(asked()).toEqual([{ kind: "note", ref: "n_1" }]);
  expect(chip()?.textContent).toBe("On the board Launch plan");
  expect(chip()?.title).toBe("On the board Launch plan. In the frame “Ideas”. Open it there.");
  await press(chip());
  expect(h.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: PLAN.back });
  await more();
  expect([row("Lay out on a board…"), row("Put on a board")]).toEqual([undefined, undefined]);
  await press(row("Open its board"));
  expect(h.openView).toHaveBeenCalledTimes(2);
  expect(h.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: PLAN.back });
});

it("several stand behind one line, each with its frame", async () => {
  boards = { on: true, boards: [PLAN, TRIP] };
  await mount();
  const line = chip()?.querySelector("button");
  expect([line?.textContent, line?.getAttribute("aria-expanded")]).toEqual(["On 2 boards", "false"]);
  await press(line);
  expect(rows().map((r) => r.querySelector(".t")?.textContent)).toEqual(["Launch plan, In the frame “Ideas”", "Trip"]);
  await press(rows()[1]);
  expect(rows()).toEqual([]);
  expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.canvas", view: "main", params: TRIP.back });
});

it("on no board there is only the row, which saves what was typed and opens Canvas on the preview of this note", async () => {
  apiMocks.update.mockImplementation(async (_: string, patch: object) => ({ ...NOTE, ...patch, updatedAt: 4000 }));
  await mount();
  expect(chip()).toBeNull();
  const ta = host.querySelector<HTMLTextAreaElement>("textarea.body");
  if (!ta) throw new Error("no text");
  await act(async () => { ta.value = "# Plan\n- Old mill"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await more();
  expect(row("Put on a board")).toBeUndefined();
  await press(row("Lay out on a board…"));
  expect(apiMocks.update).toHaveBeenCalledTimes(1);
  expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.canvas", view: "main", params: { layOut: { kind: "note", id: "n_1", at: clock } } });
});

it("opens nothing when what was typed could not be saved, and says so", async () => {
  apiMocks.update.mockRejectedValue(new Error("disk full"));
  await mount();
  const ta = host.querySelector<HTMLTextAreaElement>("textarea.body");
  if (!ta) throw new Error("no text");
  await act(async () => { ta.value = "# Plan\n- Old mill"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await more();
  await press(row("Lay out on a board…"));
  expect(h.openView).not.toHaveBeenCalled();
  expect(h.toastError).toHaveBeenCalledWith("What you typed could not be saved first, so nothing was laid out. Save the note, then try again.");
});

it("with the switch off, or an answer that is none, More keeps what it had and nothing else shows; without Canvas nobody is asked", async () => {
  await mount();
  for (const answer of [{ on: false, boards: [PLAN] }, null, "x", { boards: [PLAN] }, new Error("forbidden")]) {
    boards = answer;
    await back();
    expect(chip()).toBeNull();
    await more();
    expect([!!row("Put on a board"), !!row("Lay out on a board…"), !!row("Open its board")]).toEqual([true, false, false]);
    await press(host.querySelector('.editor .bar [aria-label="More"]'));
  }
  h.call.mockClear();
  h.listed = { actions: [{ id: "canvas.meeting.ready.v1" }] };
  await back();
  expect(asked()).toEqual([]);
});

it("looks again once when the person is back, never by itself, and never shows the boards of the note before", async () => {
  await mount();
  boards = { on: true, boards: [PLAN] };
  await tick(60);
  expect([asked().length, chip()]).toEqual([1, null]);
  await back();
  expect(asked()).toHaveLength(2);
  expect(chip()?.textContent).toContain("Launch plan");
  let answer: (v: unknown) => void = () => {};
  h.call.mockImplementation((_: string, i: { ref: string }) => (i.ref === "n_2" ? new Promise((r) => { answer = r; }) : Promise.resolve(boards)));
  await press([...host.querySelectorAll(".item")].find((r) => r.textContent?.includes("Budget")));
  await tick();
  expect(chip()).toBeNull();
  await press([...host.querySelectorAll(".item")].find((r) => r.textContent?.includes("Plan")));
  await act(async () => { answer({ on: true, boards: [TRIP] }); });
  await tick();
  expect(chip()?.textContent).toBe("On the board Launch plan");
});

it("asks nothing of a team's note", async () => {
  const net = sharedNotes(), scope = noteScope("member"), device = net.device(scope);
  net.portal.set("n_a", note("n_a", "Plan"));
  h.params = {};
  h.collab = {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
    room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; },
  } as unknown as MiniCollab;
  boards = { on: true, boards: [PLAN] };
  await mount();
  await press([...host.querySelectorAll(".item")].find((r) => r.textContent?.includes("Plan")));
  await tick();
  expect(host.querySelector(".foot")).toBeTruthy();
  expect([asked(), chip()]).toEqual([[], null]);
});
