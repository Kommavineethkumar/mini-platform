/**
 * "Undo all" after a job: every way back that the apps gave, used from the last change to the first, as the person's Undo does it.
 * It has to leave each app as it was before the job, or an undo lost something or did nothing.
 */
import { undoHintOf } from "../../../src/core/undo-hint";
import { type Check, check } from "./checks";
import { checkInput } from "./host-rules";
import { refuse } from "./refuse";
import type { WholeMini } from "./whole";

type Obj = Record<string, unknown>;
/** What a person looks at in each app that a job can change. */
const LOOKS: Record<string, Obj[]> = {
  "belongings.list.v1": [{}], "bills.list.v1": [{}], "builder.kit.list.v1": [{}], "canvas.boards.list.v1": [{}], "capital.hour.list.v1": [{}], "capital.backlog.list.v1": [{}], "capital.review.list.v1": [{}], "capital.project.list.v1": [{}], "chores.list.v1": [{}], "countdowns.list.v1": [{}], "creative.sessions.find.v1": [{}], "creative.outcomes.list.v1": [{}], "cookbook.shopping.list.v1": [{}], "cookbook.week.get.v1": [{ from: "2026-03-12" }], "flashcards.decks.list.v1": [{}],
  "habits.list.v1": [{}], "invoices.list.v1": [{}], "invoices.quote.list.v1": [{}], "invoices.repeat.list.v1": [{}], "keepintouch.people.export.v1": [{}], "notes.list.v1": [{}], "platform.reminder.list.v1": [{}], "qrcodes.list.v1": [{}], "recipes.list.v1": [{ category: "mine" }], "recipes.routine.list.v1": [{}], "schedule.events.list.v1": [{ from: "2026-03-01", to: "2026-03-31" }, { from: "2026-04-01", to: "2026-04-30" }, { from: "2026-05-01", to: "2026-05-31" }], "sharedcosts.balances.v1": [{}],
  "spending.month.v1": [{}], "teamboard.tasks.list.v1": [{}], "trips.list.v1": [{}], "trips.export.v1": [{}], "vehicles.list.v1": [{}], "vehicles.export.v1": [{}], "watchread.list.v1": [{}], "workouts.export.v1": [{}], "workouts.plan.list.v1": [{}],
};
/** When something was touched or looked at, how many are in a bin, and that a first amount settled the currency: none of it is what the person keeps. */
const ASIDE = new Set(["now", "updatedAt", "editedBy", "deleted", "decided", "undo", "lastImport"]);
const kept = (v: unknown): unknown => (Array.isArray(v) ? v.map(kept) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !ASIDE.has(k)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, kept(x)])) : v);

/** Each app as it is now, by the action that shows it, and the files. */
export async function lookOver(w: WholeMini): Promise<Map<string, string>> {
  // Files' own bin stays when a file is brought back or taken away.
  const out = new Map([["files", JSON.stringify([[...w.files], [...w.folders]].map((all) => all.filter((x) => !String([x].flat()[0]).startsWith(".mini-trash")).sort()))]]);
  for (const [action, inputs] of Object.entries(LOOKS)) for (const input of inputs) out.set(`${action} ${JSON.stringify(input)}`, JSON.stringify(kept(await w.see(action, input).catch((e: Error) => e.message))));
  const { dishes = [] } = await w.see<{ dishes?: { id: string }[] }>("cookbook.dishes.search.v1");
  // A calendar file says when it was written.
  for (const [k, v] of out) out.set(k, v.replace(/DTSTAMP:\w+/g, ""));
  if (dishes.length) out.set("dishes", JSON.stringify(kept(await w.see("cookbook.dishes.export.v1", { ids: dishes.map((d) => d.id) }))));
  return out;
}

/** What differs, each from a little before the place where it does. */
export function differences(was: ReadonlyMap<string, string>, now: ReadonlyMap<string, string>): string[] {
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((k) => {
    const a = was.get(k) ?? "", b = now.get(k) ?? "", i = [...a].findIndex((c, n) => c !== b[n]), at = Math.max(0, (i < 0 ? a.length : i) - 60);
    return a === b ? [] : [`${k}: was ${a.slice(at, at + 160)}, is ${b.slice(at, at + 160)}`];
  });
}

/** An app's answer can carry the call that takes it back. The host has to take that call as it is given, or Undo does nothing. */
export const notTaken = (w: WholeMini): string[] => w.undos.flatMap(({ of, action, input }) => {
  if (!undoHintOf({ undo: { action, input } })) return [`${of}: the Agent does not offer this undo: ${JSON.stringify(input).slice(0, 200)}`];
  try { checkInput(w.actions.find((a) => a.id === action) ?? refuse("not_found", `there is no ${action}`), input); return []; } catch (e) { return [`${of}: ${(e as Error).message}`]; }
});

/** Uses every way back that was not used yet, the last one first. Returns those that did not work, each in a line. */
export async function takeAllBack(w: WholeMini): Promise<string[]> {
  const left = w.undos.filter((u) => !u.used).reverse(), failed: string[] = [];
  for (const { of, action, input } of left) {
    try {
      const r = (await w.asAgent(action, input)) as { removed?: boolean; message?: string } | null;
      if (r?.removed === false) failed.push(`${of}: ${r.message}`);
    } catch (e) { failed.push(`${of}: ${(e as Error).message}`); }
  }
  return failed;
}

export async function takenBack(w: WholeMini, was: ReadonlyMap<string, string>): Promise<Check> {
  const failed = await takeAllBack(w), wrong = [...failed, ...differences(was, await lookOver(w))];
  return check("all of it can be taken back, which leaves every app as it was", wrong.length === 0, wrong);
}
