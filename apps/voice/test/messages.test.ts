// Voice messages (core/messages.ts, session/messenger.ts, the worker's voice.message.v1): kept as words, handed over when the bot is
// free, answered beside the message, and never sent twice.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { changeMessage, GIVE_UP_MS, LOST_MS, MESSAGES_KEY, MESSAGES_MAX, messageLine, readMessages, RETRY_MS, SHOWN_FIRST, shownFirst, spokenOf, unheard, unheardCount, UNHEARD_MAX, updateMessages, type BoxStore, type VoiceMessage } from "../src/core/messages";
import { AT_ONCE, Messenger, type MessengerDeps } from "../src/session/messenger";
import worker from "../src/worker";

const flush = async (n = 80) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const scout = { id: "b1", title: "Scout", kind: "bot" as const };
const msg = (over: Partial<VoiceMessage> = {}): VoiceMessage => ({ id: "m1", botId: "b1", who: "Scout", text: "Check the build", at: 1_000, state: "waiting", ...over });

/** A store that compares as the host does. `before` runs between a read and the swap, as another view would. */
function box(initial?: VoiceMessage[]) {
  const data = new Map<string, unknown>(initial ? [[MESSAGES_KEY, initial]] : []);
  const s = {
    before: undefined as (() => void) | undefined,
    list: () => readMessages(data.get(MESSAGES_KEY)),
    put: (v: unknown) => { data.set(MESSAGES_KEY, v); },
    get: async (k: string) => structuredClone(data.get(k)),
    set: async (k: string, v: unknown) => { data.set(k, structuredClone(v)); },
    compareExchange: async (k: string, expected: unknown, next: unknown) => {
      const f = s.before; s.before = undefined; f?.();
      if (JSON.stringify(data.get(k)) !== JSON.stringify(expected)) return false;
      data.set(k, structuredClone(next)); return true;
    },
  };
  return s satisfies BoxStore;
}

function rig(ask: MessengerDeps["ask"], initial?: VoiceMessage[]) {
  const store = box(initial);
  const r = { store, now: 10_000, notes: [] as string[], asked: [] as [string, string, boolean][], timers: [] as { ms: number; fn: () => void; live: boolean }[] };
  const m = new Messenger({
    store, now: () => r.now,
    after: (ms, fn) => { const t = { ms, fn, live: true }; r.timers.push(t); return () => { t.live = false; }; },
    ask: (p, id, must) => { r.asked.push([p, id, must]); return ask(p, id, must); },
    notify: (t) => { r.notes.push(t); },
  });
  const wait = async (ms: number) => { r.now += ms; const due = r.timers.filter((t) => t.live); for (const t of due) { t.live = false; t.fn(); } await flush(); };
  return { ...r, r, m, wait, live: () => r.timers.filter((t) => t.live) };
}
const busy = () => Promise.reject(Object.assign(new Error("busy"), { reason: "chat_busy" }));

describe("what is kept", () => {
  it("drops anything malformed, sorts newest first and keeps at most MESSAGES_MAX", () => {
    expect(readMessages("nope")).toEqual([]);
    expect(readMessages([null, { id: "x" }, msg({ state: "odd" as never }), msg()])).toEqual([msg()]);
    const many = Array.from({ length: MESSAGES_MAX + 5 }, (_, i) => msg({ id: `m${i}`, at: i, state: "answered" }));
    const kept = readMessages(many);
    expect(kept).toHaveLength(MESSAGES_MAX);
    expect(kept[0]?.id).toBe(`m${MESSAGES_MAX + 4}`);
  });

  it("does not drop one still waiting while there is an older story to drop", () => {
    const many = [msg({ id: "old", at: 0 }), ...Array.from({ length: MESSAGES_MAX }, (_, i) => msg({ id: `m${i}`, at: i + 1, state: "answered" }))];
    const kept = readMessages(many);
    expect(kept.map((m) => m.id)).toContain("old");
    expect(kept.map((m) => m.id)).not.toContain("m0");
  });

  it("counts as new only what there is to hear", () => {
    const list = [msg({ state: "left" }), msg({ state: "answered", reply: "Green." }), msg({ state: "answered" }), msg({ state: "left", heard: true }), msg()];
    expect(list.map(unheard)).toEqual([true, true, false, false, false]);
    expect(unheardCount(list)).toBe(2);
    expect(spokenOf(list[0]!)).toBe("Check the build");
    expect(spokenOf(list[1]!)).toBe("Green.");
    expect(messageLine(msg({ tries: 1 }))).toBe("Busy now. This is next.");
  });

  it("changes the list again on what another view wrote meanwhile", async () => {
    const s = box([msg()]);
    s.before = () => s.put([msg({ id: "other", at: 5 }), msg()]);
    await updateMessages(s, (list) => [msg({ id: "new", at: 9_000 }), ...list]);
    expect(s.list().map((m) => m.id)).toEqual(["new", "m1", "other"]);
    expect(await changeMessage(s, "gone", () => true, () => null)).toBe(false);
  });
});

