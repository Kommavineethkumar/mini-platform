import { describe, expect, it, vi } from "vitest";
import type { AppSurfaces, SurfaceInfo } from "@mini/types";
import { applyChange, createTicker, menuRows, pageValue, parsePageValue, pickerRows, readStatus, replacement, settingsPages, statusAt } from "./surfacesModel";

const info = (o: Partial<SurfaceInfo> & { id: string; type: SurfaceInfo["type"] }): SurfaceInfo => ({ title: o.id, privacy: "public", refreshSec: 5, placements: [], placement: null, on: true, defaultOn: true, placed: true, needs: [], ...o });
const app = (appId: string, surfaces: SurfaceInfo[]): AppSurfaces => ({ appId, name: appId, surfaces });
const sysmon = app("dev.mini.sysmon", [
  info({ id: "status", type: "status", placements: ["sidebar-footer", "topbar"], placement: "sidebar-footer" }),
  info({ id: "page", type: "settings-page", view: "diagnostics", section: "diagnostics" }),
  info({ id: "tile", type: "widget", placed: false }),
]);
const other = app("dev.x.notes", [info({ id: "pg", type: "settings-page", view: "settings", on: true }), info({ id: "st", type: "status", on: false, placement: "sidebar-footer", placements: ["sidebar-footer"] })]);

describe("which surfaces the shell draws", () => {
  it("draws the status lines that are on, at their placement", () => {
    expect(statusAt([sysmon, other], "sidebar-footer").map((p) => `${p.appId}/${p.surface.id}`)).toEqual(["dev.mini.sysmon/status"]);
    expect(statusAt([sysmon], "topbar")).toEqual([]);
  });
  it("lists settings pages that do not replace a core section, and finds the one that does", () => {
    expect(settingsPages([sysmon, other]).map((p) => p.surface.id)).toEqual(["pg"]);
    expect(replacement([sysmon, other], "diagnostics")?.appId).toBe("dev.mini.sysmon");
    expect(replacement([sysmon, other], "privacy")).toBeUndefined();
  });
  it("a switched-off page is neither listed nor in place of the section", () => {
    const off = app("dev.mini.sysmon", sysmon.surfaces.map((s) => (s.id === "page" ? { ...s, on: false } : s)));
    expect(replacement([off], "diagnostics")).toBeUndefined();
    expect(settingsPages([off])).toEqual([]);
  });
  it("round-trips the Settings address of a page", () => {
    const v = pageValue({ appId: "dev.x.notes", surface: { id: "pg" } });
    expect(v).toBe("page:dev.x.notes/pg");
    expect(parsePageValue(v)).toEqual({ appId: "dev.x.notes", surface: "pg" });
    for (const bad of ["general", "page:", "page:a", "page:/b", "page:a/", 3, undefined]) expect(parsePageValue(bad)).toBeNull();
  });
});

describe("the picker", () => {
  it("shows only what the shell draws, with where each one is", () => {
    const rows = pickerRows(sysmon);
    expect(rows.map((r) => r.id)).toEqual(["status", "page"]);
    expect(rows[0]).toMatchObject({ on: true, where: "Sidebar footer", placements: ["sidebar-footer", "topbar"] });
    expect(rows[1].where).toBe("Settings, in diagnostics");
    expect(pickerRows(undefined)).toEqual([]);
  });
  it("says Off for a surface that is off and lists menu entries with their state", () => {
    const rows = pickerRows(other);
    expect(rows.find((r) => r.id === "st")?.where).toBe("Off");
    expect(menuRows(other)).toEqual([{ id: "pg", label: "pg", on: true }, { id: "st", label: "st", on: false }]);
  });
  it("applies the host's answer to one surface only", () => {
    const next = applyChange([sysmon, other], "dev.mini.sysmon", { ...sysmon.surfaces[0], on: false });
    expect(statusAt(next, "sidebar-footer")).toEqual([]);
    expect(next[1]).toBe(other);
  });
});

describe("reading a status answer", () => {
  it("keeps what can be drawn and drops the rest", () => {
    expect(readStatus({ text: "CPU 12%", icon: "cpu", progress: 0.4, tint: "ok", menu: [{ id: "a", label: "Open", view: "v" }, { id: 1 }] })).toEqual({ text: "CPU 12%", icon: "cpu", tooltip: undefined, progress: 0.4, tint: "ok", menu: [{ id: "a", label: "Open", view: "v" }] });
    expect(readStatus({ text: "x".repeat(40) })?.text).toHaveLength(24);
    expect(readStatus({ text: "x", progress: 3, tint: "pink", icon: "Bad Icon" })).toMatchObject({ progress: undefined, tint: undefined, icon: undefined });
    for (const bad of [null, [], "x", {}, { text: "" }, { text: 3 }]) expect(readStatus(bad)).toBeNull();
  });
});

describe("the ticker that looks at a status surface", () => {
  const rig = (active = () => true) => {
    const timers = new Map<number, { fn: () => void; ms: number }>();
    let id = 0;
    const look = vi.fn(async () => {});
    const deps = { setTimer: (fn: () => void, ms: number) => { timers.set(++id, { fn, ms }); return id; }, clearTimer: (t: unknown) => { timers.delete(t as number); }, active };
    const flush = () => new Promise((r) => setTimeout(r, 0));
    return { timers, look, deps, flush, fire: () => { const [k, t] = [...timers][0]; timers.delete(k); t.fn(); } };
  };
  it("looks at once, then every refresh interval, one look at a time", async () => {
    const r = rig();
    const t = createTicker(r.look, 5, r.deps);
    t.start();
    expect(r.look).toHaveBeenCalledTimes(1);
    await r.flush();
    expect([...r.timers.values()].map((x) => x.ms)).toEqual([5000]);
    r.fire(); await r.flush();
    expect(r.look).toHaveBeenCalledTimes(2);
  });
  it("stop() leaves no timer and no further look, even from a look still in flight", async () => {
    const r = rig();
    let done!: () => void;
    r.look.mockImplementationOnce(() => new Promise<void>((res) => { done = res; }));
    const t = createTicker(r.look, 5, r.deps);
    t.start(); t.stop(); done(); await r.flush();
    expect(r.timers.size).toBe(0);
    expect(t.running).toBe(false);
    t.resume();
    expect(r.look).toHaveBeenCalledTimes(1);
  });
  it("does not look while hidden or locked, and looks again on resume", async () => {
    let on = false;
    const r = rig(() => on);
    const t = createTicker(r.look, 2, r.deps);
    t.start();
    expect(r.look).not.toHaveBeenCalled();
    expect(r.timers.size).toBe(0);
    on = true; t.resume(); await r.flush();
    expect(r.look).toHaveBeenCalledTimes(1);
    expect([...r.timers.values()].map((x) => x.ms)).toEqual([2000]);
  });
  it("keeps going after a failed look and clamps a silly interval", async () => {
    const r = rig();
    r.look.mockRejectedValueOnce(new Error("boom"));
    const t = createTicker(r.look, 0.1, r.deps);
    t.start(); await r.flush();
    expect([...r.timers.values()].map((x) => x.ms)).toEqual([2000]);
  });
});
