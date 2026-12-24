// Names from what is inside (Labs): how the names already in a folder are written, and new ones written the same way. Pure.
import { parentPath, requireLeafName } from "../policy";
import { splitEnding, type PickedItem } from "../pick/names";
import { fold, kindOf } from "../tidy/plan";
import { dayInName, findDay, ISO, writeDay, writeTime, type DayForm } from "./dates";
import type { Found } from "./inside";
import { countOf, weakStem } from "./weak";

export interface Style {
  /** What stands between words: a space, "-" or "_". */
  sep: " " | "-" | "_";
  /** "lower": no capitals. "title": Every Word. "start": as the file has them, with a capital to start. */
  words: "lower" | "title" | "start";
  /** Where names here have their day; left out when there are too few names to tell. */
  day?: "lead" | "end" | "none";
  form: DayForm;
  /** Between the day and the words: " ", "_", " - ". */
  join: string;
  /** A name of this folder that is written this way, or nothing when nothing was learned. */
  like?: string;
}

/** Names this many or more have to agree before the folder is said to have a way of writing them. */
const ENOUGH = 2;

function most<T extends string>(votes: readonly T[]): T | undefined {
  const count = new Map<T, number>();
  for (const vote of votes) count.set(vote, (count.get(vote) ?? 0) + 1);
  const [top] = [...count].sort((a, b) => b[1] - a[1]);
  return top && top[1] >= ENOUGH && top[1] / votes.length >= 0.6 ? top[0] : undefined;
}

function dayFormOf(stem: string): { form: string; at: "lead" | "end"; join: string; rest: string; unclear: boolean } | undefined {
  const month = /^(\d{4})([-_.])(0[1-9]|1[0-2])(?![-_.]?\d)/.exec(stem);
  const found = month ? { at: 0, length: month[0].length } : dayInName(stem);
  if (!found) return undefined;
  const text = stem.slice(found.at, found.at + found.length), before = stem.slice(0, found.at), after = stem.slice(found.at + found.length);
  const ymd = /^(\d{4})([-_. ]?)\d\d\2\d\d/.exec(text), other = /^(\d\d)([-_. ])(\d\d)\2\d{4}$/.exec(text);
  if (!month && !ymd && !other) return undefined;
  const lead = !/[\p{L}\p{N}]/u.test(before);
  if (!lead && /[\p{L}\p{N}]/u.test(after)) return undefined;
  const rest = lead ? after : before, join = (lead ? /^[^\p{L}\p{N}(]*/u : /[^\p{L}\p{N})]*$/u).exec(rest)?.[0] ?? "";
  return {
    form: month ? `ym${month[2]}` : ymd ? `ymd${ymd[2]}` : `${Number(other?.[1]) > 12 ? "dmy" : "mdy"}${other?.[2]}`,
    at: lead ? "lead" : "end", join, rest: (lead ? rest.slice(join.length) : rest.slice(0, rest.length - join.length)).trim(), unclear: !!other && Number(other[1]) <= 12 && Number(other[3]) <= 12,
  };
}

const wordsOf = (text: string) => text.split(/[\s_-]+/).filter((word) => /\p{L}/u.test(word));

/** How the good names among `names` are written. Weak ones, code and hidden files have no say. */
export function learnStyle(names: readonly string[]): Style {
  const good = names.filter((name) => !name.startsWith(".") && kindOf(name) !== "Code").map((name) => ({ name, stem: splitEnding(name, "file")[0] }))
    .filter(({ stem }) => !weakStem(stem) && !/^[A-Z]+$/.test(stem));
  const seps: Style["sep"][] = [], cases: Style["words"][] = [], days: string[] = [], forms: string[] = [], joins: string[] = [];
  const read = good.map(({ name, stem }) => {
    const day = dayFormOf(stem), rest = day ? day.rest : stem, words = wordsOf(rest);
    const sep = / /.test(rest) ? " " : /_/.test(rest) ? "_" : /-/.test(rest) ? "-" : undefined;
    const cased = !words.length ? undefined : rest === rest.toLowerCase() && rest !== rest.toUpperCase() ? "lower"
      : words.length > 1 && words.every((word) => word.length <= 3 || /^\p{Lu}/u.test(word)) ? "title" : /^\P{L}*\p{Lu}/u.test(rest) ? "start" : undefined;
    if (sep) seps.push(sep);
    if (cased) cases.push(cased);
    days.push(day?.at ?? "none");
    // 03-04-2026 could be either; it has no vote on the order, only days past the twelfth do.
    if (day && !day.unclear) forms.push(day.form);
    if (day && rest) joins.push(day.join);
    return { name, sep, cased, at: day?.at ?? "none" };
  });
  const sep = most(seps), cased = most(cases), at = most(days) as Style["day"], form = most(forms);
  const dated = at === "lead" || at === "end";
  const order = /^(ymd|dmy|mdy|ym)(.*)$/.exec(form ?? "");
  const style: Style = {
    sep: sep ?? " ", words: cased ?? "start", ...(at ? { day: at } : {}),
    form: order ? { order: order[1] as DayForm["order"], sep: order[2] ?? "" } : ISO, join: (dated ? most(joins) : undefined) || (sep ?? " "),
  };
  const learned = !!sep || !!cased || dated;
  const like = learned ? read.find((one) => (!sep || one.sep === sep) && (!cased || one.cased === cased) && (!dated || one.at === at))?.name : undefined;
  return like ? { ...style, like: splitEnding(like, "file")[0] } : style;
}

