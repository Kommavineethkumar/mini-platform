// "Call the dentist tomorrow": the day at the end of a new task's title, read as its due date. Only words that end the title,
// and only days from today on; what was read is shown under the box before the task is added, where one press keeps the words.
// The days are the ones Mini's other boxes read: "Friday" is the next one to come, "next week" its Monday. Pure.
import { dayString } from "./core";
import { addDays, isDay, weekStart } from "./plan";

export interface DayRead { /** The title without the words. */ title: string; /** YYYY-MM-DD. */ due: string; /** The words that were read, as typed. */ words: string }

const LONG = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY = "(?:sun|mon|tues|wednes|thurs|fri|satur)day", SHORT = "sun|mon|tues?|wed|thu(?:rs?)?|fri|sat";
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const PHRASE = `today|tomorrow|next week|(?:this |next )?${DAY}|next (?:${SHORT})|in (?:an?|\\d{1,2}) (?:days?|weeks?)|\\d{1,2}(?:st|nd|rd|th)? (?:${MONTH})|(?:${MONTH}) \\d{1,2}(?:st|nd|rd|th)?|\\d{4}-\\d{2}-\\d{2}`;
// "sat", "sun" and "wed" are words of their own: a short name needs "by" or "on" before it.
const AT_END = new RegExp(`^(.*?\\S)\\s+((?:(?:due|by|on)\\s+)?(?:${PHRASE})|(?:due|by|on)\\s+(?:${SHORT}))[.!]?$`, "i");
/** A title that would end on one of these says something else with the day: "every Friday", "slides for Monday", "Good Friday". */
const BELONGS = /(?:^|\s)(?:every|each|all|for|from|since|until|till|to|of|the|a|an|and|or|before|after|last|past|not|on|by|in|at|with|good|black|ash|palm|easter|cyber|-|–|&)$/i;

function dayOf(said: string, today: string): string | null {
  const s = said.toLowerCase().replace(/^(?:due|by|on)\s+/, "").replace(/\s+/g, " ");
  if (s === "today") return today;
  if (s === "tomorrow") return addDays(today, 1);
  const monday = addDays(weekStart(today), 7);
  if (s === "next week") return monday;
  const many = /^in (an?|\d+) (day|week)/.exec(s);
  if (many) return addDays(today, (/^a/.test(many[1] ?? "") ? 1 : Number(many[1])) * (many[2] === "week" ? 7 : 1));
  if (/^\d{4}-/.test(s)) return isDay(s) && s >= today && addDays(s, 0) === s ? s : null;
  const month = MONTHS.findIndex((m) => new RegExp(`\\b${m}`).test(s)), date = Number(/\d+/.exec(s)?.[0]);
  if (month >= 0 && date) {
    const year = Number(today.slice(0, 4));
    for (const y of [year, year + 1]) {
      const day = `${y}-${String(month + 1).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
      if (date <= 31 && addDays(day, 0) === day && day >= today) return day;
    }
    return null;
  }
  const next = s.startsWith("next "), at = LONG.findIndex((d) => d.startsWith(s.replace(/^(?:this|next) /, "").slice(0, 3)));
  if (at < 0) return null;
  // "next Friday" is the one in the week after this one, as Notes reads it.
  if (next) return addDays(monday, (at + 6) % 7);
  const ahead = (at - new Date(`${today}T12:00:00Z`).getUTCDay() + 7) % 7;
  return addDays(today, ahead || 7);
}

/** The due date the end of `title` names, or null. Never leaves a title without words. */
export function readDue(title: string, today = dayString(new Date())): DayRead | null {
  const m = AT_END.exec(title.trim());
  const rest = m?.[1]?.replace(/[\s,;:]+$/, "") ?? "", words = m?.[2] ?? "";
  if (!rest || !words || BELONGS.test(rest)) return null;
  const due = dayOf(words, today);
  return due ? { title: rest, due, words } : null;
}
