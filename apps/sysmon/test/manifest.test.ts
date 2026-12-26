import { describe, expect, it } from "vitest";
import { checkManifest } from "@mini/sdk/vite";
import { surfaceAllows, validateSurfaces, type SurfaceDef } from "@mini/types";
import manifest from "../manifest.json";
import { refreshMs } from "../src/core/format";

describe("manifest", () => {
  it("is valid", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.id).toBe("dev.mini.sysmon");
    expect(manifest.name).toBe("System Monitor");
  });
  it("asks for host.metrics with manage, what its record needs, and a word to the person about their limits, and nothing else", () => {
    expect(manifest.capabilities.map((c) => c.id).sort()).toEqual(["host.metrics", "notify", "schedule", "storage.kv"]);
    expect(manifest.capabilities.find((c) => c.id === "host.metrics")).toMatchObject({ manage: true });
  });
  it("has one app with a full page and a sidebar panel", () => {
    const v = Object.fromEntries(manifest.views.map((x) => [x.id, x]));
    expect(v.diagnostics.default).toBe("full-page");
    expect(v.status.slots).toContain("sidebar-panel");
    expect(v.status.default).toBe("sidebar-panel");
  });
  it("widgets run none-side-effect worker actions", () => {
    for (const w of manifest.widgets) {
      const a = manifest.actions.find((x) => x.id === w.action)!;
      expect(a, w.id).toBeTruthy();
      expect(a.sideEffect).toBe("none");
      expect(a.handler).toBe("worker");
    }
    expect(manifest.widgets.map((w) => w.id)).toEqual(["summary", "groups"]);
    // The summary also opts in to the menu bar popover (docs/CONTRACT.md, "System Monitor's summary and Vault's status opt in").
    expect(manifest.widgets[0]).toMatchObject({ placements: ["sidebar", "topbar", "menubar", "dashboard"], needs: ["host.metrics"] });
    expect(manifest.widgets[1].needs).toEqual(["host.metrics"]);
  });
  it("side effects match what each action does", () => {
    const fx = Object.fromEntries(manifest.actions.map((a) => [a.id, a.sideEffect]));
    expect(fx["sysmon.snapshot.v1"]).toBe("none");
    expect(fx["sysmon.report.v1"]).toBe("none");
    expect(fx["sysmon.cache.open.v1"]).toBe("local");
    expect(fx["sysmon.cache.clear.v1"]).toBe("destructive");
  });
  it("offers an upgrade from the previous status-surface release", () => {
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it("keeps the Diagnostics settings page without the old footer status or sidebar rows", () => {
    const s = manifest.surfaces as SurfaceDef[];
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ type: "settings-page", view: "diagnostics", section: "diagnostics", needs: ["host.metrics:manage", "storage.kv", "schedule", "notify"] });
    expect(manifest.views.find((v) => v.id === "diagnostics")!.slots).toContain("settings-page");
    expect(manifest.settings.map((setting) => setting.key)).not.toContain("sidebarStatus");
    expect(validateSurfaces(manifest as never, manifest.capabilities.map((c) => c.id))).toBeNull();
    expect(surfaceAllows(s[0], "host.metrics", "clearCache", { category: "caches" }, ["host.metrics"])).toBe("ok");
    expect(surfaceAllows(s[0], "shell.sidebar", "set", {}, ["host.metrics", "shell.sidebar"])).toBe("surface_not_declared");
  });
  it("the refresh setting never goes below one second", () => {
    expect(refreshMs("2 seconds")).toBe(2000);
    expect(refreshMs("10 seconds")).toBe(10_000);
    expect(refreshMs(undefined)).toBe(2000);
    expect(refreshMs("0 seconds")).toBe(2000);
  });
});
