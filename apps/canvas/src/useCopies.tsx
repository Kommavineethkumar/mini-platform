// A frame, or the whole board, kept as a note in Notes and in step both ways (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md),
// as the board meets it: one hook with the mark under each frame that has a note, the small panel it opens, the sheet that brings both up
// to date, the quiet line about the whole board, the notice after, the Export row and the commands.
//
// What a board became is in this device's book (copies.ts, copiesStore.ts) and never on the board: other people on it see no mark and
// learn nothing of the note. The note is read when a board with one opens, when the person comes back to this view and after a change
// made here, never on a timer; the board's side follows the board as it is edited. With the lab off nothing is read, written or shown.
//
// Bringing both up to date is one step a person presses. The note is read again first: when either side says something other than what
// the sheet shows, the sheet shows that instead and nothing is written. Then the note is written, only if nobody changed it since, then
// the board, as one step of its Undo, then the book. When the note cannot be written the board is left alone, and the other way round.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { Toast } from "@mini/kit";
import { mini, type Kv } from "@mini/sdk";
import type { WordsBoard } from "./boardWords";
import { capacity, fullMessage } from "./collab";
import { commands, type CommandContext } from "./commands";
import { boardOps, holdsBesides, readBoardWords, type BoardRead } from "./copyBoard";
import { CopyLineNote, CopyMarks, type ShownCopy } from "./CopyMark";
import { CopySheet, type SheetNow } from "./CopySheet";
import { copiesOn, COPIES_LIMITS, dropCopy, keepCopy, type BoardCopy } from "./copies";
import { changeCopies, copiesIn, onCopies } from "./copiesStore";
import { editNote, noteSide, NOTE_MAX, readNote, sameInNote, writeNote, type NoteRead } from "./copyNote";
import { boardLine, crowded, doneWords } from "./copyWords";
import { APP_ID, handoffId } from "./handoff";
import { boardEdits, changeCount, changeSign, compare, goesTo, nextBase, otherEdits, type InStep, type Picks } from "./inStep";
import type { DocOp, ShapeId } from "./model";
import { changeNote, lookAtNote, makeNote, undoNote, type NoteLook, type NoteNow } from "./notesLink";
import { inPart } from "./noteToBoard";
import type { Layout } from "./spatial";
import type { Viewport } from "./tools";

export interface CopiesHost {
  /** The Labs switch. */
  on: boolean;
  kv: Kv | undefined;
  /** The board that is open and read, as one key (its room and copy), or null. */
  board: string | null;
  workspace(): string;
  /** What the whole board is called. */
  title(): string;
  /** Other people can open this board. */
  shared: boolean;
  readOnly: boolean;
  /** The board's furniture is off: presenting, or an earlier version is up. */
  hidden: boolean;
  /** The board's shapes now; another object after each change. */
  layout(): Layout;
  selection: readonly ShapeId[];
  sourceOf: WordsBoard["sourceOf"];
  frameName(id: ShapeId): string;
  /** Frames that already have a mark at that corner. */
  marked: ReadonlySet<string>;
  /** Shapes that have a mark at the other corner. */
  tasked: ReadonlySet<ShapeId>;
  layer: RefObject<HTMLDivElement>;
  vp: Viewport;
  place(): void;
  nextId(): ShapeId;
  commit(ops: DocOp[]): boolean;
  /** The board's Undo, and an object that is another one each time its history moves. */
  undo(): void;
  history: unknown;
  say(text: string, ok: boolean): void;
}

/** A row of the Export menu for a frame, or with null the whole board. */
export interface KeepRow { label: string; run(): void }
export interface Copies {
  marks: ComponentChildren;
  dialog: ComponentChildren;
  /** The notice after something was done here, in the board's one place for notices. */
  notice: { key: string; node: preact.JSX.Element } | null;
  /** The quiet line about the whole board, behind every other notice. */
  line: { key: string; node: preact.JSX.Element } | null;
  /** Null with the lab off, or with no board. */
  row: ((frame: ShapeId | null) => KeepRow) | null;
}

/** Coming back twice in this time reads once. */
const AGAIN_MS = 3000;
/** How long the notice of a new note stays. */
const MADE_MS = 8000;
const onScreen = (): boolean => { try { return (mini as { visible?: boolean }).visible !== false && !(typeof document !== "undefined" && document.hidden); } catch { return true; } };

