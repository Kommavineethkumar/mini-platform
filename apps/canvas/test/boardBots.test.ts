// Tag a bot on the board (Labs `labsTagBots`): which comments start which bot, what the bot is sent, and what lands in the
// thread. Only my own stored comment, written since the switch was on, that tags a bot I added to this board fires it, once.
import { describe, expect, it } from "vitest";
import {
  BOT_TRIGGER, BoardBotsEngine, FOLLOW_MS, RUN_GET, addBoardBot, addProblem, botAuthor, botLabel, idempotencyKey, insertTag,
  mentionPayload, readBoardBots, readMyBots, readTrigger, replyText, statusLine, suggestBots, tagBotsOn, tagQuery, taggedBots,
  type BoardBot, type BoardBotsDeps, type NoteEntry,
} from "../src/boardBots";
import { MAX_COMMENT, newReply, newThread, type Author, type Note, type ThreadId } from "../src/feedback";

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
});

/** A comments room as a map, and an Agent that answers as each test says. */
function harness(agent: (action: string, input: unknown) => unknown, o: { kv?: Map<string, unknown>; since?: number } = {}) {
  const notes = new Map<string, Note>();
  const calls: { action: string; input: unknown }[] = [];
  let now = 1000;
  const kvMap = o.kv ?? new Map<string, unknown>();
  const deps: BoardBotsDeps = {
    call: async (action, input) => { calls.push({ action, input }); return agent(action, input); },
    write: async (id, note) => { notes.set(id, note); },
    get: (id) => notes.get(id),
    kv: { get: async <V,>(k: string) => (kvMap.get(k) as V | undefined) ?? null, set: async (k, v) => { kvMap.set(k, v); } },
    now: () => now,
    sleep: async (ms) => { now += ms; },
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
    expect(h.engine.status.get(T)).toEqual({ kind: "answered", bot: "Reviewer" });
    // the bot's own reply tags nothing and is not mine, so nothing more fires
    h.engine.observe(h.entries(), () => "Frame 1");
    await h.flush();
    expect(h.calls).toHaveLength(1);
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
    expect(no.engine.status.get(T)).toMatchObject({ kind: "failed", why: expect.stringMatching(/turned off/) });
    expect([...no.notes.values()].some((n) => n.kind === "reply")).toBe(false);
  });

  it("stops following after a while, and does not answer into a resolved thread", async () => {
    const h = harness((action) => (action === BOT_TRIGGER ? { fired: true, status: "running", runId: "run_1" } : { status: "running" }));
    await h.engine.load();
    await h.engine.setBots([reviewer]);
    h.notes.set(T, newThread("f1:1", ME, "@Reviewer go", 200));
    h.engine.observe(h.entries(), () => "Frame 1");
    for (let i = 0; i < FOLLOW_MS / 4000 + 20; i++) await h.flush();
    expect(h.engine.status.get(T)).toMatchObject({ kind: "failed", why: expect.stringMatching(/still working/) });

    const r = harness(() => ({ fired: true, status: "done", text: "late" }));
    await r.engine.load();
    await r.engine.setBots([reviewer]);
    r.notes.set(T, { ...newThread("f1:1", ME, "@Reviewer go", 200) });
    r.engine.observe(r.entries(), () => "Frame 1");
    r.notes.set(T, { ...newThread("f1:1", ME, "@Reviewer go", 200), resolved: { by: ME, at: 300 } });
    await r.flush(); await r.flush();
    expect([...r.notes.values()].some((n) => n.kind === "reply")).toBe(false);
    expect(r.engine.status.get(T)).toMatchObject({ kind: "failed", why: expect.stringMatching(/resolved/) });
  });
});
