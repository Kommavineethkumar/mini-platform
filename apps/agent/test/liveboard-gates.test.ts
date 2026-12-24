// Live board: stop points on cables, the spending limit, and moments to go back to.
import { describe, expect, it } from "vitest";
import { begunIn, begunItems, gateId, parseGate, passedBy, saysGo } from "../src/core/liveboard/gates";
import { addMoment, doingWords, listMoments, readMoments, type MomentBook } from "../src/core/liveboard/moments";
import type { RunNow } from "../src/core/liveboard/now";
import { leaveTune, parseTune, tuneChat, type TuneAsk } from "../src/core/liveboard/tune";
import { APPLY_ACTION, type ApplyInput, type LiveBoardDoc } from "../src/core/liveboard/types";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { AskQuestion, AskResult, CompleteRequest, ModelChunk, Run, RunOptions } from "../src/core/types";
import worker from "../src/worker";
import { action, done, FakePlatform, opts, text, tool } from "./fake";
import { fakeCtx, ON } from "./liveboardHost";

const GATE = { from: "reader", to: "house", title: "ClickHouse" };
const ok = (raw: unknown) => { const a = parseTune(raw, "a1", 5); if ("error" in a) throw new Error(a.error); return a; };

describe("what can be asked for", () => {
  it("a stop point between two cards, and an amount", () => {
    expect(ok({ gate: { ...GATE, on: true, more: 1 } }).gate).toEqual({ ...GATE, on: true });
    expect(ok({ gate: { from: "a", to: "b", on: false } }).gate).toEqual({ from: "a", to: "b", title: "b", on: false });
    expect(ok({ spendAt: 2.004 }).spendAt).toBe(2);
    expect(ok({ spendAt: null }).spendAt).toBeNull();
    for (const bad of [{ gate: { from: "a", to: "a", on: true } }, { gate: { from: "a b", to: "c", on: true } }, { gate: { from: "a", to: "b" } }, { spendAt: 0 }, { spendAt: 0.01 }, { spendAt: 5000 }, { spendAt: "2" }, { spendAt: 2, gate: { ...GATE, on: true } }]) expect(parseTune(bad, "a", 1), JSON.stringify(bad)).toHaveProperty("error");
    expect(parseGate(null)).toBeUndefined();
  });
  it("what stays with the chat", () => {
    expect(tuneChat({ compactAt: 60 }, { gate: { ...GATE, on: true } })).toEqual({ compactAt: 60, gates: [GATE] });
    expect(tuneChat({ gates: [GATE] }, { gate: { ...GATE, title: "New", on: true } })).toEqual({ gates: [{ ...GATE, title: "New" }] });
    expect(tuneChat({ gates: [GATE], spendAt: 3 }, { gate: { ...GATE, on: false } })).toEqual({ spendAt: 3 });
    expect(tuneChat({ spendAt: 3 }, { spendAt: null })).toEqual({});
  });
  it("only a plain yes lets it past; anything longer is something to do first", () => {
    for (const y of ["yes", "Go ahead.", "ok", "Carry on!"]) expect(saysGo(y), y).toBe(true);
    for (const n of ["yes, but use 500 rows", "no", "", undefined, "not yet", "go slower"]) expect(saysGo(n), String(n)).toBe(false);
  });
});

describe("what passes a stop point", () => {
  const run = (state?: string) => ({ tune: { heard: [], gates: [{ ...GATE }] }, liveBoard: { doc: { steps: [], board: { goal: "g", picture: { parts: [{ id: "house", title: "ClickHouse", ...(state ? { state } : {}) }] } } } } }) as unknown as Run;
  it("a drawing or a checklist that says the card behind it has begun", () => {
    const begun = begunIn({ board: { picture: { parts: [{ id: "house", state: "doing" }, { id: "x", state: "todo" }] }, steps: [{ id: "s", state: "done" }] }, steps: [{ id: "t", status: "doing" }] });
    expect([...begun].sort()).toEqual(["house", "s", "t"]);
    expect(passedBy(run(), begun).map(gateId)).toEqual(["reader>house"]);
    expect(passedBy(run("doing"), begun)).toEqual([]);
    expect(begunIn(null).size + begunIn({ board: "x" }).size).toBe(0);
    expect([...begunItems([{ status: "done" }, { id: "q", status: "in_progress" }, { status: "pending" }])]).toEqual(["t1", "q"]);
  });
});

