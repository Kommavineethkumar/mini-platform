// The list action as the host's worker runs it: which rooms it reads, what the setting changes, what it does with a huge
// schedule. The shaping itself is in agent-events.test.ts.
import { describe, expect, it, vi } from "vitest";
import { collabScopeKey } from "@mini/types";
import { liveKey } from "../src/liveKey";
import { personKey } from "../src/openTime";
import { ME_KEY } from "../src/reminders";
import { READ_CAP } from "../src/widgets";
import { ALL_CAP } from "../src/worker";
import { dayKey, type Person, type ScheduleEvent } from "../src/model";
import { replyId, type Reply } from "../src/replies";
import { swapId, turnsId } from "../src/turns";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Standup", kind: "meeting", start: at(5, 10), end: at(5, 10, 30), host: rico, attendees: [], ...o });
const saved = (o: Partial<ScheduleEvent> = {}) => ({ value: event(o), seq: 1 });

const ONLY_ME = "collab/v1/p/schedule-private";
const PERSONAL = "collab/v1/p/schedule";
const teamContext = { account: "acc", org: "org", workspace: "ws1" };
const teamPrefix = (workspace = "ws1") => `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: workspace })}/schedule`;

function harness(opts: { settings?: Record<string, unknown>; context?: Record<string, unknown>; kv?: Record<string, unknown>; /** A host from before it could read many keys at once. */ old?: boolean } = {}) {
  const kv = new Map<string, unknown>(Object.entries(opts.kv ?? {}));
  const reads: string[] = [];
  const cap = async (c: string, op: string, args: Record<string, unknown>) => {
    if (c !== "storage.kv") return {};
    if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(args.prefix))) };
    if (op === "get") { reads.push(String(args.key)); return { value: kv.get(String(args.key)) }; }
    if (op === "getMany" && opts.old) throw Object.assign(new Error("storage.kv has no operation `getMany`"), { code: "invalid_input" });
    if (op === "getMany") { const keys = args.keys as string[]; if (keys.length > 500) throw new Error("too many keys"); reads.push(...keys); return { values: Object.fromEntries(keys.flatMap((k) => (kv.has(k) ? [[k, kv.get(k)]] : []))) }; }
    return {};
  };
  const ctx = { context: opts.context ?? { workspace: "local:home" }, settings: opts.settings ?? {}, cap, invoke: async () => undefined, log: () => {} } as never;
  return { ctx, reads };
}
const worker = async () => (await import("../src/worker")).default;
const run = async (h: ReturnType<typeof harness>, input: unknown = { from: "2024-02-05", to: "2024-02-05" }) => {
  // The host's clock: set so that "today" is the day the events are on.
  const real = Date.now;
  Date.now = () => at(5, 9, 30);
  try { return await (await worker())["schedule.events.list.v1"](input as never, h.ctx); } finally { Date.now = real; }
};

