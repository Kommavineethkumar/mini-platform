// What "Plan today" keeps, and who is told what of it: the planned blocks are Only me events.
import { describe, expect, it } from "vitest";
import { NO_PLANS, PLAN_KEY, itemNow, parseBook, planAnswer, readsPlan, withItems, withoutEvents, type PlanAnswer, type PlanItem } from "../src/planRecord";
import type { ScheduleEvent } from "../src/model";

const on = (h: number, m = 0) => new Date(2024, 1, 7, h, m).getTime();
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const DAY = "2024-02-07";
const item = (id: string, o: Partial<PlanItem> = {}): PlanItem => ({ event: `e-${id}`, room: "private", source: "board", id, title: `Secret ${id}`, start: on(9), end: on(10), open: { app: "dev.mini.teamboard", view: "main", params: { task: id } }, ...o });
const note = (id: string, from: number, o: Partial<PlanItem> = {}) => item(id, { source: "notes", event: "e-quick", start: on(11, from), end: on(11, from + 15), open: { app: "dev.mini.notes", view: "main", params: { noteId: "n", todo: `1:Secret ${id}` } }, ...o });

describe("the book", () => {
  it("keeps today, the days ahead and the last planned day before today", () => {
    let book = NO_PLANS;
    for (const day of ["2024-02-01", "2024-02-05", DAY, "2024-02-08"]) book = withItems(book, day, [item(day)], DAY);
    expect(book.plans.map((p) => p.day)).toEqual(["2024-02-05", DAY, "2024-02-08"]);
    expect(withItems(book, DAY, [item("more")], DAY).plans.find((p) => p.day === DAY)?.items).toHaveLength(2);
    expect(withoutEvents(book, new Set([`e-${DAY}`])).plans.map((p) => p.day)).toEqual(["2024-02-05", "2024-02-08"]);
  });
  it("reads back what it wrote, and leaves out what it cannot read", () => {
    const book = { ...withItems(NO_PLANS, DAY, [item("a", { carried: true, project: "p1" }), note("b", 0)], DAY), hidden: DAY };
    expect(parseBook(JSON.parse(JSON.stringify(book)))).toEqual(book);
    for (const junk of [undefined, null, 3, [], { plans: "x" }, { plans: [{ day: "nope", items: [] }] }]) expect(parseBook(junk).plans).toEqual([]);
    expect(parseBook({ plans: [{ day: DAY, items: [item("a"), { ...item("b"), source: "mail" }, { ...item("c"), end: 0 }, null] }] }).plans[0]?.items.map((i) => i.id)).toEqual(["a"]);
  });
  it("moves each quick thing along with the block they share", () => {
    const all = [note("a", 0), note("b", 15)];
    expect(itemNow(all, must(all[1]), { start: on(15), end: on(15, 30) })).toEqual({ start: on(15, 15), end: on(15, 30) });
    expect(itemNow([item("x")], item("x"), { start: on(15), end: on(17) })).toEqual({ start: on(15), end: on(17) });
  });
});

const ONLY_ME = "collab/v1/p/schedule-private/e/";
const event = (o: Partial<ScheduleEvent>) => ({ value: { title: "x", kind: "build", start: on(9), end: on(10), host: { id: "u1", name: "Rico" }, attendees: [], ...o }, seq: 1 });
const run = async (o: { actor?: object; task?: string; settings?: object; kv?: Record<string, unknown>; input?: unknown; fail?: unknown } = {}): Promise<PlanAnswer> => {
  const kv: Record<string, unknown> = o.kv ?? {
    [PLAN_KEY]: withItems(NO_PLANS, DAY, [item("a"), note("b", 0), note("c", 15), item("gone")], DAY),
    [`${ONLY_ME}e-a`]: event({ start: on(13), end: on(14) }), [`${ONLY_ME}e-quick`]: event({ start: on(11), end: on(11, 30) }), [`${ONLY_ME}e-gone`]: { tomb: true, seq: 3 },
  };
  const ctx = {
    actor: o.actor ?? { kind: "user" }, ...(o.task ? { task: o.task } : {}), context: { workspace: "w" }, settings: o.settings ?? { labsPlanDay: true }, log: () => {}, invoke: async () => undefined,
    cap: async (_c: string, op: string, args: { key: string }) => { if (o.fail) throw o.fail; if (op !== "get") throw new Error("only reads"); return { value: kv[args.key] }; },
  } as never;
  return (await import("../src/worker")).default["schedule.plan.read.v1"]((o.input ?? { day: DAY }) as never, ctx);
};

describe("schedule.plan.read.v1", () => {
  it("tells the person and their Dashboard each thing, where it is now, without what was deleted", async () => {
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.mini.dashboard" }]) {
      const out = await run({ actor });
      expect(out.items.map((i) => [i.title, i.start, i.end, i.source, i.sourceId])).toEqual([
        ["Secret b", on(11), on(11, 15), "notes", "b"], ["Secret c", on(11, 15), on(11, 30), "notes", "c"], ["Secret a", on(13), on(14), "board", "a"]]);
      expect(out.items[2]?.open).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "a" } });
      expect(out.items[0]?.block).toBe(out.items[1]?.block);
      expect(out.private).toBe(true);
    }
  });
  it("tells anyone else only when the person is busy, whatever Chat may read", async () => {
    const others = [{ kind: "agent", runId: "r", appId: "dev.mini.agent" }, { kind: "external", agentId: "x", name: "x" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "app", appId: "com.example.app" }, { kind: "system" }];
    for (const settings of [{ labsPlanDay: true }, { labsPlanDay: true, chatReadsPrivate: true }]) {
      for (const o of [...others.map((actor) => ({ actor })), { actor: { kind: "user" }, task: "run1" }, { actor: { kind: "app", appId: "dev.mini.dashboard" }, task: "run1" }]) {
        const out = await run({ ...o, settings });
        expect(out.items).toEqual([
          { block: "1", title: "A private event", start: on(11), end: on(11, 30), busy: true }, { block: "2", title: "A private event", start: on(13), end: on(14), busy: true }]);
        expect(JSON.stringify(out)).not.toMatch(/Secret|teamboard|notes|e-/);
      }
    }
    expect(readsPlan(undefined, undefined)).toBe(false);
  });
  it("has nothing to tell with the switch off, on a day without a plan, or of a day that is none", async () => {
    expect(await run({ settings: {} })).toEqual({ day: DAY, items: [] });
    expect(await run({ input: { day: "2024-02-09" } })).toEqual({ day: "2024-02-09", items: [] });
    expect((await run({ input: { day: "tomorrow" } })).problem).toContain("YYYY-MM-DD");
    expect(planAnswer(NO_PLANS, DAY, true, () => null)).toEqual({ day: DAY, items: [] });
  });
  it("says so in one sentence when it cannot read, and nothing of why", async () => {
    expect((await run({ fail: new Error("secret path") })).problem).toBe("Could not read the plan. Try again.");
    expect((await run({ fail: Object.assign(new Error("x"), { detail: { reason: "sealed_locked" } }) })).problem).toBe("Mini is locked. Unlock it, then ask again.");
  });
});