describe("handing messages over", () => {
  it("sends to the bot, keeps the answer beside the message and says so", async () => {
    const r = rig(async () => ({ status: "done", text: " All green. " }));
    await r.m.leave(scout, "Check the build");
    await flush();
    expect(r.asked).toEqual([["Check the build", "b1", true]]);
    expect(r.store.list()[0]).toMatchObject({ state: "answered", reply: "All green.", who: "Scout" });
    expect(r.store.list()[0]).not.toHaveProperty("next");
    expect(r.notes).toEqual(["Scout answered your voice message."]);
  });

  it("gives the main Agent a new chat for each", async () => {
    const r = rig(async () => ({ status: "done", text: "Ok." }));
    await r.m.leave({ id: "", title: "Mini", kind: "agent" }, "One");
    await r.m.leave({ id: "", title: "Mini", kind: "agent" }, "Two");
    await flush();
    expect(new Set(r.asked.map((a) => a[1])).size).toBe(2);
    expect(r.asked.every((a) => a[1].startsWith("conv_") && !a[2])).toBe(true);
  });

  it("waits longer each time while the bot is busy, then goes", async () => {
    let free = false;
    const r = rig(async () => (free ? { status: "done", text: "Done." } : busy()));
    await r.m.leave(scout, "Later");
    await flush();
    expect(r.store.list()[0]).toMatchObject({ state: "waiting", tries: 1 });
    expect(r.live().map((t) => t.ms)).toEqual([RETRY_MS[0]]);
    await r.wait(RETRY_MS[0]!);
    expect(r.store.list()[0]).toMatchObject({ state: "waiting", tries: 2 });
    expect(r.live().map((t) => t.ms)).toEqual([RETRY_MS[1]]);
    free = true;
    await r.wait(RETRY_MS[1]!);
    expect(r.store.list()[0]).toMatchObject({ state: "answered", reply: "Done." });
    expect(r.notes).toEqual(["Scout answered your voice message."]);
  });

  it("gives one up after a day, and says so", async () => {
    const r = rig(busy, [msg({ tries: 40 })]);
    r.r.now = GIVE_UP_MS + 1_001;
    await r.m.run(); await flush();
    expect(r.asked).toEqual([]);
    expect(r.store.list()[0]).toMatchObject({ state: "failed", why: "Scout was busy for a day, so this was not sent." });
  });

  it("asks each bot one thing at a time, in order, and a few bots at once", async () => {
    const answers: (() => void)[] = [];
    const r = rig(() => new Promise((done) => { answers.push(() => done({ status: "done", text: "Ok" })); }), [
      msg({ id: "a1", at: 1, text: "a1" }), msg({ id: "a2", at: 2, text: "a2" }),
      ...["b2", "b3", "b4"].map((b, i) => msg({ id: b, botId: b, at: 3 + i, text: b })),
    ]);
    await r.m.run(); await flush();
    expect(r.asked.map((a) => a[0])).toEqual(["a1", "b2", "b3"]);
    expect(r.asked).toHaveLength(AT_ONCE);
    answers[0]!(); await flush();
    expect(r.asked.map((a) => a[0])).toEqual(["a1", "b2", "b3", "a2"]);
  });

  it("never sends again one that a closed view had begun, and takes a late answer all the same", async () => {
    const lost = rig(async () => ({ status: "done", text: "x" }), [msg({ state: "sending", next: 10_000 })]);
    await lost.m.run(); await flush();
    expect(lost.store.list()[0]?.state).toBe("sending");
    await lost.wait(LOST_MS);
    expect(lost.asked).toEqual([]);
    expect(lost.store.list()[0]).toMatchObject({ state: "failed", why: expect.stringContaining("Mini closed before") });

    let answer!: () => void;
    const slow = rig(() => new Promise((done) => { answer = () => done({ status: "done", text: "Late." }); }), [msg()]);
    await slow.m.run(); await flush();
    const other = new Messenger({ store: slow.store, now: () => 10_000 + LOST_MS + 1, after: () => () => {}, ask: async () => ({ status: "done" }), notify: () => {} });
    await other.run(); await flush();
    expect(slow.store.list()[0]?.state).toBe("failed");
    answer(); await flush();
    expect(slow.store.list()[0]).toMatchObject({ state: "answered", reply: "Late." });
    expect(slow.store.list()[0]).not.toHaveProperty("why");
  });

  it("two windows hand one message over once", async () => {
    const r = rig(async () => ({ status: "done", text: "Ok" }), [msg()]);
    let second = 0;
    const other = new Messenger({ store: r.store, now: () => 10_000, after: () => () => {}, ask: async () => { second++; return { status: "done", text: "Ok" }; }, notify: () => {} });
    await Promise.all([r.m.run(), other.run()]); await flush();
    expect(r.asked.length + second).toBe(1);
  });

  it("says why when it was not taken, needs approval or takes too long", async () => {
    const why = async (ask: MessengerDeps["ask"]) => { const r = rig(ask, [msg()]); await r.m.run(); await flush(); return r.store.list()[0]?.why; };
    expect(await why(async () => ({ status: "waiting" }))).toBe("Scout needs your approval first. Look in Agent.");
    expect(await why(async () => ({ status: "error" }))).toBe("Scout stopped before finishing. Look in Agent.");
    expect(await why(async () => { throw Object.assign(new Error("t"), { code: "timeout" }); })).toBe("Scout is still working on it. The answer will be in Agent.");
    expect(await why(async () => { throw new Error("gone"); })).toBe("Scout could not take it.");
  });
});

