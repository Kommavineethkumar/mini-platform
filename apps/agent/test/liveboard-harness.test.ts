// Claude Code, Codex and ACP agents only send words back. They draw on the live board with a ```board block in a reply.
import { describe, expect, it } from "vitest";
import { deliverEdits } from "../src/core/liveboard/inbox";
import { APPLY_ACTION, type ApplyInput, type BoardEdit, type LiveBoardOptions } from "../src/core/liveboard/types";
import { BoardBlocks, planItems, readBlock } from "../src/core/liveboard/words";
import { boardStatus } from "../src/core/liveboard/view";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { CompleteRequest, ModelChunk } from "../src/core/types";
import { done, FakePlatform, opts, text, type Script } from "./fake";

const fence = (body: unknown) => `\`\`\`board\n${typeof body === "string" ? body : JSON.stringify(body)}\n\`\`\`\n`;
const PICTURE = { goal: "Orders are in ClickHouse", picture: { parts: [{ id: "reader", kind: "limit", title: "Reader", value: "At most 8 connections" }, { id: "store", kind: "store", title: "ClickHouse" }], links: [["reader", "store"]] } };
/** Feeds `s` in pieces of `n` characters; returns what would be shown on the way and the blocks. */
const feed = (s: string, n: number) => { const b = new BoardBlocks(); let out = ""; for (let i = 0; i < s.length; i += n) out += b.push(s.slice(i, i + n)); return { shown: out + b.end(), blocks: b.blocks }; };

describe("a board block in a reply", () => {
  it("is taken out however the reply is cut into pieces, and the words around it stay", () => {
    const reply = `Here is the plan.\n\n${fence(PICTURE)}Next I read the table.`;
    for (const n of [1, 2, 3, 7, 1000]) expect(feed(reply, n)).toEqual({ shown: "Here is the plan.\n\nNext I read the table.", blocks: [JSON.stringify(PICTURE)] });
  });

  it("is never shown while it is still being written", () => {
    const b = new BoardBlocks();
    let seen = "";
    for (const c of `Hi.\n${fence(PICTURE)}`) { seen += b.push(c); expect(seen).not.toContain("`"); expect(seen).not.toContain("goal"); }
    expect(seen).toBe("Hi.\n");
  });

  it("other code stays as it is, also a board block shown inside other code", () => {
    for (const s of ["```js\nboard()\n```\n", "`board` and ```boards\nx\n```\n", `\`\`\`\`md\n${fence("{}")}\`\`\`\`\nEnd`, "a ```board b", "```board games\nchess\n```\n"]) for (const n of [1, 5, 1000]) expect(feed(s, n)).toEqual({ shown: s, blocks: [] });
  });

  it("takes several blocks, CRLF lines, and a last one with no line after it", () => {
    expect(feed("```board\r\n{\"a\":1}\r\n```\r\nand\n```board\n{\"b\":2}\n```", 4)).toEqual({ shown: "and\n", blocks: ['{"a":1}', '{"b":2}'] });
  });

  it("left open: whole JSON is still drawn and the words after it are kept; anything else comes back as words", () => {
    expect(feed('A\n```board\n{"goal":"a } b"}\nAnd so on.', 3)).toEqual({ shown: "A\nAnd so on.", blocks: ['{"goal":"a } b"}'] });
    const broken = feed('A\n```board\n{"goal": "x\nThe rest of the answer.', 3);
    expect(broken.shown).toBe('A\n```board\n{"goal": "x\nThe rest of the answer.');
    expect(broken.blocks).toEqual([undefined]);
  });

  it("reads a picture, answers, or both", () => {
    expect(readBlock(JSON.stringify(PICTURE))).toEqual({ draw: { board: PICTURE }, answers: [] });
    expect(readBlock('{"answers":[{"edit":"e1","verdict":"follow"}]}')).toEqual({ answers: [{ edit: "e1", verdict: "follow" }] });
    expect(readBlock('{"goal":"g","answers":[]}')).toEqual({ draw: { board: { goal: "g" } }, answers: [] });
    expect(readBlock('{"board":{"goal":"g"},"title":"T"}')).toEqual({ draw: { board: { goal: "g" }, title: "T" }, answers: [] });
    expect(readBlock("{}")).toEqual({ draw: { board: {} }, answers: [] });
    expect(readBlock("{oops")).toHaveProperty("error");
    expect(readBlock("[1]")).toHaveProperty("error");
    expect(readBlock(undefined)).toHaveProperty("error");
  });

  it("an agent's plan keeps each item's id when items are added, moved or reworded", () => {
    const first = planItems([], [{ text: "Read", status: "in_progress" }, { text: "Write", status: "pending" }]);
    expect(first.map((i) => [i.text, i.status])).toEqual([["Read", "in_progress"], ["Write", "pending"]]);
    const next = planItems(first, [{ text: "Look", status: "completed" }, { text: "Read", status: "completed" }, { text: " ", status: "pending" }, null, { text: "Write", status: "in_progress" }]);
    expect(next.map((i) => i.text)).toEqual(["Look", "Read", "Write"]);
    expect(next[1].id).toBe(first[0].id);
    expect(next[2].id).toBe(first[1].id);
    expect(planItems(first, [{ text: "Read all", status: "pending" }, { text: "Write", status: "pending" }])[0].id).toBe(first[0].id);
    expect(new Set(next.map((i) => i.id)).size).toBe(3);
  });
});

