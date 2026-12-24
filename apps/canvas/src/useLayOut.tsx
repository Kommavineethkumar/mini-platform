// "Lay out a note or table…" as the board meets it (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md): the row in More, the
// command, the dialog (LayOut.tsx), and the one press that puts a note or a table on the board: its frames and stickies as one step of Undo,
// selected and in view, and a record in this device's book (copies.ts), from which on useCopies.tsx keeps the two in step like any other pair.
//
// The note's id or the file's path goes into that book and nowhere else: not on a shape, not into the board's room. With the lab off, or no
// board open, there is no row, no command, and nothing is read.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type Kv } from "@mini/sdk";
import type { MoreRow } from "./boardMenus";
import { capacity } from "./collab";
import { commands, needsEditable } from "./commands";
import { copiesOn, keepCopy, type KeptKind } from "./copies";
import { changeCopies, copiesIn } from "./copiesStore";
import { boundsOfAll } from "./fit";
import { APP_ID, handoffId } from "./handoff";
import { layFinder } from "./layList";
import { LayOut, type HereAt } from "./LayOut";
import { layPlan, planEmpty, planSize } from "./layPlan";
import type { Laying } from "./laySource";
import { layBlocked, layCount } from "./layWords";
import type { DocOp, Rect, ShapeId } from "./model";
import { noteWay } from "./notesLink";
import type { Layout } from "./spatial";
import { tableWay } from "./tableLink";

const WAYS = { note: noteWay, table: tableWay } as const;

export interface LayOutHost {
  /** The Labs switch. */
  on: boolean;
  kv: Kv | undefined;
  /** The board that is open and read, as one key, or null; the same as useCopies.tsx has. */
  board: string | null;
  workspace(): string;
  shared: boolean; readOnly: boolean;
  /** Presenting, or an earlier version is up. */
  hidden: boolean;
  layout(): Layout;
  viewMiddle(): { x: number; y: number };
  nextId(): ShapeId;
  commit(ops: DocOp[]): boolean;
  /** Something new stands here: `top` arrives, `pick` is selected, and the view eases to it. */
  land(placed: { top: ShapeId[]; bounds: Rect }, pick?: ShapeId[]): void;
  say(text: string, ok: boolean): void;
}
export interface LayOutParts { row: MoreRow | null; dialog: ComponentChildren }

export function useLayOut(host: LayOutHost): LayOutParts {
  const live = useRef(host);
  live.current = host;
  const { on, kv, board, hidden, readOnly } = host, there = on && !!board && !!kv && !hidden;
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [there, board]);
  /** What is in the workspace is looked up once for each time the dialog is open. */
  const find = useMemo(() => layFinder(), [open]);
  const start = () => { const h = live.current; if (h.on && h.board && h.kv && !h.hidden && !h.readOnly) setOpen(true); };
  const run = useRef(start);
  run.current = start;
  useEffect(() => (there ? commands.register({
    id: "copies.lay", label: "Lay out a note or table…", keywords: ["lay out a note", "lay out a table", "notes", "tables", "csv", "spreadsheet", "excel", "import", "sticky", "frames", "headings", "rows", "put on the board", "in step", "sync"], enabled: (c) => !c.presenting && needsEditable(c), run: () => run.current(),
  }) : undefined), [there]);

  const roots = (layout: Layout) => boundsOfAll(layout, (layout.tree.children.get("root") ?? []).filter((id) => layout.bounds(id)));
  /** Where this note or table is on the board that is open. A frame that was undone or deleted does not count: its record waits for the board's Redo. */
  const here = async (kind: KeptKind, id: string): Promise<HereAt | null> => {
    const h = live.current;
    const all = await copiesIn(h.kv).catch(() => []), doc = h.layout().doc;
    return copiesOn(all, h.board, h.workspace()).flatMap((c) => (c.kind === kind && c.ref === id && (c.frame === null || doc.has(c.frame)) ? [{ frame: c.frame }] : []))[0] ?? null;
  };
  const show = ({ frame }: HereAt) => {
    const h = live.current, layout = h.layout(), bounds = frame ? layout.bounds(frame) : roots(layout);
    if (bounds) h.land({ top: [], bounds }, frame ? [frame] : []);
  };
  const put = async ({ plan, record, choices }: Laying, from: string, workspace: string) => {
    const kind = record.kind as KeptKind;
    // Another pane may have put it here since it was chosen.
    const already = await here(kind, record.ref), h = live.current;
    if (h.board !== from || !h.on || h.hidden || h.workspace() !== workspace) return { problem: "Another board is open now, so nothing was added." };
    if (already) return { here: already };
    const layout = h.layout(), size = planSize(plan), no = layBlocked({ kind, readOnly: h.readOnly, full: capacity(layout.doc.size + size - 1).state === "full", empty: planEmpty(plan), size, choose: kind === "note" && choices.length > 0 });
    if (no) return { problem: no };
    const laid = layPlan(plan, { doc: layout.doc, tree: layout.tree, beside: roots(layout), anchor: h.viewMiddle(), nextId: h.nextId });
    if (!h.commit(laid.ops)) return { problem: "The board did not take it, so nothing was added. Try again." };
    h.land(laid);
    const kept = await changeCopies(h.kv, (all) => keepCopy(all, {
      id: handoffId(), board: from, workspace, frame: laid.frame, ...record, at: Date.now(), lines: laid.lines, ...(laid.part ? { part: laid.part } : {}),
    }));
    if (kept) live.current.say(`“${plan.title}” is on the board: ${layCount(plan)}.`, true);
    else live.current.say(`The ${kind} is on the board, but this device could not keep that the two belong together, so they are not kept in step.`, false);
    return null;
  };

  if (!there || !board) return { row: null, dialog: null };
  const workspace = host.workspace();
  return {
    row: readOnly ? null : { label: "Lay out a note or table…", icon: "note", run: start },
    dialog: open && <LayOut key={board} readOnly={readOnly} shared={host.shared} shapes={host.layout().doc.size} find={find} look={(kind, id) => WAYS[kind].look(id, workspace)} here={here} show={show}
      put={(laying) => put(laying, board, workspace)} onClose={() => setOpen(false)}
      openTable={(path) => { setOpen(false); void tableWay.open(path).then((problem) => { if (problem) live.current.say(problem, false); }); }}
      openNotes={() => { setOpen(false); try { mini.ui.openView({ app: APP_ID.notes, view: "main", slot: "pane", params: {} }); } catch (e) { host.say(`Notes could not be opened: ${e instanceof Error ? e.message : String(e)}`, false); } }} />,
  };
}
