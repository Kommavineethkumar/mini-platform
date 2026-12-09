// Waking Stream companions (core/stream/wake.ts) with a fake store and a fake firing: replies captured (PASS keeps nothing),
// each (companion, note) fired once, a sweep under its lease, a targeted wake for one entry, and the sweep's host schedule.
import { describe, expect, it } from "vitest";
import { REPLIES_KEY, STREAM_SWEEP_EVENT, STREAM_SWEEP_SCHEDULE_ID, STREAM_TOPIC, SWEEP_KEY, SWEEP_LEASE_KEY, idempotencyKeyFor, type StreamReply } from "../src/core/stream/companions";
import { parseWhen } from "../src/core/stream/later";
import { sweepWanted, syncSweepSchedule, wakeCompanions, type FireResult } from "../src/core/stream/wake";
import type { BotTriggerInput, Conversation, KvStore } from "../src/core/types";

function memKv(): KvStore & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    map,
    get: async (k) => copy(map.get(k)) as never,
    set: async (k, v) => void map.set(k, copy(v)),
    delete: async (k) => void map.delete(k),
    compareExchange: async (k, expected, next) => {
      if (JSON.stringify(map.get(k)) !== JSON.stringify(expected)) return false;
      if (next === undefined) map.delete(k); else map.set(k, copy(next));
      return true;
    },
  };
}

const NOW = 50_000_000;
const companion = (id: string, patch: Partial<Conversation> = {}): Conversation => ({
  id, title: id === "a" ? "Scout" : "Critic", createdAt: NOW - 60_000, updatedAt: NOW, items: [], history: [], bot: true,
  botTriggers: [{ id: "stream-entry", kind: "event", label: "New Stream entry", enabled: true, eventTopic: STREAM_TOPIC }], ...patch,
});
const plain: Conversation = { id: "p", title: "Plain", createdAt: 0, updatedAt: 0, items: [], history: [], bot: true };

function setup(o: { bots?: Conversation[]; notes?: { id: string; body: string; createdAt: number }[] | null; answer?: (i: BotTriggerInput) => FireResult } = {}) {
  const kv = memKv();
  const fired: BotTriggerInput[] = [];
  const keys = new Set<string>();
  const deps = {
    kv,
    bots: async () => o.bots ?? [companion("a"), plain],
    listNotes: async () => (o.notes === undefined ? [{ id: "n1", body: "Ship on Friday", createdAt: NOW - 1000 }, { id: "old", body: "Before", createdAt: NOW - 120_000 }] : o.notes),
    // like fireBotTrigger: a repeated key is a duplicate and runs nothing
    fire: async (i: BotTriggerInput): Promise<FireResult> => {
      if (keys.has(i.idempotencyKey!)) return { fired: false, reason: "duplicate", duplicate: true };
      keys.add(i.idempotencyKey!);
      fired.push(i);
      return o.answer?.(i) ?? { fired: true, runId: `run_${fired.length}`, text: "Friday is a holiday\n\nYou noted the office is closed then." };
    },
    now: () => NOW,
  };
  return { kv, fired, deps };
}

