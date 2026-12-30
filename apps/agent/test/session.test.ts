import { describe, expect, it } from "vitest";
import { Control, RunSlots, clampRuns } from "../src/core/control";
import { AgentSession, runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { ContentBlock, InteractionMode, ModelMessage } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

function requireRunId(id: string | undefined): string {
  if (id === undefined) throw new Error("Expected a run ID for the synthetic turn");
  return id;
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const textOf = (m: ModelMessage) => blocks(m).map((b) => (b.type === "text" ? b.text : "")).join("");
const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);

/** A platform whose model calls wait until `open()` is called for them, so a test can act while a run is going. */
function held(n = 12) {
  const gates: (() => void)[] = [];
  const p = new FakePlatform({ script: Array.from({ length: n }, (_, i) => [text(`reply ${i}`), done()]) });
  p.gate = () => new Promise<void>((r) => gates.push(r));
  return { p, gates, open: (i = gates.length - 1) => gates[i]?.() };
}

describe("bot mentions", () => {
  it("keeps target and caller permissions and bot limits when routing a turn", async () => {
    for (const [allowed, expected] of [["calendar.*", false], ["notes.create.v1", true]] as const) {
      const p = new FakePlatform({ actions: [action("notes.create.v1", "local"), action("calendar.create.v1", "local"), action("notes.list.v1")], script: [[text("done"), done()]] });
      const store = new AgentStore(p.store);
      await store.saveConversation({ id: "bot", title: "Bot", bot: true, botMode: "full", botAllowedActions: [allowed], botMaxSteps: 5, botTokenBudget: 1000, createdAt: 1, updatedAt: 1, items: [], history: [] });
      const session = new AgentSession(p, () => opts({ mode: "full", research: true, allowedActions: ["notes.*"] }));
      session.send("check", undefined, "queue", { targetBotId: "bot" });
      await session.idle();
      const names = p.requests[0].tools?.map((tool) => tool.name) ?? [];
      expect(names.includes("notes__create__v1")).toBe(expected);
      expect(names).not.toContain("calendar__create__v1");
      expect(names).toContain("notes__list__v1");
      const runs = await store.listRuns();
      expect(await store.getRun(runs[0].id)).toMatchObject({ maxSteps: 5, budget: 1000 });
    }
  });
});

describe("a message sent at the very moment a turn ends", () => {
  it.each(["done", "stopped"] as const)("goes out, however close it comes (%s)", async (how) => {
    const waiting: number[] = [];
    for (let after = 0; after < 8; after++) {
      const h = held(2);
      let ended = false;
      const s: AgentSession = new AgentSession(h.p, () => opts(), undefined, (st) => {
        if (st.running || !st.runId || ended) return;
        ended = true;
        void (async () => { for (let i = 0; i < after; i++) await null; s.send("second"); })();
      });
      s.send("first");
      for (let i = 0; i < 200 && !h.gates.length; i++) await tick(2);
      if (how === "stopped") s.stop();
      h.open(0);
      for (let i = 0; i < 200 && h.gates.length < 2; i++) await tick(2);
      if (h.gates.length < 2) waiting.push(after);
      h.open(1);
      await s.idle();
    }
    expect(waiting).toEqual([]);
  });
});

describe("the setup a new chat was sent with", () => {
  it("stays with that message, whatever is picked in another new chat before it starts", async () => {
    const p = new FakePlatform({ script: [[text("one"), done()], [text("two"), done()]] });
    let onScreen: { id: string; name: string } | undefined = { id: "a", name: "Mail only" };
    const s = new AgentSession(p, () => opts({ setup: onScreen }));
    s.send("first", undefined, "queue", { setup: onScreen });
    onScreen = { id: "b", name: "Another" };
    s.send("second");
    await s.idle();
    const chats = await new AgentStore(p.store).listConversations();
    expect(chats).toHaveLength(1);
    expect((await new AgentStore(p.store).getConversation(chats[0]?.id ?? ""))?.setup?.id).toBe("a");
  });

  it("is not taken from the screen when the message had none", async () => {
    const p = new FakePlatform({ script: [[text("one"), done()]] });
    const s = new AgentSession(p, () => opts({ setup: { id: "b", name: "Another" } }));
    s.send("first");
    await s.idle();
    const [chat] = await new AgentStore(p.store).listConversations();
    expect((await new AgentStore(p.store).getConversation(chat?.id ?? ""))?.setup).toBeUndefined();
  });
});

describe("steer and queue (H2)", () => {
  it("keeps the send-time mode when the selected chat or mode changes before dispatch", async () => {
    const { p, gates } = held();
    let selectedMode: InteractionMode = "plan";
    const s = new AgentSession(p, () => opts({ interactionMode: selectedMode }));
    s.send("first");
    await tick();
    s.send("queued plan");
    expect(s.queuedItems()[0]).toMatchObject({ text: "queued plan", interactionMode: "plan" });
    selectedMode = "act";
    gates[0]();
    await tick(5);
    gates[1]();
    await s.idle();
    const store = new AgentStore(p.store);
    const runs = await Promise.all((await store.listRuns()).map((r) => store.getRun(r.id)));
    expect(runs.find((r) => r?.prompt === "queued plan")).toMatchObject({ interactionMode: "plan", mode: "read" });
  });

  it("only lets an implicit same-mode message steer, including a queued edit", async () => {
    const { p, gates } = held();
    let selectedMode: InteractionMode = "plan";
    const s = new AgentSession(p, () => opts({ interactionMode: selectedMode }));
    s.send("first");
    await tick();
    const same = s.send("same mode");
    expect(s.updateQueued(same.id, { how: "steer" })).toBe(true);
    selectedMode = "act";
    const other = s.send("different mode", undefined, "steer");
    const explicit = s.send("explicit mode", undefined, "steer", { interactionMode: "plan" });
    expect(s.updateQueued(other.id, { how: "steer" })).toBe(true);
    expect(s.updateQueued(explicit.id, { how: "steer" })).toBe(true);
    expect(s.snapshot.queue.map((q) => q.text)).toEqual(["different mode", "explicit mode"]);
    gates[0]();
    await tick(5);
    expect(textOf(p.requests[1].messages.at(-1)!)).toContain("same mode");
    gates[1]();
    await tick(5);
    gates[2]();
    await tick(5);
    gates[3]();
    await s.idle();
    expect((await new AgentStore(p.store).listRuns())).toHaveLength(3);
  });

  it("passes the captured mode to failed-send recovery", async () => {
    const { p, gates } = held();
    let selectedMode: InteractionMode = "plan";
    const failed: unknown[] = [];
    const s = new AgentSession(p, () => opts({ interactionMode: selectedMode }), undefined, undefined, undefined, undefined, async (q) => { failed.push(q); });
    s.send("first");
    await tick();
    s.send("queued plan");
    selectedMode = "act";
    // The chat refuses to be saved with the queued message: it never reached the chat, so it is handed back as unsent.
    const cas = p.store.compareExchange.bind(p.store);
    p.store.compareExchange = async (key, expected, value) => {
      if (key.startsWith("conv:") && JSON.stringify(value ?? null).includes("queued plan")) throw new Error("timeout");
      return cas(key, expected, value);
    };
    gates[0]();
    await s.idle();
    expect(failed).toContainEqual(expect.objectContaining({ text: "queued plan", interactionMode: "plan" }));
  });

  it("steer stops the current reply at once and continues the same run with the new message", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    s.send("write a long poem");
    await tick();
    expect(gates).toHaveLength(1);
    s.send("actually, a haiku", undefined, "steer");
    // nothing queued: it joins the running turn
    expect(s.snapshot.queue).toEqual([]);
    gates[0]();
    await tick(5);
    // the interrupted reply ended; the run asks the model again with the new message in the history
    expect(gates).toHaveLength(2);
    const last = p.requests[1].messages.at(-1)!;
    expect(last.role).toBe("user");
    expect(textOf(last)).toContain("actually, a haiku");
    gates[1]();
    await s.idle();
    const store = new AgentStore(p.store);
    const runs = await store.listRuns();
    expect(runs).toHaveLength(1);
    const run = (await store.getRun(runs[0].id))!;
    expect(run.segments.some((x) => x.type === "steer" && x.text === "actually, a haiku")).toBe(true);
    expect(run.status).toBe("done");
    const conv = (await store.getConversation(s.snapshot.conversationId!))!;
    expect(conv.history.at(-1)).toMatchObject({ role: "assistant" });
  });

  it("remote steer takes only its exact active turn, once, with no new prompt after that run ends", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts());
    s.send("first");
    await tick();
    const id = requireRunId(s.snapshot.runId);
    const press = { id: "phone-1", text: "Use the shorter answer." };
    expect(s.steerFromRemote("other-run", press)).toBe(false);
    expect(s.steerFromRemote(id, press)).toBe(true);
    expect(s.steerFromRemote(id, press)).toBe(false);
    expect(s.snapshot.queue).toEqual([]);
    gates[0]();
    await tick(10);
    expect(gates).toHaveLength(2);
    expect(p.requests[1].messages.filter((m) => m.role === "user" && textOf(m).includes(press.text))).toHaveLength(1);
    gates[1]();
    await s.idle();
    expect(s.steerFromRemote(id, { id: "late", text: "Never open a new run." })).toBe(false);
    expect(await new AgentStore(p.store).listRuns()).toHaveLength(1);
  });

  it("drops a remote steer queued just after model finish instead of creating a follow-up run", async () => {
    const p = new FakePlatform({ script: [[text("first answer"), done()], [text("must not run"), done()]] });
    let completed: () => void = () => {};
    const atCompletion = new Promise<void>((resolve) => { completed = resolve; });
    let release: () => void = () => {};
    const heldCompletion = new Promise<void>((resolve) => { release = resolve; });
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, undefined, undefined,
      async () => { completed(); await heldCompletion; });
    s.send("first");
    await atCompletion;
    try {
      expect(s.steerFromRemote(requireRunId(s.snapshot.runId), { id: "phone-late", text: "Do not start a new turn" })).toBe(true);
    } finally { release(); }
    await s.idle();
    expect(p.requests).toHaveLength(1);
    expect(s.snapshot.queue).toEqual([]);
    expect(await new AgentStore(p.store).listRuns()).toHaveLength(1);
  });

  it("queue keeps the current behaviour: the message waits and starts its own run afterwards", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    s.send("first");
    await tick();
    s.send("second");
    expect(s.snapshot.queue.map((q) => q.text)).toEqual(["second"]);
    gates[0]();
    await tick(5);
    gates[1]();
    await s.idle();
    expect((await new AgentStore(p.store).listRuns())).toHaveLength(2);
  });

  it("the setting picks what a plain send does, and the caller can flip it", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "steer");
    s.send("first");
    await tick();
    s.send("steers by default");
    expect(s.snapshot.queue).toEqual([]);
    s.send("queued on request", undefined, "queue");
    expect(s.snapshot.queue.map((q) => q.text)).toEqual(["queued on request"]);
    gates[0]();
    await tick(5);
    gates[1]();
    await tick(5);
    gates[2]?.();
    await s.idle();
    expect((await new AgentStore(p.store).listRuns())).toHaveLength(2);
  });

  it("steering a session that is not running just sends the message", async () => {
    const { p, open } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "steer");
    s.send("hello");
    await tick();
    open(0);
    await s.idle();
    expect(s.snapshot.running).toBe(false);
    s.send("again");
    await tick();
    open(1);
    await s.idle();
    expect((await new AgentStore(p.store).listRuns())).toHaveLength(2);
  });

  it("a steer sent as a tool runs: the unfinished tool calls of the interrupted reply are dropped", async () => {
    const gates: (() => void)[] = [];
    const p = new FakePlatform({
      actions: [action("notes.create.v1", "local")],
      script: [[text("Creating"), tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")], [text("Haiku."), done()]],
    });
    p.gate = () => new Promise<void>((r) => gates.push(r));
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "steer");
    s.send("make a note");
    await tick();
    s.send("never mind, just say hi");
    gates[0]();
    await tick(5);
    gates[1]?.();
    await s.idle();
    expect(p.invocations).toEqual([]);
  });
});

