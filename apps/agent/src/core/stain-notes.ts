// Stain (Labs, off by default; round seventy-eight, marks shown inside the open note; round seventy-nine, and inside a file
// open in the Editor).
//
// Round thirty-two keeps, on this device and per workspace, each marked value the Agent wrote into one of Mini's apps
// (./stain-carry.ts). Notes and the Editor are separate apps: they cannot read the Agent's storage, and they may not call
// another app's actions. So Mini's own window asks for them, as the person, with `agent.stain.notes.v1` (its `app` input
// names Notes, the default, or the Editor), and tells that app's frames what it got with a `labs.stain` command
// (ui/shell/src/frame/stainNotes.ts), as it tells Notes frames whether Kin is on.
//
// The read is narrow: only the values kept as gone into the app asked about (a value written into Notes and later into
// another app still counts, round seventy-nine), only for the workspace the call runs in, only the value and its site (never
// the apps, the time or another workspace's), and nothing while the lab is off. It refuses every caller but the person (an
// agent run, another app, a guest). It reads only: nothing is written, nothing leaves Mini.
//
// Round eighty: a Forget in the shell's "What Stain kept" sheet also forgets the value for its site from this kept list, with
// `agent.stain.carried.forget.v1`, so the mark leaves the open note or file. The same guard: only the person. It removes
// every entry of that value and site in the workspace the call runs in (whatever app it went into, Memory and the Clipboard
// too), and only removes, so it works with the lab on or off. Nothing leaves Mini.
//
// Round eighty-one: the sheet's Forget all asks the same action with `{ all: true }` (never beside a value or site), which
// removes every entry of the workspace the call runs in, so every mark leaves the open notes and files. Same guard.
//
// Round ninety-five: Undo for "Forget this value" from a pressed mark. That forget asks with `undo: true`, and the Agent then
// keeps what it removed for two minutes (`STAIN_UNDO_KEY`, this device, at most `MAX_UNDOS`), answering an `undo` id. The
// sheet's Undo asks `agent.stain.carried.restore.v1 {undo}`, which puts those entries back as they were (their app, site and
// time; an entry past its 7 days stays out) and drops the record, so a second press restores nothing. Only the person may
// ask, only in the workspace the forget ran in, and only with the lab on: restoring only marks more, it never washes. A
// later forget of the same value, or Forget all, drops the matching records, so it can no longer be brought back. Nothing
// leaves Mini.
//
// Round one hundred and seven: the places on the shell's "What Stain kept" sheet. Round one hundred and four keeps, beside a
// value, the notes and files the Agent's own writes put it in (`spots`), but only the Agent's memory sheet showed them; the
// shell's sheet (Settings › Labs, and the one a press on a mark opens) could not say which note or file a value went into.
// Mini's own window now asks, as the person, with the read-only `agent.stain.places.v1 {values: [{value, origin}]}` (at most
// `MAX_PLACES_ASKED`) and gets back, for each asked value that has any in this workspace, its places: a note by id and short
// title, a file by its path relative to the workspace and the app that wrote it. Never a note's or a file's text, never
// another workspace's, nothing while the lab is off, and every caller but the person is refused. Reads only.
import { normalizeStain } from "./stain";
import { amountOf, sameAmount } from "./stain-amount";
import { MAX_SPOTS, STAIN_CARRY_KEY, cleanCarried, spotsOf, wentInto, type CarriedSpot, type CarriedStain } from "./stain-carry";
import { updateKv } from "./store";
import type { KvStore } from "./types";

/** The action Mini's window reads the values with. */
export const STAIN_NOTES_ACTION = "agent.stain.notes.v1";
/** The action Mini's window forgets a value for its site with (round eighty). */
export const STAIN_FORGET_ACTION = "agent.stain.carried.forget.v1";
/** The action Mini's window undoes a "Forget this value" with (round ninety-five). */
export const STAIN_RESTORE_ACTION = "agent.stain.carried.restore.v1";
/** Where the entries a forget removed wait for an Undo (round ninety-five). */
export const STAIN_UNDO_KEY = "mini.agent.stainCarriedUndo.v1";
/** How long a forget can be undone. The sheet offers Undo for 10 seconds, longer while it has the keyboard. */
export const UNDO_KEEP_MS = 2 * 60_000;
/** The most forgets kept for an Undo at once, across workspaces; the oldest goes first. */
export const MAX_UNDOS = 8;
/** The `via` of a value the Agent wrote into Notes (`appLabel("notes.create.v1")`). */
export const NOTES_VIA = "Notes";
/** The `via` of a value the Agent wrote into a file through the Editor (`appLabel("editor.write.v1")`). */
export const EDITOR_VIA = "Editor";
/** The apps the action answers for, by its `app` input, and the `via` each reads. */
export const STAIN_APPS = { notes: NOTES_VIA, editor: EDITOR_VIA } as const;
export type StainApp = keyof typeof STAIN_APPS;

