// The Bots page's roster in words: one card per bot with its state, a status line (what it is working on, what it
// needs, when it runs next, or when it was last active), the last thing it said, and the order the cards come in.
import { describe, expect, it } from "vitest";
import type { BotTrigger, Conversation, Run } from "../src/core/types";
import { convSummary } from "../src/core/store";
import { ROSTER_SAID_MAX, botRoster, botRowsInRosterOrder, lastActiveAt, lastSaid, nextRunAt, recentBots } from "../src/ui/bots/roster";

type View = Parameters<typeof botRoster>[0];

// A Monday, at noon in the machine's own zone: schedules without a zone are read in it.
const NOW = new Date(2026, 10, 23, 12, 0, 0).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;
const view = (extra: Partial<Record<keyof View, unknown>> = {}): View => ({ sessions: {}, runs: {}, deadLetters: [], ...extra }) as unknown as View;
const bot = (id: string, extra: Partial<Conversation> = {}): Conversation =>
  ({ id, title: id, bot: true, botRole: "Release researcher", createdAt: 1, updatedAt: 1, items: [], history: [], lastStatus: "done", ...extra }) as Conversation;
const trigger = (extra: Partial<BotTrigger> = {}): BotTrigger => ({ id: "t1", kind: "schedule", label: "Daily", enabled: true, ...extra });
const said = (text: string): Conversation["history"][number] => ({ role: "assistant", content: [{ type: "text", text }] });
const card = (extra: Partial<Conversation> = {}, v: View = view()) => {
  const [only] = botRoster(v, [bot("b", extra)], NOW);
  if (!only) throw new Error("the bot has no card");
  return only;
};

describe("lastSaid", () => {
  it("is the bot's last words, on one line", () => {
    const history = [said("First."), { role: "user" as const, content: "And now?" }, said("Two releases\n\nshipped   today.")];
    expect(lastSaid(bot("b", { history }))).toBe("Two releases shipped today.");
  });

  it("reads past tool traffic and reasoning to the last thing it wrote", () => {
    const history: Conversation["history"] = [
      said("The build is green."),
      { role: "assistant", content: [{ type: "thinking", thinking: "Check again.", signature: "s" }, { type: "tool_use", id: "u1", name: "notes.list", input: {} }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "u1", content: "ok" }] },
    ];
    expect(lastSaid(bot("b", { history }))).toBe("The build is green.");
  });

  it("is never what the person or a trigger sent it", () => {
    expect(lastSaid(bot("b", { history: [{ role: "user", content: "Read the release notes." }] }))).toBe("");
    expect(lastSaid(bot("b", { items: [{ kind: "user", id: "i1", text: "Hello", at: 5 }] }))).toBe("");
  });

  it("is cut to a length a card can hold", () => {
    const out = lastSaid(bot("b", { history: [said("word ".repeat(200))] }));
    expect(out.length).toBeLessThanOrEqual(ROSTER_SAID_MAX);
    expect(out.endsWith("…")).toBe(true);
  });

  it("is nothing for a bot that has said nothing", () => {
    expect(lastSaid(bot("b"))).toBe("");
    expect(lastSaid(bot("b", { history: [said("   ")] }))).toBe("");
  });
});

describe("lastActiveAt", () => {
  it("is the later of its last run and the last thing in its chat", () => {
    const health = { lastRunAt: NOW - 3 * HOUR } as Conversation["botHealth"];
    expect(lastActiveAt(bot("b", { botHealth: health }))).toBe(NOW - 3 * HOUR);
    expect(lastActiveAt(bot("b", { botHealth: health, items: [{ kind: "user", id: "i1", text: "Hi", at: NOW - HOUR }] }))).toBe(NOW - HOUR);
  });

  it("is unknown for a bot nothing has happened to, however lately it was edited", () => {
    expect(lastActiveAt(bot("b", { updatedAt: NOW }))).toBeUndefined();
  });
});

describe("nextRunAt", () => {
  it("is the soonest time a schedule that is switched on fires", () => {
    const at = nextRunAt(bot("b", { botTriggers: [trigger({ scheduleHint: "Every day at 18:00" }), trigger({ id: "t2", scheduleHint: "Every day at 15:30" })] }), NOW);
    expect(at).toBe(new Date(2026, 10, 23, 15, 30, 0).getTime());
  });

  it("ignores a schedule that is off, a trigger that is not a schedule, and a hint nobody can read", () => {
    const botTriggers = [trigger({ enabled: false, scheduleHint: "Every day at 15:30" }), trigger({ id: "t2", kind: "mention" }), trigger({ id: "t3", scheduleHint: "whenever it suits" })];
    expect(nextRunAt(bot("b", { botTriggers }), NOW)).toBeUndefined();
    expect(nextRunAt(bot("b"), NOW)).toBeUndefined();
  });
});

