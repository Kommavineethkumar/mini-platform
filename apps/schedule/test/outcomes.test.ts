// What came of the person's meetings, for the Dashboard's "Your week in review": who gets it, whose meetings and steps, which days.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { collabScopeKey } from "@mini/types";
import { outcomeId, stepId, taskId, doneId } from "../src/cameOfIt";
import type { Person, ScheduleEvent } from "../src/model";
import { personKey } from "../src/openTime";
import { outcomeDays } from "../src/outcomes";
import { pointId } from "../src/talk";
import worker from "../src/worker";

const at = (day: number, hour: number) => new Date(2024, 1, day, hour).getTime();
const asha: Person = { id: "u1", name: "Asha" }, ben: Person = { id: "u2", name: "Ben" };
const context = { account: "acc", org: "org", workspace: "ws1" }, scope = collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" });
const room = `collab/v1/t/${scope}/schedule`;
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Planning", kind: "meeting", start: at(6, 10), end: at(6, 11), host: ben, attendees: [asha], notes: "Secret plan", ...o });
let seq = 0;
const put = (value: unknown, by = "u2") => ({ value, by, seq: ++seq });
const place = (e: string, start = at(6, 10)) => ({ event: e, start, of: start });
const outcome = (e: string, n: number, text: string, o: object = {}, start = at(6, 10)) => ({ [`${room}-talk/e/${outcomeId(pointId(key(n), "u2"), start)}`]: put({ text, ...place(e, start), at: n, name: "Ben", ...o }) });
const step = (e: string, n: number, who: Person, o: object = {}) => ({ [`${room}-talk/e/${stepId(key(n), "u2")}`]: put({ text: `Step ${n}`, ...place(e), at: n, name: "Ben", who, ...o }) });

const WEEK = { from: "2024-02-05", to: "2024-02-11" }, DASH = { kind: "app", appId: "dev.mini.dashboard" };
const kv = (): Record<string, unknown> => ({
  [personKey(scope)]: asha, [`${room}/meta`]: {}, [`${room}-talk/meta`]: {}, [`${room}-replies/meta`]: {},
  [`${room}/e/plan`]: put(event()), [`${room}/e/other`]: put(event({ title: "Sales sync", host: ben, attendees: [] })), [`${room}/e/no`]: put(event({ title: "Skipped" })),
  [`${room}/e/before`]: put(event({ title: "Last week", start: at(1, 10), end: at(1, 11) })), [`${room}/e/later`]: put(event({ title: "Later", start: at(10, 10), end: at(10, 11) })),
  ...outcome("plan", 1, "Launch on 14 March", { about: "Date for the launch" }), ...outcome("plan", 2, "No printed flyers"),
  ...outcome("other", 3, "Not hers"), ...outcome("no", 4, "Said no"), ...outcome("before", 5, "Too early", {}, at(1, 10)), ...outcome("later", 6, "Not yet", {}, at(10, 10)),
  ...step("plan", 10, asha, { due: "2024-02-12" }), ...step("plan", 11, asha), ...step("plan", 12, ben), ...step("plan", 13, asha),
  [`${room}-talk/e/${taskId(stepId(key(11), "u2"))}`]: put({ state: "made", name: "Asha", task: "t9" }),
  [`${room}-talk/e/${doneId(stepId(key(13), "u2"))}`]: put({ done: true, at: 1, name: "Asha" }),
  [`${room}-replies/e/no~2024-02-06~u1`]: put({ answer: "no", start: at(6, 10), of: at(6, 10), name: "Asha" }, "u1"),
});
async function run(o: { actor?: unknown; task?: string; store?: Record<string, unknown>; fail?: unknown } = {}, input: unknown = WEEK) {
  const store = o.store ?? kv();
  let touched = 0;
  const cap = async (_c: string, op: string, args: { prefix?: string; key?: string; keys?: string[] }) => {
    touched++;
    if (o.fail) throw o.fail;
    if (op === "list") return { keys: Object.keys(store).filter((k) => k.startsWith(args.prefix ?? "")) };
    return op === "getMany" ? { values: Object.fromEntries((args.keys ?? []).filter((k) => k in store).map((k) => [k, store[k]])) } : { value: store[args.key ?? ""] };
  };
  const ctx = { context, settings: {}, actor: "actor" in o ? o.actor : DASH, ...(o.task ? { task: o.task } : {}), cap, invoke: async () => undefined, log: () => {} } as never;
  const real = Date.now;
  Date.now = () => at(9, 13);
  try { return { out: await Promise.resolve(worker["schedule.meetings.outcomes.v1"](input as never, ctx)).catch((error: unknown) => ({ error })), touched }; } finally { Date.now = real; }
}

describe("what came of the week's meetings", () => {
  it("names the decisions of the meetings the person was on, and their own steps that are not done", async () => {
    expect((await run()).out).toEqual({ meetings: [{
      event: "plan", day: "2024-02-06", title: "Planning",
      decided: [{ id: expect.any(String), text: "Launch on 14 March", about: "Date for the launch" }, { id: expect.any(String), text: "No printed flyers" }],
      steps: [{ id: expect.any(String), text: "Step 10", due: "2024-02-12" }, { id: expect.any(String), text: "Step 11", task: "t9" }],
    }] });
  });
  it("never holds notes or people", async () => { expect(JSON.stringify((await run()).out)).not.toMatch(/Secret|Ben|Asha/); });
  it("is empty without a shared agenda here, and before Schedule knows who the person is", async () => {
    const alone = kv(); delete alone[`${room}-talk/meta`];
    expect((await run({ store: alone })).out).toEqual({ meetings: [] });
    const unknown = kv(); delete unknown[personKey(scope)];
    expect((await run({ store: unknown })).out).toEqual({ meetings: [] });
  });
  it("says in a sentence that Mini is locked", async () => {
    expect((await run({ fail: { detail: { reason: "sealed_locked" } } })).out).toEqual({ meetings: [], problem: "Mini is locked. Unlock it, then ask again." });
  });
  it("wants two days that make sense", async () => {
    for (const x of [null, {}, { from: "soon", to: "2024-02-11" }, { from: "2024-02-11", to: "2024-02-05" }, { from: "2024-01-01", to: "2024-03-01" }]) {
      expect(outcomeDays(x)).toBeNull();
      expect((await run({}, x)).out).toMatchObject({ error: { code: "invalid_input" } });
    }
  });
});

describe("who gets it", () => {
  it("the Dashboard and the person", async () => {
    for (const actor of [DASH, { kind: "user" }]) expect((await run({ actor })).out).toMatchObject({ meetings: [{ title: "Planning" }] });
  });
  it.each([
    ["another app of Mini's", { kind: "app", appId: "dev.mini.checkin" }, undefined], ["an agent", { kind: "agent", appId: "dev.mini.dashboard" }, undefined],
    ["a guest", { kind: "external", appId: "dev.mini.dashboard" }, undefined], ["the Dashboard with a task behind it", DASH, "run_1"], ["nobody", undefined, undefined],
  ])("refuses %s before anything is read", async (_who, actor, task) => {
    const { out, touched } = await run({ actor, ...(task ? { task } : {}) });
    expect(out).toMatchObject({ error: { code: "forbidden" } });
    expect(touched).toBe(0);
  });
  it("is declared as a read", () => {
    const { actions } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string }[] };
    expect(actions.find((a) => a.id === "schedule.meetings.outcomes.v1")).toMatchObject({ handler: "worker", sideEffect: "none", input: { required: ["from", "to"] }, output: { required: ["meetings"] } });
  });
});
