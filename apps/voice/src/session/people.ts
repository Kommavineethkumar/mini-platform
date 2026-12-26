// The people of the workspace Voice is open in, as Board lists them: the way every app here that gives something to somebody finds
// them. Read only when a person is about to be picked, and kept nowhere.
import type { Mini } from "@mini/sdk";
import { readPeople, type Person } from "../core/people";

const PEOPLE = "teamboard.project.people.v1";

/** Null without Board, or when it cannot say. */
export async function askPeople(mini: Pick<Mini, "actions" | "invoke">, me: string): Promise<Person[] | null> {
  try {
    const all = await mini.actions.list({ ids: [PEOPLE] });
    if (!Array.isArray(all) || !all.some((a: { id?: unknown }) => a?.id === PEOPLE)) return null;
    const r = await mini.invoke(PEOPLE, {});
    return r.status === "ok" ? readPeople(r.output, me) : null;
  } catch { return null; }
}
