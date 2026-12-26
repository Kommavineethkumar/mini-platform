// @vitest-environment happy-dom
// "What came of it" (cameOf.ts, RecapCame.tsx) and Make tasks… on the Board: every picked card becomes a task of its own, once, and the
// recap says what the session led on to, for everyone (the tasks) and for this person alone (what they sent on).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: null as unknown, scope: {} as object, openView: vi.fn(), call: vi.fn(), cap: vi.fn(), send: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => fx.scope, onScope: () => () => {}, room: async () => fx.room },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, call: fx.call, intents: { send: fx.send },
    onActive: (cb: (a: boolean) => void) => { cb(true); return () => {}; },
    onViewParams: () => () => {}, activeInterval: () => () => {}, settings: {}, on: () => () => {}, request: async () => [{ id: "dev.mini.canvas", enabled: true }], kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: fx.openView, toastError: vi.fn() },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Asha", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { appOfHandler, CAME_MAX, cameWords, keepCame, readCame } from "../src/cameOf";
import type { Item } from "../src/model";
import { Session } from "../src/Session";

const LIST = "teamboard.tasks.list.v1", CREATE = "teamboard.task.create.v1";
const asha = { id: "me", name: "Asha" };
const card = (text: string, lane = "decided"): Item => ({ t: "card", text, lane, by: asha, at: 1 });

let root: HTMLDivElement, shared: ReturnType<typeof sharedRoom>, installed: boolean, tasks: Record<string, unknown>[];
beforeEach(() => {
  localStorage.clear();
  root = document.body.appendChild(document.createElement("div"));
  shared = sharedRoom([{ id: "c1", value: card("Book the venue\nBefore Friday") }, { id: "c2", value: card("Ask for prices") }, { id: "c3", value: card("Hack week", "ideas") }]);
  installed = true; tasks = [];
  fx.openView.mockReset(); fx.send.mockReset().mockResolvedValue({ ok: true, handler: "dev.mini.notes/view:capture", status: "opened" });
  fx.cap.mockReset().mockImplementation(async () => ({ actions: installed ? [{ id: LIST }, { id: CREATE }] : [] }));
  fx.call.mockReset().mockImplementation(async (action: string, input: Record<string, unknown>) => {
    if (action === LIST) return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [...tasks] };
    if (action !== CREATE) return { tasks: [], total: 0 };
    const task = { id: `tsk_${tasks.length + 1}`, title: input.title, columnId: "todo", assignee: null };
    tasks.push(task);
    return { task };
  });
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const flush = async (ms = 10) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const press = async (el: Element | null | undefined) => { expect(el, "something to press").toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const button = (name: string, within: ParentNode | null = document.body) => [...(within?.querySelectorAll<HTMLElement>('button, [role="menuitem"]') ?? [])].find((b) => b.textContent?.trim() === name);
const came = () => [...root.querySelectorAll(".recap-sent li > span")].map((s) => s.textContent);
async function open() {
  const room = shared.as(asha, false);
  fx.scope = { ...room.scope, account: "acc", orgId: "org", workspaceId: "ws_1" };
  fx.room = { ...room, scope: fx.scope };
  await act(async () => { render(<Session opening={{ session: "s1", title: "Offsite", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush();
  await press(root.querySelector(".recap-toggle"));
}
describe("what you sent on", () => {
  it("keeps the follow-up, for this person on this device, and opens the app it went to", async () => {
    fx.send.mockResolvedValue({ ok: true, handler: "dev.mini.schedule/view:main", status: "opened" });
    await open();
    await press(button("What next", root));
    await press(button("Plan a follow-up"));
    expect(came()[0]).toMatch(/^Follow-up sent to Schedule, for \w/);
    await press(root.querySelector(".recap-sent button"));
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main", params: {} });
    // Still there when the session is opened again.
    await act(() => render(null, root));
    await open();
    expect(came()[0]).toMatch(/^Follow-up sent to Schedule/);
  });
  it("keeps nothing of a send that was called off", async () => {
    fx.send.mockResolvedValue({ ok: false, handler: null, status: "cancelled" });
    await open();
    await press(button("Send or save", root));
    await press(button("Send to…"));
    expect(root.querySelector(".recap-sent")).toBeNull();
  });
  it("says where a list of tasks went where the Board is not installed", async () => {
    installed = false;
    await open();
    await press(button("What next", root));
    await press(button("Make tasks…"));
    await press(button("Send to…", document.body.querySelector(".creative-offer")));
    expect(came()).toEqual(["2 tasks sent to Notes"]);
  });
});

describe("what is kept", () => {
  it("reads only what it knows, keeps the newest of each, and never more than a few", () => {
    localStorage.setItem("creative.came.s9", JSON.stringify([{ what: "board", app: "dev.mini.canvas", at: 5, start: "<b>" }, { what: "party", app: "x.y", at: 1 }, null, { what: "sent", app: "<b>", at: 1 }]));
    expect(readCame("s9")).toEqual([{ what: "board", app: "dev.mini.canvas", at: 5 }]);
    for (let i = 0; i < 9; i++) keepCame("s9", { what: "sent", app: `acme.app${i}`, at: i });
    keepCame("s9", { what: "sent", app: "acme.app8", at: 99 });
    expect(readCame("s9")).toHaveLength(CAME_MAX);
    expect(readCame("s9").filter((c) => c.app === "acme.app8")).toEqual([{ what: "sent", app: "acme.app8", at: 99 }]);
    localStorage.setItem("creative.came.s9", "{");
    expect(readCame("s9")).toEqual([]);
  });
  it("says it in plain words", () => {
    expect(appOfHandler("dev.mini.notes/view:capture")).toBe("dev.mini.notes");
    expect(appOfHandler(null)).toBeNull();
    expect(cameWords({ what: "board", app: "dev.mini.canvas", at: 1 })).toBe("Put on a board in Canvas");
    expect(cameWords({ what: "tasks", app: "acme.crm", at: 1, n: 1 })).toBe("1 task sent to another app");
    expect(cameWords({ what: "followUp", app: "dev.mini.schedule", at: 1, start: "2026-12-31T10:00" }, "en-US")).toBe("Follow-up sent to Schedule, for Thu, Dec 31, 10:00 AM");
  });
});
