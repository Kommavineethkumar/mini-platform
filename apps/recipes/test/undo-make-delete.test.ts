// Replay (agent.html#replay, "an inverse per action class"): a routine is what an Agent run leaves behind that keeps acting
// after the run, so making and deleting one now answer with Recipes' own way back. Making a routine deletes it again while it
// is as made; deleting one keeps it (and its run history) in Recipes' own storage for 30 days and puts it back on a press,
// only for the person or whoever deleted it; a new recipe of one's own can be deleted again while it is as saved.
import { describe, expect, it } from "vitest";
import type { Routine } from "../src/core";
import { KEPT_DAYS, restoreProblem, undoCreate, undoDelete, undoRecipeSaved } from "../src/undo";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PERSON = { kind: "user" } as never;
const AGENT = { kind: "agent", runId: "r1", appId: "dev.mini.agent" } as never;
const OTHER = { kind: "app", appId: "dev.mini.other" } as never;
const DAY = 24 * 60 * 60 * 1000;

const must = <T>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const stored = (store: Map<string, unknown>, id: string) => store.get(`routine:${id}`) as Routine | undefined;

async function made(actor: unknown = AGENT) {
  const c = fakeCtx({ actor: actor as never, invoke: () => ({ text: "Nothing new.", status: "done" }) });
  const out = await worker["recipes.routine.create.v1"]({ conversationId: "conv_1", prompt: "Any news on the Q3 invoices?", every: 15, label: "Invoice sweep" } as never, c.ctx);
  return { ...c, out, routine: out.routine };
}

describe("the hints", () => {
  it("name the routine and carry only ids, times and an on state", () => {
    const r = { id: "rt_1", label: "Invoice sweep", enabled: true, updatedAt: 7 };
    expect(undoCreate(r)).toEqual({ action: "recipes.routine.delete.v1", input: { id: "rt_1", expectedRoutine: { updatedAt: 7, enabled: true } }, title: "Delete “Invoice sweep” again" });
    expect(undoDelete(r, 9)).toEqual({ action: "recipes.routine.restore.v1", input: { id: "rt_1", keptAt: 9 }, title: "Put “Invoice sweep” back" });
    expect(undoRecipeSaved({ id: "q3", title: "Q3 check", updatedAt: 3 })).toEqual({ action: "recipes.delete.v1", input: { id: "q3", expectedUpdatedAt: 3 }, title: "Delete the recipe “Q3 check” again" });
  });

  it("a way back is refused when nothing is kept for it, it is too old, the id is taken or the caller is someone else", () => {
    const kept = { routine: {}, history: [], keptAt: 100, deletedBy: "agent" };
    expect(restoreProblem(kept, 100, "agent", false, 200)).toBeNull();
    expect(restoreProblem(kept, 100, "you", false, 200)).toBeNull();
    expect(restoreProblem(null, 100, "you", false, 200)?.code).toBe("not_found");
    expect(restoreProblem(kept, 99, "you", false, 200)?.code).toBe("not_found");
    expect(restoreProblem(kept, "100", "you", false, 200)?.code).toBe("not_found");
    expect(restoreProblem(kept, 100, "you", false, 100 + KEPT_DAYS * DAY + 1)?.message).toMatch(/more than 30 days ago/);
    expect(restoreProblem(kept, 100, "you", true, 200)?.code).toBe("conflict");
    expect(restoreProblem(kept, 100, "app:dev.mini.other", false, 200)?.code).toBe("forbidden");
  });
});

describe("making a routine answers with deleting it again", () => {
  it("the way back deletes it and its host schedule while it is as made", async () => {
    const { ctx, out, routine, store, sched } = await made();
    const undo = must(out.undo);
    expect(undo.title).toBe("Delete “Invoice sweep” again");
    expect(JSON.stringify(undo.input)).not.toContain("Q3 invoices");
    expect(sched.has(routine.id)).toBe(true);
    const gone = await worker["recipes.routine.delete.v1"](undo.input as never, ctx);
    expect(gone.deleted).toBe(true);
    expect(stored(store, routine.id)).toBeUndefined();
    expect(sched.has(routine.id)).toBe(false);
  });

  it("refuses, changing nothing, once the routine changed since", async () => {
    const { ctx, out, routine, store, sched } = await made();
    await worker["recipes.routine.pause.v1"]({ id: routine.id }, ctx);
    await expect(worker["recipes.routine.delete.v1"](must(out.undo).input as never, ctx)).rejects.toMatchObject({ code: "conflict", message: "That routine changed since, so it was left as it is." });
    expect(stored(store, routine.id)).toBeDefined();
    expect(sched.has(routine.id)).toBe(true);
  });
});

