// @vitest-environment happy-dom
// C-21: the pulse chip and the Needs you widget's "N waiting" count the same things (core/needs.ts).
import { describe, expect, it } from "vitest";
import { runsNeedingYou } from "../src/core/needs";
import { pulseMetrics, readSetup, setupSteps } from "../src/core/setup";
import { waitingCount } from "../src/ui/builtins";

const run = (id: string, status: string) => ({ id, conversationId: "c", title: id, status, startedAt: 1 });
const doc = { items: [] } as never;

describe("Needs you count", () => {
  it("counts runs that are waiting, failed or interrupted, not done or running ones", () => {
    expect(runsNeedingYou([run("a", "waiting"), run("b", "error"), run("c", "interrupted"), run("d", "done"), run("e", "running"), null, { id: 1 }]).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("gives the pulse chip and the widget header the same number", () => {
    const runs = [run("failed", "error"), run("ok", "done")];
    for (const requests of [[], [{ id: "r1", kind: "approval", risk: "low", summary: "x", createdAt: 1 }]]) {
      const pulse = pulseMetrics(doc, { requests: { ok: true, requests: requests as never }, activity: [], at: 1, runs }, 1).find((m) => m.id === "needs")!;
      expect(pulse.value).toBe(waitingCount("needs-you", { ok: true, requests, runs }));
      expect(pulse.value).toBe(requests.length + 1);
    }
  });

  it("keeps the setup step open while a run needs you", () => {
    const flags = readSetup(false, null);
    const step = (runs: unknown[]) => setupSteps({ flags, doc: { v: 1, items: [], customs: {}, edited: false, seeded: [] } as never, fixed: true, requests: { ok: true, requests: [] }, runs }).find((s) => s.id === "requests")!;
    expect(step([run("failed", "error")])).toMatchObject({ done: false, detail: "1 agent run waiting for you." });
    expect(step([run("ok", "done")])).toMatchObject({ done: true });
  });
});
