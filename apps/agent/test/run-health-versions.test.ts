// A stamp names the version of the bot it ran under: a time and a hash, never the instructions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotVersion } from "../src/core/bot-history";
import type { RunStamp } from "../src/core/run-health";
import { runStampKey, stampRun, RING_KEY } from "../src/core/run-health-store";
import type { Ring } from "../src/core/run-health-store";
import { EDITED_DURING_RUN, instrHashOf, versionKey, versionStampOf } from "../src/core/run-health-versions";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import type { Conversation, KvStore, Run } from "../src/core/types";

const SECRET = "SECRET-INSTRUCTIONS";
const ver = (at: number, instructions?: string, n?: number): BotVersion =>
  ({ at, title: "Scout", settings: instructions === undefined ? {} : { botInstructions: instructions }, ...(n === undefined ? {} : { n }) });

describe("instrHashOf", () => {
  it("is FNV-1a, 32 bits, as 8 lowercase hex digits", () => {
    expect(instrHashOf("")).toBe("811c9dc5");
    expect(instrHashOf("a")).toBe("e40c292c");
    expect(instrHashOf("foobar")).toBe("bf9cf968");
  });
  it("tells two texts apart that differ by one character", () => {
    expect(instrHashOf("abc")).not.toBe(instrHashOf("abd"));
  });
});

describe("versionStampOf", () => {
  const run = { startedAt: 1000, endedAt: 2000 };
  const conv = { botInstructions: "NOW" };

  it("names the newest version at or before the start, a version at the start counting", () => {
    expect(versionStampOf(run, conv, [ver(900, "NINE"), ver(500, "FIVE")], 3000)).toEqual({ botVersionAt: 900, instrHash: instrHashOf("NINE") });
    expect(versionStampOf(run, conv, [ver(1000, "TEN")], 3000)).toEqual({ botVersionAt: 1000, instrHash: instrHashOf("TEN") });
    expect(versionStampOf(run, conv, [ver(900)], 3000)).toEqual({ botVersionAt: 900, instrHash: instrHashOf("") });
  });

  it("says edited-during-run, with no hash, when a version was saved inside the run (the end counting)", () => {
    expect(versionStampOf(run, conv, [ver(1500, "MID"), ver(900, "NINE")], 3000)).toEqual({ botVersionAt: EDITED_DURING_RUN });
    expect(versionStampOf(run, conv, [ver(2000, "END"), ver(900, "NINE")], 3000)).toEqual({ botVersionAt: EDITED_DURING_RUN });
    expect(versionStampOf(run, conv, [ver(2001, "LATER"), ver(900, "NINE")], 3000)).toEqual({ botVersionAt: 900, instrHash: instrHashOf("NINE") });
  });

  it("treats a run still running as ending now", () => {
    const live = { startedAt: 1000 };
    expect(versionStampOf(live, conv, [ver(1500, "MID"), ver(900, "NINE")], 1800)).toEqual({ botVersionAt: EDITED_DURING_RUN });
    expect(versionStampOf(live, conv, [ver(1900, "LATE"), ver(900, "NINE")], 1800)).toEqual({ botVersionAt: 900, instrHash: instrHashOf("NINE") });
  });

  it("uses the bot's present instructions when it has no kept versions, and says nothing when the run is older than the history", () => {
    expect(versionStampOf(run, conv, [], 3000)).toEqual({ instrHash: instrHashOf("NOW") });
    expect(versionStampOf(run, {}, [], 3000)).toEqual({ instrHash: instrHashOf("") });
    expect(versionStampOf(run, conv, [ver(3000, "A"), ver(2500, "B")], 4000)).toEqual({});
  });

  it("reads the first history entry as a baseline, not a save", () => {
    const history = [ver(2500, "NEW", 2), ver(1500, "ORIGINAL", 1)];
    expect(versionStampOf({ startedAt: 1000, endedAt: 2000 }, conv, history, 5000)).toEqual({ botVersionAt: 1500, instrHash: instrHashOf("ORIGINAL") });
    expect(versionStampOf({ startedAt: 1000, endedAt: 3000 }, conv, history, 5000)).toEqual({ botVersionAt: EDITED_DURING_RUN });
    expect(versionStampOf({ startedAt: 1600, endedAt: 2000 }, conv, history, 5000)).toEqual({ botVersionAt: 1500, instrHash: instrHashOf("ORIGINAL") });
  });

  it("knows no baseline in a history that rolled over, or in a legacy list without numbers", () => {
    expect(versionStampOf({ startedAt: 100, endedAt: 200 }, conv, [ver(2500, "A", 12), ver(1500, "B", 11)], 5000)).toEqual({});
    expect(versionStampOf({ startedAt: 1000, endedAt: 2000 }, conv, [ver(2500, "A"), ver(1500, "B")], 5000)).toEqual({ botVersionAt: EDITED_DURING_RUN });
    expect(versionStampOf({ startedAt: 100, endedAt: 200 }, conv, [ver(2500, "A"), ver(1500, "B")], 5000)).toEqual({});
  });
});

