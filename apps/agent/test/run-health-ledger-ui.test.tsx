// @vitest-environment happy-dom
// Run health stage 3 on the Bot Studio's Run ledger: each row says which version of the bot ran and what it cost, and a
// strip above the rows says what each of the newest versions did. Both come from stamps; neither may break the ledger.
import { describe, expect, it, vi } from "vitest";
import { appendBotRunLedger } from "../src/core/bot-ledger";
import type { RunStamp } from "../src/core/run-health";
import { runStampKey } from "../src/core/run-health-records";
import { studioHarness } from "./studioHarness";

const h = studioHarness();

type Setup = Awaited<ReturnType<typeof h.setup>>;
const AT = { v1: 1_000, v2: 2_000, v3: 3_000 };
const RUN_AT = 10_000_000;

/** Three kept versions of the bot, newest first. */
const seedHistory = (data: Map<string, unknown>, id: string) =>
  data.set(`bot-history:${id}`, [AT.v3, AT.v2, AT.v1].map((at, i) => ({ at, title: "Scout", settings: {}, n: 3 - i })));

const stamp = (id: string, runId: string, over: Partial<RunStamp> = {}): RunStamp => ({
  v: 1, runId, conversationId: id, subject: id, status: "done", startedAt: RUN_AT, steps: 1, toolSteps: 0, toolErrors: 0,
  errorsByTool: {}, attempts: 1, hasFinalText: true, hasChangeSet: false, handoffFailed: false, fallbackUsed: false,
  escalated: false, guardTripped: false, origin: "worker", signals: [], ...over,
});

/** A ledger entry for `runId` (older the larger `age`), and, unless `over` is false, its stamp. */
async function seedRun(s: Setup, runId: string, age: number, over: Partial<RunStamp> | false) {
  const at = RUN_AT - age;
  await appendBotRunLedger(s.c.store.kv, { runId, conversationId: s.scout, at, endedAt: at + 10, durationMs: 10, source: "manual", status: "done", steps: 1, tokens: { inputTokens: 1, outputTokens: 1 }, summary: "Did it." });
  if (over) s.data.set(runStampKey(runId), stamp(s.scout, runId, { startedAt: at, ...over }));
}

const row = (runId: string): HTMLElement => {
  const el = h.root().querySelector<HTMLElement>(`.bsx-ledger-row[data-run="${runId}"]`);
  if (!el) throw new Error(`No ledger row for ${runId}`);
  return el;
};
const strip = () => h.root().querySelector<HTMLElement>('section[aria-label="Runs by version"]');
const stripRows = () => [...(strip()?.querySelectorAll("li") ?? [])].map((li) => li.textContent);
const BAD = [{ id: "run_failed" as const, level: "bad" as const }];

describe("Run ledger rows", () => {
  it("say the version and the cost a run had", async () => {
    const s = await h.setup();
    seedHistory(s.data, s.scout);
    await seedRun(s, "r_v3", 4, { botVersionAt: AT.v3, costUsd: 0.012 });
    await seedRun(s, "r_est", 3, { botVersionAt: AT.v3, costUsd: 0.012, costEstimated: true });
    await seedRun(s, "r_old", 2, { botVersionAt: 500, costUsd: 0.012 });
    await seedRun(s, "r_edit", 1, { botVersionAt: "edited-during-run", costUsd: 0.02 });
    await h.open(s.c, s.scout, "runs");
    expect(row("r_v3").textContent).toContain("v3 · $0.012");
    expect(row("r_est").textContent).toContain("v3 · ~$0.012");
    expect(row("r_old").textContent).toContain("older version · $0.012");
    expect(row("r_edit").textContent).toContain("edited during the run · $0.020");
  });

  it("keeps the ledger open if it is refreshed while a Test Bench preview is being read", async () => {
    const s = await h.setup();
    await seedRun(s, "r_fixture", 1, false);
    await h.open(s.c, s.scout, "runs");
    let release: () => void = () => {};
    const hold = new Promise<undefined>((resolve) => { release = () => resolve(undefined); });
    const get = s.c.store.getRun.bind(s.c.store);
    const read = vi.spyOn(s.c.store, "getRun").mockImplementation(id => id === "r_fixture" ? hold : get(id));
    try {
      await h.click(row("r_fixture").querySelector('button[aria-label^="Load into Test Bench"]'));
      expect(read).toHaveBeenCalledWith("r_fixture");
      await h.click(h.root().querySelector('button[aria-label="Refresh run ledger"]'));
      release();
      await h.settle();
      expect(h.tabs().find(tab => tab.getAttribute("aria-selected") === "true")?.textContent).toContain("Activity");
    } finally { release(); read.mockRestore(); }
  });

  it("say nothing of a version when the run has no stamp or its stamp has none", async () => {
    const s = await h.setup();
    seedHistory(s.data, s.scout);
    await seedRun(s, "r_none", 2, false);
    await seedRun(s, "r_cost", 1, { costUsd: 0.004 });
    await h.open(s.c, s.scout, "runs");
    expect(row("r_none").textContent).not.toMatch(/\bv\d\b|older version|edited during/);
    expect(row("r_cost").textContent).toContain("$0.004");
    expect(row("r_cost").textContent).not.toMatch(/\bv\d\b|older version|edited during/);
  });
});

