// Interleavings around a message's execution claim: an admitted attempt is never taken over or discarded on a clock, a
// stop never loses a queued message, and an admission answered after a stop never starts a run on its own.
import { describe, expect, it, vi } from "vitest";
import { RunSlots } from "../src/core/control";
import { AgentSession, type Admit } from "../src/core/loop";
import type { RecoveredDraft } from "../src/ui/uiState";
import { LEASE_MS, UNSENT_KEY, UnsentStore, type UnsentContent } from "../src/ui/unsent";
import { FakePlatform, done, opts, text } from "./fake";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A platform whose model calls wait until their gate is opened, so a test can act while a run is going. */
function held(n = 12) {
  const gates: (() => void)[] = [];
  const p = new FakePlatform({ script: Array.from({ length: n }, (_, i) => [text(`reply ${i}`), done()]) });
  p.gate = () => new Promise<void>((r) => gates.push(r));
  return { p, gates };
}

/** An admission answered when the test says, counting how often it was asked. */
function deferredAdmit() {
  const answers: ((ok: boolean) => void)[] = [];
  const asked = vi.fn<Admit>(() => new Promise<boolean>((r) => answers.push(r)));
  return { admit: asked as Admit, asked, answer: (ok: boolean, i = answers.length - 1) => answers[i]?.(ok) };
}

describe("a stop never loses a message, and an admission answered after it never starts a run", () => {
  it("a message stopped while it waits for a slot stays queued under its own id and goes once on resume", async () => {
    const { p, gates } = held();
    const slots = new RunSlots(() => 1);
    const s1 = new AgentSession(p, () => opts(), undefined, undefined, slots, () => "queue");
    const s2 = new AgentSession(p, () => opts(), undefined, undefined, slots, () => "queue");
    s1.send("one");
    const admit = vi.fn<Admit>(async () => true);
    s2.send("two", undefined, "queue", "kept_two", admit);
    await tick();
    expect(s2.snapshot).toMatchObject({ running: true, waiting: true });
    s2.stop();
    await s2.idle();
    // Held, not dropped: its sender keeps its durable copy while it is queued.
    expect(s2.snapshot).toMatchObject({ running: false, waiting: false });
    expect(s2.snapshot.queue.map((q) => q.id)).toEqual(["kept_two"]);
    expect(admit).not.toHaveBeenCalled();
    gates[0]!();
    await s1.idle();
    s2.resume();
    await tick();
    gates[1]!();
    await s2.idle();
    expect(admit).toHaveBeenCalledTimes(1);
    expect(p.requests).toHaveLength(2);
    expect(s2.snapshot.queue).toEqual([]);
  });

  it("a steer whose admission is answered after a stop, once the run ended, is held queued and starts no run", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    s.send("first");
    await tick();
    const a = deferredAdmit();
    s.send("also this", undefined, "steer", "kept_steer", a.admit);
    expect(s.snapshot.steered).toEqual(["kept_steer"]);
    s.stop();
    gates[0]!();
    await s.idle();
    expect(s.snapshot.running).toBe(false);
    // Admitted only now: the run it was meant for is over and the person stopped it.
    a.answer(true);
    await tick(5);
    expect(s.snapshot).toMatchObject({ running: false, steered: [] });
    expect(s.snapshot.queue.map((q) => q.id)).toEqual(["kept_steer"]);
    expect(p.requests).toHaveLength(1);
    // The next explicit resume sends it, once (already admitted: not asked again).
    s.resume();
    await tick();
    gates[1]!();
    await s.idle();
    expect(p.requests).toHaveLength(2);
    expect(a.asked).toHaveBeenCalledTimes(1);
  });

  it("a steer admitted after a stop while the stopped run is still ending is held too", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    s.send("first");
    await tick();
    const a = deferredAdmit();
    s.send("also this", undefined, "steer", "kept_steer", a.admit);
    s.stop();
    a.answer(true);
    await tick();
    gates[0]!();
    await s.idle();
    await tick(5);
    expect(s.snapshot.running).toBe(false);
    expect(s.snapshot.queue.map((q) => q.id)).toEqual(["kept_steer"]);
    expect(p.requests).toHaveLength(1);
  });

  it("a queued message stopped while its sender is asked is held (asked again later), and a refusal then starts nothing after it", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    const a = deferredAdmit();
    s.send("one", undefined, "queue", "kept_one", a.admit);
    s.send("two", undefined, "queue", "kept_two");
    await tick();
    expect(a.asked).toHaveBeenCalledTimes(1);
    s.stop();
    a.answer(true);
    await s.idle();
    expect(p.requests).toHaveLength(0);
    expect(s.snapshot).toMatchObject({ running: false });
    expect(s.snapshot.queue.map((q) => q.id)).toEqual(["kept_one", "kept_two"]);
    // Resumed, it is asked again (its sender answers the same while it holds it); refused now while stopped again, the
    // message after it does not start either.
    s.resume();
    await tick();
    expect(a.asked).toHaveBeenCalledTimes(2);
    s.stop();
    a.answer(false);
    await s.idle();
    expect(p.requests).toHaveLength(0);
    expect(s.snapshot.queue.map((q) => q.id)).toEqual(["kept_two"]);
    s.resume();
    await tick();
    gates[0]!();
    await s.idle();
    expect(p.requests).toHaveLength(1);
  });
});

