// "Lay out a note or table…" as the board meets it (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md): the row in More, the
// command, the dialog (LayOut.tsx), and the one press that puts a note or a table on the board: its frames and stickies as one step of Undo,
// selected and in view, and a record in this device's book (copies.ts), from which on useCopies.tsx keeps the two in step like any other pair.
//
// A press on "Lay out on a board…" in Notes, Tables or Files opens it too, at the preview of that note or table (layAsk.ts).
//
// The note's id or the file's path goes into that book and nowhere else: not on a shape, not into the board's room. With the lab off, or no
// board open, there is no row, no command, and nothing is read.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type Kv } from "@mini/sdk";
import type { MoreRow } from "./boardMenus";
import { capacity } from "./collab";
import { commands, needsEditable } from "./commands";
import { boardTitleOf, copiesOn, keepCopy, type KeptKind } from "./copies";
import { changeCopies, copiesIn } from "./copiesStore";
import { boundsOfAll } from "./fit";
import { addSeen, APP_ID, HANDOFF_SEEN_KEY, handoffId, readSeen } from "./handoff";
import { layAskId, openedWith, readLayAsk, type LayAsk } from "./layAsk";
import { layFinder } from "./layList";
import type { HereAt, LayOutProps } from "./LayOut";
import { lateView } from "./late";
import { layPlan, planEmpty, planSize } from "./layPlan";
import type { Laying } from "./laySource";
import { layBlocked, layCount } from "./layWords";
import type { DocOp, Rect, ShapeId } from "./model";
import { noteWay } from "./notesLink";
import type { Layout } from "./spatial";
import { tableWay } from "./tableLink";

const WAYS = { note: noteWay, table: tableWay } as const;

const LayOut = lateView("Laying out a note or table", () => import("./LayOut").then((m) => m.LayOut), (p: LayOutProps) => p.onClose());

export interface LayOutHost {
  /** The Labs switch. */
  on: boolean;
  kv: Kv | undefined;
  /** The board that is open and read, as one key, or null; the same as useCopies.tsx has. */
  board: string | null;
  workspace(): string;
  /** What the open board is called, and whether the person has another it could have been. */
  title(): string; several: boolean;
  /** Set to what hears the view params that come while Canvas is open. */
  asked: { current: (params: unknown) => void };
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
/** How long a press in another app waits for the board to be read. */
const OPENS_MS = 15_000;
const LATE = "The board could not be opened, so nothing was laid out. Try again from the app you came from.";
const BUSY = "Close the presentation or the board’s history, then choose “Lay out on a board…” again.";
export interface LayOutParts { row: MoreRow | null; dialog: ComponentChildren }

export function useLayOut(host: LayOutHost): LayOutParts {
  const live = useRef(host);
  live.current = host;
  const { on, kv, board, hidden, readOnly } = host, there = on && !!board && !!kv && !hidden;
  const [open, setOpen] = useState<{ ask: LayAsk | null } | null>(null);
  useEffect(() => { setOpen(null); }, [there, board]);
  /** What is in the workspace is looked up once for each time the dialog is open. */
  const find = useMemo(() => layFinder(), [open]);
  const start = () => { const h = live.current; if (h.on && h.board && h.kv && !h.hidden && !h.readOnly) setOpen({ ask: null }); };
  const run = useRef(start);
  run.current = start;
  useEffect(() => (there ? commands.register({
    id: "copies.lay", label: "Lay out a note or table…", keywords: ["lay out a note", "lay out a table", "notes", "tables", "csv", "spreadsheet", "excel", "import", "sticky", "frames", "headings", "rows", "put on the board", "in step", "sync"], enabled: (c) => !c.presenting && needsEditable(c), run: () => run.current(),
  }) : undefined), [there]);

  // ---- the press in Notes, Tables or Files: heard once, then shown on the board that is open here, as soon as it is read
  const [ask, setAsk] = useState<LayAsk | null>(null);
  const heard = useRef(new Set<string>());
  host.asked.current = (params) => {
    const a = live.current.on ? readLayAsk(params, Date.now()) : null, id = a && layAskId(a);
    if (!a || !id || heard.current.has(id)) return;
    heard.current.add(id);
    void (async () => {
      const store = live.current.kv;
      let seen: string[] = [];
      try { seen = readSeen(await store?.get(HANDOFF_SEEN_KEY)); } catch { /* not kept: this pane's own memory still holds it */ }
      if (seen.includes(id)) return;
      void store?.set(HANDOFF_SEEN_KEY, addSeen(seen, id)).catch(() => { /* this pane still remembers it */ });
      setAsk(a);
    })();
  };
  useEffect(() => { try { host.asked.current(openedWith(mini.view.params)); } catch { /* not hosted yet */ } }, []);
  useEffect(() => {
    if (!ask) return;
    if (!on) { setAsk(null); return; }
    if (hidden) { setAsk(null); live.current.say(BUSY, false); return; }
    // Someone who may only look sees why there: the preview says it.
    if (there) { setAsk(null); setOpen({ ask }); return; }
    const t = setTimeout(() => { setAsk(null); live.current.say(LATE, false); }, OPENS_MS);
    return () => clearTimeout(t);
  }, [ask, on, hidden, there, board]);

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
      id: handoffId(), board: from, workspace, frame: laid.frame, ...record, at: Date.now(), lines: laid.lines, ...(laid.part ? { part: laid.part } : {}), ...boardTitleOf(h.title()),
    }));
    if (kept) live.current.say(`“${plan.title}” is on the board: ${layCount(plan)}.`, true);
    else live.current.say(`The ${kind} is on the board, but this device could not keep that the two belong together, so they are not kept in step.`, false);
    return null;
  };

  if (!there || !board) return { row: null, dialog: null };
  const workspace = host.workspace();
  return {
    row: readOnly ? null : { label: "Lay out a note or table…", icon: "note", run: start },
    dialog: open && <LayOut key={`${board} ${open.ask?.at ?? ""}`} start={open.ask && { kind: open.ask.kind, id: open.ask.id }} on={open.ask && host.several ? host.title() : ""} readOnly={readOnly} shared={host.shared} shapes={host.layout().doc.size} find={find} look={(kind, id) => WAYS[kind].look(id, workspace)} here={here} show={show}
      put={(laying) => put(laying, board, workspace)} onClose={() => setOpen(null)}
      openTable={(path) => { setOpen(null); void tableWay.open(path).then((problem) => { if (problem) live.current.say(problem, false); }); }}
      openNotes={() => { setOpen(null); try { mini.ui.openView({ app: APP_ID.notes, view: "main", slot: "pane", params: {} }); } catch (e) { host.say(`Notes could not be opened: ${e instanceof Error ? e.message : String(e)}`, false); } }} />,
  };
}
