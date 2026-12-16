// Comments to the Agent (Labs): a comment sent to the Agent keeps its pin, which finds the run the Agent started for it and
// follows it to the answer. Which run is the one, what is kept on this device, and what the pin says at each step.
import { describe, expect, it } from "vitest";
import {
  AgentReplies, FIND_MS, FOLLOW_MS, KEEP_MS, MAX_SENT, RUNS_LIST, chatTitle, findRun, readSent, sentByShape, sentKey, sentLine, storedSent,
  titleMatches, type Sent,
} from "../src/agentReplies";
import { RUN_GET } from "../src/boardBots";
import type { ShapeId } from "../src/model";

const A = "abc:1" as ShapeId, B = "abc:2" as ShapeId;
const PROMPT = 'On my canvas, about the "Event heading" text: Make this heading easier to scan.';
const QUEUED = 'Comments on my canvas:\n1. About the "Event heading" text: Bigger\n2. About a rectangle: Round the corners';
const sent = (o: Partial<Sent> = {}): Sent => ({ id: "s1", items: [{ shape: A, label: "Event heading", text: "Make this heading easier to scan." }], prompt: PROMPT, sentAt: 10_000, state: "finding", ...o });
const run = (o: Record<string, unknown>) => ({ id: "run_1", conversationId: "conv_1", title: chatTitle(PROMPT), status: "running", startedAt: 10_500, origin: "ui", steps: 0, ...o });

describe("finding the Agent's run for a send", () => {
  it("knows the title the Agent gives a chat from its first words", () => {
    expect(chatTitle(PROMPT)).toBe('On my canvas, about the "Event heading" text: Make this…');
    expect(chatTitle(QUEUED)).toBe("Comments on my canvas: 1");
    expect(chatTitle("Short one.")).toBe("Short one");
    expect(titleMatches(chatTitle(QUEUED), QUEUED)).toBe(true);
    expect(titleMatches("On my canvas, about the", PROMPT)).toBe(true);
    expect(titleMatches("On my", PROMPT)).toBe(false);
    expect(titleMatches("Something else entirely", PROMPT)).toBe(false);
    expect(titleMatches(undefined, PROMPT)).toBe(false);
  });

  it("takes the first person's run that began just after the send with that title, and nothing else", () => {
    const s = sent();
    expect(findRun({ runs: [run({})] }, s)).toBe("run_1");
    expect(findRun({ runs: [run({ id: "late", startedAt: 12_000 }), run({ id: "first", startedAt: 10_200 })] }, s)).toBe("first");
    for (const other of [
      run({ triggerSource: "trg_1" }), run({ parentRunId: "run_0" }), run({ startedAt: 5_000 }), run({ startedAt: 10_000 + FIND_MS + 1 }),
      run({ title: "What is on my calendar" }), run({ startedAt: "soon" }), { title: chatTitle(PROMPT) },
    ]) expect(findRun({ runs: [other] }, s)).toBeNull();
    expect(findRun({ runs: [run({})] }, s, new Set(["run_1"]))).toBeNull();
    expect(findRun(null, s)).toBeNull();
  });
});

