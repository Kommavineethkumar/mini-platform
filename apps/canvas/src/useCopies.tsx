// A frame, or the whole board, kept as a note in Notes or a table in Files and in step both ways (Labs, `labsOutAndBack`;
// docs/design/boards-out-and-back.md), as the board meets it: one hook with the mark under each frame that has one, the small panel it
// opens, the sheet that brings both up to date, the quiet line about the whole board, the notice after, the Export rows and the commands.
//
// What a kind of copy is made of, how it is read and written, and its words are its own (copyWay.ts; notesLink.ts, tableLink.ts): here
// they are the same thing twice. A frame can be both. Each is compared with the board by itself, so what comes in from the note is, from
// then on, a change for the table.
//
// What a board became is in this device's book (copies.ts, copiesStore.ts) and never on the board: other people on it see no mark and
// learn nothing of the note or the file. Each is read when a board with one opens, when the person comes back to this view and after a
// change made here, never on a timer; the board's side follows the board as it is edited. With the lab off nothing is read, written or shown.
//
// Bringing both up to date is one step a person presses. The other side is read again first: when either side says something other than
// what the sheet shows, the sheet shows that instead and nothing is written. Then it is written, only if nobody changed it since, then
// the board, as one step of its Undo, then the book. When it cannot be written the board is left alone, and the other way round.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { Toast } from "@mini/kit";
import { mini, type Kv } from "@mini/sdk";
import type { WordsBoard } from "./boardWords";
import { capacity, fullMessage } from "./collab";
import { commands, type CommandContext } from "./commands";
import { boardOps, holdsBesides, readBoardWords, type BoardRead } from "./copyBoard";
import { CopyLineNote, CopyMarks, type ShownCopy, type ShownSide } from "./CopyMark";
import type { CopySheetProps, SheetNow } from "./CopySheet";
import { lateView } from "./late";
import { boardTitleOf, copiesOn, COPIES_LIMITS, dropCopy, isKept, keepCopy, KEPT_KINDS, type BoardCopy, type KeptCopy, type KeptKind } from "./copies";
import { changeCopies, copiesIn, onCopies } from "./copiesStore";
import type { Beside, CopyWay, OtherLook, OtherNow } from "./copyWay";
import { boardLine, crowded, doneWords } from "./copyWords";
import { handoffId } from "./handoff";
import { boardEdits, changeCount, changeSign, goesTo, type InStep, type Picks } from "./inStep";
import type { DocOp, ShapeId } from "./model";
import { noteWay } from "./notesLink";
import type { Layout } from "./spatial";
import { tableWay } from "./tableLink";
import type { Viewport } from "./tools";

const CopySheet = lateView("What changed", () => import("./CopySheet").then((m) => m.CopySheet), (p: CopySheetProps) => p.onClose());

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
  tasked: Pick<ReadonlySet<ShapeId>, "has">;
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

const WAYS: Record<KeptKind, CopyWay> = { note: noteWay, table: tableWay };

/** A row of the Export menu for a frame, or with null the whole board. */
export interface KeepRow { kind: KeptKind; icon: "note" | "grid"; label: string; run(): void }
export interface Copies {
  marks: ComponentChildren;
  dialog: ComponentChildren;
  /** The notice after something was done here, in the board's one place for notices. */
  notice: { key: string; node: preact.JSX.Element } | null;
  /** The quiet line about the whole board, behind every other notice. */
  line: { key: string; node: preact.JSX.Element } | null;
  /** Null with the lab off, or with no board. */
  rows: ((frame: ShapeId | null) => KeepRow[]) | null;
}

/** Coming back twice in this time reads once. */
const AGAIN_MS = 3000;
/** How long the notice of a new note or table stays. */
const MADE_MS = 8000;
const onScreen = (): boolean => { try { return (mini as { visible?: boolean }).visible !== false && !(typeof document !== "undefined" && document.hidden); } catch { return true; } };

/** One copy and what is known of it: what differs only once the other side was read, and could be. */
interface Known { copy: KeptCopy; read: BoardRead; look: OtherLook | undefined; beside: Beside | null }

