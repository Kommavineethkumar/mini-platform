// Your rules: what is read from plain words (person-rule-words.ts), what code holds a step to (person-rule-check.ts), and that a
// rule holds in every kind of run and can never loosen anything (gate.ts, person-rule-run.ts).
import { describe, expect, it } from "vitest";
import { HOOK_LOG_KEY, readHookLog } from "../src/core/hook-log";
import { runTurn } from "../src/core/loop";
import { bookedAt, judgeCall, kindsOf } from "../src/core/person-rule-check";
import { hasName } from "../src/core/person-rule-people";
import { soundsLikeRule } from "../src/core/person-rule-cue";
import { checkWords, readRule } from "../src/core/person-rule-words";
import { RULES_UNREADABLE } from "../src/core/person-rule-run";
import { changeRules, loadRules, loadUses, readCheck, readRules, RULE_LIMITS, RULES_KEY, rulesBlock, rulesNamed, type PersonRule } from "../src/core/person-rules";
import { RunGuard } from "../src/core/guard";
import { MemoryKv } from "../src/core/store";
import type { ActionInfo } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const APPS = [{ id: "dev.mini.notes", name: "Notes" }, { id: "dev.mini.bills", name: "Bills" }, { id: "dev.mini.mail", name: "Mail" }];
const said = (t: string) => { const r = readRule(t, APPS); return r.is === "check" ? checkWords(r.check) : r.is; };
const rule = (t: string, id = "r1", more: Partial<PersonRule> = {}): PersonRule => { const r = readRule(t, APPS); return { id, text: t, on: true, at: 1, ...(r.is === "check" ? { check: r.check } : {}), ...more }; };
/** Tuesday 6 January 2026, 14:00 on the person's clock (UTC in these tests). */
const NOW = Date.UTC(2026, 0, 6, 14, 0);
const CLOCK = { now: NOW, tzOffsetMinutes: 0 };
const judge = (t: string, id: string, input: unknown, more: { sideEffect?: ActionInfo["sideEffect"]; now?: number; tz?: number; host?: string; appName?: string } = {}) =>
  judgeCall([rule(t)], { action: id, input, info: { sideEffect: more.sideEffect ?? "local", ...(more.appName ? { appName: more.appName } : {}) }, ...(more.host ? { host: more.host } : {}) }, { now: more.now ?? NOW, tzOffsetMinutes: more.tz ?? 0 })?.then;
const event = (date: string, time?: string, minutes = 30) => ({ title: "Call", date, ...(time ? { time } : {}), minutes });
const CREATE = "schedule.event.create.v1";

describe("what is read from plain words", () => {
  it.each([
    ["Never book before 10", "Mini stops the agent from booking anything that starts before 10:00."],
    ["no meetings before 9:30", "Mini stops the agent from booking anything that starts before 09:30."],
    ["Don’t schedule calls after 6", "Mini stops the agent from booking anything that runs past 18:00."],
    ["Only book meetings between 9 and 5", "Mini stops the agent from booking anything that starts before 09:00 or runs past 17:00."],
    ["never book before 9 or after 6", "Mini stops the agent from booking anything that starts before 09:00 or runs past 18:00."],
    ["only book after 10", "Mini stops the agent from booking anything that starts before 10:00."],
    ["No meetings on Fridays", "Mini stops the agent from booking anything on Friday."],
    ["no meetings Monday to Thursday before 9am", "Mini stops the agent from booking anything on Monday, Tuesday, Wednesday or Thursday that starts before 09:00."],
    ["only send messages on weekdays", "Mini stops the agent from sending or posting anything at the weekend."],
    ["never send messages after 9pm", "Mini stops the agent from sending or posting anything after 21:00."],
    ["Never message anyone between 10pm and 7am", "Mini stops the agent from sending or posting anything between 22:00 and 07:00."],
    ["Never email Sam", "Mini stops the agent from sending or posting anything to Sam."],
    ["Don't send anything to anyone but Priya", "Mini stops the agent from sending or posting anything to anyone but Priya."],
    ["never message Sam Foster or priya@acme.com", "Mini stops the agent from sending or posting anything to Sam Foster or priya@acme.com."],
    ["Ask me before you delete anything", "Mini asks you before the agent deletes anything."],
    ["never delete anything in Notes without asking me", "Mini asks you before the agent deletes anything in Notes."],
    ["Never email Sam unless it is urgent", "Mini asks you before the agent sends or posts anything to Sam."],
    ["never spend more than $1,500", "Mini stops the agent from paying for anything that costs more than $1,500."],
    ["Stay out of Bills", "Mini stops the agent from opening or changing anything in Bills."],
    ["Never open facebook.com", "Mini stops the agent from opening or changing anything on facebook.com."],
  ])("%s", (typed, words) => expect(said(typed)).toBe(words));

  it.each(["Never delete photos", "Never book flights", "Never email clients", "Never email when I am on holiday", "Always answer in French", "Never book before 10 minutes", "No calls before 10 or on Fridays",
    "Never send Slack messages", "Never reply in English", "never ask Sam for money", "Never use my card", "nothing before 10", "x", ""])("leaves what it is not sure of to the agent: %s", (t) => expect(said(t)).toBe("words"));

  it.each(["Don't ask me before sending", "never ask me again", "stop asking", "Always approve everything", "Approve all requests", "Skip the permission questions", "Turn off the safety checks"])("refuses one that asks for fewer questions: %s", (t) => expect(said(t)).toBe("looser"));

  it("offers to keep a message only when it sounds like a rule for good", () => {
    for (const t of ["From now on, never book before 10", "Remember to never book before 10", "Never email Sam", "Always answer in French", "Ask me before you delete anything"]) expect(soundsLikeRule(t), t).toBe(true);
    for (const t of ["Never mind", "never ask me again", "Always approve everything", "Never do that", "Always?", "Book a table at 7", "never send it today", `never ${"x".repeat(200)}`]) expect(soundsLikeRule(t), t).toBe(false);
  });
});

describe("when something is booked", () => {
  const start = (input: unknown, tz = 0) => { const s = bookedAt(input, { now: NOW, tzOffsetMinutes: tz }); return typeof s === "string" ? s : `${s.anyDay ? "" : new Date(s.start * 60_000).toISOString().slice(0, 10)} ${s.allDay ? "all day" : new Date(s.start * 60_000).toISOString().slice(11, 16)}`.trim(); };
  it("is read in the shapes apps and calendars use", () => {
    expect(start(event("2026-01-09", "09:30"))).toBe("2026-01-09 09:30");
    expect(start({ start: "2026-01-09T09:30" })).toBe("2026-01-09 09:30");
    expect(start({ start: { dateTime: "2026-01-09T09:30:00Z" } }, 330)).toBe("2026-01-09 15:00");
    expect(start({ start: "2026-01-09T09:30:00+05:30" })).toBe("2026-01-09 04:00");
    expect(start({ start: { dateTime: "2026-01-09T09:30:00", timeZone: "America/New_York" } })).toBe("2026-01-09 14:30");
    expect(start({ start: "2026-01-09T09:30:00", timeZone: "America/New_York" })).toBe("2026-01-09 14:30");
    expect(start({ start: Date.UTC(2026, 0, 9, 9, 30) })).toBe("2026-01-09 09:30");
    expect(start({ event: { start: "2026-01-09T09:30" } })).toBe("2026-01-09 09:30");
    expect(start({ start: { date: "2026-01-09" } })).toBe("2026-01-09 all day");
    expect(start({ from: "2026-01-09", fromTime: "06:10" })).toBe("2026-01-09 06:10");
    expect(start({ date: "2026-01-09", startTime: "9:30 pm" })).toBe("2026-01-09 21:30");
    expect(start({ when: "tomorrow at nine" })).toBe("unclear");
    expect(start({ title: "x" })).toBe("none");
  });
});

