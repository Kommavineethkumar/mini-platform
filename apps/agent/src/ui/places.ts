// The person's workspaces and projects as the host lists them (`storage.person/contexts`, which the project picker reads too), kept
// per view so a menu that asks again has the last list at once. A host that cannot list them has none.
import { readPlaces, type AskPlace } from "../core/askElsewhere";
import type { Controller } from "./controller";

type Ctl = Pick<Controller, "mini">;
const kept = new WeakMap<Ctl, readonly AskPlace[]>();

/** The list read last, before anything is asked. */
export const placesKept = (c: Ctl): readonly AskPlace[] => kept.get(c) ?? [];

const WAIT_MS = 3000;
/** The list as it is now, or the last one when the host does not say in a few seconds. Never rejects. */
export async function placesOf(c: Ctl): Promise<readonly AskPlace[]> {
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    const wait = new Promise<never>((_, no) => { late = setTimeout(() => no(new Error("slow")), WAIT_MS); });
    kept.set(c, readPlaces(await Promise.race([c.mini.cap("storage.person", "contexts", {}), wait])));
  } catch { /* an older host, or a slow one */ }
  clearTimeout(late);
  return placesKept(c);
}
