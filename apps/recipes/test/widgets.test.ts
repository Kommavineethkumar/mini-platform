import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { KEY, nextRoutinesWidget, type Routine, type RunRecord, whyFailed } from "../src/core";
import { fakeCtx } from "./fake-ctx";

const NOW = Date.UTC(2026, 10, 7, 6, 0); // Sat 2026-11-07 06:00 UTC
const routine = (id: string, extra: Partial<Routine> = {}): Routine => ({
  id, recipeId: "daily-digest", label: `Routine ${id}`, inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, ...extra,
});

describe("Recipes: Next routines widget", () => {
  it("is declared on a none action", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.widgets).toEqual([expect.objectContaining({ id: "next-routines", action: "recipes.widget.next.v1" }), expect.objectContaining({ id: "run", action: "recipes.widget.run.v1" })]);
    expect(manifest.actions.find((a) => a.id === "recipes.widget.next.v1")!.sideEffect).toBe("none");
  });

  const failedRun = (over: Partial<RunRecord> = {}): RunRecord => ({ id: "x", recipeId: "daily-digest", at: NOW - 1, durationMs: 1, via: "schedule", status: "error", summary: "Failed", steps: [{ action: "notes.create.v1", label: "Write the note", status: "error", error: "The disk is full.", ms: 1 }], ...over });

  it("puts what needs a look first and says why, then what runs next, then the paused ones", () => {
    const w = nextRoutinesWidget([
      routine("r1", { schedule: { kind: "daily", at: "09:00" } }),
      { ...routine("r2", { schedule: { kind: "hours", every: 1 } }), history: [failedRun()] },
      routine("r3", { enabled: false }),
      routine("r4", { schedule: { kind: "cron", cron: "0 9 * * 1" } }),
      routine("r5", { enabled: false, pausedReason: "It failed 5 times in a row." }),
    ], () => "Daily digest", undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.id, i.tint, i.action?.label])).toEqual([["r2", "danger", "Run again"], ["r5", "danger", "Resume"], ["r1", undefined, undefined], ["r4", undefined, undefined], ["r3", undefined, "Resume"]]);
    expect(w.items?.[0]?.subtitle).toBe("Failed. Write the note: The disk is full.");
    expect(w.items?.[1]?.subtitle).toBe("It failed 5 times in a row.");
    expect(w.items?.[2]).toMatchObject({ time: Date.UTC(2026, 10, 7, 9, 0) });
    expect(w.items?.[0]?.open).toEqual({ app: "dev.mini.recipes", view: "main", params: { tab: "routines", routineId: "r2" } });
    expect([w.value, w.subtitle, w.glance?.text, w.actions]).toEqual([2, "need a look", "2 need a look", undefined]);
  });

  it("with one that needs a look, its button is the widget's own", () => {
    const w = nextRoutinesWidget([routine("r1"), { ...routine("r2"), history: [failedRun()] }], () => undefined, undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.actions).toMatchObject([{ id: "recipes.routine.run.v1", label: "Run again", input: { id: "r2" } }]);
    expect(w.actions?.[0]).not.toHaveProperty("undo");
    expect(w.items?.some((i) => i.action)).toBe(false);
  });

  it("runs or pauses the next one from its buttons, and only the pause can be undone", () => {
    const w = nextRoutinesWidget([routine("r1", { schedule: { kind: "daily", at: "10:00" } }), routine("r2")], () => undefined, undefined, NOW);
    expect(w.actions?.map((a) => [a.id, a.input, a.undo?.id])).toEqual([["recipes.routine.run.v1", { id: "r2", since: NOW }, undefined], ["recipes.routine.pause.v1", { id: "r2" }, "recipes.routine.resume.v1"]]);
    expect([w.value, w.subtitle, w.glance?.text]).toEqual([2, "routines on", "Next: Today 09:00"]);
    const ids = new Set(manifest.actions.map((a) => a.id));
    for (const a of [...(w.actions ?? []), ...(w.items ?? []).flatMap((i) => i.action ?? [])]) { expect(ids.has(a.id)).toBe(true); expect(JSON.stringify([a.label, a.done])).not.toContain("Routine r"); }
  });

  it("when all are paused, offers each back; with none, says what a routine is", () => {
    const w = nextRoutinesWidget([routine("x", { enabled: false })], () => undefined, undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.[0]?.action).toMatchObject({ id: "recipes.routine.resume.v1", input: { id: "x" }, undo: { id: "recipes.routine.pause.v1" } });
    expect([w.actions, w.glance?.text]).toEqual([undefined, "All paused"]);
    const none = nextRoutinesWidget([], () => undefined, undefined, NOW);
    expect(checkWidgetData(none)).toBeNull();
    expect(none).toMatchObject({ kind: "empty", empty: { text: "Nothing runs by itself yet." }, footer: { text: "Pick a recipe to schedule", open: { params: { tab: "recipes" } } } });
  });

  it("says a run's own words when no step says what went wrong", () => {
    expect(whyFailed(failedRun({ steps: [], error: "The chat was deleted." }))).toBe("The chat was deleted.");
    expect(whyFailed({ steps: [], summary: "" })).toBe("it did not say why");
    expect(whyFailed(failedRun({ steps: [], error: "a".repeat(300) })).length).toBeLessThanOrEqual(140);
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
