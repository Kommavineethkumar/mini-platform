// The action schedule.blocks.list.v1 as the host's worker runs it: who is answered, who is refused before anything is read, and
// that no other Only me event is ever in the answer.
import { describe, expect, it } from "vitest";
import { collabScopeKey, type Actor } from "@mini/types";
import { FOCUS_NOTE, FOCUS_TITLE } from "../src/holdFocus";
import { PLANNED_NOTE } from "../src/river";
import type { ScheduleEvent } from "../src/model";

const forTask = (task: string) => ({ about: { app: "dev.mini.teamboard", task, title: "A task" } });
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const NOW = at(5, 9, 30);
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Therapy", kind: "meeting", start: at(5, 10), end: at(5, 11), host: { id: "u1", name: "Rico" }, attendees: [], ...o });
const saved = (o: Partial<ScheduleEvent> = {}) => ({ value: event(o), seq: 1 });
const ONLY_ME = "collab/v1/p/schedule-private", PERSONAL = "collab/v1/p/schedule";
const TEAM = `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" })}/schedule`;
const team = { account: "acc", org: "org", workspace: "ws1" };
const app = (appId: string): Actor => ({ kind: "app", appId }) as Actor;

async function run(kv: Record<string, unknown>, o: { input?: unknown; actor?: Actor; task?: string; context?: object; settings?: object } = {}) {
  let reads = 0;
  const cap = async (c: string, op: string, args: Record<string, unknown>) => {
    if (c !== "storage.kv") return {};
    reads++;
    if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter((k) => Object.hasOwn(kv, k)).map((k) => [k, kv[k]])) };
    return op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(String(args.prefix))) } : { value: kv[String(args.key)] };
  };
  const ctx = { actor: o.actor ?? app("dev.mini.focus"), ...(o.task ? { task: o.task } : {}), context: o.context ?? team, settings: o.settings ?? {}, cap, invoke: async () => undefined, log: () => {} } as never;
  const worker = (await import("../src/worker")).default;
  const real = Date.now;
  Date.now = () => NOW;
  try { return { out: await worker["schedule.blocks.list.v1"](o.input as never, ctx), reads }; }
  catch (e) { return { error: e as Error & { code?: string }, reads }; }
  finally { Date.now = real; }
}

const kv = {
  [`${ONLY_ME}/e/task`]: saved({ title: "Write the launch note", ...forTask("t1"), start: at(5, 13), end: at(5, 14) }),
  [`${ONLY_ME}/e/held`]: saved({ title: FOCUS_TITLE, notes: FOCUS_NOTE, start: at(5, 15), end: at(5, 17) }),
  [`${ONLY_ME}/e/therapy`]: saved({ notes: "Room 4" }),
  [`${ONLY_ME}/e/named`]: saved({ title: FOCUS_TITLE }),
  [`${ONLY_ME}/e/renamed`]: saved({ title: "Call the clinic", notes: FOCUS_NOTE }),
  [`${ONLY_ME}/e/oldriver`]: saved({ title: "An older block", notes: PLANNED_NOTE }),
  [`${ONLY_ME}/e/badtag`]: { value: { ...event({ title: "Bad tag" }), ...forTask("a b") }, seq: 1 },
  // Set aside for another app's task: that is between the person and that app.
  [`${ONLY_ME}/e/another`]: saved({ title: "Another app's", about: { app: "com.example.lists", task: "n1", title: "A note" } }),
  [`${ONLY_ME}/e/canvas`]: saved({ title: "Another, a shape on Canvas", about: { app: "dev.mini.canvas", task: "go=ab12:3&ws=ws1", title: "A shape" } }),
  [`${ONLY_ME}/e/gone`]: { tomb: true, seq: 3 },
  // Someone else's event with a task on it, however it came there, is not the person's own time.
  [`${TEAM}/e/shared`]: saved({ title: "Shared with a tag", ...forTask("t2") }),
  [`${PERSONAL}/e/p1`]: saved({ title: "Elsewhere", ...forTask("t3") }),
};

