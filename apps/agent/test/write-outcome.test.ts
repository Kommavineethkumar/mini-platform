// A turn's first chat save whose storage call fails ambiguously: the message is kept as possibly sent, never as unsent,
// unless a readback (by the write's own identity) or a fence settles what happened. A journaled bot message is marked
// admitted durably under the bot's claim before its run starts; an ambiguous mark is settled by readback or not run.
// Each interleaving is forced deterministically by failing one storage call.
import { describe, expect, it } from "vitest";
import { AgentSession, runTurn, type Queued } from "../src/core/loop";
import { AgentStore, ConversationWriteUncertainError, K } from "../src/core/store";
import { FakePlatform, done, opts, text } from "./fake";

const isConvWrite = (key: string, value: unknown) => key.startsWith("conv:") && value !== undefined;

/** A session whose `onFailed` (hand back as unsent) calls are recorded. */
function session(p: FakePlatform) {
  const failed: Queued[] = [];
  const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue", async (q) => { failed.push(q); });
  return { s, failed };
}

describe("a turn's first chat save with an unknown outcome", () => {
  it("is kept as possibly sent (uncertain), never handed back as unsent", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()]] });
    const cas = p.store.compareExchange.bind(p.store);
    // Every swap of the record key fails without saying (so no fence can settle it either).
    p.store.compareExchange = async (key, expected, value) => {
      if (key.startsWith("conv:")) throw new Error("connection reset");
      return cas(key, expected, value);
    };
    const { s, failed } = session(p);
    const q = s.send("hello");
    await s.idle();
    expect(failed).toEqual([]);
    expect(s.snapshot.uncertain).toEqual([q.id]);
    expect(s.snapshot.error).toContain("not known whether the message was saved");
    expect(p.requests).toHaveLength(0);
    // Its repair marker stays, so a chat whose record did get it is listed by any instance later.
    expect(await new AgentStore(p.store).pendingRepairs()).toHaveLength(1);
  });

  it("a save that landed but lost its reply is found by readback: the turn goes on as saved", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()]] });
    const cas = p.store.compareExchange.bind(p.store);
    let lost = false;
    p.store.compareExchange = async (key, expected, value) => {
      if (!lost && isConvWrite(key, value)) { lost = true; await cas(key, expected, value); throw new Error("connection reset"); }
      return cas(key, expected, value);
    };
    const { s, failed } = session(p);
    s.send("hello");
    await s.idle();
    expect(lost).toBe(true);
    expect(failed).toEqual([]);
    expect(s.snapshot.uncertain).toBeUndefined();
    expect(s.snapshot.error).toBeUndefined();
    expect(p.requests).toHaveLength(1);
  });

  it("a failed save over an existing record is fenced: definitively not saved, so it is handed back as unsent", async () => {
    const p = new FakePlatform({ script: [[text("one"), done()], [text("two"), done()]] });
    const { s, failed } = session(p);
    s.send("first");
    await s.idle();
    const cas = p.store.compareExchange.bind(p.store);
    let once = false;
    p.store.compareExchange = async (key, expected, value) => {
      if (!once && isConvWrite(key, value)) { once = true; throw new Error("timeout"); }
      return cas(key, expected, value);
    };
    s.send("second");
    await s.idle();
    expect(failed.map((q) => q.text)).toEqual(["second"]);
    expect(s.snapshot.uncertain).toBeUndefined();
    const conv = await new AgentStore(p.store).getConversation(s.snapshot.conversationId!);
    expect(conv?.items.filter((it) => it.kind === "user").map((it) => (it as { text: string }).text)).toEqual(["first"]);
  });

  it("runTurn reports it through onUncertain, not onSaved", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()]] });
    const cas = p.store.compareExchange.bind(p.store);
    p.store.compareExchange = async (key, expected, value) => {
      if (key.startsWith("conv:")) throw new Error("connection reset");
      return cas(key, expected, value);
    };
    const seen: string[] = [];
    await expect(runTurn(p, { text: "x", options: opts(), onSaved: () => seen.push("saved"), onUncertain: () => seen.push("uncertain") })).rejects.toBeInstanceOf(ConversationWriteUncertainError);
    expect(seen).toEqual(["uncertain"]);
  });
});

