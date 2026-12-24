// What the person says of how things are with them ("Out today", until tomorrow), set or cleared by an agent, and what teammates say
// of themselves (docs/design/collaboration-framework.md, "Status"). The same room, checks and places as the shell's
// (ui/shell/src/state/teamStatus.ts): the workspace they are in first, then their other workspaces in the organization.
import type { WorkerCtx } from "@mini/sdk/worker";
import { CORE_APP, parseCoreDoc, type CoreOp } from "@mini/types/coreRoom";
import { ID } from "@mini/types/discussionIndex";
import { FAR_MS, STATUS_MAX, cleanStatus, endOn, isOver, parseStatus, statusEntryId, statusValue, type End, type TeamStatus } from "@mini/types/teamStatus";
import { coded } from "./core";
import { named, orgPath, placeOf, portal, whereabouts, type Place } from "./team";
import { coverOf } from "./teamCover";
import { agentName } from "./teamWrite";

/** What someone says of themselves. `until` absent: until they clear it. */
export interface Says { text: string; until?: string; via?: string; /** Who looks after their work until then. */ cover?: string }
export interface StatusSet { text: string; until?: string; /** Who looks after their work now. */ cover?: string; /** Who looked after their work and now does not any more. */ coverEnded?: string; workspaces: string[]; notReached?: string[] }

const enc = encodeURIComponent;
/** Workspaces a status goes to at most, the one in front among them, as in Mini's own form. */
const PLACES_MAX = 12;
/** The room is the workspace's, also from a project: whoever is in a project is in its workspace. */
const statusPath = (at: Place, workspace = at.workspace): string => orgPath(at, `collab/workspace/${enc(workspace)}/${CORE_APP}/status`);

const saysOf = (s: TeamStatus): Says => ({ text: s.text, ...(s.until !== undefined ? { until: s.day ?? new Date(s.until).toISOString() } : {}), ...(s.via ? { via: s.via } : {}), ...(s.cover ? { cover: s.cover.name } : {}) });

/** By person, what still counts. */
export const statuses = async (ctx: WorkerCtx, at: Place, now: number): Promise<Map<string, Says>> => new Map((await statusRows(ctx, at, now)).map((s) => [s.who, saysOf(s)]));
export async function statusRows(ctx: WorkerCtx, at: Place, now: number): Promise<TeamStatus[]> {
  const doc = parseCoreDoc(await portal(ctx, "GET", statusPath(at)));
  return doc.entries.map((e) => parseStatus(e, now)).filter((s): s is TeamStatus => s !== null && !isOver(s, now));
}

/** What the person says in a workspace: who covers for them there stands in it, and the card did not say that it goes. */
async function mineNow(ctx: WorkerCtx, at: Place, now: number, workspace = at.workspace): Promise<TeamStatus | null> {
  const e = parseCoreDoc(await portal(ctx, "GET", statusPath(at, workspace))).entries.find((x) => x.id === statusEntryId(at.me.id)), s = e ? parseStatus(e, now) : null;
  return s && !isOver(s, now) ? s : null;
}

/** When it ends, as the approval card showed it. */
function endOf(v: unknown, now: number): End {
  const said = typeof v === "string" ? v.trim() : "";
  if (said === "cleared") return {};
  const day = endOn(said, now);
  if (day) return day;
  // Without a zone, a time is read as another one on another computer.
  const at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(said) ? Date.parse(said) : Number.NaN;
  if (at > now && at - now <= FAR_MS) return { until: at };
  throw coded("invalid_input", "until must be a day after today, like 2026-12-28 (it ends as that day begins), a time to come with its zone, like 2026-12-24T15:00:00+05:30, or cleared. At most a year from now.");
}

interface Places { front: string; others: { id: string; name: string }[] }
/** The workspace they are in by name, and their others here as Mini's form counts them: those they are a member of and may write in. */
async function placesOf(ctx: WorkerCtx, at: Place): Promise<Places> {
  const all = (await whereabouts(ctx)).orgs?.find((o) => o.id === at.org)?.workspaces ?? [];
  const others = all.flatMap((w) => {
    const role = (w as { role?: unknown }).role;
    return typeof w.id === "string" && ID.test(w.id) && w.id !== at.workspace && typeof role === "string" && role && role !== "viewer" && role !== "guest" ? [{ id: w.id, name: named(w.name, "A workspace") }] : [];
  });
  return { front: named(all.find((w) => w.id === at.workspace)?.name, "This workspace"), others: others.slice(0, PLACES_MAX - 1) };
}

