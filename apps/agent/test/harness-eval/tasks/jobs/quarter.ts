/** A job across apps about a routine that comes round four times a year: made beside two other things, then moved to another time. */
import { changed, check, finished } from "../checks";
import type { Job } from "../jobs";

interface Kept { label: string; schedule: Record<string, unknown> }

export const JOBS: Job[] = [{
  // The day of the month alone would run it every month, and moving it to another time must not lose the months.
  id: "papers every quarter, then an hour earlier", live: true,
  says: [
    "I paid the accountant 4500 today. Put that in my spending, write \"ask her about the new form\" in my notes, and from April on run my recipe Quarter papers every quarter, on the first Monday at 10.",
    "Make that nine o'clock instead.",
  ],
  did: [["recipes.save.v1", { recipe: { title: "Quarter papers", description: "Gather the papers for the accountant", prompt: "List what the accountant needs for the last quarter." } }]],
  play: [function* (m) {
    const found = yield* m.use("recipes.find.v1", { want: "Quarter papers" }), id = yield* m.read(found, /"id":\s*"([^"]+)"[^{}]*"title":\s*"Quarter papers"/, "Quarter papers");
    yield* m.all([
      { action: "spending.add.v1", input: { amount: 4500, what: "Accountant" } },
      { action: "notes.create.v1", input: { text: "Ask her about the new form" } },
      { action: "recipes.routine.create.v1", input: { recipeId: id, monthly: "first monday", months: 3, from: "2026-04-01", at: "10:00" } },
    ]);
    yield* m.say("The 4500 and your note are written down, and Quarter papers runs every 3 months on the first Monday at 10:00, from 6 April.");
  }, function* (m) {
    const id = yield* m.recall(/"routine":\s*\{\s*"id":\s*"([^"]+)"/);
    yield* m.use("recipes.routine.update.v1", { id, at: "09:00" });
    yield* m.say("It runs at 09:00 now, still every 3 months on the first Monday.");
  }],
  check: async (w, e) => {
    const { routines } = await w.see("recipes.routine.list.v1") as { routines: Kept[] }, s = routines[0]?.schedule ?? {};
    return [
      finished(e),
      check("one routine, every 3 months on the first Monday at 09:00, counted from April", routines.length === 1 && s.kind === "monthly" && s.on === "first monday" && s.every === 3 && s.date === "2026-04-01" && s.at === "09:00", JSON.stringify(s)),
      check("4500 is written down", (await w.see("spending.month.v1")).total === 4500),
      changed(w, 4),
    ];
  },
}];