export interface NoteStain {
  /** The value as the Agent wrote it. */
  value: string;
  /** The site of the page it came from. */
  origin: string;
}

/** The `app` input as one of the apps the action answers for, or undefined when it is not one. Absent is Notes. */
export function stainAppOf(input: unknown): StainApp | undefined {
  const app = input && typeof input === "object" ? (input as { app?: unknown }).app : undefined;
  if (app === undefined) return "notes";
  return app === "notes" || app === "editor" ? app : undefined;
}

/** The values kept as gone into `via` in `workspace`, newest first, once each per value and site. Pure. */
export function carriedInto(list: readonly CarriedStain[], workspace: string, via: string): NoteStain[] {
  const out = new Map<string, NoteStain>();
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (!e || e.workspace !== workspace || !wentInto(e, via)) continue;
    const key = `${e.value.includes("@") ? e.value.toLowerCase() : e.value}\n${e.origin}`;
    if (!out.has(key)) out.set(key, { value: e.value, origin: e.origin });
  }
  return [...out.values()];
}

/** The values kept as gone into Notes in `workspace`, newest first, once each per value and site. Pure. */
export const notesCarried = (list: readonly CarriedStain[], workspace: string): NoteStain[] => carriedInto(list, workspace, NOTES_VIA);

/** Read the kept values for `app` in `workspace`. A failed read answers none: a mark that is missing only shows less. */
export async function readCarriedFor(kv: KvStore, workspace: string, now: number, app: StainApp): Promise<NoteStain[]> {
  let raw: unknown;
  try {
    raw = await kv.get(STAIN_CARRY_KEY);
  } catch {
    return [];
  }
  return carriedInto(cleanCarried(raw, now), workspace, STAIN_APPS[app]);
}

/** Read the kept values for Notes in `workspace`. A failed read answers none: a mark that is missing only shows less. */
export const readNotesCarried = (kv: KvStore, workspace: string, now: number): Promise<NoteStain[]> => readCarriedFor(kv, workspace, now, "notes");

const SITE = /^[a-z0-9.-]{1,253}$/;
/** How a kept value and a value to forget are compared: normalised, case-blind, without spaces (as the sheet finds a row). */
export const forgetKey = (v: string): string => normalizeStain(v).toLowerCase().replace(/\s+/g, "");

/**
 * What `agent.stain.carried.forget.v1` was asked: one value for its site (with `undo`, kept for an Undo, round ninety-five), or
 * everything in the workspace (round eighty-one; with `undo`, kept for the Undo of Forget all in the shell's What Stain kept,
 * round one hundred and ninety-one).
 */
export type ForgetInput = { value: string; origin: string; undo?: true } | { all: true; undo?: true };

/**
 * The input of `agent.stain.carried.forget.v1`: a value of 1 to 200 characters and a lower-case site, or `{ all: true }` with
 * neither, each with `undo: true` or without it; undefined for anything else (`all` or `undo` that is not true, or `all`
 * beside a value or a site).
 */
export function forgetInputOf(input: unknown): ForgetInput | undefined {
  if (!input || typeof input !== "object") return undefined;
  const { value, origin, all, undo } = input as { value?: unknown; origin?: unknown; all?: unknown; undo?: unknown };
  if (undo !== undefined && undo !== true) return undefined;
  if (all !== undefined) return all === true && value === undefined && origin === undefined ? (undo ? { all: true, undo: true } : { all: true }) : undefined;
  if (typeof value !== "string" || typeof origin !== "string" || value.length > 200 || !SITE.test(origin)) return undefined;
  if (!forgetKey(value)) return undefined;
  return undo ? { value, origin, undo: true } : { value, origin };
}

/** The kept list without every entry of `value` from `origin` in `workspace` (any app it went into), and how many left. Pure. */
export function forgetCarried(list: readonly CarriedStain[], workspace: string, value: string, origin: string): { list: CarriedStain[]; forgot: number } {
  const want = forgetKey(value);
  const kept = list.filter((e) => !(e.workspace === workspace && e.origin === origin && forgetKey(e.value) === want));
  return { list: kept, forgot: list.length - kept.length };
}

