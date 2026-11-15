// Restoring a bot's journaled message into Unsent messages is one move with a stable operation id: its copy is staged
// hidden (no view can claim or discard it), its journal entry is marked (no run admits it, no view clears it) and taken
// out, and only once that removal is confirmed is the copy published. Every failure point, lost answer and crash is
// settled from storage: never two live copies, never none, never restored or dispatched twice.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import { Controller } from "../src/ui/controller";
import { UNSENT_KEY } from "../src/ui/unsent";
import type { RecoveredDraft } from "../src/ui/uiState";
import { FakePlatform, done, opts, text } from "./fake";

type Entry = { id: string; text: string; admitted?: string; transfer?: string; attachments?: unknown[] };
type Cas = (service: string, op: string, arg?: any) => Promise<any>;

function stub() {
  const kv = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on(ev: string, cb: (v: any) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: (async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const old = kv.get(arg.key);
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    }) as Cas,
    capStream: async function* () {
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, kv };
}

const INIT = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never;

const OP = "xfer_out_b";
const ENTRY: Entry = { id: "out_b", text: "handed over", admitted: "run_x" };

/** A bot whose journal holds `journal`, open in view `c`. */
async function bot(journal: Entry[] = [ENTRY]) {
  const s = stub();
  const c = new Controller(s.mini as never, INIT);
  await c.load({ openLast: false });
  await c.createBot("Scout");
  const id = c.state.conv!.id;
  await s.mini.kv.set(`send-outbox:${id}`, journal);
  // (A marked entry is written after the open, or the open's own recovery would settle it before the test sets up.)
  if (!journal.some((q) => q.transfer)) await c.open(id);
  c.set({ error: undefined, info: undefined });
  const view = async () => {
    const v = new Controller(s.mini as never, INIT);
    await v.load({ openLast: false });
    return v;
  };
  const journalNow = async () => ((await s.mini.kv.get(`send-outbox:${id}`)) as Entry[] | undefined) ?? [];
  const unsent = async () => ((await s.mini.kv.get(UNSENT_KEY)) as RecoveredDraft[] | undefined) ?? [];
  /** Wrap the host's storage calls; `restore()` puts the plain one back. */
  const intercept = (wrap: (cap: Cas) => Cas) => {
    const cap = s.mini.cap;
    s.mini.cap = wrap(cap);
    return () => { s.mini.cap = cap; };
  };
  return { ...s, c, id, view, journalNow, unsent, intercept };
}

const isCas = (op: string, arg: any, key: string) => op === "compareExchange" && arg?.key === key && arg.replacement?.present;
/** The CAS that takes the marked entry out of the journal. */
const isRemoval = (arg: any, id: string) =>
  arg.key === `send-outbox:${id}` && Array.isArray(arg.expected?.value) && arg.expected.value.some((q: Entry) => q.id === ENTRY.id && q.transfer === OP)
  && !arg.replacement.value.some((q: Entry) => q.id === ENTRY.id);
/** The CAS that publishes the staged copy. */
const isPublish = (arg: any) => arg.key === UNSENT_KEY && arg.replacement.value.some((r: RecoveredDraft) => r.id === OP && !r.transfer);
const settle = async (ms = 30) => { for (let i = 0; i < ms; i++) await new Promise((r) => setTimeout(r, 1)); };

