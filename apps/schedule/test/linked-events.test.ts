// What Schedule says an event is called, for links to it from other apps (developer/linked-items.md), and to whom.
import { describe, expect, it } from "vitest";
import { collabScopeKey } from "@mini/types";
import manifest from "../manifest.json";
import { linkedEvents } from "../src/linkedEvents";
import type { ScheduleEvent, Stored } from "../src/model";
import worker from "../src/worker";

const HOUR = 3_600_000, now = new Date(2026, 11, 24, 9).getTime();
const event = (title: string, start: number, o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title, kind: "meeting", start, end: start + HOUR, host: { id: "u1", name: "Asha" }, attendees: [{ id: "u2", name: "Ben" }], notes: "secret notes", ...o });
const stored = (id: string, value: ScheduleEvent, o: Partial<Stored> = {}): Stored => ({ id, value, private: false, readOnly: false, ...o });
const EVENTS = [
  stored("old", event("Rent review", now - 48 * HOUR)), stored("late", event("Rent day", now + 72 * HOUR)),
  stored("soon", event("Pay the rent", now + HOUR), { private: true }), stored("weekly", event("Rent club", now - 30 * 24 * HOUR, { repeat: "weekly" })),
];

describe("linkedEvents", () => {
  it("names events by title and time alone, what is to come first", () => {
    const { items } = linkedEvents(EVENTS, { query: "rent" }, now, true);
    expect(items.map((i) => [i.key, i.title])).toEqual([["mine:soon", "Pay the rent"], ["late", "Rent day"], ["weekly", "Rent club"], ["old", "Rent review"]]);
    expect(items[0]).toEqual({ key: "mine:soon", was: ["soon"], title: "Pay the rent", kind: "Event", detail: "Thu 24 Dec, 10:00 to 11:00", state: { label: "Ahead", tone: "progress" } });
    expect(JSON.stringify(items)).not.toMatch(/secret|Asha|Ben/);
  });
  it("leaves out an event only the person can see, by its key and by its name, exactly as one that is gone", () => {
    expect(linkedEvents(EVENTS, { keys: ["mine:soon", "mine:never"] }, now, false)).toEqual({ items: [] });
    expect(linkedEvents(EVENTS, { query: "pay" }, now, false)).toEqual({ items: [] });
    expect(linkedEvents(EVENTS, { keys: ["soon"] }, now, false)).toEqual({ items: [] });
  });
  it("goes on answering to the key an event had before it was for everyone, or only for this person again", () => {
    const { items } = linkedEvents(EVENTS, { keys: ["mine:late", "soon"] }, now, true);
    expect(items.map((i) => [i.key, i.now, i.title])).toEqual([["soon", "mine:soon", "Pay the rent"], ["mine:late", "late", "Rent day"]]);
  });
});

describe("schedule.linked.items.v1", () => {
  const saved = (value: ScheduleEvent) => ({ value, by: "u1", seq: 1, at: 1 });
  const kv: Record<string, unknown> = {
    [`collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" })}/schedule/e/team`]: saved(event("Team rent talk", now)),
    "collab/v1/p/schedule-private/e/mine": saved(event("Pay the rent", now)),
  };
  const ask = async (actor: object, o: { task?: string; settings?: object; unattended?: boolean } = {}) => (await worker["schedule.linked.items.v1"]({ keys: ["team", "mine:mine"], ...(o.unattended ? { unattended: true } : {}) }, {
    context: { account: "acc", org: "org", workspace: "ws1" }, settings: o.settings ?? {}, actor, ...(o.task ? { task: o.task } : {}), log: () => {}, invoke: async () => undefined,
    cap: async (_c: string, op: string, a: { prefix: string; key: string }) => (op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(a.prefix)) } : { value: kv[a.key] }),
  } as never)).items.map((i) => i.title).sort();
  const PLATFORM = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
  it("tells the person of their own events, and an assistant only when they let Chat read those", async () => {
    expect(manifest.actions.find((a) => a.id === "schedule.linked.items.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(await ask(PLATFORM)).toEqual(["Pay the rent", "Team rent talk"]);
    expect(await ask(AGENT, { task: "run" })).toEqual(["Team rent talk"]);
    expect(await ask(AGENT, { task: "run", settings: { chatReadsPrivate: true } })).toEqual(["Pay the rent", "Team rent talk"]);
  });
  it("holds a run that nobody is in to the setting for those", async () => {
    expect(await ask(AGENT, { task: "run", unattended: true, settings: { chatReadsPrivate: true } })).toEqual(["Team rent talk"]);
    expect(await ask(AGENT, { task: "run", unattended: true, settings: { recipesReadPrivate: true } })).toEqual(["Pay the rent", "Team rent talk"]);
  });
  it("refuses another app", async () => { await expect(ask({ kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});
