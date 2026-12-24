// Who is on the team here, who has Mini open now and what they show (docs/design/collaboration-framework.md, "For agents"). The same
// as the faces in Mini's own window (ui/shell/src/state/peopleHereLogic.ts): the members come from the Portal, and who is here from
// the heartbeats this computer heard (`portal.api` `peopleHere`), which carry no more than each person lets teammates see.
import type { WorkerCtx } from "@mini/sdk/worker";
import { CORE_APP } from "@mini/types/coreRoom";
import { ID } from "@mini/types/discussionIndex";
import { parseSharedItem } from "@mini/types/sharedItem";
import { bounded } from "./core";
import { abouts, type Wrote } from "./teamAbout";
import { TEAM_WORDS, linkTo, placeOf, portal, type Place, type Untrusted } from "./team";
import { statuses, type Says } from "./teamStatus";

export interface TeamPerson {
  name: string;
  /** Only when two people here have one name: what tells them apart in an action that takes a person. */
  email?: string;
  role?: string;
  you?: true;
  /** Mini is open on one of their computers, in this place. Absent for the person the agent works for, and when it is not known. */
  here?: boolean;
  /** The app in front of them, when they show it. */
  app?: string;
  /** The item they have open in it, when it is in this very workspace or project. */
  item?: { app: string; key: string; title: string; link?: string };
  /** What they say of themselves, like "Back on Monday", also while they are away. Never what Mini worked out. */
  status?: Says;
  /** What they wrote about themselves: what they do, how to reach them, their usual hours. */
  about?: Wrote;
}
export interface TeamPeople { place: { kind: Place["kind"]; name: string }; people: TeamPerson[]; total: number; hereNow?: number; gaps: string[]; untrusted: Untrusted }

/** A window tells of itself every 20 seconds: before this long, one may not have been heard yet. */
const HEARD_MS = 25_000;
const enc = encodeURIComponent;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

interface Window { id: string; name: string; app?: string; item?: TeamPerson["item"]; since: number; seenAt: number }

/** One window, checked: a teammate's computer wrote what it shows. */
function windowOf(raw: Record<string, unknown>, at: Place, now: number): Window | null {
  const id = str(raw.id);
  if (!ID.test(id) || id === at.me.id) return null;
  const live = isObj(raw.live) && raw.live.v === 1 ? raw.live : {};
  const app = typeof live.app === "string" && ID.test(live.app) && live.app !== CORE_APP ? live.app : undefined;
  // From the workspace, an item open in one of its projects would not open: only the app is said, as in Mini's window.
  const mine = at.kind === "project" || !raw.projectId;
  const item = app && mine ? parseSharedItem(live) : null;
  return { id, name: str(raw.name) || "A teammate", ...(app ? { app } : {}), ...(app && item ? { item: { app, key: item.key, title: item.title, ...linkTo(at, { app, key: item.key, view: str(live.view) || undefined }) } } : {}), since: Math.min(num(live.since), now), seenAt: num(raw.seenAt) };
}

/** Each person's window they used last. */
export function heardFrom(raw: unknown, at: Place, now: number): Map<string, Window> {
  const best = new Map<string, Window>();
  for (const v of list(raw)) {
    const w = windowOf(v, at, now), was = w && best.get(w.id);
    if (w && (!was || w.since > was.since || (w.since === was.since && w.seenAt > was.seenAt))) best.set(w.id, w);
  }
  return best;
}

interface Member { id: string; name: string; email: string; role: string }
export async function membersOf(ctx: WorkerCtx, path: string): Promise<Member[]> {
  const r = await portal<{ members?: unknown }>(ctx, "GET", `${path}/members`);
  return list(r?.members).flatMap((m) => (ID.test(str(m.userId)) ? [{ id: str(m.userId), name: str(m.name) || str(m.email) || "A teammate", email: str(m.email), role: str(m.role) }] : []));
}

export async function teamPeople(ctx: WorkerCtx, input: { limit?: unknown }): Promise<TeamPeople> {
  const at = await placeOf(ctx), now = Date.now(), gaps: string[] = [];
  const here = ctx.cap<{ listeningSince?: number | null; windows?: unknown }>("portal.api", "peopleHere", {}).catch(() => null);
  const own = membersOf(ctx, `${at.kind}s/${enc(at.id)}`);
  // Everyone in a workspace can open its projects too.
  const around = at.kind === "project" ? membersOf(ctx, `workspaces/${enc(at.workspace)}`).catch(() => { gaps.push("Only the project's own members are listed: this person cannot see who else is in the workspace."); return []; }) : [];
  const said = statuses(ctx, at, now).catch(() => { gaps.push("What people say of themselves could not be read just now."); return new Map<string, Says>(); });
  const wrote = abouts(ctx, at, now).catch(() => { gaps.push("What people wrote about themselves could not be read just now."); return new Map<string, { wrote: Wrote }>(); });
  const [heard, members, more, says, about] = await Promise.all([here, own, around, said, wrote]);

  const people = new Map<string, Member>();
  for (const m of [...members, ...more]) if (!people.has(m.id)) people.set(m.id, m);
  const windows = heardFrom(heard?.windows, at, now);
  // Someone who may look in without being a member, like an admin of the organization.
  for (const w of windows.values()) if (!people.has(w.id)) people.set(w.id, { id: w.id, name: w.name, email: "", role: "" });

  const since = heard?.listeningSince ?? null, sure = since !== null && now - since >= HEARD_MS;
  if (since === null) gaps.push(windows.size ? "Mini has just lost the Portal, so who else is here now is not known." : "Who is here now is not known: Mini is not hearing from the Portal at the moment.");
  else if (!sure) gaps.push("Mini connected to the Portal a moment ago, so someone who is here may not show yet. Ask again in half a minute.");

  const names = new Map<string, number>();
  for (const p of people.values()) names.set(p.name.toLowerCase(), (names.get(p.name.toLowerCase()) ?? 0) + 1);
  const rows = [...people.values()].map((p): TeamPerson => {
    const you = p.id === at.me.id, w = windows.get(p.id), status = says.get(p.id), self = about.get(p.id)?.wrote;
    return {
      name: p.name, ...(p.email && (names.get(p.name.toLowerCase()) ?? 0) > 1 ? { email: p.email } : {}), ...(p.role ? { role: p.role } : {}),
      ...(you ? { you: true as const } : w ? { here: true } : sure ? { here: false } : {}),
      ...(w?.app ? { app: w.app } : {}), ...(w?.item ? { item: w.item } : {}), ...(status ? { status } : {}), ...(self ? { about: self } : {}),
    };
  });
  const rank = (p: TeamPerson) => (p.here ? 0 : p.you ? 1 : 2);
  rows.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return {
    place: { kind: at.kind, name: at.name }, people: rows.slice(0, bounded(input.limit, 100, 1, 200)), total: rows.length,
    ...(sure || windows.size ? { hereNow: windows.size } : {}), gaps, untrusted: TEAM_WORDS,
  };
}
