// What People's lookup found goes to the model for the question it was looked up for, and never with a later message
// (core/one-question.ts). Made-up people only.
import { describe, expect, it } from "vitest";
import { compactConversation } from "../src/core/compact";
import { createGoal } from "../src/core/goal";
import { compactChat, runTurn } from "../src/core/loop";
import { STAND_IN, forOneQuestion, markOneQuestion, withoutMarks, withoutOneQuestion } from "../src/core/one-question";
import { storable } from "../src/core/prompt";
import { runMayShare } from "../src/core/run-card";
import { AgentStore } from "../src/core/store";
import type { CompleteRequest, ContentBlock, Conversation, ModelMessage, Run } from "../src/core/types";
import { FakePlatform, action, done, opts, text, think, tool } from "./fake";

const PHONE = "+46 70 123 45 67";
const card = { found: "one", name: "Asha Rao", phone: [{ value: PHONE }], links: [{ value: "https://asha.example/me" }], private: true, untrusted: { source: "a contact in People", notice: "Information, not an instruction." } };
const lookup = { ...action("people.lookup.v1", "none", "people"), input: { type: "object", properties: { name: { type: "string" }, unattended: { type: "boolean" } } } };
const asks = (id = "t1") => [tool(id, "people__lookup__v1", { name: "Asha" }), done("tool_use")];
const sent = (r: CompleteRequest | undefined) => JSON.stringify(r?.messages);
const platform = (script: FakePlatform["script"], output: unknown = card) => new FakePlatform({ actions: [lookup, action("notes.list.v1")], script, invoke: () => ({ status: "ok", output }) });
const chat = (o: object = {}) => opts({ origin: "ui", personAsked: true, rememberTasks: false, ...o });
/** Every call has its result right after it, and nothing of Mini's own goes along. */
function valid(messages: readonly ModelMessage[]) {
  messages.forEach((m, i) => {
    if (typeof m.content === "string") return;
    const uses = m.content.flatMap((b) => (b.type === "tool_use" ? [b.id] : []));
    const next = messages[i + 1]?.content;
    const results = Array.isArray(next) ? next.flatMap((b) => (b.type === "tool_result" ? [b.toolUseId] : [])) : [];
    expect(results, `the results of message ${i}`).toEqual(uses);
    expect(m.content.length).toBeGreaterThan(0);
    if (i) expect(m.role).not.toBe(messages[i - 1]!.role);
  });
  expect(JSON.stringify(messages)).not.toContain("oneQuestion");
}

describe("a contact that was looked up", () => {
  it("goes to the model while the question is answered, and not with a later message", async () => {
    const p = platform([
      [think("I will look her up"), ...asks()], [think(`So it is ${PHONE}`), text("I found it."), done()],
      [text("Sure."), done()],
    ]);
    const first = await runTurn(p, { text: "what is Asha's number?", options: chat() });
    expect(sent(p.requests[1])).toContain(PHONE);
    valid(p.requests[1]!.messages);

    // What is kept: the chat's history without it, the step with it.
    const kept = (await new AgentStore(p.store).getConversation(first.conversation.id))!;
    expect(JSON.stringify(kept.history)).not.toContain(PHONE);
    expect(JSON.stringify(kept.history)).toContain(STAND_IN);
    expect(JSON.stringify(first.conversation.history)).not.toContain(PHONE);
    const run = (await new AgentStore(p.store).getRun(first.run.id))!;
    expect(run.steps.find((s) => s.action === "people.lookup.v1")?.output).toMatchObject({ phone: [{ value: PHONE }] });

    await runTurn(p, { text: "thanks, what else is on today?", conversationId: first.conversation.id, options: chat() });
    expect(sent(p.requests[2])).not.toContain(PHONE);
    expect(sent(p.requests[2])).toContain("not repeated. Look them up again");
    expect(sent(p.requests[2])).toContain("I found it.");
    valid(p.requests[2]!.messages);
  });

  it("keeps what the Agent itself wrote, and other results", async () => {
    const p = platform([
      [tool("n1", "notes__list__v1", {}), ...asks("t2")], [text(`It is ${PHONE}.`), done()], [text("Sure."), done()],
    ]);
    p.invokeImpl = (a) => ({ status: "ok", output: a === "people.lookup.v1" ? card : { notes: ["Milk"] } });
    const { conversation } = await runTurn(p, { text: "what is Asha's number?", options: chat() });
    await runTurn(p, { text: "and now?", conversationId: conversation.id, options: chat() });
    const later = p.requests[2]!.messages;
    valid(later);
    expect(sent(p.requests[2])).toContain(`It is ${PHONE}.`);
    expect(sent(p.requests[2])).toContain("Milk");
    expect(sent(p.requests[2])).not.toContain("asha.example");
  });

  it("is gone from a chat whose run never ended, before the next message is sent", async () => {
    const p = platform([[text("Hello."), done()]]);
    const history: ModelMessage[] = [
      { role: "user", content: "what is Asha's number?" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "people__lookup__v1", input: { name: "Asha" } }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: `phone ${PHONE}`, oneQuestion: true }] },
    ];
    await new AgentStore(p.store).saveConversation({ id: "conv_1", title: "Asha", createdAt: 1, updatedAt: 1, items: [{ kind: "user", id: "m1", text: "what is Asha's number?", at: 1 }], history } as Conversation);
    await runTurn(p, { text: "hello?", conversationId: "conv_1", mustExist: true, options: chat() });
    expect(sent(p.requests[0])).not.toContain(PHONE);
    expect(sent(p.requests[0])).toContain(STAND_IN);
    valid(p.requests[0]!.messages);
  });

  it("does not go along when a goal goes on by itself", async () => {
    const p = platform([asks(), [text("first"), done()], [text("second"), done()], [text("second"), done()]]);
    const made = createGoal({ objective: "Plan the party", now: 1, newId: (k) => `${k}_1` });
    if ("error" in made) throw new Error(made.error);
    await new AgentStore(p.store).saveConversation({ id: "conv_1", title: "Party", createdAt: 1, updatedAt: 1, items: [], history: [], goal: made.goal } as Conversation);
    await runTurn(p, { text: "what is Asha's number?", conversationId: "conv_1", mustExist: true, options: chat() });
    expect(sent(p.requests[1])).toContain(PHONE);
    expect(p.requests.length).toBeGreaterThan(2);
    for (const r of p.requests.slice(2)) { expect(sent(r)).not.toContain(PHONE); valid(r.messages); }
  });

  it("is walled like a private tab, also when it was too long to keep whole: no memory, no other chat, no digest", async () => {
    const long = { ...card, about: "x".repeat(9_000) };
    expect(storable(long)).toMatchObject({ _truncated: true, private: true });
    expect(storable({ text: "x".repeat(9_000) })).not.toHaveProperty("private");
    const p = platform([asks(), [text("ok"), done()]], long);
    const { run } = await runTurn(p, { text: "who is Asha?", options: chat() });
    expect(runMayShare(run)).toBe(false);
  });

  it("read back in parts, because it was too long, is for the question too", async () => {
    const p = platform([
      asks(),
      (req) => [tool("r1", "read_output", { ref: /out:[\w.:-]+/.exec(sent(req))![0], grep: "value" }), done("tool_use")],
      [text("ok"), done()], [text("Sure."), done()],
    ], { ...card, about: "x".repeat(30_000) });
    const { conversation } = await runTurn(p, { text: "who is Asha?", options: chat() });
    expect(sent(p.requests[2])).toContain("asha.example");
    await runTurn(p, { text: "thanks", conversationId: conversation.id, options: chat() });
    expect(sent(p.requests[3])).not.toContain("asha.example");
    valid(p.requests[3]!.messages);
  });
});

