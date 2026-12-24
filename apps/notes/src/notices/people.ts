// Who is in the team, as far as Notes can tell. Read only when a person is about to be picked.
import { mini } from "@mini/sdk";
import type { Author } from "../comments/model";

const PEOPLE = "teamboard.project.people.v1";
/** The team as Board lists it; null without Board, or when it cannot say. Then only the people Notes has met can be offered. */
export async function askBoard(): Promise<Author[] | null> {
  try {
    const got = await mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {});
    if (!Array.isArray(got?.actions) || !got.actions.some((a) => a?.id === PEOPLE)) return null;
    const r = await mini.invoke(PEOPLE, {});
    const list = r.status === "ok" ? (r.output as { people?: unknown } | null)?.people : null;
    return Array.isArray(list) ? list.flatMap((p: { id?: unknown; name?: unknown } | null) => (typeof p?.id === "string" && typeof p.name === "string" && p.name.trim() ? [{ id: p.id, name: p.name }] : [])) : null;
  } catch { return null; }
}
