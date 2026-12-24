// "210 MB less than at 13:02, mostly Web pages": what the memory did since a moment, so a person who closed a tab or an app sees
// what it gave back without remembering two numbers. The moment is the oldest reading this view knows (the host's own short
// history reaches back before the page was opened), or the one the person started from. Nothing is stored. Pure.
import { appName, bytes } from "./format";
import type { Point } from "./model";
import type { MetricsSnapshot } from "./types";

/** `asked`: the person chose this moment, so an older reading that arrives later does not replace it. */
export interface Start { point: Point; asked: boolean }

/** Less than this, or than this share of what Mini used, is the ordinary up and down of a program. */
export const LEAST_BYTES = 30 * 1024 ** 2;
export const LEAST_SHARE = 0.05;

/** The moment to compare with, given the readings known now. The same object while it stands. */
export function startFrom(was: Start | null, hist: readonly Point[]): Start | null {
  const first = hist[0];
  if (!first || was?.asked) return was;
  return was && was.point.t <= first.t ? was : { point: first, asked: false };
}

/** What a part that may be gone by now was called: from the parts there are, else from its id. */
function nameOf(id: string, names: ReadonlyMap<string, string>): string | null {
  const known = names.get(id);
  if (known) return known;
  if (id === "webview") return "Web pages";
  if (id === "terminal") return "Terminals";
  const [kind, rest = ""] = id.split(":");
  const app = appName(rest.split("/")[0]);
  return !app ? null : kind === "engine" ? app : kind === "service" ? `${app} helper` : null;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** `at 13:02`, or with the day when it was not today. */
export function moment(t: number, now: number): string {
  const d = new Date(t), time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date(now).toDateString() ? `at ${time}` : `on ${d.toLocaleDateString(undefined, { weekday: "long" })} at ${time}`;
}

/** The change in words, or null while there is none worth saying. `names`: what the parts running now are called. */
export function sinceWords(start: Start | null, snap: Pick<MetricsSnapshot, "t" | "totals" | "groups">, names: ReadonlyMap<string, string>): string | null {
  if (!start || start.point.t >= snap.t) return null;
  const change = snap.totals.rssBytes - start.point.rss, size = Math.abs(change);
  if (size < LEAST_BYTES || size < start.point.rss * LEAST_SHARE) return null;
  const now = new Map(snap.groups.map((g) => [g.id, g.rssBytes]));
  let most = 0, part: string | null = null;
  for (const id of new Set([...now.keys(), ...Object.keys(start.point.g)])) {
    const by = ((now.get(id) ?? 0) - (start.point.g[id]?.[1] ?? 0)) * Math.sign(change);
    if (by > most) { most = by; part = id; }
  }
  // Only a part that did at least half of it is named.
  const name = part && most >= size / 2 ? nameOf(part, names) : null;
  return `${bytes(size)} ${change < 0 ? "less" : "more"} than ${moment(start.point.t, snap.t)}${name ? `, mostly ${name}` : ""}.`;
}
