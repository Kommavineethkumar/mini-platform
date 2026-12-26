// Edit together (Labs, `labsTogether`): what is kept in the shared spaces, and the checks everything passes that comes out of them,
// since any client may write anything there. Pure. Design: docs/design/editor-edit-together.md.
import { ChangeSet, Text } from "@codemirror/state";
import { MAX_PATH } from "../comments/policy";

/** The space with one entry for each file that is being edited together, and the one of a single text. */
export const LOBBY = "together";
export const roomOf = (id: string): string => `together.${id}`;
/** The key of a shared text among Mini's shared items, and the tab of one a person joined (a draft: it is no file here). */
export const KEY = "live:";
export const TAB = "draft:together:";

/** A file may be this large to start (bytes), and no text of a step makes one longer than this (units). */
export const START_BYTES = 256 * 1024;
export const MAX_TEXT = 1_000_000;
/** The places for steps, and how many are made at once, ahead of the text. */
export const PLACES = 400;
export const PLACE_BATCH = 50;
/** The most a step, and a part of the whole text, may hold (bytes, of the 32 KB an entry takes), and how many parts there may be. */
export const STEP_BYTES = 20_000;
export const PART_BYTES = 24_000;
export const MAX_PARTS = 34;

export const HEAD = "head";
export const placeId = (n: number): string => `s${n % PLACES}`;
export const partId = (bank: number, i: number): string => `${bank ? "b" : "a"}${i}`;

type Rec = Record<string, unknown>;
const rec = (x: unknown): x is Rec => typeof x === "object" && x !== null && !Array.isArray(x);
const whole = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const word = (x: unknown, max: number): x is string => typeof x === "string" && x.length > 0 && x.length <= max;
export const ID = /^[a-z0-9]{8,24}$/;

export interface Head {
  t: "head";
  /** The whole text at version `v` is in the `n` parts of `bank`, `len` units long. */
  v: number; bank: 0 | 1; n: number; len: number;
  /** For each writer, the last of their steps that is in it. */
  seen: Record<string, number>;
  /** Someone is writing the next one, into the other bank. */
  claim?: { v: number; c: string };
}
export function readHead(x: unknown): Head | null {
  if (!rec(x) || x.t !== "head" || !whole(x.v) || (x.bank !== 0 && x.bank !== 1) || !whole(x.n) || x.n < 1 || x.n > MAX_PARTS || !whole(x.len) || x.len > MAX_TEXT || !rec(x.seen)) return null;
  const seen = Object.fromEntries(Object.entries(x.seen).filter((e): e is [string, number] => ID.test(e[0]) && whole(e[1])).slice(-MAX_SEEN));
  const claim = rec(x.claim) && whole(x.claim.v) && word(x.claim.c, 24) ? { v: x.claim.v, c: x.claim.c } : undefined;
  return { t: "head", v: x.v, bank: x.bank, n: x.n, len: x.len, seen, ...(claim ? { claim } : {}) };
}
/** Writers remembered in a snapshot, the latest. */
export const MAX_SEEN = 100;

/** Step `n`, by the writer `c` as their `i`th; `gone` once a snapshot made it needless and it was too large to keep. */
export interface Step { t: "step"; n: number; c: string; i: number; d: unknown; gone?: true }
export function readStep(x: unknown): Step | null {
  if (!rec(x) || x.t !== "step" || !whole(x.n) || !word(x.c, 24) || !whole(x.i)) return null;
  return { t: "step", n: x.n, c: x.c, i: x.i, d: x.d, ...(x.gone === true ? { gone: true as const } : {}) };
}
export const EMPTY_PLACE = { t: "place" } as const;

export interface Part { t: "part"; v: number; x: string }
export const readPart = (x: unknown): Part | null => (rec(x) && x.t === "part" && Number.isSafeInteger(x.v) && typeof x.x === "string" ? { t: "part", v: x.v as number, x: x.x } : null);
export const EMPTY_PART = { t: "part", v: -1, x: "" } as const;

/**
 * The change a step makes to `base`, or null when it cannot be one. Everybody has the same `base` at a step's number, so all of them
 * leave the same steps out.
 */
export function changeOf(d: unknown, base: Text): ChangeSet | null {
  if (!Array.isArray(d)) return null;
  // Sections as CodeMirror writes them: a length, or a length with the lines put in its place.
  for (const s of d) {
    if (whole(s)) continue;
    if (!Array.isArray(s) || !whole(s[0])) return null;
    for (let i = 1; i < s.length; i++) if (typeof s[i] !== "string" || /[\r\n]/.test(s[i])) return null;
  }
  try {
    const set = ChangeSet.fromJSON(d);
    return set.length === base.length && set.newLength <= MAX_TEXT ? set : null;
  } catch { return null; }
}

/** `text` in parts that each fit an entry, never cut inside a pair of units; null when it is too long for the parts there are. */
export function partsOf(text: string): string[] | null {
  const out: string[] = [], encoder = new TextEncoder(), size = (s: string) => encoder.encode(JSON.stringify(s)).length;
  for (let at = 0; at < text.length || !out.length;) {
    let n = Math.min(PART_BYTES, text.length - at);
    while (n > 1 && size(text.slice(at, at + n)) > PART_BYTES) n = Math.floor(n * 0.8);
    const last = text.charCodeAt(at + n - 1);
    if (at + n < text.length && last >= 0xd800 && last < 0xdc00) n--;
    out.push(text.slice(at, at + n));
    if (out.length > MAX_PARTS) return null;
    if (!n) break;
    at += n;
  }
  return out;
}
export const textOf = (s: string): Text => Text.of(s.split(/\r\n?|\n/));

/** A file that is being edited together, as the workspace sees it: its name, never its folder. */
export interface Live { id: string; name: string; by: { id: string; name: string }; at: number }
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
/** A teammate's words on one line, without the characters that hide or turn text around. */
export const plain = (s: string, max: number): string => [...s.replace(HIDDEN, "")].slice(0, max).join("").trim();
export function readLive(id: string, x: unknown, by: string): Live | null {
  const key = id.startsWith("f.") ? id.slice(2) : "";
  if (!ID.test(key) || !rec(x) || x.t !== "file" || !word(x.name, MAX_PATH) || !rec(x.by) || x.by.id !== by || !word(x.by.name, 200) || !whole(x.at)) return null;
  const name = plain(x.name, 120), who = plain(x.by.name, 60);
  return name && who ? { id: key, name, by: { id: by, name: who }, at: x.at } : null;
}
export const liveId = (id: string): string => `f.${id}`;

/** Where a person is: a place in version `v`, sent with their presence. */
export interface Caret { c: string; v: number; anchor: number; head: number }
export function readCaret(peer: { cursor?: unknown; live?: unknown }): Caret | null {
  const { cursor, live } = peer;
  if (!rec(cursor) || !rec(live) || !whole(cursor.anchor) || !whole(cursor.head) || !whole(live.v) || !word(live.c, 24)) return null;
  return { c: live.c, v: live.v, anchor: cursor.anchor, head: cursor.head };
}

const andList = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
export const peopleWords = (names: string[]): string => {
  const all = [...new Set(names)];
  if (!all.length) return "Nobody else is here yet";
  return `${all.length > 3 ? `${all.slice(0, 2).join(", ")} and ${all.length - 2} others` : andList(all)} ${all.length === 1 ? "is" : "are"} here`;
};
