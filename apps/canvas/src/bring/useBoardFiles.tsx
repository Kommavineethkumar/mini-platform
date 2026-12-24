// Boards in and out as files. Import takes a board from Canvas, Excalidraw, draw.io, Mermaid, an outline or a table of notes, shows what it
// would add, and puts it on a new board or beside what is on this one, whichever the person picks. Save as a board file is the way back out.
// The file is read here in the window (read.ts); nothing is sent, fetched or written before the press.
import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { type Found, leftParts } from "@mini/bring/found";
import { ImportWindow } from "@mini/bring/importWindow";
import { saveFile } from "@mini/bring/save";
import { fileTitle, readText } from "@mini/bring/text";
import { Segmented } from "@mini/kit";
import { mini, type Kv } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { takeShapes } from "../boardClipboard";
import { type CanvasOp, capacity } from "../collab";
import { commands } from "../commands";
import { copyOps } from "../duplicate";
import type { EditConfirmation } from "../edits";
import { previewPng } from "../exportImage";
import { type ExportScope, scopeIds } from "../exportScope";
import { KIND_NAME, kindName } from "../kinds";
import { type Doc, type DocOp, isConnector, type ShapeId } from "../model";
import { openPictures, pictureOf } from "../pictures";
import type { Palette } from "../render";
import type { Layout } from "../spatial";
import { BOARD_ENDING, NOT_IN_FILE, writeBoard } from "./boardFile";
import { BOARD_CHARS, weightOf, withPictures } from "./boardPictures";
import { amount, type ReadBoard } from "./making";
import { besideOps, type Brought, broughtKey, readBrought, remember, takeBack } from "./place";
import { ACCEPT, boardTitle, FILE_MAX, readBoardText } from "./read";
import "./boardFiles.css";

export interface BoardFilesHost {
  kv: () => Kv | undefined;
  /** The open board, by the name its notes are kept under, or null while none is ready. */
  board: string | null;
  /** The open board is one of the person's own: it can go when taking an import back leaves nothing on it. */
  own: string | null;
  /** Shapes can be put on it now. */
  editable: boolean;
  /** Other people see it too. */
  shared: boolean;
  /** Presenting, or looking at an earlier version. */
  hidden: boolean;
  /** Boards of the person's own can be made here. */
  canMake: boolean;
  title: () => string;
  layout: () => Layout;
  nextId: () => ShapeId;
  commit: (ops: DocOp[]) => Promise<EditConfirmation>;
  lay: (title: string, ops: CanvasOp[], before: (board: string) => Promise<unknown>) => Promise<string>;
  remove: (board: string) => Promise<unknown>;
  /** Says what was done, with Undo for a moment. */
  offerUndo: (words: string, back: () => Promise<unknown>) => void;
  /** Select these and bring them into view. */
  show: (ids: ShapeId[]) => void;
  palette: () => Palette | null;
  say: (text: string, ok: boolean) => void;
  explain: (e: unknown) => string;
}
export interface BoardFiles {
  /** The import window, when it is open. */
  overlay: ComponentChildren;
  /** Open it, with files that were chosen already; null when there is nowhere to put a board now. */
  open: ((files?: readonly File[]) => void) | null;
  save: (scope: ExportScope) => void;
}

interface Chosen { read: ReadBoard; name: string; title: string; picture: string | null }
interface Choices { where: "new" | "here" }
interface FoundBoard extends Found { picture: string | null; title: string; /** "24 shapes and 12 lines" */ holds: string }

const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const LEFT_REASON = (reasons: Iterable<string>) => Object.fromEntries([...reasons].map((r) => [r, [r, r.replace(/^is /, "are ").replace(/ has /, " have ").replace(/^stands /, "stand ")] as const]));

/** What a board holds, in words: "24 shapes and 12 lines". */
export function holds(doc: Doc): string {
  let lines = 0;
  for (const s of doc.values()) if (isConnector(s)) lines++;
  const boxes = doc.size - lines;
  return [...(boxes || !lines ? [amount(boxes, "shape")] : []), ...(lines ? [amount(lines, "line")] : [])].join(" and ");
}
/** Each kind with how many there are, the most first. */
export function kindsOf(doc: Doc): string[][] {
  const n = new Map<string, number>();
  for (const s of doc.values()) { const name = isConnector(s) ? "Line" : pictureOf(s) ? "Picture" : Object.hasOwn(KIND_NAME, s.kind) ? kindName(s.kind) : "Shape from a newer Canvas"; n.set(name, (n.get(name) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, k]) => [name, k.toLocaleString("en")]);
}

