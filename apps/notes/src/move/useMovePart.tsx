// "Move words to another note" (labs, setting `labsMovePart`): the button by a selection, the panel, the two saves and the line after
// them. The part is saved where it goes before it leaves the note it was in, so it can be in both for a moment and never in
// neither; when the second save fails it stays in both, and the line says so. The open note is changed in its text box, as typing
// does. Undo takes back both notes, or neither when one changed since. Off, it draws, reads and changes nothing.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NotesRoom } from "../collab";
import { useAllNotes } from "../connections/useLibrary";
import { useWriter } from "../connections/write";
import { LISTED, titleOf, type NoteView } from "../core";
import { editTo } from "../insert/listRules";
import { reveal } from "../insert/QuickInsert";
import { applyEdit } from "../insert/textEdit";
import { useLabSwitch } from "../labSwitch";
import { namer } from "../parts/model";
import { showSpot } from "../placeView";
import type { NotesRefs, Ref, Sel } from "../ui/types";
import { peekOf, type Peek } from "./LinkPeek";
import type { MoveButton } from "./key";
import { MoveBar } from "./MoveBar";
import { MoveLine, type Line } from "./MoveLine";
import type { Plan } from "./MovePanel";
import { applied, foundAgain, leaving, linkFor, offerFor, ownNote, withPart, type Offer, type Part } from "./model";
import { useBoxUndo, useMovePanel } from "./helpers";
import "./move.css";

export const MOVE_LAB = "labsMovePart";
/** A change of the text this soon after an undo or redo in the text box is that undo or redo. */
const UNDO_NEAR_MS = 600;
const CHANGED = "This note changed since you opened this, so nothing was moved. Close this and select the part again.";

/** A note as it was before and after. `before` null: it was made by the move. */
export interface Side { id: string; title: string; before: string | null; after: string }
/** What was done. `from` is absent after a copy, and while the part is still in the note it came from. */
interface Done { from?: Side; to: Side; undone: boolean }

export interface MovePart {
  /** For the pane with the text box; drawn only while a selection stands there. */
  bar: ComponentChildren; panel: ComponentChildren;
  /** One line at the foot of the app. */
  notice: ComponentChildren;
  /** Ask where the selection, or what the caret is in, should go. Absent where it can't be moved. */
  start?: () => void;
  /** The same for the format bar, which holds the button while it is on. `can`: something of `from`..`to` can go. */
  button?: MoveButton;
  /** What a [[link]] leads to, for the look at it in the preview. Absent while the switch is off. */
  peek?: (title: string) => Peek;
}

/** A title inside a sentence, short enough for one line of a narrow pane. */
const short = (title: string): string => `“${title.length > 44 ? `${title.slice(0, 43).replace(/[\s.,:;–—-]+$/, "")}…` : title}”`;
const can: MoveButton["can"] = (text, from, to) => offerFor(text, from, to) !== null;
/** Where two texts begin to differ. */
const firstChange = (a: string, b: string): number => { let i = 0; while (i < a.length && a[i] === b[i]) i++; while (i < b.length && /\s/.test(b[i] ?? "")) i++; return i; };

