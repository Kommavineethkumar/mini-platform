// `teamboard.today.list.v1` and the Today's tasks widget: what a person picked on this device, joined with the board they can see.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import manifest from "../manifest.json";
import { fakePortal } from "./fake-portal";

const list = worker["teamboard.today.list.v1"], widget = worker["teamboard.widget.today.v1"], create = worker["teamboard.task.create.v1"];
const DAY = "2026-12-24";
const on = { labsPlanToday: true };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 9) }); });
afterEach(() => { vi.useRealTimers(); });

/** A worker's context with storage of its own beside whatever else it reaches. */
function withStore(base: WorkerCtx, kv: Map<string, unknown>, settings: Record<string, unknown> = on): WorkerCtx {
  return { ...base, settings, cap: (async (capability: string, op: string, args: { key: string; value?: unknown }) => {
    if (capability !== "storage.kv") return base.cap(capability, op, args);
    if (op === "get") return { value: structuredClone(kv.get(args.key)) };
    if (op === "set") { kv.set(args.key, structuredClone(args.value)); return {}; }
    throw new Error(`unknown op ${op}`);
  }) as WorkerCtx["cap"] };
}
const personal = (kv: Map<string, unknown>, settings?: Record<string, unknown>) => withStore({ actor: { kind: "user" }, context: { workspace: "local:ws_1" }, settings: {}, log: () => {}, invoke: async () => ({}), cap: async () => { throw new Error("no portal here"); } } as unknown as WorkerCtx, kv, settings);
const picks = (...ids: string[]) => ({ v: 1, days: { [DAY]: { picks: ids.map((id, n) => ({ id, minutes: n ? 60 : 30 })) } } });

describe("teamboard.today.list.v1", () => {
  it("lists the picks of a personal board in order, and leaves out what is no longer on it", async () => {
    const kv = new Map<string, unknown>(), ctx = personal(kv);
    const a = (await create({ title: "Write the plan", due: DAY }, ctx)).task, b = (await create({ title: "Send it", column: "Done" }, ctx)).task;
    kv.set("teamboard.today.workspace", picks(b.id, "tsk_gone", a.id));
    expect(await list({}, ctx)).toEqual({ day: DAY, tasks: [
      { id: b.id, title: "Send it", minutes: 30, column: "Done", columnId: "done", due: null, done: true },
      { id: a.id, title: "Write the plan", minutes: 60, column: "To do", columnId: "todo", due: DAY, done: false },
    ] });
  });

  it("is empty, and does not open the board, when nothing is picked, the switch is off or the list is from another day", async () => {
    const kv = new Map<string, unknown>();
    expect(await list(undefined, personal(kv))).toEqual({ day: DAY, tasks: [] });
    kv.set("teamboard.today.workspace", picks("tsk_1"));
    expect(await list({}, personal(kv, {}))).toEqual({ day: DAY, tasks: [] });
    vi.setSystemTime(new Date(2026, 11, 25, 0, 5));
    expect(await list({}, personal(kv))).toEqual({ day: "2026-12-25", tasks: [] });
    expect([...kv.keys()]).toEqual(["teamboard.today.workspace"]); // looking never made a board
  });

  it("reads bad stored data as nothing picked", async () => {
    for (const bad of ["x", 7, null, [], { v: 9 }, { v: 1, days: "no" }, { v: 1, days: { [DAY]: { picks: [{ id: 4 }, null, "a"] } } }])
      expect(await list({}, personal(new Map([["teamboard.today.workspace", bad]])))).toEqual({ day: DAY, tasks: [] });
  });

  it("on an organisation's board joins this device's picks for that project with the portal's board, and writes nothing there", async () => {
    const p = fakePortal(), kv = new Map<string, unknown>(), ctx = withStore(p.ctxFor(), kv);
    const t = (await create({ title: "Ship it", due: DAY, assignee: "me" }, ctx)).task;
    kv.set("teamboard.today.workspace", picks("tsk_other"));
    p.calls.length = 0;
    expect((await list({}, ctx)).tasks).toEqual([]);
    expect(p.calls).toEqual([]);
    kv.set("teamboard.today.prj_1", picks(t.id));
    expect((await list({}, ctx)).tasks).toEqual([{ id: t.id, title: "Ship it", minutes: 30, column: "To do", columnId: "todo", due: DAY, done: false }]);
    expect(p.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET projects/prj_1/board"]);
  });
});

describe("the Today's tasks widget", () => {
  it("shows the picks in order with how long each takes, and opens Plan today", async () => {
    const kv = new Map<string, unknown>(), ctx = personal(kv);
    const a = (await create({ title: "Write the plan" }, ctx)).task, b = (await create({ title: "Send it", column: "Done" }, ctx)).task;
    kv.set("teamboard.today.workspace", picks(a.id, b.id));
    const w = await widget(undefined, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.title, i.subtitle, i.open.params])).toEqual([["Write the plan", "30 min · To do", { task: a.id }], ["Send it", "Done", { task: b.id }]]);
    expect(w.footer).toEqual({ text: "1 of 2 done", open: { app: "dev.mini.teamboard", view: "main", params: { plan: "today" } } });
  });
  it("says what to do when nothing is picked or it is off", async () => {
    const empty = await widget(undefined, personal(new Map())), off = await widget(undefined, personal(new Map(), {}));
    expect([checkWidgetData(empty), checkWidgetData(off)]).toEqual([null, null]);
    expect(empty.empty?.text).toBe("Nothing is picked for today. On the board, open More, then Plan today.");
    expect(off.empty?.text).toBe("Plan today is off. Turn it on in Settings, under Labs.");
    expect(checkWidgetData(manifest.widgets.find((w) => w.id === "today")?.preview)).toBeNull();
  });
});
