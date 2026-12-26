// What each guest of an organisation can open, and what ending it comes to (docs/design/collaboration-framework.md, "Guests"). Pure.
// The Portal decides who sees what: somebody added to a workspace sees everything in it, and somebody added to a project sees that
// project. A guest is added to places one by one, so nobody sees the whole of it from inside any one of them.
// guestsStore.ts reads the lists and frame/GuestsDialog.tsx shows them.
import type { Member } from "./newHere";

/** A workspace, or a project in one, that people are added to. */
export interface Place { kind: "workspace" | "project"; id: string; name: string; /** The workspace it is in; its own for a workspace. */ ws: string; wsName: string }
/** A place a guest is on the list of, with the role they have there. */
export interface Stay { place: Place; role: string }
export interface Guest { id: string; name: string; stays: Stay[] }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const rows = (v: unknown, key: string): Record<string, unknown>[] => { const l = rec(v)[key]; return Array.isArray(l) ? l.map(rec) : []; };
const named = (r: Record<string, unknown>): { id: string; name: string } | null => (typeof r.id === "string" && r.id && typeof r.name === "string" && r.name.trim() ? { id: r.id, name: r.name.trim() } : null);

/** Every place of one organisation, from the Portal's own answer to "who am I": all of them for whoever runs it. Each workspace, then its projects. */
export function placesOf(me: unknown, org: string): Place[] {
  const own = rows(me, "orgs").find((o) => o.id === org);
  return rows(own, "workspaces").flatMap((w) => {
    const ws = named(w);
    if (!ws) return [];
    const inside = rows(w, "projects").flatMap((p): Place[] => { const it = named(p); return it ? [{ kind: "project", ...it, ws: ws.id, wsName: ws.name }] : []; });
    return [{ kind: "workspace" as const, ...ws, ws: ws.id, wsName: ws.name }, ...inside];
  });
}

/** Every guest with the places they are in, by name. Somebody on their way out reaches nothing any more, so they are left out. */
export function guestsIn(guests: readonly Member[], leaving: ReadonlySet<string>, lists: readonly { place: Place; members: readonly Member[] }[]): Guest[] {
  return guests.filter((g) => g.name.trim() && !leaving.has(g.userId)).map((g) => ({
    id: g.userId, name: g.name.trim(),
    stays: lists.flatMap(({ place, members }) => { const m = members.find((x) => x.userId === g.userId); return m ? [{ place, role: m.role }] : []; }),
  })).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** Whether they would see a project without being added to it, since they are in its workspace. */
export const covered = (g: Guest, p: Place): boolean => p.kind === "project" && g.stays.some((s) => s.place.kind === "workspace" && s.place.id === p.ws);
/** What a place is, under its name. */
export const placeWords = (g: Guest, p: Place): string =>
  (p.kind === "workspace" ? "This workspace, and every project in it" : covered(g, p) ? `Project in ${p.wsName}, which they are in as well` : `Project in ${p.wsName}`);

const words = new Intl.ListFormat("en");
/** A few names, and how many more there are. */
const few = (names: string[]): string => words.format(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names);

export function guestSummary(guests: readonly Guest[], org: string): string {
  const n = guests.length, some = guests.filter((g) => g.stays.length).length;
  if (!n) return `${org} has no guests.`;
  const all = `${org} has ${n === 1 ? "1 guest" : `${n} guests`}.`;
  if (some === n) return all;
  return `${all} ${some ? `${some} of them ${some === 1 ? "is" : "are"} in a workspace or project.` : n === 1 ? "They are in no workspace or project." : "None of them is in a workspace or project."}`;
}

export function findGuests(guests: readonly Guest[], q: string): Guest[] {
  const want = q.toLowerCase().split(/\s+/).filter(Boolean);
  return guests.filter((g) => { const t = [g.name, ...g.stays.map((s) => `${s.place.name} ${s.place.wsName}`)].join(" ").toLowerCase(); return want.every((w) => t.includes(w)); });
}

/** What it means to take a guest out of some of the places they are in. What stays open to them is said, since it is not over then. */
export function endMeans(g: Guest, ends: readonly Stay[], org: string): { title: string; body: string; confirm: string } {
  const gone = new Set(ends), left = g.stays.filter((s) => !gone.has(s));
  if (!left.length && ends.length > 1) {
    return { title: `Take ${g.name} out of everything?`, body: `${g.name} can no longer open ${few(ends.map((s) => s.place.name))}. They are still a guest of ${org}, so they can be added again.`, confirm: "Take out" };
  }
  const p = ends[0].place, still = left.filter((s) => s.place.ws === p.ws && s.place.kind === "project").map((s) => s.place.name);
  const body = p.kind === "workspace"
    ? `${g.name} can no longer open it, or the projects in it${still.length ? ` other than ${few(still)}, which they were added to by name` : ""}.`
    : `${g.name} can no longer open it, or anything shared in it.`;
  return { title: `Take ${g.name} out of ${p.name}?`, body, confirm: "Take out" };
}
/** What the toast says once it is done. */
export const endDone = (g: Guest, ends: readonly Stay[]): string => `${g.name} is out of ${few(ends.map((s) => s.place.name))}`;
