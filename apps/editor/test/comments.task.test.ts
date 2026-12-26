import { beforeEach, describe, expect, it, vi } from "vitest";
import { problemWith, taskKey, threadsOf, type Thread } from "../src/comments/model";
import { type BoardRead, commentLink, MAKING_MS, makeTask, MAY_OPEN, notesFor, type Outcome, readBoard, taskLink, type TaskRoom, titleOf, whoOptions } from "../src/comments/task";
import { FakeRoom, Shared } from "./fakeComments";
import { createCollabRoom } from "../../../sdk/js/src/collab";
import { fakeCollabHost, fakePortal, teamScope as memberOf } from "../../../sdk/js/test/harness";

vi.mock("@mini/sdk", () => ({ mini: {} }));
const T = "abcdef0123456789", ADA = { id: "u-ada", name: "Ada Park" }, SAM = { id: "u-sam", name: "Sam Reyes" };
const value = { t: "thread", v: 1, path: "src/cart.js", line: 12, to: 13, quote: "let total = 0\nlet tax = 1", above: [], below: [], alone: true, text: "Round this up\nand test it", by: SAM, at: 1_000 };
const thread = (over = {}): Thread => { const t = threadsOf([{ id: `t.${T}`, value: { ...value, ...over }, by: SAM.id, at: 1_000 }], ADA.id)[0]; if (!t) throw new Error("no thread"); return t; };
const scope = { kind: "project", key: "k", workspaceId: "acct-1/org:ws_1", projectId: "acct-1/prj_2", label: {}, self: ADA } as unknown as Parameters<typeof commentLink>[0];

describe("the words of the task", () => {
  it("starts with the first line of the comment", () => {
    expect(titleOf(thread())).toBe("Round this up");
    expect(titleOf(thread({ text: "x".repeat(300) }))).toHaveLength(200);
    expect(titleOf(thread({ text: "Suggested a change", suggest: "let total = 1" }))).toBe("Look at the change suggested in cart.js");
  });
  it("names the file and the line, has the lines only when asked, and ends with the link", () => {
    const link = commentLink(scope, T);
    expect(link).toBe(`mini://open?app=dev.mini.editor&item=comment%3A${T}&ws=ws_1&prj=prj_2`);
    expect(notesFor(thread(), 20, false, link)).toBe(`From a comment on src/cart.js, lines 20–21.\n\nOpen the comment: ${link}`);
    expect(notesFor(thread(), null, true, link)).toBe(`From a comment on src/cart.js, lines 12–13.\n\nlet total = 0\nlet tax = 1\n\nOpen the comment: ${link}`);
    expect(notesFor(thread(), null, false, null)).toBe("From a comment on src/cart.js, lines 12–13.");
  });
  it("links to the task, and opens it only with the permission for that", () => {
    expect(taskLink(scope, "t_9")).toBe("mini://open?app=dev.mini.teamboard&item=task%3At_9&ws=ws_1&prj=prj_2");
    expect(MAY_OPEN).toBe(true);
  });
  it("offers no one yet first, then oneself, and tells two of one name apart", () => {
    expect(whoOptions([{ id: "2", name: "Ben", email: "b@x" }, { id: "3", name: "Ben", email: "c@x" }, ADA], ADA.id).map((o) => o.label)).toEqual(["No one yet", "Ada Park (you)", "Ben, b@x", "Ben, c@x"]);
  });
  it("reads the Board's answer, and nothing else as one", () => {
    const board = { columns: [{ id: "a" }, { id: "z" }] };
    expect([...(readBoard({ board, tasks: [{ id: "1", title: "One", columnId: "a" }, { id: "2", title: "Two", columnId: "z" }, null, {}] })?.tasks.values() ?? [])]).toEqual([{ id: "1", title: "One", done: false }, { id: "2", title: "Two", done: true }]);
    for (const x of [null, {}, { tasks: [] }, { board, tasks: 3 }]) expect(readBoard(x)).toBeNull();
  });
});