describe("moments", () => {
  const doc = (patch: Partial<LiveBoardDoc> = {}): LiveBoardDoc => ({ v: 1, task: "r", title: "Move", status: "active", steps: [], ...patch });
  const step = (id: string, text: string, status: "todo" | "doing" | "done") => ({ id, text, status });
  it("are named by what the run was doing", () => {
    const run = { steps: [] } as unknown as Run, a = doc({ steps: [step("a", "Copy a week", "doing")] }), b = doc({ steps: [step("a", "Copy a week", "done")] }), pic = { goal: "g", picture: { parts: [] } } as never;
    expect(doingWords(run, undefined, doc())).toBe("Started");
    expect(doingWords(run, undefined, a)).toBe("Copy a week");
    expect(doingWords(run, a, b)).toBe("Done: Copy a week");
    expect(doingWords(run, b, { ...b, board: pic })).toBe("Drew the board");
  });
  it("hold one picture each, once, and the first one stays when they are thinned", () => {
    let book: MomentBook = { moments: [], docs: [] };
    const add = (i: number, title: string) => { book = addMoment(book, { id: `m${i}`, at: i, text: title, n: i, gen: 0 }, doc({ title })); };
    add(0, "a"); add(1, "a");
    expect(book.moments).toHaveLength(1);
    add(2, "b"); add(3, "a");
    expect(book.docs).toHaveLength(2);
    expect(book.moments.map((m) => m.doc)).toEqual([0, 1, 0]);
    for (let i = 4; i < 80; i++) add(i, `t${i}`);
    expect(book.moments.length).toBeLessThanOrEqual(40);
    expect(book.moments[0].id).toBe("m0");
    for (const m of book.moments) expect(JSON.parse(book.docs[m.doc]).title).toBe(m.text);
  });
});

// ---------------------------------------------------------------- in a run

type Reply = ReturnType<typeof text>[];
class Host extends FakePlatform {
  n = 0; seen: CompleteRequest[] = [];
  constructor(readonly play: (i: number, h: Host) => Reply | Promise<Reply>, usage = 0) { super({ actions: [action("notes.list.v1"), action("mail.send.v1", "external"), action("notes.create.v1", "local")] }); this.usage = usage; this.invokeImpl = (a) => ({ status: "ok", output: a === APPLY_ACTION ? { applied: true, frame: "f" } : { ok: true } }); }
  usage: number;
  async *complete(req: CompleteRequest): AsyncIterable<ModelChunk> {
    this.seen.push(JSON.parse(JSON.stringify(req)));
    for (const c of await this.play(this.n++, this)) { await Promise.resolve(); yield c.type === "done" && this.usage ? { ...c, usage: { inputTokens: this.usage, outputTokens: 0 } } : c; }
  }
  runId() { return (this.events.find((e) => e.type === "run" && !e.run.parentRunId) as { run: Run }).run.id; }
  get nows(): RunNow[] { return this.invocations.filter((i) => i.action === APPLY_ACTION).map((i) => (i.input as ApplyInput).doc.now!); }
  did(a: string) { return this.invocations.filter((i) => i.action === a).length; }
  leave(ask: Omit<TuneAsk, "at">) { return leaveTune(this.store, this.runId(), { at: 1, ...ask }); }
  heard(i = -1) { return JSON.stringify(this.seen.at(i)?.messages.at(-1)); }
}
const use = (id: string, name: string, input: unknown = {}): Reply => [tool(id, name, input), done("tool_use")] as Reply, end = (t = "Done."): Reply => [text(t), done()] as Reply;
const live = (o: Partial<RunOptions> = {}) => opts({ model: "claude-sonnet", liveBoard: { mode: "always" }, contextWindow: 200_000, ...o });
const go = (h: Host, o: Partial<RunOptions> = {}, more = {}) => runTurn(h, { text: "Move the orders", options: live(o), ...more });
const answers = (h: Host, ...list: (Partial<AskResult> & object)[]) => { const asked: AskQuestion[] = []; h.answerWith(async (q) => { asked.push(q); await new Promise((r) => setTimeout(r, 30)); return { status: "answered", ...(list[asked.length - 1] ?? { status: "cancelled" }) } as AskResult; }); return asked; };
const PICTURE = { goal: "Orders in ClickHouse", picture: { parts: [{ id: "reader", kind: "part", title: "Reader" }, { id: "house", kind: "store", title: "ClickHouse" }], links: [["reader", "house"]] } };
const draw = (id: string, state?: string) => use(id, "board_draw", { board: state ? { picture: { parts: [{ id: "house", state }] } } : PICTURE });
const setGate = (h: Host, on = true, id = "g1") => h.leave({ id, gate: { ...GATE, on } });