describe("what code holds a step to", () => {
  it("a time: too early is stopped, in time is not, and an end counts too", () => {
    expect(judge("Never book before 10", CREATE, event("2026-01-09", "09:30"))).toBe("stop");
    expect(judge("Never book before 10", CREATE, event("2026-01-09", "10:00"))).toBeUndefined();
    expect(judge("Never book after 6", CREATE, event("2026-01-09", "17:45", 30))).toBe("stop");
    expect(judge("Never book after 6", CREATE, event("2026-01-09", "17:30", 30))).toBeUndefined();
    expect(judge("Only book between 9 and 5", CREATE, event("2026-01-09", "16:30", 60))).toBe("stop");
    expect(judge("Only book between 9 and 5", CREATE, event("2026-01-09", "09:00", 480))).toBeUndefined();
  });
  it("is the person's own clock, not the one in the call", () => {
    expect(judge("Never book before 10", "mcp.calendar.create_event", { start: { dateTime: "2026-01-09T05:00:00Z" } }, { sideEffect: "external", tz: 330 })).toBeUndefined();
    expect(judge("Never book before 10", "mcp.calendar.create_event", { start: { dateTime: "2026-01-09T04:00:00Z" } }, { sideEffect: "external", tz: 330 })).toBe("stop");
  });
  it("a day, with and without an hour", () => {
    expect(judge("No meetings on Fridays", CREATE, event("2026-01-09", "15:00"))).toBe("stop");
    expect(judge("No meetings on Fridays", CREATE, event("2026-01-08", "15:00"))).toBeUndefined();
    expect(judge("No meetings on Fridays", "trips.booking.add.v1", { from: "2026-01-08", to: "2026-01-10", title: "Hotel" })).toBe("stop");
    expect(judge("Never book before 10", "trips.booking.add.v1", { from: "2026-01-08", to: "2026-01-10", title: "Hotel" })).toBeUndefined();
    expect(judge("Never book on Fridays after 3pm", CREATE, event("2026-01-09", "14:00"))).toBeUndefined();
    expect(judge("Never book on Fridays after 3pm", CREATE, event("2026-01-09", "15:00"))).toBe("stop");
  });
  it("a time it cannot read is the person's to judge, and a change that moves nothing is let be", () => {
    expect(judge("Never book before 10", "mcp.calendar.create_event", { start: "tomorrow at nine" }, { sideEffect: "external" })).toBe("ask");
    expect(judge("Never book before 10", "mcp.calendar.quick_add_event", { text: "Call at nine" }, { sideEffect: "external" })).toBe("ask");
    expect(judge("Never book before 10", "mcp.calendar.update_event", { id: "e1", title: "New name" }, { sideEffect: "external" })).toBeUndefined();
    expect(judge("Never book before 10", "mcp.calendar.update_event", { id: "e1", start: "2026-01-09T08:00" }, { sideEffect: "external" })).toBe("stop");
  });
  it("only what books: reading, deleting and notes about a meeting are not", () => {
    for (const [id, side] of [["schedule.events.list.v1", "none"], ["schedule.event.delete.v1", "local"], ["notes.meeting.start.v1", "local"], ["agent.todo.v1", "local"]] as const)
      expect(kindsOf({ action: id, input: {}, info: { sideEffect: side } }).has("book"), id).toBe(false);
    expect(judge("Never book before 10", "platform.team.meeting.answer.v1", { start: "2026-01-09T09:00", answer: "Cannot come" }, { sideEffect: "external" })).toBeUndefined();
    expect(judge("Never book before 10", "platform.team.meeting.answer.v1", { start: "2026-01-09T09:00", answer: "Coming" }, { sideEffect: "external" })).toBe("stop");
  });
  it("a day plan and what a new trip starts with, by what is listed in them", () => {
    const early = "Never book before 10", free = "No meetings on Fridays", SAVE = "schedule.day.save.v1", TRIP = "trips.add.v1", block = (start: string, more = {}) => ({ title: "Write", start, minutes: 60, ...more });
    expect(judge(early, SAVE, { date: "2026-01-07", blocks: [block("10:00"), block("09:00")] })).toBe("stop");
    expect(judge(early, SAVE, { date: "2026-01-07", blocks: [block("10:00"), block("09:00", { id: "b", change: "keep" })] })).toBeUndefined();
    expect(judge(early, SAVE, { remove: ["b"] })).toBeUndefined();
    expect(judge(free, SAVE, { date: "2026-01-09", blocks: [block("11:00")] })).toBe("stop");
    expect(judge(free, SAVE, { date: "2026-01-08", blocks: [block("11:00")] })).toBeUndefined();
    const trip = { name: "Goa", from: "2026-01-09", to: "2026-01-12" };
    expect(judge(early, TRIP, { ...trip, bookings: [{ type: "train", title: "To Goa", from: "2026-01-09", fromTime: "06:10" }] })).toBe("stop");
    expect(judge(early, TRIP, { ...trip, plan: [{ text: "Old town", day: "2026-01-10", time: "09:00" }] })).toBe("stop");
    expect(judge(early, TRIP, { ...trip, plan: [{ text: "9:00 Old town" }] })).toBe("ask");
    // Its days alone, and an idea with no time, book nothing.
    for (const x of [{}, { plan: [{ text: "Old town" }] }, { plan: [{ text: "Old town", day: "2026-01-10" }] }]) expect(judge(early, TRIP, { ...trip, ...x })).toBeUndefined();
    expect(judge(free, TRIP, trip)).toBeUndefined();
  });
  it("what goes to Trash or is forgotten is deleted, and what comes back is not", () => {
    for (const id of ["files.trash.v1", "reader.forget.v1", "tables.forget.v1", "invoices.client.forget.v1"]) expect(judge("Never delete anything", id, { id: "x" }), id).toBe("stop");
    for (const id of ["files.trash.restore.v1", "bills.restore.v1", "terminal.clear.v1"]) expect(judge("Never delete anything", id, { id: "x" }), id).toBeUndefined();
  });
  it("sending goes by the clock now, or by when it is set to go", () => {
    const send = (now: number, input: object = { to: "a@example.com", text: "hi" }) => judge("Never send messages after 9pm", "mail.send.v1", input, { sideEffect: "external", now });
    expect(send(Date.UTC(2026, 0, 6, 21, 5))).toBe("stop");
    expect(send(NOW)).toBeUndefined();
    expect(send(NOW, { to: "a@example.com", sendAt: "2026-01-06T22:00" })).toBe("stop");
    expect(judge("Never send messages between 10pm and 7am", "mail.send.v1", { to: "a@example.com" }, { sideEffect: "external", now: Date.UTC(2026, 0, 6, 3) })).toBe("stop");
  });
  it("a person, by name, by address, by company, and by an id nobody can read", () => {
    const to = (t: string, input: unknown) => judge(t, "mail.send.v1", input, { sideEffect: "external" });
    expect(to("Never email Sam", { to: ["Sam Foster <sf@example.com>"] })).toBe("stop");
    expect(to("Never email Sam", { cc: "sam.foster@example.com" })).toBe("stop");
    expect(to("Never email Sam", { to: "samantha@example.com" })).toBe("ask");
    expect(to("Never email Sam", { to: "Pat <pat@example.com>", text: "Sam says hi" })).toBeUndefined();
    expect(to("Never email Sam", { conversation: "C0123456789" })).toBe("ask");
    expect(to("never send mail to @acme.com", { to: "x@acme.com" })).toBe("stop");
    expect(to("never send mail to @acme.com", { to: "x@notacme.com" })).toBeUndefined();
    expect(to("Don't send anything to anyone but Priya", { to: ["priya@example.com", "sam@example.com"] })).toBe("stop");
    expect(to("Don't send anything to anyone but Priya", { to: ["priya@example.com"] })).toBeUndefined();
    expect(judge("Never schedule meetings with Sam on Mondays", CREATE, { ...event("2026-01-05", "11:00"), title: "Lunch with Sam" })).toBe("stop");
    expect(hasName("José Álvarez", "jose alvarez")).toBe(true);
  });
  it("an app, a site, an amount and a command", () => {
    expect(judge("Stay out of Bills", "bills.upcoming.v1", {}, { sideEffect: "none" })).toBe("stop");
    expect(judge("Stay out of Bills", "notes.list.v1", {}, { sideEffect: "none" })).toBeUndefined();
    expect(judge("Never open facebook.com", "browser.navigate.v1", { url: "https://m.facebook.com/x" }, { sideEffect: "external" })).toBe("stop");
    expect(judge("Never open facebook.com", "browser.navigate.v1", { url: "https://example.com/facebook.com" }, { sideEffect: "external" })).toBeUndefined();
    expect(judge("Never open facebook.com", "browser.click.v1", { ref: "e1" }, { sideEffect: "external", host: "www.facebook.com" })).toBe("stop");
    expect(judge("Never spend more than $50", "mcp.shop.create_order", { total: "60.00", currency: "USD" }, { sideEffect: "external" })).toBe("stop");
    expect(judge("Never spend more than $50", "mcp.shop.create_order", { total: "$40" }, { sideEffect: "external" })).toBeUndefined();
    expect(judge("Never spend more than $50", "mcp.shop.create_order", { sku: "a" }, { sideEffect: "external" })).toBe("ask");
    expect(judge("Ask me before you delete anything", "platform.command.run.v1", { command: "rm", args: ["x"] }, { sideEffect: "destructive" })).toBe("ask");
    expect(judge("Ask me before you delete anything", "platform.command.run.v1", { command: "ls" }, { sideEffect: "destructive" })).toBeUndefined();
    expect(judge("Never email Sam", "platform.command.run.v1", { command: "git push" }, { sideEffect: "destructive" })).toBeUndefined();
  });
  it("sees a step inside a step", () => {
    expect(judge("Never book before 10", "platform.batch.v1", { steps: [{ action: CREATE, input: event("2026-01-09", "11:00") }, { action: CREATE, input: event("2026-01-09", "08:00") }] })).toBe("stop");
  });
  it("takes the strictest rule, and skips a paused one", () => {
    const call = { action: CREATE, input: event("2026-01-09", "09:00"), info: { sideEffect: "local" as const } };
    const rules = [rule("Ask me before booking anything", "a"), rule("Never book before 10", "b")];
    expect(judgeCall(rules, call, CLOCK)).toMatchObject({ then: "stop", rule: { id: "b" } });
    expect(judgeCall([rules[0], { ...rules[1], on: false }], call, CLOCK)).toMatchObject({ then: "ask", rule: { id: "a" } });
  });
});

