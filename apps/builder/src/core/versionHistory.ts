// Version history (docs/design/builder-versions.md): every version of the open app on one timeline, newest first, with those that a
// later change took the place of. A version is what the chat calls one: a turn and the turns after it that left the same app, under
// the number the chat gives it. Names are kept on the turn itself, so they are saved, undone and pruned with it. Restoring is a step
// of its own on top of the newest version, as putting a published version back is (core/published.ts): nothing after it goes, and
// Undo returns to what was on screen. Pure apart from `commit`, which hashes. No DOM, no Preact.
import { changeLines, summaryOf } from "./app/changes";
import { calledOf, commit, goForwardTo, goTo, numberAt, withApp } from "./app/history";
import { lossesBetween } from "./app/keeps";
import { lookOf, movedTo, namingOf, withNaming } from "./naming";
import { onOneLine, splitPointed } from "./point";
import { liveVersion } from "./published";
import type { AppDraft, Draft, Turn } from "./types";

export type VersionState =
  /** On screen now. */
  | "current"
  /** Came before it, in the chat. */
  | "earlier"
  /** Undone: Redo, or restoring it, brings it back. */
  | "undone"
  /** A later change took its place after an undo: only History has it. */
  | "aside";

export interface TimelineVersion {
  /** The id of the turn that made it: stable while the app is open and after. */
  key: string;
  /** The turns it stands for: the one that made it, and those after it that left the same app. */
  ids: readonly string[];
  /** The number it has in the chat and the header, or had there. */
  number: number;
  /** When it was made (ms since epoch); 0 when that is not known. */
  at: number;
  /** The person's name for it. */
  called?: string;
  /** The words that made it, or that it was restored. */
  ask: string;
  /** Its page. Absent when Builder had no room to keep it. */
  html?: string;
  sha: string;
  /** The page it was made from. */
  parent?: string;
  state: VersionState;
  /** People have this one. */
  published: boolean;
  /** The number of an earlier version that this one brought back. */
  restored?: number;
  /** The number of the version it was made from, when that is not the one before it. */
  from?: number;
}

const RESTORED = /^Go back to version (\d+)(?: \(“.*”\))?$/i;
const words = (ask: string) => onOneLine(splitPointed(ask).said);

/** Every version, newest first. */
export function timelineOf(d: Pick<Draft, "app" | "sent">): TimelineVersion[] {
  const app = d.app;
  if (!app) return [];
  type Made = Omit<TimelineVersion, "published">;
  const line: Made[] = [];
  const entry = (t: Turn, number: number, state: VersionState): Made => {
    const html = app.snapshots[t.sha];
    return { key: t.id, ids: [t.id], number, at: t.at, ask: words(t.ask), sha: t.sha, state, ...(t.parent ? { parent: t.parent } : {}), ...(t.called ? { called: t.called } : {}), ...(typeof html === "string" ? { html } : {}) };
  };
  app.turns.forEach((t, i) => {
    const prev = line.at(-1);
    const state: VersionState = i === app.head ? "current" : i > app.head ? "undone" : "earlier";
    // The same app under the same name and icon is the same version. A change that failed left what was there.
    if (prev && !t.naming && prev.sha === t.sha) {
      prev.ids = [...prev.ids, t.id];
      prev.number = numberAt(app, i);
      if (t.called) prev.called = t.called;
      if (state === "current") prev.state = state;
      return;
    }
    const made = entry(t, numberAt(app, i), state);
    const back = RESTORED.exec(made.ask);
    if (back) made.restored = Number(back[1]);
    else if (prev && t.parent && t.parent !== prev.sha) {
      const from = [...line].reverse().find((v) => v.sha === t.parent);
      if (from) made.from = from.number;
    }
    line.push(made);
  });
  // Those set aside stand where they were made: before the first version in the chat that is newer.
  const aside = (app.past ?? []).map((t) => entry(t, t.n, "aside"));
  const all: Made[] = [];
  let left = aside;
  for (const v of line) {
    if (v.at > 0) { all.push(...left.filter((x) => x.at < v.at)); left = left.filter((x) => x.at >= v.at); }
    const prev = all.at(-1);
    // Made after an undo: the versions between are there, so it is said which one it goes on from.
    if (prev?.state === "aside" && v.restored === undefined && v.from === undefined) {
      const at = line.indexOf(v);
      if (at > 0) v.from = line[at - 1].number;
    }
    all.push(v);
  }
  all.push(...left);
  all.reverse();
  const live = liveVersion(d);
  const out = live && (all.find((v) => v.ids.includes(live.turn)) ?? all.find((v) => v.sha === live.sha));
  return all.map((v) => ({ ...v, published: v === out }));
}

/** "Version 3", as the header and the chat say. One set aside is said to be, since another version may have its number now. */
export const versionName = (v: Pick<TimelineVersion, "number">): string => `Version ${v.number}`;

/** What a version is known by: its name, else the words that made it. */
export function versionTitle(v: Pick<TimelineVersion, "called" | "ask" | "number" | "restored">): string {
  return v.called ?? (v.restored !== undefined ? `Restored version ${v.restored}` : v.ask || versionName(v));
}

const STATE_WORD: Record<VersionState, string | undefined> = { current: "On screen", earlier: undefined, undone: "Undone", aside: "Replaced" };
export const stateWord = (v: Pick<TimelineVersion, "state">): string | undefined => STATE_WORD[v.state];

