import { expect, it, vi } from "vitest";
import { AgentSession, runTurn } from "../src/core/loop";
import { RunSlots } from "../src/core/control";
import { editTranscript, type ReviewedEdit } from "../src/core/reviewed-edit";
import { AgentStore, K } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { done, FakePlatform, opts, text } from "./fake";

async function fixture(bot = false, link: Pick<Conversation, "mailOf" | "workOf"> = {}) {
  const p = new FakePlatform({ script: [[text("Replacement answer"), done()]] });
  const store = new AgentStore(p.store);
  const original: Conversation = {
    id: "conv_original", title: "Reviewed chat", createdAt: 1, updatedAt: 2, lastStatus: "done", ...(bot ? { bot: true } : {}), ...link,
    items: [{ kind: "user", id: "reviewed", text: "Original question", at: 2 }],
    history: [{ role: "user", content: "Original question" }, { role: "assistant", content: "Original answer" }],
  };
  await store.saveConversation(original);
  const other = { ...original, id: "conv_other", title: "Unrelated chat" };
  await store.saveConversation(other);
  const active = { value: true };
  const edit: ReviewedEdit = {
    conversationId: original.id, transcript: editTranscript(original), prefix: { items: [], history: [] },
    stillHere: () => active.value,
  };
  const turn = (mode?: "full") => runTurn(p, {
    text: "Reviewed replacement", conversationId: original.id, mustExist: true,
    reviewedEdit: edit, options: opts(mode ? { mode } : {}),
  });
  return { p, store, original, other, active, edit, turn };
}

it("stores the edited turn and replacement user item together before calling the model", async () => {
  const { p, store, original, other, active, turn } = await fixture();
  const actual = p.store.compareExchange.bind(p.store);
  let written!: () => void, confirm!: () => void;
  const landed = new Promise<void>(resolve => { written = resolve; });
  const hold = new Promise<void>(resolve => { confirm = resolve; });
  let first = true;
  vi.spyOn(p.store, "compareExchange").mockImplementation(async (key, expected, replacement) => {
    const saved = await actual(key, expected, replacement);
    if (first && key === K.conv(original.id) && saved) {
      first = false;
      written();
      await hold;
    }
    return saved;
  });
  const completion = turn();
  void completion.catch(() => {});
  await Promise.race([landed, completion]);
  try {
    const edited = await store.getConversation(original.id);
    expect(edited?.items.filter(item => item.kind === "user").map(item => item.text)).toEqual(["Reviewed replacement"]);
    expect(edited?.history.some(item => item.content === "Original answer")).toBe(false);
    expect(p.requests).toHaveLength(0);
    active.value = false;
  } finally { confirm(); }
  const result = await completion;
  expect(result.conversation.id).toBe(original.id);
  expect(p.requests).toHaveLength(1);
  expect((await store.getConversation(other.id))?.items).toEqual(other.items);
});

it("keeps a competing transcript when it changes between preparation and the first atomic write", async () => {
  const { p, store, original, turn } = await fixture();
  const actual = p.store.compareExchange.bind(p.store);
  let first = true;
  const newer = [...original.history, { role: "assistant" as const, content: "Newer content" }];
  vi.spyOn(p.store, "compareExchange").mockImplementation(async (key, expected, replacement) => {
    if (first && key === K.conv(original.id)) {
      first = false;
      await new AgentStore(p.store).saveConversation({ ...original, history: newer });
    }
    return actual(key, expected, replacement);
  });
  await expect(turn()).rejects.toThrow("This chat changed in the meantime.");
  expect((await store.getConversation(original.id))?.history).toEqual(newer);
  expect(p.requests).toHaveLength(0);
});

it("recognizes a committed edit with a lost write reply and refuses a replay of the old review", async () => {
  const { p, store, original, turn } = await fixture();
  const actual = p.store.compareExchange.bind(p.store);
  let dropped = false;
  vi.spyOn(p.store, "compareExchange").mockImplementation(async (key, expected, replacement) => {
    const saved = await actual(key, expected, replacement);
    if (!dropped && key === K.conv(original.id) && saved) {
      dropped = true;
      throw new Error("Fixture lost the applied write's reply");
    }
    return saved;
  });
  await expect(turn()).resolves.toMatchObject({ conversation: { id: original.id } });
  expect(dropped).toBe(true);
  await expect(turn()).rejects.toThrow("This chat changed in the meantime.");
  expect((await store.getConversation(original.id))?.items.filter(item => item.kind === "user").map(item => item.text)).toEqual(["Reviewed replacement"]);
  expect(p.requests).toHaveLength(1);
});

