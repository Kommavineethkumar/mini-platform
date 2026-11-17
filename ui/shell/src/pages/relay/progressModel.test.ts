import { describe, expect, it } from "vitest";
import { deriveRelayProgress } from "./progressModel";

describe("deriveRelayProgress", () => {
  const cfg = { mode: "quick" as const, tunnelProtocol: "http2" as const, publicHostname: "" };
  const caps = { cloudflaredAvailable: true };

  it("stays hidden when stopped", () => {
    const p = deriveRelayProgress({ state: "stopped", url: null, error: null, logs: [], tokenConfigured: false, keepAwakeActive: false, keepAwakeError: null }, cfg, caps);
    expect(p.visible).toBe(false);
    expect(p.percent).toBe(0);
  });

  it("advances checkpoints from starting logs to running", () => {
    const s1 = deriveRelayProgress({ state: "starting", url: null, error: null, logs: ["INF Starting tunnel"], tokenConfigured: false, keepAwakeActive: false, keepAwakeError: null }, cfg, caps);
    expect(s1.visible).toBe(true);
    expect(s1.steps[0].state).toBe("done");
    expect(s1.steps[1].state).toBe("active");

    const s2 = deriveRelayProgress({ state: "starting", url: null, error: null, logs: ["INF Registered tunnel connection connIndex=0"], tokenConfigured: false, keepAwakeActive: false, keepAwakeError: null }, cfg, caps);
    expect(s2.steps[1].state).toBe("done");
    expect(s2.steps[2].state).toBe("active");

    const s3 = deriveRelayProgress({ state: "running", url: "https://x.trycloudflare.com", error: null, logs: [], tokenConfigured: false, keepAwakeActive: false, keepAwakeError: null }, cfg, caps);
    expect(s3.percent).toBe(100);
    expect(s3.steps.every((st) => st.state === "done")).toBe(true);
  });
});
