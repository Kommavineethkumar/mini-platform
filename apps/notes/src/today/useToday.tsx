// A note for today (labs, setting `labsToday`): the way in from the notes list, and the strip over a day's note with the days
// before and after it and the to-dos left open from the last one. With the switch off it draws nothing and reads nothing.
//
// Only for the notes on this device. In a team room two people pressing Today at once would each make a note for the same day,
// and moving a to-do writes two shared notes with no way to do both or neither: a team has its own, useTeamToday.tsx.
//
// The Journal (useJournal.tsx) shows these days on a calendar. It opens and makes the note of any day through `openDay` here, so
// that there is one way a day's note is found and made, and never two notes for one day.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, IconButton } from "@mini/kit";
import { api, explain } from "../api";
import { useLocalDay } from "../bringback/useLocalDay";
import { CHANGED_SINCE, LISTED, LISTED_MOST, extractActionItemLines, titleOf, type NoteView } from "../core";
import { applyEditInPlace } from "../insert/textEdit";
import { useLabSwitch } from "../labSwitch";
import { lineStart, showSpot } from "../placeView";
import type { Todo } from "../todos/model";
import type { Announce, NotesRefs, Sel } from "../ui/types";
import { DayRow, DayStrip } from "./DayParts";
import { DayStart } from "./DayStart";
import { bodyOfDay, onThisDay, readDay, wrote, type Before, type Day } from "./days";
import { DAY_KEY, addTodos, dayBook, dayBookOver, dayName, dayNotes, dayOf, dayOfTitle, dayTitle, dayWord, giveBack, markMoved, takeOut, takeTodos, type DayBook, type DayNote, type Moved } from "./model";
import { moodOf, withMood, type Mood } from "./mood";
import { withQuestion } from "./questions";
import { useJournal, type JournalLinks } from "./useJournal";

export const TODAY_LAB = "labsToday";

export interface Today { row: ComponentChildren; strip: ComponentChildren }
/** The Journal, in the editor's place while it is open. `close`: another page takes its place. */
export interface TodayJournal extends Today { page: ComponentChildren; shown: boolean; close: () => void; /** Open the Journal, as a widget asks for. */ show: () => void; /** For the start page: today's note, and what was written on this day before. */ start?: ForStart }
export interface ForStart { entry: Day | undefined; before: Before[]; open: (start?: Start) => void; openNote: (id: string) => void }
/** How a day's note starts when it is made: its mood, a question to answer. */
export interface Start { mood?: Mood; question?: string }
interface Brought { noteId: string; oldId: string; name: string; moved: Moved[]; before: string; after: string }

const missing = (e: unknown): boolean => /^No note with id|in Trash/.test(String((e as Error)?.message));

