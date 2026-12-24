// An app may tell a run that nobody is in less than it tells a chat (Schedule and Only me events), and People tells only a chat in
// which the person asks. The Agent says which it is.
import { describe, expect, it } from "vitest";
import { askedByPerson, sayAttended } from "../src/core/asked";
import { createGoal } from "../src/core/goal";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const events = { ...action("schedule.events.list.v1", "none", "schedule"), input: { type: "object", properties: { from: { type: "string" }, unattended: { type: "boolean" } } } };
const sent = async (input: unknown, o: Record<string, unknown> = {}) => {
  const p = new FakePlatform({ actions: [events, action("notes.list.v1", "none", "notes")], script: [[tool("t1", "schedule__events__list__v1", input), done("tool_use")], [tool("t2", "notes__list__v1", {}), done("tool_use")], [text("ok"), done()]] });
  await runTurn(p, { text: "what is on", options: opts(o) });
  return p.invocations.map((i) => i.input);
};

describe("a run that nobody is in", () => {
  it("says so to an action that asks, whatever the model wrote, and to no other", async () => {
    expect(await sent({ from: "2026-12-24" }, { origin: "worker" })).toEqual([{ from: "2026-12-24", unattended: true }, {}]);
    expect(await sent({ unattended: false }, { origin: "worker" })).toEqual([{ unattended: true }, {}]);
  });
  it("the person's own chat says the opposite, whatever the model wrote, and only to an action that asks", async () => {
    expect(await sent({ from: "2026-12-24" }, { origin: "ui", personAsked: true })).toEqual([{ from: "2026-12-24", unattended: false }, {}]);
    expect(await sent({ unattended: true }, { origin: "ui", personAsked: true })).toEqual([{ unattended: false }, {}]);
  });
});

