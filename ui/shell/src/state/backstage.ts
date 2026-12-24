// Actions made for the rest of Mini and not for a person: what a widget draws from, a screen the launcher itself opens, what
// one app asks another, the steps an agent takes, and anything that wants an id nobody knows by heart. A manifest has no field
// that says so, so it is read from the action's id and from what it must be given. The launcher keeps every one of them, for
// whoever types its name, and lists them after everything else for a word they only share (state/rank.ts).
import type { ActionInfo } from "@mini/types";

const PART = /\.(launcher|kept|dates|stain|agent_storage|liveboard|console|network|snapshot|store|deadletter)(\.|$)/;
/** The agent's own hands: running other runs, and working a page in its own tab. */
const AGENTS = /^(agent\.(delegate|run\.(steer|tune|board|get)|bot\.(state|work|trigger|picture)|widget)|browser\.(read|click|type|fill|fill_form|press|select|hover|scroll|wait_for|navigate|screenshot|check_url|icons|prompt|card|page\.(transcript|compare)))\./;
/** What one app asks another: a note run as a recipe or a page, and what Notes answers Check-ins, Schedule, Agent and Browser. */
const APPS = /^(recipes\.note|moldable\.notebook|notes\.(about|todos\.(dated|ticked)))\./;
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
