import { describe, expect, it, vi } from "vitest";
import { mapVoiceIslandSettings, planMigration, runMigration, stepsFor, type CatalogLite, type InstalledLite, type MigrationEnv, type MigrationStep } from "./islandMigration";

const app = (id: string, views: string[], o: Partial<InstalledLite> = {}): InstalledLite => ({ id, version: "1.0.0", enabled: true, views, scope: { kind: "user" }, ...o });
const old = app("dev.mini.voice-island", ["main", "bar"]);
const cat = (...ids: string[]): CatalogLite[] => ids.map((packageId) => ({ packageId, version: "2.0.0", source: "local" }));

describe("planning the switch", () => {
  it("does nothing without Voice Island", () => {
    expect(planMigration([app("dev.mini.voice", ["main"])], cat("dev.mini.island"))).toMatchObject({ kind: "none" });
  });
  it("retires it quietly when Island and the new Voice are both there", () => {
    expect(planMigration([old, app("dev.mini.island", ["bar"]), app("dev.mini.voice", ["main", "session"])], [])).toEqual({ kind: "retire" });
  });
  it("offers to install what is missing, and to update the old Voice (no `session` view yet) in its own scope", () => {
    const p = planMigration([old, app("dev.mini.voice", ["main"], { scope: { kind: "org", id: "o1" } })], cat("dev.mini.voice", "dev.mini.island"));
    expect(p).toMatchObject({ kind: "offer" });
    if (p.kind !== "offer") return;
    expect(p.install.map((s) => [s.packageId, s.update, s.scope.kind])).toEqual([["dev.mini.voice", true, "org"], ["dev.mini.island", false, "user"]]);
  });
  it("leaves it alone when the catalog lacks a package or the person turned the new app off", () => {
    expect(planMigration([old], cat("dev.mini.island"))).toMatchObject({ kind: "none" });
    expect(planMigration([old, app("dev.mini.island", ["bar"], { enabled: false }), app("dev.mini.voice", ["main", "session"])], cat("dev.mini.island"))).toMatchObject({ kind: "none", reason: expect.stringContaining("turned off") });
  });
});

describe("carrying settings over", () => {
  it("keeps each value that has the right type, and the person's own shortcut", () => {
    expect(mapVoiceIslandSettings({ wake: "tap", afterReply: "listen", autoSend: false, speakReplies: false, inputDevice: "abc", provider: "browser", language: "de-DE", voice: "Anna", rate: 1.25, shortcut: "Ctrl+Alt+Space", junk: 1 }))
      .toEqual({ wake: "tap", afterReply: "listen", autoSend: false, speakReplies: false, inputDevice: "abc", provider: "browser", language: "de-DE", voice: "Anna", rate: 1.25, shortcut: "Ctrl+Alt+Space" });
  });
  it("drops wrong types and turns the old default shortcut (which types a space on a Mac) into the new default", () => {
    const m = mapVoiceIslandSettings({ wake: 3, rate: "fast", autoSend: "yes", shortcut: "Alt+Space" });
    expect(m).toEqual({ shortcut: "Mod+Shift+Space" });
    expect(mapVoiceIslandSettings({ shortcut: "Space" }).shortcut).toBeUndefined(); // not registrable: Voice keeps its own default
    expect(mapVoiceIslandSettings({ shortcut: "F9" }).shortcut).toBe("F9");
  });
});

function env(over: Partial<MigrationEnv> = {}): MigrationEnv & { saved: unknown[]; removed: string[] } {
  const saved: unknown[] = [], removed: string[] = [];
  return {
    saved, removed,
    install: vi.fn(async () => "installed" as const),
    grantsOf: vi.fn(async () => ["device.microphone", "model"]),
    getSettings: vi.fn(async (id: string) => (id === "dev.mini.voice-island" ? { wake: "tap", shortcut: "F9" } : { rate: 1.5 })),
    saveSettings: vi.fn(async (_id: string, s: Record<string, unknown>) => { saved.push(s); }),
    uninstall: vi.fn(async (id: string) => { removed.push(id); }),
    ...over,
  };
}