describe("waking companions", () => {
  it("fires each companion's own trigger for new notes and keeps what it said as the entry's reply", async () => {
    const { kv, fired, deps } = setup();
    const out = await wakeCompanions(deps);
    expect(out).toEqual({ companions: 1, fired: 1, replies: 1 });
    expect(fired).toEqual([{ conversationId: "a", triggerId: "stream-entry", event: STREAM_TOPIC, payload: { noteId: "n1", text: "Ship on Friday", createdAt: NOW - 1000 }, idempotencyKey: idempotencyKeyFor("a", "n1") }]);
    expect(kv.map.get(REPLIES_KEY)).toEqual([{ noteId: "n1", botId: "a", botName: "Scout", summary: "Friday is a holiday", text: "You noted the office is closed then.", at: NOW, runId: "run_1" } satisfies StreamReply]);
    expect((kv.map.get(SWEEP_KEY) as Record<string, { seen: string[] }>).a.seen).toEqual(["n1"]);
    // the lease is given back
    expect((kv.map.get(SWEEP_LEASE_KEY) as { until: number }).until).toBe(0);
    // the next sweep finds nothing new
    expect(await wakeCompanions(deps)).toEqual({ companions: 1, fired: 0, replies: 0 });
  });

  it("keeps nothing when the companion passes", async () => {
    const { kv, deps } = setup({ answer: () => ({ fired: true, runId: "r", text: " pass " }) });
    expect(await wakeCompanions(deps)).toMatchObject({ fired: 1, replies: 0 });
    expect(kv.map.has(REPLIES_KEY)).toBe(false);
  });

  it("keeps a companion's suggested time with its reply, and its explaining after PASS as nothing", async () => {
    const { kv, deps } = setup({ answer: () => ({ fired: true, runId: "r", text: "Worth another look\n\nPrices move.\n\nFollow up: tomorrow" }) });
    expect(await wakeCompanions(deps)).toMatchObject({ fired: 1, replies: 1 });
    expect((kv.map.get(REPLIES_KEY) as StreamReply[])[0]).toMatchObject({ summary: "Worth another look", text: "Prices move.", followUpAt: parseWhen("tomorrow", NOW) });
    const quiet = setup({ answer: () => ({ fired: true, runId: "r", text: "PASS\n\nNothing to add." }) });
    expect(await wakeCompanions(quiet.deps)).toMatchObject({ fired: 1, replies: 0 });
  });

  it("wakes every companion for one entry just posted, once however often it is asked", async () => {
    const { fired, deps } = setup({ bots: [companion("a"), companion("b")] });
    const entry = { noteId: "n9", text: "New", createdAt: NOW - 10 };
    expect(await wakeCompanions(deps, { entry })).toMatchObject({ companions: 2, fired: 2, replies: 2 });
    expect(fired.map((f) => f.conversationId)).toEqual(["a", "b"]);
    // the sweep and a second wake both skip it
    expect(await wakeCompanions(deps, { entry })).toMatchObject({ fired: 0 });
    expect(await wakeCompanions({ ...deps, listNotes: async () => [{ id: "n9", body: "New", createdAt: NOW - 10 }] })).toMatchObject({ fired: 0 });
  });

  it("does nothing without a companion, and says when the notes could not be read", async () => {
    expect(await wakeCompanions(setup({ bots: [plain] }).deps)).toMatchObject({ companions: 0, reason: "no_companions" });
    expect(await wakeCompanions(setup({ notes: null }).deps)).toMatchObject({ fired: 0, reason: "notes_unreadable" });
  });

  it("leaves a sweep alone while another holds the lease", async () => {
    const { kv, fired, deps } = setup();
    await kv.set(SWEEP_LEASE_KEY, { id: "other", until: NOW + 60_000 });
    expect(await wakeCompanions(deps)).toMatchObject({ reason: "busy", fired: 0 });
    expect(fired).toHaveLength(0);
  });

  it("tries a rate limited firing again at the next sweep, and stops near the call's deadline", async () => {
    let limited = true;
    const { fired, deps } = setup({ answer: () => (limited ? { fired: false, reason: "rate_limited" } : { fired: true, runId: "r", text: "PASS" }) });
    const keys: string[] = [];
    const fire = async (i: BotTriggerInput) => { keys.push(i.idempotencyKey!); return limited ? { fired: false, reason: "rate_limited" } : deps.fire(i); };
    await wakeCompanions({ ...deps, fire });
    limited = false;
    expect(await wakeCompanions({ ...deps, fire })).toMatchObject({ fired: 1 });
    expect(keys).toHaveLength(2);
    expect(fired).toHaveLength(1);
    const late = setup();
    expect(await wakeCompanions({ ...late.deps, deadlineAt: NOW + 1000 })).toMatchObject({ fired: 0 });
  });

  it("counts a companion that throws as answered, so one broken bot does not stop the sweep", async () => {
    const { fired, deps } = setup({ bots: [companion("a"), companion("b")] });
    let first = true;
    const fire = async (i: BotTriggerInput) => {
      if (first) { first = false; throw new Error("gone"); }
      return deps.fire(i);
    };
    expect(await wakeCompanions({ ...deps, fire })).toMatchObject({ fired: 1 });
    expect(fired.map((f) => f.conversationId)).toEqual(["b"]);
    expect(await wakeCompanions({ ...deps, fire })).toMatchObject({ fired: 0 });
  });
});

describe("the sweep's host schedule", () => {
  function host() {
    const entries = new Map<string, Record<string, unknown>>();
    const writes: string[] = [];
    const cap = async (op: "list" | "set" | "remove", args: Record<string, unknown>) => {
      if (op === "list") return { schedules: [...entries.values()] };
      writes.push(op);
      if (op === "remove") return { removed: entries.delete(args.id as string) };
      const e = { ...args, spec: { kind: "every", minutes: args.every } };
      entries.set(args.id as string, e);
      return { schedule: e };
    };
    return { entries, writes, cap };
  }

  it("is wanted while the lab is on and a companion is awake", () => {
    expect(sweepWanted(true, [companion("a")])).toBe(true);
    expect(sweepWanted(false, [companion("a")])).toBe(false);
    expect(sweepWanted(true, [plain])).toBe(false);
    expect(sweepWanted(true, [companion("a", { archived: true })])).toBe(false);
  });

  it("sets the Agent's own entry once, firing its own trigger action, and takes it away when not wanted", async () => {
    const h = host();
    expect(await syncSweepSchedule(h.cap, true)).toBe("set");
    expect(h.entries.get(STREAM_SWEEP_SCHEDULE_ID)).toMatchObject({ action: "agent.bot.trigger.v1", input: { event: STREAM_SWEEP_EVENT }, enabled: true, every: 5 });
    expect(await syncSweepSchedule(h.cap, true)).toBe("kept");
    expect(await syncSweepSchedule(h.cap, false)).toBe("removed");
    expect(await syncSweepSchedule(h.cap, false)).toBe("kept");
    expect(h.writes).toEqual(["set", "remove"]);
  });
});
