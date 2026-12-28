// @vitest-environment happy-dom
// A shared record of a made app and its task on the Board, kept saying the same by the Mini of whoever changed one of them, against a
// small stand-in for the Portal and one made app that shares its leads.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Entry = { value: unknown; seq: number; by: string; at: number };
type Task = { id: string; title: string; column: string; assignee: string | null; updatedAt: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, tasks: {} as Record<string, Task>, seq: 0, calls: [] as string[], refuse: 0, viewer: false, barred: false, before: null as (() => void) | null }));
const lead = vi.hoisted(() => ({
  id: "local.leads.leads.list.v1", appId: "local.leads", appName: "Leads", sideEffect: "none", input: { type: "object", properties: { status: { type: "string", enum: ["New", "Talking", "Won"] } } },
  output: { type: "object", "x-record": { one: "Lead", many: "Leads", title: "name", team: "k3y9k3y9", fields: { name: "text", status: "choice", call: "date", worth: "number", often: "choice" }, repeats: { field: "often", date: "call", status: "status", done: ["Won"], open: "New", clear: { worth: null, photo: null } } }, properties: { items: { type: "array", items: { type: "object", properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } },
}));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    const [, place = "", name = ""] = /collab\/(\w+\/[^/]+)\/([a-z0-9.-]+)(?:\/ops)?\?/.exec(path.replace("acc%2F", "")) ?? [], key = `${place} ${/app_id=([^&]+)/.exec(path)?.[1]} ${name}`;
    portal.rooms[key] ??= {};
    const room = portal.rooms[key];
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    if (portal.viewer) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    const b = portal.before; portal.before = null; b?.();
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (portal.barred) { rejected.push({ i, code: "not_yours" }); return; }
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      if (op.op === "set") room[op.id] = { value: op.value, seq: ++portal.seq, by: "u_ben", at: 1 }; else delete room[op.id];
      portal.calls.push(`${op.op} ${name} ${op.id}`); applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  const NAMES: Record<string, string> = { todo: "To do", doing: "Doing", done: "Done" };
  const call = async (_a: string, method: string, path: string, sent?: Record<string, unknown>) => {
    if (path.endsWith("/members")) return { members: [{ userId: "u_priya", name: "Priya", role: "member" }] };
    if (path.split("?")[0]?.endsWith("/board")) return { board: { columns: Object.entries(NAMES).map(([id, title]) => ({ id, title, name: title })), done: "done", doneColumn: "done" }, tasks: [] };
    const id = /^tasks\/([^/]+)$/.exec(path)?.[1] ?? "", t = portal.tasks[id];
    if (!t) throw new m.HostError(404, { code: "not_found", message: "gone" } as never);
    if (method === "PATCH") {
      portal.calls.push(`${id} to ${String(sent?.column)}`);
      if (portal.refuse) throw new m.HostError(portal.refuse, { code: "needs_review", message: "A teammate has to look at it first." } as never);
      Object.assign(t, { column: sent?.column });
    }
    return { task: structuredClone(t), comments: [], standing: { done: t.column === "done", columnName: NAMES[t.column] } };
  };
  return { ...m, req, api: { ...m.api, portal: call, actions: async () => [lead] } };
});

import type { RecordFields } from "@mini/types/sharedItem";
import { linkOf, stored } from "../../../../apps/teamboard/src/linkedWork";
import { addRecord, recordAt, setFor, setRecord } from "./madeRecords";
import { linksSettle, missed, opsHeard, recordShown, taskHeard } from "./recordLinks";
import { activeTeamScope } from "./itemDiscussions";
import { eventTaps, contexts, status, toasts } from "./store";

