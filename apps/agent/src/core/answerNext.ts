// What an answer is plainly for, once it is written: a list of things to do goes to Board, one moment goes to Schedule. The rule is
// small and says no when it is not sure, since a row under an answer that has nothing to do is noise. Pure; the words never leave here.
//
// Tasks: two or more open checkboxes; or a list the answer itself calls next steps, action items, to-dos and the like, whose lines are
// errands ("Call the caterer"). Steps that are done where they are read (click, boil, run) and lists of facts, options or ideas are not.
// An event: one day and one clock time still ahead, the only ones in a short answer, with no time zone beside them and nothing already past
// about them. A weekday alone ("Tuesday at 3") is not a day: it may be last week's.

export interface TasksNext { kind: "tasks"; count: number; /** The lines to do, as a checklist. */ text: string }
export interface EventNext { kind: "event"; title: string; /** Local time, `YYYY-MM-DDTHH:MM`. */ start: string; end?: string }
export type AnswerNext = TasksNext | EventNext;

const TASKS_MAX = 50;

/** A line without the marks Markdown puts round its words; a link keeps its words. */
const plain = (s: string): string => s.replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|~~)(.+?)\1/g, "$2").replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2").replace(/`([^`\n]+)`/g, "$1").replace(/\s+/g, " ").trim();

/** The answer's lines without its code blocks and quotes: a checklist inside those is an example, not the answer's own. */
function ownLines(md: string): string[] {
  let fence = "";
  return md.replace(/\r\n?/g, "\n").split("\n").map((line) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
    if (fence) { if (f.startsWith(fence)) fence = ""; return ""; }
    if (f) { fence = f; return ""; }
    return /^\s*>/.test(line) ? "" : line;
  });
}

// ------------------------------------------------------------------ things to do

