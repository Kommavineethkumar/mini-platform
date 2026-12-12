// @vitest-environment happy-dom
// The built-in packs are checked when they are first read, not when the shell starts (state/themePack.ts).
// A pack file that would fail its checks stands in for Night here: if anything read a built-in pack while the store
// loads with no pack chosen, that load would throw.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../themes/night/theme.json", () => ({ default: { kind: "pack", theme: { id: "night" } } }));

beforeEach(() => { localStorage.clear(); vi.resetModules(); });

describe("built-in theme packs", () => {
  it("are not read by a start with no pack chosen", async () => {
    const packs = await import("./themePack");
    await import("./store");
    expect(packs.themePackPref.value).toBeNull();
    expect(packs.packById(null)).toBeNull();
    expect(packs.packNarrowRule.value).toBeNull();
    expect(packs.packFrame.value).toBe("classic");
  });
  it("each keep to their own file: a pack is checked when it is read, once", async () => {
    const { BUILTIN_PACKS } = await import("./themePack");
    expect(BUILTIN_PACKS).toHaveLength(10);
    expect(() => BUILTIN_PACKS[0]).toThrow(/themes\/night\/theme\.json/);
    expect(BUILTIN_PACKS[1]?.id).toBe("shapes");
    expect(BUILTIN_PACKS[1]).toBe(BUILTIN_PACKS[1]);
  });
  it("still refuse a person's pack that takes a built-in id, without reading the built-in", async () => {
    const { BUILTIN_PACKS, addUserPack, packFile } = await import("./themePack");
    const mine = packFile(BUILTIN_PACKS[1] as (typeof BUILTIN_PACKS)[number]);
    mine.theme.id = "night";
    const r = addUserPack(mine);
    expect(r.ok).toBe(false);
    expect(r.ok ? [] : r.errors.join(" ")).toMatch(/ships with Mini/);
  });
});