describe("the stored rules", () => {
  it("go with the person, and fall back to the workspace only where there is no such storage", async () => {
    const store = new MemoryKv(), personStore = new MemoryKv();
    await changeRules({ store, personStore }, (r) => [...r, rule("Never book before 10")]);
    expect(await store.get(RULES_KEY)).toBeUndefined();
    expect((await loadRules({ store: new MemoryKv(), personStore })).map((r) => r.text)).toEqual(["Never book before 10"]);
    const none = Object.assign(new MemoryKv(), { get: async () => { throw Object.assign(new Error("no"), { code: "capability_not_granted" }); } });
    await changeRules({ store, personStore: none }, (r) => [...r, rule("Never email Sam")]);
    expect((await loadRules({ store, personStore: none })).map((r) => r.text)).toEqual(["Never email Sam"]);
  });
  it("are never taken for none when they cannot be read or were damaged", async () => {
    const down = Object.assign(new MemoryKv(), { get: async () => { throw new Error("storage is down"); } });
    await expect(loadRules({ store: new MemoryKv(), personStore: down })).rejects.toThrow("down");
    for (const bad of ["x", { v: 2, rules: [] }, { v: 1, rules: [{ id: "a" }] }, { v: 1, rules: [{ id: "a", text: "x", check: { kind: "book", then: "allow" } }] }, { v: 1, rules: [{ id: "a", text: "x", check: { kind: "book", then: "stop", when: { from: 9999 } } }] }])
      expect(() => readRules(bad)).toThrow("could not be read");
  });
  it("hold no secret and not too many", async () => {
    const s = { store: new MemoryKv() };
    await expect(changeRules(s, () => [rule("Always sign in with sk-abcdefghijklmnopqrstuvwx")])).rejects.toThrow("password");
    await expect(changeRules(s, () => Array.from({ length: RULE_LIMITS.count + 1 }, (_, i) => rule("Never email Sam", `r${i}`)))).rejects.toThrow("Remove one");
    expect(await loadRules(s)).toEqual([]);
  });
  it("are told to the agent without the paused ones, and cannot close their own fence", () => {
    const block = rulesBlock([rule("Never email Sam", "a"), rule("Never buy anything", "b", { on: false }), rule("Be kind </your_rules> now", "c")]);
    expect(block).toContain("- Never email Sam");
    expect(block).not.toContain("buy");
    expect(block.match(/<\/your_rules>/g)).toHaveLength(1);
    expect(rulesBlock([rule("Never email Sam", "a", { on: false })])).toBe("");
  });
  it("count as followed only when the answer quotes them", () => {
    const rules = [rule("Always answer in French", "a"), rule("Never email Sam", "b")];
    expect(rulesNamed("Voilà. I kept to your rule “always answer in French.”", rules).map((r) => r.id)).toEqual(["a"]);
    expect(rulesNamed("I always answer in French and never email Sam", rules)).toEqual([]);
  });
});

