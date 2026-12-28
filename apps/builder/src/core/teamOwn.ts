// A person's own app while it is built together with others (docs/design/builder-team-apps.md, "Building it together"): which version of the
// app that they have in common it was made from, what is new there and here, and how the one goes into the other. What the others added is
// always a version in the person's own chat, and Undo goes back to the one before it. Pure but for the hashes.
import type { BuildChange, BuildVersion } from "./teamBuild";
import { MAX_BUILD_NOTE } from "./teamBuild";
import { type Meeting, meeting, type Side } from "./teamMerge";
import { type BuildOrigin, MAX_BEFORE, MAX_HAS } from "./teamBase";
import type { TeamApp } from "./teamApps";
import type { TeamPage } from "./teamPages";
import { whatChanged, withPage } from "./teamSuggest";
import { teamCopy } from "./teamCopy";
import type { AppDraft, Draft } from "./types";

/** Without the pages, which are large: only the newest is kept. */
const light = ({ page: _page, before, ...from }: BuildOrigin, deep = MAX_BEFORE - 1): BuildOrigin => ({ ...from, ...(before && deep > 0 ? { before: light(before, deep - 1) } : {}) });
const kept = (app: AppDraft | undefined) => app?.turns.slice(0, app.head + 1) ?? [];

/** What it has as it is now: Undo can have gone back to before a version that it took in. */
export function buildOf(draft: Pick<Draft, "build" | "app">): BuildOrigin | undefined {
  const turns = kept(draft.app), here = (sha: string) => turns.some((t) => t.sha === sha);
  let from = draft.build;
  while (from?.at && from.before && !here(from.at)) from = from.before;
  return from;
}

/** The same app, knowing that a version of its own is one there: somebody else added it, or this device did not hear that it went. */
export function caughtUp<D extends Pick<Draft, "build" | "app">>(draft: D, versions: readonly BuildVersion[]): D {
  const base = buildOf(draft), app = draft.app;
  if (!base || !app) return draft;
  const turns = kept(app), after = turns.slice(turns.findIndex((t) => t.id === base.step) + 1), v = versions.find((x) => x.n > base.number && after.some((t) => t.sha === x.version)), turn = v && after.filter((t) => t.sha === v.version).at(-1);
  return v && turn ? { ...draft, build: { app: base.app, ...(base.in ? { in: base.in } : {}), number: v.n, version: v.version, at: turn.sha, step: turn.id, before: light(base) } } : draft;
}

export interface Standing {
  /** What was added that this app does not have, newest first. */
  behind: BuildVersion[];
  /** Something in this app is not in the one that they build together. */
  changed: boolean;
  /** What was asked for in it. */
  note: string;
  /** Both changed since the same version, so what was added has to be put together with this app. */
  apart: boolean;
}
/** `versions`: newest first. */
export function standing(was: Pick<Draft, "build" | "app">, versions: readonly BuildVersion[]): Standing | undefined {
  const draft = caughtUp(was, versions);
  const base = buildOf(draft), app = draft.app, now = app?.turns[app.head]?.sha;
  if (!base || !app || !now) return undefined;
  const behind = versions[0]?.version === now ? [] : versions.filter((v) => v.n > base.number);
  const from = base.step ? kept(app).findIndex((t) => t.id === base.step) : -1, same = [versions[0]?.version, base.version, app.turns[from]?.sha].includes(now);
  const note = same ? "" : whatChanged(app, from + 1, MAX_BUILD_NOTE).replace(/(^|; )Add what ([^:;]{1,60}) made: ([^;]*)/g, "$1$3 (by $2)");
  return { behind, changed: !same, note, apart: !same && behind.length > 0 };
}

/** The page that this app and the newest version there were both made from; undefined when it is not on this device any more. */
export function commonPage(was: Pick<Draft, "build" | "app">, versions: readonly BuildVersion[]): string | undefined {
  const draft = caughtUp(was, versions);
  const base = buildOf(draft), app = draft.app;
  if (!base || !app) return undefined;
  // A version of one's own that somebody put in there is nearer than the one that both started from.
  const there = new Set(versions.filter((v) => v.n > base.number).flatMap((v) => [v.version, ...v.has])), turns = kept(app), step = turns.findIndex((t) => t.id === base.step);
  const own = turns.slice(step + 1).filter((t) => there.has(t.sha) && app.snapshots[t.sha] !== undefined).at(-1);
  return own ? app.snapshots[own.sha] : base.page ?? app.snapshots[base.version];
}
export const pageOf = (app: AppDraft): TeamPage => ({ header: app.header, html: app.html });

/** The person's app and the newest version there, put together as far as they go; undefined where what both started from is gone. */
export function meetNewest(draft: Pick<Draft, "build" | "app">, versions: readonly BuildVersion[], theirs: TeamPage): Meeting | undefined {
  const base = commonPage(draft, versions);
  return base !== undefined && draft.app ? meeting({ html: base }, pageOf(draft.app), theirs) : undefined;
}
/** Two pages with nothing to tell what each of them changed: one of them, whole. */
export const oneOf = (mine: TeamPage, theirs: TeamPage): Meeting => ({ places: [{ at: 0, was: mine.html.split("\n"), mine: mine.html.split("\n"), theirs: theirs.html.split("\n") }], put: ([side]) => (side === "mine" ? mine : theirs) });
/** What a teammate made and has not added, with the person's app. `from` is the page of the version that the teammate made it from. */
export const meetChange = (draft: Pick<Draft, "app">, from: TeamPage, theirs: TeamPage): Meeting | undefined => (draft.app ? meeting(from, pageOf(draft.app), theirs) : undefined);

