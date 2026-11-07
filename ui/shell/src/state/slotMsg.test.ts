import { describe, expect, it } from "vitest";
import { renewIn, slotFor, slotUpdate, TOKEN_RENEW_MS } from "./slotMsg";

describe("slot messages", () => {
  it("an override wins over the layout slot", () => {
    expect(slotFor("pane")).toBe("pane");
    expect(slotFor("pane", "window")).toBe("window");
    expect(slotFor("sidebar-panel", undefined)).toBe("sidebar-panel");
  });
  it("sends a slot only when the app was told something else", () => {
    expect(slotUpdate("pane", "pane")).toBeNull();
    expect(slotUpdate("pane", "sidebar-panel")).toBe("sidebar-panel");
    expect(slotUpdate("sidebar-panel", "dock")).toBe("dock");
  });
});

describe("token renewal", () => {
  const now = 1_000_000;
  it("renews an hour before a 24 h token expires", () => {
    expect(renewIn(now + 24 * 3600_000, now)).toBe(TOKEN_RENEW_MS);
    expect(renewIn(now + 2 * 3600_000, now)).toBe(3600_000);
  });
  it("falls back to 23 h without an expiry and never spins", () => {
    expect(renewIn(undefined, now)).toBe(TOKEN_RENEW_MS);
    expect(renewIn(Number.NaN, now)).toBe(TOKEN_RENEW_MS);
    expect(renewIn(now + 1000, now)).toBe(60_000);
    expect(renewIn(now - 5000, now)).toBe(60_000);
  });
});