/** Everything a list row says, in one line, for a screen reader. */
export function versionSaid(v: TimelineVersion, when: string): string {
  return [versionTitle(v), versionName(v), stateWord(v), v.published ? "Published" : undefined, when, v.html === undefined ? "No longer kept" : undefined].filter(Boolean).join(", ");
}

const dayStart = (at: number) => { const x = new Date(at); x.setHours(0, 0, 0, 0); return x.getTime(); };
/** The heading a version stands under: "Today", "Yesterday", "Monday 21 December". */
export function dayName(at: number, now = Date.now()): string {
  if (!(at > 0)) return "Earlier";
  // Half a day of play, for the days that have 23 or 25 hours.
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const year = new Date(at).getFullYear() !== new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}) });
}

export interface TimelineDay { day: string; versions: TimelineVersion[] }
export function byDay(versions: readonly TimelineVersion[], now = Date.now()): TimelineDay[] {
  const out: TimelineDay[] = [];
  for (const v of versions) {
    const day = dayName(v.at, now), last = out.at(-1);
    if (last?.day === day) last.versions.push(v);
    else out.push({ day, versions: [v] });
  }
  return out;
}

/** The app with version `key` called `name`; an empty name takes it away. The same app when that changes nothing. */
export function nameVersion(app: AppDraft, v: Pick<TimelineVersion, "ids">, name: string): AppDraft {
  const called = calledOf(name), ids = new Set(v.ids), first = v.ids[0];
  let changed = false;
  const put = <T extends Turn>(t: T): T => {
    const to = t.id === first ? called : undefined;
    if (!ids.has(t.id) || t.called === to) return t;
    changed = true;
    const { called: _was, ...rest } = t;
    return { ...rest, ...(to ? { called: to } : {}) } as T;
  };
  const turns = app.turns.map(put), past = app.past?.map(put);
  return changed ? { ...app, turns, ...(past ? { past } : {}) } : app;
}

/** The version `v` was made from, among all of them (newest first): the newest older one with that page. */
export const madeFrom = (all: readonly TimelineVersion[], v: TimelineVersion): TimelineVersion | undefined =>
  v.parent === undefined ? undefined : all.slice(all.indexOf(v) + 1).find((x) => x.sha === v.parent);

/** What to compare `v` with first: the one on screen, or for that one, the version it was made from. */
export const comparedFirst = (all: readonly TimelineVersion[], v: TimelineVersion): TimelineVersion | undefined => {
  const kept = all.filter((x) => x.html !== undefined && x.key !== v.key);
  const other = v.state === "current" ? madeFrom(all, v) : all.find((x) => x.state === "current");
  return (other && kept.includes(other) ? other : undefined) ?? kept[0];
};

/** What two versions differ in, in plain words, from the older to the newer. */
export function differs(before: TimelineVersion, after: TimelineVersion, max = 8): string[] {
  if (before.html === undefined || after.html === undefined) return changeLines({ kind: "unknown" });
  if (before.html === after.html) return ["These two versions are the same app."];
  return changeLines(summaryOf(before.html, after.html), max);
}

/** What was put in the app on screen and would not be shown by `v`. It stays saved. */
export const hiddenBy = (app: AppDraft, v: TimelineVersion): string[] =>
  v.html === undefined || v.html === app.html ? [] : lossesBetween(app.html, v.html).map((l) => l.what);

/** What the chat says under a restored version. */
export const RESTORE_SAY = "It's on screen again. Every other version is still in History, and Undo brings back the one you had.";

/** Whether restoring `v` would change anything, and could be done. */
export const canRestore = (v: TimelineVersion | undefined): v is TimelineVersion & { html: string } => v !== undefined && v.state !== "current" && v.html !== undefined;

/** The draft with `v` on screen again, as a step of its own under the name and icon it had. The same draft when it cannot be. */
export async function restoreVersion(d: Draft, v: TimelineVersion): Promise<Draft> {
  const app = d.app;
  if (!app || !canRestore(v)) return d;
  const at = app.turns.findIndex((t) => v.ids.includes(t.id));
  const turn = at >= 0 ? app.turns[at] : app.past?.find((t) => v.ids.includes(t.id));
  if (!turn) return d;
  // In the chat, the names between are walked as Undo walks them. One set aside says its own.
  const was = at >= 0 ? movedTo(d, at > app.head ? goForwardTo(app, at) : goTo(app, at)) : undefined;
  const to = was ? namingOf(was) : turn.naming?.to ?? { ...namingOf(d), ...(turn.header && d.name === app.header.name ? { name: turn.header.name } : {}) };
  const next = withNaming(d, to);
  const back = await commit(app, {
    html: v.html, ...(turn.header ? { header: turn.header } : {}), status: "done", say: RESTORE_SAY,
    ask: `Go back to version ${v.number}${v.called ? ` (“${v.called}”)` : ""}`,
    ...(turn.plan && at < 0 ? { plan: turn.plan } : {}), ...(turn.mine ? { mine: true } : {}),
    ...(lookOf(next) !== lookOf(d) ? { naming: { from: namingOf(d), to: namingOf(next) } } : {}),
  });
  return withApp(next, back);
}
