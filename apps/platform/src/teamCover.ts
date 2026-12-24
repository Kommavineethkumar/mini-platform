// Looking after the work of a teammate who is away, for an agent (docs/design/project-starters.md, "While you are away"): who may be
// asked to, what the person looks after now and what of it cannot wait, and what was kept for them while they were away themselves.
// The same entries as Mini's own form and Home (ui/shell/src/state/coverStore.ts). Reads only: the cover is said with the status.
import type { WorkerCtx } from "@mini/sdk/worker";
import { CORE_APP, parseCoreDoc } from "@mini/types/coreRoom";
import { cleanLines, dayOf, parseBack, NOTE_MAX, type Cover } from "@mini/types/teamStatus";
import { coded } from "./core";
import { membersOf, orgPath, personNamed, portal, type Place } from "./team";
import { statusRows } from "./teamStatus";

const enc = encodeURIComponent;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Whoever is in the workspace, or in the project the person is in: a project lists only those who were added to it. */
const everybody = async (ctx: WorkerCtx, at: Place) => (await Promise.all([...new Set([`${at.kind}s/${enc(at.id)}`, `workspaces/${enc(at.workspace)}`])].map((p) => membersOf(ctx, p)))).flat();

/** Who was asked for by name, when they can do it: they have to be here and allowed to change things. */
export async function coverOf(ctx: WorkerCtx, at: Place, who: unknown, note: unknown): Promise<Cover> {
  const about = note === undefined ? "" : cleanLines(note, NOTE_MAX);
  if (note !== undefined && (typeof note !== "string" || [...note.trim()].length > NOTE_MAX)) throw coded("invalid_input", `note must be at most ${NOTE_MAX} characters.`);
  const to = await personNamed(ctx, at, who);
  if (to.id === at.me.id) throw coded("invalid_input", `That is ${at.me.name}, who is away. Name a teammate.`);
  const here = (await everybody(ctx, at)).find((m) => m.id === to.id);
  if (!here) throw coded("invalid_input", `${to.name} is not in this workspace, so they cannot look after what is in it.`);
  if (here.role === "viewer") throw coded("invalid_input", `${to.name} may look at this workspace but not change things in it. Name somebody else.`);
  return { ...to, ...(about ? { note: about } : {}) };
}

/** Somebody whose work the person looks after while they are away. */
export interface CoverFor { id: string; name: string; says: string; until?: string; note?: string; /** Theirs in this workspace that is due before they are back, as the Portal lists it, the earliest first. */ due: Record<string, unknown>[] }
export async function coverFor(ctx: WorkerCtx, at: Place, now: number): Promise<CoverFor[]> {
  const away = (await statusRows(ctx, at, now)).filter((s) => s.cover?.id === at.me.id);
  if (!away.length) return [];
  const names = new Map((await everybody(ctx, at).catch(() => [])).map((m) => [m.id, m.name]));
  return Promise.all(away.map(async (s) => {
    const raw = (await portal<{ tasks?: unknown }>(ctx, "GET", orgPath(at, `tasks?assignee=${enc(`user:${s.who}`)}`)))?.tasks, back = s.day ?? (s.until === undefined ? undefined : dayOf(s.until));
    const due = (Array.isArray(raw) ? raw.filter(isObj) : []).filter((t) => t.done !== true && t.workspaceId === at.workspace && typeof t.due === "string" && (back === undefined || t.due < back));
    return { id: s.who, name: names.get(s.who) ?? "A teammate", says: s.text, ...(s.until === undefined ? {} : { until: s.day ?? new Date(s.until).toISOString() }), ...(s.cover?.note ? { note: s.cover.note } : {}), due: due.sort((a, b) => String(a.due).localeCompare(String(b.due))) };
  }));
}

/** What those who looked after the person's work wrote down for them. It stays until they say in Mini that they have read it. */
export interface LeftForYou { from: string; at: string; text: string }
export async function leftForYou(ctx: WorkerCtx, at: Place, by: string | null): Promise<LeftForYou[]> {
  const doc = parseCoreDoc(await portal(ctx, "GET", orgPath(at, `collab/workspace/${enc(at.workspace)}/${CORE_APP}/starters`)));
  return doc.entries.map(parseBack).filter((b) => b !== null && b.to === at.me.id && (!by || b.by.id === by)).map((b) => b as NonNullable<typeof b>).sort((a, b) => b.at - a.at).map((b) => ({ from: b.by.name, at: new Date(b.at).toISOString(), text: b.words }));
}