describe("a roster card", () => {
  it("names the bot and what it is for", () => {
    const c = card({ title: "Scout", botIdentity: { tagline: "Finds things out" } });
    expect(c).toMatchObject({ id: "b", name: "Scout", byline: "Finds things out", state: "idle" });
    expect(card({ title: " ", botRole: "" })).toMatchObject({ name: "This bot", byline: "Assistant" });
  });

  it("says what it needs from the person", () => {
    expect(card({ lastStatus: "waiting" })).toMatchObject({ state: "needs-you", status: "Needs you" });
    const steps = [{ id: "s1", kind: "tool", title: "Send the mail", status: "waiting" }] as unknown as Run["steps"];
    const v = view({ sessions: { b: { running: true, runId: "r1" } }, runs: { r1: { status: "waiting", steps } } });
    expect(card({}, v)).toMatchObject({ state: "needs-you", status: "Needs your approval" });
  });

  it("says what it is working on", () => {
    const steps = [{ id: "s1", kind: "tool", title: "Search the web", status: "running" }] as unknown as Run["steps"];
    const v = view({ sessions: { b: { running: true, runId: "r1" } }, runs: { r1: { status: "running", steps } } });
    expect(card({}, v)).toMatchObject({ state: "working", status: "Working: Search the web" });
    expect(card({}, view({ sessions: { b: { running: true, runId: "r1" } }, runs: { r1: { status: "running", steps: [] } } }))).toMatchObject({ state: "thinking", status: "Thinking" });
  });

  it("says what went wrong", () => {
    expect(card({ lastStatus: "error" })).toMatchObject({ state: "trouble", status: "Last run failed" });
    expect(card({ botHealth: { circuitOpen: true } as Conversation["botHealth"] })).toMatchObject({ state: "trouble", status: "Stopped after repeated failures" });
    const v = view({ deadLetters: [{ conversationId: "b", status: "pending" }] });
    expect(card({}, v)).toMatchObject({ state: "trouble", status: "1 failed run waits for a retry" });
  });

  it("says why it will not run by itself, and never calls that healthy", () => {
    const c = card({ botTriggers: [trigger({ enabled: false, scheduleHint: "Every day at 15:30" })] });
    expect(c).toMatchObject({ state: "paused", status: "Paused: its triggers are off" });
    expect(card({ archived: true })).toMatchObject({ state: "paused", status: "Archived" });
  });

  it("at rest, says when it runs next", () => {
    expect(card({ botTriggers: [trigger({ scheduleHint: "Every day at 15:30" })] })).toMatchObject({ state: "idle", status: "Next run today 15:30" });
    expect(card({ botTriggers: [trigger({ scheduleHint: "Every 15 minutes" })] }).status).toMatch(/^Next run (in \d+ min|any moment)$/);
  });

  it("at rest with nothing scheduled, says when it was last active", () => {
    expect(card({ botHealth: { lastRunAt: NOW - 2 * HOUR } as Conversation["botHealth"] }).status).toBe("Last active 2 h ago");
    expect(card({ items: [{ kind: "user", id: "i1", text: "Hi", at: NOW - 10 * MIN }] }).status).toBe("Last active 10 min ago");
  });

  it("says so when it has never run", () => {
    expect(card({ lastStatus: undefined })).toMatchObject({ state: "idle", status: "No runs yet" });
    expect(card({ lastStatus: undefined, botTriggers: [trigger({ scheduleHint: "Every day at 15:30" })] }).status).toBe("Next run today 15:30");
  });

  it("carries the last thing the bot said, or nothing", () => {
    expect(card({ history: [said("Two releases shipped today.")] }).said).toBe("Two releases shipped today.");
    expect(card().said).toBe("");
  });
});

describe("the roster's order", () => {
  const ids = (bots: Conversation[], v: View = view()) => botRoster(v, bots, NOW).map((b) => b.id);
  const active = (ms: number) => ({ botHealth: { lastRunAt: NOW - ms } as Conversation["botHealth"] });

  it("puts bots that need the person first, then working, then in trouble, then the rest", () => {
    const v = view({ sessions: { working: { running: true, runId: "r1" } }, runs: { r1: { status: "running", steps: [] } } });
    const bots = [bot("resting", active(MIN)), bot("failed", { lastStatus: "error", ...active(2 * MIN) }), bot("working", active(3 * MIN)), bot("asking", { lastStatus: "waiting", ...active(4 * MIN) })];
    expect(ids(bots, v)).toEqual(["asking", "working", "failed", "resting"]);
  });

  it("within a group, puts the most recently active first", () => {
    expect(ids([bot("old", active(5 * HOUR)), bot("new", active(HOUR)), bot("mid", active(2 * HOUR))])).toEqual(["new", "mid", "old"]);
    expect(ids([bot("a", { lastStatus: "waiting", ...active(5 * HOUR) }), bot("b", { lastStatus: "waiting", ...active(HOUR) })])).toEqual(["b", "a"]);
  });

  it("puts a bot nothing has happened to after the active ones, the latest changed first, then by name", () => {
    expect(ids([bot("changed-first", { updatedAt: 10 }), bot("changed-last", { updatedAt: 20 }), bot("ran", active(9 * HOUR))])).toEqual(["ran", "changed-last", "changed-first"]);
    // When it was made does not count: the chat list's rows do not carry it, and both lists keep one order.
    expect(ids([bot("made-last", { createdAt: 20 }), bot("made-first", { createdAt: 10 })])).toEqual(["made-first", "made-last"]);
  });

  it("keeps a bot that is switched off with the rest, and one that is put away last of all", () => {
    const off = { botTriggers: [trigger({ enabled: false })] };
    expect(ids([bot("away", { archived: true, ...active(MIN) }), bot("off", { ...off, ...active(2 * MIN) }), bot("resting", active(3 * MIN))])).toEqual(["off", "resting", "away"]);
  });

  it("leaves out anything that is not a bot", () => {
    expect(ids([bot("b"), bot("chat", { bot: false }), bot("mail", { mailOf: "b" }), bot("task", { workOf: "b" })])).toEqual(["b"]);
  });

  it("is empty without bots", () => {
    expect(botRoster(view(), [], NOW)).toEqual([]);
  });
});

