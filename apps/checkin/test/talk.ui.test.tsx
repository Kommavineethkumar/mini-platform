// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TalkEntry, TalkValue } from "../src/replies";
import { body, type cap, click, fake, local, LOCAL, mount, must, post, reset, root, saveLocal, send, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const NOW = local(2026, 12, 10, 16), HOUR = 3_600_000;
const people = [{ id: "u1", name: "Asha Rao", role: "member" }, { id: "me1", name: "Me", role: "owner" }];
const one = body("- Demo", "", "- Waiting on API keys"), two = body("- Plan", "", "- Legal review\n- Budget");
const list = [post("2", NOW - HOUR, one, { id: "u1", name: "Asha" }, "at_risk"), post("1", NOW - 48 * HOUR, two, { id: "me1", name: "Me" }, "at_risk")];

/** A room as the page sees it: entries, who is asking, and a next write that can be made to fail. */
function makeRoom(o: { viewer?: boolean; label?: string } = {}) {
  const entries = new Map<string, TalkEntry>(), on = new Map<string, Set<(e: unknown) => void>>();
  const say = (type: string, e: unknown) => { for (const cb of [...(on.get(type) ?? [])]) cb(e); };
  const can = { canRead: true, canWrite: !o.viewer, canArrange: !o.viewer, isPersonal: false };
  const scope = { kind: "project", key: "j:acct/org1/portal/ws1/p1", account: "acct", orgId: "org1", workspaceId: "portal/ws1", projectId: "p1", label: { workspace: "W", project: o.label ?? "Launch" }, role: o.viewer ? "viewer" : "member", capabilities: can, self: { id: "me1", name: "Me" } };
  let seq = 0;
  const room = {
    name: "replies", scope, capabilities: can, readOnly: !!o.viewer, status: "live", fail: null as Error | null, closed: 0,
    get: (id: string) => entries.get(id), entries: () => [...entries.values()], arrangement: () => ({}), presence: () => [],
    update: vi.fn(async (id: string, value: TalkValue, w?: { ifSeq?: number }) => {
      if (room.fail) throw room.fail;
      if (w?.ifSeq !== undefined && (entries.get(id)?.seq ?? 0) !== w.ifSeq) throw Object.assign(new Error("Changed"), { collabCode: "collab_conflict" });
      return room.put(id, value, "me1", Date.now());
    }),
    remove: vi.fn(async (id: string) => { if (room.fail) throw room.fail; entries.delete(id); say("change", {}); }),
    batch: vi.fn(async (ops: { id: string }[]) => { for (const x of ops) entries.delete(x.id); say("change", {}); }),
    subscribe: (type: string, cb: (e: unknown) => void) => { const all = on.get(type) ?? new Set(); on.set(type, all.add(cb)); return () => { all.delete(cb); }; },
    discardUnsent: async () => {}, close: () => { room.closed++; }, say,
    put: (id: string, value: TalkValue, by: string, at: number) => { const e = { id, value, by, at, seq: ++seq }; entries.set(id, e); say("change", {}); return e; },
    says: (id: string, checkin: string, text: string, by = "u1", at = NOW - HOUR / 2, name = "Kept name") => room.put(`r:${id}`, { kind: "reply", on: checkin, text, name }, by, at),
  };
  return room;
}
type Fake = ReturnType<typeof makeRoom>;
let room: Fake, opens = 0;
const call = vi.fn(async (action: string, _input?: unknown, _o?: unknown): Promise<unknown> => action === "teamboard.task.create.v1" ? { task: { id: "t1", title: "Waiting on API keys" } } : { tasks: [] });
const openView = vi.fn();
const mini = fake as unknown as Record<string, unknown>, was = { cap: fake.cap, call: fake.call, ui: fake.ui };
let offered = true;
const join = (r: Fake) => {
  room = r; opens = 0;
  mini.collab = { scope: () => state.context === SHARED ? r.scope : { kind: "personal", key: "p:one", workspaceId: "local:one" }, onScope: () => () => {}, room: async () => { opens++; return r; } };
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(state, { context: SHARED, updates: list, people });
  offered = true;
  mini.cap = async (...a: Parameters<typeof cap>) => a[0] === "actions.invoke" ? { actions: offered ? [{ id: "teamboard.task.create.v1" }] : [{ id: "other" }] } : was.cap(...a);
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); } };
  mini.call = call;
  mini.ui = { ...was.ui, openView };
  call.mockClear(); openView.mockClear();
  join(makeRoom());
});
afterEach(async () => { await reset(); Object.assign(mini, was); delete mini.collab; delete mini.kv; vi.useRealTimers(); });

