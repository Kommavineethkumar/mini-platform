import { describe, expect, it } from "vitest";
import { loadStatus } from "../src/core/status";
import { snapshot } from "./fixtures";

describe("status pill", () => {
  it("says Running smoothly at rest and Busy, with the reason, under load", () => {
    const s = snapshot({ t: 1 });
    expect(loadStatus(s)).toMatchObject({ busy: false, label: "Running smoothly" });
    const lag = loadStatus({ ...s, health: { ...s.health, eventLoopLagMs: 250 } });
    expect(lag).toMatchObject({ busy: true, label: "Busy", why: "Mini is slow to respond." });
    const both = loadStatus({ ...s, totals: { ...s.totals, cpu: 140 }, health: { ...s.health, eventLoopLagMs: 250 } });
    expect(both.why).toBe("The processor is working hard, and Mini is slow to respond.");
  });
});
