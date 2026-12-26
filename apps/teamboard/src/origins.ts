// Where tasks of a personal board came from, as this device keeps it beside them (useArrivals.ts writes it, never on a task): the
// key, and which tasks were made of one note, canvas, session or thing of another app. Pure, and shared with the worker.
import { thingIn } from "./taskLinks";
import { isSame, type Asked } from "./workTasks";

export const ORIGINS = "teamboard.from";

/** The tasks that were made of what is asked about, by its app's id and the way back it gave. */
export function sentBy(raw: unknown, asked: Asked): string[] {
  return (Array.isArray(raw) ? raw : []).flatMap((row): string[] => {
    const [id, from] = Array.isArray(row) ? row : [];
    const thing = typeof id === "string" ? thingIn(from?.app, from?.back) : null;
    return thing && isSame(thing, asked) ? [id] : [];
  });
}
