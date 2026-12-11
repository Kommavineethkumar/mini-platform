// @vitest-environment happy-dom
// PTL-17: the strip above the shared compute pools.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { computeSummary, normJob, normPools } from "./compute";
import { ComputeStrip } from "./sections/Compute";

const pools = normPools({
  owned: [{ id: "p1", name: "Ours", runners: [{ id: "r1", status: "ready", online: true }, { id: "r2", status: "drained", online: true }, { id: "r3", status: "ready", online: false }] }],
  granted: [{ id: "p2", name: "Theirs", owner: "Riverbend", runners: [{ name: "a", status: "ready", online: true }, { name: "b", status: "draining", online: true }] }],
});
const jobs = ["queued", "queued", "leased", "done", "cancelled"].map((state, i) => normJob({ id: `j${i}`, poolId: "p2", state }));

describe("computeSummary", () => {
  it("counts runners online across owned and granted pools, not drained or offline ones", () => {
    expect(computeSummary(pools, jobs)).toEqual({ runners: 5, runnersOnline: 3, running: 1, queued: 2 });
  });
  it("is all zero with no pools and no jobs", () => {
    expect(computeSummary(normPools({}), [])).toEqual({ runners: 0, runnersOnline: 0, running: 0, queued: 0 });
  });
});

describe("ComputeStrip", () => {
  const root = document.createElement("div");
  afterEach(() => { render(null, root); });
  it("shows runners, jobs and the team", async () => {
    await act(async () => { render(h(ComputeStrip, { summary: computeSummary(pools, jobs), jobsKnown: true, team: "Halcyon Works" }), root); });
    const t = root.textContent ?? "";
    expect(t).toContain("3 / 5runners online");
    expect(t).toContain("1jobs running");
    expect(t).toContain("2jobs queued");
    expect(t).toContain("Halcyon Worksyour team");
  });
  it("does not claim zero jobs before the jobs are read", async () => {
    await act(async () => { render(h(ComputeStrip, { summary: computeSummary(pools, []), jobsKnown: false, team: "Halcyon Works" }), root); });
    expect(root.textContent).toContain("…jobs running");
    expect(root.textContent).toContain("…jobs queued");
  });
});