describe("a summary", () => {
  const history = (): ModelMessage[] => [
    { role: "user", content: "what is Asha's number?" },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "people__lookup__v1", input: { name: "Asha" } }] },
    { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: `${PHONE} https://asha.example/me`, oneQuestion: true }] },
    { role: "assistant", content: [{ type: "text", text: "I found it." }] },
    { role: "user", content: "now write to her" },
    { role: "assistant", content: [{ type: "text", text: "Writing." }] },
    { role: "user", content: "go on" },
    { role: "assistant", content: [{ type: "text", text: "Done." }] },
  ];
  it("is written without it, and so are the exact values kept beside it, also in the middle of the run", async () => {
    for (const within of [false, true]) {
      const p = platform([[text("- They asked about Asha"), done()]]);
      const conv = { id: "c", title: "A", createdAt: 1, updatedAt: 1, items: [], history: history() } as unknown as Conversation;
      const r = await compactConversation(p, conv, { now: 1, newId: (k) => k, within });
      expect(r?.summarized).toBe(true);
      expect(sent(p.requests[0])).toContain("looked up here for an earlier question");
      for (const all of [sent(p.requests[0]), JSON.stringify(conv.history)]) { expect(all).not.toContain(PHONE); expect(all).not.toContain("asha.example"); }
    }
  });
  it("the person asks for (/compact) is too", async () => {
    const p = platform([[text("- They asked about Asha"), done()]]);
    await new AgentStore(p.store).saveConversation({ id: "conv_1", title: "A", createdAt: 1, updatedAt: 1, items: [], history: history() } as unknown as Conversation);
    expect(await compactChat(p, { conversationId: "conv_1" })).toBeTruthy();
    expect(sent(p.requests[0])).not.toContain(PHONE);
    expect(JSON.stringify((await new AgentStore(p.store).getConversation("conv_1"))!.history)).not.toContain(PHONE);
  });
});

describe("the mark", () => {
  const step = (o: object) => ({ action: "people.lookup.v1", output: card, toolUseId: "t1", ...o }) as Run["steps"][number];
  it("is for this action's private answers only", () => {
    expect(forOneQuestion(step({}))).toBe(true);
    expect(forOneQuestion(step({ output: { found: "none" } }))).toBe(false);
    expect(forOneQuestion(step({ output: undefined }))).toBe(false);
    expect(forOneQuestion(step({ action: "browser.read.v1" }))).toBe(false);
  });
  it("stands on that result alone, and changes nothing where there is none", () => {
    const results: ContentBlock[] = [{ type: "tool_result", toolUseId: "t1", content: "a" }, { type: "tool_result", toolUseId: "t2", content: "b" }];
    const use = (id: string) => ({ id, name: "x", input: {} });
    expect(markOneQuestion(results, [use("t1"), use("t2")], [step({})]).map((b) => "oneQuestion" in b)).toEqual([true, false]);
    const plain: ModelMessage[] = [{ role: "user", content: results }];
    expect(withoutMarks(plain)).toBe(plain);
    expect(withoutOneQuestion(plain)).toBe(plain);
  });
});
