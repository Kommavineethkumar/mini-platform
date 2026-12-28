// Looking after the work of a teammate who is away, for an agent (docs/design/project-starters.md, "While you are away"): who may be
// asked to, what the person looks after now and what of it cannot wait, and what was kept for them while they were away themselves,
// and one line more for whoever is away now. The same entries as Mini's own form and Home (ui/shell/src/state/coverStore.ts). The cover
// itself is said with the status.
import type { WorkerCtx } from "@mini/sdk/worker";
import { CORE_APP, parseCoreDoc } from "@mini/types/coreRoom";
import { BACK_MAX, NOTE_MAX, backId, backValue, cleanLines, dayOf, parseBack, type Back, type Cover } from "@mini/types/teamStatus";
import { coded } from "./core";
import { membersOf, orgPath, personNamed, placeOf, portal, type Place } from "./team";
import { statusRows } from "./teamStatus";
import { agentName } from "./teamWrite";

const enc = encodeURIComponent;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Whoever is in the workspace, or in the project the person is in: a project lists only those who were added to it. */
export const everybody = async (ctx: WorkerCtx, at: Place) => (await Promise.all([...new Set([`${at.kind}s/${enc(at.id)}`, `workspaces/${enc(at.workspace)}`])].map((p) => membersOf(ctx, p)))).flat();

const guestsOf = (ctx: WorkerCtx, at: Place): Promise<string[]> => portal<{ members?: unknown }>(ctx, "GET", orgPath(at, "members?role=guest"))
  .then((r) => (Array.isArray(r?.members) ? r.members.filter(isObj) : []).flatMap((m) => (m.role === "guest" && typeof m.userId === "string" ? [m.userId] : [])), () => []);

/** Who was asked for by name, when they can do it: they have to be here and allowed to change things. */
export async function coverOf(ctx: WorkerCtx, at: Place, who: unknown, note: unknown): Promise<Cover> {
  const about = note === undefined ? "" : cleanLines(note, NOTE_MAX);
  if (note !== undefined && (typeof note !== "string" || [...note.trim()].length > NOTE_MAX)) throw coded("invalid_input", `note must be at most ${NOTE_MAX} characters.`);
  const to = await personNamed(ctx, at, who);
  if (to.id === at.me.id) throw coded("invalid_input", `That is ${at.me.name}, who is away. Name a teammate.`);
  // The status that names them is the workspace's: somebody who was added to a project alone would never see it.
  const here = (await membersOf(ctx, `workspaces/${enc(at.workspace)}`)).find((m) => m.id === to.id);
  if (!here) throw coded("invalid_input", `${to.name} is not in this workspace, so they cannot look after what is in it.`);
  if (here.role === "viewer") throw coded("invalid_input", `${to.name} may look at this workspace but not change things in it. Name somebody else.`);
  // The workspace calls a guest a member. When the guests cannot be read, the person still reads whom it named.
  if ((await guestsOf(ctx, at)).includes(to.id)) throw coded("invalid_input", `${to.name} is a guest here, so they may look but not change things. Name somebody else.`);
  return { ...to, ...(about ? { note: about } : {}) };
}

/** The workspace's room, also from a project: what is kept for people for when they are back. */
const roomOf = (at: Place): string => orgPath(at, `collab/workspace/${enc(at.workspace)}/${CORE_APP}/starters`);
const kept = async (ctx: WorkerCtx, at: Place): Promise<Back[]> => parseCoreDoc(await portal(ctx, "GET", roomOf(at))).entries.flatMap((e) => parseBack(e) ?? []);