const BOX = /^\s*(?:[-*+]|\d{1,3}[.)])\s+\[([ xX])\]\s+(\S.*)$/;
const ITEM = /^(\s*)(?:[-*+]|\d{1,3}[.)])\s+(\S.*)$/;
/** How the line above a list says that it is to be done. "Steps" alone may be how something works, so it needs a word that makes it yours. */
const TO_DO = /\b(?:next steps?|action items?|actions? for (?:you|us|the team)|to[- ]?dos?(?! (?:this|that|it|so)\b)|(?:your|our|open|remaining|outstanding|today['’]s) tasks?|checklist|what(?:['’]s| is) left|still (?:open|needed)|things to (?:do|sort out|arrange|finish)|(?:you|we)(?:['’]ll| will)? (?:still )?(?:need|have) to|follow[- ]ups?|plan of action|steps (?:to take|for you|from here|before))\b/i;
/** What a person does as an errand or a piece of work. Not the hand movements of a how-to (click, stir, run). */
const ERRANDS = new Set(("agree announce apply approve arrange ask assign back bill book bring brief budget buy call cancel check choose clean collect compare compile confirm contact create decide deliver "
  + "discuss document draft email file finalise finalize find finish fix follow gather get give hire hold host invite invoice label launch let list look make measure meet message move negotiate notify order organise organize "
  + "outline pack pay pick plan post practise practice prepare present print propose publish read rebook record register remind renew rent repair reply request research reserve return review revise rewrite schedule "
  + "send set share ship sign sort speak submit talk tell test thank translate update verify visit walk wash work wrap write").split(" "));

const errand = (item: string): boolean => {
  const words = plain(item).replace(/^[^\p{L}]+/u, "").toLowerCase().split(/[^\p{L}'-]+/u);
  // "By Friday, send the slides" and "Priya: send the slides" start with when or who.
  const after = /^(?:by|before|on|this|today|tomorrow)\b[^,:]*[,:]\s*(\p{L}+)|^\p{L}+(?: \p{L}+)?:\s*(\p{L}+)/iu.exec(plain(item));
  return [words[0], after?.[1], after?.[2]].some((w) => !!w && ERRANDS.has(w.toLowerCase()));
};

function tasksOf(lines: readonly string[]): TasksNext | null {
  const boxes = lines.flatMap((l) => { const m = BOX.exec(l); return m?.[2] ? [{ open: m[1] === " ", words: plain(m[2]) }] : []; });
  const open = boxes.filter((b) => b.open && b.words);
  if (boxes.length) return open.length >= 2 ? made(open.map((b) => b.words)) : null;
  let found: string[] | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (!ITEM.test(lines[i] ?? "")) continue;
    const from = i, indent = ITEM.exec(lines[i] ?? "")?.[1]?.length ?? 0, items: string[] = [];
    // One list: its items, what is written under them, and the empty lines between.
    for (; i < lines.length; i++) {
      const line = lines[i] ?? "", m = ITEM.exec(line);
      if (m?.[2] && (m[1]?.length ?? 0) <= indent + 1) items.push(plain(m[2]));
      else if (line.trim() && !/^\s{2,}/.test(line)) break;
    }
    const above = lines.slice(0, from).filter((l) => l.trim()).at(-1) ?? "";
    const lead = !ITEM.test(above) && plain(above).length <= 200 && (/^\s*#{1,6}\s/.test(above) || /[:：]\s*$/.test(plain(above))) && TO_DO.test(plain(above));
    // One line in five may start another way ("Optional: …").
    if (!lead || items.length < 2 || items.filter(errand).length < Math.ceil(items.length * 0.8)) continue;
    if (found) return null; // two lists that both ask for work: which one is meant is the person's to say
    found = items;
  }
  return found && found.length <= 20 ? made(found) : null;
}
const made = (items: string[]): TasksNext | null => (items.length <= TASKS_MAX ? { kind: "tasks", count: items.length, text: items.map((t) => `- [ ] ${t}`).join("\n") } : null);

// ------------------------------------------------------------------ one moment

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?";
const YEAR = "(?:,?\\s+(20\\d{2}))?";
const DATE = new RegExp(`\\b(?:(20\\d{2})-(\\d{2})-(\\d{2})(?!\\d)|${DAY}\\s+(?:of\\s+)?${MONTH}${YEAR}\\b|${MONTH}\\s+${DAY}\\b(?!:)${YEAR})`, "g");
const CLOCK = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?";
/** "10:00", "3 PM", "10:00 to 11:30", "3-4pm". */
const TIME = new RegExp(`\\b${CLOCK}(?:\\s*(?:-|–|—|to|until)\\s*${CLOCK})?(?![\\d:.]*\\d)`, "gi");
/** A day said any other way: with one of these the answer is about more than one, or about a day this cannot be sure of. */
const OTHER_DAY = /\b(?:today|tonight|tomorrow|yesterday|(?:next|last|this|every|each) (?:week|month|year|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|daily|weekly|monthly|(?:mon|tues|wednes|thurs|fri|satur|sun)days)\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/i;
const PAST = /\b(?:was|were|had|did|happened|took place|signed|opened|launched|ended|began|started|met|died|born|arrived|published|released|sent)\b/i;
const ZONE = /\b(?:UTC|GMT|[ECMP][SD]?T|CES?T|BST|IST|JST|AE[SD]T|Z)\b|\b[A-Z][a-z]+ time\b/;
const EVENT_MAX = 500;
const AHEAD_MS = 400 * 86_400_000;

const two = (n: number): string => String(n).padStart(2, "0");
interface Minute { h: number; m: number; half: string }
function clock(h?: string, m?: string, half?: string): Minute | null {
  if (h === undefined) return null;
  const hour = Number(h), minute = Number(m ?? 0), ap = (half ?? "").replace(/\./g, "").toLowerCase();
  if (minute > 59 || hour > 23 || (ap && (hour < 1 || hour > 12))) return null;
  return { h: ap ? (hour % 12) + (ap === "pm" ? 12 : 0) : hour, m: minute, half: ap };
}

function eventOf(md: string, lines: readonly string[], now: number): EventNext | null {
  const whole = plain(lines.map((l) => l.replace(/^\s*(?:#{1,6}|[-*+]|\d{1,3}[.)])\s+/, "")).join("\n").replace(/\n+/g, " \n "));
  if (md.length > EVENT_MAX || whole.length > EVENT_MAX || OTHER_DAY.test(whole) || ZONE.test(whole)) return null;
  const dates = [...whole.matchAll(DATE)], day = dates[0];
  if (!day || dates.length !== 1) return null;
  const rest = whole.slice(0, day.index) + " ".repeat(day[0].length) + whole.slice(day.index + day[0].length);
  // A clock time says minutes or am and pm; a bare number is a count, a room or an age.
  const times = [...rest.matchAll(TIME)].filter((t) => t[2] !== undefined || t[3] || t[6]), t = times[0];
  if (!t || times.length !== 1) return null;
  const end = clock(t[4], t[5], t[6]), start = clock(t[1], t[2], t[3] || (t[6] && Number(t[1]) <= Number(t[4]) ? t[6] : undefined));
  if (!start || (t[4] !== undefined && !end)) return null;
  // They belong together: the same sentence, close by.
  const [a, b] = [day.index, t.index].sort((x, y) => x - y) as [number, number];
  if (b - a > 60 || /[.!?]\s+\p{Lu}/u.test(whole.slice(a, b))) return null;
  const sentence = (() => { const s = Math.max(0, ...[...whole.slice(0, a).matchAll(/[.!?]\s+(?=\p{Lu})|\s\n\s/gu)].map((m) => m.index + m[0].length)); const e = /[.!?](?:\s|$)/.exec(whole.slice(b + 1)); return whole.slice(s, e ? b + 1 + e.index + 1 : undefined).trim(); })();
  if (PAST.test(sentence) || /\?\s*$/.test(sentence)) return null;
  const month = day[2] !== undefined ? Number(day[2]) - 1 : MONTHS.indexOf((day[5] ?? day[7] ?? "").slice(0, 3).toLowerCase());
  const date = Number(day[3] ?? day[4] ?? day[8]), year = day[1] ?? day[6] ?? day[9];
  const at = (y: number) => new Date(y, month, date, start.h, start.m);
  let when = at(Number(year ?? new Date(now).getFullYear()));
  if (!year && when.getTime() <= now) when = at(new Date(now).getFullYear() + 1);
  if (when.getMonth() !== month || when.getDate() !== date || when.getTime() <= now || when.getTime() - now > AHEAD_MS) return null;
  // With no year said, a day that is already gone this year is next year's only when that is near.
  if (!year && when.getTime() - now > 200 * 86_400_000) return null;
  const ymd = `${when.getFullYear()}-${two(month + 1)}-${two(date)}`;
  const later = end && end.h * 60 + end.m > start.h * 60 + start.m ? { end: `${ymd}T${two(end.h)}:${two(end.m)}` } : {};
  return { kind: "event", title: nameOf(sentence), start: `${ymd}T${two(start.h)}:${two(start.m)}`, ...later };
}

/** "Your dentist appointment is on 29 December at 15:00" is "Dentist appointment"; "" when the sentence does not name it. */
function nameOf(sentence: string): string {
  const m = /^(?:(?:yes|ok|okay|sure|done)[,.]\s+)?(?:(?:your|the|our|my)\s+)?(\S.{2,70}?)(?:\s*:|,)?\s+(?:is|are|will be|starts?|begins?|takes? place|happens|closes|opens|leaves|departs|on|at)\b/i.exec(sentence);
  const name = (m?.[1] ?? "").replace(/[\s,;:–—-]+$/, "");
  if (!/\p{L}{3}/u.test(name) || /^(?:it|that|this|there|they|he|she|we|you|i)\b/i.test(name)) return "";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** What to offer under a finished answer, or null: most answers get nothing. */
export function answerNext(md: string, now: number): AnswerNext | null {
  const lines = ownLines(md);
  return tasksOf(lines) ?? eventOf(md, lines, now);
}
