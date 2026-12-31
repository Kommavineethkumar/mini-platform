// @vitest-environment happy-dom
// The team's boards (useTeamBoards.ts) in the real Canvas, over teamNet.ts's relay: this person has the app open, and a teammate
// works through rooms of her own. Mini's sidebar, toasts and shared items are faked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { Icon } from "@mini/kit";
import { act } from "preact/test-utils";
import { type CollabRole, type CollabScope, personalCollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, params: {} as Record<string, unknown>, toast: vi.fn(),
  rows: new Map<string, SidebarEntry>(), commands: [] as ((c: { name: string; args?: unknown }) => void)[],
  handlers: new Map<string, (args: { id: string; action?: string }) => unknown>(),
  shown: [] as unknown[], did: [] as string[], open: undefined as ((key: string) => unknown) | undefined, places: undefined as unknown,
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "ws_1" }; },
      settings: {}, get view() { return { params: mocks.params, instance: "v1" }; }, visible: true, handle, duplicate: real.makeDuplicate(handle), get places() { return mocks.places; },
      shared: { show: (item: unknown) => { mocks.shown.push(item); }, did: (words: string) => { mocks.did.push(words); }, onOpen: (cb: (key: string) => unknown) => { mocks.open = cb; return () => { mocks.open = undefined; }; } },
      on: (name: string, fn: (c: { name: string; args?: unknown }) => void) => { if (name === "command") mocks.commands.push(fn); return () => { mocks.commands = mocks.commands.filter((f) => f !== fn); }; },
      ui: { setTitle: vi.fn(), toast: (...a: unknown[]) => mocks.toast(...a), openView: vi.fn() },
      sidebar: {
        list: async () => [...mocks.rows.values()],
        upsert: async (e: SidebarEntry[]) => { for (const r of e) mocks.rows.set(r.id, r); return e.length; },
        remove: async (ids: string[]) => { for (const id of ids) mocks.rows.delete(id); return ids.length; },
        set: async () => 0, on: (cmd: string, fn: (args: { id: string; action?: string }) => unknown) => { mocks.handlers.set(cmd, fn); return () => { mocks.handlers.delete(cmd); }; },
      },
      activeInterval: () => () => {},
    },
  };
});
import type { SidebarEntry } from "@mini/sdk";
import { BOARD_MADE } from "@mini/types/projectBoard";
import { App } from "../src/App";
import { type Note, validNote } from "../src/feedback";
import { type BoxShape, type Shape, validShape } from "../src/model";
import { besideBoard, MAX_TEAM_BOARDS, TEAM_BOARD_ELSEWHERE, TEAM_BOARD_MISSING, TEAM_FULL, TEAM_LIST_ROOM, TEAM_OFFLINE, type TeamBoardEntry } from "../src/teamBoards";
import { closeMenus, moreRow } from "./fixtures/boardMenus";
import { fakeCollab, fakeKv, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const LAUNCH = "canvas.team.launch1", RETRO = "canvas.team.retro22";
const ASHA = { id: "usr_asha", name: "Asha" };
const box = (x: number): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent" });
const host = document.createElement("div");
document.body.append(host);
let net: ReturnType<typeof relay>;
beforeEach(() => { net = relay(); mocks.rows.clear(); mocks.handlers.clear(); mocks.commands = []; mocks.toast.mockReset(); mocks.shown.length = 0; mocks.did.length = 0; mocks.params = {}; mocks.places = undefined; mocks.kv = fakeKv(); });
afterEach(async () => { await act(async () => { render(null, host); }); });

const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
/** Asha, on her own computer. */
const asha = () => fakeCollab(teamScope("member", ASHA), net).collab;
const ashaList = () => asha().room<TeamBoardEntry, never>(TEAM_LIST_ROOM);
/** A board's entry as her list has it. */
const at = (list: Awaited<ReturnType<typeof ashaList>>, id: string): TeamBoardEntry => {
  const e = list.get(id);
  if (!e) throw new Error(`${id} is not on the list`);
  return e.value;
};
const ashaDraws = async (board: string, n: number) => {
  const room = await asha().room(board, { validate: validShape });
  await room.batch(Array.from({ length: n }, (_, i) => ({ op: "set" as const, id: `abc:${i + 1}`, value: box(i * 200) })));
  room.close();
};
const ashaMakes = async (id: string, title: string, shapes: number, when = 5) => {
  await ashaDraws(id, shapes);
  const list = await ashaList();
  await list.update(id, { title, by: ASHA, at: when });
  list.close();
};
const mount = async (scope: CollabScope = teamScope("member")) => {
  const device = fakeCollab(scope, net);
  mocks.collab = device.collab;
  await act(async () => { render(<App />, host); });
  await settle();
  return device;
};
const rows = () => [...mocks.rows.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const titles = () => rows().map((r) => r.title);
const active = () => rows().filter((r) => r.state?.active).map((r) => r.title);
const command = async (cmd: string, args: { id: string; action?: string }) => {
  const fn = mocks.handlers.get(cmd);
  if (!fn) throw new Error(`no ${cmd}`);
  await act(async () => { await fn(args); });
  await settle();
};
const label = () => host.querySelector("canvas")?.getAttribute("aria-label");
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words);
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { b.click(); }); await settle(); };
const dialog = () => document.querySelector<HTMLElement>(".canvas-new-board");
const nameIt = async (t: string) => {
  const f = dialog()?.querySelector("input");
  if (!f) throw new Error("no name field");
  await act(async () => { f.value = t; f.dispatchEvent(new Event("input", { bubbles: true })); });
};
const listed = () => [...net.room(TEAM_LIST_ROOM).entries].filter(([, e]) => !e.tomb).map(([id, e]) => ({ id, ...(e.value as TeamBoardEntry) }));
const said = () => `${host.textContent} ${mocks.toast.mock.calls.flat().join(" ")}`;

