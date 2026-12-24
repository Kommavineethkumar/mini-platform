// What the Agent finds in what an app keeps for the person's own questions goes to the model for that one question only
// (core/one-question.ts): not with the next message, not in a summary, and not by way of an output that was kept aside.
import { describe, expect, it } from "vitest";
import { forkConversation } from "../src/core/branch";
import { compactConversation } from "../src/core/compact";
import { compactChat, runTurn } from "../src/core/loop";
import { STAND_IN, STAND_IN_READING, markOneQuestion, withoutOneQuestion } from "../src/core/one-question";
import { resumeRun } from "../src/core/resume";
import { AgentStore } from "../src/core/store";
import type { ActionInfo, CompleteRequest, ContentBlock, Conversation, ModelMessage, RunOptions } from "../src/core/types";
import { FakePlatform, action, done, opts, text, think, tool, type Script } from "./fake";

const FOUND = "The tide turns at four, says the harbour log.";
const look: ActionInfo = { ...action("articles.look.v1", "none", "articles"), input: { type: "object", properties: { query: { type: "string" }, unattended: { type: "boolean" } } } };
const notes = action("notes.list.v1", "none", "notes");
const LOOK = "articles__look__v1";
const looks = (): Script => [tool("a", LOOK, { query: "tides" }), done("tool_use")];
const answer: Script = [text("At four."), done()];
const asked = (o: Partial<RunOptions> = {}) => opts({ personAsked: true, ...o });
const platform = (script: Script[], found: unknown = { text: FOUND, private: true }) => new FakePlatform({ actions: [look, notes], script, invoke: (id) => ({ status: "ok", output: id === look.id ? found : { notes: ["Milk"] } }) });
const has = (v: unknown, s = FOUND) => JSON.stringify(v).includes(s);
const stored = async (p: FakePlatform, id: string) => (await new AgentStore(p.store).getConversation(id)) as Conversation;
const blocks = (h: readonly ModelMessage[]): ContentBlock[] => h.flatMap((m) => (typeof m.content === "string" ? [] : m.content));
/** Every call has its result in the message right after it, and every result its call: what each provider asks for. */
function paired(history: readonly ModelMessage[]) {
  const ids = (m: ModelMessage | undefined, type: "tool_use" | "tool_result") => (m && typeof m.content !== "string" ? m.content : []).flatMap((b) => (b.type === "tool_use" && type === b.type ? [b.id] : b.type === "tool_result" && type === b.type ? [b.toolUseId] : []));
  history.forEach((m, i) => { if (m.role === "assistant") expect(ids(history[i + 1], "tool_result")).toEqual(ids(m, "tool_use")); });
  expect(history.every((m) => m.content.length > 0)).toBe(true);
}
/** The next message in the chat, and what goes to the model with it. */
async function next(p: FakePlatform, conversationId: string, o: Partial<RunOptions> = {}): Promise<CompleteRequest> {
  const n = p.requests.length;
  p.script[n] = [text("ok"), done()];
  await runTurn(p, { text: "and the bread?", conversationId, options: asked(o) });
  const req = p.requests[n];
  if (!req) throw new Error("nothing was sent");
  paired(req.messages);
  expect(has(req)).toBe(false);
  return req;
}
/** What was in storage when the model was asked for the `n`th time: Mini closed there. */
async function closedAt(n: number, script: Script[]) {
  const p = platform(script);
  let cut: FakePlatform["store"] | undefined, runId = "";
  p.gate = async () => { if (p.requests.length !== n || cut) return; cut = new (p.store.constructor as new () => FakePlatform["store"])(); cut.data = structuredClone(p.store.data); };
  const { conversation } = await runTurn(p, { text: "when does the tide turn?", options: asked(), onRun: (r) => { runId = r.id; } });
  if (!cut) throw new Error("never closed");
  // Its owner is long gone, so the chat is free for another run.
  const store = new AgentStore(cut), left = await store.getRun(runId);
  if (!left) throw new Error("nothing was left");
  await cut.set(`run:${runId}`, { ...left, status: "interrupted" });
  await cut.set(`conv:${conversation.id}`, { ...(await store.getConversation(conversation.id)), lastStatus: "interrupted" });
  p.store = cut; p.gate = undefined; p.requests = []; p.invocations = []; p.script = [];
  return { p, runId, id: conversation.id };
}