/**
 * Forget `value` from `origin` in `workspace` in the stored list. Writes only when something matched. Answers how many, and,
 * with `undo` (an id maker) and something forgotten, the id an Undo brings it back with (round ninety-five). Any earlier
 * record kept for an Undo of the same value and site in `workspace` is dropped either way: forgotten again is forgotten.
 */
export async function forgetCarriedIn(kv: KvStore, workspace: string, now: number, value: string, origin: string, undo?: () => string): Promise<{ forgot: number; undo?: string }> {
  let gone: CarriedStain[] = [];
  await updateKv<unknown>(kv, STAIN_CARRY_KEY, (cur) => {
    const list = cleanCarried(cur, now);
    const out = forgetCarried(list, workspace, value, origin);
    const want = forgetKey(value);
    gone = list.filter((e) => e.workspace === workspace && e.origin === origin && forgetKey(e.value) === want);
    return out.forgot ? out.list : undefined;
  });
  const id = undo && gone.length ? undo() : undefined;
  const keep = id ? { id, workspace, at: now, entries: gone } : undefined;
  await updateUndos(kv, now, (list) => {
    const want = forgetKey(value);
    // Round one hundred and eighty-eight: only this value's entries leave an earlier record, so a Forget all kept for an Undo
    // still brings back the other values; a row's record holds this value only, so it goes whole, as before.
    const left = list.flatMap((u) => {
      if (u.workspace !== workspace) return [u];
      const entries = u.entries.filter((e) => !(e.origin === origin && forgetKey(e.value) === want));
      if (entries.length === u.entries.length) return [u];
      return entries.length ? [{ ...u, entries }] : [];
    });
    return keep ? [...left, keep].slice(-MAX_UNDOS) : left;
  });
  return id ? { forgot: gone.length, undo: id } : { forgot: gone.length };
}

/** The kept list without every entry of `workspace` (any value, site and app), and how many left (round eighty-one). Pure. */
export function forgetAllCarried(list: readonly CarriedStain[], workspace: string): { list: CarriedStain[]; forgot: number } {
  const kept = list.filter((e) => e.workspace !== workspace);
  return { list: kept, forgot: list.length - kept.length };
}

/**
 * Forget every entry of `workspace` in the stored list. Writes only when something matched. Answers how many. Every record
 * kept for an Undo in `workspace` is dropped too (round ninety-five), so Forget all can't be undone from an earlier forget.
 * Round one hundred and eighty-eight: with `undo` (an id maker) and something forgotten, everything it removed is kept as one
 * record for an Undo, the same two minutes as a row's, and its id is answered.
 */
export async function forgetAllCarriedIn(kv: KvStore, workspace: string, now: number): Promise<number>;
export async function forgetAllCarriedIn(kv: KvStore, workspace: string, now: number, undo: () => string): Promise<{ forgot: number; undo?: string }>;
export async function forgetAllCarriedIn(kv: KvStore, workspace: string, now: number, undo?: () => string): Promise<number | { forgot: number; undo?: string }> {
  let gone: CarriedStain[] = [];
  await updateKv<unknown>(kv, STAIN_CARRY_KEY, (cur) => {
    const list = cleanCarried(cur, now);
    const out = forgetAllCarried(list, workspace);
    gone = list.filter((e) => e.workspace === workspace);
    return out.forgot ? out.list : undefined;
  });
  const id = undo && gone.length ? undo() : undefined;
  const keep = id ? { id, workspace, at: now, entries: gone } : undefined;
  await updateUndos(kv, now, (list) => {
    const left = list.filter((u) => u.workspace !== workspace);
    return keep ? [...left, keep].slice(-MAX_UNDOS) : left;
  });
  if (!undo) return gone.length;
  return id ? { forgot: gone.length, undo: id } : { forgot: gone.length };
}

/** What a "Forget this value" removed, kept for an Undo (round ninety-five); or a Forget all (round one hundred and eighty-eight). */
export interface CarriedUndo {
  /** The id the forget answered, which the Undo asks with. */
  id: string;
  /** The workspace the forget ran in: only an Undo there brings it back. */
  workspace: string;
  /** When it was forgotten. */
  at: number;
  /** The entries it removed, as they were kept. */
  entries: CarriedStain[];
}

