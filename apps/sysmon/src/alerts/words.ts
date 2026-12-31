// What Mini says about a limit: in the notice, on the page and to the Agent. Every number has its unit, and every notice says what
// helps. Pure.
import { type Advice, partAdvice } from "../core/advice";
import { folderAdvice } from "../core/folderAdvice";
import { bytes, cpu as pct, duration } from "../core/format";
import type { MetricsGroupKind } from "../core/types";
import { span, type Usual, when } from "../timeline/read";
import { MINUTE } from "../timeline/record";
import { type AlertState, type Episode, openOf, type What, WHATS } from "./model";

export const NAMES: Record<What, string> = { mem: "Memory", cpu: "Processor", disk: "Disk" };
/** `2.5 GB`, `120% of one core`. */
export const amountWords = (v: number, what: What): string => (what === "cpu" ? `${pct(v)} of one core` : bytes(v));

/** What kind of part a name in the record stands for (timeline/parts.ts writes the names). */
export function kindOf(name: string): MetricsGroupKind {
  if (name === "Mini") return "host";
  if (name === "Terminals") return "terminal";
  if (name === "Helper programs") return "other";
  if (name === "Web pages" || name.endsWith(" pages")) return "webview";
  return name === "App helpers" || name.endsWith(" helper") ? "service" : "engine";
}

/** What helps, and the page where it is done. */
export function helpFor(e: Pick<Episode, "what" | "part" | "folder">): Pick<Advice, "help" | "go"> {
  if (e.what === "disk") {
    const a = e.folder ? folderAdvice(e.folder) : null;
    return e.folder === "caches" ? { help: "Clear them under Disk in System Monitor." } : a ? { help: a.help, go: a.go } : { help: "Look at Disk in System Monitor to see what is large." };
  }
  if (!e.part) return { help: "Close the apps, tabs and panes you are done with." };
  const kind = kindOf(e.part), app = kind === "service" && e.part.endsWith(" helper") ? e.part.slice(0, -7) : null;
  // The name alone does not say whether the app can be turned off, so that is not offered (an id of Mini's own keeps it out).
  const a = partAdvice(kind, app ? { id: "dev.mini.", name: app } : null);
  return { help: a.help, go: a.go };
}

const lasted = (e: Pick<Episode, "from">, to: number) => duration(Math.max(MINUTE, to - e.from));

/** `Mini has used more than 2.5 GB of memory for 10 min, mostly Web pages.` */
export function overWords(e: Episode, now: number): string {
  if (e.what === "disk") return `Mini's folders take ${bytes(e.top)}, ${bytes(e.top) === bytes(e.limit) ? "just over" : "more than"} your limit of ${bytes(e.limit)}.${e.part ? ` The largest is ${e.part}.` : ""}`;
  const mostly = e.part ? `, mostly ${e.part}` : "";
  return e.what === "mem" ? `Mini has used more than ${bytes(e.limit)} of memory for ${lasted(e, now)}${mostly}.` : `Mini has used more than ${pct(e.limit)} of one processor core for ${lasted(e, now)}${mostly}.`;
}

/** The notice for one or more limits passed at once. */
export function overNotice(list: readonly Episode[], now: number): string {
  const first = list[0];
  if (!first) return "";
  return list.length === 1 ? `${overWords(first, now)} ${helpFor(first).help}` : `${list.map((e) => overWords(e, now)).join(" ")} ${helpFor(first).help}`;
}
export function backNotice(list: readonly Episode[]): string {
  const [first] = list;
  if (!first) return "";
  if (list.length > 1) return `Mini is back to normal: ${list.map((e) => NAMES[e.what].toLowerCase()).join(" and ")} ${list.length > 2 ? "are all" : "are both"} under your limits.`;
  if (first.what === "disk") return `Mini's folders are back under your limit of ${bytes(first.limit)}.`;
  return `Mini is back to normal: ${first.what === "mem" ? "memory" : "the processor"} is under your limit of ${amountWords(first.limit, first.what)} again, after ${lasted(first, first.to ?? first.from)}.`;
}

/** One line of the list: `Memory reached 3.1 GB, mostly Web pages`. */
export const pastTitle = (e: Episode): string => `${NAMES[e.what]} reached ${amountWords(e.top, e.what)}${e.part ? `, mostly ${e.part}` : ""}`;
export function pastSub(e: Episode, now: number): string {
  const time = e.to === null ? `Since ${when(e.from, now)}` : span(e.from, e.to, now), how = e.end === "closed" ? "Mini was closed" : e.end === "changed" ? "you changed the limit" : "";
  const told = e.told === "held" ? "no notice, it was quiet" : e.told === "failed" ? "the notice could not be shown" : "";
  return [`${time.charAt(0).toUpperCase()}${time.slice(1)}`, `limit ${amountWords(e.limit, e.what)}`, how, told].filter(Boolean).join(" · ");
}

/** A limit that would speak often, or at once, is fine to set; it is said beforehand. */
export function warnOf(what: What, at: number, now: number | null, usual: Usual | null): string | null {
  if (now !== null && now > at) return what === "disk" ? `Mini's folders already take ${bytes(now)}, so you would be told in a few minutes.` : `Mini uses ${amountWords(now, what)} right now. If that goes on, you would be told in about ten minutes.`;
  if (usual && at < usual.high * 1.05) return `Mini often uses up to ${amountWords(usual.high, what)}, so this would tell you often.`;
  return null;
}

/** For the Agent, and for somebody who hears it. */
export function stateWords(s: AlertState, now: number): string {
  if (!s.on) return "Limits are off: Mini does not tell the person when it uses a lot.";
  const set = WHATS.flatMap((w) => { const l = s.limits[w]; return l ? [`${NAMES[w].toLowerCase()} ${amountWords(l.at, w)}`] : []; });
  const live = WHATS.flatMap((w) => { const e = openOf(s, w); return e ? [overWords(e, now)] : []; });
  return [`Limits are on: ${set.join(", ") || "none is set"}.`, ...(live.length ? live : ["Mini is within them."]), ...(s.quietUntil > now ? [`No notices until ${when(s.quietUntil, now)}.`] : [])].join(" ");
}