const APP = "local.leads", KEY = "record:leads:r1", TABLE = "k3y9k3y9.t-leads", LINKS = "k3y9k3y9.links";
const tree = (role = "member", project?: string) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", ...(project ? { project } : {}) }, local: [],
  accounts: [{ id: "acc", status: "online", user: { id: "u_ben", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Sales", role, projects: [{ id: "acc/pr", name: "Secret", role }] }] }] }],
}) as never;
const room = (app: string, name: string, place = "workspace/ws") => (portal.rooms[`${place} ${app} ${name}`] ??= {});
const record = (o: object = {}, id = "r1") => { room(APP, TABLE)[id] = { value: { name: "Acme", status: "New", ...o }, seq: ++portal.seq, by: "u_ben", at: 1 }; };
const said = (id = "r1") => room(APP, TABLE)[id]?.value as Record<string, unknown> | undefined;
const link = () => room(APP, LINKS)["task:leads:r1"]?.value as Record<string, unknown> | undefined;
const task = (column = "todo", o: Partial<Task> = {}) => { portal.tasks.t1 = { id: "t1", title: "Call Acme", column, assignee: null, updatedAt: 1, ...o }; };
const WORK = { t: "work", v: 1, task: "t1", from: "made", title: "Acme", back: { app: APP, key: KEY }, at: 1 };
const ops = (target: string, data: object, o: object = {}) => opsHeard({ type: "portal.collab.ops", mine: true, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { id: target }, data, ...o } as never);
const set = (id: string, value: unknown) => ({ ops: [{ op: "set", id, value, seq: ++portal.seq, by: "u_ben", at: 1 }] });
const del = (id: string) => ({ ops: [{ op: "del", id, seq: ++portal.seq, by: "u_ben", at: 1 }] });
const rest = () => vi.advanceTimersByTimeAsync(1000);
const linked = async (place = "workspace/ws") => {
  room("dev.mini.teamboard", "board.work", place)["w:1"] = { value: WORK, seq: ++portal.seq, by: "u_ben", at: 1 };
  ops("dev.mini.teamboard/board.work", set("w:1", WORK), place.startsWith("project") ? { scope: { kind: "project", workspaceId: "ws", projectId: "pr" } } : {});
  await rest(); portal.calls = [];
};
const moved = async (column: string, action = "task.moved", o: object = {}) => {
  if (portal.tasks.t1) portal.tasks.t1.column = column;
  taskHeard({ type: "portal.event", mine: true, account: "acc", orgId: "org", workspaceId: "ws", action, targetId: "t1", ...o } as never); await rest();
};

beforeEach(() => {
  vi.useFakeTimers(); linksSettle.ms = 10;
  Object.assign(portal, { rooms: {}, tasks: {}, seq: 0, calls: [], refuse: 0, viewer: false, barred: false, before: null });
  status.value = "online" as never; toasts.value = []; contexts.value = tree();
  missed({ type: "portal.resync" } as never);
});
afterEach(() => { vi.useRealTimers(); });

describe("what has to be done before a record is finished", () => {
  const tick = (t: string, o: object = {}) => ({ t, by: "Priya", at: 5, ...o });
  const OWN = { "~:s.k1": { t: "Contract signed", x: 1 } };
  it("holds a change back until it is done, and says what is left", async () => {
    record(OWN);
    expect(await setRecord(activeTeamScope.peek() as never, APP, KEY, { status: "Won" })).toMatchObject({ ok: false, steps: true, why: "Still to do before this lead is finished: Contract signed." });
    expect(said()?.status).toBe("New");
    expect(await setRecord(activeTeamScope.peek() as never, APP, KEY, { status: "Talking" })).toMatchObject({ ok: true });
    record({ "~:s.k1": tick("Contract signed", { x: 1 }) });
    expect(await setRecord(activeTeamScope.peek() as never, APP, KEY, { status: "Won" })).toMatchObject({ ok: true });
    expect(said()).toMatchObject({ status: "Won", "~:s.k1": { by: "Priya" } });
  });
  it("puts its task back where the record stands when the task is moved to Done too soon, and says why", async () => {
    record(OWN); task("todo"); await linked();
    await moved("done");
    expect(said()?.status).toBe("New");
    expect(portal.tasks.t1?.column).toBe("todo");
    expect(toasts.value.map((t) => t.text ?? (t as { message?: string }).message).join()).toContain("Contract signed");
    record({ "~:s.k1": tick("Contract signed", { x: 1 }) });
    missed({ type: "portal.resync" } as never);
    await moved("done");
    expect(said()?.status).toBe("Won");
  });
  it("gives the next one of work that comes back the same steps, still to do", async () => {
    record({ call: "2030-01-07", often: "Every week", "~:s.k1": tick("Contract signed", { x: 1 }) });
    await setRecord(activeTeamScope.peek() as never, APP, KEY, { status: "Won" });
    const next = Object.entries(room(APP, TABLE)).find(([id]) => id !== "r1")?.[1].value as Record<string, unknown>;
    expect(next).toMatchObject({ status: "New", "~:s.k1": { t: "Contract signed", x: 1 } });
    expect((next["~:s.k1"] as { at?: number }).at).toBeUndefined();
  });
});

describe("a record and its task on the Board", () => {
  it("a record on the Board says so to everyone, and the task starts where the record is", async () => {
    record({ status: "Talking" }); task("todo", { assignee: "user:u_priya" });
    await linked();
    expect(link()).toEqual({ v: 1, task: "t1", title: "Call Acme", column: "Doing", done: false, who: "Priya", says: "Talking" });
    expect(portal.tasks.t1?.column).toBe("doing");
    expect(said()?.status).toBe("Talking");
  });

  it("a task moved on the Board sets the record's status, and that change moves nothing back", async () => {
    record({ worth: 12 }); task(); await linked();
    await moved("done");
    expect(said()).toEqual({ name: "Acme", status: "Won", worth: 12 });
    expect(link()).toMatchObject({ column: "Done", done: true });
    portal.calls = []; ops(`${APP}/${TABLE}`, set("r1", said())); await rest();
    expect(portal.calls).toEqual([]);
  });

  it("a status set in the app moves the task, and that move sets nothing back", async () => {
    record(); task(); await linked();
    record({ status: "Won" }); ops(`${APP}/${TABLE}`, set("r1", said())); await rest();
    expect(portal.tasks.t1?.column).toBe("done");
    expect(link()).toMatchObject({ column: "Done", done: true });
    portal.calls = []; await moved("done");
    expect(portal.calls).toEqual([]);
  });

  it("where the team lets only some change the record, the task moves alone, and who asks for the change is told at once", async () => {
    record(); task(); await linked(); portal.barred = true;
    await moved("done");
    expect(said()?.status).toBe("New"); expect(portal.tasks.t1?.column).toBe("done");
    const scope = activeTeamScope.peek();
    expect(scope && (await setRecord(scope, APP, KEY, { status: "Won" }))).toEqual({ ok: false, why: "In Leads, you can't change this lead. Whoever manages the app says who can." });
  });

  // A phone, an agent or an older Mini sets one of the two and leaves the other as it was.
  it("other words on a task leave the status that a teammate gave its record meanwhile, and a move still sets it", async () => {
    record(); task(); await linked();
    record({ status: "Won" }); ops(`${APP}/${TABLE}`, set("r1", said()), { mine: false }); await rest();
    if (portal.tasks.t1) portal.tasks.t1.title = "Call Acme today";
    await moved("todo", "task.updated", { detail: { fields: ["title"], from: "To do", to: "To do" } });
    await moved("todo", "task.moved", { detail: { from: "To do", to: "To do" } });
    expect(said()?.status).toBe("Won"); expect(link()).toMatchObject({ title: "Call Acme today", column: "To do", says: "New" });
    await moved("doing", "task.updated", { detail: { fields: ["title", "column"], from: "To do", to: "Doing" } });
    expect(said()?.status).toBe("Talking"); expect(link()).toMatchObject({ column: "Doing", says: "Talking" });
  });

  it("another date on a record leaves its task where a teammate put it meanwhile, and a new status still moves it", async () => {
    record(); task(); await linked();
    if (portal.tasks.t1) portal.tasks.t1.column = "done";
    record({ call: "2027-03-04" }); ops(`${APP}/${TABLE}`, set("r1", said())); await rest();
    expect(portal.tasks.t1?.column).toBe("done"); expect(said()?.status).toBe("New");
    record({ status: "Talking" }); ops(`${APP}/${TABLE}`, set("r1", said())); await rest();
    expect(portal.tasks.t1?.column).toBe("doing"); expect(link()).toMatchObject({ column: "Doing", says: "Talking" });
  });

  it("what one side missed is made up for with the next change on the other, and a refused one is not tried again", async () => {
    record(); task(); await linked();
    if (portal.tasks.t1) portal.tasks.t1.column = "done";
    await moved("done", "task.updated", { detail: { fields: ["title"], from: "Done", to: "Done" } });
    expect(said()?.status).toBe("Won");
    record({ status: "Talking" }); ops(`${APP}/${TABLE}`, set("r1", said()), { mine: false });
    record({ status: "Talking", worth: 3 }); ops(`${APP}/${TABLE}`, set("r1", said())); await rest();
    expect(portal.tasks.t1?.column).toBe("doing");
    portal.barred = true; await moved("done"); portal.barred = false;
    record({ status: "Talking", worth: 4 }); ops(`${APP}/${TABLE}`, set("r1", said())); await rest();
    expect(said()?.status).toBe("Talking"); expect(portal.tasks.t1?.column).toBe("done");
  });

  it("a task that is moved and given to somebody at once still sets the record's status", async () => {
    record(); task(); await linked();
    taskHeard({ type: "portal.event", mine: true, account: "acc", orgId: "org", workspaceId: "ws", action: "task.moved", targetId: "t1" } as never);
    await moved("done", "task.assigned");
    expect(said()?.status).toBe("Won");
  });

  it("leaves the record as it is when the Board says no, and says why", async () => {
    record(); task(); await linked(); portal.refuse = 422;
    record({ status: "Won" }); ops(`${APP}/${TABLE}`, set("r1", said())); await rest();
    expect(said()?.status).toBe("Won"); expect(portal.tasks.t1?.column).toBe("todo");
    expect(toasts.value.map((t) => t.text)).toEqual(["Its task on the Board stays in To do: A teammate has to look at it first."]);
  });

  it("does nothing for what a teammate did: their own Mini does", async () => {
    record(); task(); await linked();
    record({ status: "Won" }); ops(`${APP}/${TABLE}`, set("r1", said()), { mine: false }); await rest();
    expect(portal.calls).toEqual([]);
  });

  it("keeps a teammate's change to the same record made in between", async () => {
    record(); task(); await linked();
    portal.before = () => { portal.before = () => record({ worth: 99 }); };
    await moved("done");
    expect(said()).toEqual({ name: "Acme", status: "Won", worth: 99 });
  });

  it("lets go of a task that was deleted, or that the record was taken off, and of a record that is gone", async () => {
    record(); task(); await linked();
    delete portal.tasks.t1; await moved("", "task.deleted");
    expect(link()).toBeUndefined();
    task(); await linked(); expect(link()).toBeDefined();
    await moved("todo"); delete room("dev.mini.teamboard", "board.work")["w:1"];
    ops("dev.mini.teamboard/board.work", del("w:1")); await rest();
    expect(link()).toBeUndefined();
    await linked(); expect(link()).toBeDefined();
    delete room(APP, TABLE).r1; ops(`${APP}/${TABLE}`, del("r1")); await rest();
    expect(link()).toBeUndefined();
    expect(portal.tasks.t1).toBeDefined();
  });

  it("says nothing of a project's task but its column: not everyone who sees the record is in the project", async () => {
    record(); task("doing", { title: "Hush hush", assignee: "user:u_priya" }); await linked("project/pr");
    expect(link()).toEqual({ v: 1, task: "t1", title: "Acme", column: "To do", done: false, project: "pr", says: "New" });
  });

  it("goes the whole round with the entry exactly as the Board keeps it, for a task that was there before", async () => {
    record({ status: "New" }); task("doing");
    const kept = linkOf("t1", { from: "made", title: "Acme", back: { app: APP, key: KEY } }, 5);
    if (!kept) throw new Error("no link");
    room("dev.mini.teamboard", "board.work")[kept.key] = { value: stored(kept), seq: ++portal.seq, by: "u_ben", at: 1 };
    ops("dev.mini.teamboard/board.work", set(kept.key, stored(kept))); await rest();
    // Linking says where the record is; it changes nothing in the app.
    expect(said()?.status).toBe("New"); expect(portal.tasks.t1?.column).toBe("todo"); expect(link()).toMatchObject({ task: "t1", column: "To do" });
    await moved("done"); expect(said()?.status).toBe("Won");
    record({ status: "Talking" }); ops(`${APP}/${TABLE}`, set("r1", said())); await rest();
    expect(portal.tasks.t1?.column).toBe("doing"); expect(link()).toMatchObject({ column: "Doing", done: false });
    delete room("dev.mini.teamboard", "board.work")[kept.key]; ops("dev.mini.teamboard/board.work", del(kept.key)); await rest();
    expect(link()).toBeUndefined(); expect(said()?.status).toBe("Talking");
  });

  it("goes with one task: another that has the record only shows it, and takes over once the first is gone", async () => {
    record(); task(); await linked();
    portal.tasks.t2 = { id: "t2", title: "Send contract", column: "done", assignee: null, updatedAt: 1 };
    const second = { ...WORK, task: "t2" }, work = room("dev.mini.teamboard", "board.work");
    work["w:2"] = { value: second, seq: ++portal.seq, by: "u_ben", at: 2 };
    ops("dev.mini.teamboard/board.work", set("w:2", second)); await rest();
    expect(link()).toMatchObject({ task: "t1" }); expect(portal.tasks.t2.column).toBe("done");
    await moved("todo", "task.moved", { targetId: "t2" });
    expect(said()?.status).toBe("New"); expect(portal.calls).toEqual([]);
    delete portal.tasks.t1; delete work["w:1"]; ops("dev.mini.teamboard/board.work", del("w:1")); await rest();
    expect(link()).toMatchObject({ task: "t2", title: "Send contract" }); expect(said()?.status).toBe("New");
    // Both deleted, and what the Board keeps of them still there: nothing goes with it, and nothing turns in a circle.
    work["w:1"] = { value: WORK, seq: ++portal.seq, by: "u_ben", at: 3 }; ops("dev.mini.teamboard/board.work", { ops: [] }, { mine: false });
    delete portal.tasks.t2; await moved("", "task.deleted", { targetId: "t2" });
    expect(link()).toBeUndefined();
  });

  // Builder's Records window makes two records one: the one that stays says so, the other goes, all in one act that can be undone.
  const join = async () => {
    record({ status: "Talking", "~:joined": ["r1"] }, "r2"); delete room(APP, TABLE).r1;
    ops(`${APP}/${TABLE}`, { ops: [...set("r2", said("r2")).ops, ...del("r1").ops] }); await rest();
  };
  const linkOf2 = () => room(APP, LINKS)["task:leads:r2"]?.value as Record<string, unknown> | undefined;

  it("two records made one go with the task of the one that went, both ways, and each has its own again after Undo", async () => {
    record(); record({}, "r2"); task(); await linked();
    await join();
    expect(link()).toBeUndefined(); expect(linkOf2()).toMatchObject({ task: "t1", column: "Doing" }); expect(portal.tasks.t1?.column).toBe("doing");
    await moved("done"); expect(said("r2")).toEqual({ name: "Acme", status: "Won", "~:joined": ["r1"] }); expect(said()).toBeUndefined();
    record({ status: "Talking", "~:joined": ["r1"] }, "r2"); ops(`${APP}/${TABLE}`, set("r2", said("r2"))); await rest();
    expect(portal.tasks.t1?.column).toBe("doing");
    record(); record({ status: "Won" }, "r2"); ops(`${APP}/${TABLE}`, { ops: [...set("r1", said()).ops, ...set("r2", said("r2")).ops] }); await rest();
    expect(linkOf2()).toBeUndefined(); expect(link()).toMatchObject({ task: "t1", column: "To do" }); expect(said("r2")?.status).toBe("Won");
  });

  it("the one that stays keeps the task it had, and the other's task goes its own way until they are two again", async () => {
    record(); record({}, "r2"); task(); await linked();
    portal.tasks.t2 = { id: "t2", title: "Ring them", column: "todo", assignee: null, updatedAt: 1 };
    const two = { ...WORK, task: "t2", back: { app: APP, key: "record:leads:r2" } };
    room("dev.mini.teamboard", "board.work")["w:2"] = { value: two, seq: ++portal.seq, by: "u_ben", at: 1 };
    ops("dev.mini.teamboard/board.work", set("w:2", two)); await rest();
    await join();
    expect(link()).toBeUndefined(); expect(linkOf2()).toMatchObject({ task: "t2", column: "Doing" });
    await moved("done"); expect(said("r2")?.status).toBe("Talking"); expect(linkOf2()).toMatchObject({ task: "t2" });
    record(); record({ status: "Talking" }, "r2"); ops(`${APP}/${TABLE}`, { ops: [...set("r1", said()).ops, ...set("r2", said("r2")).ops] }); await rest();
    expect(link()).toMatchObject({ task: "t1" }); expect(linkOf2()).toMatchObject({ task: "t2" });
  });

  it("a record on show catches up with a task that no Mini moved, and its own status stays", async () => {
    record(); task(); await linked(); if (portal.tasks.t1) portal.tasks.t1.column = "done";
    const scope = activeTeamScope.peek();
    if (!scope) throw new Error("no team");
    await recordShown({ scope, appId: APP, key: KEY });
    expect(link()).toMatchObject({ column: "Done", done: true }); expect(said()?.status).toBe("New");
    contexts.value = tree("viewer"); portal.calls = []; if (portal.tasks.t1) portal.tasks.t1.column = "todo";
    const looks = activeTeamScope.peek(); if (looks) await recordShown({ scope: looks, appId: APP, key: KEY });
    expect(portal.calls).toEqual([]);
  });
});

describe("changing a shared record from outside its app", () => {
  const here = () => { const s = activeTeamScope.peek(); if (!s) throw new Error("no team"); return s; };
  it("sets what the table has, says what it was, and refuses the rest", async () => {
    record({ call: "2027-03-01" });
    expect((await recordAt(APP, KEY))?.table.many).toBe("leads");
    expect(await setRecord(here(), APP, KEY, { call: "2027-03-04" }, { call: "2027-03-01" })).toEqual({ ok: true, was: { call: "2027-03-01" } });
    expect(await setRecord(here(), APP, KEY, { call: "2027-03-05" }, { call: "2027-03-01" })).toMatchObject({ ok: false, moved: true });
    for (const bad of [{ status: "Maybe" }, { secret: "x" }, { call: "soon" }, { name: null }] as RecordFields[]) expect(await setRecord(here(), APP, KEY, bad), JSON.stringify(bad)).toMatchObject({ ok: false });
    expect(await setRecord(here(), "local.other", KEY, { call: "2027-03-05" })).toMatchObject({ ok: false });
    expect(said()).toMatchObject({ call: "2027-03-04", status: "New" });
    expect(await setRecord(here(), APP, KEY, { call: null })).toEqual({ ok: true, was: { call: "2027-03-04" } });
    expect(said()).not.toHaveProperty("call");
  });

  it("keeps the moment a time is, whoever wrote it where: a change of something else leaves it as it was kept", async () => {
    record({ meet: "2031-03-03T14:30", "~at:meet": "2031-03-03T14:30+05:30" });
    expect(await setRecord(here(), APP, KEY, { status: "Talking" })).toMatchObject({ ok: true });
    expect(said()).toMatchObject({ status: "Talking", meet: "2031-03-03T14:30", "~at:meet": "2031-03-03T14:30+05:30" });
  });

  it("does what the app does by itself at a stage: in the same change, for the task on the Board too, and going straight back takes it away", async () => {
    const words = lead.output["x-record"] as { fields: Record<string, string>; rules?: object; says?: object };
    words.fields = { ...words.fields, owner: "text", note: "long" };
    words.rules = { "status: Talking": { owner: "me", call: "3 days after signed", "note?": "Send the offer" }, "status: Won": { owner: "", nowhere: "x" } };
    words.fields.signed = "date";
    const forget = () => { for (const tap of eventTaps) tap({ type: "apps.changed" } as never); };
    forget();
    try {
      record({ signed: "2031-03-03", owner: "", note: "Prefers mornings" });
      const calls = portal.calls.length;
      expect(await setRecord(here(), APP, KEY, { status: "Talking" })).toEqual({ ok: true, was: { status: "New" } });
      expect(portal.calls.slice(calls)).toHaveLength(1);
      expect(said()).toMatchObject({ status: "Talking", owner: "Ben", call: "2031-03-06", note: "Prefers mornings", _auto: { did: [{ field: "status", from: "New", is: "Talking" }] } });
      await setRecord(here(), APP, KEY, { status: "New" });
      expect(said()).toMatchObject({ status: "New", owner: "", note: "Prefers mornings" }); expect(said()?.call ?? null).toBeNull();
      // What is set in the same change stays, and so does what a teammate filled in meanwhile.
      await setRecord(here(), APP, KEY, { status: "Talking", owner: "Priya" });
      expect(said()).toMatchObject({ owner: "Priya", call: "2031-03-06" });
      record({ signed: "2031-03-03" }); task(); await linked(); await moved("doing");
      expect(said()).toMatchObject({ status: "Talking", owner: "Ben", note: "Send the offer" });
      const added = await addRecord(here(), APP, "leads", { name: "Birch", status: "Talking", call: "2031-05-01" });
      expect(added.ok && said(added.key.split(":")[2])).toMatchObject({ name: "Birch", owner: "Ben", call: "2031-05-01", note: "Send the offer" });
      // What the app would refuse from a person is left out, and the change goes through.
      words.says = { call: { checks: [{ op: "<=", to: { field: "signed" } }] }, owner: { start: "Kim" } };
      forget(); record({ signed: "2031-03-03", call: "2031-03-01" });
      expect(await setRecord(here(), APP, KEY, { status: "Talking" })).toMatchObject({ ok: true });
      expect(said()).toMatchObject({ status: "Talking", owner: "Ben", call: "2031-03-01" });
      const third = await addRecord(here(), APP, "leads", { name: "Cedar", status: "Talking" });
      expect(third.ok && said(third.key.split(":")[2])).toMatchObject({ owner: "Kim", note: "Send the offer" });
      // Without a rule nothing is kept beside the record.
      record({}, "r2"); await setRecord(here(), APP, "record:leads:r2", { worth: 4 }); expect(said("r2")).not.toHaveProperty("_auto");
    } finally { delete words.rules; delete words.says; for (const k of ["owner", "note", "signed"]) delete words.fields[k]; forget(); }
  });

  it("finishes one that comes back as the app itself does: the next one with it, and gone again when it is opened again", async () => {
    const all = room(APP, TABLE);
    const start = () => { for (const k of Object.keys(all)) delete all[k]; record({ call: "2031-03-03", worth: 5, often: "Every week", photo: { id: "f1" }, addedBy: "Kim", addedById: "u_kim", createdAt: 1 }); };
    start();
    expect(await setRecord(here(), APP, KEY, { status: "Won" })).toEqual({ ok: true, was: { status: "New" } });
    expect(said()).toMatchObject({ status: "Won", often: "Does not repeat", worth: 5, call: "2031-03-03" });
    expect(said("r1_r2")).toEqual({ name: "Acme", status: "New", call: "2031-03-10", worth: null, photo: null, often: "Every week", addedBy: "Ben", addedById: "u_ben", createdAt: expect.any(Number) });
    expect(await setRecord(here(), APP, KEY, { status: "New" })).toMatchObject({ ok: true });
    expect(Object.keys(all)).toEqual(["r1"]); expect(said()).toMatchObject({ status: "New", often: "Every week" });
    // Mini knows nothing of a photo, and the next one starts without it all the same. A comment on the next one, and it stays.
    await setRecord(here(), APP, KEY, { status: "Won" });
    room(APP, "k3y9k3y9.comments").c1 = { value: { t: "leads", r: "r1_r2", text: "Call before noon" }, seq: ++portal.seq, by: "u_ben", at: 1 };
    await setRecord(here(), APP, KEY, { status: "Talking" });
    expect(Object.keys(all)).toEqual(["r1", "r1_r2"]); expect(said()).toMatchObject({ status: "Talking", often: "Does not repeat" });
    // A teammate finished it at the same moment: one next one between them, and theirs is kept.
    start(); portal.before = () => { record({ status: "Won", often: "Does not repeat", call: "2031-03-03" }); record({ name: "Theirs" }, "r1_r2"); };
    expect(await setRecord(here(), APP, KEY, { status: "Won" })).toMatchObject({ ok: true });
    expect(said("r1_r2")).toMatchObject({ name: "Theirs" }); expect(Object.keys(all)).toEqual(["r1", "r1_r2"]);
    // Somebody only changed it meanwhile: it is finished with their change, and the next one has it too.
    start(); portal.before = () => record({ name: "Acme Ltd", call: "2031-03-04", often: "Every week" });
    expect(await setRecord(here(), APP, KEY, { status: "Won" })).toMatchObject({ ok: true });
    expect([said()?.name, said("r1_r2")?.name, said("r1_r2")?.call]).toEqual(["Acme Ltd", "Acme Ltd", "2031-03-11"]);
    // Where the team lets only some change it, nothing comes after it either.
    start(); portal.barred = true;
    expect(await setRecord(here(), APP, KEY, { status: "Won" })).toMatchObject({ ok: false });
    expect(Object.keys(all)).toEqual(["r1"]);
  });

  it("says no where the app itself would, but lets an Undo put back what was there", async () => {
    const x = lead.output["x-record"] as Record<string, unknown>;
    x.says = { worth: { checks: [{ op: ">=", to: { number: 1 } }, { op: "<=", to: { number: 50 } }] }, status: { was: { Chatting: "Talking" } } };
    for (const tap of eventTaps) tap({ type: "apps.changed" } as never);
    try {
      record({ worth: 99, status: "Chatting" });
      expect((await recordAt(APP, KEY))?.table.says).toBeTruthy();
      expect(await setRecord(here(), APP, KEY, { worth: 80 })).toEqual({ ok: false, why: "The worth must be from 1 to 50." });
      expect(said()?.worth).toBe(99);
      expect(await setRecord(here(), APP, KEY, { worth: 5 }, { status: "Talking" } as RecordFields)).toEqual({ ok: true, was: { worth: 99 } });
      expect(said()).toMatchObject({ worth: 5, status: "Talking" });
      expect(await setRecord(here(), APP, KEY, { worth: 99 }, { worth: 5 })).toMatchObject({ ok: true });
      expect(said()?.worth).toBe(99);
    } finally { delete x.says; for (const tap of eventTaps) tap({ type: "apps.changed" } as never); }
  });
  it("changes the one a record was made one with, and adds nothing under the id it had", async () => {
    record({ "~:joined": ["r1"] }, "r2");
    const scope = activeTeamScope.peek();
    expect(scope && (await setRecord(scope, APP, KEY, { status: "Won" }))).toEqual({ ok: true, was: { status: "New" } });
    expect(said("r2")).toEqual({ name: "Acme", status: "Won", "~:joined": ["r1"] }); expect(said()).toBeUndefined();
  });

  it("is only for Mini's own apps, and never for someone who may only look", async () => {
    record();
    const ask = { app: APP, key: KEY, fields: { status: "Won" } };
    for (const app of [{ id: "local.leads" }, { id: "com.example.crm", firstParty: false }, { id: "dev.mini.fake" }, { id: "local.x", firstParty: true }]) expect(await setFor(app, undefined, ask)).toEqual({ ok: false, why: "Only Mini's own apps can change another app's records." });
    contexts.value = tree("viewer");
    expect(await setFor({ id: "dev.mini.schedule", firstParty: true }, undefined, ask)).toEqual({ ok: false, why: "You can look at this and not change it." });
    expect(said()?.status).toBe("New");
    contexts.value = tree();
    expect(await setFor({ id: "dev.mini.schedule", firstParty: true }, undefined, ask)).toEqual({ ok: true, was: { status: "New" } });
  });
});