describe("the list action in the worker", () => {
  it("tells the person which shared events are theirs with reminders off too, and nobody else more than before", async () => {
    const self = personKey(collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" }));
    const kv = { [`${teamPrefix()}/e/a`]: saved({ title: "Mine" }), [`${teamPrefix()}/e/b`]: saved({ title: "Theirs", host: { id: "u9", name: "Ben" }, start: at(5, 12), end: at(5, 13) }), [self]: { id: "u1", name: "Rico" } };
    const as = async (more: object) => { const h = harness({ context: teamContext, kv }); return (await run({ ...h, ctx: { ...(h.ctx as object), ...more } as never })).events.map((e) => e.yours); };
    expect(await as({ actor: { kind: "user" } })).toEqual([true, false]);
    for (const other of [{ actor: { kind: "agent" } }, { actor: { kind: "app", id: "x" } }, { actor: { kind: "user" }, task: { id: "t" } }]) expect(await as(other)).toEqual([undefined, undefined]);
  });
  it("lists an event with a join link where there is no URL, as in Mini's workers", async () => {
    const h = harness({ settings: { chatReadsPrivate: true }, kv: { [`${PERSONAL}/e/call`]: saved({ title: "Design review", link: "https://meet.example.com/abc?x=1" }), [`${PERSONAL}/e/bad`]: saved({ title: "Not a link", link: "https://" }) } });
    await worker();
    vi.stubGlobal("URL", undefined);
    try { expect((await run(h)).events.map((e) => [e.title, e.link])).toEqual([["Design review", "https://meet.example.com/abc?x=1"]]); } finally { vi.unstubAllGlobals(); }
  });
  it("the list action reads the rooms the widget reads, skips tombstones, and never reads another workspace's team cache", async () => {
    const h = harness({
      context: teamContext,
      kv: {
        [`${teamPrefix()}/e/t1`]: saved({ title: "Team planning" }),
        [`${teamPrefix("other")}/e/x1`]: saved({ title: "Other workspace" }),
        [`${ONLY_ME}/e/m1`]: saved({ title: "Therapy", start: at(5, 11), end: at(5, 12) }),
        [`${PERSONAL}/e/p1`]: saved({ title: "Personal schedule", start: at(5, 12), end: at(5, 13) }),
        [`${teamPrefix()}/e/gone`]: { tomb: true, seq: 3 },
      },
    });
    const out = await run(h);
    expect(out.events.map((e) => e.title)).toEqual(["Team planning", "A private event"]);
    expect(out.events[1]).toMatchObject({ busy: true });
    expect(h.reads.some((k) => k.startsWith(teamPrefix("other")))).toBe(false);
    expect(h.reads.some((k) => k.startsWith(`${PERSONAL}/`))).toBe(false);
    expect(JSON.stringify(out)).not.toMatch(/Therapy|Other workspace|Personal schedule/);
  });

  it("gives the person their own Only me events, marked, and never an agent or a task of theirs", async () => {
    const kv = { [`${ONLY_ME}/e/m1`]: saved({ title: "Therapy" }) };
    const as = (more: Record<string, unknown>) => { const h = harness({ kv }); Object.assign(h.ctx as object, more); return run(h); };
    expect((await as({ actor: { kind: "user" } })).events[0]).toMatchObject({ title: "Therapy", private: true });
    for (const more of [{ actor: { kind: "agent" } }, { actor: { kind: "app", id: "x" } }, { actor: { kind: "user" }, task: { id: "t" } }]) expect(JSON.stringify(await as(more))).not.toContain("Therapy");
  });

  it("says which team events are the person's from who the reminders remember them to be", async () => {
    const kv = { [`${teamPrefix()}/e/t1`]: saved(), [`${teamPrefix()}/e/t2`]: saved({ start: at(5, 12), end: at(5, 13), host: { id: "u2", name: "Sam" } }) };
    expect((await run(harness({ context: teamContext, kv }))).events.map((e) => e.yours)).toEqual([undefined, undefined]);
    expect((await run(harness({ context: teamContext, kv: { ...kv, [ME_KEY]: ["u1"] } }))).events.map((e) => e.yours)).toEqual([true, false]);
  });

  it("answers with nothing, not an error, when the person has no schedule yet", async () => {
    const out = await run(harness());
    expect(out.events).toEqual([]);
    expect(out.problem).toBeUndefined();
    expect(out.now).toBe("2024-02-05T09:30");
  });

  it("chatReadsPrivate shows Only me events in full and marks the answer private; the default does not", async () => {
    const kv = { [`${ONLY_ME}/e/m1`]: saved({ title: "Therapy", notes: "Room 4" }) };
    const off = await run(harness({ kv }));
    expect(off.private).toBeUndefined();
    expect(JSON.stringify(off)).not.toContain("Therapy");
    for (const settings of [{ chatReadsPrivate: "true" }, { chatReadsPrivate: 1 }, { chatReadsPrivate: false }]) {
      expect((await run(harness({ kv, settings }))).private).toBeUndefined();
    }
    const on = await run(harness({ kv, settings: { chatReadsPrivate: true } }));
    expect(on.private).toBe(true);
    expect(on.events[0]).toMatchObject({ title: "Therapy", notes: "Room 4" });
  });

  it("readEvents says when a room hit the cap", async () => {
    const kv: Record<string, unknown> = {};
    for (let i = 0; i < ALL_CAP + 5; i++) kv[`${ONLY_ME}/e/m${String(i).padStart(4, "0")}`] = saved({ title: `E${i}` });
    const over = await run(harness({ kv }), { from: "2024-02-05", to: "2024-02-05", limit: 100 });
    expect(over.incomplete).toBe(true);
    const exact: Record<string, unknown> = {};
    for (let i = 0; i < ALL_CAP; i++) exact[`${ONLY_ME}/e/m${String(i).padStart(4, "0")}`] = saved();
    expect((await run(harness({ kv: exact }))).incomplete).toBeUndefined();
  });

  it("finds the one event of today among many that an import brought in, on an older host too", async () => {
    const kv: Record<string, unknown> = Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`${ONLY_ME}/e/ics-${String(i).padStart(4, "0")}`, saved({ title: `Old ${i}`, start: at(5, 10) - 400 * 86_400_000, end: at(5, 11) - 400 * 86_400_000 })]));
    kv[`${ONLY_ME}/e/zz-last`] = saved({ title: "Dentist" });
    for (const old of [false, true]) {
      const seen = await run(harness({ kv, settings: { chatReadsPrivate: true }, old }));
      expect(seen.events.map((e) => e.title)).toEqual(["Dentist"]);
    }
  });

  it("never throws: a refused read is one plain sentence", async () => {
    const h = harness();
    const failing = { ...(h.ctx as object), cap: async () => { throw new Error("secret path /Users/me/x"); } } as never;
    const out = await (await worker())["schedule.events.list.v1"]({} as never, failing);
    expect(out.events).toEqual([]);
    expect(out.problem).toBe("Could not read your schedule. Try again.");
    expect(JSON.stringify(out)).not.toContain("secret");
  });

  it("while Mini is locked the list comes back empty with one plain sentence, and no event or Only me title", async () => {
    const h = harness({ kv: { [`${ONLY_ME}/e/m1`]: saved({ title: "Therapy" }) }, settings: { chatReadsPrivate: true } });
    const locked = { ...(h.ctx as object), cap: async () => { throw Object.assign(new Error("Your data is locked. Unlock Mini to read or save it."), { code: "conflict", detail: { reason: "sealed_locked", lock: "idle" } }); } } as never;
    const out = await (await worker())["schedule.events.list.v1"]({} as never, locked);
    expect(out.events).toEqual([]);
    expect(out.problem).toBe("Mini is locked. Unlock it, then ask again.");
    expect(JSON.stringify(out)).not.toMatch(/Therapy|locked\. Unlock Mini to read/);
  });

  describe("who is coming", () => {
    const sam: Person = { id: "u2", name: "Sam" };
    const REPLIES = `${teamPrefix()}-replies`;
    const answer = (event: string, by: string, value: Partial<Reply>, writer = by) =>
      [`${REPLIES}/e/${replyId(event, dayKey(at(5, 10)), by)}`, { value: { answer: "yes", start: at(5, 10), of: at(5, 10), name: "Someone", ...value }, by: writer, seq: 2 }] as const;
    const shared = { [`${teamPrefix()}/e/t1`]: saved({ attendees: [sam, { id: "u3", name: "Kim" }] }) };

    it("adds the answers by name, never the notes, and only from an entry its own person wrote", async () => {
      const kv = {
        ...shared, [`${REPLIES}/meta`]: { seq: 2 },
        ...Object.fromEntries([answer("t1", "u2", { answer: "no", note: "At the dentist" }), answer("t1", "u3", {}, "u2")]),
        [`${ONLY_ME}/e/m1`]: saved({ title: "Therapy", start: at(5, 11), end: at(5, 12), attendees: [sam] }),
      };
      const out = await run(harness({ context: teamContext, kv, settings: { chatReadsPrivate: true } }));
      expect(out.events.map((e) => [e.title, e.answers])).toEqual([
        ["Standup", { coming: ["Rico"], maybe: [], cannot: ["Sam"], noAnswer: ["Kim"] }], ["Therapy", undefined],
      ]);
      expect(JSON.stringify(out)).not.toContain("dentist");
    });

    it("says nothing of answers without a copy of them, reads only those to the events it lists, and never more than one refresh does", async () => {
      expect((await run(harness({ context: teamContext, kv: shared }))).events[0]).not.toHaveProperty("answers");
      const h = harness({ context: teamContext, kv: { ...shared, [`${REPLIES}/meta`]: {}, ...Object.fromEntries([answer("t1", "u2", {}), answer("t10", "u2", {}), answer("other", "u2", {})]) } });
      expect((await run(h)).events[0]?.answers).toMatchObject({ coming: ["Rico", "Sam"] });
      expect(h.reads.filter((k) => k.startsWith(REPLIES))).toEqual([answer("t1", "u2", {})[0]]);
      const many = Object.fromEntries(Array.from({ length: READ_CAP + 1 }, (_, i) => answer("t1", `p${i}`, {})));
      const out = await run(harness({ context: teamContext, kv: { ...shared, [`${REPLIES}/meta`]: {}, ...many } }));
      expect(out.events).toHaveLength(1);
      expect(out.events[0]).not.toHaveProperty("answers");
    });

    it("an answer from before the time changed is no answer for the new time", async () => {
      const moved = { [`${teamPrefix()}/e/t1`]: saved({ start: at(5, 14), end: at(5, 15), attendees: [sam] }) };
      const out = await run(harness({ context: teamContext, kv: { ...moved, [`${REPLIES}/meta`]: {}, ...Object.fromEntries([answer("t1", "u2", {})]) } }));
      expect(out.events[0]?.answers).toEqual({ coming: ["Rico"], maybe: [], cannot: [], noAnswer: ["Sam"] });
    });
  });

  describe("which time suited", () => {
    const sam: Person = { id: "u2", name: "Sam" };
    const WHICH = `${teamPrefix()}-which-time`, QUESTION = "11111111-2222-3333-4444-555555555555";
    const suits = (by: string, suit: string, writer = by) => [`${WHICH}/e/a~${QUESTION}~${by}`, { value: { choices: { [at(5, 10)]: suit }, name: "Someone" }, by: writer, seq: 2 }] as const;
    const shared = { [`${teamPrefix()}/e/${QUESTION}`]: saved({ attendees: [sam, { id: "u3", name: "Kim" }, { id: "u4", name: "Lee" }] }), [`${WHICH}/meta`]: {} };

    it("agrees with the page: who said it works is coming, only from their own entry, and what they answer the event with is newer", async () => {
      const kv = { ...shared, ...Object.fromEntries([suits("u2", "yes"), suits("u3", "maybe"), suits("u4", "yes", "u2")]) };
      expect((await run(harness({ context: teamContext, kv }))).events[0]?.answers).toEqual({ coming: ["Rico", "Sam"], maybe: [], cannot: [], noAnswer: ["Kim", "Lee"] });
      const REPLIES = `${teamPrefix()}-replies`;
      const reply: Reply = { answer: "no", start: at(5, 10), of: at(5, 10), name: "Sam" };
      const both = { ...kv, [`${REPLIES}/meta`]: {}, [`${REPLIES}/e/${replyId(QUESTION, dayKey(at(5, 10)), "u2")}`]: { value: reply, by: "u2", seq: 1 } };
      expect((await run(harness({ context: teamContext, kv: both }))).events[0]?.answers).toEqual({ coming: ["Rico"], maybe: [], cannot: ["Sam"], noAnswer: ["Kim", "Lee"] });
    });

    it("says nothing of a question that is no event, and reads only the answers to the events it lists", async () => {
      const kv = { [`${teamPrefix()}/e/t1`]: saved(), [`${WHICH}/meta`]: {}, ...Object.fromEntries([suits("u2", "yes")]) };
      const h = harness({ context: teamContext, kv });
      const out = await run(h);
      expect(out.events).toHaveLength(1);
      expect(out.events[0]).not.toHaveProperty("answers");
      expect(h.reads.some((k) => k.startsWith(WHICH))).toBe(false);
    });
  });

  describe("who leads", () => {
    const TALK = `${teamPrefix()}-talk`, ORDER = "00000000-0000-0000-0000-000000000001";
    const sam: Person = { id: "u2", name: "Sam" }, kim: Person = { id: "u3", name: "Kim" };
    const series = { repeat: "daily" as const, attendees: [sam, kim] };
    const turns = (event: string, people: Person[] = [rico, sam, kim]) =>
      [`${TALK}/e/${turnsId(event)}`, { value: { name: "Rico", at: 0, orders: [{ key: ORDER, start: at(5, 10), of: at(5, 10), first: 0, people }] }, by: "u1", seq: 2 }] as const;
    const swapped = (from: Person, to: Person, a: number, b: number, by = from.id) =>
      [`${TALK}/e/${swapId("00000000-0000-0000-0000-000000000009", by)}`, { value: { turns: ORDER, a, b, from, to, name: from.name, at: 0 }, by, seq: 3 }] as const;
    const days = { from: "2024-02-05", to: "2024-02-08" };
    const shared = { [`${teamPrefix()}/e/t1`]: saved(series), [`${TALK}/meta`]: {} };
    const leads = async (kv: Record<string, unknown>, input: unknown = days) => (await run(harness({ context: teamContext, kv }), input)).events.map((e) => e.leads);

    it("names who leads each date, with the swaps, and only a swap its own person made", async () => {
      expect(await leads({ ...shared, ...Object.fromEntries([turns("t1")]) })).toEqual(["Rico", "Sam", "Kim", "Rico"]);
      expect(await leads({ ...shared, ...Object.fromEntries([turns("t1"), swapped(sam, kim, 1, 2)]) })).toEqual(["Rico", "Kim", "Sam", "Rico"]);
      expect(await leads({ ...shared, ...Object.fromEntries([turns("t1"), [swapped(sam, kim, 1, 2)[0], { ...swapped(sam, kim, 1, 2)[1], by: "u3" }]]) })).toEqual(["Rico", "Sam", "Kim", "Rico"]);
    });

    it("says nothing where nobody takes turns, of a date whose leader is not on it, or of bad data", async () => {
      expect(await leads(shared)).toEqual([undefined, undefined, undefined, undefined]);
      const h = harness({ context: teamContext, kv: { ...shared, [`${TALK}/e/p~a~u1`]: { value: { text: "Hiring" }, by: "u1", seq: 1 } } });
      expect((await run(h, days)).events[0]).not.toHaveProperty("leads");
      expect(h.reads.some((k) => k.startsWith(TALK))).toBe(false);
      expect(await leads({ ...shared, [turns("t1")[0]]: { value: { name: "Rico", at: 0, orders: "all" }, by: "u1", seq: 2 } })).toEqual([undefined, undefined, undefined, undefined]);
      expect(await leads({ ...shared, [turns("t1")[0]]: { tomb: true, by: "u1", seq: 2 } })).toEqual([undefined, undefined, undefined, undefined]);
    });

    it("never says it of an Only me event, not even one that is shown in full", async () => {
      const kv = { ...shared, ...Object.fromEntries([turns("t1"), turns("m1")]), [`${ONLY_ME}/e/m1`]: saved({ ...series, title: "Therapy", start: at(5, 11), end: at(5, 12) }) };
      const out = await run(harness({ context: teamContext, kv, settings: { chatReadsPrivate: true } }));
      expect(out.events.map((e) => [e.title, e.leads])).toEqual([["Standup", "Rico"], ["Therapy", undefined]]);
    });

    it("says nothing rather than the wrong name when there is more than one refresh reads", async () => {
      const links = Object.fromEntries(Array.from({ length: READ_CAP }, (_, i) => [`${TALK}/e/l~e${i}`, { value: { event: "t1", start: at(5, 10), of: at(5, 10) }, by: "u1", seq: 1 }]));
      expect(await leads({ ...shared, ...Object.fromEntries([turns("t1")]), ...links })).toEqual([undefined, undefined, undefined, undefined]);
      const many = Object.fromEntries(Array.from({ length: ALL_CAP + 1 }, (_, i) => [`${teamPrefix()}/e/x${i}`, saved({ start: at(20, 10), end: at(20, 11) })]));
      expect((await leads({ ...many, ...shared, ...Object.fromEntries([turns("t1")]) })).every((x) => x === undefined)).toBe(true);
    });
  });

  describe("when others are busy", () => {
    const BUSY = `${teamPrefix()}-busy`;
    const sam: Person = { id: "u2", name: "Sam" };
    const shares = (device: string, by: string, spans: [number, number][], writer = by) => [`${BUSY}/e/${device}~${by}`, { value: { to: at(28, 0), spans }, by: writer, seq: 2, at: at(5, 8) }] as const;
    const events = { [`${teamPrefix()}/e/t1`]: saved({ attendees: [sam] }) };
    const with_ = (...entries: ReturnType<typeof shares>[]) => ({ ...events, [`${BUSY}/meta`]: { seq: 2 }, ...Object.fromEntries(entries) });

    it("gives ids when asked, also of who no event names", async () => {
      const kv = with_(shares("laptop-1", "u2", [[at(5, 14), at(5, 15)]]), shares("laptop-2", "u7", [[at(5, 16), at(5, 17)]]));
      expect((await run(harness({ context: teamContext, kv }), { from: "2024-02-05", to: "2024-02-05", ids: true })).othersBusy).toEqual([
        { person: "Sam", id: "u2", start: "2024-02-05T14:00", end: "2024-02-05T15:00" }, { person: "", id: "u7", start: "2024-02-05T16:00", end: "2024-02-05T17:00" },
      ]);
    });

    it("adds a name and a time for each, in the days asked for, and no more", async () => {
      const kv = with_(shares("laptop-1", "u2", [[at(5, 14), at(5, 15)], [at(6, 9), at(6, 10)]]), shares("laptop-2", "u7", [[at(5, 14), at(5, 15)]]), shares("forged-1", "u2", [[at(5, 16), at(5, 17)]], "u7"));
      const out = await run(harness({ context: teamContext, kv }));
      // Someone no event names has no name here, and an entry is only its writer's.
      expect(out.othersBusy).toEqual([{ person: "Sam", start: "2024-02-05T14:00", end: "2024-02-05T15:00" }]);
      expect(out.events.map((e) => e.title)).toEqual(["Standup"]);
    });

    it("leaves out this person's own computers, tombstones and other workspaces, and says nothing when nobody shares", async () => {
      const kv = { ...with_(shares("my-own-1", "u1", [[at(5, 14), at(5, 15)]]), shares("my-other", "u1", [[at(5, 16), at(5, 17)]])),
        "schedule.busy.device.v1": "my-own-1", [`${BUSY}/e/gone-one~u2`]: { tomb: true, by: "u2", seq: 3 },
        [`${teamPrefix("other")}-busy/meta`]: {}, [`${teamPrefix("other")}-busy/e/laptop-1~u2`]: shares("laptop-1", "u2", [[at(5, 14), at(5, 15)]])[1] };
      const h = harness({ context: teamContext, kv });
      expect(await run(h)).not.toHaveProperty("othersBusy");
      expect(h.reads.some((k) => k.startsWith(teamPrefix("other")))).toBe(false);
      expect(await run(harness({ context: teamContext, kv: events }))).not.toHaveProperty("othersBusy");
    });
  });

  describe("a team whose schedule was never opened on this computer", () => {
    const opened = async (kv: Record<string, unknown>, context: object = teamContext) => { const out = await run(harness({ context, kv } as never)); return [out.unopened, /has not been opened on this computer/.test(out.text)]; };
    it("says that what the team shares is not known, also in words", async () => {
      expect(await opened({})).toEqual([true, true]);
      // Neither the person's own events nor another team's copy is one of this team.
      expect(await opened({ [`${ONLY_ME}/e/m1`]: saved({}), [`${ONLY_ME}/meta`]: {}, [`${teamPrefix("other")}/meta`]: {}, [`${teamPrefix("other")}/e/x`]: saved({}) })).toEqual([true, true]);
    });
    it("says nothing once there is a copy, an empty one too, and never in a personal workspace", async () => {
      for (const kv of [{ [`${teamPrefix()}/meta`]: { seq: 0 } }, { [`${teamPrefix()}-away/meta`]: { seq: 0 } }, { [`${teamPrefix()}/e/t1`]: saved({}) }]) expect(await opened(kv)).toEqual([undefined, false]);
      expect(await opened({}, { workspace: "local:home" })).toEqual([undefined, false]);
    });
  });

  describe("a copy that is days old", () => {
    const key = liveKey(collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" })), copy = { [`${teamPrefix()}/e/t1`]: saved({}) };
    const asOf = async (kv: Record<string, unknown>, context: object = teamContext) => { const out = await run(harness({ context, kv } as never)); return [out.asOf, /What the team shares is from (.*?),/.exec(out.text)?.[1]]; };
    it("says from when it is, also in words, once that was a day ago or more", async () => {
      expect(await asOf({ ...copy, [key]: at(2, 17, 5) })).toEqual(["2024-02-02T17:05", "Fri 2 Feb"]);
      expect(await asOf({ ...copy, [key]: at(4, 18) })).toEqual([undefined, undefined]);
    });
    it("says nothing when it is not known, cannot be a time, or nothing of the team is here", async () => {
      for (const kv of [copy, { ...copy, [key]: "yesterday" }, { ...copy, [key]: at(9, 8) }]) expect(await asOf(kv)).toEqual([undefined, undefined]);
      expect(await asOf({ [key]: at(2, 17) })).toEqual([undefined, undefined]);
      expect(await asOf({ [key]: at(2, 17) }, { workspace: "local:home" })).toEqual([undefined, undefined]);
    });
  });

  describe("who is away", () => {
    const AWAY = `${teamPrefix()}-away`, sam: Person = { id: "u2", name: "Sam" }, kim: Person = { id: "u3", name: "Kim" };
    const says = (key: string, by: string, from: string, to: string, o: Record<string, unknown> = {}, writer = by) => [`${AWAY}/e/${key}~${by}`, { value: { from, to, name: "Someone", words: "At the clinic", ...o }, by: writer, seq: 2 }] as const;
    const events = { [`${teamPrefix()}/e/t1`]: saved({ attendees: [sam, kim] }) };
    const with_ = (...entries: ReturnType<typeof says>[]) => ({ ...events, [`${AWAY}/meta`]: { seq: 2 }, ...Object.fromEntries(entries) });
    const days = { from: "2024-02-05", to: "2024-02-08" };

    it("names who is away in the days asked for and who covers, and never the words", async () => {
      const kv = with_(says("k1", "u2", "2024-02-08", "2024-02-20", { cover: kim }), says("k2", "u3", "2024-02-09", "2024-02-09"), says("k3", "u3", "2024-02-01", "2024-02-05", { cover: { id: "name:max", name: "Max" } }));
      const out = await run(harness({ context: teamContext, kv }), days);
      // Whoever no event names has no name here, also as the one who covers.
      expect(out.away).toEqual([{ person: "Kim", from: "2024-02-01", to: "2024-02-05" }, { person: "Sam", from: "2024-02-08", to: "2024-02-20" }]);
      expect(JSON.stringify(out)).not.toMatch(/clinic|Max|Someone/);
      expect((await run(harness({ context: teamContext, kv: with_(says("k1", "u2", "2024-02-08", "2024-02-08", { cover: kim })) }), days)).away).toEqual([{ person: "Sam", from: "2024-02-08", to: "2024-02-08", cover: "Kim" }]);
    });

    it("leaves out who no event names, what is under another person's id, what was deleted and what is malformed", async () => {
      const kv = with_(says("k1", "u9", "2024-02-05", "2024-02-06"), says("k2", "u2", "2024-02-05", "2024-02-06", {}, "u3"), says("k3", "u2", "2024-02-06", "2024-02-05"), [`${AWAY}/e/k4~u2`, { tomb: true, by: "u2", seq: 3 }] as never);
      expect(await run(harness({ context: teamContext, kv }), days)).not.toHaveProperty("away");
      expect(await run(harness({ context: teamContext, kv: events }), days)).not.toHaveProperty("away");
    });

    it("tells it before anything was planned, by the name they gave with it, as no event can name them yet", async () => {
      const { [`${teamPrefix()}/e/t1`]: _event, ...room } = with_(says("k1", "u2", "2024-02-06", "2024-02-07", { name: "Sam", cover: { id: "u3", name: "Kim" } }), says("k2", "u3", "2024-02-08", "2024-02-08", { name: "  " }), says("k3", "u4", "2024-02-08", "2024-02-08", { name: "Asha" }, "u2"));
      const out = await run(harness({ context: teamContext, kv: room }), days);
      // Who covers is a name somebody else wrote: that still waits for an event to name them.
      expect(out).toMatchObject({ events: [], away: [{ person: "Sam", from: "2024-02-06", to: "2024-02-07" }] });
      expect(out.away?.[0]).not.toHaveProperty("cover");
      expect(out.untrusted).toBeTruthy();
      expect(JSON.stringify(out)).not.toMatch(/clinic|Kim|Asha/);
      // An empty copy of the schedule is the same, and so are Only me events, which name nobody here.
      expect((await run(harness({ context: teamContext, kv: { ...room, [`${teamPrefix()}/meta`]: { seq: 0 }, [`${ONLY_ME}/e/p1`]: saved({}) } }), days)).away).toEqual(out.away);
      expect(await run(harness({ context: { workspace: "local:home" }, kv: room }), days)).not.toHaveProperty("away");
    });

    it("gives ids when asked, also of who no event names, for an app that knows the team", async () => {
      const kv = with_(says("k1", "u9", "2024-02-05", "2024-02-06", { cover: { id: "u8", name: "Max" } }), says("k2", "u2", "2024-02-07", "2024-02-07", { cover: kim }), says("k3", "u3", "2024-02-08", "2024-02-08", { cover: { id: "u3", name: "Kim" } }));
      const out = await run(harness({ context: teamContext, kv }), { ...days, ids: true });
      // Nobody is called what only their own entry says: the asker finds the name by the id.
      expect(out.away).toEqual([
        { person: "", id: "u9", from: "2024-02-05", to: "2024-02-06", coverId: "u8" }, { person: "Sam", id: "u2", from: "2024-02-07", to: "2024-02-07", cover: "Kim", coverId: "u3" },
        { person: "Kim", id: "u3", from: "2024-02-08", to: "2024-02-08" },
      ]);
      expect(JSON.stringify(out)).not.toMatch(/clinic|Max|Someone/);
      // Not unless it is asked for, and by nothing but true.
      for (const ids of [undefined, false, "true", 1]) expect(JSON.stringify((await run(harness({ context: teamContext, kv }), { ...days, ids })).away)).not.toMatch(/"id"|"coverId"|"person":""/);
    });

    it("says which are the person's own, and does not read another workspace", async () => {
      const kv = { [ME_KEY]: ["u1"], ...with_(says("k1", "u1", "2024-02-06", "2024-02-06")), [`${teamPrefix("other")}-away/meta`]: {}, [`${teamPrefix("other")}-away/e/k1~u2`]: says("k1", "u2", "2024-02-05", "2024-02-06")[1] };
      const h = harness({ context: teamContext, kv });
      expect((await run(h, days)).away).toEqual([{ person: "Rico", from: "2024-02-06", to: "2024-02-06", yours: true }]);
      expect(h.reads.some((k) => k.startsWith(teamPrefix("other")))).toBe(false);
    });
  });

  it("says when the team keeps its time free of meetings, without the words, from the room of this workspace alone", async () => {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone, time = { id: "t", days: [2, 4], from: 540, to: 720, zone, words: "Deep work" };
    const room = (prefix: string, value: unknown, o: object = {}) => ({ [`${prefix}-kept/meta`]: { seq: 2 }, [`${prefix}-kept/e/team`]: { value, by: "u2", seq: 2, ...o } });
    const events = { [`${teamPrefix()}/e/t1`]: saved({}) }, days = { from: "2024-02-05", to: "2024-02-08" }, value = { times: [time], name: "Sam" };
    const out = await run(harness({ context: teamContext, kv: { ...events, ...room(teamPrefix(), value) } }), days);
    expect(out.keptFree).toEqual([{ start: "2024-02-06T09:00", end: "2024-02-06T12:00" }, { start: "2024-02-08T09:00", end: "2024-02-08T12:00" }]);
    expect(JSON.stringify(out)).not.toContain("Deep work");
    // Also while nothing was ever planned: this device then holds no copy of the schedule itself.
    expect((await run(harness({ context: teamContext, kv: room(teamPrefix(), value) }), days)).keptFree).toHaveLength(2);
    for (const kv of [events, { ...events, ...room(teamPrefix("other"), value) }, { ...events, ...room(teamPrefix(), { times: "x" }) }, { ...events, ...room(teamPrefix(), value, { tomb: true }) }])
      expect(await run(harness({ context: teamContext, kv }), days)).not.toHaveProperty("keptFree");
  });
});
