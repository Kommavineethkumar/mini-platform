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
import { normalizeStain } from "./stain";
import { STAIN_CARRY_KEY, cleanCarried, wentInto, type CarriedStain } from "./stain-carry";
import { updateKv } from "./store";
import type { KvStore } from "./types";

/** The action Mini's window reads the values with. */
export const STAIN_NOTES_ACTION = "agent.stain.notes.v1";
/** The action Mini's window forgets a value for its site with (round eighty). */
export const STAIN_FORGET_ACTION = "agent.stain.carried.forget.v1";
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
const forgetKey = (v: string): string => normalizeStain(v).toLowerCase().replace(/\s+/g, "");

/** What `agent.stain.carried.forget.v1` was asked: one value for its site, or everything in the workspace (round eighty-one). */
export type ForgetInput = { value: string; origin: string } | { all: true };

/**
 * The input of `agent.stain.carried.forget.v1`: a value of 1 to 200 characters and a lower-case site, or `{ all: true }` with
 * neither; undefined for anything else (`all` that is not true, or beside a value or site).
 */
export function forgetInputOf(input: unknown): ForgetInput | undefined {
  if (!input || typeof input !== "object") return undefined;
  const { value, origin, all } = input as { value?: unknown; origin?: unknown; all?: unknown };
  if (all !== undefined) return all === true && value === undefined && origin === undefined ? { all: true } : undefined;
  if (typeof value !== "string" || typeof origin !== "string" || value.length > 200 || !SITE.test(origin)) return undefined;
  return forgetKey(value) ? { value, origin } : undefined;
}

/** The kept list without every entry of `value` from `origin` in `workspace` (any app it went into), and how many left. Pure. */
export function forgetCarried(list: readonly CarriedStain[], workspace: string, value: string, origin: string): { list: CarriedStain[]; forgot: number } {
  const want = forgetKey(value);
  const kept = list.filter((e) => !(e.workspace === workspace && e.origin === origin && forgetKey(e.value) === want));
  return { list: kept, forgot: list.length - kept.length };
}

/** Forget `value` from `origin` in `workspace` in the stored list. Writes only when something matched. Answers how many. */
export async function forgetCarriedIn(kv: KvStore, workspace: string, now: number, value: string, origin: string): Promise<number> {
  let forgot = 0;
  await updateKv<unknown>(kv, STAIN_CARRY_KEY, (cur) => {
    const out = forgetCarried(cleanCarried(cur, now), workspace, value, origin);
    forgot = out.forgot;
    return out.forgot ? out.list : undefined;
  });
  return forgot;
}

/** The kept list without every entry of `workspace` (any value, site and app), and how many left (round eighty-one). Pure. */
export function forgetAllCarried(list: readonly CarriedStain[], workspace: string): { list: CarriedStain[]; forgot: number } {
  const kept = list.filter((e) => e.workspace !== workspace);
  return { list: kept, forgot: list.length - kept.length };
}

/** Forget every entry of `workspace` in the stored list. Writes only when something matched. Answers how many. */
export async function forgetAllCarriedIn(kv: KvStore, workspace: string, now: number): Promise<number> {
  let forgot = 0;
  await updateKv<unknown>(kv, STAIN_CARRY_KEY, (cur) => {
    const out = forgetAllCarried(cleanCarried(cur, now), workspace);
    forgot = out.forgot;
    return out.forgot ? out.list : undefined;
  });
  return forgot;
}
