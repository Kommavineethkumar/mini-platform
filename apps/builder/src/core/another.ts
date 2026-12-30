// Try another way (Labs): copy the open app into a new project, from its current version or from any earlier one still kept, and
// try a different direction there. The app that was open stays exactly as it was, so a bold idea costs nothing to try. Lovable
// calls this Remix; Builder offers it as a question ("try another way?") with a few directions to start from, so the copy opens
// with something already happening instead of an identical twin. Pure: no I/O, no clock, no model.
import { newTeamKey } from "./app/team";
import type { AppDraft, Draft } from "./types";
import { MAX_NAME } from "./draftCreate";

export const ANOTHER_SETTING = "labsAnother";

export const anotherOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[ANOTHER_SETTING] === true;

/** A direction to start the copy from: a short word for its name and the ask it sends. */
export interface Direction {
  id: "calmer" | "bolder" | "simpler" | "playful";
  label: string;
  ask: string;
}

export const DIRECTIONS: readonly Direction[] = [
  { id: "calmer", label: "Calmer", ask: "Make it calmer: softer colours, more space between things and fewer borders." },
  { id: "bolder", label: "Bolder", ask: "Make it bolder: a strong accent colour, bigger headings and one clear main button." },
  { id: "simpler", label: "Simpler", ask: "Make it simpler: keep only what someone needs most and move the rest out of the way." },
  { id: "playful", label: "More playful", ask: "Make it more playful: rounder shapes, a friendly tone in the words and a small touch of motion." },
];

/**
 * The app history of a copy that starts at turn `at`: the turns up to it, with `at` as the head and only the sources those turns
 * still name. The later turns are not copied, so the copy's Redo has nothing to bring back. Returns undefined when turn `at`'s
 * source is no longer kept.
 */
export function branchApp(app: AppDraft, at = app.head): AppDraft | undefined {
  const turn = app.turns[at];
  if (!turn) return undefined;
  const html = app.snapshots[turn.sha];
  if (html === undefined) return undefined;
  const turns = app.turns.slice(0, at + 1);
  const snapshots: Record<string, string> = {};
  for (const t of turns) if (app.snapshots[t.sha] !== undefined) snapshots[t.sha] = app.snapshots[t.sha];
  const { lastReply: _left, past: _past, ...rest } = app;
  return { ...rest, header: turn.header ?? app.header, html, turns, head: at, snapshots };
}

/** Whether turn `at` can start a copy: it exists and its source is still kept. */
export const canBranch = (app: AppDraft, at = app.head): boolean => branchApp(app, at) !== undefined;

/** The copy's name: "Tasks (bolder)", or "Tasks (another way)" with no direction. Kept under MAX_NAME by shortening the app's own name. */
export function anotherName(name: string, direction?: Direction): string {
  const base = name.trim().replace(/\s*\((another way|calmer|bolder|simpler|more playful)\)$/i, "") || "Untitled app";
  const tag = ` (${direction ? direction.label.toLowerCase() : "another way"})`;
  const room = MAX_NAME - tag.length;
  const short = base.length > room ? `${base.slice(0, Math.max(1, room - 1)).trimEnd()}…` : base;
  return `${short}${tag}`;
}

const FIRST_VERSION = "0.1.0";
/**
 * `from` as an app of its own, under the ids of `fresh`, the empty project the store just made for it. What was published, and the
 * records people share in it, belong to the app it was copied from: with the same `teamKey` the copy would open, and change, theirs.
 */
export function asOwn(from: Draft, fresh: Pick<Draft, "projectId" | "id">): Draft {
  // Only the app itself is built together with others.
  const { projectId: _p, build: _b, sent: _s, teamKey: _t, app, ...rest } = from;
  if (!app) return { ...rest, ...(fresh.projectId ? { projectId: fresh.projectId } : {}), id: fresh.id, version: FIRST_VERSION };
  const { kept: _k, ...page } = app;
  return { ...rest, ...(fresh.projectId ? { projectId: fresh.projectId } : {}), id: fresh.id, version: FIRST_VERSION, app: page, teamKey: newTeamKey() };
}

/**
 * The copy itself: everything the open draft holds (its files, surfaces and look), under a new project and app id, with the app's
 * history cut at turn `at`. `fresh` is the empty project the store just made for it.
 */
export function anotherDraft(from: Draft, fresh: Pick<Draft, "projectId" | "id">, at?: number, direction?: Direction): Draft | undefined {
  if (!from.app) return undefined;
  const app = branchApp(from.app, at);
  if (!app) return undefined;
  return {
    ...asOwn({ ...from, app }, fresh),
    // Copies are made from the first app, so a copy of a copy is kept with the same family in Your apps.
    ...(from.copyOf ?? from.projectId ? { copyOf: from.copyOf ?? from.projectId } : {}),
    name: anotherName(from.name, direction),
  };
}
