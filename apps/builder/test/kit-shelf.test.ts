// Resilient Board Kit shelf (core/kitShelf.ts): Builder keeps board kits working even when Canvas is absent,
// disabled, or declines calls, and merges cleanly with Canvas when Canvas is installed.
import { describe, expect, it, vi } from "vitest";
import type { BoardKit } from "@mini/boardkit";
import { canvasShelf, localKitShelf, resilientKitShelf, type KitKv } from "../src/core/kitShelf";

const sampleKit = (id: string, name: string): BoardKit => ({ v: 1, id, name });

function memKv(): KitKv {
  const map = new Map<string, unknown>();
  return {
    async get(key) { return map.get(key) ?? null; },
    async set(key, value) { map.set(key, value); },
  };
}

describe("localKitShelf and resilientKitShelf", () => {
  it("saves, lists, activates, and removes validated kits locally with no Canvas", async () => {
    const kv = memKv();
    const local = localKitShelf(kv);
    const kit = sampleKit("studio-kit", "Studio kit");

    expect(await local.list()).toEqual({ kits: [] });
    expect(await local.inUse()).toBe(false);

    await local.save(kit, true);
    const afterSave = await local.list();
    expect(afterSave.kits.map((k) => k.id)).toEqual(["studio-kit"]);
    expect(afterSave.using).toBe("studio-kit");
    expect(await local.inUse()).toBe(true);

    await local.use(null);
    expect(await local.inUse()).toBe(false);

    await local.remove("studio-kit");
    expect((await local.list()).kits).toEqual([]);
  });

  it("falls back seamlessly to local storage when Canvas is absent or rejects calls", async () => {
    const kv = memKv();
    const downCall = vi.fn(async () => { throw Object.assign(new Error("Canvas not installed"), { code: "not_found" }); });
    const shelf = resilientKitShelf(canvasShelf(downCall), localKitShelf(kv));
    const kit = sampleKit("offline-kit", "Offline kit");

    await shelf.save(kit, true);
    const listed = await shelf.list();
    expect(listed.kits.map((k) => k.id)).toEqual(["offline-kit"]);
    expect(listed.using).toBe("offline-kit");
    expect(await shelf.inUse()).toBe(true);

    await shelf.remove("offline-kit");
    expect((await shelf.list()).kits).toEqual([]);
  });

  it("merges Canvas and local kits without duplicates and prefers Canvas on matching ids", async () => {
    const kv = memKv();
    const local = localKitShelf(kv);
    const localOnly = sampleKit("local-only", "Local only");
    const sharedOld = sampleKit("shared-kit", "Old local name");
    const sharedNew = sampleKit("shared-kit", "Canvas newest name");
    await local.save(localOnly, false);
    await local.save(sharedOld, false);

    const primary = canvasShelf(async (action) => {
      if (action === "canvas.kit.list.v1") return { kits: [sharedNew], using: "shared-kit" };
      return { saved: true };
    });
    const shelf = resilientKitShelf(primary, local);
    const listed = await shelf.list();
    expect(listed.kits.map((k) => [k.id, k.name])).toEqual([
      ["local-only", "Local only"],
      ["shared-kit", "Canvas newest name"],
    ]);
    expect(listed.using).toBe("shared-kit");
  });

  it("still rejects malformed kits before saving locally", async () => {
    const shelf = resilientKitShelf(
      canvasShelf(async () => { throw new Error("offline"); }),
      localKitShelf(memKv()),
    );
    await expect(shelf.save({ bad: true } as never, false)).rejects.toThrow("This kit could not be kept.");
  });
});
