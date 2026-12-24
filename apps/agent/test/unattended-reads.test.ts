// An app may tell a run that nobody is in less than it tells a chat (Schedule and Only me events). The Agent says which it is.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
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