export function useToday(
  { selRef, draftRef, taRef, previewRef, workspace, store, readOnlyRef, navigation, conflictRef }: NotesRefs,
  { sel, notes, draft, personal, compact, blocked, others, closeOthers, leaveNote, links, tick, openTag, composing, announce, upsert, onInput, flush, openNote, setError }: {
    sel: Sel; notes: NoteView[] | null; draft: string; compact: boolean;
    /** Trash or another app's source is in view. */
    blocked: boolean;
    /** Another page (To-dos, Connections) is in the editor's place, and how to close it. */
    others: boolean; closeOthers: () => void;
    leaveNote: () => Promise<boolean>; links: JournalLinks; tick: (todo: Todo, done: boolean) => Promise<string | null>; openTag: (tag: string) => void; composing: () => boolean; announce: Announce;
    /** This device's own notes are shown, not a team room or a copy of one. */
    personal: boolean;
    upsert: (n: NoteView, keepNewer?: boolean) => void; onInput: (text: string) => void; flush: () => Promise<boolean>;
    openNote: (id: string, byId?: boolean) => Promise<boolean>; setError: (e: string | null) => void;
  },
): TodayJournal {
  const on = useLabSwitch(TODAY_LAB) && personal;
  const ws = workspace.current;
  const [book, setBook] = useState<{ ws: string | undefined; book: DayBook } | null>(null);
  const [busy, setBusy] = useState(false);
  const [brought, setBrought] = useState<Brought | null>(null);
  const [notice, setNotice] = useState<{ noteId: string; text: string } | null>(null);
  const working = useRef(false);
  const strip = useRef<HTMLElement>(null);
  const selId = sel.kind === "note" ? sel.id : null;
  const today = useLocalDay(on);
  // What was just done, or could not be, is said over the note it is about, until the person leaves it.
  useEffect(() => { setBrought((b) => (b?.noteId === selId ? b : null)); setNotice((n) => (n?.noteId === selId ? n : null)); }, [selId]);

  const here = (at: string | undefined, source: typeof store.current) => at === workspace.current && at === mini.context?.workspace && source === store.current && store.current === api;
  useEffect(() => {
    if (!on) { setBook(null); setBrought(null); setNotice(null); return; }
    let live = true;
    mini.kv.get(DAY_KEY, ws).then((v) => { if (live) setBook({ ws, book: dayBook(v) }); }, () => { if (live) setBook({ ws, book: { notes: {} } }); });
    return () => { live = false; };
  }, [on, ws]);
  // Another window or pane of Notes may make a day's note too.
  useEffect(() => {
    if (!on) return;
    return mini.on("storage.changed", (e) => {
      const { workspace: at, key } = (e ?? {}) as { workspace?: string; key?: string };
      if (key !== DAY_KEY || (at && at !== ws)) return;
      void mini.kv.get(DAY_KEY, ws).then((v) => { if (ws === workspace.current) setBook({ ws, book: dayBook(v) }); }, () => { /* what was read before stays */ });
    });
  }, [on, ws]);
  /** Change what is kept, on top of what storage holds now (another pane may have written it). A failed read writes nothing. */
  const keep = async (at: string | undefined, change: (b: DayBook) => DayBook) => {
    const stored = await mini.kv.get(DAY_KEY, at), next = change(dayBook(stored));
    await mini.kv.set(DAY_KEY, dayBookOver(stored, next), at);
    if (at === workspace.current) setBook({ ws: at, book: next });
  };

  /** Days' notes that are not listed and turned out to be gone. A long library lists only its newest, so one that is missing may still be there. */
  const [lost, setLost] = useState<ReadonlySet<string>>(new Set());
  const days = useMemo(() => {
    if (!on || !notes || !book || book.ws !== ws) return [];
    const ids = new Set(notes.map((n) => n.id));
    return dayNotes(book.book, notes, (id) => !ids.has(id) && (notes.length < LISTED || lost.has(id)));
  }, [on, notes, book, ws, lost]);
  const mine = selId ? days.find((d) => d.id === selId) : undefined;

  /** Put the keyboard at the end of the note, ready to write. */
  const toEnd = (id: string) => setTimeout(() => {
    if (selRef.current.kind !== "note" || selRef.current.id !== id) return;
    const at = draftRef.current.length;
    showSpot(draftRef.current, at, at, taRef.current, previewRef.current);
  }, 0);

  /**
   * The id of a day's note, made with `text` when there is none. The book says which it is; without a word there, the title does,
   * looked for in every note, since a day long ago may be past the listed ones. Null when this view went elsewhere meanwhile.
   */
  const noteOfDay = async (day: string, text: string): Promise<{ id: string; made: boolean } | null> => {
    const at = workspace.current, source = store.current;
    let id: string | undefined, unsure: unknown;
    try { id = dayBook(await mini.kv.get(DAY_KEY, at)).notes[day]; } catch (e) { unsure = e; }
    if (id) {
      // Only a note that is really gone is made again: a read that failed for another reason must not make a second one.
      try { await api.get(id, at); } catch (e) { if (!missing(e)) throw e; id = undefined; }
    }
    const known = id;
    if (!id) {
      const title = titleOf(dayTitle(day)), its = (list: readonly NoteView[]) => (list.find((n) => titleOf(n.text) === title) ?? list.find((n) => dayOfTitle(titleOf(n.text)) === day))?.id;
      const listed = await api.list();
      id = its(listed) ?? (listed.length >= LISTED ? its(await api.search(title)) : undefined);
    }
    if (!here(at, source)) return null;
    // Its title may have been changed, and which note it is could not be read: another one for the same day is not made.
    if (!id && unsure) throw unsure;
    let made = false;
    if (!id) {
      const now = await api.create(text, false, at);
      id = now.id; made = true;
      if (here(at, source)) upsert(now.note);
    }
    const found = id;
    if (found !== known) await keep(at, (b) => ({ ...b, notes: { ...b.notes, [day]: found } })).catch(() => { /* its title still finds it */ });
    return here(at, source) ? { id: found, made } : null;
  };
  const startOf = (day: string, { mood, question }: Start): string => {
    const text = withMood(`${dayTitle(day)}\n\n`, mood ?? null);
    return question ? withQuestion(text, question) : text;
  };
  /** Open a day's note, made on the way if there is none, with the keyboard at its end. `on`: the note is known and about to open. */
  const openDay = async (day: string, start: Start = {}, on?: (id: string) => void): Promise<boolean> => {
    if (working.current) return false;
    if (readOnlyRef.current) { setError("View only: a note for a day can't be made here."); return false; }
    working.current = true;
    const at = workspace.current, source = store.current;
    try {
      if (!await flush()) return false;
      const nav = navigation.current, found = await noteOfDay(day, startOf(day, start));
      if (!found || nav !== navigation.current) return false;
      on?.(found.id);
      if (!(selRef.current.kind === "note" && selRef.current.id === found.id) && !await openNote(found.id, true)) return false;
      // A question chosen for a note that was there already goes to its end.
      if (start.question && !found.made) await write(withQuestion(draftRef.current, start.question));
      toEnd(found.id);
      return true;
    } catch (e) { if (here(at, source)) setError(explain(e)); return false; }
    finally { working.current = false; }
  };

  const at = mine ? days.indexOf(mine) : -1;
  const before = at > 0 ? days[at - 1] : undefined, after = at >= 0 ? days[at + 1] : undefined;
  // An arrow must not lead to a note in Trash: every day behind it would be out of reach.
  useEffect(() => {
    let live = true;
    for (const d of [before, after]) if (d && !notes?.some((n) => n.id === d.id)) void api.get(d.id, ws).catch((e) => { if (live && missing(e)) setLost((all) => new Set(all).add(d.id)); });
    return () => { live = false; };
  }, [before?.id, after?.id]);

  // What the last day's note before today left open. Only looked at while today's note is the one shown.
  const left = useMemo(() => {
    if (!mine || mine.day !== today || !before || book?.book.later === today) return null;
    const n = notes?.find((x) => x.id === before.id);
    const count = n?.text.includes("[ ]") ? extractActionItemLines(n.text).length : 0;
    return count ? { id: before.id, day: before.day, count } : null;
  }, [mine, before, notes, book, today]);

  /** Rewrite note `id` from its text as stored now, refusing to write over a change made since that read (one more try, then words). */
  const rewrite = async (id: string, ws0: string | undefined, edit: (text: string) => string): Promise<string | null> => {
    for (let attempt = 0; ; attempt++) {
      try {
        const cur = await api.get(id, ws0);
        const text = edit(cur.text);
        if (text === cur.text) return null;
        const saved = await api.update(id, { text }, ws0, cur.updatedAt);
        if (saved?.id !== id || saved.text !== text) return "Notes could not confirm the change.";
        if (ws0 === workspace.current && store.current === api) upsert(saved, true);
        return null;
      } catch (e) {
        if (attempt === 0 && String((e as Error)?.message).includes(CHANGED_SINCE)) continue;
        return missing(e) ? "That note is not in your notes any more." : explain(e);
      }
    }
  };
  /** Put `text` in the open note and save it, as typing does; false when it could not be saved (the words stay in the editor). */
  const write = async (text: string) => { onInput(text); return flush(); };
  const open = (id: string, ws0: string | undefined, source: typeof store.current) => here(ws0, source) && selRef.current.kind === "note" && selRef.current.id === id;
  const focusStrip = () => setTimeout(() => strip.current?.querySelector<HTMLElement>(".day-act")?.focus(), 0);

  const run = async (noteId: string, work: (say: (text: string) => void) => Promise<void>) => {
    if (working.current || readOnlyRef.current) return;
    working.current = true; setBusy(true); setNotice(null);
    const inside = !!strip.current?.contains(document.activeElement);
    try { await work((text) => setNotice({ noteId, text })); }
    finally { working.current = false; setBusy(false); if (inside) focusStrip(); }
  };
  const bring = () => left && mine && run(mine.id, async (say) => {
    const ws0 = workspace.current, source = store.current, id = mine.id, name = dayName(left.day, today);
    const title = titleOf(draftRef.current);
    if (!await flush() || !open(id, ws0, source)) { say("Today's note could not be saved, so nothing was moved."); return; }
    let moved: Moved[];
    try { moved = takeTodos((await api.get(left.id, ws0)).text, title === "Untitled" || title.endsWith("…") ? dayTitle(today) : title).moved; }
    catch (e) { say(`Nothing was moved. ${explain(e)}`); return; }
    if (!moved.length || !open(id, ws0, source)) return;
    // Today's note first: if anything fails after this, a to-do is in two places for a moment, never in none.
    const was = draftRef.current, now = addTodos(was, moved.map((m) => m.added));
    if (!await write(now)) { say(`Today's note could not be saved, so the to-dos from ${name} were left there too.`); return; }
    let sent: Moved[] = [];
    const why = await rewrite(left.id, ws0, (text) => { const m = markMoved(text, moved); sent = m.done; return m.text; });
    // Any that could not be marked there (the note changed meanwhile) are not kept twice.
    const kept = why ? moved : moved.filter((m) => !sent.includes(m));
    if (kept.length && open(id, ws0, source)) await write(takeOut(draftRef.current, kept, was, now).text);
    if (why || !sent.length) { say(`Nothing was moved. ${why ?? "Those to-dos were changed just now."}`); return; }
    setBrought({ noteId: id, oldId: left.id, name, moved: sent, before: was, after: now });
  });
  const undo = () => brought && run(brought.noteId, async (say) => {
    const { noteId, oldId, name, moved, before: was, after: now } = brought;
    const ws0 = workspace.current, source = store.current;
    if (!await flush() || !open(noteId, ws0, source)) { say("Today's note could not be saved, so nothing was undone."); return; }
    const still = takeOut(draftRef.current, moved, was, now).out;
    let back: Moved[] = [];
    // The earlier note first, and only what is open there again leaves today's.
    const why = await rewrite(oldId, ws0, (text) => { const r = giveBack(text, still); back = r.done; return r.text; });
    if (why) { say(`Nothing was undone. ${why}`); return; }
    if (!back.length) { setBrought(null); say("Those to-dos have changed since, so they were left as they are."); return; }
    if (open(noteId, ws0, source) && !await write(takeOut(draftRef.current, back, was, now).text)) { say(`They are open again in the note from ${name}, but today's note could not be saved.`); return; }
    setBrought(null);
    if (back.length < moved.length) { const n = moved.length - back.length; say(`${n} of them changed since, so ${n === 1 ? "it stays" : "they stay"} here.`); };
  });
  const notNow = () => { const day = today; if (book) setBook({ ...book, book: { ...book.book, later: day } }); void keep(ws, (b) => ({ ...b, later: day })).catch(() => { /* asked again next time */ }); taRef.current?.focus(); };

  /** Change the open note from a control beside it, so that the text box's own undo takes it back. */
  const changeOpen = (make: (text: string) => string): void => {
    if (readOnlyRef.current || conflictRef.current || composing()) return;
    const was = draftRef.current, now = make(was), ta = taRef.current;
    if (now === was) return;
    if (!ta?.isConnected || ta.disabled || ta.readOnly || ta.value !== was) { void write(now); return; }
    let from = 0, end = 0;
    const most = Math.min(was.length, now.length);
    while (from < most && was[from] === now[from]) from++;
    while (end < most - from && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
    const insert = now.slice(from, now.length - end), to = from + insert.length;
    applyEditInPlace(ta, { from, to: was.length - end, insert, selFrom: to, selTo: to });
  };
  /** The mood of a day, from the Journal: said in its note, which is made if there is none. Answers why not, or null. */
  const setMood = async (day: string, mood: Mood | null): Promise<string | null> => {
    if (working.current) return null;
    working.current = true;
    const at = workspace.current;
    try {
      const found = await noteOfDay(day, startOf(day, { mood: mood ?? undefined }));
      return !found || found.made ? null : await rewrite(found.id, at, (text) => withMood(text, mood));
    } catch (e) { return explain(e); }
    finally { working.current = false; }
  };
  const journal = useJournal({
    on, ws, sel, notes, book: book && book.ws === ws ? book.book : null, today, compact, blocked, others, closeOthers, leaveNote, links, openNote, openDay, setMood, upsert, announce, tick, openTag,
    showLine: (id, line) => requestAnimationFrame(() => { if (selRef.current.kind === "note" && selRef.current.id === id) { const at = lineStart(draftRef.current, line); showSpot(draftRef.current, at, at, taRef.current, previewRef.current); } }),
    list: () => api.list(undefined, LISTED_MOST),
  });
  if (!on) return { row: null, strip: null, page: null, shown: false, close: () => {}, show: () => {} };
  const read = (): Pick<ForStart, "entry" | "before"> => {
    const by = new Map(notes?.map((n) => [n.id, n])), all = new Map(days.flatMap((d) => { const n = by.get(d.id); return n ? [[d.day, readDay(d.day, n)] as const] : []; })), entry = all.get(today);
    return { entry: wrote(entry) ? entry : undefined, before: onThisDay(today, all) };
  };
  const openingOf = (d: DayNote): string => { const n = notes?.find((x) => x.id === d.id); return n ? readDay(d.day, n).opening : ""; };
  const moved = brought && brought.noteId === selId ? brought : null;
  const words = notice && notice.noteId === selId ? notice.text : null;
  const things = (n: number) => `${n} ${n === 1 ? "to-do" : "to-dos"}`;
  return {
    start: sel.kind === "none" && notes ? { ...read(), open: (start) => void openDay(today, start), openNote: (id) => void openNote(id, true) } : undefined,
    page: journal.page, shown: journal.shown, close: journal.close, show: () => void journal.show(),
    row: notes && <><DayRow today={today} current={mine?.day === today} title="Open the note for today" onPress={() => void openDay(dayOf(new Date()))} />{journal.row}</>,
    strip: mine && (
      <DayStrip box={strip} before={before} after={after} busy={busy} open={(id) => openNote(id, true)} opening={openingOf}
        lead={<IconButton icon="cal" label="Open in Journal" onClick={() => void journal.show(mine.day)} />}
        start={<DayStart day={mine.day} mood={moodOf(draft)?.mood} empty={!bodyOfDay(draft)} disabled={busy} onMood={(m) => changeOpen((text) => withMood(text, m))}
          onQuestion={(q) => { changeOpen((text) => withQuestion(text, q)); toEnd(mine.id); }} />}
        words={words ?? (moved ? `Brought ${things(moved.moved.length)} here from ${moved.name}.` : left ? `${things(left.count)} left from ${dayName(left.day, today)}` : dayWord(mine.day, today))}>
        {moved ? <Button size="sm" class="day-act" disabled={busy} onClick={() => void undo()}>Undo</Button>
          : left && <><Button size="sm" class="day-act" busy={busy} disabled={busy} onClick={() => void bring()}>{left.count === 1 ? "Bring it here" : "Bring them here"}</Button><Button size="sm" kind="ghost" disabled={busy} onClick={notNow}>Not now</Button></>}
      </DayStrip>
    ),
  };
}
