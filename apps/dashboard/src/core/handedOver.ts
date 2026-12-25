// Who has a teammate's work while they are away: what they handed over in Check-ins, said under who is away on Team today
// (ui/Duties.tsx). Pure. It says how many things are with whom and never what they are: that is read in Check-ins.
import { type AwayNow, nameKey } from "./duties";
import { plain } from "./teamToday";

export const HANDOVERS = "checkin.handovers.list.v1";
export interface Handed { name: string; yours: boolean; words: string; /** Something is with nobody. */ open: boolean }
const NAME_MAX = 80, HOLDERS = 2;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** "2 with you, 1 with Cleo, 1 done, 1 with nobody". Somebody who was asked and has not answered is said so: it is not theirs yet. */
function standsWords(lines: readonly unknown[]): { words: string; open: boolean } | null {
  const has = new Map<string, number>(), asked = new Map<string, number>();
  let mine = 0, asksMe = 0, done = 0, left = 0, nobody = 0;
  for (const l of lines) {
    if (!isObj(l)) continue;
    const who = plain(l.who, NAME_MAX) || "someone", more = (m: Map<string, number>) => m.set(who, (m.get(who) ?? 0) + 1);
    if (l.state === "has") { if (l.yours === true) mine++; else more(has); }
    else if (l.state === "asked") { if (l.yours === true) asksMe++; else more(asked); }
    else if (l.state === "done") done++;
    else if (l.state === "left") left++;
    else if (l.state === "nobody") nobody++;
  }
  const holders = [...has].sort((a, b) => b[1] - a[1]), others = holders.slice(HOLDERS).reduce((n, [, k]) => n + k, 0), waits = [...asked.values()].reduce((n, k) => n + k, 0);
  const parts = [
    ...(asksMe ? [`${asksMe} ${asksMe === 1 ? "waits" : "wait"} for your answer`] : []), ...(mine ? [`${mine} with you`] : []),
    ...holders.slice(0, HOLDERS).map(([who, n]) => `${n} with ${who}`), ...(others ? [`${others} with others`] : []),
    ...(waits ? [`${waits} not answered yet`] : []), ...(done ? [`${done} done`] : []), ...(left ? [`${left} left for later`] : []), ...(nobody ? [`${nobody} with nobody`] : []),
  ];
  return parts.length ? { words: parts.join(", "), open: nobody > 0 } : null;
}

/**
 * What the people who are away today handed over. Check-ins and Schedule give a name and no more, so a name that is there twice in
 * either says nothing: it could be somebody else's work. Whoever is away without a handover is not named: it is no duty to write one.
 */
export function handedOver(out: unknown, away: readonly AwayNow[]): Handed[] {
  if (!isObj(out) || !Array.isArray(out.handovers) || out.private !== undefined || out.problem !== undefined) return [];
  const list = out.handovers.slice(0, 100).flatMap((h: unknown) => isObj(h) && Array.isArray(h.lines) && plain(h.name, NAME_MAX) ? [{ name: plain(h.name, NAME_MAX), yours: h.yours === true, lines: h.lines as unknown[] }] : []);
  return away.flatMap((a): Handed[] => {
    const same = (x: { name: string; yours: boolean }) => a.yours ? x.yours : !x.yours && nameKey(x.name) === nameKey(a.name), found = list.filter(same), [h] = found;
    const says = h && found.length === 1 && away.filter(same).length === 1 ? standsWords(h.lines) : null;
    return says ? [{ name: a.name, yours: a.yours, ...says }] : [];
  });
}
