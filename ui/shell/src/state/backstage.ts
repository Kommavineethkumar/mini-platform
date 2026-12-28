// Actions made for the rest of Mini and not for a person: what a widget draws from, a screen the launcher itself opens, what
// one app asks another, the steps an agent takes, and anything that wants an id nobody knows by heart. A manifest has no field
// that says so, so it is read from the action's id and from what it must be given. The launcher keeps every one of them, for
// whoever types its name, and lists them after everything else for a word they only share (state/rank.ts). The exceptions are
// a way back that must be told which change it takes back (`isWayBack`), what refuses a person (`isForTheClock`), and what says
// of itself that Mini alone uses it (`isForMini`).
import type { ActionInfo } from "@mini/types";

const PART = /\.(launcher|kept|dates|linked|stain|agent_storage|liveboard|console|network|snapshot|store|deadletter)(\.|$)/;
/** The agent's own hands: running other runs, and working a page in its own tab. */
const AGENTS = /^(agent\.(delegate|run\.(steer|tune|board|get)|bot\.(state|work|trigger|picture)|widget)|browser\.(read|click|type|fill|fill_form|press|select|hover|scroll|wait_for|navigate|screenshot|check_url|icons|prompt|card|page\.(transcript|compare)))\./;
/** What one app asks another: a note run as a recipe or a page, what Notes answers Check-ins, Schedule, Agent and Browser, and the dates Schedule reads from Board. */
const APPS = /^(recipes\.note|moldable\.notebook|notes\.(about|todos\.(dated|ticked))|teamboard\.portfolio\.schedule|platform\.items)\./;
/** What an action asks for by a name only a program has. */
const HANDLE = /^(id|ids|key|digest|selector|batch|ref)$|[a-z](Id|Ids|Key|Hash|Digest)$/;

/** 0: a person's. 1: a person's by its name, but it asks for an id. 2: made for a widget, another app or an agent. */
export type Backstage = 0 | 1 | 2;
export function backstageOf(a: Pick<ActionInfo, "id" | "sideEffect" | "input"> | undefined): Backstage {
  if (!a?.id) return 0;
  if ((/\.widget\./.test(a.id) && a.sideEffect === "none") || PART.test(a.id) || AGENTS.test(a.id) || APPS.test(a.id)) return 2;
  const needs = (a.input as { required?: unknown } | undefined)?.required;
  return Array.isArray(needs) && needs.some((k) => typeof k === "string" && HANDLE.test(k)) ? 1 : 0;
}

/**
 * An app's own way back from one change ("Undo a run"), which must be told which one: only the change itself knows, and offers it in
 * its notice and under "undo" (launcherUndo.ts). As a row of its own it asks the person for an id.
 */
export const isWayBack = (a: Pick<ActionInfo, "id"> & { input?: unknown }): boolean => {
  const asks = (a.input as { required?: unknown } | undefined)?.required;
  return /\.undo\.v\d+$/.test(a.id) && Array.isArray(asks) && asks.length > 0;
};

/** Runs at the times a person set, called by Mini's own schedule as the app itself. It refuses everybody else, the person too. */
const CLOCK = /^testing\.watch\.run\.v/;
export const isForTheClock = (id: string): boolean => CLOCK.test(id);

/** Its own description begins with "For Mini's own timer", "For Mini itself" and the like: pressed by a person it is refused, or does nothing they see. */
const MINI = /^For (Mini(['’]s (own|Agent only)\b| itself\b)|the app['’]s own window\b)/;
export const isForMini = (a: Pick<ActionInfo, "description">): boolean => MINI.test(a.description ?? "");
