// The work of one chat at a glance: what its indicators say now, and the one line that stands for all of it. The folded panel, the page
// with every setup and the cards on a Canvas board all say it with these, so they never differ.
import { indicatorOf, readRule, valueIn } from "./indicators";
import type { Stand, Standing } from "./numbers";
import type { RequestCheck } from "./request";
import { timeWords } from "./time";
import type { Indicator, Sign, Tone, WorkSpec, WorkState } from "./types";

export const STANDS: Readonly<Record<Standing, { word: string; tone: Tone }>> = {
  reached: { word: "Reached", tone: "ok" }, closer: { word: "Closer", tone: "ok" }, same: { word: "No change", tone: "warn" },
  worse: { word: "Worse", tone: "bad" }, started: { word: "First readings", tone: "none" }, none: { word: "Not measured", tone: "none" },
};
/** How far a target has come from its first reading to its goal, 0 to 1; undefined while that is not known. */
export const wayTo = (s: Pick<Stand, "before" | "now" | "goal">): number | undefined =>
  s.goal !== undefined && s.before !== undefined && s.now !== undefined && s.goal !== s.before ? Math.max(0, Math.min(1, (s.now - s.before) / (s.goal - s.before))) : undefined;

export interface Seen { i: Indicator & { how?: string }; sign: Sign }
/** What the indicators say. While a message is being written, the one about the request goes by the words in the box. */
export function signsNow(spec: WorkSpec, w: WorkState, request?: RequestCheck): Seen[] {
  return [...spec.indicators, ...w.added].flatMap((raw) => {
    const i = indicatorOf(raw), live = raw.rule === "known" || (raw.rule === "request" && request) || (raw.rule && !w.signs[raw.id]);
    const sign = live && raw.rule ? readRule(raw.rule, spec, w, { request, now: w.at }) : w.signs[raw.id];
    return sign && valueIn(raw, sign.value) ? [{ i, sign }] : [];
  });
}
const RANK: Readonly<Record<Tone, number>> = { bad: 0, warn: 1, ok: 2, none: 3 };
/** The folded panel in a few words: what needs a look first, and else how the targets stand. */
export function panelLine(seen: readonly Seen[], w: Pick<WorkState, "minutes" | "spentMs" | "asked">): string {
  const tone = (x: Seen) => valueIn(x.i, x.sign.value)?.tone ?? "none";
  // How the targets stand comes first once there are numbers. What was good about the request says little once the work has begun.
  const first = (x: Seen) => (x.i.id === "targets" && tone(x) !== "none" ? 0 : x.i.id === "request" || x.i.id === "known" ? 2 : 1);
  const top = [...seen].sort((a, b) => first(a) - first(b) || RANK[tone(a)] - RANK[tone(b)]).filter((x) => tone(x) !== "none").slice(0, 2);
  return [...top.map((x) => `${x.i.label}: ${valueIn(x.i, x.sign.value)!.label}`), ...(top.length < 2 && w.asked ? [timeWords(w)] : [])].join(" · ");
}
