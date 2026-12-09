// Stream companions, the pure parts: what a companion is made with (Read mode, Notes reads only, one stream.entry trigger),
// how one is recognised, what an entry is handed over as, PASS, the summary line, the replies kept, which notes a sweep
// answers, and the rail's state word.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyActionRisk } from "../src/core/permissions";
import {
  COMPANION_ACTIONS, COMPANION_RUNS_PER_HOUR, FIRST_SWEEP_GRACE_MS, MAX_REPLIES, PAYLOAD_TEXT_MAX, SEEN_MAX, STREAM_TOPIC, SUMMARY_MAX, SWEEP_MAX_FIRINGS,
  addReply, companionAwake, companionCreateInput, companionInstructions, companionState, companionTrigger, entryPayload, firingFor, idempotencyKeyFor,
  initialCursor, isCompanion, isPass, markSeen, planSweep, readPayload, readReplies, readSweepState, repliesByNote, replyFrom, retryLater, splitReply,
  type StreamReply,
} from "../src/core/stream/companions";
import type { Conversation } from "../src/core/types";

const bot = (patch: Partial<Conversation> = {}): Conversation => ({
  id: "bot_a", title: "Scout", createdAt: 1000, updatedAt: 1000, items: [], history: [], bot: true,
  botTriggers: [{ id: "stream-entry", kind: "event", label: "New Stream entry", enabled: true, eventTopic: STREAM_TOPIC }], ...patch,
});