describe("Run ledger strip", () => {
  it("says what the newest version did, with its note, in a named region", async () => {
    const s = await h.setup();
    seedHistory(s.data, s.scout);
    for (let i = 0; i < 14; i++) await seedRun(s, `r${i}`, 100 - i, { botVersionAt: AT.v3, costUsd: 0.011, ...(i < 2 ? { signals: BAD } : {}) });
    await h.open(s.c, s.scout, "runs");
    expect(strip()).not.toBeNull();
    expect(stripRows()).toEqual(["v3: 14 runs · 2 problems · $0.011 avg"]);
    expect(strip()?.textContent).toContain("Not a test, just what happened.");
  });

  it("shows two rows, newest version first, when two versions have runs", async () => {
    const s = await h.setup();
    seedHistory(s.data, s.scout);
    await seedRun(s, "a", 3, { botVersionAt: AT.v1 });
    await seedRun(s, "b", 2, { botVersionAt: AT.v3 });
    await seedRun(s, "c", 1, { botVersionAt: AT.v3 });
    await h.open(s.c, s.scout, "runs");
    expect(stripRows()).toEqual(["v3: 2 runs · no problems", "v1: 1 run · no problems"]);
  });

  it("is absent, with its note, when no run has a stamp", async () => {
    const s = await h.setup();
    seedHistory(s.data, s.scout);
    await seedRun(s, "plain", 1, false);
    await h.open(s.c, s.scout, "runs");
    expect(row("plain")).toBeTruthy();
    expect(strip()).toBeNull();
    expect(h.root().textContent).not.toContain("Not a test, just what happened.");
  });

  it("counts every stamped run in the ledger's 200 entries, not only the 50 shown", async () => {
    const s = await h.setup();
    seedHistory(s.data, s.scout);
    for (let i = 0; i < 60; i++) await seedRun(s, `m${i}`, 1_000 - i, { botVersionAt: AT.v3 });
    await h.open(s.c, s.scout, "runs");
    expect(h.root().querySelectorAll(".bsx-ledger-row")).toHaveLength(50);
    expect(stripRows()).toEqual(["v3: 60 runs · no problems"]);
  });
});

describe("Run ledger when a read fails", () => {
  const failing = (prefix: string) => {
    let broken = false;
    const host = { kvGet: (key: string, stored: unknown) => { if (broken && key.startsWith(prefix)) throw new Error("the store is unreachable"); return stored; } };
    return { host, breakNow: () => { broken = true; } };
  };

  it("still draws the rows, without version text, when the history cannot be read", async () => {
    const f = failing("bot-history:");
    const s = await h.setup(f.host);
    seedHistory(s.data, s.scout);
    await seedRun(s, "r1", 1, { botVersionAt: AT.v3, costUsd: 0.012 });
    f.breakNow();
    await h.open(s.c, s.scout, "runs");
    expect(row("r1").textContent).toContain("$0.012");
    expect(row("r1").textContent).not.toMatch(/\bv\d\b/);
    expect(strip()).toBeNull();
  });

  it("still draws the rows, without a strip, when the stamps cannot be read", async () => {
    const f = failing("runstamp:");
    const s = await h.setup(f.host);
    seedHistory(s.data, s.scout);
    await seedRun(s, "r1", 1, { botVersionAt: AT.v3, costUsd: 0.012 });
    f.breakNow();
    await h.open(s.c, s.scout, "runs");
    expect(row("r1")).toBeTruthy();
    expect(row("r1").textContent).not.toContain("$0.012");
    expect(strip()).toBeNull();
  });
});

describe("Run ledger with the Run health switch", () => {
  const watching = () => {
    const reads: string[] = [];
    return { reads, host: { kvGet: (key: string, stored: unknown) => { reads.push(key); return stored; } } };
  };

  it("draws no strip and reads no stamp while the switch is off", async () => {
    const w = watching();
    const s = await h.setup(w.host);
    seedHistory(s.data, s.scout);
    await seedRun(s, "r1", 1, { botVersionAt: AT.v3, costUsd: 0.012 });
    vi.spyOn(s.c, "healthOn").mockReturnValue(false);
    await h.open(s.c, s.scout, "runs");
    expect(row("r1")).toBeTruthy();
    expect(strip()).toBeNull();
    expect(w.reads.filter((k) => k.startsWith("runstamp:"))).toEqual([]);
  });

  it("draws the strip as before while the switch is on, and when the controller cannot say", async () => {
    for (const healthOn of [() => true, undefined]) {
      const s = await h.setup();
      seedHistory(s.data, s.scout);
      await seedRun(s, "r1", 1, { botVersionAt: AT.v3, costUsd: 0.012 });
      (s.c as unknown as { healthOn?: () => boolean }).healthOn = healthOn;
      await h.open(s.c, s.scout, "runs");
      expect(stripRows()).toEqual(["v3: 1 run · no problems · $0.012 avg"]);
    }
  });

  it("does not crash on a stamp whose signals hold null", async () => {
    const s = await h.setup();
    seedHistory(s.data, s.scout);
    await seedRun(s, "r1", 1, { botVersionAt: AT.v3, signals: [null] as never });
    await h.open(s.c, s.scout, "runs");
    expect(row("r1")).toBeTruthy();
    expect(strip()).toBeTruthy();
  });
});
