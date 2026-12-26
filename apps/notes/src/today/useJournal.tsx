// The Journal (part of "A note for today", labs setting `labsToday`): the days of the day notes on a calendar, in the editor's
// place. Everything it shows is worked out from the notes themselves; it keeps nothing of its own. Opening, making and changing a
// day's note goes through useToday.tsx, so there is one note for a day however it is reached.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { api, explain } from "../api";
import { LISTED, LISTED_MOST, isTrashed, type NoteView } from "../core";
import type { BackTodo, Span } from "../lookback/model";
import type { Announce, Sel } from "../ui/types";
import { monthOf, readDay, type Day } from "./days";
import { JournalPage } from "./JournalPage";
import type { Mood } from "./mood";
import { dayNotes, type DayBook } from "./model";
import type { Start } from "./useToday";

export type JournalView = "month" | "year" | "look";
export interface JournalLinks { onWikiLink: (title: string) => void; onLink: (url: string) => boolean; hasNote: (title: string) => boolean }
/** Where the person is in the Journal. `from`: the note opened from it, which Back returns from; `back`: the note it was opened from. */
interface Open { view: JournalView; day: string; month: string; span?: Span; from?: string; back?: string }

/** Notes of days that are past the longest list, read one by one, at most this many. */
const ONE_BY_ONE = 400;

interface Older { ws: string | undefined; notes: NoteView[]; /** Not every note could be read, so a day may be missing. */ partly: boolean }