it("asks for a name, makes a team board, and is on it; a teammate's list has it at once", async () => {
  await ashaDraws("canvas", 2);
  const hers = await ashaList();
  await mount();
  await press(await moreRow("New team board", host));
  await nameIt("Launch plan");
  await press(button("Make board"));
  expect(dialog()).toBeNull();
  expect(label()).toContain("0 shapes");
  expect(titles()).toEqual(["Design", "Launch plan"]);
  expect(active()).toEqual(["Launch plan"]);
  expect(hers.entries().map((e) => [e.value.title, e.value.by])).toEqual([["Launch plan", { id: "usr_me", name: "Me" }]]);
  expect(net.entries.size).toBe(2); // the first board is as it was
  hers.close();
});

it("lets the sidebar's New board choose between the team and only this person", async () => {
  await mount();
  await command("create", { id: "" });
  expect(dialog()?.textContent).toContain("Only you");
  await nameIt("My sketches");
  await press(button("Make board"));
  expect(listed()).toEqual([]);
  expect(rows().map((r) => [r.title, r.subtitle])).toEqual([["Design", "Team board"], ["My sketches", "Board on this device"]]);
});

it("tells Mini of a board of the person's own made here, for the project the window is in, and never of a team's", async () => {
  const posted: { type?: string; board?: string }[] = [];
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: { type?: string }) => { posted.push(m); } } });
  try {
    await mount();
    await press(await moreRow("New team board", host));
    await nameIt("Launch plan");
    await press(button("Make board"));
    expect(posted.filter((m) => m.type === BOARD_MADE)).toEqual([]);
    await command("create", { id: "" });
    await nameIt("My sketches");
    await press(button("Make board"));
    const own = rows().find((r) => r.title === "My sketches")?.id;
    expect(own).toMatch(/^canvas\.copy\./);
    expect(posted.filter((m) => m.type === BOARD_MADE)).toEqual([{ mini: 1, type: BOARD_MADE, board: own }]);
  } finally { Object.defineProperty(window, "parent", { configurable: true, value: window }); }
});