describe("what was found for a question", () => {
  it("is there while the run lasts, and gone from the chat when it has finished", async () => {
    const p = platform([looks(), [tool("b", "notes__list__v1", {}), done("tool_use")], answer]);
    const { run, conversation } = await runTurn(p, { text: "when does the tide turn?", options: asked() });
    expect(p.requests.map((r) => has(r))).toEqual([false, true, true]);
    expect(p.requests.some((r) => has(r, "oneQuestion"))).toBe(false);
    for (const c of [conversation, await stored(p, conversation.id)]) { expect(has(c)).toBe(false); expect(has(c, "oneQuestion")).toBe(false); paired(c.history); }
    const req = await next(p, conversation.id);
    // The call has a note for its result, what other actions answered is left alone, and the answer stays.
    expect(blocks(req.messages).filter((b) => b.type === "tool_result").map((b) => b.content)).toEqual([STAND_IN_READING, expect.stringContaining("Milk")]);
    expect(has(req, "At four.")).toBe(true);
    // The person can still see on this device what was found.
    expect(has(run.steps)).toBe(true);
  });
  it("is gone when the run was stopped or failed", async () => {
    const stop = new AbortController();
    const stopped = platform([looks(), () => { stop.abort(); return [text("At"), done()]; }]);
    const failed = platform([looks(), () => { throw new Error("The model is gone."); }]);
    const a = await runTurn(stopped, { text: "tides?", options: asked(), signal: stop.signal });
    const b = await runTurn(failed, { text: "tides?", options: asked() });
    const c = platform([looks()]);
    const limited = await runTurn(c, { text: "tides?", options: asked({ maxSteps: 1 }) });
    expect([a.run.status, b.run.status, limited.run.reason]).toEqual(["stopped", "error", "max_steps"]);
    for (const [p, r] of [[stopped, a], [failed, b], [c, limited]] as const) {
      expect(has(await stored(p, r.conversation.id))).toBe(false);
      await next(p, r.conversation.id);
    }
  });
  it("is gone with the next message when Mini closed in the middle, and still there when that run goes on", async () => {
    const script = () => [looks(), [tool("b", "notes__list__v1", {}), done("tool_use")] as Script, answer];
    const left = await closedAt(2, script());
    expect(has(await stored(left.p, left.id))).toBe(true);
    await next(left.p, left.id);
    expect(has(await stored(left.p, left.id))).toBe(false);

    const again = await closedAt(2, script());
    again.p.answerWith((q) => ({ status: "answered", choiceId: q.choices?.at(-1)?.id ?? "" }) as never);
    again.p.script = [answer];
    await resumeRun(again.p, again.runId);
    expect(again.p.requests.map((r) => [has(r), has(r, "oneQuestion")])).toEqual([[true, false]]);
    expect(has(await stored(again.p, again.id))).toBe(false);
  });
  it("takes the reasoning that read it along, and no other", async () => {
    const p = platform([[think("I should look."), ...(looks() as [])], [think(`It says: ${FOUND}`, "sig2"), tool("b", "notes__list__v1", {}), done("tool_use")], answer]);
    const { conversation } = await runTurn(p, { text: "tides?", options: asked({ thinking: "on" }) });
    // The provider gets it back unchanged while the run lasts.
    expect(blocks(p.requests[2]?.messages ?? []).filter((b) => b.type === "thinking")).toEqual([{ type: "thinking", thinking: "I should look.", signature: "sig" }, { type: "thinking", thinking: `It says: ${FOUND}`, signature: "sig2" }]);
    const req = await next(p, conversation.id, { thinking: "on" });
    expect(blocks(req.messages).filter((b) => b.type === "thinking")).toHaveLength(1);
  });
  it("a long one that was kept aside is read back by its own run only", async () => {
    const long = { text: `${"Nothing here. ".repeat(3000)}${FOUND}${" Nor here.".repeat(3000)}`, private: true };
    const ref = (req: CompleteRequest) => /out:[\w.-]+:[\w.-]+/.exec(JSON.stringify(req.messages))?.[0] ?? "";
    let kept = "";
    const p = platform([
      looks(),
      (req) => { kept = ref(req); return [tool("b", "read_output", { ref: kept, grep: "tide turns" }), done("tool_use")]; },
      // A helper is given the ref in its task.
      () => [tool("c", "delegate", { task: `Read ${kept}`, mode: "read" }), done("tool_use")],
      () => [tool("d", "read_output", { ref: kept, grep: "tide turns" }), done("tool_use")],
      [text("It is closed to me."), done()],
      answer,
    ], long);
    const { conversation } = await runTurn(p, { text: "tides?", options: asked() });
    expect(kept).not.toBe("");
    expect(has(p.requests[2])).toBe(true);
    expect([has(p.requests[3]), has(p.requests[4])]).toEqual([false, false]);
    expect(has(conversation.history)).toBe(false);
    const n = p.requests.length;
    p.script.push([tool("e", "read_output", { ref: kept }), done("tool_use")], answer);
    await runTurn(p, { text: "read it again", conversationId: conversation.id, options: asked() });
    expect(p.requests.slice(n).some((r) => has(r) || has(r, "Nothing here."))).toBe(false);
  });
});