describe("an admitted attempt is an execution claim no lease or clock hands to another view", () => {
  const kvOf = () => {
    const d = new Map<string, unknown>();
    return {
      d,
      kv: {
        get: async <T,>(k: string) => structuredClone(d.get(k)) as T | undefined,
        set: async (k: string, v: unknown) => void d.set(k, structuredClone(v)),
        compareExchange: async (k: string, expected: unknown, next: unknown) => {
          if (JSON.stringify(d.get(k)) !== JSON.stringify(expected)) return false;
          if (next === undefined) d.delete(k); else d.set(k, structuredClone(next));
          return true;
        },
      },
    };
  };
  const host = (owned: Map<string, UnsentContent>) => ({ owned: () => owned, changed() {}, failed() {}, lost: vi.fn() });
  const stored = (d: Map<string, unknown>) => (d.get(UNSENT_KEY) ?? []) as RecoveredDraft[];

  it("once committed, a lapsed lease lets no other view claim or discard it, and the stale owner still settles it", async () => {
    const { d, kv } = kvOf();
    let t = 1_000_000;
    const ownedA = new Map<string, UnsentContent>();
    const hostA = host(ownedA);
    const a = new UnsentStore(kv, hostA, () => t);
    expect(await a.reserve(undefined, { text: "Ship it", attachments: [], attempt: { id: "att" } })).toEqual({ ok: true, attempt: "att" });
    ownedA.set("att", { kind: "sending", text: "Ship it", attachments: [] });
    expect(await a.commit("att")).toBe("ok");
    expect(stored(d)[0]).toMatchObject({ id: "att", owner: a.me, dispatch: t });
    // View A is suspended mid-run far past its lease; view B's clock says the lease lapsed long ago.
    const b = new UnsentStore(kv, host(new Map()), () => t + 10 * LEASE_MS);
    await b.load();
    expect(b.offered().map((r) => [r.id, r.kind, !!r.dispatch])).toEqual([["att", "sending", true]]);
    expect(await b.claim("att")).toEqual({ error: "uncertain" });
    expect(await b.discard("att")).toBe("uncertain");
    expect(stored(d)[0]).toMatchObject({ id: "att", owner: a.me, gen: 1 });
    // A wakes: its renewal is not fenced off, its admission is still its own, and its run saving the message drops it.
    t += 10 * LEASE_MS;
    await a.flush();
    expect(hostA.lost).not.toHaveBeenCalled();
    expect(await a.commit("att")).toBe("ok");
    ownedA.delete("att");
    a.drop("att");
    await a.flush();
    expect(stored(d)).toEqual([]);
    await a.close(); await b.close();
  });

  it("a committed attempt left by a closed view stays until the person resolves its outcome", async () => {
    const { d, kv } = kvOf();
    const t = 1_000_000;
    const ownedA = new Map<string, UnsentContent>();
    const a = new UnsentStore(kv, host(ownedA), () => t);
    await a.reserve(undefined, { text: "Ship it", attachments: [], attempt: { id: "att" } });
    ownedA.set("att", { kind: "sending", text: "Ship it", attachments: [] });
    await a.commit("att");
    await a.close();
    expect(stored(d)[0]).toMatchObject({ id: "att", dispatch: t });
    expect(stored(d)[0]!.owner).toBeUndefined();
    const b = new UnsentStore(kv, host(new Map()), () => t + 1);
    await b.load();
    expect(await b.claim("att")).toEqual({ error: "uncertain" });
    expect(await b.discard("att")).toBe("uncertain");
    // "Not sent: restore it": an explicit resolution claims it (its admission mark leaves the stored copy).
    const got = await b.claim("att", { resolve: true });
    expect("rec" in got && got.rec).toMatchObject({ id: "att", kind: "sending", text: "Ship it" });
    expect(stored(d)[0]).toMatchObject({ id: "att", owner: b.me });
    expect(stored(d)[0]!.dispatch).toBeUndefined();
    await b.close();
  });

  it("\"it was sent\" discards it only on an explicit resolution", async () => {
    const { d, kv } = kvOf();
    const t = 1_000_000;
    const ownedA = new Map<string, UnsentContent>();
    const a = new UnsentStore(kv, host(ownedA), () => t);
    await a.reserve(undefined, { text: "Ship it", attachments: [], attempt: { id: "att" } });
    ownedA.set("att", { kind: "sending", text: "Ship it", attachments: [] });
    await a.commit("att");
    await a.close();
    const b = new UnsentStore(kv, host(new Map()), () => t + 1);
    await b.load();
    expect(await b.discard("att")).toBe("uncertain");
    expect(stored(d)).toHaveLength(1);
    expect(await b.discard("att", { resolve: true })).toBe("done");
    expect(stored(d)).toEqual([]);
    await b.close();
  });

  it("its holder's own verdict that it never ran (failed) clears the mark; a release still uncertain (sending) keeps it", async () => {
    const { d, kv } = kvOf();
    const t = 1_000_000;
    const ownedA = new Map<string, UnsentContent>();
    const a = new UnsentStore(kv, host(ownedA), () => t);
    for (const id of ["ran?", "never"]) {
      await a.reserve(undefined, { text: id, attachments: [], attempt: { id } });
      ownedA.set(id, { kind: "sending", text: id, attachments: [] });
      expect(await a.commit(id)).toBe("ok");
    }
    ownedA.clear();
    a.release("ran?", { kind: "sending", text: "ran?", attachments: [] });
    a.release("never", { kind: "failed", text: "never", attachments: [] });
    await a.flush();
    expect(stored(d).map((r) => [r.id, r.kind, !!r.dispatch])).toEqual([["ran?", "sending", true], ["never", "failed", false]]);
    const b = new UnsentStore(kv, host(new Map()), () => t + 1);
    await b.load();
    expect(await b.claim("ran?")).toEqual({ error: "uncertain" });
    expect("rec" in (await b.claim("never"))).toBe(true);
    await a.close(); await b.close();
  });

  it("an attempt reserved but never committed is still taken over freely, and then its admission fails", async () => {
    const { d, kv } = kvOf();
    const t = 1_000_000;
    const ownedA = new Map<string, UnsentContent>();
    const a = new UnsentStore(kv, host(ownedA), () => t);
    await a.reserve(undefined, { text: "Ship it", attachments: [], attempt: { id: "att" } });
    ownedA.set("att", { kind: "sending", text: "Ship it", attachments: [] });
    const b = new UnsentStore(kv, host(new Map()), () => t + LEASE_MS + 1);
    await b.load();
    expect("rec" in (await b.claim("att"))).toBe(true);
    expect(await a.commit("att")).toBe("lost");
    expect(stored(d)[0]).toMatchObject({ id: "att", owner: b.me });
    await a.close(); await b.close();
  });
});
