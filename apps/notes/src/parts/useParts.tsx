// "Move and split parts of a note" (labs, `labsNoteParts`): the way in from the note's More menu, and the one place that
// writes. The new notes are made first and the note itself is changed last, in one go, as typing would. So a stop half way
// leaves every word where it was: the notes made until then go again, and the note is as it was. It is checked against the
// text the arrangement was made of, here and as it is saved, before each step.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, IconButton, Portal } from "@mini/kit";
import { api, explain } from "../api";
import { LISTED, titleOf, type NoteView } from "../core";
import { applyEdit } from "../insert/textEdit";
import { showSpot } from "../placeView";
import { focusMore } from "../ui/EditorMenus";
import type { Announce, Mode, NotesRefs, Ref, Sel } from "../ui/types";
import type { ArrangeSheetProps } from "./ArrangeSheet";
import { canArrange, changeOf, doneWords, readParts, startWork, write, writeSplit, type Doc, type Work, type Written } from "./model";
import "./parts.css";

const OVER_MS = 8000;
const STALE = "This note changed just now, so nothing was updated.";
/** What the text box makes of line ends, so that a note from Windows is still known as itself. */
const lf = (s: string): string => (s.includes("\r") ? s.replace(/\r\n?/g, "\n") : s);
const same = (a: string, b: string): boolean => a === b || lf(a) === lf(b);

/** Where the line that holds `at` starts. */
const lineOver = (text: string, at: number): number => (at ? text.lastIndexOf("\n", at - 1) + 1 : 0);

interface Made { id: string; text: string; name: string }
interface Done { noteId: string; before: string; after: string; words: string; made: readonly Made[]; /** What became of it, once taken back. */ over?: string }

export interface PartsProps {
  on: boolean;
  sel: Sel; draft: string;
  /** The draft a moment later: whether there are parts is read from it, so typing never waits. */
  text: string;
  mode: Mode; notes: readonly NoteView[] | null;
  /** The text is not the person's to change now (view only, being deleted, or two versions to choose from). */
  fixed: boolean;
  refs: NotesRefs; composition: Ref<HTMLTextAreaElement | null>;
  onInput: (text: string) => void; flush: () => Promise<boolean>; openNote: (id: string) => Promise<boolean>; refresh: () => void; announce: Announce;
}