describe("what is kept on this device", () => {
  it("round-trips, drops malformed and week-old sends, and keeps the newest", () => {
    const now = 20_000;
    const good = sent({ state: "answered", runId: "run_1", answer: "Use a larger size." });
    expect(readSent(JSON.parse(JSON.stringify(storedSent([good]))), now)).toEqual([good]);
    for (const raw of [null, "x", { v: 2, items: [good] }, { v: 1, items: "x" }]) expect(readSent(raw, now)).toEqual([]);
    const bad = [
      { ...good, id: "" }, { ...good, prompt: " " }, { ...good, state: "lost" }, { ...good, items: [] }, { ...good, items: [{ shape: "nope", label: "x", text: "y" }] },
      { ...good, sentAt: now - KEEP_MS - 1 },
    ];
    expect(readSent({ v: 1, items: [...bad, good, good] }, now)).toEqual([good]);
    const many = Array.from({ length: MAX_SENT + 3 }, (_, i) => sent({ id: `s${i}` }));
    const kept = readSent({ v: 1, items: many }, now);
    expect(kept).toHaveLength(MAX_SENT);
    expect(kept[0]?.id).toBe("s3");
    expect(sentKey("ws:1", "usr_a")).not.toBe(sentKey("ws:1", "usr_b"));
  });

  it("gives each shape its sends, newest first, a send of several comments on each of their shapes", () => {
    const one = sent({ id: "old", sentAt: 1 });
    const both = sent({ id: "new", sentAt: 2, items: [{ shape: A, label: "Event heading", text: "Bigger" }, { shape: B, label: "Rectangle", text: "Round" }] });
    const by = sentByShape([one, both]);
    expect(by.get(A)?.map((s) => s.id)).toEqual(["new", "old"]);
    expect(by.get(B)?.map((s) => s.id)).toEqual(["new"]);
  });

  it("says where a send is in plain words", () => {
    expect(sentLine({ state: "finding" })).toBe("Sent. Waiting for the Agent to start.");
    expect(sentLine({ state: "waiting" })).toBe("The Agent is waiting for your OK.");
    expect(sentLine({ state: "stopped", why: "was stopped" })).toBe("The Agent was stopped.");
    expect(sentLine({ state: "unknown" })).toBe("Sent. Its answer is in the Agent.");
  });
});

/** An Agent that answers as each test says, a clock that moves only when the engine sleeps, and what was saved. */
function harness(agent?: (action: string, input: unknown) => unknown) {
  let now = 10_000;
  const calls: { action: string; input: unknown }[] = [];
  const saved: (readonly Sent[])[] = [];
  const engine = new AgentReplies({
    ...(agent ? { call: async (action: string, input: unknown) => { calls.push({ action, input }); return agent(action, input); } } : {}),
    now: () => now,
    sleep: async (ms) => { now += ms; },
    save: (list) => { saved.push(list); },
  });
  const flush = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
  return { engine, calls, saved, flush, at: () => now };
}