export function useJournal({ on, ws, sel, notes, book, today, compact, blocked, others, closeOthers, leaveNote, links, openNote, openDay, showLine, tick, openTag, setMood, upsert, announce, list }: {
  on: boolean; ws: string | undefined; sel: Sel; notes: NoteView[] | null; book: DayBook | null; today: string; compact: boolean;
  blocked: boolean; others: boolean; closeOthers: () => void; leaveNote: () => Promise<boolean>; links: JournalLinks;
  openNote: (id: string, byId?: boolean) => Promise<boolean>;
  openDay: (day: string, start?: Start, on?: (id: string) => void) => Promise<boolean>;
  /** Bring a line of the note just opened in sight. */
  showLine: (id: string, line: number) => void;
  tick: (todo: BackTodo, done: boolean) => Promise<string | null>; openTag: (tag: string) => void;
  setMood: (day: string, mood: Mood | null) => Promise<string | null>;
  upsert: (n: NoteView, keepNewer?: boolean) => void; announce: Announce;
  /** As many notes as one answer holds, newest first. */
  list: () => Promise<NoteView[]>;
}): { row: ComponentChildren; page: ComponentChildren; shown: boolean; show: (day?: string) => Promise<void>; close: () => void } {
  const [open, setOpen] = useState<Open | null>(null);
  const [older, setOlder] = useState<Older | null>(null);
  const row = useRef<HTMLButtonElement>(null);
  const shown = on && !!open && sel.kind === "none" && !blocked && !others;
  const selId = sel.kind === "note" ? sel.id : null;
  useEffect(() => {
    if (open && (!on || blocked || others || (sel.kind !== "none" && selId !== open.from))) setOpen(null);
  }, [open, on, blocked, others, sel.kind, selId]);
  useEffect(() => { setOpen(null); setOlder(null); }, [ws]);

  // A library past the listed notes: the older ones are read while the Journal is open, and a day's note past even those by its id.
  const wide = shown && !!book && (notes?.length ?? 0) >= LISTED;
  useEffect(() => {
    if (!wide || !book) return;
    let live = true;
    void (async () => {
      let all: NoteView[] = [], partly = false;
      try { all = await list(); } catch { partly = true; }
      partly ||= all.length >= LISTED_MOST;
      if (!live) return;
      const have = new Set([...all, ...(notes ?? [])].map((n) => n.id)), rest = Object.values(book.notes).filter((id) => !have.has(id));
      const got: NoteView[] = [];
      let next = 0, failed = rest.length > ONE_BY_ONE;
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (live && next < Math.min(rest.length, ONE_BY_ONE)) {
          const id = rest[next++];
          // One that was deleted has no day here any more; one that could not be read is said.
          if (id) try { got.push(await api.get(id, ws)); } catch (e) { if (!/^No note with id|in Trash/.test(String((e as Error)?.message))) failed = true; }
        }
      }));
      if (live) setOlder({ ws, notes: [...all, ...got], partly: partly || failed });
    })();
    return () => { live = false; };
  }, [wide, book, ws]);

  const reading = wide && older?.ws !== ws;
  const all = useMemo(() => {
    if (!open || !notes) return null;
    if (older?.ws !== ws || !older) return notes;
    const by = new Map(older.notes.map((n) => [n.id, n]));
    for (const n of notes) by.set(n.id, n);
    return [...by.values()];
  }, [!open, notes, older, ws]);
  const days = useMemo(() => {
    if (!all || !book) return null;
    const by = new Map(all.filter((n) => !isTrashed(n)).map((n) => [n.id, n])), out = new Map<string, Day>();
    for (const d of dayNotes(book, [...by.values()], (id) => !by.has(id))) { const n = by.get(d.id); if (n) out.set(d.day, readDay(d.day, n)); }
    return out;
  }, [all, book]);

  /** Without a day: today, or where the person was when they opened the note that is shown now. */
  const show = async (asked?: string) => {
    const day = asked ?? today;
    const back = selId ?? undefined;
    if (sel.kind !== "none" && !await leaveNote()) return;
    closeOthers();
    setOpen((o) => (o && !asked ? { ...o } : { view: "month", day, month: monthOf(day), ...(asked && back ? { back } : {}) }));
  };
  const close = () => {
    const back = open?.back;
    setOpen(null);
    if (back) void openNote(back, true); else setTimeout(() => (row.current ?? document.querySelector<HTMLElement>(".notes .list-head input"))?.focus(), 0);
  };
  /** The text of a look back, kept as an ordinary note: the one of that name when it is there already. */
  const saveNote = async (title: string, text: string): Promise<string | null> => {
    const from = (id: string) => setOpen((o) => o && { ...o, from: id });
    try {
      const had = all?.find((n) => n.title === title);
      if (had) { from(had.id); await openNote(had.id, true); return null; }
      const made = await api.create(text, false, ws);
      upsert(made.note); from(made.id); await openNote(made.id, true);
      return null;
    } catch (e) { return explain(e); }
  };

  return {
    shown, show, close: () => setOpen(null),
    row: on && notes && (
      <div class="journal-way" data-mini-region="note-list/journal" data-mini-region-label="Journal">
        <button ref={row} type="button" class="rail-row" aria-pressed={shown} title="Your days on a calendar" onClick={() => { if (shown) setOpen(null); else void show(); }}>
          <Icon name="book" size={14} /><span class="rail-label">Journal</span>
        </button>
      </div>
    ),
    page: shown && open && (
      <JournalPage key={`${ws}`} days={days} reading={reading} partly={!!older?.partly && older.ws === ws} today={today} compact={compact || !!open.back} view={open.view} day={open.day} month={open.month} span={open.span ?? "week"} tick={tick}
        openAt={(id, line) => { setOpen((o) => o && { ...o, from: id }); void openNote(id, true).then((ok) => { if (ok && line !== undefined) showLine(id, line); }); }}
        openTag={(tag) => { if (compact) setOpen(null); openTag(tag); }}
        go={(to) => setOpen((o) => o && { ...o, ...to })} links={links} landing={!!open.from}
        openDay={(day, start) => openDay(day, start, (id) => setOpen((o) => o && { ...o, from: id }))} setMood={setMood}
        saved={(title) => !!all?.some((n) => n.title === title)} saveNote={saveNote} announce={announce} onBack={close} backLabel={open.back ? "Back to the note" : "Back to notes"} />
    ),
  };
}