describe("the person's time blocks", () => {
  it("are the blocks made from tasks and the focus time held, and nothing else", async () => {
    const { out } = await run(kv);
    expect(out).toEqual({ now: NOW, blocks: [
      { id: "task", title: "Write the launch note", start: at(5, 13), end: at(5, 14), day: "2024-02-05", taskId: "t1" },
      { id: "held", title: FOCUS_TITLE, start: at(5, 15), end: at(5, 17), day: "2024-02-05" },
    ] });
    expect(JSON.stringify(out)).not.toMatch(/Therapy|clinic|Room 4|older|Bad tag|Another|Shared|Elsewhere/);
  });

  it("are read from the schedule itself in a workspace of the person's own", async () => {
    const { out } = await run(kv, { context: { workspace: "local:home" } });
    expect(out?.blocks.map((b) => b.id)).toEqual(["p1", "task", "held"]);
  });

  it("answer the Board, Check-ins, the Dashboard, Focus and the person", async () => {
    for (const actor of [app("dev.mini.focus"), app("dev.mini.teamboard"), app("dev.mini.checkin"), app("dev.mini.dashboard"), { kind: "user" } as Actor]) expect((await run(kv, { actor })).out?.blocks).toHaveLength(2);
  });

  it("refuse every other app, agents, agent runs, outside callers and the system, before anything is read", async () => {
    const others: { actor: Actor; task?: string }[] = [
      { actor: app("dev.mini.notes") }, { actor: app("dev.mini.schedule") }, { actor: app("com.example.focus") }, { actor: { kind: "app" } as Actor },
      { actor: { kind: "agent", agentId: "a1", taskId: "run1" } as unknown as Actor }, { actor: { kind: "external", agentId: "x", name: "dev.mini.focus" } as unknown as Actor }, { actor: { kind: "system" } as Actor },
      { actor: { kind: "user" } as Actor, task: "run1" }, { actor: app("dev.mini.focus"), task: "run1" },
    ];
    for (const o of others) {
      const r = await run(kv, o);
      expect(r.error?.code, JSON.stringify(o)).toBe("forbidden");
      expect(r.error?.message).toBe("Your time blocks are read only by Focus, the Board, Check-ins and the Dashboard.");
      expect(r.reads).toBe(0);
    }
  });

  it("take a range of days, both included, by the day a block starts on", async () => {
    const days = { [`${ONLY_ME}/e/a`]: saved({ ...forTask("a"), start: at(4, 23), end: at(5, 1) }), [`${ONLY_ME}/e/b`]: saved({ ...forTask("b"), start: at(7, 9), end: at(7, 10) }), [`${ONLY_ME}/e/c`]: saved({ ...forTask("c"), start: at(8, 9), end: at(8, 10) }) };
    expect((await run(days, { input: { from: "2024-02-05", to: "2024-02-07" } })).out?.blocks.map((b) => b.id)).toEqual(["b"]);
    expect((await run(days, { input: { from: "2024-02-04" } })).out?.blocks.map((b) => b.id)).toEqual(["a"]);
    expect((await run(days)).out?.blocks).toEqual([]);
    for (const input of [{ from: "5 Feb" }, { from: 4 }, { from: "2024-02-05", to: "2024-02-04" }, { from: "2024-02-01", to: "2024-03-03" }, { from: "2024-02-30" }]) {
      const r = await run(days, { input });
      expect(r.error?.code).toBe("invalid_input");
      expect(r.reads).toBe(0);
    }
    expect((await run(days, { input: { from: "2024-02-01", to: "2024-03-02" } })).out?.blocks).toHaveLength(3);
  });

  it("are found past the entries a widget reads, and say so when there are too many", async () => {
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${ONLY_ME}/e/e${String(i).padStart(4, "0")}`, saved(i === 400 ? forTask("t1") : {})]));
    const { out } = await run(many(600));
    expect(out?.blocks).toHaveLength(1);
    expect(out).not.toHaveProperty("incomplete");
    expect((await run(many(2001))).out?.incomplete).toBe(true);
  });

  it("made for to-dos in Notes are told to Focus and the person alone, with each to-do's note and words", async () => {
    const quick = { [`${ONLY_ME}/e/q`]: saved({ title: "2 quick things", start: at(5, 9), end: at(5, 9, 30), about: { app: "dev.mini.notes", task: "n1", title: "Call the florist", also: [{ task: "n2", title: "Pay the deposit" }, { task: 7, title: "Broken" }] as never } }) };
    const block = { id: "q", title: "2 quick things", start: at(5, 9), end: at(5, 9, 30), day: "2024-02-05", todos: [{ noteId: "n1", text: "Call the florist" }, { noteId: "n2", text: "Pay the deposit" }] };
    for (const actor of [app("dev.mini.focus"), { kind: "user" } as Actor]) expect((await run(quick, { actor })).out?.blocks).toEqual([block]);
    for (const actor of [app("dev.mini.teamboard"), app("dev.mini.checkin")]) expect((await run(quick, { actor })).out?.blocks).toEqual([]);
    expect((await run(quick, { actor: { kind: "agent", agentId: "a1" } as unknown as Actor })).error?.code).toBe("forbidden");
  });

  it("say to the Dashboard and the person that Fit my tasks is on, with the lengths given there, and to nobody else", async () => {
    const with_ = { ...kv, "schedule:fitLengths": { t1: 90, t9: 30, "bad id": 30, t2: "long" } }, settings = { labsFitTasks: true };
    const fit = { lengths: [{ task: "t1", minutes: 90 }, { task: "t9", minutes: 30 }] };
    for (const actor of [app("dev.mini.dashboard"), { kind: "user" } as Actor]) {
      expect((await run(with_, { actor, settings })).out?.fit).toEqual(fit);
      expect((await run(with_, { actor })).out).not.toHaveProperty("fit");
      expect((await run(kv, { actor, settings })).out?.fit).toEqual({ lengths: [] });
    }
    for (const id of ["dev.mini.focus", "dev.mini.teamboard", "dev.mini.checkin"]) expect((await run(with_, { actor: app(id), settings })).out).not.toHaveProperty("fit");
  });

  it("a block that repeats for a task is there each day, with its task", async () => {
    const { out } = await run({ [`${ONLY_ME}/e/r`]: saved({ ...forTask("t1"), repeat: "daily" }) }, { input: { from: "2024-02-05", to: "2024-02-06" } });
    expect(out?.blocks.map((b) => [b.id, b.taskId])).toEqual([["r@2024-02-05", "t1"], ["r@2024-02-06", "t1"]]);
  });

  it("repeated focus time has an id for each day", async () => {
    const { out } = await run({ [`${ONLY_ME}/e/h`]: saved({ title: FOCUS_TITLE, notes: FOCUS_NOTE, repeat: "daily" }) }, { input: { from: "2024-02-05", to: "2024-02-06" } });
    expect(out?.blocks.map((b) => b.id)).toEqual(["h@2024-02-05", "h@2024-02-06"]);
  });
});