describe("a run in the window that the person did not just ask for", () => {
  const ui = { origin: "ui" as const }, own = { sub: false, driven: false };
  it("says neither, and leaves out what the model wrote", () => {
    expect(sayAttended({ name: "Asha", unattended: false }, ui, false)).toEqual({ name: "Asha" });
    expect(sayAttended({ unattended: false }, { origin: "worker" }, true)).toEqual({ unattended: true });
  });
  it("is each of these", () => {
    expect(askedByPerson(ui, {}, { personAsked: true }, own)).toBe(true);
    // Nobody said that the person sent it: a prompt another app handed over ready to send, or a kind of run nobody thought of.
    for (const personAsked of [undefined, false]) expect(askedByPerson(ui, {}, { personAsked }, own)).toBe(false);
    const mail = { messageId: "m" } as never, work = { taskId: "t" } as never;
    for (const [why, chat, options, how] of [
      ["a message on a schedule", {}, { cause: { kind: "schedule" } }, own],
      ["a trigger", {}, { triggerSource: "playground" }, own],
      ["new mail", {}, { mail }, own], ["a task from the team", {}, { work }, own],
      ["the night crew", {}, { rulesNarrowed: true }, own],
      ["a bot in the chat", {}, { roleSpec: { id: "bot:b1" } as never }, own],
      ["a bot's chat", { bot: true }, {}, own], ["a mail chat", { mailOf: "b1" }, {}, own], ["a task's chat", { workOf: "b1" }, {}, own],
      ["a sub-agent", {}, {}, { sub: true, driven: false }], ["a goal it goes on with by itself", {}, {}, { sub: false, driven: true }],
    ] as const) expect(askedByPerson(ui, chat, { personAsked: true, ...options } as never, how), why).toBe(false);
    expect(askedByPerson({ origin: "worker" }, {}, { personAsked: true }, own)).toBe(false);
  });

  // It is not offered there at all (tools.ts `filterActions`), and a model that calls it all the same reaches nobody. The one that
  // goes on toward a goal keeps the tools it began with, and People refuses the call, which says neither.
  const lookup = { ...action("people.lookup.v1", "none", "people"), input: { type: "object", properties: { name: { type: "string" }, unattended: { type: "boolean" } } } };
  const asks = [tool("t1", "people__lookup__v1", { name: "Asha", unattended: false }), done("tool_use")];
  const calls = (p: FakePlatform) => p.invocations.filter((i) => i.action === "people.lookup.v1").map((i) => i.input);

  it("a message the person left on a schedule", async () => {
    const p = new FakePlatform({ actions: [lookup], script: [asks, [text("ok"), done()]] });
    await runTurn(p, { text: "who is Asha", options: opts({ origin: "ui", personAsked: true, cause: { kind: "schedule", ref: "s1" } }) });
    expect(calls(p)).toEqual([]);
  });
  it("a chat with a bot, even when the person writes in it", async () => {
    const p = new FakePlatform({ actions: [lookup], script: [asks, [text("ok"), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "bot_1", title: "Post", createdAt: 1, updatedAt: 1, items: [], history: [], bot: true, botMode: "read" } as Conversation);
    await runTurn(p, { text: "who is Asha", conversationId: "bot_1", mustExist: true, options: opts({ origin: "ui", personAsked: true, mode: "read" }) });
    expect(calls(p)).toEqual([]);
  });
  it("a run that goes on by itself toward a goal, from when it does", async () => {
    const p = new FakePlatform({ actions: [lookup], script: [asks, [text("first"), done()], asks, [text("second"), done()], [text("second"), done()]] });
    const made = createGoal({ objective: "Plan the party", now: 1, newId: (k) => `${k}_1` });
    if ("error" in made) throw new Error(made.error);
    await new AgentStore(p.store).saveConversation({ id: "conv_1", title: "Party", createdAt: 1, updatedAt: 1, items: [], history: [], goal: made.goal } as Conversation);
    await runTurn(p, { text: "who is Asha", conversationId: "conv_1", mustExist: true, options: opts({ origin: "ui", personAsked: true }) });
    expect(calls(p)).toEqual([{ name: "Asha", unattended: false }, { name: "Asha" }]);
  });
  it("a sub-agent of the person's chat, while the chat itself may ask", async () => {
    const p = new FakePlatform({ actions: [lookup], script: [
      [tool("t0", "people__lookup__v1", { name: "Asha" }), tool("d1", "delegate", { task: "Find out who Asha is", mode: "read" }), done("tool_use")],
      asks, [text("done"), done()], [text("ok"), done()],
    ] });
    await runTurn(p, { text: "who is Asha", options: opts({ origin: "ui", personAsked: true }) });
    expect(calls(p)).toEqual([{ name: "Asha", unattended: false }]);
  });
});

describe("an action that asks the person before every run", () => {
  const run = { ...action("testing.run.v1", "external", "tests"), asks: "every-time" as const, input: { type: "object", properties: { collection: { type: "string" } } } };
  const said = async (o: Record<string, unknown> = {}, input: unknown = { collection: "Orders" }) => {
    const p = new FakePlatform({ actions: [run, action("notes.make.v1", "local", "notes")], script: [[tool("t1", "testing__run__v1", input), done("tool_use")], [tool("t2", "notes__make__v1", {}), done("tool_use")], [text("ok"), done()]] });
    await runTurn(p, { text: "run my tests", options: opts({ mode: "full", ...o }) });
    return p.invocations.map((i, n) => [i.action, p.extras[n]?.attended]);
  };
  it("hears that the person is there from their own open chat, and no other action does", async () => {
    expect(await said({ personAsked: true })).toEqual([["testing.run.v1", true], ["notes.make.v1", undefined]]);
    // Words the person did not send themselves are not theirs (core/session.ts `Queued.asked`).
    expect((await said())[0]).toEqual(["testing.run.v1", undefined]);
  });
  it("hears nothing from a schedule, a worker or work somebody else started, whatever the model wrote", async () => {
    for (const o of [{ origin: "worker" }, { triggerSource: "schedule:1" }, { triggerSource: "handoff:b" }]) expect((await said(o))[0]).toEqual(["testing.run.v1", undefined]);
    expect((await said({ origin: "worker" }, { collection: "Orders", attended: true })).every(([, there]) => there !== true)).toBe(true);
  });
  it("hears nothing from a helper of the Agent, nor in a bot's chat", async () => {
    const helper = new FakePlatform({ actions: [run], script: [[tool("d", "delegate", { task: "Run the Orders tests" }), done("tool_use")], [tool("t1", "testing__run__v1", { collection: "Orders" }), done("tool_use")], [text("ok"), done()], [text("ok"), done()]] });
    await runTurn(helper, { text: "have them run", options: opts({ mode: "full" }) });
    expect([helper.invocations.map((i) => i.action), helper.extras.map((e) => e?.attended)]).toEqual([["testing.run.v1"], [undefined]]);
    const bot = new FakePlatform({ actions: [run], script: [[tool("t1", "testing__run__v1", { collection: "Orders" }), done("tool_use")], [text("ok"), done()]] });
    await new AgentStore(bot.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
    await runTurn(bot, { conversationId: "bot", text: "run them", options: opts({ mode: "full" }) });
    expect([bot.invocations.map((i) => i.action), bot.extras.map((e) => e?.attended)]).toEqual([["testing.run.v1"], [undefined]]);
  });
});