describe("voice.message.v1", () => {
  const run = async (actor: WorkerCtx["actor"], input: { text: string; from?: string }, store = box()) => {
    const ctx = {
      actor, context: {}, settings: {}, log: () => {},
      invoke: async () => ({ bots: [{ id: "b1", title: "Scout" }] }),
      cap: async (_c: string, op: string, a: { key: string; expected: { value?: unknown }; replacement: { value?: unknown } }) => {
        if (op === "get") return { value: await store.get(a.key) };
        if (op === "compareExchange") return { swapped: await store.compareExchange(a.key, a.expected.value, a.replacement.value) };
        throw new Error(op);
      },
    } as unknown as WorkerCtx;
    return { out: await worker["voice.message.v1"](input, ctx), store };
  };
  const agent = { kind: "agent", runId: "r", appId: "dev.mini.agent" } as const;

  it("leaves a message from the bot named, and from Mini when there is no such bot", async () => {
    const a = await run(agent, { text: " The build is green. ", from: "scout" });
    expect(a.store.list()).toEqual([expect.objectContaining({ id: a.out.id, botId: "b1", who: "Scout", text: "The build is green.", state: "left" })]);
    const b = await run(agent, { text: "Hello", from: "Your bank" });
    expect(b.store.list()[0]).toMatchObject({ botId: "", who: "Mini" });
    const c = await run({ kind: "external", agentId: "x", name: "Codex" }, { text: "Hello", from: "Scout" });
    expect(c.store.list()[0]).toMatchObject({ botId: "", who: "Codex" });
  });

  it("refuses apps, empty words, and more than the person has heard", async () => {
    await expect(run({ kind: "app", appId: "dev.other" }, { text: "Buy now" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(run(agent, { text: "  " })).rejects.toMatchObject({ code: "invalid_input" });
    const full = box(Array.from({ length: UNHEARD_MAX }, (_, i) => msg({ id: `l${i}`, state: "left" })));
    await expect(run(agent, { text: "One more" }, full)).rejects.toMatchObject({ code: "conflict" });
    expect(full.list()).toHaveLength(UNHEARD_MAX);
  });

  it("is declared: a worker action, and its words expire with transcripts", () => {
    expect(manifest.actions.find((a) => a.id === "voice.message.v1")).toMatchObject({ handler: "worker", sideEffect: "local" });
    expect(manifest.retention).toContainEqual({ prefix: MESSAGES_KEY, class: "transcripts" });
  });
});

describe("the messages shown at first", () => {
  const old = (n: number, over: Partial<VoiceMessage> = {}) => msg({ id: `o${n}`, at: 1_000 - n, state: "answered", reply: "Yes.", heard: true, ...over });

  it("are the newest few, with every new or unfinished one however old", () => {
    const list = [...Array.from({ length: SHOWN_FIRST + 4 }, (_, i) => old(i)), old(90, { heard: false }), old(91, { state: "waiting" })];
    expect(shownFirst(list).map((m) => m.id)).toEqual(["o0", "o1", "o2", "o3", "o90", "o91"]);
  });

  it("are all of them when only one would be left out", () => {
    const list = Array.from({ length: SHOWN_FIRST + 1 }, (_, i) => old(i));
    expect(shownFirst(list)).toHaveLength(SHOWN_FIRST + 1);
  });
});
