// @vitest-environment happy-dom
// The theme pack and the named layouts in a backup (state/deviceLook.ts): taken over where this device has none, and out again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { DEVICE_LOOK_KEY, giveLookBack, startDeviceLook, takeLook } from "./deviceLook";
import { savedLayouts } from "./savedLayouts";
import { eventTaps } from "./store";
import { BUILTIN_PACKS, dropUserPack, packFile, setThemePack, themePackPref, userPacks } from "./themePack";

const base = BUILTIN_PACKS[0];
if (!base) throw new Error("no pack ships with Mini");
const own = (id: string) => { const f = packFile(base); return { ...f, theme: { ...f.theme, id, name: id } }; };
const layout = (id: string) => ({ id, name: `Layout ${id}`, kind: "structure", mode: 2, weights: [1, 1], createdAt: 1, updatedAt: 1 });

beforeEach(() => { setThemePack(null); for (const p of [...userPacks.value]) dropUserPack(p.id); savedLayouts.value = []; localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("what a restore brings", () => {
  it("fills what this device does not have, and an undo takes exactly that out", () => {
    takeLook({ pack: "sea", packs: [own("sea"), own("sand")], layouts: [layout("l1")] });
    expect(themePackPref.value).toBe("sea");
    expect(userPacks.value.map((p) => p.id)).toEqual(["sea", "sand"]);
    expect(savedLayouts.value.map((l) => l.name)).toEqual(["Layout l1"]);
    giveLookBack();
    expect([themePackPref.value, userPacks.value.length, savedLayouts.value.length]).toEqual([null, 0, 0]);
  });
  it("leaves a pack that was chosen here, and one chosen since the restore", () => {
    setThemePack(base.id);
    takeLook({ pack: "sea", packs: [own("sea")], layouts: [] });
    expect(themePackPref.value).toBe(base.id);
    giveLookBack();
    expect(themePackPref.value).toBe(base.id);
  });
  it("a choice of a pack that came as an app waits for the app; damaged parts are left out", () => {
    takeLook({ pack: "from-an-app", packs: [{ kind: "pack", theme: { id: "bad" } }, 5], layouts: ["x", { id: "../" }] });
    expect(themePackPref.value).toBeNull();
    expect(JSON.parse(localStorage.getItem("mini.themePack") ?? "null")).toBe("from-an-app");
    expect(userPacks.value).toEqual([]);
    takeLook("nothing"); takeLook(null);
  });
});

describe("the copy", () => {
  it("is left with the host a moment after a change, not when there is nothing, and is read back only after a restore", async () => {
    vi.useFakeTimers();
    vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    startDeviceLook();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    setThemePack(base.id);
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toEqual({ [DEVICE_LOOK_KEY]: { pack: base.id, packs: [], layouts: [] } });
    setThemePack(null);
    vi.spyOn(api, "coreSettings").mockResolvedValue({ [DEVICE_LOOK_KEY]: { pack: "sea", packs: [own("sea")], layouts: [] } } as never);
    const tell = (o: Record<string, unknown>) => { for (const tap of eventTaps) tap({ type: "data.restored", ...o } as never); };
    tell({}); await vi.advanceTimersByTimeAsync(1);
    expect(themePackPref.value, "a restore without it changes nothing").toBeNull();
    tell({ deviceLook: true }); await vi.advanceTimersByTimeAsync(1);
    expect(themePackPref.value).toBe("sea");
    tell({ deviceLook: true, undone: true });
    expect(themePackPref.value).toBeNull();
  });
});