describe("versionKey", () => {
  it("joins the time and the hash, and is absent when no single version ran the run", () => {
    expect(versionKey({ botVersionAt: 900, instrHash: "ab" })).toBe("900|ab");
    expect(versionKey({ instrHash: "ab" })).toBe("|ab");
    expect(versionKey({ botVersionAt: EDITED_DURING_RUN })).toBeUndefined();
    expect(versionKey({})).toBeUndefined();
  });
});

describe("stampRun names the version", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(10_000); });
  afterEach(() => { vi.useRealTimers(); });

  const conv = (id: string, isBot: boolean): Conversation =>
    ({ id, ...(isBot ? { bot: true, botInstructions: SECRET } : {}), title: "Scout", titleSet: true, createdAt: 1, updatedAt: 30, items: [], history: [] }) as unknown as Conversation;
  const runOf = (id: string, conversationId: string, o: Partial<Run> = {}): Run =>
    ({ id, conversationId, startedAt: 1000, endedAt: 2000, status: "done", steps: [], origin: "worker", ...o }) as unknown as Run;

  async function setup(kv = new MemoryKv()) {
    const store = new AgentStore(kv);
    await store.saveConversation(conv("b1", true));
    await store.saveConversation(conv("c1", false));
    await kv.set(K.botHistory("b1"), [ver(900, SECRET, 2), ver(500, "OLD", 1)]);
    return { kv, store };
  }
  const stampOf = async (kv: KvStore, runId: string) => (await kv.get<RunStamp>(runStampKey(runId))) as RunStamp;
  const rows = async (kv: KvStore) => ((await kv.get<Ring>(RING_KEY)) as Ring).rows;

  it("gives a bot run's stamp and ring row its version, with no instruction text", async () => {
    const { kv, store } = await setup();
    expect(await stampRun(store, kv, runOf("r1", "b1"))).toBe("stamped");
    const stamp = await stampOf(kv, "r1");
    expect(stamp.botVersionAt).toBe(900);
    expect(stamp.instrHash).toBe(instrHashOf(SECRET));
    expect((await rows(kv))[0]?.ver).toBe(`900|${instrHashOf(SECRET)}`);
    expect(JSON.stringify(stamp)).not.toContain(SECRET);
    expect(JSON.stringify(await rows(kv))).not.toContain(SECRET);
  });

  it("gives a chat run neither field", async () => {
    const { kv, store } = await setup();
    await stampRun(store, kv, runOf("r2", "c1"));
    const stamp = await stampOf(kv, "r2");
    expect(stamp).not.toHaveProperty("botVersionAt");
    expect(stamp).not.toHaveProperty("instrHash");
    expect((await rows(kv))[0]).not.toHaveProperty("ver");
  });

  it("stamps without a version when the history cannot be read", async () => {
    const { kv, store } = await setup();
    class HistoryFails extends MemoryKv {
      override async get<T>(key: string): Promise<T | undefined> {
        if (key === K.botHistory("b1")) throw new Error("boom");
        return super.get<T>(key);
      }
    }
    const failing = new HistoryFails();
    failing.data = kv.data;
    expect(await stampRun(store, failing, runOf("r3", "b1"))).toBe("stamped");
    expect(await stampOf(kv, "r3")).not.toHaveProperty("instrHash");
  });

  it("stamping twice leaves the same stamp and one ring row", async () => {
    const { kv, store } = await setup();
    await stampRun(store, kv, runOf("r4", "b1"));
    const first = await stampOf(kv, "r4");
    await stampRun(store, kv, runOf("r4", "b1"));
    expect(await stampOf(kv, "r4")).toEqual(first);
    expect((await rows(kv)).filter((r) => r.runId === "r4")).toHaveLength(1);
  });

  it("stamps the cost with whether it was estimated", async () => {
    const { kv, store } = await setup();
    await stampRun(store, kv, runOf("r5", "b1", { cost: { usd: 0.012, unpriced: true } } as Partial<Run>));
    await stampRun(store, kv, runOf("r6", "b1", { cost: { usd: 0.012, unpriced: false } } as Partial<Run>));
    expect(await stampOf(kv, "r5")).toMatchObject({ costUsd: 0.012, costEstimated: true });
    expect(await stampOf(kv, "r6")).toMatchObject({ costUsd: 0.012, costEstimated: false });
  });
});