const LONGEST = 60;
const LOOSE_END = /[\s_-]+(?:a|an|and|at|by|for|from|in|of|on|or|the|to|with|&|\+)$/i;

/** Only what every disk takes: no slashes, colons, quotes or dots at the ends. */
export function safeWords(title: string): string {
  return title.replace(/\s*[:|]\s+|\s+[|–—]\s+/g, " - ").replace(/[/\\]/g, "-").replace(/[:|]/g, " ").replace(/[<>"“”*?!¿¡\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").replace(/^[\s.\-_,]+|[\s.\-_,]+$/g, "");
}

function shorten(words: string): string {
  if (words.length <= LONGEST) return words;
  const cut = words.slice(0, LONGEST + 1), at = cut.lastIndexOf(" ");
  let out = at > 20 ? cut.slice(0, at) : [...words].slice(0, LONGEST).join("").replace(/[\uD800-\uDBFF]$/, "");
  while (LOOSE_END.test(out)) out = out.replace(LOOSE_END, "");
  return out.replace(/[\s,.;&(-]+$/, "");
}

/** Words the way the folder writes them. */
export function writeWords(title: string, style: Style): string {
  let words = shorten(safeWords(title));
  if (style.words === "lower") words = words.toLowerCase();
  else if (style.words === "title") words = words.replace(/(^|[\s(-])(\p{Ll})([\p{L}'’]*)/gu, (all, before: string, first: string, rest: string, at: number) => at > 0 && /^(a|an|and|at|by|for|from|in|of|on|or|the|to|with)$/.test(first + rest) ? all : before + first.toUpperCase() + rest);
  else words = words.replace(/^\p{Ll}/u, (first) => first.toUpperCase());
  // Between dashes or underscores a comma, a quote or a bracket reads as dirt.
  return style.sep === " " ? words : words.replace(/['’]/g, "").replace(/[^\p{L}\p{M}\p{N}.&+]+/gu, style.sep).replace(/^[-_.]+|[-_.]+$/g, "");
}

export type Suggestion = PickedItem & {
  /** The new name with no ending, and the ending the file keeps. Left out: nothing better was found. */
  stem?: string;
  ending: string;
  /** "Heading in the file", or why the name stays. */
  why: string;
  thumb?: Found["thumb"];
};

/** The same found things, from the shortest name to the one that says the most, for when two would be alike. */
function ways(found: Found, style: Style, lead: string): { stem: string; dated: boolean }[] {
  const at = style.day === "end" ? "end" : "lead", folderDates = style.day === "lead" || style.day === "end";
  const make = (day: boolean, more: string, seconds: boolean) => {
    let title = found.title ?? "", date = found.day;
    // "Team meeting 14 March 2026" in a folder that leads with days: the day moves to where the others have it.
    const inside = findDay(title);
    if (inside && (folderDates || date) && (!date || (date.y === inside.day.y && date.m === inside.day.m && date.d === inside.day.d))) {
      const rest = `${title.slice(0, inside.at)} ${title.slice(inside.at + inside.length)}`.replace(/\(\s*\)/g, " ").replace(/\s+/g, " ").replace(/^[\s,.:–—-]+|[\s,.:–—-]+$|\s+(?:on|of|for|from|dated)\s*$/gi, "").trim();
      if (folderDates) { date = inside.day; title = rest; } else if (day) title = rest || title;
    }
    const words = [title && writeWords(`${title}${more ? ` ${more}` : ""}`, style), found.time ? writeTime(found.time, seconds) : ""].filter(Boolean).join(style.join);
    const wants = !!date && (day || !words || !!found.time);
    const stem = !wants || !date ? words : [writeDay(date, found.time && style.form.order === "ym" ? ISO : style.form), words].filter(Boolean).sort((a, b) => at === "end" && !found.time ? (a === words ? -1 : b === words ? 1 : 0) : 0).join(style.join);
    return { stem: lead ? `${lead}${style.sep}${stem}` : stem, dated: wants && !!found.title };
  };
  const day = !!found.day && (folderDates || found.dayWanted === "must" || (found.dayWanted === "may" && style.day !== "none"));
  const first = make(day || folderDates, "", false), out = [first];
  if (found.day && !day) out.push(make(true, "", false));
  if (found.number) out.push(make(day || folderDates, found.number, false));
  if (found.time) out.push(make(true, "", true));
  return out.filter((one, i) => one.stem && out.findIndex((other) => other.stem === one.stem) === i);
}

/** Whether a name may be given at all; what the app keeps closed or a disk refuses is never offered. */
function allowed(stem: string, ending: string): boolean {
  if (!stem || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) return false;
  try { requireLeafName(stem + ending); return true; } catch { return false; }
}

/** What two files of one thing share: their folder and old name, where that has a number in it and so is no accident. */
export const pairOf = ({ path, name }: { path: string; name: string }): string => { const [stem] = splitEnding(name, "file"); return /\d/.test(stem) && weakStem(stem) ? `${parentPath(path)}/${fold(stem)}` : ""; };

/**
 * A name for each weak item, in the order given. `found` holds what was inside each path (a string says why nothing is),
 * `inFolder` every name each folder has now: a suggestion never takes one of those, nor one another item gets.
 */
export function suggest(items: readonly PickedItem[], found: ReadonlyMap<string, Found | string>, inFolder: ReadonlyMap<string, readonly string[]>): { all: Suggestion[]; like?: string } {
  const styles = new Map([...inFolder].map(([folder, names]) => [folder, learnStyle(names)]));
  const taken = new Set([...inFolder].flatMap(([folder, names]) => names.map((name) => `${folder}/${fold(name)}`)));
  // Files called 01, 02, 03 are in an order somebody set, so the number stays in front.
  const counted = new Map([...inFolder].map(([folder, names]) => [folder, names.filter((name) => countOf(splitEnding(name, "file")[0])).length >= 3]));
  const rows = items.map((item) => {
    const folder = parentPath(item.path), [stem, ending] = splitEnding(item.name, item.kind), style = styles.get(folder) ?? learnStyle([]), one = found.get(item.path);
    const known = typeof one === "object" ? one : undefined;
    const options = known ? ways(known, style, known.title && counted.get(folder) ? countOf(stem) : "").filter((way) => allowed(way.stem, ending)) : [];
    return { item, folder, ending, style, one, known, options, level: 0 };
  });
  const key = (row: (typeof rows)[number], stem: string) => `${row.folder}/${fold(stem + row.ending)}`;
  // Two that would be called the same both say more (the day, the number, the seconds), so neither looks like the odd one out.
  for (let round = 0; round < 3; round++) {
    const wanted = new Map<string, typeof rows>();
    for (const row of rows) { const stem = row.options[row.level]?.stem; if (stem) wanted.set(key(row, stem), [...(wanted.get(key(row, stem)) ?? []), row]); }
    let moved = false;
    for (const [at, same] of wanted) if (same.length > 1 || taken.has(at)) for (const row of same) if (row.options[row.level + 1]) { row.level++; moved = true; }
    if (!moved) break;
  }
  const all = rows.map((row): Suggestion => {
    const best = row.options[row.level], base: Suggestion = { ...row.item, ending: row.ending, why: typeof row.one === "string" ? row.one : NOTHING, ...(row.known?.thumb ? { thumb: row.known.thumb } : {}) };
    if (!best || !row.known) return base;
    let stem = best.stem;
    for (let n = 2; taken.has(key(row, stem)); n++) stem = `${best.stem}${row.style.sep}${n}`;
    taken.add(key(row, stem));
    return { ...base, stem, why: best.dated && row.known.dayFrom ? `${row.known.from}, and ${row.known.dayFrom}` : row.known.from };
  });
  // A photo's raw file, or the text read from a scan, has the same old name as the one beside it, and should keep up with it.
  const lead = new Map(all.filter((row) => row.stem !== undefined).map((row) => [pairOf(row), row] as const).filter(([pair]) => pair));
  for (const row of all) {
    const mate = row.stem === undefined && row.kind === "file" ? lead.get(pairOf(row)) : undefined, at = mate && `${parentPath(row.path)}/${fold(mate.stem + row.ending)}`;
    if (!mate?.stem || !at || taken.has(at) || !allowed(mate.stem, row.ending)) continue;
    taken.add(at);
    row.stem = mate.stem; row.why = `Goes with “${mate.name}”`;
  }
  const like = [...styles.values()].length === 1 ? [...styles.values()][0]?.like : undefined;
  return { all, ...(like ? { like } : {}) };
}

export const NOTHING = "Nothing inside says clearly what it is.";
