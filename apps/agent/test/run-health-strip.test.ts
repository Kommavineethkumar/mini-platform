// @vitest-environment node
// The strip says what each of a bot's newest versions did. It is descriptive: it never says which was better.
import { describe, expect, it } from "vitest";
import type { BotVersion } from "../src/core/bot-history";
import type { RunStamp } from "../src/core/run-health";
import { runStampKey } from "../src/core/run-health-records";
import { readStamps, versionStrip } from "../src/core/run-health-strip";
import { EDITED_DURING_RUN } from "../src/core/run-health-versions";
import { MemoryKv } from "../src/core/store";
import type { KvStore } from "../src/core/types";

const ver = (at: number, n: number): BotVersion => ({ at, n, title: "Bot", settings: {} }) as BotVersion;
/** Newest first, numbered 1..4 and saved at 100, 200, 300 and 400. */
const VERSIONS = [ver(400, 4), ver(300, 3), ver(200, 2), ver(100, 1)];
const stamp = (over: Partial<RunStamp> = {}): RunStamp => ({ runId: "r", status: "done", signals: [], ...over }) as RunStamp;
const bad = { id: "empty_answer", level: "bad" } as RunStamp["signals"][number];
const info = { id: "slow_run", level: "info" } as RunStamp["signals"][number];

describe("readStamps", () => {
  it("returns the stamps that exist and are usable, and leaves out the rest", async () => {
    const kv = new MemoryKv();
    await kv.set(runStampKey("a"), stamp({ runId: "a" }));
    await kv.set(runStampKey("no-status"), { signals: [] });
    await kv.set(runStampKey("no-signals"), { status: "done" });
    const got = await readStamps(kv, ["a", "no-status", "no-signals", "missing"]);
    expect([...got.keys()]).toEqual(["a"]);
  });
  it("reads in one batch where the host has getMany, and one by one where it does not", async () => {
    const base = new MemoryKv();
    await base.set(runStampKey("a"), stamp({ runId: "a" }));
    let batches = 0;
    const batched: KvStore = {
      get: (k) => base.get(k), set: (k, v) => base.set(k, v),
      getMany: async (keys) => { batches++; return Promise.all(keys.map((k) => base.get(k))); },
    };
    expect([...(await readStamps(batched, ["a", "b"])).keys()]).toEqual(["a"]);
    expect(batches).toBe(1);
    const single: KvStore = { get: (k) => base.get(k), set: (k, v) => base.set(k, v) };
    expect([...(await readStamps(single, ["a", "b"])).keys()]).toEqual(["a"]);
  });
  it("returns an empty map and never throws when the store throws", async () => {
    const boom = async (): Promise<never> => { throw new Error("locked"); };
    expect((await readStamps({ get: boom, set: boom }, ["a"])).size).toBe(0);
    expect((await readStamps({ get: boom, set: boom, getMany: boom }, ["a"])).size).toBe(0);
  });
  it("reads a duplicate id once", async () => {
    const base = new MemoryKv();
    const asked: string[] = [];
    const kv: KvStore = { get: async (k) => { asked.push(k); return base.get(k); }, set: (k, v) => base.set(k, v) };
    await readStamps(kv, ["a", "a", "a"]);
    expect(asked).toEqual([runStampKey("a")]);
  });
});

describe("versionStrip", () => {
  it("counts runs and problems and averages the cost for a version", () => {
    const stamps = Array.from({ length: 14 }, (_, i) => stamp({ botVersionAt: 400, costUsd: 0.011, signals: i < 2 ? [bad] : [] }));
    expect(versionStrip(stamps, VERSIONS)).toEqual([{ n: 4, runs: 14, problems: 2, avgUsd: 0.011, estimated: false }]);
  });
  it("puts the newest version first and keeps at most max", () => {
    const stamps = [100, 200, 300, 400].map((at) => stamp({ botVersionAt: at }));
    expect(versionStrip(stamps, VERSIONS).map((r) => r.n)).toEqual([4, 3, 2]);
    expect(versionStrip(stamps, VERSIONS, 1).map((r) => r.n)).toEqual([4]);
  });
  it("does not count an info-only stamp as a problem", () => {
    const [row] = versionStrip([stamp({ botVersionAt: 400, signals: [info] }), stamp({ botVersionAt: 400, signals: [info, bad] })], VERSIONS);
    expect(row?.problems).toBe(1);
  });
  it("averages only the stamps that have a cost, and leaves the average out when none does", () => {
    const [priced] = versionStrip([stamp({ botVersionAt: 400, costUsd: 0.01 }), stamp({ botVersionAt: 400, costUsd: 0.03 }), stamp({ botVersionAt: 400 })], VERSIONS);
    expect(priced?.avgUsd).toBeCloseTo(0.02, 10);
    const [free] = versionStrip([stamp({ botVersionAt: 400 })], VERSIONS);
    expect(free).toEqual({ n: 4, runs: 1, problems: 0, estimated: false });
    expect("avgUsd" in (free ?? {})).toBe(false);
  });
  it("is estimated when a stamp in the average is, and not when only an unpriced stamp says so", () => {
    expect(versionStrip([stamp({ botVersionAt: 400, costUsd: 0.01 }), stamp({ botVersionAt: 400, costUsd: 0.01, costEstimated: true })], VERSIONS)[0]?.estimated).toBe(true);
    expect(versionStrip([stamp({ botVersionAt: 400, costUsd: 0.01, costEstimated: false }), stamp({ botVersionAt: 400, costEstimated: true })], VERSIONS)[0]?.estimated).toBe(false);
  });
  it("leaves out stamps with no version, an edit during the run, or a version no longer kept", () => {
    const stamps = [stamp(), stamp({ botVersionAt: EDITED_DURING_RUN }), stamp({ botVersionAt: 999 }), stamp({ botVersionAt: 300 })];
    expect(versionStrip(stamps, VERSIONS).map((r) => [r.n, r.runs])).toEqual([[3, 1]]);
  });
  it("gives nothing for no stamps", () => {
    expect(versionStrip([], VERSIONS)).toEqual([]);
  });
});