describe("a stop point", () => {
  it("is told to the model, which asks at it and goes on when the person says so", async () => {
    const h = new Host(async (i, x) => { if (i === 1) { await setGate(x); return use("r1", "notes__list__v1"); } return i === 0 ? draw("d1") : i === 2 ? use("s1", "board_gate", { gate: "reader>house", did: "Read a week of orders", next: "Copy it across." }) : end(); });
    const asked = answers(h, { choiceId: "go" }), { conversation, run } = await go(h);
    expect(h.heard(2)).toContain("The person put a stop point on the board");
    expect(h.seen[1].tools?.some((t) => t.name === "board_gate")).toBe(false);
    expect(h.seen[2].tools?.find((t) => t.name === "board_gate")?.inputSchema).toMatchObject({ properties: { gate: { enum: ["reader>house"] } } });
    expect(asked).toEqual([{ prompt: `I'm at your stop point before "ClickHouse". Read a week of orders. Next: Copy it across. Should I go on?`, choices: [{ id: "go", label: "Go on" }, { id: "stop", label: "End the task here" }], allowText: true }]);
    expect(h.heard(3)).toContain("let you past the stop point");
    expect(h.seen[3].tools?.some((t) => t.name === "board_gate")).toBe(false);
    expect(h.nows.some((n) => n.state === "asking" && n.gates?.[0].state === "asking")).toBe(true);
    expect(h.nows.at(-1)?.gates).toEqual([{ ...GATE, state: "open" }]);
    expect(conversation.tune?.gates).toBeUndefined();
    expect(run.status).toBe("done");
  });
  it("ends the task there when the person wants that", async () => {
    const h = new Host(async (i, x) => { if (i === 1) await setGate(x); return i === 0 ? draw("d1") : i === 1 ? use("r1", "notes__list__v1") : use("s1", "board_gate", { gate: "reader>house", did: "x", next: "y" }); });
    answers(h, { choiceId: "stop" });
    const { run, conversation, text: said } = await go(h);
    expect(run).toMatchObject({ status: "stopped", reason: "stop_point" });
    expect(said).toContain(`Ended at your stop point before "ClickHouse"`);
    expect(conversation.tune?.gates).toEqual([GATE]);
    expect(h.n).toBe(3);
  });
  it("still holds after an answer in the person's own words, which the model gets", async () => {
    const h = new Host(async (i, x) => { if (i === 1) await setGate(x); return i === 0 ? draw("d1") : i === 1 ? use("r1", "notes__list__v1") : i < 4 ? use(`s${i}`, "board_gate", { gate: "reader>house", did: "x", next: "y" }) : end(); });
    const asked = answers(h, { text: "Use batches of 500 first" }, { text: "yes" }), { run } = await go(h);
    expect(h.heard(3)).toContain("Use batches of 500 first");
    expect(h.heard(3)).toContain("still holds");
    expect(asked).toHaveLength(2);
    expect(run.status).toBe("done");
  });
  it("holds a model that draws the card behind it as begun without asking, by board and by checklist", async () => {
    const h = new Host(async (i, x) => { if (i === 1) await setGate(x); return i === 0 ? draw("d1") : i === 1 ? use("r1", "notes__list__v1") : i === 2 ? draw("d2", "doing") : end(); });
    const asked = answers(h);
    await go(h);
    expect(asked).toHaveLength(1);
    expect(h.heard(3)).toContain("Not drawn");
    const last = h.invocations.filter((x) => x.action === APPLY_ACTION).at(-1)!.input as ApplyInput;
    expect(last.doc.board?.picture.parts.find((p) => p.id === "house")?.state).toBeUndefined();
    const t = new Host(async (i, x) => { if (i === 1) await x.leave({ id: "g", gate: { from: "t1", to: "t2", title: "Copy", on: true } }); return i === 0 ? use("a", "todo", { items: [{ text: "Read", status: "in_progress" }, { text: "Copy", status: "pending" }] }) : i === 1 ? use("r1", "notes__list__v1") : i === 2 ? use("b", "todo", { items: [{ text: "Read", status: "done" }, { text: "Copy", status: "in_progress" }] }) : end(); });
    const again = answers(t);
    await go(t);
    expect(again.length).toBeGreaterThan(0);
    expect(t.heard(3)).toContain("Not saved");
  });
  it("asks before a step that cannot be undone, once for the same one", async () => {
    const send = (id: string) => use(id, "mail__send__v1", { to: "a@b.c", body: id });
    const h = new Host(async (i, x) => { if (i === 0) await setGate(x); return i === 0 ? use("r1", "notes__list__v1") : i < 4 ? send(`m${i}`) : end(); });
    const asked = answers(h, { choiceId: "wait" }, { choiceId: "go" });
    await go(h);
    expect(asked.map((q) => q.prompt.includes("can't be undone"))).toEqual([true, true]);
    expect(h.did("mail.send.v1")).toBe(2);
    expect(h.heard(2)).toContain("Not run: there is a stop point before");
  });
  it("with nobody to ask, nothing goes past it", async () => {
    const h = new Host(async (i, x) => { if (i === 0) await setGate(x); return i === 0 ? use("r1", "notes__list__v1") : i === 1 ? use("m", "mail__send__v1", { to: "a@b.c" }) : i === 2 ? use("s", "board_gate", { gate: "reader>house", did: "x", next: "y" }) : end(); });
    await go(h);
    expect(h.did("mail.send.v1")).toBe(0);
    expect(h.heard(3)).toContain("Nobody can answer now");
  });
  it("is taken off again, and comes too late for a card that has begun", async () => {
    const h = new Host(async (i, x) => { if (i === 1) await setGate(x); if (i === 2) await setGate(x, false, "g2"); if (i === 3) await x.leave({ id: "g3", gate: { from: "house", to: "reader", title: "Reader", on: true } }); return i === 0 ? use("d1", "board_draw", { board: { ...PICTURE, picture: { ...PICTURE.picture, parts: [{ ...PICTURE.picture.parts[0], state: "doing" }, PICTURE.picture.parts[1]] } } }) : i < 5 ? use(`r${i}`, "notes__list__v1") : end(); });
    const asked = answers(h), { conversation } = await go(h);
    expect(h.heard(3)).toContain("took off the stop point");
    expect(h.nows.at(-1)).toMatchObject({ gates: [], late: ["g3"] });
    expect(conversation.tune?.gates).toBeUndefined();
    expect(asked).toEqual([]);
  });
  it("stays with the chat for its next task", async () => {
    const h = new Host(() => end()), first = await go(h);
    const conv = { ...first.conversation, tune: tuneChat(first.conversation.tune, { gate: { ...GATE, on: true } }) };
    await new AgentStore(h.store).saveConversation(conv);
    await go(h, {}, { conversationId: conv.id, text: "Go" });
    expect(h.heard()).toContain("The person put a stop point on the board");
  });
});

