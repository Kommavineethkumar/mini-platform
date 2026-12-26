// Saved views of the Activity page: a search and its filters under a name. Three come with Mini; the person's own are kept in
// `localStorage["mini.activityViews.v1"]`, on this device only, out of reach of every app and of the Agent, as what is kept on Home
// is (state/homeKeptStore.ts). Other windows follow with the `storage` event. What a newer Mini saved, or what is damaged, is
// never written over: its views still show where they can be read, and nothing here can be changed until then.
import { signal } from "@preact/signals";
import { readDay } from "./day";
import type { ActorFilter, Filter, RangeKey, ShowKey } from "./logic";

export type ViewFilter = Pick<Filter, "actor" | "app" | "q" | "range"> & { show: ShowKey };
export interface ActivityView { id: string; name: string; filter: ViewFilter; /** One of Mini's own, which stays as it is. */ ready?: true }
export interface ViewsFile { views: readonly ActivityView[]; /** Saved by a newer Mini, or damaged: never written over. */ locked: boolean }

export const VIEWS_KEY = "mini.activityViews.v1";
export const VIEWS_VERSION = 1;
export const VIEWS_MAX = 20;
export const NAME_MAX = 60;
const QUERY_MAX = 300;

/** What the page opens with. */
export const PLAIN: ViewFilter = { q: "", actor: "all", app: "", show: "", range: "30d" };

export const READY_VIEWS: readonly ActivityView[] = [
  { id: "not-allowed", name: "Not allowed", filter: { ...PLAIN, show: "denied" }, ready: true },
  { id: "failed", name: "Failed", filter: { ...PLAIN, show: "failed" }, ready: true },
  { id: "agent-changes", name: "Changes by agents", filter: { ...PLAIN, actor: "agent", show: "changes" }, ready: true },
];

/** A route's `who` param, when it is one this filter knows. */
export function readWho(v: unknown): ActorFilter | undefined {
  if (typeof v !== "string") return undefined;
  if (v === "all" || v === "you" || v === "agent" || v === "app" || v === "system" || v === "mini-agent") return v;
  return v.startsWith("ext:") && v.length > 4 ? (v as ActorFilter) : undefined;
}

export const cleanName = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : "");
const SHOWS: readonly ShowKey[] = ["", "changes", "decisions", "denied", "failed"];
export const readShow = (v: unknown): ShowKey | undefined => (typeof v === "string" ? SHOWS.find((s) => s === v) : undefined);
export function readRange(v: unknown): RangeKey | undefined {
  if (v === "today" || v === "7d" || v === "30d" || v === "90d") return v;
  const day = typeof v === "string" && v.startsWith("day:") ? readDay(v.slice(4)) : undefined;
  return day ? `day:${day}` : undefined;
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function readView(v: unknown): ActivityView | null {
  if (!isObj(v) || !isObj(v.filter) || typeof v.id !== "string" || !v.id) return null;
  const f = v.filter, name = cleanName(v.name), actor = readWho(f.actor), range = readRange(f.range), show = readShow(f.show ?? "");
  if (!name || !actor || !range || show === undefined || typeof f.app !== "string" || typeof f.q !== "string") return null;
  return { id: v.id, name, filter: { actor, range, show, app: f.app, q: f.q.slice(0, QUERY_MAX) } };
}

export function parseViews(raw: string | null | undefined): ViewsFile {
  if (!raw) return { views: [], locked: false };
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return { views: [], locked: true }; }
  if (!isObj(v) || !Array.isArray(v.views)) return { views: [], locked: true };
  const read = v.views.map(readView), views = read.filter((x): x is ActivityView => !!x);
  // One that cannot be read may be a newer Mini's: writing the rest back would lose it.
  return { views, locked: v.v !== VIEWS_VERSION || views.length !== read.length || new Set(views.map((x) => x.id)).size !== views.length };
}
export const serializeViews = (views: readonly ActivityView[]): string => JSON.stringify({ v: VIEWS_VERSION, views: views.map(({ id, name, filter }) => ({ id, name, filter })) });

export const sameFilter = (a: ViewFilter, b: ViewFilter): boolean => a.actor === b.actor && a.app === b.app && a.show === b.show && a.range === b.range && a.q.trim().toLowerCase() === b.q.trim().toLowerCase();

// ---------------------------------------------------------------- what is kept

const local = typeof localStorage === "undefined" ? undefined : localStorage;
function read(): ViewsFile { try { return parseViews(local?.getItem(VIEWS_KEY)); } catch { return { views: [], locked: false }; } }
const file = signal<ViewsFile>(read());
export const activityViews = { get value(): ViewsFile { return file.value; } };
/** Read again what is stored, for a page that opens and for a change made in another window. */
export function refreshViews(): void { const next = read(); if (serializeViews(next.views) !== serializeViews(file.peek().views) || next.locked !== file.peek().locked) file.value = next; }
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === VIEWS_KEY || e.key === null) refreshViews(); });

export const LOCKED = "Your saved views are from a newer Mini or cannot be read, so they are left as they are.";
const FULL = "It is not saved, because Mini's storage on this device is full.";
/** Writes the list as stored now, changed by `edit`; the reason in words when it could not. */
function change(edit: (views: readonly ActivityView[]) => readonly ActivityView[]): string | undefined {
  const was = read();
  if (was.locked) { file.value = was; return LOCKED; }
  const views = edit(was.views);
  try { if (views.length) local?.setItem(VIEWS_KEY, serializeViews(views)); else local?.removeItem(VIEWS_KEY); } catch { return FULL; }
  file.value = { views, locked: false };
  return undefined;
}

let seq = 0;
export function saveView(name: string, filter: ViewFilter): { view: ActivityView } | { why: string } {
  if (read().views.length >= VIEWS_MAX) return { why: `You have ${VIEWS_MAX} saved views, which is as many as Mini keeps. Remove one first.` };
  const { actor, app, range, show } = filter;
  const view: ActivityView = { id: `v${Date.now().toString(36)}${(seq++).toString(36)}`, name: cleanName(name), filter: { actor, app, range, show, q: filter.q.trim().slice(0, QUERY_MAX) } };
  const why = change((views) => [...views, view]);
  return why ? { why } : { view };
}
export const renameView = (id: string, name: string): string | undefined => change((views) => views.map((v) => (v.id === id ? { ...v, name: cleanName(name) || v.name } : v)));
/** Takes a view away; `undo` puts it back where it was. */
export function removeView(id: string): { undo: () => string | undefined } | { why: string } {
  const at = read().views.findIndex((v) => v.id === id), gone = read().views[at];
  const why = change((views) => views.filter((v) => v.id !== id));
  if (why) return { why };
  return { undo: () => (gone ? change((views) => (views.some((v) => v.id === id) ? views : [...views.slice(0, at), gone, ...views.slice(at)])) : undefined) };
}
/** A view by its id, Mini's own among them. */
export const viewById = (id: unknown): ActivityView | undefined => [...READY_VIEWS, ...file.peek().views].find((v) => v.id === id);

/** A name to start from: what the filters say. */
export function suggestName(f: ViewFilter, words: { who: string; app: string; show: string; range: string }): string {
  const what = f.show ? words.show : f.q.trim() ? `“${f.q.trim().slice(0, 24)}”` : "Everything";
  return cleanName([what, f.actor !== "all" && `by ${words.who.replace(/^(Any|You|Apps)\b/, (w) => w.toLowerCase())}`, f.app && `in ${words.app}`, f.range !== PLAIN.range && `(${words.range.replace(/^Last/, "last")})`].filter(Boolean).join(" "));
}
