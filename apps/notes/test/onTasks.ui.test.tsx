// @vitest-environment happy-dom
// Which Board tasks a team note is on, in the bar under it: one task, several, none, no Board, another note opened meanwhile,
// and a task picked just now.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniCollab } from "@mini/sdk";
import type { Note } from "../src/core";

const ACTION = "teamboard.work.tasks.v1";
const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, openView: vi.fn(), call: vi.fn(), listed: undefined as unknown, active: new Set<(a: boolean) => void>(),
}));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return mocks.collab; },
    cap: async (capability: string, op: string) => { if (capability !== "actions.invoke" || op !== "list" || mocks.listed instanceof Error) throw new Error("no"); return mocks.listed; },
    call: mocks.call, onActive: (cb: (a: boolean) => void) => { mocks.active.add(cb); cb(true); return () => { mocks.active.delete(cb); }; },
    request: async () => [{ id: "dev.mini.teamboard", enabled: true }], kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    settings: {}, view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: mocks.openView },
  },
}));
import { createCollabRoom } from "@mini/sdk";
import { App } from "../src/App";
import { note, noteScope, sharedNotes } from "./shared-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.body.appendChild(document.createElement("div"));
const rooms: { close(): void }[] = [];
const LOGIN = { id: "tsk_1", title: "Fix login", column: "In progress", done: false, assignee: "Priya" };
let clock = 0;
beforeEach(() => {
  mocks.listed = { actions: [{ id: ACTION }] }; mocks.call.mockResolvedValue({ tasks: [], total: 0 });
  clock = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => clock);
});
afterEach(async () => { await act(async () => { render(null, host); }); rooms.splice(0).forEach((r) => { r.close(); }); vi.restoreAllMocks(); mocks.call.mockReset(); mocks.openView.mockReset(); });
const tick = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (b: Element | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { (b as HTMLElement).click(); }); await tick(); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const bar = () => host.querySelector<HTMLElement>(".foot .on-tasks");
const pick = async (title: string) => press([...host.querySelectorAll(".item")].find((r) => r.textContent?.includes(title)));
/** Back to Notes from another view, later than the last look. */
const back = async () => { clock += 5000; await act(async () => { for (const cb of [...mocks.active]) { cb(false); cb(true); } window.dispatchEvent(new Event("focus")); }); await tick(); await tick(); };
const asked = () => mocks.call.mock.calls.map(([, input]) => (input as { back: { noteId: string } }).back.noteId);

async function open(role: "member" | "viewer" = "member") {
  const net = sharedNotes(), scope = noteScope(role), device = net.device(scope);
  net.portal.set("n_a", note("n_a", "Plan")); net.portal.set("n_b", note("n_b", "Budget"));
  mocks.collab = {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
    room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; },
  } as unknown as MiniCollab;
  await act(async () => { render(<App />, host); });
  await tick();
  await pick("Plan");
  await tick();
}

it.each(["member", "viewer"] as const)("says the one task, to a %s, and opens it on the Board", async (role) => {
  mocks.call.mockResolvedValue({ tasks: [LOGIN], total: 1 });
  await open(role);
  expect(mocks.call).toHaveBeenCalledExactlyOnceWith(ACTION, { from: "notes", back: { noteId: "n_a" } });
  expect(bar()?.textContent).toBe("On the Board: Fix login · In progress · Priya");
  await press(bar());
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
});

it("lists several behind one line, says how many more there are, and opens the one pressed", async () => {
  mocks.call.mockResolvedValue({ tasks: [LOGIN, { id: "tsk_2", title: "Tell support", column: "To do", done: false }, { id: 4 }], total: 5 });
  await open();
  const line = bar()?.querySelector("button");
  expect([line?.textContent, line?.getAttribute("aria-expanded")]).toEqual(["5 tasks on the Board", "false"]);
  await press(line);
  expect(rows().map((r) => r.querySelector(".t")?.textContent)).toEqual(["Fix login, In progress · Priya", "Tell support, To do", "3 more on the Board"]);
  await press(rows()[1]);
  expect(rows()).toEqual([]);
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_2" } });
});

it("says that a task is done where its column does not", async () => {
  mocks.call.mockResolvedValue({ tasks: [{ ...LOGIN, column: "Shipped", done: true }, { id: "tsk_2", title: "Tell support", column: "Done", done: true }], total: 2 });
  await open();
  await press(bar()?.querySelector("button"));
  expect(rows().map((r) => r.querySelector(".t")?.textContent)).toEqual(["Fix login, Done · Shipped · Priya", "Tell support, Done"]);
});

it("shows nothing for a note on no task, when the Board refuses or answers something else, and asks nobody when the Board is not there", async () => {
  await open();
  expect(asked()).toEqual(["n_a"]);
  expect(bar()).toBeNull();
  for (const answer of [null, "x", { tasks: "x" }, { tasks: [{ id: "tsk_1" }], total: 1 }, new Error("forbidden")]) {
    if (answer instanceof Error) mocks.call.mockRejectedValue(answer); else mocks.call.mockResolvedValue(answer);
    await back();
    expect(bar()).toBeNull();
  }
  mocks.call.mockReset();
  mocks.listed = { actions: [{ id: "teamboard.tasks.list.v1" }] };
  await back();
  expect(mocks.call).not.toHaveBeenCalled();
  expect(bar()).toBeNull();
});

it("never shows the tasks of the note that was open before", async () => {
  let answer: (v: unknown) => void = () => {};
  mocks.call.mockImplementation((_a: string, i: { back: { noteId: string } }) => (i.back.noteId === "n_a" ? new Promise((r) => { answer = r; }) : Promise.resolve({ tasks: [], total: 0 })));
  await open();
  await pick("Budget");
  await tick();
  await act(async () => { answer({ tasks: [LOGIN], total: 1 }); });
  await tick();
  expect(asked()).toEqual(["n_a", "n_b"]);
  expect(bar()).toBeNull();
});

it("shows the task the note was just added to once the person is back, takes it away when it is gone, and looks once each time", async () => {
  await open();
  mocks.call.mockClear();
  mocks.call.mockResolvedValue({ tasks: [LOGIN], total: 1 });
  await press(host.querySelector('.editor .bar [aria-label="More"]'));
  await press(rows().find((b) => b.textContent?.startsWith("Add to a task…")));
  await tick(30);
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: { addWork: expect.objectContaining({ back: { noteId: "n_a" } }) } }));
  expect(bar()).toBeNull();
  await back();
  expect(mocks.call).toHaveBeenCalledTimes(1);
  expect(bar()?.textContent).toContain("Fix login");
  mocks.call.mockResolvedValue({ tasks: [], total: 0 });
  await back();
  expect(bar()).toBeNull();
});