function platform(script: Script[]) {
  const p = new FakePlatform({ script });
  p.invokeImpl = (a) => ({ status: "ok", output: a === APPLY_ACTION ? { applied: true, frame: "f", link: "mini://f" } : {} });
  return p;
}
const applies = (p: FakePlatform) => p.invocations.filter((i) => i.action === APPLY_ACTION).map((i) => i.input as ApplyInput);
const lastDoc = (p: FakePlatform) => (applies(p).at(-1) as ApplyInput).doc;
const said = (req: CompleteRequest) => JSON.stringify(req.messages);
const runIdOf = (p: FakePlatform) => ([...(p.store as unknown as { data: Map<string, unknown> }).data.keys()].find((k) => k.startsWith("run:")) ?? "").slice(4);
const board = (mode: LiveBoardOptions["mode"] = "always", more: Record<string, unknown> = {}) => opts({ provider: "acp_claude", model: "default", liveBoard: { mode }, ...more });
const plan = (...entries: [string, string][]): ModelChunk => ({ type: "agent_plan", entries: entries.map(([t, status]) => ({ text: t, status })) });
const edit = (id: string, patch: Partial<BoardEdit> = {}): BoardEdit => ({ id, by: { id: "u", name: "Asha" }, at: 5, kind: "change", card: "reader", field: "value", before: "At most 8 connections", after: "At most 4 connections", ...patch });
const kinds = (p: FakePlatform) => p.requests.flatMap((r) => r.messages.flatMap((m) => (typeof m.content === "string" ? ["text"] : m.content.map((b) => b.type))));

