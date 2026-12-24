// A note for today (labs, setting `labsToday`): the way in from the notes list, and the strip over a day's note with the days
// before and after it and the to-dos left open from the last one. With the switch off it draws nothing and reads nothing.
//
// Only for the notes on this device. In a team room two people pressing Today at once would each make a note for the same day,
// and moving a to-do writes two shared notes with no way to do both or neither, so there it is not offered.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton } from "@mini/kit";
import { api, explain } from "../api";
import { CHANGED_SINCE, extractActionItemLines, titleOf, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import { showSpot } from "../placeView";
import type { NotesRefs, Sel } from "../ui/types";
import { DAY_KEY, addTodos, dateOf, dayBook, dayName, dayNotes, dayOf, dayTitle, giveBack, markMoved, takeOut, takeTodos, type DayBook, type Moved } from "./model";
import "./today.css";

export const TODAY_LAB = "labsToday";
/** The notes list holds the newest 200: past that, a note missing from it may only be an older one. */
const LISTED = 200;

export interface Today { row: ComponentChildren; strip: ComponentChildren }
interface Brought { noteId: string; oldId: string; name: string; moved: Moved[]; before: string; after: string }

const missing = (e: unknown): boolean => /^No note with id|in Trash/.test(String((e as Error)?.message));

export function useToday(
  { selRef, draftRef, taRef, previewRef, workspace, store, readOnlyRef, navigation }: NotesRefs,
  { sel, notes, personal, upsert, onInput, flush, openNote, setError }: {
    sel: Sel; notes: NoteView[] | null;
    /** This device's own notes are shown, not a team room or a copy of one. */
    personal: boolean;
    upsert: (n: NoteView, keepNewer?: boolean) => void; onInput: (text: string) => void; flush: () => Promise<boolean>;
    openNote: (id: string, byId?: boolean) => Promise<boolean>; setError: (e: string | null) => void;
  },
): Today {
  const on = useLabSwitch(TODAY_LAB) && personal;
  const ws = workspace.current;
  const [book, setBook] = useState<{ ws: string | undefined; book: DayBook } | null>(null);
  const [busy, setBusy] = useState(false);
  const [brought, setBrought] = useState<Brought | null>(null);
  const [notice, setNotice] = useState<{ noteId: string; text: string } | null>(null);
  const working = useRef(false);
  const strip = useRef<HTMLElement>(null);
  const selId = sel.kind === "note" ? sel.id : null;
  const today = dayOf(new Date());
  // What was just done, or could not be, is said over the note it is about, until the person leaves it.
  useEffect(() => { setBrought((b) => (b?.noteId === selId ? b : null)); setNotice((n) => (n?.noteId === selId ? n : null)); }, [selId]);

  const here = (at: string | undefined, source: typeof store.current) => at === workspace.current && at === mini.context?.workspace && source === store.current && store.current === api;
  useEffect(() => {
    if (!on) { setBook(null); setBrought(null); setNotice(null); return; }
    let live = true;
    mini.kv.get(DAY_KEY, ws).then((v) => { if (live) setBook({ ws, book: dayBook(v) }); }, () => { if (live) setBook({ ws, book: { notes: {} } }); });
    return () => { live = false; };
  }, [on, ws]);
  /** Change what is kept, on top of what storage holds now (another pane may have written it). A failed read writes nothing. */
  const keep = async (at: string | undefined, change: (b: DayBook) => DayBook) => {
    const next = change(dayBook(await mini.kv.get(DAY_KEY, at)));
    await mini.kv.set(DAY_KEY, next, at);
    if (at === workspace.current) setBook({ ws: at, book: next });
  };

  const days = useMemo(() => {
    if (!on || !notes || !book || book.ws !== ws) return [];
    const ids = new Set(notes.map((n) => n.id));
    return dayNotes(book.book, notes, (id) => !ids.has(id) && notes.length < LISTED);
  }, [on, notes, book, ws]);
  const mine = selId ? days.find((d) => d.id === selId) : undefined;

  /** Put the keyboard at the end of the note, ready to write. */
  const toEnd = (id: string) => setTimeout(() => {
    if (selRef.current.kind !== "note" || selRef.current.id !== id) return;
    const at = draftRef.current.length;
    showSpot(draftRef.current, at, at, taRef.current, previewRef.current);
  }, 0);

  const openToday = async () => {
    if (working.current) return;
    if (readOnlyRef.current) { setError("View only: a note for today can't be made here."); return; }
    working.current = true;
    const at = workspace.current, source = store.current, day = dayOf(new Date());
    try {
      if (!await flush()) return;
      const nav = navigation.current;
      let id: string | undefined;
      try { id = dayBook(await mini.kv.get(DAY_KEY, at)).notes[day]; } catch { /* the title finds it below */ }
      if (id) {
        // Only a note that is really gone is made again: a read that failed for another reason must not make a second one.
        try { await api.get(id, at); } catch (e) { if (!missing(e)) throw e; id = undefined; }
      }
      const title = dayTitle(day);
      const known = id;
      id ??= (await api.list()).find((n) => titleOf(n.text) === titleOf(title))?.id;
      if (!here(at, source)) return;
      if (!id) {
        const made = await api.create(`${title}\n\n`, false, at);
        id = made.id;
        if (here(at, source)) upsert(made.note);
      }
      const found = id;
      if (found !== known) await keep(at, (b) => ({ ...b, notes: { ...b.notes, [day]: found } })).catch(() => { /* its title still finds it */ });
      if (!here(at, source) || nav !== navigation.current) return;
      if (selRef.current.kind === "note" && selRef.current.id === found) { toEnd(found); return; }
      if (await openNote(found, true)) toEnd(found);
    } catch (e) { if (here(at, source)) setError(explain(e)); }
    finally { working.current = false; }
  };

  const at = mine ? days.indexOf(mine) : -1;
  const before = at > 0 ? days[at - 1] : undefined, after = at >= 0 ? days[at + 1] : undefined;
  const walk = async (to: { id: string } | undefined) => {
    if (!to || !await openNote(to.id, true)) return;
    // The first or the last day: the arrow just pressed is off now, so the keyboard goes to the other one.
    setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) strip.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus(); }, 0);
  };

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
  const write = async (text: string) => { draftRef.current = text; onInput(text); return flush(); };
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

  if (!on) return { row: null, strip: null };
  const moved = brought && brought.noteId === selId ? brought : null;
  const words = notice && notice.noteId === selId ? notice.text : null;
  const things = (n: number) => `${n} ${n === 1 ? "to-do" : "to-dos"}`;
  const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
  return {
    row: notes && (
      <div class="day-way" data-mini-region="note-list/today" data-mini-region-label="Today">
        <button type="button" class="rail-row" aria-current={mine?.day === today ? "page" : undefined} title="Open the note for today" onClick={() => void openToday()}>
          <Icon name="cal" size={14} /><span class="rail-label">Today</span>
          <span class="rail-count">{dateOf(today).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</span>
        </button>
      </div>
    ),
    strip: mine && (before || after || left || moved || words) && (
      <section ref={strip} class="day-strip" aria-label="Daily notes" data-mini-region="editor/day" data-mini-region-label="Daily notes">
        <span class="day-arrows">
          <IconButton icon="left" label="Previous day" title={before ? `Previous day: ${dayTitle(before.day)}` : undefined} disabled={!before || busy} onClick={() => void walk(before)} />
          <IconButton icon="right" label="Next day" title={after ? `Next day: ${dayTitle(after.day)}` : undefined} disabled={!after || busy} onClick={() => void walk(after)} />
        </span>
        <span class="day-words" role="status">
          {words ?? (moved ? `Brought ${things(moved.moved.length)} here from ${moved.name}.` : left ? `${things(left.count)} left from ${dayName(left.day, today)}` : mine.day === today ? "Today" : mine.day < today ? capital(dayName(mine.day, today)) : "")}
        </span>
        {(moved || left) && (
          <span class="day-acts">
            {moved ? <Button size="sm" class="day-act" disabled={busy} onClick={() => void undo()}>Undo</Button>
              : <><Button size="sm" class="day-act" busy={busy} disabled={busy} onClick={() => void bring()}>{left?.count === 1 ? "Bring it here" : "Bring them here"}</Button><Button size="sm" kind="ghost" disabled={busy} onClick={notNow}>Not now</Button></>}
          </span>
        )}
      </section>
    ),
  };
}
