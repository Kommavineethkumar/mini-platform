// Bring a note back later (labs, setting `labsBringBack`): App hands this the notes and what the list shows; it answers with the
// More row's action, the line over the open note, the group at the top of the list, the "Coming back" view and its chip. It only
// shows: nothing pops up, nothing is sent, and the note itself is never written (store.ts). Switched off it reads and hears nothing.
//
// A shared note's day is this person's own, kept on this device apart from the team's notes, so it works view only too.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Chip, Icon, onFrameHidden } from "@mini/kit";
import { explain } from "../api";
import type { NotesRoom } from "../collab";
import { KEY_PREFIX, hasTag, kindOf, titleOf, type NoteKind, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import type { Picking } from "../picknotes/usePickNotes";
import { matchesQuick, type QuickFilter } from "../quickFilters";
import type { Announce, NotesRefs, Sel } from "../ui/types";
import { BackToday, ComingBack, LaterButton, type BackEntry, type BackNote, type LaterChoice } from "./BackList";
import { BackSheet } from "./BackSheet";
import { BACK_PREFIX, addDays, backLine, backToday, below, comingBack, dayMonth, onDay, teamPrefix, type Back, type Section } from "./model";
import { readBacks, readOlder, sameBack, writeBack } from "./store";
import { useLocalDay } from "./useLocalDay";
import "./bringback.css";

export const BACK_LAB = "labsBringBack";
/** How long what was done with a row stays in its place with Undo. Over the open note it stays until another is opened. */
export const UNDO_MS = 8000;
/** A shared note that is not in its live room this long after is taken as deleted, and its day goes with it. */
const GONE_MS = 10_000;
const CHANGED = "This was changed in another window, so nothing was changed here. It shows the day as it is now.";

interface Act { was: Back; now: Back | null; title: string; did: "done" | "later"; listed: boolean }

export interface BringBack {
  /** Open the sheet for the open note; absent where it cannot come back. */
  start?: () => void;
  /** Over the open note: when it comes back, or that it is back. */
  strip: ComponentChildren;
  sheet: ComponentChildren;
  /** Among the quick filters: the way into "Coming back", only when something waits. */
  chip: ComponentChildren;
  /** "Coming back" is in the list's place. */
  open: boolean;
  leave: () => void;
  /** The notes of the list, without those in "Back today", and that group over them (or the view in their place). */
  sections: <T extends Section>(sections: T[]) => T[];
  rows: (rest: ComponentChildren, pick: Picking | undefined, onOpen: (n: NoteView, trash: boolean) => void) => ComponentChildren;
  /** What stands in the list from here, top to bottom, for what follows its rows. */
  above: readonly NoteView[];
  /** The short day of each note that waits, for its row in the list. */
  marks: ReadonlyMap<string, string>;
}

const NONE: readonly NoteView[] = [];
const NO_MARKS: ReadonlyMap<string, string> = new Map();

export function useBringBack({ workspace, draftRef }: NotesRefs, { sel, notes, room, personal, team, inTrash, compact, query, tag, kind, quick, showAll, announce }: {
  sel: Sel; notes: NoteView[] | null;
  /** The shared room in view (the team's, or a copy of it); null for this device's own notes. */
  room: NotesRoom | null;
  /** This device's own notes are shown, not a room or one still opening. */
  personal: boolean;
  /** The room in view is the team's own, live one. */
  team: boolean;
  inTrash: boolean; compact: boolean; query: string; tag: string | null; kind: NoteKind | null; quick: QuickFilter | null;
  /** Put away the search and the filters of the list. */
  showAll: () => void; announce: Announce;
}): BringBack {
  const on = useLabSwitch(BACK_LAB);
  const ws = workspace.current;
  const prefix = !on ? null : room ? (room.scope.self?.id ? teamPrefix(room.scope.key, room.scope.self.id) : null) : personal ? BACK_PREFIX : null;
  const at = prefix === null ? null : `${ws}\n${prefix}`;
  const atRef = useRef(at); atRef.current = at;
  const here = (then: string | null) => then !== null && then === atRef.current && ws === workspace.current && ws === mini.context?.workspace;

  // ---- what is kept, read again whenever any window changes it and when the person comes back
  const [kept, setKept] = useState<{ at: string; all: Back[] } | null>(null);
  const [again, setAgain] = useState(0);
  const reading = useRef(0);
  const stored = useRef<readonly Back[]>([]);
  const wanted = useRef<ReadonlySet<string>>(new Set());
  const load = async () => {
    if (prefix === null || at === null) return;
    const request = ++reading.current;
    const all = await readBacks(prefix, ws).catch(() => null);
    if (all && request === reading.current && here(at)) { stored.current = all; setKept({ at, all }); }
  };
  const loadRef = useRef(load); loadRef.current = load;
  useEffect(() => {
    if (prefix === null) { setKept(null); return; }
    void loadRef.current();
    let soon = 0;
    const read = () => { window.clearTimeout(soon); soon = window.setTimeout(() => void loadRef.current(), 30); };
    const offStored = mini.on("storage.changed", (e) => {
      const { workspace: of, key } = (e ?? {}) as { workspace?: string; key?: string };
      if (of && of !== ws) return;
      if (typeof key !== "string" || key.startsWith(prefix)) read();
      if (typeof key === "string" && key.startsWith(KEY_PREFIX) && wanted.current.has(key.slice(KEY_PREFIX.length))) setAgain((n) => n + 1);
    });
    const offHidden = onFrameHidden((hidden) => { if (!hidden) read(); });
    window.addEventListener("focus", read);
    return () => { window.clearTimeout(soon); offStored(); offHidden(); window.removeEventListener("focus", read); };
  }, [at]);
  const all = kept && kept.at === at ? kept.all : null;

  // ---- the day, and the sheet that chooses one
  const [asked, setAsked] = useState<{ at: string; id: string; title: string; was: Back | null; /** Later, from a note that is back: the answer has an Undo. */ later: boolean; strip: boolean; back: () => void } | null>(null);
  const sheet = asked && asked.at === at ? asked : null;
  const today = useLocalDay(on && ((all?.length ?? 0) > 0 || !!sheet));

  // ---- the notes themselves: those in the list, and older ones by their id
  const listed = useMemo(() => new Map((all?.length ? notes ?? [] : []).map((n) => [n.id, n])), [notes, !!all?.length]);
  const need = all && notes ? all.filter((b) => !listed.has(b.id)).map((b) => b.id).sort() : [];
  wanted.current = new Set(need);
  const [older, setOlder] = useState<{ at: string; notes: Map<string, NoteView | "trash" | null> } | null>(null);
  useEffect(() => {
    if (!need.length || at === null || prefix === null) { setOlder(null); return; }
    let live = true;
    if (room) {
      const look = () => new Map(need.map((id) => { const n = room.get(id)?.value; return [id, n ? { ...n, title: titleOf(n.text), kind: kindOf(n) } : null] as const; }));
      setOlder({ at, notes: look() });
      const timer = window.setTimeout(() => {
        // A room has no Trash: what a live one does not hold any more was deleted for good.
        if (live && team && room.status === "live") for (const id of need) { const b = all?.find((x) => x.id === id); if (b && !room.get(id)) void writeBack(prefix, id, b, null, ws).catch(() => {}); }
      }, GONE_MS);
      return () => { live = false; window.clearTimeout(timer); };
    }
    readOlder(need, ws).then((found) => {
      if (!live || !here(at)) return;
      setOlder({ at, notes: found });
      // Deleted for good before this was kept with it, or by an older Notes: its day goes too. One in Trash keeps its day.
      for (const [id, n] of found) { const b = n === null ? all?.find((x) => x.id === id) : undefined; if (b) void writeBack(prefix, id, b, null, ws).catch(() => {}); }
    }, () => { /* read again at the next change */ });
    return () => { live = false; };
  }, [need.join(" "), at, again]);
  const noteOf = (id: string): NoteView | undefined => {
    const n = listed.get(id) ?? (older && older.at === at ? older.notes.get(id) : undefined);
    return n && n !== "trash" ? n : undefined;
  };
  const drawn = useRef(new Map<string, { of: NoteView; why: string | undefined; note: BackNote }>());
  /** The note as its row draws it: the reason stands where its first words would. The same object while neither changed. */
  const rowNote = (b: Back, n: NoteView): BackNote => {
    const had = drawn.current.get(b.id);
    if (had && had.of === n && had.why === b.why) return had.note;
    const note = b.why ? { ...n, snippet: b.why } : n;
    drawn.current.set(b.id, { of: n, why: b.why, note });
    return note;
  };

  // ---- Done and Later, each with Undo
  const [acts, setActs] = useState<ReadonlyMap<string, Act>>(new Map());
  const timers = useRef(new Map<string, number>());
  useEffect(() => () => { for (const t of timers.current.values()) window.clearTimeout(t); }, []);
  useEffect(() => { setActs(new Map()); setAsked(null); drawn.current.clear(); }, [at]);
  const selId = sel.kind === "note" ? sel.id : null;
  const forget = (id: string, act?: Act) => setActs((cur) => { if (!cur.has(id) || (act && cur.get(id) !== act)) return cur; const m = new Map(cur); m.delete(id); return m; });
  // Another window, or the sheet, has said something newer: there is nothing left here to undo.
  useEffect(() => { if (all) for (const [id, act] of acts) if (!sameBack(all.find((b) => b.id === id) ?? null, act.now)) forget(id, act); }, [all, acts]);
  // Over the open note the answer stays until the person leaves it; its place in the list was given back earlier.
  useEffect(() => { for (const [id, act] of acts) if (!act.listed && id !== selId) forget(id, act); }, [selId, acts]);
  const settle = (id: string, act: Act, wait: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.set(id, window.setTimeout(() => {
      // Never from under the keyboard, or a pointer on its way to Undo.
      const line = document.querySelector<HTMLElement>(`.back-did[data-back="${CSS.escape(id)}"]`);
      if (line && (line.contains(document.activeElement) || line.matches(":hover"))) { settle(id, act, 1000); return; }
      timers.current.delete(id);
      setActs((cur) => (cur.get(id) === act ? new Map(cur).set(id, { ...act, listed: false }) : cur));
    }, wait));
  };
  const focusSoon = (selector: string) => setTimeout(() => document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }), 0);
  const inStrip = () => !!document.activeElement?.closest(".back-strip");

  /** Put `next` where `was` stands; answers why not in words, or null. `also` is drawn with it, so a row never leaves its place empty. */
  const put = async (id: string, was: Back | null, next: Back | null, also?: () => void): Promise<string | null> => {
    if (prefix === null || !here(at)) return "The workspace changed, so nothing was changed.";
    try {
      const ok = await writeBack(prefix, id, was, next, ws);
      if (!here(at)) return null;
      if (!ok) { await loadRef.current(); return CHANGED; }
      reading.current++;
      stored.current = [...stored.current.filter((b) => b.id !== id), ...(next ? [next] : [])];
      setKept({ at: at as string, all: [...stored.current] });
      also?.();
      void loadRef.current();
      return null;
    } catch (e) { return explain(e); }
  };
  const busy = useRef(new Set<string>());
  const deal = async (b: Back, title: string, next: Back | null, fromStrip: boolean): Promise<string | null> => {
    if (busy.current.has(b.id)) return null;
    busy.current.add(b.id);
    try {
      const act: Act = { was: b, now: next, title, did: next ? "later" : "done", listed: b.day <= today };
      const why = await put(b.id, b, next, () => setActs((cur) => new Map(cur).set(b.id, act)));
      if (why) return why;
      if (act.listed) settle(b.id, act, UNDO_MS);
      announce(next ? `“${title}” comes back ${onDay(next.day, today)}.` : `Done with “${title}”. It will not come back.`);
      focusSoon(fromStrip ? ".back-strip .back-undo" : `.back-did[data-back="${CSS.escape(b.id)}"] .back-undo`);
      return null;
    } finally { busy.current.delete(b.id); }
  };
  const say = (why: string | null) => { if (why) { announce(why); mini.ui.toastError(why); } };
  const done = async (b: Back, title: string) => say(await deal(b, title, null, inStrip()));
  const ask = (id: string, title: string, was: Back | null, strip: boolean, back: () => void) => { if (at) setAsked({ at, id, title, was, later: !!was && was.day <= today, strip, back }); };
  const later = async (b: Back, title: string, choice: LaterChoice, from: HTMLElement) => {
    const fromStrip = !!from.closest(".back-strip");
    if (choice === "pick") { ask(b.id, title, b, fromStrip, () => from.focus({ preventScroll: true })); return; }
    say(await deal(b, title, { ...b, day: choice.day, setAt: Date.now() }, fromStrip));
  };
  const undo = async (id: string) => {
    const act = acts.get(id), fromStrip = inStrip();
    if (!act || busy.current.has(id)) return;
    busy.current.add(id);
    try {
      const why = await put(id, act.now, act.was);
      if (why) { say(why); return; }
      window.clearTimeout(timers.current.get(id));
      forget(id, act);
      announce(`“${act.title}”: ${backLine(act.was, today).toLowerCase()} again.`);
      focusSoon(fromStrip ? ".back-strip button" : `.back-row[data-back="${CSS.escape(id)}"] button`);
    } finally { busy.current.delete(id); }
  };

  // ---- the list
  const [open, setOpen] = useState(false);
  const filtered = !!query.trim() || !!tag || !!kind || !!quick;
  useEffect(() => { if (open && (at === null || inTrash || filtered)) setOpen(false); }, [open, at, inTrash, filtered]);
  const viewing = open && at !== null && !inTrash && !filtered;
  const fits = (n: NoteView) => (!tag || hasTag(n, tag)) && (!kind || kindOf(n) === kind) && matchesQuick(n, quick);
  const waiting = useMemo(() => (all && notes ? comingBack(all, today).flatMap((b) => { const note = noteOf(b.id); return note ? [{ back: b, note: rowNote(b, note) }] : []; }) : null), [all, today, listed, older, notes === null]);
  const entries = useMemo((): BackEntry[] => {
    if (!all || !notes || inTrash || viewing || query.trim()) return [];
    const now = backToday(all, today).flatMap((b): BackEntry[] => { const note = noteOf(b.id); return note && fits(note) ? [{ back: b, note: rowNote(b, note) }] : []; });
    const did = [...acts.values()].flatMap((a): BackEntry[] => (a.listed ? [{ back: a.was, title: a.title, did: a.did, to: a.now?.day ?? null }] : []));
    if (!did.length) return now;
    const by = new Map([...now, ...did].map((e) => [e.back.id, e]));
    return backToday([...by.values()].map((e) => e.back), "9999-12-31").flatMap((b) => by.get(b.id) ?? []);
  }, [all, notes === null, today, listed, older, acts, inTrash, viewing, query, tag, kind, quick]);
  const dueNotes = useMemo(() => entries.flatMap((e) => (e.did ? [] : [e.note])), [entries]);
  const above = useMemo(() => new Set(dueNotes.map((n) => n.id)), [dueNotes]);
  const marks = useMemo(() => (waiting?.length ? new Map(waiting.map((w) => [w.back.id, w.back.day === addDays(today, 1) ? "tomorrow" : dayMonth(w.back.day, today)])) : NO_MARKS), [waiting, today]);
  const split = useRef<{ from: readonly Section[]; above: ReadonlySet<string>; named: boolean; to: readonly Section[] }>();
  const sections = <T extends Section>(from: T[]): T[] => {
    const s = split.current, named = entries.length > 0;
    if (s && s.from === from && s.above === above && s.named === named) return s.to as T[];
    const to = named ? below(from, above) : from;
    split.current = { from, above, named, to };
    return to;
  };

  // In a narrow pane the list comes back after a note: to the row it was opened from, when that row is one of these.
  const last = useRef(""), was = useRef(selId);
  useEffect(() => {
    const from = was.current;
    was.current = selId;
    if (compact && from && sel.kind === "none") focusSoon(`.back-here [data-row="${CSS.escape(from)}"]`);
  }, [selId, sel.kind]);

  // ---- the open note
  const mine = selId ? all?.find((b) => b.id === selId) ?? null : null;
  const act = selId ? acts.get(selId) : undefined;
  const title = () => titleOf(draftRef.current);
  const start = at !== null && all && selId && notes ? () => {
    ask(selId, title(), mine, true, () => document.querySelector<HTMLElement>('.editor .editor-actions button[aria-label="More"]')?.focus({ preventScroll: true }));
  } : undefined;
  const save = async (day: string, why: string): Promise<string | null> => {
    if (!sheet) return null;
    const next: Back = { id: sheet.id, day, setAt: Date.now(), ...(why ? { why } : {}) };
    const no = sheet.later && sheet.was ? await deal(sheet.was, sheet.title, next, sheet.strip) : await put(sheet.id, sheet.was, next);
    if (no === CHANGED) {
      // The sheet stays, and measures itself against the day as it is now: a second press is a choice made knowing it.
      const now = stored.current.find((b) => b.id === sheet.id) ?? null;
      setAsked((cur) => cur && { ...cur, was: now, later: !!now && now.day <= today });
      return `${now ? `Another window changed this to “${backLine(now, today)}”.` : "Another window is done with this note."} Press again to use the day chosen here.`;
    }
    if (no) return no;
    setAsked(null);
    if (!sheet.later) { announce(`“${sheet.title}” comes back ${onDay(day, today)}.`); setTimeout(sheet.back, 0); }
    return null;
  };

  if (!on) return { strip: null, sheet: null, chip: null, open: false, leave: () => {}, sections: (s) => s, rows: (rest) => rest, above: NONE, marks: NO_MARKS };
  const count = waiting?.length ?? 0;
  return {
    start, open: viewing, leave: () => setOpen(false), sections, marks,
    above: viewing ? waiting?.map((w) => w.note) ?? NONE : dueNotes,
    strip: (mine || act) && (
      <section class="back-strip" aria-label="Coming back" data-back-due={!act && mine && mine.day <= today ? "" : undefined} data-mini-region="editor/coming-back" data-mini-region-label="Coming back">
        <Icon name={act?.did === "done" ? "check" : "clock"} size={14} />
        <span class="back-words">{act?.did === "done" ? "Done. This note will not come back." : mine && <><span class="back-when">{backLine(mine, today)}</span>{mine.why && <>: <bdi>{mine.why}</bdi></>}</>}</span>
        <span class="back-acts">
          {act ? <Button size="sm" class="back-undo" onClick={() => void undo(act.was.id)}>Undo</Button>
            : mine && (mine.day <= today
              ? <><Button size="sm" onClick={() => void done(mine, title())}>Done</Button><LaterButton kind="ghost" today={today} onLater={(choice, from) => void later(mine, title(), choice, from)} /></>
              : <><Button size="sm" kind="ghost" haspopup="dialog" onClick={(e) => { const from = e.currentTarget as HTMLElement; ask(mine.id, title(), mine, true, () => from.focus({ preventScroll: true })); }}>Change</Button><Button size="sm" kind="ghost" onClick={() => void done(mine, title())}>Done</Button></>)}
        </span>
      </section>
    ),
    sheet: sheet && <BackSheet key={sheet.id} title={sheet.title} was={sheet.was} today={today} onSave={save} onClose={() => { setAsked(null); setTimeout(sheet.back, 0); }} />,
    chip: !inTrash && (count > 0 || viewing) && <Chip icon="clock" pressed={viewing} count={count > 0 ? count : undefined} onClick={() => { if (viewing) setOpen(false); else { showAll(); setOpen(true); } }}>Coming back</Chip>,
    rows: (rest, pick, onOpen) => (viewing
      ? <ComingBack entries={waiting} today={today} openId={selId} last={last} pick={pick} onOpen={(n) => onOpen(n, false)} onClose={() => setOpen(false)} />
      : <>
        {entries.length > 0 && <BackToday entries={entries} today={today} openId={selId} pick={pick} onOpen={(n) => onOpen(n, false)} onUndo={(id) => void undo(id)}
          onDone={(b) => void done(b, noteOf(b.id)?.title ?? "Untitled")} onLater={(b, choice, from) => void later(b, noteOf(b.id)?.title ?? "Untitled", choice, from)} />}
        {rest}
      </>),
  };
}