it("stops a waiting reviewed edit without turning it into an ordinary queued message", async () => {
  const { p, store, original, edit } = await fixture();
  const slots = new RunSlots(() => 1);
  const release = await slots.acquire("other-run");
  const failed = vi.fn(async () => {});
  const session = new AgentSession(p, () => opts(), original.id, undefined, slots, undefined, failed);
  const editing = session.startReviewedEdit("Reviewed replacement", [], edit);
  expect(session.snapshot.waiting).toBe(true);
  expect(session.queuedItems()).toEqual([]);
  expect(session.stop({ returnQueued: true })).toEqual([]);
  expect(await editing).toBe(false);
  release!();
  await session.idle();
  session.resume();
  expect(session.queuedItems()).toEqual([]);
  expect(session.snapshot.running).toBe(false);
  expect(failed).not.toHaveBeenCalled();
  expect(p.requests).toHaveLength(0);
  expect((await store.getConversation(original.id))?.items).toEqual(original.items);
});

it("commits a bot's reviewed edit only under its claim, without replaying it through its outbox", async () => {
  const { p, store, original, turn } = await fixture(true);
  const actual = p.store.compareExchange.bind(p.store);
  let saw = false;
  vi.spyOn(p.store, "compareExchange").mockImplementation(async (key, expected, replacement) => {
    if (!saw && key === K.conv(original.id)) {
      saw = true;
      expect(await p.store.get(K.lock(original.id))).toMatchObject({ initialRun: { conversationId: original.id } });
      expect(p.requests).toHaveLength(0);
    }
    return actual(key, expected, replacement);
  });
  await expect(turn()).resolves.toMatchObject({ conversation: { id: original.id }, botAcknowledged: true });
  expect(saw).toBe(true);
  expect(await p.store.get(K.lock(original.id))).toBeUndefined();
  expect(await p.store.get(K.outbox(original.id))).toBeUndefined();
  expect((await store.getConversation(original.id))?.items.filter(item => item.kind === "user").map(item => item.text)).toEqual(["Reviewed replacement"]);
  expect(p.requests).toHaveLength(1);
});

it("returns the bot claim without writing a cut when navigation interrupts prepared admission", async () => {
  const { p, store, original, active, turn } = await fixture(true);
  const actual = p.store.compareExchange.bind(p.store);
  let staged = false;
  vi.spyOn(p.store, "compareExchange").mockImplementation(async (key, expected, replacement) => {
    if (!staged && key === K.lock(original.id) && (replacement as { initialRun?: unknown } | undefined)?.initialRun) {
      staged = true;
      active.value = false;
    }
    return actual(key, expected, replacement);
  });
  await expect(turn()).rejects.toThrow("Nothing was replaced or sent.");
  expect(staged).toBe(true);
  expect(await p.store.get(K.lock(original.id))).toBeUndefined();
  expect(await p.store.get(K.outbox(original.id))).toBeUndefined();
  expect((await store.getConversation(original.id))?.items).toEqual(original.items);
  expect(p.requests).toHaveLength(0);
});

it("refuses a bot's old review after its allowed actions changed", async () => {
  const { p, store, original, turn } = await fixture(true);
  await store.saveConversation({ ...original, botAllowedActions: ["notes.list.v1"] }, { raw: true });
  await expect(turn()).rejects.toThrow("This chat changed in the meantime.");
  expect((await store.getConversation(original.id))?.items).toEqual(original.items);
  expect((await store.getConversation(original.id))?.botAllowedActions).toEqual(["notes.list.v1"]);
  expect(await p.store.get(K.lock(original.id))).toBeUndefined();
  expect(p.requests).toHaveLength(0);
});

it.each(["workOf", "mailOf"] as const)("keeps the linked %s identity and caps the edited run at Ask", async link => {
  const { p, store, original, turn } = await fixture(true, { [link]: "fixture-source" });
  const result = await turn("full");
  expect(result.run.mode).toBe("ask");
  expect(result.conversation[link]).toBe("fixture-source");
  expect((await store.getConversation(original.id))?.[link]).toBe("fixture-source");
  expect((await store.getConversation(original.id))?.items.filter(item => item.kind === "user").map(item => item.text)).toEqual(["Reviewed replacement"]);
  expect(p.requests).toHaveLength(1);
  expect(p.invocations).toHaveLength(0);
});

it("does not apply a reviewed edit to a work thread after its linked source changes", async () => {
  const { p, store, original, turn } = await fixture(true, { workOf: "original-task" });
  await store.saveConversation({ ...original, workOf: "different-task" }, { raw: true });
  await expect(turn()).rejects.toThrow("This chat changed in the meantime.");
  expect((await store.getConversation(original.id))?.workOf).toBe("different-task");
  expect((await store.getConversation(original.id))?.items).toEqual(original.items);
  expect(await p.store.get(K.lock(original.id))).toBeUndefined();
  expect(p.requests).toHaveLength(0);
});
