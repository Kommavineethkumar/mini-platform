// Theme backdrop editor (Labs, `labs.backdrop`; pages/settings/backdropSave.ts): Save keeps a new backdrop on the person's
// own pack in place, and on a copy of a pack that ships with Mini, and either way only through the theme file's own checks.
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_PACKS, dropUserPack, isUserPack, packById, userPacks, type ThemePack } from "../../state/themePack";
import { copyNames, saveBackdrop, withBackdrop } from "./backdropSave";

const night = (): ThemePack => { const p = BUILTIN_PACKS.find((x) => x.id === "night"); if (!p) throw new Error("no night"); return p; };
afterEach(() => { for (const p of userPacks.value) dropUserPack(p.id); });

describe("the backdrop editor's Save", () => {
  it("names a copy after its pack, inside the format's limits, and never reuses an id", () => {
    expect(copyNames(night(), new Set())).toEqual({ id: "night-own", name: "Night (yours)" });
    expect(copyNames(night(), new Set(["night-own", "night-own-2"])).id).toBe("night-own-3");
    const long = { ...night(), id: `a${"b".repeat(30)}`, name: "N".repeat(40) };
    const c = copyNames(long, new Set());
    expect(c.id.length).toBeLessThanOrEqual(31);
    expect(c.name.length).toBeLessThanOrEqual(40);
    expect(c.name.endsWith(" (yours)")).toBe(true);
  });

  it("writes the new block into the file, and an empty block takes it out", () => {
    expect(withBackdrop(night(), { particles: "snow", density: 0.2 }).theme.backdrop).toEqual({ particles: "snow", density: 0.2 });
    expect("backdrop" in withBackdrop(night(), {}).theme).toBe(false);
  });

  it("adds a copy of a pack that ships with Mini, with the new backdrop, and leaves the built-in as it was", () => {
    const before = night().backdrop;
    const r = saveBackdrop(night(), { particles: "embers", glow: 0.9 });
    expect(r.ok && r.copied).toBe(true);
    expect(isUserPack("night-own")).toBe(true);
    expect(packById("night-own")?.backdrop).toEqual({ particles: "embers", glow: 0.9 });
    expect(night().backdrop).toEqual(before);
  });

  it("changes the person's own pack in place", () => {
    saveBackdrop(night(), { particles: "embers" });
    const own = packById("night-own");
    if (!own) throw new Error("no copy");
    const r = saveBackdrop(own, { particles: "stars", speed: 0.4 });
    expect(r.ok && !r.copied).toBe(true);
    expect(userPacks.value.filter((p) => p.id.startsWith("night-own")).length).toBe(1);
    expect(packById("night-own")?.backdrop).toEqual({ particles: "stars", speed: 0.4 });
  });

  it("refuses what an imported file could not carry", () => {
    const r = saveBackdrop(night(), { density: 4 } as never);
    expect(r.ok ? [] : r.errors).toEqual(["backdrop.density must be a number from 0 to 1"]);
  });
});
