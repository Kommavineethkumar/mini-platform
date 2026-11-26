// @vitest-environment happy-dom
// Deleting your own recipe: the routines that run it are paused with a reason first, then the recipe goes; a refusal
// leaves a message. And the Bot list does not call the Agent when it is not installed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type Routine } from "../src/core";
import { api, type RoutineRow } from "../src/ui/api";

const recipe = { id: "mine", title: "Mine", description: "", icon: "wand", category: "notes", mode: "ask", prompt: "x", inputs: [], steps: [], apps: [] } as unknown as Recipe;
const row = (id: string, o: Partial<RoutineRow> = {}): RoutineRow => ({
  id, kind: "recipe", recipeId: "mine", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [],
  enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o,
} as RoutineRow);

afterEach(() => vi.restoreAllMocks());

function host(deleted = true) {
  const kv = new Map<string, Routine>();
  const calls: string[] = [];
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k)) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: Routine) => { kv.set(k, v); }) as never);
  vi.spyOn(mini, "cap").mockImplementation((async (_c: string, op: string, a: { id: string }) => ({ schedule: { id: a.id, nextAt: 1, runs: 0, describe: "", enabled: false }, op })) as never);
  vi.spyOn(mini, "call").mockImplementation((async (id: string) => { calls.push(id); return { deleted }; }) as never);
  return { kv, calls };
}

describe("api.deleteRecipe", () => {
  it("pauses the running routines with the reason, then deletes", async () => {
    const h = host();
    const n = await api.deleteRecipe(recipe, [row("a"), row("b", { enabled: false }), row("c", { recipeId: "other" })]);
    expect(n).toBe(1);
    expect(h.kv.get(`${KEY.routine}a`)).toMatchObject({ enabled: false, pausedReason: 'The recipe "Mine" was deleted.' });
    expect(h.kv.has(`${KEY.routine}c`)).toBe(false);
    expect(h.calls).toEqual(["recipes.delete.v1"]);
  });
  it("says so when the recipe was already gone", async () => {
    host(false);
    await expect(api.deleteRecipe(recipe, [])).rejects.toThrow("already gone");
  });
});

describe("api.bots", () => {
  it("does not call the Agent when it is not installed", async () => {
    vi.spyOn(mini, "cap").mockResolvedValue({ actions: [{ id: "notes.create.v1", appId: "dev.mini.notes" }] } as never);
    const call = vi.spyOn(mini, "call");
    await expect(api.bots()).rejects.toThrow("Agent not available");
    expect(call).not.toHaveBeenCalled();
  });
});