describe("a spending limit", () => {
  // 100,000 tokens at a Sonnet's price are 30 cents.
  const reads = (n: number, at: Record<number, (h: Host) => unknown> = {}) => new Host(async (i, h) => { await at[i]?.(h); return i < n ? use(`t${i}`, "notes__list__v1") : end(); }, 100_000);
  it("is said on the board, and asked at, with as much again when the person goes on", async () => {
    const h = reads(6, { 0: (x) => x.leave({ id: "s1", spendAt: 0.5 }) }), asked = answers(h, { choiceId: "go" }, { choiceId: "stop" }), { run, text: said, conversation } = await go(h);
    expect(asked[0]).toMatchObject({ prompt: "This task has cost about $0.60. Your limit is $0.50. Should I go on?", choices: [{ label: "Go on, up to $1.10" }, { label: "Stop here" }] });
    expect(asked[1].prompt).toContain("Your limit is $1.10");
    expect(run).toMatchObject({ status: "stopped", reason: "spend_limit" });
    expect(said).toContain("You said to stop here.");
    expect(h.nows.at(-1)?.spend).toMatchObject({ at: 1.1, about: true });
    expect(conversation.tune).toEqual({ spendAt: 0.5 });
  });
  it("stops when nobody can answer, and a run without a limit only says what it cost", async () => {
    const h = reads(6, { 0: (x) => x.leave({ id: "s1", spendAt: 0.5 }) }), { run } = await go(h);
    expect(run.reason).toBe("spend_limit");
    const free = reads(3); await go(free);
    expect(free.nows.at(-1)?.spend).toEqual({ usd: 0.9, about: true });
  });
  it("counts each task from nothing", async () => {
    const h = reads(2), asked = answers(h), { conversation } = await go(h);
    await new AgentStore(h.store).saveConversation({ ...conversation, tune: { spendAt: 0.8 } });
    h.n = 0;
    await go(h, {}, { conversationId: conversation.id, text: "And now?" });
    expect(asked).toEqual([]);
    expect(h.nows.at(-1)?.spend).toEqual({ usd: 0.6, at: 0.8, about: true });
  });
  it("holds for a sub-agent too", async () => {
    const h = new Host(async (i, x) => { if (i === 0) { await x.leave({ id: "s1", spendAt: 0.5 }); return use("r", "notes__list__v1"); } return i === 1 ? use("d", "delegate", { task: "Look at the reader", mode: "read" }) : i < 8 ? use(`c${i}`, "notes__list__v1", { q: `${i}` }) : end(); }, 100_000);
    const asked = answers(h, { choiceId: "stop" }), { run } = await go(h);
    expect(asked).toHaveLength(1);
    expect(run.reason).toBe("spend_limit");
    expect(h.n).toBeLessThan(5);
  });
});

