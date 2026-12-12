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

describe("desktop session capabilities", () => {
  it("reads live facts with the app token and preserves pending and headless states", async () => {
    const report = {
      display: "wayland", globalShortcuts: null, notifications: "denied", tray: true, screenCapture: false,
      browser: { engine: "webKitGtk", fullPageCapture: true, jpegCapture: true, siteBlocking: true, projectStores: true, clearProjectStore: false },
    } satisfies import("@mini/types").DesktopCapabilities;
    const replies = [null, report, { ...report, globalShortcuts: false }];
    const { mini, calls } = await readyMini(() => ({ json: replies.shift() }));
    expect(await mini.desktopCapabilities()).toBeNull();
    expect(await mini.desktopCapabilities()).toEqual(report);
    expect((await mini.desktopCapabilities())?.globalShortcuts).toBe(false);
    expect(calls).toHaveLength(3);
    for (const c of calls) {
      expect(c.method).toBe("GET");
      expect(c.url).toBe("http://127.0.0.1:7410/api/v1/desktop/capabilities");
      expect(c.headers.Authorization).toBe("Bearer tok_0123456789abcdef");
    }
  });

  it("does not turn authorization failures into a headless result", async () => {
    const { mini } = await readyMini(() => ({ status: 401, json: { error: { code: "unauthenticated", message: "Expired" } } }));
    await expect(mini.desktopCapabilities()).rejects.toMatchObject({ code: "unauthenticated" });
  });
});