describe("making it once", () => {
  let shared: Shared, room: FakeRoom, tasks: { id: string; title: string; done: boolean }[], create: ReturnType<typeof vi.fn>;
  const read = async (): Promise<BoardRead> => ({ tasks: new Map(tasks.map((t) => [t.id, t])) });
  const add = (title: string) => { const t = { id: `task_${tasks.length + 1}`, title, done: false }; tasks = [...tasks, t]; return { task: t }; };
  const enter = (who: typeof ADA) => new FakeRoom(shared, { kind: "workspace", key: "w", workspaceId: "ws", self: who }, problemWith);
  const go = (r = room, over = {}): Promise<Outcome> => makeTask({ room: r as unknown as TaskRoom, thread: T, by: r.me, input: { title: "Round this up", notes: "n" }, read, create, current: () => true, ...over });
  const kept = () => shared.entries.get(taskKey(T))?.value as Record<string, unknown> | undefined;
  beforeEach(() => { shared = new Shared(); shared.set(`t.${T}`, value, SAM.id); room = enter(ADA); tasks = []; create = vi.fn(async (i: { title: string }) => add(i.title)); });

  it("takes the place, makes the task, and names it", async () => {
    create.mockImplementationOnce(async (i: { title: string }) => { expect(kept()?.state).toBe("making"); return add(i.title); });
    expect(await go()).toEqual({ is: "made", task: "task_1" });
    expect(kept()).toMatchObject({ state: "made", task: "task_1", by: ADA });
    expect(await go()).toEqual({ is: "taken" });
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("makes one when two people press at once", async () => {
    const both = await Promise.all([go(), go(enter(SAM))]);
    expect(both.map((o) => o.is).sort()).toEqual(["made", "taken"]);
    expect(tasks).toHaveLength(1);
  });
  it("finds the task whose answer was lost, and does not take an older one of the same words for it", async () => {
    add("Round this up");
    create.mockImplementationOnce(async (i: { title: string }) => { add(i.title); throw Object.assign(new Error("slow"), { code: "timeout" }); });
    expect(await go()).toEqual({ is: "made", task: "task_2" });
  });
  it("keeps the place when nobody can tell, and links the task that shows later", async () => {
    create.mockRejectedValueOnce(Object.assign(new Error("slow"), { code: "timeout" }));
    expect(await go()).toMatchObject({ is: "refused", why: expect.stringContaining("Look on the Board") });
    expect(kept()?.state).toBe("making");
    expect(await go(enter(SAM))).toEqual({ is: "taken" });
    add("Round this up");
    expect(await go(enter(SAM), { now: () => shared.clock + MAKING_MS + 1 })).toEqual({ is: "made", task: "task_1" });
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("gives the place back when the Board said no", async () => {
    create.mockRejectedValueOnce(Object.assign(new Error("no"), { code: "forbidden" }));
    expect(await go()).toEqual({ is: "refused", why: "You can't add tasks to this Board." });
    expect(kept()).toBeUndefined();
    expect((await go()).is).toBe("made");
  });
  it("makes none offline, with no answer from the Board, without a title, or after the person left", async () => {
    room.status = "offline"; expect((await go()).is).toBe("refused"); room.status = "live";
    expect((await go(room, { read: async () => { throw new Error("down"); } })).is).toBe("refused");
    expect((await go(room, { input: { title: "  ", notes: "" } })).is).toBe("refused");
    expect((await go(room, { current: () => false })).is).toBe("gone");
    expect(create).not.toHaveBeenCalled();
    expect(kept()).toBeUndefined();
  });
});

describe("when the connection goes just as it is pressed", () => {
  it("makes no task, and leaves the one a teammate made meanwhile", async () => {
    const portal = fakePortal(), h = fakeCollabHost(memberOf("member"), { request: portal.request }), create = vi.fn();
    portal.set(`t.${T}`, value);
    const open = () => createCollabRoom(h.host, "comments", { validate: problemWith, presenceMs: 0 });
    const mine = await open(), theirs = { t: "task", on: T, title: "Round this up", by: SAM, at: 2_000, state: "made", task: "task_sam" };
    portal.up = false;
    expect(await makeTask({ room: mine as unknown as TaskRoom, thread: T, by: ADA, input: { title: "Round this up", notes: "n" }, read: async () => ({ tasks: new Map() }), create, current: () => true })).toMatchObject({ is: "refused", why: expect.stringContaining("offline") });
    expect(create).not.toHaveBeenCalled();
    portal.up = true;
    portal.set(taskKey(T), theirs);
    mine.close();
    // The next look at the room sends what still waited here.
    const again = await open();
    await new Promise((r) => setTimeout(r, 30));
    expect(portal.entries[taskKey(T)]).toMatchObject({ value: theirs, by: "usr_other" });
    again.close();
  });
});
