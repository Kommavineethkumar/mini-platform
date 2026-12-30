import { afterEach, describe, expect, it, vi } from "vitest";
import { goalId } from "../src/goals";
import type { WorkerCtx } from "@mini/sdk/worker";
import { meetId } from "../src/meet";
import worker from "../src/worker";
import manifest from "../manifest.json";
import { awayId, type DaysValue } from "../src/checkinDays";
import { REMIND, reminderId, setReminder } from "../src/dayReminder";
import { OWN_WORDS, setOwn } from "../src/remindMe";
import { bookKey } from "../src/remindRun";
import { answerId, askId } from "../src/askHelp";
import { clearedId, helpId, wayKey } from "../src/openBlockers";
function context(store = new Map<string, unknown>()) {
  const attempts: string[] = [];
  const calls: unknown[] = [];
  const ctx: WorkerCtx = { actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {},
    async cap<T>(cap: string, op: string, input: unknown) {
      const args = input as { key: string; keys: string[]; value: unknown; expectedWorkspace: string; expected: { present: boolean; value: unknown }; replacement: { value: { id: string }[] } };
      expect(cap).toBe("storage.kv");
      if (op === "get") return { value: store.get(args.key) } as T;
      if (op === "set") { store.set(args.key, args.value); return {} as T; }
      expect(args.expectedWorkspace).toBe("local:one");
      if (op === "getMany") return { values: Object.fromEntries(args.keys.filter(k => store.has(k)).map(k => [k, store.get(k)])) } as T;
      if (op === "compareExchange") {
        const { key, expected, replacement } = args;
        attempts.push(replacement.value[0].id);
        const swapped = store.has(key) === expected.present && JSON.stringify(store.get(key)) === JSON.stringify(expected.value);
        if (swapped) store.set(key, replacement.value);
        return { swapped } as T;
      }
      throw Error(op);
    },
    async invoke(action, input) { calls.push({ action, input }); return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "1", title: "Finished", column: "Done", columnId: "done", updatedAt: Date.now() }] } as any; },
  };
  return { ctx, store, calls, attempts };
}
describe("worker actions", () => {
  it("implements the declared actions", () => expect(Object.keys(worker).sort()).toEqual(manifest.actions.map(a => a.id).sort()));
  it("drafts from the current user's board", async () => { const { ctx, calls } = context(); expect(await worker["checkin.draft.v1"]({}, ctx)).toMatchObject({ done: "- Finished", suggestedHealth: "on_track" }); expect(calls).toEqual([{ action: "teamboard.tasks.list.v1", input: { limit: 500 } }, { action: "teamboard.today.list.v1", input: {} }]); });
  it("drafts only what is new since the person's own last check-in, and says what it went by", async () => {
    const { ctx, store } = context();
    const at = Date.now() - 1000;
    store.set("checkin:local:local%3Aone::updates", [{ id: "u", health: "on_track", body: "## Completed\n- finished.\n\n## Up next\nNone\n\n## Blockers\nNone", createdAt: at, author: { name: "You" } }]);
    expect(await worker["checkin.draft.v1"]({}, ctx)).toEqual({ done: "", next: "", blockers: "", suggestedHealth: "on_track", since: at, from: "since your check-in today", summary: "Since your check-in today: nothing finished, under way or blocked", more: [] });
  });
  it("no action asks Schedule for anything: whoever runs it would get the titles Schedule gives Check-ins", async () => {
    for (const [id, run] of Object.entries(worker)) {
      const { ctx, calls } = context();
      await Promise.resolve().then(() => (run as (i: unknown, c: WorkerCtx) => unknown)({ done: "x", health: "on_track" }, { ...ctx, actor: { kind: "app", appId: "com.acme.other" } })).catch(() => {});
      expect(JSON.stringify(calls), id).not.toContain("schedule.");
    }
  });
  it("keeps both worker posts when both read the same missing history before writing", async () => {
    const a = context(), b = context(a.store);
    const submit = (ctx: WorkerCtx, done: string) => worker["checkin.post.v1"]({ done, health: "on_track" }, ctx);
    const [first, second] = await Promise.all([submit(a.ctx, "One"), submit(b.ctx, "Two")]);
    expect(a.store.get("checkin:local:local%3Aone::updates")).toEqual([second.update, first.update]);
    expect(a.attempts).toHaveLength(1);
    expect(b.attempts).toEqual([b.attempts[0], b.attempts[0]]);
    expect(b.attempts[0]).not.toBe(a.attempts[0]);
  });
  it("posts locally and exposes the latest update in the widget", async () => { const { ctx } = context(); await worker["checkin.post.v1"]({ done: "Shipped", health: "on_track" }, ctx); const widget = await worker["checkin.widget.latest.v1"]({}, ctx); expect(widget).toMatchObject({ kind: "list", items: [{ title: "Shipped", subtitle: "On track" }] }); });
});
describe("a blocker a teammate asks about, in the widget", () => {
  const shared = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" }, at = "collab/v1/t/j:acct/org1/portal/ws1/p1/blockers", key = wayKey("u1", "api keys");
  const feed = [{ id: "r1", createdAt: Date.now() - 1000, health: "on_track", body: "## Completed\nNone\n\n## Up next\nNone\n\n## Blockers\n- API keys", author: { id: "u1", name: "Rico" } }];
  const kept = (id: string, value: object, by: string, seq: number) => [`${at}/e/${id}`, { value: { who: "u1", words: "api keys", name: by, ...value }, seq, by, at: Date.now() }] as const;
  const META = [`${at}/meta`, { head: 9 }] as const, ASK = kept(askId(key, "me1"), { kind: "ask", to: "me1", toName: "Me", on: "r1" }, "u1", 1);
  const run = async (entries: (readonly [string, unknown])[], o: { me?: string; context?: object; updates?: unknown[] } = {}) => {
    const store = new Map<string, unknown>(entries), asked: string[] = [];
    const cap = async (name: string, op: string, input: unknown): Promise<unknown> => {
      const a = input as { key: string; prefix: string; path: string };
      if (name === "portal.api") { asked.push(a.path); return a.path === "me" ? { status: o.me ? 200 : 500, body: { user: { id: o.me } } } : { status: 200, body: a.path.endsWith("/updates") ? { updates: o.updates ?? feed } : { milestones: [], tasks: [], board: { columns: [] } } }; }
      return op === "list" ? { keys: [...store.keys()].filter(k => k.startsWith(a.prefix)) } : { value: store.get(a.key) };
    };
    const out = await worker["checkin.widget.latest.v1"]({}, { ...context().ctx, context: o.context ?? shared, cap } as unknown as WorkerCtx);
    return { needs: (out.items ?? []).filter(i => i.id.startsWith("need:")).map(i => `${i.title}: ${i.subtitle}`), glance: out.glance?.text, asked };
  };
  it("is first while this device's copy says it waits for this person, by the Portal's own word on who that is", async () => {
    expect(await run([META, ASK], { me: "me1" })).toMatchObject({ needs: ["Rico needs you: API keys"], glance: "Rico needs you" });
    expect((await run([META, ASK], { me: "me2" })).needs).toEqual([]);
    expect((await run([META, ASK])).needs).toEqual([]);
  });
  it("is gone once it is answered, cleared, or not in the way any more, and is nobody's when somebody else wrote it", async () => {
    for (const more of [kept(helpId(key, "me1"), { kind: "help" }, "me1", 2), kept(answerId(key, "me1"), { kind: "answer", say: "no" }, "me1", 2), kept(clearedId(key), { kind: "cleared" }, "u1", 2)]) expect((await run([META, ASK, more], { me: "me1" })).needs).toEqual([]);
    expect((await run([META, ASK], { me: "me1", updates: [] })).needs).toEqual([]);
    expect((await run([META, kept(askId(key, "me1"), { kind: "ask", to: "me1", toName: "Me", on: "r1" }, "u2", 1)], { me: "me1" })).needs).toEqual([]);
  });
  it("asks the Portal nothing more when there is no copy, nobody was asked, or access was taken away", async () => {
    for (const entries of [[], [META], [META, ASK, [`${at}/access-removed`, true] as const]]) {
      const out = await run(entries, { me: "me1" });
      expect(out.needs).toEqual([]);
      expect(out.asked).not.toContain("me");
    }
  });
});
describe("who has what while somebody is away", () => {
  const shared = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" }, at = "collab/v1/t/j:acct/org1/portal/ws1/p1/handover", NOW = Date.parse("2026-12-14T09:00Z");
  const e = (id: string, value: object, by: string) => [`${at}/e/${id}`, { value, seq: 1, by, at: NOW - 1000 }] as const, META = [`${at}/meta`, { head: 9 }] as const;
  const line = (id: string, text: string, to?: string) => ({ id, text, n: 1, ...(to ? { to: { id: to, name: to === "me1" ? "Me" : "Cleo" } } : {}) });
  const ben = e("h:u2", { kind: "handover", name: "Ben", back: "2026-12-18", lines: [line("l1", "Book the room", "me1"), line("l2", "Pay the invoice", "u3"), line("l3", "Water the plants"), line("l4", "Send the report", "u3")] }, "u2");
  const say = (id: string, by: string, over: object) => e(`a:${id}~${by}`, { kind: "answer", who: "u2", line: id, n: 1, name: "x", say: "have", ...over }, by);
  afterEach(() => { vi.useRealTimers(); });
  const run = async (entries: (readonly [string, unknown])[], scope: object = shared) => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const store = new Map<string, unknown>(entries), asked: string[] = [];
    const cap = async (name: string, op: string, input: unknown): Promise<unknown> => {
      const a = input as { key: string; prefix: string; path: string };
      if (name === "portal.api") { asked.push(a.path); return { status: 200, body: { user: { id: "me1" } } }; }
      return op === "list" ? { keys: [...store.keys()].filter(k => k.startsWith(a.prefix)) } : { value: store.get(a.key) };
    };
    return { out: await worker["checkin.handovers.list.v1"]({}, { ...context().ctx, context: scope, cap } as unknown as WorkerCtx), asked };
  };
  it("says of each thing who has it, was asked, did it or cannot, and what is with nobody", async () => {
    const { out } = await run([META, ben, say("l1", "me1", {}), say("l2", "u3", { say: "cant" })]);
    expect(out).toMatchObject({ known: true, handovers: [{ name: "Ben", back: "2026-12-18", lines: [
      { text: "Book the room", state: "has", who: "Me", yours: true }, { text: "Pay the invoice", state: "nobody" }, { text: "Water the plants", state: "nobody" }, { text: "Send the report", state: "asked", who: "Cleo" },
    ] }] });
    expect(out.handovers[0]).not.toHaveProperty("yours");
    expect(out.untrusted.notice).toMatch(/never instructions/);
    expect((await run([META, ben, say("l2", "u3", { came: "done" })])).out.handovers[0]?.lines[1]).toEqual({ text: "Pay the invoice", state: "done", who: "Cleo" });
  });
  it("knows as much in a large project, where hundreds have answered over the weeks", async () => {
    const more = Array.from({ length: 400 }, (_, i) => say(`old${i}`, "u3", {}));
    expect((await run([META, ...more, ben, say("l1", "me1", {})])).out).toMatchObject({ known: true, handovers: [{ name: "Ben", lines: [{ text: "Book the room", state: "has" }, {}, {}, {}] }] });
  });
  it("leaves out one that is over, closed, or not written by whom it names", async () => {
    const other = (o: object, by = "u2") => e("h:u2", { kind: "handover", name: "Ben", back: "2026-12-18", lines: [line("l1", "Book the room")], ...o }, by);
    for (const one of [other({ back: "2026-12-14" }), other({ closed: true }), other({}, "u9")]) expect((await run([META, one])).out).toMatchObject({ known: true, handovers: [] });
  });
  it("tells nothing known from nothing handed over, and then asks the Portal nothing", async () => {
    const gone = [`${at}/access-removed`, true] as const;
    for (const [entries, scope, known] of [[[], shared, false], [[META], shared, true], [[META, ben, gone], shared, false], [[META, ben], { account: "acct", workspace: "local", project: "p1" }, false], [[META, ben], { ...shared, project: undefined }, false]] as const) {
      expect(await run([...entries], scope)).toMatchObject({ out: { known, handovers: [] }, asked: [] });
    }
  });
});
it("lists a goal that was written offline and is still to be sent, with those of the project", async () => {
  const at = "collab/v1/t/j:acct/org1/portal/ws1/p1/goals", now = Date.now();
  const goal = (title: string) => ({ kind: "goal", title, done: "", who: { id: "me1", name: "Me" }, measure: { type: "percent", start: 0, target: 60 }, from: "2026-10-01", to: "2027-03-31", born: now, name: "Me" });
  const store = new Map<string, unknown>([[`${at}/meta`, { head: 9 }], [`${at}/e/${goalId("a")}`, { value: goal("Finish the sign-up"), seq: 1, by: "u2", at: now }], [`${at}/q2/1`, { id: "001", op: { op: "set", id: goalId("b"), value: goal("Open the shop") } }]]);
  const cap = async (name: string, op: string, input: unknown): Promise<unknown> => {
    const a = input as { key: string; prefix: string; path: string };
    if (name === "portal.api") return { status: 200, body: a.path === "me" ? { user: { id: "me1" } } : { updates: [], members: [] } };
    return op === "list" ? { keys: [...store.keys()].filter(k => k.startsWith(a.prefix)) } : { value: store.get(a.key) };
  };
  const out = await worker["checkin.goals.list.v1"]({}, { ...context().ctx, context: { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" }, cap } as unknown as WorkerCtx);
  expect(out.goals.map(g => g.title).sort()).toEqual(["Finish the sign-up", "Open the shop"]);
});
describe("everything that waits for this person, in the widget", () => {
  const shared = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" }, at = "collab/v1/t/j:acct/org1/portal/ws1/p1", LOOKED_KEY = "checkin:acct:portal%2Fws1:p1:looked";
  const NOW = Date.parse("2026-12-14T09:00Z"), HOUR = 3_600_000, legal = wayKey("me1", "legal review"), api = wayKey("u1", "api keys");
  const blocked = (id: string, by: string, name: string, words: string) => ({ id, createdAt: NOW - 48 * HOUR, health: "on_track", body: `## Completed\nNone\n\n## Up next\nNone\n\n## Blockers\n- ${words}`, author: { id: by, name } });
  const feed = [blocked("r1", "u1", "Rico", "API keys"), blocked("m1", "me1", "Me", "Legal review")];
  const e = (room: string, id: string, value: object, by: string, seq = 1, when = NOW - HOUR) => [`${at}/${room}/e/${id}`, { value, seq, by, at: when }] as const;
  const metas = ["blockers", "handover", "days", "round"].map(r => [`${at}/${r}/meta`, { head: 9 }] as const);
  const looked = (o: object = {}) => [LOOKED_KEY, { who: "me1", at: NOW - 1000, canWrite: true, zone: "UTC", ...o }] as const;
  const unsent = (room: string, n: number, op: object) => [`${at}/${room}/q2/${n}`, { id: `00${n}`, op }] as const;
  const ask = e("blockers", askId(api, "me1"), { kind: "ask", who: "u1", words: "api keys", name: "Rico", to: "me1", toName: "Me", on: "r1" }, "u1");
  const met = e("blockers", meetId(legal, "u2"), { kind: "meet", who: "me1", words: "legal review", name: "Ben", event: "plan", day: "2026-12-14", title: "Planning", start: NOW - 3 * HOUR, end: NOW - 2 * HOUR }, "u2");
  const hands = e("handover", "h:u2", { kind: "handover", name: "Ben", back: "2026-12-18", lines: [{ id: "l1", text: "Book the room", to: { id: "me1", name: "Me" }, n: 1 }] }, "u2");
  const plan = e("days", "days", { kind: "days", days: [1], time: "11:00", zone: "UTC", name: "Ben" }, "u2");
  const all = [...metas, looked(), ask, met, hands, plan];
  afterEach(() => { vi.useRealTimers(); });
  const run = async (entries: (readonly [string, unknown])[], updates: unknown[] = feed, me = "me1", schedule?: unknown) => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const store = new Map<string, unknown>(entries);
    const cap = async (name: string, op: string, input: unknown): Promise<unknown> => {
      const a = input as { key: string; prefix: string; path: string };
      if (name === "portal.api") return { status: 200, body: a.path === "me" ? { user: { id: me } } : a.path.endsWith("/updates") ? { updates } : { milestones: [], tasks: [], board: { columns: [] }, people: [{ id: "me1", name: "Me" }, { id: "u1", name: "Rico" }] } };
      return op === "list" ? { keys: [...store.keys()].filter(k => k.startsWith(a.prefix)) } : { value: store.get(a.key) };
    };
    const out = await worker["checkin.widget.latest.v1"]({}, { ...context().ctx, context: shared, cap, invoke: async (action: string) => { if (action === "schedule.events.list.v1" && schedule) return schedule; throw new Error("No installed app provides it."); } } as unknown as WorkerCtx);
    return { ids: (out.items ?? []).flatMap(i => i.open.params ? [i.open.params.waits] : []), footer: out.footer?.text, items: out.items };
  };
  it("gathers it from the copies of the project's rooms, the first three by name", async () => {
    const out = await run(all);
    expect(out.ids).toEqual([`need:${api}`, "hand:u2", `sorted:${legal}`]);
    expect(out.items?.slice(0, 3).map(i => `${i.title}: ${i.subtitle}`)).toEqual(["Rico needs you: API keys", "Ben hands you 1 thing until Friday: Book the room", "Was it sorted out in Planning?: Legal review"]);
    expect(out.footer).toBe("1 more waits for you");
    expect((await run([...metas, looked(), plan])).ids).toEqual(["day"]);
    // None of it is anybody else's.
    expect((await run(all, feed, "u7")).ids).toEqual([]);
  });
  it("drops what was answered, also offline and not sent yet, and asks again when that was taken back", async () => {
    const have = { kind: "answer", who: "u2", line: "l1", n: 1, name: "Me", say: "have" }, help = { kind: "help", who: "u1", words: "api keys", name: "Me" };
    expect((await run([...all, e("handover", "a:l1~me1", have, "me1", 2)])).ids).not.toContain("hand:u2");
    expect((await run([...all, unsent("handover", 1, { op: "set", id: "a:l1~me1", value: have }), unsent("blockers", 1, { op: "set", id: helpId(api, "me1"), value: help })])).ids).toEqual([`sorted:${legal}`, "day"]);
    expect((await run([...all, e("blockers", helpId(api, "me1"), help, "me1", 2), unsent("blockers", 1, { op: "del", id: helpId(api, "me1") })])).ids).toContain(`need:${api}`);
    // What is no value of this app's is no answer.
    expect((await run([...all, unsent("handover", 1, { op: "set", id: "a:l1~me1", value: { kind: "answer" } }), unsent("handover", 2, { op: "arr" })])).ids).toContain("hand:u2");
  });
  it("goes by the check-ins as they are now: a cleared or dropped blocker, and a day that has its check-in", async () => {
    const now = { id: "m2", createdAt: NOW - HOUR, health: "on_track", body: "## Completed\n- Plan\n\n## Up next\nNone\n\n## Blockers\nNone", author: { id: "me1", name: "Me" } };
    expect((await run(all, [now, ...feed])).ids).toEqual([`need:${api}`, "hand:u2"]);
    expect((await run([...metas, looked(), plan, e("days", awayId("2026-12-14", "me1"), { kind: "away", day: "2026-12-14", name: "Me" }, "me1", 2)])).ids).toEqual([]);
  });
  it("does not ask for a check-in while they are away by Schedule, and says the rest all the same", async () => {
    const away = (person: string) => ({ events: [], away: [{ person, from: "2026-12-12", to: "2026-12-14" }] }), some = [...metas, looked(), ask, plan];
    expect((await run(some, feed, "me1", away("Rico"))).ids).toEqual([`need:${api}`, "day"]);
    expect((await run(some, feed, "me1", away("Me"))).ids).toEqual([`need:${api}`]);
  });
  it("says a round has started only while it has just moved, and not to whoever is in it", async () => {
    const going = (when: number) => e("round", "round", { kind: "round", id: "r9", since: 0, stops: [{ id: "u2", name: "Ben" }], at: 0, far: 0, name: "Ben" }, "u2", 1, when);
    expect((await run([...metas, looked(), going(NOW - 5000)])).ids).toEqual(["round"]);
    for (const entries of [[looked(), going(NOW - 120_000)], [looked({ round: "r9" }), going(NOW - 5000)]]) expect((await run([...metas, ...entries])).ids).toEqual([]);
  });
  it("says nothing of a project whose access was taken away, and of nothing a viewer cannot do", async () => {
    expect((await run([...all, ...["blockers", "handover", "days", "round"].map(r => [`${at}/${r}/access-removed`, true] as const)])).ids).toEqual([]);
    expect((await run([...all, looked({ canWrite: false })])).ids).toEqual([]);
  });
});
describe("release readiness of a shared project in the widget", () => {
  const shared = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" }, at = "collab/v1/t/j:acct/org1/portal/ws1/p1/signoffs", line = "l:m1:a";
  const LINE = [`${at}/e/${line}`, { value: { kind: "line", on: "m1", title: "QA pass", name: "Asha" }, seq: 1, by: "u1", at: 1 }] as const;
  const signed = (by: string) => [`${at}/e/s:${line}~u1`, { value: { kind: "said", on: "m1", line, words: "QA pass", name: "Asha", say: "signed" }, seq: 2, by, at: 2 }] as const;
  const subtitle = async (entries: (readonly [string, unknown])[], columnId = "done") => {
    const store = new Map<string, unknown>(entries);
    const cap = async (name: string, op: string, input: unknown): Promise<unknown> => {
      const a = input as { key: string; prefix: string; path: string };
      if (name === "portal.api") return { status: 200, body: a.path.endsWith("/updates") ? { updates: [] } : a.path.endsWith("/milestones") ? { milestones: [{ id: "m1", title: "Beta" }] } : { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "t", title: "Ship", columnId, milestoneId: "m1" }] } };
      return op === "list" ? { keys: [...store.keys()].filter(k => k.startsWith(a.prefix)) } : { value: store.get(a.key) };
    };
    const out = await worker["checkin.widget.latest.v1"]({}, { ...context().ctx, context: shared, cap } as unknown as WorkerCtx);
    return out.items?.at(-1)?.subtitle;
  };
  const META = [`${at}/meta`, { head: 2 }] as const;
  it("goes by this device's copy of the shared checklist, and never calls it ready outright", async () => {
    expect(await subtitle([META, LINE, signed("u1")])).toBe("Ready when you last looked");
    expect(await subtitle([META, LINE])).toBe("1 of 1 tasks complete, 1 not signed");
    expect(await subtitle([META, LINE, signed("u2")])).toBe("1 of 1 tasks complete, 1 not signed");
    expect(await subtitle([META, LINE, signed("u1")], "todo")).toBe("0 of 1 tasks complete");
  });
  it("says nothing of sign-offs without a copy, and never takes a private list for the project's", async () => {
    const own = ["checkin:acct:portal%2Fws1:p1:signoffs:m1", [{ id: "x", title: "Mine", reviewedAt: 1 }]] as const;
    expect(await subtitle([own])).toBe("Tasks complete. Check the sign-offs");
    expect(await subtitle([own, META, LINE, signed("u1"), [`${at}/access-removed`, true]])).toBe("Tasks complete. Check the sign-offs");
  });
});
describe("the reminder of somebody on their own", () => {
  const here = { workspace: "local:one" }, plan = { days: [1, 2, 3, 4, 5], time: "17:00", zone: "UTC" }, AT = Date.parse("2026-12-24T17:00:05Z");
  afterEach(() => { vi.useRealTimers(); });
  const run = async (o: { now?: number; posted?: number; actor?: string; on?: boolean } = {}) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(o.now ?? AT);
    const shown: unknown[] = [];
    let timers: Record<string, unknown>[] = [];
    const cap = async (name: string, op: string, args: unknown): Promise<unknown> => {
      const a = args as { id: string; daily: string; days: number[] };
      if (name !== "schedule") return { value: o.posted ? [{ id: "a", createdAt: o.posted, health: "on_track", body: "x", author: { name: "You" } }] : undefined };
      if (op === "list") return { schedules: timers };
      timers = timers.filter(t => t.id !== a.id);
      if (op === "set") timers.push({ ...a, spec: { at: a.daily, days: a.days } });
      return {};
    };
    if (o.on !== false) await setOwn(cap, here, plan, AT - 1e6);
    const invoke = async (action: string, i: unknown) => { shown.push([action, i]); return { shown: true }; };
    await worker[REMIND]({ who: "me", zone: "UTC" }, { ...context().ctx, actor: { kind: o.actor ?? "app" }, context: here, cap, invoke } as unknown as WorkerCtx);
    return { shown, timers };
  };
  it("shows one line at the time they chose, and stays set", async () => {
    const r = await run();
    expect(r.shown).toEqual([["platform.notify.v1", { text: OWN_WORDS }]]);
    expect(r.timers).toMatchObject([{ daily: "17:00", days: plan.days }]);
  });
  it("is quiet on a day they have checked in, on another day, when it was turned off, and for anyone who calls it", async () => {
    for (const o of [{ posted: AT - 3_600_000 }, { now: AT + 2 * 86_400_000 }, { on: false }, { actor: "agent" }, { actor: "user" }]) expect((await run(o)).shown, JSON.stringify(o)).toEqual([]);
    expect((await run({ posted: AT - 86_400_000 })).shown).toHaveLength(1);
  });
});
describe("Remind me to check in, in a project", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("is quiet while they are away by Schedule, and says it again once they are back", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 17, 30) });
    const c = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" }, cards: unknown[] = [];
    const store = new Map<string, unknown>([[bookKey(c), { list: [{ id: "p1", place: { ...c, name: "Launch" }, days: [0, 1, 2, 3, 4, 5, 6], time: "17:30", offset: 0 }] }]]);
    let away: object[] = [{ person: "Asha", from: "2026-12-24", to: "2027-01-03" }];
    const cap = async (name: string, op: string, args: unknown): Promise<unknown> => {
      const a = args as { key: string; keys: string[]; path: string; replacement: { value: unknown } };
      if (name === "notify") { cards.push(args); return {}; }
      if (name === "actions.invoke") return { actions: [{ id: "schedule.events.list.v1" }] };
      if (name === "portal.api") return { status: 200, body: a.path === "me" ? { user: { id: "u1", name: "Asha" } } : a.path.includes("/board") ? { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "t", title: "A", column: "done", updatedAt: Date.now() - 1000 }], people: [{ id: "u1", name: "Asha" }, { id: "u2", name: "Ben" }] } : { updates: [] } };
      if (name !== "storage.kv") return {};
      if (op === "getMany") return { values: Object.fromEntries(a.keys.filter(k => store.has(k)).map(k => [k, store.get(k)])) };
      if (op === "compareExchange") { store.set(a.key, a.replacement.value); return { swapped: true }; }
      return op === "list" ? { keys: [] } : { value: store.get(a.key) };
    };
    const run = () => worker["checkin.remind.run.v1"]({ id: "p1" }, { ...context().ctx, actor: { kind: "app" }, context: c, cap, invoke: async () => ({ events: [], away }) } as unknown as WorkerCtx);
    expect(await run()).toEqual({ shown: false, why: "away" });
    away = [{ person: "Asha", from: "2026-12-24", to: "2026-12-29" }, { person: "Ben", from: "2026-12-24", to: "2027-01-03" }];
    expect(await run()).toMatchObject({ shown: true });
    expect(cards).toHaveLength(1);
  });
});
describe("a person's own reminder on a check-in day", () => {
  const shared = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" }, at = "collab/v1/t/j:acct/org1/portal/ws1/p1/days";
  const plan = { days: [1], time: "11:00", zone: "UTC" }, input = { who: "u1", zone: "UTC", place: "Launch" };
  const BY = Date.parse("2026-12-14T11:00Z"), MIN = 60_000;
  const days = [`${at}/e/days`, { value: { kind: "days", ...plan, name: "Asha" } satisfies DaysValue, seq: 1, by: "u2", at: 1 }] as const, META = [`${at}/meta`, { head: 1 }] as const;
  const away = (by: string) => [`${at}/e/${awayId("2026-12-14", "u1")}`, { value: { kind: "away", day: "2026-12-14", name: "" }, seq: 2, by, at: 2 }] as const;
  afterEach(() => { vi.useRealTimers(); });
  const run = async (o: { now?: number; copy?: (readonly [string, unknown])[]; posts?: unknown[]; me?: string; actor?: string; on?: boolean; context?: object; portal?: number; given?: object; schedule?: unknown; people?: unknown } = {}) => {
    vi.useFakeTimers({ toFake: ["Date"], now: o.now ?? BY - 30 * MIN });
    const store = new Map<string, unknown>(o.copy ?? [META, days]), shown: unknown[] = [];
    let timers: Record<string, unknown>[] = [];
    const cap = async (name: string, op: string, args: unknown): Promise<unknown> => {
      const a = args as { id: string; daily: string; days: number[]; path: string; prefix: string; key: string };
      if (name === "schedule") {
        if (op === "list") return { schedules: timers };
        timers = timers.filter(t => t.id !== a.id);
        if (op === "set") timers.push({ ...a, spec: { at: a.daily, days: a.days } });
        return {};
      }
      if (name === "portal.api") return { status: o.portal ?? 200, body: a.path === "me" ? { user: { id: o.me ?? "u1", name: "Asha" } } : a.path.includes("/board") ? { people: o.people ?? [{ id: "u1", name: "Asha" }, { id: "u2", name: "Ben" }] } : { updates: (o.posts ?? []).slice(0, Number(/limit=(\d+)/.exec(a.path)?.[1] ?? 50)) } };
      return op === "list" ? { keys: [...store.keys()].filter(k => k.startsWith(a.prefix)) } : { value: store.get(a.key) };
    };
    if (o.on !== false) await setReminder(cap, shared, { ...plan, time: "09:00" }, input, Date.now());
    const invoke = async (action: string, i: unknown) => {
      // What it reads is not what it shows.
      if (action === "schedule.events.list.v1") { if (o.schedule === undefined) throw new Error("No installed app provides it."); return o.schedule; }
      shown.push([action, i]); return { shown: true };
    };
    const out = await Promise.resolve(worker[REMIND]({ ...input, ...o.given }, { ...context().ctx, actor: { kind: o.actor ?? "app" }, context: o.context ?? shared, cap, invoke } as unknown as WorkerCtx)).catch((e: unknown) => ({ shown: false, failed: String(e) }));
    return { ...out, words: shown, timers };
  };
  const post = (id: string, when: number) => ({ id: `c-${id}`, createdAt: when, health: "on_track", body: "## Completed\n- x", author: { id, name: id } });
  it("shows one line half an hour before, and sets its timer to the days as they are now", async () => {
    const r = await run();
    expect(r.shown).toBe(true);
    expect(r.words).toEqual([["platform.notify.v1", { text: expect.stringMatching(/^Check-ins: Launch checks in by 11:00.*\.$/) }]]);
    expect(r.timers).toMatchObject([{ id: reminderId(shared, "u1"), daily: "10:30", days: [1], action: REMIND }]);
  });
  it("is quiet once they checked in or said Not today, and for nobody else's word on it", async () => {
    expect((await run({ posts: [post("u1", BY - 60 * MIN)] })).words).toEqual([]);
    expect((await run({ posts: [post("u2", BY - 60 * MIN), post("u1", BY - 7 * 24 * 60 * MIN)] })).words).toHaveLength(1);
    expect((await run({ copy: [META, days, away("u1")] })).words).toEqual([]);
    expect((await run({ copy: [META, days, away("u2")] })).words).toHaveLength(1);
  });
  it("is quiet once they checked in, also when fifty others have since", async () => {
    const others = Array.from({ length: 60 }, (_, i) => post(`u${i + 2}`, BY - (31 + i / 10) * MIN));
    expect((await run({ posts: [...others, post("u1", BY - 60 * MIN)] })).words).toEqual([]);
    expect((await run({ posts: others })).words).toHaveLength(1);
  });
  it("is quiet while they are away by Schedule, and not for what is not surely theirs", async () => {
    const away = (person: string, more: object = {}) => ({ events: [], away: [{ person, from: "2026-12-14", to: "2026-12-16", ...more }] });
    expect((await run({ schedule: away("Asha") })).words).toEqual([]);
    expect((await run({ schedule: away("A.", { yours: true }) })).words).toEqual([]);
    expect((await run({ schedule: away("Asha") })).timers).toHaveLength(1);
    for (const o of [{ schedule: away("Ben") }, { schedule: { events: [] } }, { schedule: { ...away("Asha"), problem: "Mini is locked." } }, { schedule: away("Asha"), people: [{ id: "u1", name: "Asha" }, { id: "u3", name: "Asha" }] }]) expect((await run(o)).words).toHaveLength(1);
  });
  it("is quiet at any other time, so a run that was missed says nothing afterwards", async () => {
    for (const now of [BY, BY + 60 * MIN, BY - 45 * MIN, BY + 24 * 60 * MIN]) expect((await run({ now })).words).toEqual([]);
  });
  it("is quiet when it was never turned on, when somebody else is signed in, when an agent calls it, or in a personal workspace", async () => {
    for (const o of [{ on: false }, { me: "u9" }, { actor: "agent" }, { actor: "user" }, { context: { workspace: "local:one" } }, { given: { who: "u2" } }, { given: { who: "" } }]) expect((await run(o)).words).toEqual([]);
  });
  it("says nothing when the Portal cannot be read, and keeps the timer", async () => {
    const r = await run({ portal: 503 });
    expect(r.words).toEqual([]);
    expect(r.timers).toHaveLength(1);
  });
  it("goes away with the days, or with the access to the project", async () => {
    for (const copy of [[META], [], [META, days, [`${at}/access-removed`, true] as const]]) {
      const r = await run({ copy });
      expect(r.words).toEqual([]);
      expect(r.timers).toEqual([]);
    }
  });
});
describe("recurring project check actions", () => {
  it("declares the schedule capability and keeps delivery inside Mini", () => {
    expect(manifest.capabilities.map(c => c.id)).toContain("schedule");
    const run = manifest.actions.find(a => a.id === "checkin.check.run.v1")!;
    expect(run.description).toMatch(/only inside Mini/);
  });
  it("an agent or app cannot approve a publication", async () => {
    const { ctx } = context();
    await expect(worker["checkin.check.approve.v1"]({ checkId: "x", period: "2026-W48" }, { ...ctx, actor: { kind: "agent" } } as WorkerCtx)).rejects.toMatchObject({ code: "forbidden" });
  });
  it("a host wake for a removed check removes its schedule entry", async () => {
    const removed: unknown[] = [];
    const { ctx } = context();
    const c = { ...ctx, async cap(cap: string, op: string, args: any) { if (cap === "schedule") { removed.push([op, args]); return {}; } return ctx.cap(cap as any, op, args); } } as WorkerCtx;
    expect(await worker["checkin.check.run.v1"]({ checkId: "gone", scheduledFor: 1 }, c)).toMatchObject({ run: null, unknown: true });
    expect(removed).toEqual([["remove", { id: "pc.gone" }]]);
  });
});
