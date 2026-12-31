import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { checkMini } from "../src/core/check";
import { snapshot } from "./fixtures";

const base = snapshot();
describe("sysmon.check.v1", () => {
  it("is fine within the usual limits, and says what Mini takes", () => {
    expect(checkMini(base)).toEqual({ ok: true, over: [], count: 0, notChecked: [], text: "Mini uses 2.29 GB of disk space and 640 MB of memory (4% of this computer's). That is within your limits." });
  });
  it("counts each limit Mini is over", () => {
    const r = checkMini(base, { diskGb: 2, memoryPercent: 3, cachesGb: 0.1 });
    expect(r).toMatchObject({ ok: false, count: 3 });
    expect(r.over.map((o) => o.what)).toEqual(["disk", "caches", "memory"]);
    expect(r.text).toBe("Mini uses 2.29 GB of disk space, over your limit of 2 GB.\nCaches take 380 MB, over your limit of 0.1 GB. Mini can make them again: clear them in System Monitor.\nMini uses 640 MB of memory (4% of this computer's), over your limit of 3%.");
  });
  it("says just over where the figure reads the same as the limit", () => {
    const r = checkMini({ ...base, disk: { ...base.disk, totalBytes: 2.001 * 1024 ** 3 }, totals: { ...base.totals, rssBytes: base.host.totalMemoryBytes * 0.0503 } }, { diskGb: 2, memoryPercent: 5 });
    expect(r.over.map((o) => o.text)).toEqual(["Mini uses 2 GB of disk space, just over your limit of 2 GB.", expect.stringMatching(/\(5% of this computer's\), just over your limit of 5%\.$/)]);
  });
  it("never counts what was not measured, and never calls it fine", () => {
    const r = checkMini({ ...base, disk: { ...base.disk, scannedAt: null, totalBytes: 0 }, host: { ...base.host, totalMemoryBytes: 0 } });
    expect(r).toEqual({ ok: false, over: [], count: 0, notChecked: ["disk", "caches", "memory"], text: "Mini's disk use, the caches and Mini's memory use could not be checked here." });
    const asked = checkMini(base, { diskFreeGb: 20, memoryFreePercent: 10, batteryPercent: 20 });
    expect(asked).toMatchObject({ ok: true, count: 0, notChecked: ["diskFree", "memoryFree", "battery"] });
    expect(asked.text).toMatch(/\nFree disk space, free memory and the battery could not be checked here\.$/);
  });
  it("refuses a limit that is no number", () => {
    for (const diskGb of [0, -1, Number.NaN, "20" as never]) expect(() => checkMini(base, { diskGb })).toThrow("diskGb must be a number above 0");
  });
  it("only reads: one fresh snapshot, declared as reading", async () => {
    const calls: unknown[] = [];
    const c = { cap: async (...a: unknown[]) => { calls.push(a); return base; } } as unknown as WorkerCtx;
    expect((await worker["sysmon.check.v1"](undefined, c)).ok).toBe(true);
    expect(calls).toEqual([["host.metrics", "snapshot", { wait: true }]]);
    expect(manifest.actions.find((a) => a.id === "sysmon.check.v1")?.sideEffect).toBe("none");
  });
});