describe("moving a bot's journaled message into Unsent messages", () => {
  it("while its journal entry is being taken out, no other view can see, claim or discard its copy, nor clear its entry", async () => {
    const { c, mini, id, view, journalNow, unsent, intercept } = await bot();
    const other = await view();
    const seen: Record<string, unknown> = {};
    const restore = intercept((cap) => async (svc, op, arg) => {
      if (isCas(op, arg, `send-outbox:${id}`) && isRemoval(arg, id) && !("staged" in seen)) {
        // The move is between "staged and marked" and "removal confirmed": every other view tries to take it.
        const stored = (await unsent()).find((r) => r.id === OP);
        seen.staged = stored?.transfer;
        await other.load({ openLast: false });
        seen.offered = other.state.recovered.map((r) => r.id);
        await other.restoreRecovered(OP, { resolve: true, unresponsive: true });
        seen.claimError = other.state.error;
        other.set({ error: undefined, info: undefined });
        await other.discardRecovered(OP, { resolve: true, unresponsive: true });
        seen.discardError = other.state.error;
        seen.stillStaged = (await unsent()).find((r) => r.id === OP)?.transfer;
      }
      return cap(svc, op, arg);
    });
    try {
      await c.restoreFailedSend("", { notSent: true });
    } finally { restore(); }
    expect(seen.staged).toEqual({ convId: id, journalId: ENTRY.id, marked: true });
    expect(seen.offered).not.toContain(OP);
    expect(seen.claimError).toContain("open in another view");
    expect(seen.discardError).toContain("not discarded");
    expect(seen.stillStaged).toEqual({ convId: id, journalId: ENTRY.id, marked: true });
    // Then the move finished: one copy, now this chat's composer, and nothing left in the journal.
    expect(c.state.error).toBeUndefined();
    expect(c.state.prefill?.text).toBe("handed over");
    expect(await journalNow()).toEqual([]);
    expect((await unsent()).filter((r) => r.text === "handed over")).toHaveLength(1);
    expect((await unsent()).find((r) => r.id === OP)?.transfer).toBeUndefined();
    other.dispose(); c.dispose();
  });

  it("a marked entry is no run's to admit and no view's to clear or cancel", async () => {
    const { c, id, view, journalNow, mini } = await bot([{ id: "out_m", text: "moving", transfer: "xfer_out_m" }]);
    // Not shown as the bot's unsent message: its move settles it.
    expect(c.state.failedSend).toBeUndefined();
    const other = await view();
    try {
      // (`open` would recover it: a mark with no staged copy is taken off. Held claim keeps it marked for this check.)
      await mini.kv.set(`conv-lock:${id}`, { id: "someone", at: 1 });
      expect(await other.cancelBotQueued(id, "out_m")).toBe("kept");
      expect(await journalNow()).toEqual([{ id: "out_m", text: "moving", transfer: "xfer_out_m" }]);
    } finally { await mini.kv.delete(`conv-lock:${id}`); other.dispose(); c.dispose(); }
    // A run handed that journal id refuses it: it was not sent.
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
    await p.store.set("send-outbox:bot", [{ id: "out_m", text: "moving", transfer: "xfer_out_m" }]);
    await expect(runTurn(p, { conversationId: "bot", text: "moving", journalId: "out_m", options: opts() } as never)).rejects.toThrow("was not sent");
    expect(p.requests).toHaveLength(0);
    expect(await p.store.get("send-outbox:bot")).toEqual([{ id: "out_m", text: "moving", transfer: "xfer_out_m" }]);
  });

  it("a removal whose answer is lost is settled by reading back: restored once", async () => {
    const { c, id, journalNow, unsent, intercept } = await bot();
    let lost = 0;
    const restore = intercept((cap) => async (svc, op, arg) => {
      if (isCas(op, arg, `send-outbox:${id}`) && isRemoval(arg, id) && !lost++) {
        await cap(svc, op, arg);
        throw new Error("connection reset");
      }
      return cap(svc, op, arg);
    });
    try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
    expect(c.state.error).toBeUndefined();
    expect(c.state.prefill?.text).toBe("handed over");
    expect(await journalNow()).toEqual([]);
    expect((await unsent()).filter((r) => r.text === "handed over")).toHaveLength(1);
    c.dispose();
  });

  it("a removal that fails leaves one hidden copy and an undispatchable entry, settled by the next open", async () => {
    const { c, id, view, journalNow, unsent, intercept } = await bot();
    const restore = intercept((cap) => async (svc, op, arg) => {
      if (isCas(op, arg, `send-outbox:${id}`) && isRemoval(arg, id)) throw new Error("disk full");
      return cap(svc, op, arg);
    });
    try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
    expect(c.state.error).toContain("disk full");
    expect(c.state.prefill).toBeUndefined();
    // The journal still has it, marked: no run admits it. Its copy is staged hidden: no view offers it.
    expect(await journalNow()).toEqual([{ ...ENTRY, transfer: OP }]);
    expect((await unsent()).map((r) => [r.id, r.transfer?.marked])).toEqual([[OP, true]]);
    const other = await view();
    await settle();
    // The next view's load finished the move once storage worked again: one copy, offered for this chat.
    expect(await journalNow()).toEqual([]);
    expect((await unsent()).map((r) => [r.id, r.transfer])).toEqual([[OP, undefined]]);
    expect(other.state.recovered.filter((r) => r.text === "handed over")).toEqual([expect.objectContaining({ id: OP, fromConv: id })]);
    await other.restoreRecovered(OP);
    expect(other.state.prefill?.text).toBe("handed over");
    other.dispose(); c.dispose();
  });

  it("a crash after the removal and before the publish is published by recovery, never dropped or doubled", async () => {
    const { c, id, view, journalNow, unsent, intercept } = await bot();
    const restore = intercept((cap) => async (svc, op, arg) => {
      if (isCas(op, arg, UNSENT_KEY) && isPublish(arg)) throw new Error("crashed");
      return cap(svc, op, arg);
    });
    try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
    expect(c.state.error).toContain("crashed");
    expect(await journalNow()).toEqual([]);
    expect((await unsent()).map((r) => [r.id, r.transfer?.marked])).toEqual([[OP, true]]);
    c.dispose();
    const fresh = await view();
    await settle();
    expect((await unsent()).map((r) => [r.id, r.transfer])).toEqual([[OP, undefined]]);
    expect(fresh.state.recovered.filter((r) => r.text === "handed over")).toHaveLength(1);
    fresh.dispose();
  });

  it("a retry of a restore that already finished (its answer lost, or from a stale view) finds the same move: no second copy", async () => {
    const { c, id, view, journalNow, unsent } = await bot();
    const stale = await view();
    await stale.open(id);
    expect(stale.state.failedSend).toMatchObject({ id: ENTRY.id });
    await c.restoreFailedSend("", { notSent: true });
    expect(c.state.prefill?.text).toBe("handed over");
    // The stale view tries the same restore: its entry is gone and the move is not staged again, so nothing is
    // restored a second time (its one copy is already the composer of the view that restored it).
    await stale.restoreFailedSend("", { notSent: true });
    expect(stale.state.error).toContain("settled elsewhere");
    expect(stale.state.prefill).toBeUndefined();
    expect(await journalNow()).toEqual([]);
    expect((await unsent()).some((r) => r.transfer)).toBe(false);
    expect((await unsent()).filter((r) => r.id !== OP && r.text === "handed over")).toEqual([]);
    stale.dispose(); c.dispose();
  });

  describe("recovery from a crash between steps", () => {
    const staged = (id: string, marked: boolean): RecoveredDraft => ({
      id: OP, kind: "failed", text: "handed over", attachments: [], at: 1, gen: 1, fromConv: id,
      transfer: { convId: id, journalId: ENTRY.id, ...(marked ? { marked: true } : {}) },
    });

    it("staged but never marked: undone, the journal keeps the message, and a retry restores it once", async () => {
      const { c, id, view, journalNow, unsent, mini } = await bot();
      await mini.kv.set(UNSENT_KEY, [staged(id, false)]);
      const v = await view();
      await settle();
      expect(await unsent()).toEqual([]);
      expect(await journalNow()).toEqual([ENTRY]);
      await v.open(id);
      expect(v.state.failedSend).toMatchObject({ id: ENTRY.id });
      await v.restoreFailedSend("", { notSent: true });
      expect(v.state.prefill?.text).toBe("handed over");
      expect((await unsent()).filter((r) => r.text === "handed over")).toHaveLength(1);
      v.dispose(); c.dispose();
    });

    it("staged, never marked, and its entry gone (a run delivered it): undone, never restored", async () => {
      const { c, id, view, journalNow, unsent, mini } = await bot([]);
      await mini.kv.set(UNSENT_KEY, [staged(id, false)]);
      const v = await view();
      await settle();
      expect(await unsent()).toEqual([]);
      expect(await journalNow()).toEqual([]);
      expect(v.state.recovered).toEqual([]);
      v.dispose(); c.dispose();
    });

    it("marked in the journal but not yet on its copy: finished", async () => {
      const { c, id, view, journalNow, unsent, mini } = await bot([{ ...ENTRY, transfer: OP }]);
      await mini.kv.set(UNSENT_KEY, [staged(id, false)]);
      const v = await view();
      await settle();
      expect(await journalNow()).toEqual([]);
      expect((await unsent()).map((r) => [r.id, r.transfer])).toEqual([[OP, undefined]]);
      v.dispose(); c.dispose();
    });

    it("a mark with no staged copy left is taken off: the journal keeps and shows the message", async () => {
      const { c, id, view, journalNow, unsent, mini } = await bot([{ ...ENTRY, transfer: OP }]);
      const v = await view();
      await v.open(id);
      await settle();
      expect(await journalNow()).toEqual([ENTRY]);
      expect(await unsent()).toEqual([]);
      expect(v.state.failedSend).toMatchObject({ id: ENTRY.id, admitted: ENTRY.admitted });
      v.dispose(); c.dispose();
    });

    it("recovery never runs under another view's claim", async () => {
      const { c, id, view, journalNow, unsent, mini } = await bot([{ ...ENTRY, transfer: OP }]);
      await mini.kv.set(UNSENT_KEY, [staged(id, true)]);
      await mini.kv.set(`conv-lock:${id}`, { id: "mid-move", at: 1 });
      const v = await view();
      await settle();
      expect(await journalNow()).toEqual([{ ...ENTRY, transfer: OP }]);
      expect((await unsent())[0]?.transfer?.marked).toBe(true);
      expect(v.state.recovered).toEqual([]);
      v.dispose(); c.dispose();
    });
  });

  describe("deleting the bot while a move is left staged", () => {
    const failPublish = (intercept: (w: (cap: Cas) => Cas) => () => void) => intercept((cap) => async (svc, op, arg) => {
      if (isCas(op, arg, UNSENT_KEY) && isPublish(arg)) throw new Error("crashed");
      return cap(svc, op, arg);
    });
    const handedOver = (rs: RecoveredDraft[]) => rs.filter((r) => r.text === "handed over");

    it("a publish that failed after the removal, then the bot deleted: its staged copy goes with it, and no reload brings it back", async () => {
      const { c, id, view, journalNow, unsent, mini, intercept } = await bot();
      const restore = failPublish(intercept);
      try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
      expect(await journalNow()).toEqual([]);
      expect((await unsent()).map((r) => [r.id, r.transfer?.marked])).toEqual([[OP, true]]);
      await c.remove(id);
      expect(c.state.convs.some((x) => x.id === id)).toBe(false);
      expect(handedOver(await unsent())).toEqual([]);
      expect((await mini.kv.get(`send-outbox:${id}`)) as { deleted?: boolean }).toMatchObject({ deleted: true, started: true });
      c.dispose();
      const fresh = await view();
      await settle();
      expect(handedOver(await unsent())).toEqual([]);
      expect(handedOver(fresh.state.recovered)).toEqual([]);
      fresh.dispose();
    });

    it("a deletion that finished while a staged copy was kept (an older version): recovery drops it, never publishes it", async () => {
      const { c, id, view, unsent, mini, intercept } = await bot();
      const restore = failPublish(intercept);
      try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
      const kept = await unsent();
      await c.remove(id);
      // As an older version left it: the bot deleted, its tombstone in the journal's place, the staged copy still there.
      await mini.kv.set(UNSENT_KEY, kept);
      c.dispose();
      const fresh = await view();
      await settle();
      // Nothing but the deleted chat's fence (a digest, never its id), left by the load that found its copy.
      expect((await unsent()).filter((r) => !r.tomb)).toEqual([]);
      expect(JSON.stringify(await unsent())).not.toContain(id);
      expect(handedOver(fresh.state.recovered)).toEqual([]);
      fresh.dispose();
    });

    it("a staged copy that cannot be removed stops the deletion (fail closed); the retry finishes it, nothing is published", async () => {
      const { c, id, view, unsent, intercept } = await bot();
      const restoreFail = failPublish(intercept);
      try { await c.restoreFailedSend("", { notSent: true }); } finally { restoreFail(); }
      const restore = intercept((cap) => async (svc, op, arg) => {
        if (isCas(op, arg, UNSENT_KEY) && !arg.replacement.value.some((r: RecoveredDraft) => r.id === OP)) throw new Error("storage down");
        return cap(svc, op, arg);
      });
      try { await expect(c.remove(id)).rejects.toThrow(); } finally { restore(); }
      expect(c.state.convs.some((x) => x.id === id)).toBe(true);
      expect((await unsent()).map((r) => [r.id, r.transfer?.marked])).toEqual([[OP, true]]);
      // A reload meanwhile sees the started deletion: the copy is dropped, never published.
      const v = await view();
      await settle();
      expect(handedOver(await unsent())).toEqual([]);
      expect(handedOver(v.state.recovered)).toEqual([]);
      v.dispose();
      await c.remove(id);
      expect(c.state.convs.some((x) => x.id === id)).toBe(false);
      expect(handedOver(await unsent())).toEqual([]);
      c.dispose();
    });

    it("a deletion claimed but never started holds the staged copy hidden; once the deletion is recovered it is published once", async () => {
      const { c, id, view, journalNow, unsent, mini, intercept } = await bot();
      const restore = failPublish(intercept);
      try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
      const claim = { deleted: true, id: "claim" };
      await mini.kv.set(`send-outbox:${id}`, claim);
      const v = await view();
      await settle();
      expect((await unsent()).map((r) => [r.id, r.transfer?.marked])).toEqual([[OP, true]]);
      expect(handedOver(v.state.recovered)).toEqual([]);
      expect(await v.recoverBotDeletion(id, claim)).toBe(true);
      expect(await journalNow()).toEqual([]);
      v.dispose();
      const fresh = await view();
      await settle();
      expect((await unsent()).map((r) => [r.id, r.transfer])).toEqual([[OP, undefined]]);
      expect(handedOver(fresh.state.recovered)).toHaveLength(1);
      fresh.dispose(); c.dispose();
    });

    it("a deletion racing a move: whichever holds the bot's claim first wins, and the message is never published for a deleted bot", async () => {
      const { c, id, view, unsent, mini, intercept } = await bot();
      const other = await view();
      let deleteError: unknown;
      const restore = intercept((cap) => async (svc, op, arg) => {
        if (isCas(op, arg, UNSENT_KEY) && isPublish(arg) && deleteError === undefined) {
          // The move holds the claim, its entry already out of the journal: a deletion from another view now.
          deleteError = await other.remove(id).then(() => null, (e) => e);
        }
        return cap(svc, op, arg);
      });
      try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
      expect(deleteError).toBeInstanceOf(Error);
      // The move finished first: its copy is published once (an ordinary record of the bot's chat).
      expect((await unsent()).map((r) => [r.id, r.transfer])).toEqual([[OP, undefined]]);
      // The refused deletion left its claim unstarted; once recovered, the deletion goes through and takes the copy.
      const claim = await c.botDeletion(id);
      expect(claim).toMatchObject({ deleted: true });
      expect((claim as { started?: boolean }).started).toBeUndefined();
      expect(await c.recoverBotDeletion(id, claim)).toBe(true);
      await c.remove(id);
      expect(c.state.convs.some((x) => x.id === id)).toBe(false);
      expect(handedOver(await unsent())).toEqual([]);
      expect(await mini.kv.get(`conv-lock:${id}`)).toBeUndefined();
      other.dispose(); c.dispose();
      const fresh = await view();
      await settle();
      expect(handedOver(fresh.state.recovered)).toEqual([]);
      fresh.dispose();
    });

    it("recovery racing a deletion that holds the bot's claim never publishes; the deletion drops the staged copy", async () => {
      const { c, id, view, unsent, journalNow, mini, intercept } = await bot();
      const other = await view();
      await settle();
      // A publish failed after the removal: the journal is empty (the deletion may claim it), a marked copy is staged.
      const failRestore = failPublish(intercept);
      try { await c.restoreFailedSend("", { notSent: true }); } finally { failRestore(); }
      expect(await journalNow()).toEqual([]);
      // Inside the deletion's claim (as it starts), another view reloads and tries to settle the staged move.
      let raced = false;
      const restore = intercept((cap) => async (svc, op, arg) => {
        if (!raced && isCas(op, arg, `send-outbox:${id}`) && arg.replacement.value?.started) {
          raced = true;
          await other.load({ openLast: false });
          await settle();
          expect((await unsent()).map((r) => [r.id, r.transfer?.marked])).toEqual([[OP, true]]);
        }
        return cap(svc, op, arg);
      });
      try { await c.remove(id); } finally { restore(); }
      expect(raced).toBe(true);
      expect(c.state.convs.some((x) => x.id === id)).toBe(false);
      expect(handedOver(await unsent())).toEqual([]);
      expect(await mini.kv.get(`conv-lock:${id}`)).toBeUndefined();
      await other.load({ openLast: false });
      await settle();
      expect(handedOver(other.state.recovered)).toEqual([]);
      other.dispose(); c.dispose();
    });
  });

  describe("deletion and recovery across views (review P1)", () => {
    // An entry with a chip: once restored, its words go to the chat's draft and its chip stays in a record the view holds.
    const CHIPPED: Entry = { ...ENTRY, attachments: [{ kind: "text", label: "notes", text: "chip text" }] };
    const handedOver = (rs: RecoveredDraft[]) => rs.filter((r) => r.text.includes("handed over") || r.attachments.some((a) => a.label === "notes"));
    const failPublish = (intercept: (w: (cap: Cas) => Cas) => () => void) => intercept((cap) => async (svc, op, arg) => {
      if (isCas(op, arg, UNSENT_KEY) && isPublish(arg)) throw new Error("crashed");
      return cap(svc, op, arg);
    });
    const unsentOf = (v: Controller) => (v as unknown as { unsent: { flush(): Promise<void> } }).unsent;
    /** A promise and the function that settles it: holds a storage call until the test lets it go. */
    const gate = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); return { p, open }; };

    it("a published copy held in another view's composer is purged and fenced before the deletion reports done", async () => {
      const { c, id, view, unsent } = await bot([CHIPPED]);
      await c.restoreFailedSend("", { notSent: true });
      await settle();
      // The copy is c's now: its composer holds it, under c's live lease.
      expect((await unsent()).find((r) => r.id === OP)).toMatchObject({ convId: id, owner: expect.any(String), attachments: [{ label: "notes" }] });
      const other = await view();
      await other.remove(id);
      // Reported done only once storage has none of it, whoever held it, and a fence that names no chat id.
      expect(handedOver(await unsent())).toEqual([]);
      expect((await unsent()).filter((r) => !r.tomb)).toEqual([]);
      expect(JSON.stringify(await unsent())).not.toContain(id);
      // The view that held it writes again (an edit, its renewal): nothing of the deleted bot is written back.
      c.saveDraft(id, "handed over, edited");
      await unsentOf(c).flush();
      await settle();
      expect(handedOver(await unsent())).toEqual([]);
      expect((await unsent()).filter((r) => !r.tomb)).toEqual([]);
      // Nor when it closes and lets go of everything it held.
      await c.dispose();
      await c.settled();
      expect((await unsent()).filter((r) => !r.tomb)).toEqual([]);
      const fresh = await view();
      await settle();
      expect(handedOver(fresh.state.recovered)).toEqual([]);
      other.dispose(); fresh.dispose();
    });

    it("a holder's write held back across the purge loses its compare-and-swap and never brings the copy back", async () => {
      const { c, id, view, unsent, intercept } = await bot([CHIPPED]);
      await c.restoreFailedSend("", { notSent: true });
      await settle();
      const other = await view();
      const held = gate();
      let gated = false;
      const restore = intercept((cap) => async (svc, op, arg) => {
        // c's next write of its copy (a renewal) is held until the deletion has finished in the other view.
        if (!gated && isCas(op, arg, UNSENT_KEY) && arg.replacement.value.some((r: RecoveredDraft) => r.id === OP && r.convId === id && r.attachments.length === 2)) {
          gated = true;
          await held.p;
        }
        return cap(svc, op, arg);
      });
      try {
        // An edit in the holder's composer (a chip added): its write of the copy is the one held back.
        c.set({ attachments: [...c.state.attachments, { kind: "text", label: "notes 2", text: "more" }] });
        const write = unsentOf(c).flush();
        await settle();
        expect(gated).toBe(true);
        await other.remove(id);
        held.open();
        await write;
      } finally { restore(); }
      await settle();
      expect(handedOver(await unsent())).toEqual([]);
      expect((await unsent()).filter((r) => !r.tomb)).toEqual([]);
      c.dispose(); other.dispose();
    });

    it("a purge that fails stops the deletion from reporting done; a reload repairs it and a retry finishes it", async () => {
      const { c, id, view, unsent, intercept, mini } = await bot([CHIPPED]);
      await c.restoreFailedSend("", { notSent: true });
      await settle();
      const other = await view();
      const restore = intercept((cap) => async (svc, op, arg) => {
        if (isCas(op, arg, UNSENT_KEY) && arg.replacement.value.some((r: RecoveredDraft) => r.tomb)) throw new Error("storage down");
        return cap(svc, op, arg);
      });
      try { await expect(other.remove(id)).rejects.toThrow(/could not be removed yet/); } finally { restore(); }
      // Its store data is gone (the claim is started), but the copy is still kept: not reported as done.
      expect(handedOver(await unsent())).toHaveLength(1);
      expect(await mini.kv.get(`send-outbox:${id}`)).toMatchObject({ deleted: true, started: true });
      // The bot stays listed (its deletion is pending: the way back to finish it), and says so when opened.
      c.dispose();
      const fresh = await view();
      await settle();
      expect(fresh.state.convs.some((x) => x.id === id)).toBe(true);
      await fresh.open(id);
      await settle();
      expect(fresh.state.error).toContain("did not finish");
      // A reload finds the deleted chat named by a kept copy and purges it.
      expect(handedOver(await unsent())).toEqual([]);
      expect(handedOver(fresh.state.recovered)).toEqual([]);
      // The retry in the view that failed finishes cleanly (idempotent).
      await other.remove(id);
      expect(other.state.convs.some((x) => x.id === id)).toBe(false);
      expect(await mini.kv.get(`conv-lock:${id}`)).toBeUndefined();
      await fresh.load({ openLast: false });
      expect(fresh.state.convs.some((x) => x.id === id)).toBe(false);
      other.dispose(); fresh.dispose();
    });

    it("a marked copy whose bot and journal are both gone with no tombstone is dropped, never published", async () => {
      const { c, id, view, unsent, intercept, mini } = await bot();
      const restore = failPublish(intercept);
      try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
      expect((await unsent()).map((r) => [r.id, r.transfer?.marked])).toEqual([[OP, true]]);
      c.dispose();
      // Its source went without a tombstone (storage lost it, or an older version removed it).
      await mini.kv.delete(`conv:${id}`);
      await mini.kv.delete(`send-outbox:${id}`);
      const fresh = await view();
      await settle();
      expect(handedOver(await unsent())).toEqual([]);
      expect(handedOver(fresh.state.recovered)).toEqual([]);
      fresh.dispose();
    });

    it("a bot whose journal is missing holds a marked copy hidden (fail closed) and drops an unmarked one", async () => {
      const { c, id, view, unsent, intercept, mini } = await bot();
      const restore = failPublish(intercept);
      try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
      c.dispose();
      await mini.kv.delete(`send-outbox:${id}`);
      const unmarked: RecoveredDraft = { id: "xfer_out_u", kind: "failed", text: "unmarked", attachments: [], at: 2, gen: 1, fromConv: id, transfer: { convId: id, journalId: "out_u" } };
      await mini.kv.set(UNSENT_KEY, [...await unsent(), unmarked]);
      const fresh = await view();
      await settle();
      expect((await unsent()).map((r) => [r.id, r.transfer?.marked])).toEqual([[OP, true]]);
      expect(fresh.state.recovered).toEqual([]);
      fresh.dispose();
    });

    it("cancelling an unstarted deletion settles the move it held hidden at once, in the same view, with no reload", async () => {
      const { c, id, view, journalNow, unsent, mini, intercept } = await bot();
      const restore = failPublish(intercept);
      try { await c.restoreFailedSend("", { notSent: true }); } finally { restore(); }
      const claim = { deleted: true, id: "claim" };
      await mini.kv.set(`send-outbox:${id}`, claim);
      const v = await view();
      await settle();
      expect((await unsent()).map((r) => [r.id, r.transfer?.marked])).toEqual([[OP, true]]);
      expect(await v.recoverBotDeletion(id, claim)).toBe(true);
      // Published once, before the cancel returns, and offered in this very view.
      expect(await journalNow()).toEqual([]);
      expect((await unsent()).map((r) => [r.id, r.transfer])).toEqual([[OP, undefined]]);
      expect(handedOver(v.state.recovered)).toHaveLength(1);
      expect(await mini.kv.get(`conv-lock:${id}`)).toBeUndefined();
      v.dispose(); c.dispose();
    });
  });
});
