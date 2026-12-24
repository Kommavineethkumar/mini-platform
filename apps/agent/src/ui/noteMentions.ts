// "@" finds a note by its title: what the composer's list may offer, and the hook that asks Notes for it. Notes answers by its
// own read-only actions (`notes.search.v1`, `notes.list.v1`), under the person's rules like every call the Agent makes. A list
// row holds a title only: a note's words are read when the person picks it (`attachNote`), never while they type.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ActionInfo } from "../core/types";
import { tabText } from "./composerAdd";
import type { Controller } from "./controller";

const NOTES_APP = "dev.mini.notes";
/** How long typing must pause before Notes is asked. */
const WAIT_MS = 200;
/** Letters a plain "@word" needs before notes are looked for; `@note:` needs none and starts with the recent ones. */
const MIN_LETTERS = 2;
const MAX_NOTES = 20;

export interface NotePick { id: string; title: string }

/** The newest version of a Notes action that only reads. It must come from Notes: any app can declare an id of that shape. */
export function notesAction(actions: readonly Pick<ActionInfo, "id" | "appId" | "sideEffect">[], name: "search" | "list" | "get"): string | undefined {
  const re = new RegExp(`^notes\\.${name}\\.v\\d+$`);
  return actions.filter((a) => a.appId === NOTES_APP && re.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0]?.id;
}

/** The notes in an answer from Notes, by id and title. A note with no title is named by nothing a person could look for, so it is left out. */
export function notePicksFrom(raw: unknown): NotePick[] {
  const rows = typeof raw === "object" && raw ? (raw as { notes?: unknown }).notes : undefined;
  if (!Array.isArray(rows)) return [];
  const out = new Map<string, NotePick>();
  for (const r of rows) {
    const n = typeof r === "object" && r ? (r as Record<string, unknown>) : {};
    const title = tabText(n.title, 60);
    if (typeof n.id === "string" && n.id && title && !out.has(n.id)) out.set(n.id, { id: n.id, title });
  }
  return [...out.values()];
}

/**
 * The notes worth offering for `q`: titles that hold every word of it, those that start with it first, then the order Notes gave
 * (most recently edited). A note already on the message is left out. With `byText` (`@note:`), notes that match by their words
 * follow, because Notes found them and the person asked for notes.
 */
export function suggestNotes(notes: readonly NotePick[], q: string, attached: ReadonlySet<string | undefined>, byText: boolean): NotePick[] {
  const query = q.trim().toLowerCase();
  const all = query.split(/\s+/).filter(Boolean);
  const rank = (n: NotePick) => { const t = n.title.toLowerCase(); return t.startsWith(query) ? 0 : all.every((w) => t.includes(w)) ? 1 : 2; };
  return notes.filter((n) => !attached.has(noteChipId(n.id)) && (byText || rank(n) < 2))
    .map((n, i) => ({ n, i, r: rank(n) })).sort((a, b) => a.r - b.r || a.i - b.i).map(({ n }) => n);
}

/** The chip identity of a note, the same however it was picked (besideChips.ts), so one note is on a message once. */
export const noteChipId = (id: string) => `beside:note:${id}`;

/** Ask Notes for `q`, or for the recent notes when it is empty. Undefined when it did not answer: not installed, refused, or waiting for a decision. */
export async function findNotes(c: Pick<Controller, "mini" | "state">, q: string): Promise<NotePick[] | undefined> {
  const query = q.trim().slice(0, 100);
  const action = notesAction(c.state.actions ?? [], query ? "search" : "list");
  // Without a way to read a note, finding one leads nowhere.
  if (!action || !notesAction(c.state.actions ?? [], "get")) return undefined;
  try {
    const res = await c.mini.invoke(action, query ? { query, limit: MAX_NOTES } : { limit: MAX_NOTES });
    return res.status === "ok" ? notePicksFrom(res.output) : undefined;
  } catch {
    return undefined;
  }
}

/** The notes on offer. `is` says whether an empty list means anything: `in` that Notes answered, `silent` that it did not. */
export interface NoteOffer { notes: NotePick[]; is: "waiting" | "in" | "silent" | "off" }
type Found = { notes: NotePick[]; for?: string; silent?: boolean };
const NONE: Found = { notes: [] };

/**
 * The notes for the "@" list while it is open. `list` tells one opening of the list from the next: when Notes does not answer
 * (it may be waiting for the person's yes), it is not asked again until the list is opened anew, so typing never piles up requests.
 */
export function useNoteMentions(c: Controller, list: string | undefined, q: string, explicit: boolean): NoteOffer {
  const [found, setFound] = useState<Found>(NONE);
  const quiet = useRef<string>();
  const wanted = list !== undefined && (explicit || q.length >= MIN_LETTERS) && typeof c.findNotes === "function";
  useEffect(() => {
    if (list === undefined) quiet.current = undefined;
    if (!wanted) { setFound((f) => (f === NONE ? f : NONE)); return; }
    if (quiet.current === list) { setFound({ notes: [], for: q, silent: true }); return; }
    let stale = false;
    const t = setTimeout(() => {
      void c.findNotes(q).then((notes) => {
        if (!notes) quiet.current = list;
        if (!stale) setFound({ notes: notes ?? [], for: q, silent: !notes });
      });
    }, WAIT_MS);
    return () => { stale = true; clearTimeout(t); };
  }, [wanted, list, q, c]);
  return { notes: found.notes, is: !wanted ? "off" : found.for !== q ? "waiting" : found.silent ? "silent" : "in" };
}