describe("other ways out of the chat", () => {
  const user = (t: string): ModelMessage => ({ role: "user", content: [{ type: "text", text: t }] });
  const call = (id: string): ModelMessage => ({ role: "assistant", content: [{ type: "tool_use", id, name: LOOK, input: { query: "tides" } }] });
  const result = (id: string, content: string, run?: true): ModelMessage => ({ role: "user", content: [{ type: "tool_result", toolUseId: id, content, ...(run ? { oneQuestion: "reading" as const } : {}) }] });
  const chat = (history: ModelMessage[]): Conversation => ({ id: "c1", title: "Chat", createdAt: 1, updatedAt: 1, items: [], history });
  const address = "https://harbour.example/log/4";

  it("a summary made in the middle of the run is written without it, and what is not summarized stays for the run", async () => {
    const conv = chat([user("when does the tide turn?"), call("a"), result("a", `${FOUND} ${address}`, true), call("b"), result("b", "Milk"), call("c"), result("c", FOUND, true), call("d"), result("d", "Bread")]);
    const p = platform([[text("- Looked for tides"), done()]]);
    const r = await compactConversation(p, conv, { within: true, now: 1, newId: (x) => `${x}_1` });
    expect(r?.summarized).toBe(true);
    expect([has(p.requests), has(p.requests, address), has(p.requests, STAND_IN_READING)]).toEqual([false, false, true]);
    // Nor in the exact values that are kept beside the summary.
    expect(has(conv.history, address)).toBe(false);
    expect(has(conv.history, "oneQuestion")).toBe(true);
  });
  it("reasoning that a summary left behind, when Mini closed before the run could end", async () => {
    const p = platform([answer]), store = new AgentStore(p.store);
    const run = { id: "r1", conversationId: "c1", status: "interrupted", steps: [{ id: "s1", kind: "tool", action: look.id, toolUseId: "a", output: { private: true }, status: "ok" }] };
    await p.store.set("run:r1", run);
    await store.saveConversation({ ...chat([user("- Looked for tides"), { role: "assistant", content: [{ type: "thinking", thinking: FOUND, signature: "sig" }, { type: "text", text: "One moment." }] }]), lastRunId: "r1", lastStatus: "interrupted", items: [{ kind: "run", id: "i1", runId: "r1", at: 1 }] } as unknown as Conversation);
    await next(p, "c1");
  });
  it("a summary the person asks for after Mini closed in the middle", async () => {
    const { p, id } = await closedAt(2, [looks(), [tool("b", "notes__list__v1", {}), done("tool_use")], answer]);
    const store = new AgentStore(p.store), conv = await stored(p, id);
    await store.saveConversation({ ...conv, lastStatus: "stopped", history: [...conv.history, { role: "assistant", content: [{ type: "text", text: "Stopped." }] }, user("and now?")] });
    p.script = [[text("- Looked for tides"), done()]];
    await compactChat(p, { conversationId: id });
    expect(p.requests).toHaveLength(1);
    expect(has(p.requests)).toBe(false);
  });
  it("a copy of the chat that was made in the middle of the run", async () => {
    const { p, id } = await closedAt(2, [looks(), [tool("b", "notes__list__v1", {}), done("tool_use")], answer]);
    const copy = await forkConversation(new AgentStore(p.store), id, {});
    if (!copy.ok) throw new Error("no copy");
    await next(p, copy.conversation.id);
  });
  it("takes nothing from a history without it, changes nothing it is given, and says what was there", () => {
    const plain = [user("x"), call("a"), result("a", "Milk")];
    expect(withoutOneQuestion(plain)).toEqual(plain);
    const kept = [user("x"), call("a"), result("a", FOUND, true)], before = structuredClone(kept);
    expect(has(withoutOneQuestion(kept))).toBe(false);
    expect(kept).toEqual(before);
    // A picture goes too, and a contact has words of its own.
    const picture = (oneQuestion: true | "reading"): ModelMessage => ({ role: "user", content: [{ type: "tool_result", toolUseId: "a", content: [{ type: "image", mediaType: "image/png", data: "QUJD" }], oneQuestion }] });
    for (const [mark, words] of [["reading", STAND_IN_READING], [true, STAND_IN]] as const) expect(withoutOneQuestion([picture(mark)])).toEqual([{ role: "user", content: [{ type: "tool_result", toolUseId: "a", content: words }] }]);
  });
  it("what gave way in the middle of the run and is read back is marked too", () => {
    const step = { action: look.id, output: { private: true }, toolUseId: "a", keptRef: "out:r1:s1-kept" };
    const back: ContentBlock[] = [{ type: "tool_result", toolUseId: "b", content: FOUND }];
    expect(markOneQuestion(back, [{ id: "b", name: "read_output", input: { ref: " out:r1:s1-kept " } }], [step])).toEqual([{ ...back[0], oneQuestion: "reading" }]);
  });
});

describe("a question that came another way", () => {
  const told = async (o: Partial<RunOptions>, c: Partial<Conversation> = {}, actions = [look, notes]) => {
    const p = new FakePlatform({ actions, script: [answer] });
    await new AgentStore(p.store).saveConversation({ id: "c1", title: "Chat", createdAt: 1, updatedAt: 1, items: [], history: [], ...c });
    const { conversation } = await runTurn(p, { text: "tides?", conversationId: "c1", options: opts(o) });
    expect(has(conversation.history, "type it here")).toBe(false);
    return has(p.requests[0]?.tail ?? "", "can be looked up only when the person types the question in this chat.");
  };
  it("the Agent knows that the person can type it in the chat", async () => {
    expect(await told({})).toBe(true);
    expect(await told({ origin: "worker" })).toBe(true);
  });
  it("and is not told when there is nothing to say, or nobody to say it to", async () => {
    expect(await told({ personAsked: true })).toBe(false);
    expect(await told({}, {}, [notes])).toBe(false);
    expect(await told({ cause: { kind: "schedule", ref: "s1" } })).toBe(false);
    expect(await told({}, { bot: true })).toBe(false);
  });
});