describe("running the switch", () => {
  it("installs with the old grants, saves the old settings (a Voice installed now has only defaults), then removes the old app", async () => {
    const e = env();
    const plan = planMigration([old], cat("dev.mini.voice", "dev.mini.island"));
    expect(await runMigration(e, plan)).toEqual({ ok: true });
    expect(e.install).toHaveBeenCalledTimes(2);
    expect((e.install as any).mock.calls[0][1]).toEqual(["device.microphone", "model"]);
    expect(e.saved).toEqual([{ wake: "tap", shortcut: "F9" }]);
    expect(e.removed).toEqual(["dev.mini.voice-island"]);
  });
  it("reports each step as it starts and which settings were carried over, for the Moving your settings sheet (VOI-11)", async () => {
    const e = env();
    const plan = planMigration([old], cat("dev.mini.voice", "dev.mini.island"));
    const seen: MigrationStep[] = [];
    let kept: string[] = [];
    expect(await runMigration(e, plan, { step: (x) => seen.push(x), kept: (k) => { kept = k; } })).toEqual({ ok: true });
    expect(seen).toEqual(["check", "island", "remove", "voice", "settings"]);
    expect(seen).toEqual(stepsFor(plan));
    expect(kept).toEqual(["shortcut", "wake"]);
    expect(stepsFor({ kind: "retire" })).toEqual(["check", "remove", "settings"]);
    expect(stepsFor({ kind: "none", reason: "x" })).toEqual([]);
  });
  it("when Voice was already installed, what the person set on it wins over the carried values (quiet retire)", async () => {
    const e = env();
    const voice: InstalledLite = { ...app("dev.mini.voice", ["main", "session"]) };
    const island = app("dev.mini.island", ["bar"]);
    expect(await runMigration(e, planMigration([old, voice, island], cat("dev.mini.voice", "dev.mini.island")))).toEqual({ ok: true });
    expect(e.saved).toEqual([{ wake: "tap", shortcut: "F9", rate: 1.5 }]);
  });
  it("removes nothing when an install needs more permissions or fails", async () => {
    const e1 = env({ install: vi.fn(async () => "needs_more" as const) });
    expect(await runMigration(e1, planMigration([old], cat("dev.mini.voice", "dev.mini.island")))).toMatchObject({ ok: false });
    expect(e1.removed).toEqual([]);
    const e2 = env({ install: vi.fn(async () => { throw new Error("offline"); }) });
    expect(await runMigration(e2, planMigration([old], cat("dev.mini.voice", "dev.mini.island")))).toEqual({ ok: false, reason: "offline" });
    expect(e2.removed).toEqual([]);
  });
  it("removes Voice Island before it installs Voice (the host refuses the same action ids twice), Island first", async () => {
    const log: string[] = [];
    const e = env({
      install: vi.fn(async (step) => { log.push(`install ${step.packageId}`); return "installed" as const; }),
      uninstall: vi.fn(async (id: string) => { log.push(`uninstall ${id}`); }),
    });
    expect(await runMigration(e, planMigration([old], cat("dev.mini.voice", "dev.mini.island")))).toEqual({ ok: true });
    expect(log).toEqual(["install dev.mini.island", "uninstall dev.mini.voice-island", "install dev.mini.voice"]);
  });
  it("refuses early, touching nothing, when a package asks for more than Voice Island held", async () => {
    const e = env();
    const c = [...cat("dev.mini.voice", "dev.mini.island")];
    c[0] = { ...c[0], capabilities: ["model", "fs.read"] };
    expect(await runMigration(e, planMigration([old], c))).toMatchObject({ ok: false });
    expect(e.install).not.toHaveBeenCalled();
    expect(e.removed).toEqual([]);
  });
  it("does not require an old grant for an automatically granted capability", async () => {
    const e = env();
    const c = cat("dev.mini.voice", "dev.mini.island");
    c[0] = { ...c[0], capabilities: ["model", "storage.docs"] };
    expect(await runMigration(e, planMigration([old], c))).toEqual({ ok: true });
    expect(e.install).toHaveBeenCalledTimes(2);
  });
  it("puts Voice Island back when Voice will not install after the removal", async () => {
    const log: string[] = [];
    const e = env({
      install: vi.fn(async (step) => { log.push(`install ${step.packageId}`); if (step.packageId === "dev.mini.voice") throw new Error("offline"); return "installed" as const; }),
    });
    const r = await runMigration(e, planMigration([old], cat("dev.mini.voice", "dev.mini.island", "dev.mini.voice-island")));
    expect(r).toMatchObject({ ok: false });
    expect(log).toEqual(["install dev.mini.island", "install dev.mini.voice", "install dev.mini.voice-island"]);
    expect(e.saved).toEqual([]);
  });
  it("keeps the old settings in the message path when Voice cannot be installed and Voice Island is not listed", async () => {
    const e = env({ install: vi.fn(async (step) => { if (step.packageId === "dev.mini.voice") throw new Error("offline"); return "installed" as const; }) });
    const r = await runMigration(e, planMigration([old], cat("dev.mini.voice", "dev.mini.island")));
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining("Install Voice from the Library") });
  });
  it("offers nothing when Voice would have to be downloaded: it cannot be undone after Voice Island is removed", () => {
    const c = cat("dev.mini.voice", "dev.mini.island").map((e) => (e.packageId === "dev.mini.voice" ? { ...e, source: "portal:acme" } : e));
    expect(planMigration([old], c)).toMatchObject({ kind: "none", reason: expect.stringContaining("downloaded") });
  });
  it("a Voice installed by the switch gets the old settings even though the host reads defaults back from it", async () => {
    const e = env({ getSettings: vi.fn(async (id: string) => (id === "dev.mini.voice-island" ? { wake: "tap" } : { wake: "listen" })) });
    expect(await runMigration(e, planMigration([old], cat("dev.mini.voice", "dev.mini.island")))).toEqual({ ok: true });
    expect(e.saved[0]).toMatchObject({ wake: "tap" });
  });
  it("the quiet retire path installs nothing", async () => {
    const e = env();
    await runMigration(e, { kind: "retire" });
    expect(e.install).not.toHaveBeenCalled();
    expect(e.removed).toEqual(["dev.mini.voice-island"]);
  });
});
