import { describe, expect, it } from "vitest";
import { readSettings, setSettings } from "../src/settings";

const NOW = Date.parse("2026-12-24T10:00:00Z");
const base = { theme: "system", accent: "system", density: "comfortable", motion: "system", contrast: "system", transparency: "system", startPage: "restore", reopen: true, doNotDisturb: { on: false, until: null as number | null } };
const startPages = [{ value: "restore", title: "Where I left off" }, { value: "library", title: "Library" }, { value: "app:dev.mini.notes", title: "Notes" }];

/** A host that keeps what it is given, as crates/mini-host/src/everyday.rs does. */
function host(from: Partial<typeof base> = {}) {
  let now = { ...base, ...from };
  const sets: Record<string, unknown>[] = [];
  const cap = async (id: string, op: string, args: Record<string, unknown>) => {
    expect(id).toBe("shell.settings");
    if (op === "get") return { settings: now, startPages, startPageLocked: false };
    sets.push(args);
    const before = now, q = args.doNotDisturb as { on: boolean; until?: number } | undefined;
    now = { ...now, ...args, doNotDisturb: q ? { on: q.on, until: q.until ?? null } : now.doNotDisturb } as typeof base;
    return { before, settings: now };
  };
  return { ctx: { cap } as never, sets };
}

describe("everyday settings", () => {
  it("reads them with an end the agent can say", async () => {
    const { ctx } = host({ doNotDisturb: { on: true, until: NOW } });
    expect(await readSettings(ctx)).toEqual({ settings: { ...base, doNotDisturb: { on: true, until: "2026-12-24T10:00:00.000Z" } }, startPages, startPageLocked: false });
  });
  it("changes only what is asked, says what changed, and names the way back", async () => {
    const { ctx, sets } = host({ theme: "light" });
    const r = await setSettings({ theme: "dark" }, ctx, NOW);
    expect(sets).toEqual([{ theme: "dark" }]);
    expect(r).toMatchObject({ changed: ["Theme"], settings: { theme: "dark" }, undo: { action: "platform.settings.set.v1", input: { theme: "light" }, title: "Put Theme back as it was" } });
    const undone = await setSettings(r.undo!.input, ctx, NOW);
    expect(undone.settings).toEqual({ ...base, theme: "light" });
    expect(await setSettings({ theme: "light" }, ctx, NOW)).toMatchObject({ changed: [], settings: { theme: "light" } });
  });
  it("turns Do Not Disturb on until an end that was said, and back", async () => {
    const { ctx, sets } = host();
    const r = await setSettings({ doNotDisturb: { on: true, minutes: 60 }, motion: "reduced" }, ctx, NOW);
    expect(sets[0]).toEqual({ doNotDisturb: { on: true, until: NOW + 3_600_000 }, motion: "reduced" });
    expect(r).toMatchObject({ changed: ["Motion", "Do Not Disturb"], settings: { doNotDisturb: { on: true, until: "2026-12-24T11:00:00.000Z" } }, undo: { input: { motion: "system", doNotDisturb: { on: false } }, title: "Put 2 settings back as they were" } });
    const longer = await setSettings({ doNotDisturb: { on: true, until: "2026-12-24T18:00+05:30" } }, ctx, NOW);
    expect(sets[1]).toEqual({ doNotDisturb: { on: true, until: Date.parse("2026-12-24T12:30:00Z") } });
    expect(longer.undo?.input).toEqual({ doNotDisturb: { on: true, until: "2026-12-24T11:00:00.000Z" } });
    expect((await setSettings({ doNotDisturb: { on: true, noEnd: true } }, ctx, NOW)).settings.doNotDisturb).toEqual({ on: true, until: null });
    expect((await setSettings({ doNotDisturb: { on: false } }, ctx, NOW)).undo?.input).toEqual({ doNotDisturb: { on: true, noEnd: true } });
  });
  it("never turns Do Not Disturb on without saying its end, and changes nothing when it refuses", async () => {
    const { ctx, sets } = host();
    for (const bad of [{ on: true }, { on: true, minutes: 5, noEnd: true }, { on: true, until: "tonight" }, { on: true, until: "2026-12-23T10:00Z" }]) {
      await expect(setSettings({ doNotDisturb: bad }, ctx, NOW), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_input" });
    }
    await expect(setSettings({}, ctx, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    expect(sets).toEqual([]);
  });
  it("takes a start page by the name the person says, and lists the names when it knows none", async () => {
    const { ctx, sets } = host();
    await setSettings({ startPage: "notes" }, ctx, NOW);
    await setSettings({ startPage: "restore" }, ctx, NOW);
    expect(sets).toEqual([{ startPage: "app:dev.mini.notes" }, { startPage: "restore" }]);
    await expect(setSettings({ startPage: "Mars" }, ctx, NOW)).rejects.toThrow("Where I left off, Library, Notes");
  });
});