export function useParts({ on, sel, draft, text, mode, notes, fixed, refs: { selRef, draftRef, taRef, previewRef, workspace, store }, composition, onInput, flush, openNote, refresh, announce }: PartsProps): { start?: () => void; sheet: ComponentChildren; strip: ComponentChildren } {
  const noteId = sel.kind === "note" ? sel.id : null;
  const [open, setOpen] = useState<{ noteId: string; ws: string | undefined; turn: number } | null>(null);
  const [Sheet, setSheet] = useState<((p: ArrangeSheetProps) => ComponentChildren) | null>(null);
  const [busy, setBusy] = useState<ArrangeSheetProps["busy"]>(null);
  const [failed, setFailed] = useState<ArrangeSheetProps["failed"]>(null);
  const [done, setDone] = useState<Done | null>(null);
  const kept = useRef<{ noteId: string; ws: string | undefined; work: Work } | null>(null);
  const run = useRef<{ stop: boolean } | null>(null);
  const live = useRef({ fixed }); live.current = { fixed };
  const parted = useMemo(() => on && canArrange(text), [on, text]);
  const shown = open && open.noteId === noteId && open.ws === workspace.current ? open : null;

  // Another note, or another workspace: the sheet was for the one before.
  useEffect(() => { if (open && !shown) { if (run.current) run.current.stop = true; setOpen(null); setFailed(null); } }, [open, shown]);
  useEffect(() => { setDone((d) => (d?.noteId === noteId ? d : null)); }, [noteId]);
  useEffect(() => () => { if (run.current) run.current.stop = true; }, []);

  const work = (fresh: boolean): Work => {
    const was = kept.current, base = draftRef.current;
    if (!fresh && was?.noteId === noteId && was?.ws === workspace.current && was.work.base === base) return was.work;
    const next = startWork(base);
    if (noteId) kept.current = { noteId, ws: workspace.current, work: next };
    return next;
  };
  const start = () => {
    if (!noteId || run.current) return;
    if (composition.current) { announce("Finish typing before you arrange the parts."); return; }
    setFailed(null);
    work(false);
    setOpen({ noteId, ws: workspace.current, turn: 0 });
    if (!Sheet) void import("./ArrangeSheet").then((m) => setSheet(() => m.ArrangeSheet), () => { setOpen(null); mini.ui.toastError("Could not open the parts of this note"); });
  };
  const close = () => {
    // While notes are being made this stops it: what was made goes again, and the sheet says so.
    if (run.current) { run.current.stop = true; return; }
    setOpen(null); setFailed(null);
    setTimeout(focusMore, 0);
  };

  /** The note's text becomes `after`, as typing would make it: one step of the text box's own Undo where it is shown. */
  const put = (after: string, at: number) => {
    const ta = taRef.current;
    if (ta?.isConnected && !ta.disabled && !ta.readOnly) {
      const from = changeOf(ta.value, lf(after)), to = lf(after.slice(0, at)).length;
      applyEdit(ta, { ...from, selFrom: to, selTo: to });
    }
    if (draftRef.current !== after) { draftRef.current = after; onInput(after); }
    const end = after.indexOf("\n", at), spot = end < 0 ? after.length : end;
    // In Preview the page is drawn from the new text first.
    setTimeout(() => showSpot(lf(after), lf(after.slice(0, spot)).length, lf(after.slice(0, spot)).length, taRef.current, previewRef.current), 0);
  };

  const apply = async (planned: Written, doc: Doc, pick: number | null) => {
    const was = kept.current;
    if (!was || !noteId || run.current) return;
    const { base } = was.work, id = noteId, ws = workspace.current, source = store.current, me = { stop: false };
    const here = () => ws === workspace.current && ws === mini.context?.workspace && source === store.current && selRef.current.kind === "note" && selRef.current.id === id;
    const still = () => here() && !live.current.fixed && !composition.current && same(draftRef.current, base);
    const made: Made[] = [];
    /** Take the new notes back, then say what happened. */
    const no = async (why: string, newer = false) => {
      let left = 0;
      for (const n of made) if (ws !== mini.context?.workspace || !await source.remove(n.id, ws).catch(() => false)) left++;
      if (made.length) refresh();
const words = left ? `${why} ${left === 1 ? "One new note was" : `${left} new notes were`} already made and could not be removed: ${made.slice(0, 3).map((n) => `“${n.name}”`).join(", ")}${made.length > 3 ? " and others" : ""}.` : why;
      setFailed({ why: words, newer });
    };
    run.current = me;
    setFailed(null); setBusy({ done: 0, of: planned.notes.length });
    try {
      if (!still()) return await no(STALE);
      if (!await flush()) return await no("This note could not be saved first, so nothing was updated.");
      const newer = async () => { const stored = source === api ? await api.get(id, ws) : (await source.list()).find((n) => n.id === id); return !stored || !same(stored.text, base); };
      const NEWER = "A newer version of this note was saved somewhere else, so nothing was updated.";
      const moved = await newer();
      if (!still()) return await no(STALE);
      if (moved) return await no(NEWER, true);
      let plan = planned;
      if (planned.notes.length) {
        // The list may not be the whole library: each name is looked up, so that a link finds the note made for it.
        const taken = (notes ?? []).map((n) => n.title || titleOf(n.text));
        if ((notes?.length ?? 0) >= LISTED) for (const n of planned.notes) taken.push(...(await source.search(n.name.replace(/ \(\d+\)$/, ""))).map((x) => titleOf(x.text)));
        plan = pick === null ? writeSplit(doc, taken) : write(doc, taken);
      }
      for (const n of plan.notes) {
        if (me.stop) return await no("Stopped. Nothing was updated.");
        if (!still()) return await no(STALE);
        made.push({ id: (await source.create(n.text, false, ws)).id, text: n.text, name: n.name });
        setBusy({ done: made.length, of: plan.notes.length });
      }
      // Making many notes takes a while: the note is looked at once more, as it is saved now.
      if (made.length && await newer()) return await no(NEWER, true);
      if (me.stop) return await no("Stopped. Nothing was updated.");
      // The sheet goes first, so that the text box can take the change.
      setOpen(null); setBusy(null);
      await new Promise((r) => setTimeout(r, 0));
      if (!still()) { await no(STALE); mini.ui.toastError(STALE); return; }
      kept.current = null;
      const before = draftRef.current, words = doneWords(readParts(base), doc, plan.notes);
      put(plan.text, (pick === null ? undefined : plan.at.get(pick)) ?? 0);
      setDone({ noteId: id, before, after: plan.text, words, made });
      announce(`${words} Undo is under the text.`);
      await flush();
      if (made.length) refresh();
    } catch (e) { await no(`Nothing was updated. ${explain(e)}`); }
    finally { if (run.current === me) run.current = null; setBusy(null); }
  };

  /** The new notes go again, but not one that was written in since. */
  const removeMade = async (d: Done): Promise<string> => {
    const ws = workspace.current, source = store.current;
    if (!d.made.length) return "";
    const kind = source === api ? "in Trash" : "gone";
    let went = 0, changed = 0, stuck = 0;
    const all = await source.list().catch(() => null);
    for (const n of d.made) {
      if (ws !== mini.context?.workspace || source !== store.current) { stuck++; continue; }
      const now = all?.find((x) => x.id === n.id) ?? (source === api ? await api.get(n.id, ws).catch(() => undefined) : undefined);
      if (!now) continue;
      if (now.text !== n.text) { changed++; continue; }
      if (await source.remove(n.id, ws).catch(() => false)) went++; else stuck++;
    }
    refresh();
    const said = [went && (went === 1 ? `The new note is ${kind}.` : `The ${went} new notes are ${kind}.`), changed && (changed === 1 ? "One new note was changed since, so it stays." : `${changed} new notes were changed since, so they stay.`), stuck && (stuck === 1 ? "One new note could not be removed." : `${stuck} new notes could not be removed.`)];
    return said.filter(Boolean).join(" ");
  };
  const tidying = useRef(false);
  const takeBack = async () => {
    const d = done;
    if (!d || d.over || tidying.current || fixed || composition.current || d.noteId !== noteId) return;
    tidying.current = true;
    try {
      if (same(draftRef.current, d.after)) put(d.before, lineOver(d.before, changeOf(d.after, d.before).from));
      else if (!same(draftRef.current, d.before)) return;
      // The new notes hold the only saved copy of their words until the note itself is saved with them again.
      if (!await flush()) return;
      const said = await removeMade(d), over = `The note is as it was. ${said}`.trim();
      setDone((x) => (x === d ? { ...d, over } : x));
      announce(over);
    } finally { tidying.current = false; }
  };

  const applied = !!done && same(draft, done.after), back = !!done && !applied && same(draft, done.before);
  const strip = done && done.noteId === noteId && (applied ? !done.over : back && (done.over || done.made.length > 0)) ? done : null;
  // That it was taken back is news for a moment; never gone from under the keyboard.
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!done?.over) return;
    const timer = setInterval(() => { if (!line.current?.contains(document.activeElement)) setDone((d) => (d === done ? null : d)); }, OVER_MS);
    return () => clearInterval(timer);
  }, [done]);
  // In Preview there is no text box to undo in, so the keys do what the button does.
  const undo = useRef(takeBack); undo.current = takeBack;
  const byKeys = !!strip && applied && mode === "preview";
  useEffect(() => {
    if (!byKeys) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key.toLowerCase() !== "z" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || document.querySelector('[role="dialog"],[role="alertdialog"]') || /^(INPUT|TEXTAREA)$/.test((e.target as Element | null)?.tagName ?? "")) return;
      e.preventDefault();
      void undo.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [byKeys]);

  const names = done?.made.length === 1 ? `“${done.made[0]?.name}” is` : `The ${done?.made.length} new notes are`;
  return {
    start: on && noteId && !fixed && parted ? start : undefined,
    // Once open it stays until it is closed, also when the switch is turned off meanwhile.
    sheet: shown && Sheet && kept.current && (
      <Portal>
        <Sheet key={`${shown.noteId}:${shown.turn}`} title={titleOf(draft)} work={kept.current.work} keep={(w) => { if (kept.current) kept.current.work = w; }}
          titles={titlesOf(notes)} stale={!same(draft, kept.current.work.base)} fixed={fixed} busy={busy} failed={failed}
          onNewer={() => void openNote(shown.noteId).then((ok) => { if (ok) setFailed(null); })}
          onApply={(w, doc, pick) => void apply(w, doc, pick)} onAgain={() => { work(true); setFailed(null); setOpen({ ...shown, turn: shown.turn + 1 }); }} onClose={close} />
      </Portal>
    ),
    strip: strip && (
      <div ref={line} class="parts-done" data-mini-region="editor/parts" data-mini-region-label="Parts of the note">
        <span>{strip.over ?? (applied ? strip.words : `The note is as it was. ${names} still in your notes.`)}</span>
        {!strip.over && !fixed && <Button size="sm" onClick={() => void takeBack()}>{applied ? "Undo" : strip.made.length === 1 ? "Remove the new note" : "Remove the new notes"}</Button>}
        <IconButton icon="x" size={14} label="Dismiss" onClick={() => { setDone(null); (taRef.current ?? previewRef.current)?.focus({ preventScroll: true }); }} />
      </div>
    ),
  };
}

const known = new WeakMap<readonly NoteView[], readonly string[]>();
const NONE: readonly string[] = [];
/** The notes' titles, the same list for the same notes. */
function titlesOf(notes: readonly NoteView[] | null): readonly string[] {
  if (!notes) return NONE;
  let t = known.get(notes);
  if (!t) { t = notes.map((n) => n.title || titleOf(n.text)); known.set(notes, t); }
  return t;
}