describe("the bots to pick from, by how recently each was active", () => {
  const ids = (bots: Conversation[], v: View = view()) => recentBots(v, bots, NOW).map((b) => b.id);
  const active = (ms: number) => ({ botHealth: { lastRunAt: NOW - ms } as Conversation["botHealth"] });

  it("puts the most recently active first, whatever state each is in", () => {
    const bots = [bot("asking", { lastStatus: "waiting", ...active(4 * HOUR) }), bot("resting", active(MIN)), bot("failed", { lastStatus: "error", ...active(HOUR) })];
    expect(ids(bots)).toEqual(["resting", "failed", "asking"]);
  });

  it("puts a bot nothing has happened to last, the latest changed first", () => {
    expect(ids([bot("changed-first", { updatedAt: 10 }), bot("changed-last", { updatedAt: 20 }), bot("ran", active(9 * HOUR))])).toEqual(["ran", "changed-last", "changed-first"]);
  });

  it("leaves out bots that were put away, and chats that are a bot's mail or tasks", () => {
    expect(ids([bot("away", { archived: true, ...active(MIN) }), bot("here", active(HOUR)), bot("mail", { mailOf: "here" }), bot("task", { workOf: "here" })])).toEqual(["here"]);
  });

  it("carries the same card the Bots page shows", () => {
    const b = bot("b", active(MIN));
    expect(recentBots(view(), [b], NOW)).toEqual(botRoster(view(), [b], NOW));
  });
});

describe("the side panel's bot switcher and the Bots page", () => {
  const active = (ms: number) => ({ botHealth: { lastRunAt: NOW - ms } as Conversation["botHealth"] });
  const v = view({ sessions: { working: { running: true, runId: "r1" } }, runs: { r1: { status: "running", steps: [] } } });
  const bots = [
    bot("resting", active(MIN)),
    bot("pinned", { pinned: true, ...active(5 * HOUR) }),
    bot("failed", { lastStatus: "error", ...active(2 * MIN) }),
    bot("working", active(3 * MIN)),
    bot("asking", { lastStatus: "waiting", ...active(4 * MIN) }),
    bot("talked-to", { items: [{ kind: "user", id: "i1", text: "Hi", at: NOW - 30 * MIN }], ...active(9 * HOUR) }),
    bot("new-b", { lastStatus: undefined, updatedAt: 20 }),
    bot("new-a", { lastStatus: undefined, updatedAt: 20 }),
    bot("new-old", { lastStatus: undefined, updatedAt: 5, createdAt: 99 }),
    bot("off", { botTriggers: [trigger({ enabled: false })], ...active(2 * HOUR) }),
    bot("away", { archived: true, ...active(MIN) }),
  ];
  const rows = [...bots].reverse().map(convSummary);

  it("put the same bots in the same order", () => {
    const page = botRoster(v, bots, NOW).map((b) => b.id);
    expect(botRowsInRosterOrder(v, rows, NOW).map((r) => r.id)).toEqual(page);
    expect(page).toEqual(["asking", "working", "failed", "resting", "talked-to", "off", "pinned", "new-a", "new-b", "new-old", "away"]);
  });

  it("do not lift a pinned bot, since the Bots page does not", () => {
    const order = botRowsInRosterOrder(v, rows, NOW).map((r) => r.id);
    expect(order.indexOf("pinned")).toBeGreaterThan(order.indexOf("off"));
  });

  it("a chat-list row written before rows carried the last activity falls back to its last run", () => {
    const old = rows.map(({ lastActiveAt: _drop, ...r }) => r);
    const order = botRowsInRosterOrder(v, old, NOW).map((r) => r.id);
    // Only the bot whose last activity was a message, not a run, moves: its last run is older.
    expect(order.filter((id) => id !== "talked-to")).toEqual(botRoster(v, bots, NOW).map((b) => b.id).filter((id) => id !== "talked-to"));
  });

  it("leave out chats that are not bots", () => {
    const chats = [bot("chat", { bot: false }), bot("mail", { mailOf: "resting" }), bot("task", { workOf: "resting" })].map(convSummary);
    expect(botRowsInRosterOrder(v, chats, NOW)).toEqual([]);
  });
});
