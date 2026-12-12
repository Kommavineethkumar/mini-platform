// Tag a bot on the board (Labs `labsTagBots`): which comments start which bot, what the bot is sent, and what lands in the
// thread. Only my own stored comment, written since the switch was on, that tags a bot I added to this board fires it, once.
import { describe, expect, it } from "vitest";
import {
  BOARD_SHAPES, BOT_TRIGGER, BoardBotsEngine, FOLLOW_EVERY_MS, FOLLOW_MS, PAYLOAD_BYTES, RUN_GET, addBoardBot, addProblem, botAuthor, botLabel, frameBoard,
  idempotencyKey, insertTag, isMyBot, mentionPayload, readBoardBots, readMyBots, readTrigger, replyText, statusLine, suggestBots, tagBotsOn,
  tagQuery, taggedBots, type BoardBot, type BoardBotsDeps, type BoardView, type NoteEntry,
} from "../src/boardBots";
import { MAX_COMMENT, newReply, newThread, type Author, type Note, type ThreadId } from "../src/feedback";
import type { Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const ME: Author = { id: "usr_me", name: "Me" };
const ASHA: Author = { id: "usr_asha", name: "Asha" };
const reviewer: BoardBot = { key: "k1", botId: "bot_rev", title: "Reviewer", added: 1 };
const crits: BoardBot = { key: "k2", botId: "bot_rev", title: "Reviewer", purpose: "design crits", added: 1 };
const T = "t:aaaaaaaaaaaa" as ThreadId;
const must = <V,>(v: V | null | undefined): V => { if (v == null) throw new Error("missing"); return v; };

describe("tagging", () => {
  it("is off unless the setting is exactly true", () => {
    expect(tagBotsOn(undefined)).toBe(false);
    expect(tagBotsOn({ labsTagBots: "yes" })).toBe(false);
    expect(tagBotsOn({ labsTagBots: true })).toBe(true);
  });

  it("finds tags by label, longest first, only at a word start and not run into a word", () => {
    expect(taggedBots("@Reviewer can you look", [reviewer, crits])).toEqual([reviewer]);
    expect(taggedBots("hey @reviewer (design crits) thoughts?", [reviewer, crits])).toEqual([crits]);
    expect(taggedBots("@Reviewer and @Reviewer (design crits)", [reviewer, crits]).map((b) => b.key).sort()).toEqual(["k1", "k2"]);
    expect(taggedBots("mail me@Reviewer", [reviewer])).toEqual([]);
    expect(taggedBots("@Reviewers please", [reviewer])).toEqual([]);
    expect(taggedBots("@Reviewer, please", [reviewer])).toEqual([reviewer]);
    expect(taggedBots("no tag here", [reviewer])).toEqual([]);
  });

  it("lists bots for the word being typed after @ and inserts the whole label", () => {
    expect(tagQuery("hi @rev", 7)).toEqual({ start: 3, query: "rev" });
    expect(tagQuery("me@rev", 6)).toBeNull();
    expect(suggestBots([reviewer, crits], "design").map((b) => b.key)).toEqual(["k2"]);
    expect(suggestBots([reviewer, crits], "").length).toBe(2);
    expect(insertTag("hi @rev ok", { start: 3, query: "rev" }, crits)).toEqual({ text: "hi @Reviewer (design crits)  ok", caret: 28 });
  });

  it("keeps a board's list clean, and adds the same bot twice only for different purposes", () => {
    expect(readBoardBots([reviewer, { ...reviewer, key: "dup" }, { nope: 1 }, crits])).toEqual([reviewer, crits]);
    expect(readBoardBots("junk")).toEqual([]);
    const bot = { id: "bot_rev", title: "Reviewer" };
    expect(addProblem([reviewer], bot, "")).toMatch(/already on this board/);
    expect(addProblem([reviewer], bot, "copy")).toBeNull();
    const added = addBoardBot([reviewer], bot, "  copy  ", 5, () => "k3");
    expect(added[1]).toEqual({ key: "k3", botId: "bot_rev", title: "Reviewer", purpose: "copy", added: 5 });
    expect(botLabel(must(added[1]))).toBe("Reviewer (copy)");
  });

  it("reads the Agent's bot list and drops malformed rows", () => {
    expect(readMyBots({ bots: [{ id: "a", title: "A @{x}" }, { title: "no id" }, { id: "b", title: "", paused: true }] }))
      .toEqual([{ id: "a", title: "A x" }, { id: "b", title: "Bot", paused: true }]);
    expect(readMyBots(null)).toEqual([]);
  });
});

describe("what the bot gets and gives back", () => {
  it("sends the frame, the purpose and the trimmed thread as data", () => {
    const head = newThread("f1:1", ASHA, "Is this layout clear?", 1);
    const mine = newReply(T, ME, "@Reviewer (design crits) what do you think?", 2);
    const p = mentionPayload(crits, { note: { id: "r:bbbbbbbbbbbb", value: mine }, thread: T, notes: [head, mine], frameName: "Frame 2" });
    expect(p).toMatchObject({ source: "canvas", event: "canvas.comment.mention", frame: "Frame 2", purpose: "design crits", comment: { by: "Me" } });
    expect(p.thread).toEqual([{ by: "Asha", text: "Is this layout clear?" }, { by: "Me", text: mine.text }]);
  });

  it("answers as the bot, under my address, and fits a long answer into one reply", () => {
    expect(botAuthor(ME, crits)).toEqual({ id: "bot:usr_me/bot_rev", name: "Reviewer (design crits)" });
    expect(replyText("  ")).toBeNull();
    const long = must(replyText("x".repeat(MAX_COMMENT + 50)));
    expect(long.length).toBe(MAX_COMMENT);
    expect(long.endsWith("(the rest is in the Agent)")).toBe(true);
  });

  it("reads the trigger's answer", () => {
    expect(readTrigger({ fired: true, status: "done", text: "Looks good" })).toEqual({ kind: "answer", text: "Looks good" });
    expect(readTrigger({ fired: true, status: "waiting", runId: "run_1" })).toEqual({ kind: "follow", runId: "run_1" });
    expect(readTrigger({ fired: false, duplicate: true })).toEqual({ kind: "duplicate" });
    expect(readTrigger({ fired: false, reason: "not_found" })).toMatchObject({ kind: "failed", why: expect.stringMatching(/no mention trigger/) });
    expect(readTrigger({ fired: true, status: "error" })).toMatchObject({ kind: "failed" });
    expect(statusLine({ kind: "failed", bot: "Reviewer", why: "is resting after failing several times in a row" })).toBe("Reviewer is resting after failing several times in a row.");
  });

  it("reads a duplicate by its reason, says when a limited bot can answer again, and when a failed run was kept", () => {
    expect(readTrigger({ fired: false, reason: "duplicate" })).toEqual({ kind: "duplicate" });
    const limited = readTrigger({ fired: false, reason: "rate_limited", retryAfterMs: 3 * 60_000 });
    expect(limited.kind === "failed" && statusLine({ kind: "failed", bot: "Reviewer", why: limited.why }))
      .toBe("Reviewer has run as often as it may this hour. It can answer again in about 3 minutes.");
    const plain = readTrigger({ fired: false, reason: "rate_limited" });
    expect(plain.kind === "failed" && statusLine({ kind: "failed", bot: "Reviewer", why: plain.why })).toBe("Reviewer has run as often as it may this hour.");
    expect(readTrigger({ fired: true, status: "error", deadLetterId: "dl_1" })).toEqual({ kind: "failed", why: "ran into an error. The Agent kept the run so it can be tried again" });
    expect(readTrigger({ fired: true, status: "error" })).toEqual({ kind: "failed", why: "ran into an error" });
  });

  it("tells my own bots from a teammate's by the address", () => {
    expect(isMyBot(botAuthor(ME, reviewer), ME)).toBe(true);
    expect(isMyBot(botAuthor(ASHA, reviewer), ME)).toBe(false);
    expect(isMyBot(ME, ME)).toBe(false);
  });
});

// A frame at (100, 50) holding a heading, a button inside a nested card frame, and a loose note outside it.
const F = "f:1" as ShapeId, HEAD = "s:1" as ShapeId, CARD = "f:2" as ShapeId, BTN = "s:2" as ShapeId, OUT = "s:3" as ShapeId;
const at = (o: Partial<Shape> & Pick<Shape, "kind">, parent: string, pos: string): Shape =>
  ({ x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "neutral", stroke: "neutral", ...o, parent: { id: parent as ShapeId, pos } }) as Shape;
const board = () => new Layout(new Map<ShapeId, Shape>([
  [F, at({ kind: "frame", x: 100, y: 50, w: 600, h: 400, fill: "none", stroke: "neutral" }, "root", "a")],
  [HEAD, at({ kind: "text", text: "Event   heading\nsecond line", x: 20, y: 10, w: 300, fill: "none" }, F, "a")],
  [CARD, at({ kind: "frame", x: 20, y: 120, w: 260, h: 200 }, F, "b")],
  [BTN, at({ kind: "rect", text: "Book now", x: 30, y: 140, w: 120 }, CARD, "a")],
  [OUT, at({ kind: "text", text: "Not in the frame", x: 900, y: 900 }, "root", "b")],
]));

describe("what the bot sees of the board", () => {
  it("lists the frame's shapes top to bottom, nested ones too, measured from the frame, and nothing outside it", () => {
    const v = must(frameBoard(board(), F));
    expect(v.size).toEqual({ w: 600, h: 400 });
    expect(v.shapes).toEqual([
      { kind: "text", x: 20, y: 10, w: 300, h: 40, text: "Event heading second line" },
      { kind: "frame", x: 20, y: 120, w: 260, h: 200, fill: "neutral" },
      { kind: "rect", x: 50, y: 260, w: 120, h: 40, text: "Book now", fill: "neutral" },
    ]);
    expect(v).not.toHaveProperty("pinned");
    expect(frameBoard(board(), OUT)).toBeNull();
    expect(frameBoard(board(), "f:9" as ShapeId)).toBeNull();
  });

  it("puts the shape a comment is pinned to first and names it", () => {
    const v = must(frameBoard(board(), F, BTN));
    expect(v.shapes[0]).toMatchObject({ kind: "rect", text: "Book now", pinned: true });
    expect(v.pinned).toBe('Rectangle "Book now"');
  });

  it("shows at most so many shapes and counts the rest", () => {
    const doc = new Map<ShapeId, Shape>([[F, at({ kind: "frame", w: 2000, h: 2000 }, "root", "a")]]);
    for (let i = 0; i < BOARD_SHAPES + 5; i++) doc.set(`s:${i + 10}` as ShapeId, at({ kind: "rect", y: i * 10 }, F, `a${String(i).padStart(3, "0")}`));
    const v = must(frameBoard(new Layout(doc), F));
    expect(v.shapes).toHaveLength(BOARD_SHAPES);
    expect(v.more).toBe(5);
  });

  it("sends the frame's contents and what the comment is about with the thread", () => {
    const head = newThread(F, ASHA, "Is the button clear?", 1, BTN);
    const mine = newReply(T, ME, "@Reviewer thoughts?", 2);
    const p = mentionPayload(reviewer, { note: { id: "r:bbbbbbbbbbbb", value: mine }, thread: T, notes: [head, mine], frameName: "Frame 1", board: frameBoard(board(), F, BTN) });
    expect(p.about).toBe('Rectangle "Book now"');
    expect((p.board as BoardView).shapes).toHaveLength(3);
    expect(p.board).not.toHaveProperty("pinned");
  });

  it("always fits the Agent's 16 KB limit, giving up old notes and loose shapes before the pinned shape and the comment", () => {
    // Three bytes a character: a long thread in this script would be about 30 KB as it was sent before.
    const long = "看".repeat(600);
    const notes: Note[] = [newThread(F, ASHA, long, 1, BTN), ...Array.from({ length: 14 }, (_, i) => newReply(T, i % 2 ? ME : ASHA, long, i + 2))];
    const mine = newReply(T, ME, `@Reviewer ${"看".repeat(1100)}`, 40);
    notes.push(mine);
    const big: BoardView = { size: { w: 600, h: 400 }, pinned: 'Rectangle "Book now"', shapes: [
      { kind: "rect", x: 0, y: 0, w: 1, h: 1, text: "Book now", pinned: true },
      ...Array.from({ length: 39 }, (_, i) => ({ kind: "text" as const, x: 0, y: i, w: 1, h: 1, text: "看".repeat(200) })),
    ] };
    const p = mentionPayload(reviewer, { note: { id: "r:dddddddddddd", value: mine }, thread: T, notes, frameName: "Frame 1", board: big });
    expect(new TextEncoder().encode(JSON.stringify(p)).byteLength).toBeLessThanOrEqual(PAYLOAD_BYTES);
    const shapes = (p.board as BoardView | undefined)?.shapes ?? [];
    expect(shapes.some((s) => s.pinned)).toBe(true);
    expect((p.comment as { text: string }).text.startsWith("@Reviewer")).toBe(true);
    const thread = p.thread as { text: string }[];
    expect(thread.length).toBeGreaterThanOrEqual(1);
    expect(p.earlier).toBe(notes.length - thread.length);
    // a short thread on a small frame is sent whole
    const small = mentionPayload(reviewer, { note: { id: "r:eeeeeeeeeeee", value: mine }, thread: T, notes: [notes[0] as Note, mine], frameName: "Frame 1", board: frameBoard(board(), F) });
    expect(small.thread).toHaveLength(2);
    expect((small.board as BoardView).shapes).toHaveLength(3);
  });
});

/** A comments room as a map, and an Agent that answers as each test says. */
function harness(agent: (action: string, input: unknown) => unknown, o: { kv?: Map<string, unknown>; since?: number; sleep?: (ms: number) => Promise<void>; queued?: boolean } = {}) {
  const notes = new Map<string, Note>();
  const calls: { action: string; input: unknown }[] = [];
  let now = 1000;
  const kvMap = o.kv ?? new Map<string, unknown>();
  const deps: BoardBotsDeps = {
    call: async (action, input) => { calls.push({ action, input }); return agent(action, input); },
    write: async (id, note) => {
      notes.set(id, note);
      return { id, value: note, seq: o.queued ? 1.5 : 1, ...(o.queued ? { pending: true } : {}) };
    },
    get: (id) => notes.get(id),
    kv: { get: async <V,>(k: string) => (kvMap.get(k) as V | undefined) ?? null, set: async (k, v) => { kvMap.set(k, v); } },
    now: () => now,
    sleep: async (ms) => { if (o.sleep) await o.sleep(ms); now += ms; },
  };
  const engine = new BoardBotsEngine(deps, { bots: "bots", fired: "fired" }, ME, o.since ?? 100);
  const entries = (): NoteEntry[] => [...notes].map(([id, value]) => ({ id, value }));
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { engine, notes, calls, entries, flush, kv: kvMap, advance: (ms: number) => { now += ms; } };
}

describe("the engine", () => {
  it("fires my new comment that tags a board bot once, and posts its answer in the thread as the bot", async () => {
    const h = harness(() => ({ fired: true, status: "done", text: "Make the heading bigger." }));
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    h.notes.set(T, newThread("f1:1", ME, "@Reviewer how does this read?", 200));
    h.engine.observe(h.entries(), () => "Frame 1");
    h.engine.observe(h.entries(), () => "Frame 1");
    await h.flush(); await h.flush();
    expect(h.calls.filter((c) => c.action === BOT_TRIGGER)).toHaveLength(1);
    expect(must(h.calls[0]).input).toMatchObject({ botId: "bot_rev", kind: "mention", idempotencyKey: idempotencyKey(T, reviewer) });
    const reply = [...h.notes.values()].find((n) => n.kind === "reply");
    expect(reply).toMatchObject({ kind: "reply", thread: T, text: "Make the heading bigger.", author: { id: "bot:usr_me/bot_rev", name: "Reviewer" } });
    expect(h.engine.status.get(T)).toEqual([{ key: "k1", kind: "answered", bot: "Reviewer" }]);
    // the bot's own reply tags nothing and is not mine, so nothing more fires
    h.engine.observe(h.entries(), () => "Frame 1");
    await h.flush();
    expect(h.calls).toHaveLength(1);
  });

  it("keeps a line for each bot tagged in one comment, and sends each the frame it is about", async () => {
    let release: (v: unknown) => void = () => {};
    const slow = new Promise((r) => { release = r; });
    const h = harness(async (_a, input) => ((input as { botId: string }).botId === "bot_slow" ? slow : { fired: true, status: "done", text: "Fine by me." }));
    const other: BoardBot = { key: "k9", botId: "bot_slow", title: "Copy", added: 1 };
    await h.engine.load();
    await h.engine.setBots([reviewer, other]);
    h.notes.set(T, newThread(F, ME, "@Reviewer and @Copy, is this clear?", 200, BTN));
    h.engine.observe(h.entries(), () => "Frame 1", (frame, pinned) => frameBoard(board(), frame, pinned));
    for (let i = 0; i < 4; i++) await h.flush();
    expect(h.engine.status.get(T)).toEqual([{ key: "k1", kind: "answered", bot: "Reviewer" }, { key: "k9", kind: "answering", bot: "Copy" }]);
    release({ fired: false, reason: "disabled" });
    for (let i = 0; i < 4; i++) await h.flush();
    expect(h.engine.status.get(T)?.map((x) => x.kind)).toEqual(["answered", "failed"]);
    const sent = h.calls.filter((c) => c.action === BOT_TRIGGER).map((c) => (c.input as { payload: Record<string, unknown> }).payload);
    expect(sent).toHaveLength(2);
    for (const p of sent) expect(p).toMatchObject({ about: 'Rectangle "Book now"', board: { size: { w: 600, h: 400 } } });
  });

  it("does not let an older reply's receipt overwrite a newer mention of the same bot", async () => {
    let trigger = 0;
    const h = harness(() => ++trigger === 1 ? { fired: true, status: "done", text: "First answer" } :
      { fired: false, reason: "disabled" }, { queued: true });
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    h.notes.set(T, newThread(F, ME, "@Reviewer check the heading", 200));
    h.engine.observe(h.entries(), () => "Frame 1");
    await h.flush();
    expect(h.engine.status.get(T)).toMatchObject([{ kind: "sharing" }]);
    const first = must(h.entries().find(entry => entry.value.kind === "reply"));
    h.notes.set("r:222222222222", newReply(T, ME, "@Reviewer now the copy", 300));
    h.engine.observe(h.entries(), () => "Frame 1");
    await h.flush();
    expect(h.engine.status.get(T)).toMatchObject([{ kind: "failed", why: expect.stringContaining("turned off") }]);
    h.engine.repliesChanged([{ ...first, seq: 3 }], []);
    expect(h.engine.status.get(T)).toMatchObject([{ kind: "failed", why: expect.stringContaining("turned off") }]);
    expect(h.calls).toHaveLength(2);
  });

  it("never fires for a teammate's comment, an old comment, a pending one, or a bot not on this board", async () => {
    const h = harness(() => ({ fired: true, status: "done", text: "hi" }), { since: 500 });
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    const entries: NoteEntry[] = [
      { id: "t:asha00000001", value: newThread("f1:1", ASHA, "@Reviewer please", 900) },
      { id: "t:old000000001", value: newThread("f1:1", ME, "@Reviewer before the switch", 400) },
      { id: "t:pend00000001", value: newThread("f1:1", ME, "@Reviewer not stored yet", 900), pending: true },
      { id: "t:other0000001", value: newThread("f1:1", ME, "@Someone else", 900) },
    ];
    expect(h.engine.due(entries)).toEqual([]);
  });

  it("does not fire again after a reload for a comment it already fired", async () => {
    const kv = new Map<string, unknown>();
    const first = harness(() => ({ fired: true, status: "done", text: "ok" }), { kv });
    await first.engine.load();
    await first.engine.setBots([reviewer]);
    first.notes.set(T, newThread("f1:1", ME, "@Reviewer look", 200));
    first.engine.observe(first.entries(), () => "Frame 1");
    await first.flush(); await first.flush();
    const again = harness(() => ({ fired: true, status: "done", text: "ok" }), { kv });
    await again.engine.load();
    expect(again.engine.bots).toEqual([reviewer]);
    expect(again.engine.due(first.entries())).toEqual([]);
  });

  it("does not post a late bot answer after the Canvas board's bot engine closes", async () => {
    let release!: (v: unknown) => void;
    const answer = new Promise(resolve => { release = resolve; });
    const h = harness(() => answer);
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    h.notes.set(T, newThread(F, ME, "@Reviewer check the heading", 200));
    h.engine.observe(h.entries(), () => "Frame 1");
    expect(h.calls.map(call => call.action)).toEqual([BOT_TRIGGER]);
    h.engine.close();

    release({ fired: true, status: "done", text: "Use a shorter heading." });
    await h.flush();
    expect([...h.notes.values()].map(note => note.kind)).toEqual(["thread"]);
  });

  it("follows a run that waits for my OK, then posts; says why when a bot cannot answer", async () => {
    let polls = 0;
    const h = harness((action) => {
      if (action === BOT_TRIGGER) return { fired: true, status: "waiting", runId: "run_9" };
      if (action === RUN_GET) return ++polls < 3 ? { status: "running", paused: true } : { status: "done", text: "Approved and answered." };
      return null;
    });
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    h.notes.set(T, newThread("f1:1", ME, "@Reviewer go", 200));
    h.engine.observe(h.entries(), () => "Frame 1");
    for (let i = 0; i < 10; i++) await h.flush();
    expect([...h.notes.values()].some((n) => n.kind === "reply" && n.text === "Approved and answered.")).toBe(true);

    const no = harness(() => ({ fired: false, reason: "disabled" }));
    await no.engine.load();
    await no.engine.setBots([reviewer]);
    no.notes.set(T, newThread("f1:1", ME, "@Reviewer go", 200));
    no.engine.observe(no.entries(), () => "Frame 1");
    await no.flush(); await no.flush();
    expect(no.engine.status.get(T)).toMatchObject([{ kind: "failed", why: expect.stringMatching(/turned off/) }]);
    expect([...no.notes.values()].some((n) => n.kind === "reply")).toBe(false);
  });


  it("keeps following the same triggered bot after a temporary read failure", async () => {
    let polls = 0;
    const h = harness((action) => {
      if (action === BOT_TRIGGER) return { fired: true, status: "waiting", runId: "run_exact" };
      if (++polls === 1) throw new Error("Agent briefly unavailable");
      return { runId: "run_exact", status: "done", text: "Keep the active label visible." };
    });
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    h.notes.set(T, newThread(F, ME, "@Reviewer check the label", 200));
    h.engine.observe(h.entries(), () => "Frame 1");
    await h.flush();
    expect(h.calls.map(c => [c.action, c.action === RUN_GET ? c.input : undefined])).toEqual([
      [BOT_TRIGGER, undefined], [RUN_GET, { task: "run_exact" }], [RUN_GET, { task: "run_exact" }],
    ]);
    expect([...h.notes.values()].filter(note => note.kind === "reply")).toEqual([
      expect.objectContaining({ thread: T, text: "Keep the active label visible." }),
    ]);
    expect(h.engine.status.get(T)).toMatchObject([{ kind: "answered" }]);
  });

  it("does not poll a triggered bot if its board closes during the polling delay", async () => {
    let sleeping = false;
    let release = () => {};
    const delay = new Promise<void>(resolve => { release = resolve; });
    const h = harness((action) => action === BOT_TRIGGER
      ? { fired: true, status: "waiting", runId: "run_old" }
      : { runId: "run_old", status: "done", text: "Late answer" },
    { sleep: async () => { sleeping = true; await delay; } });
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    h.notes.set(T, newThread(F, ME, "@Reviewer check the label", 200));
    h.engine.observe(h.entries(), () => "Frame 1");
    await h.flush();
    expect(sleeping).toBe(true);
    h.engine.close();
    release();
    await h.flush();
    expect(h.calls.map(c => c.action)).toEqual([BOT_TRIGGER]);
    expect([...h.notes.values()].map(note => note.kind)).toEqual(["thread"]);
  });


  it("stops retrying unavailable run reads at the existing deadline without claiming the bot is still working", async () => {
    const h = harness((action) => {
      if (action === BOT_TRIGGER) return { fired: true, status: "waiting", runId: "run_exact" };
      throw new Error("Agent unavailable");
    });
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    h.notes.set(T, newThread(F, ME, "@Reviewer check the label", 200));
    h.engine.observe(h.entries(), () => "Frame 1");
    await h.flush();
    expect(h.calls.filter(c => c.action === BOT_TRIGGER)).toHaveLength(1);
    const polls = h.calls.filter(c => c.action === RUN_GET);
    expect(polls.length).toBeGreaterThan(1);
    expect(polls.length).toBeLessThanOrEqual(Math.floor(FOLLOW_MS / FOLLOW_EVERY_MS));
    expect(h.engine.status.get(T)).toMatchObject([{ kind: "failed", why: expect.stringMatching(/could not be checked/) }]);
    expect([...h.notes.values()].map(note => note.kind)).toEqual(["thread"]);
  });

  it("stops following after a while, and does not answer into a resolved thread", async () => {
    const h = harness((action) => (action === BOT_TRIGGER ? { fired: true, status: "running", runId: "run_1" } : { status: "running" }));
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    h.notes.set(T, newThread("f1:1", ME, "@Reviewer go", 200));
    h.engine.observe(h.entries(), () => "Frame 1");
    for (let i = 0; i < FOLLOW_MS / 4000 + 20; i++) await h.flush();
    expect(h.engine.status.get(T)).toMatchObject([{ kind: "failed", why: expect.stringMatching(/still working/) }]);

    const r = harness(() => ({ fired: true, status: "done", text: "late" }));
    await r.engine.load();
    await r.engine.setBots([reviewer]);
    r.notes.set(T, { ...newThread("f1:1", ME, "@Reviewer go", 200) });
    r.engine.observe(r.entries(), () => "Frame 1");
    r.notes.set(T, { ...newThread("f1:1", ME, "@Reviewer go", 200), resolved: { by: ME, at: 300 } });
    await r.flush(); await r.flush();
    expect([...r.notes.values()].some((n) => n.kind === "reply")).toBe(false);
    expect(r.engine.status.get(T)).toMatchObject([{ kind: "failed", why: expect.stringMatching(/resolved/) }]);
  });
});