describe("following a send", () => {

  it.each([
    { status: "done" },
    { status: "done", text: null },
    { status: "done", text: " \n\t " },
  ])("describes a completed run without displayable text without claiming it never answered (%j)", async reply => {
    const h = harness(() => reply);
    h.engine.load([sent({ state: "working", runId: "run_1" })]);
    await h.flush();
    const finished = h.engine.list[0]!;
    expect(sentLine(finished)).toBe("Finished. No answer is available here.");
    expect(finished.answer).toBeUndefined();
    expect(h.calls).toEqual([{ action: RUN_GET, input: { task: "run_1" } }]);
    expect(h.saved).toHaveLength(1);
    const reopened = harness(() => { throw new Error("A finished pin does not follow the run again"); });
    reopened.engine.load(readSent(JSON.parse(JSON.stringify(storedSent(h.saved[0]!))), reopened.at()));
    await reopened.flush();
    expect(reopened.calls).toEqual([]);
    expect(sentLine(reopened.engine.list[0]!)).toBe("Finished. No answer is available here.");
  });
  it("finds the run, says it waits for my OK, then keeps the answer", async () => {
    let reads = 0;
    const h = harness((action) => {
      if (action === RUNS_LIST) return { runs: [run({ startedAt: 10_400 })] };
      if (action === RUN_GET) return ++reads === 1 ? { status: "waiting", paused: true } : { status: "done", text: "  Use a 32px heading.  " };
      return null;
    });
    const states: string[] = [];
    h.engine.onChange(() => states.push(h.engine.list[0]?.state ?? "gone"));
    h.engine.add({ id: "s1", items: sent().items, prompt: PROMPT, sentAt: 10_000 });
    await h.flush(30);
    expect(h.engine.list[0]).toMatchObject({ state: "answered", runId: "run_1", answer: "Use a 32px heading." });
    expect(states).toEqual(["finding", "working", "waiting", "answered"]);
    expect(h.calls.find((c) => c.action === RUN_GET)?.input).toEqual({ task: "run_1" });
    expect(h.saved.at(-1)?.[0]?.state).toBe("answered");
  });

  it("says the answer is in the Agent when no run turns up, or when there is no way to read runs", async () => {
    const h = harness(() => ({ runs: [] }));
    h.engine.add({ id: "s1", items: sent().items, prompt: PROMPT, sentAt: 10_000 });
    await h.flush(Math.ceil(FIND_MS / 1500) * 3 + 10);
    expect(h.engine.list[0]?.state).toBe("unknown");
    const none = harness();
    none.engine.add({ id: "s1", items: sent().items, prompt: PROMPT, sentAt: 10_000 });
    await none.flush();
    expect(none.engine.list[0]?.state).toBe("unknown");
  });

  it("tries a failed read again, says why a run stopped, and gives up following after a while", async () => {
    let reads = 0;
    const h = harness((action) => {
      if (action === RUNS_LIST) return { runs: [run({})] };
      if (++reads === 1) throw new Error("busy");
      return { status: "error" };
    });
    h.engine.add({ id: "s1", items: sent().items, prompt: PROMPT, sentAt: 10_000 });
    await h.flush(30);
    expect(h.engine.list[0]).toMatchObject({ state: "stopped", why: "ran into an error" });

    const slow = harness((action) => (action === RUNS_LIST ? { runs: [run({})] } : { status: "running" }));
    slow.engine.add({ id: "s1", items: sent().items, prompt: PROMPT, sentAt: 10_000 });
    await slow.flush(FOLLOW_MS / 4000 * 3 + 40);
    expect(slow.engine.list[0]).toMatchObject({ state: "unknown", why: "The Agent is still working. Its answer will be in the Agent." });
  });

  it("follows again what was still on its way when Canvas opened, and never claims one run for two sends", async () => {
    const h = harness((action) => (action === RUNS_LIST ? { runs: [run({})] } : { status: "done", text: "Done." }));
    h.engine.load([sent({ id: "a", state: "answered", runId: "run_1", answer: "Earlier." }), sent({ id: "b", state: "finding" })]);
    await h.flush(30);
    expect(h.engine.list.map((s) => [s.id, s.state, s.runId])).toEqual([["a", "answered", "run_1"], ["b", "unknown", undefined]]);
    const w = harness((action) => (action === RUNS_LIST ? { runs: [] } : { status: "done", text: "Back." }));
    w.engine.load([sent({ id: "c", state: "working", runId: "run_7" })]);
    await w.flush();
    expect(w.engine.list[0]).toMatchObject({ state: "answered", answer: "Back." });
  });

  it("does not attach one Agent run to both pins when matching lookups finish together", async () => {
    let release!: (value: unknown) => void;
    const listing = new Promise(resolve => { release = resolve; });
    const h = harness((action, input) => action === RUNS_LIST ? listing
      : { status: "done", text: (input as { task: string }).task === "run_1" ? "First answer." : "Second answer." });
    h.engine.add({ id: "first", items: sent().items, prompt: PROMPT, sentAt: 10_000 });
    h.engine.add({ id: "second", items: [{ shape: B, label: "Second heading", text: "Keep it separate" }], prompt: PROMPT, sentAt: 10_000 });
    await h.flush(1);
    expect(h.calls.map(c => c.action)).toEqual([RUNS_LIST, RUNS_LIST]);
    release({ runs: [run({}), run({ id: "run_2", startedAt: 10_501 })] });
    await h.flush();
    expect(h.engine.list.map(s => [s.items[0]?.shape, s.runId, s.answer])).toEqual([
      [A, "run_1", "First answer."], [B, "run_2", "Second answer."],
    ]);
  });

  it("forgets one shape's sends and keeps a shared send on the other shape", () => {
    const h = harness();
    h.engine.load([sent({ id: "both", state: "answered", items: [{ shape: A, label: "Event heading", text: "Bigger" }, { shape: B, label: "Rectangle", text: "Round" }] })]);
    h.engine.forget(A);
    expect(h.engine.list.map((s) => s.items.map((i) => i.shape))).toEqual([[B]]);
    h.engine.forget(B);
    expect(h.engine.list).toEqual([]);
  });
});
