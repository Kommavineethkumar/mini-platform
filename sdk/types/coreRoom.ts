// Mini's own team rooms, as they travel: what the shell itself shares in a workspace or project (who has what open, the index of
// discussions, the team shelf, who started the place with a set, what changed, what people say of themselves, what they picked of a question's answers, what the team's own words mean, what people wrote about themselves, what a team is working toward and how its weeks went, what somebody asked everybody, its rules and what they did, which made apps belong to which project, which made apps have request forms, which due dates each person was told of) under the app id `core`. The shell and Platform tools read them with this. A teammate's Mini wrote
// what is in them, so a value is checked before it is used (discussionIndex.ts, teamShelf.ts).

/** The app id the rooms are kept under. No installed app has it. */
export const CORE_APP = "core";

export type CoreRoom = "people" | "items" | "shelf" | "starters" | "activity" | "status" | "picks" | "words" | "about" | "goals" | "asked" | "rules" | "ruleruns" | "projectapps" | "forms" | "told";

/** An entry as the Portal answers it. Its value was written by a teammate: check it before use. */
export interface CoreEntry { id: string; value: unknown; seq: number; by: string; at: number }
export interface CoreDoc { head: number; entries: CoreEntry[]; /** Ids that were deleted. */ gone: string[]; /** The room from its start; false when these are only the changes. */ whole: boolean }
export type CoreOp = { op: "set"; id: string; value: unknown; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };
export interface CoreAnswer { applied: { i: number; seq: number }[]; rejected: { i: number; code: string; current?: unknown }[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const entryOf = (id: string, e: Record<string, unknown>): CoreEntry => ({ id, value: e.value, seq: num(e.seq), by: typeof e.by === "string" ? e.by : "", at: num(e.at) });

/** The room as a whole (`entries`), or what changed after `since` (`ops`, also the `data` of a `portal.collab.ops` event). */
export function parseCoreDoc(raw: unknown): CoreDoc {
  const r = isObj(raw) ? raw : {};
  const entries: CoreEntry[] = [], gone: string[] = [];
  if (Array.isArray(r.ops)) {
    for (const o of r.ops) {
      if (!isObj(o) || typeof o.id !== "string") continue;
      if (o.op === "set") entries.push(entryOf(o.id, o)); else if (o.op === "del") gone.push(o.id);
    }
    return { head: num(r.head), entries, gone, whole: false };
  }
  for (const [id, e] of Object.entries(isObj(r.entries) ? r.entries : {})) if (isObj(e) && e.tomb !== true) entries.push(entryOf(id, e));
  return { head: num(r.head), entries, gone, whole: true };
}