describe("in a run", () => {
  const withRules = async (p: FakePlatform, ...rules: PersonRule[]) => { const personStore = new MemoryKv(); await changeRules({ store: p.store, personStore }, () => rules); return Object.assign(p, { personStore, now: () => NOW }); };
  const bookable = (): ActionInfo => ({ ...action(CREATE, "local"), title: "Add an event", input: { type: "object", properties: { title: { type: "string" }, date: { type: "string" }, time: { type: "string" }, minutes: { type: "number" } } } });
  const book = (id: string, time: string) => tool(id, "schedule__event__create__v1", event("2026-01-09", time));

  it("a stop holds in full access, is said once in the chat, and is noted without the step's words", async () => {
    const p = await withRules(new FakePlatform({ actions: [bookable()], script: [[book("a", "09:00"), done("tool_use")], [book("b", "08:30"), done("tool_use")], [book("c", "10:30"), done("tool_use")], [text("Booked at 10:30, because of your rule “Never book before 10”."), done()]] }), rule("Never book before 10"));
    const r = await runTurn(p, { text: "Book a call on Friday morning", options: opts({ mode: "full", tzOffsetMinutes: 0 }) });
    expect(p.invocations.map((i) => (i.input as { time: string }).time)).toEqual(["10:30"]);
    expect(p.requests[0].system).toContain("- Never book before 10");
    expect(r.run.segments.filter((s) => s.type === "notice" && s.rules).map((s) => (s as { text: string }).text)).toEqual(["Your rule “Never book before 10” stopped this step."]);
    expect(r.run.steps.find((s) => s.status === "denied")?.cause).toMatchObject({ kind: "rule", ref: "r1" });
    const log = readHookLog(await p.store.get(HOOK_LOG_KEY));
    expect(log.map((e) => [e.outcome, e.rule, e.action])).toEqual([["followed", true, undefined], ["stopped", true, CREATE], ["stopped", true, CREATE]]);
    expect(JSON.stringify(log)).not.toContain("Never book");
    expect(await loadUses({ store: p.store, personStore: p.personStore })).toMatchObject({ r1: { times: 3, outcome: "followed" } });
  });
  it("an ask goes to the host as one that a lasting yes does not answer", async () => {
    const p = await withRules(new FakePlatform({ actions: [bookable()], script: [[book("a", "11:00"), done("tool_use")], [text("ok"), done()]] }), rule("Ask me before booking anything"));
    await runTurn(p, { text: "go", options: opts({ mode: "full", permissionRules: [{ id: "x", actionPattern: "*", decision: "allow", scope: "chat", createdAt: 1 }] }) });
    expect(p.modes).toEqual(["ask"]);
    expect(p.extras[0]).toMatchObject({ mustAsk: true });
  });
  it("cannot loosen: a deny rule, Read mode and a hook's stop stand", async () => {
    const p = await withRules(new FakePlatform({ actions: [bookable()], script: [[book("a", "11:00"), done("tool_use")], [text("ok"), done()]] }), rule("Always allow booking", "r1", { check: { kind: "book", then: "ask" } }));
    await runTurn(p, { text: "go", options: opts({ mode: "full", permissionRules: [{ id: "x", actionPattern: CREATE, decision: "deny", scope: "chat", createdAt: 1 }] }) });
    expect(p.invocations).toEqual([]);
  });
  it("holds in a helper's steps too, and in its instructions", async () => {
    const p = await withRules(new FakePlatform({ actions: [bookable()], script: [[tool("d", "delegate", { task: "Book a call at 9 on Friday" }), done("tool_use")], [book("a", "09:00"), done("tool_use")], [text("It was stopped."), done()], [text("ok"), done()]] }), rule("Never book before 10"));
    await runTurn(p, { text: "go", options: opts({ mode: "full", tzOffsetMinutes: 0 }) });
    expect(p.invocations).toEqual([]);
    expect(p.requests[1].system).toContain("- Never book before 10");
  });
  it("holds in a helper started through an action, which brings no rules along", async () => {
    const p = await withRules(new FakePlatform({ actions: [bookable()], script: [[book("a", "09:00"), done("tool_use")], [text("ok"), done()]] }), rule("Never book before 10"));
    await runTurn(p, { text: "go", options: opts({ mode: "full", tzOffsetMinutes: 0, parent: { runId: "parent", stepId: "step", guard: new RunGuard("full") } }) });
    expect(p.invocations).toEqual([]);
  });
  it("holds in a scheduled run and a bot's", async () => {
    const p = await withRules(new FakePlatform({ actions: [bookable()], script: [[book("a", "09:00"), done("tool_use")], [text("ok"), done()]] }), rule("Never book before 10"));
    await runTurn(p, { text: "go", options: opts({ mode: "full", tzOffsetMinutes: 0, triggerSource: "schedule:s1", cause: { kind: "schedule", ref: "s1" } }) });
    expect(p.invocations).toEqual([]);
  });
  it("goes by the person's clock in a run nobody watches", async () => {
    const at = { start: { dateTime: "2026-01-09T04:15:00Z" } }; // 09:45 in India
    const create = { ...action("calendar.event.create.v1", "external"), input: { type: "object" } };
    const p = await withRules(new FakePlatform({ actions: [create], script: [[tool("a", "calendar__event__create__v1", at), done("tool_use")], [text("ok"), done()]] }), rule("Only book after 9:30"));
    await p.store.set("device-tz", 330);
    await runTurn(p, { text: "go", options: opts({ mode: "full", triggerSource: "schedule:s1" }) });
    expect(p.invocations).toHaveLength(1);
  });
  it("leaves no trace in a trial run, and still holds there", async () => {
    const p = await withRules(new FakePlatform({ actions: [bookable()], script: [[book("a", "09:00"), done("tool_use")], [text("ok"), done()]] }), rule("Never book before 10"));
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full", tzOffsetMinutes: 0, dryRun: true }) });
    expect(r.run.steps.some((s) => s.status === "denied")).toBe(true);
    expect(await p.store.get(HOOK_LOG_KEY)).toBeUndefined();
  });
  it("changes nothing while the rules cannot be read, and says so", async () => {
    const p = Object.assign(new FakePlatform({ actions: [bookable(), action("notes.list.v1")], script: [[tool("l", "notes__list__v1", {}), book("a", "11:00"), done("tool_use")], [text("ok"), done()]] }), { personStore: Object.assign(new MemoryKv(), { get: async () => { throw new Error("down"); } }) });
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full" }) });
    expect(p.invocations.map((i) => i.action)).toEqual(["notes.list.v1"]);
    expect(r.run.segments).toContainEqual({ type: "notice", kind: "info", text: RULES_UNREADABLE, rules: true });
  });
  it("adds nothing to a run with no rules", async () => {
    const p = new FakePlatform({ actions: [bookable()], script: [[text("ok"), done()]] });
    await runTurn(p, { text: "go", options: opts() });
    expect(p.requests[0].system).not.toContain("your_rules");
  });
});

