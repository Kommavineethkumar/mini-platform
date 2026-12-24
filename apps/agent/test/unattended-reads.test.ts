// An app may tell a run that nobody is in less than it tells a chat (Schedule and Only me events). The Agent says which it is.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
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
  it("a chat the person is in never says it", async () => {
    expect(await sent({ from: "2026-12-24" })).toEqual([{ from: "2026-12-24" }, {}]);
    expect(await sent({ unattended: true })).toEqual([{}, {}]);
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
    expect(await said()).toEqual([["testing.run.v1", true], ["notes.make.v1", undefined]]);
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