export function useCopies(host: CopiesHost): Copies {
  const live = useRef(host);
  live.current = host;
  const { on, kv, board, hidden } = host, there = on && !!board && !!kv;
  const [book, setBook] = useState<{ board: string; copies: KeptCopy[] } | null>(null);
  const [looks, setLooks] = useState<ReadonlyMap<string, OtherLook>>(new Map());
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  // ---------------------------------------------------------------- the book and the other sides
  useEffect(() => {
    setBook(null);
    setLooks(new Map());
    if (!there || !board) return;
    let here = true;
    const read = () => { copiesIn(kv).then((all) => { if (here) setBook({ board, copies: copiesOn(all, board, live.current.workspace()).filter(isKept) }); }, () => { /* the board works without it */ }); };
    read();
    const off = onCopies(read);
    return () => { here = false; off(); };
  }, [there, kv, board]);
  const copies = book && book.board === board && there ? book.copies : [];
  const current = useRef(copies);
  current.current = copies;

  /** Reads one note or table, and keeps what was read for the board it was read for. */
  const lookAt = async (copy: KeptCopy): Promise<OtherLook> => {
    const look = await WAYS[copy.kind].look(copy.ref, copy.workspace);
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
      // A copy whose frame is not on the board is kept for the board's Undo, and the other side is not asked about.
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
  const know = (copy: KeptCopy, look: OtherLook | undefined): Known => {
    const read = readScope(copy.frame, copy.lines), layout = live.current.layout();
    if (look?.is !== "read") return { copy, read, look, beside: null };
    const beside = WAYS[copy.kind].beside(copy, look.now, read, (f) => holdsBesides(layout.doc, layout.tree, read.items, f));
    return "trouble" in beside ? { copy, read, look: { is: "closed", why: beside.trouble }, beside: null } : { copy, read, look, beside };
  };
  const doc = host.layout().doc;
  const known = useMemo(() => copies.flatMap((c) => (c.frame === null || doc.get(c.frame)?.kind === "frame" ? [know(c, looks.get(c.id))] : [])), [book, looks, doc, there]);
  const of = (frame: ShapeId | null, kind: KeptKind) => known.find((k) => k.copy.frame === frame && k.copy.kind === kind);
  const step = (k: Known | undefined): InStep | undefined => k?.beside?.step;

  // ---------------------------------------------------------------- the notice after
  const [notice, setNotice] = useState<{ key: string; text: string; icon: "check" | "note" | "grid"; action?: { label: string; run(): void }; /** It is about the board's last step, and goes when another follows. */ step: boolean } | null>(null);
  const mine = useRef(false);
  useEffect(() => { if (mine.current) mine.current = false; else setNotice((n) => (n?.step ? null : n)); }, [host.history]);
  useEffect(() => { setNotice(null); }, [board, on]);
  useEffect(() => {
    if (!notice || notice.step || notice.action?.label === "Undo") return;
    const t = setTimeout(() => setNotice((n) => (n === notice ? null : n)), MADE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  // ---------------------------------------------------------------- what a person does
  const open = async (copy: Pick<KeptCopy, "kind" | "ref">) => { const problem = await WAYS[copy.kind].open(copy.ref); if (problem) live.current.say(problem, false); };
  const nameOf = (frame: ShapeId | null, read: BoardRead): string => (frame ? read.title : live.current.title()) || "Board";
  const busy = useRef(false);
  const keep = async (frame: ShapeId | null, kind: KeptKind) => {
    const h = live.current, from = h.board, way = WAYS[kind], { one, app, icon } = way.words;
    if (!h.on || !from || busy.current) return;
    const read = readScope(frame), workspace = h.workspace(), title = nameOf(frame, read);
    if (!read.items.size) { h.say(frame ? "There are no words in this frame yet." : "There are no words on this board yet.", false); return; }
    const made = way.write(read, title, frame);
    if (made.lines.length > COPIES_LIMITS.lines || !way.fits(made.text)) { h.say(`${frame ? "This frame" : "This board"} has too many words for one ${one}. ${frame ? "Split it into two frames" : "Keep one frame at a time"}, then try again.`, false); return; }
    busy.current = true;
    const out = await way.make(title, made.text, workspace);
    busy.current = false;
    if (out.is === "failed") { live.current.say(out.why, false); return; }
    const { now } = out, called = (now.title || title).slice(0, COPIES_LIMITS.title);
    const kept = await changeCopies(h.kv, (all) => keepCopy(all, { id: handoffId(), board: from, workspace, frame, kind, ref: now.ref, title: called, at: Date.now(), stamp: now.stamp, lines: made.lines, ...(made.table ? { table: made.table } : {}), ...boardTitleOf(h.title()) }));
    if (live.current.board !== from) return;
    if (!kept) { live.current.say(`The ${one} is ${kind === "table" ? "in your files" : `in ${app}`}, but this device could not keep that it belongs to this board, so it is not kept in step.`, false); return; }
    setNotice({ key: `made:${kind}:${now.ref}`, text: `“${called}” is a ${one} now`, icon, action: { label: "Open", run: () => { setNotice(null); void open({ kind, ref: now.ref }); } }, step: false });
  };
  const stop = async (copy: KeptCopy) => {
    const { one } = WAYS[copy.kind].words;
    if (await changeCopies(live.current.kv, (all) => dropCopy(all, copy.id))) live.current.say(`The ${one} stays in ${copy.kind === "table" ? "your files" : WAYS[copy.kind].words.app}. This ${copy.frame ? "frame" : "board"} and the ${one} no longer follow each other.`, true);
    else live.current.say("That could not be kept on this device. Try again.", false);
  };

  // ---------------------------------------------------------------- the sheet
  const [sheet, setSheet] = useState<{ copy: KeptCopy; now: SheetNow } | null>(null);
  useEffect(() => { setSheet(null); }, [board, on, hidden]);
  const sheetNow = (k: Known): SheetNow | null => (k.beside && k.look?.is === "read" ? {
    step: k.beside.step, name: nameOf(k.copy.frame, k.read), words: k.read.lines.filter((l) => l.shape !== l.frame).map((l) => l.words),
    title: k.look.now.title || k.copy.title, lines: k.beside.words, ...(k.beside.rows ? { rows: k.beside.rows } : {}),
  } : null);
  const see = (copy: KeptCopy) => { const k = known.find((x) => x.copy.id === copy.id), now = k && sheetNow(k); if (now) setSheet({ copy, now }); else void lookAt(copy); };

  /**
   * Does what is chosen. Answers what the sheet has to show instead of closing: another look at both sides when either changed since, or a
   * sentence about what stopped it.
   */
  const bring = async (copy: KeptCopy, shown: SheetNow, picks: Picks): Promise<{ now?: SheetNow; problem?: string } | null> => {
    const way = WAYS[copy.kind], { one } = way.words, here = () => live.current.board === copy.board && live.current.on;
    const look = await lookAt(copy);
    if (!here()) return { problem: "Another board is open now, so nothing was changed." };
    const k = know(copy, look), now = sheetNow(k), { beside } = k;
    if (look.is === "gone") return { problem: way.words.gone(look.trash).stops };
    if (look.is !== "read") return { problem: `${look.why} Nothing was changed.` };
    if (!now || !beside) return { problem: k.look?.is === "closed" ? `${k.look.why} Nothing was changed.` : "Nothing was changed. Try again." };
    const { step } = beside;
    const signs = (s: InStep) => s.changes.map(changeSign).join("\n");
    if (signs(step) !== signs(shown.step)) return { now, problem: "Something changed while this was open. Look again, then bring both up to date." };
    // The same changes, found again: their ids can have moved with the other side's lines.
    const chosen: Picks = new Map(step.changes.flatMap((c, i) => { const was = shown.step.changes[i], p = was && picks.get(was.id); return p === undefined || (live.current.readOnly && goesTo(c, new Map([[c.id, p]])) === "board") ? [] : [[c.id, p] as const]; }));
    const layoutNow = () => live.current.layout(), edits = boardEdits(step, chosen);
    const plan = () => { const l = layoutNow(); return boardOps({ doc: l.doc, tree: l.tree, bounds: (id) => l.bounds(id), sourceOf: live.current.sourceOf, scope: copy.frame, edits, nextId: live.current.nextId, ...(beside.over ? { over: beside.over } : {}) }); };
    const adds = edits.filter((e) => e.do === "add").length, room = capacity(layoutNow().doc.size + 2 * adds - 1);
    if (adds && room.state === "full") return { problem: `${fullMessage(room.max)} Nothing was changed.` };
    const edited = beside.edit(chosen, k.read.items), was = look.now;
    if (!way.fits(edited.text)) return { problem: `The ${one} would be longer than a ${one} can be, so nothing was changed. Choose fewer changes.` };
    if (beside.after(chosen, { lines: new Map(), frames: new Map() }).length + adds > COPIES_LIMITS.lines) return { problem: "That is more lines than can be kept in step. Choose fewer changes, or keep one frame at a time." };
    let after: OtherNow = was, undoIt: (() => Promise<boolean>) | null = null;
    if (edited.text !== was.text) {
      const wrote = await way.change(was, edited.text, copy.workspace);
      if (wrote.is === "changed") { const again = await lookAt(copy), n = sheetNow(know(copy, again)); return { ...(n ? { now: n } : {}), problem: `The ${one} changed while this was open, so nothing was changed. Look again, then bring both up to date.` }; }
      if (wrote.is === "failed") return { problem: wrote.why };
      after = wrote.now; undoIt = wrote.undo;
    }
    const putBack = async () => { await undoIt?.(); };
    if (!here()) { await putBack(); return { problem: "Another board is open now, so nothing was changed." }; }
    const out = plan();
    if (out.ops.length) {
      mine.current = true;
      if (!live.current.commit(out.ops)) { mine.current = false; await putBack(); void lookAt(copy); return { problem: `The board did not take the changes, so the ${one} was put back as it was.` }; }
    }
    const next: BoardCopy = { ...copy, title: (after.title || copy.title).slice(0, COPIES_LIMITS.title), at: Date.now(), stamp: after.stamp, lines: beside.after(chosen, out.made), ...(edited.table ? { table: edited.table } : {}), ...boardTitleOf(live.current.title()) };
    setLooks((was) => new Map(was).set(copy.id, { is: "read", now: after }));
    await changeCopies(live.current.kv, (all) => keepCopy(all, next));
    const left = step.changes.filter((c) => !c.quiet && !goesTo(c, chosen)).length;
    const takeBack = async () => {
      setNotice(null);
      if (undoIt && !(await undoIt())) { live.current.say(`The ${one} changed since, so nothing was taken back. Use Undo for the board, or an earlier version in ${copy.kind === "table" ? "Files" : way.words.app}.`, false); void lookAt(copy); return; }
      if (out.ops.length) live.current.undo();
      await changeCopies(live.current.kv, (all) => keepCopy(all, copy));
      void lookAt(copy);
      live.current.say("Both are as they were.", true);
    };
    setNotice({ key: `brought:${next.id}:${next.at}`, text: doneWords(left), icon: "check", ...(out.ops.length || undoIt ? { action: { label: "Undo", run: () => void takeBack() } } : {}), step: out.ops.length > 0 });
    return null;
  };

  // ---------------------------------------------------------------- the commands
  const row = (frame: ShapeId | null, kind: KeptKind): KeepRow => {
    const k = of(frame, kind), { one, icon } = WAYS[kind].words;
    return k && k.look?.is !== "gone" ? { kind, icon, label: `Open its ${one}`, run: () => void open(k.copy) } : { kind, icon, label: `Keep as a ${one}`, run: () => void keep(frame, kind) };
  };
  /** What a command is about: the one selected frame, or with nothing selected the whole board. */
  const about = (c: CommandContext): ShapeId | null | undefined => { const [id, more] = c.selection; return c.presenting || !live.current.board || !c.doc.size ? undefined : id === undefined ? null : more === undefined && c.doc.get(id)?.kind === "frame" ? id : undefined; };
  const acts = useRef({ about, of, row, see, stop });
  acts.current = { about, of, row, see, stop };
  useEffect(() => {
    if (!on) return;
    const undo = KEPT_KINDS.flatMap((kind) => {
      const { one, app } = WAYS[kind].words, words = [app.toLowerCase(), "in step"];
      const when = (check: (k: Known | undefined) => boolean) => (c: CommandContext) => { const f = acts.current.about(c); return f !== undefined && check(acts.current.of(f, kind)); };
      const withIt = (run: (f: ShapeId | null, k: Known | undefined) => void) => (c: CommandContext) => { const f = acts.current.about(c); if (f !== undefined) run(f, acts.current.of(f, kind)); };
      return [
        commands.register({ id: `copies.${kind}.keep`, label: `Keep as a ${one}`, keywords: [...words, "export", "sync", ...(kind === "table" ? ["spreadsheet", "csv", "excel", "rows"] : ["write up", "document"])], enabled: when((k) => !k || k.look?.is === "gone"), run: withIt((f) => acts.current.row(f, kind).run()) }),
        commands.register({ id: `copies.${kind}.open`, label: `Open its ${one}`, keywords: words, enabled: when((k) => !!k && k.look?.is !== "gone"), run: withIt((f) => acts.current.row(f, kind).run()) }),
        commands.register({ id: `copies.${kind}.changes`, label: `Bring the board and its ${one} up to date`, keywords: [...words, "changes", "sync", "compare", "difference"], enabled: when((k) => !!k?.beside?.step.changes.length), run: withIt((_, k) => { if (k) acts.current.see(k.copy); }) }),
        commands.register({ id: `copies.${kind}.stop`, label: `Stop keeping its ${one} in step`, keywords: [...words, "unlink", "forget", "sync"], enabled: when((k) => !!k), run: withIt((_, k) => { if (k) void acts.current.stop(k.copy); }) }),
      ];
    });
    return () => { for (const u of undo) u(); };
  }, [on]);

  if (!there) return { marks: null, dialog: null, notice: null, line: null, rows: null };
  const sideOf = (k: Known): ShownSide => { const s = step(k); return { copy: k.copy, words: WAYS[k.copy.kind].words, look: k.look, count: s ? changeCount(s) : 0, differs: !!s?.changes.length }; };
  const byFrame = new Map<ShapeId, Known[]>();
  for (const kind of KEPT_KINDS) for (const k of known) if (k.copy.frame && k.copy.kind === kind) byFrame.set(k.copy.frame, [...(byFrame.get(k.copy.frame) ?? []), k]);
  const shown: ShownCopy[] = [...byFrame].map(([frame, ks]) => ({
    frame, name: ks[0] ? nameOf(frame, ks[0].read) : "", sides: ks.map(sideOf),
    low: host.marked.has(frame) || (host.tasked.has(frame) && crowded(host.layout().bounds(frame), host.vp.zoom)),
  }));
  // One line at a time: the table's waits behind the note's.
  const whole = KEPT_KINDS.map((kind) => of(null, kind)).find((k) => { const s = step(k); return !!s && changeCount(s) > 0; }), wholeStep = step(whole);
  return {
    marks: hidden ? null : <CopyMarks key={board} copies={book ? shown : null} layer={host.layer} place={host.place} zoom={host.vp.zoom}
      open={(c) => void open(c)} see={see} stop={(c) => void stop(c)} again={(c) => void keep(c.frame, c.kind)} look={(c) => void lookAt(c)} onOpen={() => redraw(undefined as never)} />,
    dialog: sheet && !hidden && <CopySheet key={sheet.copy.id} now={sheet.now} kind={WAYS[sheet.copy.kind].words} frame={sheet.copy.frame !== null} shared={host.shared} readOnly={host.readOnly}
      bring={(shownNow, picks) => bring(sheet.copy, shownNow, picks)} onClose={() => setSheet(null)} />,
    notice: notice && { key: notice.key, node: <Toast icon={notice.icon} text={notice.text} {...(notice.action ? { action: notice.action.label, onAction: notice.action.run } : {})} onDismiss={() => setNotice(null)} /> },
    line: whole && wholeStep && !hidden && !sheet ? { key: `copy-line:${whole.copy.id}`, node: <CopyLineNote icon={WAYS[whole.copy.kind].words.icon} text={boardLine(changeCount(wholeStep), WAYS[whole.copy.kind].words)} onSee={() => see(whole.copy)} /> } : null,
    rows: (frame) => KEPT_KINDS.map((kind) => row(frame, kind)),
  };
}