const entry = (id: string) => must(root.querySelector<HTMLElement>(`[data-row="${id}"]`), `check-in ${id}`);
const area = () => root.querySelector<HTMLTextAreaElement>(".talk-box textarea");
const write = async (text: string) => { await act(async () => { const el = must(area(), "reply box"); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const press = async (key: string, more: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const toggle = (id: string) => must(entry(id).querySelector<HTMLButtonElement>(".talk-row button[aria-expanded]:not(.talk-reply):not([aria-haspopup])"), "count");
const tap = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };
const alertText = () => root.querySelector('.talk [role="alert"]')?.textContent ?? "";
const creates = () => call.mock.calls.filter(c => c[0] === "teamboard.task.create.v1");

it("stays quiet when nobody has replied, and has nothing in a personal workspace", async () => {
  await mount(App);
  expect(entry("2").querySelector(".talk")?.textContent).toBe("ReplyMake a task");
  expect(root.querySelector(".talk-thread")).toBeNull();
  expect(opens).toBe(1);
  await reset();
  state.context = LOCAL;
  saveLocal(list);
  join(makeRoom());
  await mount(App);
  expect(root.querySelectorAll("article")).toHaveLength(2);
  expect(root.querySelector(".talk")).toBeNull();
  expect(opens).toBe(0);
});

it("replies by keyboard: the box takes focus, Ctrl+Enter sends and keeps it, Escape closes and gives it back", async () => {
  await mount(App);
  await click("Reply to Asha");
  expect(document.activeElement).toBe(area());
  await press("Enter", { ctrlKey: true });
  expect(room.update).not.toHaveBeenCalled();
  await write("  I can ask Dana  ");
  await press("Enter", { ctrlKey: true });
  expect(room.update.mock.calls[0]).toEqual([expect.stringMatching(/^r:/), { kind: "reply", on: "2", text: "I can ask Dana", name: "Me" }, { ifSeq: 0 }]);
  expect(area()?.value).toBe("");
  expect(document.activeElement).toBe(area());
  expect(toggle("2").textContent?.trim()).toBe("1 reply");
  await write("Half a thought");
  await press("Escape");
  expect(area()).toBeNull();
  expect((document.activeElement as HTMLElement).textContent).toBe("Finish your reply");
  await tap(document.activeElement as HTMLElement);
  expect(area()?.value).toBe("Half a thought");
});

it("keeps the words when sending fails, and says why", async () => {
  await mount(App);
  await click("Reply to Asha");
  await write("Important");
  room.fail = Object.assign(new Error("x"), { collabCode: "collab_forbidden" });
  await click("Send reply");
  expect(area()?.value).toBe("Important");
  expect(alertText()).toContain("Your reply was not sent. Your access to this project is view only.");
  room.fail = null;
  await click("Send reply");
  expect(area()?.value).toBe("");
  expect(alertText()).toBe("");
  await write("x".repeat(2003));
  expect(root.textContent).toContain("Shorten it by 3 characters to send it.");
  expect(must([...root.querySelectorAll("button")].find(b => b.textContent === "Send reply"), "send").disabled).toBe(true);
});

it("gives back words written offline that could not go", async () => {
  await mount(App);
  await act(async () => { room.say("conflict", { id: "r:late", mine: { kind: "reply", on: "2", text: "From the train", name: "Me" } }); });
  await settle();
  expect(area()?.value).toBe("From the train");
  expect(alertText()).toContain("could not be sent");
});

it("deletes only my own reply, moves focus to Undo, and puts it back in its place", async () => {
  room.says("a", "2", "Mine", "me1", NOW - 2000);
  room.says("b", "2", "Theirs", "u1", NOW - 1000);
  await mount(App);
  await tap(toggle("2"));
  expect(root.querySelectorAll('[aria-label="Delete your reply"]')).toHaveLength(1);
  await click("Delete your reply");
  expect((document.activeElement as HTMLElement).textContent).toBe("Undo");
  expect(room.get("r:a")).toBeUndefined();
  await click("Undo");
  expect([...root.querySelectorAll(".talk-list > li:not([inert]) p")].map(p => p.textContent)).toEqual(["Mine", "Theirs"]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Delete your reply");
  room.fail = new Error("The Portal did not answer");
  await click("Delete your reply");
  expect(alertText()).toContain("Your reply was not deleted.");
  expect(room.get("r:a")).toBeDefined();
});

it("marks what is new in words, forgets it once read, and remembers that for this person", async () => {
  room.says("old", "2", "Long ago", "u1", NOW - 30 * 24 * HOUR);
  room.says("a", "2", "Hello");
  await mount(App);
  expect(toggle("2").textContent?.trim()).toBe("2 replies, 1 new");
  await tap(toggle("2"));
  expect(toggle("2").textContent?.trim()).toBe("2 replies");
  expect([...root.querySelectorAll(".talk-by")].map(e => e.textContent?.includes("New"))).toEqual([false, true]);
  // One that comes while it is open is announced once, and it does not take the focus.
  await act(async () => { room.says("c", "2", "Live", "u1", NOW + 5); });
  await settle();
  expect(root.querySelector('.talk-thread .sr-only[role="status"]')?.textContent).toBe("New reply from Asha");
  const saved = [...state.store].find(([k]) => k.includes("replies-seen"));
  expect(saved?.[0]).toContain("replies-seen:me1");
  expect(saved?.[1]).toMatchObject({ at: { 2: NOW + 5 } });
  const store = state.store, kept = room;
  await reset();
  Object.assign(state, { context: SHARED, updates: list, people, store });
  join(kept);
  await mount(App);
  expect(toggle("2").textContent?.trim()).toBe("3 replies");
});

it("shows long words and names whole, and nothing written as code runs", async () => {
  const long = "w".repeat(2000), name = "N".repeat(80);
  room.says("a", "2", long, "left", NOW - 1000, name);
  room.says("b", "2", "<img src=x onerror=alert(1)>", "u1", NOW - 500);
  await mount(App);
  await tap(toggle("2"));
  expect([...root.querySelectorAll(".talk-list p")].map(p => p.textContent)).toEqual([long, "<img src=x onerror=alert(1)>"]);
  expect(root.querySelector(".talk-list img")).toBeNull();
  expect(root.querySelector(".talk-by strong")?.textContent).toBe(name);
});

it("names people from the project, else from the entry", async () => {
  room.says("a", "2", "One", "u1");
  room.says("b", "2", "Two", "left", NOW - 1000, "Kim");
  room.says("c", "2", "Three", "left2", NOW - 500, "");
  await mount(App);
  await tap(toggle("2"));
  expect([...root.querySelectorAll(".talk-by strong")].map(e => e.textContent)).toEqual(["Asha Rao", "Kim", "Someone"]);
});

it("lets a viewer read and offers no way to write", async () => {
  join(makeRoom({ viewer: true }));
  room.says("a", "2", "Hello");
  await mount(App);
  expect(entry("1").querySelector(".talk")).toBeNull();
  await tap(toggle("2"));
  expect(entry("2").querySelector(".talk-list")?.textContent).toContain("Hello");
  expect(entry("2").querySelector(".talk-thread")?.textContent).toContain("view only");
  expect(root.querySelector(".talk-reply")).toBeNull();
  expect(root.textContent).not.toContain("Make a task");
});

it("a lone blocker becomes a task in one press, linked for everyone", async () => {
  await mount(App);
  await click("Make a task from “Waiting on API keys”");
  expect(creates()).toHaveLength(1);
  expect(creates()[0]?.[1]).toMatchObject({ title: "Waiting on API keys", notes: expect.stringContaining("Asha’s check-in") });
  expect(creates()[0]?.[2]).toMatchObject({ context: { account: "acct", workspace: "portal/ws1", project: "p1" } });
  expect(entry("2").textContent).not.toContain("Make a task");
  await click("Task: Waiting on API keys");
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
});

it("asks which one when there are several, and offers only those that are left", async () => {
  await mount(App);
  const make = () => must([...entry("1").querySelectorAll("button")].find(b => b.textContent === "Make a task"), "make");
  await tap(make());
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items().map(i => i.textContent)).toEqual(["Legal review", "Budget"]);
  await tap(must(items()[1], "Budget"));
  expect(creates()[0]?.[1]).toMatchObject({ title: "Budget" });
  expect(items()).toEqual([]);
  expect(entry("1").querySelector(".talk-row")?.textContent).toContain("Make a task");
  await click("Make a task from “Legal review”");
  expect(creates()).toHaveLength(2);
});

it("says so in a sentence when the Board is missing or refuses", async () => {
  offered = false;
  await mount(App);
  await click("Make a task from “Waiting on API keys”");
  expect(alertText()).toContain("Board isn’t available here, so no task was made.");
  offered = true;
  call.mockImplementationOnce(async () => { throw new Error("The Board said no"); });
  await click("Make a task from “Waiting on API keys”");
  expect(alertText()).toContain("No task was made. The Board said no.");
  expect(room.entries()).toEqual([]);
});

it("says who is making a task", async () => {
  const { taskKey, blockersOf } = await import("../src/replies");
  const b = must(blockersOf(must(list[0], "check-in"))[0], "blocker");
  room.put(taskKey("2", b.words), { kind: "task", on: "2", words: b.words, name: "Asha", state: "making" }, "u1", NOW);
  await mount(App);
  expect(entry("2").textContent).toContain("Asha is making a task for “Waiting on API keys”");
  expect(entry("2").textContent).not.toContain("Make a task");
});

it("says when the room is full", async () => {
  for (let i = 0; i < 2000; i++) room.says(String(i), "gone", "x");
  await mount(App);
  await click("Reply to Asha");
  expect(entry("2").textContent).toContain("Deleting some of your own makes room.");
});

it("tidies my own old replies under check-ins that left the list, once", async () => {
  room.says("mine", "gone", "x", "me1", NOW - 40 * 24 * HOUR);
  room.says("theirs", "gone", "x", "u1", NOW - 40 * 24 * HOUR);
  await mount(App);
  expect(room.batch.mock.calls).toEqual([[[{ op: "del", id: "r:mine" }]]]);
});

it("a room that does not open leaves the check-ins alone and can be tried again", async () => {
  const good = (mini.collab as { room(): Promise<unknown> }).room;
  (mini.collab as { room(): Promise<unknown> }).room = async () => { throw new Error("No answer"); };
  await mount(App);
  expect(root.querySelectorAll("article")).toHaveLength(2);
  expect(root.textContent).toContain("Replies could not be opened.");
  (mini.collab as { room(): Promise<unknown> }).room = good;
  await click("Retry replies");
  expect(entry("2").querySelector(".talk")).not.toBeNull();
});

it("works beside every Labs option, the filters and Copy, and closes its room on leaving", async () => {
  room.says("a", "2", "Hello");
  const copied = vi.fn(async (_: string) => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
  await mount(App, { labsWhosIn: true, labsBlockersStay: true, labsGlance: true, labsHealthWeeks: true, labsHoldingList: true });
  expect(root.querySelector(".who-line")).not.toBeNull();
  await click("Reply to Asha");
  await write("Kept while I look around");
  await tap(must(entry("2").querySelector<HTMLElement>('[aria-label="Copy as text"]'), "copy"));
  expect(copied).toHaveBeenCalledWith(one);
  await send("portal.invalidate", {});
  expect(area()?.value).toBe("Kept while I look around");
  const mine = room;
  expect(mine.closed).toBe(0);
  await reset();
  expect(mine.closed).toBe(1);
});
