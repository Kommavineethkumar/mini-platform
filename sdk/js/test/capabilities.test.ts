import { describe, expect, it } from "vitest";
import { readyMini } from "./harness";

describe("host capability availability", () => {
  it("reports platform support without conflating it with app grants", async () => {
    const { mini, calls } = await readyMini(() => ({ json: {
      capabilityAvailability: {
        "host.webview": { available: false, reason: "headless" },
        "host.process": { available: false, reason: "desktop_only" },
      },
    } }));

    expect(await mini.capabilities()).toEqual({
      "host.webview": { available: false, reason: "headless" },
      "host.process": { available: false, reason: "desktop_only" },
    });
    expect(await mini.hasCapability("host.webview")).toBe(false);
    expect(await mini.hasCapability("host.pty")).toBe(false);
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", "http://127.0.0.1:7410/api/v1/status"],
      ["GET", "http://127.0.0.1:7410/api/v1/status"],
      ["GET", "http://127.0.0.1:7410/api/v1/status"],
    ]);
  });
});
