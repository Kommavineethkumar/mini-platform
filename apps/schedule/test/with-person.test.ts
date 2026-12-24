// The private events that name someone, for that person's page in People (schedule.with.person.v1): who gets them, and what is in them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import type { Person, ScheduleEvent } from "../src/model";
import type { WithPerson } from "../src/withPerson";

const at = (day: number, hour: number) => new Date(2024, 1, day, hour).getTime();
const rico: Person = { id: "u1", name: "Rico" }, dana: Person = { id: "u9", name: "Dana Moss" };
const saved = (o: Partial<ScheduleEvent>) => ({ value: { title: "Standup", kind: "meeting", start: at(5, 10), end: at(5, 11), host: rico, attendees: [], ...o }, seq: 1 });
const mine = "collab/v1/p/schedule/e/";
const kv = {
  [`${mine}lunch`]: saved({ title: "Lunch", attendees: [dana], notes: "Ask about the loan", link: "https://meet.example.com/x" }),
  [`${mine}gift`]: saved({ title: "Buy a gift for dana  moss", start: at(7, 9), end: at(7, 10) }),
  [`${mine}mail`]: saved({ title: "Call dana@example.com", start: at(8, 9), end: at(8, 10) }),
  [`${mine}clinic`]: saved({ title: "Clinic", start: at(6, 9), end: at(6, 10), notes: "Dana Moss drives" }),
  [`${mine}late`]: saved({ title: "Dinner with Dana Moss", start: at(25, 19), end: at(25, 20) }),
};
const PEOPLE = { kind: "app", appId: "dev.mini.people" };
const ASK = { who: ["Dana Moss", "dana@example.com"], from: "2024-02-01", to: "2024-02-20" };

async function run(o: { actor?: unknown; task?: string; settings?: object; fail?: unknown } = {}, input: unknown = ASK) {
  let touched = 0;
  const cap = async (_c: string, op: string, a: { prefix?: string; key?: string }) => {
    touched++;
    if (o.fail) throw o.fail;
    return op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(a.prefix ?? "")) } : { value: (kv as Record<string, unknown>)[a.key ?? ""] };
  };
  const logs: unknown[] = [];
  const ctx = { context: { workspace: "local:home" }, settings: o.settings ?? {}, actor: "actor" in o ? o.actor : PEOPLE, ...(o.task ? { task: o.task } : {}), cap, invoke: async () => undefined, log: (...a: unknown[]) => { logs.push(a); } } as never;
  const out: WithPerson | { error: unknown } = await Promise.resolve(worker["schedule.with.person.v1"](input as never, ctx)).catch((error: unknown) => ({ error }));
  return { out, touched, logs, titles: "events" in out ? out.events.map((e) => e.title) : null };
}

describe("no AI and no other app gets them", () => {
  it.each([
    ["the Agent", { kind: "agent", appId: "dev.mini.agent", runId: "r1" }, undefined],
    ["the Agent working through People", { kind: "agent", appId: "dev.mini.people", runId: "r1" }, undefined],
    ["People with a task behind it", PEOPLE, "run_1"],
    ["the Agent's own app", { kind: "app", appId: "dev.mini.agent" }, undefined],
    ["an app that reads the day", { kind: "app", appId: "dev.mini.dashboard" }, undefined],
    ["an app whose id only starts like People's", { kind: "app", appId: "dev.mini.people.extra" }, undefined],
    ["a guest that says it is People", { kind: "external", appId: "dev.mini.people" }, undefined],
    ["a command", { kind: "user" }, undefined],
    ["the system", { kind: "system" }, undefined],
    ["nobody", undefined, undefined],
  ])("refuses %s before anything is read", async (_who, actor, task) => {
    const { out, touched } = await run({ actor, ...(task ? { task } : {}) }, { ...ASK, actor: PEOPLE, app: "dev.mini.people" });
    expect(out).toMatchObject({ error: { code: "forbidden" } });
    expect(touched).toBe(0);
  });

  it("leaves what the Agent and People read through the list action as it was: busy, with no title", async () => {
    for (const actor of [PEOPLE, { kind: "agent", appId: "dev.mini.agent", runId: "r1" }]) {
      const ctx = { context: { workspace: "local:home" }, settings: {}, actor, cap: async (_c: string, op: string, a: { key: string }) => (op === "list" ? { keys: Object.keys(kv) } : { value: (kv as Record<string, unknown>)[a.key] }), log: () => {} } as never;
      expect(JSON.stringify(await worker["schedule.events.list.v1"]({ from: "2024-02-05", to: "2024-02-08" }, ctx))).not.toMatch(/Dana|dana|Lunch|Clinic/);
    }
  });
});

describe("what People gets", () => {
  it("the events in those days whose title, host or people name them, with no notes or links, and nothing in the log", async () => {
    const { out, titles, logs } = await run();
    expect(titles).toEqual(["Lunch", "Buy a gift for dana moss", "Call dana@example.com"]);
    expect(out).toMatchObject({ events: [{ id: "lunch", title: "Lunch", start: "2024-02-05T10:00", end: "2024-02-05T11:00", day: "2024-02-05", host: "Rico", people: ["Dana Moss"], private: true }, {}, {}] });
    expect(JSON.stringify(out)).not.toMatch(/loan|meet\.example|Clinic|drives|Dinner/);
    expect(logs).toEqual([]);
  });

  it("nothing when the person keeps these titles in Schedule, when Mini is locked, or when the ask does not read", async () => {
    expect((await run({ settings: { titlesInApps: false } })).out).toEqual({ events: [], off: true });
    expect((await run({ fail: Object.assign(new Error("sealed: Lunch"), { detail: { reason: "sealed_locked" } }) })).out).toEqual({ events: [], problem: "Mini is locked. Unlock it, then ask again." });
    for (const bad of [null, {}, { ...ASK, who: [] }, { ...ASK, who: [""] }, { ...ASK, who: ["a"] }, { ...ASK, who: Array(7).fill("Dana Moss") }, { ...ASK, who: "Dana Moss" }, { ...ASK, from: "soon" }, { ...ASK, to: "2024-01-01" }, { ...ASK, to: "2025-02-01" }])
      expect((await run({}, bad)).out).toMatchObject({ events: [], problem: expect.any(String) });
  });

  it("is declared as a read", () => {
    const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string }[] };
    expect(m.actions.find((a) => a.id === "schedule.with.person.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
});
