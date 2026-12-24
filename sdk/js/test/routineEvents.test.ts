import { expect, it, vi } from "vitest";
import { ROUTINE_EVENT_ACTION, WAIT_MS, startsRoutines, tellRoutines, tellRoutinesFromView } from "../src/routineEvents";

const NOTES = "dev.mini.notes";
const ctxOf = (o: { actor?: { kind: string; appId?: string }; task?: string; actions?: unknown; invoke?: () => Promise<unknown> } = {}) => ({
  actor: o.actor ?? { kind: "user" }, task: o.task,
  cap: vi.fn(async () => ({ actions: o.actions ?? [{ id: ROUTINE_EVENT_ACTION }] })),
  invoke: vi.fn(o.invoke ?? (async () => ({ records: [] }))),
});

it("counts only what the person did: themselves, or through the app's own view or timer", () => {
  expect(startsRoutines({ actor: { kind: "user" } }, NOTES)).toBe(true);
  expect(startsRoutines({ actor: { kind: "app", appId: NOTES } }, NOTES)).toBe(true);
  for (const c of [{ actor: { kind: "app", appId: "dev.mini.recipes" } }, { actor: { kind: "app", appId: "dev.acme.other" } }, { actor: { kind: "agent", appId: "dev.mini.agent" } }, { actor: { kind: "external" } }, { actor: { kind: "user" }, task: "run_1" }, {}]) {
    expect(startsRoutines(c, NOTES), JSON.stringify(c)).toBe(false);
  }
});

it("sends one message with exactly what it was given, and nothing when Recipes is not here or a recipe asked", async () => {
  const c = ctxOf();
  await tellRoutines(c, NOTES, "a.b", { url: "https://x.example", minutes: 5 });
  expect(c.invoke.mock.calls).toEqual([[ROUTINE_EVENT_ACTION, { event: "a.b", payload: { url: "https://x.example", minutes: 5 } }]]);
  const none = ctxOf({ actions: [{ id: "notes.create.v1" }] });
  await tellRoutines(none, NOTES, "a.b", {});
  expect(none.invoke).not.toHaveBeenCalled();
  const recipe = ctxOf({ actor: { kind: "app", appId: "dev.mini.recipes" } });
  await tellRoutines(recipe, NOTES, "a.b", {});
  expect(recipe.cap).not.toHaveBeenCalled();
  expect(recipe.invoke).not.toHaveBeenCalled();
});

it("never fails and never holds the action up", async () => {
  await tellRoutines(ctxOf({ invoke: async () => { throw new Error("no"); } }), NOTES, "a.b", {});
  await tellRoutines({ actor: { kind: "user" }, cap: async () => { throw new Error("denied"); }, invoke: async () => 1 }, NOTES, "a.b", {});
  await tellRoutinesFromView({} as never, "a.b", {});
  vi.useFakeTimers();
  try {
    let done = false;
    const p = tellRoutines(ctxOf({ invoke: () => new Promise(() => {}) }), NOTES, "a.b", {}).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(WAIT_MS + 1);
    await p;
    expect(done).toBe(true);
  } finally { vi.useRealTimers(); }
});