describe("a saved copy is made only for a message that never reached the chat", () => {
  /** A platform whose model call waits until the returned `open()`, so a test can press Stop while a run is going. */
  function held(script = [[text("hi"), done()]]) {
    const p = new FakePlatform({ script });
    let open = () => {};
    p.gate = () => new Promise<void>((r) => { open = r; });
    return { p, open: () => open() };
  }
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it("a run stopped with its message already in the chat hands nothing back as unsent", async () => {
    const { p, open } = held();
    const { s, failed } = session(p);
    s.send("hello");
    await tick();
    s.stop();
    open();
    await s.idle();
    const chatId = s.snapshot.conversationId;
    expect(chatId).toBeDefined();
    const conv = await new AgentStore(p.store).getConversation(chatId ?? "");
    expect(conv?.items.filter((it) => it.kind === "user").map((it) => (it as { text: string }).text)).toEqual(["hello"]);
    expect(failed).toEqual([]);
  });

  it("a run that ended in an error with its message in the chat hands nothing back as unsent", async () => {
    const p = new FakePlatform({ script: [] });
    const { s, failed } = session(p);
    s.send("hello");
    await s.idle();
    expect(s.snapshot.conversationId).toBeDefined();
    expect(failed).toEqual([]);
  });

  it("a journaled bot message still goes back to its journal when its run did not finish", async () => {
    const { p, open } = held();
    await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
    await p.store.set(K.outbox("bot"), [{ id: "out_1", text: "do it" }]);
    const failed: Queued[] = [];
    const s = new AgentSession(p, () => opts(), "bot", undefined, undefined, () => "queue", async (q) => { failed.push(q); });
    s.send("do it", undefined, "queue", "out_1");
    await tick();
    s.stop();
    open();
    await s.idle();
    expect(failed.map((q) => q.id)).toEqual(["out_1"]);
  });
});

describe("a journaled bot message is admitted durably under the bot's claim", () => {
  async function bot(p: FakePlatform, journalId = "out_1") {
    await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
    await p.store.set(K.outbox("bot"), [{ id: journalId, text: "do it" }]);
    return { conversationId: "bot", text: "do it", journalId, options: opts() };
  }
  const journal = async (p: FakePlatform) => (await p.store.get<Queued[]>(K.outbox("bot"))) ?? [];

  it("marks it admitted before the run's first model call, and takes it out under the claim once delivered", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const input = await bot(p);
    let atModel: Queued[] | undefined;
    p.gate = async () => { atModel = await journal(p); };
    await runTurn(p, input);
    expect(atModel).toEqual([expect.objectContaining({ id: "out_1", admitted: expect.stringMatching(/^run_/) })]);
    expect(await journal(p)).toEqual([]);
    expect(await p.store.get(K.lock("bot"))).toBeUndefined();
  });

  it("an entry another run admitted is never run again", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const input = await bot(p);
    await p.store.set(K.outbox("bot"), [{ id: "out_1", text: "do it", admitted: "run_other" }]);
    await expect(runTurn(p, input)).rejects.toThrow("already another run's");
    expect(p.requests).toHaveLength(0);
    expect(await p.store.get(K.lock("bot"))).toBeUndefined();
  });

  it("an admission mark whose write fails ambiguously is settled by readback: landed, the run goes", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const input = await bot(p);
    const cas = p.store.compareExchange.bind(p.store);
    let lost = false;
    p.store.compareExchange = async (key, expected, value) => {
      if (!lost && key === K.outbox("bot") && JSON.stringify(value ?? null).includes("admitted")) { lost = true; await cas(key, expected, value); throw new Error("connection reset"); }
      return cas(key, expected, value);
    };
    await runTurn(p, input);
    expect(lost).toBe(true);
    expect(p.requests).toHaveLength(1);
  });

  it("an admission mark that did not land is not run, and the claim is let go", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const input = await bot(p);
    const cas = p.store.compareExchange.bind(p.store);
    p.store.compareExchange = async (key, expected, value) => {
      if (key === K.outbox("bot") && JSON.stringify(value ?? null).includes("admitted")) throw new Error("connection reset");
      return cas(key, expected, value);
    };
    await expect(runTurn(p, input)).rejects.toThrow("it was not sent");
    expect(p.requests).toHaveLength(0);
    expect(await journal(p)).toEqual([{ id: "out_1", text: "do it" }]);
    expect(await p.store.get(K.lock("bot"))).toBeUndefined();
  });
});
