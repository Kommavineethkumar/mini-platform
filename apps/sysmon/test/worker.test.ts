import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { snapshot } from "./fixtures";

function ctx(over: Record<string, (args: any) => unknown> = {}) {
  const calls: { capability: string; op: string; args: any }[] = [];
  const c = {
    actor: { kind: "app", appId: "dev.mini.sysmon" }, context: {}, settings: {}, app: { version: "9.8.7" }, log: () => {},
    async invoke() { throw new Error("unused"); },
    async cap(capability: string, op: string, args: any) {
      calls.push({ capability, op, args });
      if (over[op]) return over[op](args);
      if (op === "snapshot") return snapshot();
      if (op === "history") return { intervalMs: 2000, capacity: 150, samples: [{ t: 1, cpu: 1, rssBytes: 1, g: {} }, { t: 2, cpu: 2, rssBytes: 1, g: {} }] };
      return {};
    },
  } as unknown as WorkerCtx;
  return { c, calls };
}
const run = (id: string, c: WorkerCtx, input: unknown = {}) => (worker as any)[id](input, c);

describe("worker actions", () => {
  it("has a handler for every action in the manifest, and no others", () => {
    expect(Object.keys(worker).sort()).toEqual(manifest.actions.map((a) => a.id).sort());
  });
  it("snapshot answers in words an agent can use, for Mini only", async () => {
    const { c, calls } = ctx();
    const r = await run("sysmon.snapshot.v1", c);
    expect(r).toMatchObject({ cpuPercent: 12.4, memoryBytes: 640 * 1024 * 1024, processes: 7 });
    expect(r.groups.map((g: any) => g.name)).toEqual(["Mini", "Web pages", "Chromium engine", "Terminals"]);
    expect(r.note).toMatch(/percent of one core/);
    expect(calls.every((x) => x.capability === "host.metrics")).toBe(true);
  });
  it("report waits for a fresh reading and holds no personal data", async () => {
    const { c, calls } = ctx();
    const r = await run("sysmon.report.v1", c);
    expect(calls[0].args).toEqual({ wait: true });
    expect(r.report).toContain("System Monitor 9.8.7");
    expect(r.report).not.toMatch(/https?:|@|\/Users\//);
  });
  it("opens and clears only the caches category", async () => {
    const { c, calls } = ctx({ clearCache: () => ({ freedBytes: 5, folders: 1, skippedRunning: [] }) });
    expect(await run("sysmon.cache.open.v1", c)).toEqual({ opened: true });
    expect(await run("sysmon.cache.clear.v1", c)).toEqual({ freedBytes: 5, folders: 1, skippedRunning: [] });
    expect(calls.map((x) => [x.op, x.args])).toEqual([["reveal", { category: "caches" }], ["clearCache", { category: "caches" }]]);
    await run("sysmon.cache.clear.v1", c, { kinds: ["pages"] });
    expect(calls.at(-1)?.args).toEqual({ category: "caches", kinds: ["pages"] });
  });
  it("both widgets return valid WidgetData", async () => {
    const { c, calls } = ctx();
    expect(checkWidgetData(await run("sysmon.widget.summary.v1", c))).toBeNull();
    expect(calls.map(({ capability, op }) => [capability, op])).toEqual([["host.metrics", "snapshot"], ["host.metrics", "history"]]);
    expect(checkWidgetData(await run("sysmon.widget.groups.v1", c))).toBeNull();
  });
  it("lets a refusal from the host through", async () => {
    const { c } = ctx({ snapshot: () => { throw Object.assign(new Error("not granted"), { code: "capability_not_granted" }); } });
    await expect(run("sysmon.snapshot.v1", c)).rejects.toThrow("not granted");
    await expect(run("sysmon.widget.summary.v1", c)).rejects.toThrow("not granted");
    const historyDenied = ctx({ history: () => { throw new Error("history denied"); } });
    await expect(run("sysmon.widget.summary.v1", historyDenied.c)).rejects.toThrow("history denied");
  });
});