describe("pause and resume (H3)", () => {
  it("a paused run holds at its next step and carries on when resumed", async () => {
    const gates: (() => void)[] = [];
    const p = new FakePlatform({
      actions: [action("notes.list.v1")],
      script: [[tool("t1", "notes__list__v1", {}), done("tool_use")], [text("done"), done()]],
    });
    p.gate = () => new Promise<void>((r) => gates.push(r));
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    s.send("go");
    await tick();
    s.pause();
    expect(s.snapshot.pauseRequested).toBe(true);
    gates[0]();
    await tick(10);
    // the reply is in; the run holds before it acts on it
    expect(p.invocations).toHaveLength(0);
    expect(gates).toHaveLength(1);
    const store = new AgentStore(p.store);
    const [sum] = await store.listRuns();
    expect((await store.getRun(sum.id))!.paused).toBe(true);
    expect(sum.paused).toBe(true);
    s.resumeRun();
    await tick(5);
    expect(p.invocations).toHaveLength(1);
    expect(gates).toHaveLength(2);
    gates[1]();
    await s.idle();
    const run = (await store.getRun(sum.id))!;
    expect(run.status).toBe("done");
    expect(run.paused).toBeFalsy();
    expect(s.snapshot.pauseRequested).toBe(false);
  });

  it("stop wakes a paused run", async () => {
    const gates: (() => void)[] = [];
    const p = new FakePlatform({ actions: [action("notes.list.v1")], script: [[tool("t1", "notes__list__v1", {}), done("tool_use")], [text("never"), done()]] });
    p.gate = () => new Promise<void>((r) => gates.push(r));
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    s.send("go");
    await tick();
    s.pause();
    gates[0]();
    await tick(10);
    s.stop();
    await s.idle();
    expect((await new AgentStore(p.store).listRuns())[0].status).toBe("stopped");
  });

  it("Control reports pause changes and releases waiters", async () => {
    const c = new Control();
    const seen: boolean[] = [];
    c.onChange = (v) => seen.push(v);
    c.pause();
    c.pause();
    let woke = false;
    const w = c.whenResumed().then(() => (woke = true));
    await tick();
    expect(woke).toBe(false);
    c.resume();
    await w;
    expect(seen).toEqual([true, false]);
  });
});