/** Somebody whose work the person looks after while they are away. */
export interface CoverFor { id: string; name: string; says: string; until?: string; note?: string; /** What the person keeps for them so far. Absent also when it could not be read. */ kept?: string; /** Theirs in this workspace that is due before they are back, as the Portal lists it, the earliest first. */ due: Record<string, unknown>[] }
export async function coverFor(ctx: WorkerCtx, at: Place, now: number): Promise<CoverFor[]> {
  const away = (await statusRows(ctx, at, now)).filter((s) => s.cover?.id === at.me.id);
  if (!away.length) return [];
  const [all, notes] = await Promise.all([everybody(ctx, at).catch(() => []), kept(ctx, at).catch(() => [])]), names = new Map(all.map((m) => [m.id, m.name])), mine = new Map(notes.filter((b) => b.by.id === at.me.id).map((b) => [b.to, b.words]));
  return Promise.all(away.map(async (s) => {
    const raw = (await portal<{ tasks?: unknown }>(ctx, "GET", orgPath(at, `tasks?assignee=${enc(`user:${s.who}`)}`)))?.tasks, back = s.day ?? (s.until === undefined ? undefined : dayOf(s.until));
    const due = (Array.isArray(raw) ? raw.filter(isObj) : []).filter((t) => t.done !== true && t.workspaceId === at.workspace && typeof t.due === "string" && (back === undefined || t.due < back));
    return { id: s.who, name: names.get(s.who) ?? "A teammate", says: s.text, ...(s.until === undefined ? {} : { until: s.day ?? new Date(s.until).toISOString() }), ...(s.cover?.note ? { note: s.cover.note } : {}), ...(mine.has(s.who) ? { kept: mine.get(s.who) } : {}), due: due.sort((a, b) => String(a.due).localeCompare(String(b.due))) };
  }));
}

/** What those who looked after the person's work wrote down for them. It stays until they say in Mini that they have read it. */
export interface LeftForYou { from: string; /** The agent that wrote it for them. */ via?: string; at: string; text: string }
export async function leftForYou(ctx: WorkerCtx, at: Place, by: string | null): Promise<LeftForYou[]> {
  return (await kept(ctx, at)).filter((b) => b.to === at.me.id && (!by || b.by.id === by)).sort((a, b) => b.at - a.at).map((b) => ({ from: b.by.name, ...(b.via ? { via: b.via } : {}), at: new Date(b.at).toISOString(), text: b.words }));
}

export interface Noted { kept: true; for: string; /** When they are back, as they said it. */ until?: string; /** All that is kept for them now, with the lines that were there. */ text: string }
/** Add to what the person keeps for somebody whose work they look after. What stands there stays, in the person's words or an agent's. */
export async function noteForAway(ctx: WorkerCtx, input: { to?: unknown; text?: unknown }): Promise<Noted> {
  const text = typeof input.text === "string" ? cleanLines(input.text, BACK_MAX) : "";
  if (!text || [...(input.text as string).trim()].length > BACK_MAX) throw coded("invalid_input", `text must be what they should know, in 1 to ${BACK_MAX} characters.`);
  const at = await placeOf(ctx), now = Date.now(), to = await personNamed(ctx, at, input.to), away = (await statusRows(ctx, at, now)).find((s) => s.who === to.id && s.cover?.id === at.me.id);
  if (!away) throw coded("invalid_input", `${at.me.name} does not look after ${to.name}'s work now, so there is no such note. Send ${to.name} a message instead.`);
  // Written twice at once, by an agent and in Mini, the later one is added to what the first left.
  for (let tries = 0; tries < 3; tries++) {
    const was = (await kept(ctx, at)).find((b) => b.to === to.id && b.by.id === at.me.id), all = was ? `${was.words}\n${text}` : text;
    // Asked for a second time after an answer that was lost: it stands there already.
    const there = was && `\n${was.words}\n`.includes(`\n${text}\n`);
    if (!there && [...all].length > BACK_MAX) throw coded("invalid_input", `A note holds ${BACK_MAX} characters, and ${[...(was?.words ?? "")].length} of them are used. Make it shorter, or send ${to.name} a message.`);
    const done = { kept: true as const, for: to.name, ...(away.until === undefined ? {} : { until: away.day ?? new Date(away.until).toISOString() }), text: there ? was.words : all };
    if (there) return done;
    let r: { applied?: unknown[] } | null;
    try {
      r = await portal<{ applied?: unknown[] }>(ctx, "POST", `${roomOf(at)}/ops`, { session: `platform-back-${now.toString(36)}`, ops: [{ op: "set", id: backId(to.id, at.me.id), value: backValue(all, at.me.name, agentName(ctx.actor)), ifSeq: was?.seq ?? 0 }] });
    } catch (e) {
      const status = (e as { status?: number }).status;
      throw status === 403 ? coded("forbidden", `${at.me.name} may look at this workspace but not write in it.`) : status === 413 ? coded("conflict", "This workspace cannot hold more notes.") : e;
    }
    if (r?.applied?.length) return done;
  }
  throw coded("conflict", "The note was changed again and again meanwhile. Try once more.");
}
