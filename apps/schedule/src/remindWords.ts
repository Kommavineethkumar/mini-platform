// "Remind me 10 minutes before" in a typed line (typeEvent.ts): which words ask to be reminded, and when. Pure. English only, as the rest
// of the line is. Nothing here says that a reminder will come: that also takes the switch (RemindLine.tsx says so in the form).
import { DAY_MINUTES } from "./model";
import { cleanTimes, ownFromText, ownText, timesSaid, type Own } from "./ownRemind";
import { LEAD_MIN } from "./reminders";

const HOUR = "hours?|hrs?|h", MIN = "minutes?|mins?";
const AMOUNT = `(?:\\d{1,3}|an?|half\\s+an)\\s*(?:${HOUR}|${MIN}|days?|weeks?)`;
const AND = "\\s*(?:,\\s*(?:and\\s+)?|and\\s+|&\\s*)(?:again\\s+)?";
const BEFORE = "(?:before(?:hand)?|earlier|ahead|in\\s+advance)";
/**
 * "Remind me 10 minutes before", "with a reminder 1 day and 1 hour before", "remind me when it starts", "no reminder": no part of the title,
 * and its minutes are not how long the event is. "Remind me to call Sam" stays.
 */
export const REMIND = `(?:[,;]\\s*)?(?:(?:\\b(?:and|with)\\s+)?\\b(?:remind\\s+me|(?:a\\s+)?reminders?)\\s+(?:about\\s+(?:it|this)\\s+)?(?:(?:${AMOUNT}(?:\\s+before)?${AND})*(?:${AMOUNT}\\s+)?${BEFORE}|(?:when\\s+it\\s+starts|at\\s+the\\s+start))|\\b(?:with\\s+)?(?:no|without\\s+(?:an?\\s+)?)\\s*reminders?)\\s*(?=$|[,.;])`;
const FIND = new RegExp(REMIND, "i");

const UNIT: [RegExp, number][] = [[/^w/i, 7 * DAY_MINUTES], [/^d/i, DAY_MINUTES], [/^h/i, 60], [/^m/i, 1]];
/** The times a line asks for; undefined when it asks for none, or only to be reminded, which the usual does. */
export function remindOf(line: string): Own | undefined {
  const said = FIND.exec(line)?.[0];
  if (!said) return undefined;
  if (/\b(?:no|without)\b/i.test(said)) return { times: [] };
  if (/\b(?:when\s+it\s+starts|at\s+the\s+start)\b/i.test(said)) return { times: [0] };
  const times = [...said.matchAll(/(\d{1,3}|\ban?|\bhalf\s+an)\s*(weeks?|days?|hours?|hrs?|h|minutes?|mins?)\b/gi)].map(([, n = "", unit = ""]) => {
    const one = UNIT.find(([word]) => word.test(unit))?.[1] ?? 1;
    return /^half/i.test(n) ? one / 2 : /^a/i.test(n) ? one : Number(n) * one;
  });
  const own = { times: cleanTimes(times, false) };
  return own.times.length ? own : undefined;
}
export const asksRemind = (line: string): boolean => FIND.test(line);
/** Said wherever a line is read, so that a wish to be reminded is never dropped in silence. */
export function remindNote(line: string): string {
  if (!asksRemind(line)) return "";
  const own = remindOf(line);
  return !own ? `Mini reminds you ${LEAD_MIN} minutes before an event, or at your usual times, when “Remind me” is on in More.`
    : own.times.length === 0 ? "Mini does not remind you of this one." : `Mini reminds you ${timesSaid(own.times, false, true)}, when “Remind me” is on in More.`;
}
/** For the form's draft. */
export const remindText = (line: string): string | undefined => ownText(remindOf(line));
/** On a chip: "1 day and 10 minutes before". */
export const remindChip = (text: string | undefined): string => { const own = ownFromText(text); return !own ? "" : own.times.length ? `Reminds you ${timesSaid(own.times, false, true)}` : "No reminder"; };