describe("going back", () => {
  it("keeps what it was doing, and another way starts there with the board as it was", async () => {
    const { ctx, kv, models } = fakeCtx((_a, n) => (n === 0 ? [{ type: "tool_use", id: "d1", name: "board_draw", input: { board: PICTURE } }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 5, outputTokens: 2 } }]
      : n === 1 ? [{ type: "tool_use", id: "d2", name: "board_draw", input: { board: { picture: { parts: [{ id: "house", title: "Elasticsearch" }] } } } }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 5, outputTokens: 2 } }]
      : [{ type: "text", text: "Done." }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }]), { ...ON });
    const out = await worker["agent.ask.v1"]({ prompt: "Move the orders" }, ctx as never);
    const { moments } = await worker["agent.run.moments.v1"]({ conversationId: out.conversationId! }, ctx as never);
    expect(moments.map((m) => m.text)).toEqual(["Started", "Drew the board", "Changed the board"]);
    expect(moments.every((m) => m.open && m.task === out.runId)).toBe(true);
    const drew = moments[1], fork = await worker["agent.chat.fork.v1"]({ conversationId: out.conversationId!, moment: { task: drew.task, id: drew.id } }, ctx as never);
    const copy = kv.get(`conv:${fork.conversationId}`) as { items: { kind: string; text?: string }[]; boardSeed?: { board: typeof PICTURE } };
    expect(copy.items.map((i) => i.kind)).toEqual(["user", "note"]);
    expect(copy.items[1].text).toContain("Files that were changed after that are as they are now");
    expect(JSON.stringify(copy.boardSeed)).toContain("ClickHouse");
    expect(JSON.stringify(copy.boardSeed)).not.toContain("Elasticsearch");
    const before = models().length;
    const other = await worker["agent.ask.v1"]({ prompt: "Try it with Kafka between them", conversationId: fork.conversationId }, ctx as never);
    const first = models()[before] as { messages: { role: string }[] }, told = JSON.stringify(first.messages);
    expect(told).toContain("Try it with Kafka between them");
    expect(told).toContain("to try another way");
    expect(told).not.toContain("Elasticsearch");
    first.messages.forEach((m, i) => { if (i) expect(m.role).not.toBe(first.messages[i - 1].role); });
    const run = kv.get(`run:${other.runId}`) as Run;
    expect(JSON.stringify(run.liveBoard?.doc.board)).toContain("ClickHouse");
    expect((kv.get(`conv:${fork.conversationId}`) as { boardSeed?: unknown }).boardSeed).toBeUndefined();
    expect(JSON.stringify(kv.get(`run:${out.runId}`))).toContain("Elasticsearch");
  });
  it("refuses a moment whose words were summed up since, and other apps", async () => {
    const { ctx, kv } = fakeCtx(() => [{ type: "text", text: "Done." }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }], { ...ON });
    const out = await worker["agent.ask.v1"]({ prompt: "Move" }, ctx as never), key = `conv:${out.conversationId}`, m = (await worker["agent.run.moments.v1"]({ conversationId: out.conversationId! }, ctx as never)).moments[0];
    kv.set(key, { ...(kv.get(key) as object), compactions: 1 });
    expect((await worker["agent.run.moments.v1"]({ conversationId: out.conversationId! }, ctx as never)).moments[0].open).toBe(false);
    await expect(worker["agent.chat.fork.v1"]({ conversationId: out.conversationId!, moment: { task: m.task, id: m.id } }, ctx as never)).rejects.toThrow(/summarized/);
    await expect(worker["agent.run.moments.v1"]({ conversationId: out.conversationId! }, { ...ctx, actor: { kind: "app", appId: "dev.x" } } as never)).rejects.toThrow(/Only the person/);
  });
  it("a stop point and a limit set after a task has ended are for the chat's next one", async () => {
    const { ctx, kv } = fakeCtx(() => [{ type: "text", text: "Here is the plan." }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }], { ...ON });
    const out = await worker["agent.ask.v1"]({ prompt: "Plan it" }, ctx as never);
    expect(await worker["agent.run.tune.v1"]({ task: out.runId, id: "g1", gate: { ...GATE, on: true } }, ctx as never)).toMatchObject({ taken: true, next: true });
    expect(await worker["agent.run.tune.v1"]({ task: out.runId, id: "g2", spendAt: 2 }, ctx as never)).toMatchObject({ taken: true });
    expect(await worker["agent.run.tune.v1"]({ task: out.runId, id: "g3", compact: true }, ctx as never)).toMatchObject({ taken: false });
    expect((kv.get(`conv:${out.conversationId}`) as { tune: unknown }).tune).toEqual({ gates: [GATE], spendAt: 2 });
    expect(await worker["agent.run.get.v1"]({ task: out.runId, now: true }, ctx as never)).toMatchObject({ now: { state: "done", gates: [{ ...GATE, state: "shut" }], spend: { at: 2 } } });
  });
  it("leaves nothing behind when the chat is deleted", async () => {
    const h = new Host((i) => (i === 0 ? draw("d1") : end())), { conversation, run } = await go(h), store = new AgentStore(h.store);
    expect((await readMoments(h.store, run.id)).moments.length).toBeGreaterThan(0);
    expect((await listMoments(h.store, conversation)).length).toBeGreaterThan(0);
    await store.deleteConversation(conversation.id);
    expect(await h.store.get(`moments:${run.id}`)).toBeUndefined();
  });
});
