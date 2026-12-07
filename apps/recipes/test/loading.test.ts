import { expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import type { Routine, RunRecord } from "../src/core";

// These pin the one-`get`-per-key path: what a host without storage.kv `getPrefix` / `getMany` gets (bulk reads are
// counted in kv-reads.test.ts).

it("loads saved recipes concurrently with bounded storage requests and stable ordering", async () => {
  const { ctx, store } = fakeCtx({ noBulkKv: true });
  const template = (await worker["recipes.list.v1"]({}, ctx)).recipes[0];
  expect(template).toBeDefined();
  for (let i = 0; i < 20; i++) {
    const id = `saved-${String(i).padStart(2, "0")}`;
    store.set(`recipe:${id}`, { ...template, id, builtin: false, updatedAt: i });
  }
  const original = ctx.cap.bind(ctx);
  let active = 0, peak = 0, reads = 0;
  ctx.cap = async (capability, op, args) => {
    if (capability !== "storage.kv" || op !== "get" || !args || typeof args !== "object" ||
        !("key" in args) || typeof args.key !== "string" || !args.key.startsWith("recipe:")) {
      return original(capability, op, args);
    }
    reads++; active++; peak = Math.max(peak, active);
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return await original(capability, op, args);
    } finally { active--; }
  };
  const { recipes } = await worker["recipes.list.v1"]({ category: "mine" }, ctx);
  expect(reads).toBe(20);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(8);
  expect(recipes.map((recipe) => recipe.id)).toEqual(
    Array.from({ length: 20 }, (_, i) => `saved-${String(19 - i).padStart(2, "0")}`),
  );
});

it("loads routines and their bounded histories with at most eight reads in flight", async () => {
  const { ctx, store } = fakeCtx({ noBulkKv: true });
  for (let i = 0; i < 20; i++) {
    const id = `saved-${String(i).padStart(2, "0")}`;
    const routine: Routine = { id, recipeId: "r", label: id, inputs: {}, schedule: { kind: "minutes", every: 30 }, tzOffsetMinutes: 0, notify: "none", allow: [], enabled: false, createdAt: 20 - i, updatedAt: i };
    const history: RunRecord[] = Array.from({ length: 12 }, (_, n) => ({ id: `${id}-${n}`, recipeId: "r", routineId: id, at: 12 - n, durationMs: 1, via: "manual", status: "ok", summary: id, steps: [] }));
    store.set(`routine:${id}`, routine);
    store.set(`history:${id}`, history);
  }
  store.set("routine:missing", null);
  const original = ctx.cap.bind(ctx);
  let active = 0, peak = 0, reads = 0;
  ctx.cap = async (capability, op, args) => {
    if (capability !== "storage.kv" || op !== "get" || !args || typeof args !== "object" ||
        !("key" in args) || typeof args.key !== "string" || !/^(routine|history):/.test(args.key)) {
      return original(capability, op, args);
    }
    reads++; peak = Math.max(peak, ++active);
    try {
      await new Promise<void>((resolve) => queueMicrotask(resolve));
      return await original(capability, op, args);
    } finally { active--; }
  };
  const { routines } = await worker["recipes.routines.list.v1"]({}, ctx);
  expect(reads).toBe(41);
  expect(peak).toBe(8);
  expect(routines.map((r) => r.id)).toEqual(Array.from({ length: 20 }, (_, i) => `saved-${String(19 - i).padStart(2, "0")}`));
  for (const routine of routines) expect(routine.history.map((r) => r.id)).toEqual(Array.from({ length: 10 }, (_, i) => `${routine.id}-${i}`));
});