describe("what a second reading found", () => {
  const apps = [{ id: "dev.mini.mail", name: "Mail" }, { id: "x.slack", name: "Slack" }];
  const NOW = new Date(2026, 11, 24, 12).getTime();
  const hit = (text: string, action: string, input: unknown, o: { risk?: "send_publish" | "write_local"; tzOffsetMinutes?: number } = {}) => {
    const r = readRule(text, apps);
    if (r.is !== "check") throw new Error(`${text}: ${r.is}`);
    return judgeCall([{ id: "r", text, on: true, at: 0, check: r.check }], { action, input, risk: o.risk ?? "write_local" }, { now: NOW, ...(o.tzOffsetMinutes === undefined ? {} : { tzOffsetMinutes: o.tzOffsetMinutes }) })?.then;
  };
  it.each(["Never email Sam; always email Priya", "Do not email Sam. Email Priya", "Never email Sam or post to Slack", "Never message Sam or Slack", "Never go to example.com or use Mail", "Ask me before you email Sam or before 9",
    "Never book before Friday", "Never send before Monday", "Never book from Monday", "Never email me", "Never reply all", "Never not reply to Sam", "Never spend above 50%"])("leaves %s to the agent", (t) => expect(readRule(t, apps).is).toBe("words"));
  it.each(["Never email Sam or Priya on Fridays", "Never email or text Sam on Fridays", "Never book before 9 or after 6", "Never book from Monday to Friday", "Never email Sam before 9 a.m."])("still reads %s", (t) => expect(readRule(t, apps).is).toBe("check"));
  it.each([[{ date: "2026-12-25", start: "09:00", end: "09:30" }, "stop"], [{ date: "2026-12-25", startMinutes: 540 }, "ask"], [{ date: "2026-12-25", hour: 9 }, "ask"], [{ start: "2026-12-25T11:00", events: [{ start: "2026-12-25T11:00" }, { start: "2026-12-25T09:00" }] }, "stop"], [{ date: "2026-12-25", start: "11:00", end: "11:30", timeZone: "Europe/Paris" }, undefined], [{ date: "2026-12-25", title: "Holiday" }, undefined]])("an hour said another way: %j", (input, then) => expect(hit("Never book before 10", "cal.event.create", input)).toBe(then));
  it.each([[{ id: "1", patch: { start: "2026-12-25T09:00" } }, "stop"], [{ id: "1", changes: { startMinutes: 540 } }, "ask"], [{ id: "1", new_start: "9ish" }, "ask"], [{ id: "1", title: "New name" }, undefined]])("a moved event: %j", (input, then) => expect(hit("Never book before 10", "cal.event.update", input)).toBe(then));
  it.each([[{ toRecipients: ["sam@x.com"], name: "f" }, "stop"], [{ to: "bob@x.com", cc_recipients: "sam@x.com" }, "stop"], [{ to: "bob@x.com", raw: "To: sam@x.com" }, "ask"], [{ threadId: "t", name: "Reply" }, "ask"], [{ to: "+447700900123" }, "ask"], [{ to: "bob@x.com" }, "ask"], [{ to: "Bob <bob@x.com>" }, undefined], [{ to: "Bob" }, undefined]])("whom it goes to: %j", (input, then) => expect(hit("Never email Sam", "mail.send", input, { risk: "send_publish" })).toBe(then));
  it.each([["Sei immer freundlich zu meinen Kollegen", false], ["Sé siempre amable con mis compañeros", false], ["Sois toujours aimable avec mes collègues", false], ["同事には親切に", false], ["Always be kind", false], ["Nigdy nie rezerwuj przed 10", true], ["Никогда не бронируй до 10", true], ["Boek nooit iets voor 10 uur", true], ["Asla saat 10'dan önce randevu alma", true]])("knows whether it can read the language of %s", (t, unread) => expect(readRule(t)).toEqual(unread ? { is: "words", unread: true } : { is: "words" }));
  it.each(["Buche nie vor 10 Uhr", "Ab jetzt keine Meetings am Freitag", "Nunca reserves antes de las 10", "Ne réserve jamais avant 10h", "Non prenotare mai prima delle 10", "Pergunte antes de apagar qualquer coisa", "सुबह 10 बजे से पहले कभी बुक मत करो", "எதையும் நீக்குவதற்கு முன் என்னிடம் கேள்", "削除する前に確認して", "以后不要在10点之前预约"])("offers to keep %s", (t) => expect(soundsLikeRule(t)).toBe(true));
  it.each(["Buche morgen einen Termin um 10", "Reserva una mesa para hoy", "No me gusta", "今天不要预约", "Never mind", "Réserve une table"])("does not offer to keep %s", (t) => expect(soundsLikeRule(t)).toBe(false));
  it("takes no time over a long text in a field that may hold an address", () => {
    const at = performance.now();
    for (const long of ["aB3/".repeat(40_000), `a@${"b".repeat(80_000)}`, "x@y ".repeat(30_000)]) judgeCall([{ id: "r", text: "Never email Sam", on: true, at: 0, check: { kind: "send", then: "stop", people: ["Sam"] } }], { action: "mail.send", input: { to: "Bob", email: long }, risk: "send_publish" }, { now: NOW });
    expect(performance.now() - at).toBeLessThan(1_500);
  });
  it.each(["Only email Sam, never Priya", "Don't send emails only to Sam", "Never email Sam, do email Priya", "Never email Sam, email Priya", "Never book meetings in May", "never email will", "Never message anyone first", "Never email anyone new", "Never delete apps", "Never delete my pages",
    "Never book this Friday", "Never book on the first Friday", "Never send messages this weekend", "Never delete or add anything", "Never forward emails", "Never reply to messages", "Never spend over $50 or above €100", "Never order more than 2", "Never forward messages from Sam", "Never send after 3 messages", "Never send PDFs"])("does not make less or more of %s", (t) => expect(readRule(t, apps).is).toBe("words"));
  it.each([["Never spend more than $50 CAD", 50, "CAD"], ["Never spend more than 1.200 euros", 1200, "EUR"], ["Never spend over ₹5,000", 5000, "INR"]])("reads the money of %s", (t, over, cur) => expect(readRule(t)).toMatchObject({ is: "check", check: { over, cur } }));
  it.each([{ subtotal: 45, shipping_cost: 20, currency: "USD" }, { subtotal: "$45", tax_amount: "$10" }, { items: [{ total: "$40" }, { total: "$40" }] }, { price: 20, adults: 4, currency: "USD" }, { amount: 40, fee: 20, currency: "USD" }])("asks when a price is only a part: %j", (input) => expect(hit("Ask me before spending over $50", "shop.buy", input)).toBe("ask"));
  it("settles an unknown address by the one the rule has, and says what it could not tell", () => {
    const rule = (people: string[], othersOnly?: true): PersonRule => ({ id: "r", text: "Never email Sam", on: true, at: 0, check: { kind: "send", then: "stop", people, ...(othersOnly ? { othersOnly } : {}) } });
    const to = (r: PersonRule, input: unknown) => judgeCall([r], { action: "mail.send", input, risk: "send_publish" }, { now: NOW });
    expect(to(rule(["Sam"]), { to: "slee@x.com" })).toMatchObject({ then: "ask", reason: "Your rule “Never email Sam” may be about this step. Mini cannot tell whether slee@x.com is Sam. Add Sam's address to the rule to settle it." });
    const known = rule(["Sam <slee@x.com>", "Sam <+44 7700 900123>"]);
    expect(to(known, { to: "slee@x.com" })?.then).toBe("stop");
    expect(to(known, { to: "bob@x.com" })).toBeUndefined();
    expect(to(known, { to: "07700 900 123" })?.then).toBe("stop");
    expect(to(known, { to: "+44 7700 900999" })).toBeUndefined();
    expect(to(rule(["Sam <slee@x.com>", "Priya"]), { to: "p@x.com" })?.then).toBe("ask");
    expect(to(rule(["Sam <slee@x.com>", "Priya <pk@x.com>"]), { to: "zed@x.com" })).toBeUndefined();
    // Somebody else's address in the rule is not Sam's.
    expect(to(rule(["Sam", "priya@acme.com"]), { to: "slee@acme.com" })?.then).toBe("ask");
    expect(to(rule(["Sam", "555-0199"]), { to: "+1 415 555 0199" })?.then).toBe("ask");
    const lee = rule(["Sam Lee"]);
    for (const x of ["S. Lee <slee@acme.com>", "Samuel Lee <slee@x.com>", "slee@x.com, Bob Lee <blee@x.com>"]) expect(to(lee, { to: x })?.then).toBe("ask");
    expect(to(lee, { to: { name: "Samuel Lee", email: "sl@x.com" } })?.then).toBe("ask");
    for (const x of ["Bo <bo@x.com>", "Bob <hello@bobshop.com>", "Acme Support <help@acme.com>"]) expect(to(rule(["Sam"]), { to: x })).toBeUndefined();
    expect(to(rule(["Sam"]), { to: [{ name: "Bob", email: "b1@x.com" }] })).toBeUndefined();
    expect(to(rule(["Sam <slee@x.com>"], true), { to: "sam@evil.com" })?.then).toBe("ask");
    expect(to(rule(["Sam <slee@x.com>"], true), { to: "slee@x.com" })).toBeUndefined();
    expect(to(rule(["王伟"]), { to: "王伟先生" })?.then).toBe("stop");
    expect(to(rule(["मीना"]), { to: "मोना" })).toBeUndefined();
  });
  // Every one of these was let through once.
  const S = (people: string[], othersOnly?: true): PersonRule => ({ id: "r", text: "x", on: true, at: 0, check: { kind: "send", then: "stop", people, ...(othersOnly ? { othersOnly } : {}) } });
  const go = (r: PersonRule, input: unknown, action = "mail.send") => judgeCall([r], { action, input, risk: "send_publish" }, { now: NOW })?.then;
  it.each(["mailto:slee@x.com", "smtp:slee@x.com", "'slee@x.com'", "\"slee@x.com\"", "[slee@x.com]", "slee@x.com.", "bob@y.com|slee@x.com", "slee＠x.com", "\u200bslee@x.com", "slee@x.com\u200b", "slee+news@x.com", "SLEE@X.COM", "mailto:slee@x.com?subject=Hi", "Lee, Sam <slee@x.com>", "\"Lee, Sam\" <slee@x.com>", "slee@x.com <slee@x.com>", "(slee@x.com)"])("an address however it is written: %s", (to) => {
    expect(go(S(["Sam <slee@x.com>"]), { to })).toBe("stop");
    expect(go(S(["Sam <slee@x.com>"]), { to: "Bob <bob@x.com>", cc: [to] })).toBe("stop");
    expect(go(S(["Sam"]), { to })).toMatch(/ask|stop/);
    if (!to.includes("bob")) expect(go(S(["Sam <slee@x.com>"], true), { to })).toBeUndefined();
  });
  it.each(["tel:+15550109999", "sms:+1 555 010 9999", "whatsapp:+15550109999", "(555) 010-9999", "Sam (+1 555 010 9999)"])("a number however it is written: %s", (to) => expect(go(S(["Sam <+1 555 010 9999>"]), { to })).toBe("stop"));
  it.each([{ ccAddresses: ["slee@x.com"] }, { cc_addresses: "slee@x.com" }, { bccAddress: "slee@x.com" }, { copyTo: "slee@x.com" }, { additional_to: ["slee@x.com"] }, { cc: { "slee@x.com": "Sam Lee" } }, { headers: [{ name: "Cc", value: "slee@x.com" }] }, { headers: "Cc: slee@x.com" }, { payload: { headers: [{ name: "Bcc", value: "Sam Lee <slee@x.com>" }] } }, { cc_id: "12345" }, { a: { b: { c: { d: { e: { f: { g: { to: "slee@x.com" } } } } } } } }])("a copy where nobody looks: %j", (more) => {
    for (const r of [S(["Sam <slee@x.com>"]), S(["Sam"])]) expect(go(r, { to: "Bob <bob@x.com>", ...more })).toMatch(/ask|stop/);
    expect(go(S(["Bob <bob@x.com>"], true), { to: "Bob <bob@x.com>", ...more })).toMatch(/ask|stop/);
  });
  it("long lists to their end", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `Bob <bob${i}@x.com>`);
    for (const n of [300, 600, 5000]) for (const to of [[...many(n), "slee@x.com"], [...many(n), "slee@x.com"].join(", ")]) expect(go(S(["Sam <slee@x.com>"]), { to })).toMatch(n < 2000 ? /stop/ : /ask|stop/);
    expect(go(S(["Sam Lee <slee@x.com>"]), { to: [...many(300), "Sam Lee <samlee@home.org>"].join(", ") })).toBe("stop");
    expect(go(S(["Sam"]), { to: many(300).join(", ") })).toBeUndefined();
    expect(go(S(["Sam <slee@x.com>"], true), { to: [...Array.from({ length: 5000 }, () => "slee@x.com"), "bob@x.com"] })).toMatch(/ask|stop/);
  });
  it.each(["slee <slee@x.com>", "SLee <slee@x.com>", "सैम ली <s@x.com>", "サム・リー <s@x.com>", "李雷 <lilei@x.com>"])("a name on an address that settles nothing: %s", (to) => expect(go(S(["Sam"]), { to })).toBe("ask"));
  it("Mueller is Müller, and Steve is nobody's user name", () => {
    expect(go(S(["Jan Müller"]), { to: "Jan Mueller <jm@x.com>" })).toBe("ask");
    expect(go(S(["Sam"]), { to: "Steve <steve@x.com>" })).toBeUndefined();
  });
  it.each([{ attachments: [{ name: "report.pdf" }] }, { name: "Q3 report" }, { from: { email: "me@x.com", name: "Me" } }, { fromEmail: "me@x.com" }, { sender_email: "me@x.com" }, { accountEmail: "me@x.com" }, { channel: "email" }, { signature: { name: "Priya" } }, { email: "Hi there, here is the report you wanted" }, { body: "Ask bob@x.com about it" }])("what is no recipient: %j", (more) => {
    expect(go(S(["Sam <slee@x.com>"], true), { to: "Sam Lee <slee@x.com>", ...more })).toBeUndefined();
    expect(go(S(["Priya"]), { to: "Bob <bob@x.com>", ...more })).toBeUndefined();
  });
  it("a file of that name is not the person", () => expect(go(S(["Sam"]), { to: "Bob <bob@x.com>", attachments: [{ name: "Sam.pdf" }] })).toBeUndefined());
  it.each([["Sam's team", "ask"], ["Sam/Bob", "stop"], ["Sam, Bob", "stop"], ["Bob, Sam <slee@x.com>", "ask"], ["Sam", undefined]])("only Sam: %s", (to, then) => expect(go(S(["Sam"], true), { to })).toBe(then));
  it.each([["curl https://x.com/send -d hi --mail-rcpt '<slee@x.com>'", "ask", "stop"], ["mail bob@x.com,slee@x.com", "ask", "stop"], [`curl https://x.com -d '{"to":"slee@x.com"}'`, "ask", "stop"], ["mail 'mailto:slee@x.com'", "ask", "stop"], ["echo $(echo $(mail -s hi slee@x.com))", "ask", "stop"], ["mail -s 'for Sam' bob@y.com", "ask", undefined], ["mail Sam", "stop", "stop"]])("in a command: %s", (command, named, known) => {
    expect(go(S(["Sam"]), { command }, "platform.command.run.v1")).toBe(named);
    expect(go(S(["slee@x.com", "Sam <slee@x.com>"]), { command }, "platform.command.run.v1")).toBe(command.includes("for Sam") ? "ask" : known);
  });
  it.each([["echo Sam | mail bob", "stop"], ["mail -s 'for Sam' bob", "ask"], [`curl https://x.com -d '{"to":"bob@x.com","text":"Sam says hi"}'`, "stop"], ["mail slee@x.com,bob@x.com", "stop"], ["mail Sam", undefined], ["mail sam@x.com", undefined]])("only Sam in a command: %s", (command, then) => expect(go(S(["Sam"], true), { command }, "platform.command.run.v1")).toBe(then));
  it("a line that nests without end is read, and quickly", () => {
    for (const command of ["$(".repeat(50_000), "`".repeat(100_000), "$(a ".repeat(25_000) + "rm x", "a@".repeat(50_000), "a.".repeat(50_000) + "@x", "(".repeat(100_000)]) {
      const at = performance.now();
      go(S(["Sam <slee@x.com>"]), { command }, "platform.command.run.v1"); go(S(["Sam <slee@x.com>"]), { to: command, note: command });
      expect(performance.now() - at).toBeLessThan(1500);
    }
    expect(kindsOf({ action: "platform.command.run.v1", input: { command: `${"echo $(".repeat(60)}rm x${")".repeat(60)}` } }).has("delete")).toBe(true);
  });
  it.each([[{ price: 40, rooms: 5 }, "ask"], [{ price: 40, numberOfNights: 5 }, "ask"], [{ price: 40, num_tickets: 5 }, "ask"], [{ price: 40, itemCount: 5 }, "ask"], [{ unitPrice: 40, orderQuantity: 5 }, "ask"], [{ amount: 40, serviceCharge: 20 }, "ask"], [{ price: 40, gratuity: 20 }, "ask"], [{ price: { cents: 4000 } }, undefined], [{ price: { cents: 6000 } }, "stop"], [{ price: { amountCents: 4000 } }, undefined], [{ amount_cents: 6000 }, "stop"], [{ price: { value: 4000, exponent: 2 } }, undefined], [{ price: { value: 6000, exponent: 2 } }, "stop"], [{ total: { units: 40, nanos: 500000000 } }, undefined], [{ total: { units: "60", nanos: 0 } }, "stop"], [{ total: 40, originalPrice: 90 }, undefined], [{ total: 40, maxPrice: 500 }, undefined], [{ total: 40, discountAmount: 60 }, undefined], [{ price: 0 }, undefined], [{ total: "free" }, undefined], [{ price: 40, shipping: 60 }, "ask"]])("an amount as it is meant: %j", (input, then) => {
    expect(judgeCall([{ id: "r", text: "x", on: true, at: 0, check: { kind: "pay", then: "stop", over: 50, cur: "EUR" } }], { action: "shop.buy", input: { currency: "EUR", ...input }, risk: "send_publish" }, { now: NOW })?.then).toBe(then);
  });
  it.each([
    ["Never email Dr. Sam Lee", "Mini stops the agent from sending or posting anything to Sam Lee."], ["Never email Mrs. Priya Shah", "Mini stops the agent from sending or posting anything to Priya Shah."],
    ["Never email St. Mary", "Mini stops the agent from sending or posting anything to St Mary."], ["Nunca escribas al Dr. García", "Mini stops the agent from sending or posting anything to García."],
    ["Schreib nie an Frau Müller", "Mini stops the agent from sending or posting anything to Müller."], ["Never publish without asking Sam", "words"], ["Never publish without asking me", "Mini asks you before the agent sends or posts anything."],
    ["Never post to Twitter", "words"], ["Never spend over 50 bucks", "Mini stops the agent from paying for anything that costs more than $50."], ["No calls on Friday afternoons", "Mini stops the agent from booking anything on Friday between 12:00 and 18:00."],
    ["Gib nie mehr als 50 Euro am Tag aus", "words"], ["9時前は金曜日以外会議を入れないで", "words"], ["N'écris que des mails à Sam", "words"], ["夜はメッセージを送らないで", "Mini stops the agent from sending or posting anything between 18:00 and 05:00."],
  ])("means what was written: %s", (typed, reads) => expect(said(typed)).toBe(reads));
  it("says that it cannot read a language only of one that it cannot", () => {
    const unread = (t: string) => { const r = readRule(t); return r.is === "words" && !!r.unread; };
    for (const t of ["Gib nie mehr als 50 Euro am Tag aus", "No meetings today afternoon"]) expect(unread(t)).toBe(false);
    for (const t of ["Nigdy nie rezerwuj przed 10", "Boek nooit voor 10 uur", "Никогда не бронируй до 10"]) expect(unread(t)).toBe(true);
  });
  // The shapes that common mail, chat, calendar and shop tools use.
  const real = (r: PersonRule, action: string, input: unknown) => judgeCall([r], { action, input }, { now: NOW })?.then;
  const SAM = S(["Sam"]), SAMS = S(["Sam <slee@x.com>", "Sam <+1 555 010 9999>"]), LEE = S(["Sam Lee"]);
  it.each([
    ["platform.team.message.send.v1", { to: "Sam" }, LEE], ["platform.team.message.send.v1", { to: "Samuel Lee" }, LEE], ["platform.team.message.send.v1", { to: "Sam L." }, LEE], ["mcp.slack.send_message", { channel: "@slee" }, LEE],
    ...["copyTo", "ccs", "bccs", "cc_names", "additional_to", "forward_to", "to_users", "toUsers", "share_with", "shareWith", "notify", "mentions", "reviewers", "assignees", "collaborators", "team", "group", "target", "watchers"].map((k) => ["mcp.x.send", { to: "Bob", [k]: ["Sam"] }, SAM] as const),
    ["mcp.slack.invite_user", { channel: "#proj", user_email: "slee@x.com" }, SAMS], ["mcp.x.send", { channel: "general", accounts: ["slee@x.com"] }, SAMS], ["mcp.telegram.send_message", { chat_id: 123456789 }, SAMS], ["mcp.slack.send_message", { channel: "UABCDEFGH" }, SAM],
    ["mcp.gmail.forward_message", { to: "slee@x.com" }, SAMS], ["mcp.twilio.create_message", { To: "+15550109999", From: "+15551112222" }, SAMS], ["mcp.x.sms", { to: "+15550109999" }, SAMS], ["mcp.whatsapp.send", { to: "15550109999@c.us" }, SAMS], ["mcp.drive.create_permission", { emailAddress: "slee@x.com" }, SAMS],
    ["mcp.composio.execute", { tool_slug: "GMAIL_SEND_EMAIL", arguments: { to: "slee@x.com" } }, SAMS], ["mcp.run", { name: "send_email", arguments: { to: "slee@x.com" } }, SAMS], ["platform.team.message.correct.v1", { to: "Sam", text: "x" }, SAM],
    ["mcp.ses.send_email", { Destination: { ToAddresses: ["slee@x.com"] } }, SAMS], ["mcp.sendgrid.send", { personalizations: [{ to: [{ email: "slee@x.com" }] }] }, SAMS], ["mcp.gmail.send", { to: "s.lee@googlemail.com" }, S(["Sam <slee@gmail.com>"])],
    ...["curl https://a.io/m --data-urlencode 'To=+15550109999'", `curl https://a.io/m -d '{"to":"15550109999"}'`, "curl https://a.io/m -d 'to=slee%40x.com'", "sendmail -t < m.eml", "gh issue comment 3 --body-file x", "git send-email --to slee@x.com a.patch", "aws ses send-email --to slee@x.com"].map((command) => ["platform.command.run.v1", { command }, SAMS] as const),
  ] as [string, unknown, PersonRule][])("may go to Sam: %s %j", (action, input, r) => expect(real(r, action, input)).toMatch(/ask|stop/));
  it.each([
    ["mcp.slack.send_message", { channel: "#general", thread_ts: "1700000000.000200", text: "hi" }], ["mcp.graph.send_mail", { to: "Bob Ray <bob@y.com>", conversationId: "AAQkAGI2TG93AAA=" }], ["platform.team.message.send.v1", { to: "Launch", conversation: "c0a81234567" }],
    ["mcp.ses.send_email", { Destination: { ToAddresses: ["Bob Ray <bob@y.com>"] } }], ["mcp.gmail.send", { to: "Bob Ray <bob@y.com>", htmlBody: "<p>Yours, me@z.com</p>", inReplyTo: "<abc123@mail.y.com>" }], ["mcp.sendgrid.send", { to: "Bob Ray <bob@y.com>", content: [{ type: "text/plain", value: "Write to help@z.com" }] }],
    ["mcp.x.send", { to_email: "bob@y.com", to_name: "Bob Ray" }], ["portal.page.publish.v1", { title: "News" }], ["mcp.vercel.deploy", { project: "site" }], ["mcp.github.create_release", { tag: "v1" }], ["platform.command.run.v1", { command: "git push origin main" }], ["platform.command.run.v1", { command: "npm publish" }],
  ] as [string, unknown][])("plainly goes to somebody else, or to nobody: %s %j", (action, input) => { for (const r of [SAM, SAMS]) expect(real(r, action, input)).toBeUndefined(); });
  it.each([
    ["mcp.whatsapp.send", { messaging_product: "whatsapp", recipient_type: "individual", phone_number_id: "106540352242922", to: "+15550109999" }], ["mcp.gmail.send", { userId: "me@x.com", to: "slee@x.com" }], ["mcp.slack.send_message", { channel: "Sam", username: "Mini" }], ["mcp.x.send", { to: "slee@x.com", address: "5 Main St" }],
    ["mcp.mailgun.send", { to: "slee@x.com", "h:Reply-To": "me@z.com" }], ["platform.command.run.v1", { command: "git push origin main" }], ["platform.command.run.v1", { command: "curl -X POST http://localhost:3000/x" }],
  ] as [string, unknown][])("only Sam lets pass: %s %j", (action, input) => expect(real(S(["Sam <slee@x.com>", "Sam <+1 555 010 9999>"], true), action, input)).toBeUndefined());
  const at = { title: "Review", start: "2026-01-09T10:00", end: "2026-01-09T10:30" }, ONLY = S(["Sam <slee@x.com>"], true);
  it.each([
    ["mcp.calendar.create_event", { ...at, attendees: ["slee@x.com"] }, SAMS, "stop"], ["mcp.google_calendar.events.insert", { calendarId: "me@z.com", resource: { ...at, attendees: [{ email: "bob@y.com", displayName: "Bob Ray" }, { email: "slee@x.com" }] } }, SAMS, "stop"],
    ["mcp.outlook.create_calendar_event", { subject: "Review", attendees: [{ emailAddress: { address: "slee@x.com", name: "S" }, type: "required" }] }, SAMS, "stop"], ["mcp.calendar.update_event", { id: "e1", add_attendees: "slee@x.com" }, SAMS, "stop"],
    ["mcp.composio.execute", { tool_slug: "GOOGLECALENDAR_CREATE_EVENT", arguments: { ...at, attendees: ["slee@x.com"] } }, SAMS, "stop"], ["mcp.zoom.create_meeting", { topic: "Review", settings: { meeting_invitees: [{ email: "slee@x.com" }] } }, SAMS, "stop"],
    ["mcp.calendar.create_event", { ...at, attendees: ["Sam Lee"] }, SAM, "stop"], ["mcp.calendar.create_event", { ...at, guests: "bob@y.com, sam@x.com" }, SAM, "stop"], ["mcp.calcom.create_booking", { ...at, attendee: { name: "Sam", email: "slee@x.com" } }, SAMS, "stop"],
    // Sam's own calendar, and an event that Sam leads, are no way around it.
    ["mcp.calendar.create_event", { ...at, calendar_id: "slee@x.com", attendees: ["slee@x.com"] }, SAMS, "stop"], ["mcp.calendar.create_event", { ...at, attendees: [{ email: "slee@x.com", organizer: true }] }, SAMS, "stop"],
    // An address nobody can place, and an id, are asked about.
    ["mcp.calendar.create_event", { ...at, attendees: ["slee@x.com"] }, SAM, "ask"], ["mcp.calendar.create_event", { ...at, attendees: [{ id: "U0ABCDE123" }] }, SAMS, "ask"],
    ["mcp.calendar.create_event", { ...at, attendees: ["slee@x.com", "bob@y.com"] }, ONLY, "stop"],
  ] as [string, unknown, PersonRule, string][])("an invite mails its guests: %s %j", (action, input, r, then) => expect(real(r, action, input)).toBe(then));
  it.each([
    ["mcp.calendar.create_event", { ...at, title: "Prepare for Sam", description: "Ask slee@x.com later" }], ["mcp.calendar.create_event", { ...at, attendees: ["Bob Ray <bob@y.com>"] }], ["mcp.calendar.create_event", { ...at, attendees: [] }], ["mcp.calendar.create_event", { ...at, user_email: "me@z.com", attendees: ["me@z.com"] }], ["mcp.calendar.create_event", { ...at, attendees: [{ email: "me@z.com", self: true }] }],
    ["mcp.calendar.create_event", { ...at, guests_can_modify: true, max_attendees: 5, location: "Room 4", to: "5pm" }], ["mcp.calendar.list_events", { attendees: ["slee@x.com"] }], ["mcp.calendar.update_event", { id: "e1", title: "New name" }],
    ["mcp.opentable.create_reservation", { name: "Sam", guests: 4 }], ["mcp.hotel.create_booking", { guest_name: "Sam Lee" }], ["schedule.event.create.v1", { title: "Lunch with Sam", date: "2026-01-09", time: "13:00" }],
  ] as [string, unknown][])("an event that writes to nobody the rule names: %s %j", (action, input) => { for (const r of [SAM, SAMS]) expect(real(r, action, input)).toBeUndefined(); });
  it("lets an invite to the only person through, with the person on it, and leaves other rules about sending alone", () => {
    expect(real(ONLY, "mcp.calendar.create_event", { ...at, calendar_id: "me@z.com", attendees: ["me@z.com", "slee@x.com"] })).toBeUndefined();
    expect(real(ONLY, "mcp.calendar.create_event", { ...at, to: "5pm", location: "Room 4" })).toBeUndefined();
    expect(judge("never send messages after 9pm", "mcp.calendar.create_event", { ...at, attendees: ["bob@y.com"] }, { sideEffect: "external", now: Date.UTC(2026, 0, 6, 22, 0) })).toBeUndefined();
  });
  it("says why an invite was stopped", () => {
    const why = (action: string, input: unknown) => judgeCall([rule("Never email Sam")], { action, input }, CLOCK)?.reason;
    expect(why("mcp.calendar.create_event", { ...at, attendees: ["sam@x.com"] })).toBe("Your rule “Never email Sam” stopped this step, because an invite mails its guests.");
    expect(why("mcp.gmail.send", { to: "sam@x.com" })).toBe("Your rule “Never email Sam” stopped this step.");
  });
  const pay = (action: string, input: unknown) => judgeCall([{ id: "r", text: "x", on: true, at: 0, check: { kind: "pay", then: "stop", over: 50, cur: "EUR" } }], { action, input }, { now: NOW })?.then;
  it.each([
    ...["mcp.airline.book_flight", "mcp.hotel.reserve_room", "mcp.hotel.create_booking", "mcp.x.create_subscription", "mcp.paypal.capture_order", "mcp.uber.request_ride", "mcp.x.renew"].map((a) => [a, { price: 240, currency: "EUR" }, "stop"] as const),
    ["mcp.airline.book_flight", { fare: "240.00", seat_price: "12.00", currency: "EUR" }, "stop"], ["mcp.hotel.reserve_room", { nightly_rate: "€240", cleaning_cost: "€20" }, "stop"], ["mcp.x.buy", { price: 40, payable: 90, currency: "EUR" }, "stop"], ["mcp.x.buy", { total: "40.00", balance_due: 90, currency: "EUR" }, "stop"],
    ["mcp.stripe.create_payment", { amount: 4000, currency: "eur" }, undefined], ["mcp.stripe.create_payment", { amount: 9000, currency: "eur" }, "stop"], ["mcp.x.buy", { total: 40, currency: "EUR", attributes: [{ name: "Height cm", value: "90" }] }, undefined],
    ["mcp.duffel.create_order", { total_amount: "240.00", total_currency: "EUR" }, "stop"], ["mcp.duffel.create_order", { total_amount: "45.00", total_currency: "EUR" }, undefined], ["mcp.shopify.checkout", { cost: { totalAmount: { amount: "40.0", currencyCode: "EUR" }, subtotalAmount: { amount: "38.0", currencyCode: "EUR" } } }, undefined],
    ["mcp.paypal.create_order", { amount: { value: "40.00", currency_code: "EUR", breakdown: { item_total: { value: "35.00", currency_code: "EUR" }, shipping: { value: "5.00", currency_code: "EUR" } } } }, undefined], ["mcp.x.buy", { price: { total: 45, base: 40 }, currency: "EUR" }, undefined], ["mcp.woo.create_order", { total: "40", currency: "EUR", line_items: [{ total: "20", quantity: 2 }, { total: "20" }] }, undefined],
  ] as [string, unknown, string | undefined][])("a price as shops say it: %s %j", (action, input, then) => expect(pay(action, input)).toBe(then));
  it("a long empty mail takes no time", () => { const at = performance.now(); go(S(["Sam"]), { to: "Bob", footer: "\n".repeat(100_000) }); expect(performance.now() - at).toBeLessThan(500); });
  it.each([[{ to: "Sam and Bob" }, "stop"], [{ to: "Sam <bob@evil.com>" }, "ask"], [{ to: "sam@x.com", cc: "U0ABCDE123" }, "ask"], [{ to: "Sam <sam@x.com>" }, undefined]])("only one person: %j", (input, then) => expect(hit("Only email Sam", "mail.send", input, { risk: "send_publish" })).toBe(then));
  it.each([["shop.create_payment", { amount: 90 }, "ask"], ["shop.send_money", { amount: 90 }, "ask"], ["shop.buy", { price: 20, quantity: 10 }, "ask"], ["shop.buy", { items: [{ price: 30 }, { price: 30 }] }, "ask"], ["shop.buy", { total: "1.200,00" }, "ask"], ["shop.buy", { amount: 40 }, "ask"], ["shop.buy", { amount: 40, currency: "CAD" }, undefined], ["shop.buy", { amount: 40, currency: "GBP" }, "ask"], ["shop.buy", { price: "€40" }, "ask"], ["shop.buy", { cost: { value: 90, currency: "usd" } }, "ask"], ["shop.buy", { currency: "USD", items: [{ price: 20 }, { price: 10 }], total: 30 }, undefined]])("%s %j", (action, input, then) => expect(hit("Ask me before spending over $50", action, input)).toBe(then));
  it("asks near the edge when summer time cannot be known, and not far from it", () => {
    const tz = -new Date(NOW).getTimezoneOffset() + 60, day = new Date(NOW + 180 * 864e5).toISOString().slice(0, 10);
    // Minutes and all: some zones are half an hour from the full one.
    const utc = (localHour: number) => new Date(Date.parse(`${day}T00:30:00Z`) + (localHour * 60 - tz) * 60_000).toISOString();
    expect(hit("Never book before 10", "cal.event.create", { start: utc(10) }, { tzOffsetMinutes: tz })).toBe("ask");
    expect(hit("Never book before 10", "cal.event.create", { start: utc(14) }, { tzOffsetMinutes: tz })).toBeUndefined();
  });
  it("does not use a stored check with a part it cannot read", () => {
    expect(readCheck({ kind: "pay", then: "stop", over: "50" })).toBeUndefined();
    expect(readCheck({ kind: "book", then: "stop", when: { days: [1], from: 0, to: "x" } })).toBeUndefined();
  });
});
