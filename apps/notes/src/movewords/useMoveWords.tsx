// "Move words to another note" (labs, `labsMoveWords`): the ways in (the note's More menu and ⌘⇧Y, Ctrl+Shift+Y elsewhere, key.ts) and
// the one place that writes. The other note is written first, on its newest text and refused when a newer one lands meanwhile
// (connections/write.ts). Only then do the words leave this note, as typing would take them out, so the text box's own Undo
// knows the step. When the second cannot be done the first is taken back, or it is said where the words are now.
//
// Notes here are all of one place: this device's own, or the team's. What is private never goes to a team from here.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, IconButton, Portal, isApplePlatform } from "@mini/kit";
import { api, explain } from "../api";
import { NOTE_FULL } from "../append";
import type { NotesRoom } from "../collab";
import { useWriter } from "../connections/write";
import { MAX_TEXT, titleOf, type NoteView } from "../core";
import { applyEdit } from "../insert/textEdit";
import { changeOf } from "../parts/model";
import { keepInView, lineStart, showSpot } from "../placeView";
import type { Announce, Mode, NotesRefs, Ref, Sel } from "../ui/types";
import { NOTHING_KEPT, keptOf, withPlace, type Kept } from "./find";
import { atWords, lf, newNote, placeIn, takeAgain, takeAt, without, type At, type Take } from "./model";
import type { MoveSheetProps } from "./MoveSheet";
import "./movewords.css";

const KEPT_KEY = "movewords", OVER_MS = 8000;
const CHANGED = "This note changed just now, so nothing was moved.";
const CHOOSE = "Choose the lines to move, or put the caret in them.";
/** Another dialog is open. One that is closing is drawn a moment longer, and holds nothing up. */
const inDialog = (): boolean => !!document.querySelector('[role="dialog"]:not([data-exit]),[role="alertdialog"]:not([data-exit])');
const same = (a: string, b: string): boolean => a === b || lf(a) === lf(b);

/** Where the words go: a place in a note, or a new note (`name`: its title as typed, "" for the first line). */
export type Goal = { id: string; title: string; at: At } | { name: string };
/** The other note as it was and as it is. `made`: it is new. */
interface Target { id: string; title: string; before: string; after: string; line: number; made: boolean }
interface Done { noteId: string; copy: boolean; before: string; after: string; line: number; words: string; target: Target; /** How it ended, once it is over. */ over?: string }

export interface MoveWordsProps {
  on: boolean; sel: Sel; draft: string;
  /** The text Preview is drawn from, a moment behind the draft. */
  text: string; mode: Mode;
  notes: readonly NoteView[] | null; room: NotesRoom | null;
  /** Who sees the notes here besides this person; null where they are their own. */
  shared: string | null;
  /** The text is not the person's to change now (view only, being deleted, or two versions to choose from). */
  fixed: boolean;
  refs: NotesRefs; composition: Ref<HTMLTextAreaElement | null>;
  onInput: (text: string) => void; flush: () => Promise<boolean>; openNote: (id: string) => Promise<boolean>;
  upsert: (n: NoteView, keepNewer?: boolean) => void; refresh: () => void; announce: Announce;
}

