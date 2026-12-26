// Taking something of an app's own to another of the person's places (docs/CONTRACT.md § 5, `places.take`): who may ask, where it may
// go, in which order the places are offered, and the words of the dialog. Pure; state/takeStore.ts does it and frame/TakeDialog.tsx
// draws it. The app is never told which places there are, nor which one was chosen.
import { capabilitiesFor, effectiveRole, type Context, type ContextsTree } from "@mini/types";
import type { TakeAsk, TakeWhat } from "@mini/types/places";
import { otherPlaces, type Place } from "./elsewhere";
import { CREATIVE_APP } from "./labs";

/** The apps that may ask. Adding one is a deliberate step, taken in review and written down in CONTRACT § 5, as for `places.read`. */
const TAKERS: ReadonlySet<string> = new Set([CREATIVE_APP]);
export const mayTakeFrom = (appId: string): boolean => TAKERS.has(appId);

/** The person can add things in `context`: always in a workspace of their own, in a team's by the role the portal gave them there. */
export function canWriteIn(tree: ContextsTree, context: Context): boolean {
  if (!context.account) return tree.local.some((w) => w.id === context.workspace);
  const org = tree.accounts.find((a) => a.id === context.account)?.orgs.find((o) => o.id === context.org);
  const ws = org?.workspaces.find((w) => w.id === context.workspace);
  const project = context.project ? ws?.projects.find((p) => p.id === context.project) : undefined;
  if (!org || !ws || (context.project && !project)) return false;
  const kind = context.project ? "project" : "workspace";
  return capabilitiesFor(effectiveRole({ org: org.role, workspace: ws.role, project: project?.role }, kind), kind).canWrite;
}

/**
 * Whether what is taken may go from `from` to `to`. A shape holds nothing anybody wrote, so it goes anywhere. Words written in a
 * team's place never leave its organisation through this; words from a workspace of the person's own are theirs to take anywhere.
 */
export function mayGo(carries: TakeAsk["carries"], from: Context, to: Context): boolean {
  if (carries === "shape" || !from.account) return true;
  return !!from.org && to.account === from.account && to.org === from.org;
}

/** What the view opens with in `to`: the names people gave go along only where their words may. */
export const takeParams = (ask: Pick<TakeAsk, "params" | "withWords">, from: Context, to: Context): Record<string, unknown> =>
  (ask.withWords && mayGo("words", from, to) ? ask.withWords : ask.params);

/** Names a place on this device, for the places taken to last: ids only. */
export const placeKey = (c: Context): string => [c.account ?? "", c.org ?? "", c.workspace, c.project ?? ""].join("|");
export const placeName = (p: Place): string => p.label.project ?? p.label.workspace;

export interface TakePlaces {
  places: Place[];
  /** The organisation whose rule left places out; absent when it left out none. */
  stays?: string;
}

/** Where it may go from `from`: the places taken to last first, then the projects of the same workspace, then the rest by name. */
export function takePlaces(tree: ContextsTree | null, from: Context, carries: TakeAsk["carries"], last: readonly string[] = []): TakePlaces {
  if (!tree) return { places: [] };
  const writable = otherPlaces(tree, from).filter((p) => canWriteIn(tree, p.context));
  const places = writable.filter((p) => mayGo(carries, from, p.context));
  const rank = (p: Place): number => {
    const at = last.indexOf(placeKey(p.context));
    if (at >= 0) return at;
    return last.length + (p.kind === "project" && p.context.workspace === from.workspace ? 0 : 1);
  };
  places.sort((a, b) => rank(a) - rank(b) || placeName(a).localeCompare(placeName(b)) || a.label.workspace.localeCompare(b.label.workspace));
  if (places.length === writable.length) return { places };
  const org = tree.accounts.find((a) => a.id === from.account)?.orgs.find((o) => o.id === from.org);
  return { places, stays: org?.name ?? "this organisation" };
}

/** The places whose names hold every word typed. */
export function findPlaces(places: readonly Place[], typed: string): Place[] {
  const words = typed.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return places.filter((p) => { const all = [p.label.project, p.label.workspace, p.label.org].join(" ").toLocaleLowerCase(); return words.every((w) => all.includes(w)); });
}

/** Where a place belongs, in quiet words under its name. */
export function placeWhere({ kind, label }: Place): string {
  if (kind === "personal") return "Personal workspace";
  return [kind === "project" ? label.workspace : "Workspace", label.org].filter(Boolean).join(" · ");
}
/** Who sees what is added there. */
export const placeAudience = (p: Place): string => (p.kind === "personal" ? "Only you" : `Everyone in ${placeName(p)}`);

/** What goes, in one line under the title. */
export function takeWords(carries: TakeAsk["carries"], what: TakeWhat): string {
  if (carries === "shape") return `The shape of “${what.title}”, with no cards`;
  const n = what.count ?? what.lines?.length ?? 0;
  return `${n ? `${n} ${n === 1 ? "card" : "cards"}` : "Cards"} from “${what.title}”`;
}

export const staysWords = (org: string): string => `Cards from ${org} stay in ${org}. A session's shape can go further.`;
/** For a shape with names of its own, when some places are outside the organisation. */
export const namesStayWords = (org: string): string => `The names people gave its parts stay in ${org}. Anywhere else it has the usual ones.`;
export const nowhereWords = (org: string): string => `You have no other place in ${org} where you can add cards.`;

const LAST = "mini.take.last.v1", LAST_MAX = 5;
/** The places taken to last on this device, the newest first. Ids only; never what was taken, nor when. */
export function lastPlaces(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(LAST) ?? "[]");
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 800).slice(0, LAST_MAX) : [];
  } catch { return []; }
}
export function notePlace(c: Context): void {
  const key = placeKey(c);
  try { localStorage.setItem(LAST, JSON.stringify([key, ...lastPlaces().filter((k) => k !== key)].slice(0, LAST_MAX))); } catch { /* storage is off: nothing is remembered */ }
}
