// Who does what in the weeks to come, if every chore is done on its day by whoever has the turn. Nothing of it is kept: it follows from
// the shared list (shared.ts), so it changes as chores are done, passed on, or somebody is away. Pure.
import { addDays, daysBetween, spanText, weekday } from "./days";
import { doneId, keyOf, readShared, type Person, type SharedEntry } from "./shared";

export const AHEAD_DAYS = 28;
/** So many times in one week by the same person read as "every day" and not as a row of days. */
const MANY = 3;

/** `who` is absent when nobody takes turns, or everybody who does is away. */
export interface AheadTurn { day: string; who?: Person }
export interface AheadChore { id: string; name: string; rhythm: string; /** Oldest first. */ turns: AheadTurn[] }
export interface AheadWeek { from: string; /** The last day of it. */ to: string; chores: AheadChore[] }

/** The next times one chore is due, from today until the day before `until`. What is late counts as today, and a paused one has none. */
export function turnsAhead(entries: readonly SharedEntry[], chore: string, me: string | undefined, today: string, until: string): AheadTurn[] {
  const own = entries.filter((e) => { const k = keyOf(e.id); return k?.chore === chore || k?.kind === "a"; }), turns: AheadTurn[] = [];
  for (let day = today; day < until; ) {
    const c = readShared(own, me, day)[0];
    if (!c || c.row.status === "paused") break;
    if (c.row.due && c.row.due > day) { day = c.row.due; continue; }
    // Whoever is on it now does it, whose turn it was or not.
    const does = c.on ?? c.turn;
    turns.push({ day, ...(does ? { who: does } : {}) });
    // As if it was done then. With nobody to do it, the day still counts.
    const who = does?.id ?? "";
    own.push({ id: doneId(chore, day, who), value: { name: does?.name ?? "" }, by: who, at: 0 });
    day = addDays(day, 1);
  }
  return turns;
}

/** The next four weeks from today, seven days each. A week with nothing in it is left out. */
export function weeksAhead(entries: readonly SharedEntry[], me: string | undefined, today: string): AheadWeek[] {
  const all = readShared(entries, me, today).map((c) => ({ id: c.chore.id, name: c.row.name, rhythm: c.row.rhythm, turns: turnsAhead(entries, c.chore.id, me, today, addDays(today, AHEAD_DAYS)) }));
  return Array.from({ length: AHEAD_DAYS / 7 }, (_, i): AheadWeek => {
    const from = addDays(today, i * 7), to = addDays(from, 6);
    const chores = all.flatMap((c) => { const turns = c.turns.filter((t) => from <= t.day && t.day <= to); return turns.length ? [{ ...c, turns }] : []; });
    return { from, to, chores: chores.sort((a, b) => daysBetween(b.turns[0]?.day ?? "", a.turns[0]?.day ?? "") || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)) };
  }).filter((w) => w.chores.length > 0);
}

/** "Next 7 days", then "31 December to 6 January". */
export const weekTitle = (w: AheadWeek, today: string): string => (w.from === today ? "Next 7 days" : spanText(w.from, w.to));

export interface AheadPart { text: string; mine: boolean }
/** "you today", "Ben on Monday and on Thursday", or "Ben, every day" when one person has them all. */
export function turnParts(c: AheadChore, me: string, today: string): AheadPart[] {
  const name = (t: AheadTurn) => (!t.who ? "nobody yet" : t.who.id === me ? "you" : t.who.name), first = c.turns[0];
  if (!first) return [];
  const mine = (t: AheadTurn) => t.who?.id === me;
  if (c.turns.length > MANY && c.turns.every((t) => t.who?.id === first.who?.id)) return [{ text: `${name(first)}, ${c.rhythm}`, mine: mine(first) }];
  const runs: AheadTurn[][] = [];
  for (const t of c.turns) { const run = runs[runs.length - 1]; if (run && run[0]?.who?.id === t.who?.id) run.push(t); else runs.push([t]); }
  return runs.flatMap((run) => {
    const at = run[0], days = run.map((t) => (t.day === today ? "today" : `on ${weekday(t.day)}`));
    return at ? [{ text: `${name(at)} ${days.length > 1 ? `${days.slice(0, -1).join(", ")} and ${days[days.length - 1]}` : days[0]}`, mine: mine(at) }] : [];
  });
}
/** How often it is this person's turn in all of it. */
export const myTurns = (weeks: readonly AheadWeek[], me: string): number => weeks.reduce((n, w) => n + w.chores.reduce((k, c) => k + c.turns.filter((t) => t.who?.id === me).length, 0), 0);

/** For a message or a sheet on the door, so it says names where the page says "you". */
export function aheadText(weeks: readonly AheadWeek[], me: Person, place: string): string {
  const all = weeks.map((w) => [spanText(w.from, w.to), ...w.chores.map((c) => `- ${c.name}: ${turnParts({ ...c, turns: c.turns.map((t) => (t.who?.id === me.id ? { ...t, who: me } : t)) }, "", "").map((p) => p.text).join("; ")}`)].join("\n"));
  return [`Who does what in ${place}`, ...all].join("\n\n");
}