const UNDO_ID = /^stu_[a-f0-9]{16,32}$/;

/** A new id for a kept forget. */
export const newUndoId = (): string => `stu_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;

/** The `undo` input of `agent.stain.carried.restore.v1` when it is a well-formed id, else undefined. */
export function restoreInputOf(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const keys = Object.keys(input);
  const undo = (input as { undo?: unknown }).undo;
  return keys.length === 1 && typeof undo === "string" && UNDO_ID.test(undo) ? undo : undefined;
}

/**
 * Keep only well-formed records still within `UNDO_KEEP_MS` (none dated in the future), each with its entries cleaned as the
 * kept list is (an entry past its 7 days goes) and at least one left, oldest first, capped. Pure.
 */
export function cleanUndos(raw: unknown, now: number): CarriedUndo[] {
  const out: CarriedUndo[] = [];
  for (const u of Array.isArray(raw) ? raw.slice(-50) : []) {
    if (!u || typeof u !== "object" || Array.isArray(u)) continue;
    const { id, workspace, at, entries } = u as Record<string, unknown>;
    if (typeof id !== "string" || !UNDO_ID.test(id) || typeof workspace !== "string" || workspace.length > 200) continue;
    if (typeof at !== "number" || !Number.isFinite(at) || at > now + 60_000 || now - at > UNDO_KEEP_MS) continue;
    const kept = cleanCarried(entries, now).filter((e) => e.workspace === workspace);
    if (kept.length) out.push({ id, workspace, at, entries: kept });
  }
  return out.sort((a, b) => a.at - b.at).slice(-MAX_UNDOS);
}

/** Change the kept forgets; writes only when the cleaned list changes. */
async function updateUndos(kv: KvStore, now: number, change: (list: CarriedUndo[]) => CarriedUndo[]): Promise<void> {
  await updateKv<unknown>(kv, STAIN_UNDO_KEY, (cur) => {
    if (cur === undefined && change([]).length === 0) return undefined;
    const before = cleanUndos(cur, now);
    const after = change(before);
    return JSON.stringify(after) === JSON.stringify(cur ?? []) ? undefined : after;
  });
}

/**
 * Undo a "Forget this value" (or, round one hundred and eighty-eight, the memory sheet's Forget all): put back the entries the
 * forget with id `undo` removed in `workspace`, as they were, and drop
 * its record. Answers how many came back: 0 when there is no such record any more (undone already, past its two minutes,
 * forgotten again since, or another workspace's). An entry kept again meanwhile is merged with it, as any two writes are.
 */
export async function restoreCarriedIn(kv: KvStore, workspace: string, now: number, undo: string): Promise<number> {
  const record = cleanUndos(await kv.get(STAIN_UNDO_KEY), now).find((u) => u.id === undo && u.workspace === workspace);
  if (!record) return 0;
  let back = 0;
  await updateKv<unknown>(kv, STAIN_CARRY_KEY, (cur) => {
    const next = cleanCarried([...cleanCarried(cur, now), ...record.entries], now);
    const has = (e: CarriedStain) => next.some((n) => n.workspace === e.workspace && n.origin === e.origin && n.via === e.via && forgetKey(n.value) === forgetKey(e.value));
    back = record.entries.filter(has).length;
    return next;
  });
  await updateUndos(kv, now, (list) => list.filter((u) => u.id !== undo));
  return back;
}

/**
 * One value from one site the Agent put into Mini in a workspace (round ninety-eight, the memory sheet's list): every place
 * it went ("Notes", "Editor", Memory or the Clipboard), newest first, and when it last went into one.
 */
export interface WrittenRow {
  /** The value as the Agent last wrote it. */
  value: string;
  /** The site of the page it came from. */
  origin: string;
  /** The apps it went into, newest first, once each (`via` and `earlier` of every entry of this value and site). */
  places: string[];
  /**
   * The notes and files it went into that the Agent knows (round one hundred and four), newest first, once each, at most
   * `MAX_SPOTS`: what the list's Open buttons open. Empty for memory, a paste, or a value kept before this round.
   */
  spots: CarriedSpot[];
  /** When it last went into one. */
  at: number;
}

/**
 * The values kept in `workspace` as rows, newest first: one row per value and site, compared as a forget compares them
 * (`forgetKey`), so a row's Forget takes exactly that row away, its Memory and Clipboard entries too. Pure.
 */
export function writtenRows(list: readonly CarriedStain[], workspace: string): WrittenRow[] {
  const rows = new Map<string, WrittenRow>();
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (!e || e.workspace !== workspace) continue;
    const key = `${forgetKey(e.value)}\n${e.origin}`;
    let row = rows.get(key);
    if (!row) {
      row = { value: e.value, origin: e.origin, places: [], spots: [], at: e.at };
      rows.set(key, row);
    }
    for (const p of [e.via, ...(e.earlier ?? [])]) if (!row.places.includes(p)) row.places.push(p);
    if (e.spots?.length && row.spots.length < MAX_SPOTS) row.spots = spotsOf([...row.spots, ...e.spots]);
    if (e.at > row.at) row.at = e.at;
  }
  return [...rows.values()].sort((a, b) => b.at - a.at);
}

/** The action Mini's window reads a value's notes and files with (round one hundred and seven). */
export const STAIN_PLACES_ACTION = "agent.stain.places.v1";
/** The most values one ask may name: the sheet asks about the rows it shows and the pressed value. */
export const MAX_PLACES_ASKED = 50;

/** One value from one site Mini's window asks about. */
export interface PlacesAsk {
  value: string;
  origin: string;
}

/** The notes and files one asked value went into, with the value and site exactly as they were asked. */
export interface ValuePlaces {
  value: string;
  origin: string;
  /** Newest first, once each, at most `MAX_SPOTS`. */
  spots: CarriedSpot[];
}

/**
 * The input of `agent.stain.places.v1`: `{ values }` alone, 1 to `MAX_PLACES_ASKED` items, each a value of 1 to 200
 * characters (with something left once normalised) and a lower-case site, with no other key; undefined for anything else.
 */
export function placesInputOf(input: unknown): PlacesAsk[] | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const keys = Object.keys(input);
  const values = (input as { values?: unknown }).values;
  if (keys.length !== 1 || !Array.isArray(values) || values.length < 1 || values.length > MAX_PLACES_ASKED) return undefined;
  const out: PlacesAsk[] = [];
  for (const v of values) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
    if (Object.keys(v).some((k) => k !== "value" && k !== "origin")) return undefined;
    const { value, origin } = v as { value?: unknown; origin?: unknown };
    if (typeof value !== "string" || typeof origin !== "string" || value.length > 200 || !SITE.test(origin) || !forgetKey(value)) return undefined;
    out.push({ value, origin });
  }
  return out;
}

/**
 * Whether a kept value is the asked one: compared as a forget compares them (normalised, case-blind, without spaces), or, for
 * two amounts with a currency, by what they say ("EUR 22.00" is the kept "€22"), as the shell's sheet finds a row. Pure.
 */
export function sameKeptValue(kept: string, asked: string): boolean {
  if (forgetKey(kept) === forgetKey(asked)) return true;
  const a = amountOf(normalizeStain(kept));
  const b = amountOf(normalizeStain(asked));
  return !!a?.cur && !!b?.cur && sameAmount(a, b);
}

/**
 * For each asked value and site (once each, in the order asked), the notes and files the Agent put it into in `workspace`:
 * every kept row of that site whose value is the asked one, newest first, once each, at most `MAX_SPOTS`. Only values that
 * have one are answered; memory, a paste and a value kept before round one hundred and four have none. Pure.
 */
export function placesFor(list: readonly CarriedStain[], workspace: string, asked: readonly PlacesAsk[]): ValuePlaces[] {
  const rows = writtenRows(list, workspace).filter((r) => r.spots.length);
  const out: ValuePlaces[] = [];
  const seen = new Set<string>();
  for (const a of asked) {
    const key = `${a.value}\n${a.origin}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const spots = spotsOf(rows.filter((r) => r.origin === a.origin && sameKeptValue(r.value, a.value)).flatMap((r) => r.spots));
    if (spots.length) out.push({ value: a.value, origin: a.origin, spots });
  }
  return out;
}

/** Read the places of the asked values in `workspace`. A failed read answers none: a missing place only shows less. */
export async function readPlacesIn(kv: KvStore, workspace: string, now: number, asked: readonly PlacesAsk[]): Promise<ValuePlaces[]> {
  let raw: unknown;
  try {
    raw = await kv.get(STAIN_CARRY_KEY);
  } catch {
    return [];
  }
  return placesFor(cleanCarried(raw, now), workspace, asked);
}
