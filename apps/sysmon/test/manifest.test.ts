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
  it("asks for host.metrics with manage, and the sidebar, and nothing else", () => {
    expect(manifest.capabilities.map((c) => c.id).sort()).toEqual(["host.metrics", "shell.sidebar"]);
    expect(manifest.capabilities.find((c) => c.id === "host.metrics")).toMatchObject({ manage: true });
  });
  it("has one app with a full page and a sidebar panel", () => {
    const v = Object.fromEntries(manifest.views.map((x) => [x.id, x]));
    expect(v.diagnostics!.default).toBe("full-page");
    expect(v.status!.slots).toContain("sidebar-panel");
    expect(v.status!.default).toBe("sidebar-panel");
  });
  it("widgets run none-side-effect worker actions", () => {
    for (const w of manifest.widgets) {
      const a = manifest.actions.find((x) => x.id === w.action)!;
      expect(a, w.id).toBeTruthy();
      expect(a.sideEffect).toBe("none");
      expect(a.handler).toBe("worker");
    }
    expect(manifest.widgets.map((w) => w.id)).toEqual(["summary", "groups"]);
  });
  it("side effects match what each action does", () => {
    const fx = Object.fromEntries(manifest.actions.map((a) => [a.id, a.sideEffect]));
    expect(fx["sysmon.snapshot.v1"]).toBe("none");
    expect(fx["sysmon.report.v1"]).toBe("none");
    expect(fx["sysmon.cache.open.v1"]).toBe("local");
    expect(fx["sysmon.cache.clear.v1"]).toBe("destructive");
  });
  it("is 1.1.0: the version that moved the status and the Diagnostics page to surfaces", () => {
    expect(manifest.version).toBe("1.1.0");
  });
  it("has a status surface in the sidebar footer and a Diagnostics page in Settings, each using only what it needs", () => {
    const s = Object.fromEntries((manifest.surfaces as SurfaceDef[]).map((x) => [x.id, x]));
    expect(s.status).toMatchObject({ type: "status", action: "sysmon.status.v1", placement: ["sidebar-footer"], defaultOn: true, privacy: "public", needs: ["host.metrics"] });
    expect(s.diagnostics).toMatchObject({ type: "settings-page", view: "diagnostics", section: "diagnostics", needs: ["host.metrics:manage"] });
    expect(manifest.views.find((v) => v.id === "diagnostics")!.slots).toContain("settings-page");
    const a = manifest.actions.find((x) => x.id === s.status!.action)!;
    expect([a.sideEffect, a.handler]).toEqual(["none", "worker"]);
    const ids = manifest.capabilities.map((c) => c.id);
    expect(validateSurfaces(manifest as never, ids.concat("host.metrics", "shell.sidebar", "system.read"))).toBeNull();
  });
  it("narrows each surface: the status line cannot clear caches, the page can, and neither reaches the sidebar or the computer", () => {
    const [st, pg] = [(manifest.surfaces as SurfaceDef[])[0]!, (manifest.surfaces as SurfaceDef[])[1]!];
    const caps = ["host.metrics", "shell.sidebar", "system.read"];
    expect(surfaceAllows(st, "host.metrics", "snapshot", {}, caps)).toBe("ok");
    expect(surfaceAllows(st, "host.metrics", "clearCache", { category: "caches" }, caps)).toBe("surface_manage_not_declared");
    expect(surfaceAllows(pg, "host.metrics", "clearCache", { category: "caches" }, caps)).toBe("ok");
    expect(surfaceAllows(pg, "host.metrics", "snapshot", {}, caps)).toBe("ok");
    for (const x of [st, pg]) {
      expect(surfaceAllows(x, "shell.sidebar", "set", {}, caps)).toBe("surface_not_declared");
      expect(surfaceAllows(x, "system.read", "read", { fields: ["procs"] }, caps)).toBe("surface_not_declared");
    }
  });
  it("the refresh setting never goes below one second", () => {
    expect(refreshMs("2 seconds")).toBe(2000);
    expect(refreshMs("10 seconds")).toBe(10_000);
    expect(refreshMs(undefined)).toBe(2000);
    expect(refreshMs("0 seconds")).toBe(2000);
  });
});
