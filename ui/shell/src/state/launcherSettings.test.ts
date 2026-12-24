// @vitest-environment happy-dom
// What the person changed about the launcher, when another window or the agent writes it too, or the host is slow.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";

let stored: Record<string, any> = {};
let reads: () => Promise<unknown> = async () => structuredClone(stored);
let refuse = false;
const dropped = vi.fn();
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, invalidateCoreSettingsCache: () => dropped(), api: {
    ...m.api, coreSettings: () => reads(),
    saveCoreSettings: async (s: Record<string, unknown>) => { if (refuse) throw new Error("no"); stored = { ...stored, ...structuredClone(s) }; },
  } };
});
const agents = { id: "tidy", title: "Tidy", do: "ask", prompt: "Tidy up", madeBy: { kind: "agent", name: "Agent" } };
const settle = () => new Promise((r) => setTimeout(r, 5));
async function fresh() {
  vi.resetModules();
  const s = await import("./launcherSettings"), pins = await import("../frame/palette/pins");
  return { ...s, ...pins };
}
// The first import builds the shell's whole module graph, which a busy machine takes longer over than one test may.
beforeAll(async () => { await fresh(); }, 60_000);
beforeEach(() => { stored = {}; refuse = false; reads = async () => structuredClone(stored); localStorage.clear(); dropped.mockClear(); });

describe("changing the launcher's settings", () => {
  it("before they were read adds to what is stored, never replaces it", async () => {
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, aliases: { "app:a.b": "x" }, commands: [agents] } };
    const m = await fresh();
    expect(await m.changeLauncherSettings({ do: "hide", row: "app:c.d" })).toBeNull();
    expect(stored.launcher).toEqual({ ...NO_LAUNCHER_SETTINGS, aliases: { "app:a.b": "x" }, hidden: ["app:c.d"], commands: [agents] });
  });

  it("says so and writes nothing when what is stored cannot be read", async () => {
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, commands: [agents] } };
    const was = structuredClone(stored);
    reads = async () => { throw new Error("offline"); };
    const m = await fresh();
    await m.loadLauncherSettings();
    expect(await m.changeLauncherSettings({ do: "hide", row: "app:c.d" })).toMatch(/could not read/);
    expect(stored).toEqual(was);
  });

  it("keeps what another window or the agent wrote meanwhile", async () => {
    const m = await fresh();
    await m.loadLauncherSettings();
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, commands: [agents] } };
    await m.changeLauncherSettings({ do: "alias", row: "app:a.b", alias: "x" });
    expect(stored.launcher).toMatchObject({ aliases: { "app:a.b": "x" }, commands: [agents] });
  });

  it("two at once both stay", async () => {
    const m = await fresh();
    await Promise.all([m.changeLauncherSettings({ do: "hide", row: "app:a" }), m.changeLauncherSettings({ do: "hide", row: "app:b" })]);
    expect(stored.launcher.hidden).toEqual(["app:a", "app:b"]);
  });

  it("the floating launcher asks the host each time, not an old answer it kept", async () => {
    const m = await fresh();
    await m.loadLauncherSettings(true);
    expect(dropped).toHaveBeenCalledTimes(1);
  });
});

describe("the bar's own pins", () => {
  it("move into the setting the first time, without one the host would refuse", async () => {
    localStorage.setItem("mini.palette.pins", JSON.stringify(["app:a", "page:not a row"]));
    const m = await fresh();
    await m.loadLauncherSettings();
    expect(stored.launcher.pins).toEqual(["app:a"]);
  });

  it("never replace pins that are stored", async () => {
    localStorage.setItem("mini.palette.pins", JSON.stringify(["app:a"]));
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, pins: ["app:z"] } };
    const m = await fresh();
    await m.loadLauncherSettings();
    expect(stored.launcher.pins).toEqual(["app:z"]);
    expect(m.palettePins.value).toEqual(["app:z"]);
  });

  it("pinned with the bar's key are saved beside what others wrote", async () => {
    const m = await fresh();
    m.wireLauncherSettings(); await settle();
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, commands: [agents] } };
    m.togglePalettePin("app:a"); await settle();
    expect(stored.launcher).toMatchObject({ pins: ["app:a"], commands: [agents] });
    expect(m.palettePins.value).toEqual(["app:a"]);
  });
});