describe("deleting a routine keeps it, and its way back puts it back as it was", () => {
  it("puts back the routine, its history and its schedule, and answers with deleting it again", async () => {
    const { ctx, routine, store, sched } = await made();
    await worker["recipes.routine.fire.v1"]({ routineId: routine.id, manual: true }, ctx);
    const history = store.get(`history:${routine.id}`);
    expect(history).toBeDefined();
    const gone = await worker["recipes.routine.delete.v1"]({ id: routine.id }, ctx);
    const undo = must(gone.undo);
    expect(undo).toMatchObject({ action: "recipes.routine.restore.v1", title: "Put “Invoice sweep” back" });
    // The hint names the routine by id and time only; its prompt stays in Recipes' own storage.
    expect(Object.keys(undo.input).sort()).toEqual(["id", "keptAt"]);
    expect(JSON.stringify(undo)).not.toContain("Q3 invoices");
    expect(stored(store, routine.id) ?? store.get(`history:${routine.id}`) ?? sched.get(routine.id)).toBeUndefined();

    const back = await worker["recipes.routine.restore.v1"](undo.input as never, ctx);
    expect(back.routine).toMatchObject({ id: routine.id, label: "Invoice sweep", heartbeat: { prompt: "Any news on the Q3 invoices?" }, mode: routine.mode, createdBy: "agent" });
    expect(stored(store, routine.id)).toMatchObject({ id: routine.id, enabled: true });
    expect(store.get(`history:${routine.id}`)).toEqual(history);
    expect(sched.get(routine.id)).toMatchObject({ enabled: true, input: { routineId: routine.id } });
    expect(store.has(`kept-routine:${routine.id}`)).toBe(false);
    expect(must(back.undo)).toMatchObject({ action: "recipes.routine.delete.v1", title: "Delete “Invoice sweep” again" });

    // It can't run twice: nothing is kept any more.
    await expect(worker["recipes.routine.restore.v1"](undo.input as never, ctx)).rejects.toMatchObject({ code: "not_found" });
  });

  it("a paused routine comes back paused", async () => {
    const { ctx, routine, store, sched } = await made();
    await worker["recipes.routine.pause.v1"]({ id: routine.id }, ctx);
    const { undo } = await worker["recipes.routine.delete.v1"]({ id: routine.id }, ctx);
    await worker["recipes.routine.restore.v1"](must(undo).input as never, ctx);
    expect(stored(store, routine.id)?.enabled).toBe(false);
    expect(sched.get(routine.id).enabled).toBe(false);
  });

  it("leaves a routine that took its id since alone", async () => {
    const { ctx, routine, store } = await made();
    const { undo } = await worker["recipes.routine.delete.v1"]({ id: routine.id }, ctx);
    const other = { ...routine, label: "Someone else's" };
    store.set(`routine:${routine.id}`, other);
    await expect(worker["recipes.routine.restore.v1"](must(undo).input as never, ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(stored(store, routine.id)?.label).toBe("Someone else's");
    expect(store.has(`kept-routine:${routine.id}`)).toBe(true);
  });

  it("only the person or whoever deleted it may put it back", async () => {
    const { ctx, routine } = await made(PERSON);
    const { undo } = await worker["recipes.routine.delete.v1"]({ id: routine.id }, ctx);
    await expect(worker["recipes.routine.restore.v1"](must(undo).input as never, { ...ctx, actor: AGENT })).rejects.toMatchObject({ code: "forbidden" });
    await expect(worker["recipes.routine.restore.v1"](must(undo).input as never, { ...ctx, actor: OTHER })).rejects.toMatchObject({ code: "forbidden" });
    expect((await worker["recipes.routine.restore.v1"](must(undo).input as never, ctx)).routine.id).toBe(routine.id);
  });

  it("an agent can put back what an agent deleted, and the person can too", async () => {
    const { ctx, routine } = await made();
    const { undo } = await worker["recipes.routine.delete.v1"]({ id: routine.id }, ctx);
    expect((await worker["recipes.routine.restore.v1"](must(undo).input as never, { ...ctx, actor: PERSON })).routine.id).toBe(routine.id);
  });

  it("a hint from an earlier delete does not put back a later one", async () => {
    const { ctx, routine } = await made();
    const first = await worker["recipes.routine.delete.v1"]({ id: routine.id }, ctx);
    await worker["recipes.routine.restore.v1"](must(first.undo).input as never, ctx);
    await new Promise((r) => setTimeout(r, 2));
    await worker["recipes.routine.delete.v1"]({ id: routine.id }, ctx);
    await expect(worker["recipes.routine.restore.v1"](must(first.undo).input as never, ctx)).rejects.toMatchObject({ code: "not_found" });
  });

  it("a kept routine past 30 days can't be put back, and is let go of at the next delete", async () => {
    const { ctx, routine, store } = await made();
    const { undo } = await worker["recipes.routine.delete.v1"]({ id: routine.id }, ctx);
    const key = `kept-routine:${routine.id}`;
    const old = { ...(store.get(key) as Record<string, unknown>), keptAt: Date.now() - (KEPT_DAYS + 1) * DAY };
    store.set(key, old);
    await expect(worker["recipes.routine.restore.v1"]({ id: routine.id, keptAt: old.keptAt } as never, ctx)).rejects.toMatchObject({ code: "not_found" });
    expect(must(undo).input.keptAt).not.toBe(old.keptAt);
    const next = (await worker["recipes.routine.create.v1"]({ conversationId: "conv_2", prompt: "Anything else?", every: 30 } as never, ctx)).routine;
    await worker["recipes.routine.delete.v1"]({ id: next.id }, ctx);
    expect(store.has(key)).toBe(false);
    expect(store.has(`kept-routine:${next.id}`)).toBe(true);
  });

  it("a restore whose schedule fails leaves nothing half put back, and keeps the routine for a later try", async () => {
    const { ctx, routine, store } = await made();
    const { undo } = await worker["recipes.routine.delete.v1"]({ id: routine.id }, ctx);
    const failing = { ...ctx, cap: async (capability: string, op: string, args: unknown) => {
      if (capability === "schedule" && op === "set") throw new Error("schedule is down");
      return ctx.cap(capability, op, args as never);
    } } as typeof ctx;
    await expect(worker["recipes.routine.restore.v1"](must(undo).input as never, failing)).rejects.toThrow("schedule is down");
    expect(stored(store, routine.id) ?? store.get(`history:${routine.id}`)).toBeUndefined();
    expect(store.has(`kept-routine:${routine.id}`)).toBe(true);
  });
});

describe("saving a new recipe answers with deleting it again", () => {
  const recipe = { title: "Q3 check", mode: "ask", actions: ["notes.create.v1"], steps: [{ label: "save", action: "notes.create.v1", input: { text: "y" } }] };

  it("deletes it while it is as saved; saving over it answers with putting the earlier version back", async () => {
    const c = fakeCtx({ actor: AGENT });
    const first = await worker["recipes.save.v1"]({ recipe: recipe as never }, c.ctx);
    const undo = must(first.undo);
    expect(undo.title).toBe("Delete the recipe “Q3 check” again");
    await new Promise((r) => setTimeout(r, 2)); // a later save has a later time, as it would outside a test
    const again = await worker["recipes.save.v1"]({ recipe: { ...recipe, id: first.recipe.id } as never }, c.ctx);
    expect(must(again.undo).action).toBe("recipes.restore.v1");
    // Saved over since: the first save's way back leaves it alone.
    await expect(worker["recipes.delete.v1"](undo.input as never, c.ctx)).rejects.toMatchObject({ code: "conflict", message: "That recipe changed since, so it was left as it is." });
    expect(c.store.has(`recipe:${first.recipe.id}`)).toBe(true);
    expect(await worker["recipes.delete.v1"](must(undoRecipeSaved(again.recipe)).input as never, c.ctx)).toMatchObject({ deleted: true, undo: { action: "recipes.restore.v1" } });
    expect(c.store.has(`recipe:${first.recipe.id}`)).toBe(false);
  });

  it("a built-in recipe answers with none, and an expectation never hides one", async () => {
    const c = fakeCtx({ actor: PERSON });
    const list = await worker["recipes.list.v1"]({}, c.ctx);
    const builtin = must(list.recipes.find((r) => r.builtin));
    const saved = await worker["recipes.save.v1"]({ recipe: { ...builtin, builtin: true } as never }, c.ctx);
    expect(saved.undo).toBeUndefined();
    await expect(worker["recipes.delete.v1"]({ id: builtin.id, expectedUpdatedAt: saved.recipe.updatedAt } as never, c.ctx)).rejects.toMatchObject({ code: "conflict" });
  });
});
