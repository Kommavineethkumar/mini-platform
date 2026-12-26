// @vitest-environment happy-dom
// Decisions and actions on the screen (Library.tsx): the way in from the list, reading with presence off, going to a card and coming back,
// and a task made from a row.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), asked: [] as [string, unknown][], scope: {} as object, call: vi.fn(), openView: vi.fn(), installed: true }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  collab: { scope: () => fx.scope, onScope: () => () => {}, room: async (name: string, o: { presenceMs?: number }) => { fx.asked.push([name, o.presenceMs]); const r = fx.rooms.get(name); if (!r) throw new Error("No such room"); return r; } },
  context: { account: "acc", org: "org", workspace: "ws" }, visible: true, settings: {}, on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {},
  cap: async () => ({ actions: fx.installed ? ["teamboard.tasks.list.v1", "teamboard.task.create.v1", "teamboard.project.people.v1"].map((id) => ({ id })) : [] }),
  call: fx.call, intents: { send: vi.fn() }, ui: { openView: fx.openView },
} }));
import { Home } from "../src/Home";
import { takeLanding } from "../src/landing";
import type { Entry, Item, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";
import { forgetLibrary } from "../src/useLibrary";

const me = { id: "me", name: "Mia" }, ben = { id: "ben", name: "Ben" };
const item = (text: string, lane: string, at = 1): Entry<Item> => ({ id: text.replace(/ /g, "-"), value: { t: "card", text, lane, by: ben, at: Date.now() - 1000 + at } });
let root: HTMLDivElement, tasks: Record<string, unknown>[], meeting: ReturnType<typeof sharedRoom>;
const onOpen = vi.fn();
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  forgetLibrary(); onOpen.mockReset(); fx.asked.length = 0; fx.installed = true; tasks = [];
  meeting = sharedRoom([item("Send prices", "actions"), item("Topic", "agenda")]);
  const storm = sharedRoom([item("Go to Lisbon", "decided"), item("Idea", "ideas")]);
  const scope = { ...meeting.as(me).scope, account: "acc", orgId: "org", workspaceId: "ws" };
  fx.scope = scope;
  fx.rooms = new Map([["s.weekly", { ...meeting.as(me), scope }], ["s.storm", { ...storm.as(me), scope }]]);
  fx.call.mockReset().mockImplementation(async (action: string, input: Record<string, unknown>) => {
    if (action === "teamboard.project.people.v1") return { people: [{ id: "ben", name: "Ben" }] };
    if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [...tasks] };
    const task = { id: `tsk_${tasks.length + 1}`, title: input.title, columnId: "todo" };
    tasks.push(task);
    return { task };
  });
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; });

const flush = async (ms = 160) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const session = (id: string, title: string, kind: SessionInfo["kind"], at: number): Entry<SessionInfo> => ({ id, value: { title, kind, by: ben, at } });
const list = [session("weekly", "Weekly sync", "meeting", Date.now() - 1000), session("storm", "Offsite ideas", "brainstorm", Date.now() - 5000), session("lost", "Lost one", "meeting", Date.now() - 9000)];
async function home({ back, entries = list, readOnly = false }: { back?: string; entries?: Entry<SessionInfo>[]; readOnly?: boolean } = {}) {
  const room = { scope: fx.scope, status: "live", get: () => undefined, entries: () => entries } as unknown as Room<SessionInfo>;
  const state = { entries, peers: [], status: "live", readOnly } as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(() => render(<Home key={back ?? "first"} room={room} state={state} error={null} now={Date.now()} onOpen={onOpen} back={back} />, root));
  await flush();
}
const rows = () => [...root.querySelectorAll<HTMLElement>(".lib-row")].map((r) => r.querySelector(".lib-words")?.textContent);
const button = (name: string | RegExp) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => { const n = (b.getAttribute("aria-label") ?? b.textContent ?? "").trim(); return typeof name === "string" ? n === name : name.test(n); });
const press = async (el: Element | null | undefined) => { expect(el, "something to press").toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };

it("is offered once there is a session, and opens with D too", async () => {
  await home({ entries: [] });
  expect(root.querySelector(".library-door")).toBeNull();
  await act(() => render(null, root));
  await home();
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true })); });
  await flush();
  expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-labelledby")).toBe("library-title");
  expect(root.querySelector("main.home")?.hasAttribute("inert")).toBe(true);
});

it("shows every session's cards, read with presence off, and says what could not be read", async () => {
  await home();
  await press(root.querySelector(".library-door"));
  expect(rows()).toEqual(["Action: Send prices", "Decision: Go to Lisbon"]);
  expect(fx.asked.length).toBeGreaterThan(0);
  expect(fx.asked.every(([, presence]) => presence === 0)).toBe(true);
  expect(root.textContent).toContain("1 session could not be read.");
  await press(button(/^1Decisions/));
  expect(rows()).toEqual(["Decision: Go to Lisbon"]);
});

it("goes to the card in its session, and comes back to where it was", async () => {
  await home();
  await press(root.querySelector(".library-door"));
  await press(button(/^1Decisions/));
  await press(root.querySelector(".lib-open"));
  expect(onOpen).toHaveBeenCalledWith({ session: "storm", title: "Offsite ideas", kind: "brainstorm" });
  expect(takeLanding("storm")).toEqual({ card: "Go-to-Lisbon" });
  await home({ back: "storm" });
  expect(rows()).toEqual(["Decision: Go to Lisbon"]);
  // Another way back shows the list itself.
  await home({ back: "weekly" });
  expect(root.querySelector(".library")).toBeNull();
});

it("makes a task of a row on the Board, linked to its card", async () => {
  await home();
  await press(root.querySelector(".library-door"));
  await press(button("Make a task: Send prices"));
  await press(button("Make 1 task"));
  expect(tasks).toHaveLength(1);
  expect(meeting.value("task:Send-prices")).toMatchObject({ state: "made", task: "tsk_1", by: me });
  expect(fx.call.mock.calls.find(([a]) => a === "teamboard.task.create.v1")?.[1]).toMatchObject({ title: "Send prices", work: { back: { session: "weekly", card: "Send-prices" } } });
  await flush(400);
  expect(root.querySelector(".lib-task")?.textContent).toContain("To do");
});

it("makes nothing for someone who can only look, or without the Board", async () => {
  await home({ readOnly: true });
  await press(root.querySelector(".library-door"));
  expect(button(/^Make a task/)).toBeUndefined();
  await act(() => render(null, root));
  fx.installed = false;
  await home();
  await press(root.querySelector(".library-door"));
  expect(button(/^Make a task/)).toBeUndefined();
});
