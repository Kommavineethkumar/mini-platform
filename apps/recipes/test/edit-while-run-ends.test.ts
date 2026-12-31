// A run that ends, and a list that is opened, write down when a routine runs next. What the person changes in that moment stays.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Recipe, Routine } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PERSON = { kind: "user" } as never;
const recipe: Recipe = { id: "tidy-one", title: "Tidy one", description: "", icon: "folder", category: "other", prompt: "", apps: [], actions: ["files.*"], mode: "full", inputs: [], steps: [{ action: "files.list.v1", input: { path: "inbox" } }] };
beforeEach(() => { vi.useFakeTimers({ now: Date.parse("2027-01-05T07:30:10.000Z") }); });
afterEach(() => { vi.useRealTimers(); });

/** `when`: the call to the host's schedule after which the person's change comes in, from another window. */
async function made(schedule: object, when: "set" | "list", first = false) {
  const f = fakeCtx({ actor: PERSON, actions: [{ id: "files.list.v1", appId: "dev.mini.files", sideEffect: "none" }], invoke: () => ({ entries: [] }) });
  f.store.set("recipe:tidy-one", recipe);
  const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "tidy-one", inputs: {}, ...schedule } as never, f.ctx);
  let edit: (() => Promise<unknown>) | undefined, slot = 5_000;
  const ctx = { ...f.ctx, cap: async (capability: string, op: string, args: unknown) => {
    // Told to the host just before, or only after, it has the routine as the run left it.
    const late = capability === "schedule" && op === when && edit ? edit : undefined;
    if (late) edit = undefined;
    if (late && first) await late();
    const out = await f.ctx.cap(capability, op, args) as { schedule?: { nextAt: number } };
    if (out.schedule) out.schedule.nextAt = slot++; // the next run is another one each time
    if (late && !first) await late();
    return out;
  } } as typeof f.ctx;
  const now = () => f.store.get(`routine:${routine.id}`) as Routine;
  const meanwhile = async (change: () => Promise<unknown>, run: () => unknown) => { edit = change; await run(); expect(edit).toBeUndefined(); };
  return { ...f, base: f.ctx, ctx, id: routine.id, now, meanwhile };
}

it.each([false, true])("a routine with a time zone keeps a new name, time and pause that came while its run ended (before the host was told: %s)", async (first) => {
  const t = await made({ daily: "08:30", timeZone: "Europe/Berlin" }, "set", first);
  const fire = () => worker["recipes.routine.fire.v1"]({ routineId: t.id, scheduledFor: Date.parse("2027-01-05T07:30:00.000Z") }, t.ctx);
  await t.meanwhile(() => Promise.resolve(worker["recipes.routine.update.v1"]({ id: t.id, label: "Tidy the inbox", at: "09:15" } as never, t.base)), fire);
  expect(t.now()).toMatchObject({ label: "Tidy the inbox", schedule: { at: "09:15" } });
  // The host has the new time too, not the one of the run that ended.
  expect(JSON.stringify(t.sched.get(t.id))).toContain("15 9 ");
  await t.meanwhile(() => Promise.resolve(worker["recipes.routine.pause.v1"]({ id: t.id }, t.base)), fire);
  expect(t.now().enabled).toBe(false);
  expect(t.sched.get(t.id).enabled).toBe(false);
});

it("any other routine keeps it too, and one deleted in that moment does not come back", async () => {
  const t = await made({ every: "2h" }, "list");
  await t.meanwhile(() => Promise.resolve(worker["recipes.routine.update.v1"]({ id: t.id, label: "Tidy the inbox" } as never, t.base)), () => worker["recipes.routine.fire.v1"]({ routineId: t.id, scheduledFor: Date.now() }, t.ctx));
  expect(t.now().label).toBe("Tidy the inbox");
  t.sched.set(t.id, { ...t.sched.get(t.id), nextAt: 2_000 });
  await t.meanwhile(() => Promise.resolve(worker["recipes.routine.delete.v1"]({ id: t.id }, t.base)), () => worker["recipes.routine.fire.v1"]({ routineId: t.id, scheduledFor: Date.now() }, t.ctx));
  expect(t.now()).toBeUndefined();
});
