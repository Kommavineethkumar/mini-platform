// What the Recent activity tile lists out of Mini's log: what was done. An app that only looked something up for itself, and got
// it, did nothing the person would look for, and a few of those at every start would push out what they did. Pure.
import type { ActivityRow } from "../client";
import type { ActionDef } from "./types";

/** Rows asked of the host, so that enough are left once the look-ups are out. */
export const ACTIVITY_ASK = 100;
/** Rows the tile lists. */
export const ACTIVITY_SHOW = 30;

/** Board looking whether a bot has a task to take, at every change: what a bot then does is a row of its own. */
const ROUND = "teamboard.personal.work.v1";

/** An action that is not known here is kept: it may have done something. What the person or an agent looked up is kept too. */
export function shownActivity(rows: readonly ActivityRow[], defs: readonly Pick<ActionDef, "id" | "sideEffect">[]): ActivityRow[] {
  const reads = new Set([ROUND, ...defs.flatMap((d) => (d.sideEffect === "none" ? [d.id] : []))]);
  return rows.filter((r) => !(r.actorKind === "app" && r.result === "ok" && r.action !== undefined && reads.has(r.action))).slice(0, ACTIVITY_SHOW);
}

/** An app as a person knows it: the name it has here, else the end of its id with a capital. */
export function appNameOf(id: string, apps: readonly { appId: string; appName: string }[]): string {
  const known = apps.find((a) => a.appId === id)?.appName;
  if (known && known !== id) return known;
  const end = id.split(".").pop() || id;
  return end.charAt(0).toUpperCase() + end.slice(1);
}