/** What the preview says for this choice. `on`: what is on the open board now. */
export function foundOf(c: Chosen, where: Choices["where"], on: Doc): FoundBoard {
  const { read } = c, { doc } = read, free = capacity(on.size).max - on.size;
  const left = leftParts(read.left, LEFT_REASON(new Set(read.left.map((l) => l.reason))), ["shape", "shapes"]);
  // The picture says it better; without one, what kinds there are.
  const same = {
    sample: c.picture ? [] : kindsOf(doc), notes: read.notes, picture: c.picture, title: c.title, holds: holds(doc), ...left,
  };
  if (!doc.size) return { ...same, adds: 0, message: `${read.what}: there is nothing in it Canvas can draw.` };
  if (where === "here" && doc.size > free) return { ...same, adds: 0, message: `${read.what} with ${holds(doc)}. This board has room for ${amount(Math.max(0, free), "more shape", "more shapes")}.` };
  if (where === "here" && weightOf(on) + weightOf(doc) > BOARD_CHARS) return { ...same, adds: 0, message: `${read.what} with ${holds(doc)}. Its pictures are more than this board has room for.` };
  return { ...same, adds: doc.size, message: `${read.what} with ${holds(doc)}.` };
}

export function useBoardFiles(host: BoardFilesHost): BoardFiles {
  const live = useRef(host);
  live.current = host;
  const [asked, setAsked] = useState<{ files?: BroughtFile[]; here: boolean } | null>(null);
  const [last, setLast] = useState<Brought | null>(null);
  const can = !host.hidden && (host.editable || host.canMake);

  const open = (files?: readonly File[]): void => {
    const h = live.current;
    setAsked({ here: h.editable && ((h.layout().doc.size === 0 && !h.shared) || !h.canMake), ...(files?.length ? { files: files.map((file) => ({ file, path: file.name })) } : {}) });
  };
  useBrought((take) => onBroughtFiles(mini, take), (files) => {
    const h = live.current;
    if (h.board === null) return false;
    if (h.hidden) return "Canvas is showing slides or an earlier version. Close that first.";
    if (windowOpen()) return "Finish or close what is open in Canvas first.";
    if (!h.editable && !h.canMake) return "This board is view only, so nothing can be added to it.";
    open(files.map((f) => f.file));
    return true;
  });

  const { board } = host;
  // The way back is kept on this device for each board, so it is there when the window opens again.
  useEffect(() => {
    let here = true;
    setLast(null);
    const kv = live.current.kv();
    if (asked && board !== null && kv) void kv.get(broughtKey(board)).then((v) => { if (here) setLast(readBrought(v)); }, () => { /* no storage: nothing to offer */ });
    return () => { here = false; };
  }, [board, asked]);

  const back = async (of: string): Promise<void> => {
    const h = live.current, kv = h.kv();
    if (h.board !== of || !kv || !h.editable) { h.say("Open that board again to take the import back.", false); return; }
    const was = readBrought(await kv.get(broughtKey(of)));
    if (!was) { h.say("That import was taken back already.", false); return; }
    const t = takeBack(h.layout().doc, was);
    if (was.fresh && t.empties && !t.stays && h.own) { await h.remove(h.own); return; }
    if (t.ops.length && (await h.commit(t.ops)) !== "confirmed") return;
    await kv.delete(broughtKey(of));
    const stay = t.stays ? ` ${t.stays === 1 ? "1 is still here, as it was changed or is in use." : `${t.stays.toLocaleString("en")} are still here, as they were changed or are in use.`}` : "";
    h.say(t.ops.length ? `Took back ${amount(t.ops.length, "shape")}.${stay}` : `Nothing was taken back.${stay}`, true);
  };

  const read = async ([first]: BroughtFile[]): Promise<Chosen> => {
    if (!first) throw new Error("No file was chosen.");
    const got = await withPictures(await readBoardText(first.file.name, await readText(first.file, FILE_MAX))), pal = live.current.palette();
    let picture: string | null = null;
    // A picture of a very large board costs more than it says, as nothing on it could be told apart.
    if (pal && got.doc.size && got.doc.size <= 1500) { await openPictures(got.doc); picture = previewPng(got.doc, { kind: "board" }, pal); }
    return { read: got, name: first.file.name, title: boardTitle(got, first.file.name), picture };
  };

  const add = async (c: Chosen, { where }: Choices): Promise<void> => {
    const h = live.current, kv = h.kv(), { doc } = c.read, words = holds(doc), at = Date.now();
    if (where === "new") {
      const made = await h.lay(c.title, copyOps(doc), async (id) => { await kv?.set(broughtKey(id), remember(doc, c.name, at, true)); });
      setAsked(null);
      h.offerUndo(`Added the board “${c.title}” with ${words}.`, () => live.current.remove(made));
      return;
    }
    const on = h.board, bare = h.layout().doc.size === 0, { ops, ids } = besideOps(h.layout(), doc, h.nextId);
    if (on === null) throw new Error("This board is opening again. Try once more in a moment.");
    if ((await h.commit(ops)) !== "confirmed") throw new Error("Not everything could be added. Close this window and look at the board before you try again.");
    const now = live.current.layout().doc;
    await kv?.set(broughtKey(on), remember(ops.flatMap((o) => { const s = now.get(o.id); return s ? [[o.id, s] as const] : []; }), c.name, at, false));
    setAsked(null);
    live.current.show(ids);
    h.offerUndo(bare ? `Added ${words}.` : `Added ${words} beside what was here.`, () => back(on));
  };

  const save = (scope: ExportScope): void => {
    const h = live.current, { doc, tree } = h.layout();
    const part = scope.kind === "board" ? doc : takeShapes(doc, scope.kind === "frame" ? [scope.id] : scopeIds(doc, tree, scope))?.doc;
    if (!part?.size) { h.say("Nothing to save. Choose what to save and try again.", false); return; }
    const title = h.title(), name = `${fileTitle(title, "Board")}.${BOARD_ENDING}`;
    const ok = saveFile(name, writeBoard(part, title), "application/json");
    h.say(ok ? `Saved as ${name}. ${NOT_IN_FILE}` : "Could not save the file here. Try again.", ok);
  };

  const run = useRef(open);
  run.current = open;
  useEffect(() => commands.register({
    id: "board.import", label: "Import a board", keywords: ["excalidraw", "draw.io", "diagrams.net", "miro", "figjam", "mermaid", "file", "open", "bring in"],
    enabled: (ctx) => !ctx.presenting && !live.current.hidden && (live.current.editable || live.current.canMake), run: () => run.current(),
  }), []);

  const bare = host.layout().doc.size === 0;
  // An empty board of the person's own is where it goes: there is nothing to ask. On one others see, there is.
  const both = host.editable && host.canMake && (host.shared || !bare);
  const overlay = asked && can ? (
    <ImportWindow<Chosen, Choices, FoundBoard>
      title="Import a board" sub="See what it adds first. The file stays on this device." label="Board file" accept={ACCEPT} brought={asked.files}
      hint="Boards from Canvas, Excalidraw and draw.io, Mermaid diagrams, outlines, and sticky notes as CSV from Miro or FigJam."
      read={read} first={{ where: asked.here ? "here" : "new" }} look={async (c, { where }) => foundOf(c, where, live.current.layout().doc)}
      choose={(f, c, set) => <>
        {both && <div class="bring-ask">
          <span class="lbl" aria-hidden="true">Where it goes</span>
          <Segmented kind="choice" label="Where it goes" value={c.where} items={[{ value: "new", label: "A new board" }, { value: "here", label: "This board" }]} onChange={(v) => set({ where: v === "here" ? "here" : "new" })} />
          <p class="muted">{c.where === "here" ? `${bare ? "" : "It is put beside what is here. "}${host.shared ? "Everyone on this board sees it." : "Nothing here moves."}` : "Nobody else sees a new board until you share it."}</p>
        </div>}
        {f.picture && <img class="board-file-picture" decoding="sync" src={f.picture} alt={`How “${f.title}” looks in Canvas`} />}
      </>}
      addLabel={(_, f) => `Add ${f.holds}`} add={add}
      {...(last ? { last: `${amount(last.shapes.length, "shape")} from ${last.name}, ${day(last.at)}`, onTakeBack: () => { setAsked(null); if (board !== null) void back(board).catch((e) => live.current.say(live.current.explain(e), false)); } } : {})}
      explain={host.explain} onClose={() => setAsked(null)} />
  ) : null;
  return { overlay, open: can ? open : null, save };
}