it("shows a teammate's new board without a reload, follows its new name, and opens it with her shapes", async () => {
  await ashaDraws("canvas", 2);
  await mount();
  expect(titles()).toEqual(["Design"]);
  await ashaMakes(LAUNCH, "Launch", 3);
  await settle();
  expect(titles()).toEqual(["Design", "Launch"]);
  const hers = await ashaList();
  await hers.patch(LAUNCH, { title: "Launch week" }, at(hers, LAUNCH));
  await settle();
  expect(titles()).toEqual(["Design", "Launch week"]);
  await command("activate", { id: LAUNCH });
  expect(label()).toContain("3 shapes");
  expect(active()).toEqual(["Launch week"]);
  hers.close();
});

it("renames a team board for everyone", async () => {
  await ashaMakes(LAUNCH, "Launch", 1);
  await mount();
  await command("action", { id: LAUNCH, action: "rename" });
  const f = host.querySelector<HTMLInputElement>('input[aria-label="Board name"]');
  if (!f) throw new Error("no name field");
  await act(async () => { f.value = "Launch week"; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
  expect(listed()).toMatchObject([{ id: LAUNCH, title: "Launch week", by: ASHA }]);
});

it("keeps a teammate's new name when the name field is left without typing in it", async () => {
  await ashaMakes(LAUNCH, "Launch", 1);
  await mount();
  await command("action", { id: LAUNCH, action: "rename" });
  const f = host.querySelector<HTMLInputElement>('input[aria-label="Board name"]');
  if (!f) throw new Error("no name field");
  const list = await ashaList();
  await act(async () => { await list.update(LAUNCH, { ...at(list, LAUNCH), title: "Launch week" }); });
  list.close();
  await settle();
  await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
  expect(listed()).toMatchObject([{ id: LAUNCH, title: "Launch week" }]);
  expect(host.querySelector(".board-name")?.textContent).toContain("Launch week");
});

it("removes a team board from the list only, and Undo puts it back", async () => {
  await ashaMakes(LAUNCH, "Launch", 3);
  await mount();
  await command("activate", { id: LAUNCH });
  await command("action", { id: LAUNCH, action: "remove" });
  expect(titles()).toEqual(["Design"]);
  expect(active()).toEqual(["Design"]);
  expect(mocks.toast).toHaveBeenLastCalledWith("Removed “Launch” for everyone", "Undo");
  expect(net.room(LAUNCH).entries.size).toBe(3);
  expect([...net.room(LAUNCH).entries.values()].some((e) => e.tomb)).toBe(false);
  await act(async () => { for (const c of [...mocks.commands]) c({ name: "toast.action", args: { action: "Undo" } }); });
  await settle();
  expect(titles()).toEqual(["Design", "Launch"]);
});

const ashaRemoves = async (id: string) => {
  const hers = await ashaList();
  await hers.patch(id, { gone: { ...ASHA, at: 9 } }, at(hers, id));
  hers.close();
  await settle();
};

it("keeps a board on screen that a teammate removes, says so, and can put it back", async () => {
  await ashaMakes(LAUNCH, "Launch", 3);
  mocks.params = { board: LAUNCH };
  await mount();
  await ashaRemoves(LAUNCH);
  expect(label()).toContain("3 shapes");
  expect(host.textContent).toContain("Asha removed this board from the team’s list. Nothing on it was deleted.");
  expect(titles()).toEqual(["Design"]);
  await press(button("Put it back"));
  expect(titles()).toEqual(["Design", "Launch"]);
  expect(host.textContent).not.toContain("removed this board");
});

it("lists the boards a teammate removed, and puts one back for everyone", async () => {
  await ashaMakes(LAUNCH, "Launch", 3); await ashaMakes(RETRO, "Retro", 1);
  await mount();
  expect(await moreRow("Removed team boards", host)).toBeNull();
  await closeMenus();
  await ashaRemoves(LAUNCH); await ashaRemoves(RETRO);
  expect(titles()).toEqual(["Design"]);
  const row = await moreRow("Removed team boards", host);
  await act(async () => { row?.click(); });
  await settle();
  const list = () => [...document.querySelectorAll(".removed-boards li")];
  expect(list().map((li) => li.querySelector(".removed-name")?.textContent).sort()).toEqual(["Launch", "Retro"]);
  expect(list()[0]?.textContent).toContain("Removed by Asha, ");
  await act(async () => { list().find((li) => li.textContent?.includes("Launch"))?.querySelector("button")?.click(); });
  await settle();
  expect(titles()).toEqual(["Design", "Launch"]);
  expect(active()).toEqual(["Launch"]);
  expect(label()).toContain("3 shapes");
  const hers = await ashaList();
  expect(at(hers, LAUNCH).gone).toBeNull();
  hers.close();
});

it("lists no removed boards for somebody who may only look", async () => {
  await ashaMakes(LAUNCH, "Launch", 1);
  await mount(teamScope("viewer"));
  await ashaRemoves(LAUNCH);
  expect(await moreRow("Removed team boards", host)).toBeNull();
  await closeMenus();
});

it("lets a viewer see and open the team's boards, and change none of it", async () => {
  await ashaMakes(LAUNCH, "Launch", 3);
  await mount(teamScope("viewer"));
  expect(titles()).toEqual(["Design", "Launch"]);
  expect(mocks.rows.get(LAUNCH)?.actions ?? []).toEqual([]);
  expect(await moreRow("New team board", host).catch(() => null)).toBeNull();
  await command("activate", { id: LAUNCH });
  expect(label()).toContain("3 shapes");
  expect(host.querySelector("button.board-name")).toBeNull();
  expect(host.querySelector(".board-name")?.textContent).toContain("Launch");
  // Even a row an older list left behind changes nothing.
  await command("action", { id: LAUNCH, action: "remove" }).catch(() => {});
  expect(listed()[0]?.gone).toBeUndefined();
  await ashaRemoves(LAUNCH);
  expect(host.textContent).toContain("Asha removed this board");
  expect(button("Put it back")).toBeUndefined();
});

it("ignores an entry that is not a board", async () => {
  net.room(TEAM_LIST_ROOM).entries.set(RETRO, { value: { title: "", by: "me" }, seq: 1, by: "usr_x" });
  net.room(TEAM_LIST_ROOM).entries.set("canvas", { value: { title: "Fake", by: ASHA, at: 1 }, seq: 2, by: "usr_x" });
  await mount();
  expect(titles()).toEqual(["Design"]);
});

it("opens the board a link names, and a teammate's key opens that very one", async () => {
  await ashaDraws("canvas", 2);
  await ashaMakes(LAUNCH, "Launch", 3);
  await ashaMakes(RETRO, "Retro", 4, 6);
  mocks.params = { board: LAUNCH };
  await mount();
  expect(label()).toContain("3 shapes");
  expect(mocks.shown.at(-1)).toEqual({ key: LAUNCH, title: "Launch", discussion: false });
  const go = async (key: string) => { await act(async () => { mocks.open?.(key); }); await settle(); };
  await go(RETRO);
  expect(label()).toContain("4 shapes");
  expect(mocks.shown.at(-1)).toEqual({ key: RETRO, title: "Retro", discussion: false });
  await go("canvas");
  expect(label()).toContain("2 shapes");
  expect(mocks.shown.at(-1)).toMatchObject({ key: "canvas" });
});

it("shows the first board, and says why, for a team board this workspace does not have", async () => {
  await ashaDraws("canvas", 2);
  mocks.params = { board: "canvas.team.nowhere" };
  await mount();
  expect(label()).toContain("2 shapes");
  expect(said()).toContain(TEAM_BOARD_MISSING);
});

it("tells the team what was done on the board it was done on", async () => {
  await ashaMakes(LAUNCH, "Launch", 2);
  mocks.params = { board: LAUNCH };
  await mount();
  const canvas = host.querySelector("canvas");
  if (!canvas) throw new Error("no board");
  canvas.focus();
  for (const init of [{ key: "a", ctrlKey: true }, { key: "Delete" }]) { await act(async () => { canvas.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }); await tick(40); }
  expect(mocks.did).toEqual(["removed things from the board"]);
  expect(mocks.shown.at(-1)).toMatchObject({ key: LAUNCH });
  expect(net.entries.size).toBe(0);
  expect(net.log).toEqual([]);
});

it("keeps each board's comments with that board", async () => {
  await ashaDraws("canvas", 1);
  await ashaMakes(LAUNCH, "Launch", 1);
  const says = async (room: string, ids: string[]) => {
    const r = await asha().room<Note, never>(room, { validate: validNote });
    await r.batch(ids.map((id) => ({ op: "set" as const, id, value: { kind: "thread", frame: "abc:1", author: ASHA, text: id, created: 1, resolved: null } as Note })));
    r.close();
  };
  await says("canvas-feedback", ["t:aaaaaaaa1", "t:aaaaaaaa2"]);
  await says(besideBoard("canvas-feedback", LAUNCH), ["t:bbbbbbbb1"]);
  await mount();
  const comments = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "").find((l) => l.startsWith("Comments"));
  expect(comments()).toContain("2");
  await command("activate", { id: LAUNCH });
  expect(comments()).toContain("1");
});

it("offers no team board in a personal place, and opens none by a link there", async () => {
  mocks.params = { board: LAUNCH };
  const device = await mount(personalCollabScope("ws_1", { workspace: "Home" }));
  expect(said()).toContain(TEAM_BOARD_ELSEWHERE);
  expect(await moreRow("New team board", host).catch(() => null)).toBeNull();
  await command("create", { id: "" });
  expect(dialog()).toBeNull(); // a board is made at once, as it always was
  expect(rows()).toHaveLength(2);
  expect([...device.kv.store.keys()].filter((k) => k.includes("canvas.boards") || k.includes("canvas.team"))).toEqual([]);
});

it("leaves a team board when the view moves to a personal place", async () => {
  await ashaMakes(LAUNCH, "Launch", 3);
  mocks.params = { board: LAUNCH };
  const device = await mount();
  expect(label()).toContain("3 shapes");
  await act(async () => { device.setScope(personalCollabScope("ws_1", { workspace: "Home" })); });
  await settle();
  expect(label()).toContain("0 shapes");
  expect(titles()).not.toContain("Launch");
  expect(mocks.shown.at(-1)).toBeNull();
});

it("makes none while offline, or when the team has as many as it can keep", async () => {
  await mount();
  await act(async () => { net.room(TEAM_LIST_ROOM).status("offline"); });
  await press(await moreRow("New team board", host));
  await press(button("Make board"));
  expect(said()).toContain(TEAM_OFFLINE);
  expect(listed()).toEqual([]);
  await act(async () => { render(null, host); });
  net = relay();
  for (let i = 0; i < MAX_TEAM_BOARDS; i++) net.room(TEAM_LIST_ROOM).entries.set(`canvas.team.many${10 + i}`, { value: { title: `Board ${i}`, by: ASHA, at: i }, seq: i + 1, by: ASHA.id });
  await mount();
  await press(await moreRow("New team board", host));
  await press(button("Make board"));
  expect(said()).toContain(TEAM_FULL);
  expect(listed()).toHaveLength(MAX_TEAM_BOARDS);
});

it("shares a board of the person's own as a copy, and keeps theirs", async () => {
  const device = fakeCollab(teamScope("member" as CollabRole), net);
  const own = await device.collab.room("canvas.copy.mine", { validate: validShape, scope: "personal" });
  await own.batch([{ op: "set", id: "me:1", value: box(50) }, { op: "set", id: "me:2", value: { ...box(250), kind: "frame", notes: "Say it slowly" } as Shape }]);
  own.close();
  mocks.collab = device.collab;
  mocks.params = { board: "canvas.copy.mine" };
  await act(async () => { render(<App />, host); });
  await settle();
  // Its place is in the menu itself, not behind More…, and it is told apart from a board nobody else sees.
  await press(host.querySelector<HTMLElement>('.bar [aria-label="More"]'));
  const menu = [...document.querySelectorAll('[role="menuitem"]')].map((r) => r.textContent);
  expect(menu).toEqual(expect.arrayContaining(["New private board", "New team board", "Share with the team"]));
  await closeMenus();
  await press(await moreRow("Share with the team", host));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Yours stays on this device. Its speaker notes go along.");
  await nameIt("For everyone");
  await press(button("Share board"));
  const [board] = listed();
  if (!board) throw new Error("not shared");
  expect(board.title).toBe("For everyone");
  // Good news has a check mark, as every other notice of something done.
  const check = document.createElement("div");
  render(<Icon name="check" size={15} />, check);
  const told = [...host.querySelectorAll(".mini-toast")].find((t) => t.textContent?.includes("has a copy of"));
  expect(told?.querySelector("svg")?.innerHTML).toBe(check.querySelector("svg")?.innerHTML);
  expect(net.room(board.id).entries.size).toBe(2);
  expect(active()).toEqual(["For everyone"]);
  expect(rows().filter((r) => r.subtitle === "Board on this device")).toHaveLength(1);
  const still = await device.collab.room("canvas.copy.mine", { validate: validShape, scope: "personal" });
  expect(still.entries()).toHaveLength(2);
  still.close();
});

// "Move or copy to another workspace" (docs/design/move-work.md): the worker marks the team's entry, and every window's list is live.
const MOVE = "Move or copy to another workspace…";
const moved = async (id: string, by: { id: string; name: string }, back = false) => {
  const hers = await ashaList();
  await hers.patch(id, { gone: back ? null : { ...by, at: 9, moved: "tok_12345678" } }, at(hers, id));
  hers.close();
  await settle();
};
const places = (follow = vi.fn(async () => false)) => { const move = vi.fn(async () => true); mocks.places = { canMove: async () => true, move, follow }; return { move, follow }; };

it("has Mini move a team board by its own key, from its row and from the board", async () => {
  const { move } = places();
  await ashaMakes(LAUNCH, "Launch", 3);
  mocks.params = { board: LAUNCH };
  await mount();
  await command("action", { id: LAUNCH, action: "move" });
  await press(await moreRow(MOVE, host));
  expect(move.mock.calls).toEqual([[{ key: LAUNCH, title: "Launch" }], [{ key: LAUNCH, title: "Launch" }]]);
});

it("goes to the first board when this person moved the one on screen, and back to it on Undo", async () => {
  places();
  await ashaDraws("canvas", 2);
  await ashaMakes(LAUNCH, "Launch", 3);
  mocks.params = { board: LAUNCH };
  await mount();
  await moved(LAUNCH, { id: "usr_me", name: "Me" });
  expect([titles(), active()]).toEqual([["Design"], ["Design"]]);
  expect(label()).toContain("2 shapes");
  await moved(LAUNCH, { id: "usr_me", name: "Me" }, true);
  expect([titles(), active()]).toEqual([["Design", "Launch"], ["Launch"]]);
  expect(label()).toContain("3 shapes");
});

it("keeps a board on screen that a teammate moved, says so, and can put it back", async () => {
  places();
  await ashaMakes(LAUNCH, "Launch", 3);
  mocks.params = { board: LAUNCH };
  await mount();
  await moved(LAUNCH, ASHA);
  expect(label()).toContain("3 shapes");
  expect(host.textContent).toContain("Asha moved this board to another workspace, so it is off the team’s list. Nothing on it was deleted.");
  await press(button("Put it back"));
  expect(titles()).toEqual(["Design", "Launch"]);
});

it("goes to a team board where it is now before it says that there is none", async () => {
  const { follow } = places(vi.fn(async () => true));
  await ashaDraws("canvas", 2);
  mocks.params = { board: "canvas.team.nowhere" };
  await mount();
  expect(follow.mock.calls).toEqual([[{ key: "canvas.team.nowhere" }]]);
  expect(label()).toContain("2 shapes");
  expect(said()).not.toContain(TEAM_BOARD_MISSING);
});
