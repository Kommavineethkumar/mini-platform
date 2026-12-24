// "When a time, gate or status changes": the details that a flight, a train, a venue or an appointment hangs on. "Any change" leaves out
// just these, because on most pages a new time or two short words are nothing. Here a line counts when it holds a time or says where or
// how things stand, and it is compared with the same line before: the one with the same words around the value, or under the same label.
// Pure. Times are found in any language; the words for a gate or a status are English.
import { cut } from "./page";
import { type Diff, QUOTE_MAX, same } from "./rule";

/** One detail, before and now. Empty: it was not there. */
export interface Detail { was: string; now: string }

const TIME = "\\d{1,2}[:.h][0-5]\\d(?!\\d|[.:]\\d)(?:\\s*[ap]\\.?m\\b\\.?)?|\\d{1,2}\\s*[ap]\\.?m\\b\\.?";
const PLACE = "gate|terminal|platform|track|stand|pier|belt|carousel|baggage(?: claim| reclaim)?|check[- ]?in(?: desks?)?|hall|room";
const MOMENT = "depart(?:s|ure|ing)?|leaves|leaving|arriv(?:es|als?|ing)|boarding|doors?|opens?|opening(?: hours| times)?|clos(?:es|ing)|starts?|ends?|last entry|check[- ]?out|hours|scheduled|estimated|expected|actual";
const STATE = "on[- ]time|delay(?:ed)?|cancell?ed|diverted|departed|landed|arrived|in (?:the )?air|en[- ]route|final call|last call|gate closed|now boarding|boarding|postponed|rescheduled|moved|sold out|closed|open|confirmed";
const word = (s: string, flags = "i") => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, `${flags}u`);
const HAS_TIME = new RegExp(`(?<![\\d.:])(?:${TIME})`, "iu"), HAS_PLACE = word(PLACE), HAS_MOMENT = word(MOMENT), HAS_STATE = word(STATE), LABEL = word(`${PLACE}|${MOMENT}|status|remarks?`);
const ALL_TIMES = new RegExp(`(?<![\\d.:])(?:${TIME})`, "giu"), ALL_STATES = word(STATE, "gi");
/** A clock, a countdown, or when the page or a comment was written: another one at every look. */
const PASSING = /\b(?:updated?|refresh(?:ed|es)?|checked|posted|published|edited|written|ago|as of|(?:local|current) time|right now|countdown|remaining|elapsed|time (?:left|now)|aktualisiert|stand:|mis à jour|actualizado|aggiornato|bijgewerkt)\b|\bin \d+\s*(?:d|h|m|days?|hours?|hrs?|min(?:ute)?s?)\b/i;
const LINE_MAX = 160, VALUE_WORDS = 5, DETAILS_MAX = 6;

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
/** "B12", "2", "5E", "12:40", "On time": a value that means something only under its label. */
const isValue = (s: string): boolean => s.length <= 40 && words(s) <= VALUE_WORDS;
const isLabel = (s: string): boolean => s.length <= 40 && words(s) <= VALUE_WORDS && LABEL.test(s) && !/\d/.test(s) && !HAS_STATE.test(s);

interface Row { key: string; text: string; /** Worth telling of when it is new on the page. */ says: boolean }

/** The lines that hold a detail, each with what it is found again by. */
function rowsOf(lines: readonly string[]): Row[] {
  const out: Row[] = [], seen = new Map<string, number>();
  const put = (key: string, text: string, says: boolean): void => { const n = seen.get(key) ?? 0; seen.set(key, n + 1); out.push({ key: `${key}#${n}`, text, says }); };
  lines.forEach((line, i) => {
    if (line.length > LINE_MAX || PASSING.test(line)) return;
    const label = lines[i - 1] ?? "";
    // "Gate" and under it "B12". The label keeps its key when the value changes to anything else.
    if (isValue(line) && isLabel(label) && !PASSING.test(label) && !isLabel(line)) { put(`${same(label)}:`, `${label.replace(/\s*:$/, "")} ${line}`, true); return; }
    const time = HAS_TIME.test(line), place = HAS_PLACE.test(line) && /\d/.test(line), state = HAS_STATE.test(line);
    if (!time && !place && !state) return;
    // Everything that can change is taken out of the key, so "Departs 10:15" is found again as "Departs 11:05".
    const key = same(line).replace(ALL_TIMES, "#").replace(ALL_STATES, "#").replace(/(?<![\p{L}\p{N}])(?=[\p{L}\d]{0,5}\d)[\p{L}\d]{1,5}(?![\p{L}\p{N}])/gu, "#").replace(/\s+/g, " ").trim();
    // A time without a word beside it is a clock as often as not.
    if (!/\p{L}/u.test(key) && !state) return;
    put(key, line, state && words(line) <= 12 ? true : place || (time && HAS_MOMENT.test(line)));
  });
  return out;
}

/** The details that are different, the ones that changed before the ones that are new. */
export function detailsChanged(before: readonly string[], now: readonly string[]): Detail[] {
  const was = new Map(rowsOf(before).map((r) => [r.key, r.text])), rows = rowsOf(now), had = new Set([...was.values()].map(same));
  const changed = rows.flatMap((r): Detail[] => { const old = was.get(r.key); return old !== undefined && same(old) !== same(r.text) ? [{ was: old, now: r.text }] : []; });
  // Told already as the same value somewhere else on the page, or only in another place on it.
  const fresh = rows.filter((r) => r.says && !was.has(r.key) && !had.has(same(r.text))).map((r): Detail => ({ was: "", now: r.text }));
  const told = new Set<string>();
  return [...changed, ...fresh].filter((d) => { const k = same(`${d.was}>${d.now}`); return !told.has(k) && !!told.add(k); }).slice(0, DETAILS_MAX);
}

/** The same for the details a booking hangs on. A detail and what it was stand at the same place of both lists; empty where there was none. */
export function diffDetails(before: readonly string[], now: readonly string[]): Diff {
  const found = detailsChanged(before, now), first = found[0];
  return { added: found.map((d) => d.now), gone: found.map((d) => d.was), worth: found.length > 0, ...(first ? { quote: cut(first.now, QUOTE_MAX) } : {}) };
}