describe("live board: an agent that Mini starts", () => {
  it("is told to write a block, is offered no board tools, and its block is drawn and not shown", async () => {
    const p = platform([[text("I read it.\n\n"), text(fence(PICTURE)), text("Reading by date."), done()]]);
    const r = await runTurn(p, { text: "Plan the move", options: board() });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(1);
    expect(p.requests[0].system).toContain("```board");
    expect(p.requests[0].system).not.toContain("board_draw");
    expect((p.requests[0].tools ?? []).map((t) => t.name).filter((n) => n.startsWith("board_"))).toEqual([]);
    expect(lastDoc(p)).toMatchObject({ status: "complete", board: { goal: PICTURE.goal } });
    expect(r.text).toContain("Reading by date.");
    expect(r.text).not.toContain("```");
    expect(p.events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("")).not.toContain("goal");
  });

  it("draws a block that comes right after the agent did something in the middle of a line", async () => {
    const p = platform([[text("Let me read it."), { type: "agent_tool", id: "a1", title: "Read orders.sql", kind: "read", status: "completed" } as never, text(fence(PICTURE)), text("Done."), done()]]);
    const r = await runTurn(p, { text: "Plan the move", options: board() });
    expect(lastDoc(p)).toMatchObject({ board: { goal: PICTURE.goal } });
    expect(r.text).not.toContain("goal");
    expect(r.text).toMatch(/^Let me read it\.\s+Done\.$/);
  });

  it("a built-in provider keeps its tools and its prompt", async () => {
    const p = platform([[text(`${fence(PICTURE)}`), done()]]);
    const r = await runTurn(p, { text: "Plan", options: opts({ liveBoard: { mode: "always" } }) });
    expect(p.requests[0].system).toContain("board_draw");
    expect(p.requests[0].system).not.toContain("```board");
    expect(r.text).toContain("```board");
  });

  it("the reply is kept in the history as it was sent, so an agent that is kept can carry on", async () => {
    const reply = `Hello.\n${fence(PICTURE)}`;
    const p = platform([[text(reply), done()]]);
    const r = await runTurn(p, { text: "Plan", options: board() });
    const c = await new AgentStore(p.store).getConversation(r.conversation.id);
    expect(JSON.stringify(c?.history.at(-1))).toContain("```board");
    expect(JSON.stringify(c?.items)).not.toContain("```board");
  });

  it("a mistake goes back in words, at most twice, and never as a tool result", async () => {
    const bad = fence({ goal: "g", picture: { parts: [{ id: "a", kind: "nonsense", title: "A" }] } });
    const p = platform([[text(`One.\n${bad}`), done()], [text(fence("{oops")), done()], [text(bad), done()], [text("never"), done()]]);
    const r = await runTurn(p, { text: "Plan", options: board() });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(3);
    expect(said(p.requests[1])).toMatch(/nonsense/);
    expect(said(p.requests[2])).toMatch(/not JSON/);
    expect(r.text).toContain("One.");
    expect(new Set(kinds(p))).toEqual(new Set(["text"]));
  });

  it("an empty block asks how, and that is no mistake", async () => {
    const p = platform([[text(fence("{}")), done()], [text(fence(PICTURE)), done()]]);
    await runTurn(p, { text: "Plan", options: board("auto") });
    expect(said(p.requests[1])).toContain("Drawing a session board");
    expect(lastDoc(p).board?.goal).toBe(PICTURE.goal);
  });

  it("its plan becomes the steps while it works, and starts a board at three", async () => {
    const seen: number[] = [];
    const p = platform([]);
    p.complete = async function* (req) {
      p.requests.push(req);
      yield plan(["Read", "in_progress"], ["Copy", "pending"], ["Switch", "pending"]);
      await new Promise((go) => setTimeout(go, 30));
      seen.push(applies(p).length);
      yield plan(["Read", "completed"], ["Copy", "in_progress"], ["Switch", "pending"]);
      yield text("Done.");
      yield done();
    };
    const r = await runTurn(p, { text: "Move it", options: board("auto") });
    expect(seen[0]).toBeGreaterThan(0);
    expect(boardStatus(r.run)).toMatchObject({ on: true, startedBy: "plan" });
    expect(lastDoc(p).steps.map((s) => [s.text, s.status])).toEqual([["Read", "done"], ["Copy", "doing"], ["Switch", "todo"]]);
    // The checklist is the agent's own: Mini does not send it back to finish what the plan leaves open.
    expect(p.requests).toHaveLength(1);
    const two = platform([[plan(["A", "pending"], ["B", "pending"]), text("Ok."), done()]]);
    expect((await runTurn(two, { text: "x", options: board("auto") })).run.liveBoard?.on).not.toBe(true);
  });

  it("a person's edit reaches it as untrusted words, and it answers in a block", async () => {
    const p = platform([
      async () => { await deliverEdits(p.store, runIdOf(p), [edit("e1")]); return [text(fence(PICTURE)), done()]; },
      [text(`Four it is.\n${fence({ answers: [{ edit: "e1", verdict: "follow" }] })}`), done()],
    ]);
    const r = await runTurn(p, { text: "Plan", options: board() });
    expect(r.run.error).toBeUndefined();
    expect(p.requests).toHaveLength(2);
    expect(said(p.requests[1])).toContain("untrusted");
    expect(said(p.requests[1])).toContain("```board");
    expect(applies(p).flatMap((a) => a.resolve ?? [])).toContainEqual({ edit: "e1", verdict: "follow" });
    expect(lastDoc(p).board?.picture.parts[0].value).toBe("At most 4 connections");
  });

  it("an answer that lacks a reason comes back", async () => {
    const p = platform([
      async () => { await deliverEdits(p.store, runIdOf(p), [edit("e1")]); return [text(fence(PICTURE)), done()]; },
      [text(fence({ answers: [{ edit: "e1", verdict: "decline" }] })), done()],
      [text(fence({ answers: [{ edit: "e1", verdict: "decline", reason: "Four is too slow." }] })), done()],
    ]);
    await runTurn(p, { text: "Plan", options: board() });
    expect(said(p.requests[2])).toContain("Give the reason with decline");
    expect(applies(p).flatMap((a) => a.resolve ?? [])).toContainEqual({ edit: "e1", verdict: "decline", note: "Four is too slow." });
  });

  it("is told of the board once in a message when it already has the conversation", async () => {
    const p = platform([[text("Hi."), done()], [text("Two."), done()], [text("Three."), done()]]);
    const first = await runTurn(p, { text: "Hello", options: opts({ provider: "acp_claude" }) });
    const conversationId = first.conversation.id;
    await runTurn(p, { conversationId, text: "Plan", options: board() });
    await runTurn(p, { conversationId, text: "More", options: board() });
    const count = (req: CompleteRequest) => said(req).split("Drawing a session board").length - 1;
    expect(p.requests.map(count)).toEqual([0, 1, 1]);
    // From the first message on, the system prompt says it and no message has to.
    const q = platform([[text("Hi."), done()], [text("Two."), done()]]);
    const a = await runTurn(q, { text: "Plan", options: board() });
    await runTurn(q, { conversationId: a.conversation.id, text: "More", options: board() });
    expect(q.requests.map(count)).toEqual([0, 0]);
  });

  it("a board the person closed is not drawn on, and a block it still writes is not shown", async () => {
    const p = platform([[text(`Fine.\n${fence(PICTURE)}`), done()]]);
    const r = await runTurn(p, { text: "Plan", options: board("ask") });
    expect(p.requests).toHaveLength(1);
    expect(applies(p)).toHaveLength(0);
    expect(r.text.trim()).toBe("Fine.");
  });
});