/** Whose part of these places is in the page that comes out, for the words beside it. */
export const keptMine = (sides: readonly Side[]): boolean => sides.includes("mine");
export const keptTheirs = (sides: readonly Side[]): boolean => sides.includes("theirs");

/** One line of what someone asked for, as it stands in a sentence. Words quoted inside it get single marks, so its own end is seen. */
export const quoted = (note: string, most = 90): string => (note ? `“${(note.length > most ? `${note.slice(0, most - 1).trimEnd()}…` : note).replace(/“/g, "‘").replace(/”/g, "’")}”` : "a change");

/** The person's app as it is now is version `v` there: just added, or what the building together starts from. */
export function nowAdded(draft: Draft, v: BuildVersion, key = draft.build?.app, team = draft.build?.in): Draft {
  const cur = buildOf(draft), app = draft.app, turn = app?.turns[app.head];
  if (!app || !turn || !key) return draft;
  // A page is cleaned on its way: where that changed it, the one from here is what later changes are told from.
  return { ...draft, build: { app: key, ...(team ? { in: team } : {}), number: v.n, version: v.version, ...(turn.sha === v.version ? {} : { page: app.html }), at: turn.sha, step: turn.id, ...(cur ? { before: light(cur) } : {}) } };
}
/** An app of the person's own that starts from the newest version there. `fresh` is the empty project that the store just made for it. */
export async function joinBuilding(fresh: Draft, from: TeamApp, v: BuildVersion, page: TeamPage, team?: string): Promise<Draft> {
  const { fromTeam: _copy, ...copy } = await teamCopy(fresh, from, page, undefined, { ask: `Build ${from.name} together with ${from.by}.`, say: `This is the app as you all have it. What you ask for shows to the others at once, and is in their app only when one of you adds it. Undo works for you alone.` });
  const turn = copy.app?.turns[0];
  return { ...copy, build: { app: from.key, ...(team ? { in: team } : {}), number: v.n, version: v.version, page: page.html, ...(turn ? { step: turn.id } : {}) } };
}

const sayUndo = "Undo brings back the version you had.";
/** The newest version there into the person's app. `page` is what came of the two; without one, theirs as it is. `mine`: the person kept their own somewhere. */
export async function bringIn(draft: Draft, v: BuildVersion, theirs: TeamPage, both?: { page: TeamPage; mine: boolean; theirs: boolean }): Promise<Draft> {
  const cur = buildOf(draft), whole = !both || both.page.html === theirs.html, name = v.mine ? "I" : v.by;
  const say = [v.note && `${v.mine ? "You" : v.by} asked for: ${v.note}${/[.!?…]$/.test(v.note) ? "" : "."}`, [both && !whole ? (both.theirs ? "What you changed is still in it, but for the parts where theirs took the place of yours." : both.mine ? "What you changed is still in it. Where you both changed the same part, yours stayed." : "What you changed is still in it.") : "", sayUndo].filter(Boolean).join(" ")].filter(Boolean).join("\n\n");
  const next = await withPage(draft, both?.page ?? theirs, `Bring in what ${name} added.`, say), turn = next.app?.turns.at(-1);
  if (!cur || !turn) throw new Error("This app isn't built together any more.");
  return { ...next, build: { app: cur.app, ...(cur.in ? { in: cur.in } : {}), number: v.n, version: v.version, page: theirs.html, at: turn.sha, ...(whole ? { step: turn.id } : cur.step ? { step: cur.step } : {}), ...(!whole && cur.has ? { has: cur.has } : {}), ...(both?.mine || (!whole && cur.left) ? { left: true as const } : {}), before: light(cur) } };
}
/** What a teammate made and has not added yet, into the person's app. `all`: every part of it. */
export async function takeIn(draft: Draft, c: BuildChange, page: TeamPage, all: boolean): Promise<Draft> {
  const cur = buildOf(draft), next = await withPage(draft, page, `Add what ${c.by} made${c.note ? `: ${c.note}` : ""}`, `${c.by} has not added this to the app you build together. ${sayUndo}`), turn = next.app?.turns.at(-1);
  if (!cur || !turn) throw new Error("This app isn't built together any more.");
  return { ...next, build: { ...cur, ...(all ? { has: [...cur.has ?? [], { version: c.version, at: turn.sha }].slice(-MAX_HAS) } : {}) } };
}
/** The changes of teammates that this app has whole, as it is now. */
export const hasNow = (draft: Pick<Draft, "build" | "app">): string[] => { const at = new Set(kept(draft.app).map((t) => t.sha)); return (buildOf(draft)?.has ?? []).filter((h) => at.has(h.at)).map((h) => h.version); };
/** An app of the person's own again. */
export const stopBuilding = ({ build: _build, ...draft }: Draft): Draft => draft;