describe("runs at once (H3)", () => {
  it("clamps the setting to 1..8 with a default of 3", () => {
    expect(clampRuns(undefined)).toBe(3);
    expect(clampRuns("x")).toBe(3);
    expect(clampRuns(0)).toBe(1);
    expect(clampRuns(5)).toBe(5);
    expect(clampRuns(50)).toBe(8);
    expect(clampRuns(2.7)).toBe(2);
  });

  it("runs three chats in parallel and queues the rest, each run with its own id and chat", async () => {
    let active = 0;
    let peak = 0;
    const p = new FakePlatform({ script: Array.from({ length: 12 }, () => [text("ok"), done()]) });
    const waitMs = 15;
    p.gate = async () => {
      active++;
      peak = Math.max(peak, active);
      await tick(waitMs);
      active--;
    };
    const slots = new RunSlots(() => 3);
    const sessions = Array.from({ length: 5 }, (_, i) => {
      const s = new AgentSession(p, () => opts(), undefined, undefined, slots, () => "queue");
      s.send(`task ${i}`);
      return s;
    });
    await tick(2);
    expect(slots.running).toBe(3);
    expect(slots.queued).toBe(2);
    expect(sessions.filter((s) => s.snapshot.waiting)).toHaveLength(2);
    await Promise.all(sessions.map((s) => s.idle()));
    expect(peak).toBe(3);
    expect(slots.running).toBe(0);
    const runs = await new AgentStore(p.store).listRuns();
    expect(runs).toHaveLength(5);
    expect(new Set(runs.map((r) => r.id)).size).toBe(5);
    expect(new Set(runs.map((r) => r.conversationId)).size).toBe(5);
    expect(runs.every((r) => r.status === "done")).toBe(true);
  });

  it("the limit follows the setting: a higher limit starts waiting runs at once", async () => {
    let limit = 1;
    const slots = new RunSlots(() => limit);
    const a = await slots.acquire("a");
    let b = false;
    void slots.acquire("b").then(() => (b = true));
    await tick();
    expect(b).toBe(false);
    expect(slots.position("b")).toBe(1);
    limit = 2;
    slots.pump();
    await tick();
    expect(b).toBe(true);
    a!();
  });

  it("stopping a run that waits for a slot holds it queued without starting", async () => {
    const { p, gates } = held();
    const slots = new RunSlots(() => 1);
    const s1 = new AgentSession(p, () => opts(), undefined, undefined, slots, () => "queue");
    const s2 = new AgentSession(p, () => opts(), undefined, undefined, slots, () => "queue");
    s1.send("one");
    s2.send("two");
    await tick();
    expect(s2.snapshot).toMatchObject({ running: true, waiting: true });
    s2.stop();
    await s2.idle();
    expect(s2.snapshot.running).toBe(false);
    expect(s2.snapshot.queue.map((q) => q.text)).toEqual(["two"]);
    gates[0]();
    await s1.idle();
    expect(p.requests).toHaveLength(1);
    expect(slots.queued).toBe(0);
  });

  it("each run uses its own conversation and does not see the other's messages", async () => {
    const p = new FakePlatform({ script: Array.from({ length: 6 }, (_, i) => [text(`r${i}`), done()]) });
    const slots = new RunSlots(() => 3);
    const a = new AgentSession(p, () => opts(), undefined, undefined, slots, () => "queue");
    const b = new AgentSession(p, () => opts(), undefined, undefined, slots, () => "queue");
    a.send("alpha secret");
    b.send("beta");
    await Promise.all([a.idle(), b.idle()]);
    const seenByB = p.requests.filter((r) => JSON.stringify(r.messages).includes("beta"));
    expect(seenByB.every((r) => !JSON.stringify(r.messages).includes("alpha secret"))).toBe(true);
    expect(a.snapshot.conversationId).not.toBe(b.snapshot.conversationId);
  });
});

describe("runTurn control", () => {
  it("a Control passed to runTurn pauses the run between steps", async () => {
    const ctl = new Control();
    const p = new FakePlatform({ actions: [action("notes.list.v1")], script: [[tool("t1", "notes__list__v1", {}), done("tool_use")], [text("fin"), done()]] });
    ctl.pause();
    const run = runTurn(p, { text: "go", options: opts({ control: ctl }) });
    await tick(10);
    expect(p.requests).toHaveLength(0);
    ctl.resume();
    const r = await run;
    expect(r.run.status).toBe("done");
  });
});