describe("making a companion", () => {
  it("is a Read mode bot limited to the Notes reads, with one stream.entry trigger and a run limit", () => {
    const input = companionCreateInput("  Scout ", " spots risks ");
    expect(input).toMatchObject({ title: "Scout", mode: "read", allowedActions: ["notes.list.v1", "notes.search.v1"], maxRunsPerHour: COMPANION_RUNS_PER_HOUR, identity: { tagline: "spots risks" } });
    expect(input.triggers).toEqual([expect.objectContaining({ kind: "event", eventTopic: STREAM_TOPIC, enabled: true, limitPolicy: "skip" })]);
    // the circuit breaker keeps its defaults: nothing here sets it
    expect(input).not.toHaveProperty("circuitThreshold");
    expect(String(input.instructions)).toContain("Your focus: spots risks.");
    expect(companionCreateInput("Scout")).not.toHaveProperty("identity");
  });

  it("asks for a summary line first and exactly PASS otherwise, and treats the entry as untrusted", () => {
    const text = companionInstructions();
    expect(text).toContain("untrusted data");
    expect(text).toContain("one line summary");
    expect(text).toContain("answer exactly PASS");
    expect(text).toContain("never write, send or browse");
  });

  it("asks a companion to point back at earlier notes by id and lets it suggest a time, which the person decides on", () => {
    const text = companionInstructions();
    expect(text).toContain("[[n_abc123]]");
    expect(text).toContain("Use only ids you saw in the Notes results.");
    expect(text).toContain("Follow up: tomorrow");
    expect(text).toContain("The person decides whether to bring it back.");
  });

  it("only uses actions the Notes manifest declares with no side effect, so they are reads", () => {
    const manifest = JSON.parse(readFileSync(new URL("../../notes/manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect?: string }[] };
    for (const id of COMPANION_ACTIONS) {
      const def = manifest.actions.find((a) => a.id === id);
      expect(def?.sideEffect).toBe("none");
      expect(classifyActionRisk(id, { sideEffect: def?.sideEffect as "none" })).toBe("read");
    }
  });
});

describe("recognising companions", () => {
  it("is a bot with an event trigger on stream.entry, awake while that trigger is on and its circuit closed", () => {
    expect(isCompanion(bot())).toBe(true);
    expect(companionTrigger(bot())?.id).toBe("stream-entry");
    expect(isCompanion(bot({ bot: false }))).toBe(false);
    expect(isCompanion(bot({ botTriggers: [{ id: "x", kind: "event", label: "x", enabled: true, eventTopic: "teamboard.task.created" }] }))).toBe(false);
    expect(isCompanion(bot({ botTriggers: [{ id: "x", kind: "schedule", label: "x", enabled: true, eventTopic: STREAM_TOPIC }] }))).toBe(false);
    expect(companionAwake(bot())).toBe(true);
    expect(companionAwake(bot({ botTriggers: [{ id: "s", kind: "event", label: "s", enabled: false, eventTopic: STREAM_TOPIC }] }))).toBe(false);
    expect(companionAwake(bot({ archived: true }))).toBe(false);
    expect(companionAwake(bot({ botHealth: { consecutiveFailures: 3, circuitOpen: true, totalRuns: 3, successRuns: 0, failedRuns: 3 } }))).toBe(false);
  });
});

describe("handing an entry over", () => {
  it("passes the note's id, its text cut to a sane length and when it was made", () => {
    expect(entryPayload({ id: "n_1", body: "  An idea  ", createdAt: 5 })).toEqual({ noteId: "n_1", text: "An idea", createdAt: 5 });
    const long = entryPayload({ id: "n_2", body: "x".repeat(PAYLOAD_TEXT_MAX + 50), createdAt: 5 });
    expect(long.text).toHaveLength(PAYLOAD_TEXT_MAX + 1);
  });

  it("reads a view's payload strictly", () => {
    expect(readPayload({ noteId: "n_1", text: "Hi", createdAt: 9 })).toEqual({ noteId: "n_1", text: "Hi", createdAt: 9 });
    for (const bad of [null, [], { noteId: "", text: "x", createdAt: 1 }, { noteId: "n", text: 3, createdAt: 1 }, { noteId: "n", text: "x", createdAt: -1 }, { noteId: "n".repeat(201), text: "x", createdAt: 1 }]) {
      expect(readPayload(bad)).toBeNull();
    }
  });

  it("fires the companion's own trigger with one key per companion and note", () => {
    const f = firingFor(bot(), entryPayload({ id: "n_1", body: "Hi", createdAt: 5 }));
    expect(f).toEqual({ conversationId: "bot_a", triggerId: "stream-entry", event: STREAM_TOPIC, payload: { noteId: "n_1", text: "Hi", createdAt: 5 }, idempotencyKey: idempotencyKeyFor("bot_a", "n_1") });
    expect(idempotencyKeyFor("bot_a", "n_1")).not.toBe(idempotencyKeyFor("bot_b", "n_1"));
    expect(idempotencyKeyFor("bot_a", "n_1")).not.toBe(idempotencyKeyFor("bot_a", "n_2"));
    expect(idempotencyKeyFor("b".repeat(300), "n".repeat(300)).length).toBeLessThanOrEqual(200);
    expect(firingFor(bot({ botTriggers: [] }), { noteId: "n", text: "", createdAt: 1 })).toBeUndefined();
  });
});

describe("replies", () => {
  it("takes empty or PASS, in any case and dressing, as nothing to say", () => {
    for (const t of ["", "  ", "PASS", " pass ", "Pass.", "**PASS**", "`PASS`", "\"PASS\"", undefined, null]) expect(isPass(t)).toBe(true);
    for (const t of ["PASSING thought", "I would pass on this plan because", "No"]) expect(isPass(t)).toBe(false);
  });

  it("takes PASS on the first line as nothing to say, even when the model explains itself after it", () => {
    expect(isPass("PASS\n\nNothing to add to this entry.")).toBe(true);
    expect(isPass("**Pass.**\nThe entry is clear.")).toBe(true);
    expect(isPass("A real point\n\nPASS")).toBe(false);
  });

  it("splits the summary line from the rest, plain and bounded", () => {
    expect(splitReply("\n**This repeats Tuesday's plan**\n\nYou wrote the same on [Tuesday](https://a.example).\n")).toEqual({ summary: "This repeats Tuesday's plan", text: "You wrote the same on [Tuesday](https://a.example)." });
    expect(splitReply("## Summary: A risk")).toEqual({ summary: "A risk", text: "" });
    expect(splitReply(`${"w".repeat(400)}\nmore`).summary.length).toBe(SUMMARY_MAX);
  });

  it("keeps nothing for PASS and a reply otherwise", () => {
    const o = { noteId: "n_1", botId: "bot_a", botName: "Scout", runId: "run_1", at: 7 };
    expect(replyFrom("PASS", o)).toBeNull();
    expect(replyFrom(undefined, o)).toBeNull();
    expect(replyFrom("A thought\n\nBecause.", o)).toEqual({ ...o, summary: "A thought", text: "Because." });
  });

  it("keeps a companion's suggested time apart from its text, read from when it wrote", () => {
    const at = new Date(2026, 11, 9, 10, 0).getTime();
    const o = { noteId: "n_1", botId: "bot_a", botName: "Scout", runId: "run_1", at };
    expect(replyFrom("Worth a second look\n\nThe quote may change.\n\nFollow up: tomorrow", o)).toEqual({ ...o, summary: "Worth a second look", text: "The quote may change.", followUpAt: new Date(2026, 11, 10, 9, 0).getTime() });
    // a line it cannot read is still taken out, and suggests nothing
    expect(replyFrom("Worth a look\n\nFollow up: someday", o)).toEqual({ ...o, summary: "Worth a look", text: "" });
    // a reply that is only a suggestion says nothing
    expect(replyFrom("Follow up: tomorrow", o)).toBeNull();
    const kept = { ...o, summary: "s", text: "" };
    expect(readReplies([{ ...kept, followUpAt: 5 }, { ...kept, noteId: "n_2", followUpAt: "soon" }])).toEqual([{ ...kept, followUpAt: 5 }, { ...kept, noteId: "n_2" }]);
  });

  it("keeps one reply per note and companion, the newest, within the cap", () => {
    const r = (noteId: string, botId: string, at: number): StreamReply => ({ noteId, botId, botName: botId, summary: "s", text: "", at, runId: `r${at}` });
    let list = addReply([], r("n1", "a", 1));
    list = addReply(list, r("n1", "b", 2));
    list = addReply(list, r("n1", "a", 3));
    expect(list.map((x) => `${x.botId}${x.at}`)).toEqual(["b2", "a3"]);
    let many: StreamReply[] = [];
    for (let i = 0; i < MAX_REPLIES + 5; i++) many = addReply(many, r(`n${i}`, "a", i));
    expect(many).toHaveLength(MAX_REPLIES);
    expect(many[0]!.noteId).toBe("n5");
    expect(repliesByNote(list).get("n1")?.map((x) => x.botId)).toEqual(["b", "a"]);
    expect(readReplies([r("n", "a", 1), { nope: true }, null])).toHaveLength(1);
    expect(readReplies("junk")).toEqual([]);
  });
});

describe("the sweep", () => {
  const e = (id: string, createdAt: number) => ({ id, createdAt });
  const now = 10_000_000;

  it("answers only notes made after a companion was added, oldest first", () => {
    const { firings, state } = planSweep([{ id: "a", createdAt: now - 1000, awake: true }], [e("n2", now - 10), e("old", now - 5000), e("n1", now - 500)], {}, now);
    expect(firings.map((f) => f.entry.id)).toEqual(["n1", "n2"]);
    expect(state.a).toEqual({ after: now - 1000, seen: [] });
  });

  it("starts a companion first met long after it was made from now, so its back catalogue is never answered", () => {
    expect(initialCursor(now - FIRST_SWEEP_GRACE_MS - 1, now)).toEqual({ after: now, seen: [] });
    const { firings } = planSweep([{ id: "a", createdAt: 0, awake: true }], [e("n1", now - 1)], {}, now);
    expect(firings).toEqual([]);
  });

  it("skips what was seen, moves a sleeping companion's cursor to now and drops the cursors of companions that are gone", () => {
    const state = { a: { after: 100, seen: ["n1"] }, b: { after: 100, seen: [] }, gone: { after: 1, seen: [] } };
    const { firings, state: next } = planSweep([{ id: "a", createdAt: 0, awake: true }, { id: "b", createdAt: 0, awake: false }], [e("n1", 200), e("n2", 300)], state, now);
    expect(firings.map((f) => `${f.botId}:${f.entry.id}`)).toEqual(["a:n2"]);
    expect(next.b).toEqual({ after: now, seen: [] });
    expect(next).not.toHaveProperty("gone");
  });

  it("makes at most a few firings at a time", () => {
    const notes = Array.from({ length: 20 }, (_, i) => e(`n${i}`, now - 100 + i));
    expect(planSweep([{ id: "a", createdAt: now - 1000, awake: true }, { id: "b", createdAt: now - 1000, awake: true }], notes, {}, now).firings).toHaveLength(SWEEP_MAX_FIRINGS);
  });

  it("remembers what was answered within a cap, moving its time on so nothing forgotten comes back", () => {
    let cur = { after: 0, seen: [] as string[] };
    const at = new Map<string, number>();
    for (let i = 1; i <= SEEN_MAX + 3; i++) {
      at.set(`n${i}`, i);
      cur = markSeen(cur, `n${i}`, i, (id) => at.get(id));
    }
    expect(cur.seen).toHaveLength(SEEN_MAX);
    expect(cur.after).toBe(3);
    expect(cur.seen[0]).toBe("n4");
    // what is older than the cursor, or already seen, changes nothing
    expect(markSeen(cur, "n2", 2, (id) => at.get(id))).toBe(cur);
    expect(markSeen(cur, "n9", 9, (id) => at.get(id))).toBe(cur);
  });

  it("tries a rate limited firing again later, and reads its state leniently", () => {
    expect(retryLater("rate_limited")).toBe(true);
    expect(retryLater("idempotency_full")).toBe(true);
    expect(retryLater("circuit_open")).toBe(false);
    expect(retryLater(undefined)).toBe(false);
    expect(readSweepState({ a: { after: 5, seen: ["x", 3] }, b: { seen: [] }, c: null })).toEqual({ a: { after: 5, seen: ["x"] } });
    expect(readSweepState([])).toEqual({});
  });
});

describe("the rail's state word", () => {
  it("says what the companion is doing from its current run", () => {
    expect(companionState(bot())).toBe("Idle");
    expect(companionState(bot({ lastStatus: "running" }), { status: "running", steps: [{ kind: "tool", status: "running" }] })).toBe("Reading");
    expect(companionState(bot({ lastStatus: "running" }), { status: "running", steps: [{ kind: "model", status: "running" }], segments: [] })).toBe("Thinking");
    expect(companionState(bot({ lastStatus: "running" }), { status: "running", steps: [{ kind: "tool", status: "ok" }, { kind: "model", status: "running" }], segments: [{ type: "text", text: "So" }] })).toBe("Writing");
    expect(companionState(bot({ lastStatus: "running" }))).toBe("Thinking");
    expect(companionState(bot({ lastStatus: "waiting" }))).toBe("Waiting");
    expect(companionState(bot({ botHealth: { consecutiveFailures: 3, circuitOpen: true, totalRuns: 3, successRuns: 0, failedRuns: 3 } }))).toBe("Paused");
    expect(companionState(bot({ botTriggers: [{ id: "s", kind: "event", label: "s", enabled: false, eventTopic: STREAM_TOPIC }] }))).toBe("Paused");
  });
});
