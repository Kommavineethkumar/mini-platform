// "When a time, gate or status changes": the details that a flight, a train, a venue or an appointment hangs on. "Any change" leaves out
// just these, because on most pages a new time or two short words are nothing. Here a line counts when it holds a time or says where or
// how things stand, and it is compared with the same line before: the one with the same words around the value, or under the same label.
// Pure. Times are found in any language; the words for a gate or a status are in those of core/timeWords.ts.
import { foldLetters } from "../../core/letters";
import { CLOCK_ELSE, MOMENT_ELSE, PASSING_ELSE, PLACE_ELSE, STATE_ELSE, STATUS_ELSE, WRITTEN_ELSE } from "../../core/timeWords";
import { cut } from "./page";
import { type Diff, QUOTE_MAX, same } from "./rule";

/** One detail, before and now. Empty: it was not there. */
export interface Detail { was: string; now: string }

/** The lists as `same` leaves a line: every reader below is given one like that. */
function folded(words: string): string { return foldLetters(words); }
const TIME = "\\d{1,2}[:.h][0-5]\\d(?!\\d|[.:]\\d)(?:\\s*[ap]\\.?m\\b\\.?)?|\\d{1,2}\\s*[ap]\\.?m\\b\\.?|\\d{1,2}\\s*h(?![\\p{L}\\p{N}])|\\d{1,2}\\s*(?:" + folded(CLOCK_ELSE.replace("heures?|horas?|", "")) + ")(?![\\p{L}\\p{M}])";
const PLACE = "gate|terminal|platform|track|stand|pier|belt|carousel|baggage(?: claim| reclaim)?|check[- ]?in(?: desks?)?|hall|room";
const MOMENT = "depart(?:s|ure|ing)?|leaves|leaving|arriv(?:es|als?|ing)|boarding|doors?|opens?|opening(?: hours| times)?|clos(?:es|ing)|starts?|ends?|last entry|check[- ]?out|hours|scheduled|estimated|expected|actual";
const STATE = "on[- ]time|delay(?:ed)?|cancell?ed|diverted|departed|landed|arrived|in (?:the )?air|en[- ]route|final call|last call|gate closed|now boarding|boarding|postponed|rescheduled|moved|sold out|closed|open|confirmed";
const word = (s: string, flags = "i") => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${s})(?![\\p{L}\\p{M}\\p{N}])`, `${flags}u`);
const HAS_TIME = new RegExp(`(?<![\\d.:])(?:${TIME})`, "iu"), PLACES = `${PLACE}|${folded(PLACE_ELSE)}`, MOMENTS = `${MOMENT}|${folded(MOMENT_ELSE)}`, STATES = `${STATE}|${folded(STATE_ELSE)}`;
const HAS_PLACE = word(PLACES), HAS_MOMENT = word(MOMENTS), HAS_STATE = word(STATES), LABEL = word(`${PLACES}|${MOMENTS}|status|remarks?|${folded(STATUS_ELSE)}`);
const ALL_TIMES = new RegExp(`(?<![\\d.:])(?:${TIME})`, "giu"), ALL_STATES = word(STATES, "gi");
/** A clock, a countdown, or when the page or a comment was written: another one at every look. */
const PASSING = /\b(?:updated?|refresh(?:ed|es)?|checked|posted|published|edited|written|ago|as of|(?:local|current) time|right now|countdown|remaining|elapsed|time (?:left|now)|aktualisiert|stand:|mis à jour|actualizado|aggiornato|bijgewerkt)\b|\bin \d+\s*(?:d|h|m|days?|hours?|hrs?|min(?:ute)?s?)\b/i;
const PASSING_WORDS = word(`${folded(PASSING_ELSE)}|${folded(WRITTEN_ELSE)}`), passing = (s: string): boolean => PASSING.test(s) || PASSING_WORDS.test(s);
const LINE_MAX = 160, VALUE_WORDS = 5, DETAILS_MAX = 6;

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
/** "B12", "2", "5E", "12:40", "On time": a value that means something only under its label. */
const isValue = (s: string): boolean => s.length <= 40 && words(s) <= VALUE_WORDS;
const isLabel = (s: string): boolean => s.length <= 40 && words(s) <= VALUE_WORDS && LABEL.test(s) && !/\d/.test(s) && !HAS_STATE.test(s);

interface Row {
  key: string; text: string; /** The words of it, as `same` leaves them. */ id: string;
  /** Worth telling of when it is new on the page. */ says: boolean;
  /** What was taken out of the key: the times, places and states of the line, in its order. */ parts: string[];
  /** The line up to how things stand, when it has a time or a number: "11:20 Pier 1", whatever comes after it. */ stem: string;
}

/** The lines that hold a detail, each with what it is found again by. */
function rowsOf(lines: readonly string[]): Row[] {
  const out: Row[] = [];
  const put = (key: string, text: string, says: boolean, parts: string[] = [], stem = ""): void => { out.push({ key, text, id: same(text), says, parts, stem }); };
  lines.forEach((line, i) => {
    if (line.length > LINE_MAX) return;
    const s = same(line);
    if (passing(line) || passing(s)) return;
    const label = lines[i - 1] ?? "", l = same(label.slice(0, LINE_MAX));
    // "Gate" and under it "B12". The label keeps its key when the value changes to anything else.
    if (isValue(line) && isLabel(l) && !passing(l) && !isLabel(s)) { put(`${l}:`, `${label.replace(/\s*:$/, "")} ${line}`, true); return; }
    const time = HAS_TIME.test(s), place = HAS_PLACE.test(s) && /\d/.test(s), state = HAS_STATE.test(s);
    if (!time && !place && !state) return;
    // Everything that can change is taken out of the key, so "Departs 10:15" is found again as "Departs 11:05".
    const parts: string[] = [], take = (v: string): string => { parts.push(v); return "#"; };
    const key = s.replace(ALL_TIMES, take).replace(ALL_STATES, take).replace(/(?<![\p{L}\p{M}\p{N}])(?=[\p{L}\d]{0,5}\d)[\p{L}\d]{1,5}(?![\p{L}\p{M}\p{N}])/gu, take).replace(/\s+/g, " ").trim();
    // A time without a word beside it is a clock as often as not.
    if (!/\p{L}/u.test(key) && !state) return;
    put(key, line, state && words(line) <= 12 ? true : place || (time && HAS_MOMENT.test(s)), parts, state ? stemOf(s) : "");
  });
  return out;
}

const stemOf = (s: string): string => { const at = s.search(HAS_STATE), stem = s.slice(0, Math.max(at, 0)).trim(); return /\d/.test(stem) ? stem : ""; };

/**
 * Which line each one was. A board of departures is the same line many times over, with other times in it, so its lines are never counted
 * off: one that stands there as before is itself, whatever left the board above it, and the others go by what they still have in common.
 * Paired wrongly, "11:20 delayed" would be told as the 14:00.
 */
function pairs(before: readonly Row[], now: readonly Row[]): Map<Row, Row> {
  const out = new Map<Row, Row>(), left = new Set(before), by = (rows: readonly Row[], what: (r: Row) => string) => { const m = new Map<string, Row[]>(); for (const r of rows) { const have = m.get(what(r)); if (have) have.push(r); else m.set(what(r), [r]); } return m; };
  const put = (r: Row, was: Row | undefined): void => { if (was) { out.set(r, was); left.delete(was); } };
  const whole = (r: Row): string => `${r.key}\n${r.id}`, asBefore = by(before, whole), stems = by(before, (r) => r.stem), had = by(before, (r) => r.key), has = by(now, (r) => r.key);
  const free = (rows: readonly Row[] | undefined): Row[] => (rows ?? []).filter((r) => left.has(r)), rest = () => now.filter((r) => !out.has(r));
  for (const r of now) put(r, free(asBefore.get(whole(r)))[0]);
  // "11:20 Pier 1 On time" and "11:20 Pier 1 Delayed to 11:45" have another shape, and are one departure.
  for (const r of rest()) if (r.stem) put(r, free(stems.get(r.stem))[0]);
  for (const r of rest()) {
    const alike = (was: Row): number => r.parts.filter((v, i) => v === was.parts[i]).length, best = free(had.get(r.key)).reduce<Row | undefined>((a, was) => (a && alike(a) >= alike(was) ? a : was), undefined);
    // One line of its kind on the page, before and now, is the same one with all of it changed. On a board that takes half.
    if (best && (alike(best) * 2 >= r.parts.length || (had.get(r.key)?.length === 1 && has.get(r.key)?.length === 1))) put(r, best);
  }
  // Lines with a single value have nothing else to go by: as many as before, and they stand in their order.
  for (const r of rest()) if (r.parts.length < 2 && had.get(r.key)?.length === has.get(r.key)?.length) put(r, free(had.get(r.key))[0]);
  return out;
}

/** The details that are different, the ones that changed before the ones that are new. */
export function detailsChanged(before: readonly string[], now: readonly string[]): Detail[] {
  const old = rowsOf(before), rows = rowsOf(now), was = pairs(old, rows), had = new Set(old.map((r) => r.id));
  const changed = rows.flatMap((r): Detail[] => { const from = was.get(r); return from && from.id !== r.id ? [{ was: from.text, now: r.text }] : []; });
  // Told already as the same value somewhere else on the page, or only in another place on it.
  const fresh = rows.filter((r) => r.says && !was.has(r) && !had.has(r.id)).map((r): Detail => ({ was: "", now: r.text }));
  const told = new Set<string>();
  return [...changed, ...fresh].filter((d) => { const k = same(`${d.was}>${d.now}`); return !told.has(k) && !!told.add(k); }).slice(0, DETAILS_MAX);
}

/** The same for the details a booking hangs on. A detail and what it was stand at the same place of both lists; empty where there was none. */
export function diffDetails(before: readonly string[], now: readonly string[]): Diff {
  const found = detailsChanged(before, now), first = found[0];
  return { added: found.map((d) => d.now), gone: found.map((d) => d.was), worth: found.length > 0, ...(first ? { quote: cut(first.now, QUOTE_MAX) } : {}) };
}
