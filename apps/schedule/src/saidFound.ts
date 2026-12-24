// "Find what was said" (Labs, `labsFindSaid`, off by default): the search of the schedule also looks through what was written down in its
// meetings: decisions, next steps and what there was to talk about. Pure. All of it is in the agenda's own room (talk.ts, cameOfIt.ts),
// which everyone on this schedule reads in each event already. SaidLines.tsx draws it.
import type { LeftReader } from "./cameOfIt";
import { dayFromKey, startOnDay, type ScheduleEvent } from "./model";
import type { Talk } from "./talk";

export type SaidKind = "decided" | "step" | "point";
export interface Said { id: string; kind: SaidKind; text: string; /** The point a decision is about, or whose step it is. */ more: string; /** Whose step it is, by id. */ who?: string; event: string; day: string; title: string; start: number }

const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Everything written down, the latest meeting first; in one meeting what was decided, then the next steps, then the points. */
export function allSaid(talk: Pick<Talk, "all">, left: Pick<LeftReader, "all">, events: ReadonlyMap<string, ScheduleEvent>): Said[] {
  const at = (event: string, day: string): Pick<Said, "event" | "day" | "title" | "start"> | null => {
    const e = events.get(event), start = e && (startOnDay(e, day) ?? dayFromKey(day));
    return e && start !== null && start !== undefined ? { event, day, title: e.title, start } : null;
  };
  const came = left.all().flatMap(({ event, day, left: l }): Said[] => {
    const where = at(event, day);
    return !where ? [] : [
      ...l.outcomes.map((d): Said => ({ ...where, id: d.id, kind: "decided", text: d.text, more: d.about ?? "" })),
      ...l.steps.map((s): Said => ({ ...where, id: s.id, kind: "step", text: s.text, more: s.who.name, who: s.who.id })),
    ];
  });
  // A point that came to something is found by that: its words are with the decision.
  const decided = new Set(left.all().flatMap(({ left: l }) => l.outcomes.map((d) => d.point)));
  const points = talk.all.flatMap((p): Said[] => {
    const where = p.home.on && !decided.has(p.id) ? at(p.home.event, p.home.day) : null;
    return where ? [{ ...where, id: p.id, kind: "point", text: p.text, more: "" }] : [];
  });
  const rank: Record<SaidKind, number> = { decided: 0, step: 1, point: 2 };
  return [...came, ...points].map((s, i) => ({ s, i })).sort((a, b) => b.s.start - a.s.start || (a.s.event < b.s.event ? -1 : a.s.event > b.s.event ? 1 : 0) || rank[a.s.kind] - rank[b.s.kind] || a.i - b.i).map((x) => x.s);
}

/** From this many letters on: one letter is in nearly everything. */
export const ASK_MIN = 2;
/** The lines that hold every word asked for, in the line itself or beside it. */
export function findSaid(all: readonly Said[], query: string): Said[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.join("").length < ASK_MIN) return [];
  return all.filter((s) => { const hay = fold(`${s.text} ${s.more}`); return words.every((w) => hay.includes(w)); });
}

const dayFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
/** "Decided in Launch review, Feb 5". */
export function saidWhere(s: Said, me: string): string {
  const at = `${s.title}, ${dayFmt.format(s.start)}`;
  return s.kind === "decided" ? `Decided in ${at}` : s.kind === "step" ? `Next step for ${s.who === me ? "you" : s.more}, from ${at}` : `To talk about in ${at}`;
}