export function useMovePart(
  refs: NotesRefs,
  { sel, notes, draft, fixed, roomRef, composing, upsert, onInput, flush, openNote, leaveNote, dropped, announce }: {
    sel: Sel; notes: NoteView[] | null; draft: string;
    /** The open note can't be changed now: view only, being deleted, or two versions to choose from. */
    fixed: boolean;
    roomRef: Ref<NotesRoom | null>; composing: () => boolean;
    upsert: (n: NoteView, keepNewer?: boolean) => void; onInput: (text: string) => void; flush: () => Promise<boolean>;
    openNote: (id: string, byId?: boolean) => Promise<boolean>; leaveNote: () => Promise<boolean>; dropped: (id: string) => void;
    announce: (text: string) => void;
  },
): MovePart {
  const { selRef, draftRef, notesRef, taRef, previewRef, workspace, store } = refs;
  const on = useLabSwitch(MOVE_LAB), format = useLabSwitch("labsFormat");
  const [asked, setAsked] = useState<{ text: string; noteId: string | null; offer: Offer } | null>(null);
  const [line, setLine] = useState<Line | null>(null);
  const [busy, setBusy] = useState(false);
  const done = useRef<Done | null>(null);
  const working = useRef(false);
  const selId = sel.kind === "note" ? sel.id : null;
  /** Which notes are here right now: this workspace's own, or a room's. */
  const whereNow = () => (roomRef.current ? `${roomRef.current.scope.key}:${roomRef.current.name}` : `ws:${workspace.current}`);
  const where = whereNow();
  const all = useAllNotes({ on: on && !!asked, again: asked, notes, workspace, roomRef });
  const writer = useWriter(refs, { roomRef, composing, upsert, onInput, flush, leaveNote, dropped });
  // Other notes, another workspace, or the switch: nothing of a move carries over.
  useEffect(() => { setAsked(null); setLine(null); done.current = null; }, [on, where]);
  useEffect(() => { setAsked((a) => (a && (sel.kind === "none" || sel.kind === "trash" || (a.noteId && a.noteId !== selId)) ? null : a)); }, [sel.kind, selId]);

  const PanelNow = useMovePanel(!!asked, () => { setAsked(null); say({ words: "This could not be opened just now. Try again." }); });
  const say = (l: Line) => { setLine(l); announce(l.words); };
  const isOpen = (id: string) => selRef.current.kind === "note" && selRef.current.id === id;
  const once = async (run: () => Promise<void>) => {
    if (working.current) return;
    working.current = true; setBusy(true);
    const at = whereNow();
    try { await run(); }
    finally {
      working.current = false; setBusy(false);
      if (at !== whereNow()) { done.current = null; setLine(null); } else setTimeout(() => followRef.current(), 0);
    }
  };

  /** Give the open note `make(its text)` in its text box, in one step of its own undo. Null from it, or nowhere to write: false. */
  const inBox = (make: (text: string) => string | null, caret?: () => number): boolean => {
    const ta = taRef.current, now = draftRef.current, next = composing() || refs.conflictRef.current ? null : make(now), top = ta?.scrollTop ?? 0;
    if (next === null || next === now) return next !== null;
    if (ta?.isConnected && ta.value === now) { applyEdit(ta, editTo(now, next, caret?.() ?? Math.min(next.length, firstChange(now, next)))); ta.scrollTop = top; reveal(ta); }
    if (draftRef.current !== next) { draftRef.current = next; onInput(next); }
    return true;
  };
  /** Change a note, in its text box when it is the open one. Answers why not, or null. */
  const change = async (s: { id: string; title: string }, make: (text: string) => string | null, caret?: () => number): Promise<string | null> => {
    if (!isOpen(s.id)) { const r = await writer.change(s.id, s.title, make); return "why" in r ? r.why : null; }
    if (!inBox(make, caret)) return `${short(s.title)} is different now, so it was left as it is.`;
    return await flush() ? null : `${short(s.title)} could not be saved.`;
  };

  // ---- moving
  /** Take the part out of the note it came from, now that it is safely in `to`. */
  const takeOut = async (from: { id: string; title: string }, to: Side, part: Part, link: boolean) => {
    let before = "", after = "", caret = 0;
    const why = await change(from, (text) => {
      const here = text.slice(part.from, part.to) === part.text ? part : foundAgain(text, part);
      if (!here) return null;
      const edit = leaving(text, here, link ? linkFor(text, here, to.title) : null);
      before = text; after = applied(text, edit); caret = edit.selFrom;
      return after;
    }, () => caret);
    if (!why) {
      done.current = { from: { ...from, before, after }, to, undone: false };
      say({ words: `Moved to ${short(to.title)}.`, open: to, undo: true });
      return;
    }
    done.current = { to, undone: false };
    if (after && isOpen(from.id) && draftRef.current === after) {
      // Out of the text on screen, and still in the note as it is saved: saving is all that is left.
      say({ words: `The part is in ${short(to.title)}, but this note could not be saved without it yet.`, open: to, again: () => once(async () => {
        if (!await flush()) return;
        done.current = { from: { ...from, before, after }, to, undone: false };
        say({ words: `Moved to ${short(to.title)}.`, open: to, undo: true });
      }) });
      return;
    }
    say({ words: `The part is in both notes now. ${why}`, open: to, undo: true, again: () => once(() => takeOut(from, to, part, link)) });
  };

  const move = async (plan: Plan): Promise<string | null> => {
    if (!asked || working.current) return CHANGED;
    const { text } = asked, { part, to, link, copy } = plan, at = whereNow();
    const same = () => at === whereNow() && draftRef.current === text && (selRef.current.kind === "note" || selRef.current.kind === "new") && !refs.readOnlyRef.current && !refs.conflictRef.current && !composing();
    if (!same()) return CHANGED;
    let why: string | null = null;
    await once(async () => {
      if (!await flush()) { why = "This note could not be saved, so nothing was moved."; return; }
      const open = selRef.current;
      if (!same() || open.kind !== "note") { why = CHANGED; return; }
      let there: Side;
      if ("id" in to) {
        const r = await writer.change(to.id, to.title, (t) => withPart(t, part, to.under));
        if ("why" in r) { why = r.why; return; }
        there = { id: to.id, title: titleOf(r.after), before: r.before, after: r.after };
      } else {
        // Not every title is here in a very large library: the name is looked up, so that the link finds the note made for it.
        const many = !roomRef.current && (notesRef.current?.length ?? 0) >= LISTED;
        const taken = many ? (await store.current.search(to.title).catch(() => [])).map((n) => titleOf(n.text)) : [];
        if (!same()) { why = CHANGED; return; }
        const r = await writer.create(ownNote(part, namer(taken)(to.title)));
        if ("why" in r) { why = r.why; return; }
        there = { id: r.id, title: titleOf(r.text), before: null, after: r.text };
      }
      // Other notes are here now: the part is in both where it was, and nothing here is about it.
      if (at !== whereNow()) return;
      // The panel lets go of the keyboard first: the text box has to have it for the change to be a step of its undo.
      setAsked(null);
      await new Promise((r) => setTimeout(r, 0));
      if (copy) {
        done.current = { to: there, undone: false };
        say({ words: `Copied to ${short(there.title)}.`, open: there, undo: true });
        taRef.current?.focus({ preventScroll: true });
        return;
      }
      await takeOut({ id: open.id, title: titleOf(text) }, there, part, link);
    });
    return why;
  };

  // ---- taking it back
  /** Out of the note it went to, which is as the move left it. */
  const takeBack = async (d: Done, back: string): Promise<void> => {
    const { to } = d;
    const why = to.before === null ? await writer.unmake(to.id, to.title, to.after) : await change(to, (t) => (t === to.after ? to.before : null));
    if (why) {
      done.current = { to, undone: false };
      say({ words: `${back} It is still in ${short(to.title)} too. ${why}`, open: to, again: () => once(() => takeBack(d, back)) });
      return;
    }
    done.current = d.from ? { ...d, undone: true } : null;
    say({ words: d.from ? "Undone. Both notes are as they were." : `Undone. It is out of ${short(to.title)} again.` });
    // The note that was open is the one that went: back to where the part is.
    if (d.from && selRef.current.kind === "none") await openNote(d.from.id, true);
    setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) (taRef.current ?? previewRef.current)?.focus({ preventScroll: true }); }, 0);
  };
  const undo = () => once(async () => {
    const d = done.current;
    if (!d || d.undone) return;
    // Both are looked at before either is changed.
    for (const s of d.from ? [d.to, d.from] : [d.to]) {
      const now = await writer.read(s.id, s.title);
      const why = "why" in now ? now.why : now.text === s.after ? "" : `${short(s.title)} changed since, so it can't be taken back in one step.`;
      if (why) { done.current = null; say({ words: `Nothing was undone. ${why}`, open: d.to }); return; }
    }
    const from = d.from;
    if (from && from.before !== null) {
      const before = from.before, here = isOpen(from.id);
      // The box's own undo, when that is the way back: then what was typed before the move can still be undone after it.
      if (here && taRef.current?.value === from.after) {
        taRef.current.focus({ preventScroll: true });
        try { document.execCommand?.("undo"); } catch { /* the text is put back below */ }
      }
      const why = await change(from, (t) => (here || t === from.after ? before : null));
      if (why) {
        const boxed = here && draftRef.current === before;
        say(!boxed ? { words: `Nothing was undone. ${why}`, open: d.to, undo: true }
          : { words: `The part is back here, but this note could not be saved. It is still in ${short(d.to.title)} too.`, open: d.to, again: () => once(async () => { if (await flush()) await takeBack(d, "The part is back here."); }) });
        return;
      }
    }
    await takeBack(d, "The part is back here.");
  });

  // ---- the text box's own undo and redo: the other note goes with them
  const undoAt = useBoxUndo(on, taRef);
  const follow = () => {
    const d = done.current, from = d?.from;
    if (!d || !from || working.current || !isOpen(from.id) || Date.now() - undoAt.current > UNDO_NEAR_MS) return;
    if (!d.undone && draftRef.current === from.before) {
      undoAt.current = 0;
      void once(async () => {
        const now = await writer.read(d.to.id, d.to.title);
        if (!("why" in now) && now.text === d.to.after) {
          if (await flush()) return takeBack(d, "The part is back here.");
          say({ words: `The part is back here, but this note could not be saved. It is still in ${short(d.to.title)} too.`, open: d.to, again: () => once(async () => { if (await flush()) await takeBack(d, "The part is back here."); }) });
          return;
        }
        done.current = null;
        say({ words: `The part is back here. ${"why" in now ? now.why : `${short(d.to.title)} changed since, so it is still there too.`}`, open: d.to });
      });
    } else if (d.undone && draftRef.current === from.after) {
      undoAt.current = 0;
      void once(async () => {
        const { to } = d;
        let why: string | null = null, there = to;
        if (to.before === null) {
          const r = await writer.create(to.after);
          if ("why" in r) why = r.why; else there = { ...to, id: r.id };
        } else why = await change(to, (t) => (t === to.before ? to.after : null));
        if (why) {
          // It could not go there again, so it does not leave here either.
          done.current = null;
          await change(from, (t) => (t === from.after ? from.before : null));
          say({ words: `The part stays here. ${why}` });
          return;
        }
        done.current = { from, to: there, undone: false };
        await flush();
        say({ words: `Moved to ${short(there.title)}.`, open: there, undo: true });
      });
    }
  };
  const followRef = useRef(follow); followRef.current = follow;
  useEffect(() => { followRef.current(); }, [draft]);

  const open = async (s: Side) => {
    const at = s.before === null ? 0 : firstChange(s.before, s.after);
    if (!await openNote(s.id, true)) return;
    setTimeout(() => { if (isOpen(s.id)) { const pos = draftRef.current === s.after ? at : 0; showSpot(draftRef.current, pos, pos, taRef.current, previewRef.current); } }, 0);
  };

  const start = () => {
    const ta = taRef.current;
    if (!ta?.isConnected || fixed || composing() || working.current) return;
    const offer = offerFor(ta.value, ta.selectionStart, ta.selectionEnd);
    if (offer) { setLine(null); setAsked({ text: ta.value, noteId: selId, offer }); return; }
    ta.focus({ preventScroll: true });
    say({ words: "Choose the words to move first, or put the caret in them. A note's title stays with the note." });
  };
  const startRef = useRef(start); startRef.current = start;
  const begin = useCallback(() => startRef.current(), []);
  const button = useMemo(() => ({ can, go: begin }), [begin]);
  const close = () => { setAsked(null); setTimeout(() => taRef.current?.focus({ preventScroll: true }), 0); };
  const find = useCallback((query: string) => store.current.search(query), []);
  const peek = useCallback((title: string) => peekOf(notesRef.current ?? [], title, !roomRef.current), []);

  if (!on) return { bar: null, panel: null, notice: null };
  const writing = sel.kind === "note" || sel.kind === "new";
  return {
    peek,
    ...(writing && !fixed ? { start: begin, button } : {}),
    bar: <MoveBar taRef={taRef} text={draft} noteId={selId} blocked={fixed || !!asked} quiet={format} onMove={begin} />,
    panel: asked && PanelNow && <PanelNow text={asked.text} offer={asked.offer} noteId={asked.noteId} notes={all.notes ?? notes ?? []} {...(all.more ? { find } : {})} onMove={move} onClose={close} />,
    notice: line && <MoveLine line={line} busy={busy} here={selId} both={!!done.current?.from} onOpen={open} onUndo={undo} onClose={() => setLine(null)} toText={() => taRef.current?.focus({ preventScroll: true })} />,
  };
}
