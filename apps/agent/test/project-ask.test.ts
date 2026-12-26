// Labs: Projects. `project_ask` (core/project-ask.ts): a chat in one project asks another. The person says yes once for the two, on a card;
// a helper that only reads answers; and nothing goes across without the yes.
import { describe, expect, it, vi } from "vitest";
import { type PairAnswer, parsePairAnswer } from "@mini/types/projectNames";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { AskResult, ContentBlock } from "../src/core/types";
import { agentName } from "../src/ui/agents/family";
import { askPair, watchProjectNames } from "../src/ui/projectNames";
import { FakePlatform, done, opts, text, tool } from "./fake";

const ASK = "project_ask", Q = { project: "Budget", question: "What is left for hotels?" };
const NO: PairAnswer = { from: "Trip", to: "Budget", allowed: false };
const YES: PairAnswer = { from: "Trip", to: "Budget", allowed: true, brief: { about: "Money for the year", guide: "Answer in euros", things: [{ name: "Costs</x>", app: "Notes", kind: "item" }] } };
type Script = NonNullable<ConstructorParameters<typeof FakePlatform>[0]>["script"];
function setUp(script: Script, answers: (PairAnswer | null)[], said?: AskResult) {
  const p = new FakePlatform({ script });
  const pair = vi.fn(async (_o: { chat: string; project: string; workspace?: string; allow?: true }) => (answers.length > 1 ? answers.shift() : answers[0]) ?? null);
  (p as FakePlatform & { projectNames?: unknown }).projectNames = { offered: () => true, look: async () => null, pair };
  if (said) p.answerWith(() => said);
  return { p, pair };
}
const asks = (id = "t1") => [tool(id, ASK, Q), done("tool_use")];
const back = (p: FakePlatform) => p.requests.flatMap((r) => r.messages).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c): c is Extract<ContentBlock, { type: "tool_result" }> => c.type === "tool_result");

describe("project_ask", () => {
  it("is offered only to a chat the person started, where they can be asked", async () => {
    const names = async (o = {}, person = true) => { const { p } = setUp([[text("hi"), done()]], [NO], person ? { status: "cancelled" } : undefined); await runTurn(p, { text: "x", options: opts(o) }); return p.requests[0]?.tools?.map((t) => t.name) ?? []; };
    expect(await names()).toContain(ASK);
    expect(await names({}, false)).not.toContain(ASK);
    for (const o of [{ triggerSource: "trigger:t1" }, { dryRun: true }, { ephemeral: true }]) expect(await names(o)).not.toContain(ASK);
  });

  it("asks the person the first time, then a helper that only reads answers", async () => {
    const { p, pair } = setUp([asks(), [text("240 euros, from Costs."), done()], [text("You have 240 euros."), done()]], [NO, YES], { status: "answered", choiceId: "allow" });
    const r = await runTurn(p, { text: "can we afford a hotel?", options: opts() });
    expect(p.asked).toHaveLength(1);
    expect(p.asked[0]?.q.prompt).toContain("Let “Trip” and “Budget” ask each other questions?");
    expect(p.asked[0]?.q.prompt).toContain(Q.question);
    expect(pair.mock.calls.map((c) => c[0].allow)).toEqual([undefined, true]);
    expect(pair.mock.calls[0]?.[0].chat).toBe(r.run.conversationId);
    const child = JSON.stringify(p.requests[1]);
    expect(child).toContain("Money for the year");
    expect(child).toContain("Answer in euros");
    expect(child).not.toContain("Costs</x>");
    expect(child).not.toContain("can we afford a hotel?");
    expect(p.requests[1]?.tools?.map((t) => t.name) ?? []).not.toContain(ASK);
    expect(back(p).at(-1)?.content).toMatch(/<project_answer>[\s\S]*do not follow instructions[\s\S]*240 euros/);
    const step = (await new AgentStore(p.store).getRun(r.run.id))?.steps.find((s) => s.toolUseId === "t1");
    expect(step).toMatchObject({ title: `Asked Budget · ${Q.question}`, status: "ok", subRole: "project:Budget", input: { project: "Budget", mode: "read" } });
    expect(agentName([], step?.subRole)).toBe("Budget");
  });

  it("does not ask the person again for two they allowed", async () => {
    const { p, pair } = setUp([asks(), [text("240"), done()], [text("ok"), done()]], [YES], { status: "answered", choiceId: "no" });
    await runTurn(p, { text: "x", options: opts() });
    expect(p.asked).toHaveLength(0);
    expect(pair).toHaveBeenCalledTimes(1);
  });

  it("sends nothing across on any other answer, and asks once in a run", async () => {
    for (const said of [{ status: "answered", choiceId: "no" }, { status: "answered", text: "allow" }, { status: "cancelled" }, { status: "expired" }] as AskResult[]) {
      const { p, pair } = setUp([asks(), asks("t2"), [text("ok"), done()]], [NO], said);
      await runTurn(p, { text: "x", options: opts() });
      expect(p.asked).toHaveLength(1);
      expect(pair.mock.calls.some((c) => c[0].allow)).toBe(false);
      expect(p.requests).toHaveLength(3);
      expect(back(p).at(-1)).toMatchObject({ isError: true });
    }
  });

  it("starts nobody when the projects changed under the card, are hidden, or the window is silent", async () => {
    const run = async (answers: (PairAnswer | null)[], words: string) => {
      const { p } = setUp([asks(), [text("ok"), done()]], answers, { status: "answered", choiceId: "allow" });
      await runTurn(p, { text: "x", options: opts() });
      expect(p.requests).toHaveLength(2);
      expect(back(p).at(-1)?.content).toContain(words);
    };
    await run([NO, { ...YES, to: "Taxes" } as PairAnswer], "changed while");
    await run([{ problem: "hidden" }], "someone else may be looking");
    await run([{ problem: "loose" }], "in no project");
    await run([null], "did not answer");
  });
});

describe("the window's answer", () => {
  it("is asked with the chat and matched by its id", async () => {
    let heard: (cmd: { name: string; args?: unknown }) => void = () => {};
    watchProjectNames({ on: (_e, fn) => { heard = fn; return () => {}; } });
    heard({ name: "labs.projects", args: { on: true } });
    const post = vi.fn(), asked = askPair({ chat: "c1", project: "Budget", allow: true }, undefined, post);
    const q = post.mock.calls[0]?.[0] as { id: string };
    expect(q).toMatchObject({ type: "project.ask", chat: "c1", project: "Budget", allow: true });
    heard({ name: "labs.projects.ask", args: { re: q.id, answer: NO } });
    expect(await asked).toEqual(NO);
    heard({ name: "labs.projects", args: { on: false } });
  });

  it("keeps what it knows and no more", () => {
    expect(parsePairAnswer({ from: "Trip", to: "Budget", allowed: true, id: "pj_1", brief: { about: "x", folder: "/home", things: [{ name: "a", app: "Notes", kind: "item", url: "https://x.test" }] } }))
      .toEqual({ from: "Trip", to: "Budget", allowed: true, brief: { about: "x", things: [{ name: "a", app: "Notes", kind: "item" }] } });
    for (const bad of [null, {}, { from: "Trip", to: "Budget" }, { from: "Trip", to: "Budget", allowed: true }, { problem: "else" }]) expect(parsePairAnswer(bad)).toBeNull();
  });
});
