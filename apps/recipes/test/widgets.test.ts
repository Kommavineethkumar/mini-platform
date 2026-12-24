import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { KEY, nextRoutinesWidget, type Routine } from "../src/core";
import { fakeCtx } from "./fake-ctx";

const NOW = Date.UTC(2026, 10, 7, 6, 0); // Sat 2026-11-07 06:00 UTC
const routine = (id: string, extra: Partial<Routine> = {}): Routine => ({
  id, recipeId: "daily-digest", label: `Routine ${id}`, inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, ...extra,
});

describe("Recipes: Next routines widget", () => {
  it("is declared on a none action", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.widgets).toEqual([expect.objectContaining({ id: "next-routines", action: "recipes.widget.next.v1" })]);
    expect(manifest.actions.find((a) => a.id === "recipes.widget.next.v1")!.sideEffect).toBe("none");
  });

  it("orders enabled routines by next run, flags failures, skips paused ones", () => {
    const w = nextRoutinesWidget([
      routine("r1", { schedule: { kind: "daily", at: "09:00" } }),
      routine("r2", { schedule: { kind: "hours", every: 1 }, history: [{ status: "error" } as any] } as any),
      routine("r3", { enabled: false }),
      routine("r4", { schedule: { kind: "cron", cron: "0 9 * * 1" } }),
    ], () => "Daily digest", undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => i.id)).toEqual(["r2", "r1", "r4"]);
    expect(w.items![0]).toMatchObject({ tint: "danger", badge: "Today 07:00", subtitle: "Every hour · last run failed" });
    expect(w.items![1]).toMatchObject({ badge: "Today 09:00", time: Date.UTC(2026, 10, 7, 9, 0) });
    expect(w.items![2]!.badge).toBe("Custom");
    expect(w.items![0]!.open).toEqual({ app: "dev.mini.recipes", view: "main", params: { tab: "routines", routineId: "r2" } });
    expect(w.footer!.text).toBe("3 on · 1 paused");
  });

  it("with nothing on, says so and opens the place to change it", () => {
    const paused = nextRoutinesWidget([routine("x", { enabled: false })], () => undefined, undefined, NOW), none = nextRoutinesWidget([], () => undefined, undefined, NOW);
    for (const w of [paused, none]) { expect(w.kind).toBe("empty"); expect(checkWidgetData(w)).toBeNull(); }
    expect(paused.empty?.text).toBe("Every routine is paused.");
    expect(paused.footer).toEqual({ text: "Open routines", open: { app: "dev.mini.recipes", view: "main", params: { tab: "routines" } } });
    expect(none.empty?.text).toBe("Nothing runs by itself yet.");
    expect(none.footer).toEqual({ text: "Pick a recipe to schedule", open: { app: "dev.mini.recipes", view: "main", params: { tab: "recipes" } } });
  });

  it("the worker action reads the stored routines", async () => {
    const { ctx, store } = fakeCtx();
    expect((await worker["recipes.widget.next.v1"](undefined, ctx)).kind).toBe("empty");
    store.set(KEY.routine + "r1", routine("r1", { label: "" }));
    const w = await worker["recipes.widget.next.v1"]({ limit: 3 }, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items![0]!.title).not.toBe(""); // falls back to the recipe's title or id
  });
});