/** The workspace they are in decides whether it went through. The others follow, and those that did not are named. */
async function tell(ctx: WorkerCtx, at: Place, op: CoreOp, elsewhere: (was: TeamStatus | null) => CoreOp = () => op): Promise<{ workspaces: string[]; notReached?: string[]; coversThere: string[] }> {
  const session = `platform-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const write = async (workspace: string, say: CoreOp): Promise<boolean> => !!(await portal<{ applied?: unknown[] }>(ctx, "POST", `${statusPath(at, workspace)}/ops`, { session, ops: [say] }))?.applied?.length;
  let ok: boolean;
  try { ok = await write(at.workspace, op); } catch (e) {
    const status = (e as { status?: number }).status;
    throw status === 403 ? coded("forbidden", `${at.me.name} may look at this workspace but not write in it.`) : status === 413 ? coded("conflict", "This workspace cannot hold more statuses.") : e;
  }
  if (!ok) throw coded("not_found", "The Portal did not answer properly. Try again.");
  const places = await placesOf(ctx, at).catch(() => null), others = places?.others ?? [];
  // Somebody may look after their work in another workspace too: what stands there decides, and it is not changed unread.
  const coversThere: string[] = [];
  const went = await Promise.all(others.map(async (p) => {
    try {
      const was = await mineNow(ctx, at, Date.now(), p.id), say = elsewhere(was);
      if (!(await write(p.id, say))) return false;
      if (was?.cover && !(say.op === "set" && (say.value as { cover?: { id?: unknown } }).cover?.id === was.cover.id)) coversThere.push(`${was.cover.name} in ${p.name}`);
      return true;
    } catch { return false; }
  }));
  const missed = places ? others.filter((_, i) => !went[i]).map((p) => p.name) : ["Their other workspaces"];
  return { workspaces: [places?.front ?? "This workspace", ...others.filter((_, i) => went[i]).map((p) => p.name)], coversThere, ...(missed.length ? { notReached: missed } : {}) };
}

/** Everybody who covered and does not any more, as the person is told it: "Ben, Cy in Design". */
const endedOf = (here: string | undefined, there: string[]): { coverEnded?: string } => (here || there.length ? { coverEnded: [...(here ? [here] : []), ...there].join(", ") } : {});

export async function setStatus(ctx: WorkerCtx, input: { text?: unknown; until?: unknown; cover?: unknown; note?: unknown }): Promise<StatusSet> {
  const now = Date.now(), text = cleanStatus(input.text);
  // The person said yes to these very words.
  if (!text || typeof input.text !== "string" || text !== input.text.trim()) throw coded("invalid_input", `text must be one line of 1 to ${STATUS_MAX} characters, without hidden ones.`);
  const end = endOf(input.until, now);
  if (input.cover === undefined && input.note !== undefined) throw coded("invalid_input", "note is for whoever covers. Name them in cover.");
  if (input.cover !== undefined && end.until === undefined) throw coded("invalid_input", "Say until when somebody covers: until must be a day or a time.");
  const at = await placeOf(ctx), via = agentName(ctx.actor), said = { text, at: now, ...end, ...(via ? { via } : {}) };
  // Other words with the same end leave the cover, as in Mini's own form, in each workspace the one who covers there.
  const [was, asked] = await Promise.all([mineNow(ctx, at, now), input.cover === undefined ? null : coverOf(ctx, at, input.cover, input.note)]);
  const cover = asked ?? (was?.cover && was.until === end.until ? was.cover : undefined);
  const op = (s: Parameters<typeof statusValue>[0]): CoreOp => ({ op: "set", id: statusEntryId(at.me.id), value: statusValue(s) });
  const { coversThere, ...done } = await tell(ctx, at, op({ ...said, ...(cover ? { cover } : {}) }), (there) => op({ ...said, ...(there?.cover && there.until === end.until ? { cover: there.cover } : {}) }));
  return { text, ...(cover ? { cover: cover.name } : {}), ...endedOf(was?.cover && was.cover.id !== cover?.id ? was.cover.name : undefined, coversThere), ...(end.until !== undefined ? { until: end.day ?? new Date(end.until).toISOString() } : {}), ...done };
}

export async function clearStatus(ctx: WorkerCtx): Promise<{ cleared: true; coverEnded?: string; workspaces: string[]; notReached?: string[] }> {
  const at = await placeOf(ctx), was = await mineNow(ctx, at, Date.now());
  const { coversThere, ...done } = await tell(ctx, at, { op: "del", id: statusEntryId(at.me.id) });
  return { cleared: true, ...endedOf(was?.cover?.name, coversThere), ...done };
}