/** One copy and what is known of it: what differs only once its note was read. */
interface Known { copy: BoardCopy; read: BoardRead; look: NoteLook | undefined; note: NoteRead | null; step: InStep | null }

export function useCopies(host: CopiesHost): Copies {
  const live = useRef(host);
  live.current = host;
  const { on, kv, board, hidden } = host, there = on && !!board && !!kv;
  const [book, setBook] = useState<{ board: string; copies: BoardCopy[] } | null>(null);
  const [looks, setLooks] = useState<ReadonlyMap<string, NoteLook>>(new Map());
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  // ---------------------------------------------------------------- the book and the notes
  useEffect(() => {
    setBook(null);
    setLooks(new Map());
    if (!there || !board) return;
    let here = true;
    const read = () => { copiesIn(kv).then((all) => { if (here) setBook({ board, copies: copiesOn(all, board, live.current.workspace()).filter((c) => c.kind === "note") }); }, () => { /* the board works without it */ }); };
    read();
    const off = onCopies(read);
    return () => { here = false; off(); };
  }, [there, kv, board]);
  const copies = book && book.board === board && there ? book.copies : [];
  const current = useRef(copies);
  current.current = copies;

  /** Reads one note, and keeps what was read for the board it was read for. */
  const lookAt = async (copy: BoardCopy): Promise<NoteLook> => {
    const look = await lookAtNote(copy.ref, copy.workspace);
    if (live.current.board === copy.board) setLooks((was) => { const old = was.get(copy.id); return new Map(was).set(copy.id, look.is === "unknown" && old?.is === "read" ? old : look); });
    return look;
  };
  const lookRef = useRef(lookAt);
  lookRef.current = lookAt;
  const wanted = copies.map((c) => c.id).join(" ");
  useEffect(() => {
    if (!wanted) return;
    let at = 0;
    const all = (again: boolean) => {
      if (!onScreen() || (again && Date.now() - at < AGAIN_MS)) return;
      at = Date.now();
      // A copy whose frame is not on the board is kept for the board's Undo, and its note is not asked about.
      const doc = live.current.layout().doc;
      for (const c of current.current) if (c.frame === null || doc.has(c.frame)) void lookRef.current(c);
    };
    all(false);
    const back = () => all(true);
    let first = true, off = () => {};
    try { off = (mini as Partial<typeof mini>).onActive?.((active) => { if (active && !first) back(); first = false; }) ?? off; } catch { /* not hosted yet */ }
    window.addEventListener("focus", back);
    return () => { off(); window.removeEventListener("focus", back); };
  }, [wanted]);

  // ---------------------------------------------------------------- what differs
  const readScope = (scope: ShapeId | null, was: BoardCopy["lines"] = []): BoardRead => {
    const h = live.current, layout = h.layout();
    return readBoardWords({ doc: layout.doc, tree: layout.tree, bounds: (id) => layout.bounds(id), sourceOf: h.sourceOf, frameName: h.frameName }, scope, was);
  };
  // A note is read into lines once for each time it was fetched, not on every change to the board.
  const parsed = useRef(new WeakMap<NoteNow, { title: string; read: NoteRead }>());
  const linesOf = (now: NoteNow, title: string): NoteRead => {
    const was = parsed.current.get(now);
    if (was?.title === title) return was.read;
    const read = readNote(now.text, { title });
    parsed.current.set(now, { title, read });
    return read;
  };
  const know = (copy: BoardCopy, look: NoteLook | undefined): Known => {
    const read = readScope(copy.frame, copy.lines), layout = live.current.layout();
    if (look?.is !== "read") return { copy, read, look, note: null, step: null };
    const note = linesOf(look.note, copy.frame ? copy.lines.find((l) => l.shape === copy.frame)?.words ?? copy.title : copy.title);
    return { copy, read, look, note, step: inPart(compare({ base: copy.lines, board: read.lines, other: noteSide(note), top: copy.frame, same: sameInNote, holds: (f) => holdsBesides(layout.doc, layout.tree, read.items, f) }), copy.part) };
  };
  const doc = host.layout().doc;
  const known = useMemo(() => copies.flatMap((c) => (c.frame === null || doc.get(c.frame)?.kind === "frame" ? [know(c, looks.get(c.id))] : [])), [book, looks, doc, there]);
  const of = (frame: ShapeId | null) => known.find((k) => k.copy.frame === frame);

  // ---------------------------------------------------------------- the notice after
  const [notice, setNotice] = useState<{ key: string; text: string; action?: { label: string; run(): void }; /** It is about the board's last step, and goes when another follows. */ step: boolean } | null>(null);
  const mine = useRef(false);
  useEffect(() => { if (mine.current) mine.current = false; else setNotice((n) => (n?.step ? null : n)); }, [host.history]);
  useEffect(() => { setNotice(null); }, [board, on]);
  useEffect(() => {
    if (!notice || notice.step || notice.action?.label === "Undo") return;
    const t = setTimeout(() => setNotice((n) => (n === notice ? null : n)), MADE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  // ---------------------------------------------------------------- what a person does
  const openNote = (id: string) => { try { mini.ui.openView({ app: APP_ID.notes, view: "main", slot: "pane", params: { noteId: id } }); } catch (e) { live.current.say(`Notes could not be opened: ${e instanceof Error ? e.message : String(e)}`, false); } };
  const nameOf = (frame: ShapeId | null, read: BoardRead): string => (frame ? read.title : live.current.title()) || "Board";
  const busy = useRef(false);
  const keep = async (frame: ShapeId | null) => {
    const h = live.current, from = h.board;
    if (!h.on || !from || busy.current) return;
    const read = readScope(frame), workspace = h.workspace(), title = nameOf(frame, read);
    if (!read.items.size) { h.say(frame ? "There are no words in this frame yet." : "There are no words on this board yet.", false); return; }
    const made = writeNote(title, read.groups, frame);
    if (made.lines.length > COPIES_LIMITS.lines || made.text.length > NOTE_MAX) { h.say(`${frame ? "This frame" : "This board"} has too many words for one note. ${frame ? "Split it into two frames" : "Keep one frame at a time"}, then try again.`, false); return; }
    busy.current = true;
    const out = await makeNote(made.text, workspace);
    busy.current = false;
    if (out.is !== "written") { live.current.say(out.is === "failed" ? out.why : "No note was made. Try again.", false); return; }
    const { note } = out;
    const kept = await changeCopies(h.kv, (all) => keepCopy(all, { id: handoffId(), board: from, workspace, frame, kind: "note", ref: note.id, title: note.title || title, at: Date.now(), stamp: String(note.updatedAt), lines: made.lines }));
    if (live.current.board !== from) return;
    if (!kept) { live.current.say("The note is in Notes, but this device could not keep that it belongs to this board, so it is not kept in step.", false); return; }
    setNotice({ key: `made:${note.id}`, text: `“${note.title || title}” is a note now`, action: { label: "Open", run: () => { setNotice(null); openNote(note.id); } }, step: false });
  };
  const stop = async (copy: BoardCopy) => {
    if (await changeCopies(live.current.kv, (all) => dropCopy(all, copy.id))) live.current.say(copy.frame ? "The note stays in Notes. This frame and the note no longer follow each other." : "The note stays in Notes. This board and the note no longer follow each other.", true);
    else live.current.say("That could not be kept on this device. Try again.", false);
  };

  // ---------------------------------------------------------------- the sheet
  const [sheet, setSheet] = useState<{ copy: BoardCopy; now: SheetNow } | null>(null);
  useEffect(() => { setSheet(null); }, [board, on, hidden]);
  const sheetNow = (k: Known): SheetNow | null => (k.step && k.look?.is === "read" ? {
    step: k.step, note: k.look.note, name: nameOf(k.copy.frame, k.read), words: k.read.lines.filter((l) => l.shape !== l.frame).map((l) => l.words),
    noteTitle: k.look.note.title || k.copy.title, noteWords: k.note?.blocks.filter((b) => b.kind !== "apart").map((b) => b.words) ?? [],
  } : null);
  const see = (copy: BoardCopy) => { const k = known.find((x) => x.copy.id === copy.id), now = k && sheetNow(k); if (now) setSheet({ copy, now }); else void lookAt(copy); };

  /**
   * Does what is chosen. Answers what the sheet has to show instead of closing: another look at both sides when either changed since, or a
   * sentence about what stopped it.
   */
  const bring = async (copy: BoardCopy, shown: SheetNow, picks: Picks): Promise<{ now?: SheetNow; problem?: string } | null> => {
    const here = () => live.current.board === copy.board && live.current.on;
    const look = await lookAt(copy);
    if (!here()) return { problem: "Another board is open now, so nothing was changed." };
    if (look.is !== "read") return { problem: look.is === "gone" ? (look.trash ? "The note is in Trash, so nothing was changed. Restore it in Notes, then try again." : "The note was deleted, so nothing was changed.") : `${look.why} Nothing was changed.` };
    const k = know(copy, look), now = sheetNow(k), { step, note } = k;
    if (!now || !step || !note) return { problem: "Nothing was changed. Try again." };
    const signs = (s: InStep) => s.changes.map(changeSign).join("\n");
    if (signs(step) !== signs(shown.step)) return { now, problem: "Something changed while this was open. Look again, then bring both up to date." };
    // The same changes, found again: their ids can have moved with the note's lines.
    const chosen: Picks = new Map(step.changes.flatMap((c, i) => { const was = shown.step.changes[i], p = was && picks.get(was.id); return p === undefined || (live.current.readOnly && goesTo(c, new Map([[c.id, p]])) === "board") ? [] : [[c.id, p] as const]; }));
    const layoutNow = () => live.current.layout(), edits = boardEdits(step, chosen);
    const plan = () => { const l = layoutNow(); return boardOps({ doc: l.doc, tree: l.tree, bounds: (id) => l.bounds(id), sourceOf: live.current.sourceOf, scope: copy.frame, edits, nextId: live.current.nextId }); };
    const adds = edits.filter((e) => e.do === "add").length, room = capacity(layoutNow().doc.size + 2 * adds - 1);
    if (adds && room.state === "full") return { problem: `${fullMessage(room.max)} Nothing was changed.` };
    const text = editNote(note, otherEdits(step, chosen), (id) => k.read.items.get(id) ?? null);
    if (text.length > NOTE_MAX) return { problem: "The note would be longer than a note can be, so nothing was changed. Choose fewer changes." };
    if (nextBase(step, chosen, { lines: new Map(), frames: new Map() }).length + adds > COPIES_LIMITS.lines) return { problem: "That is more lines than can be kept in step. Choose fewer changes, or keep one frame at a time." };
    let after: NoteNow = look.note, undoWay: Parameters<typeof undoNote>[2] = null;
    if (text !== look.note.text) {
      const wrote = await changeNote(look.note, text, copy.workspace);
      if (wrote.is === "changed") { const again = await lookAt(copy), n = sheetNow(know(copy, again)); return { ...(n ? { now: n } : {}), problem: "The note changed while this was open, so nothing was changed. Look again, then bring both up to date." }; }
      if (wrote.is === "failed") return { problem: wrote.why };
      after = wrote.note; undoWay = wrote.undo;
    }
    const wroteNote = after !== look.note, putBack = async () => { if (wroteNote) await undoNote(after, look.note, undoWay, copy.workspace); };
    if (!here()) { await putBack(); return { problem: "Another board is open now, so nothing was changed." }; }
    const out = plan();
    if (out.ops.length) {
      mine.current = true;
      if (!live.current.commit(out.ops)) { mine.current = false; await putBack(); void lookAt(copy); return { problem: "The board did not take the changes, so the note was put back as it was." }; }
    }
    const next: BoardCopy = { ...copy, title: (after.title || copy.title).slice(0, COPIES_LIMITS.title), at: Date.now(), stamp: String(after.updatedAt), lines: nextBase(step, chosen, out.made) };
    setLooks((was) => new Map(was).set(copy.id, { is: "read", note: after }));
    await changeCopies(live.current.kv, (all) => keepCopy(all, next));
    const left = step.changes.filter((c) => !c.quiet && !goesTo(c, chosen)).length;
    const takeBack = async () => {
      setNotice(null);
      if (wroteNote && !(await undoNote(after, look.note, undoWay, copy.workspace))) { live.current.say("The note changed since, so nothing was taken back. Use Undo for the board, or an earlier version in Notes.", false); void lookAt(copy); return; }
      if (out.ops.length) live.current.undo();
      await changeCopies(live.current.kv, (all) => keepCopy(all, copy));
      void lookAt(copy);
      live.current.say("Both are as they were.", true);
    };
    setNotice({ key: `brought:${next.id}:${next.at}`, text: doneWords(left), ...(out.ops.length || wroteNote ? { action: { label: "Undo", run: () => void takeBack() } } : {}), step: out.ops.length > 0 });
    return null;
  };

  // ---------------------------------------------------------------- the commands
  const row = (frame: ShapeId | null): KeepRow => { const k = of(frame); return k && k.look?.is !== "gone" ? { label: "Open its note", run: () => openNote(k.copy.ref) } : { label: "Keep as a note", run: () => void keep(frame) }; };
  /** What a command is about: the one selected frame, or with nothing selected the whole board. */
  const about = (c: CommandContext): ShapeId | null | undefined => { const [id, more] = c.selection; return c.presenting || !live.current.board || !c.doc.size ? undefined : id === undefined ? null : more === undefined && c.doc.get(id)?.kind === "frame" ? id : undefined; };
  const acts = useRef({ about, of, row, see, stop });
  acts.current = { about, of, row, see, stop };
  useEffect(() => {
    if (!on) return;
    const when = (check: (k: Known | undefined) => boolean) => (c: CommandContext) => { const f = acts.current.about(c); return f !== undefined && check(acts.current.of(f)); };
    const withIt = (run: (f: ShapeId | null, k: Known | undefined) => void) => (c: CommandContext) => { const f = acts.current.about(c); if (f !== undefined) run(f, acts.current.of(f)); };
    const undo = [
      commands.register({ id: "copies.note.keep", label: "Keep as a note", keywords: ["notes", "export", "in step", "sync", "write up", "document"], enabled: when((k) => !k || k.look?.is === "gone"), run: withIt((f) => acts.current.row(f).run()) }),
      commands.register({ id: "copies.note.open", label: "Open its note", keywords: ["notes", "in step"], enabled: when((k) => !!k && k.look?.is !== "gone"), run: withIt((f) => acts.current.row(f).run()) }),
      commands.register({ id: "copies.note.changes", label: "Bring the board and its note up to date", keywords: ["changes", "sync", "in step", "notes", "compare", "difference"], enabled: when((k) => !!k?.step?.changes.length), run: withIt((_, k) => { if (k) acts.current.see(k.copy); }) }),
      commands.register({ id: "copies.note.stop", label: "Stop keeping its note in step", keywords: ["notes", "unlink", "forget", "sync"], enabled: when((k) => !!k), run: withIt((_, k) => { if (k) void acts.current.stop(k.copy); }) }),
    ];
    return () => { for (const u of undo) u(); };
  }, [on]);

  if (!there) return { marks: null, dialog: null, notice: null, line: null, row: null };
  const shown: ShownCopy[] = known.flatMap((k) => (k.copy.frame ? [{
    copy: k.copy, frame: k.copy.frame, name: nameOf(k.copy.frame, k.read), look: k.look, count: k.step ? changeCount(k.step) : 0, differs: !!k.step?.changes.length,
    low: host.marked.has(k.copy.frame) || (host.tasked.has(k.copy.frame) && crowded(host.layout().bounds(k.copy.frame), host.vp.zoom)),
  }] : []));
  const whole = of(null), wholeCount = whole?.step ? changeCount(whole.step) : 0;
  return {
    marks: hidden ? null : <CopyMarks key={board} copies={book ? shown : null} layer={host.layer} place={host.place} zoom={host.vp.zoom}
      open={(c) => openNote(c.ref)} see={see} stop={(c) => void stop(c)} again={(c) => void keep(c.frame)} look={(c) => void lookAt(c)} onOpen={() => redraw(undefined as never)} />,
    dialog: sheet && !hidden && <CopySheet key={sheet.copy.id} now={sheet.now} frame={sheet.copy.frame !== null} shared={host.shared} readOnly={host.readOnly}
      bring={(shownNow, picks) => bring(sheet.copy, shownNow, picks)} onClose={() => setSheet(null)} />,
    notice: notice && { key: notice.key, node: <Toast icon={notice.action?.label === "Open" ? "note" : "check"} text={notice.text} {...(notice.action ? { action: notice.action.label, onAction: notice.action.run } : {})} onDismiss={() => setNotice(null)} /> },
    line: whole && wholeCount > 0 && !hidden && !sheet ? { key: `copy-line:${whole.copy.id}`, node: <CopyLineNote text={boardLine(wholeCount)} onSee={() => see(whole.copy)} /> } : null,
    row,
  };
}
