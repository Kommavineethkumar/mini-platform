import { describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import worker, { type BuilderActions } from "../src/worker";

type Out<K extends keyof BuilderActions> = BuilderActions[K]["output"];

describe("Builder portable Board Kit actions", () => {
  it("creates a Board Kit deterministically from a palette, lists it (including inUse), and undoes cleanly", async () => {
    const host = createTestHost();
    const empty = await host.run<Out<"builder.kit.list.v1">>(worker, "builder.kit.list.v1", {});
    expect(empty).toEqual({ kits: [], using: null });

    const created = await host.run<Out<"builder.kit.create.v1">>(worker, "builder.kit.create.v1", {
      name: "Studio Harbor",
      palette: "Harbor",
      words: { part: "Module" },
      use: true,
    });
    expect(created.saved).toBe(true);
    expect(created.kit).toEqual({ id: "studio-harbor", name: "Studio Harbor", using: true });

    const active = await host.run<Out<"builder.kit.list.v1">>(worker, "builder.kit.list.v1", { inUse: true });
    expect(active.using).toBe("studio-harbor");
    expect(active.kits).toHaveLength(1);
    expect(active.kits[0]?.words).toEqual({ part: "Module" });

    // Update the kit, then undo update (restores previous), then undo create (removes kit).
    const updated = await host.run<Out<"builder.kit.create.v1">>(worker, "builder.kit.create.v1", {
      id: "studio-harbor",
      name: "Studio Harbor Revised",
      palette: "Orchard",
      use: true,
    });
    expect(updated.kit.name).toBe("Studio Harbor Revised");

    const undoUpdate = await host.run<Out<"builder.kit.undo.v1">>(worker, "builder.kit.undo.v1", updated.undo.input);
    expect(undoUpdate).toEqual({ undone: true, restored: true });
    const afterFirstUndo = await host.run<Out<"builder.kit.list.v1">>(worker, "builder.kit.list.v1", {});
    expect(afterFirstUndo.kits[0]?.name).toBe("Studio Harbor");

    const undoCreate = await host.run<Out<"builder.kit.undo.v1">>(worker, "builder.kit.undo.v1", created.undo.input);
    expect(undoCreate).toEqual({ undone: true, restored: false });
    const afterSecondUndo = await host.run<Out<"builder.kit.list.v1">>(worker, "builder.kit.list.v1", {});
    expect(afterSecondUndo).toEqual({ kits: [], using: null });
  });

  it("refuses undo with conflict if the kit was modified since, and validates inputs strictly", async () => {
    const host = createTestHost();
    const created = await host.run<Out<"builder.kit.create.v1">>(worker, "builder.kit.create.v1", {
      name: "Warm Notes",
      palette: "Harbor",
    });
    await host.run(worker, "builder.kit.create.v1", {
      id: "warm-notes",
      name: "Person Renamed",
      palette: "Harbor",
    });

    await expect(host.run(worker, "builder.kit.undo.v1", created.undo.input)).rejects.toMatchObject({
      code: "conflict",
    });

    await expect(host.run(worker, "builder.kit.create.v1", { name: "Bad", palette: "Nonexistent" })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});
