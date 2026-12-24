// The list holds the newest notes (core.ts LISTED), not the whole library. This says so under its last row, with how many there
// are, and brings in more when the person asks. A list that is all of them has no line.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Spinner } from "@mini/kit";
import { api } from "../api";
import type { NotesStore } from "../collab";
import { LISTED, LISTED_MOST, type NoteView } from "../core";
import type { Announce, Ref } from "./types";

const STEPS = [500, 1000, LISTED_MOST];

export interface MoreNotes {
  /** How many notes there are, when the list holds fewer. */
  total: number | undefined;
  /** The list is every note there is. False too when that is not known. */
  every: boolean;
  /** The list to show, as long as was asked for. */
  read: () => Promise<NoteView[]>;
  /** Bring in more: the next step, or for a filter everything the list can hold. Undefined when it holds that already. */
  more?: (all: boolean) => void;
  busy: boolean;
}

export function useMoreNotes({ store, workspace, notes, load, announce }: { store: Ref<NotesStore>; workspace: Ref<string | undefined>; notes: NoteView[] | null; load: Ref<() => Promise<void>>; announce: Announce }): MoreNotes {
  const want = useRef({ workspace: workspace.current, most: LISTED });
  const [total, setTotal] = useState<number>();
  const [busy, setBusy] = useState(false);
  const most = () => {
    // Another workspace starts from its newest notes.
    if (want.current.workspace !== workspace.current) want.current = { workspace: workspace.current, most: LISTED };
    return want.current.most;
  };
  const here = store.current === api ? notes?.length : undefined, full = here !== undefined && here >= most();
  useEffect(() => {
    if (!full) { setTotal(undefined); return; }
    let live = true;
    // Older Mini hosts and views without this say nothing, as before.
    void Promise.resolve(api.count?.()).then((n) => { if (live) setTotal(typeof n === "number" ? n : undefined); }, () => {});
    return () => { live = false; };
  }, [full, here, workspace.current]);
  const longer = async (n: number) => {
    try { return await api.list(undefined, n); } catch {
      // Too much text for one answer: the list goes back to what it held.
      want.current.most = LISTED;
      announce("That is too much to list at once. Search finds the rest.", true);
      return store.current.list();
    }
  };
  // The usual list is the store's own answer, no later than it comes: what a list read clears must not be said in between.
  const read = () => { const n = most(); return store.current !== api || n === LISTED ? store.current.list() : longer(n); };
  const partly = total !== undefined && here !== undefined && total > here;
  return {
    total: partly ? total : undefined, every: here !== undefined && (!full || (total !== undefined && total <= here)), read, busy,
    more: partly && most() < LISTED_MOST ? (all) => {
      if (busy) return;
      want.current.most = all ? LISTED_MOST : STEPS.find((n) => n > most()) ?? LISTED_MOST;
      setBusy(true);
      void load.current().finally(() => setBusy(false));
    } : undefined,
  };
}

const count = (n: number) => n.toLocaleString("en-US");

/** Under the last row. `filtered`: only some of the notes here are shown, so the line speaks of where Notes looked. `through`: a
 *  kept list (labs, lists/) looked further than the listed notes: in this many of the newest, or in every one (null). */
export function MoreNotesLine({ here: listed, more, filtered, through }: { here: number; more: MoreNotes; filtered: boolean; through?: number | null }) {
  const here = through ?? listed;
  // The keyboard goes on from the first note that was not there: the button moves down past them, or away.
  const pressed = useRef<{ list: Element; last?: string } | null>(null);
  useLayoutEffect(() => {
    const was = pressed.current;
    if (!was || more.busy) return;
    pressed.current = null;
    const rows = [...was.list.querySelectorAll<HTMLElement>("button.item")], at = rows.findIndex((r) => r.dataset.row === was.last);
    (rows[at + 1] ?? rows[at])?.focus({ preventScroll: true });
  }, [more.busy]);
  if (more.total === undefined || through === null || here >= more.total) return null;
  const press = (e: Event) => {
    const list = (e.currentTarget as Element).closest(".scroll");
    if (list) pressed.current = { list, last: [...list.querySelectorAll<HTMLElement>("button.item")].at(-1)?.dataset.row };
    more.more?.(filtered);
  };
  return (
    <div class="list-more">
      <p>{filtered ? `Looked in the ${count(here)} ${through ? "newest notes" : "notes listed here"}, of ${count(more.total)}.` : `Showing ${count(here)} of ${count(more.total)} notes.`} Search looks through all of them.</p>
      {more.more && <Button size="sm" onClick={press}>{more.busy ? <><Spinner /> Getting more notes…</> : filtered ? "Look in more notes" : "Show more notes"}</Button>}
    </div>
  );
}

const alike = (a: NoteView, b: NoteView): boolean => {
  const keys = Object.keys(a) as (keyof NoteView)[];
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k] || (typeof a[k] === "object" && JSON.stringify(a[k]) === JSON.stringify(b[k])));
};

/** The notes just read, with each one that is as it was kept as the same object, so its row and what is worked out from it stay. */
export function keepSame(was: NoteView[] | null, now: NoteView[]): NoteView[] {
  if (!was) return now;
  const had = new Map(was.map((n) => [n.id, n]));
  const next = now.map((n) => { const old = had.get(n.id); return old && alike(old, n) ? old : n; });
  return next.length === was.length && next.every((n, i) => n === was[i]) ? was : next;
}