export function useMoveWords({ on, sel, draft, text, mode, notes, room, shared, fixed, refs, composition, onInput, flush, openNote, upsert, refresh, announce }: MoveWordsProps): { start?: () => void; sheet: ComponentChildren; strip: ComponentChildren } {
  const { selRef, draftRef, taRef, previewRef, workspace, store, conflictRef } = refs;
  const noteId = sel.kind === "note" ? sel.id : null;
  const [open, setOpen] = useState<{ noteId: string; ws: string | undefined; base: string; take: Take } | null>(null);
  const [Sheet, setSheet] = useState<((p: MoveSheetProps) => ComponentChildren) | null>(null);
  const [busy, setBusy] = useState<"move" | "copy" | null>(null);
  const [failed, setFailed] = useState<{ why: string; newer?: boolean } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const live = useRef({ fixed }); live.current = { fixed };
  const roomRef = useRef(room); roomRef.current = room;
  const run = useRef(false);
  const writer = useWriter(refs, { roomRef, composing: () => !!composition.current, upsert, onInput, flush, leaveNote: async () => false, dropped: refresh });
  const shown = open && open.noteId === noteId && open.ws === workspace.current ? open : null;
  useEffect(() => { if (open && !shown) { setOpen(null); setFailed(null); } }, [open, shown]);
  useEffect(() => { setDone((d) => (d?.noteId === noteId ? d : null)); }, [noteId]);

  // ---- what is kept on this device: the places used last, for these notes. Read when the sheet is first asked for.
  const where = room ? `${room.scope.key}:${room.name}` : `ws:${workspace.current}`, keptKey = room ? `${KEPT_KEY}:${where}` : KEPT_KEY;
  const kept = useRef<{ where: string; is: Kept; older: readonly NoteView[] } | null>(null);
  const keep = (next: Partial<Kept>) => {
    if (kept.current?.where !== where) return;
    const is = { ...kept.current.is, ...next };
    kept.current = { ...kept.current, is };
    void Promise.resolve().then(() => mini.kv.set(keptKey, { v: 1, ...is }, workspace.current)).catch(() => { /* only offered less well another day */ });
  };
  const read = async () => {
    const ws = workspace.current, is = keptOf(await Promise.resolve().then(() => mini.kv.get(keptKey, ws)).catch(() => null));
    // A note used last may be past the newest ones listed here.
    const listed = new Set(notes?.map((n) => n.id)), gone = room ? [] : [...new Set(is.places.map((p) => p.id))].filter((id) => !listed.has(id)).slice(0, 4);
    const older = (await Promise.all(gone.map((id) => api.get(id, ws).catch(() => null)))).flatMap((n) => (n ? [n] : []));
    const lost = new Set(gone.filter((id) => !older.some((n) => n.id === id)));
    return { where, is: { ...is, places: is.places.filter((p) => !lost.has(p.id)) }, older };
  };

  // ---- what is chosen in Preview, where the text box is not: by the blocks the choice begins and ends in
  const drawn = useRef<{ from: number; to: number } | null>(null);
  useEffect(() => {
    if (!on || mode === "write") { drawn.current = null; return; }
    const lineOf = (n: Node | null) => (n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>("[data-block-line]")?.dataset.blockLine;
    const onChoose = () => {
      const s = window.getSelection(), box = previewRef.current;
      if (document.activeElement === taRef.current && taRef.current) { drawn.current = null; return; }
      if (!s || !box?.contains(s.anchorNode)) return;
      const a = Number(lineOf(s.anchorNode)), b = Number(lineOf(s.focusNode));
      drawn.current = s.isCollapsed || !Number.isFinite(a) || !Number.isFinite(b) ? null : { from: Math.min(a, b), to: Math.max(a, b) };
    };
    document.addEventListener("selectionchange", onChoose);
    return () => document.removeEventListener("selectionchange", onChoose);
  }, [on, mode]);

  const backToText = () => setTimeout(() => (taRef.current ?? previewRef.current)?.focus({ preventScroll: true }), 0);
  const chosen = (): Take | "title" | "nothing" => {
    const now = lf(draftRef.current), ta = taRef.current, block = drawn.current;
    if (block && text === draft) return takeAt(now, lineStart(now, block.from), Math.max(lineStart(now, block.to) + 1, lineStart(now, block.from) + 1), true);
    return ta?.isConnected ? takeAt(now, ta.selectionStart, ta.selectionEnd) : "nothing";
  };
  const starting = useRef(false);
  const start = async () => {
    if (!noteId || run.current || starting.current || shown) return;
    if (composition.current) { announce("Finish typing before you move these words."); return; }
    const take = chosen();
    if (typeof take === "string") { mini.ui.toast(take === "title" ? `The title stays with its note. ${CHOOSE}` : CHOOSE); backToText(); return; }
    const next = { noteId, ws: workspace.current, base: draftRef.current, take };
    setFailed(null);
    if (Sheet && kept.current?.where === where) { setOpen(next); return; }
    // The first time it is read from disk: what is pressed meanwhile must not land in the chosen words.
    starting.current = true;
    taRef.current?.blur();
    try {
      const [m, now] = await Promise.all([import("./MoveSheet"), read()]);
      kept.current = now;
      setSheet(() => m.MoveSheet);
      if (selRef.current.kind === "note" && selRef.current.id === next.noteId && workspace.current === next.ws) setOpen(next);
    } catch { mini.ui.toastError("Could not open the notes to move to"); backToText(); }
    finally { starting.current = false; }
  };
  const close = () => { if (run.current) return; setOpen(null); setFailed(null); backToText(); };
  const ready = on && !!noteId && !fixed;
  const press = useRef(start); press.current = start;
  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || !e.shiftKey || (isApplePlatform() ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) || !(e.key.toLowerCase() === "y" || (e.code === "KeyY" && !/^[a-z]$/i.test(e.key)))) return;
      if (inDialog()) return;
      e.preventDefault();
      void press.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ready]);

  /** This note's text becomes `after`, as typing would make it: one step of the text box's own Undo where it is shown. */
  const put = (after: string, at: number) => {
    const ta = taRef.current, spot = lf(after.slice(0, at)).length;
    if (ta?.isConnected && !ta.disabled && !ta.readOnly) {
      const top = ta.scrollTop;
      applyEdit(ta, { ...changeOf(ta.value, lf(after)), selFrom: spot, selTo: spot });
      ta.scrollTop = top;
      keepInView(ta, spot);
    } else setTimeout(() => previewRef.current?.focus({ preventScroll: true }), 0);
    if (draftRef.current !== after) { draftRef.current = after; onInput(after); }
  };
  const takeBackThere = async (t: Target): Promise<boolean> => (t.made ? await writer.unmake(t.id, t.title, t.after) === null
    : "after" in await writer.change(t.id, t.title, (now) => (now === t.after ? t.before : null)));

  const go = async (goal: Goal, take: Take, copy: boolean, link: boolean) => {
    if (!noteId || run.current) return;
    const id = noteId, ws = workspace.current, source = store.current, base = draftRef.current;
    const here = () => ws === workspace.current && ws === mini.context?.workspace && source === store.current && selRef.current.kind === "note" && selRef.current.id === id;
    const still = () => here() && !live.current.fixed && !composition.current && same(draftRef.current, base);
    const no = (why: string, newer = false) => setFailed({ why, newer });
    run.current = true; setBusy(copy ? "copy" : "move"); setFailed(null);
    let target: Target | null = null;
    /** Taken back there, then said; where that cannot be done, it is said where the words are. */
    const undone = async (why: string, t: Target) => (await takeBackThere(t) ? `${why}, so nothing was moved.` : `${why}. The words are here and in “${t.title}” now.`);
    try {
      if (!still()) return no(CHANGED);
      if (!copy) {
        if (!await flush()) return no("This note could not be saved first, so nothing was moved.");
        const stored = source === api ? await api.get(id, ws) : (await source.list()).find((n) => n.id === id);
        if (!still()) return no(CHANGED);
        if (!stored || !same(stored.text, base)) return no("A newer version of this note was saved somewhere else, so nothing was moved.", true);
      }
      if ("name" in goal) {
        const made = await writer.create(newNote(take.lines, goal.name));
        if ("why" in made) return no(`Nothing was ${copy ? "copied" : "moved"}. ${made.why}`);
        target = { id: made.id, title: made.title || titleOf(made.text), before: "", after: made.text, line: 0, made: true };
      } else {
        let line = 0;
        const r = await writer.change(goal.id, goal.title, (now) => {
          const p = placeIn(now, goal.at, take.lines);
          if (p && p.text.length > MAX_TEXT) throw new Error(NOTE_FULL);
          line = p?.from ?? 0;
          return p?.text ?? null;
        });
        if ("why" in r) return no(r.why);
        target = { id: goal.id, title: goal.title, before: r.before, after: r.after, line, made: false };
      }
      const to = target;
      if (!copy && !still()) return no(await undone("This note changed just now", to));
      // The sheet goes first, so that the text box can take the change.
      setOpen(null); setBusy(null);
      await new Promise((r) => setTimeout(r, 0));
      let after = base;
      if (!copy) {
        if (!still()) { mini.ui.toastError(await undone("This note changed just now", to)); return; }
        const left = without(base, take, link ? to.title : null);
        after = left.text;
        put(after, left.at);
        if (!await flush()) {
          // Two versions of this note now, or it was changed since: its own notice says what to do, and this says where the words are.
          if (!here() || conflictRef.current || !same(draftRef.current, after)) { mini.ui.toastError(`The words are in “${to.title}” now. This note is not saved yet.`); return; }
          put(base, lineStart(base, take.from));
          void flush();
          mini.ui.toastError(await undone("This note could not be saved", to));
          return;
        }
      } else backToText();
      keep({ places: withPlace(kept.current?.is.places ?? [], { id: to.id, at: "name" in goal ? "end" : goal.at }), ...(copy ? {} : { link }) });
      const words = `${copy ? "Copied" : "Moved"} ${take.what} to ${"name" in goal ? `a new note, “${to.title}”` : `“${to.title}”, ${atWords(goal.at)}`}.`;
      setDone({ noteId: id, copy, before: base, after, line: take.from, words, target: to });
      announce(`${words} Undo is under the text.`);
    } catch (e) {
      const why = `Nothing was ${copy ? "copied" : "moved"}. ${explain(e)}`;
      if (target) mini.ui.toastError(await undone("Something went wrong", target)); else no(why);
    } finally { run.current = false; setBusy(null); }
  };

  // ---- one Undo for both notes
  const over = (d: Done, words: string) => { setDone((x) => (x === d ? { ...d, over: words } : x)); announce(words); };
  const takeBack = async () => {
    const d = done, ws = workspace.current;
    if (!d || d.over || run.current || fixed || composition.current || d.noteId !== noteId) return;
    run.current = true;
    const t = d.target, gone = t.made ? room ? "The new note is gone." : "The new note is in Trash." : `They are out of “${t.title}” again.`;
    try {
      if (!d.copy && same(draftRef.current, d.after)) {
        // Both or neither: the other note is looked at first.
        const now = roomRef.current ? roomRef.current.get(t.id)?.value.text : await api.get(t.id, ws).then((n) => n.text, () => null);
        if (now !== t.after) { over(d, `“${t.title}” changed since, so nothing was put back. The words are still there.`); return; }
        if (!same(draftRef.current, d.after) || ws !== workspace.current) return;
        put(d.before, lineStart(d.before, d.line));
        if (!await flush()) { over(d, `The words are back here, but not saved yet. They are still in “${t.title}” too.`); return; }
      }
      const out = await takeBackThere(t);
      if (out && t.made) keep({ places: (kept.current?.is.places ?? []).filter((p) => p.id !== t.id) });
      over(d, out ? d.copy ? t.made ? gone : `The copy is out of “${t.title}” again.` : `The words are back here. ${gone}` : `“${t.title}” changed since, so the words are still there too.`);
    } finally { run.current = false; }
  };
  const openThere = async (t: Target) => {
    if (!await openNote(t.id)) return;
    setTimeout(() => {
      if (selRef.current.kind !== "note" || selRef.current.id !== t.id || !same(draftRef.current, t.after)) return;
      const now = lf(draftRef.current), at = lineStart(now, t.line);
      showSpot(now, at, at, taRef.current, previewRef.current);
    }, 0);
  };
  const applied = !!done && same(draft, done.after), back = !!done && !applied && same(draft, done.before);
  const strip = done && done.noteId === noteId && (done.over || applied || back) ? done : null;
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!done?.over) return;
    const timer = setInterval(() => { if (!line.current?.contains(document.activeElement)) setDone((d) => (d === done ? null : d)); }, OVER_MS);
    return () => clearInterval(timer);
  }, [done]);
  // In Preview there is no text box to undo in, so the keys do what the button does.
  const undo = useRef(takeBack); undo.current = takeBack;
  const byKeys = !!strip && !strip.over && applied && mode === "preview";
  useEffect(() => {
    if (!byKeys) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key.toLowerCase() !== "z" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || inDialog() || /^(INPUT|TEXTAREA)$/.test((e.target as Element | null)?.tagName ?? "")) return;
      e.preventDefault();
      void undo.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [byKeys]);

  // The note changed under the sheet: the same lines where they are now, or a word that they are gone.
  const take = shown && (same(draft, shown.base) ? shown.take : takeAgain(shown.base, shown.take, draft));
  return {
    start: ready ? () => void start() : undefined,
    // Once open it stays until it is closed, also when the switch is turned off meanwhile.
    sheet: shown && Sheet && kept.current && notes && (
      <Portal>
        <Sheet key={shown.noteId} source={shown.noteId} take={take ?? shown.take} lost={!take || fixed} notes={notes} older={kept.current.older} kept={kept.current.is} shared={shared} whole={!!room}
          busy={busy} failed={failed} onNewer={() => void openNote(shown.noteId).then((ok) => { if (ok) setFailed(null); })}
          onGo={(goal, copy, link) => { if (take) void go(goal, take, copy, link); }} onClose={close} />
      </Portal>
    ),
    strip: strip && (
      <div ref={line} class="parts-done" data-mini-region="editor/movewords" data-mini-region-label="Moved words">
        <span>{strip.over ?? (applied ? strip.words : `The words are back here, and are still in “${strip.target.title}” too.`)}</span>
        {!strip.over && !fixed && <Button size="sm" onClick={() => void takeBack()}>{applied ? "Undo" : "Take them out there"}</Button>}
        {(!strip.over || strip.over.includes("still")) && <Button size="sm" kind="ghost" title={`Open “${strip.target.title}”`} onClick={() => void openThere(strip.target)}>Open that note</Button>}
        <IconButton icon="x" size={14} label="Dismiss" onClick={() => { setDone(null); (taRef.current ?? previewRef.current)?.focus({ preventScroll: true }); }} />
      </div>
    ),
  };
}
