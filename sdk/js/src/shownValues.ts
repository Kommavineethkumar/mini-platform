// `coding.values` v1 (docs/INTEGRATION.md): what the lines of "See a value when it runs" printed in Terminal, so the Editor can say
// it beside those lines. A frame link relayed by the shell, in the style of `coding.lastrun`: Terminal provides, only the Editor
// consumes, and Terminal reads nothing for it while nobody is there.
//
// Such a line prints `mini:k3f9` and a value. The four letters are the whole address: what a program prints names no file, so all
// it can do is put words beside a line that the person has in the project with those letters in it. Values are words, never markup;
// what looks like a secret is covered before anything is published; nothing is kept on disk.
import { LINK_LIMITS } from "./link";

export const VALUES_LINK = "coding.values";
export const VALUES_VERSION = "1.0.0";
export const VALUES_RANGE = "^1.0.0";
/** Ask for the last values of one place: `{ id, run }`. */
export const VALUES_LIST = "list";
export const VALUES_LIMITS = { places: 200, values: 20, chars: 300, runs: 4, command: 160, path: 1000, count: 999_999_999 } as const;
/** What a line prints first: "mini:" and four letters or digits. In quotes it is the line of code itself, shown by `cat` or in an error. */
export const VALUE_MARK = /(?<![\w:"'`])mini:([a-z0-9]{4})(?![\w:"'`])/;
export const VALUE_ID = /^[a-z0-9]{4}$/;
const ROOM = LINK_LIMITS.stateChars - 200;

export interface ValueRun {
  /** Another one for every command. */
  id: string;
  /** Its first line; null when Terminal did not keep it. */
  command: string | null;
  folder: string;
  startedAt: number;
  /** null while it runs. */
  endedAt: number | null;
  exit: number | null;
}
export interface ValuePlace { id: string; /** The newest run that printed it. */ run: string; /** How often in that run. */ n: number; /** The last value, maybe cut. */ last: string }
export interface ValuesState { v: 1; runs: ValueRun[]; places: ValuePlace[] }
export const NO_VALUES: ValuesState = { v: 1, runs: [], places: [] };

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…` : s);

/** The state to publish. Many places at once share the room: their values are cut shorter, and the newest come first. */
export function fitValues(s: ValuesState): ValuesState {
  const runs = s.runs.slice(0, VALUES_LIMITS.runs).map((r) => ({ ...r, command: r.command === null ? null : cut(r.command, VALUES_LIMITS.command), folder: r.folder.length > VALUES_LIMITS.path ? "" : r.folder }));
  let places = s.places.slice(0, VALUES_LIMITS.places);
  for (let max: number = VALUES_LIMITS.chars; ; max = Math.floor(max * 0.6)) {
    if (max < 8) { max = 8; places = places.slice(0, Math.floor(places.length * 0.8)); }
    const state: ValuesState = { v: 1, runs, places: places.map((p) => ({ ...p, last: cut(p.last, max) })) };
    if (!places.length || JSON.stringify(state).length <= ROOM) return state;
  }
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" ? v.replace(/\p{Cc}+/gu, " ").slice(0, max) : null);
const whole = (v: unknown, max: number = Number.MAX_SAFE_INTEGER): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? Math.min(v, max) : null);

/** A provider's state, as the Editor reads it. Never throws: what cannot be trusted is dropped. */
export function parseValues(v: unknown): ValuesState {
  const s = rec(v);
  if (s?.v !== 1) return NO_VALUES;
  const runs = (Array.isArray(s.runs) ? s.runs : []).slice(0, VALUES_LIMITS.runs).flatMap((x): ValueRun[] => {
    const r = rec(x), id = text(r?.id, 80), startedAt = whole(r?.startedAt);
    return id && startedAt !== null ? [{ id, command: text(r?.command, VALUES_LIMITS.command), folder: text(r?.folder, VALUES_LIMITS.path) ?? "", startedAt, endedAt: whole(r?.endedAt), exit: whole(r?.exit, 255) }] : [];
  });
  const known = new Set(runs.map((r) => r.id)), seen = new Set<string>();
  const places = (Array.isArray(s.places) ? s.places : []).slice(0, VALUES_LIMITS.places).flatMap((x): ValuePlace[] => {
    const p = rec(x), run = text(p?.run, 80), n = whole(p?.n, VALUES_LIMITS.count), last = text(p?.last, VALUES_LIMITS.chars), id = p?.id;
    if (typeof id !== "string" || !VALUE_ID.test(id) || seen.has(id) || !run || !known.has(run) || !n || last === null) return [];
    seen.add(id);
    return [{ id, run, n, last }];
  });
  return { v: 1, runs, places };
}

/** What `list` answers: the last values, newest first; null when there is no answer to read. */
export function parseValueList(v: unknown): string[] | null {
  const a = rec(v);
  return a?.ok === true && Array.isArray(a.values) ? a.values.slice(0, VALUES_LIMITS.values).flatMap((x) => text(x, VALUES_LIMITS.chars) ?? []) : null;
}
